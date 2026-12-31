/**
 * D49ko (founder decision 2026-12-31): Full results is Plato's default memory
 * behaviour and Short notes is hidden from users. Only the UI and the setting
 * went away; the memory engine stays in the code.
 *
 * This pins the absence: the chat popover has no Plato Memory label or
 * controls, the in-page confirmation dialog is gone, the Settings page has no
 * Plato Memory section, the webview never posts set-memory-mode or
 * set-memory-default, the module setting plato.memory.mode is not contributed,
 * and the overflow warning still has its place in the popover.
 */
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = dirname(fileURLToPath(import.meta.url));
const pkg = JSON.parse(readFileSync(join(HERE, '..', 'package.json'), 'utf8'));
const page = readFileSync(join(HERE, '..', 'src', 'webview.ts'), 'utf8');
const host = readFileSync(join(HERE, '..', 'src', 'extension.ts'), 'utf8');

assert.equal(
  pkg.contributes.configuration.properties['plato.memory.mode'],
  undefined,
  'plato.memory.mode is not contributed',
);
assert.equal(
  JSON.stringify(pkg).includes('plato.memory.mode'),
  false,
  'no description text about plato.memory.mode remains',
);

for (const s of [
  'ctxb-memory-label',
  'ctxb-memory-controls',
  'ctxb-mem-info',
  'ctxb-mem-short',
  'ctxb-mem-full',
  'ctxb-mem-pending',
  'Plato Memory: ',
  'About Plato Memory',
  'This chat</span>',
  'Short notes (default)',
  'memory-default-short',
  'memory-default-full',
  'memoryConfirm',
  'memoryConfirmText',
  'Switch to short notes',
  'Applies after this reply.',
  'set-memory-default',
  'set-memory-mode',
  'Plato Memory controls how much of that work stays in this chat.',
  'Choose how much Plato keeps from the files it reads and the commands it runs.',
]) {
  assert.equal(page.includes(s), false, `webview source no longer carries ${JSON.stringify(s)}`);
}
assert.equal(
  /data-sec['"]?,\s*['"]memory['"]|'Plato Memory'/.test(page),
  false,
  'the Settings page has no Plato Memory section',
);
// The overflow warning stays in the popover and still reads the memory payload.
assert.ok(page.includes('id="ctxb-overflow"'), 'the overflow warning stays in the popover');
assert.ok(page.includes('function renderMemoryOverflow()'), 'the overflow warning still renders');
assert.ok(page.includes("case 'memory':"), 'the memory payload is still read for the overflow warning');

// Host: the message handlers and the setting write are gone.
assert.equal(host.includes("m.type === 'set-memory-default'"), false,
  'the host no longer handles set-memory-default');
assert.equal(host.includes("m.type === 'set-memory-mode'"), false,
  'the host no longer handles set-memory-mode');
assert.equal(host.includes("'memory.mode'"), false,
  'the host no longer reads or writes the plato.memory.mode setting');
assert.equal(/tabMemoryModeKey|\.memoryMode`/.test(host), false,
  'the host no longer reads or writes the per-tab memory mode key');

console.log('plato memory webview contract: UI removed, overflow warning kept');
