import { DEFAULT_CONFIG } from './config.js';

/**
 * `/autocompact [percent]`: the share of the model's context window at which
 * older messages are folded into a summary. It sets the same value the config
 * file's `compactionThreshold` holds and the editors' slider sets. With no
 * argument it sets the config default, 80%.
 */
export const AUTOCOMPACT_MIN_PERCENT = 50;
export const AUTOCOMPACT_MAX_PERCENT = 95;
export const AUTOCOMPACT_INVALID =
  'Use a whole percentage from 50 to 95, for example /autocompact 70.';
/** Mid-run: the run in flight keeps the threshold it started with. */
export const AUTOCOMPACT_PENDING = 'Applies when this run ends.';

/**
 * The threshold as a 0..1 share, or null when the argument is not a whole
 * percentage from 50 to 95. An empty argument is the config default.
 */
export function parseAutocompact(argument: string): number | null {
  const text = argument.trim();
  if (text.length === 0) return DEFAULT_CONFIG.compactionThreshold;
  if (!/^\d+$/.test(text)) return null;
  const percent = Number(text);
  if (percent < AUTOCOMPACT_MIN_PERCENT || percent > AUTOCOMPACT_MAX_PERCENT) return null;
  return percent / 100;
}

export function autocompactNotice(threshold: number, pending = false): string {
  const percent = Math.round(threshold * 100);
  return `Auto-compaction set to ${percent}%.${pending ? ` ${AUTOCOMPACT_PENDING}` : ''}`;
}
