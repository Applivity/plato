import { Box, Static, Text, useInput, useWindowSize } from 'ink';
import {
  useEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
  type ReactElement,
} from 'react';
import {
  EMPTY_EDITOR,
  backspace,
  deleteForward,
  deleteWordBack,
  deleteWordForward,
  insertText,
  moveCursor,
  moveWordLeft,
  moveWordRight,
  setText,
  toEnd,
  toStart,
  type EditorState,
} from '../editor.js';
import type { ApprovalOutcome, Card, Row, Session, SessionStatus, ViewState } from '../session.js';
import { formatDuration, statusLine, tokenRate } from './statusLine.js';
import {
  displayWidth,
  stripTerminalEscapes,
  truncateToWidth,
  wrapToWidth,
} from '../format/terminal.js';
import { headerTitle, headerTitleRoom } from './header.js';
import {
  recordHistory,
  relativeTime,
  searchHistory,
  type HistoryEntry,
} from '../history.js';
import {
  absoluteMenu,
  absoluteParts,
  fileInsertion,
  fileMenu,
  fileToken,
  isAbsoluteQuery,
  readAbsoluteDir,
  workspaceFiles,
  type FileMenuData,
} from '../fileCompletion.js';
import {
  EVERY_SHELL_WARNING,
  GRANT_CARD_TITLE,
  HOOK_CARD_FOOT,
  HOOK_CARD_TITLE,
  HOOK_CAUTION_BODY,
  HOOK_CAUTION_LEAD,
} from '@applivity/plato-core';
import { Markdown } from './Markdown.js';
import { SetupScreen } from './Setup.js';
import { Welcome } from './Welcome.js';
import {
  accepted,
  argumentEnter,
  argumentMenu,
  enterAction,
  menuWindow,
  slashQuery,
  slashText,
  suggest,
  type SlashCommand,
  type ArgumentMenu as ArgumentMenuShape,
} from '../completion.js';
import { draftChip, liveTail, pastedText, removesWholeDraft } from './composer.js';

export interface AppProps {
  session: Session;
  onExit: () => void;
  firstPrompt?: string;
  /** This workspace's history, oldest first; reverse search reads it. */
  history?: HistoryEntry[];
  /** Persists and returns the next history. */
  remember?: (line: string) => HistoryEntry[];
  /** The draft to start with, after an external editor or a remount. */
  draft?: EditorState;
  /** Receives every edit, so the host keeps the draft across a suspend. */
  onDraft?: (state: EditorState) => void;
  /** Opens the draft in the user's editor (Ctrl+G); the host remounts. */
  editDraft?: () => Promise<void>;
  /** Rows already on screen before this mount, so a remount does not replay them. */
  staticFrom?: number;
}

/** What Ctrl+R is showing: the query, the chosen match, and the draft to go back to. */
interface SearchState {
  query: string;
  at: number;
  saved: EditorState;
}

const MODE_COLOR: Record<SessionStatus['mode'], string> = {
  plan: 'blue',
  edit: 'green',
  auto: 'yellow',
};

/** What the target mode means, on the card that asks for it (D49cb). */
/**
 * The grant card's key hint, in the same shape as every other card's. Core
 * owns the product copy (title, body, options). Esc dismisses — it is not the
 * third option and stores no session decline, so the hint says only that it
 * closes the card.
 */
const GRANT_CARD_HINT = '↑↓ move · Enter picks · Esc closes';

const MODE_MEANING: Record<SessionStatus['mode'], string> = {
  plan: 'Plan mode reads and proposes. It cannot write, and it runs only commands that read.',
  edit: 'Edit mode asks before a write or a command.',
  auto: 'Auto mode writes and runs commands without asking.',
};

/** Ink's colours ignore NO_COLOR in this build (measured), so the TUI checks it. */
const COLOURS = process.env.NO_COLOR === undefined;

