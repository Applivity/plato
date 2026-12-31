import { mkdirSync, readFileSync, readdirSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { randomBytes } from 'node:crypto';
import {
  INBOUND_MARKER,
  REPLY_MARKER,
  parseRawHistory,
  type CanonicalMessage,
  type Mode,
} from '@applivity/plato-core';
import { stripLeadingBom } from './bom.js';
import {
  withoutRawFoldSummaries,
  type ChatRow,
  type StoredAttachment,
} from './compaction.js';
import { EFFECTIVE_MEMORY_MODE, type MemoryMode, type Team } from './config.js';
import { platoHome, projectKey, type Env } from './paths.js';

/**
 * The CLI's session store (M5): `~/.plato/sessions/<project-key>/<id>.json`.
 *
 * Unlike runs and undo, this is the CLI's own store: a session is the
 * conversation the composer resumes, not the record of what a run did. One
 * file per session, atomic writes, mode 0600 — a conversation can quote a
 * secret even when the transcript schema is careful.
 */
export interface StoredSession {
  id: string;
  title: string;
  /**
   * True when the person named this conversation (`/title`). `titleFor` then
   * must not replace it on a save or a load (2026-12-01).
   */
  titleManual?: boolean;
  createdAt: string;
  updatedAt: string;
  model: string;
  mode: Mode;
  team: Team;
  /**
   * D49kp: every chat runs Full results, so a loaded session always reads as
   * 'full'. Older files may lack the field or say 'short'; the file's own
   * value still decides whether saved raw results are trusted.
   */
  memoryMode?: MemoryMode;
  history: { role: 'user' | 'assistant'; text: string }[];
  /**
   * The conversation as rows, including tool digests and any summary. Older
   * files have only `history`; that is read as message rows, so a session saved
   * before the log existed resumes unchanged.
   */
  log?: ChatRow[];
  /**
   * Fixed prompt overhead measured by the last run (base system prompt plus
   * offered tool definitions). The retained-memory figure is this plus the
   * history the log would send; saved so a resume shows the same number.
   */
  overheadTokens?: number;
  /**
   * Full results mode only: the exact canonical conversation (assistant tool
   * calls and raw tool result blocks included) replayed on the next run. The
   * row log stays the display/export record. Session files are mode 0600;
   * run JSONL stays metadata-only.
   */
  rawMessages?: CanonicalMessage[];
}

export function sessionsDir(root: string, env: Env = process.env): string {
  return join(platoHome(env), 'sessions', projectKey(root));
}

export function newSessionId(now = new Date()): string {
  const stamp = now.toISOString().replace(/[-:TZ.]/g, '').slice(0, 14);
  return `${stamp}-${randomBytes(2).toString('hex')}`;
}

export function createSession(
  model: string,
  mode: Mode,
  team: Team,
  now = new Date(),
  memoryMode: MemoryMode = EFFECTIVE_MEMORY_MODE,
): StoredSession {
  const at = now.toISOString();
  return {
    id: newSessionId(now),
    title: '',
    createdAt: at,
    updatedAt: at,
    model,
    mode,
    team,
    memoryMode,
    history: [],
  };
}

// D49cq: the marker and the header live in core, beside the transport, so every
// host writes the same words. Re-exported because `session.ts` imported them
// from here before the GUI hosts needed them.
export { INBOUND_MARKER };

/** The name a session shows in saved lists and in the live registry. */
export function titleFor(history: StoredSession['history']): string {
  // D49cq (amended): a reply is another session's words too, so it must not
  // become the conversation's name any more than a message does.
  const first = history.find(
    (entry) =>
      entry.role === 'user' &&
      !entry.text.startsWith(INBOUND_MARKER) &&
      !entry.text.startsWith(REPLY_MARKER),
  );
  if (first === undefined) {
    return '';
  }
  const line = first.text.replace(/\s+/g, ' ').trim();
  return line.length > 60 ? `${line.slice(0, 57)}…` : line;
}

export function saveSession(
  root: string,
  env: Env,
  session: StoredSession,
  now = new Date(),
): void {
  const dir = sessionsDir(root, env);
  mkdirSync(dir, { recursive: true, mode: 0o700 });
  session.updatedAt = now.toISOString();
  // A name the person gave wins over the one derived from the first message.
  if (session.titleManual !== true) {
    session.title = titleFor(session.history);
  }
  // Short notes never carry raw results, even when a caller left a stale copy
  // on the object: the file is the one place deletion must be complete.
  if (session.memoryMode !== 'full') {
    delete session.rawMessages;
  }
  const path = join(dir, `${session.id}.json`);
  const temporary = `${path}.tmp`;
  writeFileSync(temporary, `${JSON.stringify(session, null, 2)}\n`, { mode: 0o600 });
  renameSync(temporary, path);
}

/**
 * The attachments a saved message recorded. Read strictly: an image is a
 * pointer (its stored copy's name, the source path and digest, type, size) and
 * a text attachment is its exact body; anything that does not fit that shape is
 * dropped, not trusted. A row saved before the attachment store keeps the older
 * keys (`path`, `size`, `digest`) and is read into the same shape.
 */
function parseAttachments(value: unknown): StoredAttachment[] | undefined {
  if (!Array.isArray(value)) return undefined;
  const out: StoredAttachment[] = [];
  for (const entry of value) {
    if (typeof entry !== 'object' || entry === null) continue;
    const a = entry as Record<string, unknown>;
    if (a['kind'] === 'text') {
      if (typeof a['name'] === 'string' && typeof a['body'] === 'string') {
        out.push({
          kind: 'text',
          name: a['name'],
          body: a['body'],
          ...(typeof a['path'] === 'string' ? { path: a['path'] } : {}),
          ...(typeof a['size'] === 'number' ? { size: a['size'] } : {}),
        });
      }
      continue;
    }
    if (a['kind'] === 'pdf') {
      if (
        typeof a['path'] === 'string' &&
        typeof a['name'] === 'string' &&
        typeof a['size'] === 'number' &&
        typeof a['digest'] === 'string'
      ) {
        out.push({
          kind: 'pdf',
          path: a['path'],
          name: a['name'],
          size: a['size'],
          digest: a['digest'],
        });
      }
      continue;
    }
    if (a['kind'] !== 'image') continue;
    const mime = a['mime'];
    const known =
      mime === 'image/png' || mime === 'image/jpeg' || mime === 'image/webp' || mime === 'image/gif';
    if (!known || typeof a['name'] !== 'string') continue;
    const bytes = typeof a['bytes'] === 'number' ? a['bytes'] : a['size'];
    const sourcePath = typeof a['sourcePath'] === 'string' ? a['sourcePath'] : a['path'];
    const sourceSha256 =
      typeof a['sourceSha256'] === 'string' ? a['sourceSha256'] : a['digest'];
    if (
      typeof bytes !== 'number' ||
      typeof sourcePath !== 'string' ||
      typeof sourceSha256 !== 'string'
    ) {
      continue;
    }
    out.push({
      kind: 'image',
      ...(typeof a['storedName'] === 'string' ? { storedName: a['storedName'] } : {}),
      sourcePath,
      sourceSha256,
      name: a['name'],
      mime,
      ...(typeof a['width'] === 'number' ? { width: a['width'] } : {}),
      ...(typeof a['height'] === 'number' ? { height: a['height'] } : {}),
      bytes,
    });
  }
  return out.length === 0 ? undefined : out;
}

/**
 * The row log a newer session file carries. Unknown keys are dropped rather
 * than trusted: this file is on disk and a hand edit must not become a shape the
 * rest of the CLI did not expect.
 */
function parseLog(value: unknown): ChatRow[] | undefined {
  if (!Array.isArray(value)) return undefined;
  const rows: ChatRow[] = [];
  for (const entry of value) {
    if (typeof entry !== 'object' || entry === null) continue;
    const r = entry as Record<string, unknown>;
    const k = r['k'];
    if (k !== 'msg' && k !== 'tool' && k !== 'compact') continue;
    // Only a message row can carry attachments. The bytes field `images` is
    // request-time and is never read back from disk (D49n).
    const attachments = k === 'msg' ? parseAttachments(r['attachments']) : undefined;
    rows.push({
      k,
      ...(typeof r['text'] === 'string' ? { text: r['text'] } : {}),
      ...(r['cls'] === 'you' ||
      r['cls'] === 'bot' ||
      r['cls'] === 'in' ||
      r['cls'] === 'out' ||
      r['cls'] === 'work'
        ? { cls: r['cls'] }
        : {}),
      ...(typeof r['digest'] === 'string' ? { digest: r['digest'] } : {}),
      ...(typeof r['excerpt'] === 'string' ? { excerpt: r['excerpt'] } : {}),
      ...(typeof r['callId'] === 'string' ? { callId: r['callId'] } : {}),
      ...(typeof r['reason'] === 'string' ? { reason: r['reason'] } : {}),
      ...(typeof r['tool'] === 'string' ? { tool: r['tool'] } : {}),
      ...(typeof r['phase'] === 'string' ? { phase: r['phase'] } : {}),
      ...(typeof r['ok'] === 'boolean' ? { ok: r['ok'] } : {}),
      ...(typeof r['who'] === 'string' ? { who: r['who'] } : {}),
      ...(typeof r['to'] === 'string' ? { to: r['to'] } : {}),
      ...(typeof r['from'] === 'string' ? { from: r['from'] } : {}),
      ...(r['reply'] === true ? { reply: true } : {}),
      ...(r['rawFold'] === true ? { rawFold: true } : {}),
      ...(attachments === undefined ? {} : { attachments }),
    } as ChatRow);
  }
  return rows;
}

function parseSession(text: string): StoredSession | null {  try {
    const raw = JSON.parse(stripLeadingBom(text)) as unknown;
    if (typeof raw !== 'object' || raw === null) {
      return null;
    }
    const record = raw as Record<string, unknown>;
    if (typeof record['id'] !== 'string' || !Array.isArray(record['history'])) {
      return null;
    }
    const history: StoredSession['history'] = [];
    for (const entry of record['history'] as unknown[]) {
      if (typeof entry !== 'object' || entry === null) {
        continue;
      }
      const row = entry as Record<string, unknown>;
      const role = row['role'];
      const textValue = row['text'];
      if ((role === 'user' || role === 'assistant') && typeof textValue === 'string') {
        history.push({ role, text: textValue });
      }
    }
    // D49kp: Full results is the only mode a chat runs, so a file that says
    // 'short' (or has no mode) reads as full. The file's own value still
    // decides whether saved raw results are trusted: results under a short
    // label are stale and never read back.
    const storedMode: MemoryMode = record['memoryMode'] === 'full' ? 'full' : 'short';
    const parsedLog = parseLog(record['log']);
    const rawMessages =
      storedMode === 'full' ? parseRawHistory(record['rawMessages']) : undefined;
    // Raw-fold summary rows are full-mode only and only meaningful beside raw
    // history; a chat with no usable raw reads the real log.
    const log =
      parsedLog === undefined
        ? undefined
        : storedMode === 'full' && rawMessages !== undefined
          ? parsedLog
          : withoutRawFoldSummaries(parsedLog);
    return {
      id: record['id'],
      title: typeof record['title'] === 'string' ? record['title'] : '',
      ...(record['titleManual'] === true ? { titleManual: true } : {}),
      createdAt: typeof record['createdAt'] === 'string' ? record['createdAt'] : '',
      updatedAt: typeof record['updatedAt'] === 'string' ? record['updatedAt'] : '',
      model: typeof record['model'] === 'string' ? record['model'] : '',
      mode:
        record['mode'] === 'plan' || record['mode'] === 'auto' || record['mode'] === 'edit'
          ? record['mode']
          : 'edit',
      team:
        record['team'] === 'duo' || record['team'] === 'academy' ? record['team'] : 'solo',
      memoryMode: EFFECTIVE_MEMORY_MODE,
      history,
      ...(log === undefined ? {} : { log }),
      ...(rawMessages === undefined ? {} : { rawMessages }),
      ...(typeof record['overheadTokens'] === 'number' &&
      Number.isFinite(record['overheadTokens'])
        ? { overheadTokens: record['overheadTokens'] }
        : {}),
    };
  } catch {
    return null;
  }
}

/** Newest first. A malformed file is skipped: the store is a convenience. */
export function listSessions(root: string, env: Env = process.env): StoredSession[] {
  let names: string[];
  try {
    names = readdirSync(sessionsDir(root, env));
  } catch {
    return [];
  }
  const sessions: StoredSession[] = [];
  for (const name of names) {
    if (!name.endsWith('.json')) {
      continue;
    }
    try {
      const parsed = parseSession(
        readFileSync(join(sessionsDir(root, env), name), 'utf8'),
      );
      if (parsed !== null) {
        sessions.push(parsed);
      }
    } catch {
      // Unreadable: skip it.
    }
  }
  return sessions.sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
}

/** Accepts a full id or a unique prefix. */
export function loadSession(
  root: string,
  env: Env,
  idOrPrefix: string,
): StoredSession | null {
  const sessions = listSessions(root, env);
  const exact = sessions.find((session) => session.id === idOrPrefix);
  if (exact !== undefined) {
    return exact;
  }
  const matches = sessions.filter((session) => session.id.startsWith(idOrPrefix));
  return matches.length === 1 ? (matches[0] ?? null) : null;
}

export function latestSession(root: string, env: Env = process.env): StoredSession | null {
  return listSessions(root, env)[0] ?? null;
}

export function deleteSession(
  root: string,
  env: Env,
  idOrPrefix: string,
): boolean {
  const session = loadSession(root, env, idOrPrefix);
  if (session === null) {
    return false;
  }
  try {
    rmSync(join(sessionsDir(root, env), `${session.id}.json`));
    return true;
  } catch {
    return false;
  }
}
