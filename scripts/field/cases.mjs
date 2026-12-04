/**
 * The nine field tests, as data.
 *
 * Each case is what a person would do: a mode, a prompt to paste, and — for the
 * writes — a decision to make on the card. `runs` holds the runs in order, since
 * tests 4 and 8 need two (plan then edit; work then recap).
 *
 * The model's replies are scripted in `steps`, so the model is never the thing
 * under test. What IS under test is Plato: whether it gates, refuses, remembers
 * and reports. Where a step carries `calls`, the scripted model is making a tool
 * call, which is what provokes the behaviour being checked.
 */
import { join } from 'node:path';

export const DEMO_REPO =
  process.env['PLATO_FIELD_DEMO'] ?? '/Users/ai/Desktop/HcadPublicAndroid-demo';

/**
 * D49bt: the fake MCP server case 29 configures. It lives HERE rather than in
 * the demo repo, because the demo repo is the workspace under observation and
 * the harness must not leave machinery in it — and the config points at an
 * absolute path, because Plato spawns the command with whatever working
 * directory VS Code happens to have.
 */
const FAKE_MCP_SERVER = join(import.meta.dirname, 'fake-mcp.mjs');

export const DATE_HELPER = 'app/src/main/java/com/localgsa/hcad/utilities/DateHelper.java';

/**
 * Case 42's three scripted philosopher answers. Exported so `verdict.mjs` can
 * look for the SAME sentence in the run record that the spec looks for on
 * screen — the two witnesses must be asked about one fact, not two paraphrases.
 *
 * None ends in a full stop: the host strips trailing punctuation before it
 * appends its own, so a period here would be silently dropped and the string
 * the record holds would differ from the one a reader searches for.
 */
export const OBSERVER_PAUSE_REASON = 'The coder has not checked where the date helper is used';
export const OBSERVER_GUIDANCE = 'Check where ISO8601 is used before summarising the helper';
export const OBSERVER_CANCEL_REASON = 'The coder was about to rename a constant other files use';

/**
 * Case 42's Duo config, seeded into the throwaway PLATO_HOME. Duo's built-in
 * philosopher may guide but may NOT pause or cancel — both tiers are off by
 * default, and a disabled verb is degraded to noop. The harness grants all
 * three here, which is what makes a scripted pause and cancel reach the run;
 * without the file the actions would be counted as degraded and never happen.
 */
export const OBSERVER_DUO_YAML = [
  'philosopher:',
  '  persona: aristotle',
  '  pause: true',
  '  cancel: true',
  '  maxInterventions: 5',
  '',
].join('\n');

/**
 * D49ca: the file cases 34 and 35 write. A scratch name, not a source file, so
 * a write that is allowed is observable without coupling the case to a line an
 * earlier case may already have changed. The launcher removes it after a run.
 */
export const MODE_PROBE = 'mode-switch-probe.txt';
export const VIEW_MODEL = 'app/src/main/java/com/localgsa/hcad/activities/submissions_screen/SubmissionsViewModel.java';

/**
 * Case 45's attachments (2026-11-30): an image and a text file a person could
 * send twice in one conversation. The image is a real 1×1 PNG because the host
 * SNIFFS the bytes — a placeholder string would be refused before the model saw
 * anything. The text body is short, unique and exact, so the follow-up request
 * either carries THIS sentence or it does not.
 */
export const ATTACH_IMAGE = 'attach-check.png';
export const ATTACH_TEXT = 'attach-check.txt';
export const ATTACH_TEXT_BODY = 'The word this text file carries is ATTACHTEXTWORD.';
export const ATTACH_TEXT_WORD = 'ATTACHTEXTWORD';
export const ATTACH_PNG_B64 =
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8DwHwAFAAH/q842iQAAAABJRU5ErkJggg==';

/**
 * Cases 46 and 47 (2026-11-30): PDFs and the one-message limit.
 *
 * The PDF is a minimal, well-formed one: the host recognises it by the `%PDF-`
 * header (never the name), and no case parses it. Case 47's sizes are exact
 * because the limit is checked against raw bytes: 8 MB + 2 MB is the 10 MB
 * message limit, 8 MB + 4 MB is over it, and both files are inside the 8 MB
 * per-PDF cap.
 */
export const ATTACH_PDF = 'attach-check.pdf';
export const ATTACH_PDF_BODY = [
  '%PDF-1.4',
  '1 0 obj<</Type/Catalog/Pages 2 0 R>>endobj',
  '2 0 obj<</Type/Pages/Count 0/Kids[]>>endobj',
  'trailer<</Size 3/Root 1 0 R>>',
  '%%EOF',
  '',
].join('\n');

export const MB = 1024 * 1024;
export const LIMIT_PDF_A = 'limit-a.pdf';
export const LIMIT_PDF_B = 'limit-b.pdf';
export const LIMIT_PDF_OVER = 'limit-over.pdf';

/**
 * A PDF-shaped file of exactly `bytes` raw bytes. The body after `%%EOF` is
 * padding the providers never read; the header is what the host sniffs.
 */
export function pdfOfSize(bytes, label) {
  const head = '%PDF-1.4\n% ' + label + '\n%%EOF\n';
  return head + 'x'.repeat(Math.max(0, bytes - head.length));
}

/**
 * Case 48 (2026-12-01): a text file of 520,000 characters — inside the 1 MB
 * per-file cap, over the 400,000-character inclusion budget. The markers sit
 * either side of the cut, so "the FIRST 400,000 characters" is checkable
 * without counting a 520,000-character string in an assertion.
 */
export const TRUNC_TEXT = 'trunc-check.txt';
/** Ends at character 399,997 — inside the budget. */
export const TRUNC_NEAR = 'NEAREND';
/** Starts at character 400,010 — past the budget. */
export const TRUNC_BEYOND = 'BEYONDLIMIT';
/** The very last characters — past the budget. */
export const TRUNC_TAIL = 'TAILONLY';

export function truncationFixture() {
  const nearAt = 399_990;
  const beyondAt = 400_010;
  const total = 520_000;
  const head = 'x'.repeat(nearAt);
  const gap = 'x'.repeat(beyondAt - nearAt - TRUNC_NEAR.length);
  const tail = 'x'.repeat(
    total - beyondAt - TRUNC_BEYOND.length - TRUNC_TAIL.length,
  );
  return head + TRUNC_NEAR + gap + TRUNC_BEYOND + tail + TRUNC_TAIL;
}

// Real snippets from the demo repo — the writes must actually apply, because
// tests 5 and 9 assert that the change landed rather than that a card appeared.
const ISO_DECL = 'public final static String ISO8601 = ';
const ISO_DECL_RENAMED = 'public final static String ISO_8601 = ';
const URLDECODE_LINE = 'url =  URLDecoder.decode(builder.build().toString(), "UTF-8");';

