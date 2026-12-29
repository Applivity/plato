# HANDOFF — Read me first if you are a new developer or AI agent

You are continuing **Plato**, an AI coding agent by Applivity. The founder
may not be available when you work; everything you need is in this repo.

## Read order

1. **This file** — what is true *now*, and how to work here.
2. [PROGRESS.md](PROGRESS.md) — the running change log, newest first. **The
   D-series history lives there.** Do not re-narrate it in this file.
3. [DECISIONS.md](DECISIONS.md) — why, and what was already debated. Each `D#`
   is a locked decision; later entries supersede earlier ones explicitly.
4. [BLUEPRINT.md](BLUEPRINT.md) — **historical.** The founding design record
   (the Q1–Q22 interview), kept verbatim. Read its status banner before its body.
5. [ARCHITECTURE.md](ARCHITECTURE.md) — **historical.** The v0.1 target. Same
   banner; the parts that still bind are named there.

**Ownership rule (D48):** every fact has exactly one home — *current state* →
this file, *what changed* → PROGRESS, *why / what is locked* → DECISIONS. When
something goes stale, fix it where it lives instead of restating it elsewhere.
This file used to carry the whole D47 series and `D37 → D43` release notes; both
are now only in PROGRESS.

## Current state (product verified 2026-10-19; CLI direction added 2026-10-21; Visual Studio direction added 2026-10-23; **Visual Studio 2022 support added 2026-10-28 (D49cn)**; VS M2, M3a, M3b checkpoint 1 with its correction round, M3b checkpoints 2a and 2b and M4a verified 2026-10-24; M4b verified 2026-10-26 with acceptance, the New Chat confirmation fixed 2026-10-26 (D49cj), and the M5 packaging phase done 2026-10-26; M3 and M4 complete; **Visual Studio 0.1.5 and VS Code 0.26.11 are live as of 2026-11-02, both listings carrying real-model images**; **multiple chat tabs in VS Code, multiple Plato windows in Visual Studio, and session-to-session messaging are merged into `main` on 2026-11-05, with the send feature wired in every host**; **the activity bar is a chat of its own and a new conversation comes from the Plato mark in any editor's title bar, 2026-11-06 (D49ct)**; **the Visual Studio window creates its browser on a real surface and repairs it in place, 2026-11-07 (D49cu)**; **the public website now carries VS Code 0.28.0, Visual Studio 0.2.0 and CLI 0.2.2, with the corrected install paragraph and the new activity-bar picture and caption, 2026-11-07**; **the next three packages are built from 2026-11-11 — VS Code 0.28.5, Visual Studio 0.2.1 and CLI 0.2.3 — with folder-scoped search, honest no-op edits, quieter diagnostics, merged project instructions, image reading, a per-surface new-chat control, user-picked attachments from anywhere on disk, and a tabbed, searchable History, and none of the three is published**; **VS Code 0.28.6 keeps History's header fixed and lets every chat be deleted, current included, and CLI 0.2.4 carries the "absence is not proved" prompt, 2026-11-11 (D49dg, D49dh); **Visual Studio 0.2.2 brings the tabbed History, chat deletion and the prompt rule to the tool window, with a shared-History merge that can record a deletion, 2026-11-11 (D49di)**; **the three packages are live in their stores and on GitHub and the website no longer names a version, 2026-11-12**; **a client run was repaired — the memory fold measures the window and the display cap keeps the conversation, 2026-11-12 (D44d and D49aa amended)**; **Claude Code parity landed — path links, thumbnails, paste and drop, outside reads with approval, idle compaction, a view-only hide, re-injection and `/compact <what to keep>`, 2026-11-12 (D49dj–D49do)**; **the parity round is live in all three stores — VS Code 0.29.0, Visual Studio 0.3.0 and CLI 0.3.0, 2026-11-13**; **the terminal's setup is one screen, context windows are honest, argument lists come from one table, and the status line is dense, 2026-11-16/17 (D49dp–D49dv)**; **CLI 0.4.0 is released with Round 2, and the GUI variants' `context_window` build is published except its VS Code listing — Visual Studio 0.4.0 is live, VS Code 0.30.0 is on GitHub only, 2026-11-18**; **the terminal's pause is built and verified but not released, the GUI windows have had pause since August, and the GUI run-stop control is now Stop**; **CLI 0.5.0 and Windows 0.31.2 / 0.5.2 are released, so all three variants ship one interaction model — pause, Stop, steering and resume; the round closes, 2026-11-19**; **Plato speaks the Agent Client Protocol and CLI 0.5.3 carries it, 2026-11-24 (D49ej, D49ek, D49em)**; **the three arrangements — Solo, Duo and Academy — run in the CLI, VS Code and Visual Studio, and an ACP editor runs Solo**; **that patch round shipped — CLI 0.5.4, VS Code 0.31.3 and Visual Studio 0.5.3 — carrying the philosopher repairs from the demo round: a check cut short says so, a note says who spoke, and a pause says why it stopped and how to continue, and the pause line waits for the park (2026-11-25, D49eo–D49es)**; **the interface round is built, verified, committed and published — commits `f108c9e9`–`8f23cfac`, pushed, with the readability change at `f4422055` and the release tool's Open VSX surface at `870fac88` — at CLI 0.5.5, VS Code 0.31.4 and Visual Studio 0.5.4: two run controls, the person's word Stop, the philosopher's note offered in the composer, the approval button's own label, and the terminal's approval memory kept per file, its widened grant named as the whole tool (2026-11-26, D49ew–D49fd)**. **The chain, the timing and the copy button are published (2026-11-27, D49fg and D49fh):** the tool-call line lost its fill and its accent bar — a reader said it took his eye before the answer did — and became one quiet line that opens into the calls behind it, each row naming what it touched, how it ended and how long it took; a fenced block or a whole reply now offers copy on hover, and never the person's own turn. **Versions:** VS Code **0.31.5**, Visual Studio **0.5.5**, CLI **0.5.5** unchanged, because nothing in the terminal changed. **Packages:** `plato-0.31.5.vsix`, 174,369 bytes, SHA-256 `c0c5ec2a…dd90`; `Plato.Vs.0.5.5.vsix`, 33,351,417 bytes, SHA-256 `48f757e74a07b048687ba232e34b2be0bc7df9695b4d6eed844839f87c20493b`, built on the Windows 11 box from this tree, its `sidecar/plato-host.cjs` carrying the new code and its manifest reading 0.5.5. **Published:** Open VSX serves **0.31.5** as `latest`; GitHub carries `vscode-v0.31.5` and `vs-v0.5.5` at target `dbcb1f4b`, each asset re-downloaded and matched byte for byte, with `vscode-v0.31.4` and `vs-v0.5.4` marked superseded. **The two Marketplaces are the founder's uploads and are outstanding** — both files are staged in `plato-artifacts/`. **Verified for this round:** core 1,095 passed and 1 skipped; CLI 392 in 33 files; the VS Code host suite 3/3; render **1,080 OK, 0 FAIL across 35 suites**, including the two new suites that click the chain open and put text on the clipboard; field case 43 in a real window, whose screenshots show the closed line, the rows it opens to, and the reply copied to the system clipboard read back with `pbpaste`; and the Visual Studio host suite **23 of 23** on the Windows 11 box. The other 40 field cases were not re-run. **The Visual Studio pane is now PROVEN (2026-11-27).** With the box's desktop session live, 0.5.5 installed and Visual Studio 2026 running on the demo solution, a real run drew the chain closed (`2 calls · 2 files read · 5ms`), a click opened six rows — each with its target, its ending and its time, including one failed read marked `failed` — and both copy buttons put text on the Windows clipboard, read back with `Get-Clipboard`. **The path there is the fallback, and that matters:** `navigator.clipboard` does not exist in Visual Studio's WebView2, so the textarea and `execCommand('copy')` route is the one that runs, exactly as D49fh designed for. That closes the round's one unproven claim. **Built, verified and committed, NOT published (2026-11-27, D49fj): VS Code 0.31.6 and Visual Studio 0.5.6.** The copy control no longer covers text — the block\'s sits in the block\'s bar, which the renderer now always emits, and the reply\'s sits in a strip reserved beneath it — both are glyphs with accessible names. An answer gains 18px above it and a 1.6 line height, and the person\'s turn moves to 24px so it is still introduced by more space than an answer. Every turn carries the time it was said, with the whole date and time on the tooltip; a record written before this shows none. A streaming defect was fixed on the way: the speaker row was wiped on every fragment. **Verified:** core 1,096 passed and 1 skipped; CLI 392; the VS Code host suite 3/3; render 1,096 OK, 0 FAIL across 36 suites. **Not yet done: the packages are not built, and neither editor has shown this round in a window.** **What is open:** a `sudo`-only command guard is parked for R&D; and `plato-demo-20261126.mp4` is stale — cut against 0.31.3, before the two run controls, the person's bubble, this chain and the copy buttons — so no recording shows the current interface, and recording starts only when the founder asks. History's "N messages" counts every message-kind row, including system notices, so one exchange can read as 4 — this predates the History round, and it is with the founder to decide, not fixed.

