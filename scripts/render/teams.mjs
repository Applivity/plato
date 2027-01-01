import { check, page, S, PERSONAS, COLOR_IDS, COLOR_HEX, finish, checkPageClean } from './plib.mjs';

/**
 * M3b checkpoint 2a: the team surface on the real DOM.
 *
 * The host and the page are shared with the VS Code extension, so these
 * assertions are the same contract in both hosts:
 *   - the header chip names the active arrangement (Solo / Duo / Academy);
 *   - the Orchestration section carries the unchanged three cards and copy;
 *   - the council team card renders name, kind, model, colour and powers;
 *   - an observer notice carries that philosopher's colour, and the guidance,
 *     pause and cancel lines read as the product says they do.
 *
 * The team-card block is a regression assertion for a shared defect found in
 * this checkpoint: the host wrapped the payload in `text`, the page read it at
 * the top level, and the card had never rendered.
 */

const post = (p, msg) => p.evaluate((x) => window.dispatchEvent(
  new MessageEvent('message', { data: x }),
), msg);

const council = {
  available: true,
  name: 'Lyceum',
  error: '',
  members: [
    {
      name: 'Aristotle', kind: 'philosopher', model: 'anthropic:claude-sonnet-4-5',
      role: '', persona: 'aristotle', color: 'violet',
      guidance: true, pause: false, cancel: false, maxInterventions: 5,
    },
    {
      name: 'Diogenes', kind: 'philosopher', model: 'anthropic:claude-sonnet-4-5',
      role: '', persona: 'diogenes', color: 'amber',
      guidance: true, pause: false, cancel: false, maxInterventions: 5,
    },
  ],
};

const teamSettings = (mode, duoName = '', academyName = '') => S({
  orchestration: {
    mode,
    personas: PERSONAS,
    colors: COLOR_IDS.map((id, i) => ({ id, hex: COLOR_HEX[i] })),
    roleMaxChars: 1000,
    duo: {
      source: 'default', name: duoName, error: '',
      philosopher: {
        persona: 'aristotle', name: duoName, role: '', model: '', color: 'violet',
        pause: false, cancel: false, maxInterventions: 5,
      },
    },
    academy: { ...council, name: academyName },
  },
});

// A. The header chip names the active arrangement.
{
  for (const [mode, want] of [
    ['solo', '● solo'],
    ['duo', '◐ duo · Aristotle'],
    ['academy', '✧ academy:Lyceum'],
  ]) {
    const p = await page(720, teamSettings(mode, 'Aristotle', 'Lyceum'));
    checkPageClean(p, `chip ${mode}`);
    const chip = await p.evaluate(() => document.getElementById('orchChip').textContent);
    check(`the chip names ${mode}`, chip === want, { chip, want });
    await p.close();
  }
}

// B. The Orchestration section carries the three cards, their copy and their
//    behaviour. Clicking one posts the choice; the host applies it next run.
{
  const p = await page(720, teamSettings('solo'));
  checkPageClean(p, 'orchestration cards');
  const cards = await p.evaluate(() => [...document.querySelectorAll('#sbody .sec-static[data-sec="orchestration"] .mcard')]
    .map((c) => ({
      label: (c.querySelector('.mtitle') || {}).textContent || '',
      desc: (c.querySelector('.mdesc') || {}).textContent || '',
      on: c.classList.contains('on'),
    })));
  check('three team cards render', cards.length === 3, cards);
  check('Solo keeps the shipped copy',
    cards[0] && cards[0].label === 'Solo'
      && cards[0].desc === 'Plato alone. No philosopher watching.', cards);
  check('Duo keeps the shipped copy',
    cards[1] && cards[1].label === 'Duo'
      && cards[1].desc === 'Plato + one philosopher steering the run.', cards);
  check('Academy keeps the shipped copy',
    cards[2] && cards[2].label === 'Academy'
      && cards[2].desc === 'Plato + several philosophers steering the run.', cards);
  check('the active arrangement is the one marked on',
    cards.filter((c) => c.on).length === 1 && cards[0].on === true, cards);

  const posted = await p.evaluate(() => {
    window.__posted.length = 0;
    document.querySelectorAll('#sbody .sec-static[data-sec="orchestration"] .mcard')[2].click();
    return window.__posted.slice();
  });
  check('choosing Academy posts set-orchestration',
    posted.length === 1 && posted[0].type === 'set-orchestration' && posted[0].mode === 'academy',
    posted);
  await p.close();
}

