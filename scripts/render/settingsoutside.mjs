/**
 * D49iw: the outside-project switches in Others, and absolute @ completion.
 *
 * Settings (real DOM):
 *   - Others renders three Plato switches in one column: .gitignore, "Read
 *     files outside the project", "Write files outside the project";
 *   - each carries the '?' tip; clicking Read / Write posts settings-outside-read
 *     / settings-outside-write with the flipped value; the checked state follows
 *     the host payload (d.outside.read / d.outside.write, off by default).
 *
 * @ menu (real DOM, simulated host answers):
 *   - while read is ON, typing `@/` asks the host for ONE folder
 *     (path-list), shows open tabs first, then folders, then files from the
 *     answer; picking a folder inserts `@/name/` and asks for that folder;
 *   - while read is OFF the page never asks for a folder and shows no
 *     outside entries — only open tabs that match, as before.
 */
import { check, page, openAll, finish, checkPageClean, S } from './plib.mjs';

const post = (p, msg) => p.evaluate((x) => window.dispatchEvent(
  new MessageEvent('message', { data: x }),
), msg);
const posted = (p) => p.evaluate(() => window.__posted.slice());
const clearPosted = (p) => p.evaluate(() => { window.__posted.length = 0; });

const readSection = (p) => p.evaluate(() => {
  const sec = [...document.querySelectorAll('#sbody .sec')]
    .find((s) => (s.getAttribute('data-sec') || '') === 'others');
  if (!sec) return null;
  return {
    intro: (sec.querySelector('.secbody > .shelp') || {}).textContent || null,
    switches: [...sec.querySelectorAll('.beh')].map((b) => {
      const help = b.querySelector('.help');
      let tip = null;
      if (help) {
        help.dispatchEvent(new MouseEvent('mouseenter', { bubbles: true }));
        const t = [...document.querySelectorAll('div')]
          .find((d) => d.style.position === 'fixed' && d.style.zIndex === '9999');
        tip = t && t.style.display === 'block' ? t.textContent : null;
        help.dispatchEvent(new MouseEvent('mouseleave', { bubbles: true }));
      }
      const input = b.querySelector('.sw input');
      return {
        text: (b.querySelector('.swtxt') || {}).textContent || null,
        tip,
        id: input ? input.id : null,
        checked: input ? input.checked : null,
        inSw: !!input && !!input.closest('.sw'),
      };
    }),
  };
});

// A. The Others section: three switches, off by default, with their tips.
{
  const p = await page(720, S({}));
  await openAll(p);
  const s = await readSection(p);
  check('the Others section exists', s !== null, s);
  check('the intro names search and outside files',
    /searches the workspace and which files it may use outside it/.test(s.intro), s.intro);
  check('three switches render in the section', s.switches.length === 3, s.switches);
  check('all three are .sw toggles', s.switches.every((x) => x.inSw === true), s.switches);
  check('the order is .gitignore, Read, Write',
    s.switches.map((x) => x.id).join(',') === 'respect-gitignore,outside-read,outside-write',
    s.switches.map((x) => x.id));
  const [git, read, write] = s.switches;
  check('the .gitignore switch is unchanged', git.text === 'Skip files that .gitignore lists when searching', git.text);
  check('the Read switch is labelled', read.text === 'Read files outside the project', read.text);
  check('the Write switch is labelled', write.text === 'Write files outside the project', write.text);
  check('Read is off by default', read.checked === false, read);
  check('Write is off by default', write.checked === false, write);
  check('the Read tip is plain',
    read.tip === 'Let Plato read files outside the project without asking. Off by default. When on, the @ menu also completes absolute paths such as /Users/… and ~/….',
    read.tip);
  check('the Write tip is plain',
    write.tip === 'Let Plato write files outside the project without asking. Off by default.',
    write.tip);
  checkPageClean(p, 'others rendered');
  await p.close();
}