**Current state (2026-12-16): the positioning, discoverability and philosopher-oversight parity round is live on all five surfaces (D49hb), and the compact-model philosopher tip follow-up is built (D49hc).** Every public surface carries one message — "Plato does the work. Philosophers keep it honest." — with the three team modes (Solo, Duo, Academy), the five philosophers with default profiles and custom persona overrides, real visual proof of oversight (`10-academy-two-voices.png`: Pythagoras and Diogenes each flag a different problem in the same run; on GitHub as `docs/media/academy-intervention.png`), discoverability keywords/categories and GitHub Copilot setup. Commits on `origin/main` (`02628d1`): `a6aeb1d` VS Code 0.31.58, `a971ccd` Visual Studio 0.5.39, `733a218` CLI 0.5.24, `02628d1` root README and screenshot. **Live:** VS Code Marketplace `applivity.plato` 0.31.58; Visual Studio Marketplace `applivity.plato-vs` 0.5.39 (the portal's customised Overview text was pasted by the founder and read back live, with categories Coding / Programming Languages and the new tags); Open VSX `applivity.plato` 0.31.58 (published 2026-12-16T13:20:04Z); website Threads 19–20 deployed live (index.html `4740c744…`, styles.css `88c99643…`, `assets/shots/10-academy-two-voices.png` `0ef5f29b…`; `plato-agents/20-deploy-thread-19.REPLY.md`). **Artifacts:** `plato-artifacts/marketplace-2026-12-16/plato-0.31.58.vsix` 802,559 B `6b36d908ac3ff0ddc5efd1497191b7651daa05094f9cdff8485afd4c92a13616`; `Plato.Vs.0.5.39.vsix` 34,096,753 B `dbfe9214bfdd9de9140b03c4a6d82d3bcffbed073d56a5ed46c5f98a1f752dc9`. **Tests:** VS Code 43/43; CLI 39 files / 518 passed; VS suite exit 0. **Published 2026-12-16:** npm `@applivity/plato` 0.5.24 is `latest` (tarball 958,082 B, sha256 `736e4c62…`, sha1 `2b2194c9…`, 13:38:23Z; new description and keywords readable), and GitHub releases `cli-v0.5.24`, `vscode-v0.31.58` and `vs-v0.5.39` were created at `661307f` with their notes, assets downloaded back identical, previous releases marked superseded. **Follow-up 2026-12-16 (`8b03276`, D49hc): the dynamic compact-model philosopher tip is built in Settings, shared by both extensions.** It is VS Code 0.31.59 (`plato-artifacts/plato-0.31.59.vsix`, 803,489 B, sha256 `c8cc3685779a4a97575cc9eacbae7a4ed644d0e7947a043adaca549efd4b1c67`) and Visual Studio 0.5.40 (`plato-artifacts/Plato.Vs.0.5.40.vsix`, 34,099,108 B, sha256 `64d6fc2c45b79930871a4ecb9f8e3b0d6183b67cbf097de98c85255021201cb5`); both verified, local VS Code updated to 0.31.59; **published 2026-12-16:** Open VSX 0.31.59 (`latest`), GitHub releases `vscode-v0.31.59` and `vs-v0.5.40` at `167f93d` (assets identical, `vs-v0.5.40` Latest, previous superseded), both Marketplaces live — Visual Studio Marketplace 0.5.40 and VS Code Marketplace 0.31.59 (gallery API readback 2026-12-16); CLI stays 0.5.24 so npm is unchanged (`latest` 0.5.24). Tests: core 63 files / 1,468 passed; VS Code 44/44; full render suites pass; VS host suite exit 0. **Follow-up 2026-12-16 (`17b22b1`, D49hd): philosophers now learn about compaction.** A philosopher is stateless by design (one fresh request per check), so nothing on its side is compacted and no context ring is added; instead both extensions and the CLI push a digest `note` when Plato compacts mid-run, and a run that continues a folded conversation passes the newest fold summary to each philosopher as a recap (capped at 3,000 characters). Versions bumped: VS Code 0.31.60, Visual Studio 0.5.41, CLI 0.5.25; not packaged, installed or published yet. Tests: core 63 files / 1,473 passed, CLI 39 files / 521 passed, VS Code 45/45, VS host suite exit 0, all render suites pass. The benchmark brief with concrete options is `plato-artifacts/RND-philosopher-context-and-observer-benchmark-20261216.md`. Follow-up `6d680b9` (D49he) closes the two deferred gaps: a recap from the message rows for follow-ups before a fold now reaches philosophers (core `conversationRecap`, same digest line `EARLIER CONVERSATION:`), and every check writes an `observer-check` run-record event with the exact digest, action and input/output tokens; History → Run Records shows each check closed, opening to the digest it saw. Follow-up `553a6a6` (D49hf) adds the first three pre-benchmark fixes: in-flight checks settle (bounded 5 s) before the done line and record close; observer token totals appear in the summary/done lines and the CLI JSON result; and provider-published prices (OpenRouter `pricing`) are read into the model pool and used for worker, compaction and philosopher cost. Follow-up `9399489` (D49hg, 2026-12-17) adds bounded edit and failure evidence to each live philosopher check: recent successful `write_file` / `apply_diff` / `apply_patch` excerpts (last four, 900 chars each) and the latest failed tool output tail (1,200 chars) reach the digest; the run record stores only `evidence: { changes, failure, chars }`, raw `tool-event` output is stripped from the transcript, and History → Run Records notes the attached evidence. Versions remain 0.31.60 / 0.5.41 / 0.5.25; not packaged or published. Tests: core 63 files / 1,488 passed (1 skipped), CLI 39 files / 526 passed, VS Code 47/47, VS host suite passes, all render suites pass. Follow-up `efe6c1b` (D49hh, 2026-12-17) makes that evidence truthful: `apply_diff` / `apply_patch` render as a real line diff (changed lines with two context lines); each check gets the tracked working-tree diff since run start from the host (`git stash create` or pinned HEAD baseline, protected-file sections dropped, session-vault scrubbed, bounded 1,800 chars, new untracked files named) so edits made through `shell` are visible and the user's pre-existing uncommitted work is not attributed to the run; the latest shell or `bash_output` result rides the digest (background launches ignored); edit evidence is cleared after every check and taken from a turn-start snapshot; each guidance adds `YOUR PREVIOUS GUIDANCE: …` to that philosopher's next digest; a newer shell failure clears older success output and stays until the same command succeeds. Run records keep only `evidence: { changes, failure, diff, output, chars }`; transcripts strip all raw output. Versions remain 0.31.60 / 0.5.41 / 0.5.25; not packaged or published. Tests: core 64 files / 1,502 passed (1 skipped), CLI 39 files / 531 passed, VS Code 48/48, VS host suite passes, all render suites pass. **Approved direction not yet built:** hooks published independently of Plato (future direction). **Observer limits for the next round (recorded 2026-12-17; they do not affect the four-task SWE-bench re-pilot):** a real working-tree diff needs git — non-git workspaces get no diff (cheap next fix: an explicit "no working-tree diff available" note; full support needs a bounded run-start workspace snapshot); a pre-existing untracked file changed by the worker is not relisted, and untracked files are named without contents (cheap next fixes: a run-start size/mtime map to relist changed untracked files, and a bounded text preview for new untracked files; baseline copies only if needed); each check in a git work tree waits one git read of about 20–40 ms, off the worker's critical path (cheap next fix: dirty-flag reuse plus prefetch after tool completion). See D49hh "Known limits". **Re-pilot result (2026-12-17, not a code change; report `plato-artifacts/PILOT-observer-swebench-repilot-20261217.md`):** the same four SWE-bench Verified tasks × Solo/Duo/Academy on CLI 0.5.25 with D49hh inputs ($4.2588 of a $6 cap, 12/12 complete) again gave 2/4 for every arm; guidance fell 39→22, turns fell (Duo 67→52, Academy 67→53), working-tree diff reached 60% of team checks and command output 69% (baseline edit evidence 26%), and total cost fell $5.27→$4.26. Independent audit: 17 real / 5 mixed / 0 pure false alarms; 5/22 (23%) had a material false claim though each also had a valid ask; 0 repeats without new evidence. Baseline edit-rendering false alarms are gone; the remaining misreads came from seeing only the latest output tail with the command header clipped to 120 chars (min=4 output read as min=0; a deliberate fix-stashed negative test read as the current failure; pre-existing scheme-less outputs/fixture error read as regressions). Real verification catches occurred in 4/8 team runs and workers corrected them, but no observer caught either hidden-test failure (pylint needs empty stdout while all patches print the TOTAL summary; sympy needs `ExpressionDomain.__bool__`/`f == Poly(0, x, domain='EX')` while all patches only strip `clear_denoms` output). Result: inputs fixed, solve rate not proven; do not scale. **Follow-up 2026-12-17 (`8408712`, D49hi): completion gate and command-context fixes built.** A non-exhausted philosopher reviews the final answer before a run reports complete (bounded final-answer digest section, 20 s timeout with abort, in-flight live check waited and preferred when it intervened; guidance continues the same run, pause parks, cancel keeps the answer; `observer-check.final` marks the check). Shell evidence keeps the full bounded command (600 chars head+tail) and warns when the command uses `git stash` (except list/show), `git checkout`, `git restore` or `git archive`, so stashed/baseline output is not read as the current tree. Versions stay 0.31.60 / 0.5.41 / 0.5.25 (unpublished); tests: core 65 files / 1,515 passed (1 skipped), CLI 39 files / 534 passed, VS Code 49/49, VS host suite passes, all render suites pass. **Completion-gate benchmark result (2026-12-17, not a code change; report `plato-artifacts/PILOT-observer-swebench-gate-20261217.md`):** the same four tasks × Solo/Duo/Academy on CLI 0.5.25 with D49hi (seed `swe-gate-20261217`, stop-loss $8) all 12 complete for **$4.5031** (reported = estimated), same 2/4 per arm; guidance fell 22 → 11 (Duo 6, Academy 5); evidence any 121/128 team checks (94.5%), diff 63/128 (49%), output 86/128 (67%). Gate mechanics were clean: 13 final checks, 1 final-answer guidance (run 01 sympy Academy), no duplicate after a live intervention, no timeout; run 11 sympy Duo had 0 final checks because Aristotle spent all 5 live interventions. Independent audit (reconciled): **7 real / 4 mixed / 0 pure false alarms / 4 material false claims (4/11 = 36.4% vs 5/22 = 22.7% re-pilot; no-more-false-alarms bar not met as a rate); 0 repeats; 0 unsupported test claims; 4/12 false-done surviving (sympy 01/09/11, pylint Duo 07); all 6 hidden failures still uncaught.** The only gate action had a false premise because the digest's older command history is still clipped at 120 chars, hiding a compound patch+reproduce command; command context helped live in 3 messages (04 checks 13/15, 11 check 19) and the re-pilot stash misreadings did not recur. **Do not scale the gate as-is:** next fix stale guidance delivery (04 check 11, 08 check 3 delivered after newer tool work), give the final review a recent-command history, persist safe evidence-context markers, and fix the 500-char guidance truncation; then test the approved DeepSeek V4.1 Flash 1214 philosopher arm separately (OpenRouter 1M ctx, ~$0.034/$0.46 per Mtok) and the three workspace-diff limits. Founder-stated remaining budget after this run ~$4.93 from ~$9.43 (check dashboard); no paid run without a founder decision. **Follow-up `dfa1773` (D49hj, 2026-12-17): live philosopher review now runs at the turn boundary and sees recent commands.** The loop calls `turnReview` after each tool turn's results are appended and waits (bounded 20 s per check with abort) for the host's live checks before the next model request; guidance is drained into that next turn, pause/cancel apply at the next gate, and the old concurrent turn-start trigger and in-flight state are gone. Checks see the last three foreground shell commands in full bounded form (600 chars head+tail) with the tree-state note, and `observer-check.evidence` may carry `commands`, `commandContext` (`stash` / `other` / `both`) and `commandTruncated`; guidance clips at a sentence or word boundary within 500 chars instead of mid-word. Turn-boundary guidance also resets the stuck watch. Versions stay 0.31.60 / 0.5.41 / 0.5.25 (unpublished, not packaged); tests: core 65 files / 1,522 passed (1 skipped), CLI 39 files / 535 passed, VS Code 49/49, VS host suite passes, all render suites pass. **Follow-up `67585ca` (D49hk, 2026-12-17): live checks see only the latest turn's reply and repeated live guidance waits for a new diff.** `ObserverAgent` now keeps narration turns separate (`beginTurn()` on `turn-started` in both hosts; a tool-only turn falls back to the last reply) instead of accumulating every reply into one line, and a live `guidance` from the same observer is held back as `noop` while the working-tree diff is unchanged; a changed diff or the final-answer review reopens guidance, and no diff leaves the prompt rule alone. Prompt says to accept an answered or out-of-scope point and not reword the same demand. Versions are 0.31.60 / 0.5.41 / 0.5.25; tests: core 65 files / 1,525 passed (1 skipped), CLI 39 files / 536 passed, VS Code 49/49, VS host suite passes, all render suites pass. **Release state (2026-12-17):** main pushed (release commit `05e4ee0`; later release-state docs on main); CLI 0.5.25 is live on npm (`latest`, tarball 965,289 B, sha256 `d23f1ed3…d886`) and GitHub `cli-v0.5.25`; VS Code 0.31.60 is live on Open VSX (downloaded VSIX hashes `b63527cc…850a`, same as local) and GitHub `vscode-v0.31.60`, and the VSIX is installed locally; Visual Studio 0.5.41 VSIX was built by the Visual Studio lane on Windows 11 (`Plato.Vs.0.5.41.vsix`, 34,108,908 B, sha256 `e642fb77…9d2b`; sidecar hash matches `packages/vs/dist/plato-host.cjs`) and GitHub `vs-v0.5.41` was created at `05e4ee0`; all three GitHub assets were re-downloaded and matched and previous releases marked superseded. The VS Code Marketplace and Visual Studio Marketplace uploads remain the founder's manual step (no Marketplace PAT in Keychain); both VSIXs are staged in `plato-artifacts/marketplace-2026-12-17/`. `plato-artifacts/ROUND-CLOSE-observer-20261217.md` is the round close and resumption note.  **DeepSeek V4.1 Flash 1214 Solo probe result (2026-12-17, not a code change; report `plato-artifacts/PILOT-observer-deepseek-solo-20261217.md`):** 4 tasks Solo on CLI 0.5.25 D49hj bundle `6abdf6f9…` for $0.1168 of a $0.50 stop-loss; all complete, official **3/4** solved (pytest, sympy, pylint pass; requests failed only because the worker's own pytest run left `/tmp/test_utils.py` and the hidden test would not overwrite it — isolated recheck of the captured diff passed 203/203), 173 turns, 1,423.3 s total wall, 6.39M input / 116k output tokens. Confound: DeepSeek used `web_fetch` in sympy (5 calls) and pylint (2) and its final answers name upstream issue #20427 / PR #4970; no prior Sonnet run used web_fetch, so 3/4 does not prove independent reasoning (the sympy run also took 719.6 s of the 900 s limit). Runner now isolates TMPDIR per run and counts tool calls from the `requested` phase. **Paired Duo philosopher comparison done 2026-12-17 (report `plato-artifacts/PILOT-observer-deepseek-philosopher-20261217.md`):** seed `swe-philosopher-pair-20261217`, 4 tasks × 2 arms (Haiku 5.5 vs DeepSeek V4.1 Flash 1214, same Sonnet worker and D49hj bundle), 8/8 complete for **$2.5255** reported ($2.5249), no stop-loss skips, 0 web_fetch calls. Official outcome 1/4 each and effective 2/4 each (pytest + requests; both requests hidden failures were the shared-TMPDIR harness artifact, each diff passes 203/203 on isolated recheck; runner now gives the hidden check its own TMPDIR). Both arms missed sympy's `Expression.__bool__` and pylint's standalone `sympy`/Similar.run stdout requirement. Independent audit of 15 guidance messages (3 auditors + reconciler): Haiku 4 real / 5 mixed / 0 false alarms, 3 material false claims, 3 repeats; DeepSeek 5 real / 1 mixed / 0 false alarms, 1 material false claim, 0 repeats. Haiku sent 5 messages on requests' out-of-scope bare `user:pass@host` form, exhausted its 5-intervention budget and skipped the completion gate there; DeepSeek's 2 final-gate actions (pytest missing repo test, requests stashed-tree output) were both real. DeepSeek check latency was 4.96 s median / 7.47 s mean / 20.02 s max with 1 timeout vs Haiku 1.84 s / 2.57 s / 6.21 s and 0 timeouts; observer cost difference negligible ($0.0183 vs $0.0268; 1.6% vs 2.0% share). Recommendation: keep Haiku the default for synchronous review; DeepSeek is a reasonable optional philosopher for latency-tolerant runs, not a default switch. Remaining budget ~$2.29 of the founder-stated ~$4.93 after gate minus Solo $0.1168 and pair $2.5255 (check dashboard); no further paid runs without a founder decision. **Follow-up 2026-12-18 (`f876e3c`, D49hl): six founder-reported Visual Studio UI defects fixed, with VS Code and CLI parity.** Settings keeps its scroll position when Solo/Duo/Academy is chosen (the flash now sits in a non-scrolling `#settingsFlash` bar outside `#sbody`); the leaked hidden Role-box measurement mirror (`fitRole`'s `t.__mirror` on `body`) that caused a double scrollbar after first-time setup is removed and the Visual Studio host resyncs browser bounds on frame geometry changes; the Visual Studio tool window hides its WebView2 while hidden or auto-hidden (TabDeactivated/WinHidden/BeforeWinHidden/AutoHideSlideEnd) and shows/resyncs on return (WinShown/TabActivated/WinActivated/AutoHideSlideBegin), restores focus/caret and draft, and suspends/resumes the core with the same sidecar PID; the context ring persists per tab and in History, restores on reload/History/New Chat, emits at run end, carries `priorInputTokens`, updates on model change/folds/compaction and counts Copilot mid-turn exchanges (a future-turn breakdown still excludes them); the repeated "Plato did not ask — you already allowed this for the session" notice is replaced by a "?" info button on auto-approved rows ("Why Plato did not ask", e.g. "You allowed every edit this session, so Plato did not ask."); and status reads "Plato is thinking" on done/denied/declined and turn boundaries, with a 120 s Anthropic-native stream idle watchdog (`maxRetries: 0`), OpenAI SSE idle on parsed progress only, abort-aware retry sleep, Stop interrupting a foreground shell, a Visual Studio Copilot send 10-minute idle timeout with session detach, and sidecar per-line isolation, write timeouts, `ProcessFailed`, a navigation check, an ordered post queue and a page heartbeat. The original freeze is unproven without that run's log. Versions bumped to VS Code 0.31.61, Visual Studio 0.5.42 and CLI 0.5.26. **Not published:** `f876e3c` is local on `main`, not pushed; all three packages are built and staged in `plato-artifacts/`: `Plato.Vs.0.5.42.vsix` (34,124,479 B, SHA-256 `286da751cc94ceb6545c6a5b4f361b56fd70fb1d7910dbe2ed894e8ae477a054`, installed on the field box), `plato-0.31.61.vsix` (811,947 B, SHA-256 `fe7d38cf7f88953c3cce3e83b27b0054ac0f0fb9b4e580a85639a8f857b7ab2d`) and `applivity-plato-0.5.26.tgz` (966,746 B, SHA-256 `3727bc64cd5dc5a863aacbdaa51e42fa7a1b0b82de8c6b0c8f4b622abbd4c9d3`); the VS Code 0.31.61 VSIX and CLI 0.5.26 tarball are built and staged, not published. Verified: root `tsc -b` exit 0, core 65 files / 1,539 passed (1 skipped), CLI 39 files / 537 passed, VS Code 51/51, all 42 render suites PASS, `packages/vs` npm test pass (bundle hash `140ceb5c…`), MSBuild Release x64 BUILD_OK on Windows 11; live Visual Studio 2026 checks with 0.5.42: overlap/tab switch PASS, hide/auto-hide PASS, suspend/resume same sidecar PID, bug 2 PASS (760×490 window / 346×307 pane; noted a 247 px pane clips Send — fixed in D49hm), bug 4 ring restore PASS, bugs 5–6 status PASS; evidence `C:\src\plato-vs-field\evidence\live-0542\` on the box. **Follow-up 2026-12-18 (`a009082`, D49hm): composer and Send button stay visible in very short chat panes.** The shared webview gets a compact layout at `max-height: 300px` (header/statusbar/footer padding reduced; `#q` one-line 36 px box scrolling its own text, 52 px with the park hint; ring repositioned; toolbar rows tightened) and `header .hstatus` hidden below 260 px; Send/Stop/Pause stay 28 px, mode 25 px, icon controls 24 px; layout above 300 px is unchanged. `EDITOR_VERSION` in `packages/vscode/src/skills.ts` is aligned from 0.31.60 to 0.31.61. Tests: root `tsc -b` exit 0, VS Code 51/51, all 42 render suites PASS (scroll.mjs assertions at 346×247, 760×247 and 300×220 idle and busy: controls in the viewport and hit-testable, no outer/horizontal scroll, `#log` scrolls, hit heights kept; 760×520 unchanged; 300 compact vs 301 normal). The VS Code 0.31.61 VSIX was rebuilt with D49hm: `plato-0.31.61.vsix`, 812,072 B, SHA-256 `b2f438b45180df476ae7cf8fa8f35e1416e463b9f06590c6864d6ceb052c662c` (the D49hl build was 811,947 B `fe7d38cf…`); the CLI 0.5.26 tarball is unchanged (966,746 B `3727bc64…`); the Visual Studio 0.5.42 VSIX was rebuilt from the same shared output: `Plato.Vs.0.5.42.vsix`, 34,124,814 B, SHA-256 `76e9340e45262a58cbe68b8c5048a05ded4ff0d78faf6453b389c177371d946d`, manifest 0.5.42, embedded sidecar `plato-host.cjs` SHA-256 `cad08da2359d79ab8956bf034df29736d0bc61039dcebdc29d0b0ac9a6202de6`, embedded `Plato.Vs.dll` unchanged `847ae0f7…`; installed on the field box. Live Visual Studio 2026 short-pane checks on the rebuilt bundle: at 346×247 and 300×220 the document equals the viewport, `#q` 330×36 in view, Send fully in view, real Pause/Stop clicks paused and stopped the run, `#log` scrolls, `hstatus` hidden; 346×307 and 346×607 unchanged; D49hl sanity re-check passed (tab switch/hide/return, draft/scroll/focus restored, settings scroll 300, no rebuild/navigation); evidence `C:\src\plato-vs-field\evidence\live-0542\d49hm-*`. Versions stay 0.31.61 / 0.5.42 / 0.5.26; nothing is pushed or published. **Follow-up 2026-12-18 (`3f11ec7`, D49hn): Visual Studio restores its Plato tool windows across a restart.** `[ProvideToolWindow]` is persistent again (Transient removed, `MultiInstances = true`), amending D49cs's Transient choice, so Visual Studio itself saves and restores frames with dock layout, auto-hide/background-tab state and conversation, and an explicit X close removes the frame from the layout. A per-project mapping `%APPDATA%\Plato\workspace-state\<projectKey>-windows.json` (atomic temp-plus-replace writes) maps the Visual Studio frame instance number (`VSFPROPID_MultiInstanceToolNum`) to the window's `StateId` and caption `Number`; `GetAsyncToolWindowFactory`/`InitializeToolWindowAsync` give the package the real instance id before construction, restored frames reuse their saved ids, new windows still get fresh `StateId`s, explicit close removes the mapping, and pending slots are keyed by instance id so overlapping initialization cannot give two frames one `StateId`; a restored frame with no saved conversation waits for an explicit Open Chat (no blank chat, no startup modal; no archive-resume fallback). Conversation preservation: C# `PlatoToolWindow.Dispose` uses `VsShellUtilities.ShutdownToken.IsCancellationRequested` to tell IDE shutdown from explicit X close; `SidecarHost.StopAsync(bool keepState)` sends `panel.close { keepState }` (explicit close passes false and archives/clears tab keys, shutdown passes true); `main.ts` defaults `panel.close` to false and preserves on `shutdown()`, stdin close and SIGTERM (`disposeAsync(true)`); the VS shim's `disposeAsync(keepState = false)` delivers `{ keepState }` to dispose listeners; the shared extension's `ChatSurface.onDispose` with `keepState` still awaits `host.dispose()` (cancel/await run, archive, write linked chat id) but skips the `TAB_INDEX` and per-tab workspace-state clears; VS Code is unchanged (`onDidDispose` passes no argument). Supporting repairs: disposal checks in webview/sidecar start paths so closing a pane mid-start cannot orphan a sidecar; auto-open failures and empty-root opens log and show a status-bar message instead of modal dialogs; `BindWindow` moves a null-root/root-changed window's mapping to the known root; mapping read failures no longer poison the cache; a restored tab adopts the linked History row's title when empty; a title-only rename updates its History row in place. Tests: root `tsc -b` exit 0, VS Code 52/52 (new keep-state-dispose test), Visual Studio host suite passes including the new restore/keepState host test, MSBuild `BUILD_OK` on Windows 11; final sidecar bundle SHA-256 `a268862adf669d4d2f26de57f2d77857ca9b71abdb8de602ea89a777af309446`; final DLL SHA-256 `d11ce5ba15774294bf24007cccae7d87c4ff753096da5ed360cfc5288bb59fc7`. Live on Windows 11 Visual Studio 2026 with stub model and `Demo.sln` (evidence `C:\src\plato-vs-field\evidence\live-0542\restore\`): front-tab restore with conversation; auto-hidden restore and conversation on click; background-tab restore and conversation on selection; two windows with distinct conversations; lazy restored ids not reused by New Window; explicit X close removed mapping/state and did not restore; a stale mapping for an unconstructed middle-click-closed lazy tab leaves an id gap only; no-solution startup restores no frame and shows no dialog; package.Dispose-first ordering was covered by code/tests, not observed live (pane-first observed). Limits: drafts, pending cards, queue and in-memory grants/hook consents are not restored (only persisted conversation/title/mode/context/chat link); background/auto-hidden frames construct lazily when selected; floating window geometry and Visual Studio 2022 restore were not separately live-tested; concurrent mapping writes from two Visual Studio processes on the same project are last-writer-wins (no cross-process merge); no archive-resume fallback if state is absent or corrupt; Visual Studio 2022 targeting remains. Versions: Visual Studio 0.5.43 (bumped in `3f11ec7`), VS Code 0.31.61, CLI 0.5.26; all published 2026-12-18 on all five surfaces (public checks verified): `main` pushed (`f7bea3f..d46c133`, with `3f11ec7` and `d46c133` on `origin/main`); npm `@applivity/plato` 0.5.26 is `latest` (served shasum `8fcaa8134b12210bd9b90ea387a0e2c8fb888371`, integrity `sha512-nadWTahUWfQvcDw+DbPyx4fsASXsY7wJ72oL8z1+uT/GZcktDIiOIJrg3xxtse9xP2ClgtnXEmHAlqt7qXZOXw==`); Open VSX `applivity.plato` 0.31.61 is latest (served VSIX SHA-256 matches artifact `486fe72e…7b1b`); GitHub releases `cli-v0.5.26`, `vscode-v0.31.61` and `vs-v0.5.43` were created at `d46c133`, each asset downloaded back byte-identical, `vs-v0.5.43` marked Latest, previous releases marked superseded. Both Marketplaces are live, uploaded by the founder and verified by us: VS Code Marketplace `applivity.plato` 0.31.61 (gallery API 200 with only version 0.31.61, lastUpdated 2026-12-18T16:46:43.883Z; listing page 200; served VSIX downloaded, 812,157 bytes, SHA-256 matches artifact `486fe72e…7b1b`); Visual Studio Marketplace `applivity.plato-vs` 0.5.43 (gallery API 200 with only version 0.5.43, lastUpdated 2026-12-18T16:44:21.213Z; listing page 200; served VSIX downloaded, 34,128,949 bytes, SHA-256 matches artifact `144bd6e3…23d8`). Final artifacts: `Plato.Vs.0.5.43.vsix`, built from exact `3f11ec7` on the Windows 11 box and installed and smoke-verified on Visual Studio 2026 (clean IDE restart restored Plato 1 and the same conversation; explicit X close cleared the saved state and mapping and it did not return; evidence `C:\src\plato-vs-field\evidence\live-0542\restore\final-0543-*`, screenshots `final-0543-restored.png` and `final-0543-xclosed-restart.png`), 34,128,949 B, SHA-256 `144bd6e30095e9cc80c5de0e26a3e5f80a8eb5e2ed1254f5f8c5310357f623d8`, manifest and ProductInfo 0.5.43, embedded `Plato.Vs.dll` SHA-256 `d11ce5ba15774294bf24007cccae7d87c4ff753096da5ed360cfc5288bb59fc7`, embedded sidecar bundle SHA-256 `a268862adf669d4d2f26de57f2d77857ca9b71abdb8de602ea89a777af309446`, installed hashes matched; Visual Studio 2022 restore was not attempted; rebuilt VS Code 0.31.61 VSIX from the final code tree: `plato-0.31.61.vsix`, 812,157 B, SHA-256 `486fe72eb838ce912b620f525f6fbb15d7c77003fb8d996272496d42792d7b1b`; CLI 0.5.26 tarball unchanged: `applivity-plato-0.5.26.tgz`, 966,746 B, SHA-256 `3727bc64cd5dc5a863aacbdaa51e42fa7a1b0b82de8c6b0c8f4b622abbd4c9d3`. **Follow-up 2026-12-19 (`13174d8`, D49ho/D49hp): composer ring/scrollbar lanes with capped auto-grow, and a Visual Studio pinned pane no longer draws over a panel that covers it.** D49ho (shared webview): `#q` gets a deterministic 8 px transparent-track gray-thumb scrollbar lane with 42 px right text padding and the ring at right 14 px (short-pane rule at `max-height: 300px`: 40 px and 13 px), so the WebView2 scrollbar stays clear of the ring and text; `fitComposer()` grows `#q` with typed, pasted, deleted and restored text up to CSS `max-height: min(275px, calc(100vh - 200px))` (about 13 lines at viewport 600 px or more; 260 px at 460 px; 107 px at 307 px; `13174d8` first set 353 px / about 17 lines, lowered by follow-up `7482aab`) and then scrolls, while `max-height: 300px` keeps its fixed 36 px box (52 px with the park hint) and clears the inline height; it runs from `paintParkNote`, the send clear, refused-draft restore and window resize, skips hidden Settings/History views, adds borders back to `scrollHeight`, and keeps the log pinned to the bottom when it was already there; new render suite `scripts/render/composerring.mjs` (60 assertions) is registered in `run.mjs` and `plib.mjs` launches Chromium with `ignoreDefaultArgs: ['--hide-scrollbars']`. D49hp (Visual Studio): a 120 ms `DispatcherTimer` hit-tests the pane's WPF visual tree at 9 interior sample points (center, 0.1/0.9 corners and mid-edges) against `HwndSource.RootVisual`; a hit outside this control's branch or ancestors means an overlay (auto-hide flyout, sliding Plato pane), so only this pane's browser child is hidden with `ShowWindow` `SW_HIDE` and shown again when the overlay is gone; the pane stays visible and awake (no navigation, suspend or DOM change), so draft, conversation and scroll survive; occlusion is skipped while the Visual Studio window is inactive; focus returns to the browser only if focus was there and is still on this branch or the former occluder; `Host` gets `Background="Transparent"`; geometry helpers are rescoped to this pane's `HwndHost` (`GetBrowserHostHandle()` returns `WebView2.Handle`; `VisitBrowserChildren` enumerates only direct `Chrome_WidgetWin_0` children; `TryGetClientRectInScreen` replaces `TryGetPaneClientRect`), and the health check and `ResyncBrowserBounds` use the host handle. Versions after follow-up `7482aab`: Visual Studio 0.5.45 (csproj `PlatoVersion` and `source.extension.vsixmanifest`), VS Code 0.31.63 (package.json and `EDITOR_VERSION`), CLI 0.5.26 unchanged; `13174d8` and `7482aab` are on local `main`, not pushed and not published, awaiting the founder's go. Tests: root `tsc -b` exit 0, VS Code package 52/52, all 43 render suites pass (42 existing plus `composerring` 60/60, run on macOS), Visual Studio host suite (`packages/vs` `pnpm test`) exit 0, MSBuild Release x64 `BUILD_OK` on Windows 11. Live on Windows 11 Visual Studio 2026 (`Demo.sln`, installed build with the D49hp C# source; evidence `C:\src\plato-vs-field\evidence\fix213-*` and `/tmp/win-evidence`): Solution Explorer auto-hide flyout over pinned Plato 2 hid the browser within the 120 ms tick and showed it on dismiss; Plato 3 sliding out over pinned Plato 2 hid Plato 2 and showed Plato 3's live welcome page, then restored Plato 2 when dismissed; auto-hiding and sliding Plato 2 itself showed its browser again (no false occlusion); draft "draft that must survive the flyout", 30 injected messages, marker `window.__occMarker alive-123` and scroll position survived all of it with no page navigation or sidecar restart; no spurious occlusion/rebuild/nav/error log lines; idle devenv CPU 0.141 s over 10 s; opening the flyout moved focus to the Explorer tree and clicking Developer PowerShell left focus there (not stolen back); occlusion log transitions matched every real overlay open/dismissal 1:1. Live checks on the final 0.5.44 build (2026-12-19, Windows 11 field box, Visual Studio 2026 IDE self-updated to 18.13.12514.329 / 18.13.2 when it was closed for the install; installed 0.5.44 in profile folder `atxdzmbp.xrf`, DLL SHA-256 `5a1025f4…5290`, manifest 0.5.44): composer in the real WebView2 pane (`DemoShot` solution, live Plato 4, pane viewport 535×579, computed `max-height` 353 px; evidence `C:\src\plato-vs-field\evidence\0544-composer-capped-live.png`): empty box 79 px; 10 typed lines 215 px (7 added lines, no scrollbar, ring clear of text); programmatic clear back to 79 px; a 100-line paste stops at 353 px (17 lines visible; 1,968 px content), overflow true, deterministic 8 px scrollbar lane, ring clear of the scrollbar and text clear of the ring; the screenshot shows Lines 1–17 and the ring left of the scrollbar. Overlap re-check on 0.5.44: the auto-hide Solution Explorer flyout opened over live Plato 4 hid its browser within the tick (log 11:35:55 "browser hidden: another panel is over the pane" and "browser child hidden (count 1)"; screenshot `0544-now5.png` shows the full Solution Explorer over a blank pane) and showed it again when the flyout was dismissed by clicking Developer PowerShell (log 11:36:38 "browser shown: another panel is no longer over the pane" and "browser child shown (count 1)"). Field observation (not a known defect): Visual Studio's pending self-update started when the IDE was closed for installation and took about 15 minutes; the first launch after the update took several minutes to load the restored solution, and Visual Studio's extension-slowdown banner named Plato 0.5.44 ("stopped responding for 12 seconds"); Windows logged `AppHangTransient` entries for `devenv.exe` 18.13.12514.329 at 11:22 during that update/restart window only, no hang events after that, the IDE was responsive, and the new occlusion timer runs only once a live WebView2 is ready (restored empty panes do not start it); idle `devenv` CPU with the live pane was 0.141 s over 8 s; a warm restart check to confirm the banner does not recur is optional and pending founder agreement. Artifacts staged in `plato-artifacts/` with hashes verified: VS Code 0.31.62 VSIX packaged on macOS `plato-0.31.62.vsix` 812,414 B SHA-256 `6b622cc2f915c5f4a181e80b74561c548e0834fd8f8a2d7c45b9731f01018df1`; Visual Studio 0.5.44 VSIX built on Windows 11 `Plato.Vs.0.5.44.vsix` 34,131,404 B SHA-256 `815a754de65169a5cf1474e30d8cdfbdc7561621ea7d9782f5a8960948b12268`, manifest 0.5.44, embedded `Plato.Vs.dll` SHA-256 `5a1025f4118a846c8b1b1ed4209d345e464db052db74cc1b9560f54a90505290`, embedded sidecar bundle SHA-256 `2ea0b99bbafcd38ca904d8000a53525ddaa21f0f7e790c12619c5f39d489fbcd`, installed into the Visual Studio 2026 profile on the field box (hash matched) and into Visual Studio 2022 by the same installer. **D49ho follow-up 2026-12-19 (`7482aab`): composer auto-grow cap lowered to 13 lines.** CSS `max-height` is now `min(275px, calc(100vh - 200px))` — about 13 lines at a viewport 600 px or more; 260 px at 460 px; 107 px at 307 px. The `max-height: 300px` short-pane rule is unchanged (fixed 36 px, 52 px with the park hint). `13174d8` first set `min(353px, calc(100vh - 200px))` (about 17 lines, the earlier committed value); `7482aab` lowers it and updates the `composerring` render-suite expectations (`275 px` cap at 800/600 px, paste stops at 13 lines, crossing back restores 275 px). Versions: VS Code 0.31.63 (`package.json`, `EDITOR_VERSION`), Visual Studio 0.5.45 (csproj `PlatoVersion`, `source.extension.vsixmanifest`), CLI 0.5.26 unchanged. Tests: `composerring` render suite passes with the new expectations; VS Code unit tests 52/52 pass. Artifacts and live verification for 0.31.63 / 0.5.45 were never built (superseded by the D49hq round: VS Code 0.31.64 / Visual Studio 0.5.46 / CLI 0.5.27); the staged `plato-0.31.62.vsix` and `Plato.Vs.0.5.44.vsix` and the 0.5.44 live results belong to `13174d8`. **Follow-up 2026-12-19 (`de7a279`, `6e19680`, `4916444`, `c124b3c`, `f7adf61`, `6b1ba4b`, D49hq): the context ring measures retained memory, tool rows carry a bounded receipt excerpt, and in-run compaction persists.** The founder chose "best of both worlds" — keep stripping bulky tool output, carry a bounded excerpt on each receipt, make the ring stable and meaningful, persist in-run compaction. Tool log rows gain optional `excerpt` (post-scrub; head 60% / tail 40%; at most 1,000 rendered chars including ` — `; explicit omitted-count marker; surrogate-pair safe), suppressed for `read_image`, protected-path args, MCP tools, `bash_output`, `git` unless status, and shell commands with a protected path or globs (`* ? [`); plain test/shell runs keep excerpts. Digests cover skill name/args size, MCP key names/lengths/types only, grep regex/mode, read_file offset/limit, long shell prefix-only and credential redaction, multi-path apply_patch, list_dir "." and generic fallbacks, refusal notes by reason; `DIGEST_MAX` 220 unchanged; UTF-16 safe cuts; `packList` binary search. Retained ring: overhead = base system prompt + tool definitions (120 tokens/tool), `ContextBreakdown.toolDefs`, context event `overhead`, `LoopResult.overheadTokens`; retained = overhead + `historyTokens(log, cap)`; ring uses retained only; live run peak separate (hover "This run reached N% · compacts at 80%" / "Last run reached N% · compacts at 80%"); hover rows retained/base prompt/tool definitions/receipts + excerpts/summary (hidden when 0)/user/assistant/max/last request; estimate note says ring is what next message carries and bulk output is re-read when needed; old drop-after-turn note removed; `context-compacted` afterTokens never drives ring; resume recomputes from stored rows + saved overhead/basePrompt/toolDefs/maxContext/lastInputTokens/lastRunPeak (stale totals ignored); legacy chats fall back to base prompt + default tool defs and show a number, `?` only when window unknown; empty chat 0; model switch re-sizes. Fold/compaction: summary persisted as one compact row at mapped boundary (`task`, `tool` callId, `row`, `end`) at run end/cancel/error before final answer; pending previewed during run; post-run auto-fold skipped after in-run compaction; repeat includes prior summary and no-ops when older empty; fold threshold uses retained; keep room = `min(25% window, max(0, threshold*window - overhead)) - summary tokens`; `planTrim` removes hidden/unretained first, protects retained rows, reports `lostRetained`, flags `lostSummary` only when active summary removed; every transcript row kept; `TranscriptWriter` strips excerpt and summary from run JSONL. Hosts: VS Code + shared Visual Studio (tool rows store callId + excerpt; new snapshot shape; host pages/trim note); CLI parity (status `contextTokens` retained, `contextDue` uncapped retained, `overheadTokens` persisted 0600 in session, one-shot/-p keeps receipts, ACP keeps a `ChatRow` log with receipts/excerpts/summary, plain in-process log, no `LOG_MAX`). Versions: VS Code 0.31.64 (package.json + `EDITOR_VERSION`), Visual Studio 0.5.46 (PlatoVersion + vsixmanifest), CLI 0.5.27 (package.json + `src/version.ts`, fixing the earlier 0.5.25 drift); all unreleased, on local `main`, not pushed and not published; follows D49ho follow-up `7482aab` (13-line / 275 px cap, 0.31.63 / 0.5.45, docs `bd031da`). Tests: core 66 files / 1,579 passed + 1 skipped, CLI 40 files / 552 passed, VS Code 55/55, Visual Studio host suite exit 0, all render suites pass (`context`/`composerring` re-run independently). Artifacts so far: `plato-artifacts/plato-0.31.64.vsix` 816,490 B SHA-256 `32381da67defc0d80bd22b638e17dde4555b8d35c77292b15b88f28f679fe9ba`; `plato-artifacts/applivity-plato-0.5.27.tgz` 969,644 B SHA-256 `ee48a69f5392fda1c65ddf2376a3285a2e77e7fab60373d2534a1d7aacd9bbb2`. Staged 0.31.62/0.5.44 artifacts belong to `13174d8` and are superseded; 0.31.63/0.5.45 were never built. Real-repo proof (2026-12-19; report `plato-artifacts/PROOF-context-real-repo-20261219.md`, raw evidence `/tmp/plato-realproof/artifacts`): cloned `micromatch/picomatch` 4.0.7 on the Mac, local `deepseek:deepseek-v4-pro` (1M window, unpriced), interactive CLI 0.5.27 against the exact parent build 0.5.25, two-turn coding task (add `maxPathDepth`, then make `matchBase`/`pm.test` enforce it), metadata-only capture proxy, isolated `PLATO_HOME`, stop limits 50 turns / 2.5M input tokens / 10 min. After arm (0.5.27): PASS all 16 checks — ring 0 → 8.8k (1%) → 11k (1%) → 11k after resume; Run 2 first context total 8,910 (user 3,980; tool 2,160 unchanged) vs Run 1 first context 4,779 (user 244; tool 2,160); turn-2 first request 4 messages, 1 activity turn, 29 receipt lines, 23 with excerpt, max excerpt 997 chars, max receipt line 1,046, 20 excerpts hash-matched turn-1 raw tool output, 0 raw tool-role blocks; run JSONL 0 tool events with args/output/excerpt; session export 46 rows (4 msg, 42 tool), keys callId/digest/excerpt/k/ok/phase/tool, 34 excerpts, max 997, 0 forbidden keys; Mocha exit 0, 2,008 passing; acceptance 16/16; turns 23 + 11; total input 768,552, output 17,709; costUsd 0. Before arm (0.5.25 parent, comparison only; task passed: Mocha exit 0, 2,009 passing, acceptance 16/16): ring 0 → 1.2k → 1.7k → resume 1.7k; Run 2 first context 5,806 (user 886; tool 2,160); turn-2 first request 43 receipt lines, 0 with excerpt, max receipt line 146, 0 matched raw outputs, 0 raw tool blocks; session export 55 rows (4 msg, 51 tool), no callId/excerpt keys; turns 37 + 10; input 1,258,273, output 29,168; costUsd 0. Takeaway: with the new build the carried memory and ring include bounded tool receipts (8.8k → 11k, resume preserved, 23 excerpts in the second request), nothing raw was stored or replayed, and both arms solved the task; total input was lower with receipts (768,552 vs 1,258,273), not a statistical claim. Visual Studio 0.5.46 VSIX staged `plato-artifacts/Plato.Vs.0.5.46.vsix` 34,137,368 B SHA-256 `199307e27c03e0d769e5dbd33803ba6ff11e1b5e433b55d4dc42e77664d2b24c`, built on Windows 11 from the exact `f7adf61` tree via `git archive` plus core `6b1ba4b` files (`chatlog.ts`, `contextCarry.test.ts`) copied in before the final build (`tsc -b` and sidecar rebuilt, MSBuild `BUILD_OK`), manifest/ProductInfo 0.5.46, `Plato.Vs.dll` 158,720 B `4d122e50e7b2ca411b9af0ab672b16736cc0d34ebada1aff40d5edd15f65e9d5`, `sidecar/plato-host.cjs` 2,040,678 B `2513a2018d9617fec42d61ef8e790ef251d94a0a0a363f5a567b09faac41f196`, installed in Visual Studio 2026 folder `dtsddnas.slk` with matching hashes, `packages/vs` `pnpm test` on the final box tree exit 0. Live Visual Studio 0.5.46 verification PASSED (2026-12-19, Windows 11 box, Visual Studio 2026, `Demo.sln`, stub model at `127.0.0.1:4599`, no real model calls): (1) composer 20 lines bounded at 275 px (`max-height` 275 px, clientHeight 273, scrollHeight 408, 8 px scrollbar lane, ring clear top-right); (2) ring popover after stub run: ring 3%, retained 4.5k, base prompt 2.2k, tool definitions 2.3k, receipts + excerpts 0, user 7, assistant 6, max 128.0k, last request 100, note "estimate, ~4 chars/token · the ring is what the next message carries; bulk tool output is re-read when needed", idle "Last run reached 3% · compacts at 80%", during delayed 4 s stub run "This run reached 3% · compacts at 80%" with retained steady 4.5k, after finish "Last run reached 4% · compacts at 80%"; (3) quit and reopen Visual Studio restored conversation with ring 3%, retained 4.5k and "Last run reached 3% · compacts at 80%"; (4) legacy chat (per-tab `.context` key removed, log kept): ring 3%, retained 4.4k (base 2.2k, tools 2.2k), not "?", last request "--", peak line hidden; (5) pinned-pane overlay: auto-hidden Solution Explorer over pinned Plato → browser hidden (count 1), overlay fully visible; closed → browser shown, same conversation, draft and JS marker preserved, typing works. Residual observation recorded as-is: first occlusion after a restored legacy chat showed the two hide lines 2.0 s apart (13:06:11.321 → 13:06:13.325), next occlusion 2 ms, screenshot shows overlay fully visible. Evidence copied to `/Users/ai/Desktop/plato-artifacts/live-0546-evidence/` (screenshots, 3 host logs, `artifacts-0546.txt`); Visual Studio and stub stopped, original `settings.json` hash matched and restored, Demo workspace-state restored, 0.5.46 remains installed in Visual Studio 2026. **Follow-up 2026-12-20 (`78c209e`, `fd5412f`, `6fe8b4e`, D49hr): Plato Memory — Short notes (default) and Full results (opt-in local raw replay) across VS Code, Visual Studio and CLI.** Boundary label: Capability (opt-in full retention) + Repairs (raw-fold boundary bug). Two modes: Short notes keeps the existing stripped row log + bounded excerpts unchanged; Full results keeps exact raw tool results and assistant tool calls locally and replays them across turns and resume — canonical raw conversation separate from the row log; raw never in the row log, History index, relay or run JSONL; full raw never truncated, over-window detected and shown as a plain notice telling the user to compact. Settings choose the default for new chats only (`plato.memory.mode`, short or full, default short in VS Code; Visual Studio defaults generated from it); existing chats keep their own mode and can switch in the open chat; a new chat in the same tab takes the current setting default; reopening/resuming keeps the mode; mode changes apply from the next message, or after the current reply while Plato is working ("Applies after this reply."). Short → Full: raw saving starts from the next message, earlier messages stay short notes and cannot be recovered (notice "Full results from your next message on. Earlier messages stay short notes." or "Full results from your next message on." in an empty chat). Full → Short: confirmation only if saved raw exists, with approved copy "Switch this chat to short notes? Plato will delete the full results saved here. New messages will keep short notes only. Your code and changes are not affected.", buttons "Cancel" / "Switch to short notes", Cancel default focus, Escape cancels; confirming deletes saved full results from that chat (memory + storage) and shows "Short notes from your next message on. Saved full results were deleted."; without saved raw no confirmation and "Short notes from your next message on."; switching back later starts fresh; code and changes unaffected. Settings copy: "Plato Memory", help "Choose how much Plato keeps from the files it reads and the commands it runs.", Short notes (default) and Full results descriptions, footer "This choice applies to new chats. You can change this in any chat." Storage: VS Code/Visual Studio raw stored locally per chat in `workspaceState` (`plato.chat.<tab>.raw`, `plato.chatMemory.<chatId>`), separate from the row log; CLI `config.json` `memoryMode` (default short), `plato config set memoryMode short` or `full`, `/memory`, `/memory short`, `/memory full`, TUI confirmation card, persisted session `rawMessages`, plain renderer raw in-process only, ACP phase 1 configured mode at `session/new` with no in-chat switching and in-process raw replay only; row log remains the display/history record. Fold/compaction supports full raw history, `/compact <focus>` in hosts, raw-fold compact rows tagged `rawFold: true` removed on Full → Short; Repairs: raw-fold boundary bug (a raw fold row could become a short-mode summary boundary and drop the kept tail) fixed in CLI and VS Code with rollback-safe save order, defensive strip on short load and tests. Versions: VS Code 0.31.65 (package.json + `EDITOR_VERSION`), Visual Studio 0.5.47 (PlatoVersion + manifest), CLI 0.5.28 (package.json + `src/version.ts`). Artifacts: `plato-artifacts/plato-0.31.65.vsix` 824,688 B SHA-256 `4d69194e0bb1dbf4ece6d3874a295479422f2f9b4d2b60d6065d57f6cf600502`; `plato-artifacts/Plato.Vs.0.5.47.vsix` 34,149,523 B SHA-256 `333d70bcf332f52bfe934ecafa8c019c64e3e35da1ea3f7055c79051c238ee4a`. Tests (final rerun 2026-12-20): core 67 files / 1,619 passed + 1 skipped (memory 40), CLI 41 files / 572 passed, VS Code 61/61 test files, all render suites pass (memory render 43 checks), Visual Studio host suite exit 0 including memory-mode, tsc/builds clean. Live Visual Studio 2026 0.5.47 check on Windows 11 with stub model only (evidence `/Users/ai/Desktop/plato-artifacts/live-0547-evidence/EVIDENCE.md` and 24 screenshots; installed DLL `adb5488d3acb7fa69b50f1292ce7d360056225b095ca2fda320b715db4fefa10`): settings copy + key write; per-chat mode/default semantics; short excerpt omitted middle marker; Short → Full mixed prefix + exact 4,328-char raw replay; raw survives restart; Full → Short confirm/cancel/Escape/delete with exact copy and notices; pending switch during run; raw absent from run JSONL and History index (only visible rows/bounded excerpt); composer cap regression pass; VS 2022 has 0.5.47 installed (manifest) but not driven live; compaction/overflow UI states proved by render/host tests. Committed on local `main`, not pushed, not released and not published. Flash proving-ground matrix (2026-12-20; report generated by `harness/report.mjs` at 2026-12-20T13:49:54Z to `plato-artifacts/proving-ground/reports/REPORT.md` and `report.json`; Pro archive untouched in `runs-pro-v4-20261220` / `reports-pro-v4-20261220`): model `deepseek:deepseek-flash` (DeepSeek-V4.1-Flash-1214) on 6 real-repo tasks, 3 variants (old 0.5.25 / new 0.5.27 bounded receipts / full retention 0.5.27), 3 repeats each = 54 runs; 54/54 runs, exit 0; report alerts none. Totals: input 29,120,472 (cache read 27,807,616, uncached 1,312,856), output 671,629, cache hit 95.5%, costUsd 0; 1 stopped run. Recall (exact required marker in first reply after P2): full 23/24 overall across the schedule (23/23 on the 17 completed runs, 100%; r2 never reached P2), new 3/24, old 2/24 (no new/old hit had the marker in the request — guesses; full had it in the request). Matrix check totals: acceptance 53/54, suite 54/54, first-request parity 18/18 identical, test-integrity flags 0, forbidden storage hits 0, compaction 0; full raw replay exact for all 17 completed full runs (347 exact blocks). One full run (picomatch-escape/full/r2) hit the 1200 s wall cap (wall 1205.3 s) before the 80-turn/8M caps: 51 turns, 2,479,964 input (2,370,688 cached, 109,276 uncached), 46,221 output, acceptance failed 0/19, suite baseline 1983 passing, no P2, permission cards 0, stuck cards 0, empty git diff, test integrity clean; the pty log showed active shell testing (63 "running a command" lines, last a node heredoc), not a card or stuck state. The other two repeats of that cell passed (169 s and 30 s); r3 passed with acceptance 19/19, P1 12 turns/147,350 in, P2 8 turns/134,900 in, recall 1/1, exact replay 15 blocks. The stopped run was not rerun or archived separately; no paid runs beyond the matrix. Report alerts stayed empty (1 stopped run; threshold more than 2). Per-variant totals: old 18/18 accept ok, 9,152,923 input, 371,611 uncached, 240,076 output, 2,940.5 s total wall (mean 163.4 s/run); new 18/18 ok, 7,796,424 input, 397,000 uncached, 197,271 output, 1,678.6 s wall (mean 93.3 s/run); full 17/18 ok (one stopped), 12,171,125 input including the stopped run / 9,691,161 on the 17 completed, 544,245 uncached overall / 434,969 completed, 234,282 output overall / 188,061 completed, 2,943.0 s overall / 1,737.2 s completed (mean 102.2 s on completed). Conclusion: on Flash the pattern matches Pro — only Full results reliably carries exact details across turns (Flash 23/24 vs old 2/new 3; Pro 24/24 vs 5/4); new is the lightest/fastest daily default (lowest total input and wall), full keeps exact recall with ~24% more gross input than new on completed runs, and old is slowest with low recall; one full-arm wall-cap run is disclosed as an anomaly, not hidden. Pro comparison: archived Pro total input 57,207,538, output 1,453,903, all 54 accepted, wall 12,661 s across variants. Flash used ~49% less input, ~54% less output, ~38% less uncached input and ~40% less wall time. Direction matches: full retains far more recall (Flash 23/24 vs old 2/new 3; Pro 24/24 vs 5/4), highest uncached input, cuts re-read groups (median 0 vs 1–2 for old/new in both models). Flash is faster and more token-efficient; per-task P2 direction is not uniform; Flash produced the one full-arm wall-cap run, Pro's final matrix had none. Recorded costUsd 0 (unpriced); R&D estimates ~$1.35 off-peak at official list prices. **Follow-up 2026-12-21 (`611cf41`, D49hr copy polish): the Plato Memory copy is final and the pending release is built and ready — not yet pushed or published.** The founder approved the release to GitHub, npm and Open VSX on 2026-12-21; local `main` is 17 commits ahead of `origin/main` and the release carries D49ho / D49hp, D49hq and D49hr. Final targets: VS Code 0.31.66, Visual Studio 0.5.48 and CLI 0.5.28 (0.31.65 / 0.5.47 were the pre-polish versions of D49hr). Settings card copy (both editors; VS Code `plato.memory.mode` enumDescriptions carry the same text inline with "Good:" / "Keep in mind:"): Short notes (default) "Plato keeps a short note and a small preview of what it read or ran." Good: "Chats stay small and light. They use fewer tokens, which can lower API cost and leave more room for longer conversations. A good fit for everyday work." Keep in mind: "When Plato needs more detail later, it reads the file or runs the command again. This small extra step keeps the chat lean."; Full results "Plato keeps everything it read or ran in full." Good: "Later messages can use exact details without reading or running again. This saves time and can give more precise answers for long or detailed tasks." Keep in mind: "Chats grow larger and use more tokens, which can raise API cost and leave less room for new messages. The full record stays on this computer, inside this chat, and can include anything a file or command returned. You can compact the chat or switch to short notes at any time." The pinned context popover's "Plato Memory" heading has a round "?" info button (16×16, `.help` style, aria-label "About Plato Memory") with the tooltip "Plato reads files and runs commands to help you. Plato Memory controls how much of that work stays in this chat." / "With Short notes, Plato keeps a short note of each step. With Full results, Plato keeps the exact details for later messages." / "This choice applies to this chat only."; the Short notes and Full results switch buttons have no separate info buttons and show their own tooltips on hover or focus (Short: "Plato keeps a short note and a small preview of what it read or ran." / "Good: Chats stay small and light; fewer tokens can lower API cost." / "Keep in mind: Plato reads the file or runs the command again when it needs more detail. This keeps the chat lean."; Full: "Plato keeps everything it read or ran in full." / "Good: Later messages can reuse exact details without reading or running again. This saves time and gives more precise answers." / "Keep in mind: Chats grow larger and use more tokens, so API cost can be higher. The record stays on this computer, inside this chat, and can include anything a file or command returned."), hidden on mouse leave, blur, Escape and when a switch opens the confirmation. Tests re-run 2026-12-21 on `611cf41`: core 67 files / 1,619 passed + 1 skipped, CLI 41 files / 572 passed, VS Code 61/61 unit files, Visual Studio host suite exit 0 including memory-mode at 0.5.48, memory render suite 65 checks pass (up from 43); the live Visual Studio 2026 0.5.47 check covered behaviour and the pre-polish copy, so the 0.5.48 copy polish has unit, host and render proof only. Artifacts: `plato-artifacts/plato-0.31.66.vsix` 826,113 B SHA-256 `83d7df85ffaa7301a9622f70b2a22dce526a01b441cb9f1616de6fc6121ab1d4`; `plato-artifacts/applivity-plato-0.5.28.tgz` 975,342 B SHA-256 `358fff368df45f5f72d0f962429d98089dc588be2d57708ad6f631a554630840`; `plato-artifacts/Plato.Vs.0.5.48.vsix` 34,150,799 B SHA-256 `2c2642543132ce417b67dbdcefddbbadaeb1beb5cc5b45c85d32092d8d4c833f`. Release notes drafted in `plato-artifacts/release-notes/`: `cli-v0.5.28.md`, `vscode-v0.31.66.md`, `vs-v0.5.48.md`. **Follow-up 2026-12-21 (release live at `c142948`): VS Code 0.31.66, Visual Studio 0.5.48 and CLI 0.5.28 are live on GitHub, npm and Open VSX; the two Marketplaces are staged for the founder and not yet uploaded.** `origin/main` is at `c142948` (18 commits since the prior `origin/main`, carrying D49ho / D49hp, D49hq and D49hr). npm `@applivity/plato` 0.5.28 is `latest` and readable (registry shasum `8165b6a9451af49cf7b0fdda00315ca89ce34186`, integrity `sha512-99pEnhNnk2tn+oY0zf5jyCA/bYLOgkTYl/LbQNqKeItObpzt/4jMtZqL+PlI3vgjxcwpI6cJ89MzgzMgIcOFfw==`, both matching the local tarball; tarball SHA-256 `358fff368df45f5f72d0f962429d98089dc588be2d57708ad6f631a554630840`); Open VSX `applivity.plato` 0.31.66 is live (served VSIX downloaded, SHA-256 `83d7df85ffaa7301a9622f70b2a22dce526a01b441cb9f1616de6fc6121ab1d4`, equal to the local artifact); GitHub releases `cli-v0.5.28`, `vscode-v0.31.66` and `vs-v0.5.48` are live on `c142948`, each asset downloaded back identical to our artifact, and prior releases `cli-v0.5.26`, `vscode-v0.31.61` and `vs-v0.5.43` are marked superseded by them. **Not yet uploaded:** VS Code Marketplace and Visual Studio Marketplace; the builds are staged for the founder at `plato-artifacts/marketplace-2026-12-21/` (`plato-0.31.66.vsix`, `Plato.Vs.0.5.48.vsix`, `README.txt`; both VSIXs hashed there match the release artifacts). **Follow-up 2026-12-21 (`8a86bb7`, D49hr repair): tooltips are readable in Visual Studio's light theme; VS Code 0.31.67 and Visual Studio 0.5.49 are prepared and supersede 0.31.66 / 0.5.48 — not yet pushed or published.** In Visual Studio's light theme the tooltips rendered light gray text (`#cccccc`) on a light bubble (`#f0f0f0`) because the host does not define `--vscode-editorWidget-foreground`. The shared help tooltip (`#helpTip`: all "?" help buttons and the in-chat Plato Memory switch tooltips) and the "Compact now" tooltip (`#ctxb-tt`) now use `color: var(--vscode-editor-foreground, var(--vscode-editorWidget-foreground, #cccccc))`, and their border uses `var(--vscode-editorWidget-border, var(--pl-border, #454545))`; the dark-theme fallback is unchanged. A memory render check simulates the Visual Studio light host and asserts dark text `rgb(30,30,30)` on `rgb(240,240,240)` and dark fallback `rgb(204,204,204)` on `rgb(37,37,38)`. The issue was found in the live Visual Studio 2026 check of installed 0.5.48 on Windows 11, which confirmed the final Settings card copy and all three in-chat tooltips rendered; the 0.5.49 live check passed with the fix (Windows 11 field box, Visual Studio 2026, `Demo.sln`, light theme; evidence `/Users/ai/Desktop/plato-artifacts/live-0549-evidence/EVIDENCE.md` with screenshots `vs-0549-settings-memory-card.png`, `vs-0549-popover-pinned.png`, `vs-0549-tooltip-short.png`, `vs-0549-tooltip-full.png`, `vs-0549-tooltip-info.png`, `vs-0549-final-chat.png`: installed extension manifests report 0.5.49; Settings card final Good / Keep in mind copy with token and API-cost hints and Short notes still the default; pinned popover round 16×16 "?" heading button `#ctxb-mem-info` with `aria-label="About Plato Memory"`, two switch buttons with no separate info buttons and one `.help` button in the memory controls; real hover and focus on Short notes, Full results and the heading "?" show `#helpTip` computed color `rgb(30,30,30)` on `rgb(240,240,240)`, border `rgb(204,206,219)`, old `rgb(204,204,204)` gone, exact tooltip text matched, mouse leave/blur hides it). Versions: VS Code 0.31.67 (`package.json` + `EDITOR_VERSION`), Visual Studio 0.5.49 (`PlatoVersion` + manifest), CLI 0.5.28 unchanged. Release state: `origin/main` is at `ac3d731`; local `main` is one commit ahead at `8a86bb7` (not yet pushed or published); VS Code 0.31.66, Visual Studio 0.5.48 and CLI 0.5.28 remain the published versions (GitHub, npm, Open VSX) until the follow-up releases go out; the `plato-artifacts/marketplace-2026-12-21/` staging folder still holds the 0.31.66 / 0.5.48 builds, and the 0.31.67 / 0.5.49 builds are to replace them for the founder's VS Code Marketplace and Visual Studio Marketplace uploads. Confirmed artifacts: `plato-artifacts/plato-0.31.67.vsix` 826,437 B SHA-256 `af8037c4f969c7c4d469396283e37f442c5bfc21b0c32a1189eff72732290007`, `plato-artifacts/Plato.Vs.0.5.49.vsix` 34,151,126 B SHA-256 `d578f7e686204af629a419e9e2b6395bfd635c77ae7f216468a4d783af837e8a` (same hash on the field box copy); follow-up release notes in `plato-artifacts/release-notes/`: `vscode-v0.31.67.md` and `vs-v0.5.49.md` (package sizes and hashes filled). Tests re-run 2026-12-21 on `8a86bb7`: memory render suite 68 checks pass (up from 65), VS Code 61/61 unit files, Visual Studio host suite exit 0 including memory-mode at 0.5.49. **Follow-up 2026-12-21 (`8a86bb7` / `4a5e7f5`, repair release live): VS Code 0.31.67 is live on Open VSX and GitHub, Visual Studio 0.5.49 is live on GitHub, and CLI 0.5.28 is unchanged and live on npm and GitHub; the two Marketplaces are staged for the founder and not yet uploaded.** `origin/main` is at `4a5e7f5` (code commit `8a86bb7` plus Docs commit `4a5e7f5`, pushed). Open VSX `applivity.plato` 0.31.67 is live and latest (served VSIX downloaded, SHA-256 `af8037c4f969c7c4d469396283e37f442c5bfc21b0c32a1189eff72732290007`, equal to the local artifact; 0.31.66 superseded as latest). GitHub releases `vscode-v0.31.67` and `vs-v0.5.49` are live on `4a5e7f5`, each asset downloaded back identical to the local artifact (`plato-0.31.67.vsix` 826,437 B `af8037c4…0007`; `Plato.Vs.0.5.49.vsix` 34,151,126 B `d578f7e6…7e8a`), and prior releases `vscode-v0.31.66` and `vs-v0.5.48` are marked superseded by them; GitHub release `cli-v0.5.28` and npm `@applivity/plato` 0.5.28 remain live and unchanged. The staging folder `plato-artifacts/marketplace-2026-12-21/` now holds `plato-0.31.67.vsix`, `Plato.Vs.0.5.49.vsix` and the updated `README.txt` (the older 0.31.66 / 0.5.48 files were replaced there); neither VS Code Marketplace nor Visual Studio Marketplace is uploaded yet (they remain at their last uploaded builds, VS Code 0.31.61 and Visual Studio 0.5.43 from 2026-12-18). Live Visual Studio 2026 0.5.49 light-theme check passed (evidence `/Users/ai/Desktop/plato-artifacts/live-0549-evidence/EVIDENCE.md`). **Follow-up 2026-12-21 (five-surface live, `51c8725`): VS Code 0.31.67, Visual Studio 0.5.49 and CLI 0.5.28 are live on all five surfaces — npm, Open VSX, GitHub, VS Code Marketplace and Visual Studio Marketplace.** `origin/main` is at `51c8725` (latest Docs commit). VS Code Marketplace `applivity.plato` latest is 0.31.67 (gallery lastUpdated 2026-12-21T04:59:03Z; item page shows 0.31.67 and the earlier listing lag cleared; direct package download, decompressed, SHA-256 `af8037c4f969c7c4d469396283e37f442c5bfc21b0c32a1189eff72732290007`, identical to our `plato-0.31.67.vsix`). Visual Studio Marketplace `applivity.plato-vs` latest is 0.5.49 (gallery lastUpdated 2026-12-21T04:59:29Z; direct package download, decompressed, SHA-256 `d578f7e686204af629a419e9e2b6395bfd635c77ae7f216468a4d783af837e8a`, identical to our `Plato.Vs.0.5.49.vsix`). GitHub `vscode-v0.31.67` and `vs-v0.5.49` live at `4a5e7f5` (assets identical; prior `vscode-v0.31.66` and `vs-v0.5.48` marked superseded); `cli-v0.5.28` live unchanged; Open VSX `applivity.plato` 0.31.67 live (served VSIX hash matches `af8037c4…0007`); npm `@applivity/plato` 0.5.28 live unchanged. The staging folder `plato-artifacts/marketplace-2026-12-21/` is no longer needed for this release and is left in place for the founder to remove. **Follow-up 2026-12-27 (observer hardening, digest provenance and Python bytecode-cache fix — release LIVE on all five surfaces: npm, Open VSX, GitHub and both Marketplaces): CLI 0.5.31, VS Code 0.31.70 and Visual Studio 0.5.50 carry the observer hardening D49hs (changes A–E: the final-answer review is exempt from the intervention cap and may send at most one guidance beyond it, deterministic completion checks B1–B4 at every final answer, full command lines with current/stale and stash labels, shared guidance history across philosophers, a sharper final-answer review prompt), the digest provenance fix A′–D′ (CHANGED FILES block and no-op edit facts on every check, tests-first diff excerpt with a cut notice and the untracked line kept, the prompt explains the evidence window, the evidence manifest in the observer-check record) and D49ht (`.pyc`/`.pyo`/`__pycache__` paths dropped from the observer's workspace-diff evidence).** Published 2026-12-27 at `98c9948a` (`origin/main`, pushed `8d1ba2b..98c9948`). npm `@applivity/plato` 0.5.31 is `latest` (published 2026-12-27T18:13:10Z; tarball `applivity-plato-0.5.31.tgz` 981,841 bytes, SHA-256 `09f6ff071fb248477630aa7c1a8d4e6d89ad277f5ef814b5f7cc424edd8ea297`, shasum `65ab85742a16938c67d3de473a07657aa853d8e5`, integrity `sha512-tIqUrljd5ujLh9pSE6yozYgY7evy/rMP9AX+xPRJfxQM6uCptZLwiH7ZIOg3P1LjIqWSNrU7JutEX6VD5hj5Gg==`; served tarball downloaded and hashed identical; rebuilt after the CLI README fix, `dist/cli.js` unchanged `55e4036b…`; the earlier `1e738436…` bundle is superseded). Open VSX `applivity.plato` 0.31.70 is live and latest (published 2026-12-27T18:13:38Z; served VSIX SHA-256 `06d074f250ab2784e88fe63b174f6662e2332e24ad3c6651c3d0161c7d75fcd3`, identical to `plato-0.31.70.vsix` 833,229 bytes). GitHub releases `cli-v0.5.31` (18:15:14Z), `vscode-v0.31.70` (18:15:28Z) and `vs-v0.5.50` (18:15:54Z) are live at `98c9948a`, each asset downloaded back identical (`cli-v0.5.31` 981,841 B `09f6ff07…`; `vscode-v0.31.70` 833,229 B `06d074f2…`; `vs-v0.5.50` 34,160,316 B `afa450b9eaba0ebd8a91a96ed22659d658a5bb64f8f0eb387c9c173596d521d5`); `cli-v0.5.28`, `vscode-v0.31.67` and `vs-v0.5.49` are marked superseded and `vs-v0.5.50` is Latest. Both **Marketplaces** are live too, uploaded by the founder and read back at 2026-12-27T20:09Z: VS Code Marketplace `applivity.plato` 0.31.70 (latest 0.31.70, `lastUpdated` 2026-12-27T20:03:15Z) and Visual Studio Marketplace `applivity.plato-vs` 0.5.50 (latest 0.5.50, `lastUpdated` 2026-12-27T20:01:35Z); the upload folder stays in `plato-artifacts/marketplace-2026-12-27/` (`README.txt` `4f4e16fe…`). Release notes final with package lines filled (no placeholder left): `plato-artifacts/release-notes/cli-v0.5.31.md` `751d0710…`, `vscode-v0.31.70.md` `c39d93ed…`, `vs-v0.5.50.md` `301f4e75…`. Artifacts on disk: `plato-artifacts/applivity-plato-0.5.31.tgz` (`09f6ff07…`), `plato-artifacts/plato-0.31.70.vsix` (`06d074f2…`), `plato-artifacts/Plato.Vs.0.5.50.vsix` (`afa450b9…`). Versions: CLI 0.5.31 (`package.json` + `src/version.ts`), VS Code 0.31.70 (`package.json` + `EDITOR_VERSION`), Visual Studio 0.5.50 (`PlatoVersion` + manifest); CLI 0.5.29 / 0.5.30 and VS Code 0.31.68 / 0.31.69 were internal test builds. Suites at `9d7dc80`: core 68 files / 1,662 passed (1 skipped), CLI 41 files / 581 passed, VS Code 66/66 unit files, VS host suite exit 0 (bundle `packages/vs/dist/plato-host.cjs` 2,137,047 B SHA-256 `8d6d5eaf…`). Study outcome: the After-DeepSeek-2 re-verification on build 0.5.30 (A′–D′) was ACCEPTED under the frozen §7 rule — 64 guidance messages, material false claims 5/64 = 7.8%, pure false alarms 0, final-review coverage 8/8 with 0 budget-skipped, observer-arm false-done 3/20 (flat); the first after-wave (A–E alone, 0.5.29) had failed the material-false-claim bar on the DeepSeek worker (15/61 = 24.6%; After-Sonnet met both bars). The final-answer-review replay was a negative lead (no arm met the pre-set threshold; no live wave), and the S1 planted-mistake study was stopped at its calibration gate after two calibration rounds failed the frozen pass rule (the 54-run main wave was not run; the causal claim stays untested). **Follow-up 2026-12-28 (OpenRouter prompt caching for Anthropic models, a longer shell limit, and line-ending-aware edits — release LIVE on all five surfaces: npm, Open VSX, GitHub and both Marketplaces):** CLI 0.5.33, VS Code 0.31.72 and Visual Studio 0.5.52 carry D49hu (prompt caching on OpenRouter for Anthropic models: root cache marker only on the openrouter.ai route for `anthropic/*` models, cache-write tokens recorded), D49hv (the model may request up to a 600 s foreground shell timeout per call; default 120 s; background shells unchanged; Stop still immediate) and D49hw (line-ending-aware SEARCH/REPLACE: an LF search block applies to a CRLF file and inserted lines keep CRLF; exact match first; an ambiguous search still refused; a true miss names the line-ending mismatch; `apply_diff`, `apply_patch` and the approval preview). Published 2026-12-28 at `e0695217` (`origin/main`, pushed `ba74043..e069521`, 10 commits: the nine code commits `b9ba317` `3998530` `742698e` `de34556` `01803a7` `df9124a` `4586dd7` `1797e62` `7ad9660` and the round-record Docs commit). Published 2026-12-28 at `e0695217` (`origin/main`, pushed `ba74043..e069521`, 10 commits). npm `@applivity/plato` 0.5.33 is `latest` (published 2026-12-28T17:10:27.615Z; tarball `applivity-plato-0.5.33.tgz` 982,388 bytes, SHA-256 `f786b38d26519a860031483a5e2cce614cfefabe9af44b1898e2209ff9f639d0`, shasum `470dcfa819218a4e1a0faffa126a355fc529d01b`, integrity `sha512-k8YxT0mUDtuZzaRtJaaitwCiA7HHriBbLpT+bA8Ko3nqFFOkqJMLcuT8IuR5zOT/uuiaCTrN0odIbeWmV90WSA==`; served tarball re-downloaded and hashed identical). Open VSX `applivity.plato` 0.31.72 is live (2026-12-28T17:10:45.694078Z; served VSIX 833,884 bytes, SHA-256 `4186fafac78d7758ad0ce29e2431d77f53f28219bd3fce8694c00d8846bc3e5b`, identical to `plato-0.31.72.vsix`). GitHub releases `cli-v0.5.33` (17:12:45Z), `vscode-v0.31.72` (17:13:02Z) and `vs-v0.5.52` (17:13:30Z) are live at `e0695217`, each asset downloaded back identical (`cli-v0.5.33` 982,388 B `f786b38d…`; `vscode-v0.31.72` 833,884 B `4186fafa…`; `vs-v0.5.52` 34,161,267 B `ff32944661132c16bbc8bcf2d599315802fd8337327f4aa4d646754ab372ad2f`); `cli-v0.5.31`, `vscode-v0.31.70` and `vs-v0.5.50` are marked superseded and `vs-v0.5.52` is Latest. Versions: CLI 0.5.33 (`package.json` + `src/version.ts`), VS Code 0.31.72 (`package.json` + `EDITOR_VERSION`), Visual Studio 0.5.52 (`PlatoVersion` + manifest); the first-cut bumps 0.5.32 / 0.31.71 / 0.5.51 were internal builds never published. Suites at `7ad9660`: core 68 files / 1,696 passed (1 skipped), CLI 41 files / 581 passed, VS Code 66 passed, VS host suite exit 0 (32 of 32 test files). Artifacts built from `7ad9660`: `plato-artifacts/applivity-plato-0.5.33.tgz` (982,388 B, SHA-256 `f786b38d26519a860031483a5e2cce614cfefabe9af44b1898e2209ff9f639d0`), `plato-artifacts/plato-0.31.72.vsix` (833,884 B, `4186fafac78d7758ad0ce29e2431d77f53f28219bd3fce8694c00d8846bc3e5b`), `plato-artifacts/Plato.Vs.0.5.52.vsix` (34,161,267 B, `ff32944661132c16bbc8bcf2d599315802fd8337327f4aa4d646754ab372ad2f`; sidecar `plato-host.cjs` `326a5b76…` equals the Mac bundle; `node.exe` `fdddbf45…` unchanged). Release notes final in `plato-artifacts/release-notes/`: `cli-v0.5.33.md` `a6e669d8…`, `vscode-v0.31.72.md` `fbb4b573…`, `vs-v0.5.52.md` `1a00369e…` (no placeholder left). Both **Marketplaces** are live too, uploaded by the founder and read back from both galleries: VS Code Marketplace `applivity.plato` 0.31.72 (latest 0.31.72, `lastUpdated` 2026-12-28T17:21:39.167Z) and Visual Studio Marketplace `applivity.plato-vs` 0.5.52 (latest 0.5.52, `lastUpdated` 2026-12-28T17:21:08.807Z); the upload folder stays in `plato-artifacts/marketplace-2026-12-28/` (`README.txt` `3def74d5…`). Study context for the record: 4 agents × 36 SWE-bench Verified tasks × 2 pinned models via OpenRouter, sandboxed clean waves; primary comparisons were not significant after Holm correction; the detailed draft stays in `plato-artifacts/crossagent-analysis-20261228/`. Study spend $11.70 of the $22 ceiling; OpenRouter credit left $16.94 (the release uses no credit).

