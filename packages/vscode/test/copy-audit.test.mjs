/**
 * D49io: the copy audit's VS Code and shared-webview strings (2026-12-30).
 *
 * The founder approved the audit (plato-artifacts/copy-audit-20261230.md).
 * This pins the settings descriptions in package.json and the page and host
 * sources: the old robotic strings are absent, the new ones are present, and
 * no setting description here leaks a decision number. plato.compaction.idle
 * was un-held on 2026-12-30 (the feature stays, off by default).
 *
 * The notices that used to follow an approval click are proved absent by the
 * host tests: approval-label.test.mjs and session-approval.test.mjs.
 */
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = dirname(fileURLToPath(import.meta.url));
const pkg = JSON.parse(readFileSync(join(HERE, '..', 'package.json'), 'utf8'));
const props = pkg.contributes.configuration.properties;
const page = readFileSync(join(HERE, '..', 'src', 'webview.ts'), 'utf8');
const host = readFileSync(join(HERE, '..', 'src', 'extension.ts'), 'utf8');

const desc = (k) => props[k]?.description ?? props[k]?.markdownDescription ?? '';
let checks = 0;
const ok = (cond, why) => {
  assert.ok(cond, why);
  checks += 1;
};
const eq = (a, b, why) => {
  assert.equal(a, b, why);
  checks += 1;
};

/* ---- settings descriptions (items 4, 5, 7, 8) ---------------------------- */

// 4. connections: no decision numbers; the example stays
eq(
  desc('plato.connections'),
  'Providers for Plato: a name, type, base URL, and model list. ' +
    'Example: [{"id":"litellm","kind":"openai","baseUrl":"http://localhost:4000/v1","models":["gpt-4o"]}]',
  'plato.connections description',
);

// 5. compaction.threshold
eq(
  desc('plato.compaction.threshold'),
  "When Plato summarises the conversation automatically, as a fraction of the model's context window (0.5\u20130.95, default 0.8).",
  'plato.compaction.threshold description',
);

// 7. hideBeforeSummary
eq(
  desc('plato.chat.hideBeforeSummary'),
  'Show a divider at the latest summary instead of every earlier message. Click it to show them. Applies after reload.',
  'plato.chat.hideBeforeSummary description',
);

// 6. compaction.idle (un-held 2026-12-30: the feature stays, off by default)
eq(
  desc('plato.compaction.idle'),
  'Summarise the chat after an hour with no activity, once it holds at least 200,000 tokens.',
  'plato.compaction.idle description',
);

// 8. secrets.protect / secrets.allow
ok(
  desc('plato.secrets.protect').startsWith('Extra file names to protect, on top of the built-in list'),
  'protect description starts with the plain sentence',
);
ok(
  desc('plato.secrets.protect').endsWith('Values in these files are hidden from the model.'),
  'protect description ends with the hidden-values sentence',
);
ok(
  desc('plato.secrets.protect').includes('(`*.pem`). Values in these files are hidden from the model.'),
  'the new sentence follows the pattern sentence',
);
ok(
  desc('plato.secrets.allow').startsWith('Exact workspace-relative paths to take OFF the protected list'),
  'allow description drops the rule-number prefix',
);
ok(
  desc('plato.secrets.allow').includes('protected list'),
  'allow description names the protected list',
);

// no decision number in any of these descriptions
for (const k of [
  'plato.connections',
  'plato.compaction.threshold',
  'plato.compaction.idle',
  'plato.chat.hideBeforeSummary',
  'plato.secrets.protect',
  'plato.secrets.allow',
]) {
  eq(/\bD\d+[a-z]?\b/.test(desc(k)), false, `${k} description leaks a decision number`);
}

/* ---- shared webview strings (items 13, 14, 17) --------------------------- */

// 13. Memory switch confirmation: no reassurance tail
ok(
  page.includes(
    'Switch this chat to short notes? Plato will delete the full results saved here. New messages will keep short notes only.</p>',
  ),
  'the memory confirm question keeps its two sentences and stops there',
);
ok(!page.includes('Your code and changes are not affected.'), 'the reassurance tail is gone');

// 14. onboarding: no editor name, no reassurance
ok(page.includes('Keys are stored in secure storage.'), 'the new key-storage sentence is present');
ok(!page.includes('VS Code secure storage'), 'the wrong editor name is gone');
ok(!page.includes('never touch the repo'), 'the repo reassurance is gone');

// 17. Orchestration explanation
ok(
  page.includes("'Which team works on your tasks. Applies from the next run.'"),
  'the orchestration explanation is the new sentence',
);
ok(!page.includes('How Plato is staffed'), 'the staffed jargon is gone');
ok(!page.includes('never takes over a run'), 'the ACADEMY.yaml sentence is gone');

/* ---- host strings and dropped notices (items 1, 2, 18) ------------------- */

// 18. Add to Chat refusal names the product word
ok(
  host.includes("'Plato cannot add this file. It is a protected file.'"),
  'the protected-file refusal uses the new sentence',
);
ok(!host.includes('secret deny-list, so it cannot be added'), 'the deny-list wording is gone from the refusal');

// 1 and 2. the approval follow-up notices are dropped from the host source
ok(!host.includes('will not ask again before editing'), 'the per-file notice is gone');
ok(!host.includes('will not ask about this again this session'), 'the session acknowledgement notice is gone');

console.log(`copy audit: ${checks} checks passed`);
