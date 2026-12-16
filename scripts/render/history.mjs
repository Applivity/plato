import { check, page, checkPageClean, finish } from './plib.mjs';

/** D49cd: History opens on Chats; the run-record checks switch to their tab. */
async function openRunRecords(p) {
  await p.evaluate(() => document.getElementById('htab-runs').click());
  await p.waitForTimeout(120);
}

// The History page's empty Runs state answers the only question a user has when
// they find no runs: where did they go? It used to answer with ".plato/runs/" —
// the pre-D46 repo-relative path. That was wrong twice over: the transcripts had
// moved to a flat ~/.plato/ four releases earlier, and a bare ".plato/runs/"
// reads as a folder inside the user's own project, which is exactly where D46
// decided Plato must never write.
{
  const p = await page(720, { type: 'history', runs: [], chats: [] });
  await openRunRecords(p);
  checkPageClean(p, 'history');
  const r = await p.evaluate(() => {
    // D49cd: the Run Records tab now carries a description first, so the
    // empty-state sentence is the note that mentions the runs directory.
    const notes = [...document.querySelectorAll('#hibody .note')];
    const note = notes.find((n) => n.textContent.includes('No runs recorded'));
    return {
      shown: document.body.classList.contains('show-history'),
      note: note ? note.textContent : null,
    };
  });
  check('the empty Runs state renders', r.shown && !!r.note, r);
  const text = r.note || '';
  // Strip the CORRECT form before searching for the stale one — the good string
  // contains the bad one as a substring, so a bare /\.plato\/runs\// matches
  // both and would pass either way.
  const stale = text.split('~/.plato/runs/').join('');
  check('it names the home runs directory', text.includes('~/.plato/runs/'), text);
  check('it names no repo-relative path', !/\.plato\/runs\//.test(stale), text);
  await p.close();
}
// D49ay / the History round: deletions are the user's, and a transcript is
// otherwise never removed automatically. Two rules to hold: the controls exist
// only when there is something to delete — a button that cannot do anything is
// noise — and a destructive control must never fire on the first click. The
// per-row × now ASKS in place: the row replaces its text with a question and a
// named Delete, and one click — or one double-click — can never delete.
{
  const runs = [
    {
      file: '2026-09-28T10-00-00-000Z-new.jsonl',
      task: 'recent thing',
      startedAt: '2026-09-28T10:00:00.000Z',
      turns: 4,
    },
    {
      file: '2026-09-01T10-00-00-000Z-old.jsonl.gz',
      task: 'old thing',
      startedAt: '2026-09-01T10:00:00.000Z',
      turns: 12,
      inputTokens: 900,
      outputTokens: 100,
      costUsd: 0.02,
    },
  ];
  const p = await page(720, { type: 'history', runs, chats: [] });
  await openRunRecords(p);
  checkPageClean(p, 'history with runs');

  const shape = await p.evaluate(() => {
    const items = [...document.querySelectorAll('#hibody .runitem')];
    const head = document.querySelector('#hibody .runhead');
    const all = head ? head.querySelector('.btn-danger') : null;
    return {
      items: items.length,
      perItem: items.filter((i) => i.querySelector('.rdel')).length,
      deleteAll: all ? all.textContent : null,
    };
  });
  check('every run row offers its own delete', shape.items === 2 && shape.perItem === 2, shape);
  check('the Runs heading offers delete-all', shape.deleteAll === 'Delete all', shape);

  // A compressed run is still a run: it is listed and it can be deleted.
  const compressed = await p.evaluate(() =>
    [...document.querySelectorAll('#hibody .runitem')]
      .filter((i) => (i.querySelector('.rt') || {}).textContent === 'old thing').length);
  check('a compressed run still appears in the list', compressed === 1, compressed);

  // The run card opens the run on click. The delete inside it is NOT that, and
  // since the History round the × only ASKS: the row turns into a question with
  // a red Delete and a Cancel, and only the word Delete posts anything. A
  // double-click used to delete with nothing ever said, which is the defect
  // this shape exists to prevent.
  const first = await p.evaluate(() => {
    // The webview announces itself with a `ready` on load; only what the click
    // adds is under test here.
    window.__posted.length = 0;
    const item = document.querySelector('#hibody .runitem');
    item.querySelector('.rdel').click();
    return {
      posted: window.__posted.slice(),
      confirming: item.classList.contains('confirming'),
      question: (item.querySelector('.rconfirm-q') || {}).textContent || '',
      actions: [...item.querySelectorAll('.rconfirm button')].map((b) => b.textContent.trim()),
    };
  });
  check('one click on the × asks in the row and posts nothing', first.posted.length === 0, first);
  check('and the row replaces its text with the question',
    first.confirming === true && first.question === 'Delete this run record?', first);
  check('and offers Delete and Cancel by name',
    first.actions.join(',') === 'Delete,Cancel', first.actions);

  // A double-click is a second click on the same ×. It must do nothing: the
  // question its first click opened stays, and nothing is deleted.
  const again = await p.evaluate(() => {
    const item = document.querySelector('#hibody .runitem');
    item.querySelector('.rdel').click();
    return {
      posted: window.__posted.slice(),
      confirming: item.classList.contains('confirming'),
    };
  });
  check('a second click on the × deletes nothing and asks nothing more',
    again.posted.length === 0 && again.confirming === true, again);

  // While the question is open, a click on the row means "cancel" — it must not
  // open the run. The row is asking; the first click must not be read twice.
  const rowClick = await p.evaluate(() => {
    const item = document.querySelector('#hibody .runitem');
    item.click();
    return {
      posted: window.__posted.slice(),
      confirming: item.classList.contains('confirming'),
    };
  });
  check('a click on the run row while it asks cancels and opens nothing',
    rowClick.posted.length === 0 && rowClick.confirming === false, rowClick);

  // Cancel restores the row in place, posts nothing, and returns focus to the ×.
  const cancelled = await p.evaluate(() => {
    const item = document.querySelector('#hibody .runitem');
    item.querySelector('.rdel').click();
    const opened = !!item.querySelector('.rconfirm');
    item.querySelector('.rconfirm .btn-secondary').click();
    return {
      opened,
      posted: window.__posted.slice(),
      confirming: item.classList.contains('confirming'),
      question: !!item.querySelector('.rconfirm'),
      focused: document.activeElement === item.querySelector('.rdel'),
    };
  });
  check('Cancel restores the row and posts nothing',
    cancelled.opened === true && cancelled.confirming === false
      && cancelled.question === false && cancelled.posted.length === 0, cancelled);
  check('and puts focus back on the × it came from', cancelled.focused === true, cancelled);

  // Escape closes it the same way.
  const escaped = await p.evaluate(() => {
    const item = document.querySelector('#hibody .runitem');
    item.querySelector('.rdel').click();
    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    return {
      posted: window.__posted.slice(),
      confirming: item.classList.contains('confirming'),
    };
  });
  check('Escape closes the question and posts nothing',
    escaped.posted.length === 0 && escaped.confirming === false, escaped);

  // Only the word Delete destroys anything, and deleting a run never opens it.
  const deleted = await p.evaluate(() => {
    const item = document.querySelector('#hibody .runitem');
    item.querySelector('.rdel').click();
    item.querySelector('.rconfirm .rdel-confirm').click();
    return {
      posted: window.__posted.slice(),
      confirming: item.classList.contains('confirming'),
    };
  });
  check('the word Delete asks the host to delete exactly that run',
    deleted.posted.length === 1 && deleted.posted[0].type === 'deleteRun', deleted);
  check('and deleting a run never opens it',
    !deleted.posted.some((m) => m.type === 'openRun'), deleted);
  check('and the question closes as it fires', deleted.confirming === false, deleted);

  // Still true after all that: the card itself opens the run.
  const open = await p.evaluate(() => {
    window.__posted.length = 0;
    document.querySelector('#hibody .runitem .rt').click();
    return window.__posted.slice();
  });
  check('clicking the row itself still opens the run',
    open.length === 1 && open[0].type === 'openRun', open);

  const all = await p.evaluate(() => {
    window.__posted.length = 0;
    const b = document.querySelector('#hibody .runhead .btn-danger');
    b.click();
    const armed = { posted: window.__posted.slice(), label: b.textContent };
    b.click();
    return { armed, after: window.__posted.slice() };
  });
  check('delete-all arms before it fires', all.armed.posted.length === 0, all.armed);
  check('and says what it is about to delete', all.armed.label === 'Delete all 2?', all.armed);
  check('the second click deletes them all',
    all.after.length === 1 && all.after[0].type === 'deleteAllRuns', all.after);

  await p.close();
}

// Nothing to delete means nothing to offer: the empty state must carry no
// destructive control at all.
{
  const p = await page(720, { type: 'history', runs: [], chats: [] });
  await openRunRecords(p);
  checkPageClean(p, 'history empty controls');
  const r = await p.evaluate(() => ({
    danger: document.querySelectorAll('#hibody .btn-danger').length,
    rowDelete: document.querySelectorAll('#hibody .rdel').length,
  }));
  check('no destructive control is drawn when there are no runs',
    r.danger === 0 && r.rowDelete === 0, r);
  await p.close();
}

// M3b checkpoint 2b: saved chats, resume, the conversation title, and the fold
// banner. The host and this page are shared with the VS Code extension, so
// these assertions hold in both hosts.
{
  const chats = [
    {
      id: '__current__',
      title: 'Release run',
      ts: '2026-10-23T10:00:00.000Z',
      count: 6,
      current: true,
    },
    {
      id: 'saved-1',
      title: 'Older conversation',
      ts: '2026-10-20T10:00:00.000Z',
      count: 2,
    },
  ];
  const p = await page(720, { type: 'history', runs: [], chats });
  checkPageClean(p, 'history with chats');

  const shape = await p.evaluate(() => {
    const headings = [...document.querySelectorAll('#hibody .sec h4')].map((h) => h.textContent);
    const items = [...document.querySelectorAll('#hibody .sec')][0]
      ? [...document.querySelectorAll('#hibody .sec')][0].querySelectorAll('.runitem')
      : [];
    return {
      headings,
      titles: [...items].map((i) => (i.querySelector('.rt') || {}).textContent),
      meta: [...items].map((i) => (i.querySelector('.rm') || {}).textContent),
      current: [...items].filter((i) => i.classList.contains('current')).length,
    };
  });
  check('the Chats section renders, with its one-line description',
    shape.headings.includes('Chats'), shape);
  check('every saved chat is listed',
    shape.titles.join(',') === 'Release run,Older conversation', shape);
  check('the live chat says it is the current one',
    shape.meta[0].includes('current chat · click to open'), shape.meta);
  check('a saved chat says clicking resumes it',
    shape.meta[1].includes('click to resume'), shape.meta);
  check('exactly the live chat is marked current', shape.current === 1, shape);

  const resume = await p.evaluate(() => {
    window.__posted.length = 0;
    const items = document.querySelectorAll('#hibody .sec')[0].querySelectorAll('.runitem');
    items[1].click();
    return window.__posted.slice();
  });
  check('clicking a saved chat asks the host to resume it',
    resume.length === 1 && resume[0].type === 'resumeChat' && resume[0].id === 'saved-1',
    resume);

  const current = await p.evaluate(() => {
    window.__posted.length = 0;
    const items = document.querySelectorAll('#hibody .sec')[0].querySelectorAll('.runitem');
    items[0].click();
    return {
      posted: window.__posted.slice(),
      historyOpen: document.body.classList.contains('show-history'),
    };
  });
  check('clicking the current chat returns to it without a host call',
    current.posted.length === 0 && current.historyOpen === false, current);
  await p.close();
}

// The title chip: model-generated, persisted by the host, renamed in place.
{
  const p = await page(720);
  checkPageClean(p, 'title chip');
  const hidden = await p.evaluate(() => document.getElementById('chatTitle').hidden);
  check('an untitled chat shows no chip', hidden === true, hidden);

  await p.evaluate(() => window.dispatchEvent(
    new MessageEvent('message', { data: { type: 'title', text: 'Field test run' } }),
  ));
  await p.waitForTimeout(150);
  const shown = await p.evaluate(() => ({
    hidden: document.getElementById('chatTitle').hidden,
    text: document.getElementById('chatTitleText').textContent,
  }));
  check('the generated title appears in the header',
    shown.hidden === false && shown.text === 'Field test run', shown);

  const renamed = await p.evaluate(() => {
    window.__posted.length = 0;
    document.getElementById('chatTitle').click();
    const input = document.getElementById('chatTitleInput');
    const open = { hidden: input.hidden, value: input.value };
    input.value = 'Release run';
    input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
    return { open, posted: window.__posted.slice() };
  });
  check('clicking the chip opens an editor with the current title',
    renamed.open.hidden === false && renamed.open.value === 'Field test run', renamed.open);
  check('Enter renames the conversation',
    renamed.posted.length === 1 && renamed.posted[0].type === 'rename'
      && renamed.posted[0].value === 'Release run', renamed.posted);

  await p.evaluate(() => window.dispatchEvent(
    new MessageEvent('message', { data: { type: 'title', text: '' } }),
  ));
  await p.waitForTimeout(120);
  const cleared = await p.evaluate(() => document.getElementById('chatTitle').hidden);
  check('a cleared title hides the chip again', cleared === true, cleared);
  await p.close();
}

// The fold: the transcript keeps every row and gains a banner at the cut. The
// summary itself is the MODEL's memory and is not printed.
{
  const log = [
    { k: 'msg', cls: 'you', who: 'You', text: 'Question 1' },
    { k: 'msg', cls: 'bot', who: 'Plato', text: 'Answer 1' },
    { k: 'msg', cls: 'you', who: 'You', text: 'Question 2' },
    { k: 'compact', text: 'A terse machine summary that must stay hidden.' },
    { k: 'msg', cls: 'you', who: 'You', text: 'Question 3' },
  ];
  // D49dm: the all-visible layout is now a CHOICE (the setting defaults to
  // hiding the rows above). This block's subject is the banner and the rows
  // around it, so it asks for that layout explicitly.
  const p = await page(720);
  await p.evaluate(() => window.dispatchEvent(new MessageEvent('message', {
    data: { type: 'chat-prefs', hideBeforeSummary: false },
  })));
  await p.evaluate((x) => window.dispatchEvent(new MessageEvent('message', { data: x })), {
    type: 'restore',
    log,
    hasConnections: true,
    model: 'stub:stub-model',
    title: '',
    mode: 'edit',
    queue: [],
    queueHeld: false,
  });
  await p.waitForTimeout(200);
  checkPageClean(p, 'fold banner');
  const fold = await p.evaluate(() => {
    const banners = [...document.querySelectorAll('#log .msg.compact')];
    return {
      banners: banners.length,
      head: banners.length ? banners[0].querySelector('.cc-head').textContent : null,
      printsSummary: banners.length
        ? banners[0].textContent.includes('A terse machine summary')
        : true,
      messages: [...document.querySelectorAll('#log .msg.you, #log .msg.bot')].map((e) => e.textContent),
    };
  });
  check('the fold draws one banner', fold.banners === 1, fold);
  check('the banner says what it means',
    fold.head === 'Plato now carries a summary of the work above', fold.head);
  check('the summary text is NOT printed', fold.printsSummary === false, fold);
  check('every message around the fold is still on screen',
    fold.messages.length === 4
      && fold.messages[0].includes('Question 1')
      && fold.messages[1].includes('Answer 1')
      && fold.messages[2].includes('Question 2')
      && fold.messages[3].includes('Question 3'), fold.messages);

  const p2 = await page(620);
  await p2.evaluate(() => window.dispatchEvent(new MessageEvent('message', {
    data: {
      type: 'notice',
      text: 'Summary added for 18 earlier messages, as you asked. '
        + 'Nothing was removed from the transcript.',
    },
  })));
  await p2.waitForTimeout(150);
  const notice = await p2.evaluate(() =>
    [...document.querySelectorAll('#log .msg.sys')].map((e) => e.textContent).join('\n'));
  check('the fold notice names the cause and says nothing was removed',
    notice.includes('Summary added for 18 earlier messages, as you asked. '
      + 'Nothing was removed from the transcript.'), notice);
  await p2.close();
  await p.close();
}

// D49cd: History's two tabs and its search.
//
// The founder's shape: "Chats" and "Run Records" as tabs, with one search over
// both. The page must open on Chats, remember the tab while open, show a
// result's kind, highlight the match, and return to the list when the query is
// cleared. The file work is the host's; here the host is simulated by
// dispatching the messages it would post.
{
  const chats = [
    { id: '__current__', title: 'Current chat', ts: '2026-11-11T10:00:00.000Z', count: 3, current: true },
    { id: 'c2', title: 'Saved chat', ts: '2026-11-10T10:00:00.000Z', count: 5 },
  ];
  const runs = [{ file: 'r1.jsonl', task: 'a finished run', startedAt: '2026-11-11T09:00:00.000Z', turns: 2 }];
  const p = await page(760, { type: 'history', chats, runs });
  checkPageClean(p, 'history tabs');

  const tabsAtOpen = await p.evaluate(() => ({
    tabChats: !!document.getElementById('htab-chats'),
    tabRuns: !!document.getElementById('htab-runs'),
    active: (document.querySelector('.htab.on') || {}).textContent || '',
    search: (document.getElementById('hq') || {}).placeholder || '',
    heading: (document.querySelector('#hibody h4') || {}).textContent || '',
    desc: (document.querySelector('#hibody .note') || {}).textContent || '',
    deletes: [...document.querySelectorAll('#hibody .runitem')].map((i) => ({
      title: (i.querySelector('.rt') || {}).textContent,
      del: !!i.querySelector('.rdel'),
    })),
    deleteAll: (() => {
      const b = document.querySelector('#hibody .runhead .btn-danger');
      return b ? b.textContent : null;
    })(),
  }));
  check('History draws Chats and Run Records tabs',
    tabsAtOpen.tabChats && tabsAtOpen.tabRuns, tabsAtOpen);
  check('it opens on Chats', tabsAtOpen.active === 'Chats', tabsAtOpen.active);
  check('the search field is above them, with its placeholder',
    tabsAtOpen.search === 'Search chats and run records', tabsAtOpen.search);
  check('the Chats tab says what it is',
    tabsAtOpen.heading === 'Chats' && tabsAtOpen.desc === 'Conversations you can reopen.',
    tabsAtOpen);
  check('every chat has a delete, including the current one',
    tabsAtOpen.deletes.length === 2 && tabsAtOpen.deletes.every((d) => d.del === true),
    tabsAtOpen.deletes);
  check('the Chats heading offers Delete all', tabsAtOpen.deleteAll === 'Delete all',
    tabsAtOpen.deleteAll);

  // The confirmations: the × asks in the row, Cancel restores, and only the
  // word Delete destroys. The current chat is included — deleting it discards
  // the conversation and leaves a fresh chat — and it posts the id the host
  // knows.
  const delCurrent = await p.evaluate(() => {
    window.__posted.length = 0;
    const items = document.querySelectorAll('#hibody .sec')[0].querySelectorAll('.runitem');
    const item = items[0];
    item.querySelector('.rdel').click();
    return {
      posted: window.__posted.slice(),
      confirming: item.classList.contains('confirming'),
      question: (item.querySelector('.rconfirm-q') || {}).textContent || '',
      historyOpen: document.body.classList.contains('show-history'),
    };
  });
  check('the current chat\'s × asks in the row and posts nothing',
    delCurrent.posted.length === 0 && delCurrent.confirming === true, delCurrent);
  check('and names what it is about to delete',
    delCurrent.question === 'Delete this conversation?', delCurrent.question);
  check('and asking does not leave History', delCurrent.historyOpen === true, delCurrent);

  // A second click on the × while it asks — a double-click — must not delete.
  const delAgain = await p.evaluate(() => {
    const items = document.querySelectorAll('#hibody .sec')[0].querySelectorAll('.runitem');
    const item = items[0];
    item.querySelector('.rdel').click();
    return {
      posted: window.__posted.slice(),
      confirming: item.classList.contains('confirming'),
    };
  });
  check('a second click on the chat\'s × deletes nothing',
    delAgain.posted.length === 0 && delAgain.confirming === true, delAgain);

  // While the question is open, a click on the row cancels — and the current
  // row's click would otherwise close History, so the page must still be here.
  const chatRowClick = await p.evaluate(() => {
    const items = document.querySelectorAll('#hibody .sec')[0].querySelectorAll('.runitem');
    const item = items[0];
    item.click();
    return {
      posted: window.__posted.slice(),
      confirming: item.classList.contains('confirming'),
      historyOpen: document.body.classList.contains('show-history'),
    };
  });
  check('a click on the current chat while it asks cancels and stays in History',
    chatRowClick.posted.length === 0 && chatRowClick.confirming === false
      && chatRowClick.historyOpen === true, chatRowClick);

  // The saved chat's row DOES post when clicked, which makes it the sharper
  // witness: while the question is open, that click must resume nothing.
  const savedRowClick = await p.evaluate(() => {
    const items = document.querySelectorAll('#hibody .sec')[0].querySelectorAll('.runitem');
    const item = items[1];
    item.querySelector('.rdel').click();
    const opened = !!item.querySelector('.rconfirm');
    item.click();
    return {
      opened,
      posted: window.__posted.slice(),
      confirming: item.classList.contains('confirming'),
      historyOpen: document.body.classList.contains('show-history'),
    };
  });
  check('a click on the saved chat while it asks resumes nothing',
    savedRowClick.opened === true && savedRowClick.posted.length === 0
      && savedRowClick.confirming === false && savedRowClick.historyOpen === true,
    savedRowClick);

  // Cancel puts the row back in place and posts nothing.
  const savedCancel = await p.evaluate(() => {
    const items = document.querySelectorAll('#hibody .sec')[0].querySelectorAll('.runitem');
    const item = items[1];
    item.querySelector('.rdel').click();
    item.querySelector('.rconfirm .btn-secondary').click();
    return {
      posted: window.__posted.slice(),
      confirming: item.classList.contains('confirming'),
      question: !!item.querySelector('.rconfirm'),
    };
  });
  check('Cancel restores the chat row and posts nothing',
    savedCancel.posted.length === 0 && savedCancel.confirming === false
      && savedCancel.question === false, savedCancel);

  const delCurrent2 = await p.evaluate(() => {
    window.__posted.length = 0;
    const items = document.querySelectorAll('#hibody .sec')[0].querySelectorAll('.runitem');
    const item = items[0];
    item.querySelector('.rdel').click();
    item.querySelector('.rconfirm .rdel-confirm').click();
    return window.__posted.slice();
  });
  check('the word Delete asks the host to delete the current chat',
    delCurrent2.length === 1 && delCurrent2[0].type === 'deleteChat'
      && delCurrent2[0].id === '__current__', delCurrent2);

  const delAll = await p.evaluate(() => {
    window.__posted.length = 0;
    const b = document.querySelector('#hibody .runhead .btn-danger');
    b.click();
    const armed = { posted: window.__posted.slice(), label: b.textContent };
    b.click();
    return { armed, after: window.__posted.slice() };
  });
  check('Delete all on Chats arms before it fires', delAll.armed.posted.length === 0,
    delAll.armed);
  check('and says how many it is about to delete', delAll.armed.label === 'Delete all 2?',
    delAll.armed);
  check('the second click deletes all chats',
    delAll.after.length === 1 && delAll.after[0].type === 'deleteAllChats', delAll.after);

  // Switching to Run Records shows the runs and their description.
  await p.evaluate(() => document.getElementById('htab-runs').click());
  await p.waitForTimeout(120);
  const runTab = await p.evaluate(() => ({
    active: (document.querySelector('.htab.on') || {}).textContent || '',
    heading: (document.querySelector('#hibody h4') || {}).textContent || '',
    desc: (document.querySelector('#hibody .note') || {}).textContent || '',
    items: document.querySelectorAll('#hibody .runitem').length,
    deleteAll: !!document.querySelector('#hibody .runhead .btn-danger'),
  }));
  check('the tab switch shows Run Records', runTab.active === 'Run Records' && runTab.items === 1, runTab);
  check('the Run Records tab says what it is',
    runTab.heading === 'Run Records'
      && runTab.desc === 'Records of finished runs — kept for reference, not resumable.',
    runTab);
  check('and keeps Delete all', runTab.deleteAll, runTab);

  // Typing and pressing Enter asks the host; the query is what it sends.
  await p.evaluate(() => {
    const q = document.getElementById('hq');
    q.value = 'saved';
    q.dispatchEvent(new Event('input', { bubbles: true }));
    q.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
  });
  await p.waitForTimeout(80);
  const asked = await p.evaluate(() =>
    window.__posted.filter((m) => m.type === 'historySearch').map((m) => m.query));
  check('Enter asks the host to search', asked.includes('saved'), asked);

  // Results for both kinds, with the match highlighted.
  const results = [
    { kind: 'chat', id: 'c2', title: 'Saved chat', ts: '2026-11-10T10:00:00.000Z',
      snippet: 'the saved answer is here', start: 4, end: 9 },
    { kind: 'run', file: 'r1.jsonl', title: 'a finished run', ts: '2026-11-11T09:00:00.000Z',
      snippet: 'the run said saved too', start: 13, end: 18 },
  ];
  await p.evaluate((r) => window.dispatchEvent(new MessageEvent('message', {
    data: { type: 'historySearchResults', query: 'saved', results: r, truncated: true, scanCapped: false },
  })), results);
  await p.waitForTimeout(150);
  const shown = await p.evaluate(() => ({
    kinds: [...document.querySelectorAll('#hibody .hkind')].map((e) => e.textContent),
    titles: [...document.querySelectorAll('#hibody .hcase')].map((e) => e.textContent),
    marks: [...document.querySelectorAll('#hibody .hsnip mark')].map((e) => e.textContent),
    notes: [...document.querySelectorAll('#hibody .note')].map((e) => e.textContent),
  }));
  check('a chat hit and a run hit are both shown, each saying which it is',
    shown.kinds.join(',') === 'Chat,Run' && shown.titles.includes('Saved chat')
      && shown.titles.includes('a finished run'), shown);
  check('the match is highlighted in the snippet',
    shown.marks.join(',') === 'saved,saved', shown.marks);
  check('a capped search says so', shown.notes.includes('Showing the first 40 matches.'), shown.notes);

  // No matches: the line names the query.
  await p.evaluate(() => window.dispatchEvent(new MessageEvent('message', {
    data: { type: 'historySearchResults', query: 'saved', results: [], truncated: false, scanCapped: false },
  })));
  await p.waitForTimeout(120);
  const none = await p.evaluate(() => ({
    body: (document.getElementById('hibody') || {}).textContent || '',
  }));
  check('no matches says so, naming the query',
    none.body.includes('No matches for') && none.body.includes('saved'), none.body);

  // Clearing the field returns to the active tab's list.
  await p.evaluate(() => {
    const q = document.getElementById('hq');
    q.value = '';
    q.dispatchEvent(new Event('input', { bubbles: true }));
  });
  await p.waitForTimeout(120);
  const cleared = await p.evaluate(() => ({
    heading: (document.querySelector('#hibody h4') || {}).textContent || '',
    items: document.querySelectorAll('#hibody .runitem').length,
  }));
  check('clearing the field returns to the list',
    cleared.heading === 'Run Records' && cleared.items === 1, cleared);
  checkPageClean(p, 'history search');
  await p.close();
}

// The History page is a fixed header (title, search, tabs, description) with
// one scrollable list under it. The founder's screenshot showed the list
// scrolling UNDER the search field and the tabs: the page itself was scrolling,
// because the list was free to grow past the window instead of scrolling inside
// it. Both the Chats list and the search results use this same region.
{
  const chats = [];
  for (let i = 1; i <= 30; i += 1) {
    chats.push({
      id: 'c' + i,
      title: 'Conversation ' + i,
      ts: '2026-11-10T10:00:00.000Z',
      count: 2,
    });
  }
  const p = await page(720, { type: 'history', chats, runs: [] });
  await p.setViewportSize({ width: 720, height: 420 });
  await p.waitForTimeout(150);
  checkPageClean(p, 'history scroll');

  const measure = () => p.evaluate(() => {
    const rect = (n) => {
      const b = n.getBoundingClientRect();
      return { top: b.top, bottom: b.bottom };
    };
    const head = document.querySelector('#historyPage header.shead');
    const search = document.getElementById('hsearch');
    const tabs = document.getElementById('htabs');
    const body = document.getElementById('hibody');
    const first = document.querySelector('#hibody .runitem, #hibody .hresult');
    return {
      head: rect(head),
      search: rect(search),
      tabs: rect(tabs),
      body: rect(body),
      first: first ? rect(first) : null,
      overflow: getComputedStyle(body).overflowY,
      scrolls: body.scrollHeight > body.clientHeight + 1,
      scrollTop: body.scrollTop,
      vh: window.innerHeight,
    };
  });

  const before = await measure();
  check('the list region scrolls',
    before.overflow === 'auto' && before.scrolls === true, before);
  check('its bottom stays inside the window', before.body.bottom <= before.vh + 1, before);
  check('its top sits under the tabs', before.body.top >= before.tabs.bottom - 1, before);

  const pageScrolls = await p.evaluate(() => {
    window.scrollTo(0, 200);
    return window.scrollY;
  });
  check('the page itself does not scroll', pageScrolls === 0, pageScrolls);

  const after = await p.evaluate(() => {
    const body = document.getElementById('hibody');
    body.scrollTop = 120;
    const rect = (n) => {
      const b = n.getBoundingClientRect();
      return { top: b.top, bottom: b.bottom };
    };
    const first = document.querySelector('#hibody .runitem');
    return {
      head: rect(document.querySelector('#historyPage header.shead')),
      search: rect(document.getElementById('hsearch')),
      tabs: rect(document.getElementById('htabs')),
      body: rect(body),
      first: rect(first),
      scrollTop: body.scrollTop,
    };
  });
  check('scrolling the list moves its rows',
    after.scrollTop > 0 && after.first.top < before.first.top, { before, after });
  check('and leaves the title, the search and the tabs where they were',
    after.head.top === before.head.top
      && after.search.top === before.search.top
      && after.tabs.top === before.tabs.top
      && after.body.top === before.body.top, { before, after });

  // The results view is the same region: one fixed header, one scrolling list.
  const results = [];
  for (let i = 1; i <= 30; i += 1) {
    results.push({
      kind: 'chat',
      id: 'c' + i,
      title: 'Conversation ' + i,
      ts: '2026-11-10T10:00:00.000Z',
      snippet: 'a conversation about the term',
      start: 20,
      end: 24,
    });
  }
  await p.evaluate((r) => {
    const q = document.getElementById('hq');
    q.value = 'term';
    window.dispatchEvent(new MessageEvent('message', {
      data: { type: 'historySearchResults', query: 'term', results: r, truncated: false, scanCapped: false },
    }));
  }, results);
  await p.waitForTimeout(150);
  const searchGeo = await measure();
  check('the search results scroll inside the same region',
    searchGeo.overflow === 'auto' && searchGeo.scrolls === true
      && searchGeo.body.bottom <= searchGeo.vh + 1
      && searchGeo.body.top >= searchGeo.tabs.bottom - 1, searchGeo);
  const searchScrolled = await p.evaluate(() => {
    const body = document.getElementById('hibody');
    const tabs = document.getElementById('htabs').getBoundingClientRect().top;
    body.scrollTop = 120;
    return { top: body.scrollTop, tabs };
  });
  check('and scrolling them does not move the tabs',
    searchScrolled.top > 0
      && searchScrolled.tabs === searchGeo.tabs.top, searchScrolled);

  // A window shorter than the fixed block (title, search, tabs) has no room
  // for a full list region, but the page still must not scroll: the controls
  // stay where they are instead of sliding up under the wheel.
  await p.setViewportSize({ width: 720, height: 140 });
  await p.waitForTimeout(80);
  const shortPage = await p.evaluate(() => {
    window.scrollTo(0, 200);
    return window.scrollY;
  });
  check('a very short window still does not scroll the page', shortPage === 0, shortPage);
  await p.close();
}

// D49he: a run record shows each philosopher check, closed by default; the
// summary names the check and opening it shows the exact digest judged.
{
  const p = await page(720);
  await p.evaluate((events) => window.dispatchEvent(new MessageEvent('message', {
    data: { type: 'run', file: '2026-12-16T10-00-00-000Z-r1.jsonl', events },
  })), [
    { kind: 'header', schemaVersion: 1, runId: 'r1', startedAt: '2026-12-16T10:00:00.000Z', task: 'Fix checkout', root: '/tmp/proj' },
    { type: 'observer-check', runId: 'r1', name: 'Aristotle', model: 'anthropic:claude-3-5-haiku-latest',
      action: 'noop', inputTokens: 900, outputTokens: 100,
      digest: 'TASK: Fix checkout\n[tool] read_file checkout.ts done' },
    { type: 'observer-check', runId: 'r1', name: 'Pythagoras', model: 'anthropic:claude-3-5-haiku-latest',
      action: 'guidance', message: 'Check the rounding in discount.', inputTokens: 900, outputTokens: 120,
      digest: 'TASK: Fix checkout\n[tool] read_file pricing.ts done' },
    { type: 'run-completed', runId: 'r1', reason: 'complete', turns: 2, inputTokens: 100, outputTokens: 50, costUsd: 0 },
  ]);
  await p.waitForTimeout(150);
  checkPageClean(p, 'run record observer checks');
  const view = await p.evaluate(() => {
    const items = [...document.querySelectorAll('#hibody details.obscheck')];
    return {
      count: items.length,
      open: items.map((d) => d.open),
      summaries: items.map((d) => d.querySelector('summary')?.textContent || ''),
      digests: items.map((d) => d.querySelector('pre')?.textContent || ''),
    };
  });
  check('each philosopher check has its own entry', view.count === 2, view.count);
  check('the entries start closed', view.open.every((o) => o === false), view.open);
  check('the summary names who checked and what happened',
    view.summaries[0].includes('Aristotle') && view.summaries[0].includes('no intervention')
      && view.summaries[1].includes('Pythagoras') && view.summaries[1].includes('guidance')
      && view.summaries[1].includes('Check the rounding in discount.'), view.summaries);
  check('the digest is exactly what the philosopher saw',
    view.digests[0] === 'TASK: Fix checkout\n[tool] read_file checkout.ts done', view.digests);
  const opened = await p.evaluate(() => {
    const d = document.querySelector('#hibody details.obscheck');
    d.querySelector('summary').click();
    return { open: d.open, h: d.querySelector('pre').getBoundingClientRect().height };
  });
  check('opening a check shows its digest', opened.open === true && opened.h > 0, opened);
  await p.close();
}

await finish('history: empty state, per-row and delete-all, saved chats, title, fold banner');
