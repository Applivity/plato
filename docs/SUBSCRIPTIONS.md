# Subscription plans as a model source

This is the standing record of one product question: can a Plato user bring a
consumer AI subscription instead of an API key? It keeps the answer, the vendor
rules, what other products do, the route Plato chose, and what is still
unverified. When a vendor changes a term or a route, add a dated note here. Do
not rewrite the history.

The founder's instruction on 2026-12-11: "keep chasing subscription plans and do
not back down; Plato must be attractive enough for people to opt in."

## The question, and the settled answer

The question: may a user bring ChatGPT Plus/Pro, Claude Pro/Max or Google AI
Pro/Ultra to Plato instead of an API key?

The answer, verified against vendor pages on 2026-12-10 and 2026-12-11: **no
vendor lets a third-party product use a consumer subscription as a model API.**
There is no sanctioned "subscription as API".

What exists instead is a different arrangement: a vendor can let another
product host the vendor's own agent, with the user signed in to that agent. The
three vendors treat that differently, and the difference decides what Plato can
honestly offer. The line every vendor draws is the same:

- Using the subscription credential as a model key is not allowed.
- Running the vendor's unmodified client, with the user signed in themselves,
  can be allowed, because the user's plan pays the vendor.

## Each vendor's rule

### Anthropic

Claude Code is included in Pro, Max, Ultra, Team and Enterprise. The legal page
states the boundary directly:

> "OAuth authentication is intended exclusively for purchasers of Claude Free,
> Pro, Max, Ultra, Team, and Enterprise subscription plans and is designed to
> support ordinary use of Claude Code and other native Anthropic applications."

> "Anthropic does not permit third-party developers to offer Claude.ai login
> into their own applications, or to route requests through Free, Pro, Max, or
> Ultra plan credentials on behalf of their users."

> "Moreover, developers may not collect, store, or intermediate Claude.ai
> credentials or session tokens — sign-in to a Claude account must complete
> through Anthropic's own flow."

Hosting the unmodified Claude Code binary is carved out, but with conditions.
The host "requires agreeing to our Commercial Terms of Service and complying
with the conditions below": the binary "must not be modified"; the host "may
not remove, disable, or restrict any authentication method built into it"; and
it "may not pay for, resell, or intermediate Claude usage". Each user signs in
with their own account.

The page supports two readings for an ACP-style adapter, and they lead to
different answers. Under one reading, Plato launching the user's unmodified
`claude` binary is the carve-out. Under the other, the adapter is a third-party
application receiving the user's session, which is the prohibition. The page
does not settle it. The safe position is to treat this as needing a written
answer from Anthropic sales, which the page itself invites.

### OpenAI

Codex supports "Sign in with ChatGPT for subscription access", and OpenAI
documents an app-server for embedding: "Embed Codex into your product with the
app-server protocol". The restriction sits under the page's "Auth endpoints"
heading:

> "App-server authentication has never been permitted for commercial or hosted
> services."

The same page says that local or open-source apps built on that authentication
"can continue", subject to that limitation. The ChatGPT Terms of Use forbid
extracting data, circumventing limits and sharing credentials, and contain no
clause that either permits or prohibits third-party clients.

OpenAI does not define "commercial or hosted" in the part of the page we could
read. Plato is published to marketplaces, so the safe reading is that ChatGPT
plan authentication through the app-server is not available to Plato. API keys
remain available.

### Google

On 18 June 2026, Google stopped serving individuals from Gemini CLI: AI Pro and
Ultra plan requests ended, free individual access ended, and the effort moved
to Antigravity. The Gemini CLI README now says "Enterprise Code Assist only"
and "No free tier or Google AI plans". Gemini CLI's own terms also name the
forbidden pattern: using its OAuth in an outside tool is "a violation of
applicable terms and policies", with suspension or termination as the stated
consequence.

The Antigravity terms draw the line for the replacement. Prohibited:

> "using entitlements or credentials (such as OAuth tokens)" "directly within
> third-party software, tools, or services outside the official Antigravity
> runtime"

and "repurposing the Antigravity harness to act as a raw model proxy".

