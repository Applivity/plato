/**
 * Hook consent store (Box 3, 2026-12-04).
 *
 * In memory, host-held, one conversation. It mirrors `SkillGrantStore` (Box 2)
 * and is never serialized: `/new` and `/resume` create a new store, so nothing
 * survives a new conversation (B-4).
 *
 * A key names BOTH the skill and its exact command set (section 5.2), so two
 * skills with identical commands do not share consent, and a changed command
 * does not keep it.
 */

export type HookConsentState = 'allowed' | 'declined';

export interface SkillHookConsentStore {
  /** "Allow for this session". */
  allow(skill: string, hash: string): void;
  /** "Do not run them". */
  decline(skill: string, hash: string): void;
  state(skill: string, hash: string): HookConsentState | undefined;
  /** Update: drop every stored key for this skill whose hash is not `keepHash`. */
  purge(skill: string, keepHash: string): void;
  /** `/new` or `/resume`. */
  clear(): void;
  list(): Array<{ skill: string; hash: string; state: HookConsentState }>;
}

/** `skill.typed + "\u0000" + hookSetHash`. */
export function hookConsentKey(skill: string, hash: string): string {
  return `${skill}\u0000${hash}`;
}

export function createSkillHookConsentStore(): SkillHookConsentStore {
  const entries = new Map<string, { skill: string; hash: string; state: HookConsentState }>();
  const keyOf = (skill: string, hash: string): string => hookConsentKey(skill, hash);
  return {
    allow(skill, hash) {
      entries.set(keyOf(skill, hash), { skill, hash, state: 'allowed' });
    },
    decline(skill, hash) {
      entries.set(keyOf(skill, hash), { skill, hash, state: 'declined' });
    },
    state(skill, hash) {
      return entries.get(keyOf(skill, hash))?.state;
    },
    purge(skill, keepHash) {
      for (const [key, entry] of [...entries]) {
        if (entry.skill === skill && entry.hash !== keepHash) entries.delete(key);
      }
    },
    clear() {
      entries.clear();
    },
    list() {
      return [...entries.values()].map((entry) => ({ ...entry }));
    },
  };
}