export function App({
  session,
  onExit,
  firstPrompt,
  history = [],
  remember,
  draft,
  onDraft,
  editDraft,
  staticFrom = 0,
}: AppProps): ReactElement {
  const state: ViewState = useSyncExternalStore(session.subscribe, session.getSnapshot);
  const { columns, rows } = useWindowSize();
  const [editor, setEditor] = useState<EditorState>(draft ?? EMPTY_EDITOR);
  const [entries, setEntries] = useState<HistoryEntry[]>(history);
  const [search, setSearch] = useState<SearchState | null>(null);
  const [detailOpen, setDetailOpen] = useState(false);
  const [historyAt, setHistoryAt] = useState<number | null>(null);
  const [ctrlC, setCtrlC] = useState(0);
  const [now, setNow] = useState(() => Date.now());
  const [choice, setChoice] = useState(0);
  // Esc closes the menu for the text it was showing; the next keystroke reopens it.
  const [menuDismissedAt, setMenuDismissedAt] = useState<string | null>(null);

  // D49cq: an inbound message must never swallow a half-written prompt, so the
  // session asks whether the editor is empty at the moment the message lands.
  // A ref keeps that answer current without re-subscribing on every keystroke.
  const editorRef = useRef(editor);
  editorRef.current = editor;
  useEffect(() => {
    session.setEditorProbe(() => editorRef.current.text.length === 0);
    // A suspended App has no editor to ask; without this the old instance would
    // answer for a tree that is no longer on screen.
    return () => session.setEditorProbe(() => true);
  }, [session]);
  // The host keeps the draft so Ctrl+G can unmount, run the editor, and mount
  // again with the same text and cursor.
  useEffect(() => {
    onDraft?.(editor);
  }, [editor, onDraft]);
  // A card owns the keyboard; a search left open underneath it would take the
  // next Esc as its own.
  useEffect(() => {
    if (state.card !== null) {
      setSearch(null);
      setDetailOpen(false);
    }
  }, [state.card]);

  const query = slashQuery(editor.text);
  // S-F3: built-ins first, then the imported skills, in core's order.
  const skillCommands = useMemo(
    () => state.skillRows.map((row) => ({ name: row.name, summary: row.summary, tag: row.tag })),
    [state.skillRows],
  );
  const matches = query === null ? [] : suggest(query, skillCommands);
  const argument = query === null ? argumentMenu(editor.text) : null;
  // The workspace is walked once each time a file token opens, not on every
  // keystroke: typing filters the list already in hand.
  const atFile = fileToken(editor.text, editor.cursor);
  // D49iy: with readOutsideProject on, `@/…` and `@~/…` list ONE folder on
  // disk, read again only when the folder changes; with it off the menu stays
  // the workspace.
  const atAbsolute =
    atFile !== null && session.readOutsideProject && isAbsoluteQuery(atFile.query)
      ? absoluteParts(atFile.query)
      : null;
  const workspacePaths = useMemo(
    () =>
      atFile === null || atAbsolute !== null || editor.text.startsWith('/')
        ? []
        : workspaceFiles(session.root, session.respectGitignore),
    [
      session,
      atFile === null,
      atAbsolute !== null,
      editor.text.startsWith('/'),
      session.respectGitignore,
    ],
  );
  const absolutePaths = useMemo(
    () =>
      atAbsolute === null ? [] : readAbsoluteDir(atAbsolute.readDir, atAbsolute.shownDir),
    [atAbsolute?.readDir, atAbsolute?.shownDir],
  );
  const fileMenuData =
    atFile === null
      ? null
      : atAbsolute !== null
        ? absoluteMenu(absolutePaths, atFile)
        : fileMenu(workspacePaths, atFile);
  // The focused row for Ctrl+O is the latest row with more to show: a tool
  // call or a block of working notes (D49jf). The run appends its rows in
  // order, so the last one is what the user just watched.
  const detailRow = useMemo(() => {
    for (let index = state.rows.length - 1; index >= 0; index -= 1) {
      const row = state.rows[index];
      if (row !== undefined && (row.kind === 'tool' || row.kind === 'working')) {
        return row;
      }
    }
    return undefined;
  }, [state.rows]);
  const menuDismissed = menuDismissedAt === editor.text;
  const nameOpen =
    query !== null &&
    matches.length > 0 &&
    state.card === null &&
    !state.running &&
    !menuDismissed;
  const argOpen = argument !== null && state.card === null && !state.running && !menuDismissed;
  // `@` completion follows the same rules as the menus: no card, no run, and a
  // line that is a prompt rather than a slash command.
  const fileOpen =
    fileMenuData !== null &&
    fileMenuData.choices.length > 0 &&
    state.card === null &&
    !state.running &&
    !state.setup &&
    search === null &&
    !menuDismissed &&
    !editor.text.startsWith('/');
  const menuRows = nameOpen
    ? matches.length
    : argOpen
      ? (argument?.choices.length ?? 0)
      : fileOpen
        ? (fileMenuData?.choices.length ?? 0)
        : 0;
  const active = Math.min(choice, Math.max(0, menuRows - 1));
  // A different list (a narrower name match, another argument word, another
  // file query) starts at its best entry, not at the row from the last one.
  const menuKey = nameOpen
    ? `name:${query ?? ''}`
    : argOpen
      ? `arg:${argument?.command.name ?? ''}:${argument?.fragment ?? ''}`
      : fileOpen
        ? `file:${fileMenuData?.token.query ?? ''}`
        : null;
  // The banner belongs to the empty conversation only: a first prompt is about
  // to replace it, and a resumed session already has a transcript (D49ce).
  // The first-prompt guard names the session that prompt started; it is read
  // once at mount, so it does not follow a replaced Session object, and /new
  // starts another session, which gets the start screen back.
  const [launchSessionId] = useState(() => session.sessionId);
  const showWelcome =
    state.rows.length === 0 &&
    state.streaming.length === 0 &&
    state.card === null &&
    !state.running &&
    (firstPrompt === undefined || session.sessionId !== launchSessionId);
  // Reverse search: newest first, and the chosen row is clamped as the query
  // narrows so a shorter result list never points past its end.
  const hits = search === null ? [] : searchHistory(entries, search.query);
  const hitAt = search === null ? 0 : Math.min(search.at, Math.max(0, hits.length - 1));
  const hit = hits[hitAt];

  useEffect(() => {
    setChoice(0);
  }, [menuKey]);

  useEffect(() => {
    if (firstPrompt !== undefined && firstPrompt.length > 0) {
      void session.submit(firstPrompt);
    }
    // The first prompt runs once, when the app mounts.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    if (!state.running) {
      setCtrlC(0);
    }
  }, [state.running]);

  // The elapsed seconds tick only while a run is in progress; an idle
  // terminal leaves no interval behind.
  useEffect(() => {
    if (!state.running) {
      return;
    }
    setNow(Date.now());
    const id = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(id);
  }, [state.running]);
  // A cold-start step is silent for its first second. Rendering at that
  // boundary makes the phrase appear after about a second, not at the next
  // whole-second tick.
  useEffect(() => {
    const since = state.status.waitingSince;
    if (!state.running || state.status.waiting === undefined || since === undefined) {
      return;
    }
    const id = setTimeout(
      () => setNow(Date.now()),
      Math.max(0, since + 1000 - Date.now()),
    );
    return () => clearTimeout(id);
  }, [state.running, state.status.waiting, state.status.waitingSince]);

  const rememberLine = (line: string): void => {
    setEntries(remember === undefined ? recordHistory(entries, line) : remember(line));
  };

  const submitLine = async (line: string): Promise<void> => {
    setEditor(EMPTY_EDITOR);
    setHistoryAt(null);
    setSearch(null);
    setMenuDismissedAt(null);
    rememberLine(line);
    // A draft block is a message even when its first line starts with a slash:
    // only a single line can be a command.
    if (line.startsWith('/') && !line.includes('\n')) {
      if ((await session.handleCommand(line)) === 'exit') {
        onExit();
      }
      return;
    }
    await session.submit(line);
  };

  /**
   * A slash command typed while a run is going (or paused) runs at once. It is
   * a control, not direction for the model: `/queue` must queue, `/continue`
   * must resume, and steering them to the model would do neither.
   */
  const runCommand = (line: string): void => {
    void session.handleCommand(line).then((outcome) => {
      if (outcome === 'exit') {
        onExit();
        return;
      }
      // A refused command is not eaten: the line stays where it was typed, so
      // it can be sent once the run is over. It is not queued.
      if (outcome === 'refused') {
        return;
      }
      setEditor(EMPTY_EDITOR);
      setHistoryAt(null);
      setSearch(null);
      setMenuDismissedAt(null);
      rememberLine(line);
    });
  };

  /**
   * A choice taken from the menu: during a run it goes through the same guard
   * as a typed command, so a refusal leaves the line in the composer.
   */
  const runOrSubmit = (line: string): void => {
    if (state.running) {
      runCommand(line);
    } else {
      void submitLine(line);
    }
  };

  useInput((input, key) => {
    // The setup screen owns the keyboard while it is up.
    if (state.setup) {
      return;
    }
    const enter = key.return || input === '\r' || input === '\n';
    const newline = input.includes('\r') || input.includes('\n');
    const card = state.card;
    if (card !== null) {
      if (key.upArrow) {
        session.cardMove(-1);
        return;
      }
      if (key.downArrow) {
        session.cardMove(1);
        return;
      }
      // Alt+Enter (or Shift+Enter) is a composer key; a card has no multi-line
      // field, so it must not answer the card by accident.
      if (enter && (key.meta || key.shift)) {
        return;
      }
      if (enter) {
        session.cardConfirm();
        return;
      }
      if (key.escape) {
        // On an approval card Esc is deny AND stop; every other card keeps
        // today's meaning, and Ctrl+C answers safely on all of them.
        if (card.kind === 'approval') {
          session.cardStop();
        } else {
          session.cardCancel();
        }
        return;
      }
      // Ctrl+C answers a card with its safe choice. Before this it
      // was ignored while a card was open — the one moment the run is waiting on
      // the user, so the one moment the key must not do nothing (D49cb).
      if (key.ctrl && input === 'c') {
        session.cardCancel();
        return;
      }
      if (card.kind === 'question' && card.freeText) {
        if (key.backspace || key.delete) {
          session.cardBackspace();
          return;
        }
        // A paste arrives as one string, Enter included.
        if (newline && !key.ctrl && !key.meta) {
          session.cardType(input.replace(/[\r\n]+/g, ''));
          session.cardConfirm();
          return;
        }
        if (!key.ctrl && !key.meta && input.length > 0) {
          session.cardType(input);
        }
        return;
      }
      if (card.kind === 'model') {
        // The picker takes a number, the arrows, Enter or Esc. Anything else is
        // said plainly and the picker stays open.
        if (/^[1-9]$/.test(input) && Number(input) <= card.options.length) {
          session.cardMove(Number(input) - 1 - card.selected);
          return;
        }
        if (!key.ctrl && !key.meta && input.length > 0) {
          session.cardNotice(`'${input.trim()}' is not a choice; nothing changed — use the arrows and Enter, or Esc.`);
        }
        return;
      }
      // Box 3: `v` opens the whole hook list when the card windows some away,
      // so nobody is asked to approve a command they cannot read.
      if (card.kind === 'hook-consent') {
        if ((input === 'v' || input === 'V') && card.lines.length > Math.max(2, rows - 18)) {
          session.cardShowHookList();
        }
        return;
      }
      if (card.kind === 'hook-list') {
        return;
      }
      if (input === ' ') {
        session.cardToggle();
        return;
      }
      if (/^[1-9]$/.test(input)) {
        const index = Number.parseInt(input, 10) - 1;
        const last = card.kind === 'question' ? card.options.length : card.options.length - 1;
        if (index <= last) {
          session.cardMove(index - card.selected);
        }
      }
      return;
    }

    // Ctrl+R reverse-searches this workspace's history. The composer keeps the
    // line it had until Enter takes a match or Esc puts it back.
    if (search !== null) {
      const step = (delta: number): void => {
        setSearch({
          ...search,
          at: Math.max(0, Math.min(hits.length - 1, hitAt + delta)),
        });
      };
      if (key.escape) {
        setEditor(search.saved);
        setSearch(null);
        return;
      }
      if (enter) {
        if (hit !== undefined) {
          setEditor(setText(hit.text));
          setSearch(null);
          setHistoryAt(null);
          setMenuDismissedAt(null);
        }
        return;
      }
      if ((key.ctrl && input === 'r') || key.upArrow) {
        step(1);
        return;
      }
      if (key.downArrow) {
        step(-1);
        return;
      }
      if (key.backspace) {
        setSearch({ query: search.query.slice(0, -1), at: 0, saved: search.saved });
        return;
      }
      if (!key.ctrl && !key.meta && input.length > 0) {
        const typed = input.replace(/[\r\n]+/g, '');
        if (typed.length > 0) {
          setSearch({ query: search.query + typed, at: 0, saved: search.saved });
        }
        return;
      }
      if (!(key.ctrl && input === 'c')) {
        return;
      }
      // Ctrl+C keeps its usual meaning; the search closes first.
      setSearch(null);
    }
    // S-H.3: the consent keys answer only while the composer is empty. Any
    // other first character stops them applying and becomes a normal draft,
    // so a message is never swallowed.
    if (
      state.skillsOffer !== null &&
      !state.running &&
      editor.text.length === 0 &&
      search === null &&
      !key.ctrl &&
      !key.meta &&
      !key.shift &&
      (input === 'i' || input === 'n')
    ) {
      void session.answerSkillsOffer(input === 'i' ? 'import' : 'decline');
      return;
    }
    // Alt+Enter starts a new line in the composer. The parser reports it as
    // return with `meta`, not as escape, so it cannot trip the pause. Shift+
    // Enter is accepted where the terminal reports it; it is never advertised,
    // because most terminals cannot send it.
    if (enter && (key.meta || key.shift)) {
      setEditor(insertText(editor, '\n'));
      setMenuDismissedAt(editor.text);
      return;
    }
    if (key.ctrl && input === 'r') {
      setDetailOpen(false);
      setSearch({ query: '', at: 0, saved: editor });
      return;
    }
    if (key.ctrl && input === 'g') {
      if (editDraft !== undefined) {
        void editDraft();
      }
      return;
    }
    // Ctrl+O opens the latest tool row's detail or the latest working notes;
    // the same key closes it.
    if (key.ctrl && input === 'o') {
      if (detailRow !== undefined) {
        setDetailOpen((open) => !open);
      }
      return;
    }
    if (detailOpen && key.escape) {
      setDetailOpen(false);
      return;
    }

    if (key.tab && key.shift) {
      session.cycleMode();
      return;
    }
    // The command menu owns the arrows, Enter, Tab, and Esc while it is open.
    // Every other key still edits the line, and the menu follows the text.
    if (nameOpen) {
      const pick = matches[active];
      if (key.upArrow) {
        setChoice(Math.max(0, active - 1));
        return;
      }
      if (key.downArrow) {
        setChoice(Math.min(matches.length - 1, active + 1));
        return;
      }
      if (key.escape) {
        setMenuDismissedAt(editor.text);
        return;
      }
      if (key.tab && pick !== undefined) {
        // Tab fills the line in; Enter is what runs it.
        setEditor(setText(accepted(pick).text));
        setMenuDismissedAt(null);
        return;
      }
      if (enter && pick !== undefined) {
        const choice = enterAction(editor.text, pick);
        setMenuDismissedAt(null);
        if (choice.action === 'run') {
          runOrSubmit(choice.text);
          return;
        }
        setEditor(setText(choice.text));
        return;
      }
    }
    // After the command name, the same keys move through the argument words.
    // Enter runs only an exact choice; a partial word is completed. A wrong
    // argument closes the menu and reaches the command, which says its error.
    if (argOpen && argument !== null) {
      const pick = argument.choices[active];
      if (key.upArrow || key.downArrow) {
        if (argument.choices.length > 0) {
          setChoice(
            key.upArrow
              ? Math.max(0, active - 1)
              : Math.min(argument.choices.length - 1, active + 1),
          );
        }
        return;
      }
      if (key.escape) {
        setMenuDismissedAt(editor.text);
        return;
      }
      if (key.tab) {
        if (pick !== undefined) {
          setEditor(setText(`/${argument.command.name} ${pick.value}`));
          setMenuDismissedAt(null);
        }
        return;
      }
      if (enter) {
        setMenuDismissedAt(null);
        const outcome = argumentEnter(editor.text, argument, pick);
        if (outcome !== null) {
          if (outcome.action === 'run') {
            runOrSubmit(outcome.text);
          } else {
            setEditor(setText(outcome.text));
          }
          return;
        }
        // A free-text command has no choice to take: the ordinary Enter below
        // runs the line as typed.
      }
    }
    // `@` completion: a choice is inserted into the line, never sent. A folder
    // keeps its `/`, so the list stays open on its own contents.
    if (fileOpen && fileMenuData !== null) {
      const pick = fileMenuData.choices[active];
      if (key.upArrow || key.downArrow) {
        setChoice(
          key.upArrow
            ? Math.max(0, active - 1)
            : Math.min(fileMenuData.choices.length - 1, active + 1),
        );
        return;
      }
      if (key.escape) {
        setMenuDismissedAt(editor.text);
        return;
      }
      if ((enter || key.tab) && pick !== undefined) {
        const inserted = fileInsertion(pick);
        setEditor({
          text: `${editor.text.slice(0, fileMenuData.token.start)}${inserted}${editor.text.slice(editor.cursor)}`,
          cursor: fileMenuData.token.start + inserted.length,
        });
        setMenuDismissedAt(null);
        return;
      }
    }
    if (key.escape) {
      // A card, a menu, or the tool panel has already taken Esc above; only a
      // press the run itself hears reaches here. The first asks for a pause,
      // the next press stops.
      if (state.running) {
        session.escapeDuringRun();
      }
      return;
    }
    if (key.ctrl && input === 'c') {
      if (state.running) {
        session.cancel();
        return;
      }
      if (ctrlC >= 1) {
        onExit();
        return;
      }
      setCtrlC(1);
      session.addNotice('Press Ctrl+C again to exit.');
      return;
    }
    if (enter) {
      const line = editor.text.trim();
      // Only a single line can be a command; a draft block is always a message.
      const command = line.startsWith('/') && !line.includes('\n');
      if (state.running && state.pause !== 'none') {
        // Paused: a command acts now (/continue resumes), while text is HELD
        // as guidance for the parked run. Enter never resumes, and an empty
        // Enter does nothing at all.
        if (command) {
          runCommand(line);
        } else if (line.length > 0) {
          session.guide(line);
          setEditor(EMPTY_EDITOR);
          setHistoryAt(null);
          setMenuDismissedAt(null);
          rememberLine(line);
        }
        return;
      }
      if (line.length > 0) {
        if (state.running) {
          // A command acts now; Enter on anything else steers THIS run.
          // `/queue <text>` is the way to wait for the next one.
          if (command) {
            runCommand(line);
          } else {
            session.guide(line);
            setEditor(EMPTY_EDITOR);
            setHistoryAt(null);
            setMenuDismissedAt(null);
            rememberLine(line);
          }
        } else {
          void submitLine(line);
        }
      }
      return;
    }
    // A paste can carry its own line breaks in the same chunk; Ink reports the
    // whole paste as one string, with no key flags. The block becomes draft
    // text with its breaks kept, and waits for Enter — a pasted stack trace
    // must never go out before it can be read. One trailing break is the end
    // of the paste, not an empty line, so a one-line paste is ordinary text.
    if (!key.ctrl && !key.meta) {
      const text = pastedText(input);
      if (text !== input) {
        setEditor(insertText(editor, text));
        return;
      }
    }
    if (key.upArrow) {
      if (entries.length === 0) {
        return;
      }
      const at = historyAt === null ? entries.length - 1 : Math.max(0, historyAt - 1);
      setHistoryAt(at);
      setEditor(setText(entries[at]?.text ?? ''));
      return;
    }
    if (key.downArrow) {
      if (historyAt === null) {
        return;
      }
      const at = historyAt + 1;
      if (at >= entries.length) {
        setHistoryAt(null);
        setEditor(EMPTY_EDITOR);
      } else {
        setHistoryAt(at);
        setEditor(setText(entries[at]?.text ?? ''));
      }
      return;
    }
    // Ctrl (and Alt, which is what a Mac terminal sends for the same keys)
    // moves by word. Ink reports both on the key, so the terminal's own
    // sequence decides the movement, not the App.
    if (key.leftArrow) {
      setEditor(key.ctrl || key.meta ? moveWordLeft(editor) : moveCursor(editor, -1));
      return;
    }
    if (key.rightArrow) {
      setEditor(key.ctrl || key.meta ? moveWordRight(editor) : moveCursor(editor, 1));
      return;
    }
    if (key.home || (key.ctrl && input === 'a')) {
      setEditor(toStart(editor));
      return;
    }
    if (key.end || (key.ctrl && input === 'e')) {
      setEditor(toEnd(editor));
      return;
    }
    // Ctrl+W is the shell's word-delete, and some terminals send it for
    // Ctrl+Backspace. A terminal that sends 0x08 for Ctrl+Backspace reports a
    // plain Backspace, which cannot be told apart from the key itself.
    if (key.ctrl && input === 'w') {
      setEditor(deleteWordBack(editor));
      return;
    }
    // A draft block is shown as one chip, so Backspace at its end takes the
    // whole block rather than editing text the user cannot see (round 1).
    if (key.backspace && !key.ctrl && !key.meta && removesWholeDraft(editor.text, editor.cursor)) {
      setEditor(EMPTY_EDITOR);
      return;
    }
    if (key.backspace) {
      setEditor(key.ctrl || key.meta ? deleteWordBack(editor) : backspace(editor));
      return;
    }
    if (key.delete) {
      setEditor(key.ctrl || key.meta ? deleteWordForward(editor) : deleteForward(editor));
      return;
    }
    if (key.ctrl || key.meta || input === '\r' || input === '\n') {
      return;
    }
    if (input.length > 0) {
      setEditor(insertText(editor, input));
    }
  });

  // A remount after Ctrl+G must not write the transcript into the scrollback a
  // second time: only rows that appeared since the suspend are new.
  const staticRows = staticFrom === 0 ? state.rows : state.rows.slice(staticFrom);
  return (
    <Box flexDirection="column">
      {state.setup ? null : (
        <Header title={session.title} running={state.running} columns={columns} />
      )}
      {/*
        <Static> writes a row once. A terminal resize cannot reflow what is
        already printed; only the live area below re-measures. This is the
        documented limit, not a bug to paper over.
      */}
      <Static key={session.sessionId} items={staticRows}>
        {(row: Row) => <RowView key={row.id} row={row} columns={columns} />}
      </Static>
      {state.setup ? (
        <SetupScreen
          env={session.setupEnv()}
          onDone={(result) => session.finishSetup(result)}
        />
      ) : null}
      {state.setup ? null : showWelcome ? (
        <Welcome />
      ) : null}
      {/*
        S-H.3: the consent notice, above the composer and after the welcome
        line. It does not take the input line: the composer stays usable and
        `i` / `n` answer only while that line is empty.
      */}
      {state.setup || state.skillsOffer === null ? null : (
        <SkillsNotice lines={state.skillsOffer.lines} />
      )}
      {state.setup || state.streaming.length === 0 ? null : (
        <LiveAnswer text={state.streaming} columns={columns} rows={rows} />
      )}
      {state.setup || state.card === null ? null : (
        <CardView card={state.card} columns={columns} rows={rows} />
      )}
      {state.setup || state.observers.length === 0 ? null : (
        <ObserverStrip observers={state.observers} />
      )}
      {state.setup ? null : (
        <>
          <StatusLine
            status={state.status}
            running={state.running}
            now={now}
            columns={columns}
          />
          {detailOpen && detailRow !== undefined ? (
            detailRow.kind === 'working' ? (
              <WorkingNotesPanel row={detailRow} columns={columns} />
            ) : (
              <ToolDetailPanel row={detailRow} columns={columns} now={now} />
            )
          ) : null}
          {search === null && nameOpen ? (
            <CommandMenu matches={matches} active={active} />
          ) : null}
          {search === null && argOpen && argument !== null ? (
            <ArgumentMenu menu={argument} active={active} />
          ) : null}
          {search === null && fileOpen && fileMenuData !== null ? (
            <FileMenu menu={fileMenuData} active={active} columns={columns} />
          ) : null}
          {search === null ? null : (
            <SearchLine query={search.query} hit={hit} columns={columns} />
          )}
          <Composer
            editor={editor}
            running={state.running && state.card === null}
            pause={state.pause}
            columns={columns}
          />
        </>
      )}
    </Box>
  );
}

