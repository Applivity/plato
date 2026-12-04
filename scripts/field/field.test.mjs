/**
 * The field-test suite: real VS Code, real webview, scripted model.
 *
 * Each case opens a chat, switches mode through the real picker, sends the
 * prompt a person would send, makes the decisions a person would make, and then
 * asks two separate things: what the SCREEN showed, and what the TRANSCRIPT
 * recorded. Both must agree. When they disagree, that disagreement is the
 * finding — the driver can be wrong about what a click meant, and the transcript
 * can be blind to what the DOM looked like, so neither is trusted alone.
 *
 * Run it with:  node scripts/field/run-field.mjs
 * One case only: FIELD_CASES=5 node scripts/field/run-field.mjs
 */
import {
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  renameSync,
  rmSync,
  statSync,
  writeFileSync,
} from 'node:fs';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { deflateSync } from 'node:zlib';

import { By, Key } from 'selenium-webdriver';
import {
  VSBrowser,
  WebView,
  Workbench,
  Notification,
  BottomBarPanel,
  EditorView,
} from 'vscode-extension-tester';

import {
  CASES,
  DEMO_REPO,
  MODE_PROBE,
  ATTACH_IMAGE,
  ATTACH_PDF,
  ATTACH_TEXT,
  ATTACH_TEXT_WORD,
  LIMIT_PDF_A,
  LIMIT_PDF_B,
  LIMIT_PDF_OVER,
  TRUNC_TEXT,
  TRUNC_NEAR,
  TRUNC_BEYOND,
  TRUNC_TAIL,
  OBSERVER_CANCEL_REASON,
  OBSERVER_GUIDANCE,
  OBSERVER_PAUSE_REASON,
} from './cases.mjs';
import { Field } from './driver.mjs';
// The image round's own engine, from the built core: the case compares what the
// window and the wire carry against what core says the normalised image is.
import { normaliseImage } from '../../packages/core/dist/src/runtime/imageNormalise.js';
// Box 2 (2026-12-03): the grant card's copy is core's, so case 56 asserts the
// constants rather than repeating a sentence the founder may reword.
import {
  allowedForConversationLine,
  allowedForMessageLine,
  EVERY_SHELL_WARNING,
  GRANT_KEEP_ASKING,
  grantCardBody,
} from '../../packages/core/dist/src/skills/allowed.js';
// Box 3 (2026-12-04): the hook card's copy and lines are core's, so cases
// 57-62 assert the constants and the data values, never a guessed sentence.
import {
  HOOK_CARD_FOOT,
  HOOK_CARD_OPTIONS,
  HOOK_CAUTION_BODY,
  HOOK_CAUTION_LEAD,
  HOOK_MOMENTS,
  HOOK_STOP_ACTION,
  HOOKS_ALLOWED_RUN_LINE,
  HOOKS_ALLOWED_SESSION_LINE,
  HOOKS_DECLINED_LINE,
  hookCardBody,
  hookContextBlock,
  hooksModelNote,
  hooksNotRunningLine,
} from '../../packages/core/dist/src/skills/hooks.js';
import { runsDirFor, verdict } from './verdict.mjs';

const STUB = `http://127.0.0.1:${process.env['PLATO_STUB_PORT'] ?? 4599}`;
// Absolute, from this file — NOT process.cwd(). Node resolves its own main
// path through the working directory at startup, so a run started from a
// directory the process cannot read dies before any of this file executes
// (EPERM: uv_cwd). Deriving our paths from the module keeps the harness
// runnable from anywhere.
const SHOTS = join(import.meta.dirname, '..', '..', 'tmp', 'field', 'shots');

/**
 * D49ax: the files case 18 creates. Polled rather than slept on — the host
 * answers a slash command synchronously, but the webview repaints on its own
 * schedule, and a fixed sleep is how a harness starts failing on a slow machine.
 */
async function waitForUndo(field, timeoutMs) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (await field.undoOpen()) return true;
    await field.driver.sleep(200);
  }
  return false;
}

async function waitForUndoSettled(field, timeoutMs) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (!(await field.undoOpen())) return true;
    await field.driver.sleep(200);
  }
  return false;
}

/**
 * A real PNG, generated in the test (no binary is committed). Case 50's fixture
 * is 4000x3000 with a smooth gradient, which is both a normal photo-like
 * screenshot and small enough that the PREVIOUS build's 3 MB cap accepts it —
 * that is what makes the old build fail on NORMALISATION, not on a refusal.
 */
const CRC_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let n = 0; n < 256; n += 1) {
    let c = n;
    for (let k = 0; k < 8; k += 1) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    table[n] = c >>> 0;
  }
  return table;
})();

function crc32(buf) {
  let c = 0xffffffff;
  for (const byte of buf) c = CRC_TABLE[(c ^ byte) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

function pngChunk(type, data) {
  const head = Buffer.alloc(8);
  head.writeUInt32BE(data.length, 0);
  head.write(type, 4, 'latin1');
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(Buffer.concat([head.subarray(4), data])), 0);
  return Buffer.concat([head, data, crc]);
}

function pngOf(width, height) {
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 8; // bit depth
  ihdr[9] = 6; // RGBA
  const stride = width * 4 + 1;
  const rows = Buffer.alloc(stride * height);
  for (let y = 0; y < height; y += 1) {
    const base = y * stride;
    rows[base] = 0; // filter: none
    for (let x = 0; x < width; x += 1) {
      const o = base + 1 + x * 4;
      rows[o] = Math.floor((x * 255) / width);
      rows[o + 1] = Math.floor((y * 255) / height);
      rows[o + 2] = 128;
      rows[o + 3] = 255;
    }
  }
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    pngChunk('IHDR', ihdr),
    pngChunk('IDAT', deflateSync(rows)),
    pngChunk('IEND', Buffer.alloc(0)),
  ]);
}

/** A raw little-endian TIFF block carrying one EXIF orientation tag (0x0112). */
function tiffOf(orientation) {
  const tiff = Buffer.alloc(26);
  tiff.write('II', 0, 'latin1');
  tiff.writeUInt16LE(42, 2);
  tiff.writeUInt32LE(8, 4);
  tiff.writeUInt16LE(1, 8);
  tiff.writeUInt16LE(0x0112, 10);
  tiff.writeUInt16LE(3, 12);
  tiff.writeUInt32LE(1, 14);
  tiff.writeUInt16LE(orientation, 18);
  tiff.writeUInt32LE(0, 22);
  return tiff;
}

/** `pngOf` plus an `eXIf` chunk (bare TIFF) directly after IHDR. */
function pngWithOrientation(width, height, orientation) {
  const base = pngOf(width, height);
  const ihdrEnd = 8 + 12 + base.readUInt32BE(8);
  return Buffer.concat([
    base.subarray(0, ihdrEnd),
    pngChunk('eXIf', tiffOf(orientation)),
    base.subarray(ihdrEnd),
  ]);
}

/** The width/height a PNG's IHDR declares, or null when the bytes are not a PNG. */
function pngSize(bytes) {
  if (bytes.length < 24 || bytes.readUInt32BE(12) !== 0x49484452 /* IHDR */) return null;
  return { width: bytes.readUInt32BE(16), height: bytes.readUInt32BE(20) };
}

/**
 * Where the host stores a normalised image: `<home>/attachments/<key>/<sha>.<ext>`,
 * key = sha1(root) first 8 hex (the same key the run records use).
 */
function storedImagePath(home, root, bytes, ext) {
  const key = createHash('sha1').update(root).digest('hex').slice(0, 8);
  const sha = createHash('sha256').update(bytes).digest('hex');
  return join(home, 'attachments', key, `${sha}.${ext}`);
}

/** The webview's own byte formatting, so a mismatch is the product's, not the test's. */
function fmtBytes(n) {
  if (n < 1024) return n + ' B';
  if (n < 1024 * 1024) return Math.round(n / 1024) + ' KB';
  return (n / (1024 * 1024)).toFixed(1) + ' MB';
}

/**
 * The undo probe files, removed whatever happened. They are created by THIS
 * harness in the demo repo, so leaving them behind would be the harness
 * dirtying the workspace it is supposed to be observing — and one of them is
 * meant to be deleted by the feature under test, which is exactly the case a
 * failed run would leave lying around.
 */
function clearUndoProbes() {
  for (const name of [
    'PLATO_UNDO_A.txt',
    'PLATO_UNDO_B.txt',
    'PLATO_UNDO_C.txt',
    'PLATO_UNDO_D.txt',
    'PLATO_UNDO_E.txt',
    '.env.plato-probe',
  ]) {
    try {
      rmSync(join(DEMO_REPO, name), { force: true });
    } catch {
      /* not there, which is the normal case */
    }
  }
}

/**
 * D49cd: where this run's Plato home is.
 *
 * It used to be the founder's REAL `~/.plato`, because the extension hard-coded
 * `os.homedir()`. A case seeded `mcp.json` there and cleaned it up on the happy
 * path only, so a crash left a fake MCP server inside the founder's own Plato
 * settings. The extension now honours `PLATO_HOME` (set by run-field.mjs to a
 * temp directory), so the harness writes only to its own home; the real one is
 * checked before and after, and any file named by a case's `seedHome` is swept
 * at the start and at the end — on the real home only when its bytes are the
 * harness's own.
 */
const PLATO_HOME = process.env['PLATO_HOME'] ?? join(homedir(), '.plato');
// 2026-12-02 (skills): a skills run replaces HOME so the HOME skill sources are
// a throwaway folder, never the founder's `~/.claude`. The real home is still
// what the "we never wrote there" checks below must inspect.
const REAL_HOME = process.env['PLATO_FIELD_REAL_HOME'] ?? homedir();
const USER_HOME = process.env['PLATO_FIELD_USER_HOME'] ?? REAL_HOME;
const REAL_HOME_MCP = join(REAL_HOME, '.plato', 'mcp.json');
const HOME_MCP = join(PLATO_HOME, 'mcp.json');
const HOME_MCP_BAK = HOME_MCP + '.plato-field-backup';
/** D49bt: the schema Plato writes beside the config. */
const HOME_MP = join(PLATO_HOME, 'mcp.schema.json');

/** Every home file the CASES declare they seed — the sweep's allow-list. */
const SEED_HOME_FILES = new Set(
  CASES.flatMap((c) => (c.runs ?? []).flatMap((r) => Object.keys(r.seedHome ?? {}))),
);
/** A marker that only the harness's own seeded config carries. */
const SEED_MCP_MARK = 'fake-mcp.mjs';
/** Seeded files that exist right now; removed in `after` however the case ended. */
const SEEDED_HOME_FILES = new Set();

/**
 * Removes seeded home files. The temp home is the harness's own, so a seeded
 * name there is always debris. The REAL home is different: a file with the same
 * name may be the founder's, so it goes only when its bytes prove the harness
 * wrote it.
 */
function sweepSeededHome(dir, { realHome = false } = {}) {
  for (const name of SEED_HOME_FILES) {
    const file = join(dir, name);
    try {
      if (realHome) {
        const text = readFileSync(file, 'utf8');
        if (!text.includes(SEED_MCP_MARK) || !text.includes('"fake"')) continue;
      }
      rmSync(file, { force: true });
      console.log(`  swept a seeded home file: ${file}`);
    } catch {
      /* not there, which is the normal case */
    }
  }
}

/**
 * The real home, as the suite found it AFTER the start sweep, so `after` can
 * prove this run left it alone. (Taking it before the sweep would compare
 * against a leftover the sweep is meant to remove.)
 */
let REAL_HOME_MCP_BEFORE = null;

function backupHomeMcp() {
  try {
    if (existsSync(HOME_MCP)) {
      renameSync(HOME_MCP, HOME_MCP_BAK);
      console.log(`  ${HOME_MCP} backed up for the suite`);
    }
  } catch (e) {
    throw new Error(`could not back up ${HOME_MCP}: ${e.message}`);
  }
}

function restoreHomeMcp() {
  try {
    rmSync(HOME_MCP, { force: true });
    // D49bt: the probe has the product create this one, so it is the harness's
    // to clear as well. D49cd: in the run's own home, never the real one.
    rmSync(HOME_MP, { force: true });
    if (existsSync(HOME_MCP_BAK)) {
      renameSync(HOME_MCP_BAK, HOME_MCP);
    }
  } catch {
    /* nothing to put back */
  }
}

/**
 * Every run this spec performs, in order, with the transcript it wrote.
 *
 * D49at: this is the join between the seven acceptance clauses and the fourteen
 * cases that witness them. A transcript records its task and its root, never
 * which case produced it, so a judge over the transcripts alone cannot tell
 * whether clause 6's case ran at all.
 */
/**
 * The harness profile's USER settings file — the one VS Code's Settings editor
 * writes and `ConfigurationTarget.Global` updates. D49bz reads it to prove the
 * panel switch and the editor's checkbox are one value, not two copies.
 */
const USER_SETTINGS = join(
  import.meta.dirname,
  '..',
  '..',
  'tmp',
  'field',
  'storage',
  'settings',
  'User',
  'settings.json',
);

const MANIFEST = [];
const MANIFEST_PATH = join(import.meta.dirname, '..', '..', 'tmp', 'field', 'last-manifest.json');
const RUNS = runsDirFor(DEMO_REPO);
const only = (process.env['FIELD_CASES'] ?? '')
  .split(',')
  .map((s) => Number(s.trim()))
  .filter((n) => n > 0);
const selected = only.length > 0 ? CASES.filter((c) => only.includes(c.n)) : CASES;

/**
 * Sets the scripted model's next replies.
 *
 * D49bo: `modelsDelayMs` deliberately stalls the provider's model-discovery call,
 * which the host makes while PREPARING a run — before it is `running` and before
 * its controls mean anything. Without a stall the window is milliseconds wide and
 * a race inside it can only be hit by luck; with one, a case can walk into it on
 * purpose. See case 26.
 */
async function setScript(steps, needles = [], modelsDelayMs = 0, observers = []) {
  const res = await fetch(`${STUB}/__script`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    // titleMode 'prompt' gives each conversation a title taken from its own
    // prompt, so two open chat tabs are distinguishable in the workbench.
    // `observers` is the philosopher's script, consumed by its own cursor — an
    // observer call carries no tools, so it must not shift the agent's steps.
    body: JSON.stringify({ steps, needles, modelsDelayMs, observers, titleMode: 'prompt' }),
  });
  if (!res.ok) throw new Error(`stub refused the script: ${res.status}`);
}

/** What the model was actually asked — the harness's second witness. */
async function stubLog() {
  return (await fetch(`${STUB}/__log`)).json();
}

/**
 * Waits for a live session named `name` in THIS workspace's registry.
 *
 * The chat's title is generated after the run, so the name it is addressable by
 * is not knowable at send time — it is waited for rather than guessed at. The
 * `cwd` filter keeps a founder's own open window out of the answer.
 */
async function waitForLiveEntry(name, timeoutMs = 20000) {
  const dir = join(PLATO_HOME, 'live');
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    try {
      for (const f of readdirSync(dir)) {
        if (!f.endsWith('.json')) continue;
        try {
          const e = JSON.parse(readFileSync(join(dir, f), 'utf8'));
          if (e.name === name && e.cwd === DEMO_REPO) return e;
        } catch {
          /* mid-write */
        }
      }
    } catch {
      /* no registry yet */
    }
    await new Promise((r) => setTimeout(r, 250));
  }
  return null;
}

/**
 * D49ca: waits until a tool result the model has been shown contains `needle`.
 *
 * A mid-run switch must be sequenced AFTER the refusal reached the model, and
 * the transcript cannot be read until the run ends. The stub's log is the only
 * witness available while the run is still going.
 */
async function waitForModelToolResult(driver, needle, timeoutMs = 20000) {
  const started = Date.now();
  while (Date.now() - started < timeoutMs) {
    try {
      const log = await stubLog();
      const seen = (log.log ?? []).some((entry) =>
        (entry.toolResults ?? []).some((r) => String(r.head ?? '').includes(needle)),
      );
      if (seen) return true;
    } catch {
      // The stub may still be starting; keep waiting for the caller's clock.
    }
    await driver.sleep(200);
  }
  return false;
}

/**
 * The heads of every tool result the model received, for a failing MODEL check.
 *
 * Truncated again and quoted, because this text goes into a console line — and
 * the heads are already masked or refusals by construction. Reading a red check
 * is the only thing this exists for.
 */
function headsSeen(log) {
  const heads = [];
  for (const r of log.log ?? []) {
    for (const t of r.toolResults ?? []) {
      const h = String(t.head ?? '').replace(/\s+/g, ' ').trim();
      if (h.length > 0) heads.push(JSON.stringify(h.slice(0, 80)));
    }
  }
  return heads.length === 0 ? 'no tool results at all' : heads.slice(-3).join(' | ');
}

/**
 * Runs a command through the workbench, retrying while the palette is still
 * becoming interactive. The tester's own `executeCommand` types into the quick
 * input at once; on a freshly launched window that input can exist but not yet
 * accept keystrokes — the same flake that failed `setApiKey` with
 * ElementNotInteractableError. Retry the whole command, not the keystroke.
 */
async function runCommand(driver, title, timeoutMs = 45000) {
  const deadline = Date.now() + timeoutMs;
  let last = null;
  while (Date.now() < deadline) {
    try {
      await new Workbench().executeCommand(title);
      return;
    } catch (e) {
      const msg = String(e?.message ?? e);
      if (!/interact|stale|not reachable|waiting until|timeout/i.test(msg)) throw e;
      last = e;
      await driver.actions().sendKeys(Key.ESCAPE).perform().catch(() => {});
      await driver.sleep(500);
    }
  }
  throw new Error(`the command "${title}" never ran within ${timeoutMs}ms (last: ${last?.message ?? ''})`);
}

/**
 * The first quick-input field whose step matches `want`, ready to receive keys.
 *
 * A sleep is not a wait: the palette is in the DOM before it accepts keystrokes.
 * Poll the field's DISPLAYED and ENABLED state, and read the widget's own words,
 * so a key is not typed into the connection picker when the next step has not
 * arrived yet. The element is re-located on every poll: the palette closes and
 * reopens between the picker and the prompt, and a handle held across that gap
 * is stale.
 */
async function quickInput(driver, want, timeoutMs = 20000) {
  const deadline = Date.now() + timeoutMs;
  let last = '';
  while (Date.now() < deadline) {
    const widget = await driver.executeScript(`
      const w = document.querySelector('.quick-input-widget');
      return w ? String(w.textContent || '') : '';
    `).catch(() => '');
    for (const el of await driver.findElements(By.css('.quick-input-box input'))) {
      try {
        if (!(await el.isDisplayed()) || !(await el.isEnabled())) continue;
        const full = (widget + ' ' + ((await el.getAttribute('placeholder')) || ''))
          .replace(/\s+/g, ' ')
          .trim();
        // Test the FULL text: the widget's textContent begins with injected CSS,
        // so a description sliced to 140 characters can hide the prompt.
        last = full.slice(0, 140);
        if (want.test(full)) return { el, desc: full };
      } catch {
        /* the palette rebuilt under us; look again */
      }
    }
    await driver.sleep(200);
  }
  throw new Error(
    `the quick-input step ${want} never became interactable within ${timeoutMs}ms (last: ${JSON.stringify(last)})`,
  );
}

/**
 * Types into the field, re-finding it if the palette was still settling.
 * The retry is the whole step — locate, verify, send — not the send alone: the
 * element that failed may no longer be the one on screen.
 */
async function sendWithRetry(driver, el, keys, want, timeoutMs = 15000) {
  const deadline = Date.now() + timeoutMs;
  let last = null;
  while (Date.now() < deadline) {
    try {
      await el.sendKeys(keys);
      return;
    } catch (e) {
      const msg = String(e?.message ?? e);
      if (!/interact|stale|not reachable/i.test(msg)) throw e;
      last = e;
      await driver.sleep(250);
      el = (await quickInput(driver, want, 3000)).el;
    }
  }
  throw new Error(`the ${want} field never accepted input within ${timeoutMs}ms (${last?.message ?? ''})`);
}

/**
 * The API key, set the way a person sets it: through the product's own command.
 * The stub ignores the value, so a throwaway string is correct here — the point
 * is that the host refuses to run at all without SOMETHING stored.
 */
