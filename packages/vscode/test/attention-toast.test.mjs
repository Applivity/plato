/**
 * D49ih: a hidden tab that needs an answer says so — once.
 *
 * The host is started under a VS Code-like shim (test/attention-shim.ts):
 * the test sets whether the chat tab is active and whether the window is
 * focused, and reads the notifications the host asked the window to show.
 *
 *   - active tab, focused window: no notification;
 *   - hidden tab: one notification per pending card, "Plato needs your answer
 *     in “<title>”." with a "Show chat" button, and the button reveals the tab;
 *   - the next card notifies again after the first is answered (once per
 *     pending card, not once per chat);
 *   - a question card notifies the same way as an approval card;
 *   - an active tab in a blurred window counts as not focused;
 *   - a plain notice never notifies.
 */
import assert from 'node:assert/strict';

import {
  posts,
  setScript,
  stub,
  startAttentionHost,
  waitPost,
} from './host-harness.mjs';

const write = (path) => ({ tool: 'write_file', args: { path, content: 'x' } });
const settle = (ms = 150) => new Promise((r) => setTimeout(r, ms));
const attention = {
  active: true,
  focused: true,
  host: 'vscode',
  notices: [],
  reveals: 0,
  revealsAfter: [],
  answer: undefined,
};
globalThis.__attention = attention;

let failure = null;
try {
  const host = await startAttentionHost();
  host.receive({ type: 'rename', value: 'Fix the parser' });
  await waitPost((m) => m.type === 'title' && m.text === 'Fix the parser', 'the renamed title');

  /* 1. Active, focused tab: no notification. */
  await setScript([{ calls: [write('a.txt')] }, { text: 'Done.' }]);
  let mark = posts.length;
  host.receive({ type: 'ask', text: 'Write a.txt.' });
  await waitPost((m) => m.type === 'approval', 'the first card', mark);
  assert.equal(attention.notices.length, 0, 'an active, focused tab gets no notification');
  host.receive({ type: 'approve', value: 'yes' });
  await waitPost((m) => m.type === 'done', 'the first run', mark);
  await settle();

  /* 2. Hidden tab: one notification per pending card. */
  attention.active = false;
  attention.answer = 'Show chat';
  await setScript([{ calls: [write('b.txt'), write('c.txt')] }, { text: 'Done 2.' }]);
  mark = posts.length;
  host.receive({ type: 'ask', text: 'Write b.txt and c.txt.' });
  await waitPost((m) => m.type === 'approval', 'the second card', mark);
  assert.equal(attention.notices.length, 1, 'a hidden tab gets one notification');
  assert.equal(
    attention.notices[0].message,
    'Plato needs your answer in \u201cFix the parser\u201d.',
    'the notification names the chat',
  );
  assert.deepEqual(attention.notices[0].actions, ['Show chat'], 'with a Show chat button');
  await settle();
  assert.ok(
    attention.revealsAfter.includes(1),
    'Show chat reveals the tab (no write has run yet at the card, so this reveal is the click)',
  );
  const afterFirst = posts.length;
  host.receive({ type: 'approve', value: 'yes' });
  await waitPost((m) => m.type === 'approval', 'the third card', afterFirst);
  assert.equal(
    attention.notices.length,
    2,
    'the next card notifies again once the first is answered',
  );
  host.receive({ type: 'approve', value: 'yes' });
  await waitPost((m) => m.type === 'done', 'the second run', mark);
  await settle();

  /* 3. A question card notifies the same way. */
  attention.answer = undefined;
  await setScript([
    {
      calls: [
        { tool: 'ask_user', args: { questions: [{ question: 'Which path?', options: ['A', 'B'] }] } },
      ],
    },
    { text: 'Got it.' },
  ]);
  mark = posts.length;
  host.receive({ type: 'ask', text: 'Ask me.' });
  await waitPost((m) => m.type === 'user-question', 'the question card', mark);
  assert.equal(attention.notices.length, 3, 'a question card notifies a hidden tab');
  assert.deepEqual(attention.notices[2].actions, ['Show chat']);
  host.receive({ type: 'user-answer', answers: ['A'] });
  await waitPost((m) => m.type === 'done', 'the question run', mark);
  await settle();

  /* 4. An active tab in an unfocused window counts as not focused. */
  attention.active = true;
  attention.focused = false;
  await setScript([{ calls: [write('d.txt')] }, { text: 'Done 3.' }]);
  mark = posts.length;
  host.receive({ type: 'ask', text: 'Write d.txt.' });
  await waitPost((m) => m.type === 'approval', 'the fourth card', mark);
  assert.equal(attention.notices.length, 4, 'a blurred window gets the notification');
  await settle();
  assert.equal(
    attention.revealsAfter.includes(4),
    false,
    'no click on Show chat, no reveal',
  );
  host.receive({ type: 'approve', value: 'yes' });
  await waitPost((m) => m.type === 'done', 'the third run', mark);
  await settle();

  /* 5. A plain notice never notifies. */
  attention.active = false;
  attention.focused = true;
  mark = posts.length;
  host.receive({ type: 'slash-run', id: 'compact' });
  await waitPost((m) => m.type === 'notice', 'the compact notice', mark);
  await settle();
  assert.equal(attention.notices.length, 4, 'a plain notice does not notify');
} catch (error) {
  failure = error;
} finally {
  stub.kill();
}

if (failure !== null) throw failure;
console.log('attention toast: hidden tab, title, Show chat, per-card reset, blur and notices checked');