/**
 * The header is identity: the app, the transport, the busy word, and — right
 * aligned — the conversation's title. The mode is the status line's job now.
 * The title's width is fixed when it first appears, so the figures below can
 * grow without the title changing under the reader.
 */
function Header({
  title,
  running,
  columns,
}: {
  title: string;
  running: boolean;
  columns: number;
}): ReactElement {
  const room = headerTitleRoom(columns);
  const reservedRef = useRef<{ columns: number; title: string; width: number } | null>(
    null,
  );
  if (title.length === 0) {
    reservedRef.current = null;
  } else {
    const reserved = reservedRef.current;
    if (reserved === null || reserved.columns !== columns || reserved.title !== title) {
      reservedRef.current = {
        columns,
        title,
        width: displayWidth(headerTitle(title, room)),
      };
    }
  }
  const reserved = reservedRef.current;
  const shown =
    title.length > 0 &&
    reserved !== null &&
    reserved.columns === columns &&
    reserved.title === title
      ? headerTitle(title, room, reserved.width)
      : headerTitle(title, room);
  return (
    <Box marginBottom={1} width={columns} justifyContent="space-between">
      <Text>
        <Text color="cyan" bold>
          Plato
        </Text>
        <Text dimColor> · terminal</Text>
        {running ? <Text dimColor> · working…</Text> : null}
      </Text>
      {shown.length > 0 ? <Text dimColor>{shown}</Text> : null}
    </Box>
  );
}

