import { check, page, openAll, finish, checkPageClean, S } from './plib.mjs';

/**
 * D49bc: the Protected files section — the panel half of D45c.
 *
 * The section exists because the list lived only in settings.json, and the
 * assertions below are about the things that must not go wrong in a UI that
 * edits a SECURITY list:
 *
 * 1. **The built-in names are shown and cannot be removed.** They appear, so the
 *    user can see what is protected without reading a document, and they carry
 *    no Remove — because removing `.env` everywhere is a silent hole.
 * 2. **It is the only list.** D49jy removed the "Shown without hiding" allow
 *    list and its file picker from the product: the section has one list, the
 *    protected names, with one typed Add name control.
 *
 * What this does NOT prove: that an entry does anything. The matching, and the
 * refusal of an entry that could never match, are core's — `secretReveal.test.ts`
 * covers both, and `secrets.test.ts` covers the matcher.
 */

const section = (p) => p.evaluate(() => {
  const sec = [...document.querySelectorAll('#sbody .sec')]
    .find((s) => (s.getAttribute('data-sec') || '') === 'secrets');
  if (!sec) return null;
  const blocks = [...sec.querySelectorAll('.pblock')];
  return {
    title: sec.querySelector('summary').textContent.trim(),
    help: sec.querySelector('.shelp').textContent,
    blocks: blocks.map((b) => ({
      label: (b.querySelector('.slabel') || {}).textContent,
      help: (b.querySelector('.shelp') || {}).textContent,
      rows: [...b.querySelectorAll('.plist-row')].map((r) => ({
        name: (r.querySelector('.plist-name') || {}).textContent,
        tag: (r.querySelector('.plist-tag') || {}).textContent || null,
        buttons: [...r.querySelectorAll('button')].map((x) => x.textContent),
      })),
      placeholder: (b.querySelector('input') || {}).placeholder,
      // D49iu: a name is typed, a file is picked — only the name list has a field.
      hasInput: !!b.querySelector('input'),
      addLabel: [...b.querySelectorAll('button')].map((x) => x.textContent).pop(),
      note: (b.querySelector('.note') || {}).textContent || null,
    })),
  };
});

const WITH_LISTS = S({
  secrets: {
    builtin: ['keystore.properties', 'local.properties', '.env', '.env.*', '*.keystore', '*.jks', 'secrets.*'],
    extra: ['*.pem'],
  },
});

// A. The section is there, named in its header, and explains itself.
{
  const p = await page(720, WITH_LISTS);
  await openAll(p);
  const s = await section(p);
  check('the section exists', s !== null, s);
  check('its header names it', /^Protected files/.test(s.title), s.title);
  // The count is in the header so a collapsed section still answers "how much is
  // protected?" — eight names, built-in plus the user's own.
  check('the header carries the count', /8 protected/.test(s.title), s.title);
  // D49iu: the founder asked for the long paragraph to be shortened, so it is
  // two plain sentences: what Plato hides and how, and that a command cannot
  // print a value either.
  check('it explains what Plato does with these files',
    /hides the values in these files/.test(s.help) && /placeholder/.test(s.help), s.help);
  check('and it stays short',
    s.help.length < 260 && !/stay in memory/.test(s.help), s.help);
  checkPageClean(p, 'section');
  await p.close();
}

// B. ONE list: the protected names; the allow list and its picker are gone.
{
  const p = await page(720, WITH_LISTS);
  await openAll(p);
  const s = await section(p);
  const [names] = s.blocks;
  check('there is one list', s.blocks.length === 1, s.blocks.length);
  check('it holds names', names.label === 'Protected names', names.label);
  check('the names help allows a wildcard at the ends',
    /\*/.test(names.help) && /start or the end/.test(names.help), names.help);
  check('the list has the typed Add name field',
    names.hasInput === true && names.addLabel === 'Add name',
    [names.hasInput, names.addLabel]);
  const text = await p.evaluate(() => {
    const sec = [...document.querySelectorAll('#sbody .sec')]
      .find((x) => x.getAttribute('data-sec') === 'secrets');
    return sec.textContent;
  });
  check('the allow list heading and help are gone',
    !text.includes('Shown without hiding')
      && !text.includes('does not hide the values in these files')
      && !text.includes('Add file'), text.slice(0, 200));
  checkPageClean(p, 'one list');
  await p.close();
}