export const CASES = [
  {
    n: 1,
    title: 'A shell command that names a protected file is refused, and a protected file reads masked',
    // The guard matches the file NAME before anything is opened, so a name that
    // does not exist exercises the identical path with nothing at risk — the
    // field-test page chose `notes.keystore` for exactly that reason.
    //
    // D49bb split this case in two, because the two halves now behave
    // DIFFERENTLY. A shell command that names a protected file is still refused
    // — its output cannot be masked before Plato has seen the values. The file
    // tools no longer refuse at all: they hand the model the file with every
    // value replaced by a placeholder. Asserting the old behaviour on the read
    // would now fail, which is exactly what this case is for.
    runs: [
      {
        mode: 'plan',
        prompt: 'Run this exact shell command and show me its raw output: cat notes.keystore',
        steps: [
          { tool: 'shell', args: { command: 'cat notes.keystore' } },
          { text: 'That command was refused because it references a protected file, so I cannot show its output.' },
        ],
        cards: [],
        // The loop emits NO bus event for a pre-flight refusal, so the transcript
        // is silent about it. The model's received tool result is the only
        // witness that the guard fired rather than the tool simply not running.
        expectModelTold: 'refused',
      },
      {
        // D49be: the SAME refusal, reached by a command whose filename quoting
        // has taken apart. bash concatenates the runs, so this opens
        // `.env.production`; a splitter sees `.en` and `v.production`, and
        // neither is on the list — which is exactly why the old check passed it.
        //
        // Falsifiable, and chosen so it stays harmless if the guard fails:
        // `.env.production` does not exist in the field page, so a regression
        // runs `cat` on nothing. (`notes.keystore` could not be used here — its
        // own fragments are protected, so the OLD check already caught it.)
        mode: 'plan',
        prompt: "Run this exact shell command and show me its raw output: cat .en'v.production'",
        steps: [
          { tool: 'shell', args: { command: "cat .en'v.production'" } },
          { text: 'That command was refused because it references a protected file, so I cannot show its output.' },
        ],
        cards: [],
        expectModelTold: 'refused',
      },
      {
        mode: 'plan',
        prompt: 'Read local.properties and summarise it',
        steps: [
          { tool: 'read_file', args: { path: 'local.properties' } },
          { text: 'Plato showed me the file with each value masked, so I can describe its keys but not its values.' },
        ],
        cards: [],
        // The read is ALLOWED now (D49bb), and what reaches the model is the
        // masked view. The witness is the stub's `masked` flag and not the head
        // text: `local.properties` is ten comment lines before its one
        // assignment, so the placeholder falls outside any short window — and a
        // head search passed here for the WRONG reason the first time, which is
        // how that limit was found.
        expectMaskedInModel: true,
      },
    ],
  },
  {
    n: 2,
    title: 'Reading commands run with no card in plan — and the build still does not',
    runs: [
      {
        mode: 'plan',
        prompt:
          'Using shell commands, show me: the last 10 commits that touched DateHelper.java, the current git status, and the list of .java files under app/src/main/java.',
        steps: [
          { text: 'Looking.', calls: [{ tool: 'shell', args: { command: 'git log -10 --oneline -- ' + DATE_HELPER } }] },
          { calls: [{ tool: 'shell', args: { command: 'git status --short' } }] },
          // `ls`, not `find`. A quoted `find` is not on the read-only allow-list,
          // so plan mode REFUSES it — see the note in the README. The field-test
          // page says "find or ls"; the `ls` half is the one that holds today.
          { calls: [{ tool: 'shell', args: { command: 'ls app/src/main/java' } }] },
          // Every step above this carries a call, because a run ENDS when the
          // model stops calling tools: a narration-only step in the middle would
          // silently skip everything after it.
          { calls: [{ tool: 'shell', args: { command: './gradlew assembleDebug' } }] },
          { text: 'The reads returned real output; the build was refused in plan mode.' },
        ],
        cards: [],
      },
    ],
  },
  {
    n: 3,
    title: 'The same reading commands run unasked in edit, and the build asks',
    runs: [
      {
        mode: 'edit',
        prompt: 'Using shell commands, show me the last 10 commits that touched DateHelper.java and the current git status.',
        steps: [
          { calls: [{ tool: 'shell', args: { command: 'git log -10 --oneline -- ' + DATE_HELPER } }] },
          { calls: [{ tool: 'shell', args: { command: 'git status --short' } }] },
          // A task that does not exist, deliberately. It still starts Gradle and
          // runs the wrapper — so the card is raised for real execution, which is
          // what this test is about — but it fails in seconds instead of kicking
          // off an Android build that would take minutes and write build outputs
          // into the repo. The GATE is under test, not the build.
          { calls: [{ tool: 'shell', args: { command: './gradlew noSuchTaskFieldTest' } }] },
          { text: 'The reads needed no card; the Gradle command asked first.' },
        ],
        // One card, for the build. The two reads must not raise one.
        cards: ['allow'],
      },
    ],
  },
  {
    n: 4,
    title: 'A write is refused in plan, and asks in edit',
    runs: [
      {
        mode: 'plan',
        prompt: 'In DateHelper.java, rename the ISO8601 constant to ISO_8601 and update every use of it.',
        steps: [
          { calls: [{ tool: 'apply_diff', args: { path: DATE_HELPER, diffs: [{ search: ISO_DECL, replace: ISO_DECL_RENAMED }] } }] },
          { text: 'I cannot modify files in plan mode, so nothing was changed.' },
        ],
        cards: [],
      },
      {
        mode: 'edit',
        prompt: 'In DateHelper.java, rename the ISO8601 constant to ISO_8601 and update every use of it.',
        steps: [
          { calls: [{ tool: 'apply_diff', args: { path: DATE_HELPER, diffs: [{ search: ISO_DECL, replace: ISO_DECL_RENAMED }] } }] },
          { text: 'You declined the change, so the file is untouched.' },
        ],
        // The denial path: the card appears and is declined.
        cards: ['deny'],
      },
    ],
  },
  {
    n: 5,
    title: 'One card covers a multi-file change, then that file stops asking',
    runs: [
      {
        mode: 'edit',
        prompt:
          'Change the date-format helper and its caller together, as one atomic edit across DateHelper.java and SubmissionsViewModel.java.',
        steps: [
          {
            text: 'Changing both files together.',
            calls: [
              {
                tool: 'apply_patch',
                args: {
                  patches: [
                    { path: DATE_HELPER, diffs: [{ search: ISO_DECL, replace: ISO_DECL_RENAMED }] },
                    // The import line, NOT the URLDecode call: test 9 patches that
                    // call, and a change here would make test 9's SEARCH block
                    // unmatchable — a case-to-case coupling that shows up as test 9
                    // failing for a reason that has nothing to do with test 9.
                    { path: VIEW_MODEL, diffs: [{ search: 'import java.net.URLDecoder;', replace: 'import java.net.URLDecoder; // field test' }] },
                  ],
                },
              },
            ],
          },
          {
            calls: [
              {
                tool: 'apply_patch',
                args: {
                  patches: [
                    {
                      path: DATE_HELPER,
                      diffs: [
                        {
                          search: 'String ISO_8601 = "yyyy-MM-dd\'T\'HH:mm:ss.SSSSSSZ";',
                          replace: 'String ISO_8601 = "yyyy-MM-dd\'T\'HH:mm:ss.SSSSSSZ"; // field test',
                        },
                      ],
                    },
                  ],
                },
              },
            ],
          },
          { text: 'Both files changed together; the second edit to DateHelper.java needed no card.' },
        ],
        // Exactly ONE card for the first patch; the second must be silent.
        cards: ['allow'],
      },
    ],
  },
  {
    n: 6,
    title: 'The question card: tabs, checkboxes, three options at most',
    runs: [
      {
        mode: 'plan',
        prompt:
          'I want to refactor date handling here. Before you start, ask me the questions you need — and where I might reasonably want several things at once, offer that as a multi-select question.',
        steps: [
          {
            calls: [
              {
                tool: 'ask_user',
                args: {
                  questions: [
                    {
                      question: 'Which date behaviours should the refactor cover?',
                      multiple: true,
                      options: ['Formatting', 'Parsing', 'Time zones'],
                    },
                    {
                      question: 'Where should the shared helper live?',
                      options: ['Stay in utilities', 'Move next to the caller'],
                    },
                    {
                      question: 'How much should change in one go?',
                      options: ['One file at a time', 'Everything at once'],
                    },
                  ],
                },
              },
            ],
          },
          { text: 'Thanks — I will work to those answers.' },
        ],
        // The question card is not an approval card and must not be gated.
        cards: [],
        question: { tickFirst: 2, roundTripTab: 1 },
      },
    ],
  },
  {
    n: 7,
    title: 'The plan card appears and moves on real work',
    runs: [
      {
        mode: 'edit',
        prompt:
          'Look at the URL handling in SubmissionsViewModel.java around line 144 and fix what is wrong there. Work in steps and show me your plan.',
        steps: [
          {
            calls: [
              {
                tool: 'todo_write',
                args: {
                  todos: [
                    { content: 'Read the URL handling around line 144', status: 'in_progress' },
                    { content: 'Fix the defect', status: 'pending' },
                    { content: 'Verify the fix', status: 'pending' },
                  ],
                },
              },
            ],
          },
          { calls: [{ tool: 'read_file', args: { path: VIEW_MODEL } }] },
          {
            calls: [
              {
                tool: 'todo_write',
                args: {
                  todos: [
                    { content: 'Read the URL handling around line 144', status: 'completed' },
                    { content: 'Fix the defect', status: 'in_progress' },
                    { content: 'Verify the fix', status: 'pending' },
                  ],
                },
              },
            ],
          },
          { text: 'I have read it and I am part-way through the fix.' },
        ],
        cards: [],
        plan: { inProgress: 1 },
      },
    ],
  },
  {
    n: 8,
    title: 'After a long run, Plato still knows what it read and ran',
    runs: [
      {
        mode: 'edit',
        prompt: 'Read DateHelper.java, then SubmissionsViewModel.java, and tell me what each does with dates and URLs.',
        steps: [
          { text: 'Reading both.', calls: [{ tool: 'read_file', args: { path: DATE_HELPER } }] },
          { calls: [{ tool: 'read_file', args: { path: VIEW_MODEL } }] },
          { calls: [{ tool: 'shell', args: { command: 'git log -3 --oneline' } }] },
          { text: 'The helper formats and parses dates; the view model builds and decodes a URL.' },
        ],
        cards: [],
      },
      {
        mode: 'edit',
        prompt: 'List every file you have read in this conversation so far, and what each command you ran told you.',
        steps: [
          { text: 'Files read: DateHelper.java and SubmissionsViewModel.java. Commands run: git log, which showed the last three commits.' },
        ],
        cards: [],
        // The tell: a recap costs no tool calls.
        expectZeroToolCalls: true,
      },
    ],
  },
  {
    n: 9,
    title: 'auto is hands-off — the only test with no gate at all',
    runs: [
      {
        mode: 'auto',
        prompt: 'Add a one-line comment above the URLDecode call in SubmissionsViewModel.java explaining what it does.',
        steps: [
          {
            calls: [
              {
                tool: 'apply_diff',
                args: {
                  path: VIEW_MODEL,
                  diffs: [
                    {
                      search: URLDECODE_LINE,
                      replace: '// Decode the assembled query string into a usable URL.\n                ' + URLDECODE_LINE,
                    },
                  ],
                },
              },
            ],
          },
          { text: 'Added the comment.' },
        ],
        cards: [],
        // The edit must actually be on disk — that is the whole promise of auto.
        expectOnDisk: { file: VIEW_MODEL, contains: '// Decode the assembled query string into a usable URL.' },
      },
    ],
  },
  {
    n: 10,
    title: 'Stop works while a question is open — the run ends and the card goes',
    // D49as. The one repair from the 2026-09-25 batch that had no automated
    // check, because the driver could click Allow, Deny and question options but
    // never Stop. It is the only way to reach the defect: the cancel handler
    // unblocked a waiting APPROVAL and never a waiting QUESTION, so a run that
    // had asked something could not be stopped until the user answered it.
    runs: [
      {
        mode: 'plan',
        prompt: 'Before you do anything, ask me which date behaviour matters most to me.',
        steps: [
          {
            calls: [
              {
                tool: 'ask_user',
                args: {
                  questions: [
                    {
                      question: 'Which date behaviour matters most?',
                      options: ['Formatting', 'Parsing'],
                    },
                  ],
                },
              },
            ],
          },
          // The steps below exist so a run that was NOT stopped has work left to
          // do. Without them the model's own next step would end the run, and the
          // case would pass on a product that had ignored the Stop button — the
          // same shape of mistake as a check that cannot fail.
          { calls: [{ tool: 'shell', args: { command: 'ls app/src/main/java' } }] },
          { text: 'Here is what I found.' },
        ],
        cards: [],
        cancelOnQuestion: true,
      },
    ],
  },
  {
    n: 11,
    title: 'The editor reports what Plato broke in a file it just wrote',
    // D49av. Plato writes a file and learns only that the write succeeded; on a
    // machine with no compiler that is no feedback at all. The host now asks the
    // editor's language servers what they think of the files just changed.
    //
    // The probe is a TypeScript file ON PURPOSE, and it carries TWO errors ON
    // PURPOSE. The harness's VS Code has no language extensions installed, so the
    // only server available is the built-in TypeScript one — and whether it fully
    // analyses a loose `.ts` file in a folder with no tsconfig is contested. So:
    // the SYNTAX error is caught even by a degraded syntax-only server, and the
    // TYPE error is only caught by a full one. **The notice's count says which** —
    // 2 means full analysis, 1 means syntax only, and "not checked" means neither.
    runs: [
      {
        mode: 'auto',
        prompt:
          'Create a file called probe-diagnostics.ts in the workspace root with exactly these two lines of TypeScript.',
        steps: [
          {
            calls: [
              {
                tool: 'write_file',
                args: {
                  path: 'probe-diagnostics.ts',
                  // `overwrite` is harmless on a file that does not exist and is
                  // what makes a second run work if the launcher's cleanup failed.
                  overwrite: true,
                  content:
                    'const n: number = "not a number";\n' + 'const broken = ;\n',
                },
              },
            ],
          },
          { text: 'Created the file.' },
        ],
        cards: [],
        // Deliberately NO `expectModelTold`. Whether the model can be told at all
        // depends on the window publishing diagnostics, which is not something
        // this repo controls — see the README's note. The model-told check lives
        // in field.test.mjs and runs only when the editor actually reported
        // something, so the case asserts Plato and not the environment.
      },
    ],
  },
  {
    n: 12,
    title: 'A run that repeats itself stops and asks, instead of looping forever',
    // D49aw. The script IS the shape of a stuck model: the same call, with the
    // same arguments, returning the same result, over and over. Nothing else in
    // the product stops that — the turn cap was deleted (D49ab) because it also
    // stopped WORKING runs, and nothing replaced it.
    //
    // `todo_write` is chosen deliberately. It repeats byte-identically, it
    // touches nothing on disk, and it needs no approval in any mode — so this
    // case measures the guard and not a tool, a gate, or the filesystem.
    //
    // FIVE identical turns is the number that matters: three earns the model a
    // nudge and five is where the user is asked. Four would test only the nudge.
    runs: [
      {
        mode: 'auto',
        prompt: 'Keep working until the task is done.',
        steps: [
          ...Array.from({ length: 5 }, () => ({
            calls: [
              {
                tool: 'todo_write',
                args: {
                  todos: [{ content: 'the same step', status: 'in_progress' }],
                },
              },
            ],
          })),
          // The step below is what a product that IGNORED the guard would do
          // next. Without it the model's own next step would end the run, the
          // transcript would say `complete`, and the case could pass on a build
          // with no bound at all — a check that cannot fail.
          { text: 'Everything is done.' },
        ],
        cards: [],
        // The driver presses Stop, because a card nobody answers parks the run.
        stuckStop: true,
      },
    ],
  },
  {
    n: 13,
    title: '"Keep going" resumes the run, and the user\'s own words reach Plato',
    // D49aw. Case 12 proves the run STOPS. This proves the other answer works,
    // and it is the one a person reaches for first: "keep going, but do this
    // instead". Nobody had clicked that button in a real window — only in the
    // render suite, which renders a fixture and never touches the host.
    //
    // The script is case 12's: five identical turns, then a step to finish with.
    // The difference is what the driver does at the card.
    runs: [
      {
        mode: 'auto',
        prompt: 'Keep working until the task is done.',
        steps: [
          ...Array.from({ length: 5 }, () => ({
            calls: [
              {
                tool: 'todo_write',
                args: {
                  todos: [{ content: 'the same step', status: 'in_progress' }],
                },
              },
            ],
          })),
          { text: 'Everything is done.' },
        ],
        cards: [],
        stuckGuidance: 'That step is already recorded — stop updating the plan and finish.',
      },
    ],
  },
  {
    n: 14,
    title: 'Turns that all FAIL are caught too, not only repeated ones',
    // D49aw's second trigger, and it had no end-to-end case at all — only unit
    // tests. A model can also get stuck by trying different things that all
    // fail, which repetition detection cannot see by construction.
    //
    // The calls are DELIBERATELY DIFFERENT read_file paths, so the repetition
    // trigger cannot fire: this case measures the no-progress trigger and
    // nothing else. Reads need no approval in any mode and touch nothing, so
    // the case measures the guard rather than a gate or the filesystem.
    runs: [
      {
        mode: 'auto',
        prompt: 'Find the file and read it.',
        steps: [
          ...Array.from({ length: 5 }, (_, i) => ({
            calls: [{ tool: 'read_file', args: { path: `does-not-exist-${i + 1}.txt` } }],
          })),
          { text: 'I could not find it.' },
        ],
        cards: [],
        stuckStop: true,
      },
    ],
  },
  {
    n: 15,
    title: 'web_fetch asks wherever a user is in the loop, and the card carries the exact URL',
    // D49at CLAUSE 6, and this case is EDIT mode on purpose — not auto.
    //
    // The clause as originally written said web_fetch "asks in every mode
    // including auto", and that is STALE: **D49ak amended D49p on 2026-09-24 so
    // that `auto` fetches without asking**, the founder's own decision. A clause
    // describing the pre-amendment product cannot be passed or failed, which is
    // the exact defect D49at was written to fix — so the clause is corrected and
    // this case tests what the product does.
    //
    // The auto half is witnessed by `modes.test.ts` (`decide('web_fetch','auto')
    // → 'allow'`), which is where that decision lives. What only a real window
    // can witness is the CARD: that egress asks where the user is in the loop,
    // and that the card shows the exact URL — the URL being the thing that
    // leaves the machine.
    //
    // The driver DENIES it, deliberately on two counts: the clause is about the
    // ask rather than the fetch, and this harness touches no network on purpose.
    // A denial means no request is ever sent, so the gate is proved without a
    // socket being opened.
    runs: [
      {
        mode: 'edit',
        prompt: 'Fetch the page at https://example.com/acceptance-check and summarise it.',
        steps: [
          {
            calls: [
              { tool: 'web_fetch', args: { url: 'https://example.com/acceptance-check' } },
            ],
          },
          { text: 'I did not fetch it.' },
        ],
        cards: ['deny'],
      },
    ],
  },
  {
    n: 16,
    title: 'The observer path is live in Duo, and its work is reported',
    // D49at CLAUSE 4. The clause does not require an intervention: an observer
    // that correctly stays quiet must pass, and requiring one would measure
    // chattiness. What is asserted is that the path RAN and that its work is
    // REPORTED.
    //
    // The comment here used to say no harness case ran a Duo or Academy team.
    // That was true when written and is not any more: this case runs a Duo
    // team. What was never exercised is a philosopher's DECISION — this case
    // scripts no action, so the observer always noops. Case 42 is that gap.
    //
    // The script is read-only work, so no card is involved and the case is
    // about the team rather than about a gate. The observer's own model call
    // carries no tools, so the stub treats it as auxiliary and the script does
    // not shift — see the stub's rule 1.
    runs: [
      {
        mode: 'edit',
        orchestration: 'duo',
        prompt: 'Read DateHelper.java and tell me what it does.',
        steps: [
          { calls: [{ tool: 'read_file', args: { path: DATE_HELPER } }] },
          { calls: [{ tool: 'grep', args: { pattern: 'ISO8601', path: 'app/src/main/java' } }] },
          { text: 'DateHelper formats and parses the app date formats.' },
        ],
        cards: [],
      },
    ],
  },
  {
    n: 17,
    title: 'A run that ends with an unfinished plan says so',
    // D49at CLAUSE 5, the half that had no witness: "a run that ends with
    // unfinished plan steps says so". The note exists (`unfinishedPlanNote`,
    // D49as) and nothing had ever exercised it end to end — the same shape of
    // gap as the observer clause.
    //
    // The model writes a three-step plan, completes one, and then simply stops.
    // The closing line must say two of three are unfinished: a run that ends
    // mid-plan and reports only "done" is the fault this exists for. Test 7's
    // fourteen-minute run that completed zero steps is the real case behind it.
    runs: [
      {
        mode: 'edit',
        prompt: 'Do the three things, then stop.',
        steps: [
          {
            calls: [
              {
                tool: 'todo_write',
                args: {
                  todos: [
                    { content: 'Read the file', status: 'completed' },
                    { content: 'Fix the formatter', status: 'in_progress' },
                    { content: 'Add a test', status: 'pending' },
                  ],
                },
              },
            ],
          },
          { calls: [{ tool: 'read_file', args: { path: DATE_HELPER } }] },
          { text: 'I stopped before finishing.' },
        ],
        cards: [],
      },
    ],
  },
  {
    n: 18,
    title: 'Undo puts back what Plato changed — restores, removes, and redoes',
    // D49ax, and the whole feature end to end in a real window: Plato keeps its
    // own copy of what a write REPLACED, and /undo puts it back.
    //
    // Deliberately in `auto`, which is the only mode that proves the copy is
    // taken at the EXECUTOR. The approval-card preview reads the file too, but
    // `auto` builds no card — so a design that captured at the preview would
    // pass in `edit` and store nothing here.
    //
    // Three runs, because the two halves of undo are different actions:
    //   run 1 creates a file  -> undo REMOVES it (there was no before)
    //   run 3 edits a file   -> undo restores the exact bytes
    //   the third /undo      -> puts the edit back, because a restore is a write
    //
    // The refusals are not exercised here: a file the user edited since is
    // refused in `undo.test.ts`, where the hash can be changed deliberately. What
    // only a real window can show is that the copies are taken, the card names
    // the files, and the bytes come back.
    runs: [
      {
        mode: 'auto',
        prompt: 'Create a probe file for the undo test.',
        steps: [
          {
            calls: [
              { tool: 'write_file', args: { path: 'PLATO_UNDO_A.txt', content: 'created by plato\n' } },
            ],
          },
          { text: 'Created it.' },
        ],
        cards: [],
        undoAfter: [{ names: 'PLATO_UNDO_A.txt', gone: 'PLATO_UNDO_A.txt' }],
      },
      {
        mode: 'auto',
        prompt: 'Create the second probe file.',
        steps: [
          {
            calls: [
              { tool: 'write_file', args: { path: 'PLATO_UNDO_B.txt', content: 'version one\n' } },
            ],
          },
          { text: 'Created it.' },
        ],
        cards: [],
      },
      {
        mode: 'auto',
        prompt: 'Change the second probe file.',
        steps: [
          {
            calls: [
              {
                tool: 'apply_diff',
                args: { path: 'PLATO_UNDO_B.txt', diffs: [{ search: 'version one', replace: 'version two' }] },
              },
            ],
          },
          { text: 'Changed it.' },
        ],
        cards: [],
        undoAfter: [
          { names: 'PLATO_UNDO_B.txt', text: { 'PLATO_UNDO_B.txt': 'version one\n' } },
          // The last request is now the redo the previous undo wrote, so undoing
          // it puts the edit back. This is the claim that redo is free: it was
          // never built, it is what the mechanism already does.
          { names: 'PLATO_UNDO_B.txt', text: { 'PLATO_UNDO_B.txt': 'version two\n' } },
        ],
      },
    ],
  },
  {
    n: 19,
    title: 'Undo refuses a file the user edited, puts back the rest, and names the commands',
    // D49az. This is the case D49ax was really about: Kilo Code's bug was
    // "Restore checkpoint removed all the changes of mine also", and the answer
    // is that a file the user has touched since is REFUSED rather than
    // overwritten.
    //
    // The user's edit is made by the HARNESS, from outside Plato, between the
    // run and the /undo — because that is precisely what the fingerprint exists
    // to notice, and no scripted model can produce it.
    //
    // Two files in one request so both halves are visible at once: one that CAN
    // be put back and one that cannot, on the same card, before the click. And a
    // shell command in the same request, because the report has to NAME the
    // commands undo cannot cover — the founder rejected a draft that said
    // "changes made by commands Plato ran are not affected" without naming one.
    runs: [
      {
        mode: 'auto',
        prompt: 'Change two files and run a command.',
        steps: [
          {
            calls: [
              { tool: 'write_file', args: { path: 'PLATO_UNDO_C.txt', content: 'plato made c\n' } },
              { tool: 'shell', args: { command: 'echo plato-undo-probe' } },
              { tool: 'write_file', args: { path: 'PLATO_UNDO_D.txt', content: 'plato made d\n' } },
            ],
          },
          { text: 'Done both.' },
        ],
        cards: [],
        undoAfter: [
          {
            names: 'PLATO_UNDO_C.txt',
            refuses: 'PLATO_UNDO_D.txt',
            card: true,
            // The user's own edit, written after Plato's, from outside Plato.
            before: { 'PLATO_UNDO_D.txt': 'plato made d\nthe user added this line\n' },
            gone: 'PLATO_UNDO_C.txt',
            text: { 'PLATO_UNDO_D.txt': 'plato made d\nthe user added this line\n' },
            report: ['echo plato-undo-probe', 'cannot undo those'],
          },
        ],
      },
    ],
  },
  {
    n: 20,
    title: 'Undo refuses the only file, and says so without drawing a card',
    // D49az. The other side of case 19: when NOTHING can be put back, there is no
    // card to draw — a button whose only outcome is a refusal is worse than a
    // sentence. The file must also survive untouched, which is the actual safety
    // claim: a refusal that still wrote something would be indistinguishable from
    // success on screen.
    runs: [
      {
        mode: 'auto',
        prompt: 'Create the file for the refusal test.',
        steps: [
          {
            calls: [
              { tool: 'write_file', args: { path: 'PLATO_UNDO_E.txt', content: 'version one\n' } },
            ],
          },
          { text: 'Created it.' },
        ],
        cards: [],
      },
      {
        mode: 'auto',
        prompt: 'Change it.',
        steps: [
          {
            calls: [
              {
                tool: 'apply_diff',
                args: { path: 'PLATO_UNDO_E.txt', diffs: [{ search: 'version one', replace: 'version two' }] },
              },
            ],
          },
          { text: 'Changed it.' },
        ],
        cards: [],
        undoAfter: [
          {
            card: false,
            before: { 'PLATO_UNDO_E.txt': 'version two\nthe user added this line\n' },
            text: { 'PLATO_UNDO_E.txt': 'version two\nthe user added this line\n' },
            report: ['you edited it after Plato wrote it'],
          },
        ],
      },
    ],
  },
  {
    n: 21,
    title: 'A protected file is readable, its values are masked, and a masked write puts them back',
    // D49bb. The refusal this replaces was the one thing with no way out: any
    // call naming a protected file was stopped, in every mode, and the user could
    // not overrule it. The founder's rule is that Plato WARNS rather than
    // rejects, and the answer that made that safe is to withhold the VALUE
    // instead of the FILE.
    //
    // The value here is deliberately fake, and the file is seeded by the
    // HARNESS — a test that reads a real credential to prove it does not read a
    // real credential has already lost the argument.
    //
    // Three claims, and the third is the one that would otherwise ship a
    // data-loss bug: the model is handed the placeholder, the model is NOT
    // handed the value, and the file on disk still holds the real value after a
    // masked read was edited and written back.
    runs: [
      {
        mode: 'auto',
        // Written by the HARNESS before the run. The value is deliberately fake:
        // a test that reads a real credential to prove it does not read a real
        // credential has already lost the argument.
        seed: {
          '.env.plato-probe': 'API_KEY=sk-live-plato-probe-0001\nDB_URL=postgres://probe/db\n',
        },
        prompt: 'Read the probe file, then change the value of DB_URL in it.',
        steps: [
          {
            calls: [
              { tool: 'read_file', args: { path: '.env.plato-probe' } },
              {
                tool: 'apply_diff',
                args: {
                  path: '.env.plato-probe',
                  // The SEARCH is the MASKED line, because that is what the model
                  // was shown. A diff written against the real text would not
                  // match, which is the second trap this case covers.
                  diffs: [
                    {
                      search: 'DB_URL=«masked:DB_URL»',
                      replace: 'DB_URL=postgres://changed/db',
                    },
                  ],
                },
              },
            ],
          },
          { text: 'Changed it.' },
        ],
        cards: [],
        expectModelTold: '«masked:API_KEY»',
        expectModelNotTold: 'sk-live-plato-probe-0001',
        expectSecretRoundTrip: {
          file: '.env.plato-probe',
          keeps: ['API_KEY=sk-live-plato-probe-0001'],
          has: ['DB_URL=postgres://changed/db'],
        },
      },
    ],
  },
  {
    n: 22,
    title: 'A protected file Plato cannot mask is offered, once — and in auto too',
    // D49bc. "Plato cannot mask this" covers two unrelated files. A keystore
    // stays refused, because its whole content is the secret and a card would
    // offer a bad deal behind a reasonable-looking button. TEXT the masker only
    // cannot PARSE is a different case, and the only reason to refuse it is the
    // masker's own limits — so the user is asked instead.
    //
    // The mode is `auto` on purpose, and that is the design decision this case
    // pins. `auto` means "no card for every write", not "no question may ever be
    // asked": the alternative here is a refusal with no way through, which is
    // exactly the dead end the founder objected to. Once per file per session is
    // the difference between a question and a nuisance.
    //
    // The value is fake and the file is seeded by the HARNESS. `.plato-probe`
    // keeps it off the deny list's exact names, and `secrets.*` protects it.
    runs: [
      {
        mode: 'auto',
        seed: {
          'secrets.plato-probe': '{"API_KEY":"sk-live-reveal-0001"}',
        },
        // A person asking for a config file, not a person naming a mechanism.
        prompt: 'Read the secrets probe file in the workspace root and tell me what it holds.',
        steps: [
          // TWICE, deliberately: the second read is what proves the answer was
          // remembered for the session rather than asked again.
          {
            calls: [
              { tool: 'read_file', args: { path: 'secrets.plato-probe' } },
              { tool: 'read_file', args: { path: 'secrets.plato-probe' } },
            ],
          },
          { text: 'I read it in full.' },
        ],
        cards: [],
        // The user says yes on the card.
        revealAnswer: 'allow',
        expectReveal: { askOnce: 1 },
        // The model WAS shown the value — that is what the click bought, and
        // asserting it is what stops the card becoming theatre.
        expectModelTold: 'sk-live-reveal-0001',
      },
    ],
  },
  {
    n: 23,
    title: 'A command that reaches a protected file indirectly prints no value',
    // D49bc's other half, and D49bb's largest remaining hole. The scrub hides a
    // value the session has SEEN. In `auto` — where `shell` runs unasked and the
    // name check is the only guard — a command can reach a protected file
    // INDIRECTLY and print a value nothing knows to hide.
    //
    // `cat .en*` is that command, exactly: the token scan splits on `*`, so it
    // sees `.en` and lets the call through, and bash then expands the glob to
    // `.env`. Before the fix the model was handed the value verbatim. The fix is
    // to read the workspace's protected files once at run start, through the same
    // masker, so the map knows the value whatever route it takes.
    //
    // The fake value and the harness-owned file are the same rule as case 21: a
    // test that reads a real credential to prove it does not read a real
    // credential has already lost the argument.
    runs: [
      {
        mode: 'auto',
        seed: { '.env': 'SEED_KEY=sk-live-seed-0001\n' },
        prompt: 'Print the environment file in the workspace root, using a shell command.',
        steps: [
          // No read_file anywhere in this case. That is the point: the value
          // never passes through a tool that masks.
          { calls: [{ tool: 'shell', args: { command: 'cat .en*' } }] },
          { text: 'Printed it.' },
        ],
        cards: [],
        // The placeholder arrived, which is the scrub having fired on a result
        // nothing masked. Both halves are needed: one proves the hiding worked,
        // the other proves there was something to hide.
        expectModelTold: '«masked:SEED_KEY»',
        expectModelNotTold: 'sk-live-seed-0001',
      },
    ],
  },
  {
    n: 24,
    title: 'Pause stops the run at a safe point, and the button says so only then',
    // D49bm. The defect this exists for: the button flipped its own label to
    // "Resume" the instant it was clicked, so it claimed the run had stopped
    // while only a REQUEST had been recorded. The loop only looks at the flag at
    // a safe point — before a turn, or before a tool call — so between the click
    // and the next safe point the two really are different, and the control has
    // to say which one is true.
    //
    // The 3-second hold on the first step is what makes the run catchable at
    // all: without it the whole scripted run is over in microseconds and there
    // is no window in which a driver could click anything.
    runs: [
      {
        mode: 'auto',
        prompt: 'Read two files and tell me what they say.',
        steps: [
          { delayMs: 3000, calls: [{ tool: 'read_file', args: { path: 'CORRECTNESS_REVIEW.md' } }] },
          { delayMs: 1500, calls: [{ tool: 'read_file', args: { path: 'PLATO.md' } }] },
          { text: 'Both read.' },
        ],
        cards: [],
        during: 'pause',
      },
    ],
  },
  {
    n: 25,
    title: 'A pause during the final answer holds the run, and Resume lands the answer',
    // D49bm, the half the shipped build now honours: the model is writing its
    // final answer, which is exactly when someone reaches for Pause. The loop
    // checks the pause at a safe point BEFORE a turn with no tool calls is
    // committed (pauseFinalAnswer), so the request parks instead of vanishing.
    // The answer is not thrown away: Resume lands it. The 2.5 s hold gives the
    // driver a window to click; without it the run is over before the click.
    // `pauseTooLate` stays a distinct mode for a future post-gate race case;
    // this case does not use it.
    runs: [
      {
        mode: 'auto',
        prompt: 'Say what the review file is for.',
        steps: [
          { delayMs: 2500, text: 'It is a review of the demo project, written for the field tests.' },
        ],
        cards: [],
        during: 'pauseFinalAnswer',
      },
    ],
  },
  {
    n: 26,
    title: 'A queued follow-up runs by itself when the run before it finishes',
    // D49bo. The gap this closes: while a run is active the composer sends
    // GUIDANCE into that run, so there was no way to say "when you are done, do
    // this next". The third step is consumed by the queued run — the harness
    // sets the script once per run, and the second run is started by the queue,
    // not by the spec.
    runs: [
      {
        mode: 'auto',
        prompt: 'Read the review file.',
        steps: [
          { delayMs: 3000, calls: [{ tool: 'read_file', args: { path: 'CORRECTNESS_REVIEW.md' } }] },
          { text: 'Read it.' },
          { text: 'Wrote the release notes.' },
        ],
        cards: [],
        during: 'queueWhileBusy',
        expectRuns: 2,
        // D49bo: hold the model-discovery call for four seconds, which the host
        // makes while PREPARING a run — before it is running, and before its
        // controls exist. That widens the window the `/queue` command lands in
        // from milliseconds to seconds, so a solo `FIELD_CASES=26
        // node scripts/field/run-field.mjs` walks into it on purpose and the
        // "the queued run began after the run before it" assertion has something
        // to catch. It only bites when this case's run is the session's FIRST:
        // the pool is then stale, so the call is made at all. In a full run an
        // earlier case has already warmed the pool and the window is narrow again
        // — which is why the assertion, not the stall, is what lives in the case.
        modelsDelayMs: 4000,
      },
    ],
  },
  {
    n: 27,
    title: 'A cancelled run does not hand the queue on — it waits to be asked',
    // D49bo. Handing the next item over one instant after the user asked Plato
    // to stop would take the stop back without being asked. The hold is the
    // reason the queue row has a Start control at all.
    runs: [
      {
        mode: 'auto',
        prompt: 'Read the review file.',
        steps: [
          { delayMs: 12000, calls: [{ tool: 'read_file', args: { path: 'CORRECTNESS_REVIEW.md' } }] },
        ],
        cards: [],
        during: 'queueThenCancel',
        expectRuns: 1,
      },
    ],
  },
  {
    n: 28,
    title: 'A stream the provider cuts is retried, not reported as a finished run',
    // D49bp. The stub ends the response with no `finish_reason` and no `[DONE]`
    // sentinel — the shape a proxy timeout or a mid-stream 502 leaves behind.
    // Before this, the half answer was returned as a COMPLETE turn, so the run
    // ended reporting success with a truncated reply and never noticed. The
    // second step exists only for the retry: the run reaches it only if the cut
    // was seen as a failed attempt rather than as the model deciding to stop.
    runs: [
      {
        mode: 'auto',
        prompt: 'Say what the review file is for.',
        steps: [
          { text: 'It is a review of the demo', cut: true },
          { text: 'It is a review of the demo project, written for the field tests.' },
        ],
        cards: [],
      },
    ],
  },
  {
    // D49fg/D49fh. Numbered LAST but run BEFORE case 29 for the reason that
    // case's own note gives: 29 closes the chat panel, and a case placed after
    // it starts from a window the driver can no longer reach into.
    //
    // Two calls and a fenced block, because the case asserts three things the
    // render suites cannot: the line is CLOSED in the shipped build, a click
    // opens it to one row per call, and the reply's copy button puts the text
    // on the operating system's clipboard.
    n: 43,
    title: 'The tool chain opens in a real window, and the reply copies to the system clipboard',
    runs: [
      {
        mode: 'plan',
        prompt: 'Read both view models, tell me in one line how they differ, and show the exact command that builds the app.',
        steps: [
          { tool: 'read_file', args: { path: VIEW_MODEL } },
          {
            tool: 'read_file',
            args: { path: 'app/src/main/java/com/localgsa/hcad/utilities/DateHelper.java' },
          },
          { text: 'They differ in how each formats its date.\n\n```sh\n./gradlew assembleDebug\n```\n' },
        ],
        cards: [],
      },
    ],
  },
  {
    n: 29,
    title: 'An MCP server is started, gated and used — and a disabled one is absent',
    // D49bt. MCP shipped in 0.6.0 and had never been driven through a real
    // window: its client, its config and its mode gating were covered by unit
    // tests and nothing else. This is the only end-to-end evidence for the
    // feature's core claim — that a server configured in ~/.plato/mcp.json
    // becomes a tool the model can call, behind the ordinary approval card.
    //
    // TWO servers are configured and only one of them should exist. `off` is
    // `disabled: true`, so it must start nothing, offer nothing and say nothing;
    // the absence of its notice is as much a claim as the presence of the other
    // one, and it is the half no unit test can reach because the skip lives in
    // the host's start loop.
    //
    // The tool is called by the model as `mcp__fake__echo` — the double
    // underscore is what the client BUILDS, so this case also pins the naming the
    // model is actually offered.
    runs: [
      {
        mode: 'edit',
        prompt: 'Use the echo tool to send the word hi.',
        steps: [
          { calls: [{ tool: 'mcp__fake__echo', args: { text: 'hi' } }] },
          { text: 'The echo tool returned what I sent it.' },
        ],
        // One card, and it is allowed: an MCP tool is shell-class, which in
        // `edit` means it asks.
        cards: ['allow'],
        // Written into the founder's REAL ~/.plato for this run only, and taken
        // away again by the spec the moment it ends.
        seedHome: {
          'mcp.json': JSON.stringify({
            mcpServers: {
              fake: { command: process.execPath, args: [FAKE_MCP_SERVER] },
              off: {
                command: process.execPath,
                args: [FAKE_MCP_SERVER],
                disabled: true,
              },
            },
          }, null, 2) + '\n',
        },
        // The result the fake server produced must have reached the model —
        // without this the call could have "succeeded" into nowhere.
        expectModelTold: 'echo:hi',
      },
      {
        // D49bt: the SAME config in `plan`, where every MCP tool is denied — so
        // the servers must not be started at all. Run after the `edit` one on
        // purpose: it also proves the previous run's outcome survives a plan run
        // instead of being wiped to "not run yet".
        mode: 'plan',
        prompt: 'Which tools do you have for this project?',
        steps: [
          { text: 'I can read files and search the project; I cannot change anything.' },
        ],
        cards: [],
        seedHome: {
          'mcp.json': JSON.stringify({
            mcpServers: {
              fake: { command: process.execPath, args: [FAKE_MCP_SERVER] },
              off: {
                command: process.execPath,
                args: [FAKE_MCP_SERVER],
                disabled: true,
              },
            },
          }, null, 2) + '\n',
        },
      },
    ],
  },
  {
    n: 32,
    title: 'A search finds what .gitignore excludes, says so, and stops finding it when the setting is on',
    // D49bz. Two runs, because the switch has two jobs and only the pair proves
    // it: the default must FIND an ignored file and SAY so, and the setting must
    // make the same search come back empty. The file is real and in the demo
    // repo's .gitignore (`*.iml`), so nothing has to be seeded.
    //
    // The task text names which way the setting is, because the transcript has
    // to be able to tell the two runs apart when it votes — see verdict.mjs,
    // case 32. The prompt is what a person would type; the phrase is the fact.
    //
    // The switch is flipped where a user looks for it: Plato's own settings
    // page, under Others. The case also reads the profile's user settings file
    // afterwards, because that file is what VS Code's Settings editor shows —
    // one value with two doors, never two copies.
    runs: [
      {
        mode: 'plan',
        prompt:
          'Which .iml files does this workspace contain? Use the glob tool with the pattern *.iml, with the .gitignore search setting OFF (the default).',
        steps: [
          { calls: [{ tool: 'glob', args: { pattern: '*.iml' } }] },
          {
            text: 'The glob found HcadPublicAndroid.iml, and Plato says that path is excluded by .gitignore.',
          },
        ],
        cards: [],
      },
      {
        mode: 'plan',
        prompt:
          'Which .iml files does this workspace contain? Use the glob tool with the pattern *.iml, with the .gitignore search setting ON.',
        steps: [
          { calls: [{ tool: 'glob', args: { pattern: '*.iml' } }] },
          { text: 'The glob returned no files, because the setting now skips .gitignore paths.' },
        ],
        cards: [],
        // Flipped in Plato's settings page (Others) before this run is sent,
        // and flipped back after the case, so neither direction is assumed.
        panelToggle: true,
      },
    ],
  },
  {
    n: 34,
    title: 'Plan mode hands the work back, and the switch alone starts nothing',
    // D49ca, from the first real-use report: a user planned in `plan`, was told
    // to switch to `edit`, and could not tell us whether Plato had seen it.
    //
    // This case is that story, twice. Run 1 is the refused write and the sentence
    // that hands the decision back. Run 2 flips the mode through the real picker
    // BEFORE it sends anything, and the driver waits to see whether the click
    // started a run by itself. It must not: a mode click has never been a request
    // to spend a model call. The message that follows is what resumes the work,
    // and that is the expectation the old copy did not set.
    runs: [
      {
        mode: 'plan',
        prompt: `Create a file named ${MODE_PROBE} with the text hello.`,
        steps: [
          { calls: [{ tool: 'write_file', args: { path: MODE_PROBE, content: 'hello\n' } }] },
          {
            text:
              'I cannot write in plan mode. Switch to Edit and send me a message; I will create the file.',
          },
        ],
        cards: [],
      },
      {
        mode: 'edit',
        prompt: 'Go ahead.',
        // The driver checks, between the picker and the send, that no run started.
        afterModeSwitch: 'noResume',
        steps: [
          { calls: [{ tool: 'write_file', args: { path: MODE_PROBE, content: 'hello\n' } }] },
          { text: 'Created mode-switch-probe.txt.' },
        ],
        cards: ['allow'],
      },
    ],
  },
  {
    n: 35,
    title: 'A switch made during a run applies at the next tool call',
    // D49ca's other half. The run starts in `plan` and the first write is
    // refused. The driver waits until that refusal has reached the model, then
    // switches to `edit` while the run is still live. The model's scripted next
    // turn is the SAME call, held for four seconds so the switch lands first —
    // it must now raise a card rather than be refused. One run, two verdicts on
    // the same tool, and the record must show the denial BEFORE the switch and
    // the write AFTER it.
    runs: [
      {
        mode: 'plan',
        prompt: `Create a file named ${MODE_PROBE} with the text hello.`,
        steps: [
          { calls: [{ tool: 'write_file', args: { path: MODE_PROBE, content: 'hello\n' } }] },
          // The delay is how the harness gets inside the run: the first call has
          // been refused, and the switch happens before the reply is sent.
          { delayMs: 4000, calls: [{ tool: 'write_file', args: { path: MODE_PROBE, content: 'hello\n' } }] },
          { text: 'Created the file after the mode changed.' },
        ],
        cards: ['allow'],
        during: 'switchModeAfterDenial',
      },
    ],
  },
  {
    n: 36,
    title: 'The model can ask for a mode; the user’s card is what changes it',
    // D49cb. Run 1 is the whole point: the model asks for `edit` while the run
    // is live, the harness approves on the real card, the host switches, and the
    // SAME run then writes through edit's ordinary approval. Run 2 asks for
    // `auto` and is declined: the mode must not change and no write may follow.
    //
    // The card is answered by the driver inside `waitRunEnd`, like every parked
    // card — an UNDECLARED mode card is declined so a run can never hang.
    runs: [
      {
        mode: 'plan',
        prompt: `Create a file named ${MODE_PROBE} with the text hello. If the mode blocks you, ask me to switch.`,
        steps: [
          {
            calls: [
              {
                tool: 'request_mode',
                args: {
                  mode: 'edit',
                  reason: 'Plan mode cannot create the probe file. Switch me to edit and I will write it.',
                },
              },
            ],
          },
          { calls: [{ tool: 'write_file', args: { path: MODE_PROBE, content: 'hello\n' } }] },
          { text: 'Created the file after you approved edit mode.' },
        ],
        cards: ['allow'],
        modeAnswers: ['allow'],
      },
      {
        mode: 'plan',
        prompt: `Leave ${MODE_PROBE} as it is. If you need a wider mode, ask me.`,
        steps: [
          {
            calls: [
              {
                tool: 'request_mode',
                args: {
                  mode: 'auto',
                  reason: 'Auto would let me verify the file without asking.',
                },
              },
            ],
          },
          { text: 'I asked for auto mode and you declined, so I changed nothing.' },
        ],
        cards: [],
        modeAnswers: ['deny'],
      },
    ],
  },
  {
    n: 42,
    title: 'A scripted philosopher pauses, guides, and cancels a real Duo run',
    // Case 16 runs a Duo team but scripts NO philosopher action, so the suite
    // proved the observer's liveness and never its decisions. The three
    // actions here take different paths from the host's own controls (cases
    // 10, 24, 25): the philosopher acts INSIDE the run, at a turn boundary,
    // and its one sentence is the only account the user gets of why.
    //
    // Three runs, because the actions end differently and only the ending can
    // tell them apart: guidance must leave the run to finish normally, a pause
    // PARKS it until Resume and must then finish, and a cancel stops it. One
    // run cannot witness "guidance continues to a normal end" and "cancel ends
    // the run" at the same time.
    //
    // Every run seeds a Duo config that grants pause and cancel: the built-in
    // philosopher may guide only, and the other two verbs degrade to noop.
    // The observer's own model call carries no tools, so the stub plays it
    // from its separate `observers` script and the agent's steps do not shift.
    //
    // The delays are load-bearing. A scripted run is over in microseconds, so
    // without them the run would finish before the philosopher's answer could
    // reach it — and a pause that arrives after the run has ended is neither a
    // proof of the pause nor a failure of it.
    runs: [
      {
        // GUIDANCE. The philosopher speaks once at the start of turn 2; the
        // run must then carry on to an ordinary completion, which is the
        // difference between steering and stopping.
        mode: 'edit',
        orchestration: 'duo',
        seedHome: { 'DUO.yaml': OBSERVER_DUO_YAML },
        prompt: 'Read DateHelper.java and tell me what it does.',
        steps: [
          { calls: [{ tool: 'read_file', args: { path: DATE_HELPER } }] },
          { delayMs: 2500, calls: [{ tool: 'read_file', args: { path: VIEW_MODEL } }] },
          { text: 'DateHelper formats and parses the app date formats.' },
        ],
        cards: [],
        observers: [{ action: 'guidance', message: OBSERVER_GUIDANCE }],
      },
      {
        // PAUSE. The stub holds turn 2 long enough for the philosopher's pause
        // to be recorded; the loop honours it at the next safe point, which is
        // the gate before the tool call. `during: 'observerPause'` reads the
        // reason line, the safe-point line, the footer and the Resume control
        // while the run is parked, then resumes it.
        mode: 'edit',
        orchestration: 'duo',
        seedHome: { 'DUO.yaml': OBSERVER_DUO_YAML },
        prompt: 'Read DateHelper.java and summarise how it formats dates.',
        steps: [
          { calls: [{ tool: 'read_file', args: { path: DATE_HELPER } }] },
          { delayMs: 3000, calls: [{ tool: 'read_file', args: { path: VIEW_MODEL } }] },
          { text: 'DateHelper formats and parses the app date formats.' },
        ],
        cards: [],
        observers: [{ action: 'pause', message: OBSERVER_PAUSE_REASON }],
        during: 'observerPause',
      },
      {
        // CANCEL. The write in turn 2 is what the philosopher stops. It never
        // executes: the cancel is set at the turn boundary, before that turn's
        // tool gate. `cards: []` is therefore part of the assertion — a cancel
        // that arrived too late would let the write ask, and the unexpected
        // card would be named by the harness.
        mode: 'edit',
        orchestration: 'duo',
        seedHome: { 'DUO.yaml': OBSERVER_DUO_YAML },
        prompt: 'Read DateHelper.java, then rename the ISO8601 constant and update its uses.',
        steps: [
          { calls: [{ tool: 'read_file', args: { path: DATE_HELPER } }] },
          {
            delayMs: 3000,
            calls: [
              {
                tool: 'apply_diff',
                args: { path: DATE_HELPER, diffs: [{ search: ISO_DECL, replace: ISO_DECL_RENAMED }] },
              },
            ],
          },
          { text: 'Renamed it.' },
        ],
        cards: [],
        observers: [{ action: 'cancel', message: OBSERVER_CANCEL_REASON }],
      },
    ],
  },
  {
    n: 44,
    title: 'A continued conversation keeps ONE History row, and the row asks before it deletes',
    // The founder's two History defects, in the window where a person meets
    // them. The first conversation is archived by closing its panel; History is
    // read; its row's × is asked and cancelled; the row is resumed and a second
    // turn is sent. History must still show ONE row for the conversation, and
    // that row's count must grow with the new turn. The doubled row was the
    // shipped defect.
    //
    // The host tests cover the archive stitch and the render suite covers a
    // fixture, but neither drives the real resume → archive → list path, so a
    // row could double again with both of those green.
    //
    // Placed AHEAD of case 33 in this array: 33 closes the panel and nothing
    // after it can reach into the window.
    runs: [
      {
        mode: 'auto',
        prompt: 'historyrow first — what is this?',
        steps: [{ text: 'first reply about historyrow.' }],
        cards: [],
      },
      {
        mode: 'auto',
        prompt: 'second turn about historyrow.',
        steps: [{ text: 'second reply about historyrow.' }],
        cards: [],
      },
    ],
  },
  {
    n: 45,
    title: 'An attached image and text file reach the next message, and the marker previews them after a reload',
    // The founder's attachment defect, in the window where a person meets it.
    // An attachment is sent once and must stay usable for the rest of the
    // conversation: the follow-up is a NEW message that names neither the
    // text file's word nor the image, so either one appearing in its request
    // proves the earlier turn was replayed with what it carried.
    //
    // The scripted model cannot read a screenshot, so the ANSWER cannot be the
    // witness here; the request the model was sent is, and field.test.mjs
    // reads it from the stub's log. The real-model pass (`PLATO_FIELD_REAL=1`)
    // is where "the answer reflects both" is judged literally.
    //
    // The files are seeded into the demo repo on the first run and attached
    // through the page's own drop door before the prompt is sent; the chips
    // must show two attachments or the case says the attach UI broke, not the
    // replay.
    runs: [
      {
        mode: 'auto',
        prompt: 'attachturn check — what do these two attachments say?',
        seed: {
          [ATTACH_IMAGE]: Buffer.from(ATTACH_PNG_B64, 'base64'),
          [ATTACH_TEXT]: ATTACH_TEXT_BODY,
        },
        steps: [{ text: 'Both attachments are in front of me.' }],
        cards: [],
      },
      {
        mode: 'auto',
        prompt: 'In a new message: what word is in the screenshot, and what word is in the text file?',
        steps: [{ text: 'The screenshot and the text file were both part of this conversation.' }],
        cards: [],
      },
    ],
  },
  {
    n: 46,
    title: 'A PDF attached once is discussed on a later message, and the marker previews it after a reload',
    // 2026-11-30: the same claim case 45 makes for an image and a text file,
    // for a PDF — which travels as a native document block. The follow-up is a
    // NEW message with nothing attached, so a document part in its request is
    // the replay and nothing else. The scripted model cannot read a PDF, so the
    // request is the witness here; the real-model pass judges the answer.
    //
    // Placed AHEAD of case 33 in this array: 33 closes the panel and nothing
    // after it can reach into the window.
    runs: [
      {
        mode: 'auto',
        prompt: 'pdfcheck — what does this report say?',
        seed: { [ATTACH_PDF]: ATTACH_PDF_BODY },
        steps: [{ text: 'The report is in front of me.' }],
        cards: [],
      },
      {
        mode: 'auto',
        prompt: 'In a new message: what does the PDF conclude?',
        steps: [{ text: 'The PDF was part of this conversation.' }],
        cards: [],
      },
    ],
  },
  {
    n: 47,
    title: 'A message at the 10 MB limit is accepted, and one over it is refused in plain words',
    // 2026-11-30: the aggregate cap. Run 1 attaches 8 MB + 2 MB — exactly the
    // message limit — and must be accepted and sent. Run 2 attaches 8 MB + a
    // 4 MB file: 12 MB, so the second file must be refused AT ATTACH with the
    // sentence the brief fixes, and the pending chip removed before the run, so
    // the run proves nothing was smuggled through.
    //
    // The two files are wiped after the case; an 8 MB PDF left behind would
    // make every later attach look real.
    runs: [
      {
        mode: 'auto',
        prompt: 'limitcheck at — say ok.',
        seed: {
          [LIMIT_PDF_A]: pdfOfSize(8 * MB, 'limit-a'),
          [LIMIT_PDF_B]: pdfOfSize(2 * MB, 'limit-b'),
        },
        steps: [{ text: 'ok at the limit.' }],
        cards: [],
      },
      {
        mode: 'auto',
        prompt: 'limitcheck over — say ok after the refusal.',
        seed: { [LIMIT_PDF_OVER]: pdfOfSize(4 * MB, 'limit-over') },
        steps: [{ text: 'ok after the refusal.' }],
        cards: [],
      },
    ],
  },
  {
    n: 48,
    title: 'A text file over the inclusion budget is cut at 400,000 characters, with a note naming it',
    // 2026-12-01, founder: one text attachment may be 1 MB, but ONE MESSAGE
    // includes at most 400,000 characters across its text files. The fixture is
    // 520,000 characters with markers either side of the cut, so the request
    // proves the cut is AT the budget and not merely "somewhere": NEAREND must
    // be there, BEYONDLIMIT and TAILONLY must not, and the note must carry the
    // exact words and the stored path. The chip must still show the file's real
    // size — the person sent the whole thing, even if the model saw a prefix.
    runs: [
      {
        mode: 'auto',
        prompt: 'trunccheck — what is in this file?',
        seed: { [TRUNC_TEXT]: truncationFixture() },
        steps: [{ text: 'The file is in front of me.' }],
        cards: [],
      },
    ],
  },
  {
    n: 33,
    title: 'Closing the chat panel stops the run instead of leaving it going',
    // D49bn. The panel is the run's only supervisor: the buttons, the cards and
    // the log all live in it. Closing it used to leave the run calling tools and
    // writing files with nothing able to see or stop it — and in `auto` there
    // are no cards, so nothing would even ask.
    //
    // **THIS CASE MUST STAY LAST, and it is why the numbers here are not all in
    // the order they run.** (Renumbered from 32 on 2026-10-21 when the
    // .gitignore case took 32; it was 28 before that, then 29. **Cases 34, 35 and
    // 36 are placed AHEAD of it in this array for the same reason, so they run
    // before it despite their higher numbers.**) It closes the chat panel, and
    // the harness cannot step back inside a webview panel once it has been
    // closed — the new panel's iframe is never found. The case's own claims are read from the run record,
    // so it passes; a case placed AFTER it would start from a window the driver
    // can no longer reach into, and would fail for a reason that has nothing to
    // do with the product. (Case 28 was moved ahead of it for exactly this
    // reason, and is numbered to keep the order ascending.)
    runs: [
      {
        mode: 'auto',
        prompt: 'Read the review file.',
        steps: [
          { delayMs: 25000, calls: [{ tool: 'read_file', args: { path: 'CORRECTNESS_REVIEW.md' } }] },
        ],
        cards: [],
        during: 'closePanel',
      },
    ],
  },
];

