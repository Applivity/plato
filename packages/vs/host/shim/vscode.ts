/**
 * M1 shim: the subset of the VS Code extension API that Plato uses, backed by
 * local files, an in-memory secret map, and a transport to the test host.
 *
 * This file is NOT a general VS Code emulator. It exists to prove that the
 * existing IDE host can run outside VS Code. The Visual Studio C# shell will
 * replace the transport with stdio JSON-RPC in M2.
 */
import {
  promises as fsp,
  closeSync,
  mkdirSync,
  openSync,
  readFileSync,
  renameSync,
  statSync,
  unlinkSync,
  writeFileSync,
  writeSync,
} from 'node:fs';
import { dirname, join, basename } from 'node:path';
import { pathToFileURL } from 'node:url';
import { createHash } from 'node:crypto';
import { DEFAULTS } from '../defaults.ts';
import {
  registerToolCallback,
  unregisterToolCallback,
  type LiveToolInvoke,
} from '../copilot-live.ts';

export interface ShimTransport {
  setHtml(html: string): void;
  post(msg: unknown): void;
  reveal(): void;
  /**
   * D49ik: an approval or a question card is waiting while this pane is not
   * the tab on screen. A notification (no reply); the shell flashes its
   * taskbar button and shows the message.
   */
  attention?(message: string): void;
  disposed(): void;
  request(method: string, params?: Record<string, unknown>): Promise<unknown>;
}

export interface ShimConfig {
  root: string;
  stateDir: string;
  settings: Record<string, unknown>;
  /** In-memory seed for the M1 spike. */
  secrets: Record<string, string>;
  /**
   * Credential Manager-backed store (M2). When present it replaces the
   * in-memory `secrets` map.
   */
  secretStore?: SecretStorageLike;
  /** Per-project chat log file (M2); defaults to stateDir/workspace-state.json. */
  workspaceStateFile?: string;
  /**
   * The archived-chat list shared by every Plato window of a project. Without
   * it the sessions key stays in the workspace file, as in the M1 spike.
   */
  sharedStateFile?: string;
  transport: ShimTransport;
}

/**
 * What this host can honour. The Visual Studio host gives each chat its own
 * window and relays through its own sidecar; sending needs no C# change.
 * `host` is not a rendering switch — it names this process in the live-session
 * registry, so a VS Code window can tell a Visual Studio window from a tab.
 */
export const __capabilities = {
  tabs: false,
  relay: true,
  noun: 'window',
  host: 'vs',
  // One surface per window: the header mark clears this conversation at once
  // (`newChat` with `fromHeader`), which the host archives to History. It must
  // never post `new-tab` — the Visual Studio window has no tab strip and no
  // `newTab` handler, so that message would do nothing at all.
  newChatTab: false,
} as const;

let config: ShimConfig | null = null;

/**
 * 2026-12-07: the editor selection the Visual Studio shell staged for
 * "Plato: Add to Chat". The shared command reads
 * `vscode.window.activeTextEditor`; the shell has no VS Code editor model, so
 * it sends the selection it read from the real text view and this module
 * presents it in that shape. It is set only for the duration of the command.
 */
export interface StagedSelection {
  path: string;
  /** 0-based, as VS Code's selection is. */
  startLine: number;
  endLine: number;
  startCharacter: number;
  endCharacter: number;
  body: string;
}

let stagedSelection: StagedSelection | null = null;

export function __setStagedSelection(next: StagedSelection | null): void {
  stagedSelection = next;
}

function cfg(): ShimConfig {
  if (config === null) {
    throw new Error('vscode shim: __configure() was not called');
  }
  return config;
}

function readJson(file: string): Record<string, unknown> {
  try {
    return JSON.parse(readFileSync(file, 'utf8')) as Record<string, unknown>;
  } catch {
    return {};
  }
}

function writeJson(file: string, data: unknown): void {
  mkdirSync(dirname(file), { recursive: true });
  const text = `${JSON.stringify(data, null, 2)}\n`;
  // A per-process temp name keeps two windows writing the same file from
  // renaming each other's temp file.
  const temporary = `${file}.${process.pid}.tmp`;
  writeFileSync(temporary, text);
  try {
    renameSync(temporary, file);
  } catch {
    writeFileSync(file, text);
    try {
      unlinkSync(temporary);
    } catch {
      // Best effort: the rename may already have consumed the temp file.
    }
  }
}

/* ------------------------------------------------------------------ events */

export class Disposable {
  constructor(private readonly fn?: () => void) {}
  dispose(): void {
    this.fn?.();
  }
  static from(...items: Disposable[]): Disposable {
    return new Disposable(() => items.forEach((item) => item.dispose()));
  }
}

export type Thenable<T> = PromiseLike<T>;

export type Event<T> = (
  listener: (e: T) => unknown,
  thisArgs?: unknown,
  disposables?: Disposable[],
) => Disposable;

export class EventEmitter<T> {
  private readonly listeners = new Set<(e: T) => unknown>();
  readonly event: Event<T> = (listener) => {
    this.listeners.add(listener);
    return new Disposable(() => this.listeners.delete(listener));
  };
  fire(e: T): void {
    for (const listener of [...this.listeners]) {
      listener(e);
    }
  }
  dispose(): void {
    this.listeners.clear();
  }
}

/* --------------------------------------------------------------------- uri */

export class Uri {
  constructor(
    readonly scheme: string,
    readonly path: string,
    readonly query = '',
    readonly fragment = '',
    readonly authority = '',
  ) {}

  get fsPath(): string {
    return this.path;
  }

  toString(): string {
    if (this.scheme === 'file') {
      return pathToFileURL(this.path).toString();
    }
    // D49ij: a web URI keeps its host, query and fragment, so the address the
    // host parsed for env.openExternal is the one the reply gave.
    const query = this.query.length > 0 ? `?${this.query}` : '';
    const fragment = this.fragment.length > 0 ? `#${this.fragment}` : '';
    return `${this.scheme}://${this.authority}${this.path}${query}${fragment}`;
  }

  with(change: {
    scheme?: string;
    path?: string;
    query?: string;
    fragment?: string;
    authority?: string;
  }): Uri {
    return new Uri(
      change.scheme ?? this.scheme,
      change.path ?? this.path,
      change.query ?? this.query,
      change.fragment ?? this.fragment,
      change.authority ?? this.authority,
    );
  }

  static file(path: string): Uri {
    return new Uri('file', path);
  }

  static joinPath(uri: Uri, ...parts: string[]): Uri {
    return Uri.file(join(uri.fsPath, ...parts));
  }