**Follow-up 2026-12-29 (provider caching fixes — release LIVE on all five surfaces: npm, Open VSX, GitHub and both Marketplaces):** three Core fixes from a prompt-caching coverage audit across all shipped providers — D49hx (`3cd7389`: cached-token counts read from DeepSeek's root `prompt_cache_hit_tokens`, a root `cached_tokens` from some Together models, and LiteLLM's Anthropic-style cache read/write fields when the standard `prompt_tokens_details` field is absent; `inputTokens` stays gross), D49hy (`b7617b0`: o4-mini cached input priced at a quarter of the input rate, its published rate) and D49hz (`7677f22`: `prompt_cache_key` sent on `mistral.ai` hosts only, one stable run-scoped key while caching is on). Published 2026-12-29 at `da90a60` (`origin/main`, pushed `446807c..da90a60`): `3cd7389`, `b7617b0`, `7677f22`, CLI bump 0.5.34 (`66deeef`), VS Code bump 0.31.73 (`2b3c928`), Visual Studio bump 0.5.53 (`d3c9a74`), round-record Docs commit `da90a60`. Live: npm `@applivity/plato@0.5.34` latest (shasum `52a8efdbca23b0d60a4903df91b5dad2876ade0e`, integrity `sha512-cgXkeEZgFDu2ATrbtThDjUFzzEP+b+utBprrlJVHckCN3BVh/nHvdMLXyKlBL8RjEnCQpbzg4ouHhHbjnGRraA==`, equal to our tarball); Open VSX `applivity.plato` 0.31.73 latest (served VSIX `96a7e2f4…`); GitHub releases `cli-v0.5.34` (17:03:15Z), `vscode-v0.31.73` (17:03:32Z) and `vs-v0.5.53` (17:04:06Z, Latest) at `da90a60`, assets downloaded back identical, previous releases superseded. Suites at `da90a60` (code identical to `66deeef`): core 68 files / 1,706 passed (1 skipped; 10 new cases), CLI 41 files / 581 passed, VS Code 66 passed; VS host suite passes (exit 0; 32 of 32 test files, 0 failures — on Windows 11 and macOS). Artifacts: `plato-artifacts/applivity-plato-0.5.34.tgz` (982,424 B, SHA-256 `52f813360ecb995d8f36995a4a5cb8c9c1b1c715b2ca8dc5581d17aefdf6075e`), `plato-artifacts/plato-0.31.73.vsix` (833,961 B, `96a7e2f4cd5c8ecaae14dff4486a8e2644f59072a98439bf24865e821bec3dad`), `plato-artifacts/Plato.Vs.0.5.53.vsix` (34,161,535 B, `f7d48dfc966533ffe29866c8e655b611a3f44b06a4615d233924a9c6d7b4d0ad`). Release notes final in `plato-artifacts/release-notes/`: `cli-v0.5.34.md` `56336c3d…`, `vscode-v0.31.73.md` `35b17076…`, `vs-v0.5.53.md` `acbcb5c1…` (no placeholder left). Both **Marketplaces** are live too, uploaded by the founder and read back from both galleries: VS Code Marketplace `applivity.plato` 0.31.73 (latest 0.31.73, `lastUpdated` 2026-12-29T17:16:18.510Z) and Visual Studio Marketplace `applivity.plato-vs` 0.5.53 (latest 0.5.53, `lastUpdated` 2026-12-29T17:16:03.920Z); the upload folder stays in `plato-artifacts/marketplace-2026-12-29/` (`plato-0.31.73.vsix` 833,961 B `96a7e2f4…`, `Plato.Vs.0.5.53.vsix` 34,161,535 B `f7d48dfc…`, `README.txt` `bfee87bb…`).
**Skills are copied once, after one consent, and only the copy runs (2026-12-02, core `2015f851` and `ae452518`, CLI `4125eb61`, VS Code `de7c4942` and `1a4cf3e6`, Visual Studio `8c815588`; D49gd; CLI `0.5.17`, VS Code `0.31.20`, Visual Studio `0.5.20`).** Plato reads skills from six folders — `~/.claude/skills`, `~/.agents/skills`, `.claude/skills`, `.agents/skills`, `.github/skills` and `.gemini/skills` — and asks one question per (scope, source): import a copy, or not now. The copy lands in `~/.plato/skills` (home) or `<repo>/.plato/skills` (project) and is byte-identical to the source, with one added `origin.json` that records where it came from, the file hash and the fields Plato preserved but does not use; Plato runs only the copy, reads the source folder to notice a change and shows that on `/skills`, and a change there does not affect what runs until the person chooses Update; a removed source leaves the copy marked "Source missing". Project copies are committed and their origin path is repository-relative; the consent ledger (`~/.plato/skills-state.json`) is home-side and never committed. A skill owns the bare `/name` with its source tag in the menu unless a built-in command or a higher-ranked source holds it, in which case it keeps a qualified `/scope-source:name`; home outranks the project, as in Claude. Arguments follow Claude exactly: `$0` is the first argument, `$1` the second, `$ARGUMENTS` is the line as typed, a named placeholder comes from the `arguments` list, an out-of-range index stays in the text, and with arguments but no placeholder a blank line and `ARGUMENTS: <text>` are appended at column 0. The `skill` tool ships so a skill can lead to another, bounded by counters (the same skill and arguments once per turn, three model loads per turn, six per run including the person's own), a 128,000-character body cap and a context-fit refusal. An inline shell block now imports and runs through the ordinary approval card (Box 1); every other unsupported field, such as `context` or `agent`, stays in the file and is named on one line on the skill's card. The model listing is capped at 1,536 characters per skill and 12,000 in total, project scope first. An unanswered question returns once per version of the host that asked it, an explicit Not now returns only when the source's set of skill names changes, an imported source is never asked again, and a switch between the terminal and an editor is not a version change. The first field run on 0.31.19 failed at the card gate: the consent card was posted before the webview's restore, whose render clears the transcript, and the offer was recorded in the ledger before the card was drawn, so a panel that closed early consumed the offer for that version; `1a4cf3e6` posts the card after the restore and records the offer only when it is drawn, with a new test that holds the catalog ahead of ready. The 0.31.19 and 0.5.19 packages are discarded. **State: built, committed and pushed at `13b91371`; not published.** **Evidence, from the lanes:** core 59 files, 1,297 passed, 1 skipped (re-run by the Docs lane, exit 0); the CLI suite 38 files, 478 passed; the VS Code suite 17 test files, all passing, with every render suite passing; the Visual Studio suite 26 PASS on macOS and on Windows. **Open:** `plato --plain` (now internal) and `plato --acp` do not carry skills. The founder decided on 2026-12-02 that `--plain` leaves the public surface — the `--help` line and the packaged README no longer name it — because nothing selects it automatically: without a terminal and without a command Plato prints help, and only a person who types `--plain` or our own scripted runs reach it (see the D49gd amendment). ACP waits for its phase 2, which owns slash commands and elicitation; the Visual Studio window check is done (see the real-model gate below); and one Visual Studio suite run flaked once in the team-picker test; five full re-runs were clean, and the cause is a latent test waiter, not the skills work: a background model-pool refresh can post a settings payload without a flash, and the picker waiter matches on the mode alone, so no product change was made. **Field and real-model proof (2026-12-02):** field cases 52 and 53 PASS on the packaged 0.31.20 in a real VS Code window; Bossman re-ran case 52 and judged both run records with `verdict.mjs`, and case 53 reads the installed editor version from the consent ledger instead of a hardcoded one. The founder set a new gate: **nothing is published until each platform runs with a real provider key, not a stub model.** The terminal passed on CLI `0.5.17` against the real `deepseek:deepseek-v4-pro` connection — the key came from the login keychain and was never printed, the model replied `SKILL OK`, and the run record's task is the expanded body. **The real-model gate is met on all three platforms (2026-12-02).** **VS Code:** the packaged `plato-0.31.20.vsix` in a throwaway profile against `deepseek:deepseek-v4-flash`, with the key read from the login keychain and never printed; the consent card read `Project skills found`, Import wrote a byte-identical copy and an `origin.json` whose `sourcePath` is `.claude/skills/demo-skill`, and `/demo-skill now` answered `SKILL OK` in 2 s at 5.8k tokens. **Visual Studio:** 0.5.20 was installed on the Windows 11 box once the founder closed Visual Studio, and the installed manifest reads 0.5.20; the pane drew the same card, Import wrote a copy byte-identical by SHA-256 `99fbbade…`, and `/demo-skill now` answered `SKILL OK` in 3 s at 5.7k tokens — the card's first drive in a Visual Studio window. The box had moved to `10.0.10.12`; a changed host key stopped the first attempt until the founder named the new address, and the recorded key matched it, so the box had moved, not been replaced. Two further drives closed the last window-level gaps: in the terminal, a real model loaded a second skill through the `skill` tool (the run record shows the call requested, allowed and done, then `CHAIN OK`), so chaining is no longer unit-only; and in the Visual Studio window, `/skills` opened, read `1 changed` with `Source changed`, Update rewrote the copy, and `/demo-skill now` answered with the new body (`SKILL V2 OK`). The Update flow was then driven in a VS Code window too (the source changed on disk, `/skills` read `Source changed`, Update rewrote the copy, and `/demo-skill now` answered `SKILL V2 OK`), and the terminal's Update page action is now proven too (11 checks, exit 0; the copy matched the new source at SHA-256 `bc35f825…`, and the run record held the new body). The `/skills` page loses its place when the panel reloads; every action is saved and it reopens with `/skills`, so it is a small rough edge, not a defect. Visual Studio 2022 has 0.5.20 installed and its window is now driven: the solution opened in 17.14, `/skills` showed the project source with `demo-skill` enabled, and `/demo-skill now` answered `SKILL V2 OK` in 4 s at 11.6k tokens; the editor was closed with no sidecar left running. The pane screenshots are `skills-page-2022.png` and `skill-run-2022.png`; a whole-shell screenshot came back blank because the interactive session is disconnected, so the pane pixels (from the WebView2 target titled `Plato`) are the evidence. **Next steps:** the phase-1 main was pushed at `13b91371`; the phase-2 commits are pushed at `92b912f`; the combined release is published: npm 0.5.18, Open VSX 0.31.22, and GitHub `cli-v0.5.18`, `vscode-v0.31.22`, `vs-v0.5.21`, each asset read back. The npm login was renewed. All five surfaces are live (VS Code 0.31.22, Visual Studio 0.5.21). On 2026-12-02 the founder chose a **combined release**: the phase-1 packages stay unpublished, and one release will carry skills phase 1 and phase 2 together. So `plato-0.31.20.vsix`, `Plato.Vs.0.5.20.vsix` and `applivity-plato-0.5.17.tgz` are held as evidence, not as release candidates — the phase-2 build supersedes them, and the real-model gate must be re-run on the final artifacts. **Phase 2 is the narrow scope, decided 2026-12-02:** inline shell blocks through the ordinary approval card, `disallowed-tools` as subtraction, the plan-mode mode card at invocation for a shell block that would change files, and the phase-1 debts close (the `/skills` page on reload is fixed in `f1170176`, and the Visual Studio 2022 window is driven). `allowed-tools` is honoured in Box 2 and `hooks` in Box 3 (see below); `context: fork`, `agent` and the rest follow. The unaided `request_mode` measurement passed on 2026-12-02: a real model asked plan→edit within one turn of the denial, so no denial card is needed. The field reference is `docs/SKILLS-FIELDS.md`; the mode research is `plato-artifacts/RND-mode-switch-skill-20261202.md`. The shell rules are pinned: scan the original body before substituting, so an argument cannot inject a command; run blocks sequentially; each command goes through the shell gate; a declined, failed or timed-out command stops the skill; `disallowed-tools` subtracts, unions and lasts for the run; the field case is 55. **Phase 2 state (2026-12-02):** core is built and committed at `904d8cbc` — `tsc -b` clean, 59 files, 1,331 passed, 1 skipped; two review fixes (a per-expansion nonce for the shell markers, and a one-to-many `disallowed-tools` map so `apply_patch` and `read_image` cannot slip past Write/Read); the shell executor API (`executeTool`, `buildApprovalPreview`, a `timeout` flag) is committed at `69a38b4c` (core 59 files, 1,334 passed, 1 skipped); the CLI is wired and committed at `46e9f312` (38 files, 488 pass; an independent pty proof of 12/12 in a fresh home: plan read-only, the invocation card both ways, edit's approval card, auto), and VS Code is wired and committed at `e4630f6d` (19 files, 19 pass; render ALL PASS; the page note under each skill; the invocation card is the existing mode card and does not count against the model's three). Visual Studio rebuilt the same tree after the fix into `packages/vs/dist/plato-host.cjs` `86a7f024…` (1,735,165 bytes, the same hash on macOS and Windows; `toolKey` and `BY_KEY` present), and both VS suites are 26/26 on macOS and Windows; its two window drives are done: the tested sidecar was swapped into the installed 0.5.20 extensions and restored, and both the 2026 and 2022 windows ran the shell flow (the page line, the edit card, Allow once, `SHELL SKILL OK`); the 2022 window needed a second open call because the first WebView2 target stayed at `about:blank`. Field case 55 PASS in a real VS Code window (the `/skills` line, plan read-only, the invocation card both ways, edit, auto, failed, `disallowed-tools`, and the model-loaded `request_mode` path); it found and fixed the `web_fetch` spelling — the map now ignores case and separators, and core is 1,335 passed. The final artifacts are rebuilt from the README-fixed tree: CLI 0.5.18 `949,197` B `48ebf671…`, VS Code 0.31.22 `774,873` B `6be3fb42…`, Visual Studio 0.5.21 `34,010,313` B `4f59a4b3…`; the code bundles are unchanged from the gated ones (`f7b6a170…`, `29a229cb…`, `86a7f024…`). **History note (2026-12-03):** the local commits after `313293a6` were rewritten to strip an attribution trailer; every tree is byte-identical and the hashes in this entry are the new ones. Older already-pushed commits that carry the line were left alone; removing them would need a force-push. **The real-model gate is met on the final artifacts (2026-12-03):** terminal `applivity-plato-0.5.18.tgz` (real `deepseek-v4-pro` in plan, `gate-ok` in the task, `GATE OK`); VS Code `plato-0.31.22.vsix` (real `deepseek-v4-flash` in plan, `gate-ok` in the task, `GATE OK`, 1 passing); Visual Studio installed `0.5.21` (real `deepseek-flash`; Windows plan refused the command, the mode card led to edit, the shell card was allowed, `gate-ok` in the task, `GATE OK`). Keys were read from the login Keychain and the box Credential Manager and never printed. The automated surfaces are published; all five surfaces are live. **Box 2 is built and verified (2026-12-03):** `allowed-tools` is a card-gated grant in `edit` only, for a typed and a model-loaded skill (the D49gd amendment of 2026-12-03). Core is `145fe01`, with the settled wording at `8d113f5` and the icon/sentence split at `f0d7539`: 60 files, 1,377 passed, 1 skipped. CLI is `dba119f` at 0.5.19: 496 passed, and 24/24 in a real pty. VS Code is `697d022` at 0.31.23: 21/21, every render suite, and the screenshots. Visual Studio 0.5.22: 27/27 on macOS and Windows. Field case 56 PASS, verdict 4/4. **All three real-model gates pass on the final artifacts:** terminal `applivity-plato-0.5.19.tgz` and VS Code `plato-0.31.23.vsix`; Visual Studio `Plato.Vs.0.5.22.vsix` was installed in a VS 2026 window and ran with the real `deepseek:deepseek-flash` — the grant card named `Write`, Allow this time ran the write with no approval card, the run record shows zero approvals, `gate.txt` holds exactly `GATE OK` and a final newline, and the model replied `GATE OK`. **Observed, not a failure:** on that pane load the launch consent card did not appear; `/skills` showed the source already imported with one new skill, and the lane re-imported through the page before the gate; this is the existing consent/ledger behaviour, not the grant work. **Published 2026-12-03:** npm 0.5.19, Open VSX 0.31.23, and GitHub `cli-v0.5.19`, `vscode-v0.31.23`, `vs-v0.5.22`; every asset was downloaded back and matched. The two Marketplaces are live with Box 2: the founder uploaded VS Code 0.31.23 and Visual Studio 0.5.22, and Bossman read both back byte-identical (`applivity.plato` 0.31.23 at 17:53:53Z, `applivity.plato-vs` 0.5.22 at 17:54:12Z; SHA-256 `613bd13f…` and `aa25100b…`). **Box 3 is built and verified on all four surfaces (2026-12-04):** `hooks` are honoured only after an explicit consent card at load, in plan, edit and auto (the D49gd amendment of 2026-12-04). Core `4b3365d` and `8f52719`: 61 files, 1,445 passed, 1 skipped. CLI `a835c53` at 0.5.20: 39 files, 513 passed, and 32/32 in a real pty; packaged `applivity-plato-0.5.20.tgz` **958,694 B** `0cb0dc8e…`. VS Code `cc677d1` at 0.31.24: 23/23 test files, every render suite; packaged `plato-0.31.24.vsix` **787,734 B** `dc2be274…`. Visual Studio `e35bb14` (0.5.23): 28/28 on macOS and on Windows, the sidecar `bc1d3ff3…` identical on both; packaged `Plato.Vs.0.5.23.vsix` **34,030,727 B** `b2373899…`. **Field:** all seven cases 57–63 PASS — 57, 58, 59, 60 and 63 on macOS, and 61 and 62 on Windows against `plato-0.31.24.vsix`; case 62 ran after the founder installed Git for Windows on the Win11 box (`C:\Program Files\Git\bin\bash.exe`, bash 5.3.15), the card line ends `· Git Bash`, the `[[ ]]` hook ran once (`hook-event` `PostToolUse`/`Bash`/`ran`, 142 ms), `gb-ran.txt` was written, the verdict is 4/4, and the record holds no command text. **All three real-model gates pass:** terminal 0.5.20, VS Code 0.31.24 and Visual Studio 0.5.23 each drew the consent card, ran the hook once after Allow this time, and replied `GATE OK`, with no command text in the record (`box3-gate-run.jsonl`, `hook-gate-0523-run.jsonl`). A hook may block one tool call or add labelled context only; `if` is not offered; a failure is fail-open with a notice; the run record never carries the command or its output; on Windows Plato uses Git Bash first, then PowerShell, and every shell command asks in edit, so a skill's command draws an ordinary card there; a PowerShell hook that calls a `.ps1` obeys the machine's execution policy — the box is Restricted, so such a hook fails with a notice, while an inline `-EncodedCommand` hook is unaffected; on a VS pane load the import card may not appear, so use the `/skills` page. The plan → edit card carries its one foot in all three surfaces. The commits are pushed: `origin/main` is `3bda9aac`. **Published 2026-12-04:** npm 0.5.20 (shasum `a97da1de…`, integrity `sha512-kEkE…`), Open VSX 0.31.24 at 15:11:46Z, and GitHub `cli-v0.5.20`, `vscode-v0.31.24` and `vs-v0.5.23` at 15:15:08Z–15:15:52Z (Latest); every asset was downloaded back and matched, and the previous releases are superseded. Both Marketplaces are live with Box 3: VS Code `applivity.plato` 0.31.24 appeared `2026-12-04T15:29:31Z` and Visual Studio `applivity.plato-vs` 0.5.23 appeared `15:23:31Z`, each downloaded back byte-identical (`dc2be274…`, 787,734 B; `b2373899…`, 34,030,727 B), so all five surfaces carry it. **A chat-panel round is committed at `1975a54` (2026-12-07), not pushed and not released.** The question card's tabs are panel titles — a 2px underline on the active tab, weight 600, a muted idle, and a check glyph for answered that stays out of the tab's text — because the generic button rule had painted them as filled primaries: an answered label at 1:1 on the Visual Studio light theme, and the active tab at 3.35:1 in VS Code light. A configured new chat draws a welcome block until its first row, it never returns in that conversation, and New chat brings it back. An answered question is an Answer row (question → answer) in the view and in the record, so a reload matches. The composer toolbar wraps under 420px instead of overlapping. Both hosts share `chatHtml()`, so VS Code moves to 0.31.25 and the Visual Studio manifest to 0.5.24. CLI parity was checked and no change was warranted — the terminal has no tab strip and its start screen draws at 30–120 columns; two findings were recorded, both fixed on 2026-12-07 (see below): after `/new` the CLI used to append a "New conversation." row instead of redrawing the start screen, and core's `ask_user` description used to say the header labels a tab, which is true only in the panel. Verified: unit 26/26, render 36/36 (re-run by the Docs lane: 26 pass, and ALL RENDER SUITES PASS over 36 suites), and the packaged 0.31.25 driven in a real VS Code window by the VS Code lane (the answered and active-answered tick check). **The Visual Studio build from this commit is being verified by the VS lane; nothing is released.** **A references round is committed at `e3cfd2a` (2026-12-07), not pushed; versions are unchanged from the chat-panel round — VS Code 0.31.25 and the Visual Studio manifest 0.5.24.** An editor selection can be added to the next message: `plato.addSelectionToChat`, "Plato: Add to Chat", appears in the editor context menu only while text is selected, and the text is captured when it is added, so an edit between add and send cannot change what the chip promised. The chip reads `src/foo.ts:12-20 (9 lines)`; a selection counts toward the 20-item and 1 MB limits, dedupes by path and range, refuses secret paths and Office containers with the existing sentences, and re-checks the secret rule at send, because a file can join the deny-list later. Selecting text in a message offers Quote; the excerpt rides the next message in a `quotes` field, and the row draws one bubble with an inset — the author alone in small muted text, the excerpt behind a 2px accent rule, the person's words below. The model reads a `[quoted from <author>]` block with `> ` lines, and the compaction fold gets the same block. Caps are 2,000 characters or 40 lines, marked when shortened; stored rows keep `text` and `quotes` apart, so replay draws the same inset. The first version glued the quote into the message; the founder said the quote and his words "don't look like a single thing", which is why the quote is its own field and the inset carries no second timestamp. A first build had an unescaped newline in the page template that would have blanked the panel; it was fixed before packaging, and `webview-script-parses.test.mjs` now parses the served script. Scope: the context-menu entry is VS Code's; Visual Studio renders no workbench menus, so its entry is a VSCT button, shipped in this release (`0fea2cf`, D49gh); the CLI has no equivalent. Verified: unit 30/30, render 38/38 (re-run by the Docs lane: 30 pass, ALL RENDER SUITES PASS over 38), the page script parses, and installed checks 2/2 (menu states and the chip/send path). **The Visual Studio rebuild from this commit is in progress; nothing is released.** **The release's two CLI findings are fixed (2026-12-07).** `d475423` changes core's `ask_user` header description to name the label in both hosts — "the tab in the panel, the heading in the terminal" — because the old sentence promised a tab the terminal does not have; the 12-character limit and the rest of the parameter text are unchanged. `5b05c49` (CLI 0.5.21) makes `/new` clear the rows instead of appending "New conversation.", so the start screen returns; the first-prompt guard is read once at mount, so a replaced session cannot suppress the banner, and the terminal's scrollback keeps the previous conversation. Proved in ptys at 120, 60 and 30 columns, including a second `/new`; a resumed session draws no banner. Versions now: VS Code 0.31.25, Visual Studio manifest 0.5.24, CLI 0.5.21. Nothing is released. **The Visual Studio entry shipped (2026-12-07, `0fea2cf`, D49gh).** "Plato: Add to Chat" was built as a VSCT button for the editor popup at `IDM_VS_CTXT_CODEWIN`, `DefaultInvisible` with `DynamicVisibility`, its state answered by `BeforeQueryStatus` from the live text view — the Visual Studio equivalent of `when: editorHasSelection`; that parent does not render in VS 2026, so the 0.5.24 entry was in the Extensions menu (`IDG_VS_MM_TOOLSADDINS`). The placement landed at `c6e16ec`, which also closes the cold-start race: one shared start task makes a second caller wait, `RequestAsync` and `NotifyAsync` await it, the command guard retries once after ensuring the panel, and a second failure becomes a status-bar line, never a modal. The handler hands the selection to the shared `plato.addSelectionToChat`, with the shim presenting it as `activeTextEditor` for one invocation and clearing it in a `finally`, so there is one implementation. `IVsTextView.GetSelection` is 0-based, proved in the running editor: DTE lines 3 to 9 returned anchor 2 and end 8, the same 121 characters from `GetLineText`; an end column of 0 is kept so the shared range helper drops the unselected next line. Visibility was proved by the menu service's answer — `0x13` invisible with no selection, `0x3` visible with one — because the native popup cannot paint on the disconnected test desktop; the first real right-click will be the founder's. The shim test covers the label, the empty-selection sentence, the secret and Office refusals and the cold-open hold-and-flush; the Visual Studio suite passes (exit 0; the lane reports 29/29). In the final live drive the menu shows the item with a selection and not without, a click stages `Sample.cs:3-7 (5 lines)` and the model answers `FINAL CHIP OK`, the Answer rows draw two lines with 12px between pairs, the quote inset is unchanged, and a fresh launch with Open Chat then New Chat shows no agent-process dialog. **The founder's report is closed (2026-12-09):** his own screenshot shows a mouse right-click with the item present, so the posted-key uncertainty from 0.5.25 no longer applies. **0.5.26 gives the item a section under Chat (`96e3518`):** a VSCT button cannot be parented to a menu root — the shell drops it — but a group can, so Group `grpPlatoMenu` (parent `IDM_VS_CTXT_CODEWIN`, priority 0x0001) holds the button. The probe placed 0x0001 at index 1 below Copilot's Chat and above Quick Actions, 0x0100 after Rename, 0x0200 before Breakpoint; a group in `IDG_VS_CODEWIN_LANGUAGE` did not surface. On the installed 0.5.26 the first popup after start shows Chat, Plato: Add to Chat, Quick Actions; present with a selection, absent without; a click stages `Sample.cs:3-8 (6 lines)` and the stub answers. The artifact is `Plato.Vs.0.5.26.vsix`, 34,043,395 B, `ce231805…`. Separators cannot be read through UI Automation and the test desktop is disconnected, so the section's separator is evidenced by the group form and the item order. **Add to Chat now targets the chat the person used last, and a waiting chip is visible (2026-12-09, `b5adc4a`, D49gl).** The activity-bar chat could never receive the chip; a window-level command targets the surface last worked in (a page message is proof, focus a tie-break), the side chat is a member, no tab opens while any surface is open, opening a chat counts as use while a window-start restore does not, and Open Chat stamps what it brings forward. With no provider, VS Code shows one non-modal toast with Open Providers; Visual Studio's information message is modal, so it draws "1 selection waiting to be sent." on the connect card, counted from the chips and cleared on connect, following even a held chip after the flush. Observed, not changed: two panes target the pane last interacted with; with no provider Send is hidden and quoting is unreachable. VS Code 0.31.26 is `plato-0.31.26.vsix`, 792,503 B, `8916d378…`, suite 34/34 and installed proofs 4/4; Visual Studio 0.5.27 is `Plato.Vs.0.5.27.vsix`, 34,045,352 B, `620ad8b8…`, sidecar `e7f28587…` → `db6880f0…`, DLL `9c799ed9…` → `e2c89e0c…` with 73 bytes differing only (no byte-reproducible build; IL and menu resource identical). **0.5.28 closes three of those (2026-12-09, `8e7cb63`, D49gm):** notices no longer block — the shim marks a modal confirmation, notices with buttons go to the main-window info bar and pure-text notices to the status bar, and only New Chat keeps its dialog; the About version is generated from one `<PlatoVersion>` value and a build fails when the manifest disagrees; and builds reproduce, with two clean folders producing the same `Plato.Vs.dll` `e6184cbc…` (only the VSIX container is stamped). Proven in the IDE with no provider: an empty selection, a `.env` path and a ZIP-signature text file each wrote a status line with zero dialogs; the manage-keys info bar's button invokes and closes. **Open:** menu separators cannot be read through UI Automation on the disconnected desktop (the founder confirmed the mouse right-click and the position); one VS Code suite run was flaky once. Artifact `Plato.Vs.0.5.28.vsix` 34,046,990 B `1f06946e…`; sidecar `4973e340…`; DLL `e6184cbc…`; pkgdef `f79b869e…`; suite 29/29. **The Quote button explains itself on hover (2026-12-09, `e17408d`, `c8afd3f`, D49gn).** The floating Quote button keeps the visible label "Quote" and now carries the hover title "Quote this text in the next message", the same sentence as its `aria-label`; a page test pins all three. VS Code 0.31.27 is `plato-0.31.27.vsix` 792,511 B `75d6dcc2…`; Visual Studio 0.5.29 is `Plato.Vs.0.5.29.vsix` 34,047,054 B `01d38b28…`, sidecar `4973e340…` → `ab117613…`, DLL `e6184cbc…` → `2b47448c…`, pkgdef `f79b869e…` → `8d6989de…`; the DLL and pkgdef move by design (D49gm). Verified: VS Code suite 35/35; installed 0.5.29's DOM carries the title and `aria-label` (a native tooltip is not screenshot-able); the menu item is still at index 1 and absent without a selection; the connect-card line still appears with no provider and the chat closed, zero dialogs. The two open items remain: menu separators cannot be read through UI Automation on the disconnected desktop, and one VS Code suite run was flaky once. **The copy round and its follow-ons (2026-12-09, D49go–D49gq).** A missing folder is a notice that says to open one; the skills consent footer names both folders (`~/.plato/skills` runs, `~/.claude/skills` is never run), the panel's declined line lists the source again, and the CLI's says it can import later; the CLI key prompt says "Enter leaves no key". Visual Studio cannot open the pane without a solution (the dock needs Solution Explorer), so the no-folder notice is unreachable there; the docking fallback, then empty-root propagation and state re-initialisation are recorded as open. Closing a solution now sends the empty root through the host and shim, so a send or Add to Chat cannot act on the vanished folder; a different solution in the same pane still shares the first solution's key (project separation, not file safety). Every send that ends before a run now sends `refused`: the page unlocks as a finished run does, restores the draft, chips and quote, and the host puts back files, selections, images and PDFs — fixing the locked composer and the `[guide]` regression. Artifacts: `plato-0.31.28.vsix` 792,715 B `41be940b…`, `Plato.Vs.0.5.30.vsix` 34,047,357 B `51aada44…`, `Plato.Vs.0.5.31.vsix` 34,047,360 B `382c5c9c…`, `plato-0.31.29.vsix` 793,015 B `c7204fe2…`, `Plato.Vs.0.5.32.vsix` 34,048,190 B `3db69cb9…`. Tests: VS Code 38/38, Visual Studio 29/29, CLI 514. **New Chat clears every staged chip (2026-12-07, `59afc8d`, D49gi).** A host-initiated chip post now waits until the page says ready and flushes after the restore, with a removal before ready dropping the held entry, so a selection added while the command opens a closed chat cannot ride the next message without a chip. `discardCurrentChat` now clears every staging list — whole files, selections, images, PDFs and the held queue — which also closes two silent-payload faults that predate the round: staged images and PDFs survived a New Chat and could be sent unseen. 31 unit tests pass, including a staging test that stages a file, a PNG and a PDF, starts a New Chat and proves the next request carries none of them. **Release state for the whole round (2026-12-08):** commits `1975a54`, `e3cfd2a`, `d475423`, `5b05c49`, `59afc8d`, `0fea2cf`, `2a66c88` and `c6e16ec`, plus the docs commits; versions VS Code 0.31.25, Visual Studio 0.5.24 and CLI 0.5.21; artifacts `plato-0.31.25.vsix` (published build **791,807 B**, SHA-256 `70a9f951…`; the earlier local build was 791,665 B `3f3ba91e…`) and `Plato.Vs.0.5.24.vsix` (**34,043,158 B**, SHA-256 `d6a0fbab…`; sidecar `e7f28587…` identical on macOS and the box and byte-equal in the VSIX; installed `Plato.Vs.dll` `5ca7dabf…` equals the built one; manifest 0.5.24). **Published 2026-12-08:** npm `@applivity/plato` **0.5.21** is `latest` (tarball 958,700 B, 13 files, SHA-1 `807047a9…`, SHA-256 `fe5bdc3c…`); Open VSX `applivity.plato` **0.31.25**; GitHub `cli-v0.5.21`, `vscode-v0.31.25` and `vs-v0.5.24`, all tagged at `2c8ebef`, each with its artifact; `main` and the three tags are pushed. The two Marketplaces remain the founder's uploads and are not yet done; both packages are staged at `plato-artifacts/marketplace-2026-12-08/` with a README. **Visual Studio 0.5.25 build (2026-12-09):** committed at `a659423`, not pushed and not released; VS Code 0.31.25 and CLI 0.5.21 are unchanged. Artifact `Plato.Vs.0.5.25.vsix`, **34,043,379 B**, SHA-256 `c05546875ffc664f093342d95237706f0efb9ff9e2ff3a3491868d0700b800a7`, staged at `plato-artifacts/vs-0.5.25/`; the sidecar `e7f28587…` and `node.exe` `fdddbf45…` are byte-identical to 0.5.24, the DLL is `6e3b6067…` (114,176 B), and the pkgdef gains the two `AutoLoadPackages` keys. Proven from a fresh Visual Studio 2026 start: the item is present in the first popup with a selection (order Cut(16) Copy(17) Paste(18) Plato: Add to Chat(19) Annotation(20) Outlining(21); `menu.log` at 12:03:15.706 reads visible=true) and absent without one (12:04:59, visible=false); a click stages `Sample.cs:3-8 (6 lines)` and `110 B of 10 MB`; the stub model answers. **Uncertain:** the popup was opened by a posted application-menu key after UIA focus, not a mouse right-click, because input injection and screen capture are refused on the disconnected test desktop. **Open observation, not fixed:** `[InstalledProductRegistration]` still reads 0.5.3, so the Visual Studio About box shows an old version. Suite 29/29. **The 0.5.26 / 0.31.26 / 0.5.27 builds (2026-12-09):** `96e3518` and `b5adc4a`, not pushed and not released; versions then Visual Studio **0.5.27**, VS Code **0.31.26**, CLI **0.5.21** unchanged. Artifacts `Plato.Vs.0.5.26.vsix` (34,043,395 B, `ce231805…`), `plato-0.31.26.vsix` (792,503 B, `8916d378…`) and `Plato.Vs.0.5.27.vsix` (34,045,352 B, `620ad8b8…`). **The 0.5.28 build (2026-12-09):** `8e7cb63`, not pushed and not released; Visual Studio is now **0.5.28**, VS Code **0.31.26** and CLI **0.5.21** unchanged. Artifact `Plato.Vs.0.5.28.vsix` (34,046,990 B, `1f06946e…`; sidecar `4973e340…`; DLL `e6184cbc…`; pkgdef `f79b869e…`). **The 0.31.27 / 0.5.29 builds (2026-12-09):** `e17408d` and `c8afd3f`, not pushed and not released; VS Code is now **0.31.27**, Visual Studio **0.5.29**, CLI **0.5.21** unchanged. Artifacts `plato-0.31.27.vsix` (792,511 B, `75d6dcc2…`) and `Plato.Vs.0.5.29.vsix` (34,047,054 B, `01d38b28…`; sidecar `ab117613…`; DLL `2b47448c…`; pkgdef `8d6989de…`). **The copy round and its follow-ons (2026-12-09):** `83342c3`, `42b2da2`, `a741f36`, `791d8bc`, `de979b8` and `791c6b1`, not pushed and not released; versions now Visual Studio **0.5.32**, VS Code **0.31.29**, CLI **0.5.22**. Artifacts `plato-0.31.28.vsix` (792,715 B, `41be940b…`), `Plato.Vs.0.5.30.vsix` (34,047,357 B, `51aada44…`), `Plato.Vs.0.5.31.vsix` (34,047,360 B, `382c5c9c…`), `plato-0.31.29.vsix` (793,015 B, `c7204fe2…`) and `Plato.Vs.0.5.32.vsix` (34,048,190 B, `3db69cb9…`). **Open:** Visual Studio no-solution docking and state re-initialisation; one VS Code suite run was flaky once; menu separators cannot be read through UI Automation (the founder confirmed them). **The answer row names both sides (2026-12-08, `2a66c88`, D49gj).** An answered question draws two lines with inline attribution: `Plato:` and the question in muted text, then `You:` and the answer in the foreground; the labels are sentence case, muted, weight 600, nothing uppercased, each pair keeps its own 2px rule, the pair's lines sit 2px apart and pairs 12px apart, so space does the grouping. The record keeps `q`, `by` and `text` apart, so a reload draws the same; a row written before the split keeps its whole line as the answer. The model's view is unchanged — every request path and the fold read message rows only. The founder corrected it twice: "ANSWER" plus an arrow read as one voice, and a group heading "looked like shouting"; the final form names both sides per line. Verified: unit 31/31, all render suites, installed 6/6 (three themes, full width and 350px, live and after reload), model text unchanged. **The installed checks ran on VS Code 1.142.0 from `/Applications`, not the 1.136.0 test image, which was corrupted on disk and whose re-download was 309 MB at about 100 KB/s — the host version is the test environment, not the product's.** **The Visual Studio entry ships in the Extensions menu (2026-12-08, D49gk).** For this release "Plato: Add to Chat" is parented under `IDG_VS_MM_TOOLSADDINS`; VS 2026 renders that group under Extensions, beside the other five Plato commands. Proven in a live window: shown with a selection, absent without; clicking stages `Sample.cs:3-7 (5 lines)`, the model receives the excerpt and answers; a fresh launch shows no "The Plato agent process is not running" dialog. **The editor right-click entry is closed in 0.5.25 (2026-12-09, `a659423`).** A nine-button probe proved that the code-window popup merges legacy VSCT groups but not the menu root: buttons under `IDG_VS_CODEWIN_TEXTEDIT` (0x01C0) and `IDG_VS_CODEWIN_LANGUAGE` (0x02D0), and placements into TEXTEDIT and ADVANCED (0x02D1), all appear, while `IDM_VS_CTXT_CODEWIN` (0x040D) and `IDG_VS_CODEWIN_REFACTORING` (0x02B5) never merge. The button is now parented to `IDG_VS_CODEWIN_TEXTEDIT` at priority 0x0900, after Cut, Copy and Paste. A second defect explained the first-use silence: a DefaultInvisible command cannot appear until its package answers `QueryStatus`, and the shell does not load a package just to ask a context menu, so on a fresh start every Plato menu entry was missing, the 0.5.24 Extensions entry included; the package now loads in the background for `NoSolution` and `SolutionExists`, still with no window, WebView2 environment or sidecar until the pane opens. `SelectionSource` now reads the active code window (`GetActiveView(0)`), because a context menu does not owe the editor focus; on a focused desktop that change alone would not have hidden the item. The earlier investigation stood as recorded: three parents tried with a full rebuild each — `IDM_VS_CTXT_CODEWIN`, `IDM_VS_CTXT_EDITOR_ALL`, `IDG_VS_CTXT_EDITOR_ALL` under `guidSHLMainMenu`; the installed `Menus.ctmenu` was byte-identical to a fresh `VSCT.exe` compile each time, so the table is not the cause; the item never appears in the popup and `BeforeQueryStatus` never runs (no `menu.log` line), while the same button in the Extensions group works; UIA names the popup "Code Window" (class `ContextMenu`) but none of the tried IDs maps to it; the next probe is `devenv /log` with the popup open, else an instrumented `IVsUIShell.ShowContextMenu` probe logging the GUID/ID; and the risk is that VS 2026's editor popup does not merge legacy VSCT parents, in which case it needs the new editor command model and the Extensions entry is the right shipped home meanwhile.

**Images are normalised, kept and replayed (2026-12-01, `297a5bae` and the round, D49ga; CLI `0.5.14`, VS Code `0.31.16`, Visual Studio `0.5.16`).** Every image Plato sends is normalised first. A file that needs no transform — no resize and no EXIF rotation — is not re-encoded: its metadata is removed at the container level and its compressed data copied, so a clean file is byte-identical (a real 1920×1080 screenshot went 363,729 → 363,135 bytes, where re-encoding produced 596,259, 64% larger); every pass-through is still decoded once to validate the stream, and a corrupt PNG or WebP is refused with a sentence instead of failing the provider turn. Only a resize, an EXIF rotation or a WebP carrying EXIF/XMP re-encodes — JPEG at quality 82, WebP at 80, PNG as PNG, and a resized opaque PNG as RGB when that is at least 2% smaller — and a GIF keeps every frame, its timing and its loop block byte-for-byte, losing only its comment and XMP block, and is never resized. The long edge is capped at 2,000 px and never enlarged; one source image may be 20 MB (it was 3 MB), and a message's 10 MB is now counted on the normalised bytes, with 20 files unchanged. A source over 25 megapixels is refused from its header, before any decode, with a sentence that says how to scale it; HEIC is refused with its own sentence, decided from the bytes. The normalised bytes are stored under `<plato home>/attachments/<project-key>/` (0600 files, 0700 folder) and every replay reads that copy, so a moved or deleted source no longer loses the image and a pasted screenshot no longer dies on the old seven-day pasted sweep; the store is swept whole after 90 days, once per terminal process and at editor activation. The token estimate follows the provider's 28-pixel formula, capped at 4,800, and `read_image` reports the size it actually sent. The six codecs are vendored under `packages/core/vendor/image-codecs/` behind the `#image-codecs/*` alias, with provenance, hashes and notices, and no dependency or lockfile change; the seven wasm files ship beside each bundle, and each host names their folder at start. **Extended on 2026-12-02 (`008fbd59` for D49gb, and `3b20d3b5` and `69a9fa8c` for D49gc, with field `df5a467b`, VS Code `fcb7fb9a`, Visual Studio `4928db26` and docs `b96be7dd`; CLI `0.5.16`, VS Code `0.31.18`, Visual Studio `0.5.18`):** a PNG `eXIf` or WebP `EXIF` orientation of 2–8 is applied before the resize, so the long edge is measured on the upright picture and a rotated PNG is encoded as lossless PNG while a rotated WebP re-encodes at 80; a JPEG whose marker stream has no end marker is refused on its source bytes with "this JPEG is incomplete; the file is cut off — download or copy it again", and bytes after EOI are accepted; a GIF loses its comment and XMP blocks, keeping the rest of its bytes; and a Word, Excel, PowerPoint or OpenDocument file — or any ZIP — is refused from its container signature, before any text decode, in `read_file` and every attach path, with the sentence that names the conversion (Word and PowerPoint to PDF, Excel to CSV, a ZIP to unpacking or PDF). Core 1,211 passed and 1 skipped (it was 1,196); field case 51's first two parts passed on the packaged 0.31.17 (stored copy 100x200, preview 658 B, the cut-off JPEG's refusal drawn at attach with no run started); its Office part correctly failed on that older package — it accepted the .docx as a 10 B text chip — then passed on 0.31.18: the Word sentence is drawn at attach, with no chip and no run (run `2026-12-02T11-21-24-113Z-mx61cfoy06z0`; screenshot inspected). **State: published (2026-12-02, `b96be7dd`), read back from the public side.** npm serves CLI `0.5.16` as `latest` (shasum `f74741b5…`, integrity `sha512-vma20d…==`; tarball 931,894 bytes, SHA-256 `62e4f5f5…1ed2`); GitHub carries `cli-v0.5.16` (11:36:17Z), `vscode-v0.31.18` (11:36:49Z) and `vs-v0.5.18` (11:37:30Z) at `b96be7dd`, each asset re-downloaded and matched (931,894 / 754,933 / 33,979,795 bytes), with `cli-v0.5.14`, `vscode-v0.31.16` and `vs-v0.5.16` marked superseded; Open VSX serves `0.31.18` (published 2026-12-02T11:34:29Z). **The two Marketplaces are the founder's uploads and are outstanding:** the Visual Studio upload is in progress and the VS Code upload is pending, so neither is live yet; the files are `plato-0.31.18.vsix`, 754,933 bytes, SHA-256 `be856a4b…a27c`, and `Plato.Vs.0.5.18.vsix`, 33,979,795 bytes, SHA-256 `2c9eed87…ebd6`, the same bytes as the GitHub assets. **The commits of the 2026-12-01 round** are core `297a5bae`, CLI `ef30336c`, VS Code `765e0eef`, Visual Studio `585e66b9`, field `50a81068` and docs `79c40a88`. **Verified by Bossman on 2026-12-01:** core 56 files, 1,169 passed, 1 skipped; CLI 37 files, 459 passed; VS Code 12 test files all pass; Visual Studio 25 files all PASS, exit 0; and field case 50 PASS on the final 0.31.16 VSIX — the hover preview names the normalised 14 KB live and again after a History resume, and both requests carried 14,832 bytes. **State: published (2026-12-01, `8afc0ba4`), read back from the public side.** npm serves CLI `0.5.14` as `latest` (shasum `c3cde676…`, integrity `sha512-oUNzI6…Tw==`; tarball 930,412 bytes, SHA-256 `d686b251…228a`); GitHub carries `cli-v0.5.14` (17:54:26Z), `vscode-v0.31.16` (17:54:35Z) and `vs-v0.5.16` (17:54:54Z) at `8afc0ba4`, each asset re-downloaded and matched, with the previous three marked superseded; and Open VSX serves `0.31.16` (published 2026-12-01T17:55:17Z). **The two Marketplaces carry the release as of 2026-12-02:** the VS Code Marketplace serves `0.31.16` (listing last updated 2026-12-02T10:12:26Z) and the Visual Studio Marketplace serves `plato-vs` `0.5.16` (10:06:50Z), from the same bytes as the GitHub assets (`plato-0.31.16.vsix`, 753,196 bytes, SHA-256 `8bdf3ec1…f005`; `Plato.Vs.0.5.16.vsix`, 33,977,437 bytes, SHA-256 `b56596c3…0305`), so all five public surfaces carry the round. **Open:** ACP images remain their own ticket, so an image attached in an ACP session is not replayed; a structurally complete JPEG whose entropy-coded data is damaged is still sent unchanged, because libjpeg conceals that damage and no decode can refuse it (a file with no end marker is now refused); and a 16-bit PNG loses precision only when it is re-encoded; Office extraction and a model-run converter are deferred to later R&D by the founder, so the person does the conversion. **Next steps:** the founder's two Marketplace uploads; nothing else waits.

