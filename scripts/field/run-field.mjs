/**
 * Field-test launcher — the one command that runs the ten tests.
 *
 * What it does, in order, and why:
 *
 *   1. **Strips the editor's environment.** If this is started from inside
 *      VS Code, the child environment carries `ELECTRON_RUN_AS_NODE=1`, which
 *      makes any Electron binary boot as plain Node — the VS Code under test
 *      then dies instantly and ChromeDriver reports it as "Chrome instance
 *      exited". That single variable cost an hour; it is deleted here.
 *   2. **Protects the demo repo.** Tests 4, 5 and 9 write files by design. The
 *      launcher refuses to run if those files already carry uncommitted edits
 *      (they would be the founder's work, not the harness's), then puts the repo
 *      on a dated branch. It never commits and never pushes — the diff is left
 *      standing for a human to read.
 *      **Read the trap in scripts/field/README.md before running on a
 *      `plato-field-test-*` branch:** on that branch the two target files are
 *      RESET without being asked, so any hand edit to them is destroyed. The
 *      founder's trial work lives on that branch today.
 *   3. **Builds and packages fresh.** A stale VSIX would test old behaviour, so
 *      the bundle is rebuilt and the extension packaged before every run.
 *   4. **Starts the scripted model** and stops it afterwards.
 *
 * Usage:
 *   node scripts/field/run-field.mjs
 *   FIELD_CASES=1,2 node scripts/field/run-field.mjs
 *   PLATO_FIELD_VSIX=packages/vscode/plato-0.31.15.vsix FIELD_CASES=50 \
 *     node scripts/field/run-field.mjs     # RED-FIRST: an ALREADY PACKAGED build
 *
 * PLATO_FIELD_VSIX skips step 3 (compile, bundle, package) and installs exactly
 * that file. It exists for falsification: run a new case against the previous
 * build and watch it fail for its own reason, then run it green against the
 * fresh build. Without the override a stale build cannot be tested at all.
 */
