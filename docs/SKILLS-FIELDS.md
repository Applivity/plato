# Skill frontmatter fields and the open phase-2 options

Internal reference, written 2026-12-02. It began as a founder briefing on the
skill fields and the options for the next phase. The scope was decided on
2026-12-02; the later rounds stay open and are marked **decision pending**.

The measurements come from the 594-skill corpus run in section J of the build
spec at `plato-artifacts/RND-skills-build-spec-20261202.md` (a sibling of this
repository). A value that is not in that section is marked unmeasured.

## 1. What a skill is

A skill is a folder that holds a file named `SKILL.md`. The file has two parts:
a header (the YAML frontmatter between `---` lines) and a body.

The header holds a name, a description and optional extra fields. The model sees
only the name and the description until the skill is used. The body enters the
conversation only when the person types `/name` or the model loads the skill. An
idle skill is therefore cheap: it costs its description, not its body.

## 2. The fields

"Measured use" counts a field once for each skill that has it in its header,
over the 594 candidates. "Plato today" is the current build.

| Field | What it does in Claude | Measured use | Plato today |
|---|---|---:|---|
| `allowed-tools` | Tools Claude may use without asking for the turn that invokes the skill. | 23 | Honoured as a card-gated grant in edit; run or session scope; ask→allow only; plan is never overridden. |
| `disallowed-tools` | Tools removed from Claude's pool while the skill is active. | 6 | Honoured as subtraction; it lasts for the run. |
| `tools` | No documented meaning in Claude, which ignores a field it does not know; other agent products use it for the same idea as `allowed-tools`. | 2 | Preserved and ignored. |
| `hooks` | Hook definitions keyed by event, such as `PreToolUse`. | 1 | Honoured after one consent card at load (Box 3); armed for the run that loaded the skill; asked again when the set changes. |
| `context` | `fork` runs the skill in a forked subagent. | 1 | Preserved and ignored; Plato has one worker. |
| `model` | Model for the turn, or for the forked subagent. | 0 | Ignored; the session model stays. |
| `effort` | Effort level for the turn, or for the forked subagent. | 0 | Ignored. |
| `paths` | Glob patterns for files that activate the skill. | 0 | Ignored; a skill runs by name. |
| `background` | With `context: fork`, wait for the result or run it in the background. | 0 | Ignored. |
| `shell` | Shell for `!` commands: `bash` by default, or `powershell`. | 0 | Ignored; Plato picks the interpreter by platform. |

`agent` belongs with `context`. It is not counted in section J, so its use is
unmeasured.

Two skills in the 594 run inline shell commands in their text. Phase 1 refused
them at import, and the other 592 imported. Box 1 imports and runs them through
the ordinary approval card, Box 2 honours `allowed-tools` as a card-gated
grant, and Box 3 honours `hooks` after one consent card at load. `context`,
`agent`, `model`, `effort`, `paths`, `background`, `shell` and `tools` stay
ignored.

## 3. Observed values

The values matter more than the counts, because they set the size of an
implementation.

`allowed-tools` is a permission mini-language, not a list of bare names.

Values verified in a skill header:

- `Bash(git:*)`, and the mixed form `Read Edit Bash(git:*) Bash(gh issue:*)
  Bash(gh pr:*)` (make-repo-contribution);
- a long list with `Bash(mkdir *)`, `Bash(cp *)` and
  `Bash(python3 ${CLAUDE_SKILL_DIR}/scripts/ledger.py *)` (siege);
- `shell(git:*)` (git-commit);
- a YAML flow list of foreign MCP names, `['Azure MCP/documentation', ...]`
  (azure-role-selector);
- `ask_user, sql, fetch_copilot_cli_documentation` (copilot-cli-quickstart).

Values that appear only in skill text or examples, not in a header:

- `Bash(*)` and `Bash(npm:*)` (command-development, a skill that documents the
  format);
- `mcp__plugin_asana_asana__*` (mcp-integration, line 218, after its
  frontmatter);
- `gpt-4.1` and `Claude Sonnet 4`.

A field written for this corpus must parse the pattern syntax, expand `${...}`,
and accept names it does not know. An implementation that accepts bare names
only would cover part of the real values and would look more complete than it
is.

`search/codebase` is a value of the `tools` field in the VS Code/Copilot
format, not an `allowed-tools` value. `model` has no use in a header in the
594.

## 4. The modes, and the shell gate

The three modes are in `packages/core/src/runtime/modes.ts`.

- **plan** looks and does not touch. On macOS and Linux it allows a read-only
  shell command (`git status`, `grep`) and denies a command that can change
  anything. On Windows it denies every shell command.
