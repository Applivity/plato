import { check, page, finish } from './plib.mjs';

/**
 * D49kr/D49kz: one model picker for Plato, one for each philosopher.
 *
 * - Duo and Academy no longer carry a second Plato's-model dropdown. The
 *   composer picker is the only control; the Settings block shows a read-only
 *   muted line (label with a "?" help icon, then the current model) that
 *   repaints when the chat picker changes the model.
 * - The Duo philosopher's Model dropdown lists the same real model names as
 *   Academy (no "(same as Plato)" option). With no model stored in DUO.yaml it
 *   shows Plato's current model as the selected value; picking a model posts
 *   save-duo with that model; leaving it untouched posts nothing.
 */

const ITEMS = [
  { value: 'anthropic:claude-sonnet-4-5', label: 'Claude Sonnet 4.5' },
  { value: 'anthropic:claude-haiku-4.5', label: 'claude-haiku-4.5' },
  { value: 'openai:gpt-5', label: 'GPT-5' },
];
const P = [{ id: 'aristotle', name: 'Aristotle', epithet: 'the empiricist', role: 'R1' }];
const MEMBERS = [{
  name: 'Aristotle', kind: 'philosopher', model: 'anthropic:claude-sonnet-4-5',
  role: 'R1', persona: 'aristotle', color: 'violet', guidance: true,
  pause: false, cancel: false, maxInterventions: 5,
}];
const D = (model = '') => ({
  source: model ? 'file' : 'default', name: '', error: '',
  philosopher: {
    persona: 'aristotle', name: '', role: '', model, color: 'violet',
    pause: false, cancel: false, maxInterventions: 5,
  },
});
const models = (eff, duoModel = '') => ({
  type: 'models', hasConnections: true, items: ITEMS, effectiveModel: eff,
  reasoningCapable: true, reasoning: 'off', orchestration: 'duo', duo: D(duoModel),
  academy: { available: true, name: 'Lyceum', error: '', members: MEMBERS },
  compaction: { mode: 'auto', threshold: 0.8 },
});
const settings = (mode, duoModel = '', defaultModel = 'openai:gpt-5',
  items = ITEMS) => ({
  type: 'settings', open: true, modelItems: items, defaultModel,
  connections: [], presets: [],
  workers: { noRoot: false, plato: 'global', agentsFile: null },
  orchestration: {
    mode, personas: P, colors: [{ id: 'violet', hex: '#b48ad4' }], roleMaxChars: 1000,
    duo: D(duoModel), academy: { available: true, name: 'Lyceum', error: '', members: MEMBERS },
  },
  compaction: { mode: 'auto', threshold: 0.8 },
});
const post = (p, x) => p.evaluate((d) => window.dispatchEvent(
  new MessageEvent('message', { data: d }),
), x);

const DOER_HELP = 'Plato\u2019s model can be changed in the chat window.';
const doerLine = (p) => p.evaluate(() => {
  const row = document.querySelector('.doer-row');
  if (!row) return null;
  const labelEl = row.querySelector('.doer-label');
  const help = labelEl ? labelEl.querySelector('.help') : null;
  let helpTip = null;
  if (help) {
    help.dispatchEvent(new MouseEvent('mouseenter', { bubbles: true }));
    const t = document.getElementById('helpTip');
    helpTip = t ? t.textContent : null;
    help.dispatchEvent(new MouseEvent('mouseleave', { bubbles: true }));
  }
  // The label's own words, without the "?" button that rides beside them.
  const labelText = labelEl
    ? [...labelEl.childNodes].filter((n) => n.nodeType === 3)
      .map((n) => n.textContent).join('')
    : '';
  return {
    label: labelText,
    name: (row.querySelector('.doer-name') || {}).textContent || '',
    hint: !!row.querySelector('.doer-hint'),
    rowText: row.textContent,
    select: !!row.querySelector('select'),
    help: !!help,
    helpTip,
  };
});