Permitted: "running the unmodified Antigravity harness through its supported
interfaces", including "wrapping it with a third-party user interface" and
"calling it as a tool or subagent from another harness". The Antigravity CLI
(`agy`) documents an ACP server (`agy acp`) that reuses the cached credential.
This is the only vendor whose published terms name the exact architecture a
third-party wrapper would use.

## How Hermes gets subscriptions

Hermes Agent, by Nous Research, is a local, open-source agent (MIT). It is the
clearest working example, and it is worth reading closely because the parts
that make subscription sign-in "just work" are the parts Plato will not copy.

What the repository shows, verified 2026-12-11:

- **Claude, core provider: borrowing.** The core `anthropic` provider reads
  Claude Code's stored login: "Hermes will use Claude Code's credential store
  directly when available". The setting `auth.adopt_external_logins: false`
  turns this off, which means the default reads and refreshes Claude Code's
  credentials.
- **Claude, official plugin: hosting the executable.** The plugin
  `claude-subscription-directsdk` "drives the unmodified official Claude Code
  executable as a request-scoped model client". It states "The plugin never
  opens, copies, refreshes, or prints its credential files." It needs Claude
  Max plus purchased extra usage credits — the base Max allowance is not
  consumed — and "Claude Pro subscribers cannot use this path."
- **ChatGPT: borrowing.** The provider stores its own copy of the ChatGPT
  credentials in `~/.hermes/auth.json` and "can import existing Codex CLI
  credentials from `~/.codex/auth.json`". No Codex installation is required.
- **Google: borrowing with a clock.** The route is Google AI Ultra only (AI Pro
  is "not eligible") and the sign-in "expires every 7 days".

The plain reading: Nous publishes no vendor permission for the borrowing
routes. The official Claude plugin is the clean shape — the vendor's CLI holds
its own login — but the core Claude provider, the ChatGPT provider and a
community Antigravity plugin all reuse the vendor's stored login inside another
application. Hermes can accept that risk because of its shape: it runs locally
and is open source, and OpenAI's carve-out is written for local or open-source
apps. "Commercial" is not defined, and a paid tier or a hosted service would
remove that argument. So the precedent is real but thin, and it is not
transferable to Plato by copying alone.

Two more facts from the same reading: even Hermes's working routes are not
free — Claude needs Max plus bought credits, Google needs AI Ultra — and
Anthropic has published no view of the plugin.

## The shape the founder rejected

The one route with clear vendor permission was Antigravity over ACP. It would
make Plato an ACP client: the user signs in to Google's own agent, and Plato
supplies the panel, the transcript and the approval cards. Google's agent would
run the loop and own the tools, the model choice and the context. Plato's
prompt, skills, protected-file policy and run record would not apply to that
run.

The founder rejected it on 2026-12-10: **Plato must stay the agent.** A route
that turns Plato into a panel over someone else's agent is a different product,
not a subscription feature. It remains permitted and documented; it is not the
direction Plato takes.

## The route Plato chose: GitHub Copilot

Through the official VS Code Language Model API (`vscode.lm`), a Plato chat can
use the GitHub Copilot models the user already pays for. This is an official
extension surface, not a workaround: the extension asks for consent, the user
approves once, and the extension receives streaming text, tool calls, images
(where the model supports them) and a per-model input limit.

What the API actually gives, measured while building the first version
(2026-12-11):

- **No system role.** Plato's system prompt is merged into the first user turn,
  behind markers.
- **No honoured output cap.** The field exists and is not honoured; Plato does
  not fake one.
- **No token usage.** Input tokens are counted by the model; output is
  estimated, and the total carries a tilde.
- **Per-model capabilities.** Tool calling and image input are read at runtime,
  never assumed.
- **Refusals are plain.** A refused request becomes a plain sentence and is
  never retried.
- **Sign-in is one click, and no scope is requested.** Plato calls Copilot's
  own sign-in command only. The Windows GitHub session never carries a
  `copilot` scope; asking for one produced a false "signed out" and a sign-in
  loop. Session detection is a silent, scope-free lookup, and the status
  follows event order with the model list as the platform's truth.