// C. The council card: the observer strip. Every member is named, tagged with
//    its kind, tied to its model, and states the powers it was granted.
{
  const p = await page(720, teamSettings('academy', '', 'Lyceum'));
  checkPageClean(p, 'council card');
  await post(p, {
    type: 'team',
    name: 'Lyceum',
    members: [
      { name: 'Aristotle', kind: 'philosopher', model: 'anthropic:claude-sonnet-4-5', color: '#b48ad4', tiers: ['guidance'] },
      { name: 'Diogenes', kind: 'philosopher', model: 'anthropic:claude-sonnet-4-5', color: '#d9a441', tiers: ['guidance', 'pause', 'cancel'] },
    ],
  });
  await p.waitForTimeout(200);
  const card = await p.evaluate(() => {
    const c = document.querySelector('.team-card');
    if (!c) return null;
    return {
      name: (c.querySelector('.team-name') || {}).textContent || '',
      rows: [...c.querySelectorAll('.team-member')].map((r) => ({
        name: (r.querySelector('.tm-name') || {}).textContent || '',
        kind: (r.querySelector('.tm-kind') || {}).textContent || '',
        model: (r.querySelector('.tm-model') || {}).textContent || '',
        tiers: [...r.querySelectorAll('.tm-tier')].map((t) => t.textContent),
        dot: !!r.querySelector('.tdot'),
      })),
    };
  });
  check('the council card renders', card !== null, card);
  check('its heading is simply Team', card && card.name === 'Team', card);
  check('it lists every member',
    card && card.rows.map((r) => r.name).join(',') === 'Aristotle,Diogenes', card);
  check('every member is tagged as an observer',
    card && card.rows.every((r) => r.kind === 'philosopher'
      && r.model === 'anthropic:claude-sonnet-4-5'), card);
  check('every member carries its colour dot',
    card && card.rows.every((r) => r.dot), card);
  check('the powers are stated per member',
    card
      && card.rows[0].tiers.join(',') === 'guidance'
      && card.rows[1].tiers.join(',') === 'guidance,pause,cancel', card);
  const hasUnnamed = await p.evaluate(() => document.body.innerText.includes('unnamed'));
  check('the card never says unnamed', hasUnnamed === false, hasUnnamed);
  // D49lc: any name still renders the same plain heading.
  await post(p, { type: 'team', name: '', members: [] });
  await p.waitForTimeout(160);
  const emptyName = await p.evaluate(() => {
    const cards = document.querySelectorAll('.team-card .team-name');
    return cards.length ? cards[cards.length - 1].textContent : null;
  });
  check('an empty team name reads just Team', emptyName === 'Team', emptyName);
  await p.close();
}

// C2. D49lc: an Academy with no name shows the default name "Lyceum" as the
//     value of the Academy name field (not only as a placeholder).
{
  const fixture = teamSettings('academy', '', '');
  const p = await page(720, fixture);
  checkPageClean(p, 'default academy name');
  const f = await p.evaluate(() => {
    const nameIn = document.querySelector('.dname');
    return { value: nameIn.value, placeholder: nameIn.placeholder };
  });
  check('an unnamed Academy file shows Lyceum as the name value',
    f.value === 'Lyceum', f);
  check('the placeholder stays Lyceum', f.placeholder === 'Lyceum', f);
  await p.close();
}

