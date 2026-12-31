# Plato

**Plato does the work. Philosophers keep it honest.**

Plato is an AI coding agent that works inside your VS Code project. Most coding
agents work alone and give you finished code to inspect after the run. By then,
mistakes or regressions may have spread across your files.

Plato adds real-time oversight: independent observer agents — called
**philosophers** — that read along as the work happens and can intervene, pause
the run, or stop it before harmful changes touch your code.

Plato plans in the open, takes your direction mid-run, and asks before it
changes your files.

**Plan, edit, or auto. Solo, duo, or academy. You hold the switch.**

- **Plan** reads and reasons; it changes nothing.
- **Edit** asks before it writes a file or runs a command, and remembers your
  answer for the session.
- **Auto** works without stopping.

Plato cannot change its own mode. When the work needs more room, it asks you.

## Who is in the room

Plato is always the agent that does the work. What changes is who watches, and
how much authority they have:

- **Solo** — Plato works alone. Nothing else looks over its shoulder. Fastest
  and lowest cost.
- **Duo** — One philosopher reads along, with its own role, permissions, and
  model. It can send advice, pause the run at a safe point, or stop it.
- **Academy** — Two to five philosophers, each watching for a different failure
  mode. Several philosophers instead of a single opinion.

## The five philosophers

Each philosopher watches for one specific problem:

| Philosopher | Role | Watches for |
|---|---|---|
| **Aristotle** | Evidence & Verification | Flags claims made without verification and changes never re-checked after applying. |
| **Heraclitus** | Regressions & Changes | Watches changes as they land; flags risky edits and direction shifts mid-run. |
| **Diogenes** | Simplicity & Scope Creep | Blunt and concise. Calls out overcomplication, bloat, and gold-plating. |
| **Pythagoras** | Structure, Types & Numbers | Checks types, counts, invariants, repeated patterns, and off-by-one errors. |
| **Thales** | Fast First Pass | Conservative first-look review. Flags only clear, obvious mistakes; stays quiet when uncertain. |

Permissions are configured per philosopher: allow a pause and refuse a stop, or
limit interventions per run so a watcher never interrupts repeatedly.

Plato is pre-release.

