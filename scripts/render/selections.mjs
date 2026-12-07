import { check, finish, page, checkPageClean } from './plib.mjs';

/**
 * 2026-12-07: an editor selection staged by the host command.
 *
 * The host posts `attach-selection` with a stable id and the label the chip
 * shows. The chip sits with the file chips; its × posts `selection-remove`
 * with that id (never a machine path), and a host `attach-clear` takes it with
 * the rest. The text itself never reaches the page as a file path.
 */
const post = (p, msg) => p.evaluate(
  (m) => window.dispatchEvent(new MessageEvent('message', { data: m })),
  msg,
);

{
  const p = await page(760);
  await post(p, { type: 'attach-selection', id: 'sel-1', name: 'src/foo.ts:12-20 (9 lines)', size: 240 });
  await p.waitForTimeout(120);
  const chip = await p.evaluate(() => {
    const c = document.querySelector('#attachRow .attach-chip[data-kind="selection"]');
    return c ? {
      name: (c.querySelector('.ac-name') || {}).textContent,
      path: c.dataset.path,
      size: c.dataset.size,
      title: c.title,
      rowHidden: document.getElementById('attachRow').hidden,
    } : null;
  });
  check('a staged selection draws a chip', chip !== null, chip);
  check('the chip shows the file, the range and the line count',
    chip && chip.name === 'src/foo.ts:12-20 (9 lines)', chip);
  check('the chip is keyed by its id, not by a machine path',
    chip && chip.path === 'sel-1', chip);
  check('and the chip row is shown', chip && chip.rowHidden === false, chip);
  check('the chip carries its size for the composer total',
    chip && chip.size === '240', chip);
  check('the chip title is the full label', chip && chip.title === 'src/foo.ts:12-20 (9 lines)', chip);

  await p.evaluate(() => {
    document.querySelector('#attachRow .attach-chip[data-kind="selection"] .ac-x').click();
  });
  await p.waitForTimeout(120);
  const removed = await p.evaluate(() => ({
    posted: window.__posted.filter((m) => m.type === 'selection-remove'),
    chips: document.querySelectorAll('#attachRow .attach-chip').length,
  }));
  check('removing the chip posts selection-remove with its id',
    removed.posted.length === 1 && removed.posted[0].id === 'sel-1', removed);
  check('and the chip leaves the row', removed.chips === 0, removed);

  await post(p, { type: 'attach-selection', id: 'sel-2', name: 'notes.md:3 (1 line)', size: 10 });
  await post(p, { type: 'attach-clear' });
  await p.waitForTimeout(120);
  const cleared = await p.evaluate(() => ({
    chips: document.querySelectorAll('#attachRow .attach-chip').length,
    hidden: document.getElementById('attachRow').hidden,
  }));
  check('a host clear takes the selection chip with the file chips',
    cleared.chips === 0 && cleared.hidden === true, cleared);

  checkPageClean(p, 'selection chip');
  await p.close();
}

console.log('');
await finish('selection chip');
