/**
 * Which Plato surface a window-level command targets (2026-12-09).
 *
 * A window can hold any number of editor tabs and the activity-bar chat at the
 * same time. "Plato: Add to Chat" and "Plato: Open Chat" must land in the one
 * the person last worked in — and must never open a new tab while one is
 * already open.
 *
 * The evidence used is a page message: the webview posts whenever the person
 * does something (sends, answers, changes a mode, opens settings), and that is
 * proof of use. Visibility alone is weaker — a surface can be visible because
 * the window restored it, without anyone touching it. Focus therefore only
 * breaks ties.
 */
export interface SurfaceUse {
  /** Last page message from this surface; 0 means it was never used. */
  usedAt: number;
  /** When the surface last became active; tie-break only. */
  lastFocusedAt: number;
}

/**
 * The last-used surface. Ties fall to the last one focused, then to the first
 * in the given order (the tab map is insertion-ordered, and the side chat is
 * considered after the tabs).
 */
export function chooseSurface<T extends SurfaceUse>(
  all: readonly T[],
): T | undefined {
  let best: T | undefined;
  for (const s of all) {
    if (best === undefined) {
      best = s;
    } else if (s.usedAt > best.usedAt) {
      best = s;
    } else if (s.usedAt === best.usedAt && s.lastFocusedAt > best.lastFocusedAt) {
      best = s;
    }
  }
  return best;
}