async function setApiKey(driver, key) {
  await runCommand(driver, 'Plato: Set API Key');

  // With one connection configured the picker may be skipped entirely. Wait
  // for whichever step the command actually opened; never assume the picker.
  // The key step is matched on its full prompt text, not just "API key": the
  // command palette that launched this command also contains "Set API Key", and
  // a loose match would type the key into the command list.
  const PICKER = /which connection is this key for/i;
  const KEY = /API key \(stored/i;
  const first = await quickInput(driver, /which connection is this key for|API key \(stored/i);
  let input = first.el;
  if (PICKER.test(first.desc)) {
    await sendWithRetry(driver, first.el, 'stub', PICKER);
    await driver.sleep(250);
    await sendWithRetry(driver, first.el, Key.ENTER, PICKER);
    await driver.sleep(250);
    input = (await quickInput(driver, KEY)).el;
  }
  await sendWithRetry(driver, input, key, KEY);
  await sendWithRetry(driver, input, Key.ENTER, KEY);
  await driver.sleep(600);
  console.log('  api key set for the stub connection');
}

describe('Plato field tests — real VS Code', function () {
  this.timeout(900000);
  let driver;
  let field;

  before(async () => {
    // D49cd: clear debris from a previous run that was killed before its
    // cleanup, in both homes; then remember the real one so `after` can prove
    // this run never wrote there.
    sweepSeededHome(PLATO_HOME);
    sweepSeededHome(join(REAL_HOME, '.plato'), { realHome: true });
    REAL_HOME_MCP_BEFORE = existsSync(REAL_HOME_MCP) ? readFileSync(REAL_HOME_MCP) : null;
    // D49bt: taken before anything runs, so the founder's own mcp.json survives
    // a case that seeds one — including a case that fails half way through.
    backupHomeMcp();
    driver = VSBrowser.instance.driver;
    await runCommand(driver, 'Plato: Open Chat');
    await driver.sleep(3000);

    // The key is set from the workbench, so this happens BEFORE entering the
    // webview frame.
    await setApiKey(driver, 'sk-stub-not-a-real-key');

    // Notifications (a Java extension pack recommendation, a key warning) sit at
    // the bottom-right of the window — over the composer. They are dismissed
    // here rather than worked around later.
    try {
      await new Notification().dismissAll();
    } catch {
      // No notification helper available: the settings already stop
      // recommendations from appearing, so this is belt and braces only.
    }
    await driver.sleep(500);

    field = new Field(driver, new WebView(), { runsDir: RUNS, shotsDir: SHOTS });
    await field.enter();

    // Canary: one trivial run must reach the scripted model. If this fails,
    // nothing below is measuring Plato — it is measuring a misconfigured
    // harness, and it should say so immediately instead of nine times.
    await setScript([{ text: 'ready' }]);
    const marker = await field.send('harness check: reply with one word');
    const events = await field.waitRunEnd(marker, { tag: 'canary', timeoutMs: 90000 });
    const log = await stubLog();
    if (log.log.filter((r) => r.toolsOffered > 0).length === 0) {
      throw new Error('the scripted model was never called — the run is not reaching a provider (key? connection?)');
    }
    if (events.some((e) => e.type === 'run-failed')) {
      throw new Error('canary run failed: ' + JSON.stringify(events.find((e) => e.type === 'run-failed')));
    }
    console.log('  canary ok — the scripted model was reached');
  });

  after(async () => {
    console.log(`\nshots: ${SHOTS}`);
  });

  for (const c of selected) {
    it(`case ${c.n} — ${c.title}`, async () => {
      // One chat per case: cases 4 and 8 deliberately continue the same
      // conversation across their runs, which is what the field-test page asks
      // for ("in plan, then in edit"; "after a run that went on a while").
      await field.newChat();
      field.cardsSeen = [];
      field.decisions = [];
      const notes = [];
      // Case 44: the archive's total and the row's message count after the
      // first close, so the second read can prove one did not grow the list and
      // the other DID grow the row. Zero means the first read never happened.
      let historyTotal44 = 0;
      let historyMsgs44 = 0;
      const msgCount = (meta) => Number((String(meta).match(/(\d+)\s+messages/) || [])[1] || 0);
      // D49ca: cases 34 and 35 prove that a write was admitted or refused, so
      // their probe starts ABSENT rather than inheriting a previous run's file.
      // Case 36 also writes the probe, and `write_file` refuses to replace an
      // existing file without `overwrite: true`. Leaving 34/35's copy behind
      // makes 36 fail for a reason that has nothing to do with its subject.
      if (c.n === 34 || c.n === 35 || c.n === 36) {
        rmSync(join(DEMO_REPO, MODE_PROBE), { force: true });
      }

      for (const [i, run] of c.runs.entries()) {
        const label = c.runs.length > 1 ? `case-${c.n}-run${i + 1}-${run.mode}` : `case-${c.n}-${run.mode}`;
        // `notes` belongs to the CASE — several checks are about the case as a
        // whole — but each run prints its own. Without this mark, run 2 reprints
        // run 1's notes and it reads as though run 2 failed twice. It cost a
        // misdiagnosis: a note saying "model was told: refused" appearing under
        // the masked-read run looked like the wrong case definition had loaded.
        const mark = notes.length;

        // Case 44: the History round trip happens BETWEEN its two runs. The
        // first conversation is archived by closing its panel; History is read;
        // its row's × is asked and cancelled; and the row is RESUMED so run 2
        // continues the same conversation. This is the sequence a person
        // performs, and it is what the doubled row needed to be seen.
        if (c.n === 44 && i === 1) {
          try {
            await field.closeChat();
            await field.reopenChat();
            await field.openHistory();
            // The archive is CUMULATIVE and persists between suite runs, so a
            // title match would collect last run's conversation too. History
            // lists the newest first: the conversation just archived is row 0,
            // and the total is the second witness — the defect ADDED a row.
            let rows = await field.historyRows(1);
            const arrived = Date.now() + 15000;
            while (!(rows[0] && rows[0].title.includes('historyrow')) && Date.now() < arrived) {
              await field.driver.sleep(400);
              rows = await field.historyRows(1);
            }
            historyTotal44 = rows.length;
            if (!rows[0] || !rows[0].title.includes('historyrow')) {
              notes.push(`HISTORY: the newest row is "${rows[0] ? rows[0].title : 'none'}", not the conversation`);
            } else {
              historyMsgs44 = msgCount(rows[0].meta);
              // The count covers every message-kind row, notices included, so
              // the number itself is not the claim — that it GROWS with the
              // second turn, on this same row, is. Zero here means the meta
              // could not be read at all.
              if (historyMsgs44 === 0) notes.push(`HISTORY: the row's meta has no message count ("${rows[0].meta}")`);
            }
            const asked = await field.askHistoryDelete(0);
            if (asked.question !== 'Delete this conversation?') {
              notes.push(`HISTORY: the × asked "${asked.question}"`);
            }
            if (asked.rows !== rows.length) {
              notes.push(`HISTORY: the asking click changed the list (${rows.length} rows, then ${asked.rows})`);
            }
            const cancelled = await field.cancelHistoryDelete();
            if (!cancelled.restored || cancelled.rows !== rows.length) {
              notes.push(`HISTORY: Cancel did not restore the list (${JSON.stringify(cancelled)})`);
            }
            const resumed = await field.resumeHistoryRow(0);
            if (!resumed) notes.push('HISTORY: clicking the row did not resume the conversation');
            await field.switchToChatFrame();
          } catch (e) {
            notes.push(`HISTORY: the round trip failed — ${String((e && e.message) || e)}`);
          }
        }

        await setScript(run.steps, [], run.modelsDelayMs ?? 0, run.observers ?? []);
        await field.setMode(run.mode);
        // D49ca: the picker changed the mode and nothing has been sent. If the
        // product ever resumes a run on the click alone, this is where it shows —
        // and the case says so rather than leaving the behaviour unrecorded.
        if (run.afterModeSwitch === 'noResume') {
          const before = new Set(field.transcripts());
          await field.driver.sleep(2500);
          const fresh = field.transcripts().filter((f) => !before.has(f));
          notes.push(
            fresh.length === 0
              ? 'idle switch: no run started by itself'
              : `MODE: the switch alone started ${fresh.length} run(s) with no message`,
          );
        }
        // D49at clause 4: set orchestration EXPLICITLY before every run, not only
        // for the case that needs Duo. The chip is sticky, so a case that left it
        // on duo would quietly turn every later case into a team run — and a
        // run asserted to be solo with a philosopher in it is a case that no
        // longer measures what it says.
        await field.setOrchestration(run.orchestration ?? 'solo');

        // D49bz: the switch has two doors and they share one value. The case
        // drives BOTH, in that order of importance: Plato's own settings page is
        // where a user looks, and VS Code's Settings editor is the other door.
        // Either runs BEFORE the send, because the run reads the value when it
        // starts.
        if (run.panelToggle !== undefined) {
          const after = await field.setRespectGitignore(run.panelToggle);
          if (after !== run.panelToggle) {
            notes.push(
              `IGNORE: Plato's panel switch did not take — it reads ${after} after clicking for ${run.panelToggle}`,
            );
          } else {
            notes.push(`panel switch: set to ${after} from Plato's settings page`);
          }
          // The panel and the Settings editor must be one value, not two. The
          // harness profile's user settings file is what BOTH write to, so this
          // is the join.
          const stored = readFileSync(USER_SETTINGS, 'utf8');
          const storedValue = JSON.parse(stored)?.['plato.search.respectGitignore'];
          if (storedValue !== run.panelToggle) {
            notes.push(
              `IGNORE: Plato's panel switch did not reach plato.search.respectGitignore (found ${JSON.stringify(storedValue)})`,
            );
          } else {
            notes.push('panel switch: the VS Code setting holds the same value');
          }
          // The hint is read on screen, because the copy is what a user meets.
          await field.shotSettingsHint();
        }

        // D49bb: files the HARNESS owns, written from outside Plato before the
        // run starts. A protected file has to exist before the model can ask for
        // it, and the harness writing it is also what keeps a real secret out of
        // the test: the value here is deliberately fake.
        for (const [file, content] of Object.entries(run.seed ?? {})) {
          writeFileSync(join(DEMO_REPO, file), content);
          notes.push(`seeded ${file}`);
        }
        // D49bt: ~/.plato config for the run under test. Removed immediately
        // after this run — an MCP config left in place would attach servers to
        // every case that follows, so a later case would be measuring a run the
        // case before it configured.
        for (const [file, content] of Object.entries(run.seedHome ?? {})) {
          mkdirSync(PLATO_HOME, { recursive: true });
          const seeded = join(PLATO_HOME, file);
          writeFileSync(seeded, content);
          SEEDED_HOME_FILES.add(seeded);
          notes.push(`seeded ${seeded}`);
        }

        // Case 45 (2026-11-30): attach the two seeded files through the page's
        // own paste door, before the prompt is sent, so the run carries them
        // the way a person's turn would. The chips are read back because an
        // attach that never landed would otherwise be measured as a replay
        // defect.
        if (c.n === 45 && i === 0) {
          try {
            const chips = await field.attachPaths([
              join(DEMO_REPO, ATTACH_IMAGE),
              join(DEMO_REPO, ATTACH_TEXT),
            ]);
            if (chips.length !== 2) {
              notes.push(
                `ATTACH: ${chips.length} chip(s) after attaching two files (${chips.join(', ') || 'none'})`,
              );
            } else {
              notes.push(`attached: ${chips.join(', ')}`);
            }
          } catch (e) {
            notes.push(`ATTACH: attaching the files failed — ${String((e && e.message) || e)}`);
          }
        }

        // Cases 46 and 47 (2026-11-30): attach the seeded PDFs through the same
        // paste door. Case 47's second run attaches 8 MB + 4 MB — over the
        // 10 MB message limit — so the SECOND file must be refused; whatever
        // accepted chip remains is removed before the send, and the sentence
        // is read from the screen after the run.
        if (c.n === 46 && i === 0) {
          try {
            const chips = await field.attachPaths([join(DEMO_REPO, ATTACH_PDF)]);
            if (chips.length !== 1) {
              notes.push(`ATTACH: ${chips.length} chip(s) after attaching a PDF (${chips.join(', ') || 'none'})`);
            } else {
              notes.push(`attached: ${chips.join(', ')}`);
            }
            // 2026-12-01: the composer shows the total, not the four clauses;
            // the rules live behind the total's hover and focus. The unit may
            // be B, KB or MB — a 132-byte sum rendered as `0 KB of 10 MB` is the
            // fault this pins, so the used part must be a NONZERO number with
            // its own unit, never a rounded zero.
            const total = await field.attachTotal();
            const used = total.text.match(/^(\d+(?:\.\d+)?) (B|KB|MB) of 10 MB$/);
            if (!(total.shown && used !== null && Number(used[1]) > 0)) {
              notes.push(`ATTACH: the composer total reads "${total.shown ? total.text : '(hidden)'}", not a nonzero "<size> of 10 MB"`);
            } else {
              notes.push(`limits total: "${total.text}"`);
            }
            const rules = await field.attachRulesText();
            if (rules === null || !/PDFs up to 8 MB/.test(rules)) {
              notes.push(`ATTACH: the hover/focus rules did not name the PDF limit ("${rules === null ? 'no popover' : rules}")`);
            } else {
              notes.push(`limits rules: "${rules}"`);
            }
          } catch (e) {
            notes.push(`ATTACH: attaching the PDF failed — ${String((e && e.message) || e)}`);
          }
        }
        if (c.n === 47 && i === 0) {
          try {
            const chips = await field.attachPaths([
              join(DEMO_REPO, LIMIT_PDF_A),
              join(DEMO_REPO, LIMIT_PDF_B),
            ]);
            if (chips.length !== 2) {
              notes.push(`ATTACH: ${chips.length} chip(s) for a message AT the 10 MB limit (${chips.join(', ') || 'none'}) — both should be accepted`);
            } else {
              notes.push(`attached at the limit: ${chips.join(', ')}`);
            }
            // 2026-12-01: at the cap the control says the message is FULL — the
            // "0 B left" form named a number nobody can use. Below the cap it
            // still speaks about what is left (run 2's check).
            const total = await field.attachTotal();
            if (!(total.shown && total.text === 'This message is full.')) {
              notes.push(`ATTACH: at the limit the total reads "${total.shown ? total.text : '(hidden)'}", not "This message is full."`);
            } else {
              notes.push(`limits total: "${total.text}"`);
            }
          } catch (e) {
            notes.push(`ATTACH: attaching the at-limit files failed — ${String((e && e.message) || e)}`);
          }
        }
        if (c.n === 47 && i === 1) {
          try {
            const chips = await field.attachPaths(
              [join(DEMO_REPO, LIMIT_PDF_A), join(DEMO_REPO, LIMIT_PDF_OVER)],
              6000,
            );
            if (chips.length !== 1) {
              notes.push(`ATTACH: ${chips.length} chip(s) after the over-limit attach (${chips.join(', ') || 'none'}) — the 8 MB file should stand and the 4 MB one should be refused`);
            } else {
              notes.push(`attached before the refusal: ${chips.join(', ')}`);
            }
            // 8 of 10 MB is past the 80% line, so the total must name what is
            // left; then removing the last chip must take the row away with it.
            const total = await field.attachTotal();
            if (!(total.shown && /^2(?:\.0)? MB left this message$/.test(total.text))) {
              notes.push(`ATTACH: with 8 MB attached the total reads "${total.shown ? total.text : '(hidden)'}", not "<n> left this message"`);
            } else {
              notes.push(`limits total: "${total.text}"`);
            }
            if (!(await field.clearAttachments())) {
              notes.push('ATTACH: a pending chip survived the clear, so the run would carry it');
            }
            await field.driver.sleep(400);
            const after = await field.attachTotal(300);
            if (after.shown) {
              notes.push(`ATTACH: the limits row still shows with nothing attached ("${after.text}")`);
            } else {
              notes.push('limits: the total disappeared with the last chip');
            }
          } catch (e) {
            notes.push(`ATTACH: the over-limit attach failed — ${String((e && e.message) || e)}`);
          }
        }

        if (c.n === 48 && i === 0) {
          try {
            const chips = await field.attachPaths([join(DEMO_REPO, TRUNC_TEXT)]);
            if (chips.length !== 1) {
              notes.push(`ATTACH: ${chips.length} chip(s) after attaching the oversized text file (${chips.join(', ') || 'none'})`);
            } else if (!/508 KB/.test(chips[0])) {
              // 520,000 characters is 508 KB by the host's own human-bytes rule.
              notes.push(`ATTACH: the chip shows "${chips[0]}" instead of the file's real 508 KB`);
            } else {
              notes.push(`attached: ${chips[0]}`);
            }
            // The total names the room used, under the 80% line (2026-12-01).
            const total = await field.attachTotal();
            if (!(total.shown && /^508 KB of 10 MB$/.test(total.text))) {
              notes.push(`ATTACH: the composer total reads "${total.shown ? total.text : '(hidden)'}", not "508 KB of 10 MB"`);
            } else {
              notes.push(`limits total: "${total.text}"`);
            }
          } catch (e) {
            notes.push(`ATTACH: attaching the oversized text file failed — ${String((e && e.message) || e)}`);
          }
        }

        // D49bt: the chat log persists across the runs of a case, so the plan
        // half is judged on what IT added. Matching the whole log found the
        // previous run's notices and reported a server that never started.
        // Case 42's three runs share one chat for the same reason cases 4 and 8
        // do, and its runs assert DIFFERENT endings — so a whole-log "✓ done in"
        // on the pause run would be run 1's, and the check would pass even if the
        // resumed run never finished.
        const logBefore =
          (c.n === 29 && run.mode === 'plan') || c.n === 32 || c.n === 42
            ? await field.logText()
            : '';
        // D49bz: the stub's log accumulates across runs, so the model-side half
        // of case 32 has to be read as a DELTA. `expectModelTold` reads the whole
        // log and cannot answer "what did THIS run tell the model".
        const modelLogBefore = c.n === 32 ? (await stubLog()).log.length : 0;
        const before = await field.send(run.prompt);
        const events = await field.waitRunEnd(before, {
          plan: run.cards,
          tag: `case ${c.n} run ${i + 1}`,
          // `run.question`, NOT `c.question`. The key lives on the run object, and
          // reading it off the case made this whole handler `undefined` — so it was
          // never passed, never fired, and the question card was never touched. Two
          // runs of selector-hunting followed from that one wrong property, and a
          // silent handler is indistinguishable from a card that never appeared.
          // D49as: case 10 presses Stop with the card on screen instead of
          // answering it. The two are exclusive — a case that cancels has no
          // answers to give, because the run is over.
          cancelOnQuestion: run.cancelOnQuestion === true,
          // D49aw: case 12 presses Stop on the "repeating itself" card. A stuck
          // card with no answer parks the run, so it is always dealt with here —
          // declared or not.
          stuckStop: run.stuckStop === true,
          // D49aw: case 13 answers the card with "keep going" AND guidance —
          // the path a person reaches for first, which no real window had
          // exercised.
          stuckGuidance: run.stuckGuidance ?? '',
          // D49bc: the protected file Plato cannot mask. A case that expects the
          // card declares how the user answers it; a case that does not gets the
          // safe answer so the run can finish.
          revealAnswer: run.revealAnswer,
          // D49cb: the model's mode request card, answered like every other
          // parked card. Undeclared, the driver stays — the safe answer.
          modeAnswers: run.modeAnswers,
          // D49bm/D49bo: the ONE moment a case acts on a run that is still in
          // flight — clicking Pause, queueing a follow-up, closing the panel.
          // The scripts live here rather than in `cases.mjs` because this is
          // where `field`, `notes` and the transcript baseline are.
          during: run.during === undefined ? undefined : async () => {
            if (run.during === 'pause') {
              const started = await field.waitForRunStart();
              notes.push(`pause: the control is up and says "${started.label}"`);
              const clicked = await field.pause();
              if (clicked.label !== 'Pausing…') {
                notes.push(`PAUSE: straight after the click the button claimed "${clicked.label}" — a request is not a pause`);
              }
              // Pausing… is a fact, not a button: it is disabled and cancels
              // nothing, so a second click cannot ask twice or take it back.
              if (clicked.pp.disabled !== true) {
                notes.push('PAUSE: "Pausing…" is still clickable, so the request can be asked twice');
              }
              const parked = await field.waitForPauseLabel('Resume');
              if (parked.label !== 'Resume') {
                notes.push(`PAUSE: the run never parked — the control stayed at "${parked.label}"`);
              } else {
                notes.push('pause: the run parked, and only then did the footer offer Resume');
              }
              // The parked footer is Stop and Resume, and nothing else.
              if (parked.stop.hidden !== false || parked.stop.label !== 'Stop') {
                notes.push('PAUSE: a parked run does not offer Stop');
              }
              if (parked.shown !== 2 || parked.pp.hidden !== true) {
                notes.push(`PAUSE: the parked footer shows ${parked.shown} controls, not Stop and Resume`);
              }
              const released = await field.pause();
              if (released.label !== 'Pause') {
                notes.push(`PAUSE: the release left the footer reading "${released.label}"`);
              }
            } else if (run.during === 'pauseFinalAnswer') {
              await field.waitForRunStart();
              const clicked = await field.pause();
              if (clicked.label !== 'Pausing…') {
                notes.push(`PAUSE: straight after the click the button claimed "${clicked.label}" — a request is not a pause`);
              }
              const parked = await field.waitForPauseLabel('Resume');
              if (parked.label !== 'Resume') {
                notes.push(`PAUSE: the final-answer pause never parked — the button stayed at "${parked.label}"`);
              } else {
                const ui = await field.driver.executeScript(`
                  const bar = document.getElementById('statusbar');
                  const dot = bar ? bar.querySelector('.pdot') : null;
                  return {
                    status: bar ? (bar.querySelector('.stext') || {}).textContent : null,
                    paused: bar ? bar.classList.contains('paused') : null,
                    dot: dot ? getComputedStyle(dot).animationName : null,
                  };
                `);
                notes.push(
                  `pause-final-answer: parked at "${parked.label}", status "${ui.status}", paused ${ui.paused}, dot ${ui.dot}`,
                );
                if (!/^Paused\b/.test(ui.status || '')) {
                  notes.push('PAUSE: the run area does not say the final-answer pause parked');
                }
                if (ui.paused !== true) {
                  notes.push('PAUSE: the status bar does not carry the paused state');
                }
                if (ui.dot !== 'none') {
                  notes.push(`PAUSE: the busy dot still pulses while parked (${ui.dot})`);
                }
                // Resume so the answer lands; a correct park must never hang the
                // case. Do NOT read the control again: the final answer lands at
                // once, the run completes, and the control is hidden — an empty
                // label at that point is correct, not a failure.
                await field.pause();
              }
            } else if (run.during === 'pauseTooLate') {
              await field.waitForRunStart();
              const clicked = await field.pause();
              if (clicked.label !== 'Pausing…') {
                notes.push(`PAUSE: straight after the click the button claimed "${clicked.label}"`);
              }
              notes.push('pause-too-late: asked while the final answer was still being written');
            } else if (run.during === 'observerPause') {
              // Case 42. A philosopher's pause PARKS the run, so this waits for
              // the park (the host's own account of it, the Resume label)
              // rather than treating the click as one. The reason line and the
              // safe-point line are read AT the park, in that order, because
              // that is the moment the claim is about; they persist in the log
              // afterwards, but the footer and the control do not.
              await field.waitForRunStart();
              const parked = await field.waitForPauseLabel('Resume');
              if (parked.label !== 'Resume') {
                notes.push(`PAUSE: the philosopher asked for a pause and the run never parked — the control stayed at "${parked.label}"`);
              }
              const ui = await field.driver.executeScript(`
                const bar = document.getElementById('statusbar');
                const hint = document.getElementById('parkHint');
                const use = document.getElementById('parkHintUse');
                const q = document.getElementById('q');
                return {
                  status: bar ? (bar.querySelector('.stext') || {}).textContent : null,
                  paused: bar ? bar.classList.contains('paused') : null,
                  hintHidden: hint ? hint.hidden : null,
                  hintText: hint ? hint.textContent : null,
                  phrase: use ? use.textContent : null,
                  placeholder: q ? q.placeholder : null,
                };
              `);
              // The footer while parked: Stop and Resume, with Pause gone. A
              // parked run must never sit with no way to end it.
              if (parked.stop.hidden !== false || parked.stop.label !== 'Stop') {
                notes.push('PAUSE: a parked run does not offer Stop');
              }
              if (parked.pp.hidden !== true) {
                notes.push('PAUSE: Pause is still in the footer beside Resume, so the footer offers three things');
              }
              if (parked.shown !== 2) {
                notes.push(`PAUSE: the parked footer shows ${parked.shown} controls, expected two`);
              }
              // The park's sentence, with the philosopher's phrase live in it.
              const expectedHint =
                "Tell Plato what to do differently — or use Aristotle's note — then press Resume.";
              if (ui.hintHidden !== false) {
                notes.push("PAUSE: the philosopher's note was not offered as a sentence");
              }
              if (ui.hintText !== expectedHint) {
                notes.push(`PAUSE: the sentence reads "${ui.hintText}", not the park's one sentence`);
              }
              if (ui.phrase !== "use Aristotle's note") {
                notes.push(`PAUSE: the live phrase reads "${ui.phrase}", not the philosopher's name`);
              }
              if (ui.placeholder !== '') {
                notes.push('PAUSE: the sentence did not take the box, so it can sit under the placeholder');
              }
              const atPark = await field.logText();
              const reasonLine = `[Aristotle] paused the run — ${OBSERVER_PAUSE_REASON}.`;
              const count = atPark.split(reasonLine).length - 1;
              if (count !== 1) {
                notes.push(`PAUSE: the philosopher's reason was drawn ${count} time(s), expected exactly once`);
              }
              const reasonAt = atPark.indexOf(reasonLine);
              const safeAt = atPark.indexOf('Plato paused at a safe point.');
              if (reasonAt < 0) {
                notes.push("PAUSE: the philosopher's reason line is not on screen");
              } else if (safeAt < 0) {
                notes.push('PAUSE: the safe-point line is not on screen after the park');
              } else if (safeAt < reasonAt) {
                notes.push("PAUSE: the safe-point line was drawn before the philosopher's reason");
              }
              if (!/^Paused\b/.test(ui.status || '')) {
                notes.push(`PAUSE: the footer does not say the run is paused — it reads "${ui.status}"`);
              }
              // The phrase fills the box and sends nothing; Resume then
              // carries those words with the release. Both halves are the
              // contract the sentence promises.
              if (ui.hintHidden === false) {
                await field.driver.executeScript(
                  "document.getElementById('parkHintUse').click();",
                );
                await field.driver.sleep(250);
                const filled = await field.driver.executeScript(`
                  const q = document.getElementById('q');
                  const hint = document.getElementById('parkHint');
                  return { value: q ? q.value : null, hintHidden: hint ? hint.hidden : null };
                `);
                if (filled.value !== OBSERVER_PAUSE_REASON) {
                  notes.push('PAUSE: clicking the phrase did not put the note in the composer');
                }
                if (filled.hintHidden !== true) {
                  notes.push('PAUSE: the sentence stayed up after the phrase filled the box');
                }
                const still = await field.pauseState();
                if (still.label !== 'Resume') {
                  notes.push('PAUSE: clicking the phrase resumed the run; it must only fill the box');
                }
              }
              notes.push(
                `observer pause: footer "${ui.status}", controls ${parked.shown}, ` +
                `phrase "${ui.phrase}", reason ${count}x, safe-point follows=${reasonAt >= 0 && safeAt > reasonAt}`,
              );
              // Resume so the run can finish; a correct park must never hang
              // the case. Click only what is there: a park that never happened
              // leaves no control to click, and a driver exception would bury
              // the notes above instead of letting them name the failure.
              if (parked.label === 'Resume') await field.pause();
            } else if (run.during === 'queueWhileBusy') {
              await field.waitForRunStart();
              await field.queueMessage('write the release notes');
              const q = await field.queueState();
              if (q.names.length === 0) {
                notes.push('QUEUE: the queued message was never shown, so nothing could be taken back');
              } else {
                notes.push(`queue: ${q.names.length} message waiting`);
              }
            } else if (run.during === 'queueThenCancel') {
              await field.waitForRunStart();
              await field.queueMessage('first follow-up');
              await field.queueMessage('second follow-up');
              const q = await field.queueState();
              notes.push(`queue: ${q.names.length} message(s) waiting before the cancel`);
              await field.cancel();
            } else if (run.during === 'switchModeAfterDenial') {
              // D49ca: the switch must happen AFTER the refusal reached the
              // model. The stub's next step is held for four seconds, which is
              // the window this lives in. Reading the stub's log is the only
              // witness available mid-run — the transcript appears only on disk
              // and its ending has not been written yet.
              await field.waitForRunStart();
              const refused = await waitForModelToolResult(
                field.driver,
                'not permitted in plan mode',
                20000,
              );
              notes.push(
                refused
                  ? 'mid-run switch: the refusal reached the model before the switch'
                  : 'MODEL: the plan-mode refusal never reached the model, so the switch was not sequenced after it',
              );
              await field.setMode('edit');
            } else if (run.during === 'closePanel') {
              await field.waitForRunStart();
              await field.closeChat();
              // Wait for the run to END, which is the claim. The panel is NOT
              // reopened: the harness cannot find the iframe of a webview panel
              // it has closed, and a reopen that always failed would turn this
              // case into a harness story instead of a product one.
              const done = await field.waitForRunsDone(before, 1, 40000);
              notes.push(`panel close: ${done.done.length} run(s) ended after the tab was closed`);
              // Put the panel back so the NEXT case can start from a normal
              // window. Best effort by design: it exists for the cases after this
              // one, not for this case's assertions, which are already read.
              try {
                await field.reopenChat();
              } catch (e) {
                notes.push(`panel close: the chat could not be reopened for the following cases (${e.message})`);
              }
            }
          },
          question: run.question ? async () => {
            // Test 6's own ask: pick two options, jump to another tab, come back,
            // and check the picks survived the round trip. Every outcome below is
            // a FAILURE when wrong, never a printed note — a note is precisely how
            // this case passed while clicking nothing at all.
            const first = await field.questionState();
            notes.push(`question card: tabs=${first.tabs} rows=${first.rows} boxes=${first.boxes} circles=${first.circles}`);
            if (first.boxes === 0) notes.push('TICKS: no multi-select (checkbox) question was asked, so the box path is untested');
            const clicked = await field.tickOptions(run.question.tickFirst);
            const ticked = await field.checkedLabels();
            if (clicked === 0 || ticked.length === 0) {
              notes.push(`TICKS: picking options selected nothing (clicked ${clicked}, selected ${ticked.length})`);
            }
            await field.goToTab(run.question.roundTripTab);
            await field.goToTab(0);
            const after = await field.checkedLabels();
            notes.push(`picks: ${ticked.length} before the tab round trip, ${after.length} after`);
            if (after.length !== ticked.length) {
              notes.push(`TICKS: the pick did not survive the round trip (${ticked.length} -> ${after.length})`);
            }
            await field.shot(`${label}-question`);
            // One pick per remaining question, then Submit — which refuses to
            // pretend it closed the card if the button is disabled.
            await field.answerAllQuestions({ picks: 1 });
          } : undefined,
        });

        await field.shot(label);
        // D49bn: case 29 CLOSES the chat panel, and once it is closed the
        // harness cannot step back inside a webview panel — a fresh one is
        // created but its iframe is never found, and that failure is the
        // harness's, not the product's. So that case is judged from the run
        // record, which is where its assertion has teeth: the falsification in
        // DECISIONS shows the case fails when the run is not stopped. Saying so
        // here is the point — quietly skipping the screen half would be exactly
        // the kind of silent gap this file exists to remove.
        const screen = run.during === 'closePanel' ? '' : await field.logText();

        // --- what the SCREEN says ------------------------------------------
        const cardsThisRun = field.cardsSeen.filter((x) => x.tag === `case ${c.n} run ${i + 1}`);
        const expectedCards = run.cards.length;
        const actualCards = cardsThisRun.length;
        if (actualCards !== expectedCards) {
          notes.push(`CARDS: expected ${expectedCards}, saw ${actualCards} (${cardsThisRun.map((x) => x.tool).join(', ') || 'none'})`);
        }
        if (run.question && !field.questionSeen) {
          // The check that had no teeth. Every assertion about the question card
          // used to live INSIDE the handler for it, so a card that was never
          // detected asserted nothing at all and the case still reported PASS.
          notes.push('QUESTION: no question card was ever detected, so nothing about it was exercised');
        }
        // D49ba: asked of the DOM, not of the text. The screen scrape used to
        // match the card's sentence, which meant a copy change could report an
        // "unexpected card" for a card that was not there — or miss one that was.
        if (run.cards.length === 0 && (await field.openCard()) !== null) {
          notes.push('CARDS: an approval card is visible on screen when none was expected');
        }
        if (c.n === 5) {
          // The notice is DOM-only evidence: it never reaches the transcript.
          // The notice carries the FULL workspace-relative path, so the match
          // needs the gap — dropping it is how this assertion failed on a
          // notice that was on screen the whole time.
          const noticed = /Plato will not ask again before editing .*DateHelper\.java/.test(screen);
          if (!noticed) notes.push('NOTICE: the session-approval notice for DateHelper.java was not on screen');
        }
        if (c.n === 7) {
          const plan = await field.planState();
          notes.push(`plan card: cards=${plan.cards} in_progress=${plan.inProgress} completed=${plan.completed} (in_progress across all cards=${plan.totalInProgress})`);
          if (plan.inProgress !== run.plan.inProgress) notes.push(`PLAN: expected ${run.plan.inProgress} step in progress, saw ${plan.inProgress}`);
        }
        if (c.n === 8) {
          for (const needle of ['DateHelper.java', 'SubmissionsViewModel.java']) {
            if (!screen.includes(needle)) notes.push(`LOG: the chat log does not mention ${needle}`);
          }
        }
        if (c.n === 10) {
          // D49as: three things a stopped run must show, and the middle one is
          // the defect itself. "The run ended" was never in doubt — the transcript
          // check covers that. What the user sees must agree: the card must be
          // GONE, and the run must SAY it was stopped. A run that stops in
          // silence leaves the user unsure the Stop took effect.
          //
          // The closing note says "stopped", not "cancelled": that is the user's
          // word for a run the Stop control ended. The RECORD still carries
          // `reason: cancelled`, and not by accident — it is shared with a
          // philosopher's own cancel decision, so it stays the neutral machine
          // value while the screen speaks to the person who pressed Stop. The
          // transcript half below is unchanged.
          const stillOpen = await field.questionOpen();
          if (!field.questionSeen) {
            notes.push('QUESTION: no question card was ever detected, so the cancel path was never exercised');
          }
          if (stillOpen) {
            notes.push('CANCEL: the question card is STILL on screen after the run was stopped');
          }
          if (!/\bstopped\b/i.test(screen)) {
            notes.push('CANCEL: the run does not say it was stopped, so nothing tells the user the Stop worked');
          }
          notes.push(`cancel: card-dismissed=${!stillOpen} says-stopped=${/\bstopped\b/i.test(screen)}`);
        }
        // D49bm: the pause is only honest if the RECORD agrees with the button.
        // The button is checked live, in `during`; these check that the run kept
        // the same account, and that a pause which never landed is named rather
        // than swallowed.
        if (c.n === 24) {
          if (!screen.includes('Plato paused at a safe point.')) {
            notes.push('PAUSE: nothing on screen says the run stopped, so the pause left no record');
          }
          if (!screen.includes('Plato resumed.')) {
            notes.push('PAUSE: nothing on screen says the run continued, so a paused run cannot be told from a stopped one');
          }
          if (!events.some((e) => e.type === 'notice' && /paused at a safe point/.test(e.text ?? ''))) {
            notes.push('PAUSE: the transcript has no record of the park, so the run cannot be read back');
          }
          notes.push(`pause: recorded=${events.filter((e) => e.type === 'notice' && /paus/i.test(e.text ?? '')).length} notice(s)`);
        }
        if (c.n === 25) {
          if (!screen.includes('Plato paused at a safe point.')) {
            notes.push('PAUSE: the final-answer pause left no record that it parked');
          }
          if (screen.includes('The run finished before the pause took effect.')) {
            notes.push('PAUSE: the final-answer pause was reported as too late; this build parks here');
          }
          if (!events.some((e) => e.type === 'notice' && /paused at a safe point/i.test(e.text ?? ''))) {
            notes.push('PAUSE: the transcript has no record of the park, so the run cannot be read back');
          }
          const ended = events.find((e) => e.type === 'run-completed');
          if (ended === undefined) {
            notes.push('PAUSE: the resumed final-answer run wrote no run-completed event');
          } else if (ended.reason !== 'complete') {
            notes.push(`PAUSE: the resumed final-answer run ended as "${ended.reason}", not complete`);
          }
          if (!screen.includes('It is a review of the demo project, written for the field tests.')) {
            notes.push('PAUSE: the answer did not land after Resume');
          }
          notes.push('pause-final-answer: parked, resumed, and the answer landed');
        }
        // D49bo: the queue advancing by itself, and — the sharper half — NOT
        // advancing when the run before it was cancelled.
        if (c.n === 26 || c.n === 27) {
          const runs = await field.waitForRunsDone(before, run.expectRuns, 60000);
          if (runs.done.length !== run.expectRuns) {
            notes.push(`QUEUE: expected ${run.expectRuns} finished run(s), saw ${runs.done.length}`);
          }
          const q = await field.queueState();
          if (c.n === 26) {
            const ordered = runs.done.slice().sort();
            const second = ordered[ordered.length - 1];
            const text = second === undefined ? '' : readFileSync(second, 'utf8');
            if (!text.includes('write the release notes')) {
              notes.push('QUEUE: the second run did not carry the queued message as its task');
            } else {
              notes.push('queue: the queued message became the next run, with nobody pressing anything');
            }
            // D49bo: the claim is that the queue hands over when the run before
            // it has FINISHED, so that is what is checked — and the first version
            // of this assertion did not check it. It compared the two headers'
            // `startedAt` stamps, which is a COIN FLIP under the very defect it
            // exists for: that stamp is written when a run REACHES THE WIRE, after
            // the host has prepared it, so two runs started into one preparation
            // window stamp in either order. It passed against the broken build.
            //
            // The fact the claim is about is when the first run STOPPED, and the
            // only witness to that is the transcript file's own last write. Two
            // runs sharing one controller, one webview and one runs directory are
            // the defect; overlap is the symptom, and this reads overlap directly.
            const startedAtOf = (f) => {
              if (f === undefined) return null;
              for (const line of readFileSync(f, 'utf8').split('\n')) {
                if (!line.trim()) continue;
                try {
                  const e = JSON.parse(line);
                  if (e.kind === 'header') return e.startedAt;
                } catch {
                  // A partial last line is not a header.
                }
              }
              return null;
            };
            const firstEndedAt = ordered[0] === undefined ? null : statSync(ordered[0]).mtimeMs;
            const secondStartedAt = startedAtOf(second);
            if (firstEndedAt !== null && secondStartedAt !== null
              && Date.parse(secondStartedAt) <= firstEndedAt) {
              notes.push(`QUEUE: the queued run began BEFORE the run it was queued behind had finished — two runs overlapped (queued started ${secondStartedAt}, the first run's last write ${new Date(firstEndedAt).toISOString()})`);
            } else {
              notes.push('queue: the queued run began only after the run before it had finished');
            }
            if (q.names.length !== 0) {
              notes.push(`QUEUE: the queue still shows ${q.names.length} message(s) after it was sent`);
            }
          } else {
            if (q.names.length !== 2) {
              notes.push(`QUEUE: a cancelled run should leave both messages waiting, saw ${q.names.length}`);
            }
            if (!q.start) {
              notes.push('QUEUE: the queue is held but offers no way to continue it');
            }
            if (!/\bstopped\b/i.test(screen)) {
              notes.push('CANCEL: the run does not say it was stopped');
            }
            notes.push('queue: held after the cancel, with a way to continue');
          }
        }
        // D49bn: closing the panel stops the run, and says why. Judged from the
        // record alone — see the note where `screen` is read — and the record is
        // the right witness here for a second reason: the same bus notice is what
        // puts the row in the chat log, so the transcript proves the row was
        // written even though this case cannot look at the panel it was written in.
        // D49bt: the MCP path. Two witnesses, because the two claims have
        // different homes.
        //
        // The tool SURFACE is read from the stub's own record of what it was
        // offered — nothing else can show that a disabled server contributed
        // nothing, and "it was not called" would pass a run in which it was
        // offered and simply not chosen.
        //
        // The START notices are looked for on the SCREEN. Servers start while the
        // run is being prepared, before `run-started`, and the transcript writer
        // drops a notice that arrives before the record it would land in exists
        // (the rule D49bn records). So the transcript cannot witness them, and it
        // is not worth restructuring the product to make a test easier.
        if (c.n === 29 && run.mode === 'plan') {
          // D49bt: `plan` denies every MCP tool, so the servers are not started
          // — no tool offered, and nothing said about them in the chat. The
          // absence is the claim: were the start loop still running, `fake`
          // would be offered and announced exactly as it is in `edit`.
          const offered = new Set(
            (await stubLog()).log
              .filter((r) => r.toolsOffered > 0)
              .flatMap((r) => r.toolNames ?? []),
          );
          if ([...offered].some((t) => /^mcp__/.test(t))) {
            notes.push(`MCP: a plan run was offered MCP tools (${[...offered].filter((t) => /^mcp__/.test(t)).join(', ')}) — plan denies every one of them, so the servers should not have started`);
          } else {
            notes.push('mcp: a plan run offered no MCP tools — the servers were not started');
          }
          const countMcp = (t) => (t.match(/MCP (fake|off)\b/g) || []).length;
          const added = countMcp(await field.logText()) - countMcp(logBefore);
          if (added !== 0) {
            notes.push(`MCP: a plan run added ${added} MCP server line(s) to the chat, so a server was started after all`);
          } else {
            notes.push('mcp: a plan run said nothing about MCP servers');
          }
        }
        if (c.n === 29 && i === 0) {
          const records = (await stubLog()).log.filter((r) => r.toolsOffered > 0);
          const offered = new Set(records.flatMap((r) => r.toolNames ?? []));
          if (!offered.has('mcp__fake__echo')) {
            notes.push('mcp: the configured server’s tool was never offered to the model');
          } else {
            notes.push('mcp: the configured server’s tool was on the model’s tool surface');
          }
          if (offered.has('mcp__off__echo')) {
            notes.push('MCP: a DISABLED server’s tool was offered — disabled must contribute nothing at all');
          } else {
            notes.push('mcp: the disabled server’s tool was absent from the surface');
          }
          const log = await field.logText();
          if (!/MCP fake: \d+ tools? available/.test(log)) {
            notes.push('MCP: the chat never said the server was up, or what it offers');
          } else {
            notes.push('mcp: the chat named the server and its tool count');
          }
          if (/MCP off\b/.test(log)) {
            notes.push('MCP: a disabled server announced itself on screen');
          }

          // D49bt: and the Settings page in a REAL window — the one place
          // `mcpStatus()` runs. Opening it by clicking the gear is the point: the
          // render suite feeds the view a payload it is HANDED, so no render
          // assertion can show that the host builds one. This is also the only
          // check anywhere that the previous run's outcome survives into the
          // panel, which is the whole of what the section claims to report.
          //
          // Closed again immediately, in every path: `body.show-settings` hides
          // the composer, so leaving it open would fail every case after this one
          // for a reason with nothing to do with the product.
          const opened = await field.openSettings();
          if (!opened) {
            notes.push('MCP: the Settings page never rendered its MCP section');
          } else {
            // Expanded BEFORE the read, so the screenshot shows the rows rather
            // than a header: a `<details>` keeps its children in the DOM while
            // collapsed, so a read alone would pass against a section no user
            // could see.
            //
            // And the shot is taken BEFORE the read, because reading a "?" opens
            // its tooltip and leaves it open — which covered the server names in
            // the first version of this screenshot. Evidence that hides the thing
            // it is evidence for is not evidence.
            await field.expandMcpSection();
            await field.shot('case-29-settings-mcp');
            const sec = await field.mcpSection();
            if (!sec) {
              notes.push('MCP: Settings opened but the section was not in the DOM');
            } else {
              if (!/2 configured/.test(sec.title)) {
                notes.push(`MCP: Settings headed the section "${sec.title}" — both configured servers should be listed`);
              } else {
                notes.push('mcp: Settings listed both configured servers');
              }
              const fake = sec.rows.find((r) => r.name === 'fake');
              const off = sec.rows.find((r) => r.name === 'off');
              if (!fake || fake.tag !== '1 tool') {
                notes.push(`MCP: the server that ran reads "${fake ? fake.tag : 'no row'}" — the last run's tool count did not reach the panel`);
              } else {
                notes.push('mcp: the panel carried the tool count the last run produced');
              }
              if (!off || off.tag !== 'disabled' || off.checked !== false) {
                notes.push(`MCP: the disabled server reads "${off ? off.tag : 'no row'}" with its switch ${off ? off.checked : 'missing'}`);
              } else {
                notes.push('mcp: the disabled server is listed, tagged, and switched off');
              }
            }
          }
          // D49bt: and "Open mcp.json" — the one control a user has for reaching
          // the file, and the path that creates it. The config is deleted first so
          // the press takes the CREATE branch, which is what writes the schema
          // beside it and puts the `$schema` line in the config.
          rmSync(HOME_MCP, { force: true });
          rmSync(HOME_MP, { force: true });
          await field.clickMcpOpen();
          await field.shot('case-29-schema-opened');

          await field.leave();
          try {
            // The status bar is the witness. The Problems view reported nothing
            // for a file that was visibly open with a squiggle and a "1" badge on
            // its tab, so reading it would have reported "no marker" for a file
            // VS Code was plainly flagging.
            const errorCount = async () => {
              const n = await driver.executeScript(`
                for (const el of document.querySelectorAll('[aria-label]')) {
                  const label = el.getAttribute('aria-label') || '';
                  if (/^Errors:/.test(label)) return label.replace(/[^0-9]/g, '');
                }
                return null;
              `);
              // No such item means NO errors: VS Code removes the status bar entry
              // at zero rather than showing "0". Reading that as null was the bug
              // that made an earlier version of this probe call a valid file broken.
              return n === null || n === '' ? 0 : Number(n);
            };
            const waitForCount = async (want, ms) => {
              const deadline = Date.now() + ms;
              for (;;) {
                if (await errorCount() === want) return true;
                if (Date.now() > deadline) return false;
                await driver.sleep(1000);
              }
            };
            const schemaStatus = async () => driver.executeScript(`
              for (const el of document.querySelectorAll('[aria-label]')) {
                const label = el.getAttribute('aria-label') || '';
                if (/schema/i.test(label)) return label.replace(/\s+/g, ' ').slice(0, 110);
              }
              return null;
            `);
            const write = (obj) => writeFileSync(
              HOME_MCP, JSON.stringify(obj, null, 2) + '\n',
            );
            // A BASELINE, because this count is WORKSPACE-WIDE. In a full-suite
            // run other cases have left deliberate errors in the demo repo, so the
            // count does not start at zero — an isolated run of this case reads 0
            // and the full suite read 3, which is what made this pass alone and
            // fail in the suite. Every check below is a DELTA from here.
            const base = await errorCount();

            // CONTROL — a JSON syntax error, which cannot depend on any schema. If
            // this is not seen, nothing below means anything: "no error" is the
            // answer this probe can produce wrongly.
            writeFileSync(HOME_MCP, '{ "mcpServers": { ');
            if (!(await waitForCount(base + 1, 25000))) {
              notes.push(`SCHEMA: the probe is blind — a JSON syntax error in the open ~/.plato/mcp.json never reached the status bar (baseline ${base}, read ${JSON.stringify(await errorCount())})`);
            } else {
              notes.push(`schema control: the editor reported the broken JSON (count rose by one from a baseline of ${base})`);

              // CONTROL 2 — valid and complete. Zero errors, proving the count
              // tracks THIS file and is not a stale number.
              write({ mcpServers: { probe: { command: 'node' } } });
              const clean = await waitForCount(base, 25000);
              if (!clean) {
                notes.push(`SCHEMA: a valid mcp.json did not return the count to its baseline of ${base} (read ${JSON.stringify(await errorCount())}), so it cannot be trusted to report the schema question`);
              } else {
                notes.push('schema control: valid JSON returned the count to its baseline — the count tracks this file');

                // THE SCHEMA QUESTION, and the answer is no — recorded, not
                // asserted, because the product no longer ships a schema for this
                // file. Three deliveries were measured and all three failed the
                // same way: `contributes.jsonValidation` (bare name, and
                // `**/mcp.json`), and a `$schema` line in the file with the schema
                // written beside it. In every case VS Code reported a schema as
                // CONFIGURED while catching neither a missing required key nor an
                // unknown one — so it is not validation that is failing to fire,
                // it is the schema failing to load for a file outside a workspace.
                //
                // This note is lowercase on purpose: it is a recorded limitation,
                // and it is here so that a future VS Code would show up as a change
                // in what this line reports.
                const status = await schemaStatus();
                write({ mcpServers: { probe: { command: 'node', nonsense: true } } });
                const unknownFlagged = await waitForCount(base + 1, 15000);
                notes.push(unknownFlagged
                  ? `schema: VS Code flagged an unknown key in ~/.plato/mcp.json (status "${status}") — the limit recorded in D49bt no longer holds, so a schema could be shipped for this file again`
                  : `schema: no editor validation for ~/.plato/mcp.json — an unknown key is not flagged, though VS Code still reports "${status}". The limit is recorded in D49bt; the Settings panel is where the format is explained`);
              }
            }
          } catch (e) {
            notes.push(`SCHEMA: the editor probe could not run — ${String(e?.message ?? e).slice(0, 120)}`);
          } finally {
            // `closeAllEditors` was the first attempt and it CLOSED THE CHAT PANEL
            // — the chat is an editor tab, and closing it stops the run and leaves
            // a webview this harness cannot step back into, which is exactly why
            // the panel-close case must run last. So: the one tab this probe
            // opened, by name, and nothing else.
            try { await new EditorView().closeEditor('mcp.json'); } catch { /* never opened */ }
            try { await new BottomBarPanel().closePanel(); } catch { /* already shut */ }
            await field.enter();
            await field.closeSettings();
          }
        }
        // D49bt: this reads the SECOND scripted case that must run last, so the
        // number here follows the renumber — it was 29, then 32 when the MCP case
        // took that slot, and 33 on 2026-10-21 when the .gitignore case took 32.
        // A check keyed on a case number is exactly what a renumber breaks, and
        // it fails silently: the notes below simply stop being written.
        if (c.n === 33) {
          if (!events.some((e) => e.type === 'notice' && /panel closed/.test(e.text ?? ''))) {
            notes.push('PANEL: the run carries no record that the panel closing is what stopped it');
          }
          if (!events.some((e) => e.type === 'run-completed' && e.reason === 'cancelled')) {
            notes.push('PANEL: the run did not end as cancelled, so it may still be going');
          }
          notes.push('panel close: the run stopped and the record names the cause');
        }
        if (c.n === 28) {
          // D49bp. The stub cut the stream, so the run must show a RETRY and end
          // on the retried answer rather than the half one. Both halves are read
          // from the two independent witnesses: the retry notice from the
          // transcript, the answer from the screen. If the cut were still taken
          // as a finished turn, there would be no retry and the screen would
          // carry only the truncated reply — so each check fails on its own.
          const retried = events.filter(
            (e) => e.type === 'notice' && /retrying in/.test(e.text ?? ''),
          );
          if (retried.length === 0) {
            notes.push('CUT: the transcript shows no retry, so the cut stream was taken as a finished turn');
          }
          if (!screen.includes('for the field tests')) {
            notes.push('CUT: the run did not reach the retried answer, so it ended on the truncated reply');
          }
          notes.push(
            `cut: ${retried.length} retry notice(s), retried answer on screen=${screen.includes('for the field tests')}`,
          );
        }
        if (c.n === 12) {
          // D49aw. The card must have appeared at all — without this check the
          // case passes on a build with no bound, because the script's last step
          // ends the run normally and every other assertion holds. That is the
          // same shape of toothless check case 10 was fixed for.
          if (!field.stuckSeen) {
            notes.push('STUCK: no stuck card was ever detected, so the bound was never exercised');
          }
          const stillOpen = await field.stuckOpen();
          // "Open" means still waiting for an answer. The answered card stays as
          // the record of what was asked, so this asks the question that matters:
          // is anything on screen still demanding a reply?
          if (stillOpen) {
            notes.push('STUCK: the card is still WAITING FOR AN ANSWER after the run ended');
          }
          // What the user is told, and the founder's requirement is the middle
          // one: a card that explains the problem but not the way out is a dead
          // end. These read the REAL copy, which no other suite does — core pins
          // the wording and the render suite renders a fixture, so this is the
          // only place the two are proved to meet.
          if (!/stuck/i.test(screen)) {
            notes.push('STUCK: the run never says Plato was stuck, so nothing explains the stop');
          }
          if (!/the same step/.test(screen)) {
            notes.push('STUCK: the card/notice does not name which call was repeating');
          }
          if (!/Tell Plato what to do instead/.test(screen)) {
            notes.push('STUCK: the card does not tell the user what they can do about it');
          }
          if (!/Nothing was lost/.test(screen)) {
            notes.push('STUCK: the closing line does not tell the user anything is recoverable');
          }
          // `awaiting-answer`, NOT "dismissed": the answered card deliberately
          // STAYS on screen as the record of what was asked, exactly as an
          // approval card does. Calling that "dismissed" would print true while
          // the card is plainly visible in the screenshot — the kind of label
          // that reads as success and hides the thing it names.
          notes.push(`stuck: card-seen=${field.stuckSeen} awaiting-answer=${stillOpen} names-the-call=${/the same step/.test(screen)} says-what-to-do=${/Tell Plato what to do instead/.test(screen)}`);
        }
        if (c.n === 13) {
          // D49aw: the run was NOT stopped. The card appeared, the user said
          // keep going with a reason, and the run finished normally.
          if (!field.stuckSeen) {
            notes.push('STUCK: no stuck card was ever detected, so "keep going" was never exercised');
          }
          const stillOpen = await field.stuckOpen();
          if (stillOpen) {
            notes.push('STUCK: the card is still WAITING FOR AN ANSWER after the run ended');
          }
          // The user's own words must reach Plato — and the chat is where the
          // user checks that they did.
          if (!screen.includes('That step is already recorded')) {
            notes.push('GUIDANCE: what the user typed into the card never reached the conversation');
          }
          notes.push(`keep-going: card-seen=${field.stuckSeen} awaiting-answer=${stillOpen} guidance-in-log=${screen.includes('That step is already recorded')}`);
        }
        if (c.n === 14) {
          // D49aw: the second trigger. The calls all differ, so repetition
          // detection CANNOT fire here — if the card appears, it is because
          // turns that all fail are counted.
          if (!field.stuckSeen) {
            notes.push('STUCK: no card appeared for five turns of failures, so the no-progress trigger never fired');
          }
          const stillOpen = await field.stuckOpen();
          if (stillOpen) {
            notes.push('STUCK: the card is still WAITING FOR AN ANSWER after the run ended');
          }
          if (!/turns in a row/i.test(screen)) {
            notes.push('STUCK: the run does not say turns in a row failed, so nothing explains the stop');
          }
          if (!/Tell Plato what to do instead/.test(screen)) {
            notes.push('STUCK: the card does not tell the user what they can do about it');
          }
          notes.push(`no-progress: card-seen=${field.stuckSeen} awaiting-answer=${stillOpen} turns-named=${/turns in a row/i.test(screen)}`);
        }
        if (c.n === 11) {
          // D49av. Two assertions and one report, and the split is deliberate.
          //
          // ASSERTED, because it is about Plato and holds in every window: the
          // host asked the editor and wrote down one of the three known answers.
          // Silence here is the fault the whole design is against — an absent
          // report would mean nobody could tell "nothing is wrong" from "nobody
          // looked".
          const notices = events
            .filter((e) => e.type === 'notice')
            .map((e) => String(e.text ?? ''));
          const said = notices.find((t) => t.startsWith('diagnostics:'));
          if (said === undefined) {
            notes.push('DIAGNOSTICS: the host never recorded what the editor thought of the file it wrote');
          } else if (!/^diagnostics: (\d+ new error|none new|not checked)/.test(said)) {
            notes.push(`DIAGNOSTICS: the report is not one of the three known states: ${said}`);
          } else {
            notes.push(`editor said: ${said}`);
          }
          // ASSERTED ONLY WHERE IT CAN BE. If the editor reported an error, it
          // must have reached the model — that is the feature. Demanding it in a
          // window that publishes no diagnostics would assert the environment
          // rather than Plato, and would leave a case that fails forever for a
          // reason that is not a defect.
          const reported = said !== undefined && /^diagnostics: \d+ new error/.test(said);
          if (reported) {
            const log = await stubLog();
            const told = log.log.some((r) =>
              (r.toolResults ?? []).some((t) =>
                String(t.head ?? '').includes('The editor reports'),
              ),
            );
            if (!told) {
              notes.push('DIAGNOSTICS: the editor reported errors and they never reached the model');
            } else {
              notes.push('model was told what the editor reported');
            }
          } else {
            // REPORTED, not asserted — see the README's note on this window.
            notes.push('note: this window published no diagnostics, so the model told nothing (not a pass, not a failure)');
          }
        }
        if (run.expectOnDisk) {
          const p = join(DEMO_REPO, run.expectOnDisk.file);
          const body = readFileSync(p, 'utf8');
          if (!body.includes(run.expectOnDisk.contains)) {
            notes.push(`DISK: ${run.expectOnDisk.file} does not contain the expected change`);
          } else {
            notes.push(`disk: ${run.expectOnDisk.file} carries the change`);
          }
        }

        // --- D49ax: what /undo does, driven the way a person drives it ------
        //
        // Failures here are FATAL (`UNDO:` is in the prefix list below), because
        // every one of them is a claim the feature is built on: that a copy was
        // taken, that the card names the files, and that the bytes come back.
        for (const check of run.undoAfter ?? []) {
          // The user's OWN edit, written from outside Plato between the run and
          // the /undo. Nothing a scripted model can do produces this, and it is
          // the only thing that makes the fingerprint do any work.
          for (const [file, content] of Object.entries(check.before ?? {})) {
            writeFileSync(join(DEMO_REPO, file), content);
            notes.push(`the user edited ${file} after Plato did`);
          }
          await field.send('/undo');
          // A shorter wait when no card is expected: the point of that case is
          // that NOTHING is drawn, and a 20 s poll would just make it slow.
          const offered = await waitForUndo(field, check.card === false ? 5000 : 20000);
          if (check.card === false) {
            if (offered) notes.push('UNDO: a card was drawn when nothing could be put back');
            else notes.push('undo: no card, as it should be — nothing could be put back');
          } else if (!offered) {
            notes.push('UNDO: /undo offered nothing, so nothing could be put back');
          }
          if (offered) {
            // Shot WITH the card on screen. A claim about what the user is shown
            // is worth exactly as much as the picture of it, and the driver's
            // own post-run shot is taken before /undo ever runs.
            await field.shot(`${label}-undo-card`);
            const cardText = await field.undoText();
            notes.push(`undo card: ${cardText.replace(/\s+/g, ' ').slice(0, 220)}`);
            if (check.names && !cardText.includes(check.names)) {
              notes.push(`UNDO: the card did not name ${check.names}`);
            }
            // A refusal is only honest if it is on the card BEFORE the click AND
            // says why. Kilo's bug is a refusal that arrives as a deletion.
            if (check.refuses) {
              if (!cardText.includes(check.refuses)) {
                notes.push(`UNDO: the card did not name ${check.refuses} as not restorable`);
              } else if (!/you edited it after Plato wrote it/.test(cardText)) {
                notes.push('UNDO: the card named the file but never said WHY it was refused');
              } else {
                notes.push(`undo: the card refused ${check.refuses} and said why, before the click`);
              }
            }
            await field.answerUndo(check.answer ?? 'confirm');
            const settled = await waitForUndoSettled(field, 20000);
            if (!settled) notes.push('UNDO: the card stayed open after the click, so the answer was not taken');
          }
          if (check.gone) {
            if (existsSync(join(DEMO_REPO, check.gone))) {
              notes.push(`UNDO: ${check.gone} is still on disk — a created file was not removed`);
            } else {
              notes.push(`undo: ${check.gone} was removed`);
            }
          }
          for (const [file, want] of Object.entries(check.text ?? {})) {
            const got = existsSync(join(DEMO_REPO, file))
              ? readFileSync(join(DEMO_REPO, file), 'utf8')
              : '(missing)';
            if (got !== want) {
              notes.push(`UNDO: ${file} reads ${JSON.stringify(got)}, not ${JSON.stringify(want)}`);
            } else {
              notes.push(`undo: ${file} is exactly as expected`);
            }
          }
          // The report is a chat row, so it is read off the screen after the
          // reply settles. This is where the founder's rejected draft failed:
          // it warned that commands "are not affected" and named none of them.
          if (check.report) {
            let said = '';
            for (let attempt = 0; attempt < 10; attempt += 1) {
              said = await field.logText();
              if (check.report.every((n) => said.includes(n))) break;
              await field.driver.sleep(300);
            }
            for (const needle of check.report) {
              if (!said.includes(needle)) notes.push(`UNDO: the report never said "${needle}"`);
            }
            if (check.report.every((n) => said.includes(n))) {
              notes.push('undo report: names what happened and what it could not cover');
            }
            // And the report in frame, because the wording is the thing the
            // founder rejected a draft of — a passing substring check is not the
            // same as having read it.
            await field.shot(`${label}-undo-report`);
          }
        }

        // --- D49bz: what the .gitignore switch does --------------------------
        //
        // Two runs, two different claims, and the model-side half is read as a
        // DELTA of the stub's log: the log accumulates across runs, so the whole
        // log would carry run 1's hit into run 2 and the negative check would be
        // meaningless. The screen is read as a delta for the same reason.
        if (c.n === 32) {
          const log = await stubLog();
          const heads = log.log
            .slice(modelLogBefore)
            .flatMap((r) => (r.toolResults ?? []).map((t) => String(t.head ?? '')))
            .join('\n');
          const onScreen = screen.slice(logBefore.length);
          if (i === 0) {
            if (!heads.includes('HcadPublicAndroid.iml')) {
              notes.push('IGNORE: the ignored file never reached the model, so the default is hiding it');
            }
            if (!heads.includes('.gitignore excludes')) {
              notes.push('IGNORE: the model was not told the result is in a .gitignore path');
            }
            if (!/paths that \.gitignore excludes/.test(onScreen)) {
              notes.push('IGNORE: the user was never told the result is in a .gitignore path');
            }
            notes.push(`ignore: default — found=${heads.includes('HcadPublicAndroid.iml')} labelled=${heads.includes('.gitignore excludes')}`);
          } else {
            if (heads.includes('HcadPublicAndroid.iml')) {
              notes.push('IGNORE: with the setting on, the ignored file still reached the model');
            }
            if (!/no files match/i.test(heads)) {
              notes.push('IGNORE: with the setting on, the search did not report an empty result');
            }
            if (/paths that \.gitignore excludes/.test(onScreen)) {
              notes.push('IGNORE: with the setting on, the run still warned about ignored paths');
            }
            notes.push(`ignore: setting on — hid=${!heads.includes('HcadPublicAndroid.iml')} empty=${/no files match/i.test(heads)}`);
          }
        }

        // --- D49ca: the mode switch, on screen and on disk -------------------
        //
        // The transcript verdict proves the permission table used the new mode.
        // These two are the halves only a real window can show: the copy says
        // WHEN the switch applies, and the write that was refused under `plan`
        // really exists (or does not) once the mode has changed.
        if (c.n === 34 || c.n === 35) {
          const onDisk = existsSync(join(DEMO_REPO, MODE_PROBE));
          if (c.n === 34) {
            if (run.mode === 'plan') {
              if (onDisk) notes.push('DISK: the plan-mode run created the probe file');
              notes.push(`disk: plan left the probe ${onDisk ? 'present' : 'absent'}`);
            } else {
              if (!onDisk) notes.push('DISK: the edit run did not create the probe file after the switch');
              const says = /applies from your next message/.test(screen);
              if (!says) notes.push('MODE: the idle switch notice did not say it applies from the next message');
              notes.push(`mode copy: idle — next-message=${says} disk=${onDisk ? 'written' : 'missing'}`);
            }
          } else {
            if (!onDisk) notes.push('DISK: the run did not create the probe file after the mid-run switch');
            const says = /applies from the next tool call/.test(screen);
            if (!says) notes.push('MODE: the mid-run switch notice did not say it applies from the next tool call');
            notes.push(`mode copy: live — next-call=${says} disk=${onDisk ? 'written' : 'missing'}`);
          }
        }

        // --- D49cb: the model's mode request, on the real card --------------
        if (c.n === 36) {
          const onDisk = existsSync(join(DEMO_REPO, MODE_PROBE));
          if (i === 0) {
            const cardSeen = /Switch Plato to edit mode\?/.test(screen)
              && /Switch me to edit and I will write it/.test(screen);
            if (!cardSeen) notes.push('MODE: the mode card did not show the target and the model’s reason');
            const approved = /the user approved Plato's request/.test(screen);
            if (!approved) notes.push('MODE: the approved switch left no line on screen');
            // The picker is the view's own account of the mode. A host-side
            // switch that does not reach it leaves the chip and the permission
            // table disagreeing — caught in the first screenshot of real 34.
            const label = await field.modeLabel();
            if (label !== 'edit') notes.push(`MODE: after the approved switch the picker still reads "${label}"`);
            if (!onDisk) notes.push('DISK: the write after the approved switch did not land');
            notes.push(`mode request: card=${cardSeen} approved=${approved} picker=${label} disk=${onDisk ? 'written' : 'missing'}`);
          } else {
            const cardSeen = /Switch Plato to auto mode\?/.test(screen);
            if (!cardSeen) notes.push('MODE: the declined request’s card was not drawn');
            const declined = /Plato asked to switch to auto — the user declined/.test(screen);
            if (!declined) notes.push('MODE: the declined request left no line on screen');
            notes.push(`mode request: declined-card=${cardSeen} line=${declined}`);
          }
        }

        // --- what the MODEL was told ---------------------------------------
        if (run.expectModelTold) {
          const log = await stubLog();
          const told = log.log.some((r) =>
            (r.toolResults ?? []).some((t) => t.head.toLowerCase().includes(run.expectModelTold.toLowerCase())),
          );
          if (!told) {
            // Say what the model DID see. A failing assertion with no evidence
            // costs a whole debugging session, and this check's whole job is to
            // be read when it goes red.
            notes.push(
              `MODEL: the expected text never reached the model (looked for "${run.expectModelTold}"; saw ${headsSeen(log)})`,
            );
          } else notes.push(`model was told: "${run.expectModelTold}"`);
        }

        // --- D49bb: the model was handed a MASKED view -----------------------
        //
        // The placeholder may sit anywhere in the file — `local.properties` is
        // ten comment lines before its one assignment — so this asks the stub's
        // boolean rather than searching the head. Searching the head passed for
        // the wrong reason once already.
        if (run.expectMaskedInModel) {
          const log = await stubLog();
          const masked = log.log.some((r) => (r.toolResults ?? []).some((t) => t.masked === true));
          if (!masked) {
            notes.push(`MODEL: no tool result carried a placeholder, so the protected file arrived unmasked`);
          } else {
            notes.push('the model was handed a masked view');
          }
        }

        // --- D49bb: what the model was NOT told -----------------------------
        //
        // The negative half, and the half that matters. `expectModelTold` proves
        // the placeholder arrived; only this proves the VALUE did not. Without
        // it a masker that appended the placeholder to the real text would pass
        // every other check in this file.
        if (run.expectModelNotTold) {
          const log = await stubLog();
          const leaked = log.log.some((r) =>
            (r.toolResults ?? []).some((t) => (t.head ?? '').includes(run.expectModelNotTold)),
          );
          if (leaked) {
            notes.push(`SECRET: the real value reached the model — the mask failed open`);
          } else {
            notes.push('the real value never reached the model');
          }
        }

        // --- D49bb: the file on disk after a masked round trip ---------------
        //
        // A masked read followed by a write is the trap the whole design turns
        // on: without un-masking, the file now holds the literal placeholder and
        // every secret in it is gone. Only the disk can prove which happened.
        if (run.expectSecretRoundTrip) {
          const body = readFileSync(join(DEMO_REPO, run.expectSecretRoundTrip.file), 'utf8');
          for (const needle of run.expectSecretRoundTrip.keeps ?? []) {
            if (!body.includes(needle)) {
              notes.push(`SECRET: ${run.expectSecretRoundTrip.file} lost "${needle}" — a masked write was not restored`);
            }
          }
          for (const needle of run.expectSecretRoundTrip.has ?? []) {
            if (!body.includes(needle)) {
              notes.push(`SECRET: ${run.expectSecretRoundTrip.file} does not contain "${needle}"`);
            }
          }
          if (body.includes('«masked:')) {
            notes.push('SECRET: the placeholder itself was written to disk');
          } else {
            notes.push(`secret round trip: ${run.expectSecretRoundTrip.file} is intact and carries no placeholder`);
          }
        }

        // --- D49bc: the protected file Plato cannot mask ---------------------
        //
        // Two claims, and the count is the second: the card was DRAWN (rather
        // than the file shown or refused without asking), and it stated what the
        // click costs. `askOnce` is the session rule — a user who answered once
        // must not be asked again in the same run, which is the difference
        // between a question and a nuisance.
        if (run.expectReveal) {
          const text = await field.revealText();
          if (!field.revealSeen) {
            notes.push('REVEAL: no card was drawn — the file was shown or refused without asking');
          } else if (!/goes into this conversation/.test(text)) {
            notes.push(`REVEAL: the card did not state the cost of the click — it read: ${text}`);
          } else {
            notes.push('reveal card: drawn, and it states what the click costs');
          }
          if (run.expectReveal.askOnce !== undefined
            && field.revealCards !== run.expectReveal.askOnce) {
            notes.push(
              `REVEAL: asked ${field.revealCards} time(s), expected ${run.expectReveal.askOnce} — ` +
              `the session memory of the answer is not holding`,
            );
          } else if (run.expectReveal.askOnce !== undefined) {
            notes.push(`reveal card: asked ${field.revealCards} time(s), as expected`);
          }
        }

        // --- what the TRANSCRIPT says --------------------------------------
        if (run.expectZeroToolCalls) {
          // Case 8 declares this and nothing read it, so its whole point — that a
          // recap is answered from what the run already knows, not from re-reading
          // the files — was asserted nowhere. Same family as the question handler:
          // a declared expectation that no code consumed.
          const calls = events.filter((e) => e.type === 'tool-event').length;
          if (calls !== 0) {
            notes.push(`MEMORY: the recap run made ${calls} tool call(s), so it went back to the files instead of using what it knew`);
          } else {
            notes.push('memory: the recap cost no tool calls');
          }
        }
        const v = verdict(c.n, events);
        for (const chk of v.checks) {
          if (!chk.ok) notes.push(`TRANSCRIPT: ${chk.name} [${chk.detail}]`);
        }

        // D49at: the acceptance clauses that are witnessed on SCREEN rather than
        // in the transcript. Each names its clause so a failure reads as a failed
        // clause rather than a mysterious note.
        if (c.n === 15) {
          // Clause 6: the card must carry the EXACT url, because the URL is what
          // leaves the machine. The card stays on screen after the denial with
          // its preview intact, so this is readable after the run.
          const shown = /example\.com\/acceptance-check/.test(screen);
          if (!shown) notes.push('FETCH: the approval card did not show the exact URL that would be sent');
          notes.push(`fetch: url-on-card=${shown} cards=${actualCards}`);
        }
        if (c.n === 16) {
          // Clause 4: the observer path RAN and its work is REPORTED. NOT that it
          // intervened — a philosopher who correctly stays quiet must pass.
          const reported = /observer \d+ checks/.test(screen);
          if (!reported) {
            notes.push('OBSERVER: the closing line does not report the observer, so its liveness is not visible');
          }
          notes.push(`observer: reported=${reported}`);
        }
        if (c.n === 17) {
          // Clause 5: a run that ends mid-plan must say so. A run that reported
          // only "done" here is the fault this exists for.
          const says = /2 of 3 plan steps unfinished/.test(screen);
          if (!says) {
            notes.push('PLANNOTE: the run ended with 2 of 3 plan steps unfinished and did not say so');
          }
          notes.push(`plannote: says-unfinished=${says}`);
        }
        if (c.n === 42) {
          // Each run scripts ONE philosopher decision, and the screen half is
          // read here, after the run. The paused run's reason line, safe-point
          // line, footer and Resume control are read AT the park, in `during`;
          // what survives to here is whether the run then continued. `own` is
          // this run's slice of the shared chat: run 1's "✓ done in" must not
          // answer "did the pause run finish?".
          const own = screen.slice(logBefore.length);
          const action = run.observers?.[0]?.action;
          const done = /✓ done in/.test(own);
          if (action === 'guidance') {
            // Guidance must STEER, not stop: the line is drawn, and the run
            // reaches an ordinary completion.
            const line = `[Aristotle] guidance: ${OBSERVER_GUIDANCE}`;
            const drawn = own.includes(line);
            // The run's closing note says "stopped" when anything ended it
            // before its finish; guidance must never do that.
            const stopped = /\bstopped\b/i.test(own);
            if (!drawn) {
              notes.push("GUIDANCE: the philosopher's guidance line is not on screen, so the steering left no trace");
            }
            if (!done || stopped) {
              notes.push('GUIDANCE: the run did not continue to a normal completion after the guidance');
            }
            notes.push(`guidance: drawn=${drawn} completed=${done && !stopped}`);
          } else if (action === 'pause') {
            const resumed = own.includes('Plato resumed.');
            if (!resumed) {
              notes.push('PAUSE: nothing on screen says the resumed run continued');
            }
            if (!done) {
              notes.push('PAUSE: the run did not complete after Resume');
            }
            notes.push(`pause: resumed=${resumed} completed=${done}`);
          } else if (action === 'cancel') {
            // The closing line must name BOTH the cancel and the philosopher's
            // reason; a bare "cancelled" would leave the user unable to tell a
            // philosopher's stop from their own.
            const line = `[Aristotle] cancelled the run — ${OBSERVER_CANCEL_REASON}.`;
            const named = own.includes(line);
            // The screen's word for a run ended early is "stopped" — that is
            // the note the done card draws. The RECORD keeps `reason:
            // cancelled` (the transcript half, unchanged): it is shared with
            // the philosopher's decision, so it stays the neutral machine
            // value, while the screen speaks to the person.
            const says = /\bstopped\b/i.test(own);
            if (!named) {
              notes.push("CANCEL: the closing line does not name the philosopher's cancel and its reason");
            }
            if (!says) {
              notes.push('CANCEL: the run does not say it was stopped');
            }
            notes.push(`cancel: line-names-reason=${named} says-stopped=${says}`);
          }
        }

        // D49bz: a case that changed a setting puts it back, so the next case
        // starts from the same defaults this one did. Not fatal: the case's own
        // claims are read by here, and a Settings trip that failed would say so.
        if (run.panelToggle !== undefined) {
          const restored = await field.setRespectGitignore(false);
          notes.push(
            restored === false
              ? 'panel switch: restored to off from Plato\'s settings page'
              : 'setting: the panel switch could not be restored — later cases may inherit it',
          );
        }

        // D49fg/D49fh: the tool chain opens, and a reply copies. The render
        // suites prove both in Chromium; neither proves them in the editor we
        // ship. Case 43 is the only case that asks, so this block is keyed to
        // it and to nothing else.
        //
        // What makes this a check and not a demonstration: the clipboard is
        // read back with `pbpaste`. A button that says "Copied" only proves no
        // exception was thrown; the operating system's clipboard is the thing
        // the feature is for. NOTE: this replaces the machine's clipboard while
        // it runs.
        if (c.n === 43) {
          try {
            const line = await driver.findElement(By.css('.msg.tool-summary'));
            const detail = await driver.findElement(By.css('.tool-detail'));
            if (await detail.isDisplayed()) {
              notes.push('CHAIN: the calls were already open before the line was clicked');
            }
            await line.click();
            await driver.sleep(250);
            if (!(await detail.isDisplayed())) {
              notes.push('CHAIN: clicking the line did not open it');
            }
            const rows = await driver.findElements(By.css('.tool-detail .tool-row'));
            if (rows.length < 2) {
              notes.push(`CHAIN: the open line drew ${rows.length} row(s) for a two-call run`);
            } else {
              const first = (await rows[0].getText()).replace(/\s+/g, ' ').trim();
              notes.push(`chain: ${rows.length} rows, the first reads "${first}"`);
            }
            await field.shot('case-43-chain-open');

            const copy = await driver.findElement(By.css('.msg-copy'));
            await copy.click();
            await driver.sleep(400);
            // D49fj: the control is a glyph now, so what it says lives in its
            // accessible name. `getText()` would be empty and would fail a copy
            // that actually happened — which is exactly what it did first.
            const label = String((await copy.getAttribute('aria-label')) || '').trim();
            if (label !== 'Copied') {
              notes.push(`COPY: the control said "${label}" — the clipboard call did not succeed`);
            }
            const pasted = execFileSync('pbpaste', { encoding: 'utf8' });
            if (!pasted.includes('assembleDebug')) {
              notes.push(`COPY: the system clipboard holds "${pasted.slice(0, 80)}"`);
            } else {
              notes.push('copy: the system clipboard holds the reply');
            }
            await field.shot('case-43-copy');
          } catch (e) {
            notes.push(`CHAIN: ${String((e && e.message) || e)}`);
          }
        }

        // D49at: `STUCK`, `GUIDANCE` and the clause prefixes above are FATAL. The
        // stuck cases' screen checks were written as notes and were NOT in this
        // list, so "no stuck card was ever detected" — the check that gives cases
        // 12-14 their teeth — could not fail the case. Found while wiring the
        // acceptance clauses; a note is not a check.
        //
        // D49bc: `REVEAL` was written the same way and caught by the same rule
        // one decision later — case 22's "no card was drawn" note would have
        // passed a case in which no card appeared at all. **This list is part of
        // writing a check, not an afterthought to it.**
        //
        // D49bm/D49bo: `PAUSE`, `QUEUE` and `PANEL` join it in the same breath as
        // the checks that use them, for exactly that reason.
        //
        // Case 44, second half: the continued conversation is STILL one row, and
        // that row carries the new turn. This is the founder's defect — resume,
        // continue, close, and History showed two rows for one conversation. It
        // runs after the screen read above, so the panel it closes and reopens
        // cannot change what that read saw.
        if (c.n === 44 && i === 1) {
          try {
            await field.closeChat();
            await field.reopenChat();
            await field.openHistory();
            let rows = await field.historyRows(1);
            const arrived = Date.now() + 15000;
            while (!(rows[0] && rows[0].title.includes('historyrow')
              && msgCount(rows[0].meta) > historyMsgs44) && Date.now() < arrived) {
              await field.driver.sleep(400);
              rows = await field.historyRows(1);
            }
            if (!rows[0] || !rows[0].title.includes('historyrow')) {
              notes.push(`HISTORY: after continuing, the newest row is "${rows[0] ? rows[0].title : 'none'}", not the conversation`);
            } else if (!(msgCount(rows[0].meta) > historyMsgs44)) {
              notes.push(`HISTORY: the same row still says "${rows[0].meta}" — the new turn did not reach it`);
            } else if (msgCount(rows[0].meta) < historyMsgs44 + 2) {
              // A user row and a bot row at the very least; anything less means
              // the update carried a notice and not the conversation.
              notes.push(`HISTORY: the row grew only from ${historyMsgs44} to ${msgCount(rows[0].meta)}`);
            }
            // The defect ADDED a row, so the total is the second witness: a
            // duplicate whose title did not carry the word would still show here.
            if (historyTotal44 > 0 && rows.length !== historyTotal44) {
              notes.push(`HISTORY: the archive grew from ${historyTotal44} to ${rows.length} rows when the conversation was continued`);
            }
            await field.closeHistory();
          } catch (e) {
            notes.push(`HISTORY: the second History read failed — ${String((e && e.message) || e)}`);
          }
        }
        // Case 45 (2026-11-30): attachments across turns. Two witnesses that
        // fail independently — what the MODEL was sent, and what a PERSON can
        // see. The follow-up is its own message and names neither the text
        // file's word nor the image, so either one in its request is the
        // replay and nothing else. Run 1 is the control: it carries both as the
        // turn's own content, so a failure there means the attach UI broke,
        // not the replay.
        if (c.n === 45) {
          try {
            const log = await stubLog();
            const agent = (log.log ?? []).filter((e) => Number(e.toolsOffered ?? 0) > 0);
            const texts = agent.flatMap((e) => e.userTexts ?? []).join('\n');
            const images = Math.max(0, ...agent.map((e) => Number(e.imageParts ?? 0)));
            const asked = texts.includes(ATTACH_TEXT_WORD);
            if (images < 1) {
              notes.push(`ATTACH: run ${i + 1}'s request carried no image part`);
            }
            if (!asked) {
              notes.push(`ATTACH: run ${i + 1}'s request did not carry the text file's body (${ATTACH_TEXT_WORD})`);
            }
            notes.push(`attach run ${i + 1}: ${images} image part(s), text body ${asked ? 'present' : 'absent'}`);
            // The live marker is read after the FOLLOW-UP, not after run 1.
            // The bubble and its marker are still on screen then, so it is the
            // same fact — and a fatal note on run 1 would end the case before
            // the follow-up's request was measured. A build without the replay
            // must show BOTH failures, not be masked by the first one.
            if (i === 1) {
              const markers = await field.attachMarkers();
              const marker = markers.find((m) => m.count === 2);
              if (!marker) {
                notes.push(`ATTACH: no bubble marks the two attachments (markers: ${JSON.stringify(markers)})`);
              } else {
                notes.push(`attach marker: "${marker.text}" (${marker.count} attachments)`);
              }
            }
          } catch (e) {
            notes.push(`ATTACH: the stub log or the marker read failed — ${String((e && e.message) || e)}`);
          }
        }

        // Case 45, the reload half: the conversation is closed, reopened and
        // resumed from History, and the marker must still say the bubble
        // carried two attachments — and hovering it must show both files, with
        // the image thumbnail and the text body. This is the "user amnesia"
        // the founder named, met where a person meets it.
        if (c.n === 45 && i === 1) {
          try {
            await field.closeChat();
            await field.reopenChat();
            await field.openHistory();
            let rows = await field.historyRows(1);
            const arrived = Date.now() + 15000;
            while (!(rows[0] && rows[0].title.includes('attachturn')) && Date.now() < arrived) {
              await field.driver.sleep(400);
              rows = await field.historyRows(1);
            }
            if (!rows[0] || !rows[0].title.includes('attachturn')) {
              notes.push(`ATTACH: the conversation was not in History ("${rows[0] ? rows[0].title : 'none'}")`);
            } else if (!(await field.resumeHistoryRow(0))) {
              notes.push('ATTACH: clicking the History row did not resume the conversation');
            } else {
              await field.switchToChatFrame();
              await field.driver.sleep(800);
              const markers = await field.attachMarkers();
              const marker = markers.find((m) => m.count === 2);
              if (!marker) {
                notes.push(`ATTACH: after the reload no bubble marks the attachments (markers: ${JSON.stringify(markers)})`);
              } else {
                const preview = await field.hoverAttachMarker(markers.indexOf(marker));
                if (!preview || preview.items.length === 0) {
                  notes.push('ATTACH: hovering the marker opened no preview');
                } else {
                  const names = preview.items.map((p) => p.name);
                  if (!(names.some((n) => n.includes(ATTACH_IMAGE))
                    && names.some((n) => n.includes(ATTACH_TEXT)))) {
                    notes.push(`ATTACH: the preview names ${JSON.stringify(names)}, not both files`);
                  }
                  const img = preview.items.find((p) => p.image);
                  const txt = preview.items.find((p) => (p.text || '').includes(ATTACH_TEXT_WORD));
                  if (!img) notes.push('ATTACH: the preview shows no image');
                  if (!txt) notes.push(`ATTACH: the preview does not show the text body (${ATTACH_TEXT_WORD})`);
                  notes.push(`attach preview: ${names.join(', ')}; image=${!!img} text=${!!txt}`);
                }
              }
            }
          } catch (e) {
            notes.push(`ATTACH: the reload check failed — ${String((e && e.message) || e)}`);
          } finally {
            // The fixtures are the harness's, not the demo repo's: remove them
            // so no later run meets a file a case left behind.
            for (const f of [ATTACH_IMAGE, ATTACH_TEXT]) {
              rmSync(join(DEMO_REPO, f), { force: true });
            }
          }
        }
        // Case 46 (2026-11-30): a PDF attached once must reach the later
        // message as a native document. The follow-up has nothing attached, so
        // a document part in its request is the replay and nothing else. The
        // scripted model cannot read a PDF; the request is the witness.
        if (c.n === 46) {
          try {
            const log = await stubLog();
            const agent = (log.log ?? []).filter((e) => Number(e.toolsOffered ?? 0) > 0);
            const docs = Math.max(0, ...agent.map((e) => Number(e.documentParts ?? 0)));
            const names = agent.flatMap((e) => e.documentNames ?? []).join(', ');
            if (docs < 1) {
              notes.push(`ATTACH: run ${i + 1}'s request carried no document part`);
            }
            if (!names.includes(ATTACH_PDF)) {
              notes.push(`ATTACH: run ${i + 1}'s request carried ${JSON.stringify(names)}, not ${ATTACH_PDF}`);
            }
            notes.push(`pdf run ${i + 1}: ${docs} document part(s) (${names || 'none'})`);
            if (i === 1) {
              const markers = await field.attachMarkers();
              const marker = markers.find((m) => m.count === 1);
              if (!marker) {
                notes.push(`ATTACH: no bubble marks the PDF (markers: ${JSON.stringify(markers)})`);
              } else {
                notes.push(`pdf marker: "${marker.text}" (${marker.count} attachment)`);
              }
            }
          } catch (e) {
            notes.push(`ATTACH: the PDF request or marker read failed — ${String((e && e.message) || e)}`);
          }
        }

        // Case 46, the reload half: resume from History, the bubble still marks
        // the PDF, and the hover preview names it with its size.
        if (c.n === 46 && i === 1) {
          try {
            await field.closeChat();
            await field.reopenChat();
            await field.openHistory();
            let rows = await field.historyRows(1);
            const arrived = Date.now() + 15000;
            while (!(rows[0] && rows[0].title.includes('pdfcheck')) && Date.now() < arrived) {
              await field.driver.sleep(400);
              rows = await field.historyRows(1);
            }
            if (!rows[0] || !rows[0].title.includes('pdfcheck')) {
              notes.push(`ATTACH: the conversation was not in History ("${rows[0] ? rows[0].title : 'none'}")`);
            } else if (!(await field.resumeHistoryRow(0))) {
              notes.push('ATTACH: clicking the History row did not resume the conversation');
            } else {
              await field.switchToChatFrame();
              await field.driver.sleep(800);
              const markers = await field.attachMarkers();
              const marker = markers.find((m) => m.count === 1);
              if (!marker) {
                notes.push(`ATTACH: after the reload no bubble marks the PDF (markers: ${JSON.stringify(markers)})`);
              } else {
                const preview = await field.hoverAttachMarker(markers.indexOf(marker));
                const item = preview && preview.items.length > 0 ? preview.items[0] : null;
                if (item === null) {
                  notes.push('ATTACH: hovering the PDF marker opened no preview');
                } else {
                  if (!item.name.includes(ATTACH_PDF)) {
                    notes.push(`ATTACH: the preview names "${item.name}", not ${ATTACH_PDF}`);
                  }
                  if (item.size.length === 0) {
                    notes.push('ATTACH: the PDF preview shows no size');
                  }
                  if (item.image) {
                    notes.push('ATTACH: a PDF preview drew an image thumbnail');
                  }
                  notes.push(`pdf preview: ${item.name} · ${item.size}`);
                }
              }
            }
          } catch (e) {
            notes.push(`ATTACH: the PDF reload check failed — ${String((e && e.message) || e)}`);
          } finally {
            rmSync(join(DEMO_REPO, ATTACH_PDF), { force: true });
          }
        }

        // Case 47 (2026-11-30): the aggregate limit. Run 1 sent exactly 10 MB
        // and both PDFs must be in its request. Run 2's over-limit file was
        // refused at attach, the sentence must name the limit and the way
        // forward, and the cleared message must reach the model with NO
        // document — which is what proves nothing was smuggled through.
        if (c.n === 47) {
          try {
            const log = await stubLog();
            const agent = (log.log ?? []).filter((e) => Number(e.toolsOffered ?? 0) > 0);
            const docs = Math.max(0, ...agent.map((e) => Number(e.documentParts ?? 0)));
            const names = agent.flatMap((e) => e.documentNames ?? []).join(', ');
            if (i === 0) {
              if (docs < 2) {
                notes.push(`ATTACH: the message AT the limit carried ${docs} document part(s), not 2`);
              } else {
                notes.push('limit: the 10 MB message was accepted and sent with both PDFs');
              }
            } else {
              // Run 2 legitimately carries the PDF REPLAYED from run 1's
              // message (replay is one PDF by design). The claim is that the
              // REFUSED file did not get through — so the assertion is on its
              // name, not on an empty document list. The first version of this
              // check demanded zero documents and failed a correct build.
              if (names.includes(LIMIT_PDF_OVER)) {
                notes.push(`ATTACH: the refused file still reached the model (${names})`);
              } else {
                notes.push(`limit run 2: ${docs} document part(s) replayed from the conversation (${names || 'none'}); the refused ${LIMIT_PDF_OVER} is absent`);
              }
              const clause = /One message can hold 10 MB — remove a file, or send it in a second message\./;
              if (!clause.test(screen)) {
                notes.push('ATTACH: the over-limit refusal did not say "One message can hold 10 MB — remove a file, or send it in a second message."');
              } else {
                notes.push('limit: the refusal named the limit and the way forward');
              }
              if (!/add up to [\d.]+ MB/.test(screen)) {
                const line = (screen.match(/[^\n]*add up to[^\n]*/) || [''])[0];
                notes.push(`ATTACH: the refusal did not name the total ("${line}")`);
              }
            }
          } catch (e) {
            notes.push(`ATTACH: the limit read failed — ${String((e && e.message) || e)}`);
          } finally {
            if (i === 1) {
              for (const f of [LIMIT_PDF_A, LIMIT_PDF_B, LIMIT_PDF_OVER]) {
                rmSync(join(DEMO_REPO, f), { force: true });
              }
            }
          }
        }
        // Case 48 (2026-12-01): the inclusion budget. The request must carry the
        // first 400,000 characters of the file — proven by the marker that ends
        // at 399,997 being present and the one at 400,010 being absent — plus
        // the one note, verbatim, naming the stored path.
        if (c.n === 48) {
          try {
            const log = await stubLog();
            const agent = (log.log ?? []).filter((e) => Number(e.toolsOffered ?? 0) > 0);
            const texts = agent.flatMap((e) => e.userTexts ?? []).join('\n');
            if (!texts.includes(TRUNC_NEAR)) {
              notes.push(`ATTACH: the request did not carry the file's characters up to the 400,000 budget (${TRUNC_NEAR} missing)`);
            }
            if (texts.includes(TRUNC_BEYOND)) {
              notes.push('ATTACH: the request carried characters past the inclusion budget');
            }
            if (texts.includes(TRUNC_TAIL)) {
              notes.push('ATTACH: the request carried the end of the file, so it was not cut');
            }
            if (!texts.includes('first 400,000 characters')) {
              notes.push('ATTACH: the cut note is missing or reworded');
            }
            if (!texts.includes(TRUNC_TEXT)) {
              notes.push(`ATTACH: the cut note does not name the stored path (${TRUNC_TEXT})`);
            }
            notes.push(
              `truncation: ${texts.length} characters carried, near-end=${texts.includes(TRUNC_NEAR)}, `
              + `beyond=${texts.includes(TRUNC_BEYOND)}, note=${texts.includes('first 400,000 characters')}`,
            );
          } catch (e) {
            notes.push(`ATTACH: the truncation read failed — ${String((e && e.message) || e)}`);
          } finally {
            rmSync(join(DEMO_REPO, TRUNC_TEXT), { force: true });
          }
        }
        const failures = notes.slice(mark).filter((n) =>
          /^(CARDS|QUESTION|MEMORY|NOTICE|PLAN|PLANNOTE|LOG|DISK|TRANSCRIPT|TICKS|CANCEL|DIAGNOSTICS|STUCK|GUIDANCE|FETCH|OBSERVER|UNDO|SECRET|MODEL|REVEAL|PAUSE|QUEUE|PANEL|CUT|MCP|SCHEMA|IGNORE|MODE|CHAIN|COPY|HISTORY|ATTACH):/.test(n),
        );
        // D49bt: the seeded home config goes as soon as this run is over, so the
        // next case starts from the same empty state this one did.
        for (const file of Object.keys(run.seedHome ?? {})) {
          const seeded = join(PLATO_HOME, file);
          rmSync(seeded, { force: true });
          SEEDED_HOME_FILES.delete(seeded);
        }
        console.log(`  case ${c.n} run ${i + 1} (${run.mode}): ${chk(v)} transcript, ${actualCards} card(s)`);
        for (const n of notes.slice(mark)) console.log(`    ${n}`);
        // D49at: the manifest is what turns a pile of cases into an executable
        // acceptance test. Without it a run of cases cannot be mapped back to the
        // clauses, because a transcript records its TASK and its root but not
        // which case produced it — so `acceptance.mjs` had nothing to join on.
        // Written per RUN, so a clause witnessed by one run of a two-run case can
        // name it.
        MANIFEST.push({
          case: c.n,
          run: i + 1,
          mode: run.mode,
          orchestration: run.orchestration ?? 'solo',
          title: c.title,
          transcript: field.lastTranscript,
          transcriptOk: v.ok,
          screenFailures: failures,
        });
        if (failures.length > 0) {
          throw new Error(`case ${c.n} run ${i + 1}: ${failures.join(' | ')}`);
        }
      }
    });
  }

  /**
   * Case 37 — the tabs proof. Two conversations in two panels, a completed
   * write in each, then a run in flight in BOTH, and one tab is closed.
   *
   * What makes it a check rather than a demonstration:
   *   - the two writes land in different files and in different transcripts;
   *   - the closed tab's run ends cancelled with the panel-close notice, and
   *     the other tab's run still completes;
   *   - the archived-chat count in History grows by exactly one, and the newest
   *     archived chat is the closed tab's conversation.
   *
   * Falsified by the change it guards: with `dispose()` wired to one tracked
   * panel, the closed tab's run keeps going and never archives — every one of
   * the three checks above fails.
   */
  if (only.length === 0 || only.includes(37)) {
    it('case 37 — two chat tabs run independently, and closing one stops only its run', async () => {
      const A_FILE = 'tab-a-probe.txt';
      const B_FILE = 'tab-b-probe.txt';
      for (const f of [A_FILE, B_FILE]) {
        rmSync(join(DEMO_REPO, f), { force: true });
      }

      const storedChats = async () => {
        const rows = await field.driver.findElements(By.css('.runitem'));
        let n = 0;
        for (const row of rows) {
          if ((await row.getText()).includes('click to resume')) n += 1;
        }
        return n;
      };
      const openHistory = async () => {
        // A webview that was hidden and shown again is a NEW document, and the
        // automation context still points at the old one. Re-enter only when
        // the header cannot be seen from the current context, and say so.
        let inside = false;
        try {
          inside = await field.driver.executeScript(
            "return !!document.getElementById('hist');",
          );
        } catch {
          inside = false;
        }
        if (!inside) {
          field.log('  the driver was not inside the chat frame — re-entering');
          try {
            await field.webview.switchBack();
          } catch {
            /* already at the top level */
          }
          await field.switchToChatFrame();
        }
        await field.clickElement(await field.driver.findElement(By.id('hist')));
        // The host builds the History payload asynchronously and the page only
        // switches when it arrives. A fixed sleep was the old assumption and it
        // is what failed once under load: the page had not opened, `storedChats`
        // saw no rows, and the BACK click hit a hidden button. Wait for the
        // page state instead.
        await waitForHistory(true);
      };
      const leaveHistory = async () => {
        await field.clickElement(await field.driver.findElement(By.id('hback')));
        await waitForHistory(false);
      };
      /**
       * Waits for the History page to be OPEN or CLOSED — the page's own state,
       * not a guess about how long the host takes. Bounded, and loud on timeout.
       */
      const waitForHistory = async (open, timeoutMs = 15000) => {
        const deadline = Date.now() + timeoutMs;
        for (;;) {
          const shown = await field.driver
            .executeScript("return document.body.classList.contains('show-history');")
            .catch(() => null);
          if (shown === open) return;
          if (Date.now() > deadline) {
            throw new Error(
              `HISTORY: the page did not ${open ? 'open' : 'close'} within ${timeoutMs}ms`,
            );
          }
          await field.driver.sleep(150);
        }
      };

      await field.newChat();
      field.cardsSeen = [];
      field.decisions = [];
      await field.setMode('auto');

      // Tab A: a completed write.
      await setScript([
        { tool: 'write_file', args: { path: A_FILE, content: 'tab A' } },
        { text: 'TAB A wrote its file.' },
      ]);
      const beforeA = await field.send('TAB A: write the probe file');
      const eventsA = await field.waitRunEnd(beforeA, { tag: 'tab-a' });
      const aTranscript = field.lastTranscript;
      if (!eventsA.some((e) => e.type === 'run-completed')) {
        throw new Error('TAB A: the first run did not complete');
      }
      if (!existsSync(join(DEMO_REPO, A_FILE))) {
        throw new Error('TAB A: the write did not land');
      }

      // Tab B: "+ new" opens another conversation and leaves A open.
      const aLabel = await field.openNewTab();
      await field.switchToChatFrame();
      await field.setMode('auto');
      await setScript([
        { tool: 'write_file', args: { path: B_FILE, content: 'tab B' } },
        { text: 'TAB B wrote its file.' },
      ]);
      const beforeB = await field.send('TAB B: write the probe file');
      const eventsB = await field.waitRunEnd(beforeB, { tag: 'tab-b' });
      const bTranscript = field.lastTranscript;
      if (!eventsB.some((e) => e.type === 'run-completed')) {
        throw new Error('TAB B: the first run did not complete');
      }
      if (!existsSync(join(DEMO_REPO, B_FILE))) {
        throw new Error('TAB B: the write did not land');
      }
      if (aTranscript === bTranscript) {
        throw new Error('TABS: both conversations wrote the SAME transcript');
      }

      // How many chats are already archived before this case closes anything.
      await openHistory();
      const storedBefore = await storedChats();
      await leaveHistory();

      // B is on screen. Start a slow run here, then start one in A as well.
      await setScript([{ text: 'TAB SLOW reply', delayMs: 20000 }]);
      const beforeSlowB = await field.send('TAB B: slow run');
      const [slowBFile] = await field.waitForNewRuns(beforeSlowB, 1);

      await field.webview.switchBack();
      const bLabel = await field.activeEditorLabel();
      await field.activateTabByLabel(aLabel, { notActive: true });
      // The frame, not just the tab, must be A's: a send into the wrong chat
      // would become guidance for B's live run and start nothing. Chat tabs are
      // stacked overlays with identical geometry, so the iframe can lag the tab
      // by a moment. Wait for A's own words instead of sampling once; a chat
      // that never shows them still fails, and the message names what was on
      // screen so a real wrong-chat defect is not mistaken for slow rendering.
      const aDeadline = Date.now() + 15000;
      let aVisible = '';
      while (Date.now() < aDeadline) {
        await field.switchToChatFrame();
        aVisible = await field.logText().catch(() => '');
        if (aVisible.includes('TAB A: write the probe file')) break;
        await field.webview.switchBack().catch(() => {});
        await field.driver.sleep(250);
      }
      if (!aVisible.includes('TAB A: write the probe file')) {
        throw new Error(
          `TABS: the visible chat is not tab A after switching (showing "${aVisible
            .replace(/\s+/g, ' ')
            .slice(0, 140)}")`,
        );
      }
      const beforeSlowA = new Set(field.transcripts());
      await field.send('TAB A: slow run');
      const [slowAFile] = await field.waitForNewRuns(beforeSlowA, 1);

      // Close A while its run is in flight. Only A may stop.
      await field.closeChat();
      const aEvents = await field.waitRunTerminal(slowAFile, 30000);
      const bEvents = await field.waitRunTerminal(slowBFile, 90000);

      const aEnd = aEvents.find((e) => e.type === 'run-completed');
      const bEnd = bEvents.find((e) => e.type === 'run-completed');
      if (aEnd === undefined) throw new Error('TAB A: the run never ended after the close');
      if (aEnd.reason !== 'cancelled') {
        throw new Error(`TAB A: the closed tab's run ended "${aEnd.reason}", not cancelled`);
      }
      if (!aEvents.some((e) => e.type === 'notice' && /panel closed/i.test(String(e.text)))) {
        throw new Error('TAB A: the transcript does not say the panel close stopped the run');
      }
      if (bEnd === undefined) throw new Error('TAB B: the run never ended');
      if (bEnd.reason === 'cancelled') {
        throw new Error('TAB B: closing the OTHER tab cancelled this run');
      }

      // Back to B: the archive must have grown by exactly the closed chat, and
      // the newest stored chat must be A's conversation.
      //
      // Two timing assumptions meet here. The History page opens only when the
      // host's answer arrives, and under load a fixed sleep was too short: the
      // reproduced failure was the BACK click hitting a page that had never
      // opened (see `waitForHistory`). The archive itself is written by the
      // panel's own async dispose, AFTER the run it cancelled has unwound, and
      // History does not update itself afterwards — so one read can also arrive
      // before the archive lands. Both are waited for now: the page's state,
      // and the count. The 30s deadline still fails the case if the archive
      // never arrives, so a lost snapshot cannot pass as slow.
      await field.activateTabByLabel(bLabel);
      await field.switchToChatFrame();
      // The stored list is capped (30). In a full run it is already full, so a
      // new archive can be accompanied by the oldest one dropping off. One new
      // row is therefore `min(before + 1, 30)`; which row it is, the click
      // below proves.
      const expected = Math.min(storedBefore + 1, 30);
      let storedAfter = storedBefore;
      const archiveDeadline = Date.now() + 30000;
      for (;;) {
        await field.driver.sleep(500);
        await openHistory();
        storedAfter = await storedChats();
        // Stay in History on a match: the row click below happens there.
        if (storedAfter === expected) break;
        await leaveHistory();
        if (Date.now() > archiveDeadline) {
          throw new Error(
            `HISTORY: archived chats went ${storedBefore} → ${storedAfter}; expected ${expected} within 30s`,
          );
        }
      }
      const rows = await field.driver.findElements(By.css('.runitem'));
      let storedRow = null;
      for (const row of rows) {
        if ((await row.getText()).includes('click to resume')) {
          storedRow = row;
          break;
        }
      }
      if (storedRow === null) throw new Error('HISTORY: the archived chat row is missing');
      await field.clickElement(storedRow);
      await field.driver.sleep(1200);
      const resumed = await field.logText();
      if (!resumed.includes('TAB A: slow run')) {
        throw new Error('HISTORY: the newest archived chat is not the closed tab');
      }

      MANIFEST.push({
        case: 37,
        run: 1,
        mode: 'auto',
        orchestration: 'solo',
        title: 'Two chat tabs run independently; closing one stops only its run',
        transcript: slowAFile,
        transcriptOk: true,
        screenFailures: [],
      });
      console.log(
        `  case 37: tabs independent, closed run cancelled, other run complete, archives +1 (${storedBefore} → ${storedAfter})`,
      );
    });
  }

  /**
   * D49cq, the GUI half: two real chats in one real window, talking.
   *
   * The stub now plays a step when the prompt MATCHES it (`match`), because two
   * conversations share one script and one cursor: tab A's next turn would
   * otherwise take the step a run in tab B had just started for. That is a
   * harness change, and it is what makes the rest of this case deterministic.
   *
   * What it proves, in the order a person would meet it:
   *   - the picker lists the OTHER tab from the registry, with its host and
   *     whether it is busy;
   *   - sending to an idle chat starts a run THERE, whose task carries the
   *     provenance header, and whose model is not offered send_to_session
   *     (depth 1);
   *   - sending to a busy chat is acknowledged as queued and runs after the run
   *     it waited behind;
   *   - a refused send says so on the row that asked (the outcome comes from
   *     the host, never from the click);
   *   - a closed chat disappears from the picker, and its entry is gone from
   *     the registry.
   */
  if (only.length === 0 || only.includes(38)) {
    it('case 38 — one chat messages another through the model: start, queue, refuse, registry truth', async () => {
      // D49cq: the send is the MODEL's, not a panel's. The founder's call:
      // asking the model is what a person does, and the send shows in the chat
      // like any other tool call. This case therefore drives `send_to_session`
      // and `list_sessions` through the stub and reads the TOOL RESULTS the
      // model was shown — the only witness for a pre-flight refusal.
      const LONG = 'x'.repeat(4100);
      await setScript([
        { match: 'TAB B: standby', text: 'TAB B is standing by.' },
        { match: 'RELAY: check the parser', text: 'B: the parser is fine.' },
        { match: 'RELAY: draft check', text: 'B: the draft did not matter.' },
        { match: 'TAB B: slow run', text: 'The slow run finished.', delayMs: 30000 },
        { match: 'RELAY: and the lexer', text: 'B: the lexer is fine too.' },
        { match: 'TAB A: message idle B', calls: [{ tool: 'send_to_session', args: { to: 'TAB B: standby', text: 'RELAY: check the parser' } }] },
        { match: 'TAB A: message idle B', text: 'A: I asked B.' },
        { match: 'TAB A: message drafted B', calls: [{ tool: 'send_to_session', args: { to: 'TAB B: standby', text: 'RELAY: draft check' } }] },
        { match: 'TAB A: message drafted B', text: 'A: I asked B again.' },
        { match: 'TAB A: message busy B', calls: [{ tool: 'send_to_session', args: { to: 'TAB B: standby', text: 'RELAY: and the lexer' } }] },
        { match: 'TAB A: message busy B', text: 'A: B was busy.' },
        { match: 'TAB A: oversize', calls: [{ tool: 'send_to_session', args: { to: 'TAB B: standby', text: LONG } }] },
        { match: 'TAB A: oversize', text: 'A: that was too long.' },
        { match: 'TAB A: list after close', calls: [{ tool: 'list_sessions', args: {} }] },
        { match: 'TAB A: list after close', text: 'A: listed.' },
      ]);

      /**
       * The newest real agent turn whose CURRENT task contains `prompt`. The
       * last user message is the task: a later run carries the earlier ones as
       * history, so matching ANY user text finds the wrong turn.
       */
      const turnFor = async (prompt) => {
        const log = await stubLog();
        const hits = log.log.filter((e) => {
          if (Number(e.toolsOffered) <= 0) return false;
          // Tool results travel as `role:'user'` messages with no text, so the
          // LAST user string can be empty. The task is the last NON-EMPTY one.
          const texts = (e.userTexts || []).map(String).filter((t) => t.length > 0);
          return String(texts[texts.length - 1] || '').includes(prompt);
        });
        return hits[hits.length - 1];
      };
      /** What the model was shown as tool results in that turn. */
      const resultsFor = async (prompt) => {
        const turn = await turnFor(prompt);
        const log = await stubLog();
        const recent = log.log.slice(-4).map((e) => ({
          tools: e.toolsOffered,
          last: String(((e.userTexts || []).map(String).filter(Boolean)).slice(-1)[0] || '').slice(0, 50),
          results: (e.toolResults || []).length,
          head: String(((e.toolResults || [])[0] || {}).head || '').slice(0, 70),
        }));
        if (turn === undefined) {
          return '[no turn for "' + prompt + '"; recent ' + JSON.stringify(recent) + ']';
        }
        const out = (turn.toolResults || []).map((r) => String(r.head || '')).join('\n');
        return out.length > 0 ? out : '[turn for "' + prompt + '" had no results; recent ' + JSON.stringify(recent) + ']';
      };
      /** A run whose header task contains `needle`, started after `before`. */
      const waitForRun = async (before, needle, timeoutMs = 120000) => {
        const deadline = Date.now() + timeoutMs;
        while (Date.now() < deadline) {
          for (const f of field.transcripts().filter((x) => !before.has(x))) {
            const first = readFileSync(f, 'utf8').split('\n')[0] || '{}';
            let task = '';
            try {
              task = String(JSON.parse(first).task || '');
            } catch {
              task = '';
            }
            if (task.includes(needle)) return f;
          }
          await field.driver.sleep(250);
        }
        throw new Error(`RELAY: no run appeared for "${needle}"`);
      };

      // B first, so it has a title to address.
      await field.newChat();
      field.cardsSeen = [];
      field.decisions = [];
      await field.setMode('auto');
      const beforeB = await field.send('TAB B: standby');
      await field.waitRunEnd(beforeB, { tag: 'tab-b' });
      await field.webview.switchBack();
      await field.driver.sleep(800);
      const bLabel = await field.activeEditorLabel();
      if (!bLabel || !bLabel.includes('TAB B: standby')) {
        throw new Error(`RELAY: B's title is "${bLabel}", so it cannot be addressed by name`);
      }

      // A second tab; A asks its model to message B.
      await field.openNewTab(); // leaves us in A
      await field.setMode('auto');
      const idleBefore = new Set(field.transcripts());
      const beforeA = await field.send('TAB A: message idle B');
      const idleRun = await waitForRun(idleBefore, 'RELAY: check the parser');
      const aRun = await waitForRun(beforeA, 'TAB A: message idle B');
      await field.waitRunTerminal(aRun, 90000);
      await field.webview.switchBack();
      await field.driver.sleep(800);
      const aLabel = await field.activeEditorLabel();
      if (!aLabel || aLabel === bLabel) {
        throw new Error(`RELAY: A's label is "${aLabel}"`);
      }
      await field.switchToChatFrame();

      // The model was told it was delivered — B was idle after its own run.
      const delivered = await resultsFor('TAB A: message idle B');
      if (!delivered.includes('delivered to')) {
        throw new Error(`RELAY: a send to an idle chat reported:\n${delivered}`);
      }
      // B's run carries the message and the provenance header, and completes.
      const idleEvents = await field.waitRunTerminal(idleRun, 90000);
      if (!idleEvents.some((e) => e.type === 'run-completed')) {
        throw new Error('RELAY: the run started by the message never completed');
      }
      const idleText = readFileSync(idleRun, 'utf8');
      if (!idleText.includes('Message from another Plato session')) {
        throw new Error('RELAY: the receiving run was not told where the task came from');
      }
      if (!idleText.includes('RELAY: check the parser')) {
        throw new Error('RELAY: the receiving run does not carry the message');
      }
      // D49cq (amended): a session-origin run MAY answer the session that sent
      // it, once — so the tool is offered. What it may not do is reach a THIRD
      // session; that chain rule, and the reply run that cannot send at all,
      // are case 40's.
      const inboundTurn = await turnFor('RELAY: check the parser');
      if (inboundTurn === undefined) {
        throw new Error('RELAY: the stub has no record of the receiving turn');
      }
      if (!(inboundTurn.toolNames || []).includes('send_to_session')) {
        throw new Error('RELAY: a session-origin run was not offered its one reply');
      }

      // An UNSENT DRAFT in the receiver must change nothing: the founder's
      // other suspect. Type into B, do not send, then message it from A.
      await field.webview.switchBack();
      await field.activateTabByLabel(bLabel);
      await field.switchToChatFrame();
      await field.type('a draft I never sent');
      await field.webview.switchBack();
      await field.activateTabByLabel(aLabel);
      await field.switchToChatFrame();
      const draftBefore = new Set(field.transcripts());
      const beforeDraft = await field.send('TAB A: message drafted B');
      const draftRun = await waitForRun(draftBefore, 'RELAY: draft check');
      await field.waitRunTerminal(draftRun, 90000);
      const draftA = await waitForRun(beforeDraft, 'TAB A: message drafted B');
      await field.waitRunTerminal(draftA, 90000);
      const draftResult = await resultsFor('TAB A: message drafted B');
      if (!draftResult.includes('delivered to')) {
        throw new Error(`RELAY: a draft in the receiver's composer changed the outcome:\n${draftResult}`);
      }

      // Queue behind a live run.
      await field.webview.switchBack();
      await field.activateTabByLabel(bLabel);
      await field.switchToChatFrame();
      // The draft is still in B's composer; clear it before B sends its own task.
      await field.driver.executeScript("document.getElementById('q').value = '';");
      const slowBefore = new Set(field.transcripts());
      await field.send('TAB B: slow run');
      const slowFile = await waitForRun(slowBefore, 'TAB B: slow run', 60000);
      await field.webview.switchBack();
      await field.activateTabByLabel(aLabel);
      await field.switchToChatFrame();
      const busyBefore = new Set(field.transcripts());
      const beforeBusy = await field.send('TAB A: message busy B');
      const busyA = await waitForRun(beforeBusy, 'TAB A: message busy B');
      await field.waitRunTerminal(busyA, 90000);
      const queued = await resultsFor('TAB A: message busy B');
      if (!queued.includes('queued at')) {
        throw new Error(`RELAY: a send to a busy chat reported:\n${queued}`);
      }
      const slowEvents = await field.waitRunTerminal(slowFile, 120000);
      if (!slowEvents.some((e) => e.type === 'run-completed')) {
        throw new Error("RELAY: B's slow run never ended");
      }
      const lexerRun = await waitForRun(busyBefore, 'RELAY: and the lexer');
      const lexerEvents = await field.waitRunTerminal(lexerRun, 90000);
      if (!lexerEvents.some((e) => e.type === 'run-completed')) {
        throw new Error('RELAY: the queued run never completed');
      }
      if (!readFileSync(lexerRun, 'utf8').includes('RELAY: and the lexer')) {
        throw new Error('RELAY: the queued run does not carry the queued message');
      }

      // Oversized: the engine refuses before anything is dialled.
      const beforeOversize = await field.send('TAB A: oversize');
      const oversizeA = await waitForRun(beforeOversize, 'TAB A: oversize');
      await field.waitRunTerminal(oversizeA, 90000);
      const oversize = await resultsFor('TAB A: oversize');
      if (!oversize.includes('the limit is 4000')) {
        throw new Error(`RELAY: an oversized send reported:\n${oversize}`);
      }
      // Nothing may start in the receiver. Count from AFTER the sender's own
      // run, or its transcript would be mistaken for one.
      const afterOversize = new Set(field.transcripts());
      await field.driver.sleep(2000);
      const extra = field.transcripts().filter((f) => !afterOversize.has(f));
      if (extra.length > 0) {
        throw new Error(`RELAY: an oversized message still started a run (${extra.join(', ')})`);
      }

      // Registry truth: close B, then have the MODEL list the sessions.
      await field.webview.switchBack();
      await field.activateTabByLabel(bLabel);
      await field.closeChat();
      await field.activateTabByLabel(aLabel);
      await field.switchToChatFrame();
      const beforeList = await field.send('TAB A: list after close');
      const listA = await waitForRun(beforeList, 'TAB A: list after close');
      await field.waitRunTerminal(listA, 90000);
      const listed = await resultsFor('TAB A: list after close');
      if (listed.includes('TAB B: standby')) {
        throw new Error(`REGISTRY: the closed chat is still listed:\n${listed}`);
      }

      MANIFEST.push({
        case: 38,
        run: 1,
        mode: 'auto',
        orchestration: 'solo',
        title: 'One chat messages another through the model: start, queue, refuse, registry truth',
        transcript: lexerRun,
        transcriptOk: true,
        screenFailures: [],
      });
      console.log(
        '  case 38: model sends start an idle chat, queue behind a live run, refuse an oversized text; a closed chat leaves the registry',
      );
    });
  }

  /**
   * D49cq, the founder's first point: the new-chat control belongs where a
   * person looks for it — the editor title bar, beside the tab, the way Claude
   * Code puts it. The risk is the `when` clause: `activeWebviewPanelId` must
   * make the button appear on a Plato tab and NOWHERE else, or a Plato button
   * lands on every editor. This case is that verification, and it also records
   * the activity-bar container the founder could not see.
   */
  if (only.length === 0 || only.includes(39)) {
    it('case 39 — the Plato mark is in every editor title bar and opens a new chat', async () => {
      const titleActions = async () => {
        await field.webview.switchBack();
        return await field.driver.executeScript(`
          return [...document.querySelectorAll(
            '.editor-actions .action-label, .editorTitle .action-label, .editor-title .action-label'
          )].map((a) => ({
            label: a.getAttribute('aria-label') || '',
            title: a.getAttribute('title') || '',
          }));
        `);
      };
      const hasNewChat = (actions) => actions.some((a) =>
        (a.label + ' ' + a.title).includes('Plato: New Chat'));

      // A Plato tab carries it. The `when` clause must keep it there after the
      // plain-file case below is added.
      const onChat = await titleActions();
      if (!hasNewChat(onChat)) {
        throw new Error(
          `TITLE BAR: no "Plato: New Chat" action on a Plato tab (saw: ${JSON.stringify(onChat)})`,
        );
      }

      // The activity bar: the founder could not see the owl. Record what the
      // workbench actually holds, so "not registered" and "hidden in HIS
      // profile" are distinguishable.
      const containers = await field.driver.executeScript(`
        return [...document.querySelectorAll('.activitybar .action-label, .activitybar .action-item')]
          .map((a) => a.getAttribute('aria-label') || a.getAttribute('title') || '')
          .filter((s) => s.length > 0);
      `);
      await field.shot('case-39-activitybar');
      if (!containers.some((c) => c.toLowerCase().includes('plato'))) {
        throw new Error(
          `ACTIVITY BAR: no Plato container in a fresh profile (saw: ${JSON.stringify(containers)})`,
        );
      }

      // A PLAIN FILE carries it too — the founder's rule: the mark is on every
      // open editor, the way Claude Code's icon is, and it is how a tab is
      // made. Open the file from the Explorer: a plain click on it, which is
      // what a person does. Quick open and the tester's openEditor both proved
      // unreliable from a workbench left by a click.
      await field.webview.switchBack();
      await field.driver.switchTo().defaultContent();
      // Show the Explorer by clicking its icon. The command palette is NOT
      // used: with a webview editor active the tester's prompt can stall for
      // five seconds, which is a harness fault that reads as a product
      // failure. The icon TOGGLES its container, so it is clicked only while
      // the tree is absent — clicking an open Explorer would hide it.
      const explorerShown = async () =>
        (await field.driver
          .executeScript(`
            const side = document.querySelector('.part.sidebar');
            if (!side || side.getBoundingClientRect().width < 50) return false;
            return document.querySelectorAll('.part.sidebar .monaco-list-row').length > 0;
          `)
          .catch(() => false)) === true;
      for (let attempt = 0; attempt < 3 && !(await explorerShown()); attempt += 1) {
        // A TRUSTED click: VS Code listens for real mouse events on the
        // activity bar, so a JS-dispatched click there is ignored.
        const { ActivityBar } = await import('vscode-extension-tester');
        const control = await new ActivityBar().getViewControl('Explorer');
        if (!control) throw new Error('TITLE BAR: the Explorer icon is not in the activity bar');
        await field.clickElement(control);
        await field.driver.sleep(900);
      }
      if (!(await explorerShown())) {
        throw new Error('TITLE BAR: the Explorer could not be shown');
      }
      const clickedFile = await field.driver.executeScript(`
        const rows = [...document.querySelectorAll('.monaco-list-row')];
        const row = rows.find((r) =>
          ((r.getAttribute('aria-label') || '') + ' ' + (r.textContent || '')).includes('settings.gradle'));
        if (!row) return false;
        row.click();
        return true;
      `);
      await field.driver.sleep(1500);
      if (!clickedFile || !(await field.activeEditorLabel()).includes('settings.gradle')) {
        throw new Error('TITLE BAR: the plain file editor did not open');
      }
      const onFile = await titleActions();
      if (!hasNewChat(onFile)) {
        throw new Error('TITLE BAR: the Plato mark is missing on a plain file editor');
      }
      await field.shot('case-39-file-editor');

      // Clicking the mark ON THE FILE opens a new chat tab.
      const before = await field.activeEditorLabel();
      await field.driver.executeScript(`
        const a = [...document.querySelectorAll('.editor-actions .action-label, .editorTitle .action-label')]
          .find((x) => ((x.getAttribute('aria-label') || '') + ' ' + (x.getAttribute('title') || '')).includes('Plato: New Chat'));
        a.click();
      `);
      await field.driver.sleep(1500);
      const after = await field.activeEditorLabel();
      if (after === before || !/plato/i.test(after)) {
        throw new Error(
          `TITLE BAR: the mark on a file did not open a new chat ("${before}" → "${after}")`,
        );
      }
      // The new conversation is a Plato tab, and it carries the mark as well.
      const onNewChat = await titleActions();
      if (!hasNewChat(onNewChat)) {
        throw new Error(
          `TITLE BAR: the new chat tab lost the mark (saw: ${JSON.stringify(onNewChat)})`,
        );
      }

      // Leave a chat in front for whatever runs after this one: close the file
      // tab, which re-activates the new chat beside it.
      await field.closeTabByLabel('settings.gradle', { notActive: true }).catch(() => undefined);
      await field.driver.sleep(900);

      MANIFEST.push({
        case: 39,
        run: 1,
        mode: 'auto',
        orchestration: 'solo',
        title: 'The Plato mark is on a Plato tab and on a plain file, and opens a new chat',
        transcript: '',
        transcriptOk: true,
        screenFailures: [],
      });
      console.log('  case 39: the Plato mark is on a plain file and on a Plato tab; a click opens a new chat');
    });
  }

  /**
   * D49cq (amended): one round trip, through the model, in two real chats.
   *
   *   A (user run)  →  B (session run: may answer once, to A only)
   *                 →  A (reply run: may not send at all)
   *
   * The stub emits the tool calls, so this drives what a person does — ask the
   * model — and reads what each model was actually offered and told: the reply
   * tool is in B's declaration and absent from A's reply run, B's send is marked
   * a reply, and A's forced attempt comes back refused.
   */
  if (only.length === 0 || only.includes(40)) {
    it('case 40 — a message and its one reply, and the chain stops there', async () => {
      await setScript([
        { match: 'TAB B: answer', text: 'B ready.' },
        { match: 'TAB A: warm up', text: 'A ready.' },
        { match: 'RELAY: what is the status?', calls: [{ tool: 'send_to_session', args: { to: 'TAB A: warm up', text: 'RELAY: all good' } }] },
        { match: 'RELAY: what is the status?', text: 'B: replied.' },
        { match: 'RELAY: all good', calls: [{ tool: 'send_to_session', args: { to: 'TAB B: answer', text: 'RELAY: again' } }] },
        { match: 'RELAY: all good', text: 'A: the answer is all good.' },
        { match: 'TAB A: ask B', calls: [{ tool: 'send_to_session', args: { to: 'TAB B: answer', text: 'RELAY: what is the status?' } }] },
        { match: 'TAB A: ask B', text: 'A: asked B.' },
      ]);

      // The CURRENT task is the LAST user message; a later run repeats the
      // earlier turns as history, so matching any user text finds the wrong one.
      const turnFor = async (prompt) => {
        const log = await stubLog();
        const hits = log.log.filter((e) => {
          if (Number(e.toolsOffered) <= 0) return false;
          // Tool results travel as `role:'user'` messages with no text, so the
          // LAST user string can be empty. The task is the last NON-EMPTY one.
          const texts = (e.userTexts || []).map(String).filter((t) => t.length > 0);
          return String(texts[texts.length - 1] || '').includes(prompt);
        });
        return hits[hits.length - 1];
      };
      const resultsFor = async (prompt) => {
        const turn = await turnFor(prompt);
        if (turn === undefined) return '';
        return (turn.toolResults || []).map((r) => String(r.head || '')).join('\n');
      };
      const waitForRun = async (before, needle, timeoutMs = 120000) => {
        const deadline = Date.now() + timeoutMs;
        while (Date.now() < deadline) {
          for (const f of field.transcripts().filter((x) => !before.has(x))) {
            const first = readFileSync(f, 'utf8').split('\n')[0] || '{}';
            let task = '';
            try {
              task = String(JSON.parse(first).task || '');
            } catch {
              task = '';
            }
            if (task.includes(needle)) return f;
          }
          await field.driver.sleep(250);
        }
        throw new Error(`REPLY: no run appeared for "${needle}"`);
      };

      // B first, so it has a name A can address.
      await field.newChat();
      field.cardsSeen = [];
      field.decisions = [];
      await field.setMode('auto');
      const beforeB = await field.send('TAB B: answer');
      await field.waitRunEnd(beforeB, { tag: 'tab-b' });
      await field.webview.switchBack();
      await field.driver.sleep(800);
      const bLabel = await field.activeEditorLabel();
      if (!bLabel || !bLabel.includes('TAB B: answer')) {
        throw new Error(`REPLY: B's title is "${bLabel}"`);
      }

      // A gets its own title before it messages anyone: B addresses A by
      // NAME, and a chat still called "Plato 2" cannot be answered.
      await field.openNewTab();
      await field.setMode('auto');
      const beforeWarm = await field.send('TAB A: warm up');
      await field.waitRunEnd(beforeWarm, { tag: 'tab-a' });
      await field.webview.switchBack();
      await field.driver.sleep(800);
      const aLabel = await field.activeEditorLabel();
      if (!aLabel || !aLabel.includes('TAB A: warm up')) {
        throw new Error(`REPLY: A's title is "${aLabel}"`);
      }
      await field.switchToChatFrame();

      // A asks its model to message B. Everything else follows from that.
      const beforeAsk = new Set(field.transcripts());
      const beforeA = await field.send('TAB A: ask B');
      const askRun = await waitForRun(beforeA, 'TAB A: ask B');
      await field.waitRunTerminal(askRun, 90000);
      await field.webview.switchBack();
      await field.driver.sleep(300);
      await field.switchToChatFrame();

      const asked = await resultsFor('TAB A: ask B');
      if (!asked.includes('delivered to')) {
        throw new Error(`REPLY: A's message to B reported:\n${asked}`);
      }

      // B's run was offered the send tool (as a REPLY, to A) and used it.
      const bTurn = await turnFor('RELAY: what is the status?');
      if (bTurn === undefined) {
        throw new Error('REPLY: the stub has no record of B answering A');
      }
      if (!(bTurn.toolNames || []).includes('send_to_session')) {
        throw new Error('REPLY: B was not offered the reply tool');
      }
      const bSent = await resultsFor('RELAY: what is the status?');
      // A may still be finishing its own run when the answer arrives, in which
      // case the engine says the reply was queued. Both outcomes prove the
      // send was MARKED a reply; the end of the chain is proved below.
      if (!bSent.includes('reply delivered to') && !bSent.includes('your reply is queued at')) {
        throw new Error(`REPLY: B's answer reported:\n${bSent}`);
      }

      // A's reply run: it ran, it is labelled as a reply, and it cannot send.
      const replyRun = await waitForRun(beforeAsk, 'RELAY: all good');
      const replyEvents = await field.waitRunTerminal(replyRun, 120000);
      if (!replyEvents.some((e) => e.type === 'run-completed')) {
        throw new Error('REPLY: the reply run never completed');
      }
      const replyText = readFileSync(replyRun, 'utf8');
      if (!replyText.includes('Reply from another Plato session')) {
        throw new Error('REPLY: the reply run was not told it was an answer');
      }
      const replyTurn = await turnFor('RELAY: all good');
      if (replyTurn === undefined) {
        throw new Error('REPLY: the stub has no record of the reply run');
      }
      if ((replyTurn.toolNames || []).includes('send_to_session')) {
        throw new Error('REPLY: a reply run was offered send_to_session');
      }
      const refused = await resultsFor('RELAY: all good');
      if (!refused.includes('exchange is over')) {
        throw new Error(`REPLY: a reply run's forced send was not refused:\n${refused}`);
      }

      // The window shows the answer as somebody else's, named as a reply.
      await field.webview.switchBack();
      await field.activateTabByLabel(aLabel);
      await field.switchToChatFrame();
      const screen = await field.logText();
      if (!screen.toLowerCase().includes(('Reply from ' + bLabel).toLowerCase())) {
        throw new Error(`REPLY: the window does not label the answer (${bLabel})`);
      }

      MANIFEST.push({
        case: 40,
        run: 1,
        mode: 'auto',
        orchestration: 'solo',
        title: 'A message and its one reply; the chain stops at the reply',
        transcript: replyRun,
        transcriptOk: true,
        screenFailures: [],
      });
      console.log('  case 40: B replied once to A, A could not send again, and the window labels the answer');
    });
  }

  /**
   * The activity-bar container is a CHAT WINDOW again, not a list of
   * sessions — the founder's words: "we can simple restore chat panel here."
   *
   * Four things are proved here, in the order a person meets them:
   *   - the view is the composer, with no "+" in its header;
   *   - it runs a conversation from its own composer;
   *   - it is a live session a tab can address by name, through the model;
   *   - hiding it and showing it again keeps the conversation, because the view
   *     is hidden and not disposed.
   */
  if (only.length === 0 || only.includes(41)) {
    it('case 41 — the activity bar is a chat that keeps its conversation, can be addressed, and its header mark clears to History', async () => {
      await field.newChat();
      field.cardsSeen = [];
      field.decisions = [];

      // The container's own command — the same one its icon runs.
      await field.openSidebarChat();
      await field.switchToSidebarFrame();
      const shape = await field.driver.executeScript(`
        return {
          q: !!document.getElementById('q'),
          go: !!document.getElementById('go'),
          neu: !!document.getElementById('new'),
          inNav: !!document.querySelector('.headnav #new'),
          label: (document.getElementById('new') || {}).title || '',
          tabs: document.body.getAttribute('data-plato-tabs'),
        };
      `);
      if (!shape.q || !shape.go) {
        throw new Error(`SIDEBAR: the view is not a chat (saw ${JSON.stringify(shape)})`);
      }
      // The founder asked for Plato's own mark beside history and settings —
      // not a bare "+" and not a missing control.
      if (!shape.neu || !shape.inNav) {
        throw new Error(`SIDEBAR: the new-chat mark is not in the header nav (saw ${JSON.stringify(shape)})`);
      }
      if (shape.label !== 'New chat') {
        throw new Error(`SIDEBAR: the new-chat control is titled "${shape.label}", not "New chat"`);
      }
      if (shape.tabs !== 'false') {
        throw new Error(`SIDEBAR: the view thinks it has tabs (data-plato-tabs=${shape.tabs})`);
      }

      // It is a conversation: it runs from its own composer.
      await field.setMode('auto');
      await setScript([{ match: 'TAB SIDE: hello', text: 'S: hello.' }]);
      const beforeSide = await field.send('TAB SIDE: hello');
      const sideEvents = await field.waitRunEnd(beforeSide, { tag: 'sidebar' });
      if (!sideEvents.some((e) => e.type === 'run-completed')) {
        throw new Error('SIDEBAR: its run did not complete');
      }
      await field.shot('case-41-sidebar-chat');

      // The conversation title becomes its address. Waited for, not guessed at:
      // the title call happens after the run.
      const title = 'TAB SIDE: hello';
      const entry = await waitForLiveEntry(title);
      if (entry === null) {
        throw new Error(`SIDEBAR: no live session named "${title}" is registered`);
      }
      if (entry.host !== 'vscode') {
        throw new Error(`SIDEBAR: it is registered as "${entry.host}", not a VS Code chat`);
      }

      // Hidden and shown again. The view must survive this with its
      // conversation intact — that is what makes it a window and not a list.
      await field.hideSidebarChat();
      await field.openSidebarChat();
      await field.switchToSidebarFrame();
      // The page may be the retained one or a rebuilt one; a rebuilt page asks
      // the host for its log on 'ready', so the conversation is waited for
      // rather than sampled once.
      const restoreDeadline = Date.now() + 10000;
      let again = { q: false, log: '' };
      while (Date.now() < restoreDeadline) {
        again = await field.driver.executeScript(`
          return {
            q: !!document.getElementById('q'),
            log: (document.getElementById('log') || {}).textContent || '',
          };
        `);
        if (again.q && String(again.log).includes(title)) break;
        await field.driver.sleep(250);
      }
      if (!again.q) {
        throw new Error('SIDEBAR: the composer is gone after hide/show');
      }
      if (!again.log.includes(title)) {
        throw new Error(
          `SIDEBAR: the conversation was lost across hide/show (log: "${
            String(again.log).replace(/\s+/g, ' ').slice(0, 160)
          }")`,
        );
      }

      // A tab addresses it by name, through the model — the messaging feature,
      // not a test-side shortcut.
      await field.webview.switchBack();
      await field.switchToChatFrame();
      await field.setMode('auto');
      await setScript([
        { match: 'TAB A: list sessions', calls: [{ tool: 'list_sessions', args: {} }] },
        { match: 'TAB A: list sessions', text: 'A: listed.' },
        {
          match: 'TAB A: message the sidebar',
          calls: [
            {
              tool: 'send_to_session',
              args: { to: title, text: 'TAB SIDE: from A' },
            },
          ],
        },
        { match: 'TAB A: message the sidebar', text: 'A: sent.' },
        { match: 'TAB SIDE: from A', text: 'S: got it.' },
      ]);

      /** The tool results the model was shown in the last turn for `prompt`. */
      const resultsFor = async (prompt) => {
        const log = await stubLog();
        const hits = log.log.filter((e) => {
          if (Number(e.toolsOffered) <= 0) return false;
          const texts = (e.userTexts || []).map(String).filter((t) => t.length > 0);
          return String(texts[texts.length - 1] || '').includes(prompt);
        });
        const turn = hits[hits.length - 1];
        return turn === undefined
          ? ''
          : (turn.toolResults || []).map((r) => String(r.head || '')).join('\n');
      };
      const waitForRun = async (before, needle, timeoutMs = 120000) => {
        const deadline = Date.now() + timeoutMs;
        while (Date.now() < deadline) {
          for (const f of field.transcripts().filter((x) => !before.has(x))) {
            const first = readFileSync(f, 'utf8').split('\n')[0] || '{}';
            let task = '';
            try {
              task = String(JSON.parse(first).task || '');
            } catch {
              task = '';
            }
            if (task.includes(needle)) return f;
          }
          await field.driver.sleep(250);
        }
        throw new Error(`SIDEBAR: no run appeared for "${needle}"`);
      };

      const listBefore = await field.send('TAB A: list sessions');
      const listRun = await waitForRun(listBefore, 'TAB A: list sessions');
      await field.waitRunTerminal(listRun, 90000);
      const listed = await resultsFor('TAB A: list sessions');
      if (!listed.includes(title)) {
        throw new Error(`SIDEBAR: the model's session list does not name it:\n${listed}`);
      }

      const inboundBefore = new Set(field.transcripts());
      const sendBefore = await field.send('TAB A: message the sidebar');
      const sendRun = await waitForRun(sendBefore, 'TAB A: message the sidebar');
      await field.waitRunTerminal(sendRun, 90000);
      const delivered = await resultsFor('TAB A: message the sidebar');
      if (!delivered.includes('delivered to')) {
        throw new Error(`SIDEBAR: the send did not reach it:\n${delivered}`);
      }
      const inboundRun = await waitForRun(inboundBefore, 'TAB SIDE: from A');
      const inboundEvents = await field.waitRunTerminal(inboundRun, 90000);
      if (!inboundEvents.some((e) => e.type === 'run-completed')) {
        throw new Error('SIDEBAR: the run started by the message never completed');
      }
      if (!readFileSync(inboundRun, 'utf8').includes('Message from another Plato session')) {
        throw new Error('SIDEBAR: the inbound run was not told where the task came from');
      }

      // And the window shows it, named as a message from the other session.
      await field.webview.switchBack();
      await field.switchToSidebarFrame();
      const seen = await field.logText();
      if (!seen.includes('TAB SIDE: from A')) {
        throw new Error(
          `SIDEBAR: the message never appeared (log: "${seen
            .replace(/\s+/g, ' ')
            .slice(0, 160)}")`,
        );
      }
      // The shell uppercases the row's label through CSS, and getText returns
      // the RENDERED text, so this must not be case-sensitive.
      if (!/from\s/i.test(seen)) {
        throw new Error(
          `SIDEBAR: the row does not name a sender (log: "${seen
            .replace(/\s+/g, ' ')
            .slice(0, 400)}")`,
        );
      }

      // The same mark means two things, by surface (the founder's rule):
      //  - on a chat TAB it opens another tab, exactly like the title-bar mark;
      //  - on the activity-bar chat it CLEARS this view, archiving the
      //    conversation to History and showing the empty state.
      // Both are exercised here, tab first, because the tab click changes the
      // active editor the later checks read.
      await field.webview.switchBack();
      const countTabs = () =>
        field.driver.executeScript(
          `return (document.querySelectorAll('.tab, .tabs-container .tab') || []).length;`,
        );
      const activeLabel = () =>
        field.driver.executeScript(
          `const t = document.querySelector('.tab.active, .tabs-container .tab.active');
           return t ? (t.getAttribute('aria-label') || t.textContent || '') : '';`,
        );

      // (a) A chat tab's mark opens a new tab.
      const beforeTabs = await countTabs();
      await field.switchToChatFrame();
      await field.driver.executeScript(
        `const b = document.getElementById('new'); if (b) b.click();`,
      );
      await field.webview.switchBack();
      let afterTabs = beforeTabs;
      let openedLabel = '';
      const openDeadline = Date.now() + 10000;
      while (Date.now() < openDeadline) {
        afterTabs = await countTabs();
        openedLabel = await activeLabel();
        if (afterTabs > beforeTabs && /Plato/i.test(openedLabel)) break;
        await field.driver.sleep(250);
      }
      if (afterTabs <= beforeTabs || !/Plato/i.test(openedLabel)) {
        throw new Error(
          `TAB: the header mark did not open a chat tab (tabs ${beforeTabs} -> ${afterTabs}, active "${openedLabel}")`,
        );
      }
      // Back to one surface before the side checks.
      await field.closeTabByLabel(openedLabel);
      const closeDeadline = Date.now() + 10000;
      while (Date.now() < closeDeadline && (await countTabs()) > beforeTabs) {
        await field.driver.sleep(250);
      }
      if ((await countTabs()) > beforeTabs) {
        throw new Error('TAB: the tab opened by the mark could not be closed again');
      }

      // (b) The activity-bar mark clears this view: confirmation, archived to
      // History, empty state, and NO new tab.
      const sideTabsBefore = await countTabs();
      await field.switchToSidebarFrame();
      const sideLogBefore = await field.logText();
      if (!sideLogBefore.includes('TAB SIDE: from A')) {
        throw new Error('SIDEBAR: the conversation was gone before the clear was tested');
      }
      await field.driver.executeScript(
        `const b = document.getElementById('new'); if (b) b.click();`,
      );
      await field.webview.switchBack();
      // The founder asked for Claude Code's behaviour: ONE click clears. A
      // modal here is the friction he rejected, so its presence is the failure.
      await field.driver.sleep(600);
      const dialog = await field.driver.executeScript(
        `return !!document.querySelector('.monaco-dialog-box');`,
      );
      if (dialog) {
        throw new Error('SIDEBAR: clearing from the header mark still opened a confirmation dialog');
      }
      await field.switchToSidebarFrame();
      let cleared = { log: 'x', title: 'x', composer: false };
      const clearDeadline = Date.now() + 10000;
      while (Date.now() < clearDeadline) {
        cleared = await field.driver.executeScript(`
          const log = document.getElementById('log');
          const title = document.getElementById('chatTitleText');
          const q = document.getElementById('q');
          return {
            log: ((log && log.textContent) || '').trim(),
            title: ((title && title.textContent) || '').trim(),
            composer: !!q,
          };
        `);
        if (cleared.log === '') break;
        await field.driver.sleep(250);
      }
      // Ready for a new chat: nothing in the log, no title, composer present.
      if (cleared.log !== '' || cleared.title !== '' || !cleared.composer) {
        throw new Error(
          `SIDEBAR: the mark did not clear the view (log "${String(cleared.log).replace(/\s+/g, ' ').slice(0, 120)}", title "${cleared.title}", composer=${cleared.composer})`,
        );
      }
      await field.webview.switchBack();
      if ((await countTabs()) !== sideTabsBefore) {
        throw new Error('SIDEBAR: clearing opened a tab; the side mark must not');
      }

      // The cleared conversation is in History, under the title it had.
      await field.switchToSidebarFrame();
      await field.driver.executeScript(
        `const h = document.getElementById('hist'); if (h) h.click();`,
      );
      let historyText = '';
      const historyDeadline = Date.now() + 10000;
      while (Date.now() < historyDeadline) {
        historyText = await field.driver.executeScript(
          `const b = document.getElementById('hibody'); return (b && b.textContent) || '';`,
        );
        if (historyText.includes('TAB SIDE: hello')) break;
        await field.driver.sleep(250);
      }
      if (!historyText.includes('TAB SIDE: hello')) {
        throw new Error(
          `SIDEBAR: the cleared conversation is not in History (saw "${String(historyText).replace(/\s+/g, ' ').slice(0, 160)}")`,
        );
      }
      await field.webview.switchBack();

      MANIFEST.push({
        case: 41,
        run: 1,
        mode: 'auto',
        orchestration: 'solo',
        title: 'The activity bar is a chat that keeps its conversation, can be addressed, and its header mark clears to History while a tab mark opens a tab',
        transcript: inboundRun,
        transcriptOk: true,
        screenFailures: [],
      });
      console.log('  case 41: the sidebar is a chat, survives hide/show, a tab messaged it by name, its mark clears to History, and a tab mark opens a tab');
    });
  }

  /**
   * Founder-directed (2026-12-01): a send leaves a RECEIPT in the sending
   * window, in a real VS Code window.
   *
   * The relay was proven in two Visual Studio windows and two terminals, and in
   * the host suites — never here. The person's side of it is the row: before
   * this, the sending chat said nothing, so delivered, queued and refused all
   * looked the same.
   *
   * Two chat tabs, made the way a person makes them: a run to give each tab a
   * title, then a rename through the header chip to a fixed name — which also
   * proves a rename reaches the registry. A lists the sessions (the list is the
   * registry truth that `Relay B` is addressable), sends to `Relay B`; B's run
   * answers `Relay A`. Then the rows are read from the REAL DOM:
   *   - A: `To Relay B` + `delivered`, no session id on its face, the id on the
   *     row's tooltip;
   *   - B: `From Relay A` (it arrived) and `Reply to Relay A` (its answer);
   *   - A: `Reply from Relay B` (the answer arrived);
   *   - a second run in A: `Not delivered` + the sentence for a title that does
   *     not exist.
   *
   * The stub picks a step by the prompt it belongs to (`match`), because three
   * runs share one script and one cursor here.
   */
  if (only.length === 0 || only.includes(49)) {
    it('case 49 — a send leaves a legible receipt in the sending window', async () => {
      const TITLE_A = 'Relay A';
      const TITLE_B = 'Relay B';
      const PING = 'RELAY: check the parser';
      const PONG = 'RELAY: the parser is fine';
      const MISSING = 'Relay Nobody';

      await setScript([
        { match: 'RELAY: warm A', text: 'A is ready.' },
        { match: 'RELAY: warm B', text: 'B is ready.' },
        { match: 'RELAY: ask B', calls: [{ tool: 'list_sessions', args: {} }] },
        {
          match: 'RELAY: ask B',
          calls: [{ tool: 'send_to_session', args: { to: TITLE_B, text: PING } }],
        },
        { match: 'RELAY: ask B', text: 'A: sent it.' },
        {
          match: PING,
          calls: [{ tool: 'send_to_session', args: { to: TITLE_A, text: PONG } }],
        },
        { match: PING, text: 'B: replied.' },
        { match: PONG, text: 'A: heard back.' },
        {
          match: 'RELAY: missing',
          calls: [{ tool: 'send_to_session', args: { to: MISSING, text: 'RELAY: into the void' } }],
        },
        { match: 'RELAY: missing', text: 'A: that one failed.' },
      ]);

      /** The newest real agent turn whose task contains `prompt`. */
      const turnFor = async (prompt) => {
        const log = await stubLog();
        const hits = log.log.filter((e) => {
          if (Number(e.toolsOffered) <= 0) return false;
          const texts = (e.userTexts || []).map(String).filter((t) => t.length > 0);
          return String(texts[texts.length - 1] || '').includes(prompt);
        });
        return hits[hits.length - 1];
      };
      /** Every tool result the model was shown for turns whose task names `prompt`. */
      const headsFor = async (prompt) => {
        const log = await stubLog();
        return log.log
          .filter((e) => {
            if (Number(e.toolsOffered) <= 0) return false;
            const texts = (e.userTexts || []).map(String).filter((t) => t.length > 0);
            return String(texts[texts.length - 1] || '').includes(prompt);
          })
          .flatMap((e) => (e.toolResults || []).map((r) => String(r.head || '')));
      };
      /** A run whose header task contains `needle`, started after `before`. */
      const waitForRun = async (before, needle, timeoutMs = 120000) => {
        const deadline = Date.now() + timeoutMs;
        while (Date.now() < deadline) {
          for (const f of field.transcripts().filter((x) => !before.has(x))) {
            const first = readFileSync(f, 'utf8').split('\n')[0] || '{}';
            let task = '';
            try {
              task = String(JSON.parse(first).task || '');
            } catch {
              task = '';
            }
            if (task.includes(needle)) return f;
          }
          await field.driver.sleep(250);
        }
        throw new Error(`RECEIPT: no run appeared for "${needle}"`);
      };
      /** The message rows on screen, read from the real DOM (inside the frame). */
      const rowsNow = async () =>
        await field.driver.executeScript(`
          return [...document.querySelectorAll('#log .msg')].map((r) => ({
            cls: r.className,
            who: ((r.querySelector('.who') || {}).textContent || '').trim(),
            state: ((r.querySelector('.relay-state') || {}).textContent || '').trim(),
            title: r.getAttribute('title') || '',
            text: (r.textContent || '').trim(),
          }));
        `);
      const shape = (rows) => JSON.stringify(rows.map((r) => [r.cls, r.who, r.state]));

      // Tab A: a run gives it a title, then the chip renames it.
      await field.newChat();
      field.cardsSeen = [];
      field.decisions = [];
      await field.setMode('auto');
      const warmA = await field.send('RELAY: warm A');
      await field.waitRunTerminal(await waitForRun(warmA, 'RELAY: warm A'), 90000);
      await field.renameChat(TITLE_A);

      // Tab B, the same way.
      await field.openNewTab();
      await field.setMode('auto');
      const warmB = await field.send('RELAY: warm B');
      await field.waitRunTerminal(await waitForRun(warmB, 'RELAY: warm B'), 90000);
      await field.renameChat(TITLE_B);

      // Back to A, which asks its model to list the sessions and message B.
      await field.webview.switchBack();
      await field.activateTabByLabel(TITLE_A);
      await field.switchToChatFrame();
      const before = new Set(field.transcripts());
      await field.send('RELAY: ask B');
      const askRun = await waitForRun(before, 'RELAY: ask B');
      await field.waitRunTerminal(askRun, 120000);
      const pingRun = await waitForRun(before, PING, 120000);
      await field.waitRunTerminal(pingRun, 120000);
      const replyRun = await waitForRun(before, PONG, 120000);
      await field.waitRunTerminal(replyRun, 120000);

      // The registry truth, from the model's own tools: B is listed under the
      // name the chip gave it, and the send reported delivered.
      const heads = await headsFor('RELAY: ask B');
      if (!heads.some((h) => h.includes(TITLE_B))) {
        throw new Error(`REGISTRY: list_sessions did not name "${TITLE_B}": ${JSON.stringify(heads)}`);
      }
      if (!heads.some((h) => h.includes('delivered to'))) {
        throw new Error(`RELAY: the send's result did not report delivery: ${JSON.stringify(heads)}`);
      }
      const inboundTurn = await turnFor(PING);
      if (inboundTurn === undefined) {
        throw new Error('RELAY: the stub has no record of B answering the message');
      }

      // A's own window: the receipt and the answer that came back.
      const rowsA = await rowsNow();
      const sentRow = rowsA.find((r) => r.cls.includes('out') && r.who === `To ${TITLE_B}`);
      if (sentRow === undefined) {
        throw new Error(`RECEIPT: A drew no "To ${TITLE_B}" row — rows: ${shape(rowsA)}`);
      }
      if (sentRow.state !== 'delivered') {
        throw new Error(`RECEIPT: the sent row says "${sentRow.state}", not delivered`);
      }
      if (!sentRow.text.includes(PING)) {
        throw new Error(`RECEIPT: the sent row does not carry the message ("${sentRow.text}")`);
      }
      if (/[0-9a-f]{8}/.test(sentRow.who)) {
        throw new Error(`RECEIPT: the session id is on the face of the row ("${sentRow.who}")`);
      }
      if (!/^Session [0-9a-f]{8}$/.test(sentRow.title)) {
        throw new Error(`RECEIPT: the row's tooltip is "${sentRow.title}", not the session id`);
      }
      const replyIn = rowsA.find((r) => r.cls.includes('in') && r.who === `Reply from ${TITLE_B}`);
      if (replyIn === undefined) {
        throw new Error(`RECEIPT: A drew no "Reply from ${TITLE_B}" row — rows: ${shape(rowsA)}`);
      }

      // B's own window: the message arrived, and its answer is labelled a reply.
      await field.webview.switchBack();
      await field.activateTabByLabel(TITLE_B);
      await field.switchToChatFrame();
      const rowsB = await rowsNow();
      if (rowsB.find((r) => r.cls.includes('in') && r.who === `From ${TITLE_A}`) === undefined) {
        throw new Error(`RELAY: B drew no "From ${TITLE_A}" row — rows: ${shape(rowsB)}`);
      }
      const replyOut = rowsB.find((r) => r.cls.includes('out') && r.who === `Reply to ${TITLE_A}`);
      if (replyOut === undefined) {
        throw new Error(`RELAY: B drew no "Reply to ${TITLE_A}" row — rows: ${shape(rowsB)}`);
      }
      await field.shot('case-49-relay-b');

      // A second run in A: a title nobody holds. The row says so, in words.
      await field.webview.switchBack();
      await field.activateTabByLabel(TITLE_A);
      await field.switchToChatFrame();
      const missingBefore = new Set(field.transcripts());
      await field.send('RELAY: missing');
      await field.waitRunTerminal(
        await waitForRun(missingBefore, 'RELAY: missing'),
        90000,
      );
      const rowsA2 = await rowsNow();
      const failed = rowsA2.find((r) => r.cls.includes('out') && r.who === 'Not delivered');
      if (failed === undefined) {
        throw new Error(`RECEIPT: the failed send drew no "Not delivered" row — rows: ${shape(rowsA2)}`);
      }
      if (failed.state !== 'failed') {
        throw new Error(`RECEIPT: the failed row's state is "${failed.state}", not failed`);
      }
      if (!failed.text.includes(`no live session matches "${MISSING}"`)) {
        throw new Error(`RECEIPT: the failed row does not carry the reason ("${failed.text}")`);
      }
      if (failed.title !== '') {
        throw new Error('RECEIPT: a failed send carries a session tooltip it has no session for');
      }
      // The chat scrolled to the bottom with the latest run; bring each receipt
      // into view before the shot, or the screenshot is evidence of the
      // composer and not of the row it is meant to show.
      await field.driver.executeScript(`
        const rows = [...document.querySelectorAll('#log .msg.out')];
        if (rows[0]) rows[0].scrollIntoView({ block: 'center' });
      `);
      await field.driver.sleep(400);
      await field.shot('case-49-relay-a');
      await field.driver.executeScript(`
        const rows = [...document.querySelectorAll('#log .msg.out')];
        if (rows[rows.length - 1]) rows[rows.length - 1].scrollIntoView({ block: 'center' });
      `);
      await field.driver.sleep(400);
      await field.shot('case-49-relay-a-failed');

      MANIFEST.push({
        case: 49,
        run: 1,
        mode: 'auto',
        orchestration: 'solo',
        title: 'A send leaves a receipt in the sending window: To/Reply to, delivered/queued/failed, no id on its face',
        transcript: askRun,
        transcriptOk: true,
        screenFailures: [],
      });
      console.log(
        `  case 49: A drew "To ${TITLE_B}" delivered (tooltip ${sentRow.title}) and "Reply from ${TITLE_B}"; B drew both sides; a missing title drew Not delivered`,
      );
    });
  }


  /**
   * 2026-12-01 (image round): a 4000x3000 screenshot is NORMALISED before it is
   * sent — 2000x1500, metadata stripped. Three witnesses, because they can
   * disagree:
   *
   *  - the ROW: the message's hover preview names the NORMALISED size, and the
   *    same preview after a close/reopen/History-resume names it again (the
   *    saved conversation, not a value only the live run holds);
   *  - the WIRE: the stub's request record carries one image part on run 1 AND
   *    on a second message with nothing attached, and its decoded byte count is
   *    the normalised size — not the file on disk;
   *  - the ENGINE: core's own normaliseImage on the same fixture is the number
   *    both of the above must equal.
   *
   * Red on the previous packaged build (0.31.15): it sent the source bytes, so
   * both the preview and the request name a different size.
   */
  if (only.length === 0 || only.includes(50)) {
    it('case 50 — a photo is sent at its normalised size, and replayed at it', async () => {
      const FILE = 'normalise-check.png';
      const P1 = 'NORMROUND: what size is this picture?';
      const P2 = 'NORMROUND: second message — is it still here?';
      const source = pngOf(4000, 3000);
      writeFileSync(join(DEMO_REPO, FILE), source);
      const expected = await normaliseImage(source);
      if (!expected.ok) throw new Error(`HARNESS: core refused its own fixture (${expected.reason})`);
      const SENT = expected.image.bytes.length;
      const SIZE = fmtBytes(SENT);
      if (expected.image.width !== 2000 || expected.image.height !== 1500) {
        throw new Error(`HARNESS: core normalised the fixture to ${expected.image.width}x${expected.image.height}, not 2000x1500`);
      }

      const turnsFor = async (prompt) => {
        const log = await stubLog();
        return (log.log ?? []).filter((e) => {
          if (Number(e.toolsOffered) <= 0) return false;
          const texts = (e.userTexts || []).map(String).filter((t) => t.length > 0);
          return texts.some((t) => t.includes(prompt));
        });
      };
      const previewOf = async () => {
        const markers = await field.attachMarkers();
        const marker = markers.find((m) => m.count === 1);
        if (marker === undefined) {
          throw new Error(`ROW: no bubble marks the image (markers: ${JSON.stringify(markers)})`);
        }
        const preview = await field.hoverAttachMarker(markers.indexOf(marker));
        return preview === null ? null : preview.items[0];
      };

      await setScript([
        { match: P1, text: 'The picture is in front of me.' },
        { match: P2, text: 'The picture is still part of the conversation.' },
      ]);
      await field.newChat();
      field.cardsSeen = [];
      field.decisions = [];
      await field.setMode('auto');
      try {
        const chips = await field.attachPaths([join(DEMO_REPO, FILE)]);
        if (chips.length !== 1) {
          throw new Error(`ATTACH: ${chips.length} chip(s) after attaching the screenshot (${chips.join(', ') || 'none'})`);
        }

        // Run 1: the image is sent now.
        const before1 = new Set(field.transcripts());
        await field.send(P1);
        const events1 = await field.waitRunEnd(before1, { tag: 'case 50 run 1' });
        if (!events1.some((e) => e.type === 'run-completed' && e.reason === 'complete')) {
          throw new Error(`RUN: run 1 ended ${JSON.stringify(events1.filter((e) => e.type && String(e.type).startsWith('run-'))) }`);
        }
        const turns1 = await turnsFor(P1);
        const turn1 = turns1[turns1.length - 1];
        if (turn1 === undefined) throw new Error('WIRE: the stub logged no request for the first message');
        const bytes1 = (turn1.imageBytes ?? []).map(Number);
        if ((turn1.imageParts ?? 0) < 1 || bytes1.length < 1) {
          throw new Error(`WIRE: run 1's request carried ${turn1.imageParts ?? 0} image part(s)`);
        }
        if (!bytes1.every((b) => b === SENT)) {
          throw new Error(`WIRE: run 1 sent image bytes ${JSON.stringify(bytes1)}, not the normalised ${SENT}`);
        }
        const live = await previewOf();
        if (live === null) throw new Error('ROW: hovering the marker opened no preview');
        if (live.size !== SIZE) {
          throw new Error(`ROW: the preview names "${live.size}", not the normalised "${SIZE}" (${SENT} bytes)`);
        }

        // Run 2: nothing new is attached. The image must still ride the request,
        // at the same normalised size.
        const before2 = new Set(field.transcripts());
        await field.send(P2);
        await field.waitRunEnd(before2, { tag: 'case 50 run 2' });
        const turns2 = await turnsFor(P2);
        const turn2 = turns2[turns2.length - 1];
        if (turn2 === undefined) throw new Error('WIRE: the stub logged no request for the second message');
        const bytes2 = (turn2.imageBytes ?? []).map(Number);
        if ((turn2.imageParts ?? 0) < 1 || bytes2.length < 1) {
          throw new Error(`WIRE: the second request carried ${turn2.imageParts ?? 0} image part(s) — the image was not replayed`);
        }
        if (!bytes2.every((b) => b === SENT)) {
          throw new Error(`WIRE: the second request sent image bytes ${JSON.stringify(bytes2)}, not the normalised ${SENT}`);
        }

        // The saved conversation: close, reopen, resume from History, and the
        // preview still names the normalised size — read from the stored row.
        await field.closeChat();
        await field.reopenChat();
        await field.openHistory();
        let rows = await field.historyRows(1);
        const arrived = Date.now() + 15000;
        while (!(rows[0] && rows[0].title.includes('NORMROUND')) && Date.now() < arrived) {
          await field.driver.sleep(400);
          rows = await field.historyRows(1);
        }
        if (!rows[0] || !rows[0].title.includes('NORMROUND')) {
          throw new Error(`STORE: the conversation was not in History ("${rows[0] ? rows[0].title : 'none'}")`);
        }
        if (!(await field.resumeHistoryRow(0))) {
          throw new Error('STORE: clicking the History row did not resume the conversation');
        }
        await field.switchToChatFrame();
        await field.driver.sleep(800);
        const saved = await previewOf();
        if (saved === null) throw new Error('STORE: the resumed conversation drew no preview');
        if (saved.size !== SIZE) {
          throw new Error(`STORE: the saved preview names "${saved.size}", not the normalised "${SIZE}"`);
        }
        await field.shot('case-50-normalised');

        MANIFEST.push({
          case: 50,
          run: 1,
          mode: 'auto',
          orchestration: 'solo',
          title: 'An attached 4000x3000 screenshot is sent at 2000x1500, and a later message replays the normalised copy',
          transcript: field.lastTranscript,
          transcriptOk: true,
          screenFailures: [],
        });
        console.log(
          `  case 50: preview "${live.size}" live and "${saved.size}" after resume; ` +
          `requests sent ${JSON.stringify(bytes1)} then ${JSON.stringify(bytes2)} bytes, normalised is ${SENT}`,
        );
      } finally {
        rmSync(join(DEMO_REPO, FILE), { force: true });
      }
    });
  }

  /**
   * 2026-12-02 (image edges round): the two fixes that reach the window.
   *
   * Part 1 — a 200x100 PNG carrying EXIF orientation 6 is attached and sent.
   * The orientation is a real transform, so the copy that leaves is 100x200:
   *  - the STORE: the copy under the Plato home reads 100x200 from its PNG
   *    header, and is byte-for-byte what core's normaliseImage produces. This is
   *    the orientation proof the screen cannot give — no surface prints pixel
   *    dimensions, so the preview's own "size" is the byte count (as case 50);
   *  - the WIRE: the request carries that normalised byte count and nothing
   *    larger;
   *  - the ROW: the hover preview names the same normalised byte size.
   *
   * Part 2 — a cut-off JPEG is refused AT ATTACH, before any run: the host's
   * own sentence is drawn in the chat, no chip appears, and no transcript is
   * written (the attach path validates the image while the user is still
   * looking at the picker).
   */
  if (only.length === 0 || only.includes(51)) {
    it('case 51 — an orientation-tagged PNG is sent upright, and a cut-off JPEG is refused at attach', async () => {
      const FILE = 'orientation-check.png';
      const P1 = 'ORIENTROUND: which way up is this picture?';
      const TRUNC = '/tmp/plato-image-fixtures/truncated-60pct.jpg';
      const REFUSAL = 'this JPEG is incomplete; the file is cut off — download or copy it again';
      const source = pngWithOrientation(200, 100, 6);
      writeFileSync(join(DEMO_REPO, FILE), source);
      const expected = await normaliseImage(source);
      if (!expected.ok) throw new Error(`HARNESS: core refused its own fixture (${expected.reason})`);
      if (expected.image.width !== 100 || expected.image.height !== 200) {
        throw new Error(`HARNESS: core normalised the fixture to ${expected.image.width}x${expected.image.height}, not 100x200`);
      }
      const SENT = expected.image.bytes.length;
      const SIZE = fmtBytes(SENT);

      const turnsFor = async (prompt) => {
        const log = await stubLog();
        return (log.log ?? []).filter((e) => {
          if (Number(e.toolsOffered) <= 0) return false;
          const texts = (e.userTexts || []).map(String).filter((t) => t.length > 0);
          return texts.some((t) => t.includes(prompt));
        });
      };
      const previewOf = async () => {
        const markers = await field.attachMarkers();
        const marker = markers.find((m) => m.count === 1);
        if (marker === undefined) {
          throw new Error(`ROW: no bubble marks the image (markers: ${JSON.stringify(markers)})`);
        }
        const preview = await field.hoverAttachMarker(markers.indexOf(marker));
        return preview === null ? null : preview.items[0];
      };

      await setScript([{ match: P1, text: 'The picture is upright now.' }]);
      await field.newChat();
      field.cardsSeen = [];
      field.decisions = [];
      await field.setMode('auto');
      try {
        const chips = await field.attachPaths([join(DEMO_REPO, FILE)]);
        if (chips.length !== 1) {
          throw new Error(`ATTACH: ${chips.length} chip(s) after attaching the oriented PNG (${chips.join(', ') || 'none'})`);
        }

        // The stored copy is the upright image. Read the PNG header, which is
        // the one real witness of the orientation — width and height swapped.
        const storedPath = storedImagePath(PLATO_HOME, DEMO_REPO, expected.image.bytes, 'png');
        if (!existsSync(storedPath)) throw new Error(`STORE: no stored copy at ${storedPath}`);
        const stored = readFileSync(storedPath);
        const dims = pngSize(stored);
        if (dims === null) throw new Error('STORE: the stored copy is not a PNG');
        if (dims.width !== 100 || dims.height !== 200) {
          throw new Error(`STORE: the stored copy reads ${dims.width}x${dims.height}, not 100x200`);
        }
        if (!stored.equals(expected.image.bytes)) {
          throw new Error('STORE: the stored copy is not the normalised bytes');
        }

        const before = new Set(field.transcripts());
        await field.send(P1);
        const events = await field.waitRunEnd(before, { tag: 'case 51 run 1' });
        if (!events.some((e) => e.type === 'run-completed' && e.reason === 'complete')) {
          throw new Error(`RUN: the run ended ${JSON.stringify(events.filter((e) => e.type && String(e.type).startsWith('run-'))) }`);
        }
        const turns = await turnsFor(P1);
        const turn = turns[turns.length - 1];
        if (turn === undefined) throw new Error('WIRE: the stub logged no request for the message');
        const bytes = (turn.imageBytes ?? []).map(Number);
        if ((turn.imageParts ?? 0) < 1 || bytes.length < 1) {
          throw new Error(`WIRE: the request carried ${turn.imageParts ?? 0} image part(s)`);
        }
        if (!bytes.every((b) => b === SENT)) {
          throw new Error(`WIRE: the request sent image bytes ${JSON.stringify(bytes)}, not the normalised ${SENT}`);
        }
        const live = await previewOf();
        if (live === null) throw new Error('ROW: hovering the marker opened no preview');
        if (live.size !== SIZE) {
          throw new Error(`ROW: the preview names "${live.size}", not the normalised "${SIZE}" (${SENT} bytes)`);
        }
        await field.shot('case-51-orientation');

        // Part 2: the cut-off JPEG is refused at attach; no run may start.
        const runsBefore = field.transcripts().length;
        const logBefore = await field.logText();
        const refusedChips = await field.attachPaths([TRUNC], 4000);
        if (refusedChips.length !== 0) {
          throw new Error(`ATTACH: the cut-off JPEG drew ${refusedChips.length} chip(s) (${refusedChips.join(', ')})`);
        }
        let logAfter = await field.logText();
        const arrived = Date.now() + 5000;
        while (!logAfter.includes(REFUSAL) && Date.now() < arrived) {
          await field.driver.sleep(200);
          logAfter = await field.logText();
        }
        if (logBefore.includes(REFUSAL)) {
          throw new Error('ATTACH: the refusal sentence was already on screen before the attach');
        }
        if (!logAfter.includes(REFUSAL)) {
          throw new Error(`ATTACH: the refusal sentence did not appear\n${logAfter}`);
        }
        if (field.transcripts().length !== runsBefore) {
          throw new Error('ATTACH: a run transcript was written, so a run started');
        }
        await field.shot('case-51-refusal');

        // Part 3: a Word container is refused AT ATTACH with the conversion
        // sentence — the bytes only need the ZIP signature and a .docx name.
        // Same witnesses as part 2: the sentence, no chip, no run.
        const DOCX = 'office-check.docx';
        const WORD_SENTENCE =
          'this is a Word document, which Plato cannot read; save it as PDF and attach that';
        writeFileSync(join(DEMO_REPO, DOCX), Buffer.from([0x50, 0x4b, 0x03, 0x04, 0x14, 0x00, 0x00, 0x00, 0x00, 0x00]));
        const runsBeforeDoc = field.transcripts().length;
        const logBeforeDoc = await field.logText();
        const docChips = await field.attachPaths([join(DEMO_REPO, DOCX)], 4000);
        if (docChips.length !== 0) {
          throw new Error(`ATTACH: the Word container drew ${docChips.length} chip(s) (${docChips.join(', ')}) — the Office guard is not wired at attach`);
        }
        let logAfterDoc = await field.logText();
        const docArrived = Date.now() + 5000;
        while (!logAfterDoc.includes(WORD_SENTENCE) && Date.now() < docArrived) {
          await field.driver.sleep(200);
          logAfterDoc = await field.logText();
        }
        if (logBeforeDoc.includes(WORD_SENTENCE)) {
          throw new Error('ATTACH: the Word refusal sentence was already on screen before the attach');
        }
        if (!logAfterDoc.includes(WORD_SENTENCE)) {
          throw new Error(`ATTACH: the Word refusal sentence did not appear\n${logAfterDoc}`);
        }
        if (field.transcripts().length !== runsBeforeDoc) {
          throw new Error('ATTACH: a run transcript was written, so a run started');
        }
        await field.shot('case-51-office-refusal');

        MANIFEST.push({
          case: 51,
          run: 1,
          mode: 'auto',
          orchestration: 'solo',
          title: 'A 200x100 PNG tagged orientation 6 is sent as 100x200; a cut-off JPEG and a Word container are refused at attach',
          transcript: field.lastTranscript,
          transcriptOk: true,
          screenFailures: [],
        });
        console.log(
          `  case 51: stored copy ${dims.width}x${dims.height}, preview "${live.size}", ` +
          `request ${JSON.stringify(bytes)} bytes (normalised ${SENT}); JPEG and Word refusals drawn, no run started`,
        );
      } finally {
        rmSync(join(DEMO_REPO, FILE), { force: true });
        rmSync(join(DEMO_REPO, 'office-check.docx'), { force: true });
      }
    });
  }

  /**
   * 2026-12-02 (skills, S-K.5): the consent flow. Both cases observe state AT
   * LAUNCH, so they run alone (`FIELD_CASES=52` / `FIELD_CASES=53`), and
   * run-field.mjs gives each a throwaway HOME seeded with
   * `~/.claude/skills/demo-skill`. A previous case's `newChat()` would remove
   * the launch-time card, which is why they are not part of the full sweep.
   */
  const skillsLedgerPath = join(PLATO_HOME, 'skills-state.json');
  const readSkillsLedger = () => JSON.parse(readFileSync(skillsLedgerPath, 'utf8'));
  const saveSkillsLedger = (ledger) =>
    writeFileSync(skillsLedgerPath, `${JSON.stringify(ledger, null, 2)}\n`);
  const claudeState = (ledger) => ledger.home.sources.claude;
  const noCopies = () => {
    const root = join(PLATO_HOME, 'skills');
    return existsSync(root) ? readdirSync(root).filter((n) => !n.startsWith('.')) : [];
  };
  /**
   * Box 3 (2026-12-04): the launch consent card is answered once per suite run.
   * Cases 57-60 each need the source imported; whichever runs first consumes
   * the card, and the rest find the source already imported.
   */
  const ensureSkillsImported = async () => {
    if (await field.waitSkillsCard(6000)) {
      await field.answerSkillsCard('import');
      const deadline = Date.now() + 15000;
      while (!(await field.logText()).includes('Imported') && Date.now() < deadline) {
        await driver.sleep(200);
      }
    }
  };
  const waitForLog = async (text, timeoutMs = 15000) => {
    const deadline = Date.now() + timeoutMs;
    let log = await field.logText();
    while (!log.includes(text) && Date.now() < deadline) {
      await driver.sleep(200);
      log = await field.logText();
    }
    return log;
  };
  const closeSkillsPage = async () => {
    const closers = await driver.findElements(By.css('.card.skills-page .skills-close'));
    if (closers.length > 0) await field.clickElement(closers[0]);
    await driver.sleep(400);
  };
  /**
   * A relaunch the product can see: VS Code's own Reload Window restarts the
   * extension host, so activation reads the ledger again and can draw the
   * question again. The chat tab normally restores; if it did not, open it the
   * way a person does.
   */
  const relaunch = async (label) => {
    await driver.switchTo().defaultContent();
    // Not runCommand: the reload tears down the command palette, and a retry
    // would reload a second time. One attempt, and the wait below is the proof.
    await new Workbench().executeCommand('Developer: Reload Window').catch(() => undefined);
    await driver.sleep(9000);
    try {
      await field.enter();
    } catch {
      await runCommand(driver, 'Plato: Open Chat', 60000);
      await driver.sleep(3000);
      await field.enter();
    }
    field.log(`  relaunched (${label})`);
  };

  if (only.includes(52)) {
    it('case 52 — the consent card imports a copy and /demo-skill appends ARGUMENTS', async () => {
      if (process.env['PLATO_FIELD_USER_HOME'] === undefined) {
        throw new Error('HARNESS: case 52 needs a skills run — FIELD_CASES=52 node scripts/field/run-field.mjs');
      }
      const BODY = 'Say hello to the person in one sentence.';
      const SOURCE = join(USER_HOME, '.claude', 'skills', 'demo-skill', 'SKILL.md');
      const sourceBytes = readFileSync(SOURCE);
      const sourceSha = createHash('sha256').update(sourceBytes).digest('hex');

      // 2-3: the card, its heading, its body, and the source it names.
      if (!(await field.waitSkillsCard(30000))) {
        throw new Error(`CARD: no consent card after launch\n${(await field.logText()).slice(-1200)}`);
      }
      const card = await field.skillsCard();
      if (card === null) throw new Error('CARD: the card disappeared before it could be read');
      if (card.source !== 'claude' || card.scope !== 'home') {
        throw new Error(`CARD: data-source="${card.source}" data-scope="${card.scope}", not claude/home`);
      }
      if (card.heading !== 'Claude Code skills found') {
        throw new Error(`CARD: heading is "${card.heading}"`);
      }
      const wantBody = '~/.claude/skills holds 1 skill. Import a copy into ~/.plato/skills?';
      if (card.body !== wantBody) {
        throw new Error(`CARD: body is "${card.body}", not "${wantBody}"`);
      }
      if (card.importLabel !== 'Import 1 skill' || card.declineLabel !== 'Not now') {
        throw new Error(`CARD: buttons are "${card.importLabel}" / "${card.declineLabel}"`);
      }
      await field.shot('case-52-card');

      // 4-5: Import, then the S-H.4 sentence.
      await field.answerSkillsCard('import');
      const IMPORTED = 'Imported 1 skill from ~/.claude/skills.';
      let log = await field.logText();
      const importedBy = Date.now() + 10000;
      while (!log.includes(IMPORTED) && Date.now() < importedBy) {
        await driver.sleep(200);
        log = await field.logText();
      }
      if (!log.includes(IMPORTED)) {
        throw new Error(`IMPORT: the line "${IMPORTED}" did not appear\n${log.slice(-1200)}`);
      }

      // 6-7: the copy is byte-identical, and origin.json names the source.
      const copy = join(PLATO_HOME, 'skills', 'demo-skill', 'SKILL.md');
      if (!existsSync(copy)) throw new Error(`COPY: no file at ${copy}`);
      const copiedSha = createHash('sha256').update(readFileSync(copy)).digest('hex');
      if (copiedSha !== sourceSha) {
        throw new Error(`COPY: sha256 ${copiedSha} != source ${sourceSha}`);
      }
      const originPath = join(PLATO_HOME, 'skills', 'demo-skill', 'origin.json');
      const origin = JSON.parse(readFileSync(originPath, 'utf8'));
      if (
        origin.schema !== 1 ||
        origin.command !== 'demo-skill' ||
        origin.source !== 'claude' ||
        origin.scope !== 'home'
      ) {
        throw new Error(
          `ORIGIN: unexpected record ${JSON.stringify({
            schema: origin.schema,
            command: origin.command,
            source: origin.source,
            scope: origin.scope,
          })}`,
        );
      }
      if (!String(origin.sourcePath).endsWith('/.claude/skills/demo-skill')) {
        throw new Error(`ORIGIN: sourcePath is "${origin.sourcePath}"`);
      }
      if (!/^sha256:[0-9a-f]{64}$/.test(String(origin.skillHash))) {
        throw new Error(`ORIGIN: skillHash is "${origin.skillHash}"`);
      }
      await field.shot('case-52-imported');

      // 8-10: the typed skill. The task is the body, a blank line, then
      // ARGUMENTS at column 0 (S-B4.4); no shell block may reach the model.
      await setScript([{ match: 'Say hello', text: 'Hello there.' }]);
      const before = new Set(field.transcripts());
      await field.send('/demo-skill hello world');
      const events = await field.waitRunEnd(before, { tag: 'case 52 skill run' });
      if (!events.some((e) => e.type === 'run-completed' && e.reason === 'complete')) {
        throw new Error(
          `RUN: ${JSON.stringify(events.filter((e) => String(e.type ?? '').startsWith('run-')))}`,
        );
      }
      const first = readFileSync(field.lastTranscript, 'utf8').split('\n')[0] || '{}';
      const task = String(JSON.parse(first).task || '');
      const want = `${BODY}\n\nARGUMENTS: hello world`;
      if (task !== want) throw new Error(`TASK: got ${JSON.stringify(task)}, want ${JSON.stringify(want)}`);
      if (/```!|(^|\s)!`/m.test(task)) throw new Error('TASK: the task carries a shell block');
      await field.shot('case-52-run');

      MANIFEST.push({
        case: 52,
        run: 1,
        mode: 'edit',
        orchestration: 'solo',
        title: 'The consent card imports a byte-identical copy, and /demo-skill appends ARGUMENTS at column 0',
        transcript: field.lastTranscript,
        transcriptOk: true,
        screenFailures: [],
      });
      console.log(
        `  case 52: copy ${copiedSha.slice(0, 12)}…; task ends with the blank line and the ARGUMENTS line`,
      );
    });
  }

  if (only.includes(53)) {
    it('case 53 — unanswered, declined, and the version rule', async () => {
      if (process.env['PLATO_FIELD_USER_HOME'] === undefined) {
        throw new Error('HARNESS: case 53 needs a skills run — FIELD_CASES=53 node scripts/field/run-field.mjs');
      }
      const DISMISSED_BODY = '~/.claude/skills holds 1 skill. Import a copy into ~/.plato/skills?';

      // Case 53 owns the machine state it starts from. When case 52 ran first
      // in the same window it imported the source and consumed the launch
      // offer; clear the ledger and the copies (never the source folder) and
      // reload, so the next question is a real launch-time question.
      rmSync(join(PLATO_HOME, 'skills'), { recursive: true, force: true });
      rmSync(skillsLedgerPath, { force: true });
      rmSync(join(USER_HOME, '.claude', 'skills', 'demo-two'), { recursive: true, force: true });
      await relaunch('case 53 starts from not-asked');

      // Part A, steps 1-2: dismiss the first question; nothing is copied.
      if (!(await field.waitSkillsCard(30000))) {
        throw new Error(`CARD: no consent card after launch\n${(await field.logText()).slice(-1200)}`);
      }
      const firstCard = await field.skillsCard();
      if (firstCard === null) throw new Error('CARD: the card disappeared before it could be read');
      if (firstCard.body !== DISMISSED_BODY) {
        throw new Error(`CARD: body is "${firstCard.body}", not "${DISMISSED_BODY}"`);
      }
      await field.answerSkillsCard('dismiss');
      if (noCopies().length !== 0) {
        throw new Error(`COPY: a dismissal wrote ${JSON.stringify(noCopies())}`);
      }
      await field.shot('case-53-dismissed');

      // 3: the same version does not ask again.
      await relaunch('same version');
      if (await field.skillsCardOpen()) {
        throw new Error('CARD: the unanswered question returned on the same version');
      }
      if (noCopies().length !== 0) throw new Error('COPY: a dismissal copied a skill');

      // 4: /skills shows the source as Not imported.
      await field.send('/skills');
      if (!(await field.waitSkillsPage(15000))) {
        throw new Error(`PAGE: /skills did not open\n${(await field.logText()).slice(-1200)}`);
      }
      const page = await field.logText();
      const pageLine = 'claude · home — ~/.claude/skills — 1 skill — Not imported';
      if (!page.includes(pageLine)) {
        throw new Error(`PAGE: missing "${pageLine}"\n${page}`);
      }
      await field.shot('case-53-page-not-imported');
      await closeSkillsPage();

      // 5: an older recorded version of THIS host re-offers, with the foot.
      let ledger = readSkillsLedger();
      claudeState(ledger).lastVersion.editor = '0.31.18';
      saveSkillsLedger(ledger);
      await relaunch('older version');
      if (!(await field.waitSkillsCard(20000))) {
        throw new Error('CARD: the unanswered question did not return on a changed version');
      }
      const versionCard = await field.skillsCard();
      if (versionCard === null) throw new Error('CARD: the version card disappeared');
      if (versionCard.updated !== 'Plato was updated since this question first appeared.') {
        throw new Error(`CARD: the updated foot is "${versionCard.updated}"`);
      }
      if (versionCard.body !== DISMISSED_BODY) {
        throw new Error(`CARD: the version re-offer changed the body to "${versionCard.body}"`);
      }
      await field.shot('case-53-version-reoffer');
      await field.answerSkillsCard('dismiss');

      // 6: a switch from editor to cli is not a version change. Keep the
      // editor entry at the version the HOST recorded when it drew the card —
      // never a literal, or the next release makes a current entry look stale
      // and the test fails for the harness's own reason — and add a cli entry
      // at another version. Clear the page-visit clause so only the host rule
      // is under test.
      ledger = readSkillsLedger();
      const installedVersion = claudeState(ledger).lastVersion?.editor;
      if (installedVersion === undefined) {
        throw new Error('LEDGER: the host recorded no editor version for the card it drew');
      }
      claudeState(ledger).lastVersion = { editor: installedVersion, cli: '0.5.16' };
      delete claudeState(ledger).openedAt;
      saveSkillsLedger(ledger);
      await relaunch('other host id');
      if (await field.skillsCardOpen()) {
        throw new Error('CARD: a host switch re-offered the question');
      }

      // Part B, step 7: force a fresh question, answer Not now.
      ledger = readSkillsLedger();
      claudeState(ledger).lastVersion.editor = '0.31.18';
      saveSkillsLedger(ledger);
      await relaunch('part B offer');
      if (!(await field.waitSkillsCard(20000))) {
        throw new Error('CARD: part B could not raise a question');
      }
      await field.answerSkillsCard('decline');
      const DECLINED = 'Not now. /skills shows this folder again.';
      let log = await field.logText();
      const declinedBy = Date.now() + 10000;
      while (!log.includes(DECLINED) && Date.now() < declinedBy) {
        await driver.sleep(200);
        log = await field.logText();
      }
      if (!log.includes(DECLINED)) {
        throw new Error(`DECLINE: the line "${DECLINED}" did not appear\n${log.slice(-1200)}`);
      }
      if (noCopies().length !== 0) throw new Error('DECLINE: Not now copied a skill');
      await field.shot('case-53-declined');

      // 8: a declined source ignores a version change.
      ledger = readSkillsLedger();
      claudeState(ledger).lastVersion.editor = '0.31.18';
      saveSkillsLedger(ledger);
      await relaunch('declined, older version');
      if (await field.skillsCardOpen()) {
        throw new Error('CARD: a declined source re-offered on a version change');
      }

      // 9: a changed set re-offers once, and names what is new.
      const TWO = join(USER_HOME, '.claude', 'skills', 'demo-two');
      mkdirSync(TWO, { recursive: true });
      writeFileSync(
        join(TWO, 'SKILL.md'),
        '---\nname: demo-two\ndescription: A second demo skill.\n---\nDo the second thing.',
      );
      await relaunch('set change');
      if (!(await field.waitSkillsCard(20000))) {
        throw new Error('CARD: a changed set did not re-offer the declined source');
      }
      const setCard = await field.skillsCard();
      if (setCard === null) throw new Error('CARD: the set-change card disappeared');
      const wantSet =
        '~/.claude/skills now holds 2 skills, 1 more than before. Import the new one?';
      if (setCard.body !== wantSet) {
        throw new Error(`CARD: set-change body is "${setCard.body}", not "${wantSet}"`);
      }
      if (setCard.importLabel !== 'Import 1 skill') {
        throw new Error(`CARD: set-change button is "${setCard.importLabel}"`);
      }
      await field.shot('case-53-set-change');
      await field.answerSkillsCard('dismiss');

      // 10: the consent flow leaves the chat working. This run is also the
      // record the transcript verdict reads; steps 1-9 start no model run.
      await setScript([{ match: 'consent flow', text: 'Still here.' }]);
      const before = new Set(field.transcripts());
      await field.send('the consent flow is over — reply with one word');
      const events = await field.waitRunEnd(before, { tag: 'case 53 record run' });
      if (!events.some((e) => e.type === 'run-completed' && e.reason === 'complete')) {
        throw new Error(
          `RUN: ${JSON.stringify(events.filter((e) => String(e.type ?? '').startsWith('run-')))}`,
        );
      }
      await field.shot('case-53-after');

      MANIFEST.push({
        case: 53,
        run: 1,
        mode: 'edit',
        orchestration: 'solo',
        title: 'An unanswered skills question returns only on a version change of this host; a declined one only on a set change',
        transcript: field.lastTranscript,
        transcriptOk: true,
        screenFailures: [],
      });
      console.log('  case 53: dismiss, same version, page, version, host switch, decline, version, set change — all as specified');
    });
  }

  /**
   * Case 55 (phase 2, D49gd): a typed skill's shell blocks follow the mode and
   * each command's approval card. It runs alone like 52/53 — its first check is
   * the launch-time consent card — and run-field.mjs seeds the throwaway HOME
   * with `demo-skill` plus the five fixtures this case drives.
   *
   * The model is scripted: the flow under test is the HOST's mode rule and card,
   * not the model's judgement, so a stub makes every step deterministic. The
   * real-model gate on the final artifacts is a separate run.
   */
  if (only.includes(55)) {
    it('case 55 — a skill\'s shell blocks follow the mode and the approval card', async () => {
      if (process.env['PLATO_FIELD_USER_HOME'] === undefined) {
        throw new Error('HARNESS: case 55 needs a skills run — FIELD_CASES=55 node scripts/field/run-field.mjs');
      }
      const waitForLog = async (text, timeoutMs = 15000) => {
        const deadline = Date.now() + timeoutMs;
        let log = await field.logText();
        while (!log.includes(text) && Date.now() < deadline) {
          await driver.sleep(200);
          log = await field.logText();
        }
        return log;
      };
      const fresh = (before) => field.transcripts().filter((f) => !before.has(f));
      const headerTask = (file) =>
        String(JSON.parse(readFileSync(file, 'utf8').split('\n')[0] || '{}').task || '');
      const oneTask = (before) => {
        const files = fresh(before);
        if (files.length !== 1) throw new Error(`RUN: expected one new transcript, saw ${files.length}`);
        return headerTask(files[0]);
      };
      const PROBE = join(DEMO_REPO, 'shell-probe.txt');
      const ONE = join(DEMO_REPO, 'shell-probe-one.txt');
      const TWO = join(DEMO_REPO, 'shell-probe-two.txt');
      const DECLINED = 'Plato did not run this skill: the command was not approved.';
      const FAILED = 'Plato stopped this skill: the command failed. The skill text was not sent.';

      // 1. The launch card, Import, and the line on the skill's own card.
      if (!(await field.waitSkillsCard(30000))) {
        throw new Error(`CARD: no consent card after launch\n${(await field.logText()).slice(-1200)}`);
      }
      const card = await field.skillsCard();
      if (card === null) throw new Error('CARD: the card disappeared before it could be read');
      const wantBody = '~/.claude/skills holds 6 skills. Import a copy into ~/.plato/skills?';
      if (card.body !== wantBody) throw new Error(`CARD: body is "${card.body}", not "${wantBody}"`);
      if (card.importLabel !== 'Import 6 skills') {
        throw new Error(`CARD: the Import button is "${card.importLabel}"`);
      }
      await field.shot('case-55-card');
      await field.answerSkillsCard('import');
      const imported = 'Imported 6 skills from ~/.claude/skills.';
      if (!(await waitForLog(imported)).includes(imported)) {
        throw new Error(`IMPORT: the line "${imported}" did not appear`);
      }
      await field.send('/skills');
      if (!(await field.waitSkillsPage(15000))) {
        throw new Error(`PAGE: /skills did not open\n${(await field.logText()).slice(-1200)}`);
      }
      const page = await field.logText();
      const ONE_LINE =
        'This skill runs 1 shell command; each one follows the current mode and its approval card.';
      const TWO_LINE =
        'This skill runs 2 shell commands; each one follows the current mode and its approval card.';
      if (!page.includes(ONE_LINE)) throw new Error(`PAGE: missing "${ONE_LINE}"`);
      if (!page.includes(TWO_LINE)) throw new Error(`PAGE: missing "${TWO_LINE}"`);
      await field.shot('case-55-page');
      await closeSkillsPage();

      // 2. Plan + a read-only block: no card, the output is in the task.
      await field.setMode('plan');
      await setScript([{ match: 'READY', text: 'READY' }]);
      let before = new Set(field.transcripts());
      await field.send('/read-only-skill ');
      await field.waitRunEnd(before, { tag: 'case 55 read-only', timeoutMs: 60000 });
      const readTask = oneTask(before);
      if (!readTask.includes(DEMO_REPO)) {
        throw new Error(`READ-ONLY: the task does not carry the pwd output\n${readTask}`);
      }
      if (readTask.includes('!`pwd`')) throw new Error('READ-ONLY: the raw block survived into the task');
      await field.shot('case-55-read-only');

      // 3. Plan + a write block, Not now: the card names the command, the
      // declined sentence appears, and nothing runs.
      await field.newChat();
      await field.setMode('plan');
      before = new Set(field.transcripts());
      await field.send('/write-skill ');
      const planCard = await field.waitModeCard(15000);
      if (planCard === null) throw new Error('PLAN: the write block drew no mode card');
      if (planCard.mode !== 'edit') throw new Error(`PLAN: the card targets "${planCard.mode}"`);
      if (!planCard.text.includes('echo hello > shell-probe.txt')) {
        throw new Error(`PLAN: the card does not name the command\n${planCard.text}`);
      }
      await field.shot('case-55-plan-card');
      await field.answerModeRequest(false);
      if (!(await waitForLog(DECLINED)).includes(DECLINED)) {
        throw new Error(`DECLINED: the sentence "${DECLINED}" did not appear`);
      }
      if (fresh(before).length !== 0) throw new Error('DECLINED: a run started');
      if (existsSync(PROBE)) throw new Error('DECLINED: the file was written');
      await field.shot('case-55-declined');

      // 4. Approve: edit, the ordinary shell card, and the command runs.
      await field.newChat();
      await field.setMode('plan');
      rmSync(PROBE, { force: true });
      await setScript([{ match: 'WRITTEN', text: 'WRITTEN' }]);
      before = new Set(field.transcripts());
      await field.send('/write-skill ');
      const switchCard = await field.waitModeCard(15000);
      if (switchCard === null) throw new Error('APPROVE: no mode card');
      await field.answerModeRequest(true);
      const shellCard = await field.waitApprovalCard(15000);
      if (shellCard === null) throw new Error('APPROVE: the ordinary shell card did not appear');
      const shellText = await field.approvalCardText();
      if (!shellText.includes('echo hello > shell-probe.txt')) {
        throw new Error(`APPROVE: the shell card does not name the command\n${shellText}`);
      }
      await field.shot('case-55-shell-card');
      await field.decide('allow');
      await field.waitRunEnd(before, { tag: 'case 55 write approved', timeoutMs: 60000 });
      if (!existsSync(PROBE)) throw new Error('APPROVE: the command did not write the file');
      if ((await field.modeLabel()) !== 'edit') throw new Error('APPROVE: the picker is not edit');
      await field.shot('case-55-written');

      // 5. Edit asks for each command.
      await field.newChat();
      await field.setMode('edit');
      rmSync(ONE, { force: true });
      rmSync(TWO, { force: true });
      await setScript([{ match: 'Run both', text: 'BOTH' }]);
      before = new Set(field.transcripts());
      await field.send('/two-command-skill ');
      for (const index of [1, 2]) {
        const approval = await field.waitApprovalCard(15000);
        if (approval === null) throw new Error(`EDIT: command ${index} drew no approval card`);
        await field.decide('allow');
      }
      await field.waitRunEnd(before, { tag: 'case 55 edit per command', timeoutMs: 60000 });
      if (!existsSync(ONE) || !existsSync(TWO)) throw new Error('EDIT: not both commands ran');
      await field.shot('case-55-edit-per-command');

      // 6. Auto runs with no card.
      await field.newChat();
      await field.setMode('auto');
      rmSync(PROBE, { force: true });
      field.cardsSeen = [];
      await setScript([{ match: 'WRITTEN', text: 'WRITTEN' }]);
      before = new Set(field.transcripts());
      await field.send('/write-skill ');
      if ((await field.waitModeCard(1000)) !== null) throw new Error('AUTO: a mode card appeared');
      if ((await field.waitApprovalCard(1000)) !== null) throw new Error('AUTO: an approval card appeared');
      await field.waitRunEnd(before, { tag: 'case 55 auto', timeoutMs: 60000 });
      if (!existsSync(PROBE)) throw new Error('AUTO: the command did not run');
      await field.shot('case-55-auto');

      // 7. A failing command stops the skill and sends no body.
      await field.newChat();
      await field.setMode('auto');
      before = new Set(field.transcripts());
      await field.send('/failing-skill ');
      if (!(await waitForLog(FAILED)).includes(FAILED)) {
        throw new Error(`FAILED: the sentence "${FAILED}" did not appear`);
      }
      if (fresh(before).length !== 0) throw new Error('FAILED: a run started');
      await field.shot('case-55-failed');

      // 8. disallowed-tools: web_fetch is not offered, and a direct call is refused.
      await field.newChat();
      await field.setMode('auto');
      await setScript([
        { calls: [{ tool: 'web_fetch', args: { url: 'https://example.com' } }] },
        { text: 'done' },
      ]);
      const logBefore = (await stubLog()).log.length;
      before = new Set(field.transcripts());
      await field.send('/disallowed-skill ');
      const disallowed = await field.waitRunEnd(before, { tag: 'case 55 disallowed', timeoutMs: 60000 });
      // Only THIS run's requests: the stub log is not reset between runs.
      const runLog = (await stubLog()).log.slice(logBefore);
      const asked = runLog.filter((r) => r.toolsOffered > 0);
      if (asked.length === 0) throw new Error('DISALLOWED: the model was never called');
      if (asked.some((r) => (r.toolNames || []).includes('web_fetch'))) {
        throw new Error('DISALLOWED: web_fetch was offered to the model');
      }
      if (!disallowed.some((e) =>
        e.type === 'tool-event' && e.tool === 'web_fetch' && e.phase === 'refused' && e.reason === 'disallowed-tool')) {
        throw new Error('DISALLOWED: the direct call was not refused');
      }
      const refusalSeen = runLog
        .flatMap((r) => r.toolResults || [])
        .some((t) =>
          String(t.head).includes(
            'The skill disallowed-skill does not allow the web_fetch tool. Continue without it.',
          ));
      if (!refusalSeen) throw new Error('DISALLOWED: the model never saw the refusal sentence');
      await field.shot('case-55-disallowed');

      // 9. A model-loaded shell skill in plan: the block sentence, then
      // request_mode, then the reload in edit writes the file.
      await field.newChat();
      await field.setMode('plan');
      rmSync(PROBE, { force: true });
      await setScript([
        { calls: [{ tool: 'skill', args: { name: 'write-skill' } }] },
        { calls: [{ tool: 'request_mode', args: { mode: 'edit', reason: 'Plan mode blocks the skill command; switch to edit.' } }] },
        { calls: [{ tool: 'skill', args: { name: 'write-skill' } }] },
        { text: 'done' },
      ]);
      before = new Set(field.transcripts());
      await field.send('Load the skill named write-skill with the skill tool, then follow it.');
      const loaded = await field.waitRunEnd(before, {
        tag: 'case 55 model load', timeoutMs: 120000, plan: 'all', modeAnswers: ['allow'],
      });
      if (!loaded.some((e) => e.type === 'mode-requested' && e.to === 'edit' && e.approved === true)) {
        throw new Error('MODEL LOAD: no approved plan→edit request was recorded');
      }
      const blockedLoad = loaded.some((e) =>
        e.type === 'tool-event' && e.tool === 'skill' && e.phase === 'done' && e.ok === false);
      const reload = loaded.some((e) =>
        e.type === 'tool-event' && e.tool === 'skill' && e.phase === 'done' && e.ok === true);
      if (!blockedLoad) throw new Error('MODEL LOAD: the plan-blocked load is not in the record');
      if (!reload) throw new Error('MODEL LOAD: the reload after the switch did not succeed');
      if (!existsSync(PROBE)) throw new Error('MODEL LOAD: the reload did not run the command');
      const blockSeen = (await stubLog()).log
        .flatMap((r) => r.toolResults || [])
        .some((t) => String(t.head).includes('Call request_mode'));
      if (!blockSeen) throw new Error('MODEL LOAD: the block sentence did not reach the model');
      await field.shot('case-55-model-load');

      MANIFEST.push({
        case: 55,
        run: 1,
        mode: 'plan',
        orchestration: 'solo',
        title: "A skill's shell blocks follow the mode and each command's approval card",
        transcript: field.lastTranscript,
        transcriptOk: true,
        screenFailures: [],
      });
      console.log(
        '  case 55: import line, read-only, plan card/decline, approve→shell, edit per command, auto, failure, disallowed, model load — all as specified',
      );
    });
  }

  /**
   * Case 56 (Box 2, 2026-12-03): `allowed-tools` is one card at load, in edit
   * only, and it buys an `ask` -> `allow` for this run or this session. It
   * proves the two scopes, that a dismissal is NOT a conversation refusal
   * while "Ask every time" is, the whole-shell caution, and the model-loaded
   * path (the card is drawn INSIDE the run and `waitRunEnd` answers it).
   *
   * Every claim is asserted against core's exported constants or the card's
   * click targets — never a literal sentence, because the founder may reword
   * the card without warning. Runs alone like 52/53/55: run-field seeds its
   * HOME (demo-skill plus grant-skill and whole-shell-skill).
   */
  if (only.includes(56)) {
    it('case 56 — allowed-tools: one card, two scopes, keep and dismiss differ', async () => {
      if (process.env['PLATO_FIELD_USER_HOME'] === undefined) {
        throw new Error('HARNESS: case 56 needs a skills run — FIELD_CASES=56 node scripts/field/run-field.mjs');
      }
      const flat = (text) => String(text).replace(/\s+/g, ' ').trim();
      const waitForLog = async (text, timeoutMs = 15000) => {
        const deadline = Date.now() + timeoutMs;
        let log = await field.logText();
        while (!log.includes(text) && Date.now() < deadline) {
          await driver.sleep(200);
          log = await field.logText();
        }
        return log;
      };
      const PROBE = join(DEMO_REPO, 'grant-probe.txt');
      const writeStep = {
        calls: [{ tool: 'write_file', args: { path: 'grant-probe.txt', content: 'GRANTED' } }],
      };
      const OPTIONS = 'message,conversation,keep';

      // 1. Import the source. The launch card counts demo-skill and the two
      //    case-56 fixtures.
      if (!(await field.waitSkillsCard(30000))) {
        throw new Error(`CARD: no consent card after launch\n${(await field.logText()).slice(-1200)}`);
      }
      const launch = await field.skillsCard();
      const wantBody = '~/.claude/skills holds 3 skills. Import a copy into ~/.plato/skills?';
      if (launch === null || launch.body !== wantBody) {
        throw new Error(`CARD: body is "${launch?.body}", not "${wantBody}"`);
      }
      await field.answerSkillsCard('import');
      if (!(await waitForLog('Imported 3 skills from ~/.claude/skills.')).includes('Imported 3 skills')) {
        throw new Error('IMPORT: the import line did not appear');
      }
      await field.shot('case-56-card');
      await field.setMode('edit');

      // 2. Dismiss (the ×): the card is answered, the skill still runs, and the
      //    write draws its own card because a dismissal grants nothing.
      rmSync(PROBE, { force: true });
      field.cardsSeen = [];
      await setScript([writeStep, { text: 'GRANTED' }]);
      let before = new Set(field.transcripts());
      await field.send('/grant-skill ');
      if (!(await field.waitSkillsGrant(20000))) {
        throw new Error(`GRANT: no card for the typed skill\n${(await field.logText()).slice(-1200)}`);
      }
      const first = await field.skillsGrant();
      if (first === null) throw new Error('GRANT: the card disappeared before it could be read');
      if (first.skill !== 'grant-skill') throw new Error(`GRANT: data-skill is "${first.skill}"`);
      if (first.values.join(',') !== OPTIONS) {
        throw new Error(`GRANT: the click targets are ${first.values.join(',')}, not ${OPTIONS}`);
      }
      if (!flat(first.text).includes(flat(grantCardBody('grant-skill', ['Write'])))) {
        throw new Error(`GRANT: the card does not carry core's body\n${first.text}`);
      }
      await field.shot('case-56-grant-card');
      await field.answerSkillsGrant('dismiss');
      if ((await field.skillsGrant()) !== null) throw new Error('DISMISS: the card is still live');
      await field.waitRunEnd(before, { tag: 'case 56 dismiss', timeoutMs: 60000, plan: ['deny'] });
      if (existsSync(PROBE)) throw new Error('DISMISS: the write ran — a dismissal granted it');
      if (!field.cardsSeen.some((c) => c.tag === 'case 56 dismiss' && c.tool === 'write_file')) {
        throw new Error('DISMISS: the write did not draw its own approval card');
      }
      await field.shot('case-56-dismissed');

      // 3. The dismissal is not a conversation refusal: the same chat asks
      //    again. "Allow this time" then runs the write with NO card.
      rmSync(PROBE, { force: true });
      field.cardsSeen = [];
      await setScript([writeStep, { text: 'GRANTED' }]);
      before = new Set(field.transcripts());
      await field.send('/grant-skill ');
      if (!(await field.waitSkillsGrant(20000))) {
        throw new Error('MESSAGE: no card after a dismissal — it was treated as a refusal');
      }
      await field.answerSkillsGrant('message');
      const msgLine = allowedForMessageLine(['Write']);
      if (!(await waitForLog(msgLine)).includes(msgLine)) {
        throw new Error(`MESSAGE: the line "${msgLine}" did not appear`);
      }
      await field.waitRunEnd(before, { tag: 'case 56 message', timeoutMs: 60000 });
      if (!existsSync(PROBE)) throw new Error('MESSAGE: the granted write did not run');
      if (field.cardsSeen.some((c) => c.tag === 'case 56 message')) {
        throw new Error('MESSAGE: a tool card appeared under a message grant');
      }
      await field.shot('case-56-message');

      // 4. "Allow for this session" does the same for this run.
      rmSync(PROBE, { force: true });
      field.cardsSeen = [];
      await setScript([writeStep, { text: 'GRANTED' }]);
      before = new Set(field.transcripts());
      await field.send('/grant-skill ');
      if (!(await field.waitSkillsGrant(20000))) {
        throw new Error('SESSION: no card for the second typed load');
      }
      await field.answerSkillsGrant('conversation');
      const convLine = allowedForConversationLine(['Write']);
      if (!(await waitForLog(convLine)).includes(convLine)) {
        throw new Error(`SESSION: the line "${convLine}" did not appear`);
      }
      await field.waitRunEnd(before, { tag: 'case 56 session', timeoutMs: 60000 });
      if (!existsSync(PROBE)) throw new Error('SESSION: the granted write did not run');
      if (field.cardsSeen.some((c) => c.tag === 'case 56 session')) {
        throw new Error('SESSION: a tool card appeared under a session grant');
      }

      // 5. The session grant stands for the NEXT run in the same chat: no card.
      rmSync(PROBE, { force: true });
      field.cardsSeen = [];
      await setScript([writeStep, { text: 'GRANTED' }]);
      before = new Set(field.transcripts());
      await field.send('/grant-skill ');
      if (await field.waitSkillsGrant(4000)) {
        throw new Error('NEXT RUN: the card was offered again after a session grant');
      }
      await field.waitRunEnd(before, { tag: 'case 56 next run', timeoutMs: 60000 });
      if (field.grantSeen) throw new Error('NEXT RUN: a grant card was answered');
      if (!existsSync(PROBE)) throw new Error('NEXT RUN: the granted write did not run');
      if (field.cardsSeen.some((c) => c.tag === 'case 56 next run')) {
        throw new Error('NEXT RUN: a tool card appeared');
      }
      await field.shot('case-56-next-run');

      // 6. A whole-shell grant carries the caution; "Ask every time" is an
      //    explicit refusal and IS remembered for the conversation.
      await field.newChat();
      await field.setMode('edit');
      field.cardsSeen = [];
      before = new Set(field.transcripts());
      await setScript([{ text: 'CHECKED' }]);
      await field.send('/whole-shell-skill ');
      if (!(await field.waitSkillsGrant(20000))) {
        throw new Error('WHOLE: no card for the whole-shell skill');
      }
      const whole = await field.skillsGrant();
      if (whole === null) throw new Error('WHOLE: the card disappeared');
      if (whole.skill !== 'whole-shell-skill') throw new Error(`WHOLE: data-skill is "${whole.skill}"`);
      if (whole.values.join(',') !== OPTIONS) {
        throw new Error(`WHOLE: the click targets are ${whole.values.join(',')}`);
      }
      if (!flat(whole.text).includes(flat(grantCardBody('whole-shell-skill', ['Bash(*)'])))) {
        throw new Error(`WHOLE: the card does not carry core's body\n${whole.text}`);
      }
      if (!flat(whole.text).includes(flat(EVERY_SHELL_WARNING))) {
        throw new Error(`WHOLE: the caution "${EVERY_SHELL_WARNING}" is not on the card\n${whole.text}`);
      }
      await field.shot('case-56-whole-shell');
      await field.answerSkillsGrant('keep');
      if (!(await waitForLog(GRANT_KEEP_ASKING)).includes(GRANT_KEEP_ASKING)) {
        throw new Error(`KEEP: the line "${GRANT_KEEP_ASKING}" did not appear`);
      }
      await field.waitRunEnd(before, { tag: 'case 56 keep', timeoutMs: 60000 });

      // The explicit refusal is remembered: the next run draws no card.
      field.cardsSeen = [];
      before = new Set(field.transcripts());
      await setScript([{ text: 'CHECKED' }]);
      await field.send('/whole-shell-skill ');
      if (await field.waitSkillsGrant(4000)) {
        throw new Error('KEEP: the card was offered again after "Ask every time"');
      }
      await field.waitRunEnd(before, { tag: 'case 56 keep remembered', timeoutMs: 60000 });
      if (field.grantSeen) throw new Error('KEEP: a grant card was answered');
      await field.shot('case-56-keep');

      // 7. The model-loaded path: the card is drawn INSIDE the run and
      //    `waitRunEnd` answers it from `grantAnswers`.
      await field.newChat();
      await field.setMode('edit');
      rmSync(PROBE, { force: true });
      field.cardsSeen = [];
      await setScript([
        { calls: [{ tool: 'skill', args: { name: 'grant-skill' } }] },
        writeStep,
        { text: 'GRANTED' },
      ]);
      before = new Set(field.transcripts());
      await field.send('Load the skill named grant-skill with the skill tool, then follow it.');
      await field.waitRunEnd(before, {
        tag: 'case 56 model load',
        timeoutMs: 120000,
        grantAnswers: ['message'],
      });
      if (!field.grantSeen) throw new Error('MODEL: no grant card was answered during the run');
      const modelAsk = field.grantRequests.find((r) => r.tag === 'case 56 model load');
      if (modelAsk?.answer !== 'message' || modelAsk.requested !== true) {
        throw new Error(`MODEL: the card answer is ${JSON.stringify(modelAsk)}`);
      }
      if (!existsSync(PROBE)) throw new Error('MODEL: the granted write did not run');
      if (field.cardsSeen.some((c) => c.tag === 'case 56 model load')) {
        throw new Error('MODEL: a tool card appeared under the run grant');
      }
      await field.shot('case-56-model-load');

      MANIFEST.push({
        case: 56,
        run: 1,
        mode: 'edit',
        orchestration: 'solo',
        title: 'allowed-tools: one card, two scopes, and keep/dismiss differ',
        transcript: field.lastTranscript,
        transcriptOk: true,
        screenFailures: [],
      });
      console.log(
        '  case 56: grant card, dismiss≠keep, message/session scopes, session lifetime, whole-shell caution, model load — all as specified',
      );
    });
  }


  /**
   * Case 57 (Box 3): the consent card at load, "Allow this time", and a
   * `PreToolUse` hook that blocks one call while the run continues. The
   * matching call never draws an approval card, the non-matching one does, and
   * the record carries a `hook-event` with no command text anywhere.
   */
  if (only.includes(57)) {
    it('case 57 — hook consent: Allow this time, the guard blocks one call', async () => {
      if (process.env['PLATO_FIELD_USER_HOME'] === undefined) {
        throw new Error('HARNESS: case 57 needs a skills run — FIELD_CASES=57 node scripts/field/run-field.mjs');
      }
      await ensureSkillsImported();
      await field.setMode('edit');
      // `touch`, not `echo`: a read-only command never asks, so it could not
      // show that the blocked call drew no card while the other one did.
      const BLOCKED_FILE = join(DEMO_REPO, 'blocked-command.txt');
      const ALLOWED_FILE = join(DEMO_REPO, 'allowed-ok.txt');
      rmSync(BLOCKED_FILE, { force: true });
      rmSync(ALLOWED_FILE, { force: true });
      field.cardsSeen = [];
      await setScript([
        { calls: [{ tool: 'shell', args: { command: 'touch blocked-command.txt' } }] },
        { calls: [{ tool: 'shell', args: { command: 'touch allowed-ok.txt' } }] },
        { text: 'DONE' },
      ]);
      const logMark = (await stubLog()).log.length;
      const before = new Set(field.transcripts());
      await field.send('/hook-guard ');
      if (!(await field.waitSkillsHooks(20000))) {
        throw new Error(`HOOKS: no consent card for the typed skill\n${(await field.logText()).slice(-1200)}`);
      }
      const card = await field.skillsHooks();
      if (card === null) throw new Error('HOOKS: the card disappeared before it could be read');
      if (card.skill !== 'hook-guard') throw new Error(`HOOKS: data-skill is "${card.skill}"`);
      if (card.values.join(',') !== 'run,session,decline') {
        throw new Error(`HOOKS: the click targets are ${card.values.join(',')}`);
      }
      if (!card.text.replace(/\s+/g, ' ').includes(hookCardBody('hook-guard').replace(/\s+/g, ' '))) {
        throw new Error(`HOOKS: the card does not carry core's body\n${card.text}`);
      }
      if (card.lines.length !== 1) throw new Error(`HOOKS: ${card.lines.length} hook lines, not 1`);
      if (!card.lines[0].startsWith(`${HOOK_MOMENTS.PreToolUse} · sh "`)) {
        throw new Error(`HOOKS: the line is "${card.lines[0]}"`);
      }
      if (!card.lines[0].endsWith('/guard.sh"')) throw new Error(`HOOKS: the line does not name the script`);
      if (card.cautionLead !== HOOK_CAUTION_LEAD) throw new Error(`HOOKS: caution lead is "${card.cautionLead}"`);
      if (!card.caution.includes(HOOK_CAUTION_BODY)) throw new Error(`HOOKS: caution body is "${card.caution}"`);
      if (card.foot !== HOOK_CARD_FOOT) throw new Error(`HOOKS: foot is "${card.foot}"`);
      await field.shot('case-57-card');
      await field.answerSkillsHooks('run');
      if (!(await waitForLog(HOOKS_ALLOWED_RUN_LINE)).includes(HOOKS_ALLOWED_RUN_LINE)) {
        throw new Error(`HOOKS: the line "${HOOKS_ALLOWED_RUN_LINE}" did not appear`);
      }

      const events = await field.waitRunEnd(before, {
        tag: 'case 57',
        timeoutMs: 90000,
        plan: ['allow'],
      });
      // Only the non-matching call asked: the block happens before the card.
      const cards = field.cardsSeen.filter((c) => c.tag === 'case 57');
      if (cards.length !== 1 || cards[0].tool !== 'shell') {
        throw new Error(`BLOCK: ${cards.length} approval card(s) — the blocked call asked too`);
      }
      // The guard matches `Bash`, so it runs for BOTH calls — one blocks, one
      // passes; that is the hook doing its job, not two hooks.
      const hooks = events.filter((e) => e.type === 'hook-event');
      if (hooks.length !== 2) throw new Error(`BLOCK: ${hooks.length} hook-event(s), not 2`);
      if (hooks.filter((h) => h.outcome === 'blocked').length !== 1) {
        throw new Error(`BLOCK: the record says ${JSON.stringify(hooks)}`);
      }
      if (hooks.filter((h) => h.outcome === 'ran').length !== 1) {
        throw new Error(`BLOCK: the record says ${JSON.stringify(hooks)}`);
      }
      if (hooks.some((h) => h.event !== 'PreToolUse' || h.tool !== 'Bash')) {
        throw new Error(`BLOCK: an event names ${JSON.stringify(hooks)}`);
      }
      const raw = readFileSync(field.lastTranscript, 'utf8');
      for (const needle of ['blocked-command', 'allowed-ok', 'guard.sh', 'blocked by guard']) {
        if (raw.includes(needle)) throw new Error(`RECORD: the JSONL carries "${needle}"`);
      }
      // The model saw the block sentence; the blocked write never happened and
      // the allowed one did.
      const results = (await stubLog()).log
        .slice(logMark)
        .flatMap((r) => r.toolResults || [])
        .map((t) => String(t.head));
      if (!results.some((h) => h.includes('The skill "hook-guard" stopped this call: blocked by guard'))) {
        throw new Error('BLOCK: the model never saw the block sentence');
      }
      if (existsSync(BLOCKED_FILE)) throw new Error('BLOCK: the blocked command ran');
      if (!existsSync(ALLOWED_FILE)) throw new Error('BLOCK: the non-matching command did not run');
      rmSync(ALLOWED_FILE, { force: true });
      await field.shot('case-57-blocked');

      MANIFEST.push({
        case: 57,
        run: 1,
        mode: 'edit',
        orchestration: 'solo',
        title: 'A PreToolUse hook blocks one call after consent; the run continues',
        transcript: field.lastTranscript,
        transcriptOk: true,
        screenFailures: [],
      });
      console.log('  case 57: consent card, Allow this time, one blocked call with no approval card, one run — as specified');
    });
  }

  /**
   * Case 58 (Box 3): "Allow for this session" arms a later run without a card,
   * and hooks are run-bound — a run that never loads the skill runs none.
   */
  if (only.includes(58)) {
    it('case 58 — session consent, run-bound re-arm, no card', async () => {
      const PROBE = join(DEMO_REPO, 'hook-ran.txt');
      await ensureSkillsImported();
      // A fresh conversation, so an earlier case's consent cannot leak in.
      await field.newChat();
      await field.setMode('edit');
      const shellRun = (command) => [
        { calls: [{ tool: 'shell', args: { command } }] },
        { text: 'DONE' },
      ];

      // Run 1: allow for the session; the Post hook writes its marker.
      rmSync(PROBE, { force: true });
      await setScript(shellRun('echo one'));
      let before = new Set(field.transcripts());
      await field.send('/hook-post ');
      if (!(await field.waitSkillsHooks(20000))) throw new Error('SESSION: no consent card');
      const card = await field.skillsHooks();
      if (card === null || card.values.join(',') !== 'run,session,decline') {
        throw new Error(`SESSION: the click targets are ${card?.values.join(',')}`);
      }
      await field.shot('case-58-card');
      await field.answerSkillsHooks('session');
      if (!(await waitForLog(HOOKS_ALLOWED_SESSION_LINE)).includes(HOOKS_ALLOWED_SESSION_LINE)) {
        throw new Error(`SESSION: the line "${HOOKS_ALLOWED_SESSION_LINE}" did not appear`);
      }
      await field.waitRunEnd(before, { tag: 'case 58 session', timeoutMs: 90000, plan: ['allow'] });
      if (!existsSync(PROBE)) throw new Error('SESSION: the hook did not run in the first run');

      // Run 2, same chat: the skill loads again and draws NO card; the hook runs.
      rmSync(PROBE, { force: true });
      await setScript(shellRun('echo two'));
      before = new Set(field.transcripts());
      await field.send('/hook-post ');
      if (await field.waitSkillsHooks(5000)) throw new Error('SESSION: the card was offered again');
      await field.waitRunEnd(before, { tag: 'case 58 rearm', timeoutMs: 90000, plan: ['allow'] });
      if (!existsSync(PROBE)) throw new Error('REARM: the hook did not run in the second run');
      await field.shot('case-58-rearm');

      // Run 3, same chat: the skill is NOT loaded, so nothing is armed.
      rmSync(PROBE, { force: true });
      await setScript(shellRun('echo three'));
      before = new Set(field.transcripts());
      await field.send('Run one shell command: echo three');
      await field.waitRunEnd(before, { tag: 'case 58 unbound', timeoutMs: 90000, plan: ['allow'] });
      if (existsSync(PROBE)) throw new Error('UNBOUND: the hook ran in a run that never loaded the skill');
      await field.shot('case-58-unbound');

      MANIFEST.push({
        case: 58,
        run: 1,
        mode: 'edit',
        orchestration: 'solo',
        title: 'Session consent arms later loads; hooks end with the run that loaded the skill',
        transcript: field.lastTranscript,
        transcriptOk: true,
        screenFailures: [],
      });
      console.log('  case 58: session consent, no second card, hook runs run-bound — as specified');
    });
  }

  /**
   * Case 59 (Box 3): "Do not run them" prints one line, the call runs, the
   * model is told, and a later load shows the remembered decline with no card.
   */
  if (only.includes(59)) {
    it('case 59 — decline: hooks do not run, the call does', async () => {
      await ensureSkillsImported();
      // A fresh conversation, so an earlier case's consent cannot leak in.
      await field.newChat();
      await field.setMode('edit');
      await setScript([
        { calls: [{ tool: 'shell', args: { command: 'echo declined-ok' } }] },
        { text: 'DONE' },
      ]);
      const logMark = (await stubLog()).log.length;
      let before = new Set(field.transcripts());
      await field.send('/hook-guard ');
      if (!(await field.waitSkillsHooks(20000))) throw new Error('DECLINE: no consent card');
      await field.shot('case-59-card');
      await field.answerSkillsHooks('decline');
      if (!(await waitForLog(HOOKS_DECLINED_LINE)).includes(HOOKS_DECLINED_LINE)) {
        throw new Error(`DECLINE: the line "${HOOKS_DECLINED_LINE}" did not appear`);
      }
      const events = await field.waitRunEnd(before, {
        tag: 'case 59 decline',
        timeoutMs: 90000,
        plan: ['allow'],
      });
      if (events.some((e) => e.type === 'hook-event')) throw new Error('DECLINE: a hook ran');
      if (!events.some((e) => e.type === 'tool-event' && e.tool === 'shell' && e.phase === 'done' && e.ok === true)) {
        throw new Error('DECLINE: the call did not run');
      }
      // The model was told, in its opening turn, that the hooks are off.
      const firstRequest = (await stubLog()).log
        .slice(logMark)
        .find((r) => (r.toolsOffered ?? 0) > 0 && (r.userTexts ?? []).length > 0);
      const opening = (firstRequest?.userTexts ?? []).join('\n');
      if (!opening.includes(hooksModelNote('hook-guard'))) {
        throw new Error(`DECLINE: the model was not told\n${opening}`);
      }
      await field.shot('case-59-declined');

      // A later load in the same chat: no card, core's remembered line.
      await setScript([{ text: 'DONE' }]);
      before = new Set(field.transcripts());
      await field.send('/hook-guard ');
      if (await field.waitSkillsHooks(5000)) throw new Error('REMEMBERED: the card was offered again');
      if (!(await waitForLog(hooksNotRunningLine('hook-guard'))).includes(hooksNotRunningLine('hook-guard'))) {
        throw new Error('REMEMBERED: core\'s line did not appear');
      }
      await field.waitRunEnd(before, { tag: 'case 59 remembered', timeoutMs: 60000 });
      await field.shot('case-59-remembered');

      MANIFEST.push({
        case: 59,
        run: 1,
        mode: 'edit',
        orchestration: 'solo',
        title: 'A declined hook set never runs; the call does, and the decline is remembered',
        transcript: field.lastTranscript,
        transcriptOk: true,
        screenFailures: [],
      });
      console.log('  case 59: decline line, call ran, model told, remembered — as specified');
    });
  }

  /**
   * Case 60 (Box 3): "Stop running them" on /skills drops the consent, so the
   * next load draws the card again. (The in-run half — armed hooks disappear at
   * once — is a core unit guarantee; the window proves the stored consent.)
   */
  if (only.includes(60)) {
    it('case 60 — revoke from /skills brings the card back', async () => {
      const PROBE = join(DEMO_REPO, 'hook-ran.txt');
      await ensureSkillsImported();
      // A fresh conversation, so an earlier case's consent cannot leak in.
      await field.newChat();
      await field.setMode('edit');
      rmSync(PROBE, { force: true });
      await setScript([
        { calls: [{ tool: 'shell', args: { command: 'echo one' } }] },
        { text: 'DONE' },
      ]);
      let before = new Set(field.transcripts());
      await field.send('/hook-post ');
      if (!(await field.waitSkillsHooks(20000))) throw new Error('REVOKE: no consent card');
      await field.answerSkillsHooks('session');
      await field.waitRunEnd(before, { tag: 'case 60 session', timeoutMs: 90000, plan: ['allow'] });
      if (!existsSync(PROBE)) throw new Error('REVOKE: the hook did not run before the revoke');

      // The page shows the state and the action; the action is core's label.
      await field.send('/skills');
      if (!(await field.waitSkillsPage(15000))) throw new Error('REVOKE: /skills did not open');
      const page = await field.skillsPageText();
      if (!page.includes(HOOKS_ALLOWED_SESSION_LINE)) {
        throw new Error(`REVOKE: the row does not say "${HOOKS_ALLOWED_SESSION_LINE}"`);
      }
      await field.shot('case-60-page');
      if (!(await field.clickSkillsPageAction(HOOK_STOP_ACTION))) {
        throw new Error(`REVOKE: no "${HOOK_STOP_ACTION}" action on the page`);
      }
      await driver.sleep(800);
      const after = await field.skillsPageText();
      if (after.includes(HOOKS_ALLOWED_SESSION_LINE)) {
        throw new Error('REVOKE: the allowed line is still on the page');
      }
      await closeSkillsPage();
      await field.shot('case-60-revoked');

      // The next load asks again.
      rmSync(PROBE, { force: true });
      await setScript([
        { calls: [{ tool: 'shell', args: { command: 'echo two' } }] },
        { text: 'DONE' },
      ]);
      before = new Set(field.transcripts());
      await field.send('/hook-post ');
      if (!(await field.waitSkillsHooks(20000))) {
        throw new Error('REVOKE: the card did not come back after Stop running them');
      }
      await field.answerSkillsHooks('run');
      await field.waitRunEnd(before, { tag: 'case 60 reload', timeoutMs: 90000, plan: ['allow'] });
      if (!existsSync(PROBE)) throw new Error('REVOKE: the re-allowed hook did not run');
      await field.shot('case-60-recard');

      MANIFEST.push({
        case: 60,
        run: 1,
        mode: 'edit',
        orchestration: 'solo',
        title: 'Stop running them drops the hook consent and the card returns',
        transcript: field.lastTranscript,
        transcriptOk: true,
        screenFailures: [],
      });
      console.log('  case 60: page row, Stop running them, consent dropped, card back — as specified');
    });
  }


  /**
   * Case 61 (Box 3, Windows): `shell: powershell` on a machine without Git
   * Bash. The card names the shell, a command carrying `"` and `$` runs, and
   * the labelled reminder arrives. Windows-only: it is selected on the Win11
   * field box, never in a macOS sweep.
   */
  if (only.includes(61)) {
    it('case 61 — Windows PowerShell hook: card names the shell, context arrives', async () => {
      if (process.platform !== 'win32') {
        throw new Error('HARNESS: case 61 runs on the Win11 field box only');
      }
      await ensureSkillsImported();
      await field.setMode('edit');
      await setScript([
        { calls: [{ tool: 'shell', args: { command: 'echo ps-check' } }] },
        { text: 'DONE' },
      ]);
      const logMark = (await stubLog()).log.length;
      const before = new Set(field.transcripts());
      await field.send('/hook-ps ');
      if (!(await field.waitSkillsHooks(20000))) throw new Error('PS: no consent card');
      const card = await field.skillsHooks();
      if (card === null) throw new Error('PS: the card disappeared');
      if (card.lines.length !== 1) throw new Error(`PS: ${card.lines.length} hook lines`);
      if (!card.lines[0].endsWith(' · PowerShell')) {
        throw new Error(`PS: the line "${card.lines[0]}" does not name PowerShell`);
      }
      await field.shot('case-61-card');
      await field.answerSkillsHooks('run');
      const events = await field.waitRunEnd(before, { tag: 'case 61', timeoutMs: 90000, plan: ['allow'] });
      const hooks = events.filter((e) => e.type === 'hook-event');
      if (hooks.length !== 1 || hooks[0].outcome !== 'ran') {
        throw new Error(`PS: the record says ${JSON.stringify(hooks)}`);
      }
      const results = (await stubLog()).log
        .slice(logMark)
        .flatMap((r) => r.toolResults || [])
        .map((t) => String(t.head));
      if (!results.some((h) => h.includes(hookContextBlock('hook-ps', 'PS-RAN')))) {
        throw new Error(`PS: the labelled reminder did not arrive\n${results.slice(-3).join(' | ')}`);
      }
      await field.shot('case-61-context');

      MANIFEST.push({
        case: 61,
        run: 1,
        mode: 'edit',
        orchestration: 'solo',
        title: 'A PowerShell hook runs on Windows and its context arrives labelled',
        transcript: field.lastTranscript,
        transcriptOk: true,
        screenFailures: [],
      });
      console.log('  case 61: PowerShell line, quoted/$ command ran, labelled context — as specified');
    });
  }

  /**
   * Case 62 (Box 3, Windows): `shell: bash` through Git Bash on a machine with
   * Git for Windows. A bash-only `[[ ]]` test writes the marker.
   */
  if (only.includes(62)) {
    it('case 62 — Windows Git Bash hook: bash-only syntax runs', async () => {
      if (process.platform !== 'win32') {
        throw new Error('HARNESS: case 62 runs on the Win11 field box only');
      }
      const PROBE = join(DEMO_REPO, 'gb-ran.txt');
      await ensureSkillsImported();
      await field.setMode('edit');
      rmSync(PROBE, { force: true });
      await setScript([
        { calls: [{ tool: 'shell', args: { command: 'echo gb-check' } }] },
        { text: 'DONE' },
      ]);
      const before = new Set(field.transcripts());
      await field.send('/hook-gitbash ');
      if (!(await field.waitSkillsHooks(20000))) throw new Error('GB: no consent card');
      const card = await field.skillsHooks();
      if (card === null) throw new Error('GB: the card disappeared');
      if (!card.lines[0]?.endsWith(' · Git Bash')) {
        throw new Error(`GB: the line "${card.lines[0]}" does not name Git Bash`);
      }
      await field.shot('case-62-card');
      await field.answerSkillsHooks('run');
      const events = await field.waitRunEnd(before, { tag: 'case 62', timeoutMs: 90000, plan: ['allow'] });
      const hooks = events.filter((e) => e.type === 'hook-event');
      if (hooks.length !== 1 || hooks[0].outcome !== 'ran') {
        throw new Error(`GB: the record says ${JSON.stringify(hooks)}`);
      }
      if (!existsSync(PROBE)) throw new Error('GB: the bash-only marker was not written');
      await field.shot('case-62-marker');

      MANIFEST.push({
        case: 62,
        run: 1,
        mode: 'edit',
        orchestration: 'solo',
        title: 'A bash hook runs through Git Bash on Windows',
        transcript: field.lastTranscript,
        transcriptOk: true,
        screenFailures: [],
      });
      console.log('  case 62: Git Bash line, [[ ]] marker written — as specified');
    });
  }

  /**
   * Case 63 (Box 3, B-18): the plan -> edit card carries the muted foot that
   * says where the switch lives, and the switch happens once. It needs no
   * skills HOME: the card comes from the model's request_mode.
   */
  if (only.includes(63)) {
    it('case 63 — the plan card foot names how to undo the switch', async () => {
      const FOOT = 'Edit stays on for this chat until you change it back with the mode button.';
      await field.setMode('plan');
      await setScript([
        {
          calls: [
            {
              tool: 'request_mode',
              args: { mode: 'edit', reason: 'Plan mode blocks the change; switch to edit.' },
            },
          ],
        },
        { text: 'DONE' },
      ]);
      const before = new Set(field.transcripts());
      await field.send('Please switch to edit mode so you can make the change.');
      const card = await field.waitModeCard(30000);
      if (card === null) throw new Error('FOOT: no mode card appeared');
      const foot = await field.modeCardFoot();
      if (foot !== FOOT) throw new Error(`FOOT: the card's foot is "${foot}", not "${FOOT}"`);
      await field.shot('case-63-foot');
      await field.answerModeRequest(true);
      await field.waitRunEnd(before, { tag: 'case 63', timeoutMs: 60000 });
      if ((await field.modeLabel()) !== 'edit') throw new Error('FOOT: the picker is not edit');
      const modeCards = await driver.findElements(By.css('.card.mode-card'));
      if (modeCards.length !== 1) {
        throw new Error(`FOOT: ${modeCards.length} mode cards — the switch asked more than once`);
      }
      await field.shot('case-63-switched');

      MANIFEST.push({
        case: 63,
        run: 1,
        mode: 'plan',
        orchestration: 'solo',
        title: 'The plan-to-edit card carries the muted foot naming how to undo the switch',
        transcript: field.lastTranscript,
        transcriptOk: true,
        screenFailures: [],
      });
      console.log('  case 63: plan foot exact, switch once, picker edit — as specified');
    });
  }

  /**
   * D49at: the manifest is written even when a case FAILS — mocha runs `after`
   * either way — so a failing acceptance run still reports which clauses passed
   * and which did not, rather than reporting nothing at all.
   */
  after(() => {
    // D49ax: case 18 creates probe files in the demo repo. Cleared HERE rather
    // than at the end of the case, so a case that fails half way through still
    // leaves the workspace as it found it.
    clearUndoProbes();
    // D49cd: whatever a case seeded goes now, even if that case threw or its
    // assertions failed — `after` runs however the case ended.
    for (const seeded of SEEDED_HOME_FILES) {
      try {
        rmSync(seeded, { force: true });
      } catch {
        /* already gone */
      }
    }
    SEEDED_HOME_FILES.clear();
    restoreHomeMcp();
    sweepSeededHome(PLATO_HOME);
    sweepSeededHome(join(REAL_HOME, '.plato'), { realHome: true });
    mkdirSync(join(import.meta.dirname, '..', '..', 'tmp', 'field'), { recursive: true });
    writeFileSync(
      MANIFEST_PATH,
      JSON.stringify({ at: new Date().toISOString(), runs: MANIFEST }, null, 2),
    );
    console.log(`\nmanifest: ${MANIFEST.length} run(s) → ${MANIFEST_PATH}`);
    // The proof the founder's settings were not touched: the real home's MCP
    // config is byte-identical to how this suite found it.
    const after = existsSync(REAL_HOME_MCP) ? readFileSync(REAL_HOME_MCP) : null;
    assert.deepEqual(
      after,
      REAL_HOME_MCP_BEFORE,
      'the real ~/.plato/mcp.json must be untouched by a field run',
    );
    console.log('  real ~/.plato/mcp.json: untouched');
  });
});

function chk(v) {
  return v.ok ? 'PASS' : 'FAIL';
}