**Session messages are named, receipted and answerable (2026-12-01, `9409dbd3`, D49fz).** The founder reported that in a Visual Studio demo one window's agent said it had messaged the other and the other never showed it; the fault was the name, because every window's first chat published "Plato 2". A published name now names one session: the plain title when it is free, otherwise `<title> (<first four of id>)`, recomputed on every write and capped at 60 characters. `list_sessions` prints each peer's folder. A sent message leaves a row in the sender's conversation — `To <title>` with the folder when it differs, then the outcome in words: `delivered`, `queued — it is busy`, or `Not delivered — <sentence>`; a reply draws `Reply to …`; the session id stays off the face (it sits on the editors' tooltip and in the stored row) and the row survives a reload. The receiving session's header now says the sender waits for one short answer and names `send_to_session`, and the terminal can rename its conversation with `/title`. **State: published (2026-12-01, `24970348`).** Users receive VS Code `0.31.15`, Visual Studio `0.5.15` and CLI `0.5.13` from GitHub, npm and Open VSX; **the two Marketplaces now serve this release, read from the gallery APIs on 2026-12-01:** the VS Code Marketplace carries `0.31.15` (listing last updated 2026-12-01T15:52:47.437Z) and the Visual Studio Marketplace carries `0.5.15` (2026-12-01T15:48:23.323Z). **Proven on Windows 11 with the real model and two real Plato tool windows:** both directions pass, each window draws its rows, and the registry ends with two distinct sessions. **Proven in the terminal on this Mac with the founder's real model and two real sessions:** both directions of the exchange pass, `/title` survives a resume, and the two refusal sentences read as written. **Proven in a real VS Code window (field case 49):** two tabs renamed to `Relay A` and `Relay B` exchange a message and a reply, a send to a missing name draws its refusal, and the case is red on 0.31.12 and green on the packaged 0.31.15. **Next steps:** none; all five public surfaces carry this release.

**Each philosopher has its own intervention budget (2026-12-01, `e814fb61`, D49fy).** The run-wide cap of five interventions shared across the team is gone. Each philosopher is bounded only by its own `maxInterventions`, counted per run: a philosopher that reaches its number stops, and the others keep watching. A new message starts a fresh budget, and a pause and a resume do not reset it. The default is five, from one home in core (`DEFAULT_MAX_INTERVENTIONS`). A per-philosopher setting above five now takes effect, so the ceiling for a run is the sum of the philosophers' own budgets rather than five. **State: published (2026-12-01, `24970348`).** Users receive VS Code `0.31.15`, Visual Studio `0.5.15` and CLI `0.5.13` from GitHub, npm and Open VSX; **the two Marketplaces now serve this release, read from the gallery APIs on 2026-12-01:** the VS Code Marketplace carries `0.31.15` (listing last updated 2026-12-01T15:52:47.437Z) and the Visual Studio Marketplace carries `0.5.15` (2026-12-01T15:48:23.323Z). The round's commits are core `8ad38189`, CLI `d491666e`, VS Code `5d74bba4` and Visual Studio `e814fb61`. **Next steps:** none; all five public surfaces carry this release.

**Attachment-limits round — published with the History and attachments rounds (2026-12-01, `4d77e604`, D49fx; VS Code `0.31.12`, Visual Studio `0.5.12`, CLI `0.5.8`).** A message now has a stated capacity: 10 MB of attachment bytes and 20 files, with an 8 MB limit for a PDF and 1 MB for a text file, of which 400,000 characters are sent per message. The composer shows only the total ("4.2 of 10 MB", in real units below 1 MB), and a hover or focus opens the rules — images up to 3 MB, text files up to 1 MB, PDFs up to 8 MB, 10 MB in total — while at 80% or more the text becomes "<n> left this message" and at the cap it reads "This message is full."; nothing shows with no attachment and there is no (i) icon, and every chip shows its real size; the terminal prints no limits list and adds one quiet line, "This message: 8.1 of 10 MB.", at 80%. A refusal is a sentence that names the file, its size, the limit and the way forward. PDFs are now attachments: accepted from every door, recognised by their `%PDF-` header, sent as native document blocks (a base64 source on the Anthropic wire, a file part on the OpenAI-compatible wire), stored as a pointer with a digest, and replayed newest-one with a name-and-size preview. Image replay rises to five, and one PDF replays. A model that cannot read PDFs says so in the sentence "This model cannot read PDFs. Remove the PDF or switch models." All numbers live once in core; the VS Code host and the CLI read them. **This supersedes the three-image replay and the earlier size caps in the attachments paragraph below.** The five commits are core `77e53e16`, VS Code `97442847` (0.31.12), CLI `16a0377d` (0.5.8), Visual Studio `0cd655d7` (0.5.12) and field `ef0a80f4` (cases 46–48). **State: published on the automated surfaces at `4d77e604`.** npm serves CLI `0.5.8` as `latest` (shasum `020a08cf…d29d`; tarball 358,967 bytes, SHA-256 `e3a1a3ef…a8f1b6`); GitHub carries `cli-v0.5.8`, `vscode-v0.31.12` and `vs-v0.5.12`, each asset re-downloaded and identical, with `cli-v0.5.6`, `vscode-v0.31.9` and `vs-v0.5.9` marked superseded (VS Code 182,389 bytes, SHA-256 `c8f9e7d2…ad3caf`; Visual Studio 33,370,119 bytes, SHA-256 `552bc7e3…9a7d7a`); Open VSX serves `0.31.12` as `latest`. **The two Marketplaces now serve this release, read back on 2026-12-01:** the VS Code Marketplace serves `0.31.12` and the Visual Studio Marketplace serves `0.5.12` (their listings last updated 2026-11-30T20:17:32Z and 2026-11-30T20:16:18Z), both from the gallery APIs. **Verified by Bossman:** core 1,124 passed and 1 skipped in 55 files (one flaky run out of five in `background.test.ts > ShellManager`, unrelated and untouched); the VS Code package suite 9 of 9 files; the Visual Studio shared-host suite 23 of 23 (exit code captured directly); render 1132 checks, all pass; CLI 434 in 36 files; and field cases 46–48 green under his own run — exit 0, five runs PASS, 51 s. **Open:** resize-before-send is the next attachment round and the cure for a refused 4K screenshot, and the replay count is revisited after it; the flat 1,600-token image estimate undercounts a 4K image by up to three times; ACP images remain a separate ticket, not built. **Next steps:** nothing waits; all five public surfaces carry this release.

**Attachments round — published at `4d77e604` (2026-12-01; committed 2026-11-30, `fc045426`, D49fw).** A file attached to one message now stays with the conversation. On every later request the host replays a text file's exact body and the newest three images as bytes, each image checked against a stored SHA-256; an older image stays in its turn as a placeholder, and a file that is gone or changed becomes an honest note in that turn. The stored conversation keeps an image's path, name, size, mime and digest and a text file's body — never bytes — so no base64 enters the stored chat, the transcript or a run record. In the bubble, a quiet marker (icon and count) shows on send and after a restore, and a hover previews the name, the size, a served thumbnail or the first lines of the stored body; the page's CSP adds `data:` and never `file:`, and a file outside every resource root previews only up to 512 KB. **The founder approved this as an essential capability, and not images only: attachments are part of the conversation.** The five commits are core `99c4adae`, VS Code `b49a616d` (0.31.11), CLI `e2a9d534` (0.5.7), Visual Studio `4faa143e` (0.5.11) and field `fc045426` (case 45). **State: published at `4d77e604` (2026-12-01)** with VS Code `0.31.12`, Visual Studio `0.5.12` and CLI `0.5.8`. **Verified by Bossman:** core 1,104 passed and 1 skipped in 54 files; the VS Code package suite 7 of 7 files; the Visual Studio shared-host suite 23 of 23 files; render all suites pass; CLI 411 passed in 35 files; and field case 45 in a real window — exit 0, both runs PASS, 33 s, the real `~/.plato/mcp.json` untouched. **Also fixed on the CLI path:** `/new` saved an empty conversation immediately, and every interactive message rode the next request twice. **Open, not built:** ACP image support — an image attached in an ACP session is not replayed there; it is a separate ticket. **Shown in a real Visual Studio window (2026-11-30):** `Plato.Vs.0.5.11.vsix` was built on the Windows 11 box from `611b0997` (33,364,147 bytes, SHA-256 `95713fd1…0062`), installed and read back from the extension manifest as 0.5.11 with the replay code in its sidecar; in Visual Studio 2026 on the Demo solution with the founder's DeepSeek connection, a screenshot and a text file were dropped onto the pane, the first answer described the screenshot and read `KAFKA-TIMEOUT-42` from the text file, and a follow-up sent with nothing attached answered `Allow once, Allow every edit this session, Deny` and `Retry budget: 3` — content that exists only in the two earlier attachments; the bubble carried `2 files`, the hover showed the screenshot thumbnail at 90 KB and the text file's name, size and first lines, and both the marker and the preview were still there after the pane was closed and the conversation resumed from History (evidence `vs-attach-0511-marker.png` and `vs-attach-0511-preview2.png` in `plato-artifacts/`). One observation, not a defect: the preview's position is fixed when it opens and does not follow a scroll while it stays open. **Next steps:** none; the 2026-12-01 release carried it.

**History round — published at `4d77e604` (2026-12-01; committed 2026-11-30, `cc7d58c4`, D49fv).** The per-row × in History now asks inside the row — "Delete this conversation?" or "Delete this run record?" — with a named Delete and a Cancel, and only the word Delete removes anything; Cancel, Escape or a click elsewhere puts the row back in place, at the same scroll position. A conversation is now one History item for its whole life: a resumed chat updates its stored entry on close instead of adding a second one, and History lists an open conversation once, in the list and in search. **Both repair the founder's own reports** — the old two-step only turned a 14px glyph red for six seconds and a double-click deleted with nothing said, and closing a resumed chat stacked duplicate History rows. **State: published at `4d77e604` (2026-12-01)** with VS Code `0.31.12` and Visual Studio `0.5.12`. **Verified by me (Bossman):** the VS Code package test 5 of 5 files, `tsc` clean (the two new tests fail on the old source for the right reason before the fix), the Visual Studio suite 23 of 23 files, and render 1132 checks, 0 FAIL. **Verified in a real window:** field case 44 — the permanent witness — passed in a real VS Code 1.136.0 window (`FIELD_CASES=44` exit 0, both runs PASS, 41s, against a scratch package of 0.31.10, not a release), and by eye the × asked and removed nothing, Cancel restored the row, and resume plus a second turn and close left the SAME row at 4 messages; the old focused check `verify-0286` also passed against the packaged 0.31.10. **Next steps:** none; the 2026-12-01 release carried it.

**Published (2026-11-27, D49fq–D49ft): VS Code 0.31.9 and Visual Studio 0.5.9 — GitHub `vscode-v0.31.9` and `vs-v0.5.9` at `0fac6bb0`, Open VSX 0.31.9; the two Marketplaces are the founder's uploads.** An answered request now keeps its decision on the card that asked it — a coloured mark, the sentence, and the minute — and the "You [allowed]" message is gone; old records are cleaned on replay. One rule caused two harms on the way: `0.88` in a sentence was read as a file name and drawn as a link, unreadable on the code chip in Visual Studio (1.7:1), so a bare name now needs a letter before the dot. Measured in the installed Visual Studio pane, two of its own colour keys returned the plain foreground and the link and mode colours sat at 3.2:1 and 3.4:1; the host now moves text colours to 4.5:1 against the panel, and the mode trigger takes the theme's charts palette. The founder then set the outcome scheme himself — allowed green, denied yellow, cancelled red — and asked for the word itself in colour; the heading is split only when its tail is exactly that word. The chain's chevron is one drawn 13px arrow that turns, not two text characters. **D49ft answers the founder's next look:** an answered card recorded before the outcome field existed replayed plain, so the view now reads the outcome from four exact endings of the heading, and a record already kept takes its colour on reload. The expanded tool-call glyphs, set at the row's 11px, are 13px and weight 600. **Verified:** core 1,098 passed and 1 skipped; CLI 392; the VS Code host suite 3/3; the Visual Studio host suite 23 of 23; render 36 suites, 0 FAIL. **Packages staged in `plato-artifacts/`:** `plato-0.31.9.vsix` 175,585 bytes SHA-256 `8352becc…365f53c`, installed on the Mac; `Plato.Vs.0.5.9.vsix` 33,355,670 bytes SHA-256 `d8946d76…d444c6`, built on the Windows box and installed there as 0.5.9. Dual dry run clean: the Marketplaces serve 0.31.5 and 0.5.5. **What waits:** the founder's two Marketplace uploads, which he began on 2026-11-27; GitHub and Open VS X are already published.

**Published (2026-11-27, D49fu): CLI 0.5.6 — GitHub `cli-v0.5.6` at `5759d58d` and npm `@applivity/plato@0.5.6` (latest).** The founder asked for the terminal to match the editors' answered card, so the whole round is that one change. The approval card names the situation in core's words — "Let Plato run this command?", "Let Plato write note.txt?" — instead of `Allow <tool>?`, and the plain one-line prompt, used when there is no panel, asks the same question. An answered card leaves a row of mark, sentence and one coloured word: allowed and a session grant green, denied yellow, cancelled red. **Esc records `denied`**, because the card's own footer promises it "denies and stops the run"; Ctrl+C and a host releasing a waiting card record `cancelled`, so the old "Denied and stopped — …" row no longer claims the person answered a run that ended under them. Outcome and word are stored on the row, so the view never parses a sentence to find what to colour, and `NO_COLOR` leaves the row plain. **Not part of this release:** Open VS X and the two Marketplaces, because the CLI is not an extension; the terminal's Markdown renderer, the chain chevron and the tick size; and the decimal repair, which the CLI never needed — it makes a link only from `[text](url)`. **The ACP registry pin stays at 0.5.5 by the founder's word:** this round is visual, and the pull request is not touched. **Verified:** the CLI suite 34 files / 400 tests pass, `tsc -b` exit 0, the tarball installs in a clean prefix and reports 0.5.6, and both surfaces were read back — the GitHub asset is byte-identical after download and the registry's `dist` block matches the packed shasum. **Not verified:** the real terminal TUI was not driven — the lane had no TTY — so layout rests on `renderToString` and an exact-ANSI test, and the plain-prompt path is typechecked and inspected, not tested. **Found and fixed on the way:** the release tool's npm readback raced the registry — npm answered `PUT 202 … being processed` and the tool printed a failure for a publish that had succeeded, inviting a duplicate. It now waits up to three minutes, says plainly when the upload was accepted but is not readable yet, and exits 0 in that state; Open VS X's timeout uses the same wording, and the readback reads the `dist` fields where npm 11 puts them.

**Philosopher checkpoint — a check that says why, and a note that says who spoke (2026-11-25; the patch round is open).** A Duo or Academy run now tells the user what its philosophers did and why. **The check gets 2500 output tokens** instead of 300, so a reasoning model that thinks first still answers; a check that uses its allowance before it answers says *"could not finish this check. The run continues."*, and one that returns a reply Plato cannot read says *"gave an answer Plato could not read. The run continues."* — two counts, not one, and the run summary says `unanswered` (D49eo). **Guidance carries who spoke:** a note the user types while the run is parked shows as `[guide]` (the terminal draws it as the user's own row) and reaches the worker as `[user guidance]`, which the prompt says outranks the task as first given; a philosopher's note stays `[observer guidance]`, as advice (D49ep). **A pause says why:** the check writes one plain sentence with a pause or a cancel, and it rides on the notice — `[Aristotle] paused the run — <sentence>.` — collapsed to one line and cut at 240 characters in the shared parser, so all three hosts agree; the parked line reads *"Plato paused at a safe point. Resume to continue, or type a note first."* (D49er). **A run with no control that can release a pause stops instead of hanging:** `plato -p` and `plato --plain` end at the next safe point with a sentence on how to continue, in place of an exit 13 with no answer (D49eq). **The pause line waits for the park (D49es):** the philosopher's answer only asks, and the line is spoken when the loop reaches a safe point — `f8a448bd` in the terminal, `b71a089a` in the VS Code host that Visual Studio bundles — so the screen no longer reads "paused" while a step is still running, and a run that ends before it parks never speaks the line. **A pause that runs out of run says so once:** the closing line had been drawn twice and now goes through the bus alone. Both halves were proved red, then green — 2004 ms before the park, and drawn twice. **The demo video is re-taken and the founder approved it:** the cut is 1920×1046, with the editor's status bar cropped because it showed another extension's name, and the new take shows why the run stopped and what to do next — the pause screen the old take could not read.

**ACP checkpoint — Plato can be an agent in an editor, and CLI 0.5.2 carries it (2026-11-24).** `plato --acp` speaks **Agent Client Protocol v1** over standard input and output, so an editor can start the CLI as an agent and show the conversation in its own panel (D49ej). Four methods are answered — `initialize`, `session/new`, `session/prompt`, `session/cancel` — with standard output reserved for the protocol and one process per conversation. **The sign-in method is the terminal one, and it is advertised unconditionally** (D49ek): the registry's checker announces the older capability spelling, and its `--login` argument is **appended**, so the client runs `plato --acp --login`. **The proof is a real editor, not a claim:** Zed 1.29.3 listed "Plato (local build)", opened a session and rendered a streamed reply, recorded byte for byte by a wrapper around the process. The independent harness (`scripts/acp/run.mjs`) passes **12 of 12** cases and detects **10 of 10** deliberately broken agents, against the branch build and against the tarball installed into a clean prefix; `packages/cli` is **378 tests in 32 files**. **Not built, recorded:** `session/load`, `list`, `resume`, `delete`, `close`, modes and config options are phase 2. **CLI 0.5.2 is live on npm (`latest`) and GitHub (`cli-v0.5.2`, target `e88aba2c`), and the registry entry pins it:** pull request **`agentclientprotocol/registry#803`** is open and mergeable — fork `0xukhan/registry`, branch `add-plato`, commit `29c3a37`, two files (`plato/agent.json`, `plato/icon.svg`), validated by the registry's own build script before the push. **Open VSX serves the VS Code extension too:** namespace `applivity` exists and `applivity.plato` **0.31.2** was uploaded from the byte-identical VSIX (170,759 bytes, `22831a3c…`); a new version stays **inactive until its scanners finish**, so the public API answers 404 meanwhile and republishing is never the repair. **Ownership is claimed, not granted:** `create-namespace` makes a contributor, and the claim is **`EclipseFdn/open-vsx.org#16214`** from the 2011 account `mazharqayyum`, because the age rule applies to the GitHub ID that asks; after approval that account adds `0xukhan` as Owner (D49el). **Waiting:** the registry pull request, the Open VSX scanners, and the claim. **Update 2026-11-27:** Open VSX is live at **0.31.9** and the namespace claim closed complete on 2026-11-24. The registry entry now pins **`@applivity/plato@0.5.5`** (commit `9fd33ae`) and carries one factual comment (issuecomment-7225231027); the pull request answers OPEN and MERGEABLE with no review and no CI checks, while the registry merged #804 on 2026-11-26 — the wait is review, not dormancy.

**Solo checkpoint — an editor gets one worker, and CLI 0.5.3 carries it (2026-11-24).** ACP had no update type for a philosopher and no pause control, so a Duo or Academy setting inside an editor started observers whose words, pause and cancel could reach the user only as a stderr line. **The adapter now passes `team: 'solo'` whatever the configuration says** (D49em), and a test proves a Duo config cannot start observers there. **The copy says where the other two arrangements live:** the `--help` line under `--acp`, one standing line on the terminal's welcome screen, the npm description, and the packaged README. Nothing outside `--acp` changed — the terminal, `plato -p`, and both extensions behave as before, and the mode is a separate entry point that nothing else loads. **CLI 0.5.3 is live on npm (`latest`) and GitHub (`cli-v0.5.3`)**, with the tarball byte-identical on both sides. **Verified:** 379 CLI tests in 32 files; the ACP harness passed 12 of 12 and detected 10 of 10 broken agents, against the build and against the tarball installed into a clean prefix; the field suite passed 39 cases later the same day.

**Windows release checkpoint — all three variants ship one interaction model (2026-11-19).** **Visual Studio 0.5.2 and VS Code 0.31.2 are published.** The Marketplace APIs serve them: `applivity.plato` lists **0.31.2** newest (`2026-11-19T10:48:10Z`), then 0.30.0; `applivity.plato-vs` lists **0.5.2** newest (`2026-11-19T10:45:00Z`), then 0.4.0. GitHub **`vscode-v0.31.2`** and **`vs-v0.5.2`** target **`f7852b2a`**; both assets were re-downloaded and hashed identical to the built files — `plato-0.31.2.vsix` **170,759 bytes, `22831a3c…`**, and `Plato.Vs.0.5.2.vsix` **33,342,240 bytes, `bd128e9c…`** — and **`vscode-v0.30.0` / `vs-v0.4.0` carry superseded banners** pointing to these versions. **The pause round closes in all three:** CLI **0.5.0**, VS Code **0.31.2** and Visual Studio **0.5.2** all carry typing-to-steer, parking at a step boundary, Enter that never resumes, `/continue` in the terminal, Resume / Pause / Stop buttons in the windows, the run-time command whitelist and Alt+Enter — all seven pause commits are ancestors of all three release tags. **The four-build history, so the numbers do not look arbitrary:** **0.31.0 / 0.5.0** were held for the two context faults, **0.31.1 / 0.5.1** were held when the first-window check proved unreliable, and **0.31.2 / 0.5.2** shipped. **The idle-hint wording, the last open item, is settled by what shipped:** `pausing — enter steers · /continue resumes · esc esc stops`, then `paused — enter steers · /continue resumes · esc esc stops`. **Remaining on the product list:** the `! shell` hint only where a shell shortcut exists; the fresh window's `?` / `--` for up to ten seconds, which is a product note and not a defect; and the founder's proposal to give sessions publishing access — `NEEDS-FOUNDER.md` item 6, which needs three scoped tokens (npm granular for `@applivity`, GitHub fine-grained `contents: write` on `Applivity/plato`, and a Marketplace PAT on the `applivity` publisher).

**Evening checkpoint — CLI 0.5.0 is released, and the windows were held on purpose (2026-11-18).** **CLI 0.5.0** is on npm (`latest`, `shasum` `a2dd6de8…`, integrity matching the tarball) and on GitHub (`cli-v0.5.0`, target `96366ab2`, asset **349,823 bytes**, SHA-256 `2f25d286…bc19`, re-hashed after download). **`cli-v0.4.0` is superseded and its note corrected** — the backwards "far too late" sentence is gone; **the "Superseded by v0.5.0" line is back** after `github-releases.sh` was re-run; editing a body replaces it, so the banner must follow any note correction. `main` is pushed at **`16926cc8`**. **The two windows were held that evening and released the next day — see the release checkpoint above.** A fresh Visual Studio window showed two faults with one cause: the providers page said "context unknown" for models whose endpoint publishes **1,048,576**, and the CONTEXT popover read `--` for `max` before any conversation. **A window belongs to the model, not the conversation** (D49eg): Settings and the chat refresh a windowless stored list, and the host posts an idle context with the model's window and zero totals. **The screenshot was of the old build, and the log says so:** the sidecar logged `sidecar started for … (0.5.0)` and exited at 09:15:38; 0.5.1 was installed at 09:17:23. **The third fault, and the build that fixes it:** the first window after install checked only two times in three, silently. **The budget is now the caller's** — run start 5 seconds with no retry; Settings and chat 15 seconds with one retry — and a failed check reads **"could not check — Refresh models to retry"**, never a claim about the model (D49eh). **That is 0.31.2 / 0.5.2 from `f7852b2a` (pushed): `plato-0.31.2.vsix` 170,759 bytes, `22831a3c…`; `Plato.Vs.0.5.2.vsix` 33,342,240 bytes, `bd128e9c…`. Built and verified that evening; released on 2026-11-19 — see the release checkpoint above.** Four builds were made this evening and only two ship: **0.31.0 / 0.5.0** held for the two context faults, **0.31.1 / 0.5.1** held when the first-window check proved unreliable, **0.31.2 / 0.5.2** the shipping pair. **The failure path was proven on the Windows 11 machine where 0.5.1 failed:** the first window filled itself to "1M context" unaided, and a refusing endpoint produced "could not check" in both provider rows. **Product note, not a defect:** a fresh window shows `?` / `--` for up to about ten seconds while the check runs, because of the retry. **A second real-model pause passed on `DatingApp` with DeepSeek:** paused mid-work, steered, resumed; the model named `IdentityServicesExtension.cs` and `AddIdentityServices`, flagged a missing `[Authorize]`, and wrote nothing across **30 tool calls** (10 turns, 138.5k in / 7.9k out). The earlier run that day is in PROGRESS (22 tool calls, 7 turns).

**Pause round checkpoint — built and verified 2026-11-18, released 2026-11-19.** The desktop windows have had pause since M2 (2026-08-24); the terminal was the gap, and it is closed in code. **Typing during a run steers it** in all three variants, and deferring is explicit through `/queue` (D49dz). **Enter never resumes** — it sends, and a parked run stays parked; the terminal resumes with `/continue`, the windows with the Resume button (D49ea, D49eb). **The windows have no run-Esc:** the buttons pause and stop, and Esc keeps only its interface meanings; it was added in `4925f4e8` and removed in `640d3dd2`, and both commits stay in the history (D49ec). The run-stop control is **Stop**, tooltips "Pause after the current step. Nothing is lost." and "Stop the task. The conversation stays.", and a parked run says the pause does not survive closing the window (D49ed). **A command typed during a run acts at once only from a whitelist** — `/help`, `/queue`, `/sessions`, `/compact`, and a paused `/continue` — and everything else answers "Finish or stop the run first." rather than queueing, because `/undo` would otherwise restore files under a live run (D49ee). **Alt+Enter** is a new line in the terminal and is advertised; Shift+Enter is accepted where the terminal reports it and never advertised; the GUI keeps Shift+Enter (D49ef). **Corrections:** `/queue` existed in the desktop and not the terminal; desktop pause dates to August and the terminal was the gap; and **a GUI card never dismissed on Esc — cards have only ever answered by their buttons.** **The one open item, the idle-hint wording, was settled by the release:** `pausing — enter steers · /continue resumes · esc esc stops`, then `paused — enter steers · /continue resumes · esc esc stops`. Evidence: **1,087 core / 1 skipped, 369 CLI, 18 terminal drivers at 355 checks with no failures, 32 render suites, and the desktop window check 7/7 twice on `plato-0.31.0.vsix` (170,314 bytes, `71a65b01…0e6b`)**. **Released 2026-11-19 in all three variants — CLI 0.5.0, VS Code 0.31.2 and Visual Studio 0.5.2.**

**Desktop window release checkpoint — published, except the VS Code listing (2026-11-18).** `main` is pushed at **`4d4a76a9`** and `ce1f4a3f` is on the remote. GitHub releases **`vscode-v0.30.0`** and **`vs-v0.4.0`** both target `ce1f4a3f`; their assets are `plato-0.30.0.vsix` (**169,933 bytes**, `574f100d…c9adc`) and `Plato.Vs.0.4.0.vsix` (**33,339,773 bytes**, `6ee45c55…537b3b`), and the GitHub digests match the built files. `vs-v0.4.0` is Latest; `vscode-v0.29.0` and `vs-v0.3.0` are marked superseded; `cli-v0.4.0` is not. **Visual Studio Marketplace serves 0.4.0. VS Code Marketplace does not serve 0.30.0** — it still lists 0.29.0 as newest — so **that listing was outstanding at the time; the gallery listed 0.30.0 at `2026-11-18T11:50:50Z`, and 0.31.2 superseded it on 2026-11-19.** **Live correction done (2026-11-18):** the published `cli-v0.4.0` note now says "summarised long before it needed to be" and carries "Superseded by v0.5.0". The banner had vanished because `gh release edit --notes-file` replaces the body wholesale — the note correction rewrote the body from the local file, which has no banner — and re-running `github-releases.sh` re-added it. **An edited body replaces the previous one, so a superseded banner must be re-applied after any note correction. An existing release can be edited; only creating a release and publishing to npm are blocked.** **Both items are closed (2026-11-19):** the terminal's pause shipped in CLI 0.5.0, and the GUIs say Stop (D49dv).

**Desktop window checkpoint — the advertised window reaches the first run (2026-11-18; commit `ce1f4a3f`, local, not pushed).** Core reads `context_window`, so DeepSeek's **1,048,576** is no longer replaced by 131,072. The CLI carried it in 0.4.0; the desktop hosts carry it now, through three fixes in `packages/vscode/src/extension.ts` that Visual Studio bundles unchanged: **a stored model list is fresh only within 24 hours AND when every entry carries a window** — the CLI's own rule, not a new marker (D49dw); **`pooledAt` is now read**, so the 24-hour expiry it was written for finally applies (D49dx); and **the run re-reads its connection after the refresh**, so the run that fetches the window uses it (D49dy). **VS Code 0.30.0** (`plato-0.30.0.vsix`, 169,933 bytes, `574f100d…c9adc`) and **Visual Studio 0.4.0** (`Plato.Vs.0.4.0.vsix`, 33,339,773 bytes, `6ee45c55…537b3b`) are **built and proved in real windows and now published, except the VS Code listing** — see the release checkpoint below. **The proof:** from the state the previous version leaves behind, the **first** run read **1M**, the picker and Settings read "1M context", and the conversation did not summarise on the 1M model while it did on one that publishes nothing; with the fixes removed the check fails on exactly that assertion. **Both items are closed (2026-11-19):** the terminal's pause shipped in CLI 0.5.0, and the GUIs say Stop (D49dv).

**CLI setup and status checkpoint — one screen, honest windows, a dense line (2026-11-16/17).** The founder hit a wall configuring DeepSeek, and the fix is a redesign rather than a patch. **Setup — the first run, `plato auth login` and `/model add` — is now one screen of the same interface:** a provider list that arrows move and typing filters, a key field with the characters masked, and the model list fetched from the endpoint. **The key is checked before anything is saved:** a rejected key says "The key was rejected." and offers Replace/Edit with nothing written, a network failure offers "Continue anyway" with the reason, success shows `✓ key accepted · N models`, and "The endpoint did not list any models." is used only when the list really was empty. Esc anywhere says "Setup cancelled; nothing changed." A line-by-line wizard suspended inside the live screen was tried and rejected — the screen kept drawing over it (nine frames in 2.5 s) and the founder saw questions arrive after he had moved on (D49dp); the suspend helper is kept only for a real external program (Ctrl+G) and unmounts first. **Core now reads `context_window` from a provider's model list**, so DeepSeek's 1,048,576 is no longer replaced by 131k in any host, and setup asks for the number when the endpoint omits it; **a fallback is drawn `~131k` and a known number `1M`** (D49dr). `/model `, `/mode `, `/team ` and `/gitignore ` list their words with one line each from the same table `/help` prints (D49dt). The status line is one row — `mode: edit · team: solo · model · 16k/1M ░░░░░░░░ 2% · ↑5.6k ↓47 · 117 t/s · 12s` — dropping team, duration, rate, tokens, model in that order, never the mode or the share; the conversation title sits at the header's right edge, truncated once and stable (D49ds). The CLI emits `approval-card` with `shown`, `session-memory` or `session-approval`, so a record can count the cards a person actually saw (D49du). **The word for the action is stop — finish the current step, then end and keep everything; the GUIs now say Stop, and pause is built: it stops at a step boundary, keeps everything, and continues with Enter or `/continue` (D49dv, D49dz–D49ef).** **The run hint line is shipped (`d0bd8323`): during a run the idle hint becomes `enter queues · esc stops · ctrl+c stops`, and an open card keeps the idle hint. Pause was the only item still unshipped; it shipped on 2026-11-19 in CLI 0.5.0 and the two windows.** Suites: **1077 core passed / 1 skipped**; no CLI count is claimed while Round 2 work sits in the tree.

**Round 1 — the terminal's six repairs (2026-11-13).** (1) A pasted block is draft text, shown at the cursor, and sent only on Enter. (2) The answer is drawn by its final renderer while it streams. (3) The run line shows the elapsed time and the running tool; a stop is acknowledged at once and the part of the answer that arrived is kept. (4) A line typed during a run is queued and runs next. (5) The approval card carries a hint, Esc denies and stops, and each decision leaves a row. (6) The status line shows the context share and says when a summary is due. Commits: `88393ca9`, `233323b9`/`1887c1a4`, `eec74608`, `34f3f056`, `8fdb84c3`/`f1dcd578`, `f5c9576a`.

**Client-run repair checkpoint — the fold measures the window, and the cap keeps the conversation (2026-11-12).** A real client run (Windows 10, chat "Circuit Lock Visibility for Homeowners") exposed two silent losses. **The memory fold counted rows, not pairs:** a **1,000,000-token** window (prompt peak 203,228 tokens, 20%) was folded and told so, at 26 rows keeping 12. The fold now measures the history it would send — **summary plus tail** — against **`shouldAutoCompact`**, the same function, threshold and window the run uses; it keeps **`FOLD_KEEP_FRACTION` (0.25) of the window minus the summary** verbatim, always including the newest exchange, and **no count appears anywhere** (D44d amended). **The 400-row display cap counted tool records as conversation:** the same chat lost its opening question and answer while keeping **265 tool records**. `planTrim` now drops **tool rows first, then other notes, and only then message rows**, and the trim note says **which kind** went (D49aa amended). The request cap is threshold × window in tokens, and when it bites the request and the user are both told. **Suites: 1050 core / 1 skipped, 223 CLI, 22 host, 32 render.**

**Claude Code parity checkpoint — path links, outside reads, idle compaction, and a view that hides only itself (2026-11-12).** Four changes the founder asked for after comparing Plato with Claude Code. **A local path in a reply is a control, not prose:** rendered as a span with `data-path`, **never an href**, so the chat cannot navigate away; a click asks the host to open the file. **An image inside the workspace is a thumbnail** (160 px tall, at most 280 px wide) served as a **webview resource URI** — no bytes on the message channel and none in the log — and opens full size. **Paste and drop attach files**, every route through `attachFiles`; pasted bytes land under **`~/.plato/pasted`** and are swept after seven days; refusals name the cause and the platform code (D49dj). **A read outside the project is the user's call:** the loop asks per call, yes approves those paths **for that call only**, **writes are never offered**, the secret list still applies, and a host without the hook behaves as before (D49dk). **Idle compaction** exists behind **`plato.compaction.idle`, off by default**, at 60 minutes and 200,000 tokens, re-checked at fire and cancelled by activity (D49dl). **`plato.chat.hideBeforeSummary`, on by default**, hides the rows above the newest summary **in the view only**, with a divider that says they are still in the transcript and offers to show them; **a warning is never hidden** (D49dm). **After a summary the request restates the work** — up to five recently read or edited files by current content (5,000-token budget), plus the branch and `git status`, always on, secret files named and never quoted (D49dn). **`/compact <what to keep>`** carries a focus instruction to the summariser (D49do). **The comparison research, recorded as the reason:** Claude Code triggers on a token window (~967K on a 1M model), keeps the summary plus preserved messages, re-injects instructions, memory, skills and recent files, hides earlier turns in the view after a compact, and keeps the full JSONL. **What remains from this round:** the Visual Studio host has **no `vscode.open` command and no outside-read hook**, so a clicked path and an outside read do nothing there; and **no version numbers are set**, so this round has no release note yet.

**Release and website checkpoint — three GitHub releases, and a versionless site (2026-11-12).** `main` is pushed at **`7d615d85`**, nine commits after `d2723b86`. Three GitHub releases were created on 2026-11-12 and verified from the public side: **vscode-v0.28.6** ("Plato for VS Code 0.28.6", `plato-0.28.6.vsix`, 160,735 bytes, `3a6653bf…2998`), **vs-v0.2.2** ("Plato for Visual Studio 0.2.2", `Plato.Vs.0.2.2.vsix`, 33,323,148 bytes, `71b63302…d05a`) and **cli-v0.2.4** ("Plato CLI 0.2.4", `applivity-plato-0.2.4.tgz`, 325,514 bytes, `c9a95502…8bc14`). Each release's GitHub-computed SHA-256 matches the built file. **All three stores are live and verified from the public side:** **npm serves CLI 0.2.4** (`latest`, published `2026-11-12T10:23:15Z`), the **VS Code Marketplace serves 0.28.6** (`lastUpdated` `2026-11-12T10:27:51Z`) and the **Visual Studio Marketplace serves 0.2.2** (`lastUpdated` `2026-11-12T10:32:09Z`). Each anonymous store download is **byte-identical** to the artifact and to the GitHub asset (`c9a95502…`, `3a6653bf…`, `71b63302…`). **The store timestamps precede the GitHub release creations**, so the stores went first. **The four older releases now open with a superseded banner** — "**Superseded.** This build never reached a store. The version to install is …" — `vscode-v0.28.4` and `vscode-v0.28.5` point to 0.28.6, `vs-v0.2.1` to 0.2.2, and `cli-v0.2.3` to 0.2.4. **The website no longer names a version.** The builder removed the numbers on 2026-11-11 at 16:00 UTC, before our block was sent. Checked on the live page on 2026-11-12: **zero `softwareVersion`**, the JSON-LD parses with **five `@graph` entries** (Organization, WebSite and three `SoftwareApplication`), each product entry carries **ten keys — eight content properties plus `@type` and `@id`** — the **three install links are unchanged**, and **no version-like string is visible** in the page text. **The local mirror is in sync, not stale:** `/Users/ai/Desktop/plato-website/index.html` is byte-identical to the live page (SHA-256 `c197fd9a…6184`; the server's `Last-Modified` is `2026-11-11T16:00:58Z`). **Process note: a repeated instruction to the builder is indistinguishable from a fresh one.** It reported the duplicate instead of failing, and was right; our side must not re-send a completed block. The block is complete and must not be sent again.

**Visual Studio 0.2.2 checkpoint — the tool window gets the tabbed History, and a shared file that can record a deletion (2026-11-11).** Visual Studio **0.2.2** carries the **tabbed, searchable History**, the **fixed-header layout**, **chat deletion** and the **absence-is-not-proved prompt**. **The first 0.2.2 build was broken and was never published:** the shared-History merge restored anything a window had just deleted, so deleting a saved chat or using Delete all was a **silent no-op in every Visual Studio window**. A deletion is now a **tombstone** — an id this window had listed and no longer does — stored beside the list in the **same shared file** and pruned after **a week**; the merge drops tombstoned ids from `incoming` and `existing` alike, so a deletion sticks while a chat another window added at the same moment survives, and a peer's chat this window never saw is not removed by its Delete all (D49di). **Field-verified on Visual Studio 2022 and 2026 on the Windows 10 box:** History tabs and cross-group search pass; deleting a saved chat, Delete all and deleting the current chat all pass, are **gone from the shared file and stay gone after a window restart**, and the view ends on a fresh empty chat; the scroll fix measures correctly at **900×520**; `read_image`, scoped `grep` and the two instruction files pass. **The prompt rule is now proven behaviourally:** two real-model runs in the tool window, asked for the folder names in a share named with no server, enumerated what the machine knew and asked for the missing detail instead of concluding the share did not exist; neither found it only because that machine's DNS sends the name to an unreachable VPN address. **Three limits:** attaching a file from **outside the solution is not proven** in Visual Studio, because the native Attach dialog could not be driven; **the two-window delete is proven by a unit test over two windows and one shared file, not by a completed two-window field run**; **Visual Studio 2026 on the Windows 11 box remains untested**, because that machine has no logged-in desktop session. Package: `Plato.Vs.0.2.2.vsix`, **33,323,148 bytes, SHA-256 `71b63302…d05a`**, built from `ca88be0f` (version `981450bd`, shell tip `fd4944f0`); packed sidecar `cb7c34c8…`, `Plato.Vs.dll` `012eb970…`, manifest 0.2.2; 19 host suites pass. Its superseded first build is **33,322,626 bytes, `f117f080…d675`** — broken, never published.

**History layout and delete checkpoint — a fixed header, and delete means delete (2026-11-11).** `main` `fd4944f0` keeps History's **header fixed** — title, search, tabs and description — with **one list region below the tabs that scrolls at every window height**; the page itself cannot scroll, and a render suite fails if it can. **Every chat row now has a delete, including the current one** (D49dg, superseding D49de's non-current rule). **Deleting the current chat discards it without writing an archive**: it does not return in History, the view ends on a **fresh empty chat**, and **its run record stays**, so the record of what happened is not lost. **Delete all** on Chats behaves the same way, asks once, and ends on the fresh chat. Both deletes share Run Records' two-step confirmation. A bug found while wiring them is fixed: re-sending the History list after a delete re-opened the History page over the fresh chat, so neither delete sends it and the next open refreshes. **Verified in a real window on the exact package** (`scripts/field/verify-0286.mjs`, `9ae74381`): both tabs; an old chat found by its own word; a run record found by a word; a saved chat deleted; the current chat deleted to a fresh empty chat and absent from History; Delete all; an image attached from outside the workspace; and at a **471 CSS-px** page height the list scrolled 120 px while the header stayed at top 0. Package: `plato-0.28.6.vsix`, **160,735 bytes, SHA-256 `3a6653bf…2998`**, from `9416a7e9` (code `fd4944f0`).