// D. The observer notices: each philosopher's lines carry its colour and the
//    product's own wording for guidance, pause and cancel.
{
  const p = await page(720, teamSettings('duo', 'Aristotle'));
  checkPageClean(p, 'observer notices');
  for (const [text, hex] of [
    ['[Aristotle] watching — anthropic:claude-sonnet-4-5', '#b48ad4'],
    ['[Aristotle] guidance: Cite the file you read.', '#b48ad4'],
    ['[Aristotle] paused the run', '#b48ad4'],
    ['[Aristotle] cancelled the run', '#b48ad4'],
    ['[Diogenes] guidance: Name the invariant.', '#d9a441'],
  ]) {
    await post(p, { type: 'notice', text, meta: { color: hex } });
  }
  await p.waitForTimeout(250);
  const lines = await p.evaluate(() => [...document.querySelectorAll('#log .msg.philosopher')].map((e) => ({
    text: e.textContent,
    dot: !!e.querySelector('.pdot'),
    accent: e.style.getPropertyValue('--accent'),
    who: (e.querySelector('.who') || {}).textContent || '',
  })));
  check('every observer line renders as a philosopher notice', lines.length === 5, lines);
  check('each carries its colour dot', lines.every((l) => l.dot), lines);
  check('each carries that philosopher\'s accent',
    lines[0].accent === '#b48ad4' && lines[4].accent === '#d9a441', lines);
  check('the names are visible in the line, not a generic speaker label',
    lines.every((l) => l.who === '')
      && lines[1].text.includes('[Aristotle] guidance: Cite the file you read.'), lines);
  check('guidance, pause and cancel read as the product says',
    lines.map((l) => l.text).join('\n').includes('[Aristotle] paused the run')
      && lines.map((l) => l.text).join('\n').includes('[Aristotle] cancelled the run'), lines);
  await p.close();
}

