/**
 * D44c/D44d/D45a-2 slash commands: the canonical registry. Commands are NOT
 * text expanders — each is a real action the host executes (`slash-run` in
 * the VS Code shell): compact the conversation (force the live run, or fold
 * older turns into a summary when idle), import a past conversation as
 * context, or open/create the project's PLATO.md. Core keeps only the
 * metadata the webview menu renders; behavior lives in the host because it
 * needs the run controller, the chat archive, a provider to summarise, and
 * the workspace file system.
 */
export type SlashCommandId = 'compact' | 'history' | 'system-prompt' | 'undo' | 'queue';

export interface SlashCommand {
  id: SlashCommandId;
  label: string;
  usage: string;
  /** One-line menu description, shown under the label. */
  blurb: string;
}

const COMMANDS: readonly SlashCommand[] = [
  {
    id: 'compact',
    label: 'Compact',
    usage: '/compact <what to keep>',
    // D49ba: "now, or at the next safe point" left the reader to work out
    // which one would happen. Name both, in the order they are tried.
    // D49do: and name the optional note, which steers what the summary keeps.
    blurb: 'Condense the conversation. Runs now if Plato is idle, otherwise at the next safe point. Add <what to keep> to steer the summary.',
  },
  {
    id: 'history',
    label: 'History',
    usage: '/history',
    blurb: 'Import a past conversation as context',
  },
  {
    id: 'system-prompt',
    label: 'System prompt',
    usage: '/system-prompt',
    // D49jk: /system-prompt opens the read-only worker prompt view; it no
    // longer copies the bundled default into PLATO.md (D49jh/D49jj), so the
    // blurb names the view and the user's own file.
    blurb: 'See what the worker prompt is built from, and edit PLATO.md',
  },
  {
    // D49ax. No icon and no card on its own: the user asks, and the answer is
    // what Plato can put back. Nothing is ever undone without this command.
    id: 'undo',
    label: 'Undo',
    usage: '/undo',
    blurb: "Put back the files Plato changed in your last request",
  },
  {
    // D49bo. The first command that carries TEXT. That is why the blurb names
    // the shape rather than the effect alone: a reader who types a bare
    // /queue has to know a message goes with it.
    id: 'queue',
    label: 'Queue',
    usage: '/queue <message>',
    blurb: 'Send this message as the next task when the current run finishes',
  },
];

export const SLASH_COMMANDS: readonly SlashCommand[] = COMMANDS;

export function slashCommand(
  id: string | undefined,
): SlashCommand | undefined {
  if (id === undefined) return undefined;
  return COMMANDS.find((c) => c.id === id);
}

/** Webview-safe display rows (label/usage/blurb only, never prompt text). */
export function slashMenu(): {
  id: SlashCommandId;
  label: string;
  usage: string;
  blurb: string;
}[] {
  return COMMANDS.map((c) => ({
    id: c.id,
    label: c.label,
    usage: c.usage,
    blurb: c.blurb,
  }));
}