import { spawn, spawnSync } from 'node:child_process';
import { chmodSync, existsSync, mkdirSync, readdirSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';

/**
 * Files the harness itself writes into the demo repo. Removed after every run,
 * whether it passed or not — an untracked leftover does not appear in a diff, so
 * nothing else would ever notice it.
 */
const SCRATCH_FILES = [
  'probe-diagnostics.ts',
  '.env.plato-probe',
  // D49bc: case 22's unmaskable JSON blob, and case 23's environment file.
  'secrets.plato-probe',
  '.env',
  // D49ca: cases 34 and 35 write this to prove a write was admitted or refused.
  'mode-switch-probe.txt',
  // D49cb: the real-model mode cases write this one.
  'mode-request-probe.txt',
  // Tabs: case 37 writes one probe per chat tab.
  'tab-a-probe.txt',
  'tab-b-probe.txt',
  // Case 55 (phase 2): the typed skills' shell commands write these.
  'shell-probe.txt',
  'shell-probe-one.txt',
  'shell-probe-two.txt',
  // Case 56 (Box 2): the granted write tool writes this.
  'grant-probe.txt',
  // Case 58/60/61/62 (Box 3): the hooks' own markers.
  'hook-ran.txt',
  'gb-ran.txt',
  // Case 57: the blocked command must not run; the allowed one writes this.
  'blocked-command.txt',
  'allowed-ok.txt',
];

import {
  DATE_HELPER,
  DEMO_REPO,
  HOOK_FIXTURES,
  HOOK_WINDOWS_FIXTURES,
  VIEW_MODEL,
} from './cases.mjs';
import { runsDirFor } from './verdict.mjs';

// 1 — the editor's environment must not leak into the editor under test.
for (const key of Object.keys(process.env)) {
  if (key === 'ELECTRON_RUN_AS_NODE' || key.startsWith('VSCODE_')) delete process.env[key];
}

const ROOT = resolve(import.meta.dirname, '..', '..');
const STORAGE = resolve(ROOT, 'tmp', 'field', 'storage');
/** The founder's real home, captured before a skills run may replace HOME. */
const REAL_HOME = process.env['HOME'] ?? '';

// Everything below runs from the repo root, regardless of where the founder
// started us. Two reasons, both learned the hard way: the test library resolves
// paths against the working directory (started from $HOME it looked for
// `~/package.json` and died inside installVsix), and a startup EPERM on an
// unreadable cwd kills Node before a single line of this file runs. Our own
// paths are all derived from import.meta.dirname, so this is the only place the
// cwd matters — and it is now pinned.
process.chdir(ROOT);
// D49cd: the run gets its OWN Plato home, so nothing a case seeds can land in
// the founder's `~/.plato`. The extension honours this (the same variable the
// CLI already reads); the test file seeds and cleans the same directory. A
// crash now leaves debris in `tmp/`, never in the user's settings.
if (process.env['PLATO_HOME'] === undefined || process.env['PLATO_HOME'].length === 0) {
  const fieldHome = resolve(ROOT, 'tmp', 'field', 'home', '.plato');
  mkdirSync(fieldHome, { recursive: true });
  process.env['PLATO_HOME'] = fieldHome;
}

// D49 skills (2026-12-02): cases 52 and 53 read the HOME source folders
// (`~/.claude/skills`, S-D1), which core resolves from the user's home. To prove
// the consent flow without touching the founder's own `~/.claude`, a skills run
// gets its own HOME and a seeded demo skill BEFORE the editor starts. The
// ledger lives inside that home too (`PLATO_HOME` defaults to
// `tmp/field/home/.plato`), so a case can edit `lastVersion` between reloads.
// Both cases observe the question at launch, so a previous case's `newChat()`
// would remove the card they look for. Case 52 runs first and consumes the
// launch offer; case 53 resets the ledger and the copies, then reloads for a
// fresh question. Running either alone works the same way.
const CASE_NUMBERS = (process.env['FIELD_CASES'] ?? '')
  .split(',')
  .map((s) => Number(s.trim()))
  .filter((n) => n > 0);
const SKILLS_RUN =
  CASE_NUMBERS.includes(52) ||
  CASE_NUMBERS.includes(53) ||
  CASE_NUMBERS.includes(55) ||
  CASE_NUMBERS.includes(56) ||
  [57, 58, 59, 60, 61, 62].some((n) => CASE_NUMBERS.includes(n));
if (SKILLS_RUN) {
  const userHome = resolve(ROOT, 'tmp', 'field', 'home');
  rmSync(userHome, { recursive: true, force: true });
  mkdirSync(userHome, { recursive: true });
  mkdirSync(process.env['PLATO_HOME'], { recursive: true });
  const source = join(userHome, '.claude', 'skills', 'demo-skill');
  mkdirSync(source, { recursive: true });
  // No argument placeholder and no trailing newline: the body is exactly one
  // line, so the S-B4.4 append produces the spec's `\n\nARGUMENTS:` with one
  // blank line above it (case 52 asserts the exact task text).
  writeFileSync(
    join(source, 'SKILL.md'),
    '---\nname: demo-skill\ndescription: A demo skill for the field test.\n---\nSay hello to the person in one sentence.',
  );
  // Case 55 (phase 2, D49gd): the shell and disallowed-tools fixtures. They are
  // seeded only when 55 is selected, so cases 52 and 53 keep their one-skill
  // world; 55 runs alone like them (the launch-time card is its first check).
  if (CASE_NUMBERS.includes(55)) {
    const seed = (name, text) => {
      const dir = join(userHome, '.claude', 'skills', name);
      mkdirSync(dir, { recursive: true });
      writeFileSync(join(dir, 'SKILL.md'), text);
    };
    seed(
      'read-only-skill',
      '---\nname: read-only-skill\ndescription: Prints the workspace path.\n---\n' +
        'Run this now:\n!`pwd`\nThen reply with the word READY.',
    );
    seed(
      'write-skill',
      '---\nname: write-skill\ndescription: Writes a probe file.\n---\n' +
        'Run this now:\n!`echo hello > shell-probe.txt`\nThen reply with the word WRITTEN.',
    );
    seed(
      'two-command-skill',
      '---\nname: two-command-skill\ndescription: Writes two probe files.\n---\n' +
        'Run both:\n!`echo one > shell-probe-one.txt`\n!`echo two > shell-probe-two.txt`',
    );
    seed(
      'failing-skill',
      '---\nname: failing-skill\ndescription: A command that fails.\n---\n' +
        'Run this:\n!`exit 3`',
    );
    seed(
      'disallowed-skill',
      '---\nname: disallowed-skill\ndescription: Disallows the network tool.\n' +
        'disallowed-tools: web_fetch\n---\nWhen asked, call web_fetch on https://example.com, then reply.',
    );
  }
  // Case 56 (Box 2): a bare write grant (the card, the two scopes, and the
  // dismissed-versus-refused difference) and a whole-shell grant (the caution).
  if (CASE_NUMBERS.includes(56)) {
    const seed = (name, text) => {
      const dir = join(userHome, '.claude', 'skills', name);
      mkdirSync(dir, { recursive: true });
      writeFileSync(join(dir, 'SKILL.md'), text);
    };
    seed(
      'grant-skill',
      '---\nname: grant-skill\ndescription: Asks to use the write tool without a card.\n' +
        'allowed-tools: Write\n---\nUse the write tool when asked, then reply with the word GRANTED.',
    );
    seed(
      'whole-shell-skill',
      '---\nname: whole-shell-skill\ndescription: Asks to use every shell command.\n' +
        'allowed-tools: Bash(*)\n---\nThe person wants to check your tools. Reply with the word CHECKED.',
    );
  }
  // Case 57–62 (Box 3): the hook fixtures, from cases.mjs. Seed the pair the
  // selected cases use, so 57–60 keep their three-skill world and 61/62 get
  // their own shells without changing it.
  const HOOKS_MAC = [57, 58, 59, 60].some((n) => CASE_NUMBERS.includes(n));
  const HOOKS_WIN = [61, 62].some((n) => CASE_NUMBERS.includes(n));
  if (HOOKS_MAC || HOOKS_WIN) {
    const writeFixtures = (set) => {
      for (const [name, files] of Object.entries(set)) {
        for (const [rel, text] of Object.entries(files)) {
          const dir = join(userHome, '.claude', 'skills', name);
          mkdirSync(dir, { recursive: true });
          const file = join(dir, rel);
          writeFileSync(file, text);
          if (rel.endsWith('.sh')) chmodSync(file, 0o755);
        }
      }
    };
    if (HOOKS_MAC) writeFixtures(HOOK_FIXTURES);
    if (HOOKS_WIN) writeFixtures(HOOK_WINDOWS_FIXTURES);
  }
  process.env['HOME'] = userHome;
  // Windows resolves `os.homedir()` from USERPROFILE, not HOME.
  process.env['USERPROFILE'] = userHome;
  process.env['PLATO_FIELD_USER_HOME'] = userHome;
  process.env['PLATO_FIELD_REAL_HOME'] = REAL_HOME;
  // `say` is declared below; this runs before it, so use the plain logger.
  console.log(
    `\n== skills run: HOME is ${userHome}, seeded with ~/.claude/skills/demo-skill` +
      (CASE_NUMBERS.includes(55) ? ' and the case-55 fixtures' : '') +
      (CASE_NUMBERS.includes(56) ? ' and the case-56 fixtures' : '') +
      ([57, 58, 59, 60, 61, 62].some((n) => CASE_NUMBERS.includes(n))
        ? ' and the case-57..62 hook fixtures'
        : ''),
  );
}
const VSCODE_VERSION = '1.136.0';
const PORT = process.env['PLATO_STUB_PORT'] ?? '4599';

/** The git to use: overridable, because not every field box has git on PATH. */
export const GIT = process.env['PLATO_FIELD_GIT'] ?? 'git';
const sh = (cmd, args, opts = {}) => spawnSync(cmd, args, { encoding: 'utf8', ...opts });
const say = (m) => console.log(`\n== ${m}`);

// 0 — the harness's own dependencies, checked FIRST.
//
// They are deliberately not in the root package.json: a root `pnpm install`
// (what a contributor runs to build Plato) must not download a
// browser-automation stack the product never uses. The cost is one extra
// install, and this is what says so — at the top, before a minute of bundling
// and packaging, and before the demo repo is touched at all. Without it the
// failure is a bare ERR_MODULE_NOT_FOUND from an import forty lines down.
try {
  await import('vscode-extension-tester');
} catch {
  console.error(
    '\nThe harness dependencies are not installed.\n\n' +
      '  cd scripts/field && pnpm install --ignore-workspace\n\n' +
      'They are kept out of the root package.json on purpose — see\n' +
      'scripts/field/README.md ("Dependencies").\n',
  );
  process.exit(2);
}

// 2 — the demo repo: on the harness's own branch, clear its scratch first; on a
// real branch, require the targets to be untouched before creating one.
const TARGETS = [DATE_HELPER, VIEW_MODEL];
const branch = sh(GIT, ['-C', DEMO_REPO, 'branch', '--show-current']).stdout.trim();

if (branch.startsWith('plato-field-test')) {
  say(`on test branch ${branch} — resetting the harness's own scratch edits`);
  const reset = sh(GIT, ['-C', DEMO_REPO, 'checkout', '--', ...TARGETS]);
  if (reset.status !== 0) {
    console.error(reset.stderr || reset.stdout);
    process.exit(2);
  }
} else {
  const dirty = sh(GIT, ['-C', DEMO_REPO, 'status', '--porcelain', '--', ...TARGETS]).stdout.trim();
  if (dirty.length > 0) {
    console.error(`refusing to run: these files have uncommitted edits that are not the harness's:\n${dirty}`);
    process.exit(2);
  }
  if (branch !== 'master' && branch !== 'main') {
    console.error(`refusing to run: the demo repo is on "${branch}", which is neither a test branch nor master`);
    process.exit(2);
  }
  const name = `plato-field-test-${new Date().toISOString().slice(0, 10)}`;
  say(`creating branch ${name} in the demo repo`);
  const made = sh(GIT, ['-C', DEMO_REPO, 'checkout', '-b', name]);
  if (made.status !== 0) {
    console.error(made.stderr || made.stdout);
    process.exit(2);
  }
}

// 3 — fresh bundle and package.
//
// COMPILE FIRST. The bundle resolves `@applivity/plato-core` through that
// package's `main`, which is BUILT output (`dist/src/index.js`) — so a change to
// core's source is invisible to esbuild until `tsc -b` has run. Without this
// step the VSIX is fresh from the shell's point of view and stale in the part
// that matters, which is worse than an obviously old build.
//
// This is not hypothetical. The D49aw falsification — neutering the stuck-run
// guard in `packages/core/src/runtime/loop.ts` — was expected to FAIL case 12
// and passed instead, because the edit had never been compiled. Only a
// falsification that declines to fail gives that away; a normal green run would
// have looked exactly like success.
const PRESET_VSIX = process.env['PLATO_FIELD_VSIX'];
let packaged;
if (PRESET_VSIX !== undefined && PRESET_VSIX.length > 0) {
  // Falsification path: the caller names an already packaged build. Nothing is
  // compiled, bundled or packaged, so the case runs against exactly that file.
  packaged = { path: resolve(ROOT, PRESET_VSIX) };
  if (!existsSync(packaged.path)) {
    console.error(`PLATO_FIELD_VSIX does not exist: ${packaged.path}`);
    process.exit(2);
  }
  say(`using the preset VSIX ${packaged.path} (no build, no package)`);
} else {
  say('compiling core');
  mkdirSync(resolve(ROOT, 'tmp', 'field'), { recursive: true });
  const compiled = sh('pnpm', ['exec', 'tsc', '-b'], { cwd: ROOT, stdio: 'inherit' });
  if (compiled.status !== 0) {
    console.error('tsc failed — the bundle would carry a stale core');
    process.exit(2);
  }
  say('bundling and packaging the extension');
  const bundle = sh('pnpm', ['--filter', 'plato', 'run', 'bundle'], { cwd: ROOT, stdio: 'inherit' });
  if (bundle.status !== 0) {
    console.error('bundle failed');
    process.exit(2);
  }
  const pack = sh('pnpm', ['--filter', 'plato', 'run', 'package'], { cwd: ROOT, stdio: 'inherit' });
  // The package script uses vsce's default name (`plato-<version>.vsix`), so
  // take whichever .vsix it just wrote rather than assuming a version number.
  const VSIX_DIR = resolve(ROOT, 'packages', 'vscode');
  packaged = readdirSync(VSIX_DIR)
    .filter((n) => n.endsWith('.vsix'))
    .map((n) => ({ path: resolve(VSIX_DIR, n), mtime: statSync(resolve(VSIX_DIR, n)).mtimeMs }))
    .sort((a, b) => b.mtime - a.mtime)[0];
  if (pack.status !== 0 || packaged === undefined) {
    console.error('packaging failed');
    process.exit(2);
  }
  say(`packaged ${packaged.path}`);
}

// 4 — the scripted model, in scripted mode only. The real-model pass has no
// stub: the point of that pass is that a real model answers.
const REAL = process.env['PLATO_FIELD_REAL'] === '1';
let stub = null;
if (REAL) {
  say('real-model mode — no scripted model; a real provider answers');
  // Default: the login Keychain entry the CLI uses (service `plato`, account
  // `deepseek`). A file is an explicit opt-in through PLATO_FIELD_KEY_FILE and
  // is never a default — the Desktop demo-creds file must not be read unless it
  // is named here. The key is read inside the test process at run time, typed
  // into Plato's dialog, and never printed, logged or teed.
  const keyFile = process.env['PLATO_FIELD_KEY_FILE'];
  if (keyFile !== undefined && keyFile.length > 0) {
    say(`key will be read from PLATO_FIELD_KEY_FILE (${keyFile}) at run time (never printed)`);
  } else {
    say('key will be read from the login Keychain (service "plato", account "deepseek") at run time (never printed)');
  }
} else {
  say('starting the scripted model');
  stub = spawn('node', [resolve(ROOT, 'scripts', 'field', 'stub-model.mjs')], {
    env: { ...process.env, PLATO_STUB_PORT: PORT },
    stdio: ['ignore', 'pipe', 'inherit'],
  });
  const ready = await new Promise((ok) => {
    const timer = setTimeout(() => ok(false), 10000);
    stub.stdout.on('data', (b) => {
      if (String(b).includes('listening')) {
        clearTimeout(timer);
        ok(true);
      }
    });
  });
  if (!ready) {
    console.error('the scripted model never started');
    stub.kill();
    process.exit(2);
  }
}

say(`plato home for this run: ${process.env['PLATO_HOME']}`);
say(`runs dir: ${runsDirFor(DEMO_REPO)}`);

let code = 1;
try {
  const { ExTester } = await import('vscode-extension-tester');
  const tester = new ExTester(STORAGE);
  await tester.downloadCode(VSCODE_VERSION);
  await tester.downloadChromeDriver(VSCODE_VERSION);
  await tester.installVsix({ vsixFile: packaged.path });
  const spec = REAL ? 'field.real.test.mjs' : 'field.test.mjs';
  const settings = REAL ? 'settings.real.json' : 'settings.json';
  code = await tester.runTests(resolve(ROOT, 'scripts', 'field', spec), {
    vscodeVersion: VSCODE_VERSION,
    resources: [DEMO_REPO],
    settings: resolve(ROOT, 'scripts', 'field', settings),
  });
} finally {
  stub?.kill();
  // D49av: case 11 writes a probe file into the workspace. It must not linger:
  // `git diff --stat` below shows TRACKED changes only, so an untracked leftover
  // is invisible, and the next run would then be writing over its own debris.
  for (const name of SCRATCH_FILES) {
    const p = resolve(DEMO_REPO, name);
    if (existsSync(p)) {
      rmSync(p, { force: true });
      say(`removed the harness's own scratch file ${name}`);
    }
  }
  const diff = sh(GIT, ['-C', DEMO_REPO, 'diff', '--stat']).stdout.trim();
  say('what the harness changed in the demo repo (nothing is committed or pushed)');
  console.log(diff.length > 0 ? diff : '  (no changes)');
}

process.exit(code);
