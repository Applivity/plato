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
const SHORT_SUMMARY = 'Plato keeps a short note and a small preview of what it read or ran.';
const SHORT_GOOD_TIP = 'Chats stay small and light; fewer tokens can lower API cost.';
const SHORT_GOOD_SETTING = 'Chats stay small and light. They use fewer tokens, which can lower API cost and leave more room for longer conversations. A good fit for everyday work.';
const SHORT_KEEP_TIP = 'Plato reads the file or runs the command again when it needs more detail. This keeps the chat lean.';
const SHORT_KEEP_SETTING = 'When Plato needs more detail later, it reads the file or runs the command again. This small extra step keeps the chat lean.';
const FULL_SUMMARY = 'Plato keeps everything it read or ran in full.';
const FULL_GOOD_TIP = 'Later messages can reuse exact details without reading or running again. This saves time and gives more precise answers.';
const FULL_GOOD_SETTING = 'Later messages can use exact details without reading or running again. This saves time and can give more precise answers for long or detailed tasks.';
const FULL_KEEP_TIP = 'Chats grow larger and use more tokens, so API cost can be higher. The record stays on this computer, inside this chat, and can include anything a file or command returned.';
const FULL_KEEP_SETTING = 'Chats grow larger and use more tokens, which can raise API cost and leave less room for new messages. The full record stays on this computer, inside this chat, and can include anything a file or command returned. You can compact the chat or switch to short notes at any time.';
const SHORT_DESC = `${SHORT_SUMMARY} Good: ${SHORT_GOOD_SETTING} Keep in mind: ${SHORT_KEEP_SETTING}`;
const FULL_DESC = `${FULL_SUMMARY} Good: ${FULL_GOOD_SETTING} Keep in mind: ${FULL_KEEP_SETTING}`;
const ABOUT_TIP = 'Plato reads files and runs commands to help you. Plato Memory controls how much of that work stays in this chat.\n\nWith Short notes, Plato keeps a short note of each step. With Full results, Plato keeps the exact details for later messages.\n\nThis choice applies to this chat only.';
const SHORT_TIP = `${SHORT_SUMMARY}\n\nGood: ${SHORT_GOOD_TIP}\n\nKeep in mind: ${SHORT_KEEP_TIP}`;
const FULL_TIP = `${FULL_SUMMARY}\n\nGood: ${FULL_GOOD_TIP}\n\nKeep in mind: ${FULL_KEEP_TIP}`;
const FOOTER = 'This choice applies to new chats. You can change this in any chat.';
const CONFIRM = 'Switch this chat to short notes? Plato will delete the full results saved here. New messages will keep short notes only.';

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
  SHORT_SUMMARY,
  SHORT_GOOD_SETTING,
  SHORT_GOOD_TIP,
  SHORT_KEEP_SETTING,
  SHORT_KEEP_TIP,
  FULL_SUMMARY,
  FULL_GOOD_SETTING,
  FULL_GOOD_TIP,
  FULL_KEEP_SETTING,
  FULL_KEEP_TIP,
  FOOTER,
  CONFIRM,
  'Plato Memory: ',
  'Short notes (default)',
  'Full results',
  'About Plato Memory',
  'id="ctxb-mem-info"',
  '>?<',
  'Good: ',
  'Keep in mind: ',
  'Applies after this reply.',
  'Switch to short notes',
  '>Cancel<',
  'set-memory-default',
  'set-memory-mode',
]) {
  assert.ok(page.includes(s), `webview source carries ${JSON.stringify(s)}`);
}
assert.ok(!page.includes('ctxb-mem-short-info') && !page.includes('ctxb-mem-full-info'),
  'the switch options carry no separate info buttons');
// D49io: the reassurance sentence after the question is gone.
assert.equal(page.includes('Your code and changes are not affected.'), false,
  'the confirmation no longer carries the reassurance tail');
for (const tip of [ABOUT_TIP, SHORT_TIP, FULL_TIP]) {
  for (const line of tip.split('\n').filter((x) => x.length > 0)) {
    assert.ok(page.includes(line), `webview source carries the tooltip line ${JSON.stringify(line)}`);
  }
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