// E. D49hb: the compact-model tip in Settings. Shown under the model picker
//    while a philosopher still runs on Plato's model; gone once the suggested
//    compact model is chosen; never in Solo.
{
  const core = await import('../../packages/core/dist/src/index.js');
  const tip = core.compactModelTip('anthropic:claude-sonnet-4-5', [
    'claude-sonnet-4-5', 'claude-3-5-haiku-latest',
  ]);
  check('core produces the locked compact-model tip',
    tip !== null
      && tip.text
        === '\u{1F4A1} Tip: Choose Claude Haiku from your model list to cut review tokens by ~75% while keeping Sonnet focused on the code.',
    tip);

  // Duo, empty philosopher model ("same as Plato"): the tip sits right under
  // the philosopher card, in its own styled callout.
  const duo = teamSettings('duo', 'Aristotle');
  duo.defaultModel = 'anthropic:claude-sonnet-4-5';
  duo.orchestration.compactTip = tip;
  const p1 = await page(720, duo);
  checkPageClean(p1, 'duo compact tip');
  const shown = await p1.evaluate(() => {
    const cards = [...document.querySelectorAll('[data-sec="orchestration"] .mrow')];
    const tips = [...document.querySelectorAll('[data-sec="orchestration"] .modeltip')];
    return {
      count: tips.length,
      text: tips[0] ? tips[0].textContent : '',
      afterCard: tips.length === 1 && cards.length > 0
        && !!(cards[0].compareDocumentPosition(tips[0]) & Node.DOCUMENT_POSITION_FOLLOWING),
      border: tips[0] ? getComputedStyle(tips[0]).borderLeftWidth : '',
    };
  });
  check('Duo shows the tip once, after the philosopher card',
    shown.count === 1 && shown.afterCard && shown.text === tip.text, shown);
  check('the tip is a styled callout, not raw text', shown.border === '3px', shown);
  await p1.close();

  const duoTaken = teamSettings('duo', 'Aristotle');
  duoTaken.defaultModel = 'anthropic:claude-sonnet-4-5';
  duoTaken.orchestration.compactTip = tip;
  duoTaken.orchestration.duo.philosopher.model = 'anthropic:claude-3-5-haiku-latest';
  const p2 = await page(720, duoTaken);
  checkPageClean(p2, 'duo compact tip hidden');
  const hidden = await p2.evaluate(
    () => document.querySelectorAll('[data-sec="orchestration"] .modeltip').length);
  check('Duo hides the tip once the philosopher uses the suggested model',
    hidden === 0, hidden);
  await p2.close();

  // Academy: one tip under the council's pickers; hidden once every
  // philosopher has moved off Plato's model.
  const acad = teamSettings('academy', '', 'Lyceum');
  acad.defaultModel = 'anthropic:claude-sonnet-4-5';
  acad.orchestration.compactTip = tip;
  const p3 = await page(720, acad);
  checkPageClean(p3, 'academy compact tip');
  const acadCount = await p3.evaluate(
    () => document.querySelectorAll('[data-sec="orchestration"] .modeltip').length);
  check('Academy shows the tip once', acadCount === 1, acadCount);
  await p3.close();

  const acadMoved = teamSettings('academy', '', 'Lyceum');
  acadMoved.defaultModel = 'anthropic:claude-sonnet-4-5';
  acadMoved.orchestration.compactTip = tip;
  acadMoved.orchestration.academy.members = council.members.map(
    (m) => ({ ...m, model: 'anthropic:claude-3-5-haiku-latest' }));
  const p4 = await page(720, acadMoved);
  checkPageClean(p4, 'academy compact tip hidden');
  const acadHidden = await p4.evaluate(
    () => document.querySelectorAll('[data-sec="orchestration"] .modeltip').length);
  check('Academy hides the tip when every philosopher has moved off Plato\'s model',
    acadHidden === 0, acadHidden);
  await p4.close();

  const solo = teamSettings('solo');
  solo.defaultModel = 'anthropic:claude-sonnet-4-5';
  solo.orchestration.compactTip = tip;
  const p5 = await page(720, solo);
  checkPageClean(p5, 'solo compact tip');
  const soloCount = await p5.evaluate(
    () => document.querySelectorAll('[data-sec="orchestration"] .modeltip').length);
  check('Solo never shows the tip', soloCount === 0, soloCount);
  await p5.close();
}

// F. D49kr: the "Project rules" block — plain heading, a small gap before the
//    "?", a short tooltip, and the plain default status line.
{
  const p = await page(720, S({
    workers: { noRoot: false, plato: 'default', agentsFile: null },
  }));
  checkPageClean(p, 'project rules');
  const r = await p.evaluate(() => {
    const h = document.querySelector('.workers-head');
    const help = h ? h.querySelector('.help') : null;
    const range = document.createRange();
    range.selectNodeContents(h.firstChild);
    const tr = range.getBoundingClientRect();
    const br = help ? help.getBoundingClientRect() : { left: 0 };
    help.dispatchEvent(new MouseEvent('mouseenter', { bubbles: true, clientX: 10, clientY: 10 }));
    const tip = document.getElementById('helpTip');
    const tipText = tip ? tip.textContent : '';
    const pst = document.querySelector('.workers .pst');
    // A different help icon keeps its own layout (no heading flex rule).
    const other = document.querySelector('.duo .help');
    return {
      head: h ? h.textContent.trim() : '',
      gap: +(br.left - tr.right).toFixed(1),
      flex: h ? getComputedStyle(h).display : '',
      tipText,
      pst: pst ? pst.textContent : '',
      otherHidden: other ? getComputedStyle(other).display : '',
    };
  });
  check('the heading reads Project rules', r.head === 'Project rules?', r);
  check('the "?" has a small left gap (6px)', r.gap === 6, r);
  check('the heading lays out with flex',
    r.flex === 'flex', r);
  check('the tooltip is the short plain sentence',
    r.tipText === 'Rules for Plato in this project. PLATO.md is yours to edit; '
      + 'AGENTS.md and CLAUDE.md are read too when present.', r);
  check('the default status reads Default rules — no PLATO.md in this project yet.',
    r.pst === 'Default rules — no PLATO.md in this project yet.', r);
  await p.close();
}

