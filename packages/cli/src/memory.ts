import type { MemoryMode } from './config.js';

/**
 * Plato Memory: the per-chat choice between short notes and full results.
 * These strings are the product copy shared by the interactive session, the
 * plain renderer and the settings help, so the words cannot drift.
 */
export const MEMORY_LABELS: Record<MemoryMode, string> = {
  short: 'Plato Memory: Short notes',
  full: 'Plato Memory: Full results',
};

export const MEMORY_INVALID = 'Use /memory, /memory short or /memory full.';
export const MEMORY_PENDING = 'Applies after this reply.';
export const MEMORY_CONFIRM_BODY =
  'Switch this chat to short notes? Plato will delete the full results saved here. ' +
  'New messages will keep short notes only. Your code and changes are not affected.';
export const MEMORY_CONFIRM_OPTIONS = ['Cancel', 'Switch to short notes'] as const;

/**
 * Core's full-mode overflow notice starts with this prefix. A named check
 * lives here so the hosts suppress a duplicate notice without scattering the
 * wording across the codebase.
 */
const MEMORY_OVERFLOW_PREFIX = 'Full results in this chat are about ';

export function isMemoryOverflowNotice(text: string): boolean {
  return text.startsWith(MEMORY_OVERFLOW_PREFIX);
}

export function memoryLabel(mode: MemoryMode): string {
  return MEMORY_LABELS[mode];
}

export function memorySwitchNotice(
  to: MemoryMode,
  options: { earlierMessages?: boolean; deleted?: boolean; newChat?: boolean },
): string {
  if (to === 'full') {
    return options.earlierMessages === true
      ? 'Full results from your next message on. Earlier messages stay short notes.'
      : 'Full results from your next message on.';
  }
  if (options.deleted === true) {
    return 'Short notes from your next message on. Saved full results were deleted.';
  }
  if (options.newChat === true) {
    return MEMORY_LABELS.short;
  }
  return 'Short notes from your next message on.';
}