- **One action per state.** Signed out, Signing in, Signed in while waiting for
  Copilot, installed but not started (Open Copilot Chat and Check again),
  ready, or connected. A 60 s attempt ends with a plain message, and activity
  lines are announced to assistive technology; reduced motion keeps a static
  cue.
- **The model offer is evidence-based.** Every unknown model is tried once per
  id@version — at sign-in and when the list changes, with a cap of 10 — and a
  quota or permission answer stops the pass. Refusals keep the platform's own
  sentence. Unusable models, including `auto` and VS Code's internal ones, sit
  behind a collapsed "N models are not available for agent runs" line with a
  plain reason instead of appearing in the list.
- **Consent.** VS Code shows its one-time model-access dialog at the first sent
  message. There is no justification line, and the display name is "Plato".
- **The copy.** "Or use your existing GitHub Copilot subscription."
- **No price, ever.** A Copilot run never displays a cost: the done row, the
  History summary and the run detail all suppress it, and usage is estimated
  and tilde-marked. Sign-out clears the connection, the models, the composer
  list and the provider count.

**What it keeps.** Plato's own loop, prompt, tools, approvals, protected-file
policy, attachment pipeline and run record. This is a model provider inside
Plato, so Plato remains the agent — the mirror image of the rejected ACP shape.

**What it limits.**

- **VS Code only.** No comparable public model API was found for Visual Studio
  or JetBrains. Treat that as "none found", not "proven absent".
- **The quota is GitHub's.** Copilot's plan decides what is available and how
  much. Running out is a normal state, not an error, and needs its own path.
- **The model catalogue is GitHub's.** A model can disappear with a plan or an
  organisation policy change. Plato must present the models it actually
  receives.
- **Never promise a model or a cost.** Token accounting is not Plato's.

**Policy status.** The Copilot extensibility policy and GitHub's Terms of
Service (Section J, AI features) contain no competing-agent ban and no resale
clause. The policy requires user notice of generative AI and a reporting route
for problems, and it lets GitHub "disable access to the Platform for your
plugin" if it becomes aware the plugin does not comply. Roo Code already runs
an agent on this API, so there is precedent. No case of GitHub blocking an
extension for using `vscode.lm` was found; that absence is unverified, not a
guarantee.

**Build estimate.** Roughly 300–500 lines plus tests for the VS Code host,
about a week: model discovery, capability filtering, message and tool mapping,
streaming, cancellation, consent, error mapping and a settings card. No new
dependency — the adapter uses the built-in `vscode` module. The bulk of the
work is in the failure paths: quota exhaustion, a model without tools or
images, a model that vanishes.

**The label.** The provider is marked experimental. Keyed providers keep their
price lines; a Copilot run does not show one.

**Status.** Settled in source at VS Code 0.31.53, with the UI frozen pending the
founder's release decision; not released. The round went through many builds
because the first design assumed the macOS test build's session behaviour held
on Windows, and the final rule — event order, models as truth — replaced those
assumptions. Evidence: real signed-in runs on the Windows 11 box with the
founder's free and paid accounts; a full run at 0.31.31 with `gpt-4o-mini` read
`README.md` and quoted a token from it; sign-in, sign-out, one prompt per click
and the consent dialog were each observed in a real window; 43/43 unit files
and all render suites pass, plus a host harness running the real extension
against a fake `vscode.lm`. Artifact `plato-0.31.53.vsix`, 800,944 bytes,
SHA-256
`46af85fa6b70b9646be5b65e921158097b1bee02e4e59b9b8df1a27935fcb3ff`.

## The decision record (2026-12-11)

1. **Build the Copilot provider in the VS Code host first.** It is official, it
   keeps Plato as the agent, and it is the smallest route to "no second bill".
2. **API keys remain the primary path.** Copilot is an additional provider, not
   a replacement, and it does not reach Visual Studio or the CLI.
3. **Do not copy or intermediate vendor login credentials.** Plato does not
   read `~/.claude/.credentials.json` or `~/.codex/auth.json`, does not link
   Antigravity tokens, and does not host a vendor binary in a way that receives
   or routes the user's session. The founding rule from the 2026-12-10 research
   stands: a wrapper that shows it works is not permission.