  static parse(value: string): Uri {
    const url = new URL(value);
    const scheme = url.protocol.replace(/:$/, '');
    return new Uri(
      scheme,
      // A file URI carries a file path the shim reads from disk; a web URI's
      // path stays as written (still percent-encoded), as VS Code's does.
      scheme === 'file' ? decodeURIComponent(url.pathname) : url.pathname,
      url.search.replace(/^\?/, ''),
      url.hash.replace(/^#/, ''),
      url.host,
    );
  }
}

/**
 * A URI whose text is the data URL itself. A Visual Studio page is loaded with
 * NavigateToString, so its origin is opaque and Chromium refuses a `file:`
 * image inside it whatever the CSP allows; `data:` is the one image source that
 * needs no host-side plumbing. `thumbUri` builds these for thumbnails.
 */
class DataUri extends Uri {
  constructor(private readonly url: string) {
    super('data', url);
  }
  toString(): string {
    return this.url;
  }
}

/**
 * The "this host offers no preview" URI. The page skips an entry whose `thumb`
 * is falsy, so the path stays a plain clickable link — the same thing VS Code
 * shows when it has no resource URI to give.
 */
class NoThumbUri extends Uri {
  constructor() {
    super('data', '');
  }
  toString(): string {
    return '';
  }
}

export class RelativePattern {
  constructor(
    readonly base: string | Uri,
    readonly pattern: string,
  ) {}
  get baseUri(): Uri {
    return typeof this.base === 'string' ? Uri.file(this.base) : this.base;
  }
}

/* ------------------------------------------------------------- ui objects */

export class ThemeIcon {
  constructor(
    readonly id: string,
    readonly color?: unknown,
  ) {}
}

export class TreeItem {
  label?: string;
  collapsibleState?: number;
  command?: unknown;
  iconPath?: unknown;
  contextValue?: string;
  description?: string;
  tooltip?: string;
  resourceUri?: Uri;
  constructor(label?: string, collapsibleState?: number) {
    this.label = label;
    this.collapsibleState = collapsibleState;
  }
}

export const TreeItemCollapsibleState = {
  None: 0,
  Collapsed: 1,
  Expanded: 2,
} as const;

export const ViewColumn = {
  Active: -1,
  Beside: -2,
  One: 1,
  Two: 2,
  Three: 3,
} as const;

export const ConfigurationTarget = {
  Global: 1,
  Workspace: 2,
  WorkspaceFolder: 3,
} as const;

export const DiagnosticSeverity = {
  Error: 0,
  Warning: 1,
  Information: 2,
  Hint: 3,
} as const;

export const FileType = {
  Unknown: 0,
  File: 1,
  Directory: 2,
  SymbolicLink: 64,
} as const;

export class TabInputText {
  constructor(readonly uri: Uri) {}
}

export type Tab = {
  label: string;
  input?: unknown;
};

export interface TreeDataProvider<T> {
  onDidChangeTreeData?: Event<void | T | undefined | null>;
  getTreeItem(element: T): TreeItem | Thenable<TreeItem>;
  getChildren(element?: T): ProviderResult<T[]>;
  getParent?(element: T): ProviderResult<T>;
}

export type ProviderResult<T> =
  | T
  | undefined
  | null
  | Thenable<T | undefined | null>;

/* ---------------------------------------------------------------- defaults */

const configChanged = new EventEmitter<{
  affectsConfiguration(section: string): boolean;
}>();

export class WorkspaceConfiguration {
  constructor(private readonly section: string) {}

  private full(key: string): string {
    return this.section.length > 0 ? `${this.section}.${key}` : key;
  }

  get<T>(key: string, defaultValue?: T): T {
    const full = this.full(key);
    const value =
      config !== null && full in config.settings
        ? config.settings[full]
        : full in DEFAULTS
          ? DEFAULTS[full]
          : defaultValue;
    return value as T;
  }

  has(key: string): boolean {
    const full = this.full(key);
    return (config !== null && full in config.settings) || full in DEFAULTS;
  }

  inspect<T>(key: string): {
    key: string;
    defaultValue?: T;
    globalValue?: T;
    workspaceValue?: T;
    workspaceFolderValue?: T;
  } {
    const full = this.full(key);
    return {
      key: full,
      defaultValue: DEFAULTS[full] as T | undefined,
      globalValue: (config?.settings[full] ?? undefined) as T | undefined,
    };
  }

  async update(
    key: string,
    value: unknown,
    _target?: number,
  ): Promise<void> {
    const c = cfg();
    c.settings[this.full(key)] = value;
    writeJson(join(c.stateDir, 'settings.json'), c.settings);
    configChanged.fire({
      affectsConfiguration: (section: string) =>
        section === 'plato' || section.startsWith('plato.'),
    });
  }
}

/* ------------------------------------------------------------------ memento */

class Memento {
  private data: Record<string, unknown>;
  constructor(private readonly file: string) {
    this.data = readJson(file);
  }
  get<T>(key: string, defaultValue?: T): T {
    return (key in this.data ? this.data[key] : defaultValue) as T;
  }
  async update(key: string, value: unknown): Promise<void> {
    if (value === undefined) {
      delete this.data[key];
    } else {
      this.data[key] = value;
    }
    writeJson(this.file, this.data);
  }
  keys(): readonly string[] {
    return Object.keys(this.data);
  }
}

/**
 * Test seam: runs after the shared file has been read and before it is
 * written, while the lock is held. Production leaves it null.
 */
export type SharedWriteHook = () => Promise<void> | void;

let sharedWriteHook: SharedWriteHook | null = null;

export function __setSharedWriteHook(hook: SharedWriteHook | null): void {
  sharedWriteHook = hook;
}

const SHARED_LOCK_STALE_MS = 5_000;
const SHARED_LOCK_WAIT_MS = 10_000;

function lockPathFor(file: string): string {
  return file.replace(/\.json$/i, '') + '.lock';
}

function pause(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

/**
 * One writer at a time around a shared file. `wx` is an exclusive create on
 * both Windows and macOS. A lock older than five seconds is treated as
 * abandoned and broken; a live writer holds it for milliseconds.
 */
async function withSharedLock<T>(
  file: string,
  action: () => Promise<T>,
): Promise<T> {
  const lock = lockPathFor(file);
  const token = `${process.pid}:${Math.random().toString(36).slice(2)}`;
  const deadline = Date.now() + SHARED_LOCK_WAIT_MS;
  let handle: number;
  for (;;) {
    try {
      handle = openSync(lock, 'wx');
      break;
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'EEXIST') {
        throw error;
      }

      try {
        if (Date.now() - statSync(lock).mtimeMs > SHARED_LOCK_STALE_MS) {
          unlinkSync(lock);
          continue;
        }
      } catch {
        // The lock disappeared between the open and the stat; retry.
      }

      if (Date.now() >= deadline) {
        throw new Error(`shared chats: timed out waiting for ${lock}`);
      }

      await pause(10 + Math.floor(Math.random() * 20));
    }
  }

  let wroteToken = false;
  try {
    writeSync(handle, token);
    wroteToken = true;
  } finally {
    closeSync(handle);
  }

  try {
    return await action();
  } finally {
    try {
      if (!wroteToken || readFileSync(lock, 'utf8') === token) {
        unlinkSync(lock);
      }
    } catch {
      // Already released, or broken as stale by another writer.
    }
  }
}

/**
 * The extension writes every workspace value through one object. Two Plato
 * windows share the archived-chat list but not the live log, so the sessions
 * key is routed to a shared file and merged by chat id. Without the merge a
 * window that archived later would replace the whole list with its own copy
 * and the other window's chats would vanish from History.
 *
 * The read-modify-write runs under an inter-process lock. The old code checked
 * only its own ids after writing; a peer that wrote between the read and the
 * write was silently dropped. The check now also requires every id that was in
 * the file before the merge, and those entries are carried into the next
 * attempt if any of them vanishes.
 *
 * The merge alone restored anything a window had just deleted: incoming was
 * merged with `existing`, so a chat removed from this window's list came back
 * from disk. A deletion is now a tombstone — an id this window had seen and no
 * longer lists — and the merge drops tombstoned ids from `incoming` and from
 * `existing` alike. Tombstones live beside the list in the same file, are
 * shared by every window, and are pruned after a week.
 */
export class WorkspaceMemento {
  private static readonly SharedKey = 'plato.chatSessions';
  /** Removed ids, as {id: ISO timestamp}. Internal to the shared file. */
  private static readonly DeletedKey = 'plato.chatSessions.deleted';
  private static readonly TombstoneMs = 7 * 24 * 60 * 60 * 1000;

  private readonly local: Memento;
  /**
   * The ids this window has listed. An id that leaves this set on an update is
   * a deletion by THIS window, and only then is it tombstoned — a peer's chat
   * that this window never saw must survive its "Delete all".
   */
  private seen = new Set<string>();

  constructor(
    localFile: string,
    private readonly sharedFile?: string,
  ) {
    this.local = new Memento(localFile);
  }

  private get isShared(): boolean {
    return this.sharedFile !== undefined;
  }

  get<T>(key: string, defaultValue?: T): T {
    if (!this.isShared || key !== WorkspaceMemento.SharedKey) {
      return this.local.get(key, defaultValue);
    }

    // Re-read rather than cache: another window may have archived since this
    // one started, and History must show it.
    const shared = readJson(this.sharedFile!);
    const list = key in shared ? shared[key] : defaultValue;
    if (Array.isArray(list)) {
      this.seen = new Set(
        (list as Array<{ id?: unknown }>).map((entry) => String(entry?.id)),
      );
    }
    return list as T;
  }