/**
 * The answered approval's word colour, the panel's scheme (D49fs). The session
 * grant is an allowed outcome, so it takes the same green; its word is longer.
 */
const OUTCOME_COLOUR: Record<ApprovalOutcome, 'green' | 'yellow' | 'red'> = {
  allowed: 'green',
  denied: 'yellow',
  cancelled: 'red',
  session: 'green',
};

/** D49jf: the non-empty lines in a block of working notes. */
export function workingNoteLines(text: string): number {
  return text.split('\n').filter((line) => line.trim().length > 0).length;
}

/** D49jf: the collapsed line a working-notes row draws in the transcript. */
export function workingNoteSummary(text: string): string {
  const lines = workingNoteLines(text);
  return `▸ Working notes · ${lines} ${lines === 1 ? 'line' : 'lines'} · Ctrl+O to read`;
}

export function RowView({ row, columns }: { row: Row; columns: number }): ReactElement {
  switch (row.kind) {
    case 'user':
      // The glyph sits in its own column so a wrapped turn hangs under the text
      // rather than falling back to column 0, where it would read as a tool line.
      return (
        <Box marginTop={1} flexDirection="row">
          <Text color="cyan">› </Text>
          <Box flexGrow={1}>
            <Text color="cyan">{row.text}</Text>
          </Box>
        </Box>
      );
    case 'assistant':
      // The left rule is the extension's own vocabulary: the panel draws the
      // reply behind a neutral rule and the user's turn behind the accent.
      return (
        <Box marginTop={1}>
          <Box
            flexDirection="column"
            borderStyle="single"
            borderTop={false}
            borderRight={false}
            borderBottom={false}
            borderLeft
            borderColor={COLOURS ? 'gray' : undefined}
            paddingLeft={1}
          >
            <Markdown text={row.text} columns={Math.max(20, columns - 2)} />
          </Box>
        </Box>
      );
    case 'tool':
      return <Text dimColor>{row.text}</Text>;
    case 'working':
      // D49jf: the model's narration while it works is muted and collapsed to
      // one line; Ctrl+O shows the notes themselves.
      return <Text dimColor>{workingNoteSummary(row.text)}</Text>;
    case 'notice': {
      // D49fs: an answered approval records its outcome as data, and only the
      // word carries the colour — the same scheme as the chat panel: allowed
      // green, denied yellow, cancelled red. Split only when the tail is
      // exactly the word the outcome owes, so a stray dash cannot colour the
      // wrong place. With NO_COLOR the whole row stays plain.
      const word = row.word;
      const at = word === undefined ? -1 : row.text.lastIndexOf(` — ${word}`);
      if (row.outcome === undefined || word === undefined || at === -1) {
        return <Text dimColor>{row.text}</Text>;
      }
      return (
        <Text>
          <Text dimColor>{row.text.slice(0, at + 3)}</Text>
          <Text color={COLOURS ? OUTCOME_COLOUR[row.outcome] : undefined}>{word}</Text>
          <Text dimColor>{row.text.slice(at + 3 + word.length)}</Text>
        </Text>
      );
    }
    case 'inbound':
      // D49cq: a message from another session is neither the user's turn nor a
      // notice; blue and the ↳ glyph say where it came from.
      return <Text color={COLOURS ? 'blue' : undefined}>{row.text}</Text>;
    case 'outbound':
      // A send this session made: the person's own side of the exchange, set
      // apart from both their typed turn and a message received. Cyan, plain.
      return <Text color={COLOURS ? 'cyan' : undefined}>{row.text}</Text>;
    case 'error':
      return <Text color="red">{row.text}</Text>;
  }
}