**Absence-is-not-proved checkpoint (2026-11-11).** The worker prompt now says **absence is not proved** (D49dh): when a path, host or share cannot be found, the model **enumerates what the machine already knows** — existing connections and mounts, known hosts, drives and shares — looks for the target there, and **says what it checked**; "a guess that failed is not a search." The evidence is real: two runs concluded a network share did not exist, while a third given the server name found it at once; the missed step was enumerating shares on a server the machine could already reach. It ships in **CLI 0.2.4** (`applivity-plato-0.2.4.tgz`, 325,514 bytes, `c9a95502…8bc14`) and reaches the other hosts at their next releases.

**History and attachments checkpoint — a picked file may be anywhere, and History has tabs and a search (2026-11-11).** `main` `ed2b1ed5` fixes the attachment defect the founder hit: the workspace rule (D49k) was applied to a file he picked by hand, so a Desktop screenshot was refused. **The rule belongs to tool calls the model makes, and it still applies there.** A **user-picked attachment** may be anywhere on disk: the picker stores an **absolute path**, re-reads it at send, and shows the base name only — in the chip and to the model. The **secret deny-list** is checked on the absolute path, the **size cap and the MIME sniff** are unchanged, a relative `..` path is still refused, and **tool-side containment is untouched** — the existing core test that tools cannot read outside the workspace still passes (D49dd). **History now has two tabs (D49de):** **Chats** opens first and holds resumable conversations, the current one marked, with a per-row delete behind a confirmation (at first on non-current chats only; **superseded the same day — every row can be deleted, D49dg**); **Run Records** is the existing run list with open-detail, per-row delete and Delete all. **One search field sits above the tabs (D49df):** chats match their title and every message, runs match the task, the assistant text and the notices; case-insensitive substring, on Enter or a 400 ms pause; each result shows kind, title, date and an 80-character snippet with the match marked, and a click resumes the chat or opens the run. **The caps are stated in the page when one is hit:** 40 results, 3 matches per run, the newest 200 runs. **Recorded limit:** search cannot see tool arguments or tool output, because the run record does not store them. Package: `plato-0.28.5.vsix`, **160,456 bytes, SHA-256 `3fffa2ad…82c2`**, built from `298ee8ab` (code `ed2b1ed5`).

**Agent-tool checkpoint — honest tool results, merged instructions, and images (2026-11-11).** A real run on the founder's client project found five product defects, and all five are fixed on `main`. That run did real end-to-end verification on Windows 10 against a live browser and device session, found two genuine defects in the client's app and a broken test suite, and its record shows **206 turns, 216 tool calls, 29 failed, and 79 notices of which 75 were one diagnostics line**. **The tool surface now tells the truth about what it did:** `grep` takes an optional folder and searches only that folder, through the same containment and secret deny-list choke point as `read_file` and `list_dir` (D49cx); `apply_diff` and `apply_patch` report **"no change"**, write nothing and record no undo copy when the block is identical, instead of counting the write as applied — the false success had raised a "stuck on the same call" alarm three times (D49cw). **Diagnostics ask a language once per session and post one line per language per run with a count**, while the record still separates "checked and clean" from "never checked" (D49cy); this is a VS Code and Visual Studio window feature, and the CLI has no diagnostics reporting. **Project instructions merge, base to specific** — root `AGENTS.md`, `.github/AGENTS.md`, root `CLAUDE.md`, `.claude/CLAUDE.md`, each labelled, identical copies once, capped at 16,000 characters on the merged body (D49cz). **`read_image` lets the model see a PNG, JPEG, GIF or WebP**; the results protocol is text-only, so the image rides the same user turn as the tool result and never reaches the bus or the transcript (D49da). The founder proved the image on a real screenshot. **Three limits stand:** the scoped-search model behaviour was proven in one real-model run, not by a permanent test; in Visual Studio the bridge never reports language-server diagnostics, so every language goes blind after one line, which pre-dates this change and is now quieter; and Visual Studio 2026 was verified on the Windows 10 box because the Windows 11 desktop session was logged out. Evidence and reasoning: PROGRESS's 2026-11-11 rows and D49cw–D49dc.

**Field-harness checkpoint (2026-11-11).** The suite used to write a fake MCP server into the real `~/.plato/mcp.json`, and a crashed run left it in the founder's installation. The extension now honours `PLATO_HOME`, as the CLI already did; the harness runs against a **temporary home**, removes every seeded file however a case ends, sweeps stale seeds at suite start and end, and **asserts the real `~/.plato/mcp.json` is byte-identical afterwards** (D49db). The scripted suite is still 39 cases in 50 runs.

**New-chat control checkpoint (2026-11-11).** The chat header now draws the Plato mark as its own new-chat control, titled "New chat". On the **activity-bar chat one click clears the view**: the conversation is archived to History and a fresh one is ready, with no dialog. On a **chat tab it opens another tab**, exactly as the title-bar mark does. The **command and menu paths keep their confirmation**, because they can be reached without the visible control, and the **Visual Studio window keeps the clearing behaviour** because it has one surface (D49dc). The page marks a header click, and the host skips the confirmation for that path only; the command and menu paths still ask. Field case 41 checks both surfaces and finds the archived conversation in History.

**Release checkpoint — the three packages are live in their stores and have GitHub releases (2026-11-12).** VS Code **0.28.6**, `plato-0.28.6.vsix`, **160,735 bytes, SHA-256 `3a6653bf…2998`**, built from `main` `9416a7e9` (code `fd4944f0`); `extension/dist/extension.js` is `2ea81e1e…a6fd`. 0.28.5 (160,456 bytes, `3fffa2ad…82c2`, from `298ee8ab`), 0.28.4 (158,256 bytes, `bd22f255…cd6f`, from `4f1bcdb9`) and 0.28.1–0.28.3 (`a39f44ad`, `f7727521`, `beabb51b`) were local builds and were never published. Visual Studio **0.2.2**, `Plato.Vs.0.2.2.vsix`, **33,323,148 bytes, SHA-256 `71b63302…d05a`**, built on Windows 11 from `main` `ca88be0f` (version `981450bd`, shell tip `fd4944f0`); packed `sidecar/plato-host.cjs` is `cb7c34c8…`, `Plato.Vs.dll` is `012eb970…`, and the manifest Identity reads 0.2.2. **Its superseded first build is 33,322,626 bytes, `f117f080…d675` — broken and never published.** Visual Studio **0.2.1** (33,318,075 bytes, `8c7bfaf4…6261`, from `c485d645`, with its own superseded first build 33,317,540 bytes, `87d9a5c2…8345`) is superseded too. CLI **0.2.4**, `applivity-plato-0.2.4.tgz`, **325,514 bytes, SHA-256 `c9a95502…8bc14`**, built from `e39c35be` (core `5a88b2eb`); it is a **behaviour change, not a new command** — the absence-is-not-proved prompt and the version literal are the source change, with the same six files, and it answers 0.2.4 from a clean directory. Its 0.2.3 predecessor (325,271 bytes, `7aa65f1d…f714`, from `ea663f14`) is superseded. **The stores serve the new versions:** npm `0.2.4` (`latest`, `2026-11-12T10:23:15Z`), VS Code Marketplace `0.28.6` (`lastUpdated` `2026-11-12T10:27:51Z`) and Visual Studio Marketplace `0.2.2` (`lastUpdated` `2026-11-12T10:32:09Z`), each store download byte-identical to the artifact. The previous store versions (VS Code 0.26.11, Visual Studio 0.1.5, CLI 0.2.2) are superseded there. Verification: VS Code — tsc clean, core 988 passed / 1 skipped, 18/18 host suites, all 29 render suites, and the **real-window check passed on this exact package** (`scripts/field/verify-0286.mjs`); Visual Studio — **0.2.2 was installed on Visual Studio 2022 and Visual Studio 2026 on the Windows 10 box:** the History tabs and the cross-group search pass; deleting a saved chat, Delete all and deleting the current chat all pass, stay gone after a window restart and end on a fresh empty chat; the scroll fix measures correctly at 900×520; `read_image`, scoped `grep` and both instruction files pass; and two real-model runs enumerated the machine's state and asked for the server instead of calling the share absent. **19 host suites pass.** **Limits:** attaching a file from outside the solution is not proven (the native Attach dialog could not be driven); the two-window delete rests on a unit test over two windows and one shared file, not a completed two-window field run; and Visual Studio 2026 on the **Windows 11** box remains untested because that machine has no logged-in desktop session; CLI — 223/223. Evidence: `plato-artifacts/plato-vs-0.2.1-shots/`.

**Visual Studio checkpoint — the browser is created on a real surface and repairs itself (2026-11-07).** `main` `971801b9` fixes a defect that predates 0.2.0: a second Plato window on Visual Studio 2022 could be drawn and stay empty — the core answered, the sidecar ran, and nothing was painted, with no exception. The browser element is now created only when the pane is **loaded, visible and has a non-zero size**, so a window Visual Studio has not finished placing cannot initialise against a surface that is later replaced. Every two seconds the control checks that a **browser child exists under its own pane**; **two consecutive misses rebuild the element in place on the same sidecar**, and it navigates the last HTML again, so the conversation, the live session and the registry entry survive. Each repair writes one line to that window's log — `view rebuilt: <reason>`, or `view rebuild failed (<reason>): <exception>`. A debug-only environment variable, `PLATO_VS_HEAL_TEST=<n>`, tears the browser child out of a live pane n times after it draws so the repair can be exercised; the product never sets it. **Verified on Windows 10 / Visual Studio 2022 against the packaged build:** two windows drawn side by side; the forced fault repaired in about three seconds and the pane redrew; two faults in a row left one pane, one sidecar and one browser child; normal runs log no repair; and 14 host suites pass at `971801b9`. **Also verified on Visual Studio 2026 (2026-11-07), on this exact package after a fresh start:** two windows drawn, each with its own conversation; a message received while a window was idle and one reply delivered to the sender; the window's own new-chat control drawn; and no window logged a repair, which is the correct result for a normal run. The repair path there was proven earlier on a build that differs only by an unused diagnostics class. **One limit remains:** no deterministic trigger for the original fault was found, so the detector ships and a recurrence will leave a line in that window's log rather than a silent blank pane. The package is `Plato.Vs.0.2.0.vsix`, **33,315,032 bytes, SHA-256 `9d9d6542…efad`**, built from `971801b9`; the version stays **0.2.0** because it has never been published. Its superseded builds are **33,312,018 bytes, `c1adad86…2267f`** (from `962b3549`) and **33,311,828 bytes, `29eee2d9…`** (from `bb7c508f`). Evidence captures: `plato-artifacts/plato-vs-0.2.0-shots/` (`2022-final-two-windows.png`, `2022-final-heal.png`, `2022-blank-second-window.png`, `2026-final-window1.png`, `2026-final-window2.png`, `2026-final-reply.png`, `2026-final-sender.txt`). **The Visual Studio package is not published.**

**Chat-surface checkpoint — the activity bar is a chat, and the mark opens tabs (2026-11-06).** The founder's second pass on 0.27.0 is `main` `962b3549`, committed and not pushed, and the 0.28.0 package was built and field-tested from it. The activity-bar container holds **a conversation of its own** — no tree, no rows, no "+", the saved chats in its History page — registered as a live session like a tab, created when the view is first shown, and **hidden rather than disposed** so the conversation returns with it. **A new conversation is opened from the Plato mark in every editor's title bar** (any file, every Plato tab); the chat header's "+" is gone in VS Code, and the Visual Studio tool window keeps its chip because it has no title bar of its own — one `newChat` capability separates the hosts. The migration is host-aware: VS Code moves the pre-tab conversation into the activity-bar chat; a host without that view keeps the 0.27 legacy tab, because Visual Studio's history test proved the single-line version lost the conversation there. Evidence: `tsc -b` clean, all 28 render suites, **field 39/39** with cases 39 and 41 re-run on the exact 0.28.0 package, and Visual Studio 14/14 host suites; falsified by reverting the `when` clause (case 39 fails) and by giving the sidebar `newChat: true` (case 41 fails). The field harness now opens a chat by clicking the mark rather than the command palette, because the prompt stalls with a webview editor active. **Nothing is pushed or published.**

**Release checkpoint — the three packages as of 2026-11-07 (superseded 2026-11-11 by the checkpoint above).** Three packages were current in `plato-artifacts/` on 2026-11-07. CLI **0.2.2** (324,378 bytes, `9232de4a…`) is published from `main` `9493ef84`; its 0.2.1 predecessor (324,236 bytes, `9d06434c…`, from `1824ae0a`) and its 0.2.0 predecessor (324,159 bytes, `7026dcad…`, from `bb7c508f`) are superseded, and Visual Studio **0.2.0** is now **33,315,032 bytes, SHA-256 `9d9d6542…efad`, rebuilt from `main` `971801b9`** — the blank-second-window repair — and field-checked on Windows 10 / Visual Studio 2022: two windows drawn side by side, the forced fault repaired in about three seconds, two faults leaving one pane, one sidecar and one browser child, and no repair line in normal runs; 14/14 host suites pass at `971801b9`. Its superseded builds are **33,312,018 bytes, `c1adad86…2267f`** from `962b3549` and **33,311,828 bytes, `29eee2d9…`** from `bb7c508f`. The earlier `c1adad86` build did not change the product code; it was rebuilt because the embedded shell is compiled from this repository, so it had to carry the `newChat` capability that the VS Code change added. The current build adds the browser repair. VS Code is now **0.28.0**, **156,521 bytes, SHA-256 `e882312c…aefc2`**, rebuilt from `main` `707115eb` (code `962b3549`, docs `707115eb`) so the bundled README is the corrected one. **The code inside is provably unchanged:** `extension/dist/extension.js` is `93ac4df2d4771f7078d768b952840188e84dc572483ad3b431cff7d928dea45e`, the same hash as the field-tested package and as the extension installed on this Mac. The field-tested build was **156,433 bytes, `bfac006d…e59f`** (field suite 39/39) and is superseded, rebuilt only for its listing text; its 0.27.0 predecessor (155,331 bytes, `9836a2ae…`, field suite 38/38) is also superseded. The versions moved before the field test, so the tested binary is the release binary; the **0.27.0** package was rebuilt afterwards for its README and carried the **same** `dist/extension.js` hash. Sending from a Visual Studio window works with **no C# change** — one capability flag — and was field-verified on Visual Studio 2022. **Visual Studio 2026 was verified on this exact package (2026-11-07) after a fresh start:** two windows drawn, each with its own conversation; a message received while a window was idle and one reply delivered to the sender; the window's own new-chat control drawn; and no window logged a repair, which is the correct result for a normal run. The founder's UX follow-up and the reply path are in that commit, so all three packages were rebuilt and re-verified afterwards. Evidence: `C:\src\plato-vs-field\evidence\messaging\`.
**Session checkpoint — several chats, and sessions that can message each other (2026-11-05).** `main` now carries three changes that were built and verified separately and merged here: **independent chat tabs in VS Code**, **independent Plato windows in Visual Studio**, and **a live-session registry in the engine** with `list_sessions` and `send_to_session` for the CLI (D49cq, D49cr, D49cs). **Plan mode now asks before a send, with a card that names the target and shows the text (2026-11-05).** **The windows and the tabs are done, and send is wired in every host** — the terminal, VS Code and Visual Studio. Sending from a Visual Studio window was field-verified on Visual Studio 2026 and 2022 in the 0.2.0 package. The merge itself found three defects that neither branch could see: the first chat could be reported open before its HTML existed (the Visual Studio shim awaits the command), the Visual Studio tests asserted the old single-chat keys, and the shared model stub had been changed to derive every title, which broke the history test. All three are fixed and covered by the suites. **Nothing is pushed or published**; `main` is `41baf24a` locally, and `feat/sessions`, `feat/tabs` and `feat/vs-windows` are merged and can be deleted after the push. **One open defect:** field case 37 flaked once inside a full run under load and passed alone and in two further full runs afterwards; no diagnosis.

**Session checkpoint — the listings carry real-model images (2026-11-02).** Both Marketplaces now show real screenshots. The six Visual Studio captures were replaced with runs on Windows 10 against DeepSeek `deepseek-flash` (Visual Studio 2026 18.11, extension 0.1.4, a clean `DemoClean` solution, exactly 1000×500); the earlier set was scripted and its panel header read `stub-model`. The packages that carry them are live and verified from the public endpoint: **Visual Studio 0.1.5**, 33,293,851 bytes, SHA-256 `411f3262…2923` (`lastUpdated` `2026-11-02T17:14:40Z`), and **VS Code 0.26.11**, 147,249 bytes, SHA-256 `53406f04…ddf3` (`2026-11-02T17:17:48Z`); both anonymous downloads are byte-identical to the built packages, after gunzipping the Visual Studio gallery's gzip encoding. **The one manual step in a Visual Studio release is its Overview:** that page takes its text and images from the description field in the publisher portal, not from the README inside the package, so a package cannot ship its own screenshots — the 0.1.5 upload showed the old text with no images until the three images were pasted into the portal, and they render from `raw.githubusercontent.com`, the same host the VS Code listing uses. VS Code needs no such step: it renders the packaged README. `docs/media` holds three of the six Visual Studio images by the README's choice, and a six-pair drift check against the live site, with the site's positional filenames recorded, is in `docs/media/README.md`.

**Session checkpoint — Visual Studio 2022 supported (2026-10-28).** The package declares `[17.14,)`, so 2022 could install it, but it had never run there. It now does, and **0.1.1 is the version that carries the repair** (D49cn). **What the first field run found:** on Community 17.14.37806.7 the exact Marketplace package installed, registered its four commands, drew the tool window in both themes and started the bundled `sidecar\node.exe` — then the page stayed at "loading…" and the log read `stdout reader stopped: Method not found: 'JToken.ToString(Newtonsoft.Json.Formatting)'`. Visual Studio resolves an extension's Newtonsoft.Json to its own copy: **2022 loads 13.0.3, 2026 loads 13.0.4**, and 13.0.4 added the one-argument overload the compiler had chosen. **The fix:** reference 13.0.3, the oldest shell in range, so the compiler binds the two-argument call that exists in both; no source line changed. **A second defect came out of the same run:** `package-vsix.ps1` did not restore, so an incremental tree kept resolving 13.0.4 and built a VSIX that still failed in 2022 — the script now passes `/restore` to MSBuild, and the package to ship is one that script built from a clean tree. **Witnessed after the fix:** a full scripted round trip in **2022 17.14** (reply drawn in the window, transcript `mvsctt39eyud`) and in **2026 18.11** (transcript `mvscx3m6abjb`) from the same package. The README now names the supported versions. **0.1.1 is packaged and ready: `/Users/ai/Desktop/plato-artifacts/Plato.Vs.0.1.1.vsix`, 33,293,430 bytes, SHA-256 `f9ac0275…a95e`**, built by the restoring script from a deleted `obj`/`bin` with a `Plato.Vs.dll` byte-identical to the tested binary; the installer applied it to 2022 and a scripted turn passed there (`C:\src\plato-vs-field\evidence\m6-2022\rebuild\`). Evidence: `C:\src\plato-vs-field\evidence\m6-2022\` (`REPORT.md`, `bridge-failure.txt`, screenshots, installer and extension logs, both transcripts); do not delete it. **Still open:** publishing 0.1.1 (the founder uploads), the install-from-Marketplace check, the website's version line, and code signing (D49ck). **The log defect is fixed in 0.1.2:** the start-up line printed `ntdll.dll` because `Process.MainModule` is unreliable inside `devenv.exe`; it now calls `QueryFullProcessImageName`, and a field run in each host names the installed extension's own `sidecar\node.exe` (evidence `m6-2022\logfix\`). **0.1.2 is published (founder, 2026-10-28) and verified from the public endpoint:** the anonymous Marketplace download is 33,293,629 bytes with manifest `0.1.2`, and its `Plato.Vs.dll` hashes `14b577ae…f2c6`, the same binary that was run in both hosts. Local copy: `/Users/ai/Desktop/plato-artifacts/Plato.Vs.0.1.2.vsix`, SHA-256 `9f7781f0…4575`. **0.1.3 is live (founder, 2026-10-29; gallery `lastUpdated` `13:46:20Z`) and verified from the public endpoint — the anonymous download is byte-identical to the built package, same size and same SHA-256:** it changes only the key-storage wording — four user-visible strings named `SecretStorage`, the VS Code API name, on a page whose Visual Studio build stores keys in Windows Credential Manager; they now say "the system credential store". `/Users/ai/Desktop/plato-artifacts/Plato.Vs.0.1.3.vsix`, 33,293,606 bytes, SHA-256 `dc7d9461…1b14`, and its Settings page was read from the running build. The shared strings reach the VS Code extension at its next release. The packaging script now compiles the shared shell before bundling, because a stale `packages/vscode/out/extension.js` had shipped the old sentence silently. **VS 2022 is no longer a deferred item.**

**Session checkpoint — M5 packaging (2026-10-26); PUBLISHED (2026-10-28).** The Visual Studio extension is **live** at `https://marketplace.visualstudio.com/items?itemName=applivity.plato-vs` — identity `applivity.plato-vs`, internal name `plato-vs`, version 0.1.0, unsigned (D49ck). The packaging record that preceded publication follows. The VSIX no longer copies a dev-machine Node: `packages/vs/scripts/fetch-node.ps1` obtains the pinned official **Node.js 22.20.0 LTS Windows x64** archive from nodejs.org, checks SHA-256 `bb819d6e…e29d`, and stages `node.exe` plus Node's `LICENSE` in `sidecar\`; `-LocalZip` is the offline override, checked against the same hash, and the build runs gen-defaults and esbuild with the staged runtime. `THIRD-PARTY-NOTICES.md` carries the Node entry and states that only `node.exe` and `LICENSE` ship. `LICENSE`, `NOTICE`, and `THIRD-PARTY-NOTICES.md` are in the VSIX at the root with `IncludeInVSIX` and are byte-identical to the repository copies. The listing has `packages/vs/README.md` (what Plato is; the agent can edit files and run commands in the open solution; the user supplies a provider key; a Node 22 runtime is bundled; Apache-2.0; the privacy link **https://plato.applivity.com/privacy**; support **plato-feedback@applivity.com**) and `packages/vscode/media/icon.png` as the manifest icon. **The Release VSIX is 33,293,332 bytes, 19 files, SHA-256 `ebc5b2e6…08ce`.** It was rebuilt after the founder supplied the support address and privacy URL, then again with the clean identity `applivity.plato-vs`, and a third time with the stable `[17.14,)` install range the Marketplace requires (D49cl); the clean-runtime run below used an earlier build (`cdf32458…97d4e`), which differs only in the README text, the identity string, and the target range. It holds `sidecar\node.exe`, `sidecar\plato-host.cjs`, `sidecar\LICENSE`, the three licence files, the icon, and `Plato.Vs.dll`; it has no source, maps, tests, scripts, or local user paths, and the secret audit (`audit-vsix.ps1`/`audit.txt`) found no key material — the six AKIA-shaped ASCII runs are upstream bytes in the official `node.exe`. **Clean-runtime install:** the VSIX installed with exit 0; Visual Studio was started by the session-2 helper with a PATH that had no Node or nvm directory (0 of 42 entries contained `node.exe`; `Get-Command node` was not found); the chat answered a real stub run (`✓ done in 1s · 0 tool calls · 120 tok`); and the sidecar log names the process image `…\extensions\szyphvra.b2p\sidecar\node.exe`, while `Win32_Process` shows that was the only `node.exe` child of `devenv.exe`. Evidence: `C:\src\plato-vs-field\evidence\m5\package\`. `pnpm exec tsc -b`, `pnpm --dir packages/vs typecheck`, and `pnpm --dir packages/vs test` pass; the shared webview did not change, so `render:fast` is not part of this phase. **Not done, and why:** code signing is **deferred by the founder (D49ck, 2026-10-26)** — 0.1.0 ships unsigned and Azure Trusted Signing follows; the Marketplace upload is **DONE** — the founder published 0.1.0 on 2026-10-28 at `https://marketplace.visualstudio.com/items?itemName=applivity.plato-vs`, with the short description, categories, overview, support address **plato-feedback@applivity.com** and privacy URL **https://plato.applivity.com/privacy** (the page is live); the install-from-Marketplace check and the 0.1.1 update-path test remain; **VS Code 0.26.9 is live (published by the founder 2026-10-28)** — `/Users/ai/Desktop/plato-artifacts/plato-0.26.9.vsix`, SHA-256 `bdac17dc…730f`, built from the local unpushed branch `release/0.26.8` at `de7f4d7f`, and it changes only the listing text (the license paragraph names `LICENSE.txt` and `THIRD-PARTY-NOTICES.md` and says both ship; the README adds support and privacy); the clean-Windows-11 acceptance is **DONE (2026-10-28)** — on Windows 11 25H2 with Visual Studio 2026 18.11.12315, the audited VSIX installed under `applivity.plato-vs`, DeepSeek `deepseek-flash` with the key in Credential Manager, and three real runs in `auto`: a DatingApp analysis (36 tool calls, 254.8k tokens, 38 s, three real risks named with file evidence), a DatingApp write (it created `ARCHITECTURE.md`, 1,867 bytes, and changed nothing else), and a CviConnector analysis (9 tool calls, 92.6k tokens, 20 s, a mutable singleton, a lost fire-and-forget commit, and no authentication). Both projects were copies under `C:\src\field\`; the Desktop originals were never opened, and the key file was deleted after the first run. Suites on that machine: Visual Studio host 10/10, CLI 213 pass / 3 skipped, core 914 pass / 2 skipped with one background-shell timing failure that then passed 3/3 reruns; `render:fast` is macOS-only. Evidence and `REPORT.md`: `C:\src\plato-vs-field\evidence\m5\real\`.