// G. D49kw: choosing Academy just works, like Duo — no confirm dialog. With
//    no ACADEMY.yaml the card still posts set-orchestration at once (the host
//    writes the default Academy and switches in the same step).
{
  for (const [tag, available] of [['missing', false], ['present', true]]) {
    const fixture = teamSettings('solo');
    if (!available) {
      fixture.orchestration.academy = { available: false, name: '', members: [], error: '' };
    }
    const p = await page(720, fixture);
    checkPageClean(p, 'academy click ' + tag);
    const none = await p.evaluate(() => ({
      confirm: document.querySelectorAll('.acconfirm').length,
      buttons: document.querySelectorAll('[data-sec="orchestration"] .mcard ~ button').length,
      cards: document.querySelectorAll('[data-sec="orchestration"] .mcard').length,
    }));
    check(`Academy click (${tag}): no confirm dialog or extra buttons exist`,
      none.confirm === 0 && none.buttons === 0 && none.cards === 3, none);
    await p.evaluate(() => window.__posted.length = 0);
    await p.evaluate(() => {
      document.querySelectorAll('[data-sec="orchestration"] .mcard')[2].click();
    });
    await p.waitForTimeout(100);
    const posted = await p.evaluate(() => window.__posted.slice());
    check(`Academy click (${tag}): posts set-orchestration academy at once`,
      posted.length === 1 && posted[0].type === 'set-orchestration'
        && posted[0].mode === 'academy' && Object.keys(posted[0]).length === 2,
      posted);
    await p.close();
  }
}

// G2. D49kw: the Academy copy names the Academy, never "council" — mode card
//     description, name field, tooltips and footer note.
{
  for (const mode of ['solo', 'duo', 'academy']) {
    const fixture = teamSettings(mode, mode === 'duo' ? 'Aristotle' : '', 'Lyceum');
    const p = await page(720, fixture);
    checkPageClean(p, 'no council word ' + mode);
    const bad = await p.evaluate(() => {
      const t = document.body.innerText;
      const m = /[^\n]*council[^\n]*/i.exec(t);
      return m ? m[0] : '';
    });
    check(`${mode}: the Settings page never shows the word council`, bad === '', bad);
    if (mode === 'academy') {
      const c = await p.evaluate(() => {
        const lab = document.querySelector('.dfields .fld > label');
        const removes = [...document.querySelectorAll('.duo .mhead .btn-danger')];
        if (removes[0]) {
          removes[0].dispatchEvent(new MouseEvent('mouseenter', { bubbles: true, clientX: 5, clientY: 5 }));
        }
        const tip = document.getElementById('helpTip');
        return {
          label: lab ? lab.textContent : '',
          floorTip: tip ? tip.textContent : '',
          note: [...document.querySelectorAll('.duo > .note')].map((e) => e.textContent).join(' '),
        };
      });
      check('the name field is labelled Academy name', c.label === 'Academy name?', c);
      check('the floor remove tooltip names the Academy',
        c.floorTip === 'Academy keeps at least two philosophers.', c);
      check('the footer note names the Academy',
        c.note.includes('Academy keeps 2 to 5 philosophers') && c.note.includes('Plato is the doer'), c);
    }
    await p.close();
  }

  // Three philosophers: Remove is live and its tooltip names the Academy.
  const three = teamSettings('academy', '', 'Lyceum');
  three.orchestration.academy.members = council.members.concat([{
    name: 'Pythagoras', kind: 'philosopher', model: 'anthropic:claude-sonnet-4-5',
    role: '', persona: 'pythagoras', color: 'teal',
    guidance: true, pause: false, cancel: false, maxInterventions: 5,
  }]);
  const p = await page(720, three);
  checkPageClean(p, 'remove tooltip');
  const tipText = await p.evaluate(() => {
    const b = document.querySelector('.duo .mhead .btn-danger');
    b.dispatchEvent(new MouseEvent('mouseenter', { bubbles: true, clientX: 5, clientY: 5 }));
    const t = document.getElementById('helpTip');
    return t ? t.textContent : '';
  });
  check('the remove tooltip reads Remove this philosopher from the Academy.',
    tipText === 'Remove this philosopher from the Academy.', tipText);
  await p.close();
}