// C. THE ONE THAT MATTERS MOST: a built-in name has no Remove.
{
  const p = await page(720, WITH_LISTS);
  await openAll(p);
  const s = await section(p);
  const rows = s.blocks[0].rows;
  const builtin = rows.filter((r) => r.tag === 'built in');
  const mine = rows.filter((r) => r.tag === null);
  check('every built-in name is shown', builtin.length === 7, builtin.map((r) => r.name));
  check('and none of them can be removed', builtin.every((r) => r.buttons.length === 0), builtin);
  check('so the row says why instead of looking broken',
    builtin.every((r) => r.tag === 'built in'), builtin.map((r) => r.tag));
  check('a name the user added CAN be removed',
    mine.length === 1 && mine[0].buttons.join('|') === 'Remove', mine);
  checkPageClean(p, 'built-ins');
  await p.close();
}

// D. Removing posts the value, and the removed allow-list messages are never sent.
{
  const p = await page(720, WITH_LISTS);
  await openAll(p);
  await p.evaluate(() => window.__posted.length = 0);
  await p.evaluate(() => {
    const sec = [...document.querySelectorAll('#sbody .sec')]
      .find((s) => s.getAttribute('data-sec') === 'secrets');
    const rows = [...sec.querySelectorAll('.plist-row')];
    rows[rows.length - 1].querySelector('button').click();
  });
  await p.waitForTimeout(200);
  const all = await p.evaluate(() => window.__posted);
  check('removing a protected name posts it',
    all.some((m) => m.type === 'secrets-remove-name' && m.value === '*.pem'), all);
  check('no allow-list remove message is ever posted',
    !all.some((m) => m.type === 'secrets-remove-allow'), all);
  checkPageClean(p, 'remove');
  await p.close();
}

// E. Adding posts what the user typed, and clears the box so the next entry
//    does not start from a stale value.
{
  const p = await page(720, WITH_LISTS);
  await openAll(p);
  await p.evaluate(() => window.__posted.length = 0);
  const cleared = await p.evaluate(async () => {
    const sec = [...document.querySelectorAll('#sbody .sec')]
      .find((s) => s.getAttribute('data-sec') === 'secrets');
    const blocks = [...sec.querySelectorAll('.pblock')];
    const inName = blocks[0].querySelector('input');
    inName.value = 'id_rsa';
    [...blocks[0].querySelectorAll('button')].pop().click();
    return { name: inName.value };
  });
  await p.waitForTimeout(200);
  const all = await p.evaluate(() => window.__posted);
  check('adding a protected name posts it',
    all.some((m) => m.type === 'secrets-add-name' && m.value === 'id_rsa'), all);
  check('no picker message is ever posted',
    !all.some((m) => m.type === 'secrets-pick-allow' || m.type === 'secrets-add-allow'), all);
  check('and the field is cleared after sending', cleared.name === '', cleared);
  checkPageClean(p, 'add');
  await p.close();
}

// F. An EMPTY field posts nothing. A blank entry would be stored as a name that
//    matches no file, and nothing on screen would say so.
{
  const p = await page(720, WITH_LISTS);
  await openAll(p);
  await p.evaluate(() => window.__posted.length = 0);
  await p.evaluate(() => {
    const sec = [...document.querySelectorAll('#sbody .sec')]
      .find((s) => s.getAttribute('data-sec') === 'secrets');
    const b = [...sec.querySelectorAll('.pblock')][0];
    [...b.querySelectorAll('button')].pop().click();
  });
  await p.waitForTimeout(200);
  const all = await p.evaluate(() => window.__posted);
  check('an empty field posts nothing', all.length === 0, all);
  checkPageClean(p, 'empty');
  await p.close();
}