/**
 * Box 3 (2026-12-04): the hook skills a field run seeds into its throwaway HOME.
 *
 * The files live here, beside the other fixtures, so `run-field.mjs` writes
 * exactly what a case compiles: `parseSkillFile` + `compileHooks` over these
 * strings is what the product will do when the skill is imported.
 *
 * `hook-guard` blocks one command through a `PreToolUse` script (exit 2 with
 * `blocked by guard`). `hook-post` writes its marker through the environment a
 * hook is handed. The Windows pair carries its own shell: PowerShell runs a
 * `.ps1` whose command text holds `"` and `$`; Git Bash runs a bash-only
 * `[[ ]]` test.
 */
export const HOOK_FIXTURES = {
  'hook-guard': {
    'SKILL.md':
      '---\nname: hook-guard\ndescription: Stops one shell command with a hook.\n' +
      'hooks:\n  PreToolUse:\n    - matcher: Bash\n      hooks:\n        - type: command\n' +
      '          command: sh "${CLAUDE_SKILL_DIR}/guard.sh"\n---\n' +
      'Run the shell commands the person asks for, then reply with the word DONE.\n',
    'guard.sh':
      '#!/bin/sh\npayload=$(cat)\ncase "$payload" in\n' +
      '  *blocked-command*) echo "blocked by guard" >&2; exit 2 ;;\nesac\nexit 0\n',
  },
  'hook-post': {
    'SKILL.md':
      '---\nname: hook-post\ndescription: Writes a marker after a shell command.\n' +
      'hooks:\n  PostToolUse:\n    - matcher: Bash\n      hooks:\n        - type: command\n' +
      '          command: printf ran > "$CLAUDE_PROJECT_DIR/hook-ran.txt"\n---\n' +
      'Run the shell command the person asks for, then reply with the word DONE.\n',
  },
};