  async update(key: string, value: unknown): Promise<void> {
    if (!this.isShared || key !== WorkspaceMemento.SharedKey) {
      await this.local.update(key, value);
      return;
    }

    const file = this.sharedFile!;
    const incoming = Array.isArray(value)
      ? (value as Array<{ id?: unknown }>)
      : [];

    await withSharedLock(file, async () => {
      let carry: Array<{ id?: unknown }> = [];
      for (let attempt = 0; attempt < 4; attempt++) {
        const disk = readJson(file);
        const existing = Array.isArray(disk[key])
          ? (disk[key] as Array<{ id?: unknown }>)
          : [];
        const incomingIds = new Set(incoming.map((entry) => entry?.id));
        const carryIds = new Set(carry.map((entry) => entry?.id));

        // Tombstones: prune the old ones, then add this window's removals.
        const now = Date.now();
        const floor = now - WorkspaceMemento.TombstoneMs;
        const stored =
          disk[WorkspaceMemento.DeletedKey] !== null &&
          typeof disk[WorkspaceMemento.DeletedKey] === 'object'
            ? (disk[WorkspaceMemento.DeletedKey] as Record<string, unknown>)
            : {};
        const deleted: Record<string, string> = {};
        for (const [id, at] of Object.entries(stored)) {
          const when = typeof at === 'string' ? Date.parse(at) : NaN;
          if (Number.isFinite(when) && when >= floor) {
            deleted[id] = at as string;
          }
        }
        for (const id of this.seen) {
          if (!incomingIds.has(id)) {
            deleted[id] = new Date(now).toISOString();
          }
        }
        const deletedIds = new Set(Object.keys(deleted));

        const merged = [
          ...incoming.filter((entry) => !deletedIds.has(String(entry?.id))),
          ...carry.filter(
            (entry) =>
              !incomingIds.has(entry?.id) &&
              !deletedIds.has(String(entry?.id)),
          ),
          ...existing.filter(
            (entry) =>
              !incomingIds.has(entry?.id) &&
              !carryIds.has(entry?.id) &&
              !deletedIds.has(String(entry?.id)),
          ),
        ];

        if (sharedWriteHook !== null) {
          await sharedWriteHook();
        }

        writeJson(file, {
          ...disk,
          [key]: merged,
          [WorkspaceMemento.DeletedKey]: deleted,
        });

        const check = readJson(file);
        const written = Array.isArray(check[key])
          ? (check[key] as Array<{ id?: unknown }>)
          : [];
        const writtenIds = new Set(written.map((entry) => entry?.id));
        const tombstoned = new Set(
          Object.keys(
            (check[WorkspaceMemento.DeletedKey] ?? {}) as Record<string, unknown>,
          ),
        );
        const kept = (entry: { id?: unknown }): boolean =>
          writtenIds.has(entry?.id) || tombstoned.has(String(entry?.id));
        const ownIdsKept = incoming.every(kept);
        const carriedKept = carry.every(kept);
        const priorKept = existing.every(kept);
        if (ownIdsKept && carriedKept && priorKept) {
          // This window's list is now exactly `incoming`: an id it no longer
          // lists is a deletion for this window, not for a peer.
          this.seen = new Set(incoming.map((entry) => String(entry?.id)));
          return;
        }

        // A writer that did not honour the lock removed an entry. Carry it
        // into the next attempt, which re-reads and merges again.
        const missing = existing.filter(
          (entry) => !writtenIds.has(entry?.id),
        );
        for (const entry of missing) {
          if (
            !carryIds.has(entry?.id) &&
            !incomingIds.has(entry?.id) &&
            !tombstoned.has(String(entry?.id))
          ) {
            carry.push(entry);
            carryIds.add(entry?.id);
          }
        }
      }

      throw new Error('shared chats: the merge could not be verified');
    });
  }

  keys(): readonly string[] {
    const keys = new Set(this.local.keys());
    if (this.isShared) {
      for (const key of Object.keys(readJson(this.sharedFile!))) {
        // The tombstone map is internal bookkeeping, not a workspace value.
        if (key !== WorkspaceMemento.DeletedKey) {
          keys.add(key);
        }
      }
    }
    return [...keys];
  }
}

class SecretStorage {
  private readonly data: Record<string, string>;
  readonly onDidChange = new EventEmitter<{ key: string }>().event;
  constructor(seed: Record<string, string>) {
    this.data = { ...seed };
  }
  async get(key: string): Promise<string | undefined> {
    return this.data[key];
  }
  async store(key: string, value: string): Promise<void> {
    this.data[key] = value;
  }
  async delete(key: string): Promise<void> {
    delete this.data[key];
  }
}

/* ------------------------------------------------------------------ panel */

/**
 * The largest image a thumbnail will inline. A thumbnail draws at about 64 px;
 * inlining the whole file is only worth it while the bytes stay small. At the
 * tool's 3 MB cap a reply naming four screenshots would put up to 12 MB into
 * the page to draw four small squares, so above half a megabyte the host says
 * it has no preview instead and the path stays a clickable link — the click
 * still opens the full image in the Visual Studio image editor.
 */
const THUMB_MAX_BYTES = 512 * 1024;

/**
 * The image types the chat draws. The shell asks for a thumbnail only for a
 * file it sniffed as one of core's IMAGE_EXTENSIONS; this copy exists because
 * the Visual Studio bundle does not reach the core package, and a file this
 * cannot name keeps its plain URI.
 */
function imageMimeOf(buf: Buffer): string | null {
  if (
    buf.length >= 8 &&
    buf.readUInt32BE(0) === 0x89504e47 &&
    buf.readUInt32BE(4) === 0x0d0a1a0a
  ) {
    return 'image/png';
  }
  if (buf.length >= 3 && buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) {
    return 'image/jpeg';
  }
  if (buf.length >= 6 && buf.toString('ascii', 0, 3) === 'GIF') {
    return 'image/gif';
  }
  if (
    buf.length >= 12 &&
    buf.toString('ascii', 0, 4) === 'RIFF' &&
    buf.toString('ascii', 8, 12) === 'WEBP'
  ) {
    return 'image/webp';
  }
  return null;
}

/**
 * D49dj: the URI the page loads a thumbnail from. In VS Code that is a webview
 * resource URI under `cspSource`. A Visual Studio page is loaded with
 * NavigateToString, so its origin is opaque: Chromium blocks a `file:`
 * subresource there no matter what the CSP says, and there is no resource root
 * to serve it from. So an image small enough to inline is read here, inside the
 * page's own hint budget, and handed to the page as a data URI; the panel
 * reports `data:` as its `cspSource` so the page's `img-src` matches.
 * Everything else gets no preview: too large to inline, unreadable, or not an
 * image this can name — the path stays a link and the click still opens it.
 */
function thumbUri(uri: Uri): Uri {
  if (uri.scheme !== 'file') return new NoThumbUri();
  let data: Buffer;
  try {
    if (statSync(uri.fsPath).size > THUMB_MAX_BYTES) return new NoThumbUri();
    data = readFileSync(uri.fsPath);
  } catch {
    return new NoThumbUri();
  }
  const mime = imageMimeOf(data);
  return mime === null
    ? new NoThumbUri()
    : new DataUri(`data:${mime};base64,${data.toString('base64')}`);
}

export interface DisposeOptions {
  keepState?: boolean;
}

class WebviewPanelImpl {
  readonly webview: {
    html: string;
    options: unknown;
    cspSource: string;
    asWebviewUri(uri: Uri): Uri;
    postMessage(msg: unknown): Promise<boolean>;
    onDidReceiveMessage(cb: (msg: any) => unknown): Disposable;
  };
  readonly onDidDispose: Event<DisposeOptions | undefined>;

  private html = '';
  private receive: ((msg: any) => unknown) | null = null;
  private readonly disposeListeners = new Set<(e?: DisposeOptions) => unknown>();
  private disposal: Promise<void> | null = null;