/**
 * The answer as it arrives. The same renderer draws it here and after it lands,
 * so the lines on screen while it streams are the lines on screen when it is
 * committed: the answer never reflows at the moment it ends.
 */
function LiveAnswer({
  text,
  columns,
  rows,
}: {
  text: string;
  columns: number;
  rows: number;
}): ReactElement {
  // A frame taller than the window cannot be redrawn in place, and Ink loses
  // the row that commits the answer, so the live area draws only a tail. The
  // tail is cut at a whole block, so the lines shown are the lines committed.
  const budget = Math.max(1, rows - 13);
  const shown = liveTail(text, budget, columns);
  return (
    <Box marginTop={1}>
      <Box
        flexDirection="column"
        borderStyle="single"
        borderTop={false}
        borderRight={false}
        borderBottom={false}
        borderLeft
        borderColor={COLOURS ? 'gray' : undefined}
        paddingLeft={1}
      >
        <Markdown text={shown} columns={Math.max(20, columns - 2)} />
      </Box>
    </Box>
  );
}

/**
 * The status line, fitted to the window. It is one row: the mode and the
 * context share never leave, and the rest leave in the order the fitter
 * fixes. The line's parts and its fit are pure (`statusLine.ts`); this
 * component only paints them.
 */
function StatusLine({
  status,
  running,
  now,
  columns,
}: {
  status: SessionStatus;
  running: boolean;
  now: number;
  columns: number;
}): ReactElement {
  const runMs =
    status.startedAt === undefined ? undefined : Math.max(0, now - status.startedAt);
  // Live during a run; when idle, the finished run's own figures stay.
  const rate = running
    ? tokenRate(status.runOutputTokens ?? 0, runMs ?? 0)
    : tokenRate(status.lastRunOutputTokens ?? 0, status.lastRunMs ?? 0);
  const durationMs = running ? runMs : status.lastRunMs;
  // One phrase at a time, and only once the step has outlived a second.
  const waiting =
    running &&
    status.waiting !== undefined &&
    status.waitingSince !== undefined &&
    now - status.waitingSince >= 1000
      ? status.waiting
      : undefined;
  const parts = statusLine(
    {
      mode: status.mode,
      model: status.model,
      team: status.team,
      memoryMode: status.memoryMode,
      ...(status.memoryAppliesAfterReply === true
        ? { memoryAppliesAfterReply: true }
        : {}),
      usedTokens: status.contextTokens,
      ...(status.contextWindow === undefined
        ? {}
        : {
            window: status.contextWindow,
            windowApprox: status.contextWindowApprox === true,
          }),
      // The conversation's running totals, including the run in progress.
      inputTokens: status.inputTokens + (running ? (status.runInputTokens ?? 0) : 0),
      outputTokens: status.outputTokens + (running ? (status.runOutputTokens ?? 0) : 0),
      ...(rate === undefined ? {} : { rate }),
      ...(durationMs === undefined ? {} : { durationMs }),
      ...(status.contextDue === true ? { contextDue: true } : {}),
      ...(waiting === undefined ? {} : { waiting }),
    },
    columns,
  );

  return (
    <Box marginTop={1}>
      {parts.map((part, index) => (
        <Text
          key={part.key}
          color={part.key === 'mode' ? MODE_COLOR[status.mode] : undefined}
          dimColor={
            part.key === 'model' ||
            part.key === 'team' ||
            part.key === 'tokens' ||
            part.key === 'rate' ||
            part.key === 'duration'
          }
        >
          {index > 0 ? ' · ' : ''}
          {part.text}
        </Text>
      ))}
    </Box>
  );
}

/**
 * The `/` menu (D49cd): the commands whose name starts with what is typed, in a
 * window of `MENU_ROWS` rows. A long list scrolls with the selection rather
 * than pushing the transcript off the screen, and the count says where the
 * window sits so a missing command is a scroll away, not a bug.
 */
