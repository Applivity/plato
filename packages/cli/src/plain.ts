import { createInterface } from 'node:readline/promises';
import {
  IdleFold,
  RunController,
  applyFold,
  applyUndo,
  createProvider,
  conversationRecap,
  foldRawHistory,
  nextRawHistory,
  parseModelRef,
  planFold,
  planUndo,
  rawHistoryForMode,
  rawOverflow,
  rawOverflowNotice,
  rawThresholdTokens,
  recentWorkBlock,
  retainedTokens,
  shortHistoryToRawMessages,
  shouldAutoCompact,
  type CanonicalMessage,
  type ChatProvider,
  type Mode,
} from '@applivity/plato-core';
import { saveConfig, type MemoryMode } from './config.js';
import {
  AUTOCOMPACT_INVALID,
  autocompactNotice,
  parseAutocompact,
} from './autocompact.js';
import {
  createStreamSink,
  executeTask,
  joinAnswerText,
  summary,
  undoDir,
  type RunSink,
} from './host.js';
import { replayAttachments } from './attachments.js';
import { platoHome, projectKey } from './paths.js';
import { SESSION_HELP, type SessionOptions } from './session.js';
import { listSessions } from './sessions.js';
import { withCloseRejection, type Prompter } from './prompt.js';
import {
  chatRowsFromHistory,
  foldConversation,
  foldNotice,
  overheadFor,
  requestHistory,
  resolveContextWindow,
  toolRowFromEvent,
  withCompactionRow,
  withoutRawFoldSummaries,
  type ChatRow,
  type FoldCause,
  type PendingCompaction,
} from './compaction.js';
import { connectionNeedsKey, resolveKey } from './keys.js';
import {
  MEMORY_CONFIRM_BODY,
  MEMORY_CONFIRM_OPTIONS,
  MEMORY_INVALID,
  isMemoryOverflowNotice,
  memoryLabel,
  memorySwitchNotice,
} from './memory.js';

/**
 * The plain renderer (D49by): the same engine, the same session rules, and the
 * same sink the one-shot host uses, over readline instead of Ink. It is the
 * fallback when the TUI cannot start and the surface the scripted runs drive.
 *
 * The parity round (D44d, D49dn, D49dk, D49dl) gave it the same conversation
 * rows the Ink session keeps: a summary survives a `/compact`, re-injection
 * follows a fold, and a read outside the project is a three-answer prompt.
 */
export interface PlainOptions extends SessionOptions {
  firstPrompt?: string;
}