![The Plato panel in VS Code, mid-run](https://raw.githubusercontent.com/Applivity/plato/main/docs/media/vscode-chat.png)

*A run in the panel: the task, the tools as they happen, the answer.*

![Guidance typed during a run](https://raw.githubusercontent.com/Applivity/plato/main/docs/media/vscode-guidance.png)

*Type while it works; the direction reaches Plato at the next safe point.*

![An approval card with a real diff](https://raw.githubusercontent.com/Applivity/plato/main/docs/media/vscode-approval.png)

*Edit mode: the real diff, and one decision before anything changes.*

## Several chats at once

**The Plato mark in an editor's title bar** opens another chat — it is on every
open file and on every Plato chat. Each chat keeps its own conversation, mode,
model and approvals, and closing one stops only its own run and files it in
History.

The activity bar holds a chat of its own. It is always there, it keeps its
conversation when you switch to Explorer and back, and other chats can message
it like any tab. It is called **Plato** until its first conversation is titled.

## Chats can message each other

A chat can send a message to another open chat — by name, or by finding it from
what it is working on. Two chats with the same title are told apart by a short
suffix on the name. The chat that sent draws a row naming the chat it reached
and saying whether the message was delivered, queued behind a run, or refused.
The chat that receives it shows who asked: it starts work if it is idle, and
waits its turn if a run is already going. A chat that was started by such a
message cannot pass one on, so two agents cannot talk in a loop. In Plan mode,
sending asks you first, on a card that names the target and shows the text.

## Skills

Plato can use skills: folders with a `SKILL.md` that give the model
instructions for a task. It looks in `~/.claude/skills` and `~/.agents/skills`,
and in `.claude/skills`, `.agents/skills`, `.github/skills` and
`.gemini/skills` in the project.

The first time a folder holds skills, Plato asks once whether to import a copy.
It copies the skill into `~/.plato/skills`, or into `.plato/skills` in the
project, and runs the copy. Plato runs only the copy: it reads the source
folder to notice a change and shows that on `/skills`, and a change there does
not affect what runs until you choose Update. The question does not block you:
it waits above the composer, and `/skills` shows every folder and every skill,
with import, decline, enable, disable, update and remove.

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

The `/skills` page comes back after the panel reloads. It is built from a fresh
list, and your answers are kept.

`allowed-tools` is a grant. In edit, a skill that lists tools it may use without
asking draws one card when it loads: Allow this time, Allow for this session, or
Ask every time. Allow this time covers the run. Allow for this session is kept
in memory and taken back on `/skills` with Ask again. An approval never turns a
denial into an allow, and plan still blocks. A shell entry covers only a plain
command; on Windows, shell grants do nothing.

`hooks` is a consent, not a grant. A skill that lists hooks draws one card when
it loads, in plan, edit and auto: Allow this time, Allow for this session, or
Do not run them. Allow this time covers the run that loaded the skill. Allow
for this session is kept in memory; New Chat, History and a closed panel clear
it, and `/skills` takes it back with Stop running them. A hook can stop one
tool call or add a note for the model, and nothing else. If it cannot run, the
call continues and Plato says so. On Windows Plato uses Git Bash first, then
PowerShell, and the card names the shell.

A field Plato does not use yet, such as `context: fork`, `agent` or `model`,
stays in the file and is named on the skill's card.

Type `/name` to run a skill, with arguments after it. The model can also load a
skill when the task calls for it. A skill's text is instructions to the model;
its changes and commands follow your mode and approvals.

## Install

Install from the Visual Studio Marketplace:

1. Open the Extensions view in VS Code.
2. Search for **Plato by Applivity**.
3. Choose **Install**.

Or run:

```sh
code --install-extension applivity.plato
```

Plato's site, with every way to get it:
[plato.applivity.com](https://plato.applivity.com).

For a local build, install the VSIX:

```sh
code --install-extension plato-<version>.vsix
```

## Configure a model

Plato supports several ways to power your agent:

- **Bring your own key:** Run **Plato: Set API Key** for Anthropic. For other
  providers, add a connection in **Settings** (any named Anthropic or
  OpenAI-compatible endpoint, including local models via Ollama) and select the
  model in the chat header.
- **GitHub Copilot:** If you already have a GitHub Copilot subscription, sign
  Plato in from Settings to use Copilot models directly without setting up API keys.

Solo, Duo and Academy can all use the same provider and model. Using a
different, cheaper model for a philosopher is optional.

## What it does

- Shows the agent's work as it runs, and lets you change direction mid-run.
- Pauses at the next safe point. It cannot stop a model call already in flight.
- **Three approval modes:** `plan` is read-only; `edit` asks before writes and
  shell commands; `auto` runs them.
- If a mode blocks the work, Plato can ask to switch. You decide on an approval
  card; it cannot switch by itself.
- Keeps undo copies of files Plato wrote. A terminal command, or a change you
  made yourself, cannot be undone.
- Reads protected files with sensitive values masked. Values reach a model only
  through a card you explicitly approve.
- Runs Model Context Protocol (MCP) servers during runs, configured in
  `~/.plato/mcp.json`.
- Attaches images and documents (PNG, JPEG, GIF, and PDF) with automatic
  normalisation and metadata stripping. Office documents (Word, Excel) are
  refused with instructions to convert to PDF or CSV.
- Saves local transcripts in `~/.plato/runs/`, browsable and manageable from
  History.
- First-class support for macOS, Linux, and 64-bit Windows (PowerShell and Git Bash).

## Plato Memory

**Settings → Plato Memory** chooses how much Plato keeps from the files it
reads and the commands it runs, as the default for new chats:

- **Short notes (default):** Plato keeps a short note and a small preview of
  what it read or ran.
  - **Good:** Chats stay small and light. They use fewer tokens, which can
    lower API cost and leave more room for longer conversations. A good fit
    for everyday work.
  - **Keep in mind:** When Plato needs more detail later, it reads the file or
    runs the command again. This small extra step keeps the chat lean.
- **Full results:** Plato keeps everything it read or ran in full.
  - **Good:** Later messages can use exact details without reading or running
    again. This saves time and can give more precise answers for long or
    detailed tasks.
  - **Keep in mind:** Chats grow larger and use more tokens, which can raise
    API cost and leave less room for new messages. The full record stays on
    this computer, inside this chat, and can include anything a file or
    command returned. You can compact the chat or switch to short notes at any
    time.

The setting (`plato.memory.mode`) applies to new chats only. Each chat keeps
its own mode when you reopen or resume it, and you can switch it in the open
chat from the context popover (click the context ring to pin it). The round
"?" button beside **Plato Memory** in the popover explains what the two modes
keep; hover over or focus **Short notes** or **Full results** to see that
mode's benefits and trade-offs. A switch applies from the next message; while
Plato is working it applies after the current reply. Turning Full results off
asks before deleting saved full results from that chat; your code and changes
are not affected.

## License

Plato is licensed under the
[Apache License, Version 2.0](https://www.apache.org/licenses/LICENSE-2.0). The
full license text ships with the extension as `LICENSE.txt`, and the
third-party notices ship as `THIRD-PARTY-NOTICES.md`. Both files are inside the
installed extension.

The source is public at
[github.com/Applivity/plato](https://github.com/Applivity/plato) and is licensed
under the Apache License, Version 2.0.

## Support

Questions, bug reports, and feedback: **plato-feedback@applivity.com**.
Privacy policy: [plato.applivity.com/privacy](https://plato.applivity.com/privacy).