function CommandMenu({
  matches,
  active,
}: {
  matches: SlashCommand[];
  active: number;
}): ReactElement {
  const { start, end } = menuWindow(matches.length, active);
  const shown = matches.slice(start, end);
  return (
    <Box flexDirection="column" marginTop={1}>
      {shown.map((command, index) => (
        <Text key={command.name} color={start + index === active ? 'cyan' : undefined}>
          {start + index === active ? '❯ ' : '  '}
          {slashText(command)}
          {command.tag === undefined ? null : (
            <Text dimColor>{`  ${command.tag}`}</Text>
          )}
          <Text dimColor>  {command.summary}</Text>
        </Text>
      ))}
      <Text dimColor>
        {matches.length > shown.length ? `${start + 1}–${end} of ${matches.length} · ` : ''}
        ↑↓ move · Enter selects · Tab completes · Esc closes
      </Text>
    </Box>
  );
}

/**
 * The words the command's first argument accepts, with one line each, in the
 * same place and with the same keys as the command menu. A free-text command
 * shows its own line and no list. The rows are capped, so the composer always
 * stays on screen.
 */
function ArgumentMenu({
  menu,
  active,
}: {
  menu: ArgumentMenuShape;
  active: number;
}): ReactElement {
  const { start, end } = menuWindow(menu.choices.length, active);
  const shown = menu.choices.slice(start, end);
  const width = Math.max(0, ...menu.choices.map((choice) => choice.value.length));
  return (
    <Box flexDirection="column" marginTop={1}>
      {menu.described ? <Text dimColor>{menu.command.summary}</Text> : null}
      {shown.map((choice, index) => (
        <Text key={choice.value} color={start + index === active ? 'cyan' : undefined}>
          {start + index === active ? '❯ ' : '  '}
          {choice.value.padEnd(width)}
          <Text dimColor>  {choice.summary}</Text>
        </Text>
      ))}
      {menu.command.takes !== undefined ? (
        <Text dimColor>a {menu.command.takes} ref is also accepted</Text>
      ) : null}
      <Text dimColor>
        {menu.choices.length > shown.length
          ? `${start + 1}–${end} of ${menu.choices.length} · `
          : ''}
        {menu.choices.length > 0
          ? '↑↓ move · Enter runs an exact choice · Tab completes · Esc closes'
          : 'Enter runs · Esc closes'}
      </Text>
    </Box>
  );
}

function clockTime(ms: number): string {
  const date = new Date(ms);
  const pad = (value: number): string => String(value).padStart(2, '0');
  return `${pad(date.getHours())}:${pad(date.getMinutes())}:${pad(date.getSeconds())}`;
}

function toolDuration(ms: number): string {
  return ms < 1000 ? `${Math.max(0, Math.round(ms))}ms` : formatDuration(ms);
}

/**
 * Ctrl+O: the focused tool row's detail. Only what the session kept — the full
 * target, when it began, how long it took, and how it ended. The result of the
 * call was never stored, so it cannot be shown.
 */
function ToolDetailPanel({
  row,
  columns,
  now,
}: {
  row: Row;
  columns: number;
  now: number;
}): ReactElement {
  const detail = row.detail;
  if (detail === undefined) {
    return (
      <Box marginTop={1} flexDirection="column">
        <Text dimColor>Tool detail · Ctrl+O closes</Text>
        <Text>{truncateToWidth(row.text, columns)}</Text>
        <Text dimColor>No timing or outcome was recorded for this row.</Text>
      </Box>
    );
  }
  const target =
    detail.target === undefined
      ? []
      : wrapToWidth(
          stripTerminalEscapes(detail.target),
          Math.max(20, columns - 2),
          '  ',
        );
  const start = detail.startedAt ?? detail.requestedAt;
  const end = detail.endedAt ?? (detail.outcome === 'running' ? now : undefined);
  const took = start === undefined || end === undefined ? undefined : Math.max(0, end - start);
  const outcome =
    detail.reason === undefined ? detail.outcome : `${detail.outcome} (${detail.reason})`;
  return (
    <Box marginTop={1} flexDirection="column">
      <Text dimColor>Tool detail · Ctrl+O closes</Text>
      <Text>{truncateToWidth(row.text, columns)}</Text>
      {target.map((line, index) => (
        <Text key={index} dimColor>
          {line}
        </Text>
      ))}
      <Text dimColor>
        {start === undefined ? 'start time not recorded' : `started ${clockTime(start)}`}
        {took === undefined ? '' : ` · took ${toolDuration(took)}`}
        {` · outcome: ${outcome}`}
      </Text>
      {detail.fromLog ? (
        <Text dimColor>The saved transcript kept no timing and no output for this row.</Text>
      ) : null}
    </Box>
  );
}

/** D49jf: how many lines of working notes the Ctrl+O panel shows at most. */
export const WORKING_PANEL_LINES = 12;

/**
 * D49jf: Ctrl+O on a working-notes row shows the narration it holds. The
 * panel stays bounded so a long block cannot push the composer off screen.
 */
export function WorkingNotesPanel({ row, columns }: { row: Row; columns: number }): ReactElement {
  const wrapped = stripTerminalEscapes(row.text)
    .split('\n')
    .flatMap((line) => wrapToWidth(line, Math.max(20, columns - 2), '  '));
  const shown = wrapped.slice(0, WORKING_PANEL_LINES);
  const rest = wrapped.length - shown.length;
  return (
    <Box marginTop={1} flexDirection="column">
      <Text dimColor>Working notes · Ctrl+O closes</Text>
      {shown.map((line, index) => (
        <Text key={index} dimColor>
          {line}
        </Text>
      ))}
      {rest > 0 ? (
        <Text dimColor>
          … {rest} more {rest === 1 ? 'line' : 'lines'}
        </Text>
      ) : null}
    </Box>
  );
}

/**
 * The files and folders `@` offers. The selection scrolls in the same window as
 * the command menus, so the composer keeps its place, and a capped list says
 * how many matches it is not showing.
 */
function FileMenu({
  menu,
  active,
  columns,
}: {
  menu: FileMenuData;
  active: number;
  columns: number;
}): ReactElement {
  const { start, end } = menuWindow(menu.choices.length, active);
  const shown = menu.choices.slice(start, end);
  const capped =
    menu.total > menu.choices.length
      ? `first ${menu.choices.length} of ${menu.total} match · `
      : '';
  const footer =
    `${capped}${start + 1}–${end} of ${menu.choices.length} · ` +
    '↑↓ move · Enter inserts · Tab completes · Esc closes';
  return (
    <Box flexDirection="column" marginTop={1}>
      {shown.map((choice, index) => (
        <Text
          key={`${choice.kind}:${choice.path}`}
          color={start + index === active ? 'cyan' : undefined}
        >
          {start + index === active ? '❯ ' : '  '}
          {choice.kind === 'dir' ? `${choice.path}/` : choice.path}
        </Text>
      ))}
      <Text dimColor>{truncateToWidth(footer, columns)}</Text>
    </Box>
  );
}

/**
 * What Ctrl+R found: the query, the matching line, and how recently that line
 * was used. It is one row above the composer, which stays visible so the draft
 * is never hidden by the search.
 */
function SearchLine({
  query,
  hit,
  columns,
}: {
  query: string;
  hit: HistoryEntry | undefined;
  columns: number;
}): ReactElement {
  const prefix = `(reverse-i-search)\`${query}': `;
  if (hit === undefined) {
    return <Text dimColor>{truncateToWidth(`${prefix}no match`, columns)}</Text>;
  }
  const suffix = `  ${relativeTime(hit.at)}`;
  const room = Math.max(8, columns - displayWidth(prefix) - displayWidth(suffix));
  const line = `${prefix}${truncateToWidth(hit.text.replace(/\s+/g, ' '), room)}${suffix}`;
  // One row even at a narrow width: the search never pushes the composer away.
  return <Text dimColor>{truncateToWidth(line, columns)}</Text>;
}

/**
 * The hint names the keys that work in the state the user is in. During a run
 * Enter queues and both stop keys work; an open card has its own footer, so the
 * idle hint stays put there.
 */
