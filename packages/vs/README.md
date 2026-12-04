# Plato by Applivity for Visual Studio

Plato is an AI coding agent that works in a tool window beside your code. It
does not hide its work: every step appears as it happens — the files it reads,
the commands it runs, the change it proposes — so you can follow the plan as it
forms, take the wheel mid-run, or stop at a safe point.

**Plan, edit, or auto. Solo, duo, or academy. You hold the switch.**

- **Plan** reads and reasons; it changes nothing.
- **Edit** asks before it writes a file or runs a command, and remembers your
  answer for the session.
- **Auto** works without stopping.

Plato cannot change its own mode. When the work needs more room, it asks you.

Plato is pre-release.

![The Plato tool window in Visual Studio](https://raw.githubusercontent.com/Applivity/plato/main/docs/media/vs-chat.png)

*A run in the tool window, beside your own editor.*

![An approval card in Visual Studio](https://raw.githubusercontent.com/Applivity/plato/main/docs/media/vs-approval.png)

*Edit mode: the real diff, and one decision before anything changes.*

![A Duo run with a philosopher watching](https://raw.githubusercontent.com/Applivity/plato/main/docs/media/vs-duo.png)

*Duo: a philosopher reads along, with its own model and its own permissions.*

> **Plato runs an AI agent that can edit files and run commands in the open
> solution.** It acts only under the mode you choose and the approvals you
> give. Read each card before you answer it.

## Install

Plato runs in Visual Studio 2022 17.14 or later, including Visual Studio 2026,
on 64-bit Windows.

1. Open **Extensions → Manage Extensions** in Visual Studio.
2. Search for **Plato by Applivity**.
3. Choose **Download**, then close Visual Studio to complete the install.

Or install a downloaded VSIX:

```powershell
VSIXInstaller.exe plato-vs-<version>.vsix
```

## Configure a model

Plato needs a model provider key that you supply. Run **Plato: Set API Key**
for an Anthropic key. To use another provider, add a connection in **Settings**
(a named Anthropic or OpenAI-compatible endpoint) and choose the model in the
chat header.

You supply the key and pay the model provider.

## The Node.js runtime is bundled

Plato runs its agent in a small local process. The extension ships the Node.js
22 runtime that the process needs, so you do not install Node.js. The runtime
is `node.exe` from the official Node.js 22.20.0 LTS Windows x64 build, and its
licence is beside it in the extension's `sidecar` folder. The extension and the
runtime use local stdio only: there is no HTTP server and no network port.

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

The `/skills` page comes back after the tool window reloads. It is built from a
fresh list, and your answers are kept.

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

## What it does

- Shows the agent's work as it runs, and lets you change direction mid-run.
- Pauses at the next safe point. It cannot stop a model call already in flight.
- `plan` is read-only. `edit` asks before writes and shell commands. `auto` runs
  them.
- If a mode blocks the work, Plato can ask to switch. You decide on a card; it
  cannot switch by itself.
- Keeps undo copies of files Plato wrote. A terminal command, or a change you
  made yourself, cannot be undone.
- Reads protected files with their values masked. A value reaches a model only
  through a card you answered.
- Supports Anthropic and any OpenAI-compatible endpoint.
- Runs MCP servers during a run, after a 20-second handshake.
- Saves one transcript per task in `~/.plato/runs/`. Old transcripts are
  compressed after 15 days and can be deleted from History.
- Attaches images to a message. An image is turned upright from its
  orientation, scaled down to 2,000 pixels on its long edge at most, and has
  its metadata removed, before it is sent; a GIF keeps its animation and loses
  only its comment and XMP metadata, and is never resized; a HEIC photo is
  refused with a sentence that says to save it as JPEG; a JPEG that is cut off
  is refused with a sentence that says to download or copy it again; and a
  Word, Excel or PowerPoint file is refused with a sentence that says to save
  it as PDF — or CSV for Excel — and attach that.
- Sends a message from one window to another; the sending window shows the chat
  it reached and whether the message arrived.

Prompts go to the model provider you configure. A local model is possible; it
is not the default.

## License

Plato is licensed under the Apache License 2.0. The full license text ships
with the extension as `LICENSE`, and the third-party notices ship as
`THIRD-PARTY-NOTICES.md`. Both files are inside the installed extension.

The source repository is private. The license does not require it to be public.

## Privacy

Plato sends nothing to Applivity. Prompts and the code the agent reads go to
the model provider you configure; transcripts, settings, and keys stay on your
machine. The policy is at
[plato.applivity.com/privacy](https://plato.applivity.com/privacy).

## Support

Questions, bug reports, and feedback: **plato-feedback@applivity.com**.