**Session checkpoint (2026-10-26, before M5).** `vs/m2` carries the New Chat fix `7df443b4` merged with this checkpoint, and is pushed to GitHub and the LAN repo; the Windows clone is on the same commit. M3, M4a, and M4b are complete. The M4 acceptance run is **23 actual runs (24 result rows including the N/A record), 17 pass / 0 fail / 3 N/A with reasons**, with **23 transcripts and 52 screenshots (26 pairs)** in `C:\src\plato-vs-field\evidence\m4\checkpoint-b` and `...\acceptance`. **The parity checklist is complete except the two deferred items.** The last open row, New Chat, is closed: the shell box blocked the UI thread without appearing, so it is now a WPF `MessageWindow` with the core's label, and a UI request waits 10 minutes; witnessed in the real window for `+ new`, the menu command, and Cancel, with `packages/vs/test/newchat.test.mjs` falsified twice. Evidence: `C:\src\plato-vs-field\evidence\newchat\`. **M5 Release followed with the packaging phase above; the founder's signing certificate, Windows 11 VM, Marketplace account, privacy policy URL, and support address remain.** Deferred with recorded reasons: clickable path links (Option 2), the Chats tree, VS 2022, ARM64, and diagnostics after a write (the documented `not-checked` gap); final acceptance belongs on Windows 11. Ops: the Windows agent must use `claude-sonnet-5-5` (the gateway does not route `claude-haiku-5-5`); the M4a evidence folder was emptied during the M4b run, but the Mac copy of its `evidence.txt` is at `/Users/ai/Desktop/plato-sync/incoming-vs-m4a-52d933fe/evidence/evidence.txt` (its screenshots are lost).

- **Phase 3 is OPEN: full Visual Studio 2026 support is the next goal (approved 2026-10-23, D49cf).**
  The founder approved the plan: **Visual Studio 2026 first**, **full parity before public publish**,
  **the host shim first** with the conventional bridge as the fallback, and **the Windows repair
  first**. Development uses a full Windows machine; the repository is shared over SMB, but the
  working tree is a **local clone**, because pnpm and MSBuild are unreliable on an SMB share.
  **The implementation plan with milestones, exit criteria, the parity checklist, and the
  verification is `packages/vs/PLAN.md`.** **M1, the host-shim spike, PASSED on 2026-10-23:** the
  existing VS Code IDE host runs outside VS Code through `packages/vs/host/shim/vscode.ts`; it
  produced the chat HTML, ran three scripted runs (a write with an approval card, undo, a question
  card, and a mode request), persisted the mode, wrote three transcripts, and disposed cleanly. The
  whole host type-checks against the shim. The M1-era suite was core 886/886 and CLI 175/175, and
  all 25 render suites pass. **M0, the Windows shell and process repair, is DONE and verified on
  Windows (2026-10-23):** the Mac suite is core 908/1 skipped and CLI 180; the Windows suite is
  core 907/2 skipped and CLI 177/3 skipped; the real Windows command/background/MCP run passed.
  **M2, the Visual Studio shell, PASSED (2026-10-23):** a real Visual Studio 2026 18.11.1 window
  loads the unchanged chat UI in a WebView2 tool window, a scripted `write_file` task draws the
  approval card, the approved file lands on disk, the transcript is under `~/.plato/runs`, the
  tool window is captured in light and dark, and the Node sidecar stops when Visual Studio closes.
  Credential Manager, the native file picker, open file, and a message box are witnessed too. The
  shell is `packages/vs/src/Plato.Vs/`; the sidecar entry is `packages/vs/host/main.ts`; packaging
  is `packages/vs/scripts/package-vsix.ps1`. **Two defects found by the run are fixed:** a UTF-8
  BOM made the sidecar reject `settings.json`, and a timed-out UI request killed the sidecar
  through an unhandled rejection. **M3a, the settings half of M3, PASSED (2026-10-23):** the
  shared Settings page renders in the tool window; connections add/list/remove, Fetch models
  against a local stub, the model picker, reasoning, compaction, protected files, and Others all
  persist to `%APPDATA%\Plato\settings.json` in the extension's schema; keys are in Credential
  Manager and never in that file; every value survives a Visual Studio reload and a tool-window
  close/reopen. **Two defects are fixed:** the settings payload omitted `compaction`, so the
  Context slider always rendered the 0.8 default, and VS 2026's light theme returns a near-white
  Accent family, so primary buttons and an ON switch were illegible (the shell now uses the system
  highlight pair). The durable test is `packages/vs/test/settings.test.mjs`, falsified by removing
  the compaction field. At the default 346px tool-window width the page has no horizontal overflow
  (`settings-narrow.png` and `settings-narrow.txt`). **M3b checkpoint 1, modes and approvals,
  PASSED (2026-10-23):** the plan/edit/auto picker, the live switch, the mode-request card, approvals
  with per-file and tool-wide session memory, the queue, pause/resume/cancel, and every parked card
  were clicked through the real controls in a real Visual Studio 2026 window, and each run's
  transcript is the second witness. **The shared host and the unchanged chat HTML carry them**, so
  the checkpoint added no bridge method and changed no shared code. The copy is the VS Code copy;
  the new host test `packages/vs/test/m3b.test.mjs` pins it and was falsified twice. Evidence is in
  `C:\src\plato-vs-field\evidence\m3b\checkpoint1\` (28 window screenshots, 16 transcripts, the
  chat log, the driver log, and the sidecar log). **The three shared defects that pass found were
  FIXED in a correction round (D49cg, 2026-10-23), in the host and webview, so the VS Code
  extension gets the same fixes:** a fold rebuilt spent approval cards as live (the host now
  records a `card-done` row and a late answer is inert), a queue-advanced run hid Pause and Cancel
  (the host now posts `queue-run` and the page sets the run UI), and a cancel left an approval
  card live (the host posts `approval-done`). Each has a host regression test — all three were
  falsified — plus render assertions in `scripts/render/runlifecycle.mjs` for the lead to run on
  macOS, and all three were re-verified in the real window: `evidence\m3b\checkpoint1-fix`.
  **M3b checkpoint 2a, Solo, Duo, Academy and the observer strip, PASSED (2026-10-23):** the real
  Settings picker switched all three arrangements; a Duo philosopher named itself with its colour,
  guided the run, paused it at a safe point until the user resumed, and cancelled one; the
  five-intervention cap stopped at five even with eight granted; and an Academy run drew **Team
  Lyceum** with two philosophers and both watching notices. **The shared host and unchanged HTML
  carry it**, so Stage A added no second implementation. **Three defects were found and fixed
  (D49ch):** the council card had never rendered because its payload was wrapped in `text`; every
  pause and resume line was drawn twice; and non-ASCII page-to-host text arrived as U+FFFD because
  .NET Framework's stdin writer uses the ANSI codepage. The first two are shared fixes, so VS Code
  gets them too. The stub model now scripts observer replies on their own cursor, so a philosopher
  can be driven deterministically. `packages/vs/test/teams.test.mjs` pins the behaviour and was
  falsified twice; render assertions are in `scripts/render/teams.mjs` for the lead on macOS;
  evidence is in `C:\src\plato-vs-field\evidence\m3b\checkpoint2a\`.
  **M3b checkpoint 2b, History, session resume, title generation and folding, PASSED (2026-10-23):**
  the model title appeared after the first run and was renamed through the chip; History listed the
  live chat, the saved chat and the runs; resuming the saved chat restored its log and adopted its
  title; and `/compact` folded the older turns into a banner with "Summary added for 3 earlier
  messages. Nothing was removed." while every message stayed on screen and the log grew by one row.
  **No defect was found in this half.** `packages/vs/test/history.test.mjs` pins the fold's
  no-shrink rule (falsified with the old destructive fold), the title and its rename, the History
  payload, resume (falsified by removing the active-run guard), and the archive on close; render
  assertions are in `scripts/render/history.mjs`; evidence is
  `C:\src\plato-vs-field\evidence\m3b\checkpoint2b\`. **One open product question is recorded, not
  changed:** resuming a saved chat replaces the live conversation without archiving it first, so an
  unarchived live chat is lost. This is the shipped VS Code behaviour too (D41 archives on close
  and New Chat only). **M4a, the agent-features half of M4, PASSED (2026-10-24):** MCP configuration and server
  status, images and file attachments, undo, protected-file masking and the reveal card, and
  the stuck card were driven through the real controls in a real Visual Studio 2026 window.
  The shared host and the unchanged chat HTML carried all five, so no bridge method and no
  webview change was needed. Settings listed the two MCP servers honestly (`not run yet` and
  `disabled`), its enable switch rewrote `mcp.json`, **Open mcp.json** opened the real file,
  and the model called `mcp__fake__echo` behind the ordinary approval card; the native
  Windows picker attached a PNG and a text file, and the stub log proves the model received
  **one `image/png` part** and the file body; `/undo` deleted a created file, put an edited
  file back byte for byte, and the undo of the undo was the redo; a protected file read
  masked, a one-line JSON file raised the reveal card once and **Show it this session** let
  the value through, while a declined file returned the refusal with the value hidden; and
  five identical calls raised **Plato is stuck**, with **Keep going** carrying the user's
  guidance into the model's next turn and **Stop** ending the run as `stuck` without taking
  the model's next step. **One real defect was found and fixed (D49ci): an MCP server whose
  command cannot spawn killed the Node sidecar** — an `error` event with no listener is an
  uncaught exception. `McpServer.start` now rejects the handshake, the host reports the
  failure and the run continues; a core test and a host test pin it, and both were falsified.
  The new host test is `packages/vs/test/m4a.test.mjs` (falsified four times); the exact-copy
  render assertions are in `scripts/render/` for the lead on macOS, because this machine has
  no Playwright and the render harness's HTML import is POSIX-shaped. Evidence is
  `C:\src\plato-vs-field\evidence\m4\checkpoint-a\`. **Boundaries recorded:** the session-2
  desktop is locked, so `SendInput` is denied and the field helper fills the native file
  dialog with Win32 messages (it is still the real dialog); the editor surface does not render
  through `PrintWindow` on that desktop, so DTE `activeDocument` is the witness that
  `mcp.json` opened. **M4b, the editor and interaction half, PASSED (2026-10-26; the 2026-10-24 claims were treated as unverified and re-run):** slash commands and completion, plan and todos (`todo_write`), open-file actions, and the diagnostics gap were driven through the real controls in a real Visual Studio 2026 window. All five slash commands were listed in the `/` popover and `/q` filtered dynamically to `/queue`; `todo_write` rendered plan cards with the exact glyphs (`✓`, `▸`, `○`), and unfinished steps were reported honestly in the closing note (`2 of 3 plan steps unfinished`) while a completed plan had no warning; `/system-prompt` created `PLATO.md` from the bundled default and opened it in VS (`activeDocument`), and Settings' Open buttons for `mcp.json`, `DUO.yaml`, and `ACADEMY.yaml` plus History's `openRun` detail view opened their files (existing open actions verified, clickable path links deferred per Option 2); and after a create, `editorDiag.collect()` reported `not-analysed`, emitting the honest notice `diagnostics: not checked in probe-diag-m4b.txt — no language server reported on it`, recorded in the chat and the transcript. The diagnostics run removes the probe first, so `write_file` records `ok:true`; a leftover non-empty file is refused without `overwrite:true`. The host test `packages/vs/test/m4b.test.mjs` pins all items. Evidence: `C:\src\plato-vs-field\evidence\m4\checkpoint-b\` (22 screenshots — 11 window/page pairs — 3 transcripts, `field-run.log`). **Acceptance (2026-10-26):** `C:\src\plato-vs-field\evidence\m4\acceptance\` — 20 cases, 23 runs (24 result rows including the N/A record); **17 pass, 0 fail, 3 N/A with recorded reasons.** Cases 2 and 3 are POSIX-only: the Windows policy denies every shell command in plan and asks for every shell command in edit; the adapted runs witness that policy. Case 33 is VS Code-only: the VS tool-window X is a hide button, and hiding must not unload the page, so there is no panel-dispose to stop the run. Case 23 was adapted `cat` → `type` for cmd.exe; its claim is unchanged. **One defect was found outside the M4b list and is now FIXED (D49cj, 2026-10-26):** the `+ new` control did NOT start a new chat — the host's `ui.message` confirmation timed out after 30 s (`vscode shim: ui.message failed: Error: ui.message timed out after 30000 ms`) because `VsShellUtilities.ShowMessageBox` blocked the Visual Studio UI thread and never created a window. The box is now a WPF `MessageWindow` that shows the core's `New Chat` label (every shell message-box call site uses it), and a UI request waits 10 minutes. Witnessed in the real window for `+ new`, the `Plato: New Chat` menu command, and Cancel (which left the conversation intact); `packages/vs/test/newchat.test.mjs` pins the host side and was falsified twice. Evidence: `C:\src\plato-vs-field\evidence\newchat\`. **The parity checklist is complete except the two deferred items.** **M4 is COMPLETE. M5 (Release) is next.** The platform
  facts, the two extension models, the Credential Manager choice, and the open Marketplace
  questions are in D49cf. **Release state:** CLI 0.1.4 and VS Code extension 0.26.7 were released
  from `main` at `e154a1f`; `plato-bugs` and `windows/m0` are merged and deleted. The active
  Visual Studio branch is `vs/m2` (bundle `C:\src\vs-m4b.bundle`). **The Windows machine has VS 2026 18.11.1 Community with the
  extension workload, but Microsoft supports VS 2026 on Windows 11 only; the final acceptance
  belongs on Windows 11.** The code travels by SSH bundle because SMB guest logons are blocked.
  The shim proof lives in `packages/vs/host/` and `packages/vs/test/spike.mjs`. The CLI state below
  is unchanged and remains the current release record.

- **Phase 2 is OPEN: the next release is an npm CLI (2026-10-21).** The extension is live, and the
  founder has opened phase 2. The CLI is a first-class host over the same core, not an afterthought.
  **v1 includes Solo, Duo, and Academy.** The package is `@applivity/plato`, the command is `plato`,
  and the first version is `0.1.0`. The scope is **D49bw**; key storage is **D49bx** (approved
  2026-10-21, with one-command login and an automatic file fallback); the terminal conventions are
  **D49by** (approved 2026-10-21: Ink 8.0.0, with a plain renderer over the same view model).
  **The phased plan with milestone exit criteria is `packages/cli/PLAN.md`.** M0 through M5 are
  done (2026-10-21): the built file answers `--version` and `--help`; login is one command; keys
  resolve through the environment, the keychain, or a 0600 file; `models` and `doctor` work;
  `plato -p` runs one task with a transcript and machine-readable output; the Ink terminal renders
  the transcript, streaming, and all four parked cards; and Solo, Duo, and Academy run from the
  same team files as the extension; and sessions, undo, MCP, and image attachments work. M6's
  packaging half is done (README, six-file tarball, clean install), the manifest is publish-ready
  (`"private"` removed, `"publishConfig": { "access": "public" }` added, and `npm publish
  --dry-run` accepts it), and the tarball passed the secret audit with no key pattern and no local
  path in the bundle. The real-model matrix passes 19/19 against both live providers (twice), with
  the Ink terminal proven under a pty (`scripts/pty-real.py`), and the trace, `.gitignore`
  handling, and `doctor`'s last-run report came from running it on the proving-ground repo
  (D49bz). **The mode request is built too (D49cc, 2026-10-21):** the terminal offers
  `request_mode` with the same card, cap, and copy as the extension, and its loop reads the mode
  live, so an approved switch reaches the next tool call in the same run; `plato -p` and `--plain`
  still decline to offer it. **`0.1.0` is published on npm (2026-10-22)** — `latest`
  is `0.1.0`, the published tarball's shasum matches the audited build, a clean
  install and `npx @applivity/plato --version` work, and the registry serves the
  package README byte for byte. The account needs 2FA for writes and npm's
  staged-publishing gate applies, so a release waits in the approval queue
  until the founder approves it on npmjs.com. **One README fix landed after the
  publish** (the `.gitignore` notice example quoted text the product never
  prints). The founder's read of the auth section found a second one — it
  implied an environment variable needed no setup, when a connection must exist
  first — and that is corrected too. **0.1.1 is live (2026-10-22, 14:37:53Z)** and the
  registry serves its README. **0.1.2 is live (2026-10-22, 15:03:55Z)** with the README's new
  opening line, the fuller Teams section, and the version bump. Its served README is
  byte-identical to the repository file. The npmjs.com page still showed "no README" for 0.1.1
  after its approval, and the registry was correct then too; npmjs.com answers 403 to this
  environment, so the page itself can only be checked in a browser. **`0.1.3` is live on npm**
  (a Support section, `plato-feedback@applivity.com`, and a `homepage` field).
  **`0.1.4` is the release candidate on branch `plato-bugs`:** the Windows shell/process/MCP
  repair, four terminal fixes (a bounded live answer, terminal Markdown, Ctrl+word keys, and the
  Duo observer prompt), and the VS Code Duo parity. Core is 914 passed / 1 skipped, CLI 216, the
  Windows suite is 907 passed / 2 skipped and 177 passed / 3 skipped, and a real Windows
  command/background/MCP run passed. **The npm publish remains the founder's.** **Visual Studio
  2026 support is on branch `vs/m1` and is not part of this CLI release**; M1 passes and M2 is in
  progress on the Windows machine.

  **The VSIX half of D49bz is DONE (2026-10-21), in the place the founder asked for: Plato's own
  settings page.** A new **Others** section (the gear) carries the switch, written with the same
  `beh()` row as the MCP section; it writes the SAME `plato.search.respectGitignore` setting the
  workbench Settings editor shows (boolean, default false, resource scope), so there is one value
  with two doors. Field case 32 proves it in a real window: run 1 finds a gitignored file and shows
  the notice; the case opens the gear, flips the switch, checks the profile's user settings file
  holds the same value, and run 2 finds nothing. The
  case found a real defect on its first run — the extension persisted loop notices but never posted
  them, so they appeared only after a reload; `extension.ts` now does both. **The VSIX still needs
  the founder's upload**: `0.26.4` is **live** on the Marketplace; `0.26.7` is packaged and
  prepared with the switch, its plain-language copy, the panel section, the real mode request, the
  Windows shell/process repair, and the Duo worker parity. `0.26.5` and `0.26.6` were superseded
  before upload. Nothing newer than `0.26.4` has been uploaded. The matrix found two prompt defects
  that are now fixed: a prompt whose input closes already threw out of an approval, and a pending
  question whose input closed hung the CLI forever; both now count as no answer. The npm
  publish is the founder's. Every other
  statement below describes the extension only.

- **A protected file is READABLE, and its values are not — the secret is guarded where it MOVES
  (D49bb, built 2026-09-28).** The deny-list used to refuse every call that named a protected file,
  in every mode, with no way out. Now **a text config file reads with every value replaced by
  `«masked:NAME»`**: the keys, the comments and the line structure survive, and the model never
  holds a value it could move. **Five rules carry it** — D49bb has the fourteen-agent survey, the
  measurements and the four falsifications:
  1. **It fails closed.** A file whose lines cannot ALL be accounted for is refused, not passed
     through — a keystore, a private key and a one-line blob all land here, because a multi-line
     value masked on its first line would leak the rest.
  2. **Every tool result is scrubbed** of any value the session has seen. This closes the hole
     masking alone leaves open: materialise the value into an unprotected file, then read it back.
  3. **A write un-masks**, and a diff is applied against the **masked** view — the model wrote its
     SEARCH string against what it was shown. Without this, an ordinary "add one key" edit destroys
     every secret in the file.
  4. **A placeholder with no known value is refused**, not written: writing it through produces a
     config that looks right and authenticates nothing.
  5. **A commented-out value is masked too.** `# API_KEY=sk-live-…` is what people leave behind when
     they comment a key out to test something, and the first version passed it through.
  **`shell` is the one place the old refusal stays** — a command's output cannot be masked before
  Plato has seen the values — and the message says what to do instead. **The list is the owner's
  now:** `plato.secrets.protect` adds names, `plato.secrets.allow` takes exact paths off, a refusal
  names the setting that would allow it, and the secret map is **in memory only**. **The three
  follow-ups D49bb left open are all built (D49bc, 2026-09-28)** — see the next bullet.
  `scripts/field/README.md` carries the harness traps this found.

- **The three things D49bb left open are BUILT (D49bc, 2026-09-28).** D49bb named them, left their
  shape recorded, and did not build them; the founder's instruction was *"build all 3 recommendations
  and let's close this for good."* D49bc has the reasoning and the falsifications.
  1. **A protected file Plato cannot mask is OFFERED, and the answer splits by CAUSE.** An **opaque**
     file — a `.jks`, a keystore — **stays refused and no card is drawn**, because showing it is
     useless *and* its whole content is the secret. **Text** the masker merely cannot parse — a JSON
     blob on one line, an INI with sections — **gets a card**: *"Show this protected file in full?"*
     **Plato tells them apart with a UTF-8 decode**, so the split is deterministic. The card states
     **the cost** (*every value in this file goes into this conversation*) as its own field, so a
     reordering of the wording cannot move the emphasis off it, and names the setting that allows the
     file permanently. **Two buttons, no "always"** — the permanent answer is a setting, not a
     decision taken once inside a dialog. **It is raised in every mode, `auto` included**, on D49aw's
     precedent, and the answer is remembered **once per file per session**.
  2. **The secret map is seeded from the workspace at run start.** `cat *.properties` in `auto` was
     D49bb's largest hole: the scrub only knows what the session has **seen**, so a command reaching
     a protected file **indirectly** printed a value nothing hid. `seedVault` reads the workspace's
     protected text files through the **same masker** at run start, closing the **class**. **The cost
     is recorded rather than hidden: Plato reads the user's secrets into memory at every run start** —
     never to disk, never to a model, gone with the session. **It does not close `cat
     ~/.aws/credentials`**, which is outside the workspace.
  3. **The Protected files section is in the panel** (D45c), two lists that deliberately do not look
     alike: **names** match the last path segment and allow `*` at the ends; **allowed files** are
     exact paths and take no wildcard, because a wildcard exception would unprotect silently. **The
     built-in names are shown and cannot be removed** — the deliberate way to unprotect one file is a
     path, where the user can see which file they meant. **An entry that could never match is refused
     with the reason**, and the store stays VS Code settings so the panel and `settings.json` cannot
     disagree.

- **M4 IS DONE (2026-09-27).** Its two deliverables are complete and both are measured. **The
  acceptance test is restated *and executed*: 8 of 8 clauses pass** (clause 8 added by the
  run-control work, D49bm/D49bn/D49bo), by
  `node scripts/field/acceptance.mjs --run` across every scripted case in real VS Code — the
  first time that test has ever been runnable, let alone run. **The secret audit is done (D49au).**
  Running the test corrected the test itself: one clause had **no witness at all**, one was **stale
  against a later decision**, and the recorded "clause 4 is not automated" gap is **closed** by a
  harness case that runs a Duo team. It is falsifiable — blanking one product string makes a clause
  fail and the command exit 1. The trademark sweep remains the **publish gate**;
  the license decision is made (Apache-2.0, D49bv), not milestone work.

- **Undo is BUILT: Plato keeps its own copies of what it replaced, and /undo puts them back (D49az,
  built 2026-09-28; decided in D49ax).** It was scoped as *"checkpoints / undo — large, and it
  changes what an approval means."* Both halves were wrong in useful ways. **It is small:** the old
  bytes are already read at the write site, so capture costs one disk write and no extra read. **And
  it does not change what an approval means** — the write still happens as approved; what changes is
  what a *mistake* costs. **No parallel history**: Plato stores the **old bytes and a fingerprint,
  never the new bytes**, with a **fingerprint** (not the content) answering "has this file changed
  since Plato wrote it" — which is what lets an undo **refuse rather than clobber a file the user has
  since edited**, Kilo Code's reported bug closed by construction. **Three things the building of it
  decided that D49ax had not**, and each is load-bearing: the copy is taken **at the executor, not at
  the approval preview** (in `auto` no preview is built, so that would be the one mode with no undo);
  the plan is **made again when the user clicks, never held from the card** (the user can edit a file
  between reading the card and clicking it, and that is the same bug returning); and **a file Plato
  created is undone by deleting it**, guarded by the same fingerprint and performed last, with the
  card saying *"Plato created this one, so it is removed"* rather than "put back". **The store is
  bounded and sweeps itself**: 30 days, 200 MB per project, the most recent 10 requests always kept,
  whole requests evicted oldest-first, dead projects and crash orphans reclaimed at activation, and
  **a corrupt index deletes nothing**. Deletion is confined to the store and verified to be. The
  message names the files, the sizes, and **the terminal commands undo cannot cover**. See D49az.
  **Verified in a real window, in `auto`:** case 18 has a created file removed, an edited file come
  back byte for byte, and the undo of the undo return the edit.

- **Old run transcripts are compressed, never deleted — the user decides what goes (D49ay, BUILT
  2026-09-28).** D49ax recorded that `~/.plato/runs/` grows without bound and called it *"the same
  class of leak, already shipping"*. **The measurement says otherwise and that claim was corrected
  in place:** 285 runs occupy **1.4 MB**, a mean of **5 KB per run**, and at that mean 50 runs a day
  for a year is 89 MB raw and **6.4 MB gzipped** (9.2× measured). So: transcripts older than **15
  days** are gzipped at panel open and at run end, and the History page — the **Run Records** tab
  since 2026-11-11 (D49de) — lets the user **delete one run or all of them**. **The two stores get different policies because they hold different kinds
  of data** — an undo copy is *derived* (a file that still exists is the truth, so dropping it costs
  convenience), a transcript is *primary* (nothing else holds it, so a timer would destroy the only
  record of what a run did). **Two rules the module enforces:** the gzip is read back, gunzipped and
  **compared byte-for-byte** before the original is unlinked, and the sweep **never throws**, because
  it runs where a failure could block the panel opening. **The delete paths are the dangerous ones**
  and are the user's alone: `isRunFileName` refuses `/`, `\` and `..`, so every unlink is confined
  to the runs directory. **No destructive control is drawn when there is nothing to delete**, and a
  delete never doubles as "open the run". See D49ay.

- **The editor's local history cannot undo Plato's work — measured, not assumed (2026-09-27).** A
  throwaway extension in real VS Code 1.136.0 wrote one file directly to disk and another through
  the editor API, and VS Code's own history store was then read off disk. **A direct disk write
  records nothing at all** — and that is how Plato writes today, so Plato's edits are invisible to
  the Timeline the user already has. Routed through the editor, entries appear, but **the store keeps
  what the editor SAVED, never what it FOUND**: the earliest entry holds the file *after* Plato's
  first save, so **the pre-Plato state is never in it** — and that is the state most often wanted
  back. **Rapid saves merge** (the merge window defaults to 10 s, and Plato's edits are back to
  back). There is **no extension API** for it, and the entry was not even on disk while the window
  was open. The line-ending fear recorded before the test **did not reproduce** — a CRLF file kept
  CRLF with `files.eol` forced to `\n`, because that setting governs new files, not existing ones.
  But a worse hazard **is** real and was measured: with the file open and unsaved typing in it,
  routing through the editor **writes the user's unsaved work to disk**. So Plato writes to disk as
  before and keeps its own copies.

- **A run is bounded by repetition, not by volume (D49aw, Tier C item 2).** The turn cap was deleted
  (D49ab) because it counted the wrong thing — it cut a *working* run at turn 40 after eleven
  approved writes — and nothing replaced it, so in `auto` nothing stopped a model that kept calling
  tools without concluding. **Two triggers, one card:** the same call with the same arguments
  returning the same result consecutively, and turns in which something failed and nothing
  succeeded. Both reset on any success. **Nudge at 3, card at 5** — Cline's CLI ships exactly those
  numbers on exactly that signal. **The key is the call AND its result**, which is what makes it
  safe: re-running the test suite after each edit issues the same command many times and the output
  differs every time, so that false-positive class disappears. **A call the user DECLINED counts for
  nothing** (not a repeat, not a failure, not a reset) — otherwise five declines in `edit` would
  raise "you look stuck" at the user because the user said no. Deliberately **not** detected:
  alternating patterns (edit→build→edit→build is the normal cycle), an unchanged workspace, and
  paraphrased repeats. **Nothing ends a run on its own** — the model is nudged first, and only a
  repeat after that reaches the user, because a silent stop cannot be told apart from a finished
  run. **Every user-facing line answers two questions: what happened, and what you can do about it.**
  The card names the call in words a person reads (`describeCall`, deliberately NOT the log's
  `digestToolCall`), says **what last worked**, and always ends on the way out — *"Tell Plato what to
  do instead, or press Stop and rephrase your request."* The closing line adds *"Nothing was lost"*,
  because that is the worry. Every escape hatch is open — Keep going (with the user's own typed
  guidance), Stop, the composer's Stop button, typing mid-run, switching modes — and answering "Keep
  going" exempts that one call for the run so it cannot nag. **Verified end to end by field cases 12,
  13 and 14** — stop, keep-going-with-guidance, and the no-progress trigger respectively — and **every
  scripted case that existed then passed together** (fourteen at the time; the suite is 28 today).
- **The controls around a run in flight mean what they say (D49bm, D49bn, D49bo).** The founder
  audited them and three of them did not. **Pause** flipped its own label to *Resume* on the click
  while only a REQUEST had been recorded, left no record anywhere, and had never been clicked by a
  test; it is now three states from two different facts (`Pause` → `Pausing…` → `Resume`, the park
  announced by `gate()` through `RunController.onPark` and only by it), it writes *"Plato paused at a
  safe point."* / *"Plato resumed."* into the log and the transcript, and a pause that never lands
  says so instead of vanishing. **A pause still cannot stop a model call already in flight** — the fix
  is honesty, not new power. **Closing the chat panel stops the run** (the panel is its only
  supervisor), and the record names the cause rather than leaving a bare `cancelled`. **`/queue` holds
  a follow-up for the next run**, which is the one thing guidance cannot express: while a run is
  active Enter means *change this run*, and there was no way to say *"when you are done, do this
  next"*. A queued message advances only when the run **finished** — a cancel, a stuck run or a
  failure holds it, sticky until the user asks for it to continue — and it lives **in memory only**,
  because a restored queue would either sit forever or start a run nobody asked for. **The pre-run
  window is a real trap and was a silent-drop bug in two controls:** the view's buttons appear the
  instant `ask` is posted, but the host reads the key, fills the model pool and starts MCP servers
  before it is `running`, so a Pause or a Cancel clicked in those seconds used to be dropped in
  silence. Both are held now, and a pending cancel means the run never starts. **The queue was the
  third control reaching the same state and was missed in that first pass** — a `/queue` typed in
  the window found `running` false, drained the queue and started a **second run alongside the one
  still being prepared**, so two runs shared one controller, one webview and one runs directory.
  Found by real-model case 30 failing **once in ten**, diagnosed from the transcript order that
  failure left behind, and fixed by a flag spanning start-to-unwind rather than the `running` that is
  set only once preparation ends. **The lesson is the shape of the miss, not the bug:** when a hazard
  is found in one control, the others that reach the same state want looking at in the same pass.