4. **Keep pursuing the other vendors.** Two things would change the picture: a
   written answer from Anthropic on whether hosting the unmodified Claude Code
   binary as an ACP client is its carve-out, and any official OpenAI programme
   for embedding Codex with ChatGPT plans. Keep the subscription question open;
   do not let the Copilot route close it.

## Open questions

- **Copilot's billing model is not settled.** The plans page uses AI credits
  ("1 AI credit = $0.01 USD"); the premium-requests article still counts
  premium requests per month. The two official pages disagree. Read the user's
  live entitlement at runtime; hard-code neither.
- **The free Google tier is unverified.** The Antigravity transition post says
  the CLI "is available to everyone", but the ACP page names no eligible plan.
- **Visual Studio and JetBrains equivalents:** none found. Microsoft documents
  no `vscode.lm` analogue for third-party extensions; JetBrains none either.
- **Enforcement incidents:** none verified. Web search was unavailable in both
  research sessions, so no account-ban or token-revocation case was confirmed
  against any vendor. The absence of a documented crackdown is not permission.

## VS and CLI variants: the 2026-12-11 answer

**CLI: no-go.** Every documented Copilot CLI surface runs Copilot's own agent:
`-p` and piped prompts, `--acp` (Agent Client Protocol, public preview),
`--server` and `--headless` SDK sessions, and the container server. The only
raw-ish channel is MCP sampling, which is deprecated in the protocol,
server-initiated and permission-gated. The licence permits driving the CLI
(`@github/copilot` 1.0.124, custom licence; `@github/copilot-sdk` 1.0.34, MIT),
so permission was never the blocker — the missing completion surface is. The
CLI stays on API keys.

**Visual Studio: prototype-proven, unsupported (2026-12-15).** An
undocumented Copilot brokered service exists in the installed IDE:
`Microsoft.VisualStudio.Copilot` version 0.3, audience `0x10000003`
(PublicSdk | Local), with `ICopilotService` and `ICopilotSession`
(`SendRequestAsync`, `GetModelsAsync`), present in both Visual Studio 2026
18.11 and Visual Studio 2022 17.14 (verified statically on DESKTOP-318OGGK on
2026-12-11; assembly SHA-256 `1F036990…DF3612`; pkgdef lines 67 and 69; XML
lines 8284 and 8485). On 2026-12-15 a third-party Visual Studio extension
prototype drove it and completed chat turns on the Copilot plan signed in to
the window (see "2026-12-15: the Visual Studio Copilot prototype" below).
The service stays undocumented and unsupported: no NuGet package, no support
statement, marked "for evaluation purposes only", and referenced from the
install path. It was released on 2026-12-15 as an experimental build, in VS
Code 0.31.56 and Visual Studio 0.5.38. This corrects the earlier "no comparable
public model API found", which was too strong.

**Released 2026-12-15.** Both packages went live on GitHub (`732368f`) and VS
Code went live on Open VSX (0.31.56, read back at 2026-12-15T15:05:30Z); the
CLI is unchanged at 0.5.23. Since then: the Visual Studio Marketplace carries
0.5.38 (founder upload, gallery updated 2026-12-15T16:17:58Z). The VS Code
Marketplace refused the 0.31.56 upload — "This extension display name is
taken" — because display names are globally unique there and another
publisher's extension (`iabacus-publisher.plato-code`) holds "Plato"; the
display name is back to "Plato by Applivity" (`b88c814`, version 0.31.57,
artifact `plato-0.31.57.vsix`, 801,708 bytes, SHA-256 `0da3778d…`). Version
0.31.57 is published: the GitHub release `vscode-v0.31.57` was created at
`b88c814` (asset read back identical, 0.31.56 marked superseded, 0.31.57
Latest) and Open VSX `applivity.plato` 0.31.57 is live and read back (API
version 0.31.57, 2026-12-15T16:26:26Z, latest 0.31.57, served VSIX `0da3778d…`
identical). The only upload still pending is the VS Code Marketplace, by the
founder, with `plato-artifacts/marketplace-2026-12-15/plato-0.31.57.vsix`.
The website v4 BYOM copy
is live on 2026-12-15, deployed by the site agent and
verified from the public side (index `d6afd00d…`, styles `88c99643…`,
screenshot `72b4cea0…`; the pitch, the two instruction paragraphs, the amber
note, the CLI line and `#byom` are live; thread 17 reply in `plato-agents`).

