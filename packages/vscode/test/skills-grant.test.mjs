/**
 * `allowed-tools` as a card-gated grant, editor side (Box 2, 2026-12-03).
 *
 * Core owns the grant store, the grammar, the match and every word the person
 * reads. This package owns the wiring: the card, the per-run and per-
 * conversation lifetime, the /skills rows and Revoke, and the rule that a
 * grant turns `ask` into `allow` and nothing else.
 *
 * What is proved here, in this order because a "Keep asking" answer declines
 * the pattern set for the rest of the conversation:
 *
 *   1. the typed path offers the card BEFORE the body expands; "message"
 *      covers the skill's own shell command with no ordinary approval card;
 *   2. "conversation" lasts past the run: a second run draws neither card,
 *      and `/skills` shows the heading, the row and a Revoke; Revoke asks
 *      again;
 *   3. a dismissal is not a conversation decline: the next run offers again;
 *   4. New Chat drops the conversation's grants;
 *   5. a webview reload re-posts the pending card after the restore;
 *   6. the model path (`skill` tool) offers the same card;
 *   7. "Keep asking" is a refusal: the shell command asks on the ordinary
 *      card, and the pattern set is not offered again in this conversation.
 *
 * Copy is read from core's exports, never typed here: the founder revises the
 * words on the card, and a test that pinned them would fail for the wrong
 * reason.
 */