// H. D49kr: a background settings payload repaints the header chip at once.
{
  const p = await page(720, { ...S({ open: false }) });
  checkPageClean(p, 'background chip');
  const before = await p.evaluate(() => document.getElementById('orchChip').textContent);
  await post(p, {
    type: 'settings', open: false, connections: [],
    orchestration: {
      mode: 'duo', personas: PERSONAS, colors: [], roleMaxChars: 1000,
      duo: { source: 'default', name: 'Aristotle', error: '', philosopher: {} },
      academy: { available: false, name: '', members: [], error: '' },
    },
  });
  await p.waitForTimeout(160);
  const after = await p.evaluate(() => document.getElementById('orchChip').textContent);
  check('a background settings payload updates the header chip',
    before === '● solo' && after === '◐ duo · Aristotle', { before, after });
  const stillChat = await p.evaluate(
    () => !document.body.classList.contains('show-settings'));
  check('and it does not leave the chat', stillChat === true, { stillChat });
  await p.close();
}

// I. D49kr: the Academy editor alignment — labels share one size and weight,
//    and the controls share one height and left edge.
{
  const acad = teamSettings('academy', '', 'Lyceum');
  acad.modelItems = [
    { value: 'anthropic:claude-sonnet-4-5', label: 'claude-sonnet-4-5' },
    { value: 'anthropic:claude-haiku-4.5', label: 'claude-haiku-4.5' },
  ];
  acad.defaultModel = 'anthropic:claude-haiku-4.5';
  const p = await page(720, acad);
  await post(p, {
    type: 'models', hasConnections: true, items: acad.modelItems,
    effectiveModel: 'anthropic:claude-sonnet-4-5', reasoningCapable: false,
    reasoning: 'off', orchestration: 'academy', duo: acad.orchestration.duo,
    academy: acad.orchestration.academy,
    compaction: { mode: 'auto', threshold: 0.8 },
  });
  await p.waitForTimeout(180);
  checkPageClean(p, 'academy alignment');
  const r = await p.evaluate(() => {
    const css = (e) => { const s = getComputedStyle(e); return { fs: s.fontSize, fw: s.fontWeight }; };
    const labels = {
      council: css(document.querySelector('.dfields .fld > label')),
      doer: css(document.querySelector('.doer-label')),
      field: css(document.querySelector('.duo .mrow .fld > label')),
    };
    const box = (e) => { const b = e.getBoundingClientRect(); return { left: +b.left.toFixed(1), height: +b.height.toFixed(1) }; };
    const name = document.querySelector('.dname');
    const selects = [...document.querySelectorAll('.duo .mrow .fld select.ctl')];
    const controls = {
      name: box(name),
      persona: box(selects[0]),
      model: box(selects[selects.length - 1]),
    };
    const doerRow = document.querySelector('.doer-row');
    const doerLabel = doerRow.querySelector('.doer-label');
    const doerHelp = doerLabel ? doerLabel.querySelector('.help') : null;
    let doerTip = null;
    if (doerHelp) {
      doerHelp.dispatchEvent(new MouseEvent('mouseenter', { bubbles: true }));
      const t = document.getElementById('helpTip');
      doerTip = t ? t.textContent : null;
      doerHelp.dispatchEvent(new MouseEvent('mouseleave', { bubbles: true }));
    }
    return {
      labels,
      controls,
      doerLeft: +doerRow.getBoundingClientRect().left.toFixed(1),
      doerLabelText: doerLabel
        ? [...doerLabel.childNodes].filter((n) => n.nodeType === 3)
          .map((n) => n.textContent).join('')
        : '',
      doerName: (doerRow.querySelector('.doer-name') || {}).textContent || '',
      doerHelp: !!doerHelp,
      doerTip,
      doerHint: !!doerRow.querySelector('.doer-hint'),
    };
  });
  check('all labels share one font size and weight',
    r.labels.council.fs === r.labels.doer.fs
      && r.labels.doer.fs === r.labels.field.fs
      && r.labels.council.fw === r.labels.doer.fw
      && r.labels.doer.fw === r.labels.field.fw, r.labels);
  check('labels read 11.5px, normal weight', r.labels.doer.fs === '11.5px' && r.labels.doer.fw === '400', r.labels);
  check('the council name box and the dropdowns share one height',
    r.controls.name.height === r.controls.persona.height
      && r.controls.name.height === r.controls.model.height, r.controls);
  check('and one left edge with the doer row',
    r.controls.name.left === r.controls.persona.left
      && r.controls.name.left === r.controls.model.left
      && r.controls.name.left === r.doerLeft, r);
  check('the doer row reads label, "?" help icon and model on one line',
    r.doerLabelText === 'Plato’s model' && r.doerName === 'claude-sonnet-4-5'
      && r.doerHelp === true && r.doerHint === false, r);
  check('the "?" icon explains where the model is changed',
    r.doerTip === 'Plato’s model can be changed in the chat window.', r);
  await p.close();
}