// A. Duo and Academy: the read-only Plato's model line follows the composer.
for (const mode of ['duo', 'academy']) {
  const p = await page(620);
  await post(p, models('openai:gpt-5'));
  await post(p, settings(mode));
  await p.waitForTimeout(280);

  const line = await doerLine(p);
  check(mode + ': the read-only line is drawn', line !== null, line);
  check(mode + ': the label is Plato’s model', line && line.label === 'Plato\u2019s model', line);
  check(mode + ': it names the current model', line && line.name === 'GPT-5', line);
  check(mode + ': the label carries a "?" help icon with the plain sentence',
    line && line.help === true && line.helpTip === DOER_HELP, line);
  check(mode + ': no inline hint words remain',
    line && line.hint === false && !line.rowText.includes('changed in the chat window'), line);
  check(mode + ': there is no second dropdown',
    line && line.select === false, line);
  check(mode + ': the Settings page posts no model message',
    await p.evaluate(() => (window.__posted || []).filter((m) => m.type === 'model').length) === 0,
    await p.evaluate(() => window.__posted));

  // The composer picker changes the model: the host echoes it; the line follows.
  await post(p, models('anthropic:claude-haiku-4.5'));
  await p.waitForTimeout(180);
  const followed = await doerLine(p);
  check(mode + ': the line follows the chat picker',
    followed && followed.name === 'claude-haiku-4.5', followed);

  // Host-authoritative model wins, as it does for the composer label.
  await post(p, models('anthropic:claude-sonnet-4-5'));
  await p.waitForTimeout(160);
  const adopted = await doerLine(p);
  check(mode + ': the line adopts a host-authoritative model',
    adopted && adopted.name === 'Claude Sonnet 4.5', adopted);
  await p.close();
}

// B. The Duo philosopher's Model dropdown lists real model names, shows the
//    model that will actually run, and stores a pick explicitly.
const modelSelect = (p) => p.evaluate(() => {
  const card = document.querySelector('.duo .mrow');
  if (!card) return null;
  const sels = [...card.querySelectorAll('.fld select.ctl')];
  const sel = sels[sels.length - 1];
  if (!sel) return null;
  return {
    options: [...sel.options].map((o) => ({ value: o.value, label: o.textContent })),
    value: sel.value,
    label: sel.options[sel.selectedIndex] ? sel.options[sel.selectedIndex].textContent : '',
  };
});

{
  // DUO.yaml stores no model: follows Plato; Plato's current model is selected.
  const p = await page(720);
  await post(p, models('openai:gpt-5'));
  await post(p, settings('duo', ''));
  await p.waitForTimeout(280);
  const sel = await modelSelect(p);
  check('Duo: the Model dropdown is drawn', sel !== null, sel);
  check('Duo: it lists the real model names (same items as Academy)',
    sel && sel.options.map((o) => o.label).join(',')
      === 'Claude Sonnet 4.5,claude-haiku-4.5,GPT-5', sel);
  check('Duo: there is no "(same as Plato)" option',
    sel && !sel.options.some((o) => /same as Plato/i.test(o.label) || o.value === ''), sel);
  check('Duo: with no stored model, Plato’s current model is selected',
    sel && sel.value === 'openai:gpt-5' && sel.label === 'GPT-5', sel);
  check('Duo: rendering the untouched dropdown posts nothing',
    await p.evaluate(() => (window.__posted || []).filter((m) => m.type === 'save-duo').length) === 0,
    await p.evaluate(() => window.__posted));

  // Picking a model stores it explicitly in DUO.yaml.
  await p.evaluate(() => {
    const card = document.querySelector('.duo .mrow');
    const sels = [...card.querySelectorAll('.fld select.ctl')];
    const sel = sels[sels.length - 1];
    sel.value = 'anthropic:claude-haiku-4.5';
    sel.dispatchEvent(new Event('change', { bubbles: true }));
  });
  await p.waitForTimeout(120);
  const posted = await p.evaluate(() => (window.__posted || []).filter((m) => m.type === 'save-duo'));
  check('Duo: picking a model posts save-duo with that model explicitly',
    posted.length === 1 && posted[0].philosopher?.model === 'anthropic:claude-haiku-4.5', posted);
  await p.close();
}

{
  // DUO.yaml stores its own model: that model is selected.
  const p = await page(720);
  await post(p, models('openai:gpt-5'));
  await post(p, settings('duo', 'anthropic:claude-sonnet-4-5'));
  await p.waitForTimeout(280);
  const sel = await modelSelect(p);
  check('Duo: a stored model is the selected value',
    sel && sel.value === 'anthropic:claude-sonnet-4-5' && sel.label === 'Claude Sonnet 4.5', sel);
  await p.close();
}

{
  // Plato's current model is not in the list: it is added, as Academy does.
  const p = await page(720);
  const short = ITEMS.slice(0, 1);
  await post(p, models('anthropic:custom-1'));
  await post(p, settings('duo', '', 'anthropic:custom-1', short));
  await p.waitForTimeout(280);
  const sel = await modelSelect(p);
  check('Duo: a model missing from the list is added and selected',
    sel && sel.options.some((o) => o.value === 'anthropic:custom-1')
      && sel.options[0].value === 'anthropic:custom-1' && sel.value === 'anthropic:custom-1', sel);
  await p.close();
}

console.log('');
await finish('model sync');