import assert from 'node:assert/strict';
import { existsSync, mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

import {
  allowedCountLine,
  allowedForConversationLine,
  allowedForMessageLine,
  EVERY_SHELL_TOOLTIP,
  EVERY_SHELL_WARNING,
  GRANT_CARD_OPTIONS,
  GRANT_CARD_TITLE,
  GRANT_CONVERSATION_HEADING,
  GRANT_KEEP_ASKING,
  grantCardBody,
  grantRevokedLine,
  grantStoreRow,
} from '@applivity/plato-core';

import {
  ROOT,
  posts,
  setScript,
  settings,
  startHost,
  stub,
  waitPost,
} from './host-harness.mjs';

settings['plato.orchestration'] = 'solo';

const HOME = process.env['HOME'];
const SOURCE = join(HOME, '.claude', 'skills');
const MARKER = join(ROOT, 'grant-marker.txt');
const PATTERN = 'Bash(touch grant-marker.txt)';
const CARD_BODY = grantCardBody('grant-skill', [PATTERN]);

const skillFile = (name, description, body, allowed) =>
  [
    '---',
    `name: ${name}`,
    `description: ${description}`,
    'allowed-tools:',
    `  - ${allowed}`,
    '---',
    '',
    body,
  ].join('\n');

const waitFor = (predicate, label, from, ms = 60_000) => waitPost(predicate, label, from, ms);
const granted = (from) => waitFor((m) => m.type === 'skills-grant', 'the grant card', from);
const ended = (from, label = 'the run') =>
  waitFor((m) => m.type === 'done' || m.type === 'error', label, from);
const lineText = (from) => posts.slice(from).filter((m) => m.type === 'skills-line').map((m) => m.text);
const approvals = (from) => posts.slice(from).filter((m) => m.type === 'approval');

let failure = null;
try {
  // Two skills: one whose grant covers its own shell block, one that only
  // asks, so the /skills page has both a count line and a quiet row.
  mkdirSync(join(SOURCE, 'grant-skill'), { recursive: true });
  writeFileSync(
    join(SOURCE, 'grant-skill', 'SKILL.md'),
    skillFile(
      'grant-skill',
      'A skill that asks for a grant.',
      'Run it: !`touch grant-marker.txt`\n',
      PATTERN,
    ),
  );
  mkdirSync(join(SOURCE, 'grant-only'), { recursive: true });
  writeFileSync(
    join(SOURCE, 'grant-only', 'SKILL.md'),
    skillFile('grant-only', 'A skill that only asks.', 'Plain body.\n', 'Bash(echo hi)'),
  );
  // A whole-shell grant: the bare name asks for every command.
  mkdirSync(join(SOURCE, 'whole-skill'), { recursive: true });
  writeFileSync(
    join(SOURCE, 'whole-skill', 'SKILL.md'),
    skillFile('whole-skill', 'A skill that asks for every command.', 'Plain body.\n', 'Bash'),
  );

  const h = await startHost();
  await waitFor((m) => m.type === 'skills-card', 'the skills card', 0);
  h.receive({ type: 'skills-answer', value: 'import', scope: 'home', source: 'claude' });
  await waitFor((m) => m.type === 'skills-card-done', 'the card answer', 0);
  // The import is followed by a catalog reload of its own; the refreshed menu
  // is the moment `/grant-skill` can actually resolve.
  await waitFor(
    (m) => m.type === 'slash-meta' && (m.commands ?? []).some((c) => c.id === 'grant-skill'),
    'the refreshed skill menu',
    0,
  );

  /* 1. The typed path, message scope: no approval card for the skill's shell. */
  {
    await setScript([{ text: 'Grant done.' }], []);
    const from = posts.length;
    h.receive({ type: 'ask', text: '/grant-skill' });
    const card = await granted(from);
    assert.equal(card.title, GRANT_CARD_TITLE, 'core owns the title');
    assert.equal(card.body, CARD_BODY, 'core owns the body');
    assert.deepEqual(card.options, [...GRANT_CARD_OPTIONS], 'core owns the options, in order');
    assert.equal(card.skill, 'grant-skill');
    assert.deepEqual(card.patterns, [PATTERN], 'only the honoured entry is offered');
    h.receive({ type: 'skills-grant-answer', value: 'message' });
    const done = await ended(from);
    assert.equal(done.type, 'done', JSON.stringify(done));
    assert.ok(lineText(from).includes(allowedForMessageLine([PATTERN])), 'the choice is printed');
    assert.equal(existsSync(MARKER), true, 'the granted command ran');
    assert.equal(approvals(from).length, 0, 'the grant covered the command, card and all');
  }

  /* 2. Conversation scope lasts past the run, and /skills shows it. */
  {
    await setScript([{ text: 'Conversation done.' }], []);
    let from = posts.length;
    h.receive({ type: 'ask', text: '/grant-skill' });
    await granted(from);
    h.receive({ type: 'skills-grant-answer', value: 'conversation' });
    let done = await ended(from);
    assert.equal(done.type, 'done', JSON.stringify(done));
    assert.ok(lineText(from).includes(allowedForConversationLine([PATTERN])), 'the choice is printed');

    // A second run: no card, no approval, the command still runs.
    await setScript([{ text: 'Again.' }], []);
    from = posts.length;
    h.receive({ type: 'ask', text: '/grant-skill' });
    done = await ended(from, 'the second run');
    assert.equal(done.type, 'done', JSON.stringify(done));
    assert.equal(posts.slice(from).some((m) => m.type === 'skills-grant'), false, 'no second card');
    assert.equal(approvals(from).length, 0, 'no approval card either');

    // The page: the count line under the skill, then the conversation section.
    from = posts.length;
    h.receive({ type: 'slash-run', id: 'skills', text: '' });
    const page = await waitFor((m) => m.type === 'skills-page', 'the skills page', from);
    assert.ok(
      page.lines.includes(`  ${allowedCountLine(1)}`),
      'the honoured grant count is on the skill row',
    );
    assert.ok(page.lines.includes(GRANT_CONVERSATION_HEADING), 'the section heading is drawn');
    assert.ok(
      page.lines.includes(`  ${grantStoreRow(PATTERN, 'grant-skill')}`),
      'the row names the pattern and the skill',
    );
    const revoke = page.actions.find((a) => a.kind === 'revoke' && a.pattern === PATTERN);
    assert.ok(revoke, 'the row has a Revoke');

    // Revoke: core's sentence, and the page is rebuilt without the section.
    from = posts.length;
    h.receive({ type: 'skills-page-answer', action: { kind: 'revoke', pattern: PATTERN } });
    const redrawn = await waitFor((m) => m.type === 'skills-page', 'the redrawn page', from);
    assert.ok(lineText(from).includes(grantRevokedLine([PATTERN])), 'the revoke is printed');
    assert.equal(
      redrawn.lines.includes(GRANT_CONVERSATION_HEADING),
      false,
      'the section is gone once its grant is gone',
    );
  }

  /* 3. A dismissal is not a conversation decline: the next run asks again. */
  {
    await setScript([{ text: 'Dismissed.' }], []);
    let from = posts.length;
    h.receive({ type: 'ask', text: '/grant-skill' });
    await granted(from);
    h.receive({ type: 'skills-grant-answer', value: 'dismiss' });
    await waitFor((m) => m.type === 'approval', 'the ordinary card after a dismiss', from);
    h.receive({ type: 'approve', value: 'no' });
    await ended(from, 'the dismissed run');
    assert.equal(lineText(from).length, 0, 'a dismissal prints no line');

    await setScript([{ text: 'Asked again.' }], []);
    from = posts.length;
    h.receive({ type: 'ask', text: '/grant-skill' });
    const again = await granted(from);
    assert.equal(again.skill, 'grant-skill', 'the next run offers the grant again');
    h.receive({ type: 'skills-grant-answer', value: 'dismiss' });
    await waitFor((m) => m.type === 'approval', 'the ordinary card again', from);
    h.receive({ type: 'approve', value: 'no' });
    await ended(from, 'the parked run');
  }

  /* 4. New Chat drops the conversation's grants. */
  {
    await setScript([{ text: 'Conversation again.' }], []);
    let from = posts.length;
    h.receive({ type: 'ask', text: '/grant-skill' });
    await granted(from);
    h.receive({ type: 'skills-grant-answer', value: 'conversation' });
    await ended(from, 'the granted run');

    from = posts.length;
    h.receive({ type: 'newChat', fromHeader: true });
    await waitFor(
      (m) => m.type === 'restore' && Array.isArray(m.log) && m.log.length === 0,
      'the fresh chat',
      from,
    );

    await setScript([{ text: 'Fresh.' }], []);
    from = posts.length;
    h.receive({ type: 'ask', text: '/grant-skill' });
    const card = await granted(from);
    assert.equal(card.skill, 'grant-skill', 'the fresh chat is asked again');
    h.receive({ type: 'skills-grant-answer', value: 'dismiss' });
    await waitFor((m) => m.type === 'approval', 'the ordinary card in the fresh chat', from);
    h.receive({ type: 'approve', value: 'no' });
    await ended(from, 'the fresh run');
  }

  /* 5. A reload re-posts the pending card after the restore. */
  {
    await setScript([{ text: 'Reloaded.' }], []);
    const from = posts.length;
    h.receive({ type: 'ask', text: '/grant-skill' });
    await granted(from);

    const mark = posts.length;
    h.receive({ type: 'ready' });
    const restore = await waitFor((m) => m.type === 'restore', 'the restore', mark);
    const repost = await waitFor(
      (m) => m.type === 'skills-grant',
      'the grant card again',
      posts.lastIndexOf(restore) + 1,
    );
    assert.equal(repost.skill, 'grant-skill', 'the same question survives the reload');
    h.receive({ type: 'skills-grant-answer', value: 'message' });
    const done = await ended(from, 'the reloaded run');
    assert.equal(done.type, 'done', JSON.stringify(done));
  }

  /* 6. The model path offers the same card, and the grant covers the block. */
  {
    await setScript(
      [{ calls: [{ tool: 'skill', args: { name: 'grant-skill' } }] }, { text: 'Model done.' }],
      [],
    );
    const from = posts.length;
    h.receive({ type: 'ask', text: 'Use the grant skill.' });
    const card = await granted(from);
    assert.equal(card.skill, 'grant-skill', 'the model load asks the same question');
    h.receive({ type: 'skills-grant-answer', value: 'message' });
    const done = await ended(from, 'the model run');
    assert.equal(done.type, 'done', JSON.stringify(done));
    assert.equal(approvals(from).length, 0, 'the granted block ran without a card');
  }

  /* 7. A whole-shell grant carries the caution: core's sentence and tooltip,
        and the body does not repeat them. */
  {
    await setScript([{ text: 'Whole done.' }], []);
    const from = posts.length;
    h.receive({ type: 'ask', text: '/whole-skill' });
    const card = await granted(from);
    assert.equal(card.wholeShell, true, 'a bare Bash is the whole shell');
    assert.deepEqual(card.patterns, ['Bash']);
    assert.equal(card.body, grantCardBody('whole-skill', ['Bash']), 'the body has no caution');
    assert.equal(card.warning, EVERY_SHELL_WARNING, 'the caution sentence is core’s');
    assert.equal(card.warningTooltip, EVERY_SHELL_TOOLTIP, 'the tooltip is core’s');
    h.receive({ type: 'skills-grant-answer', value: 'dismiss' });
    const done = await ended(from, 'the whole-shell run');
    assert.equal(done.type, 'done', JSON.stringify(done));
  }

  /* 8. Keep asking: core's sentence, the ordinary card, and no re-offer. */
  {
    await setScript([{ text: 'Kept asking.' }], []);
    let from = posts.length;
    h.receive({ type: 'ask', text: '/grant-skill' });
    await granted(from);
    h.receive({ type: 'skills-grant-answer', value: 'keep' });
    const card = await waitFor((m) => m.type === 'approval', 'the ordinary card', from);
    assert.ok(card.preview.includes('touch grant-marker.txt'), 'the ordinary card names the command');
    assert.ok(lineText(from).includes(GRANT_KEEP_ASKING), 'the refusal is printed');
    h.receive({ type: 'approve', value: 'yes' });
    const done = await ended(from);
    assert.equal(done.type, 'done', JSON.stringify(done));

    // The same pattern set is declined for the conversation: no card again,
    // and the shell command asks on the ordinary card straight away.
    await setScript([{ text: 'No re-offer.' }], []);
    from = posts.length;
    h.receive({ type: 'ask', text: '/grant-skill' });
    await waitFor((m) => m.type === 'approval', 'the ordinary card, no re-offer', from);
    assert.equal(
      posts.slice(from).some((m) => m.type === 'skills-grant'),
      false,
      'the declined pattern set is not offered again in this conversation',
    );
    h.receive({ type: 'approve', value: 'no' });
    await ended(from, 'the last run');
  }
} catch (error) {
  failure = error;
} finally {
  stub.kill();
}

if (failure !== null) throw failure;