**The standing rule is unchanged.** Plato must stay the agent; nothing here
borrows a vendor login.

### What would change the CLI verdict

- **A completion mode that returns text.** A documented completion or
  chat-completions mode in `@github/copilot` or `@github/copilot-sdk` that
  answers a caller-supplied prompt without running the CLI agent.
- **A GitHub model API for third parties** that accepts a Copilot subscription
  identity.
- **A change to ACP or the experimental `session.completions.request`** that
  exposes model output rather than composer splice-ins.
- **Where to watch, dates checked 2026-12-11:** the `@github/copilot` changelog
  and the `@github/copilot-sdk` releases on npm — 1.0.125 was published on
  2026-12-11, after the 1.0.124 that the research read — and the CLI reference
  pages in `github/docs`.
- **Otherwise the CLI stays on API keys.** Do not re-run the research on the
  same evidence.

### 2026-12-14: the Visual Studio probe

- **A third-party extension reached the service.** A throwaway VS 2026
  extension of Plato's own (not Microsoft's) called the Copilot brokered
  service: `CheckAvailabilityAsync` returned true, a session was created, and
  45 models were listed. The 45 is the raw client/server catalogue; the UI
  filters to 17 by default (default `gpt-5.3-codex`).
- **The first run was refused.** `SendRequestAsync` returned "The Copilot
  backend is not enabled." in 180 ms. The cause, in
  `Microsoft.VisualStudio.Copilot.UI.dll`: the call requires the setting
  `copilot.general.chat.useHarnessChatSessionView` (default false, requires a
  restart; environment override
  `GITHUB_COPILOT_USE_HARNESS_CHAT_VIEW=true`).
- **With the flag on, a model answered.** VS was launched once with that
  environment variable set (nothing persisted, settings untouched):
  `IsBackendModeEnabledAsync` true; `GetQuotasAsync` returned 3 records —
  Models and CompletionsModels unlimited; PremiumModels plan=individual, usage
  177 of 1,500 (11.8%, resets 2027-01-01);
  `session.SendRequestAsync(CopilotRequest)` returned status Success, model
  `gpt-5.3-codex`, text "OK", about 9.9 s, with two content parts (text and
  reasoning).
- **What that means.** A third-party Visual Studio extension can drive Copilot
  models and get text back, but only with the hidden harness chat-view flag
  on. The API is annotated by Microsoft's analyzer "for evaluation purposes
  only", undocumented, has no NuGet package and no support statement, and
  needs install-path references.
