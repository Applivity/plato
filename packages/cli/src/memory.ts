/**
 * Plato Memory: helpers shared by the hosts.
 *
 * D49kp (founder 2026-12-31): Full results is the only mode a CLI chat runs
 * and Short notes is hidden from users. The switch copy and the /memory
 * command are gone; the short-mode engine stays in place, dormant, for later
 * reconsideration. What remains here is the full-mode overflow notice check
 * that normal Full-results operation uses.
 */

/**
 * Core's full-mode overflow notice starts with this prefix. A named check
 * lives here so the hosts suppress a duplicate notice without scattering the
 * wording across the codebase.
 */
const MEMORY_OVERFLOW_PREFIX = 'Full results in this chat are about ';

export function isMemoryOverflowNotice(text: string): boolean {
  return text.startsWith(MEMORY_OVERFLOW_PREFIX);
}