// Idle, Esc has nothing to stop, so the hint does not name it. Naming a
// stopping key here was the old meaning surviving after the running hint moved
// to "esc pauses" — and a hint that cannot be true is the defect this round is
// about. The keys below are the ones that do something right now.
const IDLE_HINT =
  'Shift+Tab mode (plan read-only · edit asks · auto trusted) · @ files · /help';
/**
 * Alt+Enter earns its place only once there is a draft: a newline key has no
 * use in an empty box. At 80 columns the full idle hint plus it would exceed
 * the line, so the two lesser keys give way to the explanations and the key a
 * draft actually needs.
 */
const IDLE_DRAFT_HINT =
  'Shift+Tab mode (plan read-only · edit asks · auto trusted) · Alt+Enter newline';
/** 100+ columns fit the two lesser keys back in beside the draft suffix. */
const IDLE_DRAFT_WIDE_HINT =
  'Shift+Tab mode (plan read-only · edit asks · auto trusted) · @ files · /help · Alt+Enter newline';
const RUNNING_HINT = 'enter steers · esc pauses · ctrl+c stops';
const RUNNING_DRAFT_HINT = 'enter steers · esc pauses · ctrl+c stops · alt+enter newline';
/** The pause is asked for but the run has not reached a safe point yet. */
const PAUSING_HINT = 'pausing — enter steers · /continue resumes · esc esc stops';
const PAUSING_DRAFT_HINT = `${PAUSING_HINT} · alt+enter newline`;
/** The run is really waiting. Enter steers; `/continue` resumes; Esc Esc stops. */
const PAUSED_HINT = 'paused — enter steers · /continue resumes · esc esc stops';
const PAUSED_DRAFT_HINT = `${PAUSED_HINT} · alt+enter newline`;

/** The hint for the state the user is in, and only the keys that work in it. */
function hintFor(
  running: boolean,
  pause: ViewState['pause'],
  hasDraft: boolean,
  columns: number,
): string {
  if (!running) {
    if (!hasDraft) {
      return IDLE_HINT;
    }
    return columns >= 100 ? IDLE_DRAFT_WIDE_HINT : IDLE_DRAFT_HINT;
  }
  if (pause === 'parked') {
    return hasDraft ? PAUSED_DRAFT_HINT : PAUSED_HINT;
  }
  if (pause === 'requested') {
    return hasDraft ? PAUSING_DRAFT_HINT : PAUSING_HINT;
  }
  return hasDraft ? RUNNING_DRAFT_HINT : RUNNING_HINT;
}

function Composer({
  editor,
  running,
  pause,
  columns,
}: {
  editor: EditorState;
  running: boolean;
  pause: ViewState['pause'];
  columns: number;
}): ReactElement {
  const cursor = editor.text.slice(editor.cursor, editor.cursor + 1);
  // A pasted block stays one line high. It shows the line the cursor is on and
  // its place, so a keystroke or an arrow is never hidden (round 1).
  const draft = editor.text.includes('\n') ? draftChip(editor.text, editor.cursor) : null;
  return (
    <Box flexDirection="column" marginTop={1}>
      <Box>
        <Text color="cyan">› </Text>
        {draft === null ? (
          <>
            <Text>{editor.text.slice(0, editor.cursor)}</Text>
            <Text inverse>{cursor.length > 0 ? cursor : ' '}</Text>
            <Text>{editor.text.slice(editor.cursor + 1)}</Text>
          </>
        ) : (
          <>
            <Text>{draft.line}</Text>
            <Text dimColor>{` [line ${draft.at} of ${draft.total}]`}</Text>
          </>
        )}
      </Box>
      <Text dimColor>
        {truncateToWidth(
          hintFor(running, pause, editor.text.length > 0, columns),
          columns,
        )}
      </Text>
    </Box>
  );
}

/**
 * The consent notice (S-H.3): three lines in one box, above the composer. The
 * heading is the first line and the keys are the last, so the middle line is
 * the question a person reads.
 */
function SkillsNotice({ lines }: { lines: string[] }): ReactElement {
  return (
    <Box
      flexDirection="column"
      marginTop={1}
      paddingLeft={1}
      borderStyle="single"
      borderTop={false}
      borderRight={false}
      borderBottom={false}
      borderLeft
      borderColor={COLOURS ? 'cyan' : undefined}
    >
      {lines.map((line, index) => (
        <Text key={index} bold={index === 0} dimColor={index > 1}>
          {line}
        </Text>
      ))}
    </Box>
  );
}

function ObserverStrip({
  observers,
}: {
  observers: ViewState['observers'];
}): ReactElement {
  return (
    <Box marginTop={1} flexWrap="wrap">
      {observers.map((observer) => (
        <Box key={observer.name} marginRight={2}>
          <Text color={observer.color}>
            {observer.name}
            <Text dimColor> {observer.state}</Text>
            {observer.last !== undefined ? (
              <Text dimColor> — {observer.last.slice(0, 40)}</Text>
            ) : null}
          </Text>
        </Box>
      ))}
    </Box>
  );
}

function capLines(text: string, limit: number): string {
  const lines = text.split('\n');
  if (lines.length <= limit) {
    return text;
  }
  return `${lines.slice(0, limit).join('\n')}\n… ${lines.length - limit} more lines`;
}