- **Later probes (rounds 3-5).**
  - **Tools work only through the callback at request time.** A live function
    (a delegate, then a hand-written `ICopilotFunction` with our own JSON
    schema) was invoked by the model mid-turn; the probe's code returned
    `pong:7` and the same response carried it (a `FunctionPart` result and the
    final text "pong:7"). A tool handed over with no code just loops (42
    repeated call parts, then a tool-call-limit message), and sending the
    result as a follow-up message is not honoured.
  - **Images are read.** A 16x16 PNG in the request was described correctly
    ("red", 18 s).
  - **Multi-turn works, and sessions are isolated.** The session remembers
    earlier turns, and sessions started separately do not see each other.
  - **Model choice is partly honoured.** `claude-sonnet-5` was honoured; with
    the default family request an unavailable model (`gpt-5.6-sol`) or an
    unknown id silently fell back to `gpt-5.3-codex`; with
    `RequireExactFamily=true` those return status Failure with a
    `SystemDiagnosticPart` (code `CopilotFailure`, message "No model found that
    matches the request: ...").
  - **No streaming was observed:** one completed assistant message per request.
  - **Cancellation is odd, and concurrency is not safe.** A cancelled request
    ends as a success with no content; concurrent requests on one session
    crossed answers, so the client must serialise per session.
  - **Evidence (rounds 3-5):** `C:\src\vs-copilot-probe\probe.log`, 215 lines,
    SHA-256
    `0c2c4631a090e461a406ba66be7c27bbd322ce983814bf2e9c011bb020dc8b3f`.
- **Evidence:** `C:\src\vs-copilot-probe\probe.log`, SHA-256
  `18e78bb19a3bdc8c7a0770963be0fa68ef6e4b3db1b2b9efa8dd501ce1966e4a`;
  VS 2026 18.11.12324.101; box DESKTOP-318OGGK; 2026-12-14. The box was left
  with VS 2026 running, launched with the environment variable for that session
  only; the probe extension `CopilotProbe.Throwaway` 0.0.1 is installed in the
  test profile.

### 2026-12-15: the Visual Studio Copilot prototype

**Built and proven on Windows 11** (VS 2026 18.11, profile `18.0_a5c2be9c`).
Fourteen commits on `main`, pushed with the release at `732368f`, from
`56ee035`: `29f7b73` the core seam (`TurnRequest.invokeTool`, `ChatProvider.midTurnTools`; core suite 62 files,
1,457 passed); `69df00c` the shared host (tools mid-request as
`__platoInvokeTool`, host-aware card and wording, tolerant model metadata,
cancelled empty success; 43/43 unit files and render suites pass); `c75bd0c`
the Visual Studio package prototype (a `vscode.lm` shim, `copilot.*` RPC, a C#
`CopilotBridge` in its own non-WPF assembly `Plato.Vs.Copilot`, the contract
DLL referenced from the VS install and not shipped); `0c9f85a`, `6550217`,
`0d7bd15`, `28d3589`, `20809c5`, `2b6cbcd` and `0115198` (typed tool
descriptors; array/object schema; zero-property tool skipped and fallback
descriptions; tool descriptions cut to the API's 1024 characters; version
0.5.36; JSON-encoded array/object tool arguments decoded before the tool runs;
the test-only no-lm guard-rail restoration); `6c62f5f` single-flight Copilot
validation (repeated Settings opens no longer start overlapping passes);
`f32e815` VS Code version 0.31.56; and `7ef36af` (Visual Studio 0.5.38), which
offers only Visual Studio's own picker — State-enabled `UserSelectable` models,
14 named on 2026-12-15 of 41 returned and 33 enabled — restores `list_sessions`
through one optional `_unused` string input ("Leave empty.") and removes the
diagnostic `copilot.model` logging. The bridge uses only its own
`StartSessionAsync` session and never reads the user's Copilot data.

**The enable route is in the UI, and works without the environment variable.**
Tools > Options > GitHub > Copilot > Copilot Chat, option "Use new Copilot chat
experience" (ticked; Visual Studio says restart; no OK/Apply), stored in
`%LOCALAPPDATA%\Microsoft\VisualStudio\18.0_a5c2be9c\settings.json` as
`copilot.general.chat.useHarnessChatSessionView: true`. A plain launch ran a
`read_file` turn (run `mxole0qihxh5`, 20 s). The environment variable
`GITHUB_COPILOT_USE_HARNESS_CHAT_VIEW=true` still works as the alternative.

**The proof.** The Settings card read "GitHub Copilot [Experimental]
[Connected] Ready — using the GitHub Copilot plan signed in to this window.",
with no VS Code copy and no Sign in or Reload buttons. Turn 1 (`gpt-5.3-codex`)
called `read_file` through the live callback mid-request (done in 12 s, 1 tool
call, about 5.6k tokens, no price; run `mxns6wto46ab`). Turn 2 ran `shell`,
drew the approval card, was allowed once, and answered `approval-check` (done
in 56 s; run `mxnsa1fkm7tp`). Turn 3 made one `todo_write` call (`ok:true`,
plan box "Plan — 0 of 2 steps done", answer DONE, "done in 8s · 1 tool call ·
~5.6k tok"; run `mxnt0zqi6mh9`). Under the decode, `ask_user` (`mxolfphlvwab`),
`apply_diff` (`mxolhc4w1yix`) and `apply_patch` (`mxolic9it9d1`) all pass;
`list_sessions` passes on 0.5.37 (`mxolyxk5uuy2`) and 0.5.38 (`mxomb45c18wl`;
29 chars in 10 ms). On the final 0.5.38 build (extension `zg5lek24.1cf`, log
`host-20261215-032415-7c160f69.log`) the card read "Models — 14 available",
and `read_file` (`mxomak2im55u`), `list_sessions` (`mxomb45c18wl`) and
`todo_write` (`mxombisw3bdc`) each finished `ok:true` with `costUsd 0` and
tilde tokens. Evidence on the box: `C:\src\plato-vs-field\evidence\copilot-*.png`
and `host-20261214-132433-6b3a6c6d.log`.

**Observations.** `grok-4.7` returned HTTP 400 `BadRequestFailure` on the
tools=0 validation probe and stays listed (inconclusive); the three real turns
on `gpt-5.3-codex` pass. An `apply_patch` two-file run draws the page summary
"1 file edited", a pre-existing shared summary quirk that counts calls; the
record and files are correct. The WebView2 first-pane init timeout did not
recur on the normal no-env launch; it was observed once under a locked console
session.

**Constraints.** Undocumented, unsupported brokered service marked "for
evaluation purposes only"; needs the harness chat-view setting (UI route above,
or `GITHUB_COPILOT_USE_HARNESS_CHAT_VIEW=true`); no streaming (the answer
appears when the turn ends); no token usage from the API (the ~ estimate
stays); 14 models offered — Visual Studio's own picker (41 returned, 33
enabled, 14 `UserSelectable` on 2026-12-15; default `gpt-5.3-codex`); exact
model matching (`RequireExactFamily`; unavailable → an error sentence); no
consent dialog in any probe; no model-change or sign-out events; sends
serialised per session; tools only through a live callback mid-request (no
two-step tool result); array and object tool parameters travel as JSON-encoded
strings on the wire and are decoded before Plato's tool runner uses them
(invalid JSON stays a string with a warning) — `todo_write`, `ask_user`,
`apply_diff` and `apply_patch` all pass — and the JavaScript-schema (`JsonNode`)
route for them is refused with HTTP 400; `list_sessions` is offered through one
optional `_unused` string input ("Leave empty."); tool descriptions cut to 1024
characters.
## Sources

