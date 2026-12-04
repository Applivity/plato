# Plato CLI

Plato is an AI coding agent for the terminal. It shows its work, lets you steer
mid-run, and stops at a safe point. The same engine powers the
[VS Code extension](https://marketplace.visualstudio.com/items?itemName=applivity.plato).

**Plan, edit, or auto. Solo, duo, or academy. You hold the switch.**

[plato.applivity.com](https://plato.applivity.com) · [Install](#install) ·
[Authenticate](#authenticate) · [Teams](#teams) · [Commands](#commands) ·
[Source](https://github.com/Applivity/plato)

**0.5.5** uses the person's word for a run the person ended, and remembers
approved files as files rather than as a tool. Ctrl+C now reads "Stopping at
the next safe point. Press Ctrl+C again to exit."; a stopped run's closing line
reads "Run ended: stopped."; and `plato doctor` reports the last run as stopped.
Before this release those lines said "cancelling" and "cancelled", the same
word a philosopher's own decision uses. The run record keeps `cancelled`,
because that value is shared with that decision and cannot say who ended the
run. The philosopher's line, `[Aristotle] cancelled the run — <reason>.`, keeps
its word, and it is the only thing that tells the two apart. Choosing to allow
files for the session now covers every file the request names, as it already
does in the editors, so a request that touches only allowed files does not ask
again. A request is answered as a whole: if it touches a file you want and one
you do not, decline it and tell Plato what to change.

**0.5.4** makes the run's own account the true one. When a philosopher pauses
the run, its one-sentence reason appears when the run actually pauses at a safe
point, not when the check answers; if the run ends before it pauses, the line is
not shown, and a cancel names the philosopher's reason in the same way. A note
you type while paused shows as your own line and reaches the
worker as `[user guidance]`, which the prompt says outranks the task as first
given; a philosopher's note stays `[observer guidance]`. The philosopher's check
has room for 2,500 output tokens instead of 300, and a check that uses its
allowance before it answers says so, and the run continues.

**0.5.2** adds `--acp`: Plato speaks version 1 of the Agent Client Protocol, so
an editor can run it as an agent. See [Use Plato from an
editor](#use-plato-from-an-editor-agent-client-protocol).

**0.5.1** updates this README to the current release; no code changed.

**0.5.0** adds pause and steering to the terminal. Esc pauses a run at a safe
point: a tool that is already running finishes, an approval card still opens,
and the text holds where you stopped it. Typing during a run steers it: Enter
sends the line, and the run receives it at its next safe point. `/continue`
resumes a paused run; `/continue <text>` sends the text and then resumes. Enter
alone never resumes. `/queue <text>` keeps a line for the next run instead.
Alt+Enter starts a new line in the composer. During a run only `/help`,
`/queue`, `/sessions`, `/compact` and `/continue` (while paused) act; every
other command is refused with one line, "Finish or stop the run first.", and
stays in the composer, so you can send it after the run. Two Esc presses within
about 1.5 s stop a paused run; a later press does nothing. Ctrl+C stops in one
press. A paused run does not survive Plato exiting.

**0.4.0** makes setup one screen, with the key checked before anything is saved,
and reads the context window the provider publishes, so a 1M model no longer
shows as 131k. A command's arguments come from one table, and the status line
is denser. It also adds `/resume`, the full tool row behind Ctrl+O, `@`
completion, the cold-start line, prompt history with Ctrl+R, and Ctrl+G to
bring a line back from an editor.

**0.3.0** brings long conversations to the terminal. `/compact` folds the older
messages into a summary, and so does the history when it reaches your compaction
threshold; `plato config set compactionIdle true` also summarises after an hour
with no activity. Later runs receive the summary and the recent tail, together
with the current content of the files the conversation worked on. A path outside
the project, for a read or a write, asks first: allow once, allow for this
session, or deny. Plato now starts knowing the operating system, the shell and
the project root, and a very large folder listing says when it stopped. An `@`
mention of an absolute or UNC path attaches an image or a text file.

**0.2.4** tells Plato that a path, host or share it cannot find is not proof
that it is absent: it checks the connections, mounts, known hosts, drives and
shares the machine already has, and says what it checked.

**0.2.3** adds a `read_image` tool, so Plato can look at a screenshot or a
diagram you point it at. A search can be limited to one folder. An edit that
would change nothing says so instead of reporting success. Project instructions
are read from every `AGENTS.md` and `CLAUDE.md` in the project, each labelled
with where it came from.

**0.2.2** updates this README to the current version; no code changed.

**0.2.1** adds the author and keywords the npm page shows; no code changed.

**0.2.0** adds session messaging. A Plato session can list the other Plato
sessions on this machine and send one a message. The receiver shows who asked,
starts work if it is idle, and queues the message behind a run that is already
going. One answer comes back, and the session that answered cannot send it
onward.

**0.1.5** adds the source link above; no behaviour changed.

**0.1.4** adds Windows support for commands, background shells, and MCP
servers. It also fixes four terminal defects: a reply no longer repeats down
the scrollback, Markdown renders in the terminal, Ctrl+Left/Right/Delete and
Ctrl+W work, and a Duo worker is told which watchers started.

## Install

```sh
npm install -g @applivity/plato
```

Node 22 or newer is required.

Plato runs on macOS, Linux, and Windows. On Windows, `plan` does not run shell
commands, and `edit` asks before every command; `auto` runs them.

## Authenticate

One command, one key:

```sh
plato auth login anthropic
```

Setup is one screen. Pick a provider — the arrows move, and typing filters the
list — paste the key, and pick a model from the list Plato fetches from the
provider. If the provider does not say how large its context window is, setup
asks for it.

The key is checked before anything is saved. A rejected key says so, and
nothing is written; Plato offers to replace or edit it. If the provider cannot
be reached, Plato shows the reason and lets you carry on anyway. When all is
well the screen says `✓ key accepted` and how many models the provider listed.
Esc at any point says "Setup cancelled; nothing changed."

The key goes to the operating system's keychain when one is available. If it is
not, Plato writes `~/.local/share/plato/auth.json` with mode 0600 and says so.
The config file never holds a key.

The list opens with the ten most used providers — Anthropic, OpenAI, DeepSeek,
OpenRouter, Groq, xAI, Mistral, Gemini, Ollama and LM Studio — then the
remaining presets, with `Custom endpoint` last. It is one list: the arrows move
through it and typing filters it. `Custom endpoint` asks for the wire protocol
and the base URL. The **connection** it saves
is what tells Plato where to send requests; pressing Enter at the key prompt
saves the connection and no key.

That is how an environment variable works: the connection still has to exist, so
run the login once with an empty key (or add the connection to the config), then
export the variable. The key is looked up in this order:

1. `PLATO_KEY_<CONNECTION_ID>` — the connection's id, uppercased, with anything
   that is not a letter or a digit replaced by `_`: `openai-real` becomes
   `PLATO_KEY_OPENAI_REAL`
2. the provider's own variable — `ANTHROPIC_API_KEY`, `OPENAI_API_KEY`,
   `OPENROUTER_API_KEY`, `DEEPSEEK_API_KEY`, and the rest of the built-in list
3. the OS keychain
4. the 0600 file

For a container or CI:

```sh
echo "$ANTHROPIC_API_KEY" | plato auth login anthropic
plato auth login anthropic --key-stdin --model claude-sonnet-4-5
```

When the provider, the key and the model are given on the command line, setup
asks nothing.

## Run

```sh
plato                       # interactive terminal
plato "fix the failing test"   # start there
plato -p "summarise this repo" # one task, then exit
```

In the interactive terminal:

| Key | Action |
|---|---|
| `Shift+Tab` | switch `plan`, `edit`, `auto` |
| `Enter` | send; during a run, steer it |
| `Alt+Enter` | start a new line in the composer |
| `Esc` | pause the run |
| `Esc` `Esc` | stop a paused run |
| `Ctrl+C` | stop the run; at the prompt, press twice to exit |
| `↑` / `↓` | prompt history |

Slash commands: `/mode`, `/model`, `/team`, `/gitignore`, `/compact`, `/title`,
`/continue`, `/queue`, `/resume`, `/undo`, `/new`, `/sessions`, `/skills`,
`/help`, `/exit`.

Type `/` to list them. Typing after the slash filters the list, `↑`/`↓` move,
`Tab` fills the command in, and `Enter` runs a command that takes no
arguments. A long list scrolls; it never covers the conversation.

A command that takes a word lists its words: after `/mode `, `/model `,
`/team ` or `/gitignore `, each choice appears with one line on what it does.
`Tab` completes and `Enter` accepts only a word from the list.

### While a run is live

A line typed during a run steers it: Enter sends the line, and the run receives
it at its next safe point. No second run starts. `/queue <text>` keeps the line
for the next run instead; a queued line survives a stop.

Esc pauses. A tool that is already running finishes, an approval card still
opens, and the text holds where you stopped it. At the prompt, `/continue`
resumes, and `/continue <text>` sends the text and then resumes. Enter alone
never resumes. Two Esc presses within about 1.5 s stop a paused run; a later
press does nothing. Ctrl+C stops in one press. An approval card takes Esc first:
there it denies the action and stops the run.

While a run is live, only `/help`, `/queue`, `/sessions`, `/compact` and
`/continue` (when a pause is in effect) act. Any other command is refused with
one line — "Finish or stop the run first." — and stays in the composer, so you
can send it after the run. It is not queued.

A paused run does not survive Plato exiting.

### The header and the status line

The top line names Plato, how it is running and the conversation. The
conversation's title is your first message, shortened once to fit and then
left alone, so it does not shift while a run works.

Below the conversation, one line says what is happening:

```
mode: edit · team: solo · deepseek-chat · 16k/1M ░░░░░░░░ 2% · ↑5.6k ↓47 · 117 t/s · 12s
```

The mode and the context share always stay. On a narrow terminal the team, the
duration, the rate, the token totals and then the model drop away, in that
order. A context window Plato had to assume is marked `~`, so a guess never
looks like a fact.

### Modes

- `plan` reads and proposes; it cannot write, and it runs only commands that
  read, from a short allowlist.
- `edit` asks before a write or a shell command.
- `auto` runs without asking. Use it when nobody can answer, and know what you
  are granting.

An approval defaults to No. `Yes, allow this file for this session` — or
`Yes, allow these files for this session` when the request names several — is
remembered for those files or host only. A request is answered as a whole: you
cannot allow one file of a patch and decline another within it.

When the mode blocks the task, the model can ask to switch. The request arrives
as a card with its reason and what the other mode means. Nothing changes unless
you agree, and the same run continues.

### Long conversations

The conversation is kept as a transcript, and what the model reads is derived
from it. When the history reaches the `compactionThreshold` share of the
model's context window, the older messages are folded into a summary. `/compact`
does the same when you ask, and takes an instruction about what to keep:
`/compact keep the failing test names`. The notice names the cause and says that
nothing was removed from the transcript, because nothing is: a fold changes what
is sent, not what you can scroll.

Every later run sends the summary and the recent tail. After a summary exists,
Plato also receives the current content of up to five files the conversation
read or edited, and the current git state, so it does not reason from a stale
note. Before a fold there is no summary and no such block.

To summarise while the terminal is idle, turn the setting on:

```sh
plato config set compactionIdle true
```

After an hour with no activity and at least 200,000 estimated tokens of
history, Plato folds the older messages. Your next input cancels the wait. The
setting is off by default because it summarises below your threshold.

### Files from anywhere

Type `@` before a path to attach it. A path inside the project works as before.
An absolute or UNC path also works, which is how you point at a screenshot on
the Desktop or a file on a share: an image is sent as bytes, and a text file is
sent as text. The limits are the same as the desktop chat. An image may be up to
20 MB. Before sending it, Plato turns it upright from its orientation and
scales it down to at most 2,000 pixels on its long edge, then removes its
metadata. A GIF keeps its animation; Plato removes only its comment and XMP
metadata, and never resizes it. Plato keeps that copy for every later turn. A
text file may be up to 1 MB, of which Plato sends 400,000 characters. One
message holds 10 MB and 20 files. A HEIC photo is refused with a sentence that
says to save it as JPEG. A JPEG that is cut off is refused: "this JPEG is
incomplete; the file is cut off — download or copy it again". A Word, Excel or
PowerPoint file is refused with a sentence that says to save it as PDF, or as
CSV for Excel, and attach that. A protected file is refused by name.

A read that a TOOL asks for, outside the project, asks you first: allow once,
allow this folder for this session, or deny. A denial is a result the model
reads, and the run continues. The folder answer lasts until this session ends
and is never written to your settings. Writes never ask; they stay inside the
project.

A terminal shows no image thumbnails, and an image pasted into a terminal does
not arrive as bytes. Plato does not pretend otherwise. A pasted PATH is text,
and works as an `@` mention.

### Skills

Plato can use skills: folders with a `SKILL.md` that give the model
instructions for a task. It looks in `~/.claude/skills` and `~/.agents/skills`,
and in `.claude/skills`, `.agents/skills`, `.github/skills` and
`.gemini/skills` in the project.

The first time a folder holds skills, Plato asks once, above the composer:
press `i` to import a copy, or `n` for not now. The keys act only while the
composer is empty, so a normal message is never swallowed. Plato copies the
skill into `~/.plato/skills`, or into `.plato/skills` in the project, and runs
the copy. Plato runs only the copy: it reads the source folder to notice a
change and shows that on `/skills`, and a change there does not affect what
runs until you choose Update. `/skills` also shows every folder and every
skill, with import, decline, enable, disable, update and remove.

A skill with shell commands now imports. Its commands run when you use the
skill, under the same rules and cards as any other command. `/skills` says how
many commands a skill runs.

The mode decides. In plan, a read-only command runs. A command that would
change files draws a card that names the skill and the command: choose Stay in
plan or Switch to edit. If you switch to edit, the ordinary card asks before
the command runs. On Windows, plan runs no shell command, so that card appears
for every command. In edit, the ordinary card asks; in auto, the command runs
with no card. If you decline a command, or it fails or runs too long, the skill
stops and its text is not sent.

`disallowed-tools` removes tools for the run. Either spelling works, so
`web_fetch` and `WebFetch` name the same tool. The lists from every skill in a
chain add up and last for the run. A list that would remove every tool is
ignored, and the skill's card says so.

`allowed-tools` is a grant. In edit, a skill that lists tools it may use without
asking draws one card when it loads: Allow this time, Allow for this session, or
Ask every time. Allow this time covers the run. Allow for this session is kept
in memory and taken back on `/skills` with Ask again. An approval never turns a
denial into an allow, and plan still blocks. A shell entry covers only a plain
command; on Windows, shell grants do nothing.

`hooks` is a consent, not a grant. A skill that lists hooks draws one card when
it loads, in plan, edit and auto: Allow this time, Allow for this session, or
Do not run them. Allow this time covers the run that loaded the skill. Allow
for this session is kept in memory; `/new` and `/resume` clear it, and
`/skills` takes it back with Stop running them. A hook can stop one tool call
or add a note for the model, and nothing else. If it cannot run, the call
continues and Plato says so. On Windows Plato uses Git Bash first, then
PowerShell, and the card names the shell. If the list is long, press `v` to
read every command before you answer. A decline prints one line that says the
hooks will not run.

A field Plato does not use yet, such as `context: fork`, `agent` or `model`,
stays in the file and is named on the skill's card.

Type `/name` to run a skill, with arguments after it: `/grill-me the plan`.
The model can also load a skill when the task calls for it. A skill's text is
instructions to the model; its changes and commands follow your mode and
approvals.

The full-screen terminal carries skills; `plato --acp` does not yet.

### Teams

Plato is always the one doing the work. The team decides who is watching.

| Team | Who is watching |
|---|---|
| `solo` | Nobody. The default, and the cheapest to run. |
| `duo` | One philosopher, with its own role and permissions. |
| `academy` | Up to five, each watching for something different. |

```sh
plato --team duo                 # Plato plus one philosopher
plato --team academy             # the council in ~/.plato/ACADEMY.yaml
plato -p "fix the test" --team duo
```

A philosopher reads the run and can do one of four things: leave it alone, send
a short correction, pause the run and hand it back to you, or stop it. It never
approves a tool call. Permissions are per watcher, so you can allow a pause and
refuse a stop. Each philosopher has its own budget of five interventions per
run, and only its own budget stops it; the others keep watching. A new message
starts a fresh budget, and a pause and resume does not reset it. A watcher that
errors or answers with nonsense is counted and ignored — it cannot hang the
run.

Each watcher has its own model in the file, so it need not be the model doing
the work. Duo uses `~/.plato/DUO.yaml`; Academy uses `~/.plato/ACADEMY.yaml`.
Both are shared with the extension, and a missing file runs the built-in
default: Aristotle for Duo, and Aristotle and Pythagoras for Academy, seeded
with the working model.

Change it in a session with `/team duo`, or with `plato config set team duo`.
Both are saved, so the next run uses it too.

### Search and `.gitignore`

By default Plato searches every file, including the paths your repository's
`.gitignore` excludes, and tells you when results come from one of them
(`[plato] 4 of 9 results are in paths that .gitignore excludes: dist/app.js and
1 more`). Seeing a generated file and discounting it is better than silently
missing one.

To skip them instead:

```sh
plato config set respectGitignore true   # or /gitignore on in a session
```

A file you name directly is always readable and writable, and still says it is
ignored. The setting changes what a search returns, not what you can open.

### One-shot output

```sh
plato -p "list the TODOs" --output-format text        # default
plato -p "list the TODOs" --output-format json        # one result object
plato -p "list the TODOs" --output-format stream-json # NDJSON events
```

The answer goes to standard output. Tool activity, approvals, and the closing
summary go to standard error. Exit codes are `0` for a completed run, `1` for a
failure, refusal, or cancel, and `2` for a usage error.

Without a terminal, an approval is refused and the model is told why. The run
does not hang. `--mode auto` is the unattended mode.

### Use Plato from an editor (Agent Client Protocol)

```sh
plato --acp
```

Plato speaks version 1 of the Agent Client Protocol over standard input and
output. An editor that supports the protocol can start Plato as an agent and
show the conversation in its own panel. Zed is one such editor.

To add Plato to Zed by hand, put this in Zed's settings file. The agent then
appears under Settings, AI, External Agents, and in the agent panel's new-thread
list.

```json
"agent_servers": {
  "Plato": { "type": "custom", "command": "plato", "args": ["--acp"], "env": {} }
}
```

Plato uses a saved connection in this mode. If no connection is saved, the
editor offers a terminal sign-in, which runs `plato auth login`. One process
serves one conversation. Standard output carries protocol messages only; logs
and errors go to standard error.

Plato runs Solo in this mode. Duo and Academy add philosophers that observe the
run, and only the terminal and the VS Code and Visual Studio extensions can
show them and let you answer them.

### Other Plato sessions

Sessions running on this machine can see each other and exchange one message.
Ask Plato to list them — each entry names the session, the host it runs in,
whether it is busy, the folder it works in, and what it is working on — then ask
it to send one a message. A sent message leaves a line in the sender's
conversation naming the chat it went to and whether it was delivered, queued or
refused. The receiving session shows who asked and starts work if it is idle. A
session that was started by an incoming message cannot send one onward, and a
Plan-mode session asks before it sends.

A conversation's name is its title, which `/title` sets. If two conversations
have the same title, the list adds four characters of the session id to tell
them apart.

## Commands

| Command | Purpose |
|---|---|
| `plato auth login\|status\|list\|logout` | Manage connections and keys |
| `plato models [connection] [--refresh]` | List the models a connection offers |
| `plato model [connection:model]` | Show the model in use, or switch to another |
| `plato sessions list\|export\|delete` | Manage saved conversations |
| `plato config [get\|set] [key] [value]` | Show or change a setting |
| `plato doctor` | Check the config, keys, keychain, model limits, writes, and the last run |
| `plato -p "task"` | Run one task |
| `plato -c` / `plato -r <id>` | Continue or resume a conversation |

## Files

| Path | Contents |
|---|---|
| `~/.config/plato/config.json` | Connections, model, mode, team, compaction |
| `~/.local/share/plato/auth.json` | Keys, only when the keychain is unavailable |
| `~/.local/share/plato/models.json` | Discovered model lists (24-hour cache) |
| `~/.plato/runs/` | Run transcripts |
| `~/.plato/undo/` | Undo copies |
| `~/.plato/sessions/` | Saved conversations |
| `~/.plato/mcp.json` | MCP servers |
| `~/.plato/DUO.yaml`, `ACADEMY.yaml` | Teams |
| `~/.plato/skills/` | Imported skills from the home folder |
| `<repo>/.plato/skills/` | Imported skills from the project |
| `~/.plato/skills-state.json` | Import questions and answers |

`PLATO_CONFIG_DIR`, `PLATO_DATA_DIR`, and `PLATO_HOME` override the first three
roots. On Windows, the config and data roots above are `%APPDATA%\Plato` and
`%LOCALAPPDATA%\Plato`.

## Privacy and safety

Plato sends your prompts, the conversation, and the results of the tools it
runs to the model provider you configure. It does not send them anywhere else.

Protected files (`keystore.properties`, `local.properties`, `.env*`,
`*.keystore`, and the rest of the built-in list) are never sent in full. Their
values are replaced by placeholders. A shell command that reads one indirectly
is covered by the same scrubbing wherever the value goes.

A 0600 file is plaintext. The keychain raises the effort; it does not protect a
compromised account. `plato auth status` names the source in use.

## Support

Questions, bug reports, and feature requests:
[plato-feedback@applivity.com](mailto:plato-feedback@applivity.com).

Plato is made by [Applivity](https://applivity.com).

## Licence

Apache License 2.0. See `LICENSE`, `NOTICE`, and `THIRD-PARTY-NOTICES.md` in this
package.