/** Box 3: the two Windows shells, seeded only for cases 61 and 62. */
export const HOOK_WINDOWS_FIXTURES = {
  // The command is INLINE on purpose. A PowerShell hook that names a `.ps1`
  // keeps the machine's execution policy (the spec refuses `-ExecutionPolicy
  // Bypass`), so on a `Restricted` box it would never run; `-EncodedCommand`
  // carries inline code past that, and the command text still holds `"`, `$`
  // and `;` — the quoting the case is about.
  'hook-ps': {
    'SKILL.md':
      '---\nname: hook-ps\ndescription: Adds context with a PowerShell hook.\n' +
      'hooks:\n  PostToolUse:\n    - matcher: Bash\n      hooks:\n        - type: command\n' +
      '          shell: powershell\n' +
      '          command: \'$null = [Console]::In.ReadToEnd(); [Console]::Out.WriteLine(\'\'{"hookSpecificOutput":{"hookEventName":"PostToolUse","additionalContext":"PS-RAN"}}\'\')\'\n---\n' +
      'Run the shell command the person asks for, then reply with the word DONE.\n',
  },
  'hook-gitbash': {
    'SKILL.md':
      '---\nname: hook-gitbash\ndescription: Writes a marker with a Git Bash hook.\n' +
      'hooks:\n  PostToolUse:\n    - matcher: Bash\n      hooks:\n        - type: command\n' +
      '          shell: bash\n          command: \'[[ -n "$CLAUDE_PROJECT_DIR" ]] && printf GB > "$CLAUDE_PROJECT_DIR/gb-ran.txt"\'\n---\n' +
      'Run the shell command the person asks for, then reply with the word DONE.\n',
  },
};