- **edit** changes the project and asks first. A write asks. A command asks
  unless the read-only parser can prove it safe.
- **auto** asks nothing.

The read-only check is a bash parser. It can prove what `git status` does. It
cannot prove what `cmd.exe` or PowerShell will do with the same text. That is
why Windows plan denies every command, and why edit on Windows asks for every
command.

## 5. The open decisions

### 5.1 What phase 2 covers — decided 2026-12-02

The narrow scope was chosen:

- inline shell blocks run through the ordinary approval card;
- `disallowed-tools` works as subtraction;
- a shell block that would change files gets a mode card at invocation in plan
  mode (section 5.3);
- the phase-1 debts: all three are closed — the terminal's Update page action
  and the Visual Studio 2022 window on 2026-12-02, and the `/skills` page on
  reload in `f1170176`.

`allowed-tools` is done (Box 2, 2026-12-03) and `hooks` is done (Box 3,
2026-12-04). `context`, `agent`, `model`, `effort`, `paths`, `background` and
the `shell` field follow.

### 5.2 `allowed-tools` semantics — decided 2026-12-03: honoured as a grant (Box 2)

`allowed-tools` is a card-gated grant, not ignored. In edit only, Plato draws
one card at load, for a typed or a model-loaded skill, and asks a skill loaded
earlier at the first edit moment after a mode switch. It may turn ask into
allow only, never deny into allow; plan is never overridden, and
`disallowed-tools` is subtracted first. The three options are "Allow this
time", "Allow for this session" and "Ask every time", with the first as the
default. A dismissal (Esc or close) stores no decline and is not offered again
in that run; "Ask every time" stores a decline for that pattern set for the
session. A session grant is in memory, is not saved, and is revoked from
`/skills`; the user-facing word is "session". An unknown tool name, a non-Bash
`Tool(content)` pattern, and every shell entry on Windows do nothing. The
narrowing option stays not recommended.

### 5.3 A skill's command in plan mode — decided 2026-12-02

A shell block that would change files gets the mode card at invocation:

- plan only, and the card shows the actual command;
- the mode switches to edit first, then the command runs;
- no auto option in this card;
- once per invocation;
- it does not count against the model's three requests;
- on cancel, one sentence and no run.

For a model tool call that plan denies, the existing `request_mode` path stands.
The unaided measurement passed on 2026-12-02 — the model asked plan→edit within
one turn of the denial — so no denial card is built. An approved switch
persists, exactly as every other mode switch does.

### 5.4 The `shell` field — deferred 2026-12-02

Defer. Plato chooses the interpreter by platform today (`/bin/bash` on macOS and
Linux, `cmd.exe` on Windows) and has no per-command choice. The field has 0
measured uses. To honour it, the executor would need a shell choice for each
command, which it does not have.

### 5.5 `hooks` — decided 2026-12-04: honoured after consent (Box 3)

A skill's hooks run only after an explicit consent card at load, in plan, edit
and auto. The hooks are armed for the run that loaded the skill; the answer is
kept in memory for the conversation, and `/new`, `/resume`, a closed editor
panel and a changed hook set each void it. A dismissed card stores nothing and
is not offered again in that run. A declined or unanswered skill still runs,
without hooks, and the model is told not to rely on them. A hook may block one
tool call or add labelled context, and nothing else: it never allows, defers,
rewrites the input or stops the run, and it cannot bring back a tool that
`disallowed-tools` removed. A failure is fail-open with a visible notice. On
Windows Plato uses Git Bash first, PowerShell when Git Bash is absent, and
`shell: powershell` anywhere; the card names the shell. Round 1 events are
`PreToolUse`, `PostToolUse` and `PostToolUseFailure`; a hook that declares `if`
is not offered. The research, the limits and the exact copy are in
`plato-artifacts/RND-skills-hooks-build-20261204.md`.

**The card, for the field harness.** The editor draws `.card.skills-hooks` with
`data-skill` on the card and `data-value` `run`, `session` or `decline` on the
three answers; `.skills-close` closes it; `.sh-line` is one hook line,
`.sh-caution` the red caution, and `.skills-foot` the foot. The plan → edit
card's foot is `.card.mode-card .mode-foot`. The `/skills` action that revokes
a session consent is `hook-revoke` in the editor and `revoke-hooks` in the
terminal.

## 6. The card design that follows

One gate, not a second permission path. A skill's command goes through the
approval card that already exists.

- **edit:** the ordinary approval card carries one extra line that names the
  skill the command came from.
- **auto:** no card.
- **plan:** the current denial.
