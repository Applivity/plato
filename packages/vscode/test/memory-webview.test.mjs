/**
 * 2026-12-19: Plato Memory copy and setting contract.
 *
 * The exact user-facing copy is locked; this pins the package setting and the
 * page source so a later edit cannot silently reword it.
 */
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = dirname(fileURLToPath(import.meta.url));
const pkg = JSON.parse(readFileSync(join(HERE, '..', 'package.json'), 'utf8'));
const page = readFileSync(join(HERE, '..', 'src', 'webview.ts'), 'utf8');
const host = readFileSync(join(HERE, '..', 'src', 'extension.ts'), 'utf8');

const HELP = 'Choose how much Plato keeps from the files it reads and the commands it runs.';
const SHORT_DESC = 'Plato keeps a short note and a small part of what it read or ran. Chats stay small. If Plato needs more detail later, it reads the file or runs the command again.';
const FULL_DESC = 'Plato keeps everything it read or ran in full. Later, Plato can use exact details without reading or running again. Chats become larger. This full record stays on this computer, inside this chat, and can include anything a file or command returned.';
const FOOTER = 'This choice applies to new chats. You can change this in any chat.';
const CONFIRM = 'Switch this chat to short notes? Plato will delete the full results saved here. New messages will keep short notes only. Your code and changes are not affected.';

const prop = pkg.contributes.configuration.properties['plato.memory.mode'];
assert.ok(prop, 'plato.memory.mode is contributed');
assert.deepEqual(prop.enum, ['short', 'full']);
assert.equal(prop.default, 'short');
assert.deepEqual(prop.enumDescriptions, [SHORT_DESC, FULL_DESC]);
assert.deepEqual(prop.enumItemLabels, ['Short notes (default)', 'Full results']);
assert.ok(prop.markdownDescription.includes('**Plato Memory**'), 'setting names Plato Memory');
assert.ok(prop.markdownDescription.includes(HELP), 'setting description carries the exact help copy');
assert.ok(prop.markdownDescription.includes(FOOTER), 'setting description carries the exact footer copy');

for (const s of [
  HELP,
  SHORT_DESC,
  FULL_DESC,
  FOOTER,
  CONFIRM,
  'Plato Memory: ',
  'Short notes (default)',
  'Full results',
  'Applies after this reply.',
  'Switch to short notes',
  '>Cancel<',
  'set-memory-default',
  'set-memory-mode',
]) {
  assert.ok(page.includes(s), `webview source carries ${JSON.stringify(s)}`);
}
for (const s of [
  'Short notes from your next message on. Saved full results were deleted.',
  'Short notes from your next message on.',
  'Full results from your next message on. Earlier messages stay short notes.',
  'Full results from your next message on.',
]) {
  assert.ok(host.includes(s), `host source carries ${JSON.stringify(s)}`);
}

console.log('plato memory webview contract: checks passed');
