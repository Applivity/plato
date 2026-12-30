/**
 * D49jc (2026-12-30): the words for the dead-answer guard. Kept apart from the
 * detector so every sentence is testable on its own.
 *
 * A dead answer is a text-only reply that repeats one line or writes a tool
 * call as text instead of making the call. The model is told once (a nudge
 * pushed as a user turn); a second dead reply ends the run as `stuck` with the
 * closing line below, which is what the user reads.
 */

export type DeadAnswerKind = 'repeat' | 'markup';

/**
 * What the MODEL is told after the first dead reply. Plain, and it names the
 * one thing to do now: make the tool call. Pushed at most once per run.
 */
export function deadAnswerNudge(kind: DeadAnswerKind): string {
  if (kind === 'markup') {
    return (
      '[plato] Your last reply contained tool-call text instead of a tool call. ' +
      'It was not run. Call the tool now and continue the task.'
    );
  }
  return (
    '[plato] Your last reply repeated itself and did not call a tool. ' +
    'Do not repeat it. Call a tool now and continue the task.'
  );
}

/**
 * The closing line the user reads when the run stops on a second dead reply.
 * Like the stuck stop note (D49aw), it says what happened and what the user
 * can do next.
 */
export function deadAnswerStopNote(kind: DeadAnswerKind): string {
  const what =
    kind === 'markup'
      ? 'Stopped — the reply wrote a tool call as text instead of making the call.'
      : 'Stopped — the reply repeated itself and made no tool call.';
  return `${what} Nothing was lost — tell Plato what to do differently, or rephrase your request.`;
}