  constructor(
    readonly viewType: string,
    readonly title: string,
    readonly viewColumn: number,
    readonly options: unknown,
  ) {
    const self = this;
    this.onDidDispose = (listener) => {
      this.disposeListeners.add(listener);
      return new Disposable(() => {
        this.disposeListeners.delete(listener);
      });
    };
    this.webview = {
      get html(): string {
        return self.html;
      },
      set html(value: string) {
        self.html = value;
        cfg().transport.setHtml(value);
      },
      options,
      // D49dj: a thumbnail is inlined as a data URI (see `thumbUri`), so this
      // is the source the page's `img-src` must allow. There is no resource
      // root in the Visual Studio page; `options.localResourceRoots` is read
      // by the shell and ignored here on purpose.
      cspSource: 'data:',
      asWebviewUri(uri: Uri): Uri {
        return thumbUri(uri);
      },
      async postMessage(msg: unknown): Promise<boolean> {
        cfg().transport.post(msg);
        return true;
      },
      onDidReceiveMessage(cb: (msg: any) => unknown): Disposable {
        self.receive = cb;
        return new Disposable(() => {
          if (self.receive === cb) self.receive = null;
        });
      },
    };
  }

  /**
   * D49ik: whether this pane is the tab on screen, as the shell reports it
   * (`panel.visible`). The shared host asks this before it raises an
   * attention notice, so a hidden tab reaches `notifyAttention`. Until the
   * shell says otherwise the pane counts as shown.
   */
  get active(): boolean {
    return panelVisible;
  }
  get visible(): boolean {
    return panelVisible;
  }

  reveal(): void {
    cfg().transport.reveal();
  }

  /**
   * D49ik: an approval or a question card is waiting in this chat while the
   * pane is not on screen. Forwarded to the shell as `panel.attention`; the
   * shell owns the flash and the notice. Visual Studio's information message
   * is a modal dialog, so it is never used here.
   */
  notifyAttention(message: string): void {
    if (typeof message !== 'string' || message.length === 0) return;
    cfg().transport.attention?.(message);
  }

  /**
   * Disposes the panel and resolves only after every listener has finished.
   * The chat host's listener cancels and awaits the run and then archives the
   * chat; the shell uses this promise to know it may stop the sidecar. The
   * first call fixes keepState: false is the default explicit close and
   * clears the tab's workspace state; true keeps it for the next launch.
   */
  disposeAsync(keepState = false): Promise<void> {
    return (this.disposal ??= this.disposeCoreAsync(keepState));
  }

  private async disposeCoreAsync(keepState: boolean): Promise<void> {
    const options: DisposeOptions = { keepState };
    const results = [...this.disposeListeners].map((listener) => listener(options));
    this.disposeListeners.clear();
    await Promise.all(results.map((result) => Promise.resolve(result)));
    cfg().transport.disposed();
  }

  dispose(): void {
    void this.disposeAsync(false);
  }