export async function runPlain(options: PlainOptions): Promise<number> {
  const rl = createInterface({ input: process.stdin, output: process.stdout });
  const question = withCloseRejection(rl);
  const prompter: Prompter = { ask: question, secret: question };
  let log: ChatRow[] =
    options.stored?.log ?? chatRowsFromHistory(options.stored?.history ?? []);
  let overheadTokens: number | undefined = options.stored?.overheadTokens;
  let config = options.config;
  let memoryMode: MemoryMode =
    options.stored !== undefined
      ? options.stored.memoryMode === 'full'
        ? 'full'
        : 'short'
      : config.memoryMode === 'full'
        ? 'full'
        : 'short';
  const storedRaw =
    memoryMode === 'full'
      ? rawHistoryForMode('full', options.stored?.rawMessages)
      : undefined;
  if (memoryMode !== 'full' || storedRaw === undefined) {
    log = withoutRawFoldSummaries(log);
  }
  let rawMessages: CanonicalMessage[] | undefined =
    storedRaw === undefined ? undefined : storedRaw.map((m) => ({
      role: m.role,
      content: m.content.map((b) => ({ ...b })),
    }));
  let pendingCompaction: PendingCompaction | undefined;
  let compactedThisRun = false;
  let overflowNoticedThisRun = false;
  // D49ix: the protected-files notice shows once per conversation.
  let protectedAnnounced = false;
  let openingRow: number | undefined;
  // D49jf: working text is kept in the log as `work` rows — the same shape
  // the Ink session writes — so memory never reads it and the saved answer
  // is the answer alone. The plain output itself is unchanged.
  let workingBuffer: string[] = [];
  // D49jf: the answer row is built from the blocks committed without the
  // working flag — narration and a degenerate reply never join it.
  let answerBuffer: string[] = [];
  const flushWorking = (): void => {
    if (workingBuffer.length === 0) return;
    const text = workingBuffer.join('\n');
    workingBuffer = [];
    if (text.trim().length === 0) return;
    log.push({ k: 'msg', cls: 'work', text });
  };
  const applyPendingCompaction = (): void => {
    if (pendingCompaction === undefined) return;
    log = withCompactionRow(log, pendingCompaction, openingRow);
    pendingCompaction = undefined;
  };
  const baseSink = createStreamSink(
    {
      out: (text) => process.stdout.write(text),
      err: (text) => process.stderr.write(text),
      input: process.stdin,
      prompter,
    },
    'text',
  );
  // The log records tool digests so a fold and the re-injection block can see
  // what the run did, exactly as the Ink session's sink does.
  let currentRow: ChatRow | undefined;
  const sink: RunSink = {
    attached: (attachments) => {
      if (currentRow !== undefined) currentRow.attachments = attachments;
    },
    ...baseSink,
    textCommitted: (text, working) => {
      if (working === true) {
        if (text.length > 0) workingBuffer.push(text);
      } else {
        flushWorking();
        if (text.length > 0) answerBuffer.push(text);
      }
      baseSink.textCommitted(text, working);
    },
    notice: (text) => {
      if (isMemoryOverflowNotice(text)) {
        if (overflowNoticedThisRun) return;
        overflowNoticedThisRun = true;
      }
      baseSink.notice(text);
    },
    context: (event) => {
      overheadTokens = event.overhead;
    },
    compacted: (event) => {
      // Keep the LAST record of the run: one summary row written at run end.
      pendingCompaction = { summary: event.summary, keptFrom: event.keptFrom };
      compactedThisRun = true;
    },
    tool: (event) => {
      // D49jf: the notes of the turn that called this tool land before it.
      flushWorking();
      if (
        event.phase === 'done' ||
        event.phase === 'refused' ||
        event.phase === 'declined'
      ) {
        log.push(toolRowFromEvent(event));
      }
      baseSink.tool(event);
    },
  };

  let mode: Mode = options.mode ?? config.mode;
  let model = options.model ?? config.model;
  let controller: RunController | null = null;
  let folding = false;
  let window: number | null = null;

  const contextWindow = async (): Promise<number> => {
    if (options.maxContext !== undefined) return options.maxContext;
    if (window === null) {
      window = await resolveContextWindow({
        config,
        model,
        env: options.env,
        ...(options.fetchImpl === undefined ? {} : { fetchImpl: options.fetchImpl }),
        ...(options.now === undefined ? {} : { now: options.now }),
      });
    }
    return window;
  };

  const foldProvider = async (): Promise<ChatProvider | null> => {
    if (options.provider !== undefined) return options.provider;
    const parts = parseModelRef(model, config.connections.map((entry) => entry.id));
    if (parts === null) return null;
    const connection = config.connections.find((entry) => entry.id === parts.connectionId);
    if (connection === undefined) return null;
    const resolved = await resolveKey(connection, { env: options.env });
    if (resolved === null && connectionNeedsKey(connection)) {
      process.stderr.write(`No key for ${connection.id}; the conversation cannot be compacted.\n`);
      return null;
    }
    return createProvider(connection.kind, {
      apiKey: resolved?.key ?? '',
      ...(connection.baseUrl === undefined ? {} : { baseUrl: connection.baseUrl }),
      ...(options.fetchImpl === undefined ? {} : { fetchImpl: options.fetchImpl }),
    });
  };

  const foldNow = async (cause: FoldCause, focus = ''): Promise<void> => {
    if (folding || controller !== null) return;
    const maxContext = await contextWindow();
    const overhead = overheadFor(log, overheadTokens, maxContext);
    const raw = rawHistoryForMode(memoryMode, rawMessages);
    if (raw !== undefined) {
      if (
        cause === 'auto' &&
        !shouldAutoCompact(
          rawThresholdTokens(raw, overhead),
          maxContext,
          config.compactionThreshold,
        )
      ) {
        return;
      }
      const provider = await foldProvider();
      if (provider === null) return;
      folding = true;
      try {
        const outcome = await foldRawHistory({
          messages: raw,
          provider,
          model,
          maxContext,
          threshold: config.compactionThreshold,
          cause,
          overheadTokens: overhead,
          ...(focus.length === 0 ? {} : { focus }),
        });
        if (outcome.folded) {
          rawMessages = outcome.messages;
          log = applyFold(
            log,
            { insertAt: log.length, covered: [], tokens: 0 },
            { k: 'compact', text: outcome.summary, rawFold: true },
          );
          process.stderr.write(
            `${foldNotice(cause, outcome.coveredMessageRows, outcome.tokens, config.compactionThreshold)}\n`,
          );
          return;
        }
        if (outcome.status === 'empty-summary') {
          process.stderr.write(
            'Compaction produced no summary — the conversation was kept as it was.\n',
          );
        } else if (cause === 'manual') {
          process.stderr.write(
            `Conversation is at ${outcome.share}% of this model's context — nothing to compact yet.\n`,
          );
        }
      } catch {
        if (cause === 'manual') {
          process.stderr.write('Compaction failed — try again in a moment.\n');
        }
      } finally {
        folding = false;
      }
      return;
    }
    if (
      cause === 'auto' &&
      planFold(log, {
        maxContext,
        threshold: config.compactionThreshold,
        manual: false,
        overheadTokens: overhead,
      }) === null
    ) {
      return;
    }
    const provider = await foldProvider();
    if (provider === null) return;
    folding = true;
    try {
      const outcome = await foldConversation({
        rows: log,
        provider,
        model,
        maxContext,
        threshold: config.compactionThreshold,
        cause,
        overheadTokens: overhead,
        ...(focus.length === 0 ? {} : { focus }),
      });
      log = outcome.rows;
      if (outcome.folded) {
        if (outcome.notice !== null) process.stderr.write(`${outcome.notice}\n`);
        return;
      }
      if (outcome.notice !== null) {
        process.stderr.write(`${outcome.notice}\n`);
      } else if (cause === 'manual') {
        process.stderr.write(
          `Conversation is at ${outcome.share}% of this model's context — nothing to compact yet.\n`,
        );
      }
    } catch {
      if (cause === 'manual') {
        process.stderr.write('Compaction failed — try again in a moment.\n');
      }
    } finally {
      folding = false;
    }
  };

  const idleFold = new IdleFold({
    enabled: () => config.compactionIdle === true,
    tokens: () => {
      const overhead = overheadFor(log, overheadTokens, window ?? undefined);
      const raw = rawHistoryForMode(memoryMode, rawMessages);
      return raw === undefined ? retainedTokens(log, overhead) : rawThresholdTokens(raw, overhead);
    },
    busy: () => controller !== null || folding,
    fold: async () => {
      await foldNow('idle');
    },
  });
  const scheduleIdle = (): void => {
    if (!config.compactionIdle) {
      idleFold.cancel();
      return;
    }
    idleFold.schedule();
  };

  const run = async (task: string): Promise<void> => {
    idleFold.cancel();
    // A copy: the row pushed below is this turn, which the run adds as its
    // opening turn. The same row in the history would send the turn twice.
    // Replay puts back what earlier turns carried: text bodies verbatim, the
    // newest three images as bytes.
    const before = await replayAttachments([...log], options.root, {
      home: platoHome(options.env),
      projectKey: projectKey(options.root),
    });
    const recap = conversationRecap(before);
    pendingCompaction = undefined;
    compactedThisRun = false;
    overflowNoticedThisRun = false;
    const fullMode = memoryMode === 'full';
    const rawBefore = rawHistoryForMode(memoryMode, rawMessages);
    const userRow: ChatRow = { k: 'msg', cls: 'you', text: task };
    log.push(userRow);
    openingRow = log.length - 1;
    currentRow = userRow;
    const current = new RunController();
    controller = current;
    const onSigint = (): void => current.cancel();
    process.on('SIGINT', onSigint);
    try {
      const maxContext = await contextWindow();
      let plan: ReturnType<typeof requestHistory> | null = null;
      let prefixRaw: CanonicalMessage[] = [];
      if (!fullMode) {
        plan = requestHistory(before, maxContext, config.compactionThreshold);
      } else if (rawBefore === undefined) {
        plan = requestHistory(before, maxContext, config.compactionThreshold);
        prefixRaw = shortHistoryToRawMessages(plan.turns);
      }
      if (plan !== null && plan.omitted > 0) {
        process.stderr.write(
          `${plan.omitted} older messages were left out of this request to fit the ` +
            "model's context. The full conversation is still in the transcript.\n",
        );
      }
      const block = await recentWorkBlock(before, { root: options.root });
      const requestOnly: CanonicalMessage[] | undefined =
        fullMode && block !== null
          ? [{ role: 'user', content: [{ type: 'text', text: block }] }]
          : undefined;
      if (!fullMode && plan !== null && block !== null) {
        plan.turns.push({ role: 'user', text: block });
      }
      const historyMessages = fullMode
        ? (rawBefore ?? prefixRaw).length > 0
          ? (rawBefore ?? prefixRaw)
          : undefined
        : undefined;
      if (fullMode && rawBefore !== undefined) {
        const overflow = rawOverflow(
          rawBefore,
          overheadFor(log, overheadTokens, maxContext),
          maxContext,
        );
        if (overflow !== null) {
          overflowNoticedThisRun = true;
          process.stderr.write(`${rawOverflowNotice(overflow)}\n`);
        }
      }
      const result = await executeTask(
        {
          root: options.root,
          task,
          mode,
          // The plain sink draws no mode card, so the tool is not offered; this
          // only keeps the read live for the mode its own `/mode` changes.
          getMode: () => mode,
          config,
          env: options.env,
          model,
          fetchImpl: options.fetchImpl,
          now: options.now,
          provider: options.provider,
          // The readline loop reads its next line only after this run returns,
          // so no control here can resume a park.
          resumable: false,
          announceProtectedFiles: !protectedAnnounced,
          ...(fullMode
            ? historyMessages === undefined
              ? {}
              : { historyMessages }
            : plan === null || plan.turns.length === 0
              ? {}
              : { history: plan.turns }),
          ...(requestOnly === undefined ? {} : { requestOnlyMessages: requestOnly }),
          ...(recap === null ? {} : { recap }),
        },
        sink,
        current,
      );
      protectedAnnounced = true;
      overheadTokens = result.overheadTokens;
      if (memoryMode === 'full') {
        rawMessages = nextRawHistory(result.summary, result.conversation);
      }
      applyPendingCompaction();
      flushWorking();
      const answer = joinAnswerText(answerBuffer);
      answerBuffer = [];
      if (answer.length > 0) {
        log.push({ k: 'msg', cls: 'bot', text: answer });
      }
      process.stderr.write(`${summary(result)}\n`);
    } catch (error) {
      applyPendingCompaction();
      flushWorking();
      process.stderr.write(`plato: ${(error as Error).message}\n`);
    } finally {
      process.off('SIGINT', onSigint);
      controller = null;
      currentRow = undefined;
      workingBuffer = [];
      answerBuffer = [];
    }
    if (!compactedThisRun) {
      try {
        await foldNow('auto');
      } catch {
        // A fold is never a reason for a completed run to look failed.
      }
    }
    scheduleIdle();
  };

  if (options.firstPrompt !== undefined && options.firstPrompt.length > 0) {
    await run(options.firstPrompt);
  }

  for (;;) {
    let line: string;
    try {
      line = (await question('› ')).trim();
    } catch {
      break;
    }
    if (line.length === 0) {
      continue;
    }
    // A new line is new input: a pending idle fold must not fire behind it.
    idleFold.cancel();
    if (line === '/exit' || line === '/quit') {
      break;
    }
    if (line.startsWith('/')) {
      const [name = '', ...rest] = line.split(/\s+/);
      const argument = rest.join(' ');
      switch (name) {
        case '/help':
          process.stdout.write(`${SESSION_HELP}\n`);
          break;
        case '/undo': {
          const dir = undoDir(options.root, options.env);
          const plan = planUndo(dir, options.root, 'request');
          if (plan === null) {
            process.stdout.write('Nothing to undo.\n');
            break;
          }
          const result = applyUndo(dir, options.root, plan);
          process.stdout.write(
            `Undo: ${result.applied.length} file${
              result.applied.length === 1 ? '' : 's'
            } put back, ${plan.refuse.length} refused.\n`,
          );
          break;
        }
        case '/memory': {
          if (argument.length === 0) {
            process.stdout.write(`${memoryLabel(memoryMode)}\n`);
            break;
          }
          if (argument !== 'short' && argument !== 'full') {
            process.stdout.write(`${MEMORY_INVALID}\n`);
            break;
          }
          const target = argument as MemoryMode;
          if (target === memoryMode) {
            process.stdout.write(`${memoryLabel(memoryMode)}\n`);
            break;
          }
          const hasEarlier = (): boolean => log.some((row) => row.k === 'msg');
          if (target === 'short') {
            const hadRaw =
              rawMessages !== undefined && rawMessages.length > 0;
            if (hadRaw) {
              process.stdout.write(`${MEMORY_CONFIRM_BODY}\n`);
              let answer = '';
              try {
                answer = await question(
                  `${MEMORY_CONFIRM_OPTIONS[0]} / ${MEMORY_CONFIRM_OPTIONS[1]}: `,
                );
              } catch {
                answer = '';
              }
              if (
                answer.trim().toLowerCase() !==
                MEMORY_CONFIRM_OPTIONS[1].toLowerCase()
              ) {
                break;
              }
            }
            const newChat = !hasEarlier();
            memoryMode = 'short';
            rawMessages = undefined;
            log = withoutRawFoldSummaries(log);
            process.stdout.write(
              `${memorySwitchNotice('short', { deleted: hadRaw, newChat })}\n`,
            );
            break;
          }
          const earlierMessages = hasEarlier();
          memoryMode = 'full';
          rawMessages = undefined;
          process.stdout.write(
            `${memorySwitchNotice('full', { earlierMessages })}\n`,
          );
          break;
        }
        case '/team':
          if (argument === 'solo' || argument === 'duo' || argument === 'academy') {
            config = { ...config, team: argument };
            saveConfig(config, options.env);
            process.stdout.write(`Team: ${argument}.\n`);
          } else {
            process.stdout.write('Usage: /team solo|duo|academy\n');
          }
          break;
        case '/resume':
          process.stdout.write(
            'Resume is available in the full terminal UI, or start with plato -r <id>.\n',
          );
          break;
        case '/sessions': {
          const saved = listSessions(options.root, options.env);
          if (saved.length === 0) {
            process.stdout.write('No saved sessions.\n');
          } else {
            for (const session of saved.slice(0, 10)) {
              process.stdout.write(`${session.id}  ${session.title || '(untitled)'}\n`);
            }
          }
          break;
        }
        case '/mode':
          if (argument === 'plan' || argument === 'edit' || argument === 'auto') {
            mode = argument;
            config = { ...config, mode };
            saveConfig(config, options.env);
            process.stdout.write(`Mode: ${mode}.\n`);
          } else {
            process.stdout.write('Usage: /mode plan|edit|auto\n');
          }
          break;
        case '/model':
          if (parseModelRef(argument, config.connections.map((c) => c.id)) !== null) {
            model = argument;
            window = null;
            config = { ...config, model };
            saveConfig(config, options.env);
            process.stdout.write(`Model: ${model}.\n`);
          } else {
            process.stdout.write(`'${argument}' is not connection:model for a configured connection.\n`);
          }
          break;
        case '/gitignore': {
          const value = argument.toLowerCase();
          if (value !== 'on' && value !== 'off' && value !== 'true' && value !== 'false') {
            process.stdout.write('Usage: /gitignore on|off\n');
            break;
          }
          const respectGitignore = value === 'on' || value === 'true';
          config = { ...config, respectGitignore };
          saveConfig(config, options.env);
          process.stdout.write(
            respectGitignore
              ? 'Search now skips .gitignore paths.\n'
              : 'Search now includes .gitignore paths and marks them.\n',
          );
          break;
        }
        case '/compact': {
          const active = controller as RunController | null;
          if (active === null) {
            try {
              await foldNow('manual', argument);
            } catch {
              process.stderr.write('Compaction failed — try again in a moment.\n');
            }
          } else {
            active.requestCompact();
            process.stdout.write('Compaction requested.\n');
          }
          break;
        }
        case '/autocompact': {
          const threshold = parseAutocompact(argument);
          if (threshold === null) {
            process.stdout.write(`${AUTOCOMPACT_INVALID}\n`);
            break;
          }
          config = { ...config, compactionThreshold: threshold };
          saveConfig(config, options.env);
          process.stdout.write(`${autocompactNotice(threshold)}\n`);
          break;
        }
        case '/new':
        case '/clear':
          log = [];
          rawMessages = undefined;
          memoryMode = config.memoryMode === 'full' ? 'full' : 'short';
          protectedAnnounced = false;
          workingBuffer = [];
          answerBuffer = [];
          process.stdout.write('New conversation.\n');
          break;
        default:
          process.stdout.write(`Unknown command ${name}. Try /help.\n`);
      }
      continue;
    }
    await run(line);
  }

  rl.close();
  return 0;
}
