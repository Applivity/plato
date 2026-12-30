/**
 * D49iv: a file link reveals an open copy and never splits beside the chat.
 *
 * The founder clicked a file link for a file already open in a VS Code editor
 * and Plato opened it again in a split beside the chat tab. The host now reads
 * `vscode.window.tabGroups.all`: a file open in any visible group is opened
 * with that group's viewColumn (revealing the existing tab), and a file that
 * is not open goes to a regular editor group — the active one when it is not
 * the chat's, else the first group without the chat, else the chat's own
 * group as a sibling tab — never a split beside the chat.
 *
 * The host runs under the tabs shim: the test seeds the groups and records
 * each `vscode.open` call and its options.
 */
import assert from 'node:assert/strict';
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

import { ROOT, startTabsHost, stub } from './host-harness.mjs';

let checks = 0;
const ok = (cond, why) => {
  assert.ok(cond, why);
  checks += 1;
};

const textTab = (p) => ({ input: { uri: { fsPath: p, scheme: 'file' } } });
const chatTab = { input: { viewType: 'platoChat' } };
const group = (viewColumn, isActive, tabs) => ({ viewColumn, isActive, tabs });

async function click(host, opens, rel) {
  const before = opens.length;
  host.receive({ type: 'open-path', path: rel });
  for (let i = 0; i < 100; i += 1) {
    if (opens.length > before) return opens[opens.length - 1];
    await new Promise((r) => setTimeout(r, 20));
  }
  throw new Error(`no vscode.open call for ${rel}`);
}

let failure = null;
try {
  writeFileSync(join(ROOT, 'notes.txt'), 'a note\n', 'utf8');
  mkdirSync(join(ROOT, 'src'), { recursive: true });
  writeFileSync(join(ROOT, 'src', 'app.ts'), 'export const x = 1;\n', 'utf8');
  writeFileSync(join(ROOT, 'other.txt'), 'another\n', 'utf8');

  const opens = [];
  globalThis.__opens = opens;
  const host = await startTabsHost();

  // 1. The file is already open in a visible group (group 2), the chat is
  //    active in group 1: the existing tab's group is chosen — one editor,
  //    focus moves there.
  globalThis.__tabs = {
    all: [
      group(1, true, [chatTab]),
      group(2, false, [textTab(join(ROOT, 'notes.txt'))]),
    ],
  };
  let call = await click(host, opens, 'notes.txt');
  ok(call[0]?.fsPath === join(ROOT, 'notes.txt'), 'the existing file is opened by its absolute path');
  ok(call[1]?.viewColumn === 2, 'the open copy is revealed in its own group, not the chat group');
  ok(call[1]?.preserveFocus === false, 'the revealed editor takes focus');

  // 2. A file that is not open, chat group active: it lands in the regular
  //    editor group (group 2), not beside the chat.
  globalThis.__tabs = {
    all: [
      group(1, true, [chatTab]),
      group(2, false, [textTab(join(ROOT, 'notes.txt'))]),
    ],
  };
  call = await click(host, opens, 'src/app.ts');
  ok(call[1]?.viewColumn === 2, 'a new file goes to the regular editor group, not the chat group');

  // 3. The active group is a regular editor group: the new file goes there.
  globalThis.__tabs = {
    all: [
      group(1, false, [chatTab]),
      group(2, true, [textTab(join(ROOT, 'notes.txt'))]),
    ],
  };
  call = await click(host, opens, 'src/app.ts');
  ok(call[1]?.viewColumn === 2, 'the active regular group is preferred');

  // 4. Only the chat group exists: the file opens as a tab in that group,
  //    with an explicit column, rather than letting the editor pick a split.
  globalThis.__tabs = { all: [group(1, true, [chatTab])] };
  call = await click(host, opens, 'other.txt');
  ok(call[1]?.viewColumn === 1, 'with no other group the chat group is named explicitly');

  // 5. A file open in the chat's own group (as a sibling tab) is revealed there.
  globalThis.__tabs = {
    all: [group(1, true, [chatTab, textTab(join(ROOT, 'other.txt'))])],
  };
  call = await click(host, opens, 'other.txt');
  ok(call[1]?.viewColumn === 1, 'an open copy in the chat group is revealed there');

  // 6. No tab-group API at all (Visual Studio shim): the plain call is kept.
  globalThis.__tabs = undefined;
  call = await click(host, opens, 'notes.txt');
  ok(call.length === 1 && call[0]?.fsPath === join(ROOT, 'notes.txt'),
    'without tab groups the plain vscode.open call is used');

  await new Promise((r) => setTimeout(r, 300));
} catch (error) {
  failure = error;
} finally {
  stub.kill();
}

if (failure !== null) throw failure;
console.log(`file link focus: ${checks} checks passed`);