- **The provider stream is not taken at its word (D49bp, 2026-10-08).** Found by reading a list of
  harness bugs the founder met on the wire; most did not apply — the list is from a durable,
  distributed, multi-tenant cloud harness and Plato is in-process, single-user, one run at a time —
  and **two did, both in the OpenAI-compatible adapter, which is the path his own DeepSeek/LiteLLM
  runs take.** **A stream the provider cut was returned as a COMPLETED turn:** the SSE reader never
  checked that a `[DONE]` sentinel or a `finish_reason` had arrived, so a proxy timeout or a
  mid-stream 502 turned a **half-written answer into a finished run** — and a stream cut before any
  content into **a successful empty turn**. The stream must now say it finished. **There was also no
  read timeout at all** on this path (the Anthropic adapter inherits the SDK's): a server that stopped
  talking held the run open until the user pressed Cancel. An idle watchdog now resets on every chunk
  **received** — never on a particular field, so a model streaming reasoning the adapter does not read
  still proves the connection is alive — plus a deadline on the headers and a non-streamed body. **The
  same shape in compaction:** a summary that came back empty dropped the older conversation and put
  nothing in its place, and the run reported the compaction as done; it now keeps the conversation and
  says so. **A provider that ends a stream with neither a `[DONE]` nor a `finish_reason` is retried
  and, if it does it every time, fails the run** — a malformed server reported honestly, which is the
  intended trade.

- **The activity bar is a chat of its own, and the Plato mark makes new tabs (D49ct, 2026-11-06;
  it replaces D49bq's tree, 2026-10-08).** The founder asked for the container to be a chat window,
  and rejected the list of sessions. It now holds **a conversation, not a tree**: no rows, no Open
  Chat / New Chat entries and no "+", with the saved chats one click away in the History page inside
  it. The icon is still Athena's owl (D49bs). **The activity-bar chat is a live session like any
  tab** — `send_to_session` addresses it by name — and it carries the bare name **Plato** until its
  first conversation is titled; a tab starts at "Plato 2". It is created when the view is first
  shown, not at window start, and it is **hidden, not disposed**, so its conversation and a run in
  flight come back when the container is shown again. **A new conversation is opened from the Plato
  mark in every editor's title bar** — on any open file and on every Plato tab — and that click is
  how tabs are made. The chat header's "+" is gone in VS Code; the Visual Studio tool window keeps
  its chip because it has no title bar, and one `newChat` capability separates the hosts. **The
  migration is host-aware:** a host with tabs moves the pre-tab conversation into the activity-bar
  chat, while a host without that view keeps the 0.27 `legacy` tab, because the Visual Studio
  history test proved the single-line version lost the conversation there. **One guard from D49bq
  stays:** `resumeSession`, the shared restore path, **refuses while a run is active**.

- **The VSIX ships only what runs (D49br, 2026-10-08).** Found while answering how to hand a build to
  someone: there was **no `.vscodeignore`**, so packaging shipped the entire TypeScript source tree,
  a duplicate `out/` build and **1.6 MB of source maps** — 25 files, 879 KB. **It held no secrets**
  (checked, not assumed), but it gave the complete source to anyone who unzipped it, which is more
  than is intended while the repo is private and D19 is open. **Now 9 files, 206 KB, no source and no
  maps.** `schemas/` and `examples/` are referenced by nothing and were left alone — declaring them
  dead is a separate call.

- **The artifact is minified, and that is a speed bump rather than a lock (D49bu, 2026-10-19).**
  `.vscodeignore` had stopped the source and maps leaving, but the bundle itself was still 20,581
  readable lines with 866 comments and 95 banners naming every module. `minify: true` plus a build
  plugin for the inline `<style>` and `<script>` — which esbuild cannot reach, because the whole
  interface is one template literal — takes the bundle **818 KB → 390 KB** and the VSIX **215 KB →
  122 KB**, with zero comments and zero module banners. The plugin writes `dist/webview.min.js` and
  the render harness loads it, so the 24 suites now test the shipped bytes. **A VS Code extension
  is plain Node on the user's machine, so this raises the effort of reading it and guarantees
  nothing**; what actually protects the work is the license and never shipping a secret.

- **Plato is told what the editor thinks of a file it just changed (D49av, Tier C item 1).** After a
  successful write it collects the language servers' errors for the files that call changed, keeps
  the ones **new since the write**, and appends them to the tool result — so the model learns in the
  same turn that it broke something. **The rule that shapes it: the ABSENCE of diagnostics is not
  evidence of correctness.** `getDiagnostics` answers `[]` for a clean file *and* for one no server
  has ever looked at, so the host records one of three states (clean / found N / **not analysed**), a
  timeout counts as not analysed, and it never appends on a guess. **A language server only reports
  on a file the editor is SHOWING** — measured: merely writing or opening one gives nothing, showing
  it gives the errors at once. So collection tries the **quiet route first** (`openTextDocument`,
  short wait — a window whose servers answer on open never has its editor touched) and only then
  shows the file as a preview tab and puts the view back **by name** (the chat panel is re-revealed;
  restoring "the last text editor" is the wrong signal and once left a file in front, which broke
  every later field case). **Verified end to end: case 11 has the model told about two deliberate
  errors, and the whole scripted suite passes** — eleven cases when this landed, the whole suite now. The
  notice says when a file had to be shown.
  `scripts/field/README.md` carries the measurements.
  **Since 2026-11-11 the notice is bounded (D49cy):** a language is asked **once per session**, one
  line is posted per language per run that counts the files it could not check, and the three
  states are unchanged — an unanswered language is still **not checked**, never clean. **In Visual
  Studio this is a recorded limit:** the bridge never reports language-server diagnostics, so every
  language there goes blind after its one line. That pre-dates D49cy and is quieter, not fixed.

- **The secret deny-list had never been in the repository (D49au, found 2026-09-25).**
  `.gitignore` carried a bare `secrets.*`, meant for local secret files, and it matched
  `packages/core/src/security/secrets.ts` — **the module implementing the deny-list**, imported by
  six others including the package barrel. Never committed, once, in the whole history: **a fresh
  clone could not build, and the most safety-critical file in the product had no history or
  review.** The glob is replaced by named files and the module and its test are added to the working
  tree, and **the founder staged both files on 2026-09-26**, so they are tracked from the next
  commit and a clone builds again. **The rule: an ignore pattern must not be able to match source.**
  Found by listing ignored-but-present files — the one check that sees a file the repository does
  not have.

- **The CLI offers the mode request, and its mode is read live (D49cc, 2026-10-21).**
  The extension's `request_mode` has the terminal equivalent D49cb left open: a live
  `getMode` on `ExecuteOptions`, a `RunSink.requestMode` the TUI implements, the
  `mode` card with Stay as the default, the extension's cap and copy, and both
  record events emitted by `executeTask`. **`plato -p` and `--plain` still do not
  offer the tool** — neither can draw a card, and a request that can only be
  refused is a lie.
- Location: `/Users/ai/Desktop/plato`. Canonical remote
  `https://github.com/Applivity/plato` (**public since 2026-11-02**, under the
  `Applivity` organization, default branch `main`). The earlier `applivity-com`
  user account and its URL are gone; that path returns 404.
- Monorepo (pnpm workspaces): `packages/core` — the engine, v0.1.0, **no VS Code
  imports** — `packages/vscode` — the extension shell, **v0.26.6 prepared, 0.26.4 live** — and
  `packages/cli` — `@applivity/plato` `0.1.0`, **built through M5 and publish-ready**
  (phase 2 opened 2026-10-21; D49bw–D49by).
- HEAD = **d97725d — D49bu + 0.26.4** (the shipped artifact is minified, and the render suites
  now test those bytes). **Uncommitted on top of it: the CLI (`packages/cli`) and D49bz** (the
  `.gitignore` search switch in both hosts, the live tool trace, `doctor`'s last-run report, and
  the `0.26.6` VSIX). Committed behind it: **D49bv** (Apache-2.0
  with a private repository), **D49bt** (MCP has a Settings section and its config moved to
  `~/.plato/mcp.json`), **D49bq–D49bs** (the activity bar, the lean VSIX, and the owl), **D49bb**
  (a protected file reads with its values masked), **D49ba** (Simplified Technical English), and
  **D49az** (undo), on top of **D49av** (editor diagnostics) and **D49aw** (a run bounded by
  repetition). **Tier C is complete** and Phases 0–6 of the agent capability plan are done
  (roadmap in DECISIONS **D49**). Push stays with the founder.
- **A read-only shell command runs with no approval card — in `plan` and `edit` (D49an,
  D49ao).** In `plan` that is a change of character, not just convenience: **plan is no
  longer "runs nothing", it is "changes nothing"** — no write tool, and a command the
  allowlist passes cannot write by construction. An
  **allowlist**, not a "does this write?" guess: `ls`, `cat`, `grep`, `rg`, `find`, `diff`,
  `wc`, `tree`, `file` and the read-only `git` subcommands (`status`, `diff`, `log`, `show`,
  `blame`, …) run unasked when given **plain words**. Refused, and each for a reason that
  matters: **shell syntax** (`; & | < > $` backtick, parens, newline — one command cannot
  become several), **globbing** (`* ? [` — `cat *.properties` would name no secret and read
  one, which is the deny-list's one bypass), and **anything leaving the workspace** (`/`,
  `~`, `..`). **A background command is never auto-approved** (`run_in_background` starts a
  process that outlives the turn, and `kill_shell` is denied in `plan`, so it would be
  unstoppable from that mode). **The tool test keeps the widening exact** — anything that is
  not the `shell` tool keeps its own verdict, so a `deny` for an MCP tool is never upgraded.
  The secret refusal fires first — a command naming a protected file is refused outright with
  no card. **Still gated on purpose: `npm test`, `./gradlew`, `node` and every run script** — a
  build file runs arbitrary code, so **a run still stops before it runs your tests**; the
  fix would be a per-project allowlist the user writes. **Residual risks are in D49an** (a
  symlink defeats the lexical check; `git status` may touch `.git/index`) — read them before
  widening the list.
- **There are THREE modes, not four (D49ak).** `act` was merged into `edit`, so `edit`
  asks for every command instead of denying the shell. **`plan` denies every command that is
  not read-only** — not "asks": an unrecognised command is refused outright rather than offered,
  because `plan` draws no card for a command (D49ao). **`plan` is a mode without cards for WRITES,
  not a mode without cards** — an earlier wording here said "plan shows no cards", which is false and
  was falsifiable in one keystroke: **`web_fetch` still ASKS in `plan`** (its rule is checked before
  the plan branch, and a test pins it), and three more cards are raised in `plan` because they are not
  mode-gated at all — the **question card** (`ask_user` is allowed in `plan` on purpose), the **stuck
  card**, and the **reveal card** for a protected text file (D49bc, `auto` included). Read the
  correction in D49ao before repeating the generalisation. **`auto` fetches without asking** — the founder's call, amending D49p. **Any doc or comment that still
  lists four modes is stale**; the two architecture documents keep their bodies verbatim
  by design (D48) and carry superseded-map rows instead.
- **A mode switch is now recorded as a structured event, and the line says when it applies (D49ca).**
  `mode-changed` carries `from`, `to` and the click's `at`; it is emitted at the click during a live
  run, and held until after the next run's header when no run is live — so a switch made *between*
  runs is in the next record rather than nowhere. The chat line now reads *"applies from the next
  tool call"* (live) or *"applies from your next message"* (idle); the second is the expectation a
  customer lacked when they switched and waited for a finished run to continue. **The model is still
  not told the active mode (D49bk), and an idle switch still does not auto-resume** — both are
  recorded in D49ca as the founder's call, not oversights.
- **The mode is read live at every tool call, and it is now remembered and recorded (D49bj).**
  The live read is deliberate and old: the mode is not snapshotted at run start, so a switch takes
  effect on the model's **next tool call**, in the same turn — this is the fix the founder's own
  act→edit switch forced in M1. The picker is never disabled and the host accepts a switch at any
  moment. **What D49bj added is the two halves that were missing.** It is **stored** beside the log
  and the title (validated on the way in — a stored value is a boundary, and an unrecognised one
  would reach the permission table and deny every tool) and sent on the restore payload, because the
  view starts at its own default and would otherwise overwrite the stored mode in the UI on every
  reload while the host ran the real one. **And the record names it twice:** the run header carries
  the mode the run **began** in — a **required** field on `run-started`, so a forgetful emitter is a
  compile error — and a mid-run switch is pushed into the conversation and emitted as a notice on the
  run's bus. The header field means **what the run started under**, never what it ended under; one
  field claimed over the whole run would be wrong about every write made before the switch. **Two
  facts stay as they are, deliberately: a card already on screen is NOT reconsidered when the mode
  changes** (the user is the one clicking, and auto-answering it would grant an approval they never
  gave), **and the model can ASK for a looser mode mid-run** (*"switch to auto"*) since `auto` is live
  — it still needs the user's click, and there is no mode tool and no setter, so a model can ask,
  never switch. Freezing the mode for a run's duration was rejected: it would undo the live switch.
- **A mode change never goes on a question card; the honest channel is `request_mode` (D49bk, made
  real by D49cb).** **D49bk closed the question card** because its answer travels back to the model
  as a tool result: a card reading *"switch to auto?"* would return **"Yes"** to a model whose mode
  was unchanged, telling it the user agreed to something that did not happen. **D49cb then made the
  request real**, which is the condition D49bk left: the model calls `request_mode` with a target and
  a reason, the **host** draws a card (*Switch to edit* / *Stay in plan*), and only the user's answer
  changes anything. On a yes the host switches, records `mode-changed` with `via: request`, tells the
  picker (`mode-state`), and returns a tool result naming the mode now in force — so the run continues
  in the new mode without a stale belief. On a no the mode stays, the decline is recorded and shown,
  and the model is told not to ask again; **three requests per run** is the cap. **Cancel and panel
  close answer no**, like every parked card. **The tool is offered only to a host that can draw the
  card**; the CLI does not yet, so it keeps the prose-only fallback and the prompt does not name the
  tool there. **The prompt still does not state the ACTIVE mode at run start** — the model learns it
  from a refusal, or now from the result of its own approved request. Full evidence, including the
  real-model runs, is in D49cb; the stale-label defect the first real screenshot caught is recorded
  there too.
- **The 2026-09-23/24 repairs are history, and PROGRESS is their home (D49r–D49ag).** They were a
  long run of real-use faults found by running Plato on the trial ground below, and this file used
  to narrate all of them — which is the duplication D48 exists to stop. **Two changed the product's
  shape and are worth reading first if you are picking this up cold: D49aa — the chat log is
  append-only and compaction is a request, not a deletion — and D49ab, which deleted the turn cap**
  (its replacement is D49aw, in "Current state"). The traps those repairs left behind are recorded
  where they belong, under "Critical gotchas".
- **A protected file was readable by naming it plainly in a shell command (D49ai).**
  `isSecretPath` matches a whole string after taking its **basename**, so
  `cat app/keystore.properties` was refused while **`cat keystore.properties` ran** — and
  the spelling that read the file is the natural one, because the proving-ground repo
  keeps it at the **root**. `shell` is `allow` in `auto`, so nothing asked. **Checked in
  TWO places, and both were blind:** the executor (`shellTool`, the guarantee) and the
  loop's pre-flight (`secretRefusal`, the courtesy — it refused nothing, so the approval
  card never named the file). Both now use **`mentionsSecretPath`, a token scan**:
  `echo do not commit keystore.properties` is refused, while `grep -rn "secretsmanager"
  app/src` and `./gradlew assembleRelease` are not, so the guard does not fight the model
  over words instead of files. **Best effort and recorded as such** — a command built to
  evade a text check still can. **Where the real gate is has changed since:** in `edit` the
  approval card covers everything that is not a read-only command (**D49an**), and `auto` has
  no card at all — which is why the globbing refusal in that same entry matters.
  **`todo_write` is exempt** from that scan, because its arguments are the model's own
  words about work it intends, not an instruction to open a file — do not "fix" that
  exemption without reading D49ai, and note a test asserts the pairing (the same words in
  `read_file` and `shell` still refuse).
- **The agent writes its plan down and the user sees it (D49ah, Phase 6).** `todo_write`
  **replaces the whole list on every call** — a delta protocol lets the model's picture and
  the real list drift apart silently. **The tool's result IS the rendered list**, the same
  string the panel draws, which is what makes the phase's claim checkable: a loop test pins
  that **the model is handed its own plan back on the next turn**. It is a **META tool
  beside `ask_user`** — allowed in every mode, never approved, because it touches no
  workspace and no network and **`plan` mode is where writing the plan down is the whole
  job**. **A malformed plan is refused, never guessed at** (an unknown status gets a
  correction, not a coerced item; an over-long item is refused, not truncated). The plan is
  a **log row drawn where it was set**, so a replan adds a card rather than rewriting one,
  and a reload rebuilds them from the log — **no new bus event was needed**, since the shell
  already receives every tool call's arguments. **The rule a user lives with: state is
  legible WITHOUT COLOUR** — completed struck through, in-progress heaviest, a distinct
  glyph per state.
- **The questions panel NAMES its questions as tabs (D49aj; the labels replace the
  numbers, D49bd).** The card said *"Question 2 of 3"*, which tells the user how many
  questions there are and nothing about **which are already answered or how to reach
  one** without stepping through every question before it. The strip shows the whole
  set, marks an answered question on its own tab, and jumps on a click. **Each tab is
  named by the question's `header`** — one or two words the model writes, naming the
  decision (*"Contract"*, *"Test runner"*) rather than the topic — and **a question
  with no header keeps its number**, so the field is additive and can only improve a
  card. **The strip wraps to a second row** rather than clipping when the names are
  wider than the panel. **Three states, and colour is not the only cue** — active
  filled, answered outlined, untouched grey. **`← Back` was already there and is
  unchanged**: it restores a prior answer including free text, pinned by the `question`
  render suite since D49y, and the tabs do not replace it.
- **A question may be multi-select, and the model asks for it (D49al).** Set
  `multiple: true` on a question and the card draws **checkboxes** instead of radios;
  the user picks several, and the answer travels as **one `"; "`-joined string per
  question** — so the transport, the callback signature and the transcript are
  unchanged. **The tool result reads `Answers:` for a multi question and `Answer:` for a
  single one**, because a string of labels is otherwise indistinguishable from one
  answer containing semicolons. **The shape is the affordance** — box for multi, circle
  for single — and the fill carries the same state, so neither reading rests on colour.
  **Free text joins the picks rather than replacing them.** **The card is kept small on purpose (D49am):** a question
  carries **2-3 options**, never more, and one call carries **1-4 questions** — the founder's
  call, *"we don't want to overwhelm the users."* The free-text *Others* row is added ON TOP of
  the declared options, so 3 options are 4 rows on screen. **How many boxes may be ticked is
  unlimited.** A ceiling binds only the model, which may offer fewer; the card renders whatever
  arrives.
- **The question card is recorded in the log like the cards around it (D49bg).** **Two counts, and
  they are not the same count:** four cards were **recorded** — approval, stuck, undo and reveal —
  and four cards **park a run**, meaning each holds a promise the loop is `await`ing — approval,
  **question**, stuck and reveal. The undo card is the difference: it is raised between runs and keeps
  no resolver. The question card was the only parked card missing from the log, so a reload took it
  off the screen while the host stayed parked on a promise nothing else could resolve. It now writes a
  `question-open` row (carrying the questions,
  **`multiple` included** — a restored card that lost that flag draws **circles where the live card
  drew boxes**) and a `question-done` row, and **the answer is in the log too**: one `You: <question>:
  <answer>` row per question, worded like the view's own echo, because a fold used to summarise a run
  in which the user appeared to have said nothing. **Cancel writes no echo row on purpose** — the
  user answered nothing. **The `recommended` flag renders as ` (recommended)` after that option's
  label**, for single-answer and multi-select questions alike, and it is **advisory only** — nothing
  is pre-selected (a deliberate choice: the marker is the whole feature). **Core resolves the model's
  string against its own options before the card sees it (D49bh)** — ignoring surrounding whitespace
  and case, and **only ever finding the same option or none**, never a different one — and the
  question is **asked either way**, so a recommendation that names no option loses its marker and
  nothing else. A genuine miss is **recorded as a notice on the run**, because the model writes the
  recommendation and the options as two unrelated fields and can abbreviate its own label — **and
  that notice reaches the model too late to fix the question it is about**, since the ask tool's
  result *is* the user's answer; the run is parked in between, so the model is first told anything
  when the answer comes back. **A question is NOT time-bound**: the run waits until the user answers,
  cancels, or VS Code closes, and nothing auto-picks the recommended option.
- **`web_fetch` sends nothing without consent, and that is enforced by a KIND
  (D49p).** `net` is the only tool kind that returns `ask` in **every** mode,
  `auto` included — egress cannot be un-sent. **An approval covers ONE HOST**:
  session approval is keyed **`tool:host`**, not on the tool, so "approve all
  requests to `docs.example.com` this session" cannot widen to every later host
  (keyed on the tool it could — a hole that already existed). **Redirects are
  followed, and every hop is validated.** The request is issued with
  `redirect: 'manual'` so the HTTP layer cannot follow anything itself — the walk
  is ours, bounded at 5 hops, or no hop gets checked. **A hop onto a private,
  loopback or link-local address is REFUSED**, while **a URL the user was shown
  and approved is never refused on its address** — the card prints what the
  address means instead. That asymmetry is the decision: a hop is chosen by a
  *page*, so consent does not cover it; consent covers what the user saw. **The
  check is literal**, so a *name* that resolves to a private address is followed —
  recorded, not implied. **The domain allow/deny lists were DELETED** (2026-09-21):
  they could only ever subtract, because `web_fetch` always asks, and other agents
  ship no such UI. Do not re-add them without reading D49p. **Script and style
  bodies are removed WITH their contents** — tags alone would leave a page's
  JavaScript in the prompt as prose. **`web_search` does not exist and must not be
  added without reading D49p**: Anthropic's server-side search needs no key, but
  it runs inside the API call, so **no approval card can fire** — it would break
  the always-ask rule.
- **A model the user unchecked is not the model to run (D49x).** `pickEffectiveModel`
  (core) is the one rule: a ref is kept only if the connections still **offer** it.
  Asking whether the ref's **connection** existed was the defect — a deselected model
  satisfies that, and a key scoped to a model list answers **403** for a name it does not
  allow, so a stale selection is a failed run and not a no-op. A **sibling on the same
  connection** is preferred over the first available model, because losing a model is not
  a reason to change vendors, prices or keys. **The picker now writes `plato.model`**: the
  composer and the Duo/Academy doer selects are the only model controls in the product,
  and they used to write memory only, so every reload reverted to a setting with **no UI**
  — which is how a hand-set model kept reappearing.
- **A model writes a two-level document, so style the rungs it uses (D49af).** A real report was
  a single second-level heading for the title and a **third-level heading for every section** —
  so the third rung carried the whole visible structure while the first and second were dead
  weight. The reply heading ladder is **21 / 19 / 17 / 15px** against 13px body, deliberately
  compressed: **prominence for the levels in use beats hierarchy across levels that never
  appear.** **The lesson is about tests, not sizes:** the suite pinned `h1` and `h2` and the
  document used `h2` once and `h3` three times, so the assertion that mattered did not exist and
  a fix passed while the page still read flat — **assert the rungs the document uses, not the
  rungs the stylesheet has.** Same failure as a cap no test described.
- **The worker prompt demands per-claim evidence, and it is MODE-INDEPENDENT (D49ae).** Every
  factual claim about code must be **observed** (you ran it), **read** (name the file and line),
  or **inferred** — and inference must never be written in the voice of observation. A **third-party
  library's edge-case behaviour** is named as the high-risk case, because that is where confident
  recall is wrong; a real report was wrong about `SimpleDateFormat` while its report-level caveat
  covered a different thing. **A tool you do not have limits what you may CLAIM; it never licenses
  a guess — the prompt says so in those words and a test asserts them.** The founder rejected the
  alternative ("use `act` when verification matters") because it made accuracy a function of the
  mode. **Do not reintroduce mode-dependent accuracy claims.** Two riders: a fix must name the
  assumption it rests on, and a findings-then-fixes task gets its findings written out **before the
  first edit**.
- **There is NO turn cap (D49ab).** `MAX_TURNS = 40` is deleted, and `reason: 'cap'` now
  means exactly one thing — a **truncated answer**. **The run ends when the model stops
  calling tools**; that is the whole termination rule. The bound arrived under D22's
  delegated mandate for `auto` and was applied to every mode, where an approval card was
  already the backstop — it cut a working `edit`-mode run at two-thirds after eleven
  approvals. **Do not re-add a step count:** turns bound neither money nor time, and a
  user-facing `$/turns` budget was already built and removed as unrequested (D49h).
  **CLOSED (D49aw):** in `auto` nothing stopped a model that looped without concluding, and
  that is now bounded by **repetition** — the same call returning the same result, and turns
  in which nothing succeeded. The replacement keeps the lesson the cap taught: it counts
  **wasted effort and resets on any success**, so a long working run is never cut. See the
  current-state entry above. Two tests pin the absence of a turn count (one runs 55 turns);
  **deleting the cap broke no test because no test had ever described it** — and the D49aw
  bound then broke that 55-turn test, because its stub issued the *same* `read_file` 55 times
  with identical results. The bound was right and the stub was wrong; it now advances a plan,
  so the test proves **both** claims at once.
- **The chat log is append-only; compaction is a REQUEST, not a deletion (D49aa).** The log
  is the user's transcript and the request is what the model sees — they used to be the
  same array, so a fold that rebuilt the request from a summary also deleted the
  transcript. **A fold now writes one `compact` row at the cut and removes nothing**, and
  `historyFor` already treated the newest such row as the boundary of the model's memory.
  **Never reintroduce a log rewrite here** — `applyFold` is the only write, it is in core,
  and a shell-side test asserts it does not shrink the log. The rules live in
  `packages/core/src/runtime/chatlog.ts` (`planFold` / `applyFold` / `requestFromLog`)
  **because the shell has no unit tests and this is a data-loss path**. The summary is
  **not printed** — it is the model's memory, not a document for the reader. The display
  cap leaves a `trim` row, and says so differently if it took the summary.
  **`LOG_MAX` is 400 ENTRIES, not messages** — every completed tool call is one row.
- **A tool row records what the call was FOR, never what came back (D49ag).** The row
  carries a **digest** — `digestToolCall` takes the salient argument *by tool name*
  (path / grep pattern / shell command / URL) and never dumps `args`, because `args`
  for `write_file` is a whole file body and for `apply_diff` a whole diff. **Never let
  a result into the digest**: that rebuilds the weight compaction exists to shed, and a
  test pins it with a 50,000-character body. Both readers of the log consume it — the
  fold (`buildFoldPrompt`, which is **in core because the shell has no unit tests and
  this is the half that decides whether a fold records the work**) and `requestFromLog`,
  which carries the tail's digests as a `[tool activity — what Plato ran]` turn. A row
  with **no** digest is skipped, so a log written before D49ag produces a byte-identical
  request. **The display is deliberately unchanged** — the digest is the model's memory,
  not a new chip. Measured: tool results were **80.8%** of a 78-turn run's final request,
  and before this the fold could see none of them. **Confirmed in real use the same day:**
  asked *"which files did you read?"*, Plato went from *"that detail isn't in my current
  context"* to the full list with **0 tool calls** — see D49ag.
- **There is one model list per connection, and nothing can be ticked out of it (D49z).**
  Every model a provider returns is eligible and appears in the chat picker, in the order
  stored. `resolveOfferedModels` (core) is the one read rule and it prefers the **wider**
  of the two legacy fields — `allModels` over `models` — so a config narrowed while the
  tick boxes existed offers everything with **no migration and nothing rewritten in the
  user's settings**. Do not add an enabled/disabled concept back: it is what allowed a
  stored model reference to outlive its model, and **every Duo/Academy member holds one**,
  validated only for shape — the 403 would land mid-run. `plato.model`'s `models` schema
  description says so. **Ordering the list (drag or arrows) is a recorded backlog item,
  not an oversight** — read the PROGRESS backlog before building it.
- **Never measure a hidden element.** A `display:none` node reports `scrollHeight` **0**
  and a zero `clientWidth`, so a fit that runs while the node is hidden collapses it to a
  sliver or wraps every character. The question card's answer box (D49y) starts hidden
  behind its *Others* radio, so the fit runs where the row is already in the document —
  and a render suite pins the restored-answer path, which is the one that got it wrong.
- **Plato does not cap a model's output below its own limit (D49w).** `maxTokens` comes
  from `resolveMaxOutput` — the provider's advertised limit, the catalog, or a conservative
  8,192 when nothing knows the model. **There is no Plato-invented ceiling.** One used to
  exist (16,384) and truncated a real run at exactly that number after it had spent the
  budget thinking. A single turn can now cost more; that is the model the user chose.
- **A `settings` payload must not move the view (D49v).** The host sends one after any
  connection change, some after a network round trip — so moving the view for one yanks
  the user out of the chat mid-click. Only a payload marked `open: true`, which answers a
  request, may open Settings. **Test fixtures that stand in for that reply set
  `open: true`** (`S()` in `scripts/render/plib.mjs` already does).
- **The environment must never choose Plato's endpoint or lend it a credential (D49u).**
  The Anthropic SDK defaults `baseURL` to `ANTHROPIC_BASE_URL` and `authToken` to
  `ANTHROPIC_AUTH_TOKEN`. Plato passed **only `apiKey`**, so a machine with those set
  had every Anthropic connection redirected to whatever the variable named — the founder's
  LiteLLM proxy — while an ambient token rode along on every request. **Both are now
  passed explicitly** (`baseURL: baseUrl ?? public Anthropic`, `authToken: null`).
  **A connection's own base URL still wins** — that is user-visible configuration. **When
  adding any SDK: set every credential and endpoint option deliberately**, or the library
  will prefer the environment over the app's own settings and the call site will read as
  if it had passed what it needed. `createProvider` must not drop `baseUrl` per kind.
- **A model's context window comes from the CONNECTION, and from nowhere else (D49t,
  D49bf).** `LoopOptions.advertised` carries what the connection reported, and the ring and
  the RUN resolve through one rule, `resolveMaxContext`. **The shipped catalog used to
  supply a window for well-known names; that table is GONE** (founder, 2026-10-06) — a
  hand-maintained window is a claim about a machine Plato is not talking to, it rots when a
  name is re-released under a different limit, and it is exactly the number that decides
  when a long session is folded away. So the rule is now simply **believe the connection**.
  `null` still means unknown and the UI still says "ctx unknown" rather than printing an
  assumption as a fact (D26c); what compaction *assumes* in that case is a separate number
  with its own home, `DEFAULT_CONTEXT_WINDOW` = **128k**, in `runtime/context.ts` — raised
  from 8,192. **`resolveMaxOutput` still takes the SMALLER of catalog and connection**, and
  the asymmetry is deliberate: a too-high output request is a hard 400 the user cannot miss,
  while a wrong window only changes when Plato folds. One is a mistake, the other is a
  preference. Discovery runs automatically before a run (5 s bound, 24 h staleness) instead
  of waiting for "Fetch models". **`max_tokens` is NOT a window** — it is the output cap; it
  used to be read as one. **LiteLLM reports sizes only on `/model/info`**, which is
  implemented but **unverified against a live LiteLLM**. Ollama and llama.cpp runtime
  windows are not read at all.
- **A tool result must answer a tool call, so compaction may not cut inside an
  exchange (D49r).** `compactionSplit` sliced by COUNT alone, so a cut landing inside
  a tool exchange stranded the results with no `tool_calls` above them — and a strict
  server rejects that outright rather than guessing. **This killed the first real run**
  (`openai HTTP 400: Messages with role 'tool' must be a response to a preceding
  message with 'tool_calls'`). The cut now walks back until the kept tail can stand
  alone, keeping fewer messages than asked. **Anthropic enforces the same rule**, so
  this was never OpenAI-specific. **Related, FIXED by D49bf:** a model outside the old
  catalog was assumed to hold only **8,192 tokens**, so compaction fired very early for any
  LiteLLM group or custom model. It is now **128k** — see the bullet above, which also
  states the trade that came with it.
- **Images can be attached, and the rules around them are not obvious (D49n/o).**
  A new `image` member on `CanonicalContent` (`ImageMime` = the four types both
  wires accept; base64 with **no `data:` prefix**). **The MIME is sniffed from the
  BYTES, never the extension**; the *name* only decides whether to try. **Never
  put base64 on the bus or in a prompt** — the transcript writes every event
  verbatim, and the token estimate for an image is a flat constant because
  chars/4 over base64 would price a 1 MB screenshot at ~350k tokens and make the
  compaction trigger fiction. **The OpenAI adapter drops an unknown block
  silently** (it guards each block explicitly), so a new content member must be
  checked there as well as in the Anthropic fallthrough. **Amended 2026-11-11
  (D49dd):** the workspace containment below is the rule for tool calls the
  model makes. A file the **user picks by hand** may be anywhere on disk; the
  picker stores its absolute path, re-reads it at send, and shows only the base
  name. The deny-list, the byte cap and the byte sniff still apply, and a
  relative `..` path is still refused.
- **A file tool may only touch the workspace (D49k).** Before it, **no tool
  enforced this** — `write_file {path: '../../../../tmp/x'}` created a file
  outside the root, and in `auto` mode writes need no approval. The rule lives in
  `security/paths.ts`; the executor resolves every path argument through one
  choke point, and the loop also refuses before asking for approval (the
  executor is the guarantee, the loop is the courtesy). **`pathArgsOf` is the
  single source of truth for which argument is a path** — do not add a
  path-taking tool without adding it there. `shell` is deliberately NOT covered.
- **The tool surface grew (D49l/m).** `grep` takes `regex`/`glob`/`mode`/`limit`
  and is **literal unless `regex: true`**; new `glob` (find files by name — a
  pattern with **no slash matches the basename**, so `*.ts` works at any depth);
  `list_dir` takes a path; `apply_diff` takes a per-block `replace_all` (**it
  needs split/join, not `String.replace` — `$&` in a replacement would be
  substituted**); new `apply_patch` is atomic across files; and `shell` takes
  `run_in_background` with `bash_output`/`kill_shell`. **`decide()` denies a tool
  with no kind in every mode**, so a tool must be added to `TOOL_KIND` (tsc
  enforces this) *and* declared in `schemas.ts` (a test enforces the other
  direction).
- **Background shells stop when the run ends (D49m).** There is no UI that lists
  them, so an orphan would be invisible and unstoppable. `kill_shell` signals the
  process **group** — killing only the shell orphans whatever it spawned.
