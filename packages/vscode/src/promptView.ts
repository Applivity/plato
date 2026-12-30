/**
 * D49jj: the read-only Worker prompt view.
 *
 * `/system-prompt`, the Settings → Workers row and the empty-composer card used
 * to write the bundled default into PLATO.md. Under the additive hierarchy
 * (D49jh) that copy would be loaded as the user's layer on top of the bundled
 * guidance — sent twice, and stale. The action now opens this view instead: it
 * shows every part of the prompt a run sends, in send order, and writes
 * nothing. The one write it offers is "Edit my PLATO.md", which creates the
 * short starter from core's PLATO_MD_STARTER.
 *
 * Kept as a pure builder so the order, the counts and the size warning are
 * tested without a window; the host reads the files and passes their text in.
 */
import {
  AGENT_FILE_CANDIDATES,
  BUNDLED_GUIDANCE_VERSION,
  CORE_FIXED_PROMPT,
  DEFAULT_PLATO_BODY,
  estimatedPromptTokens,
  type BuildWorkerRoleResult,
} from '@applivity/plato-core';

/** Past this estimated prompt size the view shows a soft warning (~6k tokens). */
export const PROMPT_WARN_TOKENS = 6000;

/**
 * The agents files core reads, in core's fixed base-to-specific order
 * (D49ji exported AGENT_FILE_CANDIDATES so the view cannot drift from it).
 */
export const AGENT_CANDIDATES: readonly string[] = AGENT_FILE_CANDIDATES;

export interface PromptRow {
  name: string;
  state: string;
  /** 'former' paints the state as the warning colour. */
  tone?: 'former';
  /** A small action on the row, e.g. Reset to built-in. */
  action?: { label: string; message: Record<string, unknown> };
  /** The text behind a details toggle, when the row has one. */
  text?: string;
  openLabel?: string;
}

export interface PromptSection {
  title: string;
  badge?: string;
  sub?: string;
  text?: string;
  openLabel?: string;
  rows?: PromptRow[];
  actions?: Array<{ label: string; primary?: boolean; message: Record<string, unknown> }>;
}

export interface PromptView {
  intro: string;
  sections: PromptSection[];
  total: { chars: number; tokens: number; warn?: string };
}

export interface PromptViewInput {
  /** Core's trace and assembled system, from buildWorkerRole with the host's own options. */
  role: BuildWorkerRoleResult;
  /** Raw text of ~/.plato/PLATO.md and the repo's PLATO.md, null when absent or unreadable. */
  globalText: string | null;
  projectText: string | null;
  /** Raw text of each AGENT_CANDIDATES file, null when absent or unreadable. */
  agentTexts: Record<string, string | null>;
  modeText: string;
  teamText: string;
  envText: string;
}

/** 1,234, not 1234: a count a person reads. */
function count(n: number): string {
  return n.toLocaleString('en-US');
}

function platoRow(
  which: 'project' | 'global',
  role: BuildWorkerRoleResult,
  raw: string | null,
): PromptRow {
  const source = which === 'global' ? 'global' : 'disk';
  const name = which === 'global' ? '~/.plato/PLATO.md' : 'PLATO.md';
  const former = role.formerDefaults.some((f) => f.source === source);
  if (former) {
    return {
      name,
      state: 'A copy of a built-in Plato prompt — not sent.',
      tone: 'former',
      action: { label: 'Reset to built-in', message: { type: 'plato-copy-reset', which } },
    };
  }
  const layer = role.layers.find(
    (l): l is Extract<typeof l, { layer: 'plato' }> =>
      l.layer === 'plato' && l.source === source,
  );
  if (layer !== undefined && layer.present) {
    const state =
      raw !== null && raw.length > layer.chars
        ? `${count(layer.chars)} characters — added (the file has ${count(raw.length)}; the extra is cut at the layer limit)`
        : `${count(layer.chars)} characters — added`;
    return {
      name,
      state,
      ...(raw !== null ? { text: raw } : {}),
      openLabel: 'Show the file',
    };
  }
  return { name, state: 'Not found — nothing added.' };
}

export function buildPromptView(input: PromptViewInput): PromptView {
  const { role } = input;
  const agents = role.layers.find(
    (l): l is Extract<typeof l, { layer: 'agents' }> => l.layer === 'agents',
  );
  const used = new Map((agents?.files ?? []).map((f) => [f.path, f.chars]));
  const duplicates = new Set(agents?.duplicates ?? []);
  const agentRows: PromptRow[] = AGENT_CANDIDATES.map((path) => {
    const chars = used.get(path);
    if (chars !== undefined) {
      const raw = input.agentTexts[path] ?? null;
      return {
        name: path,
        state: `${count(chars)} characters — added`,
        ...(raw !== null ? { text: raw } : {}),
        openLabel: 'Show the file',
      };
    }
    if (duplicates.has(path)) {
      return { name: path, state: 'Same text as an earlier file — not added again.' };
    }
    return { name: path, state: 'Not found — nothing added.' };
  });

  const totalChars = role.system.length;
  const totalTokens = estimatedPromptTokens(role.system);
  const warn =
    totalTokens > PROMPT_WARN_TOKENS
      ? `These instructions take about ${count(totalTokens)} tokens — more than ` +
        `${count(PROMPT_WARN_TOKENS)}. Long instructions can crowd out your task; ` +
        'trim your files if you can.'
      : undefined;

  const coreChars = CORE_FIXED_PROMPT.length;
  const bundledChars = DEFAULT_PLATO_BODY.length;

  return {
    intro:
      'What Plato sends to the model on every run. This view is read-only. ' +
      'Skills, when enabled, and a conversation summary are added at run time ' +
      'and are not counted here.',
    sections: [
      {
        title: '1 · Core prompt',
        badge: 'Fixed',
        sub: `Always sent first. No file can change it. ${count(coreChars)} characters.`,
        text: CORE_FIXED_PROMPT,
        openLabel: 'Show the core prompt',
      },
      {
        title: '2 · Built-in guidance',
        badge: 'Version ' + BUNDLED_GUIDANCE_VERSION,
        sub:
          `Always sent after the core prompt and updated with Plato. A user file ` +
          `adds to it and cannot replace it. ${count(bundledChars)} characters.`,
        text: DEFAULT_PLATO_BODY,
        openLabel: 'Show the built-in guidance',
      },
      {
        title: '3 · Your files',
        sub:
          'Added after the built-in guidance. Each file is optional; a missing ' +
          'file adds nothing.',
        rows: [
          platoRow('global', role, input.globalText),
          platoRow('project', role, input.projectText),
          ...agentRows,
        ],
        actions: [
          { label: 'Edit my PLATO.md', primary: true, message: { type: 'plato-edit' } },
        ],
      },
      {
        title: 'Host paragraphs',
        sub: 'Added by the editor after your files. A file cannot remove them.',
        rows: [
          {
            name: 'Mode',
            state: 'How Plato asks for a mode change.',
            text: input.modeText,
            openLabel: 'Show the mode paragraph',
          },
          {
            name: 'Team',
            state: 'Who is watching this run.',
            text: input.teamText,
            openLabel: 'Show the team paragraph',
          },
          {
            name: 'Environment',
            state: 'Operating system, shell and workspace root.',
            text: input.envText,
            openLabel: 'Show the environment paragraph',
          },
        ],
      },
    ],
    total: {
      chars: totalChars,
      tokens: totalTokens,
      ...(warn === undefined ? {} : { warn }),
    },
  };
}