// G. The inputs are labelled and keep a usable width at the narrowest column the
//    panel is ever asked to render in — the fault the narrow suite exists for.
{
  const p = await page(300, WITH_LISTS);
  await openAll(p);
  const s = await section(p);
  check('the add label says what it adds',
    s.blocks.length === 1 && s.blocks[0].addLabel === 'Add name',
    s.blocks.map((b) => b.addLabel));
  check('the field says what to type',
    /\*\.pem/.test(s.blocks[0].placeholder), s.blocks[0].placeholder);
  // D49iu: the text field takes the editor theme's input colours, not the
  // browser's white default. The render page defines no theme variables, so
  // the suite sets them and reads the resolved colours back.
  const themed = await p.evaluate(() => {
    const root = document.documentElement;
    root.style.setProperty('--vscode-input-background', '#102030');
    root.style.setProperty('--vscode-input-foreground', '#f0e0d0');
    root.style.setProperty('--vscode-input-border', '#445566');
    root.style.setProperty('--vscode-input-placeholderForeground', '#8090a0');
    const sec = [...document.querySelectorAll('#sbody .sec')]
      .find((x) => x.getAttribute('data-sec') === 'secrets');
    const input = sec.querySelector('.pblock input');
    const cs = getComputedStyle(input);
    const ph = getComputedStyle(input, '::placeholder');
    return {
      bg: cs.backgroundColor,
      fg: cs.color,
      border: cs.borderTopColor,
      placeholder: ph.color,
      height: Math.round(input.getBoundingClientRect().height),
      btnHeight: Math.round(sec.querySelector('.pblock .row button').getBoundingClientRect().height),
    };
  });
  check('the text field takes the input background', themed.bg === 'rgb(16, 32, 48)', themed);
  check('the text field takes the input text colour', themed.fg === 'rgb(240, 224, 208)', themed);
  check('the text field takes the input border colour', themed.border === 'rgb(68, 85, 102)', themed);
  check('the placeholder takes the placeholder colour', themed.placeholder === 'rgb(128, 144, 160)', themed);
  check('the field and its button share one height',
    Math.abs(themed.height - themed.btnHeight) <= 1, themed);
  const widths = await p.evaluate(() => {
    const sec = [...document.querySelectorAll('#sbody .sec')]
      .find((x) => x.getAttribute('data-sec') === 'secrets');
    return {
      inputs: [...sec.querySelectorAll('input')].map((i) => Math.round(i.getBoundingClientRect().width)),
      rows: [...sec.querySelectorAll('.plist-row')].map((r) => Math.round(r.getBoundingClientRect().width)),
      panel: (() => { const b = document.getElementById('sbody'); return b.scrollWidth - b.clientWidth; })(),
    };
  });
  check('the fields keep a usable width at 300px',
    widths.inputs.every((w) => w >= 80), widths.inputs);
  check('no row is squeezed out of the panel', widths.rows.every((w) => w > 0), widths.rows);
  check('and nothing overflows sideways', widths.panel <= 2, widths.panel);
  checkPageClean(p, 'narrow');
  await p.close();
}

// H. No user names is a real state — only the built-in names — and it must read
//    as a statement, not as a broken table.
{
  const p = await page(720, S({ secrets: { builtin: ['keystore.properties'], extra: [] } }));
  await openAll(p);
  const s = await section(p);
  check('the header counts only what is there', /1 protected/.test(s.title), s.title);
  check('the list still holds the built-in name',
    s.blocks[0].rows.length === 1 && s.blocks[0].rows[0].tag === 'built in',
    s.blocks[0].rows);
  check('and there is still only one list', s.blocks.length === 1, s.blocks.length);
  checkPageClean(p, 'empty list');
  await p.close();
}

console.log('');
await finish('protected files section');
