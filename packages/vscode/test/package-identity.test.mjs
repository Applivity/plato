/**
 * The extension's public identity (2026-12-11).
 *
 * The display name is "Plato by Applivity" (2026-12-15). VS Marketplace display
 * names are globally unique, and another publisher's extension
 * iabacus-publisher.plato-code already holds "Plato", so the bare name cannot
 * be uploaded. VS Code's own dialogs name the extension by this field (the
 * Copilot consent prompt does), so it must not drift silently. The version is
 * pinned to the host's EDITOR_VERSION in the same way: the build and the UI
 * must report one number.
 */
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = dirname(fileURLToPath(import.meta.url));
const pkg = JSON.parse(readFileSync(join(HERE, '..', 'package.json'), 'utf8'));
const skills = readFileSync(join(HERE, '..', 'src', 'skills.ts'), 'utf8');

assert.equal(
  pkg.displayName,
  'Plato by Applivity',
  'the display name matches the Marketplace listing',
);
assert.equal(pkg.publisher, 'applivity', 'the publisher is the identity on Open VSX');
assert.equal(pkg.name, 'plato', 'the extension name is unchanged');
const version = /export const EDITOR_VERSION = '([^']+)'/.exec(skills);
assert.ok(version !== null, 'EDITOR_VERSION is declared in the host');
assert.equal(
  pkg.version,
  version[1],
  'package.json and the version the host reports are the same',
);
console.log('package identity: 5 checks passed');