export function CardView({
  card,
  columns,
  rows = 40,
}: {
  card: Card;
  columns: number;
  rows?: number;
}): ReactElement {
  const resume =
    card.kind === 'resume'
      ? menuWindow(card.choices.length, card.selected)
      : null;
  // Box 3: the consent card windows a long hook list; `v` opens it whole.
  const hookBudget = Math.max(2, rows - 18);
  const hookHidden = card.kind === 'hook-consent' ? Math.max(0, card.lines.length - hookBudget) : 0;
  const listVisible = Math.max(3, rows - 8);
  const listStart =
    card.kind === 'hook-list'
      ? Math.min(card.offset, Math.max(0, card.lines.length - listVisible))
      : 0;
  return (
    <Box
      flexDirection="column"
      borderStyle="round"
      borderColor={
        card.kind === 'hook-consent' || card.kind === 'hook-list'
          ? 'red'
          : card.kind === 'approval'
            ? 'yellow'
            : card.kind === 'mode' ||
                card.kind === 'invocation' ||
                card.kind === 'grant' ||
                card.kind === 'outside' ||
                card.kind === 'memory'
              ? 'magenta'
              : 'cyan'
      }
      paddingX={1}
      marginTop={1}
    >
      {card.kind === 'approval' ? (
        <>
          {/* D49ba: the situation, built in core — never the tool's name. */}
          <Text bold>{card.heading}</Text>
          {card.preview !== undefined ? (
            <Text dimColor>{capLines(card.preview, 12)}</Text>
          ) : null}
          <OptionList options={card.options} selected={card.selected} />
          <Text dimColor>
            ↑↓ move · Enter answers · No declines and continues · Esc denies and stops the run
          </Text>
        </>
      ) : null}

      {card.kind === 'question' ? (
        <>
          <Text bold>
            {card.header ?? `Question ${card.index + 1}`}
            {card.total > 1 ? ` (${card.index + 1}/${card.total})` : ''}
          </Text>
          <Text>{card.question}</Text>
          {card.context !== undefined ? <Text dimColor>{card.context}</Text> : null}
          <OptionList
            options={card.options}
            selected={card.selected}
            recommended={card.recommended}
            multiple={card.multiple}
            toggled={card.toggled}
            allowOwnAnswer
            ownAnswer={card.selected === card.options.length}
          />
          {card.freeText ? (
            <Text>
              <Text color="cyan">Answer: </Text>
              {card.text}
              <Text inverse> </Text>
            </Text>
          ) : (
            <Text dimColor>↑↓ move · {card.multiple ? 'space toggles · ' : ''}Enter picks</Text>
          )}
        </>
      ) : null}

      {card.kind === 'stuck' ? (
        <>
          <Text bold>Plato looks stuck</Text>
          <Text>{card.message}</Text>
          <OptionList options={card.options} selected={card.selected} />
        </>
      ) : null}

      {card.kind === 'reveal' ? (
        <>
          <Text bold>Protected file</Text>
          <Text>
            Show {card.protectedPath} with its secret values replaced by placeholders?
          </Text>
          <OptionList options={card.options} selected={card.selected} />
        </>
      ) : null}

      {card.kind === 'memory' ? (
        <>
          <Text bold>Plato Memory</Text>
          <Text>{card.body}</Text>
          <OptionList options={card.options} selected={card.selected} />
          <Text dimColor>↑↓ move · Enter picks · Esc cancels</Text>
        </>
      ) : null}

      {card.kind === 'mode' ? (
        <>
          <Text bold>Switch Plato to {card.mode} mode?</Text>
          {/* The reason is the model's own writing, so it is drawn as text. */}
          <Text>{card.reason}</Text>
          <Text dimColor>{MODE_MEANING[card.mode]}</Text>
          <Text dimColor>Plato is in {card.current} mode now.</Text>
          <OptionList options={card.options} selected={card.selected} />
          {/* Box 3 (B-18): only the plan→edit switch carries this sentence. */}
          {card.foot !== undefined ? <Text dimColor>{card.foot}</Text> : null}
          <Text dimColor>↑↓ move · Enter picks · Esc stays in {card.current}</Text>
        </>
      ) : null}

      {card.kind === 'invocation' ? (
        <>
          <Text bold>Run this skill's command in edit mode?</Text>
          <Text>The skill {card.skill} needs this command:</Text>
          <Text dimColor>{card.command}</Text>
          <Text dimColor>{MODE_MEANING.edit}</Text>
          <Text dimColor>Plato is in plan mode now.</Text>
          <OptionList options={card.options} selected={card.selected} />
          <Text dimColor>↑↓ move · Enter picks · Esc stays in plan</Text>
        </>
      ) : null}

      {card.kind === 'grant' ? (
        <>
          {/* Box 2: core owns the title, the body, the warning and the options. */}
          <Text bold>{GRANT_CARD_TITLE}</Text>
          {card.body
            .split('\n')
            .filter((line) => line.length > 0)
            .map((line, index) => (
              <Text key={`${index}-${line}`} dimColor>
                {line}
              </Text>
            ))}
          {/* The host draws the icon; core owns the sentence (no glyph). */}
          {card.wholeShell ? (
            <Text color="yellow">⚠ {EVERY_SHELL_WARNING}</Text>
          ) : null}
          <OptionList options={card.options} selected={card.selected} />
          <Text dimColor>{GRANT_CARD_HINT}</Text>
        </>
      ) : null}

      {card.kind === 'hook-consent' ? (
        <>
          {/* Box 3: core owns every string; red belongs to this card alone. */}
          <Text bold>{HOOK_CARD_TITLE}</Text>
          <Text>{card.body}</Text>
          {/* Only the hook list is windowed, so the caution and the buttons
              stay on screen; `v` opens the whole list when lines are hidden. */}
          {(hookHidden > 0 ? card.lines.slice(0, hookBudget) : card.lines).map((line, index) => (
            <Text key={`${index}-${line}`}>{line}</Text>
          ))}
          {hookHidden > 0 ? (
            <Text dimColor>
              … {hookHidden} more lines. Press v to read them.
            </Text>
          ) : null}
          <Text color="red" bold>
            ⚠ {HOOK_CAUTION_LEAD}
          </Text>
          <Text color="red">{HOOK_CAUTION_BODY}</Text>
          <Text dimColor>{HOOK_CARD_FOOT}</Text>
          <OptionList options={card.options} selected={card.selected} />
          <Text dimColor>{GRANT_CARD_HINT}</Text>
        </>
      ) : null}

      {card.kind === 'hook-list' ? (
        <>
          <Text bold>
            All commands the skill "{card.skill}" will run
          </Text>
          {card.lines
            .slice(listStart, listStart + listVisible)
            .map((line, index) => (
              <Text key={`${index}-${line}`}>{line}</Text>
            ))}
          <Text dimColor>
            {card.lines.length > 0
              ? `${listStart + 1}–${Math.min(listStart + listVisible, card.lines.length)} of ${card.lines.length} · `
              : ''}
            ↑↓ scroll · Esc back to the card
          </Text>
        </>
      ) : null}

      {card.kind === 'model' ? (
        <>
          <Text bold>{card.title}</Text>
          {card.notes.map((note, index) => (
            <Text key={`${index}-${note}`} dimColor>
              {note}
            </Text>
          ))}
          <OptionList options={card.options} selected={card.selected} />
          <Text dimColor>↑↓ move · Enter picks · Esc closes</Text>
        </>
      ) : null}

      {card.kind === 'resume' && resume !== null ? (
        <>
          <Text bold>{card.title}</Text>
          {card.choices
            .slice(resume.start, resume.end)
            .map((choice, index) => {
              const active = resume.start + index === card.selected;
              return (
                <Text key={choice.id} color={active ? 'cyan' : undefined}>
                  {active ? '❯ ' : '  '}
                  {truncateToWidth(
                    `${choice.title} · ${choice.meta}`,
                    Math.max(20, columns - 6),
                  )}
                </Text>
              );
            })}
          <Text dimColor>
            {card.choices.length > 0
              ? `${resume.start + 1}–${resume.end} of ${card.choices.length} · `
              : ''}
            ↑↓ move · Enter switches · Esc closes
          </Text>
        </>
      ) : null}

      {card.kind === 'outside' ? (
        <>
          <Text bold>{card.title}</Text>
          {card.lines.map((line, index) => (
            <Text key={`${index}-${line}`}>{line}</Text>
          ))}
          <Text dimColor>{card.why}</Text>
          <OptionList options={card.options} selected={card.selected} />
          <Text dimColor>↑↓ move · Enter picks · Esc denies</Text>
        </>
      ) : null}

      {card.kind === 'skills' ? (
        <>
          <Text bold>{card.title}</Text>
          {card.lines.map((line, index) => (
            <Text key={`${index}-${line}`} dimColor>
              {line}
            </Text>
          ))}
          <OptionList options={card.options} selected={card.selected} />
          <Text dimColor>↑↓ move · Enter runs · Esc closes</Text>
        </>
      ) : null}
    </Box>
  );
}

function OptionList({
  options,
  selected,
  recommended,
  multiple = false,
  toggled,
  allowOwnAnswer = false,
  ownAnswer = false,
}: {
  options: string[];
  selected: number;
  recommended?: string;
  multiple?: boolean;
  toggled?: boolean[];
  allowOwnAnswer?: boolean;
  ownAnswer?: boolean;
}): ReactElement {
  return (
    <Box flexDirection="column">
      {options.map((option, index) => (
        <Text key={option} color={index === selected ? 'cyan' : undefined}>
          {index === selected ? '❯ ' : '  '}
          {multiple ? (toggled?.[index] === true ? '[x] ' : '[ ] ') : ''}
          {option}
          {option === recommended ? ' (recommended)' : ''}
        </Text>
      ))}
      {allowOwnAnswer ? (
        <Text color={ownAnswer ? 'cyan' : undefined}>
          {ownAnswer ? '❯ ' : '  '}
          Type your own answer…
        </Text>
      ) : null}
    </Box>
  );
}