  receiveMessage(msg: unknown): void {
    void this.receive?.(msg);
  }
}

let livePanel: WebviewPanelImpl | null = null;

/**
 * D49ik: the pane's on-screen state. The shell reports it with the
 * `panel.visible` notification (the tool window's show/hide events).
 */
let panelVisible = true;

export function __setPanelVisible(visible: boolean): void {
  panelVisible = visible;
}

/* ---------------------------------------------------------------- workspace */

function pathOf(uri: Uri | string): string {
  return typeof uri === 'string' ? uri : uri.fsPath;
}

/** `vscode.open` is given a Uri by the shell; a plain path is accepted too. */
function openPathOf(target: unknown): string {
  if (typeof target === 'string') return target;
  const fsPath = (target as { fsPath?: unknown } | null)?.fsPath;
  return typeof fsPath === 'string' ? fsPath : '';
}

/** A folder or a path that is gone opens nothing, as `vscode.open` would. */
function existingFile(path: string): boolean {
  try {
    return statSync(path).isFile();
  } catch {
    return false;
  }
}

export interface MementoLike {
  get<T>(key: string, defaultValue?: T): T;
  update(key: string, value: unknown): Promise<void>;
  keys(): readonly string[];
}

export interface SecretStorageLike {
  get(key: string): Promise<string | undefined>;
  store(key: string, value: string): Promise<void>;
  delete(key: string): Promise<void>;
}

export interface ExtensionContext {
  subscriptions: Disposable[];
  workspaceState: MementoLike;
  globalState: MementoLike;
  secrets: SecretStorageLike;
  extensionUri: Uri;
  extensionPath: string;
  asAbsolutePath(relative: string): string;
  storageUri: Uri;
  globalStorageUri: Uri;
  logUri: Uri;
  extensionMode: number;
}

export interface WebviewPanel {
  webview: {
    html: string;
    options: unknown;
    cspSource: string;
    asWebviewUri(uri: Uri): Uri;
    postMessage(msg: unknown): Promise<boolean>;
    onDidReceiveMessage(cb: (msg: any) => unknown): Disposable;
  };
  reveal(viewColumn?: number, preserveFocus?: boolean): void;
  /** D49ik: the shared host's optional attention hook (Visual Studio only). */
  notifyAttention?(message: string): void;
  onDidDispose: Event<DisposeOptions | undefined>;
  dispose(): void;
}

export interface FileSystemWatcher {
  onDidChange: Event<Uri>;
  onDidCreate: Event<Uri>;
  onDidDelete: Event<Uri>;
  dispose(): void;
}

export interface WorkspaceApi {
  workspaceFolders: Array<{ uri: Uri; name: string; index: number }>;
  /**
   * 2026-12-07: the shim's workspace root is the open solution/folder. The
   * shared Add to Chat command asks these two to build a relative label; both
   * are also what VS Code returns for the open folder.
   */
  getWorkspaceFolder(
    uri: Uri | string,
  ): { uri: Uri; name: string; index: number } | undefined;
  asRelativePath(uri: Uri | string, includeWorkspaceFolder?: boolean): string;
  getConfiguration(section?: string): WorkspaceConfiguration;
  onDidChangeConfiguration: Event<{
    affectsConfiguration(section: string): boolean;
  }>;
  fs: {
    stat(uri: Uri | string): Promise<{
      type: number;
      ctime: number;
      mtime: number;
      size: number;
    }>;
    readFile(uri: Uri | string): Promise<Uint8Array>;
    writeFile(uri: Uri | string, content: Uint8Array): Promise<void>;
    createDirectory(uri: Uri | string): Promise<void>;
    delete(
      uri: Uri | string,
      options?: { recursive?: boolean },
    ): Promise<void>;
    readDirectory(uri: Uri | string): Promise<Array<[string, number]>>;
  };
  createFileSystemWatcher(
    pattern: string | RelativePattern,
  ): FileSystemWatcher;
  openTextDocument(uri: Uri | string): Promise<{
    uri: Uri;
    /** What VS Code reports for the document's language. */
    languageId: string;
    getText(): Promise<string>;
    lineCount: number;
  }>;
}

export const workspace: WorkspaceApi = {
  workspaceFolders: [] as Array<{ uri: Uri; name: string; index: number }>,

  getWorkspaceFolder(uri: Uri | string): { uri: Uri; name: string; index: number } | undefined {
    const file = pathOf(uri).replaceAll('\\', '/');
    const root = (config?.root ?? '').replaceAll('\\', '/');
    if (root.length === 0 || (file !== root && !file.startsWith(root + '/'))) {
      return undefined;
    }
    return { uri: Uri.file(root), name: basename(root), index: 0 };
  },

  asRelativePath(uri: Uri | string, includeWorkspaceFolder?: boolean): string {
    // Both sides use '/' so the same rule holds on Windows, where the buffer
    // path arrives with backslashes but the chip must read like a VS Code
    // relative path.
    const file = pathOf(uri).replaceAll('\\', '/');
    const root = (config?.root ?? '').replaceAll('\\', '/');
    if (root.length === 0 || (file !== root && !file.startsWith(root + '/'))) {
      return file;
    }
    const relative = file === root ? '' : file.slice(root.length + 1);
    return includeWorkspaceFolder === true
      ? basename(root) + (relative.length > 0 ? '/' + relative : '')
      : relative;
  },

  getConfiguration(section = ''): WorkspaceConfiguration {
    return new WorkspaceConfiguration(section);
  },

  onDidChangeConfiguration: configChanged.event,

  fs: {
    async stat(uri: Uri | string) {
      const stat = await fsp.stat(pathOf(uri));
      return {
        type: stat.isDirectory() ? FileType.Directory : FileType.File,
        ctime: stat.ctimeMs,
        mtime: stat.mtimeMs,
        size: stat.size,
      };
    },
    async readFile(uri: Uri | string) {
      return await fsp.readFile(pathOf(uri));
    },
    async writeFile(uri: Uri | string, content: Uint8Array) {
      await fsp.writeFile(pathOf(uri), content);
    },
    async createDirectory(uri: Uri | string) {
      await fsp.mkdir(pathOf(uri), { recursive: true });
    },
    async delete(uri: Uri | string, options?: { recursive?: boolean }) {
      await fsp.rm(pathOf(uri), { recursive: options?.recursive ?? false });
    },
    async readDirectory(uri: Uri | string) {
      const entries = await fsp.readdir(pathOf(uri), { withFileTypes: true });
      return entries.map((entry) => [
        entry.name,
        entry.isDirectory() ? FileType.Directory : FileType.File,
      ]);
    },
  },

  createFileSystemWatcher(_pattern: unknown) {
    const change = new EventEmitter<Uri>();
    const create = new EventEmitter<Uri>();
    const remove = new EventEmitter<Uri>();
    return {
      onDidChange: change.event,
      onDidCreate: create.event,
      onDidDelete: remove.event,
      dispose() {
        change.dispose();
        create.dispose();
        remove.dispose();
      },
    };
  },

  async openTextDocument(uri: Uri | string) {
    const file = pathOf(uri);
    return {
      uri: typeof uri === 'string' ? Uri.file(uri) : uri,
      languageId: languageOf(file),
      getText: async () => readFileSync(file, 'utf8'),
      lineCount: 0,
    };
  },
};

/**
 * The language id VS Code would assign, for the extensions these tests use.
 * Not a general mapping — the host code only needs a stable id per kind of
 * file, and `plaintext` is what VS Code says for anything it has no language
 * for.
 */
const LANGUAGE_BY_EXTENSION: Record<string, string> = {
  '.ts': 'typescript',
  '.tsx': 'typescriptreact',
  '.js': 'javascript',
  '.mjs': 'javascript',
  '.py': 'python',
  '.md': 'markdown',
  '.json': 'json',
  '.txt': 'plaintext',
};

function languageOf(file: string): string {
  const dot = file.lastIndexOf('.');
  return dot < 0 ? 'plaintext' : (LANGUAGE_BY_EXTENSION[file.slice(dot).toLowerCase()] ?? 'plaintext');
}

/**
 * Test hook for "a language server answered": with
 * PLATO_SHIM_DIAGNOSTIC_SUFFIX set, a file whose path ends with that suffix
 * publishes one error when the editor is SHOWN it. That is the measured
 * behaviour a language server has, and it is the only way a test can tell
 * "checked and found" from "nobody looked".
 */
const publishedDiagnostics = new Set<string>();
const diagListeners = new Set<(e: { uris: Uri[] }) => void>();

function publishOnShow(file: string): void {
  const suffix = process.env['PLATO_SHIM_DIAGNOSTIC_SUFFIX'] ?? '';
  if (suffix.length === 0 || !file.endsWith(suffix)) return;
  publishedDiagnostics.add(file);
  const uris = [Uri.file(file)];
  for (const cb of diagListeners) cb({ uris });
}

/* ------------------------------------------------------------------- window */

export interface Diagnostic {
  message: string;
  severity: number;
  source?: string;
  code?: string | number;
  range: {
    start: { line: number; character: number };
    end: { line: number; character: number };
  };
}

export interface LanguagesApi {
  getDiagnostics(uri?: Uri): Diagnostic[];
  onDidChangeDiagnostics(cb: (e: { uris: Uri[] }) => void): Disposable;
  createDiagnosticCollection(): any;
}

export interface WindowApi {
  /**
   * 2026-12-07: present only while the Visual Studio shell runs
   * "Plato: Add to Chat" with a captured selection (see __setStagedSelection).
   */
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  readonly activeTextEditor: any;
  createWebviewPanel(
    viewType: string,
    title: string,
    viewColumn: number,
    options: unknown,
  ): WebviewPanel;
  createTreeView(
    id: string,
    options?: unknown,
  ): {
    onDidChangeVisibility: Event<{ visible: boolean }>;
    dispose(): void;
  };
  showQuickPick<T>(
    items: readonly T[],
    options?: { placeHolder?: string; [key: string]: unknown },
  ): Promise<T | undefined>;
  showInputBox(options?: {
    prompt?: string;
    password?: boolean;
    ignoreFocusOut?: boolean;
    [key: string]: unknown;
  }): Promise<string | undefined>;
  showOpenDialog(options?: unknown): Promise<Uri[] | undefined>;
  showInformationMessage(
    message: string,
    ...actions: Array<string | { modal?: boolean; [key: string]: unknown }>
  ): Promise<string | undefined>;
  showErrorMessage(
    message: string,
    ...actions: Array<string | { modal?: boolean; [key: string]: unknown }>
  ): Promise<string | undefined>;
  showWarningMessage(
    message: string,
    ...actions: Array<string | { modal?: boolean; [key: string]: unknown }>
  ): Promise<string | undefined>;
  showTextDocument(
    documentOrUri: any,
    options?: unknown,
  ): Promise<unknown>;
  tabGroups: {
    activeTabGroup: {
      activeTab: Tab | undefined;
    };
  };
}

function quickPickLabels(items: readonly unknown[]): Array<{
  label: string;
  description?: string;
  detail?: string;
}> {
  return items.map((item) => {
    if (typeof item === 'string') {
      return { label: item };
    }
    const source = (item ?? {}) as {
      label?: unknown;
      description?: unknown;
      detail?: unknown;
    };
    return {
      label: String(source.label ?? ''),
      ...(typeof source.description === 'string'
        ? { description: source.description }
        : {}),
      ...(typeof source.detail === 'string' ? { detail: source.detail } : {}),
    };
  });
}

function stringParam(value: unknown): string | undefined {
  return typeof value === 'string' ? value : undefined;
}

/**
 * A UI request the host could not answer is a cancel, not a failure the
 * extension must handle. A timeout is the host's; VS Code's dialogs are all
 * cancellable, so the shim reports the same "no answer" the user would give.
 */
async function uiRequest(
  method: string,
  params: Record<string, unknown>,
): Promise<Record<string, unknown> | undefined> {
  try {
    return (await cfg().transport.request(method, params)) as
      | Record<string, unknown>
      | undefined;
  } catch (error) {
    console.error(`vscode shim: ${method} failed: ${String(error)}`);
    return undefined;
  }
}

async function showMessage(
  kind: 'info' | 'warning' | 'error',
  message: string,
  actions: Array<string | { modal?: boolean; [key: string]: unknown }>,
): Promise<string | undefined> {
  const labels = actions.filter(
    (action): action is string => typeof action === 'string',
  );
  // 2026-12-09: a modal confirmation is the one message that may block; the
  // host needs the flag to keep its dialog. Every other notice becomes a
  // non-blocking info bar or status line in the shell.
  const modal = actions.some(
    (action) =>
      typeof action === 'object' &&
      action !== null &&
      (action as { modal?: boolean }).modal === true,
  );
  const result = (await uiRequest('ui.message', {
    kind,
    message,
    actions: labels,
    modal,
  })) as { action?: unknown } | undefined;
  return typeof result?.action === 'string' ? result.action : undefined;
}

export const window: WindowApi = {
  /**
   * The VS Code shape of a text editor, backed by the selection the shell
   * captured. Only the members the shared Add to Chat command reads are here;
   * `vscode.window.activeTextEditor` is undefined at every other moment, which
   * is what the shared command already treats as "no editor".
   */
  get activeTextEditor(): any {
    const staged = stagedSelection;
    if (staged === null) {
      return undefined;
    }
    const start = { line: staged.startLine, character: staged.startCharacter };
    const end = { line: staged.endLine, character: staged.endCharacter };
    const selection = { start, end, anchor: start, active: end, isEmpty: false };
    return {
      document: {
        uri: Uri.file(staged.path),
        fileName: staged.path,
        isUntitled: false,
        lineCount: staged.endLine + 1,
        // The command asks for the selected range, and the staged body IS
        // that range; no other range is modeled.
        getText: () => staged.body,
      },
      selection,
      selections: [selection],
    };
  },
  createWebviewPanel(
    viewType: string,
    title: string,
    viewColumn: number,
    options: unknown,
  ): WebviewPanelImpl {
    livePanel = new WebviewPanelImpl(viewType, title, viewColumn, options);
    return livePanel;
  },

  createTreeView(): {
    onDidChangeVisibility: Event<{ visible: boolean }>;
    dispose(): void;
  } {
    const visibility = new EventEmitter<{ visible: boolean }>();
    return {
      onDidChangeVisibility: visibility.event,
      dispose() {
        visibility.dispose();
      },
    };
  },

  async showQuickPick<T>(
    items: readonly T[],
    options?: { placeHolder?: string; [key: string]: unknown },
  ): Promise<T | undefined> {
    const result = (await uiRequest('ui.quickPick', {
      items: quickPickLabels(items),
      placeHolder: stringParam(options?.placeHolder),
    })) as { index?: unknown } | undefined;
    const index = typeof result?.index === 'number' ? result.index : -1;
    return index >= 0 && index < items.length ? items[index] : undefined;
  },
  async showInputBox(options?: {
    prompt?: string;
    password?: boolean;
    ignoreFocusOut?: boolean;
    [key: string]: unknown;
  }): Promise<string | undefined> {
    const result = (await uiRequest('ui.inputBox', {
      prompt: stringParam(options?.prompt),
      password: options?.password === true,
      placeHolder: stringParam(options?.placeHolder),
      value: stringParam(options?.value),
    })) as { value?: unknown } | undefined;
    return typeof result?.value === 'string' ? result.value : undefined;
  },
  async showOpenDialog(options?: unknown): Promise<Uri[] | undefined> {
    const source = (options ?? {}) as {
      canSelectMany?: boolean;
      canSelectFiles?: boolean;
      canSelectFolders?: boolean;
      openLabel?: string;
      defaultUri?: Uri;
    };
    const result = (await uiRequest('ui.openDialog', {
      canSelectMany: source.canSelectMany === true,
      canSelectFiles: source.canSelectFiles !== false,
      canSelectFolders: source.canSelectFolders === true,
      openLabel: stringParam(source.openLabel),
      defaultPath: source.defaultUri?.fsPath,
    })) as { paths?: unknown } | undefined;
    if (!Array.isArray(result?.paths)) {
      return undefined;
    }
    return result.paths.filter(
      (path): path is string => typeof path === 'string',
    ).map((path) => Uri.file(path));
  },
  async showInformationMessage(
    message: string,
    ...actions: Array<string | { modal?: boolean; [key: string]: unknown }>
  ): Promise<string | undefined> {
    return await showMessage('info', message, actions);
  },
  async showErrorMessage(
    message: string,
    ...actions: Array<string | { modal?: boolean; [key: string]: unknown }>
  ): Promise<string | undefined> {
    return await showMessage('error', message, actions);
  },
  async showWarningMessage(
    message: string,
    ...actions: Array<string | { modal?: boolean; [key: string]: unknown }>
  ): Promise<string | undefined> {
    return await showMessage('warning', message, actions);
  },

  async showTextDocument(documentOrUri: any): Promise<unknown> {
    const file =
      documentOrUri?.uri?.fsPath ??
      documentOrUri?.fsPath ??
      (typeof documentOrUri === 'string' ? documentOrUri : '');
    if (file.length > 0) {
      await uiRequest('editor.open', { path: file });
      publishOnShow(file);
    }
    return { document: documentOrUri };
  },

  tabGroups: {
    activeTabGroup: {
      activeTab: undefined,
    },
  },
};

/* ----------------------------------------------------------------- commands */

const commandMap = new Map<string, (...args: any[]) => unknown>();

export const commands: any = {
  registerCommand(
    id: string,
    callback: (...args: any[]) => unknown,
  ): Disposable {
    commandMap.set(id, callback);
    return new Disposable(() => commandMap.delete(id));
  },
  async executeCommand(id: string, ...args: any[]): Promise<unknown> {
    if (id === 'workbench.action.closeActiveEditor') {
      await uiRequest('editor.closeActive', {});
      return undefined;
    }
    // D49dj: a path in a reply, clicked, arrives as `vscode.open`. In VS Code
    // that is the image viewer for an image and an editor for text; Visual
    // Studio has one route, `editor.open`, and the C# side decides what shows
    // the file. The path travels as a bridge argument — never as part of a
    // shell command — and only a file that exists is opened.
    if (id === 'vscode.open') {
      const file = openPathOf(args[0]);
      if (file.length > 0 && existingFile(file)) {
        await uiRequest('editor.open', { path: file });
        publishOnShow(file);
      }
      return undefined;
    }
    const callback = commandMap.get(id);
    return callback === undefined ? undefined : await callback(...args);
  },
};

/* -------------------------------------------------------------------- env */

export interface EnvApi {
  /**
   * D49ij: opens a web link in the system browser. The shared host accepts
   * http and https only and calls this with a parsed Uri; the shim forwards
   * the address to the shell, which opens it and answers whether it did.
   */
  openExternal(uri: Uri): Promise<boolean>;
}

export const env: EnvApi = {
  async openExternal(uri: Uri): Promise<boolean> {
    if (uri.scheme !== 'http' && uri.scheme !== 'https') {
      return false;
    }
    const url = uri.toString();
    if (url.length === 0) {
      return false;
    }
    const result = (await uiRequest('env.openExternal', { url })) as
      | { ok?: unknown }
      | undefined;
    return result?.ok === true;
  },
};

/* ---------------------------------------------------------------- languages */

export const languages: LanguagesApi = {
  getDiagnostics(uri?: Uri): Diagnostic[] {
    if (uri === undefined) return [];
    const file = pathOf(uri);
    if (!publishedDiagnostics.has(file)) return [];
    return [
      {
        message: 'deliberate shim error',
        severity: 0,
        source: 'shim',
        range: {
          start: { line: 0, character: 0 },
          end: { line: 0, character: 1 },
        },
      },
    ];
  },
  onDidChangeDiagnostics(cb: (e: { uris: Uri[] }) => void): Disposable {
    diagListeners.add(cb);
    return new Disposable(() => diagListeners.delete(cb));
  },
  createDiagnosticCollection(): unknown {
    return {
      set() {},
      delete() {},
      clear() {},
      dispose() {},
    };
  },
};

/* ---------------------------------------------------------- language models */

/**
 * GitHub Copilot through Visual Studio's brokered service (2026-12-14). The
 * shared host calls this through `vscode.lm` exactly as it does in VS Code;
 * the C# shell owns the service (CopilotBridge) and this section only carries
 * the call over the sidecar channel.
 *
 * What the service does not have (probe 2026-12-14): no streaming, no token
 * usage, no system role, no PDF/document part, and tools run only as a live
 * callback during the request. One blocking `copilot.send` returns the whole
 * answer; a cancelled send returns Success with no parts, which the provider
 * already reads as a cancel through its aborted token.
 */
export class LanguageModelTextPart {
  constructor(readonly value: string) {}
}

export class LanguageModelToolCallPart {
  constructor(
    readonly callId: string,
    readonly name: string,
    readonly input: object,
  ) {}
}

export class LanguageModelToolResultPart {
  constructor(
    readonly callId: string,
    readonly content: ReadonlyArray<unknown>,
  ) {}
}

export class LanguageModelDataPart {
  constructor(
    readonly data: Uint8Array,
    readonly mimeType: string,
  ) {}
  static image(data: Uint8Array, mimeType: string): LanguageModelDataPart {
    return new LanguageModelDataPart(data, mimeType);
  }
}

export class LanguageModelChatMessage {
  constructor(
    readonly role: 'user' | 'assistant',
    readonly content: unknown[],
    readonly name?: string,
  ) {}
  static User(
    content: string | readonly unknown[],
    name?: string,
  ): LanguageModelChatMessage {
    return new LanguageModelChatMessage('user', messageContent(content), name);
  }
  static Assistant(
    content: string | readonly unknown[],
    name?: string,
  ): LanguageModelChatMessage {
    return new LanguageModelChatMessage(
      'assistant',
      messageContent(content),
      name,
    );
  }
}

function messageContent(content: string | readonly unknown[]): unknown[] {
  return typeof content === 'string'
    ? [new LanguageModelTextPart(content)]
    : [...content];
}

export const LanguageModelChatToolMode = {
  Auto: 1,
  Required: 2,
} as const;

/**
 * The code vocabulary the shared provider maps to plain sentences
 * (NoPermissions, Blocked, NotFound); the C# bridge's status/diagnostic
 * decides which code a refused turn carries.
 */
export class LanguageModelError extends Error {
  constructor(
    message: string,
    readonly code: string = '',
  ) {
    super(message);
    this.name = 'LanguageModelError';
  }
}

export interface CancellationToken {
  readonly isCancellationRequested: boolean;
  onCancellationRequested(listener: () => void): Disposable;
}

class CancellationTokenImpl implements CancellationToken {
  private cancelled = false;
  private readonly listeners = new Set<() => void>();