Research briefs, kept outside this repository for their working detail:
`plato-artifacts/UI-RND-20261210-subscriptions.md`,
`plato-artifacts/UI-RND-20261211-hermes-copilot.md` and
`plato-artifacts/RND-copilot-vs-cli-20261211.md`.

Primary pages, all fetched 2026-12-10 or 2026-12-11:

- Anthropic, Claude Code legal and compliance — https://code.claude.com/docs/en/legal-and-compliance
- Anthropic, Claude Code authentication — https://code.claude.com/docs/en/authentication
- OpenAI, Codex app-server — https://learn.chatgpt.com/docs/app-server
- OpenAI, ChatGPT Terms of Use — https://openai.com/policies/terms-of-use/
- Gemini CLI to Antigravity transition — https://developers.googleblog.com/an-important-update-transitioning-gemini-cli-to-antigravity-cli/
- Gemini CLI repository — https://github.com/google-gemini/gemini-cli
- Gemini CLI terms and privacy — https://www.geminicli.com/docs/resources/tos-privacy
- Antigravity CLI and ACP — https://antigravity.google/docs/cli and https://antigravity.google/docs/cli/acp
- Antigravity terms — https://antigravity.google/terms
- Hermes Agent — https://github.com/NousResearch/hermes-agent
- Hermes official plugins — https://github.com/NousResearch/hermes-official-plugins
- VS Code Language Model API — https://code.visualstudio.com/api/extension-guides/ai/language-model
- Copilot plans — https://github.com/features/copilot/plans
- Copilot premium requests — https://docs.github.com/en/copilot/managing-copilot/monitoring-usage-and-entitlements/about-premium-requests
- Copilot extensibility policy — https://docs.github.com/en/early-access/copilot/github-copilot-extensibility-platform-partnership-plugin-acceptable-development-and-use-policy
- GitHub Terms of Service, Section J — https://docs.github.com/en/site-policy/github-terms/github-terms-of-service
- Roo Code VS Code LM provider — https://roocodeinc.github.io/Roo-Code/providers/vscode-lm