// J. D49kz: a background settings refresh (the host posts one when Copilot
//    validation finishes) re-renders the open pane in place without losing
//    what the user was typing or where the caret was.
{
  const acad = teamSettings('academy', '', 'Lyceum');
  const p = await page(720, acad);
  checkPageClean(p, 'typed state');
  const before = await p.evaluate(() => {
    const nameIn = document.querySelector('.dname');
    nameIn.focus();
    nameIn.value = 'My Academy';
    nameIn.setSelectionRange(3, 3);
    nameIn.dispatchEvent(new Event('input', { bubbles: true }));
    const roleIn = document.querySelector('.duo .mrow .rolearea');
    roleIn.focus();
    roleIn.value = 'Draft role text';
    roleIn.dispatchEvent(new Event('input', { bubbles: true }));
    nameIn.focus();
    nameIn.setSelectionRange(2, 5);
    return {
      name: nameIn.value,
      role: roleIn.value,
      active: document.activeElement === nameIn,
      sel: [nameIn.selectionStart, nameIn.selectionEnd],
    };
  });
  // The refresh carries the host's own (unsaved) values.
  await post(p, { ...teamSettings('academy', '', 'Lyceum'), open: false });
  await p.waitForTimeout(220);
  const after = await p.evaluate(() => {
    const nameIn = document.querySelector('.dname');
    const roleIn = document.querySelector('.duo .mrow .rolearea');
    return {
      name: nameIn.value,
      role: roleIn.value,
      focused: document.activeElement === nameIn,
      sel: [nameIn.selectionStart, nameIn.selectionEnd],
      stillOpen: document.body.classList.contains('show-settings'),
    };
  });
  check('the typed Academy name survives a background refresh',
    before.name === 'My Academy' && after.name === 'My Academy', { before, after });
  check('the typed role text survives a background refresh',
    after.role === 'Draft role text', after);
  check('the focused field keeps focus and its caret',
    before.active === true && after.focused === true
      && after.sel[0] === 2 && after.sel[1] === 5, { before, after });
  check('and the pane stays open',
    after.stillOpen === true, after);
  checkPageClean(p, 'typed state refresh');
  await p.close();
}

await finish('teams: chip, orchestration cards, council card, observer notices, compact tip, project rules, Academy click, Academy copy, background chip, alignment, typed state');