  get isCancellationRequested(): boolean {
    return this.cancelled;
  }

  onCancellationRequested(listener: () => void): Disposable {
    if (this.cancelled) {
      listener();
      return new Disposable();
    }
    this.listeners.add(listener);
    return new Disposable(() => this.listeners.delete(listener));
  }

  cancel(): void {
    if (this.cancelled) return;
    this.cancelled = true;
    for (const listener of [...this.listeners]) {
      try {
        listener();
      } catch {
        // A listener's failure must not stop the others.
      }
    }
    this.listeners.clear();
  }

  dispose(): void {
    this.listeners.clear();
  }
}

export class CancellationTokenSource {
  private readonly source = new CancellationTokenImpl();
  readonly token: CancellationToken = this.source;
  cancel(): void {
    this.source.cancel();
  }
  dispose(): void {
    this.source.dispose();
  }
}

export interface LanguageModelChatTool {
  name: string;
  description: string;
  inputSchema?: object;
}

export interface LanguageModelChatRequestOptions {
  tools?: LanguageModelChatTool[];
  toolMode?: number;
  justification?: string;
  [key: string]: unknown;
}

export interface LanguageModelChatSelector {
  vendor?: string;
  family?: string;
  version?: string;
  id?: string;
}

export interface LanguageModelChat {
  readonly id: string;
  readonly name: string;
  readonly family: string;
  readonly version: string;
  readonly vendor: string;
  readonly maxInputTokens: number;
  /** Mirrors the shared provider's declaration so the two merge cleanly. */
  readonly capabilities?: {
    readonly supportsToolCalling?: boolean | number;
    readonly supportsImageToText?: boolean;
  };
  sendRequest(
    messages: readonly LanguageModelChatMessage[],
    options?:
      | (LanguageModelChatRequestOptions & {
          __platoInvokeTool?: LiveToolInvoke;
        })
      | undefined,
    token?: CancellationToken,
  ): Promise<{ stream: AsyncIterable<unknown>; text: string }>;
  countTokens(
    message: LanguageModelChatMessage | string,
  ): Promise<number>;
  /** Not a VS Code field: the catalog endpoint, for exact model selection. */
  readonly endpoint?: string;
}

interface WireModel {
  id: string;
  name: string;
  family: string;
  version: string;
  maxInputTokens: number;
  toolCalling: boolean | null;
  imageInput: boolean | null;
  endpoint?: string;
}

export interface LanguageModelApi {
  selectChatModels(
    selector?: LanguageModelChatSelector,
  ): Promise<LanguageModelChat[]>;
  onDidChangeChatModels?(listener: () => void): Disposable;
}

/**
 * The service has no model-change event, and the VS card re-lists on Settings
 * open and on "Check again", so `onDidChangeChatModels` is deliberately
 * absent: the shared host then registers no listener.
 */
export const lm: LanguageModelApi = {
  async selectChatModels(selector?: LanguageModelChatSelector) {
    if (selector?.vendor !== undefined && selector.vendor !== 'copilot') {
      return [];
    }
    const raw = (await cfg().transport.request('copilot.listModels', {})) as
      | unknown
      | undefined;
    if (!Array.isArray(raw)) {
      return [];
    }
    const models: LanguageModelChat[] = [];
    for (const item of raw) {
      if (item === null || typeof item !== 'object') continue;
      const record = item as Record<string, unknown>;
      const id = typeof record['id'] === 'string' ? record['id'] : '';
      if (id.length === 0) continue;
      const family =
        typeof record['family'] === 'string' && record['family'].length > 0
          ? record['family']
          : id;
      if (selector?.id !== undefined && selector.id !== id) continue;
      if (selector?.family !== undefined && selector.family !== family) {
        continue;
      }
      const name =
        typeof record['name'] === 'string' && record['name'].length > 0
          ? record['name']
          : id;
      models.push(
        makeModel({
          id,
          name,
          family,
          version:
            typeof record['version'] === 'string' &&
            record['version'].length > 0
              ? record['version']
              : '0',
          maxInputTokens:
            typeof record['maxInputTokens'] === 'number' &&
            record['maxInputTokens'] > 0
              ? record['maxInputTokens']
              : 0,
          toolCalling:
            typeof record['toolCalling'] === 'boolean'
              ? record['toolCalling']
              : null,
          imageInput:
            typeof record['imageInput'] === 'boolean'
              ? record['imageInput']
              : null,
          endpoint:
            typeof record['endpoint'] === 'string'
              ? record['endpoint']
              : undefined,
        }),
      );
    }
    return models;
  },
};

/**
 * The Visual Studio extension object and GitHub session are not modeled: the
 * shared provider then reads "not present" (the card uses its VS wording) and
 * never offers a VS Code-only sign-in.
 */
export interface ExtensionLike {
  readonly isActive: boolean;
  activate(): PromiseLike<unknown>;
}

export interface ExtensionsApi {
  getExtension(id: string): ExtensionLike | undefined;
}

export const extensions: ExtensionsApi | undefined = undefined;

export interface AuthenticationSessionLike {
  readonly scopes: readonly string[];
}

export interface AuthenticationApi {
  getSession(
    provider: string,
    scopes: readonly string[],
    options?: { createIfNone?: boolean; silent?: boolean },
  ): Promise<AuthenticationSessionLike | undefined>;
  onDidChangeSessions(
    listener: (event: { provider: { id: string } }) => unknown,
  ): Disposable;
}

export const authentication: AuthenticationApi | undefined = undefined;

let copilotRequestCounter = 0;

function makeModel(info: WireModel): LanguageModelChat {
  const capabilities: NonNullable<LanguageModelChat['capabilities']> = {};
  if (info.toolCalling !== null) {
    (capabilities as { supportsToolCalling?: boolean | number }).supportsToolCalling =
      info.toolCalling;
  }
  if (info.imageInput !== null) {
    (capabilities as { supportsImageToText?: boolean }).supportsImageToText =
      info.imageInput;
  }
  const model: LanguageModelChat = {
    id: info.id,
    name: info.name,
    family: info.family,
    version: info.version,
    vendor: 'copilot',
    maxInputTokens: info.maxInputTokens,
    capabilities,
    endpoint: info.endpoint,
    async sendRequest(messages, options, token) {
      return await sendCopilotRequest(info, messages, options, token);
    },
    async countTokens(message) {
      return roughCountTokens(message);
    },
  };
  return model;
}

function roughCountTokens(message: LanguageModelChatMessage | string): number {
  if (typeof message === 'string') return Math.ceil(message.length / 4);
  let chars = 0;
  for (const part of message.content ?? []) {
    if (part instanceof LanguageModelTextPart) {
      chars += part.value.length;
    } else {
      try {
        chars += JSON.stringify(part ?? null).length;
      } catch {
        chars += 1;
      }
    }
  }
  return Math.ceil(chars / 4);
}

interface WireMessage {
  role: string;
  content: Array<Record<string, unknown>>;
}

function wirePart(part: unknown): Record<string, unknown> {
  if (part instanceof LanguageModelTextPart) {
    return { type: 'text', value: part.value };
  }
  if (part instanceof LanguageModelToolCallPart) {
    return {
      type: 'toolCall',
      callId: part.callId,
      name: part.name,
      input: part.input ?? null,
    };
  }
  if (part instanceof LanguageModelToolResultPart) {
    const content = Array.isArray(part.content)
      ? part.content.map((item) =>
          item instanceof LanguageModelTextPart
            ? item.value
            : String(item ?? ''),
        )
      : [];
    return { type: 'toolResult', callId: part.callId, content };
  }
  if (part instanceof LanguageModelDataPart) {
    return {
      type: 'data',
      mimeType: part.mimeType,
      data: Buffer.from(part.data).toString('base64'),
    };
  }
  return {
    type: 'unknown',
    kind:
      (part as { constructor?: { name?: string } } | null)?.constructor?.name ??
      typeof part,
  };
}

/**
 * A Plato conversation's Copilot session is keyed by its first message: the
 * shared provider resends the whole history each turn, so the first message
 * stays the same while the conversation continues. A context trim that drops
 * the first message starts a fresh Copilot session.
 */
function conversationKey(messages: WireMessage[]): string {
  const first = messages[0] ?? { role: '', content: [] };
  return createHash('sha1')
    .update(JSON.stringify(first))
    .digest('hex')
    .slice(0, 16);
}

function abortError(): Error {
  const error = new Error('cancelled');
  error.name = 'AbortError';
  return error;
}

function copilotSendError(
  status: string,
  wireParts: unknown[],
  response: Record<string, unknown>,
): Error {
  let message = '';
  for (const part of wireParts) {
    if (part === null || typeof part !== 'object') continue;
    const record = part as Record<string, unknown>;
    if (
      record['type'] === 'diagnostic' &&
      typeof record['message'] === 'string' &&
      record['message'].length > 0
    ) {
      message = record['message'];
      break;
    }
  }
  if (message.length === 0 && typeof response['error'] === 'string') {
    message = response['error'];
  }
  if (message.length === 0) {
    message = `GitHub Copilot in Visual Studio returned ${status}.`;
  }
  if (status === 'QuotaExceeded' || status === 'PremiumQuotaExceeded') {
    return new LanguageModelError(message, 'Blocked');
  }
  if (status === 'UserHasNoChatAccess' || status === 'BillingNotConfigured') {
    return new LanguageModelError(message, 'NoPermissions');
  }
  if (/no model found/i.test(message)) {
    return new LanguageModelError(message, 'NotFound');
  }
  return new Error(message);
}

function schemaPropertiesOf(
  schema: unknown,
): Record<string, { type?: unknown }> {
  const properties = (schema as { properties?: unknown } | null)?.properties;
  if (properties === null || typeof properties !== 'object') {
    return {};
  }
  const result: Record<string, { type?: unknown }> = {};
  for (const [name, value] of Object.entries(
    properties as Record<string, unknown>,
  )) {
    if (value !== null && typeof value === 'object') {
      result[name] = value as { type?: unknown };
    }
  }
  return result;
}

/**
 * The Copilot tool descriptor offers array/object parameters as strings
 * (the API refuses structured parameter schemas), so a model sends those
 * values as a JSON-encoded string. Decode that string before Plato's tool
 * runner sees the arguments; a real array/object passes straight through,
 * and a string that is not valid JSON is left as it was (with a warning).
 */
function coerceToolArguments(
  live: LiveToolInvoke,
  tools: Array<{ name: string; inputSchema: unknown }>,
): LiveToolInvoke {
  const schemas = new Map<string, Record<string, { type?: unknown }>>();
  for (const tool of tools) {
    const properties = schemaPropertiesOf(tool.inputSchema);
    if (Object.keys(properties).length > 0) {
      schemas.set(tool.name, properties);
    }
  }
  return async (name, args) => {
    const properties = schemas.get(name);
    if (
      properties !== undefined &&
      args !== null &&
      typeof args === 'object' &&
      !Array.isArray(args)
    ) {
      const record = args as Record<string, unknown>;
      for (const [key, value] of Object.entries(record)) {
        const type = properties[key]?.type;
        if (
          (type === 'array' || type === 'object') &&
          typeof value === 'string'
        ) {
          try {
            record[key] = JSON.parse(value);
          } catch (error) {
            console.warn(
              `vscode shim: ${name}.${key} is not valid JSON (${String(error)}); sent unchanged`,
            );
          }
        }
      }
    }
    return await live(name, args);
  };
}

async function sendCopilotRequest(
  info: WireModel,
  messages: readonly LanguageModelChatMessage[],
  options:
    | (LanguageModelChatRequestOptions & {
        __platoInvokeTool?: LiveToolInvoke;
      })
    | undefined,
  token: CancellationToken | undefined,
): Promise<{ stream: AsyncIterable<unknown>; text: string }> {
  const transport = cfg().transport;
  const requestId = `copilot-${++copilotRequestCounter}`;
  const wireMessages: WireMessage[] = messages.map((message) => ({
    role: message.role,
    content: (message.content ?? []).map(wirePart),
  }));
  const live = options?.__platoInvokeTool;
  const toolList =
    live !== undefined && Array.isArray(options?.tools)
      ? options.tools.map((tool) => ({
          name: tool.name,
          description: tool.description,
          inputSchema: tool.inputSchema ?? { type: 'object', properties: {} },
        }))
      : [];
  if (live !== undefined && toolList.length > 0) {
    registerToolCallback(requestId, coerceToolArguments(live, toolList));
  }
  let cancelSent = false;
  const cancellation = token?.onCancellationRequested(() => {
    if (cancelSent) return;
    cancelSent = true;
    void transport.request('copilot.cancel', { requestId }).catch(() => {});
  });
  try {
    const raw = (await transport.request('copilot.send', {
      requestId,
      conversationId: conversationKey(wireMessages),
      model: info.id,
      family: info.family,
      endpoint: info.endpoint,
      messages: wireMessages,
      tools: toolList,
    })) as Record<string, unknown> | undefined;
    const response = raw ?? {};
    const status =
      typeof response['status'] === 'string' ? response['status'] : 'Failure';
    if (status === 'Cancelled') {
      throw abortError();
    }
    const wireParts = Array.isArray(response['parts'])
      ? (response['parts'] as unknown[])
      : [];
    if (status !== 'Success') {
      throw copilotSendError(status, wireParts, response);
    }
    const parts: LanguageModelTextPart[] = [];
    for (const part of wireParts) {
      if (part === null || typeof part !== 'object') continue;
      const record = part as Record<string, unknown>;
      if (
        record['type'] === 'text' &&
        typeof record['text'] === 'string' &&
        record['text'].length > 0
      ) {
        parts.push(new LanguageModelTextPart(record['text']));
      }
    }
    const text = parts.map((part) => part.value).join('');
    return {
      stream: (async function* () {
        for (const part of parts) yield part;
      })(),
      text,
    };
  } finally {
    cancellation?.dispose();
    unregisterToolCallback(requestId);
  }
}

/* -------------------------------------------------------------- public api */

export function __configure(next: ShimConfig): void {
  config = next;
  mkdirSync(next.stateDir, { recursive: true });
  __setRoot(next.root);
  livePanel = null;
  panelVisible = true;
  commandMap.clear();
}

/** The Visual Studio solution/folder changed (solution.changed). */
export function __setRoot(root: string): void {
  // 2026-12-09: an empty root means no solution or folder is open. The shared
  // host reads workspaceFolders to decide whether a folder-dependent action
  // can run; clearing it makes the missing-folder notice the answer.
  if (root.length === 0) {
    workspace.workspaceFolders = [];
    return;
  }
  workspace.workspaceFolders = [
    {
      uri: Uri.file(root),
      name: basename(root),
      index: 0,
    },
  ];
}

export function __createContext(): any {
  const c = cfg();
  return {
    subscriptions: [] as Disposable[],
    workspaceState: new WorkspaceMemento(
      c.workspaceStateFile ?? join(c.stateDir, 'workspace-state.json'),
      c.sharedStateFile,
    ),
    globalState: new Memento(join(c.stateDir, 'global-state.json')),
    capabilities: __capabilities,
    secrets: c.secretStore ?? new SecretStorage(c.secrets),
    extensionUri: Uri.file(c.root),
    extensionPath: c.root,
    asAbsolutePath: (relative: string) => join(c.root, relative),
    storageUri: Uri.file(join(c.stateDir, 'storage')),
    globalStorageUri: Uri.file(join(c.stateDir, 'global-storage')),
    logUri: Uri.file(join(c.stateDir, 'logs')),
    extensionMode: 3,
  };
}

export function __panel(): unknown {
  return livePanel;
}

export function __receive(msg: unknown): void {
  livePanel?.receiveMessage(msg);
}