- **The reply now streams (D49j).** `TurnRequest.onDelta` is optional; absent, the
  adapters make the blocking call exactly as before, so every test fake and the
  compactor/observer are untouched. **The assembled `TurnResponse` is IDENTICAL
  either way** — streaming changes only *when* the text is visible. The Anthropic
  path uses `messages.stream()` + `finalMessage()` and maps through the same
  `mapMessage`; the OpenAI-compatible path rebuilds the non-streaming JSON shape
  from SSE and maps through the same `mapResponse`. **Three things not to
  re-derive:** the loop keeps a **fresh text accumulator per attempt** (a shared
  one turns a retried turn into `"HelHello"`); the **content-type guard** is what
  stops a server that ignores `stream: true` from returning a silently empty
  answer; and the host's streaming text is a **preview that a committed block
  supersedes** (never appended to, or the turn's text shows twice). `onDeltaText`
  gets the text **so far**, not the newest fragment. Deltas deliberately do **not**
  ride the bus — `transcript.ts` writes every event verbatim.
- **A transient provider failure no longer ends a run (D49f).** The worker turn
  retries 429 / 5xx / transport failures with backoff. A 4xx other than 429 is
  *not* retried — it would fail identically. **Caveat:** the retry notice is
  emitted on the bus, and bus `notice` events are **log-only** — the extension
  never `send()`s them — so it is visible after a reload, not during the run.
  Recorded in the PROGRESS backlog with the reason it is not a one-line fix.
- **The stable prefix is cached (D49g).** The system prompt and tool schemas are
  marked cacheable. **`inputTokens` is a TOTAL** (Anthropic reports it net of
  cache, OpenAI gross) — do not map either straight through, or the context ring
  and the cost will disagree between providers.
- **Cancel now aborts the call in flight (D49i).** `RunController.cancel()`
  aborts a signal threaded through `TurnRequest` to both HTTP layers. **An abort
  and a transport failure look identical** (status `null`, which is retryable),
  so both the retry policy and the loop's catch have to special-case it — a
  cancel must never be answered with retries or reported as a failure.
- **The render suites now FAIL THE PROCESS on a failed assertion (D49a).** Until
  D49a they could not: `check()` only logged, and no suite set `process.exitCode`,
  so a suite printing `FAIL: 12` exited 0 and the run still ended **ALL RENDER
  SUITES PASS**. Treat any "ALL RENDER SUITES PASS" claim older than D49a as
  evidence of *no uncaught exception* only — not of passing assertions.
- **The tool surface changed this phase (D49b–d).** `write_file` always writes an
  existing **empty** file and needs `overwrite: true` to replace a non-empty one;
  `read_file` takes `offset`/`limit` and never truncates silently; and a provider
  failure now arrives as a typed `ProviderError` carrying the HTTP status.
- **What Plato is: a personal pair-programmer that never pollutes the shared
  repo.** Everything Plato owns lives in a flat `~/.plato/`: `ACADEMY.yaml` (the
  council), `DUO.yaml` (the Duo philosopher), `mcp.json` (MCP servers — JSON, the
  ecosystem's shape, D49bt), `PLATO.md` (global
  default), and `runs/<project-key>/` (transcripts; the key is an 8-char sha1 of
  the workspace root). The repo is only ever **read**: `<repo>/PLATO.md` (project
  override, materialised by `/system-prompt`) and `<repo>/AGENTS.md` / `CLAUDE.md`.
- **Product model (D45a-3/4, D47e): one worker + N philosophers.** Solo / Duo /
  Academy are the *same* worker with 0 / 1 / N philosophers watching and steering;
  cap is 5. The acting agent is "**Plato**" in all user-facing copy ("worker" is
  the internal term). `ACADEMY.yaml` carries **philosophers only** — Plato is
  always the doer — and the doer model is one session-wide value with two views
  (the composer picker and the `Plato's model` select). **Never add a per-member
  *behavioural* field back (a model, a role override) without also adding a way
  to see it** — D47e removed the worker precisely because a hidden doer could be
  silently changed by a hand-edited file, and the UI could not show the
  difference.
- **Worker prompt join:** project `PLATO.md` > global `~/.plato/PLATO.md` >
  bundled default > `AGENTS.md` / `CLAUDE.md`. Project files are always on when
  present — **file presence is the switch**.
- **Command surface:** Compact · History · System prompt.
- **Duo + Academy are edited entirely from the Settings UI** (D47), with the yaml
  as the single store and two-way sync: edits write the file, and a host file
  watcher over `~/.plato/{DUO,ACADEMY}.yaml` re-reads external edits. Editing
  creates the file; a missing `DUO.yaml` runs the built-in Aristotle default.
- **MCP is configured from Settings, not only from a file (D49bt).** `~/.plato/mcp.json`
  holds the ecosystem's `{"mcpServers": {...}}` shape, parsed with `JSON.parse`, so a
  block copied from any server's README works as it stands. Settings has an **MCP servers**
  section that lists each server with its state, opens the file, and offers a per-server
  enable/disable switch. **Unknown keys are KEPT, not rejected** — other clients write
  `type`, and refusing them would refuse a config copied from the tools Plato imitates.
  **There is NO editor schema for that file, and adding one back will not work:** three
  deliveries were measured in a real window and all failed — VS Code reports a schema as
  configured while loading none, because `jsonValidation` and `$schema` resolution are
  workspace-relative. The Settings panel is where the format is explained. **Whether the same
  limit applies to the YAML extension's `yaml.schemas` binding — the one `ACADEMY.yaml` and
  `DUO.yaml` use — is STILL UNVERIFIED:** the field harness's VS Code has no YAML extension, so
  it cannot be tested there, and PROGRESS has carried that as unverified since 2026-09-17.
- **MCP servers start only outside `plan` (D49bt).** `plan` denies every MCP tool, so the
  servers are not started there at all; a plan run leaves the panel showing the last run
  that did start them. The tool surface names them `mcp__<server>__<tool>` (double
  underscore) — a single one collided silently because server names may contain it.
- Git identity: commits use `0xukhan <umair@applivity.com>`, set globally on
  2026-11-24 and again in this repo. It replaces `plato-dev <plato@local>`, a
  placeholder that was never an account, which is why GitHub credited none of the
  commits made with it. The new address must stay verified at
  github.com/settings/emails, or new commits are uncredited too.

## M4 closeout — the stale blueprint clauses, and what closed them

**This section is a DATED ANALYSIS (2026-09-25), not M4's current status — and its own opening
paragraph had gone stale inside it, which is the defect this file keeps having to repair.** M4 is
**DONE** (2026-09-27; re-verified 2026-09-28). What follows is why the blueprint's clauses had to
change, kept because it is the record of that reasoning. **Read the "BOTH ARE DONE" passage
immediately below for the outcome, and D49at for the detail.**

As of 2026-09-25: M4 was *not* done. Its definition of done was the acceptance test in BLUEPRINT §4,
and **that test had never been run** — no run of it was recorded anywhere in the docs — and **it had
gone stale: three of its five clauses no longer described this product.**

| BLUEPRINT §4 clause | Status |
|---|---|
| "default 3-profile preset (architect → coder → Socrates the observer)" | **STALE** — the product lock (D45a-3, D47e) made it one worker + N philosophers: Solo / Duo / Academy, Plato always the doer |
| "a small bug fix or feature across 1–3 files" | **stands** |
| "the observer intervenes at least once meaningfully" | **STALE as written** — it measures chattiness, so a philosopher who correctly stays quiet fails it. Assert the observer path is LIVE and its activity reported; do not require an intervention |
| "stays within its budget cap" | **VOID** — D49h built a budget cap and removed it the same day as unrequested, and D49ab deleted the turn cap. The clause contradicts a recorded decision |
| "`./gradlew` verification passes" | **NOT RUNNABLE HERE — dropped by the founder's decision (2026-09-24)**, see below |
| secrets never reach a model | **stands, and was sharpened twice.** **D49bb (2026-09-28):** the file now reads with its values masked, so it is the **value** that never reaches a model. **D49bc (2026-09-28):** the values DO reach a model when the user answers a card that states the cost — so the clause is *"only through a card the user answered"*, because "never" would pass by forbidding the card that replaced the refusal. D49ai (2026-09-24) closed a hole in the name check |

**The founder's decision (2026-09-24): drop the build clause for now**, and record the
toolchain as the prerequisite it is. **Verified that day: this machine has no JDK, NO Android
Studio, and NO Android SDK** — so `./gradlew` is not a missing binary but a build with nothing
to build against. That is the same gap that left the `DateHelper` reason unverifiable. **The
prerequisite to restore the clause: a JDK plus the Android SDK command-line tools and
platform.** Until then the test verifies a change by reading, and says so.

**M4 is now TWO things (restated 2026-09-25), and BOTH ARE DONE (2026-09-27).** The trademark sweep
(D16) and the license decision (D19) **left M4** — they gate a *publish*, not a milestone, and Plato
is still in development. The license is now decided (Apache-2.0, D49bv); the trademark sweep remains
the **publish gate** — see its own section below, and "Open work" for everything else that is not
done.

1. **The acceptance test is RESTATED (D49at) and now EXECUTED — 8 of 8 clauses pass.** One command
   runs it: **`node scripts/field/acceptance.mjs --run`** drives the field harness (every scripted case)
   and judges each clause, exiting non-zero unless every one passes. Pass the `--run` flag or run the
   harness yourself first; the judge reads `tmp/field/last-manifest.json`. **Two witnesses per
   clause**, deliberately: the spec reports what it saw on **screen** and the judge recomputes the
   **transcript** verdict independently, because they are wrong in different ways.
   **Running it corrected the test itself in three places**, each recorded in D49at: clause 6 had
   **no witness at all** (no case touched `web_fetch`), clause 6 was **stale** (it demanded that
   `web_fetch` ask in `auto`, which D49ak's amendment of D49p had already changed), and clause 4's
   recorded gap is **closed** — a harness case now runs a **Duo** team and asserts the closing line
   reports the observer, still without requiring an intervention. **Falsified**: blanking the
   unfinished-plan note makes case 17 fail, the judge reports clause 5 FAIL, and the command exits 1.
2. **The secret audit is DONE (D49au, 2026-09-25)** — and it found that
   **`packages/core/src/security/secrets.ts` had never been in the repository at all**, matched by
   `.gitignore`'s bare `secrets.*`. A fresh clone could not build. Fixed, and **the founder staged
   both files on 2026-09-26** so they are tracked from the next commit. Everything else was clean;
   D49au records the two residuals.

**What M4 does not claim.** No clause asserts that a change *compiles* — `./gradlew` cannot run on
this machine (no JDK, no Android SDK), so clause 1 is verified by the diff and by reading. That is a
recorded state, and restoring the clause requires a JDK plus the Android SDK platform tools.

Everything else in M4 (packaged VSIX, onboarding, the whole D44–D47 UI series)
has shipped; the code is well past the `0.9.8` that PROGRESS's milestone table
used to claim.

## The publish gate — last, and not before a public release is actually planned

**Not part of any milestone, and deliberately at the end.** The trademark sweep
is the founder's and waits until a publish is real. The license decision is made:
Apache-2.0, with the repository private. **Recorded here so they are not lost,
and explicitly NOT work item 1 of anything.**

- **Trademark sweep (D16).** Note "Plato" is a common noun and an ancient name, so
  it is a **weak mark** — decide whether that matters before spending on it.
- **License decision (D19) — DECIDED 2026-10-20 (D49bv).** Apache-2.0. The
  repository remains private. The VSIX must carry `LICENSE`, `NOTICE`, and
  `THIRD-PARTY-NOTICES.md`. The website says "licensed under Apache-2.0," not
  "open source." The checklist is in `docs/LICENSING.md`.
- **Consequence to keep in mind while building:** the repo stays private until
  the founder decides to open it. The license does not require it to be public.
  Do not call the product "open source" while the source is private.
- **Working record:** `docs/LICENSING.md` holds the audit facts, the two
  publication paths, and the extension/website checklist.

## Environment prerequisites (verified facts)

- macOS. Git 2.50.1 present.
- Node.js v24.19.0 (LTS) via nvm 0.40.7; pnpm 11.23.0 global.
- If a terminal reports `node: command not found`, open a fresh terminal
  or run `. ~/.nvm/nvm.sh` first.
- **No JDK / no Java runtime is installed on this machine.** `java`, `javac` and
  `jshell` in `/usr/bin` are the macOS stubs and fail with *"Unable to locate a
  Java Runtime"*. **This matters for trial runs**, which are Java: Plato cannot
  compile or run what it reviews here, and neither can you — so a Java claim is
  verified by reading or not at all. Opening the project in Android Studio (which
  bundles a JBR) is the only local way to run it. Do not offer `./gradlew` as a
  verification step without saying this.
- Validate the whole repo with:
  `pnpm exec tsc -b --force` then `pnpm -r test` — the unit tests, in packages/core.
- Validate the **UI** separately with the render suites (they need a headless
  browser, so they are not part of `pnpm test`): `pnpm run render` (builds first)
  or `pnpm run render:fast` (reuses the bundle). `pnpm run verify` runs build +
  unit tests + render suites. See `scripts/render/README.md` — every suite fails on
  ANY uncaught page error, and since D49a a **failed assertion also fails the
  command**. That README also says how to **drive** a control (type into it, fire
  its real event, read back the message it posted) rather than only rendering it,
  and why the screenshot is part of the check.
  **The counts live in one place — "Verification loop" below — and these two
  commands print them. Do not copy them into a second place: four copies that
  disagreed is how this file last went stale.**
- Validate the **ACCEPTANCE TEST** — M4's definition of done, and the repo's end-to-end
  check — with `node scripts/field/acceptance.mjs --run`. It packages a fresh VSIX, drives
  every field case through real VS Code, and judges the eight clauses (D49at),
  exiting non-zero unless every one passes. `--run` inherits the launcher's **destructive
  demo-repo reset**; to judge a run you already did, drop the flag. Use `render:fast`-style
  judgement (`node scripts/field/verdict.mjs --case N --last 1`) when you want one case.
- Validate the **provider adapters against the real SDK** with
  `node scripts/smoke-stream.mjs`. The unit tests **mock** `@anthropic-ai/sdk`,
  so they prove the adapter's wiring but not that the installed SDK behaves as
  assumed. This points the real SDK at a local SSE stub via `ANTHROPIC_BASE_URL`
  and checks that deltas arrive separately through `stream.on('text')`, that
  `finalMessage()` assembles them, that streamed equals blocking, and that an
  abort rejects instead of hanging. Needs `packages/core/dist` built
  (`pnpm exec tsc -b packages/core`). Use this pattern for any future claim about
  an SDK's behaviour.

## How the packages connect

- `packages/core` — pure logic, no VS Code imports. Providers
  (`anthropic-native`, `openai-compat`, `errors`, discovery, registry), runtime
  (`loop`, `context`, `bus`, `modes`, `observer`, `transcript`, `cost`,
  `commands`, `workerRole`), plus `format`, `tools`, `mcp`, `teams`, `security`.
  The test suite lives at `packages/core/test/*.test.ts`.
- `packages/vscode` — thin shell. `src/extension.ts` is the VS Code host
  (commands, webview wiring, settings, workspace/secret storage, the
  chat `run()` loop orchestration, conversation-title generation,
  session archiving). `src/webview.ts` is a **single giant template
  literal** containing the entire webview HTML + CSS + inline JS.
- `packages/cli` — **phase 2, D49bw; M0–M5 built and M6 packaging done
  (2026-10-21), first publish pending.** It is a second host over the same
  core, with no engine fork. It shares `~/.plato` with the extension, so runs,
  undo, MCP, teams, and `PLATO.md` are common to both. The phased plan is
  `packages/cli/PLAN.md`; the publish checklist is `docs/LICENSING.md` §8.
- `packages/vscode/scripts/extract-inline.cjs` — repo gate: extracts the
  inline `<script>` from the webview bundle and runs `node --check`
  against it.
- `scripts/render/` — the real-DOM render suites (`pnpm run render`): twenty-three
  suites driving the actual webview in headless Chromium. They exist because
  `tsc` and the unit tests cannot see the rendered page; see its README for the
  list of defects they caught. **They are also the only place a defect of
  APPEARANCE can be caught** — D49bl's backslash was valid markup that rendered
  the wrong glyph, and no other check in this repository can see direction.
- `scripts/field/` — the **live** checks: the scripted cases driving a real
  VS Code window through Selenium, plus the acceptance judge (`acceptance.mjs`)
  that turns them into M4's eight clauses. `scripts/field/README.md` is the map,
  including the traps and the honest boundaries.

## Trial runs — the proving-ground repo, and how Plato is actually judged

Plato is developed against a **real** repo, not a demo: `/Users/ai/Desktop/HcadPublicAndroid-demo`,
an Android app, a Git repo, private. The point is that a capability is only proven by real work.

**These files are SECRET-BEARING. Read "Non-negotiable safety rules" before touching that
repo.** `keystore.properties`, `local.properties`, `.env*` and `*.keystore` must never
reach a model — including *you*. When inspecting a run, read the run's transcript, not the
project's secret files. **The trial repo's own git hygiene is the founder's business, not
this doc's** — he has said so, and this file is Plato's current state. Do not audit, fix,
rewrite or report on it from here; Plato's job on that repo is to read the code it is asked
to read and nothing else.

- **Run transcripts** live in `~/.plato/runs/<sha1-of-root-8>/*.jsonl`, one per run, with a
  header then one JSON event per line. The newest is `ls -t | head -1`. **They record tool
  NAMES and phases, not arguments** — so a transcript cannot tell you which files a run
  touched. Useful fields: `usage` per turn (`inputTokens`, `outputTokens`, `cacheReadTokens`,
  `costUsd`), `context`, `text`, `tool-event`, `approval-requested`, and a final
  `run-completed` with `reason`.
- **`costUsd` is 0 for any model outside the shipped price table** — which is every model on
  the founder's LiteLLM. The dollars a run reports are absent, not small.
- **The founder's setup**: LiteLLM at his own base URL, model refs like `litellm:claude-sonnet-5`,
  plus a direct Anthropic connection. Context windows come from the connection (D49t), and
  prompt caching is working — a 40-turn run showed **99.5% of input served from cache**.

> **RETIRED AS DECISION-TRACKING at the founder's direction (2026-09-27):** *"drop the trial
> repo decision — we are building Plato, not fixing bugs for production."* What follows is a
> **dated observation** of another repository's working tree, kept as the record of what a
> trial run left behind. **Plato does not track it, does not maintain it, and owes it no
> decisions.** Nothing here is a task. The one durable fact in it is a *process hazard* that
> belongs to this repo and is documented where it applies: the launcher's `git checkout --`
> on a `plato-field-test-*` branch discards hand edits to the two files it names, silently —
> see the trap in `scripts/field/README.md`. **Do not re-verify this table; it is a snapshot.**

**State of the trial repo as of 2026-09-24 (re-verified against the working tree, not the
previous session's notes).** `git status` shows **six modified files and two untracked**, none
committed — the repo's last commit is the pre-existing `31bf716`, so nothing Plato did has been
committed there:

| File | Change |
|---|---|
| `DateHelper.java` | **NO LONGER THE TRIAL EDIT — re-checked 2026-09-25.** The file now carries **only the field harness's own scratch edit** (`ISO8601` → `ISO_8601`, case 5). The `SSSSSSS` → `SSS` change item 1 below describes is **not in the tree.** **The harness reverts it silently**: on a `plato-field-test-*` branch the launcher runs `git checkout --` on this file and `SubmissionsViewModel.java` **without asking**, and the dirty-tree guard does not run on that branch. See the trap in `scripts/field/README.md`. Item 1 is therefore **moot as a pending decision and live as a process hazard**. |
| `FormatterUtility.java` | **+7/−4** — `setGroupingUsed(false)`, `Integer.parseInt(formatter.format(…))` replacing an `(int)` cast, `encodedAuthority(host:port)` replacing `authority(host)`, and the `URLDecoder.decode` call removed |
| `DamageReportViewModel.java`, `IFileLookupViewModel.java`, `DriversLicenseViewModel.java`, `SignatureCaptureViewModel.java` | **~9–10 lines each** — the error-state guards, from the 2026-09-24 session |
| `PLATO.md` (untracked) | the project override, materialised by `/system-prompt` |
| `CORRECTNESS_REVIEW.md` (untracked) | **new** — the findings document, i.e. D49ae's "write the findings out before the first edit" |

**Superseded from the previous session's note:** `ApiSecurityUtility.java` and
`QualificationViewModel.java` are **clean again** (that run's HMAC-charset fix and its
`QualificationViewModel` edit are no longer in the tree — reverted or discarded, not committed),
and `Formatters`/`Activities` were read but not edited. **Three things need a human decision
before any of it is trusted:**

1. **The `ISO8601` change is a PERSISTED-FORMAT change, not a parse tweak — and that is worse
   than it first looked. SUPERSEDED 2026-09-25: the change is no longer in the tree** (see the
   table above — the field harness reverted it; the file now holds only case 5's rename). Kept
   because the analysis is what makes the harness's silent revert a real loss rather than a
   tidy-up: the diff WAS on the *constant itself* (`SSSSSSS` → `SSS`), and `ISO8601` is what
   `DatabaseHelper` **writes into DB rows** and what the cache-expiry value is stored as. So it
   did not only change how a 7-digit fraction is parsed: it changed what the app writes, and
   **rows already stored with 7 digits may no longer round-trip.** The fix may have been right;
   its stated reason was not — it claimed the project's own formatter emits 3 digits, and the
   constant it edited said otherwise. **Unverifiable here: no JDK.**
2. **The new `Integer.parseInt(formatter.format(…))` in `FormatterUtility` can throw where the
   `(int)` cast it replaces could not.** A cast truncates toward zero and saturates at the int
   bounds; `parseInt` throws `NumberFormatException` on anything non-integral or out of range.
   The change is probably fixing a real bug (the old path formatted under grouping, so a large
   value produced a comma and the result was wrong), but it may **trade a wrong number for a
   crash** on the same input. **Nothing here can be run: no JDK.**
3. **`SubmissionsViewModel.java:144` still has the `URLDecoder` defect** Plato removed from
   `FormatterUtility` — same bug, a fourth file, correctly left alone as outside the named
   scope. Live and unfixed; the founder's call.

## Critical gotchas

1. **webview.ts is one giant template string.** A stray backtick inside a
   JS comment or string literal closes the template and breaks the
   build. `tsc -b` usually catches it; always run it after editing.
   **It is hit far more often than it looks, and it is almost always a COMMENT**
   — four times in one session (D49ac/D49ad), **twice more in the D49bj/D49bl
   session, by the same agent that had just read this paragraph**, and **twice more
   again in the D49bm/D49bo session, in the same file, in the same way**, and
   **once more in the D49bt session, in the new MCP section's comments** — every
   time while writing *about* code, markdown, a glyph or a payload shape, which is
   exactly when quoting is natural. **The count is now nine.** The fix is never to
   quote in that file: write the words, not the syntax (D49bl's fix was the words
   *a bare BACKSLASH*, D49bm's was *the payload is read from m.text*). **A comment
   ABOUT an icon, a CSS property or a message shape is as dangerous as a comment
   about syntax**, which is not obvious. Symptom is
   `error TS1005: ';' expected` or `TS1127: Invalid character` at the comment's
   line and column — **go straight to the nearest backtick rather than reading the
   error as a real syntax fault in the surrounding code.**
   **Backslashes are eaten too:** `\s` written on one line here compiles
   to `/s+/` — which matches the letter *s* and silently does nothing.
   Write `\\s`. `tsc` does NOT catch this one, because `/s+/` is valid
   syntax. Caught the hard way in D47g; a unit test now asserts the
   escaped form in `colors.test.ts`. Existing regexes in the file use
   character classes (no backslash), which is why nothing exposed it.
2. **CSS octal escapes break in the style block.** The webview CSS is
   inside the same template literal. Write `\u2190` (not `\2190`).
3. **The `hidden` HTML attribute is overridden by author CSS.**
   `.ctxctl-row { display:flex }` beats the browser's `[hidden]` rule —
   always add `.foo[hidden] { display:none }` explicitly.
4. **The webview strips native `title` tooltips.** Custom hover bubbles
   are rendered as a `position:fixed` div tracked with `mousemove`
   (see the Compact-now tooltip, D42h/i).
5. **An uncaught error in `showSettings` silently aborts the rest of the
   render.** The page still loads, so nothing looks broken — but the sections
   after the throw never appear and the state restore never runs. A D47i
   `appendChild` of a node into its own parent shipped this way and killed the
   Context section for a whole pass. Every render suite now fails on ANY
   uncaught page error, and asserts all three sections exist.
6. **Never key persistent UI state on displayed text.** The Providers summary
   embeds a live count ("Providers — 1 configured"), so the D47j restore that
   matched on summary text silently missed for the one action that changes the
   count (Add connection) while appearing fixed for the others. Use a stable
   `data-*` id — see `data-sec`.
7. **Assert the requirement, not the absence of a symptom.** "Nothing overflows"
   PASSED against three 67px mode cards, because cramming does not overflow. The
   assertion that works is "each mode card keeps a usable width >= 150px". When a
   fix lands, revert it and confirm the test fails — otherwise the test is not
   evidence. Watch the **substring trap** too: D47n's check had to strip the
   *correct* string before searching for the stale one, because `~/.plato/runs/`
   contains `.plato/runs/`.
8. **The webview has a strict CSP** (nonce-gated script, no inline
   handlers, no `eval`). All interactions use `addEventListener`; all
   host calls go through `vsapi.postMessage({ type, ... })`.
9. **No new message types without a host handler.** Webview → host uses
   messages; host → webview uses `this.panel.webview.postMessage`. Keep
   the contracts in `extension.ts` and `webview.ts` in sync.
10. **Live copy must name the real location (D47m/n).** A user-facing string
    that names a path is a claim about where the user's data is. Three defects
    shipped this way — a mode card naming `.plato/ACADEMY.yaml`, the History
    empty state, and the `TranscriptWriter` header comment. Ask whether the
    path is current *and* whether the surface should name a path at all.
11. **A suite that cannot fail is not evidence (D49a).** For the whole D47 series
    the render suites printed `FAIL: n` and still **exited 0**, so `run.mjs`
    reported **ALL RENDER SUITES PASS** either way. Two suites had also grown
    their own browser and their own private failure counter. Every suite now ends
    with `finish(tag)` from `plib.mjs`, which sets `process.exitCode` from the one
    shared `counters`. **Never print the verdict or close the browser by hand, and
    never define a local `check`** — that is exactly how the two counters drifted.
    When you add an assertion, break the thing it guards and watch the command
    fail, or you have not verified anything.
12. **An abort and a transport failure are indistinguishable (D49i).** Both reach
    the loop as `ProviderError` with status `null`, and status `null` is
    deliberately **retryable** (D49f). So cancellation must be special-cased in
    **two** places or it misbehaves in both directions: `withRetry` refuses to
    retry once the signal aborts, and the loop's catch checks `signal.aborted` to
    end as `cancelled` instead of reporting a failure. **Phase 2 sharpened it as
    predicted** (D49j): a stream that died and a stream the user cancelled look
    identical, and the streaming error path had to consult the signal before
    deciding what happened — `finalMessage()` rejects on abort, so an aborted
    stream reaches the same catch as a network failure. Getting it wrong is not a
    crash; it is a truthful-sounding lie ("provider request failed") about
    something the user did on purpose.
13. **Streaming changes WHEN the text is visible, never WHAT it says (D49j).**
    Three traps, all found by falsification rather than review. **(a) A shared
    text accumulator turns a retried turn into `"HelHello"`** — text the model
    never produced — so the loop resets it *per attempt* and passes the text **so
    far**, not the newest fragment. **(b) A server that ignores `stream: true` and
    answers with plain JSON yields a silently EMPTY answer** unless the response
    `content-type` (not the request flag) decides the parse path. **(c) A
    committed block must SUPERSEDE the streaming preview, never follow it**, or
    the turn's text is shown twice. Also: deltas must **not** ride the bus —
    `transcript.ts` writes every event verbatim, so per-fragment `text` events
    would bloat every transcript and fragment the observer's digest. The bottom
    line: if you change a wire path, prove the assembled response is identical to
    the old one — that is what `streaming.test.ts` and `scripts/smoke-stream.mjs`
    exist for.

14. **Never keep a second hand-written list of which tools are writes (D49am).**
    The shell used to answer "is this a write?" with its own hardcoded pair
    (`write_file`, `apply_diff`) while the mode table also classified `apply_patch`
    as a write — so a multi-file patch raised an approval card on **every** call,
    even for files already approved that session. **The fix was to delete the second
    list, not to extend it:** `isWriteTool` derives from `TOOL_KIND`, and
    `writePathsOf` gives the files a write would change. Both live in **core**, where
    they can be tested — the shell has no unit tests, which is why the bug could live
    there. **A `shell` call is deliberately NOT remembered**: it asks every time, with
    the card's "allow every … this session" as the way to widen it.

## Verification loop (every change)

1. `pnpm exec tsc -b --force` — clean. **A host that loads core from `dist`
   must be rebuilt after a core source change, or a new field arrives
   `undefined`** — the terminal once read "allow undefined this session"; the
   fix is the rebuild, not a code change. Rebuild before trusting a table change.
2. `pnpm -r test` — the unit tests. **Current: `packages/core` 1,488 passed and
   1 skipped, `packages/cli` 526, `packages/vscode` 47/47 and the VS host suite passes**
   (verified 2026-12-17). **The VS Code
   package's host suite** — `test/pause-notice.test.mjs`, `test/park-hint.test.mjs`
   and `test/approval-label.test.mjs` — runs against the compiled extension, the
   Visual Studio shim and a scripted model, so `pnpm -r test` runs it. The counts
   are restated in Current state for a compacted session; when they move, update
   both, and trust a fresh suite run over either.
3. `pnpm run render` — the real-DOM render suites. **Current: 1,234 assertions,
   0 failures** (verified 2026-12-17), or `render:fast` to reuse the bundle. Add
   an assertion here for any UI defect you fix, and prove it falsifiable.
3b. `node scripts/smoke-stream.mjs` — when the change touches a provider
   adapter, run the check the mocked unit tests cannot make: the real SDK against
   a local stub. See "Environment prerequisites".
3c. **When the change touches the CLI**, in addition to step 2:
   `node packages/cli/scripts/real.mjs` — the 19-case real-model matrix against
   both live providers; it needs the founder's key file and fails closed without
   it; `python3 packages/cli/scripts/pty-real.py` — the Ink terminal under a pty;
   and `(cd packages/cli && npm pack --dry-run)` — the tarball must stay at 6
   files with no source, tests, or maps.
4. `cd packages/vscode && pnpm run bundle && node scripts/extract-inline.cjs
   && node --check ../../tmp/plato-inline.js` — bundle + inline JS syntax
5. `cd packages/vscode && pnpm run package` — produces
   `plato-0.26.6.vsix` (0.26.4 is the live release; 0.26.6 is prepared)
6. `cd packages/vscode && pnpm run install:vsix` — installs into the
   running VS Code
7. Reload the VS Code window (Cmd+Shift+P → "Developer: Reload Window")

   **Steps 5–7 are not optional and step 8 is.** Only the field acceptance suite is
   conditional (step 8 says what it is for). **The render suite proves a change is CORRECT;
   the install is what makes it EXIST for the founder.** Skipping the install and reporting
   the work done is how D49bl's icon was reported finished while the founder's window still
   ran the previous VSIX — he found out before anyone else did, by reloading and looking.
   **If the change renders anything a person will see**, install it and have him look before
   you write the documentation. When in doubt about what he will see, unpack the VSIX and read
   the built file back rather than trusting the command's own success message.
8. `node scripts/field/acceptance.mjs --run` — **the acceptance test (M4's definition of
   done) AND the **40** live field cases it is built on — **53 runs**, since a case may carry
   several, and the run count is what the acceptance test reports — driven automatically in a real
   VS Code through the real webview.** It packages a fresh VSIX, runs every case, and prints
   the eight clauses with a pass or fail each; it exits non-zero unless all eight pass.
   A ninth and tenth case (**30, 31**) cover the queue and the pause against a **real** model:
   `PLATO_FIELD_REAL=1 node scripts/field/run-field.mjs`, which needs the founder's key file
   and is never part of the scripted run.
   A scripted model answers, so there is no key, no network and no cost; `FIELD_CASES=1,5`
   with `run-field.mjs` runs a subset. Reach for this when a change touches the mode gates,
   a refusal, the approval, question or stuck cards, the session memory, the plan note, the
   transcript, or egress — it is the only check in this list that exercises those in a
   running editor, and the only one where the *screen* and the transcript are cross-examined
   against each other. `scripts/field/README.md` says how to run it and carries the traps
   that will cost you an hour — read it before the first run. A new assertion here must be
   proved falsifiable, as in the suite below (D49ap).
   **Once per clone** (not after every `pnpm install`): the harness owns its
   dependencies and is not a workspace member, so install them with
   `cd scripts/field && pnpm install --ignore-workspace` — the launcher checks
   for them first and says so if they are missing. Never move them back into the
   root `package.json`: a product install must not pull browser automation.
9. Update PROGRESS.md (newest-first row) and DECISIONS.md when the
   change warrants a decision. **A variant whose code you changed takes its
   next patch number when the round takes its version, in that commit (D49fb,
   amended)** — further work in an unpublished round does not bump again, and
   do not ask the founder for a number. Commit.

## The 2026-09-25 repairs (D49aq) — and the two gaps they leave open

Four defects the field-test harness found are fixed; a fifth turned out not to be
one. **Read D49aq before touching the mode gates, the refusal path, the approval
cards or the question card** — the record now carries events it did not have
before, and something reading those transcripts is affected.

1. **A refusal is audible.** The pre-flight guard emits `tool-event` with phase
   `refused` and a reason of `secret` or `containment`. It used to emit nothing.
2. **A command is read the way bash reads it.** A quoted glob is allowed (bash
   passes it through literally), an unquoted one is still refused. This also
   closed a hole: `ls ".."` was auto-approved, because the workspace check ran on
   the raw text and `".."` has no `..` path segment.
3. **`approval-card` says whether a card was drawn.** `approval-requested` never
   meant that, and in `edit` the session memory answers without drawing one.
4. **Cancel now works while a question is open.** It did not: the handler
   unblocked a waiting approval and never a waiting question, so the user could
   not stop the run until they answered. **Superseded in shape by D49bi:** the
   release is now `releaseParkedCards()`, and **both** cancel paths run it — the
   button and an observer's intervention. **A new cancel path must call it too**,
   or it inherits exactly the defect D49aq fixed; that is the one place a card's
   answer is given on the user's behalf.

**Read this section with D49as next to it — the three gaps it records are now
closed.** (Written 2026-09-25, closed the same day; the record is kept because the
gaps are what the repairs answer.)

- **A refusal printed nothing in the live chat log.** **CLOSED (D49as).** The
  cause was not the webview: `onToolEvent` forwards a bus event only when it
  carries `args`, and the refusal event carried none, so the host was never told.
  The event now carries `args` like every other `tool-event`, and the live line
  names the guard — *guard stopped shell — it named a protected file*.
- **The cancel fix had no automated check.** **CLOSED AND VERIFIED (D49as) — field
  case 10**, which presses Stop with a question card on screen. **Run 2026-09-26 and
  PASSED**: the transcript ends `cancelled` with the question resolved, the card is
  gone from the window, and the closing line says cancelled. **The decisive detail is
  a step that never ran** — the case scripts a `shell` call AFTER the question and no
  such call appears, so the stop reached the turn gate rather than merely arriving
  after the work finished.
- **A run could end with unfinished work and report only "completed".** **CLOSED
  (D49as).** The newest plan is kept for the run and the closing line adds *N of M
  plan steps unfinished*. Test 7's fourteen-minute run that completed zero steps is
  the case this exists for.

## Open work — the CLI is the next milestone; the rest needs a decision

**The head of the queue is the CLI (phase 2, opened 2026-10-21).** The plan is **D49bw–D49by**: a
first-class host over the same core, with Solo, Duo, and Academy in v1. **`packages/cli` is built
through M5, the carried-forward mode request is built (D49cc), and its `0.1.0` tarball is
publish-ready (2026-10-21).** The remaining step is the founder's: `npm whoami`, the `applivity`
organisation, and the first publish. The rest of this
section is the recorded backlog, and each item needs a decision rather than a handover.

**All three variants are released with one interaction model — CLI 0.5.0, VS Code 0.31.2 and Visual Studio 0.5.2 (2026-11-19).** The code tip is **`f7852b2a`**, pushed. npm serves CLI **0.5.0** (`latest`) and GitHub release **`cli-v0.5.0`** targets `96366ab2`; the windows are live on their Marketplaces and on GitHub (`vscode-v0.31.2`, `vs-v0.5.2`). **`cli-v0.4.0`, `vscode-v0.30.0` and `vs-v0.4.0` are marked superseded.** The CLI carries the 2026-11-16/17 round, Round 2 — `/resume`, the tool-row detail, `@` completion, the cold start, history, `Ctrl+G` and the run hint line — and the pause round. **Pause is shipped in all three:** the terminal resumes with `/continue`, the windows with their buttons, and the desktop hosts read the provider's `context_window`. The four window builds and the three faults that shaped them are in PROGRESS.

**Released on 2026-11-12; nothing in this round is waiting on the founder.** `main` is pushed at
`7d615d85`, the three GitHub releases exist, and **all three stores serve the new versions**, each
verified byte-identical from the public side: VS Code **0.28.6** (160,735 bytes, `3a6653bf…2998`,
built from `9416a7e9`), Visual Studio **0.2.2** (33,323,148 bytes, `71b63302…d05a`, built from
`ca88be0f` with the tabbed History and the shared-deletion fix), and CLI **0.2.4** (325,514 bytes,
`c9a95502…8bc14`, built from `e39c35be`). **One standing limit:** Visual Studio 2026 on the Windows
11 box could not be checked because its desktop session was logged out; the 2026 checks that passed
ran on the Windows 10 box. The release notes in `plato-artifacts/release-notes/` are on the GitHub
releases; **the website needs nothing further** — its version numbers are gone and the block must
not be re-sent.

**Tier C is complete.** The ordered capability list held three
items and all three are built and verified end to end: editor diagnostics (D49av), bounding `auto`
by repetition (D49aw), and **undo (D49az)**. Phases 0–6 of the M5 plan are done, and **Phase 7 is
recorded-not-built by design** — subagents, hooks, skills and notebooks each need their own
decision first. Each item is named once here so the list is visible in one place;
**PROGRESS → "Deferred / backlog (do not lose these)" carries the detail**, and closed items are
in PROGRESS's change log and in DECISIONS. **The three tiers that got here — A (D49as), B (M4
closeout: D49at, D49au) and C (D49av, D49aw, D49az) — are complete, and this file used to restate
all three of their records, which is the duplication D48 exists to stop.**

**Waiting on the founder:**

1. **A taint rule for secret *materialisation*.** **PARTLY ANSWERED by D49bb, and deliberately not
   built as a taint tracker.** The idea was to catch **a value READ from a sensitive source reaching
   a new sink**. What shipped instead is stronger where it counts and simpler: the value never
   enters the model's context at all (it is masked at the read), and every tool result is scrubbed
   of any value the session has seen — so there is nothing to track, because the model never holds
   the thing that would move. **What remains genuinely open is the sink rule for a value that
   arrives by a route masking cannot cover** — a command that reads a file indirectly (`tar`, a
   script), or content the user pastes. Shape detection was rejected with a reason in D49bb: it
   needs a model or a regex zoo, it is wrong in both directions, and the pasted case is already the
   user's own act. **Do not re-propose a read-time or write-time taint reject** — D49bb's whole
   point is that the access is not the dangerous act. **The nearest thing to a live case is recorded
   in D49bc:** the map now knows values from files the model never read, so a model that has read a
   protected file masked can name a placeholder and have the value written elsewhere without ever
   seeing it. Pre-dates seeding and unchanged by it — it is this sink rule, not a new hole.
2. **`web_search`** — deferred (D49p) because it needs a backend decision, and the convenient
   option has a trap: Anthropic's server-side search runs inside the API call, so **no approval
   card can fire for it**. Needs either a key in SecretStorage (Brave/Tavily) or an accepted
   exception to the egress rule.
3. **Subagents / `task`** — deferred, and it **amends the one-worker lock (D45a-3)**, so it needs
   an explicit amendment in the open rather than a slip-in.
4. **Ordering the model list** — drag or arrows, so the user controls picker priority.
   Founder-requested and deliberately held back as a capability rather than a repair; four
   unsettled points are in the backlog, **read them before building**.
5. **The D47c–n sign-off**, then the `personas.ts` role prompts that D47d records as possibly too
   weak for real agentic flow. The checklist is in the backlog and wants a **narrow** panel width,
   which is where the D47g Role-box clip and the D47h overflow lived.
6. **An observer's cancel did not release a parked card — FIXED (D49bi, 2026-10-06).** The release
   lived inline in the user's own Cancel button, so an observer in `duo`/`academy` calling
   `controller.cancel()` set the abort flag while the run stayed parked on a card it could not
   answer. It is now `releaseParkedCards()`, which both callers run. **The deeper fix — making every
   parked `await` race the abort signal — was considered and deliberately not taken** (four loop
   awaits, each needing its safe answer, plus a protocol change to get the card off the screen), so
   it stays available if a third caller ever appears.

**Smaller, each already scoped:**

- **Two residues left by the seeding and the reveal card (D49bc) — the boundaries, not a to-do
  list.** The seeding is built and closed the indirect read (`cat *.properties` in `auto`); what it
  does not reach is worth stating anyway:
  - **Anything outside the workspace: `cat ~/.aws/credentials`.** Plato cannot pre-read it, and
    containment deliberately does not cover `shell`, so **`auto` plus arbitrary commands stays
    best-effort for anything outside the project.**
  - **A file the user chose to show in full is not in the map.** A blob the masker could not parse
    has no values to enumerate, and guessing at them is the one thing that would put a value in the
    map the masker refused — so the revealed values stay outside the scrub for the session, and the
    notice in the file says the one rule that keeps them in place.

- **The two items above this list's old head are CLOSED (D49be, D49bf), and each left a stated
  boundary rather than a to-do.** The **quote-splice hole** (`cat key'store'.properties`) is fixed:
  the secret check reads the command through D49aq's shell tokenizer, so quoting no longer hides a
  filename from it. What it still does **not** model is a splice the tokenizer itself refuses — a
  backslash, an unbalanced quote — which falls to the text scan and is invisible to it. The
  **8,192-token assumption** is gone: an unadvertised model is assumed to hold **128k**. The trade
  that bought is real and recorded in D49bf — a model that advertises nothing and truly holds less
  than 128k now gets a **400** instead of an early fold, and the fix when it happens is to refresh
  the model list so the connection's own number is used.
- **The fold's cadence constants are named *pairs* while counting messages**, so a fold fires on
  roughly 13 exchanges rather than 26 — recorded, not changed; the numbers are a behavioural
  decision and want the founder.
- **Trim old tool OUTPUT before summarising** — worth doing only for a model with a small or
  unknown window; measured, and it is not what the founder was seeing.
- **An end-of-run account of what the model did** — the founder's idea, the thing that makes
  folding stop feeling like theft. Not yet scoped.
- **Plato never reads a reasoning model's thinking tokens** — recorded, and the tokens are billed
  as output and then discarded. **Do not build a thinking display without the founder.**
- **Chat-log interleaving** — separating narration from the delivered answer needs **host-side
  reply segmentation**, not styling; the host streams one cumulative markdown blob per turn.
- **Mermaid fences render as labelled code blocks** and want their own decision (bundling a ~1MB
  renderer against the zero-dependency doctrine).
- **History run-detail view**, and three small wins: title regenerate, title-call token metering.
- **Deferred by decision (D46):** a per-project council override, and moving conversation history
  to `~/.plato/history/` (it is in VS Code `workspaceState` today).
- **The mode work's boundaries, updated (D49bj/D49bk/D49ca/D49cb).** **Field cases 34 and 35 now cover
  the switches the harness could not drive before** — an idle picker switch that starts nothing until
  the next message, and a switch made mid-run that applies at the next tool call — and **case 36 covers
  the model's request** on the real card, in a real window. **The model can ask to be loosened**, and
  that is now a sanctioned channel rather than prose: `request_mode` draws a card, the user decides,
  the host switches only on a Yes, and the run continues. Nothing is bypassed, the user can decline,
  and the cap is three requests per run. **A mode change still never goes on a question card (D49bk)**,
  because its answer would read as agreement to a change that did not happen. **A card already on
  screen is still not reconsidered when the mode changes**, deliberately: the user is the one clicking,
  and auto-answering it would grant an approval they never gave. **The CLI offers the same card since
  D49cc (2026-10-21)**, with the same cap and copy, and its loop reads the mode live; `plato -p` and
  `--plain` still do not, because neither can draw one. Putting the active mode in the run's prompt is
  still NOT done: the model learns it from a refusal or from an approved request's result.
- **Four stated boundaries from the run-control work (D49bm/D49bn/D49bo), none a to-do.** **(1) A
  pause cannot stop a model call already in flight** — the loop only reaches a safe point between
  turns and between tool calls, and the button now says so instead of implying otherwise. **Do not
  "fix" this by aborting the call**: that would throw away the answer being written, which is the
  thing Cancel is for. **(2) The pre-run window is covered by a flag, and one control can enter it on
  purpose.** The view's controls appear the instant `ask` is posted, while the host is still reading
  the key, filling the model pool and starting MCP servers; a Pause, a Cancel or a `/queue` arriving
  in those seconds used to be dropped or, for the queue, to start a second run. All three are held
  now. **The queue's case can walk into the window deterministically** — `modelsDelayMs` in the stub
  stalls the model-discovery call the host makes while preparing, and a solo
  `FIELD_CASES=26 node scripts/field/run-field.mjs` is the run whose pool is stale, so the stall
  applies. **Pause and Cancel cannot: nothing in the startup path can be stalled from a test without
  test-only machinery in the product**, so case 24 exercises that window opportunistically and the
  logic is what carries it.
  **(3) The panel-close field case asserts from the run record only, and must stay LAST.** It is now
  **case 32** (it was 29 until 2026-10-15, when the MCP case took 29; 30 and 31 are the real-model
  cases, so it moved past them rather than colliding). The harness cannot step
  back inside a webview panel it has closed (a new one is created but its iframe is never found), so
  the on-screen half is not checked and the spec skips the screen read for that case **by name**; a
  case placed after it would start from a window the driver can no longer reach into. **This is why the
  case numbers are not all in run order: case 28 (a cut provider stream) runs before it, and cases are
  numbered to keep the order ascending around the one case that must run last** (D49bp, D49bt).
  **(3b) A field case that needs MCP config touches the founder's REAL `~/.plato`.** `homePlatoDir()`
  is `os.homedir()/.plato`, and the harness runs a real VS Code, so `scripts/field/field.test.mjs`
  backs `~/.plato/mcp.json` up once for the suite and restores it in `after` — and removes a case's
  seeded file the moment that run ends, or every later case would run with MCP servers attached.
  **(4) The queue
  is in memory.** A window reload loses it, as it loses the run — persisting it would either leave a
  queue that never drains or start a run the moment the panel opened. **Guidance typed during the
  model's final answer still reaches nobody in that run**; the row is recorded and the words carry
  into the next run's history. That is unchanged and is exactly what `/queue` is for.

- **Deferred: Visual Studio Copilot mid-turn tool accounting in the context ring (D49hl,
  2026-12-18).** Tool calls Plato runs inside one Copilot request are counted in that request's
  estimate (D49hl), but the Copilot session keeps earlier turns, so those hidden tool exchanges are
  absent from the ring estimate on later turns. Fix by carrying a running hidden-exchange token
  count from the provider through the shared loop and persisting it with the conversation snapshot
  (reset on New Chat or when trimming starts a fresh Copilot session). Deferred until Visual
  Studio's Copilot backend accepts real requests — the 2026-12-14 probe refused real
  `SendRequestAsync` calls with 'The Copilot backend is not enabled.'

**Not work at all, and deliberately last:** the **publish gate** — the trademark sweep (D16) and
the license decision (D19, now decided: Apache-2.0, D49bv). The trademark sweep gates a public
release, not a milestone. See "The publish gate" above.

**Do not reopen without answering the recorded objection:** the per-project command allow/reject
list. A list that covers most of a project's commands invites the belief that it covers all of
them, and the gaps are invisible. The honest alternatives if it bites: leave it (`auto` already
runs everything unasked), or grant one command shape at a time as a named, narrow decision like
the read-only allowlist (D49an).

## Skills — the remaining gap, for a future round

The skills work is published through Box 3 (2026-12-04). This is the list of
what the build does not yet do. It is input for planning the next round. It is
a list of gaps, not a plan, and it gives no order.

- **Ignored frontmatter fields.** `context: fork`, `agent`, `model`, `effort`,
  `paths`, `background`, `shell` and `tools` stay in the file, are named on the
  skill's card, and have no effect.
- **Hooks — events.** Only `PreToolUse` (block only), `PostToolUse` and
  `PostToolUseFailure` are carried. Not carried: `Stop`, `SubagentStop`,
  `UserPromptSubmit`, `UserPromptExpansion`, `SessionStart`, `SessionEnd`,
  `PreCompact`/`PostCompact`, `PermissionRequest`, `PreSkillShellCommand`,
  `Notification`, and the rest of Claude's event list.
- **Hooks — entry fields.** A hook with `if` is not offered. Only `type:
  command` is honoured; `http`, `mcp_tool`, `prompt` and `agent` are dropped,
  with a line. `async`/`asyncRewake`, `onFailure`, `args`/exec form,
  `statusMessage` and the like are ignored. `once` is honoured. Subagent
  frontmatter hooks have no meaning, because Plato has one worker.
- **Plugins.** Plugins are not imported, so plugin-shipped hooks are not
  reached. The plugin marketplace and the Agent Plugins layout are a separate
  R&D item.
- **Terminal transports.** `plato --plain` and `plato --acp` carry no skills.
- **Windows.** Every shell command asks in edit. A bash hook needs Git for
  Windows. A PowerShell hook that calls a `.ps1` obeys the machine's execution
  policy; Plato passes no `-ExecutionPolicy Bypass`.
- **Compatibility differences to keep visible.** Argument substitution happens
  inside each shell command after Plato's own scan; Claude substitutes first.
  The hook payload's `tool_response` is Plato's shape and is not claimed as
  Claude parity. The listing caps stay: 1,536 characters per skill and 12,000
  in total.
- **Consent UX.** Consent is per skill and per hook set, in memory. There is no
  per-hook disable, and revoke is per skill (`Stop running them`).

## Ground rules for any agent working here

- Surgical changes only; touch only what the current milestone requires.
- Every milestone ends in something runnable — demo it, then commit.
- Do not add features from the non-goals list in BLUEPRINT section 3 — **but
  check that banner first:** one of those non-goals ("visual team editor …
  comes later") has since shipped.
- If a design contract in ARCHITECTURE.md conflicts with reality, check whether
  a DECISIONS entry already supersedes it; if not, stop and record the proposed
  change in DECISIONS.md before deviating.
- Match existing conventions; no new frameworks/libraries without a
  recorded reason.
- **Customisation principle (D45c): UI first, yaml as backup.** Every
  user-facing knob must be discoverable and editable in the in-panel UI
  before (or in the same milestone as) the underlying yaml is read. Yaml
  is the power-user fallback, not the primary surface.
- **Pre-release (D45d): no legacy/migration support.** Plato is not
  shipped; moving a customisation between surfaces needs no migration
  path or deprecation cycle — record the move in DECISIONS and go.

## Non-negotiable safety rules

- API keys: SecretStorage only. Never logs, transcripts, settings, or
  commits.
- Never send `keystore.properties`, `local.properties`, `.env*`,
  `*.keystore`, or any `.gitignore`d file content to a model.
- The repository is public (Apache-2.0, D49bv; public since 2026-11-02, D49cp).
  "Open source" is now accurate. No Marketplace or npm publish before the
  checklist in `docs/LICENSING.md` is complete.

## Key external identities

| Thing | Value |
|---|---|
| GitHub org | `Applivity` — repository `Applivity/plato`, public since 2026-11-02 (`applivity-com` deleted) |
| Marketplace publisher | `applivity` (alias parked: `applivityllc`) |
| npm org | `applivity` |
| npm package (built, not published) | `@applivity/plato`, command `plato` (D49bw) |
| Proving-ground repo | `/Users/ai/Desktop/HcadPublicAndroid-demo` |
