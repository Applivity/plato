/**
 * D49kr: the done line's observer part.
 *
 * - The observer tokens use the same core fmtTokens unit as the main done
 *   figure ("18.9k tok" / "1.2M tok"), never "18,948 tok".
 * - Singular and plural follow the count, as the CLI's observerSummary does:
 *   "observer 1 check · 0 interventions", "observer 2 checks · 1 intervention",
 *   "observers 8 checks · 6 interventions".
 */
import assert from 'node:assert/strict';
import { readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

import {
  PLATO_HOME,
  ROOT,
  posts,
  setScript,
  settings,
  startHost,
  stub,
  waitPost,
} from './host-harness.mjs';

const HERE = dirname(fileURLToPath(import.meta.url));
const core = await import('../../core/dist/src/index.js');

let checks = 0;
const eq = (a, b, why) => {
  assert.equal(a, b, why);
  checks += 1;
};
const ok = (cond, why) => {
  assert.ok(cond, why);
  checks += 1;
};

// The token unit: core's fmtTokens reads k under a million and M from there.
eq(core.fmtTokens(160), '160 tok', 'small counts stay plain');
eq(core.fmtTokens(18948), '18.9k tok', '18,948 tokens read 18.9k tok');
eq(core.fmtTokens(1200000), '1.2M tok', 'a million and up read with M');

// The compiled host uses fmtTokens for the observer tokens, not a locale
// number, and through one helper for the singular/plural words.
const ext = readFileSync(join(HERE, '..', 'out', 'extension.js'), 'utf8');
const extrasAt = ext.indexOf('obsExtras(observers) {');
const extras = ext.slice(extrasAt, extrasAt + 2000);
ok(/fmtTokens\)?\(tokens\)/.test(extras), 'obsExtras formats observer tokens with fmtTokens');
ok(!extras.includes('toLocaleString'), 'obsExtras no longer locale-formats the token count');
const lineAt = ext.indexOf('observerDoneLine(observers) {');
const lineFn = ext.slice(lineAt, lineAt + 900);
ok(lineFn.includes("'observer' : 'observers'"), 'the leading word follows the observer count');
ok(lineFn.includes("'check' : 'checks'"), 'check is singular for one');
ok(lineFn.includes("'intervention' : 'interventions'"), 'intervention is singular for one');

writeFileSync(join(ROOT, 'done-note.txt'), 'one\n', 'utf8');
settings['plato.orchestration'] = 'duo';
writeFileSync(
  join(PLATO_HOME, 'DUO.yaml'),
  [
    'philosopher:',
    '  persona: aristotle',
    '  name: Aristotle',
    '  model: stub:stub-model',
    '  color: violet',
    '  pause: false',
    '  cancel: false',
    '  maxInterventions: 5',
    '',
  ].join('\n'),
  'utf8',
);

const host = await startHost();
const FINAL = 'I fixed the bug.';

// 1. One check, no intervention: "observer 1 check · 0 interventions".
{
  await setScript([{ text: FINAL }], [{ action: 'noop' }]);
  const mark = posts.length;
  host.receive({ type: 'ask', text: 'Say what you fixed.' });
  const done = await waitPost(
    (m) => m.type === 'done' || m.type === 'error',
    'the one-check run to finish',
    mark,
    30_000,
  );
  eq(done.type, 'done', `run failed: ${String(done.text || '')}`);
  eq(
    done.text.obs,
    'observer 1 check · 0 interventions · 20 tok',
    'one check, none used, singular check and observer',
  );
}

// 2. Two checks, one intervention: "observer 2 checks · 1 intervention".
{
  await setScript(
    [{ text: FINAL }, { text: FINAL }],
    [{ action: 'guidance', message: 'Check the test.' }, { action: 'noop' }],
  );
  const mark = posts.length;
  host.receive({ type: 'ask', text: 'Fix it again.' });
  const done = await waitPost(
    (m) => m.type === 'done' || m.type === 'error',
    'the one-intervention run to finish',
    mark,
    30_000,
  );
  eq(done.type, 'done', `run failed: ${String(done.text || '')}`);
  eq(
    done.text.obs,
    'observer 2 checks · 1 intervention · 40 tok',
    'singular intervention with plural checks',
  );
}

console.log(`done line: ${checks} checks passed`);
await host.panel().disposeAsync();
stub.kill();
process.exit(0);