// B. Clicking Read / Write posts its own message; stored values show.
{
  const p = await page(720, S({ outside: { read: true, write: false } }));
  await openAll(p);
  const s = await readSection(p);
  check('Read shows the stored value', s.switches[1].checked === true, s.switches[1]);
  check('Write shows the stored value', s.switches[2].checked === false, s.switches[2]);
  await clearPosted(p);
  await p.evaluate(() => {
    document.getElementById('outside-read').click();
    document.getElementById('outside-write').click();
  });
  await p.waitForTimeout(150);
  const all = await posted(p);
  check('clicking Read posts settings-outside-read false',
    all.some((m) => m.type === 'settings-outside-read' && m.value === false), all);
  check('clicking Write posts settings-outside-write true',
    all.some((m) => m.type === 'settings-outside-write' && m.value === true), all);
  checkPageClean(p, 'toggle');
  await p.close();
}

/* ------------------------------------------------ absolute @ completion */

async function typeAt(p, value) {
  await p.evaluate((v) => {
    const q = document.getElementById('q');
    q.focus();
    q.value = v;
    q.setSelectionRange(v.length, v.length);
    q.dispatchEvent(new Event('input', { bubbles: true }));
    q.dispatchEvent(new KeyboardEvent('keyup', { bubbles: true, key: 'End' }));
  }, value);
  await p.waitForTimeout(80);
}

const menuRows = (p) => p.evaluate(() => [...document.querySelectorAll('.popover.open .popover-row')]
  .map((r) => ({
    name: (r.querySelector('.pr-name') || {}).textContent || null,
    meta: (r.querySelector('.pr-meta') || {}).textContent || null,
    kind: r.dataset.kind || null,
  })));

// C. Read ON: `@/` asks for one folder; tabs, folders, files; pick a folder.
{
  const p = await page(720, S({}));
  await clearPosted(p);
  await typeAt(p, '@/');
  let all = await posted(p);
  check('typing @/ asks for the file list', all.some((m) => m.type === 'file-list'), all);
  await post(p, { type: 'file-list', tabs: ['/Users/me/open.txt'], files: ['README.md'], outsideRead: true });
  await p.waitForTimeout(60);
  all = await posted(p);
  const ask = all.find((m) => m.type === 'path-list');
  check('with read on the page asks the host for ONE folder',
    !!ask && ask.dir === '/' && ask.fragment === '', all);
  await post(p, {
    type: 'path-list', dir: '/', fragment: '',
    entries: [
      { path: '/alpha', kind: 'dir' },
      { path: '/beta.txt', kind: 'file' },
    ],
  });
  await p.waitForTimeout(80);
  let rows = await menuRows(p);
  check('the menu shows the open tab first, then the folder, then the file',
    rows.map((r) => `${r.kind}:${r.name}:${r.meta || ''}`).join('|')
      === 'tab:/Users/me/open.txt:open tab|dir:/alpha/:|file:/beta.txt:',
    rows);
  // Picking the folder inserts `@/alpha/` and asks for that folder.
  await clearPosted(p);
  await p.evaluate(() => {
    const row = [...document.querySelectorAll('.popover.open .popover-row')]
      .find((r) => r.dataset.kind === 'dir');
    row.click();
  });
  await p.waitForTimeout(80);
  const value = await p.evaluate(() => document.getElementById('q').value);
  check('picking a folder inserts the path with a trailing slash', value === '@/alpha/', value);
  all = await posted(p);
  check('and asks for the picked folder',
    all.some((m) => m.type === 'path-list' && m.dir === '/alpha/' && m.fragment === ''), all);
  checkPageClean(p, 'absolute @ read on');
  await p.close();
}

// D. Read OFF: no folder is asked for; only a matching open tab shows.
{
  const p = await page(720, S({}));
  await clearPosted(p);
  await typeAt(p, '@/');
  await post(p, { type: 'file-list', tabs: ['/Users/me/open.txt'], files: ['README.md'], outsideRead: false });
  await p.waitForTimeout(80);
  const all = await posted(p);
  check('with read off the page never asks for a folder',
    all.every((m) => m.type !== 'path-list'), all);
  const rows = await menuRows(p);
  check('only the matching open tab is offered', rows.length === 1 && rows[0].kind === 'tab', rows);
  checkPageClean(p, 'absolute @ read off');
  await p.close();
}

await finish('outside settings and absolute @');
