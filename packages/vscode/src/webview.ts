/**
 * Chat webview HTML. CSP-locked (nonce-gated script, no inline handlers).
 * The log is restored by the host from workspaceState; this file only
 * renders messages and forwards user actions.
 */
/**
 * What the host says this window can do. The shell is shared with the Visual
 * Studio extension, whose tool window has no tabs; it opts out by setting
 * `globalThis.__platoCaps` on the host side, which the extension turns into the
 * object below. A real VS Code window sets nothing and gets the full shell.
 */
export interface ChatCaps {
  tabs: boolean;
  relay: boolean;
  noun: 'tab' | 'window';
  /**
   * Whether the chat's own header offers "new chat". VS Code says no: a new
   * conversation there is opened from the Plato button in an editor's title
   * bar, and a second "+" beside the composer was the confusing control the
   * founder asked to remove. The Visual Studio tool window has no title bar of
   * its own to put that button in, so it keeps the one in the header — which is
   * why this is a capability and not a fact about the shell.
   */
  /**
   * Draw the new-chat control. On by default; a host that truly cannot start
   * another conversation says false.
   */
  newChat?: boolean;
  /**
   * What that control does: open a new chat TAB (true) or clear this
   * conversation (false). Separate from `tabs`, because the activity-bar chat
   * has no tabs of its own but still starts new conversations as tabs.
   */
  newChatTab?: boolean;
  /**
   * D49cq: which host this window is, for the live-session registry. The
   * extension defaults to `vscode`; the Visual Studio shim says `vs` on the
   * context it builds. It is not a rendering switch — the shell never reads it.
   */
  host?: 'cli' | 'vscode' | 'vs';
}

export function chatHtml(
  caps: ChatCaps = { tabs: true, relay: true, noun: 'tab' },
  opts: { imgSrc?: string } = {},
): string {
  const nonce = getNonce();
  // D49dj: a thumbnail is a resource URI the host serves, and the CSP must
  // allow that source or the image is blocked with no visible error. The host
  // passes its own `webview.cspSource`; the VS shim has none and passes
  // `file:`. Nothing else is opened up — the page still cannot fetch, frame or
  // script from anywhere.
  //
  // Attachments (2026-11-30): `data:` is the only addition. An attachment
  // preview image that sits outside every resource root (a screenshot picked
  // from the Desktop, say) can only reach a webview as an inlined data URI, and
  // the host caps that at 512 KB. There is no `file:` rule: a blanket filesystem
  // opening is not worth a 64px thumbnail.
  const imgSrc = String(opts.imgSrc ?? '').replace(/["\r\n]/g, '').trim();
  const imgRule =
    'img-src '
    + [imgSrc, imgSrc.includes('data:') ? '' : 'data:']
        .filter((s) => s.length > 0)
        .join(' ')
    + '; ';
  return `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="UTF-8">
<meta http-equiv="Content-Security-Policy"
      content="default-src 'none'; ${imgRule}style-src 'unsafe-inline'; script-src 'nonce-${nonce}';">
<title>Plato</title>
<style>
  :root {
    --pl-border: var(--vscode-input-border, rgba(128,128,128,.35));
    --pl-muted: var(--vscode-descriptionForeground, #999);
    --pl-accent: var(--vscode-focusBorder, #4a90d9);
  }
  * { box-sizing: border-box; }
  /* 2026-12-18: the page itself never scrolls; only its named regions do.
     Without this, any child taller than the viewport gave the whole chat a
     second, outer scrollbar that moved the composer too. */
  html, body { height:100%; overflow:hidden; }
  body { margin:0; display:flex; flex-direction:column;
         font-family:var(--vscode-font-family); font-size:13px;
         color:var(--vscode-editor-foreground);
         background:var(--vscode-editor-background); }
  header { padding:8px 12px 6px; border-bottom:1px solid var(--pl-border);
           display:flex; align-items:center; gap:6px; }
  header .label { color:var(--pl-muted); font-size:11px;
                  text-transform:uppercase; letter-spacing:.08em; }
  header button { border:1px solid transparent; border-radius:10px;
          padding:2px 10px; font-size:11px; cursor:pointer;
          background:transparent; color:var(--pl-muted); }
  header button:hover { border-color:var(--pl-border); }
  header button.on { background:var(--vscode-button-background);
                     color:var(--vscode-button-foreground); }
  header { flex-direction:column; align-items:stretch; padding:8px 12px 7px;
           gap:6px; }
  .hrow { display:flex; align-items:center; gap:8px; width:100%; }
  .hrow .brand { font-weight:600; font-size:12.5px; letter-spacing:.02em; }
  .hrow .label { color:var(--pl-muted); font-size:11px; text-transform:uppercase;
                 letter-spacing:.08em; }
  .hrow .spacer { flex:1; }
  /* D39: model picker trigger (replaces the native #msel). Looks like
     a text link with a small caret, opens a custom popover. */
  #modelBtn { display:inline-flex; align-items:center; gap:5px;
              background:transparent; border:1px solid transparent;
              color:var(--vscode-editor-foreground);
              font-family:inherit; font-size:12.5px; font-weight:500;
              padding:3px 8px; border-radius:5px; cursor:pointer;
              max-width:420px; }
  #modelBtn:hover { background:rgba(128,128,128,.08); }
  #modelBtn .caret { color:var(--pl-muted); flex:none; }
  #modelBtn-label, .model-btn-label { white-space:nowrap; overflow:hidden;
                                      text-overflow:ellipsis; }
  /* D39: paired history + settings nav, right side of the header. */
  .headnav { margin-left:auto; display:inline-flex; gap:6px; padding:3px;
             border:1px solid var(--pl-border); border-radius:999px; }
  /* D39g: square hit areas, centered icons, and a highlighted state
     for whichever nav page is open (history / settings).
     D42c: wider hit areas + bigger gap - the two icons sat ~26px apart
     center-to-center, close enough to mis-click. */
  #hist, #gear, #new { display:inline-flex; align-items:center; justify-content:center;
                 width:28px; height:22px; padding:0; border:none;
                 border-radius:999px; background:transparent; cursor:pointer;
                 color:var(--pl-muted);
                 transition:color .1s, background .1s; }
  #hist:hover, #gear:hover, #new:hover { color:var(--vscode-editor-foreground);
                             background:rgba(128,128,128,.1); }
  /* The Plato mark, filled rather than stroked like the two line icons. */
  #new .mark { width:16px; height:16px; fill:currentColor; stroke:none; }
  body.show-history #hist, body.show-settings #gear {
                 color:var(--vscode-editor-foreground);
                 background:rgba(128,128,128,.14); }
  /* D39: status row under the model row - new-chat, compaction status,
     orchestration chip, run-status indicator. Compact pill is no longer
     a button; the right-side nav is now history+settings paired. */
  .hstatus { font-size:11px; color:var(--pl-muted); gap:10px; align-items:center; }
  .hstatus .hstatus-spacer { flex:1; }
  /* D39g: the status row's chip. Same muted/bordered color language as
     .bar-btn, but pill-shaped so the status row reads as a chip instead of a
     form control. */
  .orch-chip {
             font-family:inherit; display:inline-flex; align-items:center;
             background:transparent; border:1px solid var(--pl-border);
             border-radius:999px; padding:2px 10px; font-size:11px;
             line-height:1.4; cursor:pointer; color:var(--pl-muted);
             transition:color .1s, border-color .1s, background .1s; }
  .orch-chip:hover {
             color:var(--vscode-editor-foreground);
             border-color:var(--vscode-focusBorder, #6a6a6a);
             background:rgba(128,128,128,.08); }
  .icn { width:14px; height:14px; fill:none; stroke:currentColor;
         stroke-width:2; stroke-linecap:round; stroke-linejoin:round;
         vertical-align:-2px; }
  /* D39b: reasoning select stays a native <select> (the options list is
   short and OS-handled) but the trigger is restyled to look like a
   sibling of #modelBtn - same text-link style, no background fill.
   Keeps the same hover and spacing so the header reads as a single
   row of pickers. */
  #rsel { font-family:inherit; font-size:12px; padding:3px 6px;
          border-radius:5px; border:1px solid transparent;
          background:transparent; color:var(--vscode-editor-foreground);
          cursor:pointer; outline:none; }
  #rsel:hover { background:rgba(128,128,128,.08); }
  #rsel[hidden] { display:none; }
  /* D39b: chat log grows to fill available space; the footer (now
     two rows) takes its own intrinsic height. The textbox grows
     vertically up to its capped height (about 13 lines, or less in a
     short pane) and the textbox itself is taller by default (rows=3,
     min-height 56px was 44px) so the user has more room to think
     before reaching the cap. */
  #log { flex:1; overflow-x:hidden; overflow-y:auto; padding:14px 18px; min-height:0; }
  /* D39b/D49zz: the run controls are ONE family, drawn to the Send button's
     proportions, each with a small icon before its label. Pause is the quiet
     one; Stop is the only filled destructive control on the screen; the
     primary keeps the active mode's own colour. */
  .run-btn { display:inline-flex; align-items:center; gap:6px; height:28px;
             padding:0 12px; border-radius:5px;
             border:1px solid var(--pl-border); background:transparent;
             color:var(--pl-muted); font-family:inherit; font-size:12px;
             font-weight:600; cursor:pointer; }
  .run-btn .run-icn { width:13px; height:13px; flex:none; }
  .run-btn:hover { color:var(--vscode-editor-foreground);
                   border-color:var(--vscode-focusBorder, #6a6a6a); }
  .run-btn[disabled] { opacity:.45; cursor:default; }
  /* Stop is the way out, so it is the one filled control — white label,
     unmistakeable in every live state. The fill is a fixed red rather than the
     theme's #f14c4c: white on that measures 3.57:1, under the 4.5:1 floor for
     12px text, and a destructive control is the last place to strain an eye.
     White on #c62828 measures 5.62:1 and is still unmistakably red. */
  #cx.run-btn { background:#c62828;
                border-color:transparent; color:#fff; }
  #cx.run-btn:hover { filter:brightness(1.08); color:#fff;
                      border-color:transparent; }
  /* .run-btn is display:inline-flex, so its [hidden] needs saying again. */
  #pp[hidden], #cx[hidden], .run-btn[hidden] { display:none; }
  /* .btn-send is display:inline-flex by author CSS, which outranks the user
     agent's [hidden] rule — so a hidden primary STAYED ON SCREEN beside Pause
     and Stop, three controls where the footer allows two. The attribute was
     set and true; the page simply ignored it. */
  #go[hidden], .btn-send[hidden] { display:none; }
  #pp:disabled, #cx:disabled { opacity:.45; cursor:default; }
  /* D43: empty first-run state — the composer is replaced by a friendly
     explainer + CTA until a provider exists. #log and footer stay hidden
     (both are display:flex by author CSS, so [hidden] alone is not enough). */
  #log[hidden] { display:none; }
  footer[hidden] { display:none; }
  /* 2026-12-07: a configured new chat used to be blank — #emptyState is the
     no-provider state and hides the moment a provider exists. This block fills
     the free space until the first row lands, then never returns in the same
     conversation. No card, fill or shadow; host tokens only. */
  #welcome { flex:1; display:flex; flex-direction:column; justify-content:center;
             padding:8px 16px; min-height:0; }
  #welcome[hidden] { display:none; }
  .welcome-inner { width:100%; max-width:280px; margin:0 auto; text-align:left; }
  .welcome-owl { display:block; margin:0 auto 10px; color:var(--pl-muted); }
  #welcome h3 { margin:0 0 6px; font-size:13.5px; font-weight:600;
                color:var(--vscode-foreground); }
  #welcome p { margin:0 0 6px; font-size:12px; line-height:1.5;
               color:var(--pl-muted); }
  #welcome .welcome-hint { margin:10px 0 0; font-size:11px;
                           color:var(--pl-muted); }
  #emptyState { flex:1; min-height:0; overflow-y:auto; display:flex;
                align-items:center; justify-content:center; padding:24px; }
  #emptyState[hidden] { display:none; }
  .empty-card { max-width:340px; text-align:center; }
  .empty-card .empty-logo { width:34px; height:34px; margin:0 0 10px;
                            fill:none; stroke:var(--pl-muted); stroke-width:1.6;
                            stroke-linecap:round; stroke-linejoin:round; }
  .empty-card h3 { margin:0 0 8px; font-size:14px; font-weight:600; }
  .empty-card p { margin:0 0 16px; font-size:12px; line-height:1.6;
                  color:var(--pl-muted); }
  #emptyCta { font-size:12.5px; }
  /* 2026-12-09: the staged-items line under the connect card. Quiet state,
     not a second headline: the card's own sentence stays the instruction. */
  .empty-card .empty-copilot { display:none; margin:0 0 16px; font-size:11.5px;
    line-height:1.5; color:var(--pl-muted); }
  body.copilot-available .empty-card .empty-copilot { display:block; }
  .empty-card .staged-note { margin:8px 0 0; font-size:11.5px;
                             line-height:1.5; color:var(--pl-muted); }
  /* D45a-2: the empty state can stack a second card (project rules) under
     the connect-provider card. */
  #emptyState { flex-direction:column; gap:14px; }
  #projCard { border:1px solid var(--pl-border); border-radius:10px;
              padding:18px 20px; }
  #projCard[hidden] { display:none; }
  /* D39b: footer is now a two-row stack - textarea on top, controls
     on bottom (in .composer-bar with its own top border). The footer
     itself no longer needs the right-side send button column. */
  footer { display:flex; flex-direction:column; gap:0;
           padding:8px 12px 8px;
           border-top:1px solid var(--pl-border);
           background:var(--vscode-editor-background); }
  /* D39e: textarea-wrap holds the textarea + the context ring as
     an overlay. The ring is positioned absolute in the top-left
     corner; the textarea's padding-left reserves room for it. */
  .textarea-wrap { position:relative; }
  #q { width:100%; flex:1; resize:none; min-height:56px;
       max-height:min(275px, calc(100vh - 200px));
       padding:9px 42px 9px 11px; font-family:var(--vscode-font-family);
       font-size:13px; line-height:1.5; border-radius:6px;
       border:1px solid var(--pl-border); outline:none;
       background:var(--vscode-input-background);
       color:var(--vscode-input-foreground); }
  #q { border-width:1.5px; }
  /* 2026-12-18: a long draft scrolls inside #q. An unstyled native scrollbar
     (about 17px in WebView2) was drawn across the context ring's top-right
     lane. Give #q a deterministic 8px scrollbar in its own lane to the right,
     and keep the ring and the text padding clear of it. The thumb is a neutral
     gray because the Visual Studio host supplies no scrollbar variable. */
  #q::-webkit-scrollbar { width:8px; }
  #q::-webkit-scrollbar-track { background:transparent; }
  #q::-webkit-scrollbar-thumb { background:rgba(128,128,128,.45);
                                border-radius:4px; }
  #q::-webkit-scrollbar-thumb:hover { background:rgba(128,128,128,.65); }
  #q::-webkit-scrollbar-corner { background:transparent; }
  #q:focus { border-color:inherit; box-shadow:none; outline:none; }
  /* D39e: the textbox border tracks the active mode (1.5px) and
     thickens a hair on focus. The footer bottom padding is
     8px (was 4px) so the border doesn't crowd the bar's top
     divider line. */
  footer.mode-plan #q { border-color:#9575cd; }
  footer.mode-edit #q { border-color:#4a9eff; }
  footer.mode-auto #q { border-color:#3bba6a; }
  footer.mode-plan #q:focus,
  footer.mode-edit #q:focus,
  footer.mode-auto #q:focus { border-color:inherit;
                               box-shadow:inset 0 0 0 1px currentColor; }
  /* #go is now styled by .btn-send (with per-mode color). The old
     44x44 square styling is gone; the send button is a normal
     pill that lives in .composer-bar. */
  .msg { margin:0 0 12px; line-height:1.6; white-space:pre-wrap;
         word-break:break-word; overflow-wrap:anywhere; }
  /* D49fg: the chain's one line. It used to be a filled chip with an accent
     bar, and a reader said it took his eye before the answer did. It is now
     plain muted text: 10.5px monospace is genuinely smaller than the 13px
     prose, which 11px monospace was not, and the chevron — not a rectangle —
     is what says there is more behind it. No accent sits here: the accent is
     the cue for the person's own turn, and a second one on every chain would
     dilute it. The chevron takes the accent on hover and on focus only. */
  .tool-chain { margin:0 0 12px; }
  .msg.tool-summary { color:var(--pl-muted); font-size:10.5px; line-height:1.6;
                      font-family:var(--vscode-editor-font-family, monospace);
                      background:none; border:0; padding:1px 0; margin:0;
                      display:block; width:100%; text-align:left; cursor:pointer; }
  /* D49fs: the chevron is one drawn glyph that TURNS, not two text characters.
     The old pair (› and ⌄) were different shapes at the same size, so the open
     state looked stretched and both read as punctuation at 10.5px. One 13px
     arrow, rotated 90 degrees when the chain opens. */
  .msg.tool-summary .chev { display:inline-flex; align-items:center;
                            justify-content:center; width:13px; height:13px;
                            margin-right:5px; vertical-align:-3px;
                            opacity:.75; }
  .msg.tool-summary .chev svg { display:block; width:13px; height:13px;
                                transition:transform .12s ease; }
  .tool-chain.open .msg.tool-summary .chev svg { transform:rotate(90deg); }
  .msg.tool-summary:hover .chev,
  .msg.tool-summary:focus-visible .chev { color:var(--pl-accent); opacity:1; }
  .msg.tool-summary:focus-visible { outline:1px solid var(--pl-accent);
                                    outline-offset:2px; }
  /* The calls behind the line. Hidden until the line is clicked, so the
     closed chain costs one line and nothing else. */
  .tool-detail { margin:3px 0 0 13px; }
  .tool-detail[hidden] { display:none; }
  .tool-row { display:flex; gap:7px; font-size:11px; line-height:1.55;
              font-family:var(--vscode-editor-font-family, monospace);
              color:var(--pl-muted); }
  /* D49ft: the row's glyph is the fastest thing to read, so it is not set at
     the row's 11px — a tick that size reads as a speck. 13px, slightly heavier,
     and a fixed width so every row's words start on the same column. */
  .tool-row .g { flex:none; font-size:13px; font-weight:600; line-height:1.3;
                 width:12px; text-align:center; align-self:flex-start; }
  .tool-row .w { flex:none; }
  .tool-row .d { flex:1 1 auto; min-width:0; overflow-wrap:anywhere; opacity:.9; }
  .tool-row .t { flex:none; opacity:.65; }
  .tool-row.bad .g { color:var(--vscode-errorForeground,#e5534b); }
  /* 2026-12-07: the quoted excerpt inside a message. No fill and no radius:
     a 2px accent rule at 45% with the text muted, so it reads as one bubble
     with a quiet inset. The solid accent is declared first as the fallback. */
  .msg .msg-quote { margin:6px 0 8px; padding-left:10px;
                    border-left:2px solid var(--pl-accent);
                    border-left-color:color-mix(in srgb, var(--pl-accent) 45%, transparent);
                    color:var(--pl-muted); font-size:12px; line-height:1.45;
                    white-space:pre-wrap; }
  .msg .mq-author { font-size:10.5px; color:var(--pl-muted); }
  .msg .mq-text { white-space:pre-wrap; }
  .msg .mq-short { margin-top:2px; font-size:10.5px; color:var(--pl-muted); }
  /* 2026-12-07, reshaped 2026-12-08: an answer is its own row, not a bubble
     on the right. Two lines with inline attribution and no arrow: the asker
     and the question muted, then You and the answer in the foreground. A 2px
     rule, no fill and no radius. The two lines of a pair sit 2px apart; the
     gap between pairs is the full 12px, so the rule reads per pair and the
     space does the grouping. */
  .msg.answer { margin:0 0 12px; max-width:90%; padding-left:8px;
                border-left:2px solid var(--pl-border);
                color:var(--vscode-editor-foreground); font-size:12.5px; }
  .msg.answer .who { display:none; }
  .msg.answer .q { margin-bottom:2px; font-size:11.5px; line-height:1.45;
                   color:var(--pl-muted); }
  /* 2026-12-08: the two lines carry inline attribution. The labels are
     sentence case, muted and only slightly emphasised — attribution, not a
     title. The question line stays muted; the answer carries the foreground. */
  .msg.answer .lab { color:var(--pl-muted); font-weight:600; }
  .msg .who { display:flex; align-items:baseline; justify-content:space-between;
              gap:10px; font-size:10px; letter-spacing:.08em;
              text-transform:uppercase; color:var(--pl-muted);
              margin-bottom:4px; }
  /* D49fj: when it was said. Short time here, the whole date and time on the
     tooltip. A record written before this shows nothing rather than a guess. */
  .msg .msg-time { flex:none; font-size:10px; letter-spacing:0;
                   text-transform:none; opacity:.75; }
  /* Attachments (2026-11-30): a message that carried files keeps one quiet
     marker under its text — a small paperclip and a count, not a banner. It is
     the answer to "did I send that screenshot?", which a restored conversation
     used to lose. The preview is the host's answer, filled on hover. */
  .msg .msg-attach { display:inline-flex; align-items:center; gap:5px;
                     margin-top:6px; padding:1px 7px 1px 5px;
                     border:1px solid var(--pl-border); border-radius:10px;
                     font-size:10.5px; line-height:1.7; color:var(--pl-muted);
                     white-space:nowrap; cursor:pointer; user-select:none; }
  .msg .msg-attach:hover { color:var(--vscode-foreground);
                           border-color:var(--pl-accent); }
  .msg .msg-attach:focus-visible { outline:1px solid var(--pl-accent);
                                   outline-offset:2px; }
  .msg .msg-attach svg { width:11px; height:11px; opacity:.8; flex:none; }
  .attach-preview { display:none; position:fixed; z-index:60;
                    flex-direction:column; gap:4px; min-width:220px;
                    max-width:340px; max-height:320px; overflow:auto;
                    padding:7px;
                    background:var(--vscode-editorWidget-background, #252526);
                    border:1px solid var(--pl-border); border-radius:6px;
                    box-shadow:0 6px 20px rgba(0,0,0,.4);
                    font-size:12px; color:var(--vscode-foreground);
                    white-space:normal; }
  .attach-preview.open { display:flex; }
  .ap-item { display:flex; gap:8px; align-items:flex-start; padding:3px 4px;
             border-radius:4px; cursor:pointer; }
  .ap-item:hover { background:var(--vscode-list-hoverBackground,
                                  rgba(128,128,128,.12)); }
  .ap-item:focus-visible { outline:1px solid var(--pl-accent);
                           outline-offset:1px; }
  .ap-img { width:64px; height:64px; object-fit:cover; flex:none;
            border:1px solid var(--pl-border); border-radius:3px;
            background:rgba(128,128,128,.08); }
  .ap-body { min-width:0; display:flex; flex-direction:column; gap:2px; }
  .ap-name { font-weight:600; white-space:nowrap; overflow:hidden;
             text-overflow:ellipsis; }
  .ap-size { color:var(--pl-muted); font-size:11px;
             font-variant-numeric:tabular-nums; }
  .ap-text { white-space:pre-wrap; overflow:hidden; max-height:110px;
             font-family:var(--vscode-editor-font-family, monospace);
             font-size:11px; color:var(--pl-muted); }
  .ap-missing { color:var(--vscode-testing-iconFailed, #f14c4c);
                font-size:11px; }
  /* The person's own turn is a filled bubble on the right, so it cannot be
     lost among Plato's. Three facts hold it together:
     1. The 2px bar is kept on purpose. It is the cue that survives high
        contrast and colour blindness, where a light wash flattens away.
     2. The wash is the THEME's accent at 12%, never a fixed hue — so it is
        blue on every surface we run on, and it follows whatever theme is on.
     3. The grey is the fallback for an engine that cannot mix colours; it is
        the same weight of tint the wash gives, without the hue. */
  .msg.you { margin:24px 0 12px auto; max-width:90%;
             padding:6px 11px 6px 9px; border-radius:8px;
             border-left:2px solid var(--pl-accent);
             background:rgba(128,128,128,.14); }
  @supports (background: color-mix(in srgb, red 50%, transparent)) {
    .msg.you { background:color-mix(in srgb, var(--pl-accent) 12%, transparent); }
  }
  .msg.bot  { border-left:2px solid var(--pl-border); padding-left:8px; }
  /* D49cq: a message another session sent. It is NOT the user's own words, so
     it must not be painted like them — a different edge colour, and a chip
     that names the host it came from. */
  .msg.in { border-left:2px solid var(--vscode-charts-blue,#4aa3df);
            padding-left:8px; }
  /* A message this chat SENT to another live session. Its own edge colour, so
     it is never mistaken for one that arrived ("in") or for the user's words. */
  .msg.out { border-left:2px solid var(--vscode-charts-green,#89d185);
             padding-left:8px; }
  .relay-tag { display:inline-block; margin-left:8px; padding:0 6px;
               border:1px solid var(--pl-border); border-radius:8px;
               font-size:10px; letter-spacing:.04em; color:var(--pl-muted);
               text-transform:none; vertical-align:middle; }
  /* D49cq: the outcome of a send, on the row that asked for it. It replaces a
     guess: the host is the only thing that knows whether a peer took it. */
  .relay-state { display:block; margin-top:2px; font-size:11px;
                 color:var(--pl-muted); }
  .relay-state.bad { color:var(--vscode-testing-iconFailed, #f14c4c); }
  .msg.sys, .msg.tool { color:var(--pl-muted); font-size:12px; }
  /* D47f: a philosopher notice is tinted with that philosopher's colour, so
     two of them speaking in a row are told apart at a glance. */
  .msg.philosopher { border-left:2px solid var(--accent,var(--pl-border));
                     padding-left:8px; color:var(--pl-muted); font-size:12px; }
  .msg.philosopher .pdot { display:inline-block; width:7px; height:7px;
                           border-radius:50%; margin-right:6px;
                           background:var(--accent,var(--pl-muted));
                           vertical-align:middle; }
  .msg.tool code { font-family:var(--vscode-editor-font-family, monospace); }
  /* D49he: a philosopher check in a run record — closed by default, its
     summary names the check and its body is the exact digest it judged. */
  .obscheck { margin:0 0 8px; font-size:11px; color:var(--pl-muted); }
  .obscheck summary { cursor:pointer; }
  .obscheck pre { margin:6px 0 0; padding:8px 10px;
                  border:1px solid var(--pl-border); border-radius:6px;
                  white-space:pre-wrap; max-height:280px; overflow:auto;
                  font-family:var(--vscode-editor-font-family, monospace);
                  font-size:11px; color:var(--vscode-editor-foreground); }
  .card { margin:6px 0 12px; border:1px solid var(--pl-border);
          border-radius:6px; overflow:hidden; }
  .card h3 { margin:0; padding:7px 10px; font-size:12px; font-weight:600;
             display:flex; align-items:center; gap:6px;
             background:var(--vscode-editorWidget-background,
                        rgba(128,128,128,.12)); }
  /* D49fr: the answered card wears its outcome — a coloured mark, the sentence,
     and the minute — on the heading row. D49fs: the founder set the scheme and
     asked for the WORD itself in colour too, and only the word: allowed green,
     denied yellow, cancelled red. The mark takes the same colour, because two
     colours for one outcome would be two answers. */
  .card h3 .out-text { flex:1 1 auto; min-width:0; }
  .card h3 .msg-time { flex:none; font-size:10px; font-weight:400;
                       letter-spacing:0; text-transform:none; opacity:.75; }
  .card[data-outcome="allowed"] .out-mark,
  .card[data-outcome="allowed"] .out-word,
  .card[data-outcome="session"] .out-mark,
  .card[data-outcome="session"] .out-word {
    color:var(--vscode-testing-iconPassed,#73c991); }
  .card[data-outcome="denied"] .out-mark,
  .card[data-outcome="denied"] .out-word {
    color:var(--vscode-editorWarning-foreground,#cca700); }
  .card[data-outcome="cancelled"] .out-mark,
  .card[data-outcome="cancelled"] .out-word {
    color:var(--vscode-testing-iconFailed,#f14c4c); }
  .card pre { margin:0; padding:8px 10px; max-height:220px; overflow:auto;
              font-family:var(--vscode-editor-font-family, monospace);
              font-size:11.5px; line-height:1.45;
              background:var(--vscode-textCodeBlock-background,
                             rgba(128,128,128,.09)); }
  .card pre span.add { color:var(--vscode-testing-iconPassed, #73c991); }
  .card pre span.del { color:var(--vscode-testing-iconFailed, #f14c4c); }
  .card .actions { display:flex; gap:8px; padding:8px 10px; }
  /* 2026-12-07: the :not(.q-tab) exclusion is load-bearing. At (0,1,1) this
     rule used to outrank the (0,1,0) tab rules, so the question card's tabs
     painted as filled primary buttons — and the answered tab set its label to
     the accent while the fill stayed the button blue, which is the unreadable
     tab the founder reported. The tab rules are scoped too; this stops the
     collision at its source so a future tab rule cannot lose again. */
  .card button:not(.q-tab) { padding:4px 16px; cursor:pointer; border:none;
                 border-radius:3px; font-size:12px;
                 background:var(--vscode-button-background);
                 color:var(--vscode-button-foreground); }
  .card button:not(.q-tab):disabled { opacity: 0.5; cursor: not-allowed; }
  .card button:not(.q-tab).no { background:var(--vscode-button-secondaryBackground,
                                    #3a3d41);
                    color:var(--vscode-button-secondaryForeground, #ddd); }
  /* 2026-12-02 (skills): the consent card and the /skills page share a card
     shape; the card is an invitation, not a warning, so it takes the focus
     colour like the mode and undo cards. The close is the × every other card
     answers with. */
  .card.skills-card, .card.skills-page, .card.skills-grant, .card.skills-hooks {
    border-left:2px solid var(--vscode-focusBorder,#007fd4); }
  .card.skills-card.answered, .card.skills-page.answered,
  .card.skills-grant.answered, .card.skills-hooks.answered {
    opacity:.75; border-left-color:var(--pl-border); }
  .card.skills-card.answered .actions,
  .card.skills-page.answered .actions,
  .card.skills-grant.answered .actions,
  .card.skills-hooks.answered .actions { display:none; }
  /* Box 2 (2026-12-03): three answers, so a narrow panel wraps them instead of
     clipping the last one, as the outside card does. */
  .card.skills-grant .actions { flex-wrap:wrap; }
  /* The whole-shell caution: the icon is currentColor, so the theme's warning
     colour reaches both it and the sentence, and baseline alignment keeps the
     14px triangle on the sentence's line at any font size. */
  .card .sg-warn { display:flex; align-items:baseline; gap:6px;
                   padding:8px 10px 0; font-size:12px; line-height:1.45;
                   color:var(--vscode-editorWarning-foreground,#cca700); }
  .card .sg-warn-icon { flex:none; align-self:baseline; }
  .card .skills-close { margin-left:auto; flex:none; background:transparent;
                        color:inherit; font-size:15px; line-height:1;
                        padding:2px 6px; opacity:.75; }
  /* The glyph is drawn by the rule, not typed into the heading: the card's h3
     textContent is then exactly its heading, which is what a reader, a screen
     reader and the field driver all expect. */
  .card .skills-close::before { content:"\u00d7"; }
  .card .skills-close:hover { opacity:1; }
  .card .skills-body { padding:8px 10px 0; font-size:12.5px; line-height:1.5; }
  /* Box 2: core's grant body puts each pattern on its own line; the shared
     body rule would collapse those newlines into one run-on sentence. */
  .card.skills-grant .skills-body { white-space:pre-wrap; }
  /* Box 3 (2026-12-04): the hook consent card. Red is used on this card only:
     a 3px left stripe, the 14px caution icon and the bold lead. The body and
     the hook list are ordinary text; the foot is muted information. Only the
     LIST scrolls, so the title, the caution and the three answers stay on
     screen however many hooks the skill ships (amendment 5). */
  .card.skills-hooks { border-left:3px solid var(--vscode-errorForeground,#e5534b); }
  .card.skills-hooks.answered { border-left-color:var(--pl-border); }
  .card.skills-hooks .actions { flex-wrap:wrap; }
  .card.skills-hooks .sh-list { margin:6px 10px 0; padding:6px 8px;
                                max-height:30vh; overflow-y:auto;
                                border:1px solid var(--pl-border); border-radius:4px; }
  .card.skills-hooks .sh-line { font-family:var(--vscode-editor-font-family,monospace);
                                font-size:12px; line-height:1.5; white-space:pre-wrap; }
  .card.skills-hooks .sh-caution { display:flex; align-items:baseline; gap:6px;
                                   padding:8px 10px 0; font-size:12px; line-height:1.45;
                                   color:var(--vscode-errorForeground,#e5534b); }
  .card.skills-hooks .sh-caution-icon { flex:none; align-self:baseline; }
  .card.skills-hooks .sh-caution-lead { font-weight:600; }
  .card .skills-foot { padding:6px 10px 0; font-size:11.5px; line-height:1.45;
                       color:var(--pl-muted); }
  .card .skills-foot:last-child { padding-bottom:8px; }
  .card.skills-page .sp-line { padding:2px 10px 0; font-size:12px; line-height:1.45; }
  .card.skills-page .sp-line:first-of-type { padding-top:8px; }
  .card.skills-page .sp-line.sp-note { color:var(--pl-muted); font-size:11.5px; }
  .card.skills-page .actions { flex-wrap:wrap; }
  .card.skills-page .actions button { font-size:11.5px; padding:4px 10px; }
  /* D49dk: each outside answer is its label with core's one-line hint under it.
     A squeezed column rather than a sentence: the hint is why the answer is
     different from its neighbours, and the page never writes it. */
  .outside-card .actions button { display:flex; flex-direction:column;
                                  align-items:flex-start; gap:1px;
                                  text-align:left; padding:5px 12px; }
  .outside-card .oa-hint { font-size:10.5px; font-weight:400; opacity:.78;
                           white-space:normal; }
  /* D49aw: the stuck card. A warning stripe rather than an error colour — the
     run has not failed, it has stopped to ask. */
  .card.stuck-card { border-left:2px solid var(--vscode-editorWarning-foreground,#cca700); }
  .card.stuck-card.answered { opacity:.75; border-left-color:var(--pl-border); }
  /* D49ax: the undo card. Not a warning and not an error — the user asked for
     this — so it takes the focus colour, which is the accent VS Code already
     uses for "this is the thing you are deciding about". */
  .card.undo-card { border-left:2px solid var(--vscode-focusBorder,#007fd4); }
  .card.undo-card.answered { opacity:.75; border-left-color:var(--pl-border); }
  /* D49bc: the reveal card. A warning colour, because this one asks the user to
     accept a consequence — the values go into the conversation — rather than to
     confirm an action they asked for. */
  .card.reveal-card { border-left:2px solid var(--vscode-editorWarning-foreground,#cca700); }
  .card.reveal-card.answered { opacity:.75; border-left-color:var(--pl-border); }
  /* D49dk: three answers, so a narrow panel wraps them instead of clipping the
     last one. */
  .card.outside-card .actions { flex-wrap:wrap; }
  .card .reveal-line { padding:2px 10px 0; font-size:12.5px; line-height:1.5;
                       color:var(--vscode-editor-foreground); }
  .card .reveal-line:first-of-type { padding-top:8px; }
  /* The cost of the click, in the same full-foreground treatment the undo card
     gives what it cannot put back: the one line the user must not miss. */
  .card .reveal-cost { font-weight:600; }
  /* D49cb: the mode-request card. The focus colour, because this is a decision
     about permission rather than an error or a warning. The model's reason is
     set apart from the card's own words, so the user can tell what Plato is
     asking from what the card is telling them. */
  .card.mode-card { border-left:2px solid var(--vscode-focusBorder,#007fd4); }
  .card.mode-card.answered { opacity:.75; border-left-color:var(--pl-border); }
  .card .mode-why { margin:8px 10px 0; padding:7px 10px; font-size:12.5px;
                    line-height:1.5; white-space:pre-wrap;
                    border-left:3px solid var(--pl-border);
                    background:rgba(128,128,128,.06); }
  .card .mode-what { padding:8px 10px 0; font-size:11.5px; line-height:1.45;
                     color:var(--pl-muted); }
  .card .mode-from { padding:4px 10px 0; font-size:11px; color:var(--pl-muted); }
  .card .mode-foot { padding:4px 10px 0; font-size:11px; line-height:1.45;
                     color:var(--pl-muted); }
  .card .undo-list { margin:8px 0 0; padding:0 10px; list-style:none; }
  .card .undo-list li { padding:2px 0; font-size:12.5px; line-height:1.45;
                        font-family:var(--vscode-editor-font-family, monospace);
                        overflow-wrap:anywhere; }
  /* What CANNOT be put back is in full foreground: it is the part the user has
     to act on, and muting it would hide the one thing this card must not hide. */
  .card .undo-heading { padding:8px 10px 0; font-size:11px; font-weight:600;
                        letter-spacing:.04em; text-transform:uppercase;
                        color:var(--pl-muted); }
  /* What will NOT be undone is in full foreground: it is the part the user has
     to act on, and muting it would hide the one thing this card must not hide. */
  .card .undo-cannot li { color:var(--vscode-editor-foreground); }
  .card .stuck-line { padding:2px 10px 0; font-size:12.5px; line-height:1.5;
                      color:var(--pl-muted); }
  .card .stuck-line:first-of-type { padding-top:8px; }
  /* The call itself, set apart so "which call" is answerable at a glance. */
  .card .stuck-call { margin:6px 10px 0; padding:5px 8px;
                      background:var(--vscode-textCodeBlock-background,
                                     rgba(128,128,128,.09));
                      font-family:var(--vscode-editor-font-family, monospace);
                      font-size:11.5px; overflow-wrap:anywhere; }
  /* The way out is the one line in full foreground: everything else explains,
     this one tells the user what to do. */
  .card .stuck-help { padding:8px 10px 0; font-size:12.5px; line-height:1.5;
                      color:var(--vscode-editor-foreground); }
  .card .stuck-input { margin:8px 10px 0; padding:4px 8px;
                       width:calc(100% - 20px); box-sizing:border-box;
                       background:var(--vscode-input-background);
                       color:var(--vscode-input-foreground);
                       border:1px solid var(--vscode-input-border, var(--pl-border));
                       border-radius:3px; font-size:12px; font-family:inherit; }
  /* D49ah: the plan. Rows are sized like the reply text rather than the diff
     pane — this is prose a person reads, not output to scan. */
  .todo-list { margin:0; padding:6px 10px 8px; list-style:none;
               font-size:12.5px; line-height:1.5; }
  .todo-item { display:flex; gap:7px; align-items:baseline; padding:1px 0; }
  .todo-box { flex:none; width:12px; text-align:center; }
  .todo-item.completed .todo-text { color:var(--pl-muted);
                                    text-decoration:line-through; }
  .todo-item.in_progress { font-weight:600; }
  .todo-item.in_progress .todo-text { color:var(--vscode-textLink-foreground,
                                                #4daafc); }
  .todo-item.pending .todo-text { color:var(--pl-muted); }
  .q-form { padding: 4px 10px; display:flex; flex-direction:column; gap:12px; }
  /* D49bd: named tabs are wider than digits, so the strip wraps to a second row
     rather than clipping. flex-wrap alone does it — a wrapped flex line places
     every tab at its full width and only breaks when one does not fit, so no tab
     is ever squeezed. (Removing this line clips the last tab by 88px in the
     narrow case the question suite measures; flex-shrink:0 was tried as a guard
     and dropped, because with wrapping on it changed nothing and it would clip a
     single over-long label instead of letting it wrap.) */
  /* 2026-12-07: the tabs are panel TITLES, not pills. Every rule is scoped
     under .q-tabs because the card's generic button rule (.card button,
     0-1-1) outranks a bare .q-tab (0-1-0) — which is why the strip used to
     paint as a row of filled buttons, with #fff on a translucent accent for
     the active one. The underline is a 2px bottom border pulled 1px down over
     the strip's hairline; nothing is filled, and the label carries the state
     (muted idle, foreground + 600 active). */
  .q-tabs { display:flex; gap:16px; padding:0; flex-wrap:wrap;
            border-bottom:1px solid var(--vscode-panel-border, var(--pl-border)); }
  .q-tabs .q-tab { border:none; border-radius:0; background:transparent;
           font-size:12px; font-weight:400; color:var(--pl-muted);
           font-family:inherit; cursor:pointer; padding:6px 0 4px;
           margin-bottom:-1px; min-width:0; min-height:0; flex:0 0 auto;
           border-bottom:2px solid transparent;
           white-space:nowrap; overflow:hidden; text-overflow:ellipsis;
           max-width:9em; }
  /* Order matters: hover comes after answered so a pointed-at answered tab
     still lifts its label; active comes last so it is never displaced. */
  .q-tabs .q-tab.answered { color:var(--pl-muted); }
  /* The tick is a pseudo-element: visible, not text — see the loop's comment. */
  .q-tabs .q-tab.answered::before { content:"\\2713  "; }
  .q-tabs .q-tab:hover { color:var(--vscode-editor-foreground);
           border-bottom-color:var(--vscode-panel-border, var(--pl-border)); }
  .q-tabs .q-tab.active { color:var(--vscode-editor-foreground); font-weight:600;
           background:transparent;
           border-bottom-color:var(--vscode-panelTitle-activeBorder, var(--vscode-focusBorder, #4a90d9)); }
  .q-tabs .q-tab:focus-visible { outline:1px solid var(--pl-accent);
                                 outline-offset:1px; }
  .q-block { display:flex; flex-direction:column; gap:6px; }
  .q-title { font-weight:600; font-size:12px; color:var(--vscode-foreground); }
  .q-context { font-size:11.5px; color:var(--pl-muted); line-height:1.4; margin-bottom:2px; }
  .q-options { display:flex; flex-direction:column; gap:4px; }
  .q-option { display:flex; align-items:flex-start; gap:8px; padding:6px 8px;
              background:var(--vscode-editorWidget-background, rgba(128,128,128,.12));
              border:1px solid transparent; border-radius:4px; cursor:pointer; }
  .q-option:hover { background:var(--vscode-list-hoverBackground, rgba(128,128,128,.2)); }
  .q-option.selected { border-color:var(--vscode-focusBorder); background:var(--vscode-list-activeSelectionBackground, rgba(128,128,128,.3)); }
  .q-radio { margin-top:2px; width:12px; height:12px; border-radius:50%; border:1px solid var(--pl-muted); flex-shrink:0; }
  .q-option.selected .q-radio { border-color:var(--pl-accent); background:var(--pl-accent); }
  /* D49al: a multi-select question gets a BOX, not a circle, because the shape
     is what says "several of these may be true". Filled when chosen. */
  .q-check { margin-top:2px; width:12px; height:12px; border-radius:3px; border:1px solid var(--pl-muted); flex-shrink:0; }
  .q-option.selected .q-check { border-color:var(--pl-accent); background:var(--pl-accent); }
  .q-text { font-size:12px; line-height:1.3; }
  .q-custom-row { padding-top:4px; padding-bottom:4px; }
  .q-custom-row input, .q-custom-row textarea { width:100%; padding:6px; background:var(--vscode-input-background);
                        color:var(--vscode-input-foreground); border:1px solid var(--vscode-input-border);
                        border-radius:3px; outline:none; }
  .q-custom-row input:focus, .q-custom-row textarea:focus { border-color:var(--vscode-focusBorder); }
  /* D49y: a stated line-height keeps the three-line cap exact — an unset one
     resolves differently per font, and the cap is computed from it. */
  .q-custom-row textarea { display:block; resize:none; overflow-y:auto;
                           font-family:inherit; font-size:inherit; line-height:1.4; }
  @keyframes pulse { 0%,100% { opacity:.25; } 50% { opacity:1; } }
  .msg.fin { border-left:2px solid var(--vscode-testing-iconPassed,#73c991);
             padding-left:8px; color:var(--pl-muted); font-size:12px; }
  /* D49as: the guard stopping a call. Same stripe shape as the closing line, a
     warning colour instead of a pass colour, and the text names the guard — so
     the state is legible without the colour too. */
  .msg.guard { border-left:2px solid var(--vscode-editorWarning-foreground,#cca700);
               padding-left:8px; color:var(--pl-muted); font-size:12px; }
  /* 2026-12-10: #welcome must go with #emptyState. A configured chat draws the
     welcome block, and opening Settings on a chat with no messages painted the
     two pages over each other (the founder's "tangled" report). */
  body.show-settings header:not(.shead), body.show-settings #log,
  body.show-settings #obs, body.show-settings footer,
  body.show-settings #statusbar, body.show-settings #emptyState,
  body.show-settings #welcome { display:none !important; }
  #settingsPage { display:none; }
  body.show-settings #settingsPage { display:flex; flex-direction:column;
                                     height:100%; overflow:hidden; }
  /* 2026-12-18: the settings flash sits outside #sbody, so a settings
     re-render keeps the scroll position the reader had. */
  #settingsFlash { flex:0 0 auto; padding:12px 20px 0; }
  #settingsFlash[hidden] { display:none; }
  #settingsFlash .note { max-width:720px; margin:0 auto; }
  body.show-history header:not(.shead), body.show-history #log,
  body.show-history #obs, body.show-history footer,
  body.show-history #statusbar, body.show-history #emptyState,
  body.show-history #welcome { display:none !important; }
  #historyPage { display:none; }
  /* D49cd: the page is a fixed header and one scrolling list below it. The
     list is the only flexible item; the title, search and tabs keep their
     height, so a long list scrolls inside its region instead of the whole page
     sliding under the controls (the founder's screenshot). */
  body.show-history #historyPage { display:flex; flex-direction:column;
                                   height:100%; overflow:hidden; }
  #historyPage header.shead, #historyPage #hsearch,
  #historyPage #htabs { flex:0 0 auto; }
  /* D49cd: search sits above the tabs, and the tabs above the list. */
  #hsearch { padding:10px 14px 0; }
  #hq { width:100%; box-sizing:border-box; font-family:inherit; font-size:12px;
        padding:6px 9px; border-radius:6px; color:var(--vscode-input-foreground,#ddd);
        background:var(--vscode-input-background,rgba(128,128,128,.12));
        border:1px solid var(--pl-border); outline:none; }
  #hq:focus { border-color:var(--vscode-focusBorder,#6a6a6a); }
  #htabs { display:flex; gap:6px; padding:10px 14px 0; }
  .htab { font-family:inherit; font-size:12px; padding:4px 12px; cursor:pointer;
          border:1px solid var(--pl-border); border-radius:999px;
          background:transparent; color:var(--pl-muted); }
  .htab:hover { color:var(--vscode-editor-foreground);
                background:rgba(128,128,128,.08); }
  .htab.on { color:var(--vscode-editor-foreground);
             background:rgba(128,128,128,.14); border-color:var(--vscode-focusBorder,#6a6a6a); }
  .hresult { border:1px solid var(--pl-border); border-radius:6px;
             padding:8px 10px; margin-bottom:8px; cursor:pointer; }
  .hresult:hover { border-color:var(--pl-accent); }
  .hresult .hkind { font-size:10px; text-transform:uppercase; letter-spacing:.08em;
                    color:var(--pl-muted); }
  .hresult .hcase { font-weight:600; font-size:12px; word-break:break-word; }
  .hresult .hdate { font-size:11px; color:var(--pl-muted); margin-top:1px; }
  .hresult .hsnip { font-size:11.5px; margin-top:3px; word-break:break-word; }
  .hresult mark { background:var(--vscode-editor-findMatchHighlightBackground,#6b5413);
                  color:inherit; border-radius:2px; }
  /* min-height:0 is what lets a flex item actually be shorter than its
     content; without it the list grows and the page scrolls instead. */
  #hibody { flex:1 1 auto; min-height:0; overflow-y:auto; padding:12px 14px; }
  .runitem { border:1px solid var(--pl-border); border-radius:6px;
             padding:8px 10px; margin-bottom:8px; cursor:pointer;
             position:relative; }
  .runitem:hover { border-color:var(--pl-accent); }
  .runitem .rt { font-weight:600; font-size:12px; word-break:break-word;
                 padding-right:34px; }
  .runitem .rm { font-size:11px; color:var(--pl-muted); margin-top:2px; }
  /* D49ay: the per-run delete sits in the card's corner instead of the text
     flow, so the title and meta keep the layout they already had. The glyph is
     16px in a 28px hit area: the founder read the old 14px-in-24px control as
     too small to find, and a delete must be easy to AIM at and hard to do by
     accident. */
  .runitem .rdel { position:absolute; top:4px; right:4px; }
  .runitem .rdel.btn-icon { width:28px; height:28px; font-size:16px; }
  /* The row asks its own question. The × swaps the row's text for a question
     and two actions; only the word Delete destroys anything, so one click —
     or one double-click — can never delete. Cancel puts the row back exactly
     as it was, in place, so the list keeps its scroll position. */
  .runitem.confirming .rt, .runitem.confirming .rm,
  .runitem.confirming .rdel { display:none; }
  .rconfirm { display:flex; align-items:center; flex-wrap:wrap; gap:8px; }
  .rconfirm-q { flex:1 1 140px; min-width:0; font-size:12px; font-weight:600; }
  .rconfirm .btn { padding:4px 11px; font-size:11.5px; }
  /* The confirming action is the one filled control here, in the same fixed red
     as the footer's Stop: white on #c62828 measures 5.62:1, so the label stays
     legible in either theme, and a theme cannot repaint it away. */
  .rconfirm .rdel-confirm { background:#c62828; border-color:#c62828;
                            color:#fff; }
  .rconfirm .rdel-confirm:hover { background:#ad2222; border-color:#ad2222;
                                  color:#fff; }
  .rconfirm .rdel-confirm:focus-visible {
                outline:2px solid var(--vscode-editor-foreground,#cccccc);
                outline-offset:2px; }
  /* The Runs heading carries the action for the whole list, so heading and
     button share a line. */
  .runhead { display:flex; align-items:center; justify-content:space-between;
             gap:8px; }
  .runhead h4 { margin:0; }
  .hlabel { padding:8px 12px 6px; }
  /* D49jj: the Worker prompt page — a read-only view of what the worker
     prompt is built from. Same frame as History: a fixed header and one
     scrolling body; nothing here is an input. */
  body.show-prompt header:not(.shead), body.show-prompt #log,
  body.show-prompt #obs, body.show-prompt footer,
  body.show-prompt #statusbar, body.show-prompt #emptyState,
  body.show-prompt #welcome { display:none !important; }
  #promptPage { display:none; }
  body.show-prompt #promptPage { display:flex; flex-direction:column;
                                 height:100%; overflow:hidden; }
  #pbody { flex:1 1 auto; min-height:0; overflow-y:auto; overflow-x:hidden;
           padding:16px 20px 26px; }
  #pbody .pwrap { max-width:760px; margin:0 auto; }
  #pbody .pintro { color:var(--pl-muted); font-size:12px; line-height:1.5;
                   margin:0 0 14px; }
  #pbody .psec { border:1px solid var(--pl-border); border-radius:8px;
                 padding:10px 12px; margin:0 0 12px; }
  #pbody .psec h3 { margin:0 0 4px; font-size:13px; font-weight:600;
                    display:flex; align-items:center; gap:8px; flex-wrap:wrap; }
  #pbody .pbadge { font-size:10.5px; font-weight:400; color:var(--pl-muted);
                   border:1px solid var(--pl-border); border-radius:999px;
                   padding:1px 8px; }
  #pbody .psub { color:var(--pl-muted); font-size:12px; line-height:1.45;
                 margin:0 0 8px; }
  #pbody .prow { display:flex; align-items:baseline; gap:10px; padding:5px 0;
                 border-top:1px solid var(--pl-border); flex-wrap:wrap; }
  #pbody .prow .pname { font-family:var(--vscode-editor-font-family, monospace);
                        font-size:11.5px; flex:none; }
  #pbody .prow .pstate { color:var(--pl-muted); font-size:12px; line-height:1.45;
                         flex:1 1 200px; min-width:0; }
  #pbody .prow.former .pstate {
    color:var(--vscode-editorWarning-foreground,#cca700); }
  #pbody .pdetails { margin:6px 0 2px 0; }
  #pbody .pdetails summary { cursor:pointer; color:var(--pl-muted);
                             font-size:11.5px; }
  #pbody .pdetails pre { margin:6px 0 0; padding:8px 10px; max-height:260px;
                         overflow:auto; white-space:pre-wrap;
                         word-break:break-word;
                         font-family:var(--vscode-editor-font-family, monospace);
                         font-size:11px; line-height:1.5; border-radius:5px;
                         border:1px solid var(--pl-border);
                         background:var(--vscode-textCodeBlock-background, rgba(128,128,128,.09)); }
  #pbody .pacts { display:flex; gap:8px; flex-wrap:wrap; margin:8px 0 0; }
  #pbody .ptotal { border:1px solid var(--pl-border); border-radius:8px;
                   padding:10px 12px; margin:0 0 12px; font-size:12.5px; }
  #pbody .ptotal .pnum { font-weight:600; }
  #pbody .ptotal .pwarn {
    color:var(--vscode-editorWarning-foreground,#cca700); margin:6px 0 0; }
  /* D49jj: the former-default notice card in the transcript. Same shell as the
     other cards; its sentence is the whole notice, so it reads as one. */
  .card.prompt-copy-card p { margin:0; padding:9px 10px; font-size:12.5px;
                             line-height:1.5; }
  .card.prompt-copy-card .actions { flex-wrap:wrap; }
  .card.prompt-copy-card.answered .actions { display:none; }
  header.shead { padding:18px 24px 14px; gap:8px; border-bottom:1px solid var(--pl-border);
                  display:flex; align-items:baseline; }
  header.shead .stitle { font-size:18px; font-weight:600;
                         color:var(--vscode-editor-foreground); }
  header.shead .sback { background:transparent; border:none; padding:0;
                        color:var(--pl-muted); cursor:pointer; font-size:12.5px;
                        font-family:inherit; }
  header.shead .sback:hover { color:var(--vscode-editor-foreground);
                              text-decoration:underline; }
  header.shead .sback::before { content:'\u2190\u00a0'; opacity:.7; }
  /* --- Settings page (D38: full rewrite) --- */
  #sbody { flex:1; min-height:0; overflow-x:hidden; overflow-y:auto;
           padding:24px 20px; }
  #sbody .wrap { max-width:720px; margin:0 auto; }
  /* D47h: #sbody is a flex item. Its automatic min-width is the min-content
     width of the widest Settings child, so a wide card held the page wider than
     the Visual Studio tool window and the page scrolled sideways. Let the
     column and its wrap shrink; the section bodies already wrap their contents. */
  #sbody, #sbody .wrap { min-width:0; width:100%; }
  .shead2 { margin:0 0 6px; font-size:11px; font-weight:600;
            text-transform:uppercase; letter-spacing:.1em;
            color:var(--pl-muted); }
  .shead3 { margin:0 0 10px; font-size:14px; font-weight:600; }
  /* D47i: the section header bar names the section, so .shelp is no longer a
     sibling of an in-body title. It states the section's purpose at the top of
     the body, and needs its own spacing. */
  .secbody > .shelp, .shelp { margin:0 0 14px; font-size:12px;
                     color:var(--pl-muted); line-height:1.45; }
  .secbody > .shelp:last-child { margin-bottom:0; }
  .sec { margin-bottom:28px; }
  /* Section blocks (Orchestration + Context). */
  /* D47i: the section BODY is the container now (the nested .sblock is gone, so
     all three sections share one depth). These rules keep their D47h safety
     properties, retargeted to .secbody. */
  .secbody { min-width:0; overflow-wrap:anywhere; }
  /* D47h: a flex row must be allowed to shrink below its content's natural
     width, or a long child (a model ref, a state sentence) pushes the whole
     block past the panel edge. */
  .secbody .row { display:flex; align-items:center; gap:10px;
                 flex-wrap:wrap; min-width:0; }
  .secbody .row + .row { margin-top:10px; }
  .secbody .row > * { min-width:0; }
  /* D47h: min-width:140px was applied to EVERY label in the block, which forced
     the box wider than a narrow panel (the D47b switch-track trap again). It is
     now a floor that can yield. */
  .secbody .row label { font-size:12.5px; color:var(--vscode-editor-foreground);
                  min-width:0; flex:0 1 140px; }
  .secbody select, .secbody input[type=range] {
      flex:1; padding:5px 8px; font-size:12.5px; border-radius:4px;
      border:1px solid var(--pl-border);
      background:var(--vscode-input-background);
      color:var(--vscode-input-foreground); outline:none; }
  .secbody input[type=range] { padding:0; height:6px; }
  .secbody .liveval { font-size:11.5px; color:var(--pl-muted);
                     min-width:80px; text-align:right; font-variant-numeric:tabular-nums; }
  /* D49bc: one labelled block per list, inside a section body. */
  .secbody .pblock + .pblock { margin-top:18px; }
  .secbody .slabel { font-size:11px; font-weight:600; letter-spacing:.04em;
                     text-transform:uppercase; color:var(--pl-muted);
                     margin:0 0 6px; }
  /* D49bc: the two protected-file lists. Rows, not a comma-separated string:
     a file name can contain a comma, and a row can carry its own Remove. Each
     row is one object — same edges, same baseline, same inner padding — so the
     eye reads the list rather than reconstructing it. */
  .secbody .plist { margin:0 0 10px; padding:0; list-style:none;
                    border:1px solid var(--pl-border); border-radius:8px;
                    overflow:hidden; }
  .secbody .plist:empty { display:none; }
  .secbody .plist-row { display:flex; align-items:center; gap:10px;
                        padding:7px 10px; font-size:12.5px;
                        font-family:var(--vscode-editor-font-family, monospace);
                        overflow-wrap:anywhere; }
  .secbody .plist-row + .plist-row { border-top:1px solid var(--pl-border); }
  .secbody .plist-name { flex:1 1 auto; min-width:0; }
  /* A built-in name cannot be removed, and the tag says so where the Remove
     button would be rather than leaving the row looking subtly broken. */
  .secbody .plist-tag { flex:0 0 auto; font-size:10.5px; letter-spacing:.03em;
                        text-transform:uppercase; color:var(--pl-muted);
                        font-family:var(--vscode-font-family, sans-serif); }
  .secbody .plist-row button { flex:0 0 auto; }
  /* D49iu: the add row's text field fills the row and takes the same control
     height as the button beside it (.ctl's padding matches .btn's). */
  .secbody .row input.ctl { flex:1 1 140px; }
  /* Mode picker cards. D47h: auto-fit, not a fixed 3-column grid — at a narrow
     editor column (~290px of content) three fixed columns gave each card ~62px
     of text, so the descriptions crammed and were clipped. auto-fit collapses
     to ONE column when there is no room and still lays out three when wide.
     D47i: the floor is min(190px, 100%) — a bare 190px minimum still overflows
     a container narrower than that. */
  .modes { display:grid;
           grid-template-columns:repeat(auto-fit, minmax(min(190px, 100%), 1fr));
           gap:10px; }
  .mcard { border:1px solid var(--pl-border); border-radius:8px;
           padding:12px 14px; cursor:pointer; background:transparent;
           transition:border-color .12s, background .12s; min-width:0; }
  .mcard:hover { border-color:var(--vscode-focusBorder, #6a6a6a); }
  .mcard.on { border-color:var(--vscode-focusBorder, #6a9bd1);
              background:rgba(106,155,209,.10); }
  .mcard .mtitle { font-weight:600; font-size:13.5px; margin-bottom:3px; }
  .mcard .mdesc { font-size:11.5px; color:var(--pl-muted);
                  line-height:1.4; overflow-wrap:anywhere; }
  .mcard .mpoint { font-size:11px; color:var(--pl-muted);
                   line-height:1.4; margin-top:6px; overflow-wrap:anywhere; }
  .mcard .mpoint .mlab { color:var(--vscode-foreground);
                         font-weight:600; }
  /* Academy status block. */
  .astat { margin-top:14px; padding:10px 12px; border-radius:6px;
           border:1px solid var(--pl-border); }
  .astat .aok { color:var(--vscode-testing-iconPassed,#73c991);
                font-size:12px; }
  .astat .aerr { color:var(--vscode-testing-iconFailed,#f14c4c);
                 font-size:12px; }
  .astat .note { font-size:11.5px; color:var(--pl-muted); margin-top:4px; }
  /* Duo sub-block (only rendered when mode === 'duo'). */
  .duo { margin-top:14px; padding-top:14px;
         border-top:1px solid var(--pl-border); }
  .duo .grid { display:grid; grid-template-columns:150px 1fr; gap:10px 12px;
               align-items:center; }
  .duo .grid label { font-size:12.5px; min-width:0; }
  .duo .pdesc { grid-column:1 / -1; font-size:11.5px; color:var(--pl-muted);
                line-height:1.5; margin-top:-2px; }
  .duo .toggles { grid-column:2; display:flex; gap:16px; flex-wrap:wrap; }
  .duo .tog { display:flex; align-items:center; gap:6px; font-size:12px; }
  .duo .tog input { margin:0; }
  /* D47: config-editor look — controls share the select styling, and the
     small round "?" buttons carry tooltips (native title is stripped). */
  .duo .dhead { display:flex; align-items:center; gap:8px; margin:6px 0 2px; }
  .duo .dt { font-size:12.5px; font-weight:600; }
  .duo .dsp { flex:1; }
  .duo .help, .help { flex:none; width:16px; height:16px; padding:0; line-height:14px;
               border-radius:50%; border:1px solid var(--pl-border);
               background:transparent; color:var(--pl-muted);
               font-size:9.5px; cursor:help; text-align:center;
               font-family:inherit; }
  .duo .help:hover, .help:hover { color:var(--vscode-editor-foreground);
                     border-color:var(--vscode-focusBorder,#6a6a6a); }
  .duo .fld { margin-top:14px; }
  .duo .fld > label { display:flex; align-items:center; gap:6px;
                      font-size:11.5px; color:var(--pl-muted); margin-bottom:5px; }
  .duo .ctl { padding:6px 9px; font-size:12.5px; font-family:inherit;
              border-radius:4px; border:1px solid var(--pl-border);
              background:var(--vscode-input-background);
              color:var(--vscode-input-foreground); outline:none; }
  .duo .ctl::placeholder { color:var(--vscode-input-placeholderForeground, var(--pl-muted)); }
  .duo .fld select.ctl, .duo .fld textarea.ctl,
  .duo .fld input.ctl { width:100%; box-sizing:border-box; }
  .duo textarea.ctl { line-height:1.5; resize:none; overflow-y:auto; }
  .duo input[type=number].ctl { width:64px; padding:3px 6px; }
  /* D47f: the name is an inline identity control, not a form field — it sits
     next to the colour dot and grows with its text, so the header reads as a
     title line instead of a grey disabled box. */
  .duo .mrow .mhead input.mname { flex:0 1 auto; min-width:60px; max-width:60%;
               background:transparent; border-color:transparent; font-weight:600;
               font-size:13px; padding-left:2px; }
  .duo .mrow .mhead input.mname:hover { border-color:var(--pl-border); }
  .duo .mrow .mhead input.mname:focus { border-color:var(--vscode-focusBorder,#6a6a6a);
               background:var(--vscode-input-background); }
  /* D47g: the Role box is auto-fitted to its text plus one line in JS. The
     height the text needs depends on the PANEL WIDTH, so no fixed min-height
     can be right (64px hid ~2.5 lines at a 420px panel). min-height is a
     3-line floor; max-height stops a pasted essay from owning the page. */
  .duo .mrow textarea.ctl.rolearea { min-height:64px; max-height:300px; }
  /* The character counter sits at the far right of the Role label row, so it
     never moves when the box grows (a counter under the box would). */
  .duo .fld > label .ccount { margin-left:auto; flex:none;
               font-variant-numeric:tabular-nums; }
  .duo .fld > label .ccount.is-warn { color:var(--vscode-charts-yellow,#cca700); }
  .duo .fld > label .ccount.is-full { color:var(--vscode-testing-iconFailed,#f14c4c); }
  .duo .beh { display:inline-flex; align-items:center; gap:6px; }
  /* D49it: a column of switches (Context section): one per line, with air. */
  .duo .behs { display:flex; flex-direction:column; gap:10px; margin-top:12px; }
  .duo .toggles { display:flex; gap:14px; flex-wrap:wrap; }
  /* Member cards (D47f): the SAME card is used by Duo and Academy — header is
     the identity line (colour dot + display name + Remove), body is
     Persona / Role / Model / Powers. The accent colour comes from the member's
     own color field, set via the --accent custom property in JS. */
  .duo .mrow { display:block; border:1px solid var(--pl-border); border-radius:6px;
               padding:10px 12px; margin:10px 0;
               border-left:3px solid var(--accent,var(--pl-border)); }
  .duo .mrow .mhead { display:flex; gap:8px; align-items:center; }
  .duo .mrow .mhead input.ctl { flex:1 1 auto; min-width:0; }
  .duo .mrow .mhead select.ctl { width:auto; }
  .duo .mrow .fld { margin-top:10px; }
  .duo .mrow .fld > label { margin-bottom:4px; }
  .duo .mrow .mrow-head select.ctl { width:auto; }
  .duo > .note { margin-top:16px; }
  .duo .dhead { min-height:26px; }
  /* The colour dot: one per philosopher, identical in the Settings card, the
     chat notices, and the run-start team card. */
  .duo .cdot { flex:none; width:10px; height:10px; border-radius:50%;
               background:var(--accent,var(--pl-muted)); }
  /* D47c: Academy editor layout. The council is the identity of the whole
     block, so its name sits in the header next to the title; each member card
     leads with a colour dot + name and pushes Remove to the far right, so a
     destructive action never sits between two inputs.
     D47h: the header WRAPS, so a long action label ("Open ACADEMY.yaml")
     moves to a second line instead of running off the panel edge. */
  .duo .dhead { flex-wrap:wrap; row-gap:6px; }
  .duo .dhead .btn { flex:none; white-space:nowrap; }
  .duo .dhead .dname { flex:0 1 200px; min-width:110px; }
  .duo .dhead .dcount { flex:none; font-size:11.5px; color:var(--pl-muted);
                        font-variant-numeric:tabular-nums; }
  .duo .subhead { display:flex; align-items:center; gap:8px;
                  margin:2px 0 6px; font-size:11.5px; color:var(--pl-muted); }
  /* D47e: Plato (the doer) model control — one session-wide value, shown in
     Duo and Academy as well as the composer picker. */
  .duo .doer-row { display:flex; align-items:center; gap:8px;
                   margin:8px 0 2px; flex-wrap:wrap; row-gap:4px; }
  .duo .doer-label { flex:none; font-size:12px; font-weight:600; }
  .duo .doer-model { flex:0 1 240px; min-width:140px; }
  .duo .mhead { display:flex; align-items:center; gap:8px; }
  .duo .mhead .mname { flex:1 1 auto; min-width:0; }
  .duo .mhead .mspacer { flex:1 1 auto; }
  .duo .mkind { flex:none; font-size:10px; font-weight:600;
                letter-spacing:.06em; text-transform:uppercase;
                padding:2px 7px; border-radius:10px;
                border:1px solid var(--pl-border); color:var(--pl-muted); }
  .duo .mrow .btn-danger { flex:none; }
  .duo .mhead .btn { flex:none; white-space:nowrap; }
  .duo .starter { display:flex; align-items:flex-start; gap:8px;
                  margin:10px 0; padding:8px 10px; border-radius:6px;
                  border:1px dashed var(--pl-border);
                  font-size:11.5px; color:var(--pl-muted); line-height:1.5; }
  .duo .starter.warn { border-style:solid;
                       border-color:var(--vscode-charts-yellow,#cca700);
                       color:var(--vscode-editor-foreground); }
  /* D49hb: the compact-model tip in Settings. A suggestion, not a warning:
     the accent edge and body text colour keep it readable without looking
     like an error. */
  .duo .modeltip { margin:10px 0 0; padding:8px 10px; border-radius:6px;
                   border:1px solid var(--pl-border);
                   border-left:3px solid var(--pl-accent);
                   font-size:11.5px; line-height:1.5;
                   color:var(--vscode-editor-foreground); }
  .duo .listfoot { display:flex; align-items:center; gap:10px;
                   margin-top:12px; }
  .duo .listfoot .lcount { font-size:11.5px; color:var(--pl-muted);
                           font-variant-numeric:tabular-nums; }
  /* D47b: powers are switch toggles, spaced so each '?' tooltip sits with
     its own control. The min-width:0 reset is required: the .sblock label
     rule (above) sets min-width:140px on every label in a section block,
     and the switch label matches it — width alone cannot shrink a
     min-width box, so the track (position:absolute inset:0) stretched
     into a 140px bar. */
  .duo .toggles { display:flex; align-items:center; gap:20px; flex-wrap:wrap; }
  .duo .sw { position:relative; width:28px !important; height:16px !important;
             min-width:0 !important; flex:none !important;
             display:inline-block !important;
             cursor:pointer; vertical-align:middle; }
  .duo .sw input { position:absolute; inset:0; width:100%; height:100%;
                   margin:0; opacity:0; cursor:pointer; }
  .duo .sw .tk { position:absolute; inset:0; border-radius:16px;
                 background:rgba(128,128,128,.35); transition:background .15s; }
  .duo .sw .tk::after { content:''; position:absolute; top:2px; left:2px;
                        width:12px; height:12px; border-radius:50%;
                        background:#fff; border:1px solid rgba(0,0,0,.15);
                        box-shadow:0 1px 1.5px rgba(0,0,0,.25);
                        transition:left .15s; }
  .duo .sw input:checked + .tk { background:var(--vscode-button-background,#0e639c); }
  .duo .sw input:checked + .tk::after { left:14px; }
  .duo .sw input:focus-visible + .tk { box-shadow:0 0 0 2px var(--vscode-focusBorder,#6a6a6a); }
  .duo .swtxt { font-size:12px; }
  /* Plato block in Orchestration (D45a-3/D45a-4): project-file state + actions.
     D47h: these rows wrap. The state text is long ("Using the global default
     (~/.plato/PLATO.md)") and used to crush the Open button onto two lines at a
     narrow width; now the button keeps its label and drops to its own line. */
  .workers-head { margin-top:18px; }
  .workers .pf { margin-top:14px; padding-top:12px;
                 border-top:1px solid var(--pl-border); }
  .workers .pline { display:flex; align-items:center; gap:10px;
                    min-height:28px; flex-wrap:wrap; padding:8px 0; }
  .workers .pline + .pline { margin-top:10px; }
  .workers .pname { font-size:12.5px; font-weight:600; min-width:110px; }
  .workers .pst { font-size:11.5px; color:var(--pl-muted);
                  min-width:0; overflow-wrap:anywhere; }
  .workers .spacer { flex:1 1 0; min-width:0; }
  /* An action in a wrapping row must never be squeezed or broken. */
  .workers .pline .btn { flex:none; white-space:nowrap; }
  /* Connection cards. */
  .conn-list { display:flex; flex-direction:column; gap:10px; }
  /* 2026-12-11: GitHub Copilot stands apart from the keyed providers, under an
     OR divider, because it is a different route in the person's head too. */
  .or-divider { display:flex; align-items:center; gap:10px; margin:18px 0 10px; }
  .or-divider::before, .or-divider::after { content:''; flex:1; height:1px;
    background:var(--pl-border); }
  .or-divider span { font-size:11px; letter-spacing:.12em; color:var(--pl-muted); }
  .conn { border:1px solid var(--pl-border); border-radius:8px;
          padding:12px 14px; background:transparent; }
  .conn .row1 { display:flex; align-items:center; gap:10px; }
  .conn .cid { font-weight:600; font-size:13.5px; }
  .conn .ckind { font-size:10.5px; color:var(--pl-muted);
                 border:1px solid var(--pl-border); border-radius:10px;
                 padding:1px 8px; text-transform:lowercase; }
  .conn .cstat { margin-left:auto; display:inline-flex; align-items:center;
                 gap:5px; font-size:11.5px; color:var(--pl-muted);
                 padding:2px 9px; border-radius:10px;
                 border:1px solid var(--pl-border); }
  .conn .cstat.set { color:var(--vscode-testing-iconPassed,#73c991);
                     border-color:rgba(115,201,145,.35); }
  .conn .cstat.miss { color:var(--vscode-testing-iconFailed,#f14c4c);
                      border-color:rgba(241,76,76,.35); }
  /* 2026-12-11: "signed in, waiting for Copilot" is normal, not a failure. */
  .conn .cstat.warn { color:var(--vscode-editorWarning-foreground,#d9a441);
                      border-color:rgba(217,164,65,.35); }
  /* 2026-12-11: visible activity while the host waits for Copilot. Motion is
     optional: a reader who asked for reduced motion gets the still ring. */
  .conn .spin { display:inline-block; width:11px; height:11px; margin-right:7px;
    border:2px solid rgba(217,164,65,.35);
    border-top-color:var(--vscode-editorWarning-foreground,#d9a441);
    border-radius:50%; vertical-align:-1px;
    animation:plspin .8s linear infinite; }
  @keyframes plspin { to { transform: rotate(360deg); } }
  @media (prefers-reduced-motion: reduce) { .conn .spin { animation: none; } }
  .conn .cstat .dot { width:7px; height:7px; border-radius:50%;
                      background:currentColor; }
  .conn .cbase { font-size:11.5px; color:var(--pl-muted);
                 word-break:break-all; margin-top:6px; }
  /* D47i: the action row. Delete was jammed against Refresh (measured: an
     identical 8px gap between Set key/Refresh and Refresh/Delete, so the
     destructive action read as part of the same group). Delete is now pushed
     to the far right behind a divider, so the eye groups Set key + Refresh and
     reads Delete as a separate, destructive action. */
  .conn .crow { display:flex; align-items:center; gap:8px;
                margin-top:10px; flex-wrap:wrap; }
  .conn .crow .crow-fill { flex:1 1 0; min-width:0; }
  .conn .crow .crow-sep { flex:none; width:1px; height:18px;
                background:var(--pl-border); margin:0 4px; }
  .conn .crow .btn-danger { margin-left:0; }
  /* D47l: the inline key field. Hidden until "Set key" is pressed, so the
     card's resting state is unchanged. It matches the Add-provider inputs. */
  .conn .keyrow { display:flex; align-items:center; gap:8px;
                  margin-top:8px; flex-wrap:wrap; }
  .conn .keyrow[hidden] { display:none; }
  .conn .keyrow .keyinput { flex:1 1 200px; min-width:0;
                  padding:6px 9px; font-size:12.5px; font-family:inherit;
                  border-radius:4px; border:1px solid var(--pl-border);
                  background:var(--vscode-input-background);
                  color:var(--vscode-input-foreground); outline:none; }
  .conn .keyrow .keyinput:focus {
                  border-color:var(--vscode-focusBorder,#6a6a6a); }
  /* Model multi-select inside a connection card. */
  .conn .picker { margin-top:10px; border:1px solid var(--pl-border);
                  border-radius:6px; overflow:hidden; }
  .conn .picker > summary { cursor:pointer; padding:7px 11px; font-size:12px;
                           color:var(--pl-muted); list-style:none;
                           display:flex; align-items:center; gap:6px; }
  .conn .picker > summary::-webkit-details-marker { display:none; }
  .conn .picker > summary::before { content:'\u25B8'; font-size:9px; }
  .conn .picker[open] > summary::before { content:'\u25BE'; }
  .conn .picker > summary:hover { color:var(--vscode-editor-foreground); }
  /* D49t: ONE model per line, name over its context window. Two columns of bare
     names truncated long ids to "openrouter-dots-studio/dots-3-no…" and said
     nothing about size; stacked, the name gets the full width and the window
     rides underneath. The list scrolls, because a provider can return hundreds. */
  .conn .modellist { display:block; padding:8px 11px;
                     max-height:280px; overflow-y:auto;
                     background:var(--vscode-input-background); }
  /* D49z: a read-only row — no pointer cursor and no hover, because there is
     nothing here to click. */
  .conn .mopt { display:flex; align-items:flex-start; gap:7px;
                padding:4px; font-size:12px; }
  .conn .mopt .mopt-text { flex:1; min-width:0; display:flex;
                           flex-direction:column; gap:1px; }
  .conn .mopt .mopt-name { white-space:nowrap; overflow:hidden;
                           text-overflow:ellipsis; }
  .conn .mopt .mopt-sub { color:var(--pl-muted); font-size:10.5px;
                          font-variant-numeric:tabular-nums;
                          white-space:nowrap; overflow:hidden;
                          text-overflow:ellipsis; }
  .conn .mopt span { overflow:hidden; text-overflow:ellipsis; }
  /* 2026-12-11 (Option A): not-offered models. One collapsed line, then a
     disclosure. The header is OUTSIDE the scroller, so it stays fixed; the
     list scrolls after about five rows and nowhere else does. */
  .conn .excluded-toggle { display:block; width:100%; text-align:left;
    margin-top:8px; padding:4px 0; border:0; background:none;
    color:var(--pl-muted); font-size:11.5px; cursor:pointer; }
  .conn .excluded-toggle:hover { color:var(--vscode-foreground); }
  .conn .excluded-toggle:focus-visible { outline:1px solid var(--vscode-focusBorder); }
  .conn .excluded-toggle::before { content:'▸'; display:inline-block;
    width:12px; transition:transform .12s ease; }
  .conn .excluded-toggle[aria-expanded="true"]::before { transform:rotate(90deg); }
  @media (prefers-reduced-motion: reduce) {
    .conn .excluded-toggle::before { transition:none; }
  }
  .conn .excluded-list { max-height:240px; overflow-y:auto;
    padding:2px 0 2px 12px; }
  /* 2026-12-11 (founder, screenshots): the rows read cramped. Whitespace
     carries the rhythm: 8px inside each row, 10px between rows, 2px under the
     id, 4px above the reason. */
  .conn .excluded-row { padding:8px 0; }
  .conn .excluded-row + .excluded-row { margin-top:10px; }
  .conn .excluded-id { font-size:11.5px; margin-bottom:2px; }
  .conn .excluded-reason { color:var(--pl-muted); font-size:11px;
    margin-top:4px; }
  .conn .excluded-detail { color:var(--pl-muted); font-size:10.5px;
    opacity:.8; margin-top:4px; }
  /* Add-connection card: the prominent CTA. */
  .add-card { border:1px dashed var(--pl-border); border-radius:8px;
              padding:16px 18px; margin-top:14px;
              background:rgba(128,128,128,.03); }
  .onboard-card { border:1px solid var(--pl-accent); border-radius:8px;
                  padding:14px 16px; margin-bottom:14px;
                  background:rgba(74,158,255,.06); }
  .onboard-card .onboard-title { font-size:13px; font-weight:600;
                                 margin-bottom:6px; }
  .onboard-card .onboard-body { margin:0; font-size:12px; line-height:1.55;
                                color:var(--pl-muted); }
  .add-card .add-title { font-size:13px; font-weight:600; margin-bottom:12px; }
  /* D47i: the add-provider grid used a fixed 130px label column, so a narrow
     panel crushed the inputs ("— or ent", "Base URL ("). auto-fit collapses it
     to one column with the labels above their inputs. The floor is
     min(220px, 100%) and NOT a bare 220px: auto-fit still honours a fixed
     minimum inside a smaller container, which overflowed by 28px at 300px. */
  .add-card .grid { display:grid;
                    grid-template-columns:repeat(auto-fit, minmax(min(220px, 100%), 1fr));
                    gap:10px 12px; align-items:center; }
  .add-card .grid > label { min-width:0; }
  .add-card label { font-size:12px; color:var(--pl-muted); }
  .add-card input, .add-card select { padding:6px 9px; font-size:12.5px;
                                      border-radius:4px;
                                      border:1px solid var(--pl-border);
                                      background:var(--vscode-input-background);
                                      color:var(--vscode-input-foreground);
                                      outline:none; width:100%; }
  .add-card .actions { margin-top:14px; display:flex; gap:8px;
                       align-items:center; flex-wrap:wrap; }
  .add-card .err { color:var(--vscode-testing-iconFailed,#f14c4c);
                   font-size:11.5px; margin-top:8px; }
  /* Button taxonomy (D38): primary / secondary / ghost / danger-icon. */
  .btn { font-family:inherit; cursor:pointer; border-radius:5px;
         padding:5px 12px; font-size:12px; line-height:1.4;
         transition:background .1s, border-color .1s, color .1s; }
  .btn-primary { background:var(--vscode-button-background);
                 color:var(--vscode-button-foreground); border:1px solid transparent; }
  .btn-primary:hover { background:var(--vscode-button-hoverBackground); }
  .btn-secondary { background:transparent;
                   color:var(--vscode-editor-foreground);
                   border:1px solid var(--pl-border); }
  .btn-secondary:hover { border-color:var(--vscode-focusBorder,#6a6a6a);
                         background:rgba(128,128,128,.06); }
  .btn-ghost { background:transparent; border:none; padding:5px 8px;
               color:var(--pl-muted); }
  .btn-ghost:hover { color:var(--vscode-editor-foreground);
                     text-decoration:underline; }
  /* D47g/D47j: TWO danger shapes, because one class cannot be both.
     D47g sized .btn-danger as a 24px square for the philosopher Remove icon,
     but sbtn('Delete', ..., 'danger') renders a TEXT label in the same class —
     measured, Delete became 24px wide with white-space:normal and wrapped to
     "Del/ete" at EVERY width. The icon and the labelled button are now distinct
     classes; sbtn picks the shape from the label it was given. */
  .btn-danger { background:transparent; border:1px solid var(--pl-border);
                color:var(--pl-muted); }
  .btn-danger:hover { color:var(--vscode-testing-iconFailed,#f14c4c);
                      border-color:rgba(241,76,76,.45);
                      background:rgba(241,76,76,.12); }
  .btn-danger:focus-visible { outline:1px solid var(--vscode-focusBorder,#6a6a6a);
                              outline-offset:1px; }
  /* The icon form: a small square with a real hit area, never a text label. */
  .btn-danger.btn-icon { display:inline-flex; align-items:center;
                justify-content:center; width:24px; height:24px; padding:0;
                border-color:transparent; font-size:14px; line-height:1; }
  /* A wall, not a dead click. NOT the native disabled attribute — that
     suppresses mouse events, so the tooltip could never explain the reason. */
  .btn-danger.btn-icon.is-off, .btn-danger.btn-icon.is-off:hover {
                color:var(--pl-muted); opacity:.35; cursor:default;
                border-color:transparent; background:transparent; }
  .btn.is-off, .btn.is-off:hover { opacity:.45; cursor:default;
                border-color:var(--pl-border); background:transparent; }
  /* A labelled button never breaks its own label. */
  .btn-danger:not(.btn-icon) { white-space:nowrap; flex:none; }
  /* D47j: the armed state of a two-step destructive button. Filled red so the
     second click is unmistakably the confirming one. */
  .btn-danger.is-armed,
  .btn-danger.is-armed:hover {
                background:var(--vscode-testing-iconFailed,#f14c4c);
                border-color:var(--vscode-testing-iconFailed,#f14c4c);
                color:#fff; }
  .note { font-size:11.5px; color:var(--pl-muted); margin-top:4px;
          line-height:1.45; }
  /* D49ac: a reply is the part the user READS, so its structure has to be
     visible without effort. It was not: body text is 13px and the headings were
     15/14/13/12.5px, so an h3 was the SAME size as the paragraph beneath it and
     an h4 was smaller than it — and every heading carried only .25em of space
     below, which set it on top of the text it introduced. The ladder now climbs
     clear of the body text and the space above a heading dominates the space
     below it, which is what makes a section read as a section. */
  .msg.bot { line-height:1.6; }
  .msg.bot p { margin:.5em 0; }
  /* D49ac follow-up: the ladder was climbing correctly and the report still read
     flat, because THE MODEL DOES NOT USE THE TOP OF IT. A real report was a
     single second-level heading for the title and a third-level heading for
     every section — so all three section headings landed on the weakest rung and
     the strong first and second rungs were dead weight. The ladder is now
     compressed so the rungs a model actually writes are all pronounced, at the
     cost of a shallower gap between them: ratios against the 13px body are
     1.62 / 1.46 / 1.31 / 1.15. */
  .msg.bot .md-h { line-height:1.25; }
  .msg.bot .md-h1 { font-size:21px; font-weight:700; margin:1.1em 0 .5em; }
  .msg.bot .md-h2 { font-size:19px; font-weight:700; margin:1.3em 0 .5em; }
  .msg.bot .md-h3 { font-size:17px; font-weight:700; margin:1.1em 0 .45em; }
  .msg.bot .md-h4 { font-size:15px; font-weight:600; margin:1em 0 .4em; }
  /* The first heading needs no space above it: the reply's own name line is
     already the separation, and a gap there just pushes the text down. */
  .msg.bot .md-h:first-child { margin-top:0; }
  .msg.bot ul, .msg.bot ol { margin:.5em 0; padding-left:1.5em; }
  .msg.bot li { margin:.3em 0; }
  /* D49ad: a section rule. The browser default is an inset grey groove, which
     reads as a UI divider rather than a document break. No height is needed: the
     stylesheet is border-box throughout, so the 1px border is the whole 1px. */
  .msg.bot hr { border:0; border-top:1px solid var(--pl-border);
                margin:1.2em 0; }
  .msg.bot blockquote { margin:.4em 0; padding:.1em .8em;
                        border-left:2px solid var(--pl-border);
                        color:var(--pl-muted); }
  .msg.bot blockquote p { margin:.15em 0; }
  .msg.bot code { background:var(--vscode-textCodeBlock-background,
                              rgba(128,128,128,.09));
                  font-family:var(--vscode-editor-font-family,monospace);
                  font-size:12px; padding:1px 4px; border-radius:3px; }
  .msg.bot a { color:var(--vscode-textLink-foreground); }
  /* D49is: a web link behaves like a Word link — the plain arrow/text cursor
     until Ctrl (Windows/Linux) or Cmd (macOS) is held, then the hand. */
  #log a[href] { cursor:auto; }
  body.linkmod #log a[href] { cursor:pointer; }
  .md-code { margin:.7em 0; border:1px solid var(--pl-border);
             border-radius:5px; overflow:hidden; position:relative; }
  /* D49fj: the bar is a row, and the copy control lives at its right end — so
     it can never sit over a long line of code. It is always present, because
     the renderer always emits it now. */
  .md-code .md-lang { display:flex; align-items:center; gap:8px;
                      min-height:26px; padding:0 5px 0 10px; font-size:10px;
                      letter-spacing:.06em; text-transform:uppercase;
                      color:var(--pl-muted);
                      background:var(--vscode-editorWidget-background,
                                      rgba(128,128,128,.12)); }
  .md-code .md-lang .lang { flex:1 1 auto; min-width:0; overflow:hidden;
                            text-overflow:ellipsis; white-space:nowrap; }
  .md-code pre { margin:0; padding:10px 12px; overflow-x:auto;
                 font-family:var(--vscode-editor-font-family,monospace);
                 font-size:11.5px; line-height:1.5;
                 background:var(--vscode-textCodeBlock-background,
                                rgba(128,128,128,.09)); }
  .md-code pre code { background:none; padding:0; font-size:inherit; }
  /* D49fh: copy. Nothing is drawn until the pointer is over the thing that can
     be copied, so a reply with no copy button costs exactly as much room as
     one with it. The code block carries its own; a reply carries one for the
     whole of its text. */
  .copy-btn, .msg-copy { opacity:0; cursor:pointer; font-family:inherit;
                         line-height:1; padding:5px; border-radius:4px;
                         border:1px solid transparent; background:none;
                         color:var(--pl-muted); display:inline-flex;
                         align-items:center; justify-content:center; }
  .copy-btn { flex:none; }
  /* The answer carries a 2px bar and 8px of padding, and the button's own
     border and padding sit between its box and the glyph: 1 + 5 = 6, so
     left:2px puts the glyph on the answer's first character and keeps the box
     clear of the bar. The 5px padding is what makes the control easy to hit
     with a pointer, not just easy to see. */
  .msg-copy { position:absolute; left:2px; bottom:2px; }
  .md-code:hover .copy-btn, .copy-btn:focus-visible,
  .msg.bot:hover .msg-copy, .msg-copy:focus-visible { opacity:1; }
  .copy-btn:hover, .msg-copy:hover { color:var(--vscode-editor-foreground);
                                     border-color:var(--pl-border); }
  .copy-btn:focus-visible, .msg-copy:focus-visible {
    outline:1px solid var(--pl-accent); outline-offset:1px; }
  /* D49fj: room under a reply for its copy control, and the air the answers
     were missing. The person's own turn keeps its measured bubble spacing. */
  .msg.bot { position:relative; margin:18px 0 14px; padding-bottom:20px; }
  /* D49je: Working notes. The model's narration while it works is muted and
     collapsed to one quiet line, like a tool chain; a click opens the same
     rendered markdown, smaller and muted, so it never competes with the
     person's messages, the final answer, the tool lines or the notices. */
  .work-block { margin:0 0 12px; }
  .msg.work-summary { color:var(--pl-muted); font-size:10.5px; line-height:1.6;
                      font-family:var(--vscode-editor-font-family, monospace);
                      background:none; border:0; padding:1px 0; margin:0;
                      display:block; width:100%; text-align:left; cursor:pointer; }
  .msg.work-summary .chev { display:inline-flex; align-items:center;
                            justify-content:center; width:13px; height:13px;
                            margin-right:5px; vertical-align:-3px; opacity:.75; }
  .msg.work-summary .chev svg { display:block; width:13px; height:13px;
                                transition:transform .12s ease; }
  .work-block.open .msg.work-summary .chev svg { transform:rotate(90deg); }
  .msg.work-summary:hover .chev,
  .msg.work-summary:focus-visible .chev { color:var(--pl-accent); opacity:1; }
  .msg.work-summary:focus-visible { outline:1px solid var(--pl-accent);
                                    outline-offset:2px; }
  .work-body { margin:4px 0 0 13px; padding:1px 0 1px 10px;
               border-left:1px solid var(--pl-border); }
  .work-body[hidden] { display:none; }
  .msg.bot.work-note { color:var(--pl-muted); font-size:12px; line-height:1.55;
                       margin:0 0 8px; padding:0; border-left:0; opacity:.95; }
  .msg.bot.work-note:last-child { margin-bottom:0; }
  .md-table { margin:.6em 0; overflow-x:auto; }
  .md-table table { border-collapse:collapse; font-size:12px; }
  .md-table th, .md-table td { border:1px solid var(--pl-border);
             padding:4px 9px; vertical-align:top; }
  .md-table th { background:var(--vscode-editorWidget-background,
                               rgba(128,128,128,.12)); font-weight:600; }
  /* D49dj: a local path is clickable, and an image path can show the image.
     The path is a span with data-path, never an href: following a link to a
     local file would navigate the chat away from itself. */
  .md-path { color:var(--vscode-textLink-foreground); cursor:pointer;
             text-decoration:underline; text-decoration-style:dotted;
             text-underline-offset:2px; }
  .md-path:hover, .md-path:focus { text-decoration-style:solid;
                                   outline:none; }
  .msg.bot code .md-path { background:none; padding:0; }
  /* A thumbnail is a HINT, not a picture: a small square that sits inside the
     running text without breaking the line. 64px in both directions, cover so
     it is a tidy square, and the file name lives in the title attribute —
     hovering names it, clicking opens the full image. */
  .md-thumb { display:inline-block; vertical-align:middle;
              margin:0 2px; width:64px; height:64px; max-width:100%;
              object-fit:cover; border:1px solid var(--pl-border);
              border-radius:3px; cursor:pointer;
              background:var(--vscode-editorWidget-background,
                             rgba(128,128,128,.08)); }
  .team-card { margin:.5em 0; padding:7px 10px; border:1px solid var(--pl-border);
               border-radius:5px; font-size:11.5px; }
  .team-card .team-name { font-weight:600; margin-bottom:4px; }
  .team-card .team-member { display:flex; gap:8px; align-items:baseline;
                            padding:1px 0; }
  .team-card .tm-name { font-weight:600; min-width:70px; }
  .team-card .tm-kind { font-size:10px; padding:1px 6px; border-radius:8px;
                        text-transform:uppercase; letter-spacing:.04em; }
  .team-card .tm-kind.is-coder { background:rgba(70,130,180,.2); }
  .team-card .tm-kind.is-observer { background:rgba(140,100,180,.2); }
  /* D47f: the same colour as the Settings card and the notices. */
  .team-card .tdot { display:inline-block; width:8px; height:8px;
                     border-radius:50%; margin-right:6px;
                     background:var(--accent,var(--pl-muted)); flex:none; }
  .team-card .tm-model { color:var(--pl-muted); }
  .team-card .tm-tier { font-size:10px; color:var(--pl-muted);
                        border:1px solid var(--pl-border); border-radius:8px;
                        padding:0 5px; }
  /* D47i: ONE section shell for every panel on the Settings page. Before this,
     Providers and Context were DETAILS sections (1px border, 5px radius) while
     Orchestration was a bare DIV with NO border at all - measured, it was the
     only section with no frame, which is why it read as a different kind of
     panel. All three now share this shell. */
  details.sec, .sec-static { border:1px solid var(--pl-border);
                border-radius:8px; margin-bottom:10px;
                background:var(--vscode-editorWidget-background,
                                           rgba(128,128,128,.03));
                overflow:hidden; }
  /* The header bar: taller than the old 29px strip, with its own background and
     a divider when open, so it reads as a title you can click, not a caption. */
  details.sec > summary, .sec-static > .sechead {
                display:flex; align-items:center; gap:8px;
                padding:9px 12px; font-weight:600;
                font-size:12.5px; user-select:none; list-style:none;
                background:var(--vscode-editorWidget-background,
                           rgba(128,128,128,.07));
                border-bottom:1px solid transparent; }
  details.sec > summary { cursor:pointer; }
  details.sec[open] > summary { border-bottom-color:var(--pl-border); }
  /* The disclosure marker: a real control with a hit area, not a 13px glyph. */
  details.sec > summary::before, .sec-static > .sechead::before {
                content:'\\25B8'; flex:none; width:16px; height:16px;
                display:inline-flex; align-items:center; justify-content:center;
                font-size:16px; line-height:1; color:var(--pl-muted);
                transition:transform .12s; }
  details.sec[open] > summary::before { transform:rotate(90deg); }
  details.sec > summary:hover, .sec-static > .sechead:hover {
                background:rgba(128,128,128,.11); }
  details.sec > summary:focus-visible, .sec-static > .sechead:focus-visible {
                outline:1px solid var(--vscode-focusBorder,#6a6a6a);
                outline-offset:-1px; }
  /* Orchestration is intentionally always-open, so its marker states that
     instead of pretending to toggle. */
  .sec-static > .sechead { cursor:default; }
  .sec-static > .sechead::before { transform:rotate(90deg); opacity:.55; }
  details.sec .secbody, .sec-static > .secbody { padding:12px 14px 14px; }
  .mrow { display:flex; gap:8px; margin:6px 0; }
  .mcard { flex:1; border:1px solid var(--pl-border); border-radius:5px;
           padding:8px 10px; cursor:pointer; }
  .mcard:hover { border-color:var(--vscode-focusBorder, #666); }
  .mcard.on { border-color:var(--vscode-focusBorder, #666);
              background:var(--vscode-editorWidget-background,
                              rgba(128,128,128,.12)); }
  .mcard .mtitle { font-weight:600; font-size:12px; }
  .mcard .mdesc { font-size:10.5px; color:var(--pl-muted); margin-top:2px; }
  .astat { margin:6px 0; }
  .astat .aok { font-size:11.5px; padding:5px 8px;
                border:1px solid var(--pl-border); border-radius:4px; }
  .astat .aerr { font-size:11.5px; padding:5px 8px; border-radius:4px;
                 border:1px solid var(--vscode-inputValidation-errorBorder, #f66);
                 color:var(--vscode-errorForeground, #f66); }
  .pdesc { font-size:11px; color:var(--pl-muted); font-style:italic;
           margin:4px 0 8px; padding:6px 8px; border-left:2px solid var(--pl-border); }
  /* D39g: #orchChip uses the shared status-row chip style (see the .hstatus
     block) - the old 10.5px one-off chip rule is gone. */
  /* Pinned run-status bar (Claude-code style): sits between the scrollable
     #log and the footer, so it is ALWAYS visible during a run — content
     scrolling below never buries it. Hidden otherwise & on settings/history. */
  #statusbar { display:flex; align-items:center; gap:8px; padding:5px 14px;
               border-top:1px solid var(--pl-border);
               font-size:12px; font-style:italic; color:var(--pl-muted);
               background:var(--vscode-editor-background); }
  #statusbar[hidden] { display:none; }
  #statusbar .pdot { width:8px; height:8px; border-radius:50%; flex:none;
               background:var(--vscode-focusBorder, #4a9eff);
               animation:platoPulse 1.1s ease-in-out infinite; }
  @keyframes platoPulse { 0%,100% { opacity:.2; transform:scale(.8); }
                          50% { opacity:1; transform:scale(1.15); } }
  #statusbar .dots::after { content:''; animation:platoDots 1.5s steps(4,end) infinite; }
  @keyframes platoDots { 0%{content:''} 25%{content:'.'} 50%{content:'..'} 75%{content:'...'} }
  /* D49t: the run's elapsed time lives HERE, in the status the user is already
     reading, instead of a second chip up in the header. One place to look while
     Plato works. */
  #statusbar .selapsed { font-style:normal; font-size:11px; margin-left:auto;
               font-variant-numeric:tabular-nums; }
  #statusbar.done { color:var(--vscode-testing-iconPassed, #73c991); }
  #statusbar.done .pdot { animation:none;
               background:var(--vscode-testing-iconPassed, #73c991); }
  /* D49bm: a parked run is not working, so the busy dot must not pulse. */
  #statusbar.paused .pdot { animation:none; opacity:.45; }
  #statusbar .sbtn { margin-left:auto; font-style:normal; font-size:11px;
               padding:2px 10px; border-radius:4px; cursor:pointer; border:none;
               background:var(--vscode-button-secondaryBackground,#3a3d41);
               color:var(--vscode-button-secondaryForeground,#ddd); }
  /* D39: drop #mctx (the "ctx 200.0k" label next to the model
     dropdown). Per-model context windows are still shown in the
     dropdown options themselves; the run's *current* context is the
     ring's job, not a label. */
  /* D40: the compact status pill is gone — the context ring's tooltip
     is the one compaction control. In its place (left of the status
     row): the conversation title chip, model-generated, hover reveals
     a pencil; click turns it into an inline input. */
  .ctitle { display:inline-flex; align-items:center; gap:5px;
            max-width:300px; padding:2px 10px;
            border:1px solid transparent; border-radius:999px;
            font-size:11px; line-height:1.4; color:var(--pl-muted);
            cursor:text; transition:color .1s, border-color .1s, background .1s; }
  .ctitle[hidden] { display:none; }
  .ctitle:hover { color:var(--vscode-editor-foreground);
                  border-color:var(--pl-border);
                  background:rgba(128,128,128,.08); }
  .ctitle #chatTitleText { white-space:nowrap; overflow:hidden;
                           text-overflow:ellipsis; }
  .ctitle .ctitle-edit { width:11px; height:11px; flex:none; opacity:0;
                         transition:opacity .1s; }
  .ctitle:hover .ctitle-edit { opacity:.7; }
  #chatTitleInput { font-family:inherit; font-size:11px; padding:2px 10px;
                    border:1px solid var(--vscode-focusBorder, #6a6a6a);
                    border-radius:999px; width:220px;
                    background:var(--vscode-input-background);
                    color:var(--vscode-input-foreground); outline:none; }
  #chatTitleInput[hidden] { display:none; }
  /* D39e: ring sits as a 24px overlay in the top-left corner of the
     textarea. The tooltip opens UPWARD into the chat-log area, so
     the user can read it without it covering typed text. */
  .ring-wrap { position:absolute; top:9px; right:14px;
               width:24px; height:24px; pointer-events:auto;
               z-index:2; }
  #contextRing { width:24px; height:24px; display:block; cursor:help; }
  #contextRing .track { fill:none; stroke:var(--pl-border); stroke-width:3; }
  #contextRing .fill { fill:none; stroke:var(--vscode-focusBorder, #4a9eff);
                       stroke-width:3; stroke-linecap:round;
                       transform:rotate(-90deg); transform-origin:50% 50%;
                       transition:stroke-dashoffset .25s ease,
                                  stroke .2s ease; }
  #contextRing.warn .fill { stroke:var(--vscode-editorWarning-foreground, #cca700); }
  #contextRing.crit .fill { stroke:var(--vscode-testing-iconFailed, #f14c4c); }
  #contextRing.unknown .fill { stroke:var(--pl-muted); opacity:.4; }
  #contextRing .label { font-size:8.5px; fill:var(--pl-muted);
                        font-family:var(--vscode-font-family);
                        text-anchor:middle; dominant-baseline:central; }
  /* D39e: opens UPWARD and is RIGHT-anchored because the ring lives
     in the textarea's top-right corner (same as D37's overlay).
     Centering would push half the 240px panel off the right edge. */
  #contextBreakdown { display:none; position:absolute;
                      right:-4px; bottom:36px;
                      min-width:240px; max-width:320px;
                      background:var(--vscode-editorWidget-background, #252526);
                      border:1px solid var(--pl-border); border-radius:6px;
                      padding:8px 10px; font-size:11.5px; z-index:5;
                      box-shadow:0 4px 14px rgba(0,0,0,.35);
                      color:var(--vscode-foreground); }
  .runitem.current { border-left:2px solid var(--pl-accent); }
  .runitem.current .rt::after { content:' \u2192'; color:var(--pl-accent); }
  /* D38b: keep the breakdown open while the cursor is on the ring OR
     the breakdown itself - the breakdown is now interactive (segmented
     control, range slider, button) so the user must be able to move
     their cursor into it. */
  /* D42d: hover shows the info breakdown only; the compaction controls
     are pinned-state only (click the ring). */
  .ring-wrap:not(.pinned):hover #contextBreakdown,
  .ring-wrap.pinned #contextBreakdown,
  .ring-wrap:focus-within #contextBreakdown,
  #contextBreakdown:hover,
  #contextBreakdown:focus-within { display:block; }
  #contextBreakdown #ctxb-compaction { display:none; }
  .ring-wrap.pinned #contextBreakdown #ctxb-compaction { display:block; }
  #contextBreakdown #ctxb-memory-controls { display:none; }
  .ring-wrap.pinned #contextBreakdown #ctxb-memory-controls { display:block; }
  #contextBreakdown .warn-note { color:var(--vscode-editorWarning-foreground, #cca700); }
  #contextBreakdown h4 { margin:0 0 4px; font-size:11px; color:var(--pl-muted);
                         text-transform:uppercase; letter-spacing:.06em; }
  #contextBreakdown .row { display:flex; justify-content:space-between; gap:10px;
                           padding:1px 0; }
  #contextBreakdown .row[hidden] { display:none; }
  #contextBreakdown .row .lbl { color:var(--pl-muted); }
  #contextBreakdown .row .val { font-variant-numeric:tabular-nums; }
  #contextBreakdown .note { margin-top:5px; font-size:10.5px;
                            color:var(--pl-muted); font-style:italic; }
  #contextBreakdown .note[hidden] { display:none; }
  /* D38b: compact controls live inside the ring's tooltip. */
  #contextBreakdown .ctxsep { height:1px; background:var(--pl-border);
                              margin:8px 0 6px; }
  #contextBreakdown .ctxctl-row { display:flex; align-items:center;
                                  gap:8px; padding:3px 0; }
  /* D42d: the display:flex above overrides the UA's [hidden] rule, so
     the threshold / compact-now rows never disappeared. Reinstate it. */
  #contextBreakdown .ctxctl-row[hidden] { display:none; }
  #contextBreakdown .ctxctl-row .lbl { font-size:11px;
                                       color:var(--pl-muted);
                                       min-width:62px; }
  #contextBreakdown .ctxseg { display:inline-flex; flex:1; border:1px solid var(--pl-border);
                              border-radius:4px; overflow:hidden; }
  #contextBreakdown .ctxseg button { background:transparent; border:none; flex:1;
                                     text-align:center;
                                     color:var(--pl-muted); cursor:pointer;
                                     font-size:11px; padding:3px 9px;
                                     font-family:inherit; }
  #contextBreakdown .ctxseg button + button { border-left:1px solid var(--pl-border); }
  #contextBreakdown .ctxseg button.on { background:var(--vscode-button-background);
                                        color:var(--vscode-button-foreground); }
  #contextBreakdown h4.mem-heading { display:flex; align-items:center; gap:6px; }
  #contextBreakdown #ctxb-thr { flex:1; padding:0; height:4px; }
  #contextBreakdown #ctxb-thr-live { font-variant-numeric:tabular-nums;
                                     font-size:11px; min-width:38px;
                                     text-align:right; }
  #contextBreakdown #ctxb-cnow { flex:0 0 auto; display:inline-flex;
                                align-items:center; justify-content:center;
                                width:26px; height:24px; font-size:11px;
                                padding:0; border-radius:4px;
                                line-height:1; white-space:nowrap; }
  #contextBreakdown #ctxb-cnow svg { flex:0 0 auto; display:block; }
  /* D42e: the Compact-now button sits directly under the Manual half
     of the mode switch - right-aligned, half the control column's
     width, same metrics as the segment buttons, so it reads as the
     action for Manual mode. */
  #contextBreakdown .cnow-wrap { position:relative; flex:1; display:flex;
                                 justify-content:flex-end; }
  /* D42h: custom tooltip - the webview strips native title tooltips,
     so hover the icon shows a styled bubble above it. */
  #ctxb-tt { position:fixed; z-index:9999; pointer-events:none; display:none;
             background:var(--vscode-editorWidget-background,#252526);
             color:var(--vscode-editor-foreground, var(--vscode-editorWidget-foreground, #cccccc));
             border:1px solid var(--vscode-editorWidget-border, var(--pl-border, #454545));
             padding:3px 8px; border-radius:4px; font-size:11px;
             box-shadow:0 2px 8px rgba(0,0,0,.3); white-space:nowrap; }
  #ctxb-tt.show { display:block; }
  /* Plato Memory confirmation dialog (in-page, Cancel is the default). */
  .mem-modal { position:fixed; inset:0; z-index:60; display:flex;
               align-items:center; justify-content:center; padding:16px;
               background:rgba(0,0,0,.45); }
  .mem-modal[hidden] { display:none; }
  .mem-dialog { background:var(--vscode-editorWidget-background, #252526);
                color:var(--vscode-foreground); border:1px solid var(--pl-border);
                border-radius:8px; padding:16px; width:100%; max-width:440px;
                box-shadow:0 8px 28px rgba(0,0,0,.4); }
  .mem-dialog p { margin:0 0 14px; font-size:12.5px; line-height:1.5; }
  .mem-actions { display:flex; justify-content:flex-end; gap:8px;
                 flex-wrap:wrap; }
  /* D39b: the composer is now two rows. Top row = textarea. Bottom
     row = controls, with a visible 1px divider so it reads as a
     distinct toolbar (Claude Code pattern). All controls live in
     this one row, with explicit slots: left = mode picker (and
     future commands/attachments land next to it), center = ring,
     right = pause/cancel + send. */
  .composer-bar { display:flex; align-items:center; gap:10px;
                  padding:6px 6px 4px; margin-top:-1px;
                  border-top:1px solid var(--pl-border);
                  position:relative; min-height:36px; }
  .composer-bar .bar-left { display:inline-flex; align-items:center;
                            gap:2px; min-width:0; }
  .composer-bar .bar-spacer { flex:1; }
  .composer-bar .future-attach { display:inline-flex; gap:4px; min-width:0; }
  /* 2026-12-07: a ~400px panel made the one-row toolbar shrink under its
     content and paint Pause/Stop over the mode and tool buttons. The host
     lets the panel go narrower than any min-width could stop, so the bar
     adapts: the left cluster takes row one and the run controls row two,
     pushed right, with nothing shrinking into another control. */
  @media (max-width: 420px) {
    .composer-bar { flex-wrap:wrap; row-gap:6px; }
    .composer-bar .bar-spacer { display:none; }
    /* The left cluster takes the whole first row, so the run controls (Pause
       + Stop + Send) wrap together onto row two. With only flex-start sizing,
       Pause stayed on row one and Stop dropped to row two alone. */
    .composer-bar .bar-left { flex:1 0 100%; }
    .composer-bar .bar-left > button,
    .composer-bar .cmd-btn, .composer-bar .clip-btn,
    #modeBtn, #go, .run-btn { flex:0 0 auto; }
    #pp { margin-left:auto; }
    #goWrap { margin-left:auto; flex:0 0 auto; }
  }
  /* D44c: the far-left composer cluster — the / command button and the
     paperclip — sits under the chat box's left edge. */
  .cmd-btn { display:inline-flex; align-items:center; justify-content:center;
             width:24px; height:24px; padding:0; border:none; border-radius:4px;
             background:transparent; color:var(--pl-muted); cursor:pointer; }
  .cmd-btn:hover { color:var(--vscode-editor-foreground);
                   background:rgba(128,128,128,.08); }
  .clip-btn { display:inline-flex; align-items:center; justify-content:center;
              width:24px; height:24px; padding:0; border:none; border-radius:4px;
              background:transparent; color:var(--pl-muted); cursor:pointer; }
  .clip-btn:hover { color:var(--vscode-editor-foreground);
                    background:rgba(128,128,128,.08); }
  .clip-btn[disabled] { opacity:.4; cursor:default; }
  /* D44a: attachment chips get their own row between the textarea and the
     composer bar. [hidden] is author-overridden so it needs the explicit
     rule to actually hide the row. */
  .attach-row { display:flex; flex-wrap:wrap; gap:4px 6px;
                padding:2px 10px 8px; }
  .attach-row[hidden] { display:none; }
  .attach-chip { display:inline-flex; align-items:center; gap:5px;
                 max-width:100%; padding:2px 5px 2px 9px; border-radius:10px;
                 border:1px solid var(--pl-border);
                 background:rgba(128,128,128,.09);
                 font-size:11px; color:var(--vscode-editor-foreground); }
  .attach-chip .ac-name { white-space:nowrap; overflow:hidden;
                          text-overflow:ellipsis; max-width:260px; }
  /* D49o: the image marker. A glyph, not a thumbnail — see addChip. */
  .attach-chip .ac-img { flex:none; font-size:10px; opacity:.75; }
  .attach-chip .ac-x { display:inline-flex; align-items:center;
                       justify-content:center; width:16px; height:16px;
                       margin:0; padding:0; border:none; border-radius:50%;
                       background:transparent; color:var(--pl-muted);
                       cursor:pointer; font-size:13px; line-height:1; }
  .attach-chip .ac-x:hover { color:var(--vscode-testing-iconFailed, #f14c4c);
                             background:rgba(241,76,76,.16); }
  /* 2026-12-07: the Quote affordance and the quote chip. The button anchors
     to the selection and is a real button, so a keyboard selection can take
     it too; Escape dismisses it and clears the highlight. */
  .quote-fab { position:fixed; z-index:40; display:inline-flex;
               align-items:center; padding:2px 10px; font-size:11.5px;
               font-family:inherit; border-radius:12px;
               border:1px solid var(--pl-border);
               background:var(--vscode-button-background);
               color:var(--vscode-button-foreground); cursor:pointer;
               box-shadow:0 2px 8px rgba(0,0,0,.35); }
  .quote-fab[hidden] { display:none; }
  .quote-fab:focus-visible { outline:1px solid var(--pl-accent);
                             outline-offset:1px; }
  #quoteRow .attach-chip .ac-name { max-width:220px; }
  /* Attachments (2026-11-30, limits): one quiet line under the chips. Since
     2026-12-01 it shows ONLY the room used; the rules are behind the control's
     hover and focus. It appears only while something is attached. */
  .attach-limits { display:flex; gap:12px; align-items:baseline;
                   flex-wrap:wrap; padding:0 10px 6px;
                   font-size:10.5px; line-height:1.5;
                   color:var(--pl-muted); }
  .attach-limits[hidden] { display:none; }
  .attach-limits .al-total { font:inherit; color:inherit; background:none;
                             border:none; padding:0; margin:0; cursor:pointer;
                             white-space:nowrap; text-align:left;
                             font-variant-numeric:tabular-nums; }
  .attach-limits .al-total:hover { color:var(--vscode-foreground); }
  .attach-limits .al-total:focus-visible {
                   outline:1px solid var(--pl-accent); outline-offset:2px; }
  .attach-limits .al-total[hidden] { display:none; }
  /* The rules, in the same small popover language as an attachment preview. */
  .attach-rules { display:none; position:fixed; z-index:60;
                  max-width:340px; padding:7px 9px;
                  background:var(--vscode-editorWidget-background, #252526);
                  border:1px solid var(--pl-border); border-radius:6px;
                  box-shadow:0 6px 20px rgba(0,0,0,.4);
                  font-size:11px; line-height:1.5;
                  color:var(--vscode-foreground); }
  .attach-rules.open { display:block; }
  /* D49bo: the queue. Flex-wrap is on the row itself, so a long queue stacks
     rather than pushing the Start control off the edge. The Start control only
     exists while the queue is held, so it reads as the way out of a hold. */
  .queue-row { flex-wrap:wrap; align-items:center; }
  .queue-row .queue-start { font-family:inherit; font-size:11px; padding:3px 9px;
                            border:1px solid var(--pl-border); border-radius:10px;
                            background:transparent; color:var(--pl-muted);
                            cursor:pointer; }
  .queue-row .queue-start:hover { color:var(--vscode-editor-foreground);
                                  border-color:var(--vscode-focusBorder, #6a6a6a); }
  /* The park's instruction is drawn in the composer itself, where the words
     are read and typed. Only the philosopher's phrase is a control; the rest
     of the sentence is text, and the overlay takes no pointer events, so a
     click anywhere else in the box still puts the caret in and lets the
     person type. The phrase is bounded and elided so a long name cannot run
     past the box. */
  .park-hint { position:absolute; pointer-events:none;
               left:calc(1.5px + 11px); right:calc(1.5px + 38px);
               top:calc(1.5px + 9px);
               font-family:var(--vscode-font-family); font-size:13px;
               line-height:1.5;
               color:var(--vscode-input-placeholderForeground, #999); }
  .park-hint button { display:inline-block; max-width:100%;
                      margin:0; padding:0; border:none; background:none;
                      font:inherit; font-size:13px; line-height:inherit;
                      color:#b48ad4; cursor:pointer; pointer-events:auto;
                      overflow:hidden; text-overflow:ellipsis;
                      white-space:nowrap; }
  .park-hint button:hover,
  .park-hint button:focus-visible { text-decoration:underline; }
  /* An author display rule outranks the user agent's [hidden] rule, so every
     element here that can be hidden says it again. */
  .park-hint[hidden], .park-hint button[hidden] { display:none; }
  /* The sentence wraps to two or three lines; the box grows to hold it and
     returns to its own height when the sentence goes. */
  .textarea-wrap.park-hint-on #q { min-height:80px; }
  /* Read by a screen reader, never drawn. */
  .sr-only { position:absolute; width:1px; height:1px; padding:0; margin:-1px;
             overflow:hidden; clip:rect(0 0 0 0); white-space:nowrap;
             border:0; }
  /* D39: mode picker trigger. Color hints at the active mode. */
  #modeBtn { display:inline-flex; align-items:center; gap:6px; margin-left:6px;
             background:transparent; border:1px solid transparent;
             color:var(--vscode-editor-foreground);
             font-family:inherit; font-size:12px; font-weight:500;
             padding:4px 8px; border-radius:5px; cursor:pointer; }
  #modeBtn:hover { background:rgba(128,128,128,.08); }
  #modeBtn .mode-icn { width:15px; height:15px; fill:none;
                        stroke:currentColor; stroke-width:2.2;
                        stroke-linecap:round; stroke-linejoin:round; }
  #modeBtn .caret { color:var(--pl-muted); flex:none; }
  /* D49ak: three distinct hues - plan=violet, edit=blue, auto=green.
     No two modes are the same color. The act mode's orange went with it. */
  /* D49fq: the mode is a colour cue, so the colour must follow the theme. These
     were fixed hexes: the auto green was 3.4:1 on Visual Studio's dark panel,
     and the plan purple was worse. The charts palette is the theme's own. */
  #modeBtn.mode-plan { color:var(--vscode-charts-purple,#b180d7); }
  #modeBtn.mode-edit { color:var(--vscode-charts-blue,#3794ff); }
  #modeBtn.mode-auto { color:var(--vscode-charts-green,#89d185); }
  /* Send button: same four-color palette, with readable text colors
     on each. */
  .btn-send { display:inline-flex; align-items:center; gap:6px;
              padding:5px 14px; border-radius:5px; border:1px solid transparent;
              font-family:inherit; font-size:12px; font-weight:600;
              cursor:pointer; color:#fff;
              transition:background .12s, transform .04s, box-shadow .12s; }
  .btn-send:active { transform:translateY(1px); }
  .btn-send:hover { filter:brightness(1.08);
                    box-shadow:0 1px 4px rgba(0,0,0,.25); }
  .btn-send[disabled] { opacity:.5; cursor:default; }
  /* Greyed means no action, so it must not light up under the cursor. */
  .btn-send[disabled]:hover { box-shadow:none; }
  /* At half strength the mode colour still read as a live button, so the
     disabled primary loses the colour as well: visibly inert, not just
     fainter. */
  #go[disabled] { opacity:.4; filter:saturate(.18); }
  #go[disabled]:hover { filter:saturate(.18); box-shadow:none; }
  /* The primary's wrapper exists so the greyed state can still explain itself:
     a disabled button does not open its own tooltip. */
  .go-wrap { display:inline-flex; }
  /* The primary shares the run controls' height, so the row reads as one. */
  #go { height:28px; }
  .btn-send .btn-send-icn { width:14px; height:14px; fill:none;
                             stroke:currentColor; stroke-width:2.2;
                             stroke-linecap:round; stroke-linejoin:round; }
  .btn-send.mode-plan { background:#9575cd; color:#fff; }
  .btn-send.mode-edit { background:#4a9eff; color:#fff; }
  .btn-send.mode-auto { background:#3bba6a; color:#0d2a18; }
  /* D39: shared popover styles for the model picker and the mode
     picker. The body attaches the popover to a fixed-position wrapper
     right under the trigger. */
  .popover { display:none; position:fixed; z-index:50;
             min-width:240px; max-width:360px; max-height:340px;
             background:var(--vscode-editorWidget-background, #252526);
             border:1px solid var(--pl-border); border-radius:6px;
             box-shadow:0 6px 20px rgba(0,0,0,.4);
             padding:6px; font-size:12px;
             color:var(--vscode-foreground);
             flex-direction:column; }
  .popover.open { display:flex; }
  .popover-search { display:flex; align-items:center; padding:0 4px 6px;
                    border-bottom:1px solid var(--pl-border); margin-bottom:4px; }
  .popover-search input { flex:1; background:transparent; border:none;
                          outline:none; color:var(--vscode-foreground);
                          font:inherit; padding:4px 4px; }
  .popover-list { overflow-y:auto; max-height:280px; }
  .popover-group-label { font-size:10.5px; text-transform:uppercase;
                         letter-spacing:.08em; color:var(--pl-muted);
                         padding:6px 8px 2px; }
  .popover-row { display:flex; align-items:center; gap:8px;
                 padding:5px 8px; border-radius:4px; cursor:pointer;
                 font-size:12px; }
  .popover-row:hover, .popover-row.active {
                 background:var(--vscode-list-hoverBackground,
                                 rgba(128,128,128,.12)); }
  .popover-row .pr-name { flex:1; white-space:nowrap;
                          overflow:hidden; text-overflow:ellipsis; }
  .popover-row .pr-meta { color:var(--pl-muted); font-size:11px;
                          font-variant-numeric:tabular-nums; }
  .popover-row .pr-check { color:var(--vscode-focusBorder, #4a9eff);
                           font-size:11px; width:10px; flex:none; }
  /* D49t: model rows are one model per line — the name, with its context window
     as a subtitle. Inline meta read as a second column and cramped as the list
     grew; stacked, the list scrolls without anything being cut short. */
  .popover-row.model-row { align-items:flex-start; padding:6px 8px; }
  .popover-row.model-row .pr-check { line-height:16px; }
  .popover-row .pr-text { flex:1; min-width:0; display:flex;
                          flex-direction:column; gap:1px; }
  .popover-row .pr-text .pr-name { flex:none; }
  .popover-row .pr-sub { color:var(--pl-muted); font-size:10.5px;
                         white-space:nowrap; overflow:hidden;
                         text-overflow:ellipsis;
                         font-variant-numeric:tabular-nums; }
  /* D44c: command-menu rows are two-line — label + usage on the first
     line, the command's one-line description beneath. */
  .popover-row.slash-row { flex-wrap:wrap; gap:0 8px; padding:6px 8px; }
  .popover-row.slash-row .pr-sub { flex-basis:100%; font-size:11px;
                                   color:var(--pl-muted); margin-top:2px;
                                   white-space:nowrap; overflow:hidden;
                                   text-overflow:ellipsis; }
  /* D44d: banner where older turns were folded into a summary. */
  .msg.compact { display:block; margin:3px 0 5px; padding:8px 10px;
                 border-left:2px solid var(--pl-border);
                 background:rgba(128,128,128,.06); }
  .msg.compact .cc-head { font-size:10.5px; text-transform:uppercase;
                          letter-spacing:.06em; color:var(--pl-muted);
                          margin-bottom:4px; }
  .msg.compact .cc-body { font-size:12px; line-height:1.5;
                          white-space:pre-wrap; color:var(--vscode-foreground); }
  /* D49dm: the divider's own control. It reveals the rows above for THIS chat;
     the setting is untouched, and a reload goes back to it. */
  .msg.compact .cc-show { display:inline-block; margin-top:6px; padding:2px 10px;
                          font:inherit; font-size:11px; cursor:pointer;
                          background:transparent; color:var(--vscode-textLink-foreground);
                          border:1px solid var(--pl-border); border-radius:9px; }
  .msg.compact .cc-show:hover { border-color:var(--vscode-focusBorder); }
  /* Mode picker popover rows: icon + name + 1-line explainer. */
  .mp-row { display:grid; grid-template-columns:18px 1fr;
            gap:6px 10px; align-items:start; padding:7px 8px;
            border-radius:5px; cursor:pointer; }
  .mp-row:hover, .mp-row.active { background:var(--vscode-list-hoverBackground,
                                                   rgba(128,128,128,.12)); }
  .mp-row .mp-icn { width:18px; height:18px; margin-top:1px;
                     fill:none; stroke:currentColor; stroke-width:2.2;
                     stroke-linecap:round; stroke-linejoin:round; }
  .mp-row .mp-name { font-size:12.5px; font-weight:600; }
  .mp-row .mp-desc { grid-column:2; font-size:11.5px; color:var(--pl-muted);
                     line-height:1.45; margin-top:3px; }
  /* D39c: popover icons match the picker/send palette. The popover
     uses a chip background behind the icon so it reads at a glance
     even in dim themes. */
  .mp-row .mp-icn { padding:3px; border-radius:5px; }
  .mp-row.mode-plan .mp-icn { color:var(--vscode-charts-purple,#b180d7); background:rgba(149,117,205,.16); }
  .mp-row.mode-edit .mp-icn { color:var(--vscode-charts-blue,#3794ff); background:rgba(74,158,255,.14); }
  .mp-row.mode-auto .mp-icn { color:var(--vscode-charts-green,#89d185); background:rgba(59,186,106,.12); }
  .mp-row.active.mode-plan .mp-icn { color:#fff; background:#9575cd; }
  .mp-row.active.mode-edit .mp-icn { color:#fff; background:#4a9eff; }
  .mp-row.active.mode-auto .mp-icn { color:#0d2a18; background:#3bba6a; }
  /* 2026-12-18: very short panes (<=300px tall, e.g. 346x247 or 300x220 in a
     docked Visual Studio tool window). Above 300 the layout is unchanged.
     Under it the header, statusbar and footer shrink their padding, the
     composer box becomes a one-line box that scrolls its own text, and the
     toolbar rows close up. Controls keep their own heights (24-28px). The
     status row (title + orchestration chip) goes below 260px so the
     transcript keeps some room. */
  @media (max-height: 300px) {
    header { padding:4px 10px 4px; gap:3px; }
    .hrow { gap:6px; }
    #log { padding:8px 12px; }
    #statusbar { padding:2px 12px; gap:6px; }
    footer { padding:4px 8px 4px; }
    #q { height:36px; min-height:36px; max-height:36px;
         padding:5px 40px 5px 9px; line-height:1.4; }
    .textarea-wrap.park-hint-on #q { height:52px; min-height:52px; max-height:52px; }
    .ring-wrap { top:6px; right:13px; }
    .composer-bar { padding:3px 6px 2px; min-height:32px; row-gap:2px; gap:6px; }
  }
  @media (max-height: 260px) {
    header .hstatus { display:none; }
  }
</style>
</head>
<body data-plato-tabs="${caps.tabs}" data-plato-relay="${caps.relay}" data-plato-noun="${caps.noun}" data-plato-new="${caps.newChat !== false}" data-plato-newtab="${caps.newChatTab === true}" data-plato-native-links="${(caps.host ?? 'vscode') === 'vscode'}">
<header>
  <div class="hrow htop">
    <span class="brand">Plato</span>
    <button id="modelBtn" class="model-btn" type="button" aria-haspopup="listbox" aria-expanded="false">
      <span class="model-btn-label">loading…</span>
      <svg class="caret" viewBox="0 0 24 24" width="10" height="10" aria-hidden="true"><polyline points="6 9 12 15 18 9"/></svg>
    </button>
    <select id="rsel" title="Reasoning effort (supported models only)" hidden></select>
    <div class="headnav">
      <button id="new" title="New chat" aria-label="New chat">
        <svg class="mark" viewBox="0 0 24 24" aria-hidden="true">
          <path d="M4.4 6.6 L3.6 0.6 L9.2 3.4 Z"/>
          <path d="M19.6 6.6 L20.4 0.6 L14.8 3.4 Z"/>
          <path fill-rule="evenodd" d="M12 2.6 C6.4 2.6 3.6 6.6 3.6 11.2 L3.6 15.8 C3.6 19.4 7.0 21.6 12 21.6 C17.0 21.6 20.4 19.4 20.4 15.8 L20.4 11.2 C20.4 6.6 17.6 2.6 12 2.6 Z M8.4 7.2 a3.4 3.4 0 1 0 0 6.8 a3.4 3.4 0 1 0 0 -6.8 z M8.4 9.1 a1.5 1.5 0 1 0 0 3 a1.5 1.5 0 1 0 0 -3 z M15.6 7.2 a3.4 3.4 0 1 0 0 6.8 a3.4 3.4 0 1 0 0 -6.8 z M15.6 9.1 a1.5 1.5 0 1 0 0 3 a1.5 1.5 0 1 0 0 -3 z"/>
          <path d="M12 13.2 L14.0 16.6 L10.0 16.6 Z"/>
        </svg>
      </button>
      <button id="hist" title="History">
        <svg class="icn" viewBox="0 0 24 24"><circle cx="12" cy="12" r="10"/><polyline points="12 6 12 12 16 14"/></svg>
      </button>
      <button id="gear" title="Settings">
        <svg class="icn" viewBox="0 0 24 24"><circle cx="12" cy="12" r="3"/><path d="M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 0 1 0 2.83 2 2 0 0 1-2.83 0l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 0 1-2 2 2 2 0 0 1-2-2v-.09A1.65 1.65 0 0 0 9 19.4a1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 0 1-2.83 0 2 2 0 0 1 0-2.83l.06-.06a1.65 1.65 0 0 0 .33-1.82 1.65 1.65 0 0 0-1.51-1H3a2 2 0 0 1-2-2 2 2 0 0 1 2-2h.09A1.65 1.65 0 0 0 4.6 9a1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 0 1 0-2.83 2 2 0 0 1 2.83 0l.06.06a1.65 1.65 0 0 0 1.82.33H9a1.65 1.65 0 0 0 1-1.51V3a2 2 0 0 1 2-2 2 2 0 0 1 2 2v.09a1.65 1.65 0 0 0 1 1.51 1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 0 1 2.83 0 2 2 0 0 1 0 2.83l-.06.06a1.65 1.65 0 0 0-.33 1.82V9a1.65 1.65 0 0 0 1.51 1H21a2 2 0 0 1 2 2 2 2 0 0 1-2 2h-.09a1.65 1.65 0 0 0-1.51 1z"/></svg>
      </button>
    </div>
  </div>
  <div class="hrow hstatus">
    <span id="chatTitle" class="ctitle" hidden title="Conversation title — click to edit">
      <span id="chatTitleText"></span>
      <svg class="icn ctitle-edit" viewBox="0 0 24 24"><path d="M17 3a2.85 2.83 0 1 1 4 4L7.5 20.5 2 22l1.5-5.5Z"/></svg>
    </span>
    <input id="chatTitleInput" hidden spellcheck="false" />
    <span class="hstatus-spacer"></span>
    <button id="orchChip" class="orch-chip" title="Who works on this task — click to change">&#9679; solo</button>
  </div>
</header>
<div id="log"></div>
<div id="welcome" hidden>
  <div class="welcome-inner">
    <svg class="welcome-owl" viewBox="0 0 24 24" width="28" height="28" aria-hidden="true" focusable="false">
      <path fill="currentColor" d="M4.4 6.6 L3.6 0.6 L9.2 3.4 Z"/>
      <path fill="currentColor" d="M19.6 6.6 L20.4 0.6 L14.8 3.4 Z"/>
      <path fill="currentColor" fill-rule="evenodd" d="M12 2.6 C6.4 2.6 3.6 6.6 3.6 11.2 L3.6 15.8 C3.6 19.4 7.0 21.6 12 21.6 C17.0 21.6 20.4 19.4 20.4 15.8 L20.4 11.2 C20.4 6.6 17.6 2.6 12 2.6 Z M8.4 7.2 a3.4 3.4 0 1 0 0 6.8 a3.4 3.4 0 1 0 0 -6.8 z M8.4 9.1 a1.5 1.5 0 1 0 0 3 a1.5 1.5 0 1 0 0 -3 z M15.6 7.2 a3.4 3.4 0 1 0 0 6.8 a3.4 3.4 0 1 0 0 -6.8 z M15.6 9.1 a1.5 1.5 0 1 0 0 3 a1.5 1.5 0 1 0 0 -3 z"/>
      <path fill="currentColor" d="M12 13.2 L14.0 16.6 L10.0 16.6 Z"/>
    </svg>
    <h3>What are we building today?</h3>
    <p>Type a task below and Plato will take it from there.</p>
    <p>Solo works alone; Duo adds a philosopher reading along; Academy seats up to five, each watching for something different.</p>
    <p class="welcome-hint">Type / for commands.</p>
  </div>
</div>
<div id="emptyState" hidden>
  <div class="empty-card">
    <svg class="empty-logo" viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="12" r="10"/><path d="M12 6v6l4 2"/></svg>
    <h3>Connect your first provider</h3>
    <p>Plato signs in to a provider when it answers — Anthropic, OpenAI,
       OpenRouter, or any compatible endpoint. Your API key stays in
       VS Code&rsquo;s secure storage.</p>
    <p class="empty-copilot">Already signed in to GitHub Copilot? Open
       Settings &rarr; Providers to use that plan &mdash; no API key.</p>
    <button id="emptyCta" class="btn-send mode-edit" type="button">Connect a provider</button>
  </div>
  <div class="empty-card" id="projCard" hidden>
    <h3>Set up this project&rsquo;s rules</h3>
    <p>This project has no PLATO.md yet. Plato always sends its built-in
       guidance; a PLATO.md adds rules for this project. Your AGENTS.md or
       CLAUDE.md stays yours too.</p>
    <button id="projCta" class="btn btn-secondary" type="button">View worker prompt</button>
  </div>
</div>
<div id="statusbar" hidden></div>
<footer style="position:relative;">
  <div class="textarea-wrap">
    <textarea id="q" rows="3" placeholder="Describe the change… (Enter to send, Shift+Enter for newline)"></textarea>
    <!-- The park's instruction, in the box. Shown only while a philosopher's
         park is on screen and the composer is empty; the phrase between the
         dashes is the only control. The static words carry aria-hidden, and
         the full sentence reaches a screen reader through #parkHintText,
         which the textarea points at while this shows. -->
    <div id="parkHint" class="park-hint" hidden><span aria-hidden="true">Tell Plato what to do differently — or </span><button id="parkHintUse" type="button"></button><span aria-hidden="true"> — then press Resume.</span></div>
    <span id="parkHintText" class="sr-only" hidden></span>
    <div class="ring-wrap" tabindex="0" aria-label="Context usage">
      <svg id="contextRing" viewBox="0 0 28 28" class="unknown" tabindex="0">
        <circle class="track" cx="14" cy="14" r="11"></circle>
        <circle class="fill" cx="14" cy="14" r="11"
                stroke-dasharray="69.115" stroke-dashoffset="69.115"></circle>
        <text class="label" x="14" y="14">--</text>
      </svg>
      <div id="contextBreakdown" role="tooltip">
        <h4>Context</h4>
        <div class="row"><span class="lbl">retained</span><span class="val" id="ctxb-total">--</span></div>
        <div class="row"><span class="lbl">base prompt</span><span class="val" id="ctxb-base">--</span></div>
        <div class="row"><span class="lbl">tool definitions</span><span class="val" id="ctxb-tooldefs">--</span></div>
        <div class="row"><span class="lbl">receipts + excerpts</span><span class="val" id="ctxb-receipts">--</span></div>
        <div class="row" id="ctxb-summary-row" hidden><span class="lbl">summary</span><span class="val" id="ctxb-summary">--</span></div>
        <div class="row"><span class="lbl">user</span><span class="val" id="ctxb-user">--</span></div>
        <div class="row"><span class="lbl">assistant</span><span class="val" id="ctxb-assistant">--</span></div>
        <div class="row"><span class="lbl">max</span><span class="val" id="ctxb-max">--</span></div>
        <div class="row"><span class="lbl">last request</span><span class="val" id="ctxb-last">--</span></div>
        <div class="note" id="ctxb-note">estimate, ~4 chars/token · the ring is what the next message carries; bulk tool output is re-read when needed</div>
        <div class="note" id="ctxb-next-note" hidden></div>
        <div class="note" id="ctxb-memory-label">Plato Memory: Short notes</div>
        <div class="note warn-note" id="ctxb-overflow" hidden></div>
        <div id="ctxb-memory-controls">
          <div class="ctxsep"></div>
          <h4 class="mem-heading"><span>Plato Memory</span><button type="button" class="help" id="ctxb-mem-info" aria-label="About Plato Memory">?</button></h4>
          <div class="ctxctl-row" id="ctxb-memory-row">
            <span class="lbl">This chat</span>
            <div class="ctxseg" role="group" aria-label="Plato Memory for this chat">
              <button type="button" id="ctxb-mem-short">Short notes</button>
              <button type="button" id="ctxb-mem-full">Full results</button>
            </div>
          </div>
          <div class="note" id="ctxb-mem-pending" hidden>Applies after this reply.</div>
        </div>
        <div id="ctxb-compaction">
          <div class="ctxsep"></div>
          <h4>Compaction</h4>
          <div class="ctxctl-row" id="ctxb-thr-row">
            <span class="lbl">Threshold</span>
            <input id="ctxb-thr" type="range" min="0.5" max="0.95" step="0.05" />
            <span class="val" id="ctxb-thr-live">80%</span>
          </div>
          <div class="ctxctl-row" id="ctxb-cnow-row">
            <span class="lbl"></span>
            <div class="cnow-wrap">
              <button type="button" id="ctxb-cnow" class="btn btn-secondary"
                      title="Compact now" aria-label="Compact now">
                <svg width="12" height="12" viewBox="0 0 24 24" fill="none"
                     stroke="currentColor" stroke-width="2" stroke-linecap="round"
                     stroke-linejoin="round" aria-hidden="true">
                  <path d="M8 3v3a2 2 0 0 1-2 2H3"></path>
                  <path d="M21 8h-3a2 2 0 0 1-2-2V3"></path>
                  <path d="M3 16h3a2 2 0 0 1 2 2v3"></path>
                  <path d="M16 21v-3a2 2 0 0 1 2-2h3"></path>
                </svg>
              </button>
            </div>
          </div>
        </div>
        <div id="ctxb-tt">Compact now</div>
      </div>
    </div>
  </div>
  <div class="attach-row" id="attachRow" hidden></div>
  <div class="attach-row" id="quoteRow" hidden></div>
  <!-- D49bo: its own row, not the attachment row. Attachments are consumed by
       the send; a queued message outlives runs, so the two must not share a
       container that is cleared at different times. -->
  <div class="attach-row queue-row" id="queueRow" hidden></div>
  <div class="attach-limits" id="attachLimits" hidden>
    <!-- 2026-12-01: the total IS the way in. The four-clause legend was read as
         a spec sheet; the rules now live behind this control's hover and focus.
         An (i) icon was rejected too, so the control is the words themselves. -->
    <button class="al-total" id="alTotal" type="button" hidden></button>
  </div>
  <div class="composer-bar">
    <div class="bar-left">
      <button id="cmds" class="cmd-btn" type="button" title="Commands (/…)"
              aria-label="Commands">
        <!-- D49bl: a forward slash inside a key cap. It was a bare BACKSLASH —
             the line ran top-left to bottom-right, the one glyph that means the
             opposite of what this button does. The box is what makes it read: a
             lone diagonal is just a stroke, and a slash inside a rounded square
             is a KEY, which is what the affordance is. 16px rather than the
             paperclip's 14, because a box is mostly empty space and measures
             lighter than a solid glyph at the same size — chosen by looking at
             it rendered, not by reasoning about the numbers. -->
        <svg width="16" height="16" viewBox="0 0 24 24" fill="none"
             stroke="currentColor" stroke-width="2" stroke-linecap="round"
             stroke-linejoin="round" aria-hidden="true">
          <rect x="3" y="3" width="18" height="18" rx="4"></rect>
          <line x1="15" y1="6" x2="9" y2="18"></line>
        </svg>
      </button>
      <div class="future-attach">
        <button id="clip" class="clip-btn" type="button" title="Attach files"
                aria-label="Attach files">
          <svg width="14" height="14" viewBox="0 0 24 24" fill="none"
               stroke="currentColor" stroke-width="2" stroke-linecap="round"
               stroke-linejoin="round" aria-hidden="true">
            <path d="M21.44 11.05l-9.19 9.19a6 6 0 0 1-8.49-8.49l9.19-9.19a4 4 0 0 1 5.66 5.66l-9.2 9.19a2 2 0 0 1-2.83-2.83l8.49-8.48"></path>
          </svg>
        </button>
      </div>
      <!-- The mode picker belongs to the LEFT cluster, where the composer bar's
           own design put it: it chooses what the next send does, so it sits
           with the other tools, not among the run controls. -->
      <button id="modeBtn" class="mode-btn mode-edit" type="button" aria-haspopup="listbox" aria-expanded="false">
        <svg class="mode-icn" id="modeBtnIcn" viewBox="0 0 24 24" aria-hidden="true"></svg>
        <span class="mode-btn-label" id="modeBtnLabel">act</span>
        <svg class="caret" viewBox="0 0 24 24" width="10" height="10" aria-hidden="true"><polyline points="6 9 12 15 18 9"/></svg>
      </button>
    </div>
    <span class="bar-spacer"></span>
    <!-- D49bm: every label, title and visibility here is set by paintFooter(),
         never by the click. Two controls at most: the primary (#go) and Stop,
         with Pause standing in only while the run works and the box is empty. -->
    <!-- One line on purpose: the icon must add no text nodes, because the
         button's own textContent is the label everywhere it is read (the
         field driver and the render harness both compare it). -->
    <button id="pp" class="run-btn" title="Pause after the current step — the run waits for Resume." hidden><svg class="run-icn" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><rect x="6" y="5" width="4" height="14" rx="1"></rect><rect x="14" y="5" width="4" height="14" rx="1"></rect></svg><span class="run-label" id="ppLabel">Pause</span></button>
    <button id="cx" class="run-btn stop" title="End this run now — the conversation stays." hidden><svg class="run-icn" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><rect x="5" y="5" width="14" height="14" rx="2"></rect></svg><span class="run-label">Stop</span></button>
    <span id="goWrap" class="go-wrap">
      <button id="go" class="btn-send mode-edit" type="button" title="Send">
        <svg class="btn-send-icn" id="goIcn" viewBox="0 0 24 24" aria-hidden="true"></svg>
        <span class="btn-send-label">Send</span>
      </button>
    </span>
  </div>
</footer>
<div id="settingsPage">
  <header class="shead">
    <span class="stitle">Plato Settings</span>
    <button id="sback" class="sback" type="button">All settings</button>
  </header>
  <div id="settingsFlash" hidden></div>
  <div id="sbody"></div>
</div>
<div id="historyPage">
  <header class="shead">
    <span class="stitle" id="htitle">History</span>
    <button id="hback" class="sback" type="button">Back to chat</button>
  </header>
  <div id="hsearch">
    <input id="hq" type="search" placeholder="Search chats and run records"
           aria-label="Search chats and run records" />
  </div>
  <div id="htabs" role="tablist">
    <button id="htab-chats" class="htab" role="tab" type="button">Chats</button>
    <button id="htab-runs" class="htab" role="tab" type="button">Run Records</button>
  </div>
  <div id="hibody"></div>
</div>
<div id="promptPage">
  <header class="shead">
    <span class="stitle">Worker prompt</span>
    <button id="pback" class="sback" type="button">Back to chat</button>
  </header>
  <div id="pbody"></div>
</div>
<div id="memoryConfirm" class="mem-modal" hidden>
  <div class="mem-dialog" role="alertdialog" aria-modal="true"
       aria-labelledby="memoryConfirmText">
    <p id="memoryConfirmText">Switch this chat to short notes? Plato will delete the full results saved here. New messages will keep short notes only.</p>
    <div class="mem-actions">
      <button type="button" id="memoryCancel" class="btn btn-secondary">Cancel</button>
      <button type="button" id="memorySwitch" class="btn btn-primary">Switch to short notes</button>
    </div>
  </div>
</div>
<script nonce="${nonce}">
  const vsapi = acquireVsCodeApi();
  // The build's webview minifier reads this block as raw text, so no
  // interpolation may appear inside it. The host writes the capabilities as
  // body attributes; this turns them back into the documented object.
  const capAttr = (name, fallback) => {
    const v = document.body.getAttribute(name);
    return v === null ? fallback : v;
  };
  const CAPS = {
    tabs: capAttr('data-plato-tabs', 'true') === 'true',
    relay: capAttr('data-plato-relay', 'true') === 'true',
    noun: capAttr('data-plato-noun', 'tab') === 'window' ? 'window' : 'tab',
    newChat: capAttr('data-plato-new', 'true') === 'true',
    newChatTab: capAttr('data-plato-newtab', 'false') === 'true',
    nativeLinks: capAttr('data-plato-native-links', 'false') === 'true',
  };
  window.__platoCaps = CAPS;
  // D49is: web links behave like Word links — Ctrl (Windows/Linux) or Cmd
  // (macOS) held turns the cursor into a hand and makes a click open the
  // browser. A plain click does nothing. The hover title carries the URL and
  // the platform's hint.
  const IS_MAC = /Mac|iPhone|iPad|iPod/.test(
    String(navigator.platform || '') + ' ' + String(navigator.userAgent || ''));
  const LINK_HINT = IS_MAC ? 'Cmd+click to open' : 'Ctrl+click to open';
  const linkModHeld = (e) => Boolean(e && (IS_MAC ? e.metaKey : e.ctrlKey));
  const syncLinkMod = (e) => {
    document.body.classList.toggle('linkmod', linkModHeld(e));
  };
  window.addEventListener('keydown', syncLinkMod);
  window.addEventListener('keyup', syncLinkMod);
  window.addEventListener('blur', () => syncLinkMod(null));
  const log = document.getElementById('log');
  const q = document.getElementById('q');
  // D49ak: edit replaced act as the default — it is the middle mode.
  let mode = 'edit';
  let busy = false;
  // 2026-12-09: what the composer held when a send was posted. A refused send
  // (no folder, no provider, a skill refusal) puts this back — nothing ran.
  let refusedSnapshot = null;
  let streaming = false;
  let runT0 = 0;
  // True while the run is parked. The pause owns the status line: a streamed
  // fragment can still be in flight behind the park, and repainting "writing"
  // over "Paused" would claim the run moved when it did not.
  let pauseHoldsStatus = false;
  const PAUSED_STATUS =
    'Paused — the pause does not survive closing this window.';
  // D49aq: the question card currently on screen, so the host can take it away
  // when the run is cancelled. Null when no card is open. No backticks here.
  let openQuestionCard = null;
  /** D49aw: the stuck card, so a cancel can take it away like any other card. */
  let openStuckCard = null;
  /** D49ax: the undo card, taken away when the undo runs or is dismissed. */
  let openUndoCard = null;
  /** D49bc: the reveal card — the file Plato cannot mask, offered in full. */
  let openRevealCard = null;
  let openOutsideCard = null;
  // D49dm: the chat view preference, applied on every render; the reveal is
  // this page's alone.
  let hideBeforeSummary = true;
  let earlierRevealed = false;
  /** D49cb: the model's mode request — the only card that can change a mode. */
  let openModeRequestCard = null;
  /**
   * D49cg: the approval card on screen, so a cancel can close it the way the
   * question card is closed. Without this the buttons stayed live after the run
   * was gone, and a click answered nothing while writing an echo row.
   */
  let openApprovalCard = null;
  /** 2026-12-02 (skills): the source question, and the /skills page card. */
  let openSkillsCard = null;
  let openSkillsPageCard = null;
  /** Box 2 (2026-12-03): the allowed-tools grant card. */
  let openSkillsGrantCard = null;
  /** Box 3 (2026-12-04): the hook consent card. */
  let openSkillsHooksCard = null;
  // D37 state. The caption + ring + pill all read from here.
  let lastMaxContext = null;
  let lastThreshold = 0.8;
  let lastModelMaxContext = null;
  // 2026-12-18: the last context payload's total (so a model change can
  // re-size the ring) and the last request's measured input tokens — kept
  // when a context event omits them, cleared only by the idle/empty payload.
  let lastContextTotal = null;
  let lastInputTokens = null;
  // 2026-12-19: the live working-context peak is separate from the retained
  // ring total. The secondary popover line reads this and the threshold.
  let lastRunPeak = null;
  let lastRunning = false;
  // 2026-12-19: Plato Memory per-chat state, from the host's memory payload.
  let memoryMode = 'short';
  let memoryPending = null;
  let memoryWorking = false;
  let memoryHasRaw = false;
  let memoryOverflow = null;
  let memoryDefault = 'short';
  // D43: no provider connected yet — drives the empty composer state.
  let hasConnections = true;
  // 2026-12-07: once a conversation has a row, the welcome block stays gone
  // for that conversation (a reconnect must not bring it back).
  let welcomeSpent = false;
  // D45a-2: null = not asked yet; true = no project rule file exists, so the
  // "Set up this project's rules" card shows under the connect card.
  let projMissing = null;
  vsapi.postMessage({ type: 'ready' });

  // D37 helpers -----------------------------------------------------------
  const RING_CIRC = 2 * Math.PI * 11; // matches the SVG r=11
  function fmtTok(n) {
    if (typeof n !== 'number' || !Number.isFinite(n)) return '--';
    // D49t: a million is 1M, not 1000k. Beyond 999,999 the industry reading
    // switches unit, and "1000k" makes the reader do the arithmetic.
    if (n >= 1000000) return (+(n / 1000000).toFixed(1)) + 'M';
    if (n >= 1000) return (n / 1000).toFixed(1) + 'k';
    return String(n);
  }
  function setRing(pct) {
    const ring = document.getElementById('contextRing');
    const fill = ring.querySelector('.fill');
    const lbl = ring.querySelector('.label');
    ring.classList.remove('warn', 'crit', 'unknown');
    if (pct == null || !Number.isFinite(pct)) {
      ring.classList.add('unknown');
      fill.setAttribute('stroke-dashoffset', String(RING_CIRC));
      lbl.textContent = '?';
      return;
    }
    const clamped = Math.max(0, Math.min(1, pct));
    fill.setAttribute('stroke-dashoffset', String(RING_CIRC * (1 - clamped)));
    lbl.textContent = Math.round(clamped * 100) + '%';
    if (clamped >= 0.9) ring.classList.add('crit');
    else if (clamped >= 0.7) ring.classList.add('warn');
  }
  // 2026-12-18: back to the initial unknown state — no conversation snapshot
  // (a restored chat stored before snapshots existed) or the host asked to
  // clear after a chat switch.
  function renderContextNote() {
    const el = document.getElementById('ctxb-next-note');
    if (!el) return;
    if (
      typeof lastRunPeak === 'number' && lastRunPeak > 0 &&
      typeof lastMaxContext === 'number' && lastMaxContext > 0
    ) {
      const pct = Math.round((lastRunPeak / lastMaxContext) * 100);
      el.textContent =
        (lastRunning ? 'This run reached ' : 'Last run reached ') +
        pct + '% · compacts at ' + Math.round(lastThreshold * 100) + '%';
      el.hidden = false;
    } else {
      el.textContent = '';
      el.hidden = true;
    }
  }
  const MEM_NL = String.fromCharCode(10);
  const MEM_HELP_ABOUT = [
    'Plato reads files and runs commands to help you. Plato Memory controls how much of that work stays in this chat.',
    '',
    'With Short notes, Plato keeps a short note of each step. With Full results, Plato keeps the exact details for later messages.',
    '',
    'This choice applies to this chat only.',
  ].join(MEM_NL);
  const MEM_HELP_SHORT = [
    'Plato keeps a short note and a small preview of what it read or ran.',
    '',
    'Good: Chats stay small and light; fewer tokens can lower API cost.',
    '',
    'Keep in mind: Plato reads the file or runs the command again when it needs more detail. This keeps the chat lean.',
  ].join(MEM_NL);
  const MEM_HELP_FULL = [
    'Plato keeps everything it read or ran in full.',
    '',
    'Good: Later messages can reuse exact details without reading or running again. This saves time and gives more precise answers.',
    '',
    'Keep in mind: Chats grow larger and use more tokens, so API cost can be higher. The record stays on this computer, inside this chat, and can include anything a file or command returned.',
  ].join(MEM_NL);
  function wireMemoryHelp() {
    const about = document.getElementById('ctxb-mem-info');
    if (about) wireHelp(about, MEM_HELP_ABOUT);
    const shortBtn = document.getElementById('ctxb-mem-short');
    if (shortBtn) wireHelp(shortBtn, MEM_HELP_SHORT);
    const fullBtn = document.getElementById('ctxb-mem-full');
    if (fullBtn) wireHelp(fullBtn, MEM_HELP_FULL);
  }
  function memoryLabelText() {
    return 'Plato Memory: ' + (memoryMode === 'full' ? 'Full results' : 'Short notes');
  }
  function renderMemory() {
    const label = document.getElementById('ctxb-memory-label');
    if (label) label.textContent = memoryLabelText();
    const shortB = document.getElementById('ctxb-mem-short');
    const fullB = document.getElementById('ctxb-mem-full');
    if (shortB) {
      shortB.classList.toggle('on', memoryMode === 'short');
      shortB.setAttribute('aria-pressed', memoryMode === 'short' ? 'true' : 'false');
    }
    if (fullB) {
      fullB.classList.toggle('on', memoryMode === 'full');
      fullB.setAttribute('aria-pressed', memoryMode === 'full' ? 'true' : 'false');
    }
    const pend = document.getElementById('ctxb-mem-pending');
    if (pend) {
      const show = memoryPending !== null && memoryPending !== memoryMode && memoryWorking;
      pend.hidden = !show;
      pend.textContent = show ? 'Applies after this reply.' : '';
    }
    const over = document.getElementById('ctxb-overflow');
    if (over) {
      const text = typeof memoryOverflow === 'string' ? memoryOverflow : '';
      over.hidden = text.length === 0;
      over.textContent = text;
    }
  }
  function applyMemory(m) {
    if (!m || typeof m !== 'object') return;
    if (m.mode === 'short' || m.mode === 'full') memoryMode = m.mode;
    memoryPending = m.pending === 'short' || m.pending === 'full' ? m.pending : null;
    memoryWorking = m.working === true;
    memoryHasRaw = m.hasRaw === true;
    memoryOverflow = typeof m.overflow === 'string' && m.overflow.length > 0
      ? m.overflow : null;
    if (m.defaultMode === 'short' || m.defaultMode === 'full') {
      memoryDefault = m.defaultMode;
    }
    renderMemory();
  }
  function closeMemoryConfirm() {
    const modal = document.getElementById('memoryConfirm');
    if (modal) modal.hidden = true;
  }
  function openMemoryConfirm() {
    const modal = document.getElementById('memoryConfirm');
    if (!modal) return;
    modal.hidden = false;
    const cancel = document.getElementById('memoryCancel');
    if (cancel) cancel.focus();
  }
  function requestMemoryMode(target) {
    tipHide();
    if (target !== 'short' && target !== 'full') return;
    if (
      target === 'short' && memoryMode === 'full' &&
      memoryPending !== 'short' && memoryHasRaw
    ) {
      openMemoryConfirm();
      return;
    }
    if (target === memoryMode && memoryPending === null) return;
    vsapi.postMessage({ type: 'set-memory-mode', value: target });
  }
  function clearContext() {
    lastMaxContext = null;
    lastContextTotal = null;
    lastInputTokens = null;
    lastRunPeak = null;
    lastRunning = false;
    setRing(null);
    for (const id of [
      'ctxb-total', 'ctxb-base', 'ctxb-tooldefs', 'ctxb-receipts',
      'ctxb-summary', 'ctxb-user', 'ctxb-assistant', 'ctxb-max', 'ctxb-last',
    ]) {
      const el = document.getElementById(id);
      if (el) el.textContent = '--';
    }
    const summaryRow = document.getElementById('ctxb-summary-row');
    if (summaryRow) summaryRow.hidden = true;
    renderContextNote();
  }
  function applyContext(c) {
    if (typeof c.maxContext === 'number') {
      lastMaxContext = c.maxContext;
    } else if (c.maxContext === null) {
      lastMaxContext = null;
    }
    if (typeof c.total === 'number') lastContextTotal = c.total;
    // A run's first context event has no last request yet and omits it, so
    // the number already on screen stays; the idle/empty payload sends null
    // explicitly to clear it.
    if (typeof c.lastInputTokens === 'number') lastInputTokens = c.lastInputTokens;
    else if (c.lastInputTokens === null) lastInputTokens = null;
    if (typeof c.peak === 'number') lastRunPeak = c.peak;
    else if (c.peak === null) lastRunPeak = null;
    if (typeof c.running === 'boolean') lastRunning = c.running;
    if (typeof c.threshold === 'number') {
      lastThreshold = c.threshold;
      const thr = document.getElementById('ctxb-thr');
      const thrLive = document.getElementById('ctxb-thr-live');
      if (thr) { thr.value = String(lastThreshold); }
      if (thrLive) {
        thrLive.textContent = Math.round(lastThreshold * 100) + '%';
      }
    }
    const pct =
      typeof lastMaxContext === 'number' && lastMaxContext > 0 &&
      typeof lastContextTotal === 'number'
        ? lastContextTotal / lastMaxContext
        : null;
    setRing(pct);
    // Breakdown: retained memory only, live working context is never here.
    const put = (id, v) => {
      const el = document.getElementById(id);
      if (el) el.textContent = fmtTok(v);
    };
    put('ctxb-total', lastContextTotal);
    put('ctxb-base', c.basePrompt);
    put('ctxb-tooldefs', c.toolDefs);
    put('ctxb-receipts', c.receipts);
    put('ctxb-summary', c.summary);
    put('ctxb-user', c.user);
    put('ctxb-assistant', c.assistant);
    put('ctxb-max', typeof lastMaxContext === 'number' ? lastMaxContext : null);
    const summaryRow = document.getElementById('ctxb-summary-row');
    if (summaryRow) {
      summaryRow.hidden = !(typeof c.summary === 'number' && c.summary > 0);
    }
    const last = document.getElementById('ctxb-last');
    if (last) {
      last.textContent =
        typeof lastInputTokens === 'number'
          ? fmtTok(lastInputTokens)
          : '--';
    }
    renderContextNote();
  }
  function applyCompaction(c) {
    // D44d: compaction is always auto at the threshold — Manual is gone.
    // The threshold slider and Compact-now are always shown and stay in
    // sync with the host payload.
    if (!c) return;
    lastThreshold = typeof c.threshold === 'number' ? c.threshold : 0.8;
    const thr = document.getElementById('ctxb-thr');
    const thrLive = document.getElementById('ctxb-thr-live');
    if (thr) { thr.value = String(lastThreshold); }
    if (thrLive) {
      thrLive.textContent = Math.round(lastThreshold * 100) + '%';
    }
    renderContextNote();
  }
  function updateModelCaption() {
    // D39: the "ctx 200.0k" label is gone. The model button now shows
    // just the bare model name. We keep this hook so callers (the
    // picker's selection handler, the models message handler) can
    // request a label refresh; the implementation is a no-op now.
  }
  function requestCompact() {
    // D44d: works whenever — mid-run it force-compacts the live run, idle
    // it folds the older turns into a summary (the host decides).
    vsapi.postMessage({ type: 'request-compact' });
  }
  // -----------------------------------------------------------------------

  // Pinned run-status bar (Claude-code style). Lives in #statusbar between
  // #log and the footer, so it is ALWAYS visible during a run — future tool
  // summaries and streamed text scroll in #log below, never bury it.
  //
  // D49t: the run's elapsed time lives HERE too. It used to be a second chip up
  // in the header beside Solo / new, which meant reading two places to answer
  // one question ("what is Plato doing, and how long has it been?"). The bar
  // now carries both: the status text, and the seconds ticking on the right.
  let statusEl = null, statusTextEl = null, statusElapsedEl = null;
  function ensureStatusBar() {
    const bar = document.getElementById('statusbar');
    if (!bar) return null;
    if (!statusEl) {
      bar.hidden = false;
      const d = document.createElement('span');
      d.className = 'pdot';
      const t = document.createElement('span');
      t.className = 'stext';
      const e = document.createElement('span');
      e.className = 'selapsed';
      bar.appendChild(d);
      bar.appendChild(t);
      bar.appendChild(e);
      statusEl = bar;
      statusTextEl = t;
      statusElapsedEl = e;
    }
    return statusEl;
  }
  function setStatus(text) {
    const bar = ensureStatusBar();
    if (!bar || !statusTextEl) return;
    if (pauseHoldsStatus && text !== PAUSED_STATUS) return;
    bar.classList.remove('done', 'paused');
    statusTextEl.textContent = text;
  }
  function clearStatus() {
    const bar = document.getElementById('statusbar');
    if (bar) {
      bar.hidden = true;
      bar.textContent = '';
      bar.classList.remove('done');
    }
    statusEl = null;
    statusTextEl = null;
    statusElapsedEl = null;
  }

  /** Sets the status line and dismisses the elapsed slot together. */
  function chipOn(txt, doneKind) {
    const bar = ensureStatusBar();
    if (!bar || !statusTextEl) return;
    if (statusElapsedEl) statusElapsedEl.textContent = '';
    bar.classList.toggle('done', Boolean(doneKind));
    statusTextEl.textContent = txt;
  }
  function chipOff() {
    clearStatus();
  }
  function refreshChip() {
    if (!busy || !runT0) { return; }
    // The bar must be up even before any setStatus has fired, or the timer
    // would tick into a hidden element.
    const bar = ensureStatusBar();
    if (!bar) return;
    if (statusElapsedEl) {
      statusElapsedEl.textContent =
        Math.floor((Date.now() - runT0) / 1000) + 's';
    }
  }
  setInterval(refreshChip, 1000);
  // 2026-12-18: while a run is busy the page tells the host it is still alive.
  // A frozen webview cannot report that it froze; the host logs a missing
  // heartbeat during an active run and uses it as a diagnostic.
  setInterval(() => {
    if (busy) { vsapi.postMessage({ type: 'hb', t: Date.now() }); }
  }, 2000);

  /**
   * 2026-12-07: a configured new chat draws the welcome block instead of a
   * blank panel. It is not part of #log — the transcript keeps its own job —
   * and shows only while a provider exists, the log is empty and no card is
   * waiting. It leaves in the same frame the first row lands, and
   * welcomeSpent makes that one-way for the conversation.
   */
  function updateWelcome() {
    const el = document.getElementById('welcome');
    if (!el) return;
    const logEl = document.getElementById('log');
    const rows = logEl ? logEl.children.length : 0;
    if (rows > 0) welcomeSpent = true;
    const show = hasConnections && !welcomeSpent && rows === 0
      && !openApprovalCard && !openQuestionCard;
    el.hidden = !show;
    // While the welcome fills the free space, an empty transcript must not
    // take half of it; the log returns the moment it has a row.
    if (logEl) logEl.hidden = !hasConnections || show;
  }

  // D43: swap the composer for the friendly empty state while no
  // provider is connected. Driven by the hasConnections signal that
  // every models/restore payload now carries; sendSettings() reposts
  // models after each connection change, so Add/Delete stay in sync.
  function applyEmptyState(has) {
    has = Boolean(has);
    if (hasConnections === has) { return; }
    hasConnections = has;
    const footer = document.querySelector('footer');
    const empty = document.getElementById('emptyState');
    const logEl = document.getElementById('log');
    const modelLabel = document.querySelector('#modelBtn .model-btn-label');
    if (footer) { footer.hidden = !has; }
    if (empty) { empty.hidden = has; }
    if (logEl) { logEl.hidden = !has; }
    // 2026-12-09: the staged-items line belongs to the no-provider card; once a
    // provider is connected the chips are back in the composer and the line
    // would only repeat them.
    if (has) {
      const note = document.getElementById('stagedNote');
      if (note) { note.remove(); }
    } else if (stagedNoteWanted) {
      // 2026-12-09: the card is the line's home; drawing it here keeps the
      // note true when the empty state appears after the staging.
      showStagedNote();
    }
    if (!has && modelLabel) { modelLabel.textContent = 'connect a provider'; }
    // Reconnect: the models payload already refreshed the label; only
    // fall back to the last known selection label if it exists.
    if (has && modelLabel && currentModelLabel) {
      modelLabel.textContent = currentModelLabel;
    }
    // D45a-2: while the empty composer is showing, ask once whether any
    // project rule file exists (drives the secondary card). Re-ask each time
    // the empty state reappears so a file created meanwhile is respected.
    if (has) {
      projMissing = null;
    } else if (projMissing === null) {
      vsapi.postMessage({ type: 'proj-files' });
    }
    updateWelcome();
  }

  // 2026-12-09: a staged selection or quote with no provider configured. The
  // host sends this when its information channel would be a blocking dialog
  // (Visual Studio); the line sits on the connect card, beside the button that
  // goes to Providers. VS Code shows a toast instead and never sends this.
  //
  // Once the host has asked for it, the line follows the CHIPS, not the event:
  // a chip held while the page loaded is flushed later, so the note is
  // recomputed when a chip arrives, leaves, or the card is shown.
  let stagedNoteWanted = false;
  function showStagedNote() {
    const card = document.querySelector('#emptyState .empty-card');
    if (!card) { return; }
    const sel = attachRow
      ? [...attachRow.querySelectorAll('.attach-chip')]
          .filter((c) => c.dataset.kind === 'selection').length
      : 0;
    const quo = quoteRow ? quoteRow.querySelectorAll('.attach-chip').length : 0;
    const parts = [];
    if (sel > 0) { parts.push(sel + (sel === 1 ? ' selection' : ' selections')); }
    if (quo > 0) { parts.push(quo + (quo === 1 ? ' quote' : ' quotes')); }
    let note = document.getElementById('stagedNote');
    if (parts.length === 0) {
      if (note) { note.remove(); }
      return;
    }
    if (!note) {
      note = document.createElement('p');
      note.id = 'stagedNote';
      note.className = 'staged-note';
      card.appendChild(note);
    }
    note.textContent = parts.join(' and ') + ' waiting to be sent.';
  }

  // D39: modes live in a popover (#modePicker) anchored under
  // #modeBtn. The popover is built once and re-rendered on each
  // open (cheap). Selecting fires the same mode postMessage.
  // Mode icons are inline SVGs to avoid an extra round-trip.
  // D39c: mode icons are now visible at a glance (thicker strokes,
  // filled backgrounds). Each mode has a distinct hue so the user
  // can tell them apart at a glance, and the same icon shows up on
  // the send button so the action's consequence is reinforced.
  // The four colors form a clear escalation:
  //   plan = green  (calm, read-only)
  //   edit = amber  (caution, files being written)
  //   act  = red    (full power, shell + writes)
  //   auto = purple (hands-off, AI drives)
  const MODE_ICONS = {
    plan: '<circle cx="12" cy="12" r="9"/><circle cx="12" cy="12" r="3.5"/>',
    edit: '<path d="M12 20h9"/><path d="M16.5 3.5a2.121 2.121 0 0 1 3 3L7 19l-4 1 1-4 12.5-12.5z"/>',
    auto: '<circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 2"/>',
  };
  const MODE_DESCS = {
    plan: 'Read-only. Plato can look at files and run commands that only read, but never changes anything on disk.',
    edit: 'Writes and commands, each behind an approval card. A file you approve once is not asked about again this session.',
    auto: 'No approval clicks, web requests included. Plato runs end-to-end on its own — watch it, and stop it if it goes wrong.',
  };
  function setMode(m) {
    m = (m === 'plan' || m === 'edit' || m === 'auto') ? m : 'edit';
    mode = m;
    const btn = document.getElementById('modeBtn');
    const lbl = document.getElementById('modeBtnLabel');
    const icn = document.getElementById('modeBtnIcn');
    const send = document.getElementById('go');
    const sendIcn = document.getElementById('goIcn');
    const footer = document.querySelector('footer');
    if (btn) {
      btn.classList.remove('mode-plan', 'mode-edit', 'mode-auto');
      btn.classList.add('mode-' + m);
    }
    if (lbl) { lbl.textContent = m; }
    if (icn) { icn.innerHTML = MODE_ICONS[m] || ''; }
    if (send) {
      send.classList.remove('mode-plan', 'mode-edit', 'mode-auto');
      send.classList.add('mode-' + m);
    }
    if (sendIcn) { sendIcn.innerHTML = MODE_ICONS[m] || ''; }
    // D39c: textbox border tracks the active mode so the user gets
    // a second visual cue of what their next send will do.
    if (footer) {
      footer.classList.remove('mode-plan', 'mode-edit', 'mode-auto');
      footer.classList.add('mode-' + m);
    }
  }
  setMode(mode);

  // --- D39: popover helper. position:fixed wrapper so it escapes any
  // overflow:hidden ancestor; we compute left/top from the trigger.
  const openPopover = (pop, trigger, opts) => {
    pop.classList.add('open');
    document.body.appendChild(pop);
    const r = trigger.getBoundingClientRect();
    const pw = pop.offsetWidth;
    const ph = pop.offsetHeight;
    let left, top;
    // D44c: leftEdge anchors the popover's left edge to the trigger's left
    // (the command menu floats above the textarea's top-left); the default
    // centers it, which the model/mode pickers rely on.
    const edgeLeft = !!(opts && opts.leftEdge);
    const side = edgeLeft ? r.left + 2 : r.left + r.width / 2 - pw / 2;
    if (opts && opts.up) {
      top = r.top - ph - 6;
      left = side;
    } else {
      top = r.bottom + 6;
      left = side;
    }
    const vw = window.innerWidth, vh = window.innerHeight;
    left = Math.max(8, Math.min(left, vw - pw - 8));
    if (top + ph > vh - 8) { top = vh - ph - 8; }
    if (top < 8) { top = 8; }
    pop.style.left = left + 'px';
    pop.style.top = top + 'px';
    if (opts && opts.focus) { opts.focus.focus(); }
  };
  const closePopover = (pop) => {
    pop.classList.remove('open');
    if (pop.parentNode) { pop.parentNode.removeChild(pop); }
  };
  // Click-outside + Esc-to-close.
  document.addEventListener('mousedown', (e) => {
    for (const pop of document.querySelectorAll('.popover.open')) {
      if (pop.contains(e.target)) { continue; }
      const trig = pop.dataset.trigger;
      if (trig && document.getElementById(trig) &&
          document.getElementById(trig).contains(e.target)) { continue; }
      closePopover(pop);
    }
  });
  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') {
      // 2026-12-07: a quote affordance on screen is dismissed by Esc, and the
      // selection it was anchored to is cleared with it.
      if (quoteBtn && !quoteBtn.hidden) {
        hideQuoteButton();
        const sel = window.getSelection();
        if (sel) sel.removeAllRanges();
      }
      // Box 2: Esc dismisses the grant card, which is not a refusal for the
      // conversation — the host remembers only an explicit Keep asking.
      if (openSkillsGrantCard) { answerSkillsGrant('dismiss'); }
      // Box 3: the same rule for the hook consent card. Esc dismisses this
      // run's question and stores nothing, so the next run asks again.
      if (openSkillsHooksCard) { answerSkillsHooks('dismiss'); }
      for (const pop of document.querySelectorAll('.popover.open')) {
        closePopover(pop);
        const trig = pop.dataset.trigger;
        if (trig) { document.getElementById(trig)?.focus(); }
      }
    }
  });

  // --- D39: mode picker popover.
  const modePop = document.createElement('div');
  modePop.className = 'popover';
  modePop.dataset.trigger = 'modeBtn';
  modePop.setAttribute('role', 'listbox');
  const modeBtn = document.getElementById('modeBtn');
  const renderModePop = () => {
    modePop.textContent = '';
    for (const m of ['plan', 'edit', 'auto']) {
      const row = el('div', 'mp-row mode-' + m);
      row.dataset.mode = m;
      row.setAttribute('role', 'option');
      if (m === mode) { row.classList.add('active'); row.setAttribute('aria-selected', 'true'); }
      const icn = document.createElement('svg');
      icn.className = 'mp-icn';
      icn.setAttribute('viewBox', '0 0 24 24');
      icn.innerHTML = MODE_ICONS[m];
      const name = el('div', 'mp-name', m);
      const desc = el('div', 'mp-desc', MODE_DESCS[m]);
      row.appendChild(icn);
      row.appendChild(name);
      row.appendChild(desc);
      row.addEventListener('click', () => {
        setMode(m);
        closePopover(modePop);
        vsapi.postMessage({ type: 'mode', value: m });
        modeBtn.focus();
      });
      modePop.appendChild(row);
    }
  };
  modeBtn.addEventListener('click', () => {
    if (modePop.classList.contains('open')) {
      closePopover(modePop);
      return;
    }
    renderModePop();
    openPopover(modePop, modeBtn, { up: true });
  });

  // --- D39: model picker popover.
  // Replaces the native #msel. State lives in closure vars; the
  // popover is rebuilt on the models postMessage and on open.
  const modelPop = document.createElement('div');
  modelPop.className = 'popover';
  modelPop.dataset.trigger = 'modelBtn';
  modelPop.setAttribute('role', 'listbox');
  const modelBtn = document.getElementById('modelBtn');
  const modelBtnLabel = modelBtn.querySelector('.model-btn-label');
  let currentModel = '';
  let currentModelLabel = '';
  let currentModelMaxCtx = null;
  let lastModelItems = [];
  const fmtCtx = (n) => {
    if (typeof n === 'number' && n > 0) {
      // D49t: switch unit past 999,999 — 1M, never 1000k.
      if (n >= 1000000) { return Math.round(n / 1000000) + 'M'; }
      if (n >= 1000) { return Math.round(n / 1000) + 'k'; }
      return String(n);
    }
    return null;
  };
  const setModelSelected = (value, label, maxCtx) => {
    currentModel = value;
    currentModelLabel = label;
    currentModelMaxCtx = maxCtx;
    modelBtnLabel.textContent = label || (value ? value : 'select model');
    // D47e: the doer rows in Duo/Academy show the same value as the composer —
    // one session-wide model, two views of it.
    for (const fn of doerRowPaints) { fn(); }
  };
  // Registered by doerRow(); each paints its label from currentModel/Label.
  const doerRowPaints = [];
  /**
   * D47e: a model control for Plato (the doer) inside a mode block. It posts
   * the same {type:'model'} message as the composer picker, so both views stay
   * synced by construction — there is no second stored value.
   */
  const doerRow = (intro) => {
    const row = el('div', 'doer-row');
    row.appendChild(el('span', 'doer-label', "Plato\u2019s model")); // D47f: was 'Plato — the doer'
    const selEl = el('select', 'ctl doer-model');
    const paint = () => {
      selEl.textContent = '';
      const items = lastModelItems.slice();
      if (currentModel && !items.some((it) => String(it.value) === currentModel)) {
        items.push({ value: currentModel, label: currentModelLabel || currentModel });
      }
      for (const it of items) {
        const o = el('option', null, String(it.label || it.value));
        o.value = String(it.value);
        selEl.appendChild(o);
      }
      selEl.value = currentModel;
    };
    paint();
    doerRowPaints.push(paint);
    selEl.addEventListener('change', () => {
      // D47h FIX: update the ONE shared value before posting, exactly as the
      // composer popover does (setModelSelected + post). Previously this only
      // posted, so the shared value kept the old model; the host accepted the
      // new one and posted its state back, whose preserve logic then re-applied
      // that stale value and the select snapped back. Writing the shared value
      // here makes the host echo a no-op paint of the new value.
      const chosen = selEl.value;
      const item = lastModelItems.find(
        (it) => String(it.value || '') === chosen);
      setModelSelected(
        chosen,
        item ? String(item.label || chosen) : (currentModelLabel || chosen),
        item ? item.maxContext : null,
      );
      vsapi.postMessage({ type: 'model', value: chosen });
    });
    row.appendChild(selEl);
    row.appendChild(iHelp(intro + ' Shared with this chat and every mode; '
      + 'change it here or in the composer - it is the same setting.'));
    return row;
  };
  const renderModelPop = () => {
    modelPop.textContent = '';
    const search = el('div', 'popover-search');
    const sinput = el('input');
    sinput.type = 'text';
    sinput.placeholder = 'Search models\u2026';
    search.appendChild(sinput);
    modelPop.appendChild(search);
    const list = el('div', 'popover-list');
    modelPop.appendChild(list);
    const items = lastModelItems || [];
    const filtered = [];
    for (const it of items) {
      const label = String(it.label || it.value || '');
      const hay = (label + ' ' + String(it.group || '')).toLowerCase();
      if (sinput.value && !hay.includes(sinput.value.toLowerCase())) { continue; }
      filtered.push(it);
    }
    let lastGroup = null;
    for (const it of filtered) {
      const g = String(it.group || '');
      if (g !== lastGroup) {
        list.appendChild(el('div', 'popover-group-label', g));
        lastGroup = g;
      }
      const value = String(it.value || '');
      const label = String(it.label || value);
      const max = it.maxContext;
      // D49t: one model per row, name over its context window. The window used
      // to sit inline beside the name, which reads as a second column and gets
      // cramped as the list grows; as a subtitle it stays legible and the list
      // scrolls. The row is a MODIFIER on the shared popover row so the mode and
      // slash pickers keep their own layout.
      const row = el('div', 'popover-row model-row');
      row.dataset.value = value;
      row.setAttribute('role', 'option');
      const text = el('span', 'pr-text');
      const name = el('span', 'pr-name', label);
      const ctx = fmtCtx(max);
      const sub = el('span', 'pr-sub',
        ctx ? ctx + ' context' : 'context unknown');
      const check = el('span', 'pr-check', value === currentModel ? '\u2713' : '');
      text.appendChild(name);
      text.appendChild(sub);
      row.appendChild(check);
      row.appendChild(text);
      if (value === currentModel) {
        row.classList.add('active');
        row.setAttribute('aria-selected', 'true');
      }
      row.addEventListener('click', () => {
        setModelSelected(value, label, max);
        vsapi.postMessage({ type: 'model', value });
        closePopover(modelPop);
        modelBtn.focus();
      });
      list.appendChild(row);
    }
    if (filtered.length === 0) {
      list.appendChild(el('div', 'popover-row',
        sinput.value ? 'No matches' : 'No models'));
    }
    // Fallback row: if the current model isn't in the list (e.g.
    // connection offline, custom model), still show it so the user
    // can see what's selected.
    if (currentModel &&
        !items.some((it) => String(it.value || '') === currentModel)) {
      const row = el('div', 'popover-row model-row');
      row.dataset.value = currentModel;
      const text = el('span', 'pr-text');
      const name = el('span', 'pr-name', currentModelLabel || currentModel);
      const sub = el('span', 'pr-sub', 'not in the fetched list');
      const check = el('span', 'pr-check', '\u2713');
      text.appendChild(name);
      text.appendChild(sub);
      row.appendChild(check);
      row.appendChild(text);
      row.classList.add('active');
      row.setAttribute('aria-selected', 'true');
      row.style.opacity = '.7';
      row.addEventListener('click', () => {
        closePopover(modelPop);
        modelBtn.focus();
      });
      list.appendChild(row);
    }
    sinput.addEventListener('input', () => renderModelPop());
    sinput.addEventListener('keydown', (e) => {
      if (e.key === 'Enter' || e.key === 'ArrowDown') {
        const first = list.querySelector('.popover-row');
        if (first && first.dataset.value) { first.click(); }
        e.preventDefault();
      } else if (e.key === 'Escape') {
        closePopover(modelPop);
        modelBtn.focus();
      }
    });
  };
  modelBtn.addEventListener('click', () => {
    if (!hasConnections) {
      // D43: no models exist yet — take the user to onboarding instead
      // of an empty picker.
      requestSettings();
      return;
    }
    if (modelPop.classList.contains('open')) {
      closePopover(modelPop);
      return;
    }
    renderModelPop();
    openPopover(modelPop, modelBtn, { up: false });
    const sinput = modelPop.querySelector('input');
    if (sinput) { sinput.focus(); }
  });



  // The primary control's job follows the state, and so does its click: at a
  // park it resumes the run with the composer's words; otherwise it sends.
  document.getElementById('go').addEventListener('click', () => {
    if (pauseParked) { resumeRun(); return; }
    ask();
  });
  // The Plato mark beside history and settings starts a conversation. On a
  // host with tabs (including the activity-bar chat, whose own surface has
  // none) it opens a new tab, exactly like the title-bar mark. A window with
  // one surface (Visual Studio) keeps the clearing behaviour, which is the
  // only sensible meaning of "new" there.
  const newBtn = document.getElementById('new');
  if (CAPS.newChat) {
    newBtn.title = 'New chat';
    newBtn.addEventListener('click', () => {
      // D44a: a fresh chat drops any chips. The host's newChat resets
      // pendingAttachments and pendingHistory, so no attach-clear is needed.
      clearChips();
      // The fromHeader flag says this came from a visible button, so the host clears
      // without a confirmation dialog: the conversation is archived, which makes
      // the action recoverable. The menu/command path sets no such flag and
      // keeps its confirmation.
      vsapi.postMessage(
        CAPS.newChatTab
          ? { type: 'new-tab' }
          : { type: 'newChat', fromHeader: true },
      );
    });
  } else {
    // A host that cannot start another conversation does not draw a control
    // it cannot honour — removed rather than hidden, so the nav keeps its
    // width.
    newBtn.remove();
  }
  // D43: the empty state's CTA opens Settings → Providers (which
  // auto-opens the section when zero providers exist, D38b).
  document.getElementById('emptyCta').addEventListener('click', () => {
    requestSettings();
  });
  // D49jj: the secondary card's CTA opens the read-only Worker prompt view
  // where "Edit my PLATO.md" creates the short starter. Nothing is written
  // from here; the card hides once the prompt view is opened.
  const projCta = document.getElementById('projCta');
  if (projCta) {
    projCta.addEventListener('click', () => {
      const pc = document.getElementById('projCard');
      if (pc) { pc.hidden = true; }
      projMissing = false;
      vsapi.postMessage({ type: 'plato-open', from: 'empty' });
    });
  }

  // D40: conversation title — model-generated by the host; the user
  // can rename it by clicking the chip (hover shows the pencil).
  // D40b: the chip stays hidden until a real title exists — on an
  // empty chat an inert "New chat" chip would read as a button.
  const ctitleEl = document.getElementById('chatTitle');
  const ctitleText = document.getElementById('chatTitleText');
  const ctitleInput = document.getElementById('chatTitleInput');
  function setTitle(t) {
    const v = (t || '').trim();
    ctitleText.textContent = v;
    // If the inline editor is open, only refresh the text and let
    // endTitleEdit restore visibility.
    if (ctitleInput.hidden) {
      ctitleEl.hidden = !v;
    }
  }
  function startTitleEdit() {
    if (!ctitleInput.hidden) return;
    ctitleEl.hidden = true;
    ctitleInput.hidden = false;
    ctitleInput.value = ctitleText.textContent;
    ctitleInput.focus();
    ctitleInput.select();
  }
  function endTitleEdit(commit) {
    if (ctitleInput.hidden) return;
    ctitleInput.hidden = true;
    ctitleEl.hidden = false;
    if (commit) {
      const v = ctitleInput.value.trim();
      if (v && v !== ctitleText.textContent) {
        vsapi.postMessage({ type: 'rename', value: v });
      }
    }
  }
  ctitleEl.addEventListener('click', startTitleEdit);
  ctitleInput.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') {
      e.preventDefault();
      endTitleEdit(true);
    } else if (e.key === 'Escape') {
      endTitleEdit(false);
    }
  });
  ctitleInput.addEventListener('blur', () => endTitleEdit(true));

  // Settings page (D27).
  //
  // D49v: asking for Settings is a REQUEST, and only a reply to one may move
  // the view — the host marks that payload. It sends a settings payload after
  // any connection change too, and every one of those used to call showSettings,
  // so the chat could be yanked away mid-click.
  function requestSettings() {
    vsapi.postMessage({ type: 'openSettings' });
  }
  const gear = document.getElementById('gear');
  gear.addEventListener('click', () => {
    requestSettings();
  });
  document.getElementById('sback').addEventListener('click', () => {
    document.body.classList.remove('show-settings');
    vsapi.postMessage({ type: 'settings-closed' });
  });

  // Orchestration chip (D32e): always shows the active mode; one click to
  // Settings → Orchestration.
  const orchChip = document.getElementById('orchChip');
  orchChip.addEventListener('click', () => {
    requestSettings();
  });
  function syncOrchChip(o) {
    const mode = o.mode || 'solo';
    if (mode === 'academy') {
      const nm = o.academy && o.academy.name ? ':' + o.academy.name : '';
      orchChip.textContent = '\u2727 academy' + nm;
    } else if (mode === 'duo') {
      const nm = o.duo && o.duo.name ? ' \u00b7 ' + o.duo.name : '';
      orchChip.textContent = '\u25D0 duo' + nm;
    } else {
      orchChip.textContent = '\u25CF solo';
    }
  }

  // History / transcript replay (M3).
  const hbody = document.getElementById('hibody');
  const htitle = document.getElementById('htitle');
  const hq = document.getElementById('hq');
  const htabChats = document.getElementById('htab-chats');
  const htabRuns = document.getElementById('htab-runs');
  let hRuns = [];
  let hChats = [];
  /* D49cd: History's own state. The tab is remembered while the screen is
     open, not across sessions; the query lives only in the field. */
  let hTab = 'chats';
  let hQuery = '';
  let hResults = null;
  let hCapped = false;
  let hScanCapped = false;
  let hTimer = null;
  let hCurrent = { chats: [], runs: [] };
  /** D49cq: the words a person reads for a sender's host. */
  function hostWord(h) {
    return h === 'vs' ? 'Visual Studio' : h === 'cli' ? 'Terminal' : 'VS Code';
  }

  document.getElementById('hist').addEventListener('click', () => {
    vsapi.postMessage({ type: 'openHistory' });
  });
  document.getElementById('hback').addEventListener('click', () => {
    if (htitle.textContent === 'Run detail') {
      // detail -> the list the user came from, query and tab intact
      htitle.textContent = 'History';
      renderHistory();
      return;
    }
    document.body.classList.remove('show-history');
  });

  // D49cd: search runs on Enter or on a 400 ms pause. The host does the file
  // work; the page only asks and draws.
  if (hq) {
    hq.addEventListener('input', () => {
      if (hTimer) { clearTimeout(hTimer); hTimer = null; }
      if (hq.value.trim().length === 0) {
        hQuery = '';
        hResults = null;
        renderHistory();
        return;
      }
      hTimer = setTimeout(() => { hTimer = null; searchNow(); }, 400);
    });
    hq.addEventListener('keydown', (e) => {
      if (e.key !== 'Enter') return;
      e.preventDefault();
      if (hTimer) { clearTimeout(hTimer); hTimer = null; }
      searchNow();
    });
  }
  htabChats.addEventListener('click', () => { hTab = 'chats'; renderHistory(); });
  htabRuns.addEventListener('click', () => { hTab = 'runs'; renderHistory(); });

  function kfmt(n) {
    if (n >= 1000000) return (+(n / 1000000).toFixed(1)) + 'M';
    return n >= 1000 ? (n / 1000).toFixed(1) + 'k' : String(n);
  }

  // D49jj: the Worker prompt page. The host sends the whole view (sections,
  // rows, their text and actions); this page only draws it, read-only.
  const pbackBtn = document.getElementById('pback');
  if (pbackBtn) {
    pbackBtn.addEventListener('click', () => {
      document.body.classList.remove('show-prompt');
      vsapi.postMessage({ type: 'prompt-closed' });
    });
  }
  function showPrompt(m) {
    document.body.classList.remove('show-settings', 'show-history');
    document.body.classList.add('show-prompt');
    const body = document.getElementById('pbody');
    if (!body) { return; }
    body.textContent = '';
    const v = m.view || {};
    const wrap = el('div', 'pwrap');
    if (v.intro) { wrap.appendChild(el('p', 'pintro', String(v.intro))); }
    const actionButton = (a, primary) => {
      const b = el('button', primary ? 'btn btn-primary' : 'btn btn-secondary',
        String(a.label || ''));
      b.type = 'button';
      b.addEventListener('click', () => { vsapi.postMessage(a.message); });
      return b;
    };
    for (const sec of v.sections || []) {
      const box = el('div', 'psec');
      const h = el('h3');
      h.appendChild(document.createTextNode(String(sec.title || '')));
      if (sec.badge) { h.appendChild(el('span', 'pbadge', String(sec.badge))); }
      box.appendChild(h);
      if (sec.sub) { box.appendChild(el('p', 'psub', String(sec.sub))); }
      if (sec.text) {
        const d = el('details', 'pdetails');
        d.appendChild(el('summary', null, String(sec.openLabel || 'Show the text')));
        d.appendChild(el('pre', null, String(sec.text)));
        box.appendChild(d);
      }
      for (const row of sec.rows || []) {
        const r = el('div', 'prow' + (row.tone ? ' ' + String(row.tone) : ''));
        r.appendChild(el('span', 'pname', String(row.name || '')));
        r.appendChild(el('span', 'pstate', String(row.state || '')));
        if (row.action) { r.appendChild(actionButton(row.action, false)); }
        box.appendChild(r);
        if (row.text) {
          const d = el('details', 'pdetails');
          d.appendChild(el('summary', null, String(row.openLabel || 'Show the text')));
          d.appendChild(el('pre', null, String(row.text)));
          box.appendChild(d);
        }
      }
      if (Array.isArray(sec.actions) && sec.actions.length > 0) {
        const acts = el('div', 'pacts');
        for (const a of sec.actions) { acts.appendChild(actionButton(a, a.primary === true)); }
        box.appendChild(acts);
      }
      wrap.appendChild(box);
    }
    if (v.total) {
      const tot = el('div', 'ptotal');
      const line = el('div');
      line.appendChild(document.createTextNode('Total instructions: '));
      line.appendChild(el('span', 'pnum',
        Number(v.total.chars).toLocaleString('en-US') + ' characters'));
      line.appendChild(document.createTextNode(', about '));
      line.appendChild(el('span', 'pnum',
        Number(v.total.tokens).toLocaleString('en-US') + ' tokens'));
      line.appendChild(document.createTextNode('.'));
      tot.appendChild(line);
      if (v.total.warn) { tot.appendChild(el('p', 'pwarn', String(v.total.warn))); }
      wrap.appendChild(tot);
    }
    body.appendChild(wrap);
    body.scrollTop = 0;
  }

  // D49jj: the former-default notice card. One sentence and the offered
  // actions; nothing is written until the Reset button is clicked.
  let openPromptCopyCard = null;
  function showPromptCopy(m) {
    flushToolBuffer();
    const card = document.createElement('div');
    card.className = 'card prompt-copy-card';
    card.dataset.which = String(m.which || 'project');
    card.appendChild(el('p', null, String(m.text || '')));
    const actions = el('div', 'actions');
    const mk = (label, cls, fn) => {
      const b = document.createElement('button');
      b.type = 'button';
      b.className = cls;
      b.textContent = label;
      b.addEventListener('click', () => {
        fn();
        card.classList.add('answered');
        actions.remove();
        if (openPromptCopyCard === card) { openPromptCopyCard = null; }
      });
      actions.appendChild(b);
      return b;
    };
    mk('Reset to built-in', 'btn btn-primary', () => {
      vsapi.postMessage({ type: 'plato-copy-reset', which: card.dataset.which });
    });
    mk(String(m.editLabel || 'Edit PLATO.md'), 'btn btn-secondary', () => {
      vsapi.postMessage({ type: 'plato-edit' });
    });
    mk('Not now', 'btn btn-secondary', () => {
      vsapi.postMessage({ type: 'plato-copy-dismiss', which: card.dataset.which });
    });
    card.appendChild(actions);
    log.appendChild(card);
    openPromptCopyCard = card;
    scroll();
  }
  function dismissPromptCopy() {
    if (openPromptCopyCard !== null) {
      openPromptCopyCard.classList.add('answered');
      const a = openPromptCopyCard.querySelector('.actions');
      if (a) { a.remove(); }
      openPromptCopyCard = null;
    }
  }

  function showHistory(m) {
    const wasOpen = document.body.classList.contains('show-history');
    hRuns = m.runs || [];
    hChats = m.chats || [];
    hCurrent = { chats: hChats, runs: hRuns };
    document.body.classList.remove('show-settings', 'show-prompt');
    document.body.classList.add('show-history');
    htitle.textContent = 'History';
    // D49cd: a fresh open starts on Chats with no query. A refresh (a delete
    // re-sends the same payload) keeps where the user was.
    if (!wasOpen) {
      hTab = 'chats';
      hQuery = '';
      if (hq) hq.value = '';
    }
    hResults = null;
    hCapped = false;
    hScanCapped = false;
    renderHistory();
  }

  function setTabs() {
    htabChats.classList.toggle('on', hTab === 'chats');
    htabRuns.classList.toggle('on', hTab === 'runs');
    htabChats.setAttribute('aria-selected', hTab === 'chats' ? 'true' : 'false');
    htabRuns.setAttribute('aria-selected', hTab === 'runs' ? 'true' : 'false');
  }

  function renderHistory() {
    setTabs();
    hbody.textContent = '';
    if (hQuery.trim().length > 0) renderSearch();
    else if (hTab === 'chats') renderChats();
    else renderRuns();
    scroll();
  }

  function renderChats() {
    const chats = hCurrent.chats;
    const sec = el('div', 'sec');
    const chead = el('div', 'runhead');
    chead.appendChild(el('h4', null, 'Chats'));
    if (chats.length > 0) {
      // D49cd: the same two-step action Run Records has. It deletes the saved
      // chats AND the current one, so the page owns the count it shows.
      const delAll = armDanger(
        'Delete all',
        'Delete all ' + chats.length + '?',
        () => vsapi.postMessage({ type: 'deleteAllChats' }),
      );
      delAll.setAttribute('aria-label',
        'Delete all ' + chats.length + ' chats (asks once to confirm)');
      chead.appendChild(delAll);
    }
    sec.appendChild(chead);
    sec.appendChild(el('div', 'note', 'Conversations you can reopen.'));
    if (chats.length === 0) {
      sec.appendChild(el('div', 'note', 'No saved conversations yet.'));
      hbody.appendChild(sec);
      return;
    }
    for (const c of chats) {
      const item = el('div', 'runitem');
      item.appendChild(el('div', 'rt', String(c.title || 'Chat')));
      // D42: the first entry is the live conversation - clicking it just
      // returns to the chat. Everything else is a SAVED chat.
      const isCurrent = !!c.current;
      item.appendChild(el('div', 'rm',
        String(c.ts || '').replace('T', ' ').slice(0, 19)
        + ' \u00b7 ' + c.count + ' messages \u00b7 '
        + (isCurrent ? 'current chat \u00b7 click to open' : 'click to resume')));
      if (isCurrent) {
        item.classList.add('current');
        item.addEventListener('click', () => {
          document.body.classList.remove('show-history');
        });
      } else {
        item.addEventListener('click', () => {
          vsapi.postMessage({ type: 'resumeChat', id: c.id });
        });
      }
      // D49cd: every chat can be deleted, the current one too \u2014 deleting it
      // discards it and leaves a fresh chat, which is not the same as archiving
      // it. The \u00d7 only asks; the row's own Delete button is what destroys.
      const del = sbtn('\u00d7', () => undefined, 'danger');
      del.classList.add('rdel');
      del.setAttribute('aria-label', 'Delete this chat (asks once to confirm)');
      const askDelete = inlineConfirm(
        item,
        'Delete this conversation?',
        () => vsapi.postMessage({ type: 'deleteChat', id: c.id }),
      );
      del.addEventListener('click', (e) => {
        e.stopPropagation();
        askDelete(del);
      });
      item.appendChild(del);
      sec.appendChild(item);
    }
    hbody.appendChild(sec);
  }

  function renderRuns() {
    const runs = hCurrent.runs;
    const sec2 = el('div', 'sec');
    const rhead = el('div', 'runhead');
    rhead.appendChild(el('h4', null, 'Run Records'));
    if (runs.length > 0) {
      // D49ay: the user's own call, and the only way a transcript is ever
      // removed automatically or otherwise. It asks once before doing it.
      const delAll = armDanger(
        'Delete all',
        'Delete all ' + runs.length + '?',
        () => vsapi.postMessage({ type: 'deleteAllRuns' }),
      );
      delAll.setAttribute('aria-label',
        'Delete all ' + runs.length + ' saved runs (asks once to confirm)');
      rhead.appendChild(delAll);
    }
    sec2.appendChild(rhead);
    sec2.appendChild(el(
      'div',
      'note',
      'Records of finished runs \u2014 kept for reference, not resumable.',
    ));
    if (runs.length === 0) {
      sec2.appendChild(el(
        'div',
        'note',
        'No runs recorded yet. Plato saves the record of every run in ~/.plato/runs/.',
      ));
    } else {
      for (const r of runs) {
        const item = el('div', 'runitem');
        item.appendChild(el('div', 'rt', String(r.task || '(no task)')));
        const meta = [
          String(r.startedAt || '').replace('T', ' ').slice(0, 19),
          r.reason === 'failed' ? 'failed' : '',
          r.turns != null ? r.turns + ' turns' : '',
          r.inputTokens != null
            ? kfmt(Number(r.inputTokens) + Number(r.outputTokens || 0)) + ' tok'
            : '',
          // D49ii: no price in the product UI. The record keeps its cost for
          // the run file; the row reads tokens and turns only.
        ].filter(Boolean).join(' \u00b7 ');
        item.appendChild(el('div', 'rm', meta));
        // The same in-row question the Chats tab uses; only the word Delete
        // removes the record, and deleting a run never opens it.
        const del = sbtn('\u00d7', () => undefined, 'danger');
        del.classList.add('rdel');
        del.setAttribute('aria-label', 'Delete this run (asks once to confirm)');
        const askDelete = inlineConfirm(
          item,
          'Delete this run record?',
          () => vsapi.postMessage({ type: 'deleteRun', file: r.file }),
        );
        del.addEventListener('click', (e) => {
          e.stopPropagation();
          askDelete(del);
        });
        item.appendChild(del);
        item.addEventListener('click', () => {
          vsapi.postMessage({ type: 'openRun', file: r.file });
        });
        sec2.appendChild(item);
      }
    }
    hbody.appendChild(sec2);
  }

  function renderSearch() {
    const results = hResults || [];
    if (results.length === 0) {
      hbody.appendChild(el(
        'div',
        'note',
        'No matches for \u201c' + hQuery.trim() + '\u201d.',
      ));
      return;
    }
    for (const r of results) {
      const item = el('div', 'hresult');
      item.appendChild(el('div', 'hkind', r.kind === 'chat' ? 'Chat' : 'Run'));
      item.appendChild(el('div', 'hcase',
        String(r.title || (r.kind === 'chat' ? 'Chat' : '(no task)'))));
      item.appendChild(el('div', 'hdate',
        String(r.ts || '').replace('T', ' ').slice(0, 19)));
      item.appendChild(snippetRow(r));
      item.addEventListener('click', () => {
        if (r.kind === 'chat' && r.current === true) {
          document.body.classList.remove('show-history');
        } else if (r.kind === 'chat' && typeof r.id === 'string') {
          vsapi.postMessage({ type: 'resumeChat', id: r.id });
        } else if (r.kind === 'run' && typeof r.file === 'string') {
          vsapi.postMessage({ type: 'openRun', file: r.file });
        }
      });
      hbody.appendChild(item);
    }
    if (hCapped) hbody.appendChild(el('div', 'note', 'Showing the first 40 matches.'));
    if (hScanCapped) {
      hbody.appendChild(el('div', 'note', 'Searched the newest 200 run records.'));
    }
  }

  // The match is highlighted by building text nodes around it, never by
  // putting the stored text into HTML.
  function snippetRow(r) {
    const row = el('div', 'hsnip');
    const text = String(r.snippet || '');
    const a = Math.max(0, Math.min(Number(r.start) || 0, text.length));
    const b = Math.max(a, Math.min(Number(r.end) || a, text.length));
    row.appendChild(document.createTextNode(text.slice(0, a)));
    if (b > a) {
      const m = document.createElement('mark');
      m.textContent = text.slice(a, b);
      row.appendChild(m);
    }
    row.appendChild(document.createTextNode(text.slice(b)));
    return row;
  }

  function searchNow() {
    const q = hq ? hq.value : '';
    if (q.trim().length === 0) {
      hQuery = '';
      hResults = null;
      renderHistory();
      return;
    }
    vsapi.postMessage({ type: 'historySearch', query: q });
  }

  function showRun(m) {
    document.body.classList.add('show-history');
    htitle.textContent = 'Run detail';
    hbody.textContent = '';
    const evs = m.events || [];
    const meta = [];
    let header = null;
    for (const e of evs) {
      if (e.kind === 'header') { header = e; continue; }
      const line = (cls, txt, asHtml) => {
        const d = el('div', 'msg ' + cls);
        if (asHtml) {
          const body = document.createElement('span');
          body.innerHTML = txt; // host-rendered only (bot markdown)
          d.appendChild(body);
        } else {
          d.textContent = txt;
        }
        hbody.appendChild(d);
      };
      switch (e.type) {
        case 'text':
          line('bot', String(e.html || ''), true);
          break;
        case 'tool-event': {
          // D49aq: a refusal now says WHY. The reason is a fixed word from the
          // host rather than the refusal sentence, so no argument \u2014 and nothing
          // a model sent \u2014 can appear on this line. No backticks here.
          const why = e.reason === 'secret'
            ? ' (protected file)'
            : (e.reason === 'containment' ? ' (outside the workspace)' : '');
          line('tool',
            String(e.tool) + ' \u2014 ' + String(e.phase) + why
            + (e.ok === false ? ' (error)' : ''));
          break;
        }
        case 'usage':
          // D49ii: tokens only; the record's costUsd is not shown.
          meta.push('turn ' + e.turn + ': '
            + kfmt(Number(e.inputTokens) + Number(e.outputTokens))
            + ' tok');
          break;
        case 'approval-decided':
          line('you', '[' + (e.allowed ? 'allowed' : 'denied') + ' '
            + String(e.tool) + ']');
          break;
        case 'run-completed': {
          // D49ii: tokens only; the record's costUsd is not shown.
          const total = Number(e.inputTokens) + Number(e.outputTokens);
          line('fin', '\u2713 ' + String(e.reason) + ' \u00b7 '
            + e.turns + ' turns \u00b7 ' + kfmt(total) + ' tok');
          break;
        }
        case 'run-failed':
          line('bot', 'Run failed: ' + String(e.error ?? ''));
          break;
        case 'observer-check': {
          // D49he/D49hg: what the philosopher saw. Closed by default; the
          // body is the recorded digest, plus a safe note when edit/failure
          // evidence was attached live but not written to the run record.
          const details = el('details', 'obscheck');
          const summary = el('summary');
          const action = String(e.action || 'noop');
          const what = action === 'noop' ? 'no intervention' : action;
          const why = typeof e.message === 'string' && e.message.length > 0
            ? ': ' + e.message : '';
          const tok = Number(e.inputTokens || 0) + Number(e.outputTokens || 0);
          summary.textContent = String(e.name || 'Philosopher')
            + (e.final === true ? ' checked the final answer' : ' checked')
            + ' — ' + what + why + (tok > 0 ? ' · ' + kfmt(tok) + ' tok' : '');
          details.appendChild(summary);
          const digest = document.createElement('pre');
          let shown = String(e.digest || '');
          const ev = e.evidence && typeof e.evidence === 'object' ? e.evidence : null;
          if (ev) {
            const bits = [];
            if (Number(ev.changes || 0) > 0) {
              const n = Number(ev.changes);
              bits.push(n + ' file change' + (n === 1 ? '' : 's'));
            }
            if (ev.diff === true) bits.push('working-tree diff');
            if (ev.failure === true) bits.push('failed tool output');
            if (ev.output === true) bits.push('command output');
            if (Number(ev.commands || 0) > 0) {
              const n = Number(ev.commands);
              bits.push(n + ' recent command' + (n === 1 ? '' : 's'));
            }
            if (typeof ev.commandContext === 'string') bits.push('tree-state note');
            if (ev.commandTruncated === true) bits.push('long command truncated');
            if (bits.length > 0) {
              shown += '\\n\\n[Attached to the live check and not stored in the run record: '
                + bits.join(', ')
                + (Number(ev.chars || 0) > 0 ? ' (' + Number(ev.chars).toLocaleString('en-US') + ' chars)' : '')
                + '.]';
            }
          }
          digest.textContent = shown;
          details.appendChild(digest);
          hbody.appendChild(details);
          break;
        }
        default:
          break;
      }
    }
    if (meta.length > 0) {
      const d = el('div', 'msg tool');
      d.textContent = meta.join(' \u00b7 ');
      hbody.insertBefore(d, hbody.firstChild);
    }
    if (header) {
      const d = el('div', 'msg you');
      d.textContent = String(header.task || '');
      hbody.insertBefore(d, hbody.firstChild);
    }
    scroll();
  }

  function el(tag, cls, text) {
    const n = document.createElement(tag);
    if (cls) { n.className = cls; }
    if (text !== undefined && text !== null) { n.textContent = text; }
    return n;
  }
  // D47j: a glyph-only label means an ICON button (square, no text metrics);
  // a word means a labelled button that must never break its own label. The
  // danger variant alone cannot express both — that is how Delete became a
  // 24px box and wrapped to "Del/ete".
  const isGlyphLabel = (s) => s.length > 0 && s.length <= 2
    && !/[\w\s]/.test(s);
  function sbtn(label, fn, variant) {
    // D38: variant is one of 'primary' | 'secondary' | 'ghost' | 'danger'.
    // (defaults to 'secondary'). D47g: 'danger' maps to the class the CSS
    // actually defines (.btn-danger); it previously emitted .btn-danger while
    // the stylesheet defined .btn-icon-danger, so the variant had NO rule and
    // the browser painted its default white button.
    let cls = 'btn btn-' + (variant || 'secondary');
    if (variant === 'danger' && isGlyphLabel(String(label))) {
      cls += ' btn-icon';
    }
    const b = el('button', cls, label);
    b.type = 'button'; // never submit an enclosing form (0.4.2 bug)
    b.addEventListener('click', fn);
    return b;
  }
  /**
   * D49ay: a destructive action that asks once. Extracted from the provider
   * Delete (D47j) because deleting a run needs the same protection and a second
   * hand-written copy of this is how the two drift.
   *
   * A native confirm dialog is not used: it blocks the whole webview. The first
   * click arms the button and fills it red, the second performs the action, and
   * it disarms on blur or after six seconds. confirmLabel is optional — a
   * glyph button keeps its glyph and signals the armed state by colour alone,
   * because swapping its text would break the icon sizing (the D47j lesson).
   */
  function armDanger(label, confirmLabel, fn) {
    const b = sbtn(label, () => undefined, 'danger');
    let armed = false;
    let timer = null;
    const disarm = () => {
      armed = false;
      if (timer) { clearTimeout(timer); timer = null; }
      if (confirmLabel) { b.textContent = label; }
      b.classList.remove('is-armed');
    };
    b.addEventListener('click', (e) => {
      // The run card underneath opens the run on click; a delete is not that.
      e.stopPropagation();
      if (!armed) {
        armed = true;
        if (confirmLabel) { b.textContent = confirmLabel; }
        b.classList.add('is-armed');
        timer = setTimeout(disarm, 6000);
        return;
      }
      disarm();
      fn();
    });
    b.addEventListener('blur', disarm);
    return b;
  }
  /**
   * A History row that asks IN PLACE before it deletes. A native dialog is not
   * used (it blocks the whole webview), and a colour-only arm is not used
   * either: the founder read a 14px glyph that turned red as "no confirmation
   * at all", and a double-click deleted with nothing ever said.
   *
   * The row's own text is hidden, the question and two labelled actions take
   * its place, and focus moves to Delete. Cancel, Escape, or any click that is
   * not Delete puts the row back exactly as it was — no re-render, so the list
   * keeps its scroll position. Returns the function that opens the question.
   */
  function inlineConfirm(item, question, onDelete) {
    let box = null;
    let release = null;
    let opener = null;
    const close = (refocus) => {
      if (box === null) return;
      box.remove();
      item.classList.remove('confirming');
      box = null;
      release();
      release = null;
      const o = opener;
      opener = null;
      if (refocus && o) o.focus();
    };
    return (trigger) => {
      if (box !== null) return;
      opener = trigger;
      item.classList.add('confirming');
      box = el('div', 'rconfirm');
      box.appendChild(el('div', 'rconfirm-q', question));
      // Each action consumes its own click: without this it bubbles to the row
      // underneath, which resumes the chat or opens the run being questioned.
      const yes = sbtn('Delete', (e) => {
        e.stopPropagation();
        close(false);
        onDelete();
      }, 'danger');
      yes.classList.add('rdel-confirm');
      const no = sbtn('Cancel', (e) => {
        e.stopPropagation();
        close(true);
      }, 'secondary');
      box.appendChild(yes);
      box.appendChild(no);
      item.appendChild(box);
      const onKey = (e) => {
        if (e.key !== 'Escape') return;
        e.preventDefault();
        e.stopPropagation();
        close(true);
      };
      const onClick = (e) => {
        if (box !== null && box.contains(e.target)) return;
        // A second click on the × — a double-click — must not close the
        // question its own first click just opened.
        if (opener !== null && opener.contains(e.target)) return;
        // The row underneath resumes a chat or opens a run on click; while the
        // question is showing, that click means "cancel", not "open".
        if (item.contains(e.target)) e.stopPropagation();
        close(false);
      };
      document.addEventListener('keydown', onKey, true);
      document.addEventListener('click', onClick, true);
      release = () => {
        document.removeEventListener('keydown', onKey, true);
        document.removeEventListener('click', onClick, true);
      };
      yes.focus();
    };
  }
  function sel(options, value) {
    const s = el('select');
    for (const o of options) {
      const op = el('option', null, o.label);
      op.value = o.value;
      s.appendChild(op);
    }
    if (value) { s.value = value; }
    return s;
  }

  // D47: settings info tooltips — native title tooltips don't render in the
  // webview, so the round "?" buttons show a styled bubble next to the cursor.
  let tipEl = null;
  function tipEnsure() {
    if (!tipEl) {
      tipEl = document.createElement('div');
      tipEl.id = 'helpTip';
      tipEl.style.position = 'fixed';
      tipEl.style.zIndex = '9999';
      tipEl.style.pointerEvents = 'none';
      tipEl.style.display = 'none';
      tipEl.style.maxWidth = '280px';
      tipEl.style.padding = '7px 11px';
      tipEl.style.borderRadius = '6px';
      tipEl.style.fontSize = '11.5px';
      tipEl.style.lineHeight = '1.5';
      tipEl.style.whiteSpace = 'pre-line';
      tipEl.style.background = 'var(--vscode-editorWidget-background,#252526)';
      tipEl.style.color = 'var(--vscode-editor-foreground, var(--vscode-editorWidget-foreground, #cccccc))';
      tipEl.style.border = '1px solid var(--vscode-editorWidget-border, var(--pl-border, #454545))';
      tipEl.style.boxShadow = '0 2px 10px rgba(0,0,0,.35)';
      document.body.appendChild(tipEl);
    }
    return tipEl;
  }
  // Position under the hovered control (its own '?'), flipping up when it
  // would overflow the bottom edge — never spilling toward the next option.
  function tipPos(e) {
    const el0 = tipEnsure();
    const tw = el0.offsetWidth;
    const th = el0.offsetHeight;
    let x;
    let y;
    const r = e.currentTarget && typeof e.currentTarget.getBoundingClientRect === 'function'
      ? e.currentTarget.getBoundingClientRect()
      : null;
    if (r) {
      x = r.left + (r.width / 2) - (tw / 2);
      y = r.bottom + 8;
      if (y + th > window.innerHeight - 8) { y = r.top - th - 8; }
    } else {
      x = e.clientX + 16;
      y = e.clientY + 18;
    }
    if (x + tw > window.innerWidth - 8) { x = Math.max(8, window.innerWidth - tw - 8); }
    if (x < 8) { x = 8; }
    el0.style.left = x + 'px';
    el0.style.top = y + 'px';
  }
  function tipShow(e, text) {
    const el0 = tipEnsure();
    el0.textContent = text;
    el0.style.display = 'block';
    tipPos(e);
  }
  function tipMove(e) {
    if (!tipEl || tipEl.style.display === 'none') { return; }
    tipPos(e);
  }
  function tipHide() {
    if (tipEl) { tipEl.style.display = 'none'; }
  }
  function wireHelp(b, text) {
    b.addEventListener('mouseenter', (ev) => tipShow(ev, text));
    b.addEventListener('mousemove', tipMove);
    b.addEventListener('mouseleave', tipHide);
    b.addEventListener('focus', (ev) => tipShow(ev, text));
    b.addEventListener('blur', tipHide);
    b.addEventListener('keydown', (ev) => {
      if (ev.key === 'Escape') { tipHide(); }
    });
  }
  function iHelp(text) {
    const b = el('button', 'help', '?');
    b.type = 'button';
    wireHelp(b, text);
    return b;
  }

  // --- D47f: philosopher colours. -----------------------------------------
  // The palette arrives with the settings payload (this webview has no
  // imports). A member's colour is STORED in the yaml, so it never shifts when
  // another philosopher is removed.
  let colorPalette = [];
  const setColorPalette = (list) => {
    colorPalette = Array.isArray(list) ? list.slice() : [];
  };
  const colorHex = (id) => {
    const hit = colorPalette.find((c) => c.id === id);
    return hit ? hit.hex : '';
  };
  /** The first palette colour no member holds, so a new one is always distinct. */
  const firstUnusedColor = (used) => {
    const taken = {};
    for (const u of used) { if (u) { taken[u] = true; } }
    for (const c of colorPalette) { if (!taken[c.id]) { return c.id; } }
    return colorPalette.length ? colorPalette[used.length % colorPalette.length].id : '';
  };
  /** One colour dot, used by the Settings card and the team card. */
  const colorDot = (cls, hex) => {
    const d = el('span', cls);
    if (hex) { d.style.background = hex; }
    return d;
  };

  // --- D47g: role cap + auto-fitting Role box. ----------------------------
  // The cap mirrors ROLE_MAX_CHARS in core — this webview cannot import it, so
  // the host sends the number and the parser enforces the same one. The box
  // also cannot TYPE an over-long role (maxlength), so the UI can never write
  // a file the parser would then reject.
  let roleMax = 1000;
  const setRoleMax = (n) => { if (typeof n === 'number' && n > 0) { roleMax = n; } };

  /** Collapse to one line — the yaml cannot hold a role across lines.
   *  NOTE: this file is a template literal, so the regex needs a DOUBLE
   *  backslash. A single one is eaten by the literal and compiles to /s+/,
   *  which matches the letter s and silently does nothing (D47g bug). */
  const oneLine = (s) => String(s).replace(/\\s+/g, ' ').trim();

  /**
   * Fit the Role box to its text plus ONE line, so there is always breathing
   * room at the bottom without an empty line in the value. Must re-run when
   * the panel width changes: the same text needs more lines in a narrow panel,
   * which is exactly how a fixed min-height clipped real roles.
   *
   * Measured with a hidden MIRROR of the same text, not the textarea's own
   * scrollHeight: a textarea reports scrollHeight rounded up generously (5.01
   * lines for text that needs 4), which rounded the box to a whole extra line.
   * The mirror uses the resolved font, so it is exact.
   */
  const fitRole = (t) => {
    if (!t.isConnected) { return; }
    // 2026-12-18: a hidden box measures width 0, and the old code cached a
    // 20px mirror on t.__mirror for ever. showSettings threw its role boxes
    // away without cleanup, so after Settings closed a window resize
    // re-measured detached textareas and left a tall element on body — the
    // double scrollbar. Skip hidden boxes and make the mirror disposable.
    if (t.clientWidth === 0 || t.offsetParent === null) { return; }
    const cs = getComputedStyle(t);
    const lh = parseFloat(cs.lineHeight) || 18.75;
    const padT = parseFloat(cs.paddingTop) || 0;
    const padB = parseFloat(cs.paddingBottom) || 0;
    const border = (parseFloat(cs.borderTopWidth) || 0) + (parseFloat(cs.borderBottomWidth) || 0);
    const mirror = document.createElement('div');
    mirror.style.position = 'absolute';
    mirror.style.visibility = 'hidden';
    mirror.style.pointerEvents = 'none';
    mirror.style.whiteSpace = 'pre-wrap';
    mirror.style.wordBreak = 'break-word';
    mirror.style.top = '0';
    mirror.style.left = '0';
    document.body.appendChild(mirror);
    try {
      mirror.style.font = cs.font;
      mirror.style.letterSpacing = cs.letterSpacing;
      mirror.style.lineHeight = cs.lineHeight;
      // clientWidth is the content width; the textarea reserves its own scrollbar.
      mirror.style.width = Math.max(20, t.clientWidth) + 'px';
      mirror.textContent = t.value.length > 0 ? t.value : (t.placeholder || ' ');
      const textH = mirror.getBoundingClientRect().height;
      const lines = Math.max(1, Math.round(textH / lh));
      // Exactly ONE spare line below the text.
      t.style.height = ((lines + 1) * lh + padT + padB + border) + 'px';
    } finally {
      mirror.remove();
    }
  };
  // One observer for the whole settings page: a fit is only needed when the
  // WIDTH changes (the box's own height change must not re-trigger it).
  const roleBoxes = [];
  let roleLastW = 0;
  const fitAllRoles = () => {
    for (const t of roleBoxes) {
      if (t.isConnected && t.offsetParent !== null && t.clientWidth > 0) { fitRole(t); }
    }
  };

  /** The "n / max" counter that lives at the right of a field label row. */
  const charCount = (box) => {
    const c = el('span', 'ccount');
    const paint = () => {
      const n = box.value.length;
      c.textContent = n + ' / ' + roleMax;
      c.classList.toggle('is-full', n >= roleMax);
      c.classList.toggle('is-warn', n < roleMax && n >= roleMax * 0.9);
    };
    paint();
    return { node: c, paint };
  };

  /** A card that fits its own text and one line, plus the fill-size helper. */
  const sizeNameInput = (nIn) => {
    const fit = () => { nIn.style.width = Math.max(6, nIn.value.length + 2) + 'ch'; };
    fit();
    nIn.addEventListener('input', fit);
    return fit;
  };

  /**
   * D47f: ONE philosopher card, shared by Duo and Academy so the two panels
   * cannot drift apart. The header is the identity line — colour dot + display
   * name + Remove (kept far right, never between two inputs) — and the body is
   * Persona, Role, Model, Powers in that order in both modes.
   *
   * The helpers object supplies lab and beh, which are defined later in this
   * function; they are passed in rather than captured so this builder stays
   * hoist-safe. onPersona receives the two inputs it may refill, so each mode
   * keeps its own save semantics without duplicating the layout.
   */
  const philosopherCard = (opts, helpers) => {
    const { lab, beh } = helpers;
    const {
      hex, name, namePlaceholder, canRemove, onRename, onRemove, removeTip,
      personaOptions, personaValue, onPersona, onRoleDraft,
      roleLabel, roleHelp, rolePlaceholder,
      modelOptions, modelValue, modelLabel, modelHelp, onModel,
      pause, onPause, pauseLabel,
      cancel, onCancel, cancelLabel,
      maxInterventions, onMax, capHelp,
      powersHelp,
    } = opts;

    const card = el('div', 'mrow');
    if (hex) { card.style.setProperty('--accent', hex); }

    // Header: identity.
    const top = el('div', 'mhead');
    top.appendChild(colorDot('cdot', hex));
    const nIn = el('input');
    nIn.type = 'text';
    nIn.className = 'ctl mname';
    nIn.value = name;
    nIn.placeholder = namePlaceholder;
    // Size the inline name to its text so the header reads as a title line.
    sizeNameInput(nIn);
    nIn.addEventListener('change', () => onRename(nIn.value.trim()));
    top.appendChild(nIn);
    // D47g: Remove is DRAWN at both walls (was: hidden at the floor), so the
    // layout never reflows when the count crosses 2. At the floor it is
    // aria-disabled rather than natively disabled — a native disabled button
    // emits no mouse events, so its tooltip could never explain the reason.
    const removeBtn = sbtn('\u2715', () => {
      if (removeBtn.classList.contains('is-off')) { return; }
      onRemove();
    }, 'danger');
    removeBtn.setAttribute('aria-label', 'Remove philosopher');
    removeBtn.setAttribute('title', '');
    removeBtn.addEventListener('mouseenter', (ev) => tipShow(ev, removeTip));
    removeBtn.addEventListener('mousemove', tipMove);
    removeBtn.addEventListener('mouseleave', tipHide);
    removeBtn.addEventListener('focus', (ev) => tipShow(ev, removeTip));
    removeBtn.addEventListener('blur', tipHide);
    if (!canRemove) {
      removeBtn.classList.add('is-off');
      removeBtn.setAttribute('aria-disabled', 'true');
    }
    // Always rendered; Duo's single philosopher is not a bounded list, so it
    // opts out with showRemove: false.
    if (opts.showRemove !== false) {
      top.appendChild(el('span', 'mspacer'));
      top.appendChild(removeBtn);
    }
    card.appendChild(top);

    // Persona.
    const pSel = sel(personaOptions, personaValue);
    pSel.className = 'ctl';
    const fldP = el('div', 'fld');
    fldP.appendChild(lab('Persona', 'A preset: it supplies the default display name and role prompt. Pick one, then edit the role below to shape it.'));
    fldP.appendChild(pSel);
    card.appendChild(fldP);

    // Role. D47g: capped, counted, and fitted to its own text plus one line.
    const rIn = document.createElement('textarea');
    rIn.className = 'ctl rolearea';
    rIn.value = opts.role;
    rIn.placeholder = rolePlaceholder;
    rIn.maxLength = roleMax; // the UI cannot exceed the parser's cap
    const cc = charCount(rIn);
    const repaintRole = () => { cc.paint(); fitRole(rIn); };
    // Keystrokes change both the counter and the height the text needs.
    rIn.addEventListener('input', repaintRole);
    // Whitespace is folded on save (the yaml holds one line), so fold it here
    // too — the box then shows exactly what will be stored.
    rIn.addEventListener('change', () => {
      const v = oneLine(rIn.value);
      if (v !== rIn.value) { rIn.value = v; }
      onRoleDraft(v);
      repaintRole();
    });
    roleBoxes.push(rIn);
    const fldR = el('div', 'fld');
    fldR.appendChild(lab(roleLabel, roleHelp, cc.node));
    fldR.appendChild(rIn);
    card.appendChild(fldR);
    // Fit after the card is in the DOM (scrollHeight is 0 while detached).
    requestAnimationFrame(repaintRole);

    // Model.
    const mSel = sel(modelOptions, modelValue);
    mSel.className = 'ctl';
    mSel.addEventListener('change', () => onModel(mSel.value));
    const fldM = el('div', 'fld');
    fldM.appendChild(lab(modelLabel, modelHelp));
    fldM.appendChild(mSel);
    card.appendChild(fldM);

    // Powers.
    const tr = el('div', 'toggles');
    tr.appendChild(beh(pause, pauseLabel, 'Allow this philosopher to pause a run at a safe point until you resume.', onPause));
    tr.appendChild(beh(cancel, cancelLabel, 'Allow this philosopher to stop a run (after the in-flight tool) when it is going wrong.', onCancel));
    const capWrap = el('div', 'beh');
    const capLbl = el('label', 'tog', 'Max interventions');
    const capIn = el('input');
    capIn.type = 'number';
    capIn.className = 'ctl';
    capIn.min = '0';
    capIn.max = '50';
    capIn.value = String(maxInterventions);
    capIn.addEventListener('change', () => onMax(Number(capIn.value) || 5));
    capLbl.appendChild(capIn);
    capWrap.appendChild(capLbl);
    capWrap.appendChild(iHelp(capHelp));
    tr.appendChild(capWrap);
    const fldB = el('div', 'fld');
    fldB.appendChild(lab('Powers', powersHelp));
    fldB.appendChild(tr);
    card.appendChild(fldB);

    // Wire the persona picker last so it can refill the controls above it.
    pSel.addEventListener('change', () => onPersona(pSel.value, { nIn, rIn }));

    return card;
  };

  // D47j: a full re-render used to close every section the user had opened, so
  // clicking "Set key", "Refresh models" or "Add connection" collapsed Providers
  // out from under them (all three end in a fresh settings payload). The
  // open/closed state of the sections, plus the scroll position, is now
  // preserved across renders.
  //
  // D47k: the key must be STABLE, not the summary text. Providers' summary
  // embeds a live count ("Providers  —  1 configured"), so adding a connection
  // changed the label and the restore missed — the section still collapsed.
  // Each section now carries a fixed data-sec id.
  let settingsScroll = null;
  const openSectionIds = () => {
    const set = new Set();
    for (const d of document.querySelectorAll('#sbody .sec')) {
      const id = d.getAttribute('data-sec');
      if (d.open && id) { set.add(id); }
    }
    return set;
  };

  function showSettings(d) {
    // Capture the UI state BEFORE wiping the body, so a re-render is invisible.
    const wasOpen = document.body.classList.contains('show-settings')
      ? openSectionIds()
      : null;
    if (wasOpen) {
      const sb = document.getElementById('sbody');
      settingsScroll = sb ? sb.scrollTop : null;
    }
    document.body.classList.remove('show-prompt');
    document.body.classList.add('show-settings');
    // D47f: the palette arrives with the payload; nothing here can import core.
    setColorPalette((d.orchestration && d.orchestration.colors) || []);
    // D47g: same for the role cap — one number, enforced by the parser too.
    setRoleMax(d.orchestration && d.orchestration.roleMaxChars);
    // Rebuild the fit list: cards from the previous render are gone.
    roleBoxes.length = 0;
    const body = document.getElementById('sbody');
    body.textContent = '';
    syncOrchChip(d.orchestration || {});

    // D38: max-width centered wrap so the page reads at a consistent
    // width on wide panels. All section appends go inside this wrap.
    const wrap = el('div', 'wrap');
    body.appendChild(wrap);

    // Top-of-page flash banner so the user sees confirmation of a
    // settings write (e.g. "Philosopher updated - applies from the
    // next run.").
    // 2026-12-10: a failure takes the error tone. It used to share the
    // neutral note style, so a refused key read like a saved setting. The
    // host names the tone (flashError); the page never infers it from words.
    // 2026-12-18: the flash lives in #settingsFlash (outside #sbody), so it
    // stays visible without the re-render resetting the reader's scroll.
    const flashBox = document.getElementById('settingsFlash');
    if (flashBox) {
      flashBox.textContent = '';
      if (d.flash) {
        const isErr = d.flashError === true;
        const f = el('div', isErr ? 'note flash-err' : 'note');
        f.style.padding = '8px 12px';
        f.style.borderRadius = '6px';
        f.style.border = isErr
          ? '1px solid var(--vscode-inputValidation-errorBorder,#be1100)'
          : '1px solid var(--pl-border)';
        f.style.background = isErr
          ? 'rgba(190,17,0,.08)'
          : 'rgba(128,128,128,.05)';
        if (isErr) {
          f.style.color = 'var(--vscode-errorForeground,#f14c4c)';
        }
        f.textContent = String(d.flash);
        flashBox.appendChild(f);
        flashBox.hidden = false;
      } else {
        flashBox.hidden = true;
      }
    }

    // ---- 1. Providers (collapsed, auto-opens when zero providers) ----
    // D38b: count user-managed connections only (built-ins are
    // reachable through the Add presets, not as cards).
    const userConns = (d.connections || []).filter((c) => !c.builtin);
    const sec1Det = document.createElement('details');
    sec1Det.className = 'sec';
    // D47k: a STABLE id for the across-render open/closed restore. The summary
    // text cannot be used — it embeds the live connection count.
    sec1Det.setAttribute('data-sec', 'providers');
    sec1Det.appendChild(el('summary', null,
      'Providers  \u2014  ' + userConns.length + ' configured'));
    const sec1Body = el('div', 'secbody');
    sec1Det.appendChild(sec1Body);
    wrap.appendChild(sec1Det);
    if (userConns.length === 0) {
      sec1Det.open = true;
    }
    // D47i: the header bar names the section, so the in-body title is gone;
    // only the explanation stays, matching Orchestration and Context.
    sec1Body.appendChild(el('p', 'shelp',
      'Where Plato goes. Each provider has its own API key, base URL, and model list. Keys are stored in the system credential store and never displayed.'));

    // D43: onboarding card on first run — nothing is pre-configured.
    if (userConns.length === 0) {
      const oc = el('div', 'onboard-card');
      oc.appendChild(el('div', 'onboard-title',
        '✦  Connect your first provider'));
      oc.appendChild(el('p', 'onboard-body',
        'Plato has nothing configured yet. Pick a preset below or enter a custom endpoint, then set your API key. Keys are stored in secure storage.'));
      sec1Body.appendChild(oc);
    }

    const list = el('div', 'conn-list');
    // D38b: built-in providers (anthropic, openai) are reachable only
    // through the "+ Add a provider" presets, not as cards here. The
    // list shows only connections the user actually manages.
    for (const c of d.connections || []) {
      if (c.builtin) { continue; }
      // 2026-12-11: the Copilot connection is drawn by its own card above,
      // because it has no key, no URL and no Refresh — a different shape.
      if (c.kind === 'copilot') { continue; }
      const card = el('div', 'conn');
      const r1 = el('div', 'row1');
      r1.appendChild(el('span', 'cid', c.id));
      r1.appendChild(el('span', 'ckind', String(c.kind)));
      const statClass = c.keyStatus === 'set' ? 'cstat set' : 'cstat miss';
      const statText = c.keyStatus === 'set' ? 'Ready' : 'No key';
      const stat = el('span', statClass);
      stat.appendChild(el('span', 'dot'));
      stat.appendChild(document.createTextNode(statText));
      r1.appendChild(stat);
      card.appendChild(r1);
      if (c.baseUrl) {
        card.appendChild(el('div', 'cbase', String(c.baseUrl)));
      }
      const pool = c.models || [];
      if (pool.length > 0) {
        // D49z: this list is a REFERENCE, not a control. Every model a provider
        // returns is eligible, so there is nothing to tick and nothing to save.
        // The tick boxes existed to narrow what the chat could offer, and that
        // narrowing is what let a stored model reference outlive the model: the
        // chat and every Duo/Academy member could name something the user had
        // since unticked, which a key scoped to a model list answers 403 for.
        const det = document.createElement('details');
        det.className = 'picker';
        det.appendChild(el('summary', null,
          'Models \u2014 ' + pool.length + ' available'));
        const box = el('div', 'modellist');
        const ctxMap = c.ctx || {};
        for (const mid of pool) {
          const key = String(mid);
          const row = el('div', 'mopt', null);
          // D49t: the name gets the whole line and the window sits beneath it,
          // the same shape the composer's picker uses.
          const text = el('span', 'mopt-text');
          text.appendChild(el('span', 'mopt-name', key));
          const ctxN = fmtCtx(ctxMap[key]);
          // Two absences, two sentences. "context unknown" is a fact the
          // provider told us; "could not check" is a fact about the network,
          // and it names the control that asks again.
          text.appendChild(el('span', 'mopt-sub',
            ctxN ? ctxN + ' context'
              : c.ctxError === true
                ? 'could not check — Refresh models to retry'
                : 'context unknown'));
          row.appendChild(text);
          box.appendChild(row);
        }
        det.appendChild(box);
        card.appendChild(det);
      } else {
        card.appendChild(el('div', 'note',
          'No models yet - set a key and use Refresh to fetch the model list.'));
      }
      const crow = el('div', 'crow');
      // D47l: the key is entered INLINE, exactly like "Add a provider". It used
      // to open a native VS Code input box, which took focus out of the panel
      // (the section then re-rendered and appeared to collapse), and it gave the
      // same action two different surfaces. One pattern now covers both.
      const keyRow = el('div', 'keyrow');
      const keyInput = el('input');
      keyInput.type = 'password';
      keyInput.className = 'ctl keyinput';
      keyInput.placeholder = c.keyStatus === 'set'
        ? 'Replace API key\u2026'
        : 'Paste the API key\u2026';
      keyInput.autocomplete = 'off';
      keyInput.setAttribute('aria-label', 'API key for ' + c.id);
      const keySave = sbtn('Save key', () => {
        const v = keyInput.value.trim();
        if (v.length === 0) { return; }
        vsapi.postMessage({ type: 'settings-set-key', connId: c.id, apiKey: v });
        // Never keep the secret in the DOM after it is sent.
        keyInput.value = '';
      }, c.keyStatus === 'set' ? 'secondary' : 'primary');
      const keyCancel = sbtn('Cancel', () => {
        keyInput.value = '';
        keyRow.hidden = true;
      }, 'secondary');
      keyInput.addEventListener('keydown', (e) => {
        if (e.key === 'Enter') { e.preventDefault(); keySave.click(); }
        if (e.key === 'Escape') { e.preventDefault(); keyCancel.click(); }
      });
      const setKeyBtn = sbtn('Set key', () => {
        keyRow.hidden = !keyRow.hidden;
        if (!keyRow.hidden) { keyInput.focus(); }
      }, c.keyStatus === 'set' ? 'secondary' : 'primary');
      setKeyBtn.setAttribute('aria-expanded', 'false');
      setKeyBtn.addEventListener('click', () => {
        setKeyBtn.setAttribute('aria-expanded', keyRow.hidden ? 'false' : 'true');
      });
      crow.appendChild(setKeyBtn);
      const refresh = sbtn('\u21BB Refresh models', () => {
        vsapi.postMessage({ type: 'settings-fetch', connId: c.id });
      }, 'secondary');
      refresh.disabled = Boolean(c.keyStatus !== 'set');
      crow.appendChild(refresh);
      // D47i: push Delete away from the primary actions and separate it with a
      // rule, so the destructive action is not read as part of the same group.
      crow.appendChild(el('span', 'crow-fill'));
      crow.appendChild(el('span', 'crow-sep'));
      // D38b: built-ins are no longer rendered as cards, so every card
      // here is user-managed. Always show Delete.
      // D47j: Delete destroys a connection AND its stored key, so it is a
      // two-step button: the first click arms it, the second confirms. A native
      // confirm dialog is avoided — it blocks the whole webview. The row is
      // re-rendered in place, so the layout (and the section's open state) is
      // untouched, and the armed state reverts on blur or after a timeout.
      const del = sbtn('Delete', () => undefined, 'danger');
      let armed = false;
      let armTimer = null;
      const disarm = () => {
        armed = false;
        if (armTimer) { clearTimeout(armTimer); armTimer = null; }
        del.textContent = 'Delete';
        del.classList.remove('is-armed');
      };
      del.addEventListener('click', () => {
        if (!armed) {
          armed = true;
          del.textContent = 'Confirm delete';
          del.classList.add('is-armed');
          armTimer = setTimeout(disarm, 6000);
          return;
        }
        disarm();
        vsapi.postMessage({ type: 'settings-delete', connId: c.id });
      });
      del.addEventListener('blur', disarm);
      del.setAttribute('aria-label',
        'Delete this provider and its stored key (asks once to confirm)');
      crow.appendChild(del);
      card.appendChild(crow);
      // D47l: the inline key field lives under the action row and is hidden
      // until "Set key" is pressed, so the card's resting state is unchanged.
      keyRow.hidden = true;
      keyRow.appendChild(keyInput);
      keyRow.appendChild(keySave);
      keyRow.appendChild(keyCancel);
      card.appendChild(keyRow);
      list.appendChild(card);
    }
    sec1Body.appendChild(list);

    // Add-connection card: prominent CTA at the END of Providers.
    const addCard = el('div', 'add-card');
    addCard.appendChild(el('div', 'add-title',
      '\uFF0B  Add a provider'));
    const add = document.createElement('form');
    add.id = 'addForm';
    add.addEventListener('submit', (e) => { e.preventDefault(); });
    const grid = el('div', 'grid');
    const presetRow = el('div');
    presetRow.style.gridColumn = '1 / -1';
    presetRow.style.display = 'grid';
    // D47i: this was a hard-coded '130px 1fr' set in JS, so it ignored the
    // responsive .add-card .grid rule and crushed the select to 78px at a
    // 300px panel. auto-fit collapses it like the rest of the card, and the
    // floor is min(220px, 100%) so it cannot overflow a narrower container.
    presetRow.style.gridTemplateColumns = 'repeat(auto-fit, minmax(min(220px, 100%), 1fr))';
    presetRow.style.gap = '10px 12px';
    presetRow.style.alignItems = 'center';
    const ppick = sel([
      { value: '', label: '\u2014 or enter a custom endpoint \u2014' },
      ...(d.presets || []).map((p) => ({ value: p.value, label: p.label })),
    ]);
    presetRow.appendChild(el('label', null, 'Start from preset'));
    presetRow.appendChild(ppick);
    grid.appendChild(presetRow);
    const fkind = sel([
      { value: 'openai', label: 'OpenAI-compatible' },
      { value: 'anthropic', label: 'Anthropic native' },
    ]);
    fkind.value = 'openai';
    grid.appendChild(el('label', null, 'API style'));
    grid.appendChild(fkind);
    const fbaseLbl = el('label', null, 'Base URL');
    const fbase = el('input');
    fbase.placeholder = 'Base URL (e.g. http://localhost:4000/v1)';
    grid.appendChild(fbaseLbl);
    grid.appendChild(fbase);
    const fkey = el('input');
    fkey.type = 'password';
    fkey.placeholder = 'API key';
    fkey.autocomplete = 'off';
    grid.appendChild(el('label', null, 'API key'));
    grid.appendChild(fkey);
    ppick.addEventListener('change', () => {
      const pre = (d.presets || []).find((p) => p.value === ppick.value);
      // D43: the OpenAI/Anthropic endpoints are fixed by the preset —
      // hide the URL field for those two; the preset's own baseUrl
      // still rides the submit (fbase keeps its value while hidden).
      // Every other preset and custom endpoints show the editable field.
      const fixed = pre && (pre.value === 'openai' || pre.value === 'anthropic');
      fbaseLbl.hidden = Boolean(fixed);
      fbase.hidden = Boolean(fixed);
      if (pre) {
        fkind.value = String(pre.kind);
        fbase.value = String(pre.baseUrl);
      }
    });
    add.appendChild(grid);
    add.appendChild(el('div', 'note',
      'Models are fetched automatically from this URL after adding.'));
    const actions = el('div', 'actions');
    actions.appendChild(sbtn('Add connection', () => {
      const base = fbase.value.trim();
      if (!base) { return; }
      let id = String(ppick.value || '');
      if (!id) {
        try {
          id = new URL(base).hostname.split('.')[0].replace(/[^a-z0-9_-]/gi, '') || 'provider';
        } catch {
          id = 'provider';
        }
      }
      try {
        vsapi.postMessage({
          type: 'settings-add',
          connId: id,
          kind: fkind.value,
          baseUrl: base,
          apiKey: fkey.value,
        });
        fkey.value = '';
      } catch (err) {
        const f = el('div', 'err');
        f.textContent = 'Add failed: ' + String(err);
        add.appendChild(f);
      }
    }, 'primary'));
    add.appendChild(actions);
    addCard.appendChild(add);
    sec1Body.appendChild(addCard);
    sec1Body.appendChild(el('div', 'note',
      'Connections are stored in your settings under plato.connections. Keys live in the system credential store and are never displayed.'));

    // ---- OR: GitHub Copilot (experimental), 2026-12-11 (D49gy) ----
    // Not one more keyed row: a separate route under a divider, with a real
    // action in every state. One primary action per state; no price, no key.
    const cop = d.copilot;
    if (cop && cop.hostAvailable) {
      const orDivider = el('div', 'or-divider');
      orDivider.appendChild(el('span', null, 'OR'));
      sec1Body.appendChild(orDivider);
      sec1Body.appendChild(el('p', 'shelp',
        'Or use your existing GitHub Copilot subscription.'));

      const card = el('div', 'conn');
      const r1 = el('div', 'row1');
      r1.appendChild(el('span', 'cid', 'GitHub Copilot'));
      r1.appendChild(el('span', 'ckind', 'Experimental'));
      // The host derives ONE status and the card renders only that
      // (2026-12-11, second round). Combining three booleans here drew a
      // Connected chip over a "not signed in" sentence when Copilot served
      // models but the silent session lookup said otherwise.
      const status = cop.status;
      // 2026-12-14: Visual Studio has no known Copilot sign-in route, window
      // reload, browser-window flow or Copilot Chat extension state, and the
      // probe showed no consent dialog there. Keep VS Code's controls out of it.
      const vs = cop.host === 'vs';
      const chipState =
        status === 'ready'
          ? (cop.connected ? 'Connected' : 'Ready')
          : status === 'not-started' ? 'Signed in'
            : status === 'signing-in' ? 'Signing in' : 'Signed out';
      // Connected/Ready are good (green); Signed in and Signing in are normal
      // waits (amber); only Signed out is the miss tone (red).
      const statClass =
        chipState === 'Connected' || chipState === 'Ready'
          ? 'cstat set'
          : chipState === 'Signed in' || chipState === 'Signing in'
            ? 'cstat warn' : 'cstat miss';
      const statText = chipState;
      const stat = el('span', statClass);
      stat.appendChild(el('span', 'dot'));
      stat.appendChild(document.createTextNode(statText));
      r1.appendChild(stat);
      card.appendChild(r1);

      if (status === 'signing-in') {
        // 2026-12-11 (founder): the browser is open and nothing has come back
        // yet. Show the ATTEMPT — never the state before it — and announce it.
        const signin = el('div', 'note');
        signin.setAttribute('role', 'status');
        signin.setAttribute('aria-live', 'polite');
        signin.appendChild(el('span', 'spin'));
        signin.appendChild(document.createTextNode('Signing in with GitHub…'));
        card.appendChild(signin);
      } else if (status === 'signed-out') {
        // The state, plainly, and the action that changes it.
        card.appendChild(el('div', 'note',
          'You are not signed in to GitHub Copilot in this window.'));
        if (!vs) {
          const crow = el('div', 'crow');
          crow.appendChild(sbtn('Sign in with GitHub', () => {
            vsapi.postMessage({ type: 'settings-copilot-signin' });
          }, 'primary'));
          card.appendChild(crow);
        }
      } else if (status === 'not-started') {
        // 2026-12-11: the browser sign-in can land before Copilot lists a
        // model. While the host is polling, this is a normal wait, not a dead
        // end: one sentence, no buttons, and it heals itself.
        if (cop.waiting) {
          const wait = el('div', 'note');
          wait.setAttribute('role', 'status');
          wait.setAttribute('aria-live', 'polite');
          wait.appendChild(el('span', 'spin'));
          wait.appendChild(document.createTextNode(
            'Signed in. Waiting for GitHub Copilot to start\u2026'));
          card.appendChild(wait);
        } else if (
          !vs && cop.extension && cop.extension.present && !cop.extension.active
        ) {
          // 2026-12-11 (Windows): Copilot Chat is installed but has never
          // started in this window, so its model switchboard is empty. This is
          // the step, not a reload.
          card.appendChild(el('div', 'note',
            'GitHub Copilot is installed but has not started in this window.'));
          const crow = el('div', 'crow');
          crow.appendChild(sbtn('Open Copilot Chat', () => {
            vsapi.postMessage({ type: 'settings-copilot-openchat' });
          }, 'primary'));
          crow.appendChild(sbtn('Check again', () => {
            vsapi.postMessage({ type: 'settings-copilot-recheck' });
          }, 'secondary'));
          card.appendChild(crow);
        } else {
          card.appendChild(el('div', 'note',
            'You are signed in to GitHub, but GitHub Copilot has not provided its models in this window yet.'));
          if (!vs) {
            card.appendChild(el('div', 'note',
              'If the browser opened a different VS Code window, sign in there with the Accounts icon.'));
          }
          const crow = el('div', 'crow');
          crow.appendChild(sbtn('Check again', () => {
            vsapi.postMessage({ type: 'settings-copilot-recheck' });
          }, 'primary'));
          if (!vs) {
            crow.appendChild(sbtn('Reload window', () => {
              vsapi.postMessage({ type: 'settings-copilot-reload' });
            }, 'secondary'));
          }
          card.appendChild(crow);
        }
      } else {
        card.appendChild(el('div', 'note',
          'Ready — using the GitHub Copilot plan signed in to this window.'));
        // 2026-12-11 (founder, paid account): VS Code's per-extension consent
        // dialog appeared at the first message and surprised him. It is a
        // one-time OS-level gate we cannot remove, and the model check can
        // send its first request before any message, so both moments are said.
        // 2026-12-14: the Visual Studio probe showed no consent dialog, so the
        // sentence is omitted there rather than made untrue.
        if (!vs) {
          card.appendChild(el('div', 'note',
            'VS Code asks once for permission to use Copilot — when Plato checks the models, or on your first message.'));
        }
        const cmodels = Array.isArray(cop.models) ? cop.models : [];
        if (cmodels.length > 0) {
          const det = document.createElement('details');
          det.className = 'picker';
          det.appendChild(el('summary', null,
            'Models \u2014 ' + cmodels.length + ' available'));
          const box = el('div', 'modellist');
          for (const m of cmodels) {
            const row = el('div', 'mopt');
            const text = el('span', 'mopt-text');
            text.appendChild(el('span', 'mopt-name', String(m.id)));
            const cw = fmtCtx(Number(m.maxInputTokens));
            text.appendChild(el('span', 'mopt-sub',
              cw ? cw + ' context' : 'context unknown'));
            row.appendChild(text);
            box.appendChild(row);
          }
          det.appendChild(box);
          card.appendChild(det);
        }
        const excluded = Array.isArray(cop.excluded) ? cop.excluded : [];
        if (excluded.length > 0) {
          // 2026-12-11 (founder, Option A): one collapsed line, and a
          // disclosure that names each model, its short reason, and the
          // platform's own sentence. Native button + aria-expanded; the list
          // scrolls after about five rows and the header stays fixed.
          const toggle = el('button', 'excluded-toggle');
          toggle.type = 'button';
          toggle.setAttribute('aria-expanded', 'false');
          toggle.textContent = excluded.length === 1
            ? '1 model is not available for agent runs'
            : excluded.length + ' models are not available for agent runs';
          const listEl = el('div', 'excluded-list');
          listEl.hidden = true;
          for (const x of excluded) {
            const row = el('div', 'excluded-row');
            row.appendChild(el('div', 'excluded-id', String(x.id)));
            row.appendChild(el('div', 'excluded-reason',
              String(x.reason || 'Not usable for agent runs')));
            // 2026-12-11 (founder): the detail line appears only when it adds
            // text. A mapped label has no detail; a short fallback repeats the
            // reason, so it is hidden too. Only a truncated reason gets the
            // full platform sentence beneath it.
            if (x.detail && x.detail !== x.reason) {
              row.appendChild(el('div', 'excluded-detail', String(x.detail)));
            }
            listEl.appendChild(row);
          }
          toggle.addEventListener('click', () => {
            const open = toggle.getAttribute('aria-expanded') === 'true';
            toggle.setAttribute('aria-expanded', open ? 'false' : 'true');
            listEl.hidden = open;
          });
          card.appendChild(toggle);
          card.appendChild(listEl);
        }
        // 2026-12-11 (founder feedback): no Connect and no Stop control. The
        // person already controls this by being signed in (or not) in VS Code;
        // Plato uses the plan and VS Code's own consent prompt appears once,
        // at the first sent message.
      }
      sec1Body.appendChild(card);
    }


    // ---- 2. Orchestration (always-open) ----
    const orch = d.orchestration || {};
    // D47i: Orchestration uses the SAME section shell as Providers and Context,
    // so the page reads as one surface. It stays permanently open (founder
    // decision — the mode cards and the council are the point of the panel), so
    // it is a div with a non-toggling .sechead instead of a <details>.
    const secO = el('div', 'sec sec-static');
    secO.setAttribute('data-sec', 'orchestration');
    const secOHead = el('div', 'sechead');
    secOHead.appendChild(el('span', null, 'Orchestration'));
    secO.appendChild(secOHead);
    const secOBody = el('div', 'secbody');
    secO.appendChild(secOBody);
    wrap.appendChild(secO);
    // The header bar already names the section, so the in-body title is gone;
    // only the explanation stays.
    secOBody.appendChild(el('p', 'shelp',
      'Which team works on your tasks. Applies from the next run.'));
    // D47i: no nested .sblock — the section body IS the container now, so all
    // three sections share one nesting depth instead of two different ones.
    const oblock = secOBody;
    const MODES = [
      { id: 'solo', label: 'Solo', desc: 'Plato alone. No philosopher watching.' },
      { id: 'duo', label: 'Duo', desc: 'Plato + one philosopher steering the run.' },
      { id: 'academy', label: 'Academy', desc: 'Plato + a council of philosophers.' },
    ];
    const modeRow = el('div', 'modes');
    for (const mode of MODES) {
      const card = el('div', 'mcard' + (orch.mode === mode.id ? ' on' : ''));
      card.addEventListener('click', () => {
        vsapi.postMessage({ type: 'set-orchestration', mode: mode.id });
      });
      card.appendChild(el('div', 'mtitle', mode.label));
      card.appendChild(el('div', 'mdesc', mode.desc));
      modeRow.appendChild(card);
    }
    oblock.appendChild(modeRow);

    // D45a-3: the worker is the one doer in every arrangement, so its
    // project-file block lives in Orchestration (shown for the active mode),
    // not as a separate top-level section. PLATO.md + AGENTS.md/CLAUDE.md
    // always join when present — there is no include opt-out.
    // D49jj: the hierarchy is additive now — the core prompt and the built-in
    // guidance are always sent, and the user's files add to them. The row
    // shows which files are in effect and opens the read-only Worker prompt
    // view; nothing is written from here.
    const w = d.workers || {
      noRoot: true,
      project: 'missing',
      global: 'missing',
      agentsFile: null,
    };
    const wh = el('h3', 'shead3 workers-head', 'Plato — project files');
    // D47f: the explainer moved behind a "?" so the block leads with state.
    wh.appendChild(iHelp(
      'Plato always sends its core prompt and built-in guidance. A PLATO.md ' +
      "adds your own rules: ~/.plato/PLATO.md first, then this project's " +
      'PLATO.md. AGENTS.md and CLAUDE.md add more. View the worker prompt to ' +
      'see every part and its size.'));
    oblock.appendChild(wh);
    const wBlock = el('div', 'workers');
    if (w.noRoot) {
      wBlock.appendChild(el('div', 'note',
        'Open a workspace folder to see the project-file state.'));
    } else {
      const pf = el('div', 'pf');
      const pline = el('div', 'pline');
      pline.appendChild(el('span', 'pname', 'PLATO.md'));
      let pstate;
      if (w.project === 'ok' && w.global === 'ok') {
        pstate = "Using ~/.plato/PLATO.md and this project's PLATO.md";
      } else if (w.project === 'ok') {
        pstate = "Using this project's PLATO.md";
      } else if (w.global === 'ok') {
        pstate = 'Using ~/.plato/PLATO.md — no PLATO.md in this project';
      } else {
        pstate = 'No PLATO.md — the built-in guidance is sent as it is.';
      }
      if (w.project === 'copy') {
        pstate += " This project's PLATO.md is a copy of a built-in Plato prompt and is not sent.";
      }
      if (w.global === 'copy') {
        pstate += ' ~/.plato/PLATO.md is a copy of a built-in Plato prompt and is not sent.';
      }
      pline.appendChild(el('span', 'pst', pstate));
      pline.appendChild(el('span', 'spacer'));
      pline.appendChild(sbtn('View worker prompt', () => {
        vsapi.postMessage({ type: 'plato-open', from: 'settings' });
      }, 'secondary'));
      pf.appendChild(pline);
      const aline = el('div', 'pline');
      aline.appendChild(el('span', 'pname', 'AGENTS.md'));
      aline.appendChild(el('span', 'pst',
        w.agentsFile
          ? w.agentsFile + ' present'
          : 'No AGENTS.md in this project yet. Plato reads it when one exists.'));
      pf.appendChild(aline);
      wBlock.appendChild(pf);
    }
    oblock.appendChild(wBlock);

    // D47: Duo + Academy are edited entirely here. The yaml file is the
    // single store: every control change posts the whole model (save-duo /
    // save-academy), the host validates + writes it, and re-pushes state.
    // ACADEMY.yaml only shows in Academy mode; duo only in Duo (D45a-4).
    const lab = (text, help, trail) => {
      const l = el('label', null, text);
      if (help) { l.appendChild(iHelp(help)); }
      // D47g: an optional trailing node (the Role character counter) rides the
      // label row, so it never moves when the box below it grows.
      if (trail) { l.appendChild(trail); }
      return l;
    };
    const beh = (checked, text, help, on) => {
      const w = el('div', 'beh');
      const sw = el('label', 'sw');
      const c = document.createElement('input');
      c.type = 'checkbox';
      c.checked = checked;
      const tk = el('span', 'tk');
      sw.appendChild(c);
      sw.appendChild(tk);
      c.addEventListener('change', () => on(c.checked));
      w.appendChild(sw);
      w.appendChild(el('span', 'swtxt', text));
      if (help) { w.appendChild(iHelp(help)); }
      return w;
    };

    if (orch.mode === 'academy') {
      const acBox = el('div', 'duo');
      const defModel = String(d.defaultModel || '');
      // Academy members each need their own model ref (no "(same as Plato)"
      // empty option — the parser requires a <conn>:<model> per member).
      let acadModelOptions = (d.modelItems || []).slice();
      if (defModel && !acadModelOptions.some((o) => String(o.value) === defModel)) {
        acadModelOptions = [{ value: defModel, label: defModel }].concat(acadModelOptions);
      }
      const st = orch.academy || {};
      const members = (Array.isArray(st.members) ? st.members : []).map((mem) => ({
        name: String(mem.name || ''),
        kind: mem.kind === 'philosopher' ? 'philosopher' : 'worker',
        model: String(mem.model || ''),
        role: String(mem.role || ''),
        persona: String(mem.persona || ''),
        color: String(mem.color || ''),
        // D47d: guidance is always on, matching Duo (duo.ts hard-codes it).
        // A philosopher with every power off could never act — a costly noop.
        guidance: true,
        pause: Boolean(mem.pause),
        cancel: Boolean(mem.cancel),
        maxInterventions: typeof mem.maxInterventions === 'number' ? mem.maxInterventions : 5,
      }));

      // D47e: the doer is implicit (Duo parity) — the editor shows only
      // philosophers. A starter council seeds two; there is no worker member,
      // so nothing can silently override the doer.
      // Persona: same seed semantics as Duo (D47b) — picking one refills the
      // name/role only while they still equal the previous persona's default.
      // Declared before the seed below, which resolves each persona's role.
      const personaOf = (id) => (orch.personas || []).find((p) => p.id === id) || null;
      const isStarter = members.length === 0;
      const seedDefaultPhilosophers = () => {
        const have = new Set(members.map((x) => x.name));
        for (const id of ['aristotle', 'pythagoras']) {
          if (have.has(id)) continue;
          const p = personaOf(id);
          members.push({
            name: p ? p.name : id, kind: 'philosopher', model: defModel,
            // D47f: seed the role and powers too, so the created file is a
            // complete spec and no field reads blank when it is re-opened.
            role: p ? p.role : '', persona: id, guidance: true, pause: false,
            cancel: false, maxInterventions: 5,
            color: firstUnusedColor(members.map((x) => x.color)),
          });
          have.add(id);
        }
      };
      if (members.filter((x) => x.kind === 'philosopher').length < 2) {
        seedDefaultPhilosophers();
      }
      // D47f: a real default so the field is never a blank box — the starter
      // council is already named, like duo's philosopher is already Aristotle.
      let cname = String(st.name || '') || (isStarter ? 'Lyceum' : '');
      let nameSeq = 1;
      const uniqueName = (base) => {
        if (!members.some((x) => x.name === base)) return base;
        for (let k = nameSeq; k < 1000; k++) {
          const cand = base + '-' + k;
          if (!members.some((x) => x.name === cand)) return cand;
        }
        return base + '-' + (nameSeq++);
      };
      const save = () => {
        vsapi.postMessage({
          type: 'save-academy',
          name: cname.trim(),
          members: members.map((mi) => {
            const o = { name: mi.name, kind: mi.kind, model: mi.model };
            // D47f: store the role the card shows (the persona's, unless it was
            // hand-edited) and the colour, so the file is a complete spec and
            // re-opening it never shows a blank Role field.
            const p = (orch.personas || []).find((x) => x.id === mi.persona);
            const effRole = mi.role || (p ? p.role : '');
            if (effRole) o.role = effRole;
            if (mi.kind === 'philosopher') {
              if (mi.persona) o.persona = mi.persona;
              if (mi.color) o.color = mi.color;
              o.guidance = mi.guidance;
              o.pause = mi.pause;
              o.cancel = mi.cancel;
              o.maxInterventions = mi.maxInterventions;
            }
            return o;
          }),
        });
      };

      // Source-of-truth status tucks behind the "?" next to the title.
      let srcTxt;
      if (st.error) {
        srcTxt = '~/.plato/ACADEMY.yaml has an error (' + st.error + ') - the next change here repairs it.';
      } else if (st.available) {
        srcTxt = 'Editing ~/.plato/ACADEMY.yaml - every change saves it. '
          + 'Plato is the doer; philosophers watch, guide, and may pause or cancel.';
      } else {
        srcTxt = 'No ~/.plato/ACADEMY.yaml yet - changes here create it. '
          + 'A council starts with Plato plus two philosophers.';
      }
      const head = el('div', 'dhead');
      head.appendChild(el('span', 'dt', 'Academy'));

      // Council name is the block's identity, so it sits right after the
      // title. "Lyceum" is the Greek school where a council deliberated.
      const nameIn = el('input');
      nameIn.type = 'text';
      nameIn.className = 'ctl dname';
      // D47f: the starter council is named out of the box; the placeholder
      // repeats the suggestion for a council that was cleared by hand.
      nameIn.value = cname;
      nameIn.placeholder = 'Lyceum';
      nameIn.title = 'Optional. Shown in the header chip when Academy is active.';
      nameIn.addEventListener('change', () => {
        cname = nameIn.value;
        save();
      });
      head.appendChild(nameIn);
      head.appendChild(iHelp(srcTxt));
      head.appendChild(el('span', 'dsp'));
      head.appendChild(sbtn('Open ACADEMY.yaml', () => {
        vsapi.postMessage({ type: 'open-academy' });
      }, 'secondary'));
      acBox.appendChild(head);

      // D47e: the doer is implicit. One control, two views — this row and the
      // composer picker are the same session-wide setting.
      acBox.appendChild(doerRow(
        'The model Plato (the doer) runs on in Academy.'));
      if (isStarter) {
        const b = el('div', 'starter');
        b.textContent = 'No ACADEMY.yaml yet - this is a starter council '
          + '(Aristotle + Pythagoras). Your first change saves it to '
          + '~/.plato/ACADEMY.yaml.';
        acBox.appendChild(b);
      }

      const countEl = el('span', 'dcount', '');
      const paintCount = () => {
        const p = members.filter((x) => x.kind === 'philosopher').length;
        countEl.textContent = p + (p === 1 ? ' philosopher' : ' philosophers');
      };
      paintCount();

      const listEl = el('div');
      const acadPersonaOpts = [{ value: '', label: 'custom (no persona)' }]
        .concat((orch.personas || []).map((p) => ({
          value: p.id, label: p.name + ' - ' + p.epithet,
        })));

      const pushRow = (mi) => {
        // D47f: one shared card builder, identical in Duo and Academy.
        const cur = personaOf(mi.persona);
        const rowOpts = acadModelOptions.some((o) => String(o.value) === mi.model)
          ? acadModelOptions
          : acadModelOptions.concat([{ value: mi.model, label: mi.model }]);
        // D47d: a council keeps at least two philosophers. Rather than disabling
        // Remove (a greyed button invites a click that does nothing), the
        // control is simply not rendered at the floor; the footer states why.
        // D47g: Remove is drawn on EVERY card so the layout never reflows when
        // the count crosses the floor; at 2 it is aria-disabled with a tooltip.
        const canRemove = members.filter((x) => x.kind === 'philosopher').length > 2;
        listEl.appendChild(philosopherCard({
          removeTip: canRemove
            ? 'Remove this philosopher from the council.'
            : 'A council keeps at least two philosophers.',
          hex: colorHex(mi.color),
          name: mi.name,
          namePlaceholder: 'philosopher name',
          canRemove,
          onRename: (v) => { mi.name = v; save(); },
          onRemove: () => {
            const i = members.indexOf(mi);
            if (i >= 0) { members.splice(i, 1); }
            save();
          },
          personaOptions: acadPersonaOpts,
          personaValue: mi.persona || '',
          onPersona: (id, ctl) => {
            const prev = personaOf(mi.persona);
            const next = personaOf(id);
            if (next) {
              if (!mi.role || (prev && mi.role === prev.role)) {
                mi.role = next.role;
                ctl.rIn.value = next.role;
              }
              if (!mi.name || (prev && mi.name === prev.name)) {
                mi.name = next.name;
                ctl.nIn.value = next.name;
              }
            }
            mi.persona = id;
            save();
          },
          role: mi.role || (cur ? cur.role : ''),
          onRoleDraft: (v) => { mi.role = v; save(); },
          roleLabel: 'Role',
          roleHelp: 'Extra instructions for this philosopher, appended to its system prompt.',
          rolePlaceholder: 'role prompt',
          modelOptions: rowOpts,
          modelValue: mi.model,
          modelLabel: 'Model',
          modelHelp: 'Which model this philosopher runs on. Required.',
          onModel: (v) => { mi.model = v; save(); },
          pause: mi.pause,
          onPause: (v) => { mi.pause = v; save(); },
          pauseLabel: 'May pause',
          cancel: mi.cancel,
          onCancel: (v) => { mi.cancel = v; save(); },
          cancelLabel: 'May cancel',
          maxInterventions: mi.maxInterventions,
          onMax: (v) => { mi.maxInterventions = v; save(); },
          capHelp: 'Intervention budget per run for this philosopher (guidance counts). Guidance is always on.',
          powersHelp: 'What this philosopher may do to the run. Guidance is always on, so a philosopher can always speak.',
        }, { lab, beh }));
      };
      // Only philosophers render; the worker (Plato) is implicit, as in Duo.
      members.filter((x) => x.kind === 'philosopher').forEach(pushRow);
      acBox.appendChild(listEl);

      // D49hb: the compact-model tip, once under the council's model pickers.
      // Shown while at least one philosopher still runs on Plato's model; it
      // disappears once the user chooses the suggested model.
      const acTip = orch.compactTip;
      if (acTip && typeof acTip.text === 'string'
          && defModel && defModel !== acTip.model
          && members.some((x) => x.kind === 'philosopher'
            && (x.model === defModel || x.model === ''))) {
        acBox.appendChild(el('div', 'modeltip', String(acTip.text)));
      }

      const foot = el('div', 'listfoot');
      const nPhil = () => members.filter((x) => x.kind === 'philosopher').length;
      const addBtn = sbtn('Add philosopher', () => {
        // D47f: default to the first UNUSED persona, so a new philosopher always
        // has a role, a name and a colour — never a blank, actionless card.
        const used = new Set(members.map((x) => x.persona));
        const pick = (orch.personas || []).find((p) => !used.has(p.id)) ||
          (orch.personas || [])[0] || null;
        const p = pick ? personaOf(pick.id) : null;
        members.push({
          name: uniqueName(p ? p.name : 'philosopher'), kind: 'philosopher',
          model: defModel,
          role: p ? p.role : '',
          persona: p ? p.id : '',
          guidance: true, pause: false, cancel: false,
          maxInterventions: 5,
          color: firstUnusedColor(members.map((x) => x.color)),
        });
        save();
      }, 'secondary');
      const capEl = el('span', 'lcount', '');
      const paintFoot = () => {
        // D47g: a permanent statement of the range, never a narration of a
        // control (the old 'remove is available'). The reason a control is off
        // lives in that control's own tooltip and in this line.
        const n = nPhil();
        capEl.textContent = n + ' of 5 philosophers \u00b7 minimum 2';
        addBtn.disabled = n >= 5;
      };
      paintFoot();
      foot.appendChild(addBtn);
      foot.appendChild(capEl);
      acBox.appendChild(foot);
      acBox.appendChild(el('div', 'note',
        'Plato is the doer; each philosopher needs its own model. A council '
        + 'keeps 2 to 5 philosophers, and every philosopher can always speak.'));
      oblock.appendChild(acBox);
    }

    if (orch.mode === 'duo') {
      const duo = el('div', 'duo');
      const dSt = orch.duo || {};
      const raw = dSt.philosopher || {};
      const personas = orch.personas || [];
      const m = {
        persona: String(raw.persona || 'aristotle'),
        name: String(raw.name || ''),
        role: String(raw.role || ''),
        model: String(raw.model || ''),
        color: String(raw.color || ''),
        pause: Boolean(raw.pause),
        cancel: Boolean(raw.cancel),
        maxInterventions: typeof raw.maxInterventions === 'number' ? raw.maxInterventions : 5,
      };
      const personaOf = (id) => personas.find((x) => x.id === id) || null;
      const pn = () => { const p = personaOf(m.persona); return p ? p.name : ''; };
      const pr = () => { const p = personaOf(m.persona); return p ? p.role : ''; };
      const effName = () => (m.name && m.name.trim().length ? m.name : pn());
      const effRole = () => (m.role && m.role.trim().length ? m.role : pr());
      const save = () => {
        vsapi.postMessage({
          type: 'save-duo',
          philosopher: {
            persona: m.persona,
            // Store the effective values — what the form shows — so DUO.yaml
            // reads as a complete spec and the role text is never missing.
            name: effName(),
            role: effRole(),
            model: m.model,
            // D47f: duo's philosopher takes palette slot 1 unless chosen.
            color: m.color || firstUnusedColor([]),
            pause: m.pause,
            cancel: m.cancel,
            maxInterventions: m.maxInterventions,
          },
        });
      };

      let srcTxt;
      if (dSt.error) {
        srcTxt = '~/.plato/DUO.yaml has an error (' + dSt.error + ') - the next change here repairs it.';
      } else if (dSt.source === 'file') {
        srcTxt = 'Editing ~/.plato/DUO.yaml - every change saves it.';
      } else {
        srcTxt = 'No DUO.yaml yet - this is the built-in default (Aristotle). Any change here - or Open DUO.yaml - creates the file.';
      }
      const head = el('div', 'dhead');
      head.appendChild(el('span', 'dt', 'Duo'));
      head.appendChild(iHelp(srcTxt));
      head.appendChild(el('span', 'dsp'));
      head.appendChild(sbtn('Open DUO.yaml', () => {
        vsapi.postMessage({ type: 'open-duo' });
      }, 'secondary'));
      duo.appendChild(head);

      // D47e: the same doer control as Academy — one session-wide model.
      duo.appendChild(doerRow(
        'The model Plato (the doer) runs on in Duo.'));

      // D47f: the SAME card as Academy (one philosophy, one member). Duo keeps
      // its "(same as Plato)" model option — that behaviour difference is
      // deliberate and documented; only the layout is unified.
      const modelOptions = [{ value: '', label: '(same as Plato)' }].concat(d.modelItems || []);
      const duoOpts = modelOptions.some((o) => String(o.value) === m.model)
        ? modelOptions
        : modelOptions.concat([{ value: m.model, label: m.model }]);
      const pOpts = personas.map((p) => ({ value: p.id, label: p.name + ' - ' + p.epithet }));
      duo.appendChild(philosopherCard({
        hex: colorHex(m.color || firstUnusedColor([])),
        name: effName(),
        namePlaceholder: 'display name',
        canRemove: false,
        // Duo has exactly one philosopher (not a bounded list), so it has no
        // Remove button at all.
        showRemove: false,
        onRename: (v) => {
          m.name = (v && v !== pn()) ? v : '';
          save();
        },
        onRemove: () => undefined,
        removeTip: '',
        personaOptions: pOpts,
        personaValue: m.persona,
        onPersona: (id, ctl) => {
          const oldP = personaOf(m.persona);
          m.persona = id;
          // Only a real hand-edit survives a persona change: a blank value — or
          // one still equal to the previous persona's default (DUO.yaml now
          // bakes the effective text) — follows the new persona.
          if (!m.name || !m.name.trim().length || (oldP && m.name === oldP.name)) {
            m.name = '';
            ctl.nIn.value = effName();
          }
          if (!m.role || !m.role.trim().length || (oldP && m.role === oldP.role)) {
            m.role = '';
            ctl.rIn.value = effRole();
          }
          save();
        },
        role: effRole(),
        onRoleDraft: (v) => {
          m.role = (v && v !== pr()) ? v : '';
          save();
        },
        roleLabel: 'Role',
        roleHelp: 'The text the philosopher steers by. Starts from the persona role; edit it to make it your own.',
        rolePlaceholder: 'role prompt',
        modelOptions: duoOpts,
        modelValue: m.model,
        modelLabel: 'Model',
        modelHelp: 'Which model the philosopher runs on. Empty uses the same model as Plato.',
        onModel: (v) => { m.model = v; save(); },
        pause: m.pause,
        onPause: (v) => { m.pause = v; save(); },
        pauseLabel: 'May pause runs',
        cancel: m.cancel,
        onCancel: (v) => { m.cancel = v; save(); },
        cancelLabel: 'May cancel runs',
        maxInterventions: m.maxInterventions,
        onMax: (v) => { m.maxInterventions = v; save(); },
        capHelp: 'The most times this philosopher may act in one run. Guidance notes, pauses, and cancels each count as one. Lower it for a quieter guide.',
        powersHelp: 'What the philosopher is allowed to do to the run.',
      }, { lab, beh }));

      // D49hb: the compact-model tip, right under the philosopher's model
      // picker. An empty model means "same as Plato"; once the philosopher
      // already runs on the suggested compact model the tip has done its job.
      const defModel = String(d.defaultModel || '');
      const duoTip = orch.compactTip;
      if (duoTip && typeof duoTip.text === 'string'
          && (m.model === '' || m.model === defModel)
          && m.model !== duoTip.model) {
        duo.appendChild(el('div', 'modeltip', String(duoTip.text)));
      }

      duo.appendChild(el('div', 'note',
        'Guidance is always allowed. Editing the role or display name replaces the persona defaults; clearing them restores the persona.'));
      oblock.appendChild(duo);
    }

    // D47j: this block used to end with secO.appendChild(oblock) followed by
    // wrap.appendChild(secO). Since D47i, oblock IS secOBody and secO is
    // already in the tree, so the appendChild threw "The new child element
    // contains the parent" and aborted the rest of showSettings — which killed
    // the section-preservation restore and the whole Context section.


    // ---- 2b. Plato Memory (default for new chats) ----
    const memDefault = d.memory && d.memory.defaultMode === 'full'
      ? 'full'
      : 'short';
    const secMem = document.createElement('details');
    secMem.className = 'sec';
    secMem.setAttribute('data-sec', 'memory');
    secMem.appendChild(el('summary', null, 'Plato Memory'));
    const memBody = el('div', 'secbody');
    secMem.appendChild(memBody);
    wrap.appendChild(secMem);
    memBody.appendChild(el('p', 'shelp',
      'Choose how much Plato keeps from the files it reads and the commands it runs.'));
    const memOptions = [
      {
        id: 'short',
        title: 'Short notes (default)',
        desc: 'Plato keeps a short note and a small preview of what it read or ran.',
        good: 'Chats stay small and light. They use fewer tokens, which can lower API cost and leave more room for longer conversations. A good fit for everyday work.',
        keep: 'When Plato needs more detail later, it reads the file or runs the command again. This small extra step keeps the chat lean.',
      },
      {
        id: 'full',
        title: 'Full results',
        desc: 'Plato keeps everything it read or ran in full.',
        good: 'Later messages can use exact details without reading or running again. This saves time and can give more precise answers for long or detailed tasks.',
        keep: 'Chats grow larger and use more tokens, which can raise API cost and leave less room for new messages. The full record stays on this computer, inside this chat, and can include anything a file or command returned. You can compact the chat or switch to short notes at any time.',
      },
    ];
    const memRow = el('div', 'modes');
    for (const opt of memOptions) {
      const card = el('div', 'mcard' + (memDefault === opt.id ? ' on' : ''));
      card.setAttribute('role', 'radio');
      card.setAttribute('aria-checked', memDefault === opt.id ? 'true' : 'false');
      card.setAttribute('tabindex', '0');
      card.id = 'memory-default-' + opt.id;
      const choose = () => {
        vsapi.postMessage({ type: 'set-memory-default', value: opt.id });
      };
      card.addEventListener('click', choose);
      card.addEventListener('keydown', (e) => {
        if (e.key === 'Enter' || e.key === ' ') {
          e.preventDefault();
          choose();
        }
      });
      card.appendChild(el('div', 'mtitle', opt.title));
      card.appendChild(el('div', 'mdesc', opt.desc));
      const good = el('div', 'mpoint');
      good.appendChild(el('span', 'mlab', 'Good: '));
      good.appendChild(document.createTextNode(opt.good));
      card.appendChild(good);
      const keep = el('div', 'mpoint');
      keep.appendChild(el('span', 'mlab', 'Keep in mind: '));
      keep.appendChild(document.createTextNode(opt.keep));
      card.appendChild(keep);
      memRow.appendChild(card);
    }
    memBody.appendChild(memRow);
    memBody.appendChild(el('p', 'shelp',
      'This choice applies to new chats. You can change this in any chat.'));

    // ---- 3. Context (compaction) (collapsed) ----
    const ctxInfo = d.compaction || { mode: 'auto', threshold: 0.8 };
    const secCtxDet = document.createElement('details');
    secCtxDet.className = 'sec';
    secCtxDet.setAttribute('data-sec', 'context');
    secCtxDet.appendChild(el('summary', null, 'Context  \u2014  compaction'));
    const ctxBody = el('div', 'secbody');
    secCtxDet.appendChild(ctxBody);
    wrap.appendChild(secCtxDet);
    ctxBody.appendChild(el('p', 'shelp',
      "Plato summarises older messages automatically when the conversation reaches this share of the model's context window. You can also summarise at any time with /compact."));
    // D47i: the header bar names the section; no nested .sblock (see Orchestration).
    // D49it: the threshold and the two switches share one .duo block, like the
    // Others section, so the switches use Plato's own toggle (beh()) instead
    // of the browser's checkbox.
    const ctxBlock = el('div', 'duo');
    const thrRow = el('div', 'row');
    const thrInput = el('input');
    thrInput.type = 'range';
    thrInput.min = '0.5';
    thrInput.max = '0.95';
    thrInput.step = '0.05';
    thrInput.value = String(ctxInfo.threshold ?? 0.8);
    const thrLive = el('span', 'liveval',
      Math.round((ctxInfo.threshold ?? 0.8) * 100) + '% of context');
    thrInput.addEventListener('input', () => {
      thrLive.textContent = Math.round(Number(thrInput.value) * 100)
        + '% of context';
    });
    thrInput.addEventListener('change', () => {
      vsapi.postMessage({
        type: 'set-compaction-threshold',
        value: Number(thrInput.value),
      });
    });
    thrRow.appendChild(el('label', null, 'Summarise at'));
    thrRow.appendChild(thrInput);
    thrRow.appendChild(thrLive);
    ctxBlock.appendChild(thrRow);
    // D49dl / D49dm / D49it: two boolean preferences beside the threshold.
    // Each posts its own setting; the page does not keep a copy. D49it: the
    // same beh() switch as Others (square Web checkbox was the founder's
    // complaint), with the explanation behind the '?' button.
    const ctxSw = el('div', 'behs');
    ctxSw.appendChild(beh(
      ctxInfo.idle === true,
      'Compact while idle',
      'After an hour with no activity, once the chat holds at least 200,000 tokens, Plato summarises the earlier messages. Off by default.',
      (v) => vsapi.postMessage({ type: 'set-compaction-idle', value: v }),
    ));
    ctxSw.appendChild(beh(
      ctxInfo.hideBeforeSummary !== false,
      'Hide earlier messages',
      'Once Plato has summarised a chat, the messages before the summary are hidden and the summary line stays in their place. Nothing is deleted. Click Show earlier messages on that line to read them in this chat; after a reload they are hidden again.',
      (v) => vsapi.postMessage({ type: 'set-hide-before-summary', value: v }),
    ));
    ctxBlock.appendChild(ctxSw);
    ctxBody.appendChild(ctxBlock);
    // (D47j: the old ctxBlock IS ctxBody trapped this appendChild — ctxBlock
    // is now its own .duo box, so the section body is appended to once.)

    // ---- 4. Protected files (D49bc, collapsed) ----
    //
    // D45c: the panel is where a user finds what they can change, and until now
    // this list existed only in settings.json. Two lists that must NOT look
    // alike, because they are different kinds of thing — that asymmetry is the
    // security property, not a style choice, and the help text under each one
    // says so in the user's own terms.
    const secrets = d.secrets || { builtin: [], extra: [], allow: [] };
    const secRec = document.createElement('details');
    secRec.className = 'sec';
    secRec.setAttribute('data-sec', 'secrets');
    secRec.appendChild(el('summary', null,
      'Protected files  —  ' + ((secrets.builtin || []).length
        + (secrets.extra || []).length) + ' protected'));
    const recBody = el('div', 'secbody');
    secRec.appendChild(recBody);
    wrap.appendChild(secRec);
    recBody.appendChild(el('p', 'shelp',
      'Plato hides the values in these files from the model: it replaces each value with a placeholder, so the model sees the keys and the comments, not the values. A command cannot print a value into the chat either.'));

    // One renderer for both lists, because they differ only in what they hold:
    // a name matches, a path is exact. D49iu: the list controls sit in a .duo
    // box so the text field takes the theme's input colours like every other
    // settings field; a name is typed, a file is picked with the OS dialog.
    const recBox = el('div', 'duo');
    recBody.appendChild(recBox);
    const listBlock = (label, help, rows, removeType, add) => {
      const block = el('div', 'pblock');
      block.appendChild(el('div', 'slabel', label));
      block.appendChild(el('p', 'shelp', help));
      const ul = el('ul', 'plist');
      for (const row of rows) {
        const li = el('li', 'plist-row');
        // Every value is a text node: a file name is the user's own data.
        li.appendChild(el('span', 'plist-name', String(row.value)));
        if (row.locked) {
          li.appendChild(el('span', 'plist-tag', 'built in'));
        } else {
          const rm = sbtn('Remove', () => {
            vsapi.postMessage({ type: removeType, value: row.value });
          }, 'secondary');
          rm.setAttribute('aria-label', 'Remove ' + row.value);
          li.appendChild(rm);
        }
        ul.appendChild(li);
      }
      block.appendChild(ul);
      if (rows.length === 0) block.appendChild(el('div', 'note', 'None.'));
      const row = el('div', 'row');
      if (add.pick) {
        // D49iu: a file is chosen, not typed — the host opens the OS file
        // picker at the workspace root and adds the workspace-relative path.
        row.appendChild(sbtn(add.label, () => {
          vsapi.postMessage({ type: add.type });
        }, 'secondary'));
      } else {
        const input = el('input');
        input.type = 'text';
        input.className = 'ctl';
        input.placeholder = add.placeholder;
        input.setAttribute('aria-label', add.label);
        const addBtn = sbtn(add.label, () => {
          const v = input.value.trim();
          if (v.length === 0) { return; }
          vsapi.postMessage({ type: add.type, value: v });
          input.value = '';
        }, 'secondary');
        input.addEventListener('keydown', (e) => {
          if (e.key === 'Enter') { e.preventDefault(); addBtn.click(); }
        });
        row.appendChild(input);
        row.appendChild(addBtn);
      }
      block.appendChild(row);
      return block;
    };

    recBox.appendChild(listBlock(
      'Protected names',
      'A name protects every file with that name in any folder. A "*" is allowed at the start or the end, as in *.pem.',
      [
        ...(secrets.builtin || []).map((v) => ({ value: v, locked: true })),
        ...(secrets.extra || []).map((v) => ({ value: v, locked: false })),
      ],
      'secrets-remove-name',
      { label: 'Add name', type: 'secrets-add-name', placeholder: 'File name, for example *.pem' },
    ));

    recBox.appendChild(listBlock(
      'Shown without hiding',
      'Plato does not hide the values in these files: the model reads them as they are. Each entry is one exact path from the workspace root. Wildcards are not allowed here.',
      (secrets.allow || []).map((v) => ({ value: v, locked: false })),
      'secrets-remove-allow',
      { label: 'Add file', type: 'secrets-pick-allow', pick: true },
    ));

    // ---- 5. MCP servers (D49bt) ----
    // Before this section, MCP had no UI at all: the file it reads was named
    // nowhere in the product, so the feature could be found only by reading the
    // docs and then hand-writing JSON. This is the discovery surface.
    //
    // The state shown is CONFIGURATION plus what the LAST RUN did — never a
    // live reading. Plato starts servers during a run and stops them when it
    // ends, so between runs there is nothing live to report, and a row says
    // "not run yet" rather than inventing a count.
    const mcp = d.mcp || { available: false, servers: [], error: '' };
    const mcpItems = Array.isArray(mcp.servers) ? mcp.servers : [];
    const sec5Det = document.createElement('details');
    sec5Det.className = 'sec';
    sec5Det.setAttribute('data-sec', 'mcp');
    sec5Det.appendChild(el('summary', null, mcp.error
      ? 'MCP servers  —  error'
      : 'MCP servers  —  ' + mcpItems.length + ' configured'));
    const mcpBody = el('div', 'secbody');
    sec5Det.appendChild(mcpBody);
    wrap.appendChild(sec5Det);
    // A parse error must never sit inside a closed section.
    if (mcp.error) { sec5Det.open = true; }

    mcpBody.appendChild(el('p', 'shelp',
      'Servers Plato starts and reads tools from. Their tools reach the model '
      + 'as mcp__<server>__<tool>, and are gated like a shell command: plan '
      + 'refuses them, edit asks, auto allows. A disabled server is skipped at '
      + 'the next run.'));

    // The .duo wrapper is required, not decorative: beh() returns a div.beh
    // and the only matching CSS is scoped to .duo.
    const mcpBox = el('div', 'duo');
    const mcpHead = el('div', 'dhead');
    let mcpSrc;
    if (mcp.error) {
      mcpSrc = '~/.plato/mcp.json has an error (' + mcp.error
        + ') - the next change here repairs it.';
    } else if (mcp.available) {
      mcpSrc = 'Editing ~/.plato/mcp.json - every change rewrites the whole '
        + 'file, so comments and ordering added by hand do not survive.';
    } else {
      mcpSrc = 'No ~/.plato/mcp.json yet - Open creates it.';
    }
    mcpHead.appendChild(iHelp(mcpSrc));
    mcpHead.appendChild(el('span', 'dsp'));
    mcpHead.appendChild(sbtn('Open mcp.json', () => {
      vsapi.postMessage({ type: 'open-mcp' });
    }, 'secondary'));
    mcpBox.appendChild(mcpHead);

    if (mcpItems.length === 0) {
      const b = el('div', 'starter');
      // The two empty states are different facts, and saying "none configured"
      // when the file is simply unreadable would be a lie about the file.
      b.textContent = mcp.error
        ? 'mcp.json could not be read, so no servers can be listed here.'
        : 'No MCP servers configured yet - Open mcp.json to add one. A block '
          + 'copied from any MCP README works as it stands.';
      mcpBox.appendChild(b);
    } else {
      const mcpUl = el('ul', 'plist');
      for (const s of mcpItems) {
        const li = el('li', 'plist-row');
        li.appendChild(el('span', 'plist-name', String(s.name)));
        let tag;
        if (s.disabled) { tag = 'disabled'; }
        else if (s.error) { tag = 'failed'; }
        else if (s.tools === null || s.tools === undefined) { tag = 'not run yet'; }
        else { tag = s.tools + (s.tools === 1 ? ' tool' : ' tools'); }
        li.appendChild(el('span', 'plist-tag', tag));
        // A failure reason is the actionable part, and as a chat notice it
        // scrolls away — so it is reachable from the row that carries it.
        if (s.error) { li.appendChild(iHelp(s.error)); }
        li.appendChild(beh(!s.disabled, 'Enabled',
          'Skipped at the next run when off.', (v) => {
            vsapi.postMessage({
              type: 'set-mcp-disabled', name: s.name, disabled: !v,
            });
          }));
        mcpUl.appendChild(li);
      }
      mcpBox.appendChild(mcpUl);
      mcpBox.appendChild(el('div', 'note',
        'A tool count comes from the last run, not from now: Plato starts '
        + 'servers while a run is going and stops them when it ends.'));
    }
    mcpBody.appendChild(mcpBox);

    // ---- 6. Others (D49bz) ----
    // The gear is where a user looks for Plato's own behaviour; a switch that
    // only exists in VS Code's Settings editor is a switch most people will not
    // find. This section writes the SAME plato.search.respectGitignore value
    // the editor writes, so there is one setting with two doors and no second
    // copy to drift.
    const sec6Det = document.createElement('details');
    sec6Det.className = 'sec';
    sec6Det.setAttribute('data-sec', 'others');
    sec6Det.appendChild(el('summary', null, 'Others'));
    const othersBody = el('div', 'secbody');
    sec6Det.appendChild(othersBody);
    wrap.appendChild(sec6Det);
    othersBody.appendChild(el('p', 'shelp',
      'How Plato searches the workspace and which files it may use outside it. A change applies to the next run.'));

    // The .duo wrapper is required for the same reason the MCP section needs
    // it: beh() returns a div.beh and its CSS is scoped to .duo.
    const othersBox = el('div', 'duo');
    const gitIgnoreInput = beh(
      d.respectGitignore === true,
      'Skip files that .gitignore lists when searching',
      'This setting is off by default. When it is off, Plato searches all files. '
      + 'Plato marks the files that .gitignore lists. When it is on, Plato does '
      + 'not search these files. A file that you name is always read and edited. '
      + 'A change applies to the next run.',
      (v) => vsapi.postMessage({ type: 'settings-respect-gitignore', value: v }),
    );
    // D49iw (founder 2026-12-30): two outside-project switches, both off by
    // default. While off, Plato behaves exactly as before (a read outside the
    // project asks, a write outside is refused and names the setting).
    const outsideReadInput = beh(
      d.outside && d.outside.read === true,
      'Read files outside the project',
      'Let Plato read files outside the project without asking. Off by default. '
      + 'When on, the @ menu also completes absolute paths such as /Users/… and ~/….',
      (v) => vsapi.postMessage({ type: 'settings-outside-read', value: v }),
    );
    const outsideWriteInput = beh(
      d.outside && d.outside.write === true,
      'Write files outside the project',
      'Let Plato write files outside the project without asking. Off by default.',
      (v) => vsapi.postMessage({ type: 'settings-outside-write', value: v }),
    );
    // A stable handle for the field harness, which drives these switches the
    // way a person does. It is also each control's accessible name.
    const nameSwitch = (box, id, label) => {
      const input = box.querySelector('input');
      if (input) {
        input.id = id;
        input.setAttribute('aria-label', label);
      }
    };
    nameSwitch(gitIgnoreInput, 'respect-gitignore',
      'Skip files that .gitignore lists when searching');
    nameSwitch(outsideReadInput, 'outside-read', 'Read files outside the project');
    nameSwitch(outsideWriteInput, 'outside-write', 'Write files outside the project');
    const othersSw = el('div', 'behs');
    othersSw.appendChild(gitIgnoreInput);
    othersSw.appendChild(outsideReadInput);
    othersSw.appendChild(outsideWriteInput);
    othersBox.appendChild(othersSw);
    othersBody.appendChild(othersBox);

    // D47j/D47k: restore what the user had open, then their scroll position, so
    // a re-render caused by an action is invisible. Keyed by the stable
    // data-sec id, never the summary text (which carries a live count).
    if (wasOpen) {
      for (const sec of wrap.querySelectorAll('.sec')) {
        const id = sec.getAttribute('data-sec');
        if (!id) { continue; }
        // An always-open section has no "open" property to set; skip it.
        if (sec.tagName === 'DETAILS') { sec.open = wasOpen.has(id); }
      }
      const sb = document.getElementById('sbody');
      if (sb) {
        // 2026-12-18: the flash sits in its own bar above #sbody, so it is
        // visible without moving the body: a re-render always restores the
        // reader's scroll position, including after a mode change.
        sb.scrollTop = settingsScroll !== null ? settingsScroll : sb.scrollTop;
      }
      settingsScroll = null;
    }

    scroll();
  }
  // Reasoning select (D39: model picker is now a popover; the
  // reasoning select is the only native dropdown left in the header).
  const rsel = document.getElementById('rsel');
  rsel.appendChild((() => {
    const s = document.createElement('option');
    s.value = 'off';
    s.textContent = 'reasoning: off';
    return s;
  })());
  for (const v of ['low', 'medium', 'high']) {
    const o = document.createElement('option');
    o.value = v;
    o.textContent = 'reasoning: ' + v;
    rsel.appendChild(o);
  }
  rsel.addEventListener('change', () => {
    vsapi.postMessage({ type: 'set-reasoning', value: rsel.value });
  });
  // D39: #compactBtn is gone - "Compact now" is in the ring's
  // tooltip (D38b). The Compact button in the composer was removed
  // entirely; the requestCompact() function still exists and is
  // called from the ring's tooltip.
  // D42d: hover = info only. Clicking the ring pins the full panel
  // (info + compaction controls) open until the ring is clicked
  // again, an outside click lands, or Esc is pressed. Clicks inside
  // the tooltip never toggle the pin (slider drags must not close it).
  const ringWrap = document.querySelector('.ring-wrap');
  if (ringWrap) {
    ringWrap.addEventListener('click', (e) => {
      if (e.target && e.target.closest('#contextBreakdown')) {
        return;
      }
      ringWrap.classList.toggle('pinned');
    });
    document.addEventListener('mousedown', (e) => {
      if (!ringWrap.classList.contains('pinned')) {
        return;
      }
      if (e.target && e.target.closest('.ring-wrap')) {
        return;
      }
      ringWrap.classList.remove('pinned');
    });
    document.addEventListener('keydown', (e) => {
      if (e.key === 'Escape' && ringWrap.classList.contains('pinned')) {
        ringWrap.classList.remove('pinned');
      }
    });
  }
  const ctxThr = document.getElementById('ctxb-thr');
  const ctxThrLive = document.getElementById('ctxb-thr-live');
  if (ctxThr && ctxThrLive) {
    ctxThr.addEventListener('input', () => {
      ctxThrLive.textContent =
        Math.round(Number(ctxThr.value) * 100) + '%';
      lastThreshold = Number(ctxThr.value);
      renderContextNote();
    });
    ctxThr.addEventListener('change', () => {
      const v = Number(ctxThr.value);
      vsapi.postMessage({ type: 'set-compaction-threshold', value: v });
      lastThreshold = v;
      renderContextNote();
    });
  }
  const memShortBtn = document.getElementById('ctxb-mem-short');
  const memFullBtn = document.getElementById('ctxb-mem-full');
  if (memShortBtn) {
    memShortBtn.addEventListener('click', () => requestMemoryMode('short'));
  }
  if (memFullBtn) {
    memFullBtn.addEventListener('click', () => requestMemoryMode('full'));
  }
  const memModal = document.getElementById('memoryConfirm');
  const memCancel = document.getElementById('memoryCancel');
  const memSwitch = document.getElementById('memorySwitch');
  if (memCancel) {
    memCancel.addEventListener('click', () => closeMemoryConfirm());
  }
  if (memSwitch) {
    memSwitch.addEventListener('click', () => {
      closeMemoryConfirm();
      vsapi.postMessage({ type: 'set-memory-mode', value: 'short' });
    });
  }
  if (memModal) {
    memModal.addEventListener('mousedown', (e) => {
      if (e.target === memModal) closeMemoryConfirm();
    });
  }
  document.addEventListener('keydown', (e) => {
    if (memModal && !memModal.hidden && e.key === 'Escape') {
      e.preventDefault();
      e.stopPropagation();
      closeMemoryConfirm();
    }
  }, true);
  wireMemoryHelp();
  renderMemory();
  const ctxCnow = document.getElementById('ctxb-cnow');
  const ctxbTT = document.getElementById('ctxb-tt');
  if (ctxCnow) {
    ctxCnow.addEventListener('click', () => requestCompact());
    // D42h: native title tooltips don't render in the webview, so a
    // custom bubble follows the cursor while hovering the button.
    ctxCnow.addEventListener('mouseenter', () => {
      ctxbTT.classList.add('show');
    });
    ctxCnow.addEventListener('mouseleave', () => {
      ctxbTT.classList.remove('show');
    });
    ctxCnow.addEventListener('mousemove', (e) => {
      // D42i: draw left-center of the cursor so it never clips at
      // VS Code's right edge; clamp within the viewport.
      ctxbTT.style.left =
        Math.max(6, e.clientX - ctxbTT.offsetWidth - 10) + 'px';
      ctxbTT.style.top =
        Math.max(6, e.clientY - ctxbTT.offsetHeight / 2) + 'px';
    });
  }
  const g = document.getElementById('g');
  const pp = document.getElementById('pp');
  const cx = document.getElementById('cx');
  const go = document.getElementById('go');
  // The primary's label and title, and the wrapper that carries its tooltip
  // in the one state where the button itself is disabled and cannot show one.
  const goLabel = go ? go.querySelector('.btn-send-label') : null;
  const goWrap = document.getElementById('goWrap');
  // Pause carries an icon now, so its word lives in its own span; setting the
  // button's textContent would take the icon with it.
  const ppLabel = pp.querySelector('.run-label');
  const parkHint = document.getElementById('parkHint');
  const parkHintUse = document.getElementById('parkHintUse');
  const parkHintRead = document.getElementById('parkHintText');
  // D49bm: two different facts, and only one of them is knowable here.
  // pauseWanted is what the user asked for; pauseParked is what the RUN is
  // doing, and it is set only by the host, because only the loop knows when it
  // reached a safe point. The button used to flip its own label on the click,
  // so it claimed the second while only the first was true \u2014 and when the run
  // ended before any safe point it claimed a pause that never happened.
  let pauseWanted = false;
  let pauseParked = false;
  // the philosopher's own sentence and name, set only while a park they
  // asked for is on screen. Empty means no note: the user's own pause, or none.
  let pauseNote = '';
  let pauseNoteBy = '';
  function composerHasText() {
    return q.value.trim().length > 0;
  }
  // 2026-12-18: capped auto-grow for the composer. It starts at its rows="3"
  // height (about 79px), grows as text is typed or pasted, and stops at the
  // CSS max-height (about 13 lines, or less in a short pane); past the cap it
  // scrolls. The @media (max-height:300px) rule owns the fixed one-line box,
  // so the inline height is cleared there. scrollHeight excludes borders while
  // box-sizing is border-box, so add them back; without that the last line
  // clips and a scrollbar appears one line early.
  function fitComposer() {
    // Settings and History hide the footer (display:none), where scrollHeight
    // is 0 and writing that height back would shrink the box on return.
    if (q.offsetParent === null || q.clientWidth === 0) { return; }
    // stick is the log's own near-the-bottom flag (kept by its scroll
    // listener); the gap test also catches a freshly grown log before any
    // scroll event has updated it.
    const atBottom = stick || log.scrollHeight - log.scrollTop - log.clientHeight < 48;
    if (window.matchMedia('(max-height: 300px)').matches) {
      q.style.height = '';
    } else {
      q.style.height = 'auto';
      const cs = getComputedStyle(q);
      const border = (parseFloat(cs.borderTopWidth) || 0)
        + (parseFloat(cs.borderBottomWidth) || 0);
      q.style.height = (q.scrollHeight + border) + 'px';
    }
    // A height change resizes #log. If the reader was at the bottom, stay
    // there so the transcript does not jump away from the newest message.
    if (atBottom) { log.scrollTop = log.scrollHeight; }
  }
  /**
   * D49bm + "Keep Pause": the whole footer, drawn from four facts \u2014 a run is
   * live, the run is parked at a safe point, the pause has been asked for, and
   * the box has words in it. At most two controls show at any moment: the
   * primary (#go) and Stop, with Pause standing in for the primary only while
   * the run works and the box is empty.
   *
   * Every value here is a FACT the host owns or the box holds; nothing is
   * written on a click. That is what stopped the button claiming a pause the
   * run had only been asked for.
   */
  function paintFooter() {
    const hasText = composerHasText();
    const working = busy && !pauseParked;
    const showPause = working && !hasText;

    // Pause: while the run works and the box is empty. The request is not
    // cancellable from here, so the title never offers it, and a requested
    // pause reads as done rather than as a button to press again.
    pp.hidden = !showPause;
    if (ppLabel) { ppLabel.textContent = pauseWanted ? 'Pausing\u2026' : 'Pause'; }
    pp.title = 'Pause after the current step \u2014 the run waits for Resume.';
    // A run already being stopped cannot also be asked to pause.
    pp.disabled = pauseWanted || cx.disabled;

    // Stop: the way out of every live state, the park included. A parked run
    // must never sit with no way to end it.
    cx.hidden = !busy;
    cx.title = 'End this run now \u2014 the conversation stays.';

    if (go && goLabel) {
      // Hidden only where Pause has taken its place. At a park it is the
      // primary again, and it carries Resume.
      go.hidden = showPause;
      goLabel.textContent = pauseParked ? 'Resume' : 'Send';
      go.title = pauseParked ? 'Resume' : 'Send';
      // Greyed and unclickable while idle with an empty box: the one state
      // where the primary has nothing to send.
      go.disabled = !busy && !hasText;
    }
    // A disabled button's own tooltip does not open, so the sentence that
    // explains why sits on the wrapper above it.
    if (goWrap) {
      goWrap.title = !busy && !hasText ? 'Type something to send.' : '';
    }
  }
  // The page opens idle with an empty box, so the primary opens greyed.
  paintFooter();
  // Unified footer (D29d): while busy, the main input IS the guide box.
  const GUIDE_PLACEHOLDER =
    'Guide Plato mid-run\u2026 (injected at the next safe point)';
  // at a philosopher's park the composer is where the user answers, so
  // the mechanism wording gives way to a plain instruction.
  const PARK_PLACEHOLDER =
    'Tell Plato what to do differently, then press Resume.';
  const ASK_PLACEHOLDER = q.placeholder;
  // the park's two view facts \u2014 the placeholder and the note sentence.
  // The sentence shows only while parked with a note, by name, AND an empty
  // composer, so it can never sit over text the user typed. A park with no
  // note is still a park, so it says what to do next rather than the guide
  // wording the run used while it worked.
  const PARK_HINT_TAIL = ' \u2014 then press Resume.';
  function paintParkNote() {
    const parkedWithNote =
      pauseParked && pauseNote !== '' && pauseNoteBy !== '';
    const show = parkedWithNote && q.value.length === 0;
    // The sentence is drawn in the box, so the native placeholder is blank
    // while it shows and the textarea points at the sentence instead: a
    // screen reader hears the same instruction a sighted person reads.
    q.placeholder = show
      ? ''
      : (pauseParked ? PARK_PLACEHOLDER
        : (busy ? GUIDE_PLACEHOLDER : ASK_PLACEHOLDER));
    q.parentElement?.classList.toggle('park-hint-on', show);
    if (parkHint) { parkHint.hidden = !show; }
    const phrase = show ? "use " + pauseNoteBy + "'s note" : '';
    if (parkHintUse) { parkHintUse.textContent = phrase; }
    if (parkHintRead) {
      parkHintRead.hidden = !show;
      parkHintRead.textContent = show
        ? 'Tell Plato what to do differently \u2014 or ' + phrase + PARK_HINT_TAIL
        : '';
    }
    if (show) {
      q.setAttribute('aria-describedby', 'parkHintText');
    } else {
      q.removeAttribute('aria-describedby');
    }
    // The park's sentence changes the box's min-height (80px, or 52px in the
    // short pane), so refit after the class and placeholder are current.
    fitComposer();
  }
  function setRunUi(on) {
    // This is the run's on/off switch: every caller already sets the busy flag
    // beside it, and every control's visibility is derived from that one fact.
    busy = on;
    // Both directions reset. A run must start with no pause history, and a
    // finished run must not leave a stale label \u2014 or a stale philosopher note \u2014
    // for the next one to show.
    pauseWanted = false;
    pauseParked = false;
    pauseNote = '';
    pauseNoteBy = '';
    pauseHoldsStatus = false;
    pp.disabled = false;
    cx.disabled = false;
    paintFooter();
    paintParkNote();
  }
  function sendGuidance() {
    // R&D: a staged quote is not silently left behind — it travels with the
    // guidance message, the same block a normal send carries.
    const quoteLead = quotePrefix();
    const text = quoteLead ? quoteLead + q.value.trim() : q.value.trim();
    if (!text || !busy) { return; }
    vsapi.postMessage({ type: 'guidance', text: text });
    addMsg('you', 'You', '[guide] ' + text, false, Date.now());
    clearQuoteChips();
    q.value = '';
    paintParkNote(); // the composer is empty again, so the park's sentence may return
    paintFooter();
  }
  pp.addEventListener('click', () => {
    // Ask for the pause, and nothing else. It is not a toggle: a person who
    // regrets the request lets the run park and presses Resume, which costs
    // nothing — and a parked run never loses its Stop because of this.
    if (!busy || pauseParked || pauseWanted) { return; }
    pauseWanted = true;
    vsapi.postMessage({ type: 'pause' });
    paintFooter();
  });
  /**
   * The park's way out, carried by the primary control's click. The composer's
   * words are the note the run continues with — the CLI's /continue <text> is
   * the same contract — so they travel with the resume and the box clears.
   *
   * This must NEVER go through ask(): ask() sends text to a live run as
   * guidance, and the run would answer the click by staying parked.
   */
  function resumeRun() {
    if (!busy || !pauseParked) { return; }
    // Cleared at once, so a second click cannot arrive while the first round
    // trip is still out and re-pause the run the user just released.
    pauseWanted = false;
    pauseParked = false;
    const note = q.value.trim();
    vsapi.postMessage(note.length > 0 ? { type: 'resume', note } : { type: 'resume' });
    if (note.length > 0) {
      // The host keeps the same row in the saved log; this draws it now, as
      // sendGuidance does.
      addMsg('you', 'You', '[guide] ' + note, false, Date.now());
      q.value = '';
    }
    paintFooter();
    paintParkNote();
    refreshChip();
  }
  /** D49bm: the host's account of the RUN, which is the only account there is. */
  function setPauseState(parked, note, by) {
    pauseParked = Boolean(parked);
    // a note belongs to the park that carried it. Any other edge needs
    // none — a resume, or a user's own pause — so it clears here.
    pauseNote = pauseParked && typeof note === 'string' ? note : '';
    pauseNoteBy = pauseParked && typeof by === 'string' ? by : '';
    pauseHoldsStatus = pauseParked;
    // The status line is the other half of the claim. It said "writing" while
    // the run sat still, so "paused" has to be said there too, not only on a
    // button the eye can miss. It also carries the fact a pause costs if the
    // window closes, where a person reads the state rather than in a tooltip.
    setStatus(pauseParked ? PAUSED_STATUS : 'Plato is thinking');
    const bar = document.getElementById('statusbar');
    if (bar) { bar.classList.toggle('paused', pauseParked); }
    paintFooter();
    paintParkNote();
  }
  cx.addEventListener('click', () => {
    if (!busy || cx.disabled) { return; }
    cx.disabled = true;
    pp.disabled = true;
    refreshChip();
    vsapi.postMessage({ type: 'cancel' });
  });
  // Fill the composer with the philosopher's note, never over text the user
  // has already typed, and never send it: Resume stays the person's own press.
  if (parkHintUse) {
    parkHintUse.addEventListener('click', () => {
      if (pauseNote === '' || q.value.length > 0) { return; }
      q.value = pauseNote;
      q.focus();
      // The note is a starting point, not a finished sentence, so leave the
      // caret after its last word.
      q.setSelectionRange(q.value.length, q.value.length);
      paintParkNote();
    });
  }

  // --- D44c: real slash commands + paperclip attachment -------------------
  // The reserved .future-attach slot (D39) hosts the paperclip, far-left of
  // the composer next to the / command button. Commands are real host
  // actions: picking a row (or a leading '/compact' + Enter) posts slash-run
  // and the host executes it immediately — nothing is inserted into the
  // composer. Attached files render as chips that mirror the host's
  // authoritative pendingAttachments.
  const attachRow = document.getElementById('attachRow');
  // 2026-12-07: quoted chat selections. A selection inside a .msg row offers a
  // small Quote button; the chip above the composer stands for the excerpt and
  // the next message carries it as a prefixed quote block. Nothing is stored
  // host-side: the model already has the transcript, so the excerpt is text.
  // (No backticks below — this file is one template literal.)
  const quoteRow = document.getElementById('quoteRow');
  // R&D (2026-12-07): a quote is capped at 2,000 characters or 40 lines, and
  // the block says so when it was cut. The full text stays on the chip title.
  // Newlines are built from character codes, NOT escapes: this page travels
  // through two template layers and a minifier, and an escape written here
  // arrives doubled (a literal backslash-n) in the served script.
  const Q_NL = String.fromCharCode(10);
  const Q_CR = String.fromCharCode(13);
  const Q_TAB = String.fromCharCode(9);
  const Q_ELLIPSIS = String.fromCharCode(8230);
  const QUOTE_MAX_CHARS = 2000;
  const QUOTE_MAX_LINES = 40;
  let pendingQuotes = [];
  let quoteBtn = null;
  let quotePick = null;
  let quoteTimer = null;

  function capQuote(text) {
    let t = String(text).split(Q_CR + Q_NL).join(Q_NL);
    let lines = t.split(Q_NL);
    let shortened = false;
    if (lines.length > QUOTE_MAX_LINES) {
      lines = lines.slice(0, QUOTE_MAX_LINES);
      shortened = true;
    }
    t = lines.join(Q_NL);
    if (t.length > QUOTE_MAX_CHARS) {
      t = t.slice(0, QUOTE_MAX_CHARS);
      shortened = true;
    }
    return { text: t, shortened: shortened };
  }

  function quoteSourceOf(row) {
    let author = 'Plato';
    if (row.classList.contains('you')) {
      author = 'You';
    } else if (row.classList.contains('in') || row.classList.contains('out')) {
      const label = row.querySelector('.who');
      const first = label && label.firstChild;
      author = first && first.nodeValue ? String(first.nodeValue).trim() : 'a session';
    }
    const timeEl = row.querySelector('.msg-time');
    const at = timeEl ? String(timeEl.textContent || '').trim() : '';
    // The row already carries its own time at the right; the quote shows the
    // author alone. The time travels as data so a later surface can use it.
    return { from: author, at: at };
  }

  function msgRowOf(node) {
    let el = node && node.nodeType === 1 ? node : (node ? node.parentElement : null);
    while (el) {
      if (el.classList && el.classList.contains('msg')) return el;
      if (el.classList && el.classList.contains('card')) return null;
      el = el.parentElement;
    }
    return null;
  }

  function hideQuoteButton() {
    if (quoteBtn) quoteBtn.hidden = true;
    quotePick = null;
  }

  function ensureQuoteButton() {
    if (quoteBtn) return quoteBtn;
    quoteBtn = document.createElement('button');
    quoteBtn.id = 'quoteBtn';
    quoteBtn.className = 'quote-fab';
    quoteBtn.type = 'button';
    quoteBtn.textContent = 'Quote';
    // 2026-12-09: the hover line says what clicking does, not the mechanism.
    // The same sentence reaches a screen reader through the aria-label.
    quoteBtn.title = 'Quote this text in the next message';
    quoteBtn.setAttribute('aria-label', 'Quote this text in the next message');
    quoteBtn.hidden = true;
    // A mousedown would move focus and can clear the selection before a click
    // lands; the excerpt was captured when the button was shown.
    quoteBtn.addEventListener('mousedown', (e) => { e.preventDefault(); });
    quoteBtn.addEventListener('click', () => {
      const pick = quotePick;
      hideQuoteButton();
      const sel = window.getSelection();
      if (sel) sel.removeAllRanges();
      if (!pick) return;
      const capped = capQuote(pick.text);
      pendingQuotes.push({
        id: pick.id,
        text: capped.text,
        full: pick.text,
        shortened: capped.shortened,
        from: pick.from,
        at: pick.at,
      });
      addQuoteChip(pendingQuotes[pendingQuotes.length - 1]);
      // 2026-12-09: with no provider the composer is hidden, so the host says
      // in one line that the quote is staged. The page only reports the event.
      if (!hasConnections) {
        vsapi.postMessage({ type: 'no-provider-quote' });
      }
      const q = document.getElementById('q');
      if (q) q.focus();
    });
    document.body.appendChild(quoteBtn);
    return quoteBtn;
  }

  function inspectSelection(focusButton) {
    const sel = window.getSelection();
    if (!sel || sel.rangeCount === 0 || sel.isCollapsed) { hideQuoteButton(); return; }
    const range = sel.getRangeAt(0);
    const row = msgRowOf(range.startContainer);
    if (row === null) { hideQuoteButton(); return; }
    // A selection that runs into another row is clamped to the row where it
    // starts: a quote belongs to ONE message.
    let text = String(sel.toString());
    if (msgRowOf(range.endContainer) !== row) {
      const part = document.createRange();
      part.setStart(range.startContainer, range.startOffset);
      part.setEnd(row, row.childNodes.length);
      text = String(part.toString());
    }
    if (!text.trim()) { hideQuoteButton(); return; }
    const src = quoteSourceOf(row);
    quotePick = {
      id: 'q' + Date.now().toString(36) + Math.random().toString(36).slice(2, 6),
      text: text,
      from: src.from,
      at: src.at,
    };
    const btn = ensureQuoteButton();
    btn.hidden = false;
    const rect = range.getBoundingClientRect();
    const w = btn.offsetWidth || 64;
    const h = btn.offsetHeight || 24;
    const x = Math.min(Math.max(4, rect.right - w / 2), window.innerWidth - w - 4);
    const y = Math.min(rect.bottom + 6, window.innerHeight - h - 6);
    btn.style.left = x + 'px';
    btn.style.top = Math.max(4, y) + 'px';
    if (focusButton) btn.focus();
  }

  function scheduleInspect(focusButton) {
    if (quoteTimer) clearTimeout(quoteTimer);
    quoteTimer = setTimeout(() => {
      quoteTimer = null;
      inspectSelection(focusButton);
    }, 60);
  }
  document.addEventListener('mouseup', () => scheduleInspect(false));
  document.addEventListener('keyup', () => scheduleInspect(true));
  document.addEventListener('selectionchange', () => {
    const sel = window.getSelection();
    if (!sel || sel.isCollapsed) hideQuoteButton();
  });

  function quoteExcerpt(pick) {
    // R&D: about sixty characters of the excerpt on the chip; the worst case
    // is the whole text, which the title carries anyway.
    const raw = String(pick.full || pick.text);
    let one = '';
    for (const ch of raw) {
      one += (ch === Q_NL || ch === Q_CR || ch === Q_TAB) ? ' ' : ch;
    }
    one = one.trim();
    return one.length > 60 ? one.slice(0, 60) + Q_ELLIPSIS : one;
  }

  function addQuoteChip(pick) {
    const chip = document.createElement('div');
    chip.className = 'attach-chip';
    chip.dataset.kind = 'quote';
    chip.dataset.name = pick.from;
    chip.title = pick.from + Q_NL + String(pick.full || pick.text);
    const name = document.createElement('span');
    name.className = 'ac-name';
    name.textContent = quoteExcerpt(pick);
    const x = document.createElement('button');
    x.className = 'ac-x';
    x.type = 'button';
    x.setAttribute('aria-label', 'Remove quote');
    x.textContent = '\u00d7';
    x.addEventListener('click', () => {
      pendingQuotes = pendingQuotes.filter((q) => q.id !== pick.id);
      if (chip.parentNode) chip.parentNode.removeChild(chip);
      if (!quoteRow.hasChildNodes()) quoteRow.hidden = true;
      if (!hasConnections && stagedNoteWanted) { showStagedNote(); }
    });
    chip.appendChild(name);
    chip.appendChild(x);
    quoteRow.appendChild(chip);
    quoteRow.hidden = false;
    // 2026-12-09: the Visual Studio line follows the chips; a quote can arrive
    // after the host asked for it.
    if (!hasConnections && stagedNoteWanted) { showStagedNote(); }
  }

  function clearQuoteChips() {
    pendingQuotes = [];
    if (quoteRow) { quoteRow.textContent = ''; quoteRow.hidden = true; }
    hideQuoteButton();
  }

  function quotePrefix() {
    if (pendingQuotes.length === 0) return '';
    let out = '';
    for (const q of pendingQuotes) {
      out += '[quoted from ' + q.from + ']' + Q_NL;
      const lines = String(q.text).split(Q_CR + Q_NL).join(Q_NL).split(Q_NL);
      for (const line of lines) out += '> ' + line + Q_NL;
      if (q.shortened) out += '> ' + Q_ELLIPSIS + ' [quote shortened]' + Q_NL;
      out += Q_NL;
    }
    return out;
  }

  /** The quotes as data on the ask: the row keeps the person's words apart. */
  function quoteData() {
    return pendingQuotes.map((q) => ({
      from: q.from,
      at: q.at,
      text: q.text,
      shortened: q.shortened === true,
    }));
  }

  function addSelectionChip(a) {
    const id = String(a.id || '');
    const chip = document.createElement('div');
    chip.className = 'attach-chip';
    chip.dataset.kind = 'selection';
    chip.dataset.path = id;
    chip.dataset.name = String(a.name || 'selection');
    const size = Number(a.size);
    if (Number.isFinite(size) && size >= 0) chip.dataset.size = String(size);
    chip.title = String(a.name || 'selection');
    const name = document.createElement('span');
    name.className = 'ac-name';
    name.textContent = String(a.name || 'selection');
    const x = document.createElement('button');
    x.className = 'ac-x';
    x.type = 'button';
    x.setAttribute('aria-label', 'Remove ' + String(a.name || 'selection'));
    x.textContent = '\u00d7';
    x.addEventListener('click', () => {
      if (chip.parentNode) chip.parentNode.removeChild(chip);
      if (!attachRow.hasChildNodes()) attachRow.hidden = true;
      paintAttachLimits();
      if (!hasConnections && stagedNoteWanted) { showStagedNote(); }
      vsapi.postMessage({ type: 'selection-remove', id: id });
    });
    chip.appendChild(name);
    chip.appendChild(x);
    attachRow.appendChild(chip);
    attachRow.hidden = false;
    paintAttachLimits();
    // 2026-12-09: a held chip is flushed after the page is ready, which is
    // after the host's first request; the line is recomputed from the chips.
    if (!hasConnections && stagedNoteWanted) { showStagedNote(); }
  }
  const clipBtn = document.getElementById('clip');
  const cmdsBtn = document.getElementById('cmds');
  const slashPop = document.createElement('div');
  slashPop.className = 'popover';
  slashPop.dataset.trigger = 'q';
  slashPop.setAttribute('role', 'listbox');
  let slashCommands = [];       // slash-meta built-in rows from the host
  // 2026-12-02 (skills): the imported skills ride the same menu but are not
  // commands — picking one puts its name in the box so arguments can follow.
  // They are kept apart so a typed /name args never runs before the host has
  // expanded it (S-F4, S-B9).
  let skillCommands = [];
  // D49ba: tool names in the words a user reads. Populated by the host at ready
  // (tool-words); the fallback is generic on purpose, so a tool this view has
  // never heard of reads as "a tool call" rather than as its identifier.
  let toolWords = {};
  function wordsFor(tool) {
    return toolWords[tool] || toolWords._generic
      || { noun: 'the tool call', doing: 'using a tool', counted: 'tool calls', countedOne: 'tool call' };
  }
  let slashRows = [];           // rendered rows for keyboard cycling
  let slashActiveIdx = -1;
  let slashRendered = null;     // key last rendered (t'/'b' + filter)
  let slashButtonMode = false;  // menu opened by the / button, not a token

  // The webview script is one giant template literal, so inner regexes must
  // never carry an escaped '/' or '\' (the re-escaped gate text would not
  // parse). Token detection is therefore pure string logic.
  const isTokCh = (ch) => typeof ch === 'string' && ch.length > 0 &&
    ((ch >= 'a' && ch <= 'z') || (ch >= 'A' && ch <= 'Z') ||
     (ch >= '0' && ch <= '9') || ch === '-' || ch === ':');
  function slashTokenAt() {
    // D49iw: a '/' inside an @ mention (@/path, @~/path) is part of that path,
    // never a command token — without this, typing @/ opened the command menu
    // and reset the @ menu.
    if (fileTokenAt() !== null) { return null; }
    const up = q.value.slice(0, q.selectionStart);
    const nxt = q.value[q.selectionStart];
    if (nxt && /[A-Za-z0-9]/.test(nxt)) { return null; } // caret mid-word
    // A valid token is a '/word' that ENDS at the caret. Walk back over the
    // token chars to the '/' and confirm it starts at a word boundary.
    let i = up.length - 1;
    while (i >= 0 && isTokCh(up[i])) { i -= 1; }
    if (i < 0 || up[i] !== '/') { return null; }
    const start = i;
    if (start > 0 && isTokCh(up[start - 1])) { return null; } // foo/bar
    return { start: start, wordEnd: up.length };
  }
  // A known command at the very start of the value ('/compact', bare or with
  // trailing text). Ids come from the host's table so this stays in sync.
  // D49ig: a command row may carry one alias (/clear for /new); the alias
  // is matched here and resolved to the row's id before anything is posted.
  function leadingCmd(raw) {
    if (raw.charAt(0) !== '/') { return null; }
    for (const c of slashCommands) {
      const names = c.alias ? [c.id, c.alias] : [c.id];
      for (const name of names) {
        const tok = '/' + name;
        if (raw.indexOf(tok) !== 0) { continue; }
        const after = raw.charAt(tok.length);
        if (after === '' || !/[A-Za-z0-9]/.test(after)) { return tok; }
      }
    }
    return null;
  }
  function renderCmdPop(filter) {
    slashPop.textContent = '';
    slashRows = [];
    slashActiveIdx = -1;
    for (const c of slashCommands) {
      if (filter && c.id.indexOf(filter) !== 0 &&
          !(c.alias && c.alias.indexOf(filter) === 0)) { continue; }
      const row = el('div', 'popover-row slash-row');
      row.setAttribute('role', 'option');
      row.dataset.id = c.id;
      row.appendChild(el('span', 'pr-name', c.label));
      row.appendChild(el('span', 'pr-meta', c.usage));
      row.appendChild(el('span', 'pr-sub', c.blurb));
      row.addEventListener('click', () => { runSlash(c.id, payloadFor(c.id)); });
      slashPop.appendChild(row);
      slashRows.push(row);
    }
    // S-F4: a skill row shows its name, its source tag and its description.
    // Picking it inserts /name and a space, and leaves the caret after it, so the
    // arguments — and the argument hint (S-B9) — are the next thing typed.
    for (const c of skillCommands) {
      if (filter && c.id.indexOf(filter) !== 0) { continue; }
      const row = el('div', 'popover-row slash-row');
      row.setAttribute('role', 'option');
      row.dataset.id = c.id;
      row.dataset.kind = 'skill';
      row.appendChild(el('span', 'pr-name', c.label));
      // S-B9: the argument hint rides after the tag, where the person reads
      // what the skill expects before choosing it.
      row.appendChild(el('span', 'pr-meta', (c.meta || '') + (c.hint ? ' · ' + c.hint : '')));
      row.appendChild(el('span', 'pr-sub', c.sub || ''));
      row.addEventListener('click', () => { pickSkill(c); });
      slashPop.appendChild(row);
      slashRows.push(row);
    }
  }
  /** Insert a skill's typed name, ready for arguments; never run it from here. */
  function pickSkill(c) {
    q.value = '/' + c.id + ' ';
    closeCmdPop();
    q.focus();
    try { q.setSelectionRange(q.value.length, q.value.length); } catch (e) { /* old engines */ }
    paintFooter();
    paintParkNote();
  }
  function cycleSlash(dir) {
    if (slashRows.length === 0) { return; }
    if (slashActiveIdx >= 0) { slashRows[slashActiveIdx].classList.remove('active'); }
    slashActiveIdx = (slashActiveIdx + dir + slashRows.length) % slashRows.length;
    slashRows[slashActiveIdx].classList.add('active');
  }
  function closeCmdPop() {
    slashRows = [];
    slashActiveIdx = -1;
    slashRendered = null;
    slashButtonMode = false;
    if (slashPop.classList.contains('open')) { closePopover(slashPop); }
  }
  // What the menu should show right now: a '/…' token under the caret (typed,
  // prefix filter) or the /-button's full list on an untouched box. Returns
  // null when no command menu is wanted (close).
  function desiredCmd() {
    const trimmed = q.value.trim();
    const hit = trimmed ? slashTokenAt() : null;
    if (hit) {
      const body = q.value.slice(hit.start, hit.wordEnd).slice(1).toLowerCase();
      const match = body === '' ||
        slashCommands.some((c) => c.id.indexOf(body) === 0 ||
                                 (c.alias && c.alias.indexOf(body) === 0)) ||
        skillCommands.some((c) => c.id.indexOf(body) === 0);
      if (match) { return { filter: body, viaToken: true }; }
    } else if (slashButtonMode) {
      return { filter: '', viaToken: false };
    }
    return null;
  }
  // Open the menu or refresh its filter. When the state is unchanged and the
  // menu is already up, do NOT re-render — re-rendering on every keyup was
  // snapping the highlight back to the first row and breaking the Arrow keys.
  function syncCmdPop() {
    const d = desiredCmd();
    if (d === null) { closeCmdPop(); return; }
    const key = (d.viaToken ? 't' : 'b') + d.filter;
    if (slashPop.classList.contains('open') && slashRendered === key) { return; }
    // One menu at a time: the command menu and the @ menu share the caret.
    resetFilePop();
    slashButtonMode = !d.viaToken;
    renderCmdPop(d.filter);
    if (slashRows.length > 0) { slashRows[0].classList.add('active'); slashActiveIdx = 0; }
    slashRendered = key;
    const w = Math.min(q.clientWidth, 560);
    slashPop.style.width = w + 'px';
    slashPop.style.maxWidth = w + 'px';
    // Re-anchor every time (open or refresh): row height changes as the
    // filter narrows, so the top edge needs recomputing against the textarea.
    openPopover(slashPop, q, { up: true, leftEdge: true });
  }
  // Run a picked command: hand it to the host now. Only a box that actually
  // holds '/command' text is cleared — a prose draft opened via the / button
  // is left intact so running a command never eats the user's message.
  //
  // D49bo: the ONE exception is Queue, which is the only command that carries
  // text. There are two ways to give it one, and both go through here because
  // the menu is open in both:
  //   - typed, '/queue <message>' — the message is what follows the token
  //   - picked from the menu with a prose draft in the box — the draft IS the
  //     message, and it is consumed
  // A bare '/queue' gives neither, so the host is asked to state the usage
  // rather than queue the literal words "/queue".
  function payloadFor(id) {
    if (id !== 'queue') { return ''; }
    const raw = q.value;
    const tok = '/' + id;
    if (raw.slice(0, tok.length) === tok) {
      const rest = raw.slice(tok.length).trim();
      if (rest.length > 0 && rest.charAt(0) !== '/') { return rest; }
    }
    const draft = raw.trim();
    return draft.length === 0 || draft.charAt(0) === '/' ? '' : draft;
  }
  /** The command row for an id or its alias (D49ig: /clear → /new). */
  function cmdFor(id) {
    for (const c of slashCommands) {
      if (c.id === id || (c.alias && c.alias === id)) { return c; }
    }
    return null;
  }
  function runSlash(id, text) {
    const cmd = cmdFor(id);
    if (!cmd) { return; }
    closeCmdPop();
    const payload = typeof text === 'string' ? text : '';
    if (payload !== '' && cmd.id === 'queue') { q.value = ''; }
    else if (q.value.trim() && q.value.charAt(0) === '/') { q.value = ''; }
    // An emptied box changes what the footer can do: the primary greys while
    // idle, and Pause comes back while a run works.
    paintFooter();
    paintParkNote();
    q.focus();
    vsapi.postMessage({ type: 'slash-run', id: cmd.id, text: payload });
  }

  // --- D49ie: @ file completion in the composer ---------------------------
  // Typing @ at a word start offers the open editor tabs first, then the
  // project's files from the host's workspace walker (the one the CLI's @
  // completion uses). Picking a row puts "@path " into the box as plain text
  // — no attachment chip; the message stays the person's words. A directory
  // row ("@src/") keeps the menu open one level further in.
  const filePop = document.createElement('div');
  filePop.className = 'popover';
  filePop.dataset.trigger = 'q';
  filePop.setAttribute('role', 'listbox');
  const FILE_MENU_LIMIT = 50;
  let fileData = null;        // { tabs: [...], files: [...] } from the host
  let fileAsked = false;
  let fileRows = [];
  let fileShown = [];         // the choices the rows stand for
  let fileActiveIdx = -1;
  let fileRendered = null;    // query last rendered
  // D49im: the token Escape dismissed. The keyup after the keydown asks for
  // the menu again with the same text; this keeps it closed until new typing.
  let fileEscapedKey = null;
  // D49iw: absolute @ paths ( /… or ~/… ) while "Read files outside the
  // project" is ON. The host lists ONE folder per request; answers are kept per
  // directory prefix + typed fragment until the menu closes.
  let absData = {};
  let absAsked = {};
  const isAbsQuery = (s) => s.indexOf('/') === 0 || s.indexOf('~/') === 0;
  const absKey = (dir, fragment) => JSON.stringify([dir, fragment]);
  const isGap = (ch) => ch === ' ' || ch === '\\t' || ch === '\\n' || ch === '\\r';
  function fileTokenAt() {
    const caret = q.selectionStart;
    if (q.selectionStart !== q.selectionEnd) { return null; }
    const nxt = q.value.charAt(caret);
    if (nxt !== '' && !isGap(nxt)) { return null; } // caret mid-token
    const lineStart = q.value.lastIndexOf('\\n', caret - 1) + 1;
    const line = q.value.slice(lineStart, caret);
    const at = line.lastIndexOf('@');
    if (at < 0) { return null; }
    if (at > 0 && !isGap(line.charAt(at - 1))) { return null; } // an email
    const query = line.slice(at + 1);
    if (query.indexOf(' ') >= 0 || query.indexOf('\\t') >= 0) { return null; }
    return { start: lineStart + at, end: caret, query: query };
  }
  // Tabs first (matching anywhere in the path), then the immediate entries
  // under the query's directory, dirs before files in name order — the same
  // rule the CLI's @ menu applies.
  // D49iw: choices for an absolute query — open tabs matching anywhere (also
  // outside the workspace), then the host's listing of the typed folder
  // (folders, then files), capped at the menu limit.
  function absChoicesFor(query) {
    const out = [];
    const ql = query.toLowerCase();
    const tabSet = {};
    for (const t of (fileData && fileData.tabs) || []) {
      tabSet[t] = true;
      if (t.toLowerCase().indexOf(ql) >= 0) { out.push({ path: t, kind: 'tab' }); }
    }
    const cut = query.lastIndexOf('/');
    const dir = query.slice(0, cut + 1);
    const list = absData[absKey(dir, query.slice(cut + 1))] || [];
    for (const e of list) {
      if (out.length >= FILE_MENU_LIMIT) { break; }
      if (tabSet[e.path]) { continue; }
      out.push({ path: e.path, kind: e.kind === 'dir' ? 'dir' : 'file' });
    }
    return out;
  }
  function fileChoicesFor(query) {
    if (isAbsQuery(query) && fileData !== null && fileData.outsideRead === true) {
      return absChoicesFor(query);
    }
    const out = [];
    if (fileData === null) { return out; }
    const ql = query.toLowerCase();
    const tabSet = {};
    for (const t of fileData.tabs || []) {
      tabSet[t] = true;
      if (ql === '' || t.toLowerCase().indexOf(ql) >= 0) {
        out.push({ path: t, kind: 'tab' });
      }
    }
    const slash = query.lastIndexOf('/');
    const dir = slash < 0 ? '' : query.slice(0, slash + 1);
    const fragment = (slash < 0 ? query : query.slice(slash + 1)).toLowerCase();
    const dirs = [];
    const dirSeen = {};
    const files = [];
    for (const file of fileData.files || []) {
      if (file.indexOf(dir) !== 0) { continue; }
      const rest = file.slice(dir.length);
      if (rest.length === 0) { continue; }
      const cut = rest.indexOf('/');
      if (cut < 0) {
        if (rest.toLowerCase().indexOf(fragment) === 0 && !tabSet[file]) {
          files.push({ path: file, kind: 'file' });
        }
      } else {
        const name = rest.slice(0, cut);
        if (name.toLowerCase().indexOf(fragment) === 0) {
          const p = dir + name;
          if (!dirSeen[p] && !tabSet[p]) {
            dirSeen[p] = true;
            dirs.push({ path: p, kind: 'dir' });
          }
        }
      }
    }
    const byPath = (a, b) => (a.path < b.path ? -1 : a.path > b.path ? 1 : 0);
    dirs.sort(byPath);
    files.sort(byPath);
    const room = FILE_MENU_LIMIT - out.length;
    if (room > 0) {
      for (const c of dirs.concat(files).slice(0, room)) { out.push(c); }
    }
    return out;
  }
  function renderFilePop(tok) {
    fileShown = fileChoicesFor(tok.query);
    filePop.textContent = '';
    fileRows = [];
    fileActiveIdx = -1;
    // D49il: the rows live in a scrolling list (the model picker's shape), so
    // a long match list is cut at the popover's height and scrolls instead of
    // squeezing every row into the frame.
    const list = el('div', 'popover-list');
    filePop.appendChild(list);
    for (let i = 0; i < fileShown.length; i += 1) {
      const c = fileShown[i];
      const row = el('div', 'popover-row slash-row');
      row.setAttribute('role', 'option');
      row.dataset.idx = String(i);
      row.dataset.kind = c.kind;
      row.appendChild(el('span', 'pr-name', c.kind === 'dir' ? c.path + '/' : c.path));
      if (c.kind === 'tab') { row.appendChild(el('span', 'pr-meta', 'open tab')); }
      row.addEventListener('click', () => { insertFileChoice(c); });
      list.appendChild(row);
      fileRows.push(row);
    }
    if (fileRows.length === 0) {
      if (filePop.classList.contains('open')) { closePopover(filePop); }
      return;
    }
    fileRows[0].classList.add('active');
    fileActiveIdx = 0;
    const w = Math.min(q.clientWidth, 560);
    filePop.style.width = w + 'px';
    filePop.style.maxWidth = w + 'px';
    openPopover(filePop, q, { up: true, leftEdge: true });
  }
  function closeFilePop() {
    fileRows = [];
    fileShown = [];
    fileActiveIdx = -1;
    fileRendered = null;
    if (filePop.classList.contains('open')) { closePopover(filePop); }
  }
  function resetFilePop() {
    closeFilePop();
    fileData = null;
    fileAsked = false;
    absData = {};
    absAsked = {};
  }
  function cycleFile(dir) {
    if (fileRows.length === 0) { return; }
    if (fileActiveIdx >= 0) { fileRows[fileActiveIdx].classList.remove('active'); }
    fileActiveIdx = (fileActiveIdx + dir + fileRows.length) % fileRows.length;
    fileRows[fileActiveIdx].classList.add('active');
    // D49il: the highlight follows the arrow keys inside the scrolling list.
    if (fileRows[fileActiveIdx].scrollIntoView) {
      fileRows[fileActiveIdx].scrollIntoView({ block: 'nearest' });
    }
  }
  function insertFileChoice(c) {
    const tok = fileTokenAt();
    if (tok === null) { return; }
    const text = c.kind === 'dir' ? '@' + c.path + '/' : '@' + c.path + ' ';
    q.value = q.value.slice(0, tok.start) + text + q.value.slice(tok.end);
    const pos = tok.start + text.length;
    q.focus();
    try { q.setSelectionRange(pos, pos); } catch (e) { /* old engines */ }
    paintFooter();
    paintParkNote();
    fitComposer();
    if (c.kind === 'dir') { fileRendered = null; syncFilePop(); }
    else { resetFilePop(); }
  }
  // Open or refresh the @ menu for the token at the caret. The list outlives
  // a refresh within one open menu; closing the menu drops it, so the next @
  // asks the host again and a file the last run created is listed.
  function syncFilePop() {
    const tok = fileTokenAt();
    if (tok === null) { fileEscapedKey = null; resetFilePop(); return; }
    if (slashPop.classList.contains('open')) { return; }
    const tokKey = tok.start + ':' + tok.query;
    if (fileEscapedKey !== null) {
      if (fileEscapedKey === tokKey) { return; }
      fileEscapedKey = null;
    }
    if (fileData === null) {
      if (!fileAsked) { fileAsked = true; vsapi.postMessage({ type: 'file-list' }); }
      return;
    }
    // D49iw: an absolute path asks the host for that ONE folder as the user
    // types. Until the answer is back, no rows are shown, so Enter cannot pick
    // a row from an earlier folder.
    if (isAbsQuery(tok.query) && fileData.outsideRead === true) {
      const cut = tok.query.lastIndexOf('/');
      const dir = tok.query.slice(0, cut + 1);
      const fragment = tok.query.slice(cut + 1);
      const key = absKey(dir, fragment);
      if (!(key in absData)) {
        if (!absAsked[key]) {
          absAsked[key] = true;
          fileRendered = null;
          fileShown = [];
          fileRows = [];
          fileActiveIdx = -1;
          if (filePop.classList.contains('open')) { closePopover(filePop); }
          vsapi.postMessage({ type: 'path-list', dir: dir, fragment: fragment });
        }
        return;
      }
    }
    if (filePop.classList.contains('open') && fileRendered === tok.query) { return; }
    fileRendered = tok.query;
    renderFilePop(tok);
  }
  function fmtBytes(n) {
    if (n < 1024) return n + ' B';
    if (n < 1024 * 1024) return Math.round(n / 1024) + ' KB';
    return (n / (1024 * 1024)).toFixed(1) + ' MB';
  }
  // Attachment chips (UI mirror only - the host stays authoritative).
  //
  // D49o: an image chip is a GLYPH plus its size, not a thumbnail. A thumbnail
  // would mean posting the file as a data: URI to render a 16px box, plus
  // img-src in the CSP; the name and the size are what the user actually
  // checks before sending, and the hover preview is where the picture lives.
  function addChip(a) {
    const path = String(a.path || '');
    const chip = el('div', 'attach-chip');
    // Attachments (2026-11-30): a send carries these to the bubble's marker.
    chip.dataset.path = path;
    chip.dataset.kind = a.pdf ? 'pdf' : (a.image ? 'image' : 'text');
    chip.dataset.name = String(a.name || path);
    // Limits (2026-11-30): every chip shows its size — the running total under
    // the composer is the sum of these — so a text or PDF chip carries it too.
    const size = Number(a.size);
    if (Number.isFinite(size) && size >= 0 && a.size !== undefined && a.size !== null) {
      chip.dataset.size = String(size);
    }
    if (a.image) {
      const glyph = el('span', 'ac-img', '▣');
      glyph.title = 'image';
      chip.appendChild(glyph);
    } else if (a.pdf) {
      const glyph = el('span', 'ac-img', '▤');
      glyph.title = 'PDF';
      chip.appendChild(glyph);
    }
    // D49cd: a file picked from outside the workspace is shown by its base
    // name — the full path is stored, but it is not the chip's label.
    const shown = String(a.name || path);
    const name = el('span', 'ac-name',
      chip.dataset.size ? shown + '  ' + fmtLimit(size) : shown);
    const x = document.createElement('button');
    x.className = 'ac-x';
    x.type = 'button';
    x.setAttribute('aria-label', 'Remove ' + path);
    x.textContent = '×';
    x.addEventListener('click', () => {
      if (chip.parentNode) { chip.parentNode.removeChild(chip); }
      if (!attachRow.hasChildNodes()) { attachRow.hidden = true; }
      paintAttachLimits();
      vsapi.postMessage({ type: 'attach-remove', path: path });
    });
    chip.appendChild(name);
    chip.appendChild(x);
    attachRow.appendChild(chip);
    attachRow.hidden = false;
    paintAttachLimits();
  }
  function clearChips() {
    attachRow.textContent = '';
    attachRow.hidden = true;
    paintAttachLimits();
  }

  // --- Limits (2026-11-30): the numbers come from the host, which takes them
  // from core, so the page and the CLI cannot disagree about a limit.
  let attachLimits = null;
  function fmtLimit(n) { return fmtBytes(n).replace('.0 ', ' '); }
  // The running total names the number only; the control's label carries the
  // unit ("4.2 of 10 MB"), which is the founder's own phrasing. Below one
  // megabyte it uses the chip's own formatter — "132 B", "240 KB" — because a
  // total that reads "0 KB" while something is attached is the crude picture
  // this row was rebuilt to avoid.
  function fmtUsed(n) {
    if (n >= 1024 * 1024) { return (n / (1024 * 1024)).toFixed(1); }
    return fmtLimit(n);
  }
  // Near the cap the row speaks about what is LEFT, which is the only number a
  // person can act on. One decimal for MB; the same formatter under one.
  function fmtLeft(n) {
    if (n >= 1024 * 1024) { return (n / (1024 * 1024)).toFixed(1) + ' MB'; }
    return fmtLimit(Math.max(0, n));
  }
  // The rules, in words, built from the host's numbers — the four-clause legend
  // that used to sit in the row was read as a spec sheet. One line, no list.
  function attachRulesText() {
    if (attachLimits === null) { return ''; }
    const parts = [
      'Images up to ' + fmtLimit(attachLimits.image),
      'Text files up to ' + fmtLimit(attachLimits.text),
    ];
    if (typeof attachLimits.pdf === 'number' && attachLimits.pdf > 0) {
      parts.push('PDFs up to ' + fmtLimit(attachLimits.pdf));
    }
    parts.push('The message holds ' + fmtLimit(attachLimits.message) + ' in total');
    return parts.join(' · ') + '.';
  }
  function paintAttachLimits() {
    const row = document.getElementById('attachLimits');
    if (row === null) { return; }
    const chips = attachRow.children;
    const tot = document.getElementById('alTotal');
    if (attachLimits === null || chips.length === 0) {
      row.hidden = true;
      if (tot !== null) { tot.hidden = true; }
      if (typeof rulesHide === 'function') { rulesHide(); }
      return;
    }
    row.hidden = false;
    if (tot === null) { return; }
    let used = 0;
    for (const c of Array.from(chips)) {
      used += Number(c.dataset.size || 0) || 0;
    }
    const limit = attachLimits.message;
    // 2026-12-01: a full message says so in words — "0 B left this message"
    // was the last crude string the field run caught. Every nonzero remainder
    // keeps the numeric sentence.
    tot.textContent = used >= limit
      ? 'This message is full.'
      : used >= limit * 0.8
        ? fmtLeft(limit - used) + ' left this message'
        : fmtUsed(used) + ' of ' + fmtLimit(limit);
    tot.setAttribute('aria-label', tot.textContent + '. Open for the limits.');
    tot.hidden = false;
    if (typeof rulesPlace === 'function') { rulesPlace(); }
  }
  function applyLimits(l) {
    if (!l || typeof l !== 'object') { return; }
    attachLimits = l;
    paintAttachLimits();
  }

  // The rules popover: hover or focus opens it; Escape, leaving, or blur closes
  // it. Same visual language as an attachment preview.
  const attachRules = document.createElement('div');
  attachRules.className = 'attach-rules';
  attachRules.setAttribute('role', 'tooltip');
  document.body.appendChild(attachRules);
  function rulesShow() {
    if (attachLimits === null) { return; }
    attachRules.textContent = attachRulesText();
    attachRules.classList.add('open');
    rulesPlace();
  }
  function rulesHide() {
    attachRules.classList.remove('open');
  }
  function rulesPlace() {
    const tot = document.getElementById('alTotal');
    if (tot === null || !attachRules.classList.contains('open')) { return; }
    const r = tot.getBoundingClientRect();
    const w = attachRules.offsetWidth || 300;
    const h = attachRules.offsetHeight || 40;
    const left = Math.max(8, Math.min(r.left, window.innerWidth - w - 8));
    // Above the control: it sits at the bottom edge of the window.
    const top = Math.max(8, r.top - h - 6);
    attachRules.style.left = left + 'px';
    attachRules.style.top = top + 'px';
  }
  {
    const tot = document.getElementById('alTotal');
    if (tot !== null) {
      tot.addEventListener('mouseenter', rulesShow);
      tot.addEventListener('mouseleave', rulesHide);
      tot.addEventListener('focus', rulesShow);
      tot.addEventListener('blur', rulesHide);
      tot.addEventListener('keydown', (e) => {
        if (e.key !== 'Escape') { return; }
        e.preventDefault();
        rulesHide();
        tot.blur();
      });
    }
  }

  // --- Attachments (2026-11-30): the bubble's marker and its hover preview ---
  //
  // A message that carried files keeps one quiet marker under its text, on
  // send and after a restore — the answer to "did I send that screenshot?",
  // which a rebuilt conversation used to lose. The page holds no text body and
  // no image bytes: hovering asks the host, which answers with the stored
  // body's first lines, a served thumbnail URI, or the reason a file is gone.
  const attachPreview = document.createElement('div');
  attachPreview.className = 'attach-preview';
  attachPreview.setAttribute('role', 'tooltip');
  document.body.appendChild(attachPreview);
  let apMarker = null;        // the marker the popover is showing for
  let apHideTimer = null;
  const attInfo = new Map();  // path -> the host's answer
  const attAsked = new Set(); // paths already asked about

  function countLabel(att) {
    const n = att.length;
    const images = att.filter((a) => a.kind === 'image').length;
    if (images === n) { return n + (n === 1 ? ' image' : ' images'); }
    return n + (n === 1 ? ' file' : ' files');
  }

  function addAttachMarker(row, att) {
    if (!Array.isArray(att) || att.length === 0) { return; }
    row.classList.add('has-attach');
    const marker = el('div', 'msg-attach');
    marker.dataset.count = String(att.length);
    marker.tabIndex = 0;
    marker.setAttribute('role', 'button');
    marker.setAttribute('aria-label',
      att.length + ' attachment' + (att.length === 1 ? '' : 's'));
    const ico = document.createElement('span');
    ico.setAttribute('aria-hidden', 'true');
    // One drawn paperclip, 11px — an icon, not a banner.
    ico.innerHTML = '<svg viewBox="0 0 16 16"><path d="M10.6 4.4 5.8 9.2a1.6 1.6 0 0 0 2.3 2.3l4.8-4.8a3 3 0 0 0-4.2-4.2L3.4 7.7a4.4 4.4 0 0 0 6.2 6.2l4.1-4.1" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linecap="round"/></svg>';
    marker.appendChild(ico);
    marker.appendChild(document.createTextNode(countLabel(att)));
    marker.__att = att;
    row.appendChild(marker);
  }

  function apPlace() {
    if (apMarker === null) { return; }
    const r = apMarker.getBoundingClientRect();
    const w = attachPreview.offsetWidth || 260;
    const h = attachPreview.offsetHeight || 80;
    let left = Math.min(r.left, window.innerWidth - w - 8);
    left = Math.max(8, left);
    let top = r.bottom + 6;
    if (top + h > window.innerHeight - 8) { top = Math.max(8, r.top - h - 6); }
    attachPreview.style.left = left + 'px';
    attachPreview.style.top = top + 'px';
  }

  // One item per attachment. Fields come from the host when its answer has
  // arrived; before that the item still names the file and holds the space, so
  // the preview appears immediately and fills in.
  function apBuild() {
    const att = apMarker !== null && Array.isArray(apMarker.__att) ? apMarker.__att : [];
    attachPreview.textContent = '';
    for (const a of att) {
      const info = attInfo.get(a.path) || {};
      const name = String(info.name || a.name || a.path);
      const item = el('div', 'ap-item');
      item.dataset.path = a.path;
      item.tabIndex = 0;
      item.setAttribute('role', 'button');
      item.title = 'Open ' + name;
      if (info.kind === 'image' && typeof info.thumb === 'string' && info.thumb.length > 0) {
        const img = document.createElement('img');
        img.className = 'ap-img';
        img.alt = name;
        img.src = info.thumb;
        item.appendChild(img);
      }
      const body = el('div', 'ap-body');
      body.appendChild(el('div', 'ap-name', name));
      body.appendChild(el('div', 'ap-size',
        typeof info.size === 'number'
          ? fmtBytes(info.size) + (typeof info.label === 'string' && info.label
              ? ' · ' + info.label : '')
          : (typeof info.label === 'string' ? info.label : '')));
      if (info.kind === 'text' && typeof info.lines === 'string') {
        body.appendChild(el('div', 'ap-text', info.lines));
      }
      if (typeof info.missing === 'string' && info.missing.length > 0) {
        body.appendChild(el('div', 'ap-missing', info.missing));
      }
      item.appendChild(body);
      item.addEventListener('click', () => {
        vsapi.postMessage({ type: 'open-path', path: a.path });
        apHide();
      });
      attachPreview.appendChild(item);
    }
    apPlace();
  }

  function apShow(marker) {
    if (apHideTimer !== null) { clearTimeout(apHideTimer); apHideTimer = null; }
    if (apMarker === marker && attachPreview.classList.contains('open')) { return; }
    apMarker = marker;
    attachPreview.classList.add('open');
    apBuild();
    const ask = [];
    for (const a of marker.__att) {
      if (!attAsked.has(a.path)) { attAsked.add(a.path); ask.push(a.path); }
    }
    if (ask.length > 0) { vsapi.postMessage({ type: 'attach-info', paths: ask }); }
  }

  function apHide() {
    apMarker = null;
    attachPreview.classList.remove('open');
  }

  function apLater() {
    if (apHideTimer !== null) { clearTimeout(apHideTimer); }
    apHideTimer = setTimeout(apHide, 180);
  }

  function fillAttachInfo(entries) {
    if (!Array.isArray(entries)) { return; }
    for (const e of entries) {
      if (e && typeof e.path === 'string') { attInfo.set(e.path, e); }
    }
    if (apMarker !== null) { apBuild(); }
  }

  // Hovering the marker opens it; moving into the popover keeps it open. The
  // field driver dispatches "mouseover", which bubbles — hence a document
  // listener rather than one per marker.
  document.addEventListener('mouseover', (ev) => {
    const t = ev.target;
    if (!t || !t.closest) { return; }
    const marker = t.closest('.msg-attach');
    if (marker !== null) { apShow(marker); return; }
    if (t.closest('.attach-preview') !== null && apHideTimer !== null) {
      clearTimeout(apHideTimer);
      apHideTimer = null;
    }
  });
  document.addEventListener('mouseout', (ev) => {
    const t = ev.target;
    if (!t || !t.closest) { return; }
    const to = ev.relatedTarget;
    const into = to && to.closest
      ? (to.closest('.attach-preview') || to.closest('.msg-attach'))
      : null;
    if (t.closest('.msg-attach') !== null) {
      if (into === null) { apLater(); }
      return;
    }
    if (t.closest('.attach-preview') !== null && into === null) { apLater(); }
  });
  document.addEventListener('focusin', (ev) => {
    const t = ev.target;
    const marker = t && t.closest ? t.closest('.msg-attach') : null;
    if (marker !== null) { apShow(marker); }
  });
  document.addEventListener('focusout', (ev) => {
    const t = ev.target;
    if (t && t.closest && t.closest('.msg-attach') !== null) { apLater(); }
  });
  // D49bo: the queued follow-ups. Unlike the attachment chips these are NOT
  // removed locally — removal is by INDEX, and the host is authoritative, so a
  // local edit that disagreed with it would take the wrong message out. The
  // host answers within the same tick, so the row never visibly lags.
  const queueRow = document.getElementById('queueRow');
  function renderQueue(items, held) {
    queueRow.textContent = '';
    const list = Array.isArray(items) ? items : [];
    if (list.length === 0) { queueRow.hidden = true; return; }
    queueRow.hidden = false;
    for (let i = 0; i < list.length; i += 1) {
      const text = String(list[i] || '');
      const chip = el('div', 'attach-chip');
      chip.title = text;
      chip.appendChild(el('span', 'ac-name', (i + 1) + '. ' + text));
      const x = document.createElement('button');
      x.className = 'ac-x';
      x.type = 'button';
      x.setAttribute('aria-label', 'Remove queued message ' + (i + 1));
      x.textContent = '×';
      x.addEventListener('click', () => {
        vsapi.postMessage({ type: 'queue-remove', index: i });
      });
      chip.appendChild(x);
      queueRow.appendChild(chip);
    }
    // Only ever shown while the queue is HELD. A run that stopped for a reason
    // that must not be quietly undone leaves the queue waiting for this click.
    if (held) {
      const start = document.createElement('button');
      start.className = 'queue-start';
      start.type = 'button';
      start.textContent = 'Start';
      start.title = 'Send the first queued message now';
      start.addEventListener('click', () => {
        vsapi.postMessage({ type: 'queue-start' });
      });
      queueRow.appendChild(start);
    }
  }
  // q: live command menu + empty-wipe cleanup. A send clears chips locally
  // only; attach-clear is posted solely here (no-send wipe), so attachments
  // that rode in on an ask are never double-cleared.
  q.addEventListener('input', () => {
    slashButtonMode = false;
    if (!q.value.trim()) {
      clearChips();
      vsapi.postMessage({ type: 'attach-clear' });
    }
    paintParkNote(); // the park's sentence hides as soon as the box has text
    paintFooter();   // and the primary/Pause pair follows an empty or full box
    syncCmdPop();
    syncFilePop();
  });
  q.addEventListener('keyup', () => { syncCmdPop(); syncFilePop(); });
  q.addEventListener('click', () => { syncCmdPop(); syncFilePop(); });
  // The / button opens the full menu. stopPropagation on mousedown keeps the
  // global click-outside handler from pre-closing it before this click runs.
  cmdsBtn.addEventListener('mousedown', (e) => e.stopPropagation());
  cmdsBtn.addEventListener('click', () => {
    if (slashPop.classList.contains('open')) { closeCmdPop(); return; }
    slashButtonMode = true;
    syncCmdPop();
    q.focus();
  });
  clipBtn.addEventListener('click', () => {
    if (busy) { return; }
    vsapi.postMessage({ type: 'attach' });
  });

  // --- D49dj: paste and drag-and-drop -------------------------------------
  // What the platform gives us decides the route. Electron-style files carry a
  // path property; a sandboxed webview (VS Code) usually gives only BYTES for
  // an image, and no path at all for anything else. All three outcomes are
  // handled, and the last one is told what to do instead of failing silently.
  function filePathOf(f) {
    return typeof f.path === 'string' && f.path.length > 0 ? f.path : '';
  }

  function postBytes(f) {
    const reader = new FileReader();
    reader.onload = () => {
      const s = String(reader.result || '');
      const at = s.indexOf(',');
      vsapi.postMessage({
        type: 'attach-bytes',
        name: String(f.name || 'pasted-image'),
        mime: String(f.type || ''),
        data: at >= 0 ? s.slice(at + 1) : s,
      });
    };
    reader.readAsDataURL(f);
  }

  function attachFromFiles(files) {
    const paths = [];
    const blobs = [];
    let missed = 0;
    for (const f of files) {
      const p = filePathOf(f);
      if (p) { paths.push(p); continue; }
      if (String(f.type || '').indexOf('image/') === 0) { blobs.push(f); continue; }
      missed += 1;
    }
    if (paths.length > 0) { vsapi.postMessage({ type: 'attach-paths', paths }); }
    for (const f of blobs) { postBytes(f); }
    if (missed > 0) {
      addMsg('sys', 'Plato',
        'Plato cannot read this file from a paste on this platform. Save it, then attach it with the paperclip.');
    }
  }

  function pathsFromUriList(text) {
    const out = [];
    const lines = String(text || '').split('\\n');
    for (let i = 0; i < lines.length; i += 1) {
      const line = lines[i].replace(/\\r$/, '').trim();
      if (!line || line.charAt(0) === '#') { continue; }
      try {
        const u = new URL(line);
        if (u.protocol !== 'file:') { continue; }
        let p = decodeURIComponent(u.pathname);
        // file:///C:/x arrives with a leading slash on Windows.
        const c1 = p.charAt(1);
        if (p.charAt(0) === '/' && p.charAt(2) === ':' && /[A-Za-z]/.test(c1)) {
          p = p.slice(1);
        }
        out.push(p);
      } catch { /* not a URI */ }
    }
    return out;
  }

  function carriesFiles(dt) {
    if (!dt || !dt.types) { return false; }
    const types = Array.from(dt.types);
    return types.indexOf('Files') >= 0 || types.indexOf('text/uri-list') >= 0;
  }

  // Text pastes are NOT intercepted: no files means the browser's own paste
  // runs, in the middle of a draft exactly as before.
  q.addEventListener('paste', (ev) => {
    const dt = ev.clipboardData;
    if (!dt || !dt.files || dt.files.length === 0) { return; }
    ev.preventDefault();
    attachFromFiles(Array.from(dt.files));
  });

  document.addEventListener('dragover', (ev) => {
    if (!carriesFiles(ev.dataTransfer)) { return; }
    ev.preventDefault();
    ev.dataTransfer.dropEffect = 'copy';
  });
  document.addEventListener('drop', (ev) => {
    if (!carriesFiles(ev.dataTransfer)) { return; }
    ev.preventDefault();
    const dt = ev.dataTransfer;
    const paths = pathsFromUriList(dt.getData ? dt.getData('text/uri-list') : '');
    if (paths.length > 0) {
      vsapi.postMessage({ type: 'attach-paths', paths });
      return;
    }
    if (dt.files && dt.files.length > 0) { attachFromFiles(Array.from(dt.files)); }
  });

  q.addEventListener('keydown', (e) => {
    if (filePop.classList.contains('open')) {
      // While the @ menu is up, the arrows move the highlight and Enter/Tab
      // inserts the highlighted path; nothing reaches ask().
      if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
        e.preventDefault();
        cycleFile(e.key === 'ArrowDown' ? 1 : -1);
        return;
      }
      if (e.key === 'Enter' || e.key === 'Tab') {
        e.preventDefault();
        const active = filePop.querySelector('.popover-row.active');
        const c = active ? fileShown[Number(active.dataset.idx)] : null;
        if (c) { insertFileChoice(c); }
        return;
      }
      if (e.key === 'Escape') {
        // D49im: remember the dismissed token; the global handler closes the
        // menu, and the keyup that follows must not reopen it.
        const tok = fileTokenAt();
        if (tok !== null) { fileEscapedKey = tok.start + ':' + tok.query; }
        return;
      }
    }
    if (slashPop.classList.contains('open')) {
      // While the command menu is up, the arrows move the highlight and
      // Enter/Tab runs the highlighted command; nothing reaches ask().
      if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
        e.preventDefault();
        cycleSlash(e.key === 'ArrowDown' ? 1 : -1);
        return;
      }
      if (e.key === 'Enter' || e.key === 'Tab') {
        e.preventDefault();
        const active = slashPop.querySelector('.popover-row.active');
        if (active && active.dataset.id) {
          if (active.dataset.kind === 'skill') {
            const skill = skillCommands.find((c) => c.id === active.dataset.id);
            if (skill) { pickSkill(skill); }
          } else {
            runSlash(active.dataset.id, payloadFor(active.dataset.id));
          }
        }
        return;
      }
      if (e.key === 'Escape') { return; } // global handler closes + refocuses
    }
    if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); ask(); }
  });

  function ask() {
    if (!hasConnections) {
      // D43: nothing to send to yet — route to provider onboarding.
      requestSettings();
      return;
    }
    const raw = q.value;
    if (!raw.trim()) { return; }
    // D49bm (desktop): /continue is the terminal's resume key, not a GUI
    // command. The Resume button is the only way forward, so answer locally
    // and never send the word to the model — not as a task, and not as
    // guidance into a parked run.
    if (raw.trim() === '/continue') {
      addMsg('sys', 'Plato', 'Press Resume to continue the run.');
      q.value = '';
      paintFooter();
      paintParkNote();
      return;
    }
    // D44c: a message that starts with a known command runs it NOW (idle or
    // mid-run) instead of sending text — commands are real host actions.
    const lead = leadingCmd(raw);
    // D49bo: the SAME payload rule as the menu, because a typed '/queue msg'
    // opens the menu and Enter runs the highlighted row either way.
    if (lead) { runSlash(lead.slice(1), payloadFor(lead.slice(1))); return; }
    if (busy) { sendGuidance(); return; }
    // 2026-12-07: the quotes travel as their own field, so the transcript can
    // draw them apart from the person's words. The host composes the model's
    // plain block; the text field is the person's own words only.
    const text = raw.trim();
    const quotes = quoteData();
    // 2026-12-09: keep what this send is about to clear. A refusal arrives
    // before any run starts and restores exactly this.
    refusedSnapshot = {
      text: text,
      chips: Array.from(attachRow.children),
      quotes: Array.from(quoteRow.children),
      pendingQuotes: pendingQuotes.slice(),
    };
    // Attachments (2026-11-30): the chips on screen are the message's marker.
    // The host is authoritative for what was read; this is only the label.
    const carried = [];
    for (const chip of Array.from(attachRow.children)) {
      carried.push({
        kind: chip.dataset.kind || 'text',
        path: chip.dataset.path || '',
        name: chip.dataset.name || '',
      });
    }
    addMsg('you', 'You', text, false, Date.now(), carried, quotes);
    clearChips();           // local only - the host consumes on ask
    q.value = '';
    fitComposer();
    busy = true;
    runT0 = Date.now();
    refreshChip();
    setRunUi(true);
    setStatus('Plato is thinking');
    clearQuoteChips();
    vsapi.postMessage({ type: 'ask', text: text, quotes: quotes });
  }

  // Tool calls fold into ONE quiet line ("8 calls, 5 files read, 1 command
  // run") that opens into the calls themselves. Only completed calls (phase
  // 'done') are counted, so the line always matches the done card's count.
  // Consecutive flushes update the same chain; any other message ends it.
  let toolBuffer = [];
  let toolFlushTimer = null;
  /** The chain on screen: its line, the calls behind it, and its detail block. */
  let chain = null;
  let chainCounts = new Map();
  // D49je: the Working notes block the next consecutive work row joins.
  let openWorkBlock = null;

  /** 400ms, 1.2s, 2m 05s: a duration a person reads without converting it. */
  function spent(ms) {
    if (!(ms > 0)) return '';
    if (ms < 1000) return Math.round(ms) + 'ms';
    if (ms < 60000) return (ms / 1000).toFixed(1) + 's';
    return Math.floor(ms / 60000) + 'm '
      + String(Math.round((ms % 60000) / 1000)).padStart(2, '0') + 's';
  }

  /**
   * How the chain's line reads at rest.
   *
   * D49ba's wording is kept, one level down: "12 files read", never
   * "read_file x 12", and a tally of one reads in the singular.
   *
   * The time is the SUM of the calls, not the span from first to last: it
   * answers "how long the tools took", which the line can answer truthfully.
   * It is shown only when EVERY call in the chain was timed. A sum of some of
   * them would understate the run, and a transcript written before timing
   * existed must show no figure at all.
   */
  function chainText(counts, calls) {
    const parts = Array.from(counts.entries()).map((p) => {
      const w = wordsFor(String(p[0]));
      return p[1] + ' ' + (p[1] === 1 ? w.countedOne : w.counted);
    });
    const total = Array.from(counts.values()).reduce((a, b) => a + b, 0);
    // A chain where every request was declined shows no tally at all. "0
    // calls" would be a number about nothing.
    if (total === 0) return 'no calls ran';
    // Only the calls that RAN are timed; a declined request has no duration
    // and must not stop the others from reporting theirs.
    const ran = calls.filter((c) => c.phase === 'done');
    const timed = ran.filter((c) => typeof c.ms === 'number');
    const took = ran.length > 0 && timed.length === ran.length
      ? spent(timed.reduce((a, c) => a + c.ms, 0)) : '';
    const sep = ' · ';
    return total + (total === 1 ? ' call' : ' calls')
      + sep + parts.join(sep) + (took ? sep + took : '');
  }

  /** One call inside the open chain: how it ended, what it touched, how long. */
  function toolRowOf(call) {
    const row = document.createElement('div');
    row.className = 'tool-row';
    const ended = call.phase === 'done'
      ? (call.ok === false ? '✕' : '✓')
      : call.phase === 'denied' ? '⊘' : '⊖';
    if (call.phase !== 'done' || call.ok === false) row.classList.add('bad');
    const glyph = document.createElement('span');
    glyph.className = 'g';
    glyph.textContent = ended;
    const words = document.createElement('span');
    words.className = 'w';
    // The tally above says "5 files read", so its rows say "file read". The
    // tool's own name is never the thing the person reads.
    words.textContent = wordsFor(call.tool).countedOne;
    const what = document.createElement('span');
    what.className = 'd';
    what.textContent = call.digest || '';
    row.appendChild(glyph);
    row.appendChild(words);
    row.appendChild(what);
    const why = call.phase === 'denied' ? 'not permitted in this mode'
      : call.phase === 'declined' ? 'you declined'
        : call.ok === false ? 'failed' : '';
    const tail = why || (typeof call.ms === 'number' ? spent(call.ms) : '');
    if (tail) {
      const time = document.createElement('span');
      time.className = 't';
      time.textContent = tail;
      row.appendChild(time);
    }
    // 2026-12-18: why no card appeared for a call covered by a session
    // approval. It sits on the call's own row, behind a "?", not repeated as
    // a noticed line under every call; the summary button is untouched.
    if (call.approvalNote) {
      const note = iHelp(String(call.approvalNote));
      note.setAttribute('aria-label', 'Why Plato did not ask');
      note.addEventListener('click', (ev) => ev.stopPropagation());
      row.appendChild(note);
    }
    return row;
  }

  function drawChain() {
    if (chain === null) return;
    chain.detail.textContent = '';
    for (const call of chain.calls) chain.detail.appendChild(toolRowOf(call));
  }

  function flushToolBuffer() {
    if (toolBuffer.length === 0) return;
    const merging = chain !== null && chain.wrap === log.lastElementChild;
    const counts = merging ? chainCounts : new Map();
    const calls = merging ? chain.calls.slice() : [];
    for (const evt of toolBuffer) {
      if (evt.phase === 'done') {
        counts.set(evt.tool, (counts.get(evt.tool) || 0) + 1);
      }
      calls.push(evt);
    }
    toolBuffer = [];
    chainCounts = counts;
    if (!merging) {
      const wrap = document.createElement('div');
      wrap.className = 'tool-chain';
      // A real button, not a div with a click handler: the keyboard reaches it,
      // the browser announces it as expandable, and Enter and Space work
      // without a key handler of ours.
      const line = document.createElement('button');
      line.type = 'button';
      line.className = 'msg tool-summary';
      line.setAttribute('aria-expanded', 'false');
      const detail = document.createElement('div');
      detail.className = 'tool-detail';
      detail.hidden = true;
      wrap.appendChild(line);
      wrap.appendChild(detail);
      log.appendChild(wrap);
      // The handler closes over ITS OWN chain, so a line from an earlier run
      // still opens itself after a newer chain has started.
      line.addEventListener('click', () => {
        const opening = detail.hidden;
        detail.hidden = !opening;
        wrap.classList.toggle('open', opening);
        line.setAttribute('aria-expanded', opening ? 'true' : 'false');
        scroll();
      });
      chain = { wrap, line, detail, calls: [] };
    }
    chain.calls = calls;
    // D49fs: the arrow is markup so it can turn. Kept out of the text, because
    // the copied/announced line is the sentence the tally wrote.
    chain.line.textContent = '';
    const chev = document.createElement('span');
    chev.className = 'chev';
    chev.setAttribute('aria-hidden', 'true');
    chev.innerHTML = '<svg viewBox="0 0 16 16" fill="none" stroke="currentColor"'
      + ' stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round">'
      + '<path d="M6.2 3.8 10.4 8l-4.2 4.2"/></svg>';
    chain.line.appendChild(chev);
    chain.line.appendChild(document.createTextNode(chainText(counts, calls)));
    chain.line.title = 'Show the ' + (calls.length === 1 ? 'call' : 'calls')
      + ' behind this line';
    drawChain();
    scroll();
  }

  /**
   * D49je: non-empty lines across the notes of a block, counted from the text.
   * fromCharCode(10), not an escape: this page is a template literal, so a
   * backslash sequence here reaches the shipped script decoded (D49ja).
   */
  function workLineCount(text) {
    return String(text || '').split(String.fromCharCode(10))
      .filter((l) => l.trim().length > 0).length;
  }

  function paintWorkHead(wrap) {
    const line = wrap.querySelector('.msg.work-summary');
    const n = Number(wrap.dataset.lines || 0);
    line.textContent = '';
    const chev = document.createElement('span');
    chev.className = 'chev';
    chev.setAttribute('aria-hidden', 'true');
    chev.innerHTML = '<svg viewBox="0 0 16 16" fill="none" stroke="currentColor"'
      + ' stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round">'
      + '<path d="M6.2 3.8 10.4 8l-4.2 4.2"/></svg>';
    line.appendChild(chev);
    line.appendChild(document.createTextNode(
      'Working notes' + (n > 0 ? ' \u00b7 ' + n + (n === 1 ? ' line' : ' lines') : '')));
  }

  /**
   * D49je: one working-notes row. Consecutive rows share ONE block, collapsed
   * by default; any other entry (a tool call, a notice, the answer) ends the
   * run and the next work row starts a new block. The same rule holds live
   * and on replay: pending tool rows are flushed first, so the block can join
   * the previous one only when that block is still the last thing on screen.
   */
  function addWorkItem(html, text, at) {
    flushToolBuffer();
    let wrap = openWorkBlock;
    if (wrap === null || log.lastElementChild !== wrap) {
      wrap = document.createElement('div');
      wrap.className = 'work-block';
      wrap.dataset.lines = '0';
      const line = document.createElement('button');
      line.type = 'button';
      line.className = 'msg work-summary';
      line.setAttribute('aria-expanded', 'false');
      line.title = 'Show working notes';
      const body = document.createElement('div');
      body.className = 'work-body';
      body.hidden = true;
      wrap.appendChild(line);
      wrap.appendChild(body);
      // The handler closes over ITS OWN block, so an earlier block still opens
      // itself after a newer one has started.
      line.addEventListener('click', () => {
        const opening = body.hidden;
        body.hidden = !opening;
        wrap.classList.toggle('open', opening);
        line.setAttribute('aria-expanded', opening ? 'true' : 'false');
        scroll();
      });
      log.appendChild(wrap);
    }
    openWorkBlock = wrap;
    const body = wrap.querySelector('.work-body');
    const note = document.createElement('div');
    note.className = 'msg bot work-note';
    note.innerHTML = html; // host-built, escape-first (D25a)
    body.appendChild(note);
    wrap.dataset.lines = String(Number(wrap.dataset.lines || 0) + workLineCount(text));
    paintWorkHead(wrap);
    scanPaths(note);
    decorateCopy(note);
    scroll();
  }

  function scheduleToolFlush() {
    if (toolFlushTimer) clearTimeout(toolFlushTimer);
    toolFlushTimer = setTimeout(flushToolBuffer, 500);
  }

  window.addEventListener('message', (e) => {
    const m = e.data;
    switch (m.type) {
      case 'models': {
        syncOrchChip({
          mode: m.orchestration,
          duo: m.duo,
          academy: m.academy,
        });
        // D37: header caption + compaction state.
        applyCompaction(m.compaction);
        // D39: model picker popover data. Preserve the user's current
        // selection across rebuilds; if the new pool doesn't contain
        // the value, renderModelPop shows it as an "offline" fallback
        // row.
        lastModelItems = m.items || [];
        // Find the selected item in the new pool to refresh the label
        // and maxContext; otherwise keep the previous selection.
        const preserved = currentModel;
        const match = lastModelItems.find(
          (it) => String(it.value || '') === preserved);
        if (match) {
          setModelSelected(String(match.value), String(match.label),
                           match.maxContext);
        } else if (preserved) {
          // Off-line selection - keep closure state, label stays.
          setModelSelected(preserved, currentModelLabel, currentModelMaxCtx);
        } else if (lastModelItems.length > 0) {
          // First-time / restore: pick the first item as default.
          const first = lastModelItems[0];
          setModelSelected(String(first.value), String(first.label),
                           first.maxContext);
        }
        // D47h: the host is authoritative when it names the effective model.
        // The webview's own closure state is only a cache; without this the
        // panel can show a value the run is not using (e.g. the doer select
        // echoing a value the host rejected).
        if (typeof m.effectiveModel === 'string' && m.effectiveModel.length > 0
            && m.effectiveModel !== currentModel) {
          const authoritative = lastModelItems.find(
            (it) => String(it.value || '') === m.effectiveModel);
          setModelSelected(
            m.effectiveModel,
            authoritative ? String(authoritative.label) : m.effectiveModel,
            authoritative ? authoritative.maxContext : null,
          );
        }
        // 2026-12-18: a model change can change the window the ring divides
        // by. When a context snapshot is already on screen, re-size the ring
        // from the selected model's window (unknown stays unknown).
        if (lastContextTotal !== null) {
          const nextMax = typeof currentModelMaxCtx === 'number' && currentModelMaxCtx > 0
            ? currentModelMaxCtx
            : null;
          if (nextMax !== lastMaxContext) {
            lastMaxContext = nextMax;
            setRing(nextMax !== null ? lastContextTotal / nextMax : null);
            const maxEl = document.getElementById('ctxb-max');
            if (maxEl) maxEl.textContent = fmtTok(nextMax);
            renderContextNote();
          }
        }
        // Reasoning control (D28 phase 2): visible only for capable models.
        rsel.hidden = !m.reasoningCapable;
        if (typeof m.reasoning === 'string') {
          rsel.value = m.reasoning;
        }
        // If the popover is currently open, re-render it to reflect
        // the new pool.
        if (modelPop.classList.contains('open')) { renderModelPop(); }
        // D43: keep the empty composer state in sync with the
        // connection count (fallback: infer from the pool).
        applyEmptyState(typeof m.hasConnections === 'boolean'
          ? m.hasConnections : lastModelItems.length > 0);
        break;
      }
      case 'context':
        if (m.clear === true) clearContext();
        else applyContext(m);
        break;
      case 'memory':
        applyMemory(m);
        break;
      case 'context-compacted': {
        // 2026-12-19: the live afterTokens is working context, not retained
        // memory; it never drives the ring. The host pushes the recomputed
        // retained context right after this event, and the chat-log notice.
        break;
      }
      // 2026-12-09: the Visual Studio host's non-modal channel for a staging
      // with no provider. Redrawn from the actual chips, so it counts what is
      // really waiting rather than how many times the host said so.
      case 'staged-waiting': stagedNoteWanted = true; showStagedNote(); break;
      case 'settings':
        // D49u: keep the chat-side connection flag in step with the provider
        // list. It used to be set ONLY by the models/restore payloads, so adding
        // a provider left it stale at false — and the model button routes to
        // Settings when it believes there are none, which bounced the user
        // straight back out of the chat they had just returned to.
        if (Array.isArray(m.connections)) {
          applyEmptyState(m.connections.length > 0);
        }
        // D49v: render it if the page is already open (a refresh), or if the
        // host says this payload ANSWERS a request to see it. Any other settings
        // payload is a background refresh, and moving the view for one is how
        // the chat used to get yanked away mid-click right after a provider was
        // added — a model fetch finishing late is enough to do it.
        if (m.open === true || document.body.classList.contains('show-settings')) {
          showSettings(m);
        }
        break;
      case 'history': showHistory(m); break; // D42b: pass the full payload (m.runs dropped m.chats)
      case 'historySearchResults': {
        // Ignore a reply for a query the field no longer holds.
        const asked = String(m.query || '').trim().toLowerCase();
        const now = String(hq ? hq.value : '').trim().toLowerCase();
        if (asked.length > 0 && asked === now) {
          hQuery = String(m.query || '');
          hResults = Array.isArray(m.results) ? m.results : [];
          hCapped = m.truncated === true;
          hScanCapped = m.scanCapped === true;
          renderHistory();
        }
        break;
      }
      case 'run': showRun(m); break;
      case 'title': setTitle(String(m.text || '')); break;
      case 'tool-words': toolWords = m.words || {}; break;
      case 'slash-meta': {
        // 2026-12-02 (skills): built-ins and skills share one menu but not one
        // behaviour. A skill row is inserted; a command row is run. A repost
        // while the menu is open redraws it, so an import shows up at once.
        const rows = Array.isArray(m.commands) ? m.commands : [];
        slashCommands = rows.filter((c) => c && c.kind !== 'skill');
        skillCommands = rows.filter((c) => c && c.kind === 'skill');
        if (slashPop.classList.contains('open')) { syncCmdPop(); }
        break;
      }
      case 'proj-files': {
        // D45a-2: empty-composer answer — noRoot or a present rule file hides
        // the secondary "Set up this project's rules" card.
        projMissing = m.noRoot ? false : !m.present;
        const pc = document.getElementById('projCard');
        if (pc) { pc.hidden = !projMissing; }
        break;
      }
      // D49dj: the host's answer about paths in a reply. A thumbnail is a
      // resource URI it serves; a path with no thumb stays a plain link.
      // D49ie: the @ menu's data, asked for when the menu first opens.
      case 'file-list': {
        fileData = {
          tabs: Array.isArray(m.tabs) ? m.tabs.map(String) : [],
          files: Array.isArray(m.files) ? m.files.map(String) : [],
          outsideRead: m.outsideRead === true,
        };
        syncFilePop();
        break;
      }
      // D49iw: one folder of an absolute @ path, from the host.
      case 'path-list': {
        absData[absKey(String(m.dir || ''), String(m.fragment || ''))] =
          Array.isArray(m.entries) ? m.entries : [];
        syncFilePop();
        break;
      }
      case 'path-info': {
        for (const e of m.entries || []) {
          const p = String(e.path || '');
          if (!p) { continue; }
          pathInfo.set(p, e);
          const nodes = log.querySelectorAll('[data-path]');
          for (const n of nodes) {
            if (n.classList.contains('md-thumb')) { continue; }
            if (n.getAttribute('data-path') !== p) { continue; }
            // D49if: the hover shows the whole path the host resolved; the
            // text in the reply may be workspace-relative.
            if (e.abs) { n.title = String(e.abs); }
            if (e.thumb && !pathThumbFailed.has(p)) { decorateThumb(n, e); }
          }
        }
        break;
      }
      case 'attach-result':
        for (const a of m.accepted || []) { addChip(a); }
        for (const r of m.rejected || []) {
          // Limits (2026-11-30): a size refusal is its own sentence, with the
          // file, its size, the limit and the way forward. The older reasons
          // keep this frame, which already reads clearly.
          addMsg('sys', 'Plato',
            typeof r.sentence === 'string' && r.sentence.length > 0
              ? r.sentence
              : 'Attachment refused: ' + r.path + ' — ' + r.error);
        }
        break;
      // Limits (2026-11-30): the numbers the composer's hint states. Sent once
      // at ready; the page only formats them.
      case 'attach-limits': applyLimits(m.limits); break;
      // Attachments (2026-11-30): the host consumed the pending files for a
      // queued message, so the chips on screen no longer stand for anything.
      case 'attach-clear': clearChips(); clearQuoteChips(); break;
      // 2026-12-07: an editor selection staged by the host's command.
      case 'attach-selection': addSelectionChip(m); break;
      // The host's answer for a hovered marker: names, sizes, a thumbnail URI
      // or the stored body's first lines, and why a file cannot be shown.
      case 'attach-info': fillAttachInfo(m.entries); break;
      case 'restore':
        // 2026-12-11: the empty state names the Copilot route only where the
        // host has one (VS Code); the VS shim sends false.
        document.body.classList.toggle(
          'copilot-available',
          m.copilotAvailable === true,
        );
        document.body.classList.remove('show-settings', 'show-history', 'show-prompt');
        // The tab id is what makes a reload restore THIS conversation. The
        // Visual Studio shim stubs setState, so the call is safe there too.
        if (typeof m.tabId === 'string' && m.tabId) {
          try { vsapi.setState({ tabId: m.tabId }); } catch { /* not a panel */ }
        }
        render(m.log);
        // The restore rebuilt the transcript, so a page card that was open is
        // gone from the page. The host re-posts it when it should reopen, and
        // that post must draw a fresh card rather than the detached one. Box 2:
        // the grant card is re-posted the same way.
        openSkillsPageCard = null;
        openSkillsGrantCard = null;
        openSkillsHooksCard = null;
        // D40: restore the conversation title with the log.
        if (typeof m.title === 'string') setTitle(m.title);
        // D39: restore the chat's prior model selection. If the value
        // is in the current pool, setModelSelected will refresh the
        // label and maxContext; otherwise it stays as a closure var
        // and renderModelPop will show it as an "offline" fallback.
        // D43: with no connections there is nothing to restore — the
        // models payload already set the "connect a provider" label.
        if (typeof m.model === 'string' && m.model && hasConnections) {
          const found = lastModelItems.find(
            (it) => String(it.value || '') === m.model);
          if (found) {
            setModelSelected(String(found.value), String(found.label),
                             found.maxContext);
          } else {
            setModelSelected(m.model, m.model, null);
          }
        }
        // D49bj: the mode is the host's to remember, not the view's. The view's
        // own default is the middle mode, so without this a stored mode was
        // overwritten in the UI on every reload while the host still ran the
        // real one — the button and the permission table disagreeing, silently.
        if (typeof m.mode === 'string') setMode(m.mode);
        // D49bo: the queue is the host's; this only draws it.
        if (Array.isArray(m.queue)) renderQueue(m.queue, Boolean(m.queueHeld));
        // D43: empty-composer state rides the same restore payload.
        applyEmptyState(typeof m.hasConnections === 'boolean'
          ? m.hasConnections : true);
        // 2026-12-18: a saved context snapshot rides the restore, so a
        // reopened conversation shows the ring it had when it closed.
        if (m.context && typeof m.context === 'object') {
          // A restore replaces the conversation: a missing last-request figure
          // must clear the previous chat's number, not keep it, and the live
          // peak belongs to the conversation being restored.
          const ctx = Object.assign({}, m.context);
          if (ctx.lastInputTokens === undefined) ctx.lastInputTokens = null;
          if (ctx.peak === undefined) ctx.peak = null;
          if (ctx.running === undefined) ctx.running = false;
          applyContext(ctx);
        } else {
          // No context for this conversation: clear the previous chat's ring
          // and popover rather than leaving them on screen.
          clearContext();
        }
        break;
      // D49bm: the run's own account of whether it is stopped. The payload is
      // read from m.text because the host's send() builds {type, text, ...meta}
      // — reading m.parked here found nothing, so the label never left
      // "Pausing…" while the run sat still, which is the same lie in a new place.
      case 'pause-state': {
        const p = m.text || {};
        setPauseState(p.parked, p.note, p.by);
        break;
      }
      // D49bo: the whole queue, every time. One authoritative mirror beats
      // three messages that each have to be kept in step with it.
      case 'queue': renderQueue(m.items, m.held); break;
      // D49cg: the host started a queued run. It never saw an ask, so this is
      // the only chance to show the message and set the run UI. Without it the
      // Pause and Stop controls stayed hidden for the whole queued run.
      case 'queue-run': {
        // Attachments (2026-11-30): a queued message's chips were consumed
        // when it was queued, so the host hands back the marker's list here.
        const carried = m.meta && Array.isArray(m.meta.att) ? m.meta.att : [];
        addMsg('you', 'You', String(m.text || ''), false, Date.now(), carried);
        busy = true;
        runT0 = Date.now();
        refreshChip();
        setRunUi(true);
        setStatus('Plato is thinking');
        break;
      }
      case 'md': flushToolBuffer(); streamHtml(String(m.text || '')); refreshChip(); setStatus('writing'); break;
      // D49je: working notes from a turn that also calls tools. The text was
      // streamed live like an answer; the moment the turn ends, it folds into
      // the collapsed Working notes block instead of staying as an answer.
      case 'work': {
        const el = document.getElementById('streaming');
        if (el) { el.remove(); }
        streaming = false;
        addWorkItem(String(m.html || ''), String(m.text || ''), m.t);
        refreshChip();
        setStatus('Plato is thinking');
        break;
      }
      case 'turn': {
        // Turn boundary: commit the ongoing stream into a finished block so
        // the next turn and any intervening notices/logos land in order.
        const el = document.getElementById('streaming');
        if (el) { el.removeAttribute('id'); addReplyCopy(el); stampTime(el, Date.now()); }
        streaming = false;
        // 2026-12-18: a turn boundary means Plato is thinking about the next
        // turn, not still running the tool whose words were last shown.
        setStatus('Plato is thinking');
        break;
      }
      case 'notice': {
        flushToolBuffer();
        // D47f: a philosopher notice carries its colour, so [aristotle] and
        // [pythagoras] in the log are told apart at a glance.
        const hex = m.meta && m.meta.color ? String(m.meta.color) : '';
        const div = addMsg(hex ? 'philosopher' : 'sys', 'Plato', m.text);
        if (hex) {
          div.style.setProperty('--accent', hex);
          div.querySelector('.who').textContent = '';
          div.insertBefore(colorDot('pdot', hex), div.firstChild);
        }
        break;
      }
      case 'team': flushToolBuffer(); showTeam(m); break;
      // D49ah: the plan, drawn where it was set. The model replaces the whole
      // list on every call, so each card is the plan AS IT STOOD then and the
      // transcript shows the run changing its mind, which is what happened.
      case 'todo': flushToolBuffer(); addTodoCard(m.todos); break;
      case 'tool':
        // D49as: a refusal is its own line, never a chip entry. The guard
        // stopping a call is something the user must be able to watch happen —
        // it ends the tool chain rather than being folded into a summary of what
        // ran, because it did NOT run.
        if (m.phase === 'refused') {
          flushToolBuffer();
          addMsg('guard', null, guardText(m.tool, m.reason));
          refreshChip();
          break;
        }
        // Only completed calls are COUNTED: the line must equal the done
        // card's number. A declined or denied call still joins the chain, so
        // the open line can say it did not run and why — a record of the
        // requests that were made, not only the ones that went through.
        if (m.phase === 'done' || m.phase === 'denied' || m.phase === 'declined') {
          toolBuffer.push({
            tool: m.tool,
            phase: m.phase,
            ok: m.ok,
            digest: m.digest,
            ms: m.ms,
            ...(m.approvalNote ? { approvalNote: m.approvalNote } : {}),
          });
          scheduleToolFlush();
        }
        refreshChip();
        // 2026-12-18: the doing-words belong to the call being requested or
        // started; once it has ended, Plato is thinking again about the answer.
        if (m.phase === 'requested' || m.phase === 'allowed') {
          // D49ba: "running a command", not "using shell".
          setStatus(wordsFor(String(m.tool)).doing);
        } else if (m.phase === 'done' || m.phase === 'denied' || m.phase === 'declined') {
          setStatus('Plato is thinking');
        }
        break;
      case 'approval':
        flushToolBuffer();
        showCard(m);
        refreshChip();
        setStatus('waiting for your approval');
        break;
      // D49cg: the run ended with the card on screen. The card is closed, as
      // the question card is, so its buttons cannot answer a dead run.
      case 'approval-done':
        dismissApproval(m.text);
        break;
      case 'user-question':
        flushToolBuffer();
        refreshChip();
        setStatus('awaiting your answer');
        showUserQuestion(m);
        break;
      // D49aq: the run was cancelled while a question was open, so the card goes
      // with it. Without this the user answers a card belonging to a dead run.
      case 'question-done':
        dismissQuestion();
        break;
      // D49aw: the run is going in circles and has stopped to ask.
      case 'stuck':
        flushToolBuffer();
        showStuck(m);
        refreshChip();
        // D49ba: the card's own title is the plain statement; the status line said
        // what Plato was doing to itself.
        setStatus('waiting for you — Plato is stuck');
        break;
      case 'stuck-done':
        dismissStuck();
        break;
      // D49ax: /undo found something and is asking.
      case 'undo':
        showUndo(m);
        refreshChip();
        // The same fault as the button, in the status line: "put these files
        // back?" asked the reader which files, at the moment the card says one
        // of them will NOT be. The title is the unambiguous version.
        setStatus('waiting for you — undo your last request?');
        break;
      case 'undo-done':
        dismissUndo();
        break;
      // D49jj: the read-only Worker prompt view and the former-default notice.
      case 'system-prompt': showPrompt(m); break;
      case 'prompt-copy': showPromptCopy(m); break;
      case 'prompt-copy-done': dismissPromptCopy(); break;
      // D49bc: the file is protected and Plato cannot mask it, so the values
      // would go into the conversation. The user decides, and the card says what
      // the click costs before they do.
      case 'reveal':
        showReveal(m);
        refreshChip();
        setStatus('waiting for you — show a protected file in full?');
        break;
      case 'reveal-done':
        dismissReveal();
        break;
      // D49dk: a read outside the project asks with three answers.
      case 'outside-read':
        showOutsideRead(m);
        refreshChip();
        break;
      case 'outside-read-done':
        dismissOutsideRead();
        break;
      // 2026-12-02 (skills, S-H.2): the source question. It sits at the end of
      // the transcript, does not block the composer, and goes away on an
      // answer or a dismiss.
      case 'skills-card':
        showSkillsCard(m);
        break;
      case 'skills-card-done':
        dismissSkillsCard();
        break;
      // S-E8/S-E10/S-E11: the /skills page. A repost after an action updates
      // the same card in place, so one visit never stacks cards.
      case 'skills-page':
        showSkillsPage(m);
        break;
      case 'skills-page-done':
        dismissSkillsPage();
        break;
      // Box 2 (2026-12-03): a skill asks to use its allowed-tools without a
      // card. The three answers are core's options, in core's order.
      case 'skills-grant':
        showSkillsGrant(m);
        break;
      case 'skills-grant-done':
        dismissSkillsGrant();
        break;
      // Box 3 (2026-12-04): a skill's hooks, asked once at load. Core owns the
      // card's title, body, caution, foot and options; the page draws them.
      case 'skills-hooks':
        showSkillsHooks(m);
        break;
      case 'skills-hooks-done':
        dismissSkillsHooks();
        break;
      // S-H.4: the line after an answer, in the transcript.
      case 'skills-line':
        flushToolBuffer();
        addMsg('sys', 'Plato', String(m.text || ''));
        break;
      // D49dm: the view preference, from the setting or a toggle. The reveal
      // is reset, so a setting change shows the state the setting means.
      case 'chat-prefs':
        hideBeforeSummary = m.hideBeforeSummary !== false;
        earlierRevealed = false;
        applyHideBefore();
        break;
      // D49cb: the model asked for a different mode. The card is the only path
      // from that request to a switch; it names the cost of the target mode.
      case 'mode-request':
        showModeRequest(m);
        refreshChip();
        setStatus('waiting for you — change mode?');
        break;
      case 'mode-request-done':
        dismissModeRequest();
        break;
      // D49cb: the host changed the mode without a click here — the model asked
      // and the user approved on the card. The picker's label is the view's, so
      // the host must tell it rather than let the two disagree.
      case 'mode-state':
        if (typeof m.text === 'string') setMode(m.text);
        break;
      // D49cq: a message from another live session, delivered by the host. It
      // is drawn with the sender's name and host — never as the model's words,
      // and never as this user's own instruction. When it STARTS a run, the run
      // UI is set from the host's account (started), not from anything this
      // page assumed.
      case 'relay-in': {
        if (typeof m.text !== 'string') { break; }
        if (m.row !== false) {
          const prefix = m.reply === true ? 'Reply from ' : 'From ';
          const who = m.name ? prefix + String(m.name) : prefix + 'another session';
          const row = addMsg('in', who, m.text);
          if (m.host) {
            const tag = document.createElement('span');
            tag.className = 'relay-tag';
            tag.textContent = hostWord(String(m.host));
            row.appendChild(tag);
          }
          if (m.queued === true) {
            const queued = document.createElement('span');
            queued.className = 'relay-state';
            queued.textContent = 'queued behind the current run';
            row.appendChild(queued);
          }
        }
        if (m.started === true) {
          busy = true;
          runT0 = Date.now();
          refreshChip();
          setRunUi(true);
          setStatus('Plato is thinking');
        }
        break;
      }
      // Founder-directed (2026-12-01): a message this chat SENT. The host
      // names the window it reached (and its folder when that is another), so
      // the reader can tell delivered from queued from refused.
      case 'relay-out': {
        if (typeof m.text !== 'string') { break; }
        const sent = m.meta || {};
        const row = addMsg(
          'out',
          sent.who ? String(sent.who) : 'To another session',
          m.text,
        );
        addRelayState(row, sent.state ? String(sent.state) : '', sent.bad === true);
        // The session id is not drawn — the reader sees the chat title — but a
        // hover, or a bug report read off the DOM, can still tell two windows
        // with one name apart.
        if (sent.toId) { row.title = 'Session ' + String(sent.toId); }
        break;
      }
      case 'refused': {
        // 2026-12-09: the send ended before a run started. The notice row the
        // host sent says why; this unlocks the composer exactly as a finished
        // run does, but with no done card and no run-end time, and puts back
        // the draft and the chips the send cleared.
        const snap = refusedSnapshot;
        refusedSnapshot = null;
        finish();
        chipOff();
        runT0 = 0;
        if (snap !== null) {
          q.value = snap.text;
          attachRow.textContent = '';
          for (const chip of snap.chips) { attachRow.appendChild(chip); }
          attachRow.hidden = snap.chips.length === 0;
          paintAttachLimits();
          pendingQuotes = snap.pendingQuotes;
          quoteRow.textContent = '';
          for (const chip of snap.quotes) { quoteRow.appendChild(chip); }
          quoteRow.hidden = snap.quotes.length === 0;
          paintFooter();
          fitComposer();
          q.focus();
        }
        break;
      }
      case 'done': {
        flushToolBuffer();
        refusedSnapshot = null;
        finish();
        const i = m.text || {};
        const line = '\u2713 done in ' + (i.secs ?? '?') + 's \u00b7 '
          + (i.tools === 1 ? '1 tool call' : (i.tools ?? 0) + ' tool calls')
          + (i.tok ? ' \u00b7 ' + i.tok : '')
          + (i.obs ? ' \u00b7 ' + i.obs : '')
          + (i.note ? ' \u2014 ' + i.note : '');
        addMsg('fin', null, line);
        chipOn('\u2713 done in ' + (i.secs ?? '?') + 's', true);
        runT0 = 0;
        break;
      }
      case 'error':
        flushToolBuffer();
        refusedSnapshot = null;
        finish();
        chipOff();
        runT0 = 0;
        addMsg('bot', 'Error', m.text);
        break;
    }
  });

  function render(entries) {
    log.textContent = '';
    openWorkBlock = null;
    stick = true;
    clearStatus();
    for (let i = 0; i < entries.length; i += 1) {
      const t = entries[i];
      // D49cg: an approval row records its own close immediately after its open.
      // Replaying the open alone rebuilt a spent card as LIVE — the fold's own
      // re-render did it — so the pair is replayed as the closed card below.
      if (t.k === 'card-open' && entries[i + 1] && entries[i + 1].k === 'card-done') {
        continue;
      }
      appendEntry(t);
    }
    flushToolBuffer();
    chipOff();
    runT0 = 0;
    welcomeSpent = entries.length > 0;
    updateWelcome();
    scanPaths(log);
    applyHideBefore();
    scroll();
  }

  // D49fr: records written before the decision moved onto the card kept it as a
  // "You" message. Those three exact strings are the whole set, and replay
  // skips them: the card above already says which way it went.
  const LEGACY_DECISION = new Set([
    '[allowed]',
    '[denied]',
    '[allowed for the rest of this session]',
  ]);

  function appendEntry(t) {
    if (t.k === 'msg' && t.cls === 'you' && LEGACY_DECISION.has(String(t.text))) {
      return;
    }
    // Replay uses the same collapsing rule as live runs: consecutive tool
    // entries merge into one summary line, any other entry ends the chain.
    if (t.k !== 'tool') { flushToolBuffer(); }
    switch (t.k) {
      case 'msg': {
        // D49je: working notes replay as the collapsed block they collapsed
        // into live; the host sent their rendered markdown with the row.
        if (t.cls === 'work') {
          addWorkItem(String(t.html || ''), String(t.text || ''), t.t);
          break;
        }
        if (t.cls === 'bot' && t.html) {
          addMsg('bot', t.who, String(t.html), true, t.t, t.att, t.quotes);
          break;
        }
        const row = addMsg(t.cls || 'bot', t.who, String(t.text), false, t.t, t.att, t.quotes,
          t.cls === 'answer' ? t.q : undefined,
          t.cls === 'answer' ? t.by : undefined);
        // D49cq: a replayed incoming message keeps its sender's host, exactly
        // as the live row showed it.
        if (t.cls === 'in' && t.from) {
          const tag = document.createElement('span');
          tag.className = 'relay-tag';
          tag.textContent = String(t.from);
          row.appendChild(tag);
        }
        // A sent message keeps its outcome, so the reload says what it said —
        // and the id on its tooltip, though never in its text.
        if (t.cls === 'out' && typeof t.state === 'string') {
          addRelayState(row, t.state, t.bad === true);
        }
        if (t.cls === 'out' && typeof t.toId === 'string') {
          row.title = 'Session ' + t.toId;
        }
        break;
      }
      case 'tool':
        // D49as: same rule on a reload as live — a refused call gets its own
        // line and breaks the summary chain.
        if (t.phase === 'refused') {
          flushToolBuffer();
          addMsg('guard', null, guardText(t.tool, t.reason));
          break;
        }
        // The same three phases the live path keeps, from the same row, so a
        // reloaded chain opens to exactly what the live one showed.
        if (t.phase === 'done' || t.phase === 'denied' || t.phase === 'declined') {
          toolBuffer.push({
            tool: t.tool,
            phase: t.phase,
            ok: t.ok,
            digest: t.digest,
            ms: t.ms,
            ...(t.approvalNote ? { approvalNote: t.approvalNote } : {}),
          });
        }
        break;
      // D49cg: a replayed approval card is never interactive. A log written
      // before this fix has an open row with no close, and the state it ended
      // in is unknown — so it is drawn as a spent card rather than a live one
      // the user can click into a run that no longer exists.
      case 'card-open':
        cardDone({ title: t.heading || 'Let Plato do this?', preview: t.preview });
        break;
      // D49aw: a reload while the run is still waiting must rebuild the card,
      // or the question disappears off the screen while the host waits for an
      // answer that can no longer be given.
      case 'stuck-open': showStuck(t); break;
      // D49ax: the offer, rebuilt from the log. The plan behind it is made again
      // when the button is clicked, so a rebuilt card is never a stale promise.
      case 'undo-open': showUndo(t); break;
      case 'undo-done': dismissUndo(); break;
      // D49jj: rebuilt from the log, so a reload keeps the notice and its
      // offered Reset until it was answered.
      case 'prompt-copy-open': showPromptCopy(t); break;
      case 'prompt-copy-done': dismissPromptCopy(); break;
      // D49bc: rebuilt from the log, so a reload while the host waits for the
      // answer leaves the user a card they can still answer.
      case 'reveal-open': showReveal(t); break;
      case 'reveal-done': dismissReveal(); break;
      case 'outside-open': showOutsideRead(t); break;
      case 'outside-done': dismissOutsideRead(); break;
      // D49bg: rebuilt from the log, so a reload while the host waits for the
      // answer leaves the user a card they can still answer — the same rule the
      // four cards around it follow.
      case 'question-open': showUserQuestion(t); break;
      case 'question-done': dismissQuestion(); break;
      // D49cb: rebuilt from the log, so a reload while the host waits for the
      // mode answer leaves the user a card they can still answer.
      case 'mode-open': showModeRequest(t); break;
      case 'mode-done': dismissModeRequest(); break;
      case 'card-done': cardDone(t); break;
      case 'todo': addTodoCard(t.todos); break;
      case 'compact': addCompactBanner(); break;
      case 'trim': addTrimNote(t); break;
    }
  }

  /**
   * D49aa: the summary is the MODEL's memory, not a document for the user — so
   * the transcript shows where that memory starts and nothing else. The rows it
   * accounts for are all still above, which is the point: printing the summary
   * here would show a terse machine note instead of the conversation that is
   * already there.
   */
  function addCompactBanner() {
    const div = document.createElement('div');
    div.className = 'msg compact';
    const head = document.createElement('div');
    head.className = 'cc-head';
    head.textContent = 'Plato now carries a summary of the work above';
    div.appendChild(head);
    log.appendChild(div);
    applyHideBefore();
    scroll();
  }

  /**
   * D49dm: the view setting that hides the rows above the newest summary.
   *
   * A VIEW rule only. The log keeps every row, the request is unchanged, and
   * the divider NEVER says the messages were deleted — it says they were
   * summarised and are still in the transcript, and offers to show them. The
   * reveal is this page's, not a setting: a reload applies the preference
   * again.
   */
  function applyHideBefore() {
    const kids = Array.from(log.children);
    let cut = -1;
    for (let i = kids.length - 1; i >= 0; i -= 1) {
      const el = kids[i];
      if (el.classList.contains('compact') && !el.classList.contains('trim')) {
        cut = i;
        break;
      }
    }
    if (cut < 0) { return; } // no summary: nothing to hide
    const hiding = hideBeforeSummary && !earlierRevealed;
    // D49dm correction: a VIEW preference must never hide a WARNING. A trim note
    // says rows left at the display cap (and, when it applies, that the summary
    // itself was lost); a guard line is a refusal; a sys row is a notice; a card
    // is a record or a question. All of those stay visible above the divider —
    // only the rows that exist to CONVERSE are hidden.
    const warningLike = (el) =>
      el.classList.contains('trim') ||
      el.classList.contains('guard') ||
      el.classList.contains('sys') ||
      el.classList.contains('compact') ||
      el.classList.contains('card');
    for (let i = 0; i < kids.length; i += 1) {
      if (i >= cut) continue;
      kids[i].style.display = hiding && !warningLike(kids[i]) ? 'none' : '';
    }
    const banner = kids[cut];
    const head = banner.querySelector('.cc-head');
    let button = banner.querySelector('.cc-show');
    if (hideBeforeSummary) {
      if (head) {
        head.textContent = 'Earlier messages were summarised. '
          + 'They are still in the transcript.';
      }
      if (earlierRevealed) {
        if (button) { button.remove(); }
      } else if (!button) {
        button = document.createElement('button');
        button.type = 'button';
        button.className = 'cc-show';
        button.textContent = 'Show earlier messages';
        button.addEventListener('click', () => {
          earlierRevealed = true;
          applyHideBefore();
        });
        banner.appendChild(button);
      }
    } else {
      if (head) {
        head.textContent = 'Plato now carries a summary of the work above';
      }
      if (button) { button.remove(); }
    }
  }

  /**
   * D49aa: rows left the transcript because the display cap was reached. Saying
   * so is the difference between a bounded transcript and one that quietly
   * rewrites itself — and if the cap took the summary, that is Plato's memory
   * going, not just the view, so it is said differently.
   */
  /**
   * D49ah: the plan the agent is working to. The founder's runs reach 78 turns
   * with no cap (D49ab), and a long run with no visible plan is one you cannot
   * tell is on track until it stops — this is the panel that fixes that, and it
   * is the part of the phase the user actually sees.
   *
   * Reuses the card shell so there is no new UI machinery, and marks state with
   * a GLYPH plus a class rather than colour alone: colour is the theme's, and a
   * plan legible only in colour is not legible.
   */
  function addTodoCard(todos) {
    if (!Array.isArray(todos) || todos.length === 0) { return; }
    let done = 0;
    for (const t of todos) { if (t.status === 'completed') { done += 1; } }
    const card = document.createElement('div');
    card.className = 'card todo-card';
    const h = document.createElement('h3');
    h.className = 'todo-head';
    h.textContent = 'Plan — ' + done + ' of ' + todos.length
      + (todos.length === 1 ? ' step done' : ' steps done');
    card.appendChild(h);
    const list = document.createElement('ul');
    list.className = 'todo-list';
    for (const t of todos) {
      const li = document.createElement('li');
      li.className = 'todo-item ' + String(t.status);
      const box = document.createElement('span');
      box.className = 'todo-box';
      // A glyph, not an image or a border trick: it survives the mono font, it
      // is readable at a glance, and it says the same thing to a screen reader
      // as it does to the eye.
      box.textContent = t.status === 'completed' ? '✓'
        : t.status === 'in_progress' ? '▸' : '○';
      box.setAttribute('aria-hidden', 'true');
      const text = document.createElement('span');
      text.className = 'todo-text';
      text.textContent = String(t.content);
      li.appendChild(box);
      li.appendChild(text);
      list.appendChild(li);
    }
    card.appendChild(list);
    log.appendChild(card);
    scroll();
  }

  /**
   * D49aa amended: the note says what KIND of entry went. The cap drops work
   * before conversation now, but "37 older entries" would still hide which it
   * was — and losing the user's own words is a different fact from losing a
   * tool record. A note written before the counts existed keeps the generic
   * wording, because its kinds were never recorded.
   */
  function addTrimNote(t) {
    const n = Number(t.dropped) || 0;
    const div = document.createElement('div');
    div.className = 'msg compact trim';
    const head = document.createElement('div');
    head.className = 'cc-head';
    const hasKinds = t.tools !== undefined || t.messages !== undefined;
    const tools = Number(t.tools) || 0;
    const messages = Number(t.messages) || 0;
    const other = Math.max(0, n - tools - messages);
    const part = (count, one, many) =>
      (count === 1 ? one : count + ' ' + many);
    const parts = [];
    if (hasKinds) {
      if (messages > 0) {
        parts.push(part(messages, '1 earlier message', 'earlier messages'));
      }
      if (tools > 0) parts.push(part(tools, '1 tool call', 'tool calls'));
      if (other > 0) parts.push(part(other, '1 older note', 'older notes'));
    }
    if (parts.length === 0) {
      head.textContent = n === 1
        ? '1 older entry is no longer shown'
        : n + ' older entries are no longer shown';
    } else {
      const list = parts.length === 1
        ? parts[0]
        : parts.slice(0, -1).join(', ') + ' and ' + parts[parts.length - 1];
      head.textContent = list + (n === 1 ? ' is' : ' are') + ' no longer shown';
    }
    div.appendChild(head);
    if (t.lostSummary) {
      const body = document.createElement('div');
      body.className = 'cc-body';
      body.textContent = 'This included Plato’s summary of the earlier work, '
        + 'so Plato no longer remembers that part of the conversation.';
      div.appendChild(body);
    }
    if (t.lostRetained) {
      const body = document.createElement('div');
      body.className = 'cc-body';
      body.textContent = 'This also removed part of the conversation the next '
        + 'message would have carried, so Plato has lost that part of the '
        + 'conversation.';
      div.appendChild(body);
    }
    log.appendChild(div);
    scroll();
  }

  /**
   * D49as: the guard line's wording. ONE wording, shared by the live log and the
   * rebuilt one, so a reload cannot tell a different story than the run did.
   */
  function guardText(tool, reason) {
    // D49ba. The old line read "guard stopped write_file — it named a protected
    // file": an internal tool name as the subject, the word "guard" (which the
    // user has never met), and an "it" with no antecedent. Short sentences now:
    // what did not happen, and why.
    const what = wordsFor(String(tool)).noun;
    if (reason === 'secret') {
      return 'Plato did not run ' + what + '. That file is protected.';
    }
    if (reason === 'containment') {
      return 'Plato did not run ' + what + '. That path is outside the workspace.';
    }
    return 'Plato did not run ' + what + '.';
  }

  /**
   * D49fh: copy.
   *
   * A button on every reply would be noise, so nothing is drawn until the
   * pointer is over the thing that can be copied. Two rules hold it down: a
   * fenced block carries a button for that block, and a reply carries ONE for
   * its whole text. The person's own turn never carries one — it is already in
   * their head, and it is already in their buffer.
   */
  function copyText(text) {
    const fallback = () => {
      // The page's own clipboard API needs a permission the webview host may
      // not grant. A hidden textarea and execCommand need none, and they work
      // in both editors we ship in.
      const ta = document.createElement('textarea');
      ta.value = text;
      ta.setAttribute('readonly', '');
      ta.style.position = 'fixed';
      ta.style.top = '-1000px';
      document.body.appendChild(ta);
      ta.select();
      let ok = false;
      try { ok = document.execCommand('copy'); } catch { ok = false; }
      ta.remove();
      return ok;
    };
    if (navigator.clipboard && navigator.clipboard.writeText) {
      return navigator.clipboard.writeText(text)
        .catch(() => { if (!fallback()) throw new Error('copy failed'); });
    }
    return fallback()
      ? Promise.resolve()
      : Promise.reject(new Error('copy failed'));
  }

  // D49fj: the controls are glyphs, not words. A word in the corner of a
  // message is a label competing with the text; a 13px glyph is furniture.
  // The mark is two sheets, the one in front whole and the one behind showing
  // its corner — the shape every editor uses for copy. A clipboard with a neck
  // was tried first and read as a bottle at this size.
  const COPY_GLYPH = '<svg viewBox="0 0 16 16" width="13" height="13" fill="none"'
    + ' stroke="currentColor" stroke-width="1.5" stroke-linecap="round"'
    + ' stroke-linejoin="round" aria-hidden="true">'
    + '<path d="M10.2 3.2H4.4a1.5 1.5 0 0 0-1.5 1.5v4.1"/>'
    + '<rect x="5.6" y="5.6" width="8" height="8" rx="1.4"/></svg>';
  const DONE_GLYPH = '<svg viewBox="0 0 16 16" width="13" height="13" fill="none"'
    + ' stroke="currentColor" stroke-width="1.7" aria-hidden="true">'
    + '<path d="M3.4 8.6l3 3 6.2-6.6"/></svg>';

  /** Says what happened, then goes back to being an offer. */
  function copyButton(className, textOf, label) {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = className;
    // An icon has no text for a screen reader to read, so it carries a name.
    const name = label || 'Copy';
    btn.setAttribute('aria-label', name);
    btn.title = name;
    btn.innerHTML = COPY_GLYPH;
    let timer = null;
    btn.addEventListener('click', async (ev) => {
      ev.stopPropagation();
      let said = 'Copied';
      try {
        await copyText(String(textOf() || ''));
        btn.innerHTML = DONE_GLYPH;
      } catch {
        said = 'Could not copy';
        btn.textContent = '!';
      }
      btn.setAttribute('aria-label', said);
      btn.title = said;
      if (timer) clearTimeout(timer);
      timer = setTimeout(() => {
        btn.innerHTML = COPY_GLYPH;
        btn.setAttribute('aria-label', name);
        btn.title = name;
      }, 1400);
    });
    return btn;
  }

  /** One button per fenced block. Safe to call on every fragment that lands. */
  function decorateCopy(el) {
    for (const block of el.querySelectorAll('.md-code')) {
      let bar = block.querySelector(':scope > .md-lang');
      if (bar === null) {
        // A transcript written before the bar was always emitted still gets one
        // here, so an old block copies exactly like a new one.
        bar = document.createElement('span');
        bar.className = 'md-lang';
        block.insertBefore(bar, block.firstChild);
      }
      if (bar.querySelector(':scope > .copy-btn') !== null) continue;
      // The label is wrapped so the row can push the button to the far end
      // without the text collapsing.
      if (bar.querySelector(':scope > .lang') === null) {
        const text = document.createElement('span');
        text.className = 'lang';
        text.textContent = bar.textContent;
        bar.textContent = '';
        bar.appendChild(text);
      }
      const code = block.querySelector('pre code');
      // The block's body and nothing else: the language label is a label, and
      // a copied command with the word "bash" in front of it does not run.
      // Trailing whitespace goes too — a command pasted into a terminal runs
      // the moment it ends in a newline, which is not what copying it means.
      bar.appendChild(copyButton('copy-btn',
        () => (code ? String(code.textContent || '').replace(/\s+$/, '') : ''),
        'Copy this block'));
    }
  }

  /**
   * D49fj: when the message was said. The short time sits at the right end of
   * the speaker row; the whole date and time is the tooltip. A message with no
   * recorded time draws none — a guessed time is worse than a blank.
   */
  function stampTime(div, ms) {
    if (!div || typeof ms !== 'number') return;
    const who = div.querySelector('.who');
    if (who === null) return;
    let span = who.querySelector('.msg-time');
    if (span === null) {
      span = document.createElement('span');
      span.className = 'msg-time';
      who.appendChild(span);
    }
    const when = new Date(ms);
    span.textContent = when.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
    span.title = when.toLocaleString();
    span.setAttribute('datetime', when.toISOString());
  }

  /** One button per reply, for the whole of it. */
  function addReplyCopy(div) {
    if (div.querySelector(':scope > .msg-copy') !== null) return;
    const body = () => {
      const clone = div.cloneNode(true);
      for (const b of clone.querySelectorAll('button')) b.remove();
      for (const w of clone.querySelectorAll('.who')) w.remove();
      return (clone.textContent || '').trim();
    };
    if (body() === '') return;
    div.appendChild(copyButton('msg-copy', body));
  }

  // The outcome of a send, under the row that made it. Live and restored rows
  // go through here, so a reload cannot draw a delivered row as a plain one.
  function addRelayState(row, text, bad) {
    const state = document.createElement('span');
    state.className = 'relay-state' + (bad === true ? ' bad' : '');
    state.textContent = String(text);
    row.appendChild(state);
  }

  function addMsg(cls, who, text, asHtml, at, att, quotes, question, by) {
    const div = document.createElement('div');
    div.className = 'msg ' + cls;
    const w = document.createElement('span');
    w.className = 'who';
    w.textContent = who || '';
    div.appendChild(w);
    // 2026-12-07: a quoted excerpt is drawn as a quiet inset above the words —
    // one bubble, not two. The author is named; the row's own time is the only
    // time shown.
    if (Array.isArray(quotes) && quotes.length > 0) {
      for (const q of quotes) {
        const block = document.createElement('div');
        block.className = 'msg-quote';
        const authorEl = document.createElement('div');
        authorEl.className = 'mq-author';
        authorEl.textContent = String((q && q.from) || '');
        const body = document.createElement('div');
        body.className = 'mq-text';
        body.textContent = String((q && q.text) || '');
        block.appendChild(authorEl);
        block.appendChild(body);
        if (q && q.shortened === true) {
          const note = document.createElement('div');
          note.className = 'mq-short';
          note.textContent = 'shortened';
          block.appendChild(note);
        }
        div.appendChild(block);
      }
    }
    const body = document.createElement('span');
    // 2026-12-08: an answer row draws two lines with inline attribution —
    // the asker and the question, then You and the answer. The asker comes
    // from the record; a row written before the split keeps its whole line as
    // the answer and has no question line.
    if (typeof question === 'string' && question.length > 0) {
      const qEl = document.createElement('div');
      qEl.className = 'q';
      const askLab = document.createElement('span');
      askLab.className = 'lab';
      askLab.textContent = (by || 'Plato') + ':';
      qEl.appendChild(askLab);
      qEl.appendChild(document.createTextNode(' ' + question));
      div.appendChild(qEl);
    }
    if (cls === 'answer') {
      const youLab = document.createElement('span');
      youLab.className = 'lab';
      youLab.textContent = 'You:';
      body.appendChild(youLab);
      body.appendChild(document.createTextNode(' ' + text));
    } else if (asHtml) { body.innerHTML = text; } else { body.textContent = text; }
    div.appendChild(body);
    // Attachments (2026-11-30): one quiet marker for what this message carried,
    // live and after a restore. The list itself stays on the element; the host
    // answers the hover.
    addAttachMarker(div, att);
    log.appendChild(div);
    if (asHtml) {
      scanPaths(div);
      decorateCopy(div);
    }
    // D49fh: a reply is a reply whether it arrived live or came back from the
    // record, so the button is attached here rather than only where HTML is
    // inserted. An error is not a reply, and the placeholder an arriving
    // answer draws into is empty until it has text.
    if (cls === 'bot' && who !== 'Error') addReplyCopy(div);
    // A live message is stamped as it lands; a replayed one carries the time
    // the record kept for it, and shows nothing when that record had none.
    // Only TURNS are stamped: a guard line, a notice and the run's closing
    // line are not things anyone said at a time.
    const turn = cls === 'you' || cls === 'bot' || cls === 'in';
    if (turn && who !== 'Error' && typeof at === 'number') stampTime(div, at);
    updateWelcome();
    scroll();
    return div;
  }

  // --- D49dj: local paths and thumbnails ---------------------------------
  // A path span carries data-path; only the host resolves it. One question per
  // path per page: the answer is cached so a stream that re-renders its HTML on
  // every fragment does not ask again.
  const pathInfo = new Map();
  const pathAsked = new Set();
  // A preview that could not load is not retried: the path stays as text.
  const pathThumbFailed = new Set();

  function decorateThumb(span, info) {
    const name = String(info.name || '');
    const path = String(info.path || '');
    // The hint REPLACES the path span inside the paragraph, so several in one
    // sentence line up inline instead of forcing a line break each. The span is
    // kept so a failed load can put the sentence back exactly as it read.
    const keep = span.cloneNode(true);
    const img = document.createElement('img');
    img.className = 'md-thumb';
    img.setAttribute('data-path', path);
    img.setAttribute('role', 'link');
    img.setAttribute('tabindex', '0');
    // D49if: the hover names the whole path the host resolved, not only the
    // file's name — the same tip a text path shows.
    const full = String(info.abs || '');
    img.title = full || (name ? 'Open ' + name : 'Open the image');
    img.alt = name || 'image';
    img.loading = 'lazy';
    // A blocked img-src, a file the host probed and something removed, or a URI
    // that is not an image: the hint is worthless, and a broken image with no
    // path is worse than no preview. Put the clickable path back.
    img.addEventListener('error', () => {
      if (path) { pathThumbFailed.add(path); }
      if (img.isConnected) { img.replaceWith(keep); }
    });
    img.src = String(info.thumb || '');
    const parent = span.parentElement;
    // A path written in backticks is rendered inside <code>; when it is the
    // whole span, the image replaces the code element rather than sitting in
    // monospace chrome.
    if (parent && parent.tagName === 'CODE' && parent.childNodes.length === 1) {
      parent.replaceWith(img);
    } else {
      span.replaceWith(img);
    }
  }

  function scanPaths(root) {
    if (!root || !root.querySelectorAll) { return; }
    const ask = [];
    for (const n of root.querySelectorAll('[data-path]')) {
      if (n.classList.contains('md-thumb')) { continue; }
      const p = n.getAttribute('data-path');
      if (!p) { continue; }
      const known = pathInfo.get(p);
      if (known !== undefined) {
        // D49if: a re-rendered path reuses the host's answer, so its hover
        // tip survives a streaming re-render without a second question.
        if (known.abs) { n.title = String(known.abs); }
        if (known.thumb && !pathThumbFailed.has(p)) { decorateThumb(n, known); }
        continue;
      }
      if (!pathAsked.has(p)) { pathAsked.add(p); ask.push(p); }
    }
    if (ask.length > 0) { vsapi.postMessage({ type: 'check-paths', paths: ask }); }
  }

  function pathAt(target) {
    if (!target || !target.closest) { return null; }
    const el = target.closest('[data-path]');
    if (!el) { return null; }
    const p = el.getAttribute('data-path');
    return p ? p : null;
  }

  log.addEventListener('mouseover', (ev) => {
    // D49is: the hover tip names the URL and how to open it. Set here rather
    // than at render: the hint depends on the platform the page runs on.
    const link = ev.target && ev.target.closest ? ev.target.closest('a[href]') : null;
    if (!link) { return; }
    const href = String(link.getAttribute('href') || '');
    if (href.indexOf('http://') !== 0 && href.indexOf('https://') !== 0) { return; }
    // D49ja: a newline written as an escape inside the page template is
    // double-escaped by the bundle's HTML minifier; fromCharCode survives both
    // builds and the tooltip shows the hint on its own line.
    link.title = href + String.fromCharCode(10) + LINK_HINT;
  });
  log.addEventListener('click', (ev) => {
    // D49is: a web link behaves like a Word link — a plain click does nothing;
    // Ctrl (Windows/Linux) or Cmd (macOS) + click opens it. In VS Code the
    // modifier click is left to the editor's own webview link flow (D49is):
    // that opens the system browser without the trusted-domain prompt in a
    // trusted workspace, and still asks when the editor's link protection says
    // so. Other shells get the host's open-external message.
    const link = ev.target && ev.target.closest ? ev.target.closest('a[href]') : null;
    if (link) {
      const href = String(link.getAttribute('href') || '');
      if (href.indexOf('http://') === 0 || href.indexOf('https://') === 0) {
        const held = linkModHeld(ev);
        if (held && CAPS.nativeLinks) { return; }
        ev.preventDefault();
        ev.stopPropagation();
        if (held) { vsapi.postMessage({ type: 'open-external', url: href }); }
      }
      return;
    }
    const p = pathAt(ev.target);
    if (p) { vsapi.postMessage({ type: 'open-path', path: p }); }
  });
  log.addEventListener('keydown', (ev) => {
    if (ev.key !== 'Enter' && ev.key !== ' ') { return; }
    const p = pathAt(ev.target);
    if (!p) { return; }
    ev.preventDefault();
    vsapi.postMessage({ type: 'open-path', path: p });
  });

  // D31h: read-only team display. The yaml is the source of truth.
  function showTeam(m) {
    const card = document.createElement('div');
    card.className = 'team-card';
    const h = document.createElement('div');
    h.className = 'team-name';
    h.textContent = 'Team ' + (m.name || 'unnamed');
    card.appendChild(h);
    for (const mem of m.members || []) {
      const row = document.createElement('div');
      row.className = 'team-member';
      if (mem.color) { row.style.setProperty('--accent', String(mem.color)); }
      const left = document.createElement('span');
      left.className = 'tm-name';
      if (mem.color) { left.appendChild(colorDot('tdot', String(mem.color))); }
      // textContent-style append keeps the name adjacent to the dot.
      left.appendChild(document.createTextNode(mem.name));
      const kind = document.createElement('span');
      kind.className = 'tm-kind ' + (mem.kind === 'worker' ? 'is-coder' : 'is-observer');
      kind.textContent = mem.kind;
      const model = document.createElement('span');
      model.className = 'tm-model';
      model.textContent = mem.model;
      row.appendChild(left);
      row.appendChild(kind);
      row.appendChild(model);
      for (const t of mem.tiers || []) {
        const tier = document.createElement('span');
        tier.className = 'tm-tier';
        tier.textContent = t;
        row.appendChild(tier);
      }
      card.appendChild(row);
    }
    log.appendChild(card);
    scroll();
  }

  function streamHtml(html) {
    streaming = true;
    let el = document.getElementById('streaming');
    if (!el) {
      el = addMsg('bot', 'Plato', '', false, Date.now());
      el.id = 'streaming';
    }
    el.innerHTML = html; // host-built, escape-first (D25a)
    // Every fragment replaces the element's whole content, which takes the
    // speaker row with it — so a reply being written showed no name and, since
    // D49fj, no time, until the transcript was redrawn. Put the row back on
    // every fragment: it is one line of text, and its absence was the reason
    // the label flickered away mid-answer.
    const who = document.createElement('span');
    who.className = 'who';
    who.textContent = 'Plato';
    el.insertBefore(who, el.firstChild);
    // The host's answer is cached per path, so this is a lookup on every
    // fragment after the first — not a round trip per keystroke.
    scanPaths(el);
    decorateCopy(el);
    scroll();
  }

  function finish() {
    const el = document.getElementById('streaming');
    if (el) {
      el.removeAttribute('id');
      // The answer is whole, so this is the first moment its copy button can
      // copy the whole of it — and the moment its own time is honest.
      addReplyCopy(el);
      stampTime(el, Date.now());
    }
    streaming = false;
    busy = false;
    clearStatus();
    // D49bm: setRunUi now resets the pause label, the disabled state and both
    // pause flags, so cancel-while-parked and a failed run both land clean.
    setRunUi(false);
    scroll();
  }

  function showCard(m, live) {
    // An open card must NOT unlock the input; the run is still active.
    const el = document.getElementById('streaming');
    if (el) { el.removeAttribute('id'); }
    streaming = false;
    const card = document.createElement('div');
    // D49ba: the card carries its own class and its tool as DATA. Every reader
    // that used to find this card by parsing its heading — the field driver most
    // of all — now keys off the class, so the copy is free to improve without
    // breaking a test that was really asserting a sentence.
    card.className = 'card approval-card';
    card.dataset.tool = String(m.tool || '');

    const h = document.createElement('h3');
    // Sent ready to draw, from core. The fallback keeps a card legible if an
    // older host ever posts without it.
    h.textContent = String(m.heading || 'Let Plato do this?');
    card.appendChild(h);

    const pre = document.createElement('pre');
    pre.innerHTML = diffHtml(String(m.preview));
    card.appendChild(pre);

    const actions = document.createElement('div');
    actions.className = 'actions';
    // D49p: a host-scoped approval must name the host, because it covers that
    // host and no other. Core builds the label for that reason — and it now
    // says the ACTION ("Allow every edit this session") rather than naming an
    // internal tool where a request with no host used to read
    // "Approve all requests to write_file this session".
    const yes = document.createElement('button');
    // D49ak: in edit mode a yes to an edit is remembered for that file for the
    // session, and the host then sends the label that says so. The fallback is
    // for the cards whose yes really is forgotten once — commands, fetches,
    // and an old host that sends no label.
    yes.textContent = String(m.allowOnce || 'Allow once');
    const all = document.createElement('button');
    all.textContent = String(m.allowAll || 'Allow every request this session');
    all.className = 'all';
    const no = document.createElement('button');
    no.className = 'no';
    no.textContent = 'Deny';
    yes.addEventListener('click', () => decide(true));
    all.addEventListener('click', () => decideAll());
    no.addEventListener('click', () => decide(false));
    /**
     * D49ba: an answered card is MARKED answered, and that is load-bearing.
     * Anything looking for a card to answer — the field driver above all — finds
     * it by the approval-card class minus the answered class. A spent card left
     * unmarked reads as live, and a case would then answer a settled question.
     */
    function spent(text, outcome) {
      actions.remove();
      card.classList.add('answered');
      markDecision(card, text, outcome, Date.now());
      if (openApprovalCard === card) { openApprovalCard = null; }
    }
    function decide(v) {
      vsapi.postMessage({ type: 'approve', value: v ? 'yes' : 'no' });
      // All three answered headings arrive ready-made. This used to be a string
      // replace here, which silently did nothing if the heading ever stopped
      // ending in a question mark — leaving a spent card reading like a live one.
      spent(
        String(v ? (m.headingAllowed || 'Allowed') : (m.headingDenied || 'Denied')),
        v ? 'allowed' : 'denied',
      );
    }
    function decideAll() {
      vsapi.postMessage({
        type: 'approve-all',
        tool: m.tool,
        sessionKey: m.sessionKey,
      });
      spent(String(m.headingSession || 'Allowed for the rest of this session'), 'session');
    }
    actions.appendChild(yes);
    actions.appendChild(all);
    actions.appendChild(no);
    card.appendChild(actions);
    // Only the newest card stays live; two live cards would ask the same
    // question twice, and the older one could never be answered.
    if (openApprovalCard) {
      openApprovalCard.classList.add('answered');
      const prior = openApprovalCard.querySelector('.actions');
      if (prior) { prior.remove(); }
      openApprovalCard = null;
    }
    openApprovalCard = card;
    log.appendChild(card);
    updateWelcome();
    scroll();
  }

  /**
   * D49cg: the host closed the card — the run ended while it was open. Marked
   * ANSWERED and buttonless rather than removed, so the record of what was
   * asked stays in the conversation, and marked in the DOM so nothing watching
   * for an open card reads a dead one as live.
   */
  function dismissApproval(title) {
    if (!openApprovalCard) { return; }
    const card = openApprovalCard;
    openApprovalCard = null;
    const actions = card.querySelector('.actions');
    if (actions) { actions.remove(); }
    card.classList.add('answered');
    if (typeof title === 'string' && title.length > 0) {
      markDecision(card, title, 'cancelled', Date.now());
    }
    clearStatus();
    updateWelcome();
  }

  // D34/D35: question card — one question at a time (stepper); the last
  // option is always "Others" (free-text) for a custom answer.
  function showUserQuestion(m) {
    const questions = Array.isArray(m.questions) ? m.questions : [];
    if (questions.length === 0) return;

    const card = document.createElement('div');
    card.className = 'card';
    const h = document.createElement('h3');
    h.textContent = questions.length > 1
      ? 'Plato has a few questions'
      : 'Plato has a question';
    card.appendChild(h);

    // D49al: ONE state model for both kinds of question. picked[i] holds the
    // chosen labels (so it is already a list when the question is multi-select)
    // and othersTxt[i] holds the free text. answerOf derives the single string
    // that is sent for a question, which is what keeps the transport to the
    // model unchanged: one string per question either way. No backticks here —
    // this file is one template literal and a stray one closes it (gotcha 1).
    const picked = questions.map(() => []);
    const othersTxt = questions.map(() => '');
    const isMulti = (i) => questions[i] && questions[i].multiple === true;
    const answerOf = (i) => {
      const labels = picked[i].filter((l) => l !== 'Others').map(String);
      const custom = String(othersTxt[i] || '').trim();
      if (!isMulti(i)) {
        // Single answer: a label, or the free text when Others is the pick.
        return picked[i].indexOf('Others') !== -1 ? custom : (labels[0] || '');
      }
      return labels.concat(custom ? [custom] : []).join('; ');
    };
    // D49bd: the tab shows the model's one- or two-word header when it gave one,
    // and the question's number when it did not — so no question ever gets a
    // nameless tab, and a card from a model that skipped the field still works.
    const tabLabel = (i) => {
      const h = String((questions[i] && questions[i].header) || '').trim();
      return h || String(i + 1);
    };

    const body = document.createElement('div');
    body.className = 'q-form';
    card.appendChild(body);
    let idx = 0;

    function render() {
      body.textContent = '';
      const q = questions[idx];
      const options = Array.isArray(q.options) ? [...q.options] : [];
      options.push('Others'); // always allow a custom answer

      // D49aj: tabs, not "Question 2 of 3" — the strip shows the whole set, marks
      // the ones already answered, and lets the user jump straight to any of them
      // instead of stepping through with Next. D49bd: each tab is NAMED by the
      // model's one- or two-word header, falling back to the number.
      if (questions.length > 1) {
        const tabs = document.createElement('div');
        tabs.className = 'q-tabs';
        tabs.setAttribute('role', 'tablist');
        questions.forEach((_qq, i) => {
          const tab = document.createElement('button');
          tab.type = 'button';
          tab.className = 'q-tab';
          tab.setAttribute('role', 'tab');
          // 2026-12-07: the answered tick is a ::before, never part of the
          // text. Two readers match a tab by its textContent — the render
          // harness and the field driver — and the text contract is the bare
          // label. The state reaches assistive tech through aria-label, and
          // the glyph still paints on a tab that is also active.
          const answered = Boolean(answerOf(i));
          const label = tabLabel(i);
          tab.textContent = label;
          tab.title = label;
          if (answered) {
            tab.setAttribute('aria-label', label + ' (answered)');
            tab.classList.add('answered');
          }
          if (i === idx) {
            tab.classList.add('active');
            tab.setAttribute('aria-selected', 'true');
          }
          tab.addEventListener('click', () => {
            idx = i;
            render();
          });
          tabs.appendChild(tab);
        });
        body.appendChild(tabs);
      }

      const block = document.createElement('div');
      block.className = 'q-block';

      const qh = document.createElement('div');
      qh.className = 'q-title';
      qh.textContent = String(q.question || '');
      block.appendChild(qh);

      if (q.context) {
        const ctx = document.createElement('div');
        ctx.className = 'q-context';
        ctx.textContent = String(q.context);
        block.appendChild(ctx);
      }

      const optsDiv = document.createElement('div');
      optsDiv.className = 'q-options';

      const customRow = document.createElement('div');
      customRow.className = 'q-custom-row';
      customRow.style.display = 'none';
      // D49y: a one-line box made every answer scroll sideways while it was
      // written. It is a textarea that grows with the text and stops at three
      // lines, where it scrolls instead \u2014 past that the box would push the
      // Submit button off the card. Nothing submits on Enter, so a multi-line
      // answer is reachable.
      const customInput = document.createElement('textarea');
      customInput.rows = 1;
      customInput.placeholder = 'Type your answer\u2026';
      customRow.appendChild(customInput);
      const growCustom = () => {
        // Reset first: a box measured at its previous height never shrinks.
        customInput.style.height = 'auto';
        const cs = getComputedStyle(customInput);
        const lh = parseFloat(cs.lineHeight)
          || (parseFloat(cs.fontSize) || 13) * 1.4;
        const box =
          (parseFloat(cs.paddingTop) || 0) + (parseFloat(cs.paddingBottom) || 0) +
          (parseFloat(cs.borderTopWidth) || 0) +
          (parseFloat(cs.borderBottomWidth) || 0);
        customInput.style.height =
          Math.min(customInput.scrollHeight, 3 * lh + box) + 'px';
      };

      const multi = isMulti(idx);
      const prevPicks = picked[idx];
      const othersPicked = prevPicks.indexOf('Others') !== -1;

      options.forEach((opt) => {
        const isCustom = opt === 'Others';
        const row = document.createElement('div');
        row.className = 'q-option';
        const mark = document.createElement('div');
        // D49al: the shape is the affordance — a box means several may be
        // chosen, a circle means one. The fill carries the same state, so the
        // meaning does not rest on colour alone.
        mark.className = multi ? 'q-check' : 'q-radio';
        const text = document.createElement('div');
        text.className = 'q-text';
        text.textContent = String(opt) + (opt === q.recommended ? ' (recommended)' : '');
        row.appendChild(mark);
        row.appendChild(text);

        // Restore a prior answer when navigating Back.
        if (prevPicks.indexOf(opt) !== -1) row.classList.add('selected');
        if (isCustom && othersPicked) {
          customInput.value = othersTxt[idx];
          customRow.style.display = 'block';
        }

        row.addEventListener('click', () => {
          if (multi) {
            const at = picked[idx].indexOf(opt);
            if (at === -1) { picked[idx] = picked[idx].concat([opt]); }
            else { picked[idx] = picked[idx].filter((l) => l !== opt); }
            row.classList.toggle('selected', picked[idx].indexOf(opt) !== -1);
          } else {
            Array.from(optsDiv.querySelectorAll('.q-option')).forEach((r) =>
              r.classList.remove('selected'),
            );
            picked[idx] = [opt];
            row.classList.add('selected');
          }
          const showCustom = picked[idx].indexOf('Others') !== -1;
          customRow.style.display = showCustom ? 'block' : 'none';
          if (showCustom) { customInput.focus(); growCustom(); }
          updateNext();
        });
        optsDiv.appendChild(row);
      });

      customInput.addEventListener('input', () => {
        growCustom();
        othersTxt[idx] = customInput.value;
        updateNext();
      });

      block.appendChild(optsDiv);
      block.appendChild(customRow);
      body.appendChild(block);
      // A hidden box measures zero, so the restored answer is fitted HERE,
      // where the row is in the document and its height means something.
      if (customRow.style.display !== 'none') { growCustom(); }

      const act = document.createElement('div');
      act.className = 'actions';
      if (questions.length > 1 && idx > 0) {
        const back = document.createElement('button');
        back.className = 'no';
        back.textContent = '\u2190 Back';
        back.addEventListener('click', () => {
          idx -= 1;
          render();
        });
        act.appendChild(back);
      }

      const next = document.createElement('button');
      const isLast = idx === questions.length - 1;
      next.textContent = isLast ? 'Submit answers' : 'Next \u2192';
      next.disabled = !answerOf(idx);
      function updateNext() {
        next.disabled = !answerOf(idx);
      }
      next.addEventListener('click', () => {
        if (next.disabled) return;
        if (isLast) {
          const answers = questions.map((_qq, i) => answerOf(i));
          vsapi.postMessage({ type: 'user-answer', answers });
          card.remove();
          if (openQuestionCard === card) openQuestionCard = null;
          // 2026-12-07: the question was echoed as a You bubble, so the
          // transcript read as the user asking and answering it. It is an
          // Answer row now — the same row and fields the record writes, so
          // a reload matches the live view. 2026-12-08: each line carries
          // inline attribution, the asker's question then Your answer.
          questions.forEach((qq, i) =>
            addMsg('answer', '', answers[i] ?? '', false, undefined, undefined,
              undefined, String(qq.question), 'Plato'),
          );
          clearStatus();
        } else {
          idx += 1;
          render();
        }
      });
      act.appendChild(next);
      body.appendChild(act);
    }

    openQuestionCard = card;
    updateWelcome();
    log.appendChild(card);
    render();
    scroll();
  }

  /**
   * D49aq: the question card can be taken away by the host. Cancel used to leave
   * it on screen while the run had already been cancelled, so the user answered
   * a card that belonged to a finished run. Removing it here keeps the two in
   * step, and the card is only ever removed once.
   */
  function dismissQuestion() {
    if (openQuestionCard) {
      openQuestionCard.remove();
      openQuestionCard = null;
      clearStatus();
      updateWelcome();
    }
  }

  /**
   * D49aw: the run has stopped because it is repeating itself, and it is waiting
   * for an answer. Deliberately NOT an approval card — there is nothing to allow
   * — so it says what Plato was doing, offers the two honest answers, and leaves
   * a box for the one thing that unsticks a run fastest: the user's own words.
   */
  function showStuck(m) {
    flushToolBuffer();
    const card = document.createElement('div');
    card.className = 'card stuck-card';

    const h = document.createElement('h3');
    h.textContent = String(m.title || 'Plato is stuck');
    card.appendChild(h);

    // Four parts, in this order: what happened, the specific call, where it got
    // to, and — last, where it is read just before deciding — what the user can
    // do about it. Every part is a text node, so nothing the model wrote can
    // become markup.
    const part = (cls, value) => {
      if (typeof value !== 'string' || value.length === 0) return;
      const d = document.createElement('div');
      d.className = cls;
      d.textContent = value;
      card.appendChild(d);
    };
    part('stuck-line', m.lead);
    part('stuck-call', m.call);
    part('stuck-line', m.detail);
    part('stuck-help', m.help);

    const box = document.createElement('input');
    box.type = 'text';
    box.className = 'stuck-input';
    box.placeholder = 'What should Plato do instead? (optional)';
    card.appendChild(box);

    const actions = document.createElement('div');
    actions.className = 'actions';
    const go = document.createElement('button');
    go.textContent = 'Keep going';
    const stop = document.createElement('button');
    stop.className = 'no';
    stop.textContent = 'Stop';
    go.addEventListener('click', () => answer('continue'));
    stop.addEventListener('click', () => answer('stop'));

    function answer(value) {
      const guidance = box.value.trim();
      vsapi.postMessage({ type: 'stuck-answer', value, guidance });
      // The user's own words belong in the conversation beside everything else
      // they have said. The host records the same row, so a reload keeps it.
      if (guidance) addMsg('you', 'You', '[guide] ' + guidance);
      if (openStuckCard === card) openStuckCard = null;
      // Marked ANSWERED, not merely buttonless. The card stays as the record of
      // what was asked — the same as an approval card — but "open" has to keep
      // meaning "still waiting for an answer", or anything watching for the
      // question (the harness, and any future host code) sees a spent card as a
      // live one and waits for an answer that already arrived.
      card.classList.add('answered');
      actions.remove();
      box.remove();
      h.textContent = h.textContent + (value === 'stop' ? ' — stopped' : ' — continuing');
      clearStatus();
      scroll();
    }

    actions.appendChild(go);
    actions.appendChild(stop);
    card.appendChild(actions);
    openStuckCard = card;
    log.appendChild(card);
    scroll();
  }

  /** D49aw: Cancel takes the card with it, exactly as it does for a question. */
  function dismissStuck() {
    if (openStuckCard) {
      openStuckCard.remove();
      openStuckCard = null;
      clearStatus();
    }
  }

  /**
   * D49ax: what Plato can put back, and what it cannot.
   *
   * The refusals are shown on the SAME card as the offer, in full foreground,
   * because they are the reason the user might not want to click: "2 of your 3
   * files" is a different decision from "all 3", and finding that out afterwards
   * is how the feature loses trust. Every string is a text node — the file names
   * come from the user's own workspace and must never become markup.
   */
  function showUndo(m) {
    flushToolBuffer();
    const card = document.createElement('div');
    card.className = 'card undo-card';

    const h = document.createElement('h3');
    h.textContent = String(m.title || 'Undo your last request?');
    card.appendChild(h);

    // Two LABELLED lists. The first version drew one list in which some rows said
    // what would happen and some said what would not, with nothing to tell them
    // apart — and the founder read it and could not tell whether the refused file
    // was included. A heading per outcome removes the question.
    const group = (heading, rows, cls) => {
      if (!rows || rows.length === 0) return;
      const label = document.createElement('div');
      label.className = 'undo-heading';
      label.textContent = heading;
      card.appendChild(label);
      const list = document.createElement('ul');
      list.className = cls;
      for (const line of rows) {
        const li = document.createElement('li');
        // Every string is a text node: a file name is the user's own data, and a
        // repo can hold a file whose NAME is markup.
        li.textContent = line;
        list.appendChild(li);
      }
      card.appendChild(list);
    };
    group('Plato will undo:', m.willChange, 'undo-list');
    group('Plato will not undo:', m.willNotChange, 'undo-list undo-cannot');

    const actions = document.createElement('div');
    actions.className = 'actions';
    // The buttons are BUILT here and appended in one place below, so the order on
    // screen is the order in this list. Appending as each is made put the
    // secondary button first — the DOM order is what the user reads.
    const answerButtons = [];
    const answer = (label, extra, status, primary) => {
      const b = document.createElement('button');
      if (!primary) b.className = 'no';
      b.textContent = label;
      b.addEventListener('click', () => {
        vsapi.postMessage(Object.assign({ type: 'undo-apply' }, extra));
        card.classList.add('answered');
        actions.remove();
        openUndoCard = null;
        setStatus(status);
      });
      answerButtons.push(b);
    };
    // The label comes from core and states the action: "Put back 2 files",
    // "Delete 1 file", "Put back 2, delete 1". A bare "Put these back" left the
    // reader to decide which of the listed files "these" meant.
    answer(String(m.confirm || 'Undo'), {}, 'undoing the last request…', true);
    // D49ax's second level, which the host offers only when it would act on a
    // DIFFERENT set — and it names the file, so the scope and the target are both
    // on the button.
    if (typeof m.onlyLast === 'string' && m.onlyLast.length > 0) {
      answer(m.onlyLast, { scope: 'last' }, 'undoing the last file change…', false);
    }
    const cancel = document.createElement('button');
    cancel.className = 'no';
    cancel.textContent = 'Cancel';
    cancel.addEventListener('click', () => {
      vsapi.postMessage({ type: 'undo-dismiss' });
      card.classList.add('answered');
      actions.remove();
      openUndoCard = null;
      clearStatus();
    });
    answerButtons.push(cancel);
    for (const b of answerButtons) actions.appendChild(b);
    card.appendChild(actions);

    // Only the newest card stays live: two open undo cards would offer the same
    // action twice, and the second click would find nothing left to undo.
    if (openUndoCard) {
      openUndoCard.classList.add('answered');
      openUndoCard = null;
    }
    openUndoCard = card;
    log.appendChild(card);
    scroll();
  }

  /**
   * The answer arrived. Marked ANSWERED and kept: like every other card here it
   * is the record of what was asked, and a reload must not turn a spent card
   * back into a live one.
   */
  function dismissUndo() {
    if (openUndoCard) {
      openUndoCard.classList.add('answered');
      const actions = openUndoCard.querySelector('.actions');
      if (actions) actions.remove();
      openUndoCard = null;
    }
    clearStatus();
  }

  /**
   * D49bc: the file Plato cannot mask.
   *
   * Two buttons and no third. There is no "show it always" here on purpose: the
   * permanent answer is a SETTING, and a card that rewrote a setting would be a
   * security decision taken in a dialog the user reads once. The card names the
   * setting instead.
   *
   * Every line is a text node — a file name is the user's own data, and a repo
   * can hold a file whose name is markup.
   */
  function showReveal(m) {
    flushToolBuffer();
    const card = document.createElement('div');
    card.className = 'card reveal-card';

    const h = document.createElement('h3');
    h.textContent = String(m.title || 'Show this protected file in full?');
    card.appendChild(h);

    const lines = Array.isArray(m.lines) ? m.lines : [];
    for (const line of lines) {
      const d = document.createElement('div');
      d.className = 'reveal-line';
      d.textContent = String(line);
      card.appendChild(d);
    }
    // The cost is its own field, not one row among the others, so it keeps the
    // weight wherever core chooses to put the sentence.
    const cost = document.createElement('div');
    cost.className = 'reveal-line reveal-cost';
    cost.textContent = String(m.cost || '');
    card.appendChild(cost);

    const actions = document.createElement('div');
    actions.className = 'actions';
    const answer = (label, allow, status, primary) => {
      const b = document.createElement('button');
      if (!primary) b.className = 'no';
      b.textContent = label;
      b.addEventListener('click', () => {
        vsapi.postMessage({ type: 'reveal-answer', allow });
        card.classList.add('answered');
        actions.remove();
        if (openRevealCard === card) openRevealCard = null;
        setStatus(status);
      });
      return b;
    };
    actions.appendChild(answer(String(m.confirm || 'Show it this session'), true,
      'showing the file in full…', true));
    actions.appendChild(answer(String(m.cancel || 'Cancel'), false, '', false));
    card.appendChild(actions);

    // Only the newest card stays live, the rule every card here follows: two
    // live cards would ask the same question twice.
    if (openRevealCard) {
      openRevealCard.classList.add('answered');
      openRevealCard = null;
    }
    openRevealCard = card;
    log.appendChild(card);
    scroll();
  }

  /** The run moved on. Marked ANSWERED and kept as the record of what was asked. */
  function dismissReveal() {
    if (openRevealCard) {
      openRevealCard.classList.add('answered');
      const actions = openRevealCard.querySelector('.actions');
      if (actions) actions.remove();
      openRevealCard = null;
    }
    clearStatus();
  }

  /**
   * D49dk: may Plato touch a path outside the project — read or write?
   *
   * The card names the path, says it is outside, and says why Plato wants it.
   * The three answers and their one-line hints come from CORE, in order; the
   * page prints them and invents nothing, so a card without answers gets no
   * buttons rather than wording of its own.
   */
  function showOutsideRead(m) {
    flushToolBuffer();
    const card = document.createElement('div');
    card.className = 'card reveal-card outside-card';

    const h = document.createElement('h3');
    h.textContent = String(m.title || 'A path outside the project?');
    card.appendChild(h);

    for (const line of Array.isArray(m.lines) ? m.lines : []) {
      const d = document.createElement('div');
      d.className = 'reveal-line';
      d.textContent = String(line);
      card.appendChild(d);
    }
    const why = document.createElement('div');
    why.className = 'reveal-line reveal-cost';
    why.textContent = String(m.why || '');
    card.appendChild(why);

    const actions = document.createElement('div');
    actions.className = 'actions';
    for (const a of Array.isArray(m.answers) ? m.answers : []) {
      const choice = String((a && a.choice) || 'deny');
      const b = document.createElement('button');
      if (choice !== 'once') b.className = 'no';
      const label = document.createElement('span');
      label.className = 'oa-label';
      label.textContent = String((a && a.label) || '');
      const hint = document.createElement('span');
      hint.className = 'oa-hint';
      hint.textContent = String((a && a.hint) || '');
      b.appendChild(label);
      b.appendChild(hint);
      b.addEventListener('click', () => {
        vsapi.postMessage({ type: 'outside-answer', value: choice });
        card.classList.add('answered');
        actions.remove();
        if (openOutsideCard === card) openOutsideCard = null;
        clearStatus();
      });
      actions.appendChild(b);
    }
    card.appendChild(actions);

    if (openOutsideCard) {
      openOutsideCard.classList.add('answered');
      openOutsideCard = null;
    }
    openOutsideCard = card;
    log.appendChild(card);
    setStatus(
      'waiting for you — '
        + (m.kind === 'write' ? 'write outside the project?' : 'read outside the project?'),
    );
    scroll();
  }

  function dismissOutsideRead() {
    if (openOutsideCard) {
      openOutsideCard.classList.add('answered');
      const actions = openOutsideCard.querySelector('.actions');
      if (actions) actions.remove();
      openOutsideCard = null;
    }
    clearStatus();
  }

  // D49cb: the model asked for a different mode. The card states what it wants,
  // why, and what the target mode means. The click is the ONLY path from the
  // request to a switch — the model cannot change the mode itself.
  function showModeRequest(m) {
    flushToolBuffer();
    const target = String(m.mode || '');
    const current = String(m.current || '');
    const card = document.createElement('div');
    card.className = 'card mode-card';
    card.dataset.mode = target;

    const h = document.createElement('h3');
    h.textContent = 'Switch Plato to ' + target + ' mode?';
    card.appendChild(h);

    const why = document.createElement('div');
    why.className = 'mode-why';
    why.textContent = String(m.reason || 'Plato needs a different mode for this step.');
    card.appendChild(why);

    const what = document.createElement('div');
    what.className = 'mode-what';
    what.textContent = MODE_DESCS[target] || '';
    card.appendChild(what);

    const from = document.createElement('div');
    from.className = 'mode-from';
    from.textContent = 'Plato is in ' + current + ' mode now. You can also change it with the picker.';
    card.appendChild(from);

    // B-18 (2026-12-04): the switch is REMEMBERED, so the plan -> edit card says
    // how to undo it. Only that card: the stay card and every other card keep
    // their words, and the sentence is muted information, not a warning.
    if (current === 'plan' && target === 'edit') {
      const foot = document.createElement('div');
      foot.className = 'mode-foot';
      foot.textContent = 'Edit stays on for this chat until you change it back with the mode button.';
      card.appendChild(foot);
    }

    const actions = document.createElement('div');
    actions.className = 'actions';
    const answer = (label, allow, status, primary) => {
      const b = document.createElement('button');
      if (!primary) b.className = 'no';
      b.textContent = label;
      b.addEventListener('click', () => {
        vsapi.postMessage({ type: 'mode-request-answer', allow });
        card.classList.add('answered');
        actions.remove();
        if (openModeRequestCard === card) openModeRequestCard = null;
        setStatus(status);
      });
      return b;
    };
    actions.appendChild(answer('Switch to ' + target, true,
      'switching to ' + target + ' mode…', true));
    actions.appendChild(answer('Stay in ' + current, false, '', false));
    card.appendChild(actions);

    // Only the newest card stays live, the rule every card here follows.
    if (openModeRequestCard) {
      openModeRequestCard.classList.add('answered');
      openModeRequestCard = null;
    }
    openModeRequestCard = card;
    log.appendChild(card);
    scroll();
  }

  /** The run moved on. Marked ANSWERED and kept as the record of what was asked. */
  function dismissModeRequest() {
    if (openModeRequestCard) {
      openModeRequestCard.classList.add('answered');
      const actions = openModeRequestCard.querySelector('.actions');
      if (actions) actions.remove();
      openModeRequestCard = null;
    }
    clearStatus();
  }

  // ---- 2026-12-02: skills (S-H.2, S-E8, S-E10, S-E11) -------------------

  /**
   * The source question. It is a card at the end of the transcript: no status
   * line, no disabled composer, and it leaves on an answer, a dismiss or the
   * panel closing (S-H.2).
   */
  function showSkillsCard(m) {
    flushToolBuffer();
    const card = document.createElement('div');
    card.className = 'card skills-card';
    card.dataset.source = String(m.source || '');
    card.dataset.scope = String(m.scope || '');

    const h = document.createElement('h3');
    h.textContent = String(m.heading || 'Skills found');
    const close = document.createElement('button');
    close.className = 'skills-close';
    close.type = 'button';
    close.title = 'Dismiss';
    close.setAttribute('aria-label', 'Dismiss');
    close.addEventListener('click', () => answer('dismiss'));
    h.appendChild(close);
    card.appendChild(h);

    const body = document.createElement('div');
    body.className = 'skills-body';
    body.textContent = String(m.body || '');
    card.appendChild(body);

    const actions = document.createElement('div');
    actions.className = 'actions';
    const yes = document.createElement('button');
    yes.textContent = String(m.importLabel || 'Import');
    yes.addEventListener('click', () => answer('import'));
    const no = document.createElement('button');
    no.className = 'no';
    no.textContent = String(m.declineLabel || 'Not now');
    no.addEventListener('click', () => answer('decline'));
    actions.appendChild(yes);
    actions.appendChild(no);
    card.appendChild(actions);

    const foot = document.createElement('div');
    foot.className = 'skills-foot';
    foot.textContent = String(m.footer || '');
    card.appendChild(foot);
    if (m.more) {
      const more = document.createElement('div');
      more.className = 'skills-foot skills-more';
      more.textContent = String(m.more);
      card.appendChild(more);
    }
    if (m.updated) {
      const updated = document.createElement('div');
      updated.className = 'skills-foot skills-updated';
      updated.textContent = String(m.updated);
      card.appendChild(updated);
    }

    // Only import and decline are answers; every other value is a dismiss,
    // and the host applies the same rule on its side (S-H.2).
    function answer(value) {
      vsapi.postMessage({ type: 'skills-answer', value: value });
      card.classList.add('answered');
      if (actions.parentNode) { actions.remove(); }
      if (openSkillsCard === card) { openSkillsCard = null; }
    }

    if (openSkillsCard) { openSkillsCard.remove(); }
    openSkillsCard = card;
    log.appendChild(card);
    scroll();
  }

  /** The question is settled or the host closed it. */
  function dismissSkillsCard() {
    if (openSkillsCard) {
      openSkillsCard.classList.add('answered');
      const actions = openSkillsCard.querySelector('.actions');
      if (actions) actions.remove();
      openSkillsCard = null;
    }
  }

  /**
   * The /skills page (S-E8, S-E10, S-E11): the notice, the overflow sentence,
   * one line per source and per skill, and a button per action. A repost after
   * an action updates this same card, so the page keeps its place.
   */
  function showSkillsPage(m) {
    flushToolBuffer();
    const card = openSkillsPageCard || document.createElement('div');
    if (!openSkillsPageCard) {
      card.className = 'card skills-page';
      log.appendChild(card);
      openSkillsPageCard = card;
    }
    card.textContent = '';
    card.classList.remove('answered');

    const h = document.createElement('h3');
    h.textContent = String(m.title || 'Skills');
    const close = document.createElement('button');
    close.className = 'skills-close';
    close.type = 'button';
    close.title = 'Close';
    close.setAttribute('aria-label', 'Close');
    close.addEventListener('click', () => { closeSkillsPage(); });
    h.appendChild(close);
    card.appendChild(h);

    for (const line of Array.isArray(m.lines) ? m.lines : []) {
      const d = document.createElement('div');
      const text = String(line);
      d.className = text.charAt(0) === ' ' ? 'sp-line sp-note' : 'sp-line';
      d.textContent = text.replace(/^ +/, '');
      card.appendChild(d);
    }

    const actions = document.createElement('div');
    actions.className = 'actions';
    const list = Array.isArray(m.actions) ? m.actions : [];
    for (const action of list) {
      if (!action || !action.kind) { continue; }
      const b = document.createElement('button');
      if (action.kind !== 'enable' && action.kind !== 'import') { b.className = 'no'; }
      b.textContent = String(action.label || action.kind);
      b.addEventListener('click', () => {
        const send = { kind: String(action.kind), scope: String(action.scope || ''),
                       source: String(action.source || '') };
        if (action.typed !== undefined) { send.typed = String(action.typed); }
        if (action.command !== undefined) { send.command = String(action.command); }
        if (action.folder !== undefined) { send.folder = String(action.folder); }
        // Box 2: a Revoke names the stored pattern, not a catalog skill.
        if (action.pattern !== undefined) { send.pattern = String(action.pattern); }
        vsapi.postMessage({ type: 'skills-page-answer', action: send });
      });
      actions.appendChild(b);
    }
    if (actions.children.length > 0) { card.appendChild(actions); }
    scroll();
  }

  function closeSkillsPage() {
    vsapi.postMessage({ type: 'skills-page-close' });
    if (openSkillsPageCard) {
      openSkillsPageCard.classList.add('answered');
      const actions = openSkillsPageCard.querySelector('.actions');
      if (actions) actions.remove();
      openSkillsPageCard = null;
    }
  }

  function dismissSkillsPage() {
    if (openSkillsPageCard) {
      openSkillsPageCard.classList.add('answered');
      const actions = openSkillsPageCard.querySelector('.actions');
      if (actions) actions.remove();
      openSkillsPageCard = null;
    }
  }

  /**
   * Box 2 (2026-12-03): a skill asks to use its allowed-tools without a card.
   * Core owns every word — the title, the body and the three options, in its
   * order; the first is the default. Message and conversation are consent,
   * Keep asking is a refusal, and the × or Esc dismisses without declining the
   * conversation. A reload re-posts the card, so it is drawn fresh, never
   * reused from a detached node.
   */
  function showSkillsGrant(m) {
    flushToolBuffer();
    const card = document.createElement('div');
    card.className = 'card skills-grant';
    card.dataset.skill = String(m.skill || '');

    const h = document.createElement('h3');
    h.textContent = String(m.title || '');
    const close = document.createElement('button');
    close.className = 'skills-close';
    close.type = 'button';
    close.title = 'Dismiss';
    close.setAttribute('aria-label', 'Dismiss');
    close.addEventListener('click', () => answerSkillsGrant('dismiss'));
    h.appendChild(close);
    card.appendChild(h);

    const body = document.createElement('div');
    body.className = 'skills-body';
    body.textContent = String(m.body || '');
    card.appendChild(body);

    // Box 2 (2026-12-03): the whole-shell caution. Core owns the words and the
    // host sends them; the icon is the page's — a sized triangle on the
    // sentence's baseline, in the theme's warning colour, with the tooltip.
    if (m.warning) {
      const warn = document.createElement('div');
      warn.className = 'sg-warn';
      const icon = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
      icon.setAttribute('class', 'sg-warn-icon');
      icon.setAttribute('viewBox', '0 0 16 16');
      icon.setAttribute('width', '14');
      icon.setAttribute('height', '14');
      icon.setAttribute('role', 'img');
      icon.setAttribute('aria-label', String(m.warningTooltip || ''));
      const tip = document.createElementNS('http://www.w3.org/2000/svg', 'title');
      tip.textContent = String(m.warningTooltip || '');
      icon.appendChild(tip);
      const tri = document.createElementNS('http://www.w3.org/2000/svg', 'path');
      tri.setAttribute('d', 'M8 2 14.4 13.4H1.6Z');
      tri.setAttribute('fill', 'none');
      tri.setAttribute('stroke', 'currentColor');
      tri.setAttribute('stroke-width', '1.3');
      tri.setAttribute('stroke-linejoin', 'round');
      icon.appendChild(tri);
      const stem = document.createElementNS('http://www.w3.org/2000/svg', 'path');
      stem.setAttribute('d', 'M8 6v4');
      stem.setAttribute('stroke', 'currentColor');
      stem.setAttribute('stroke-width', '1.6');
      stem.setAttribute('stroke-linecap', 'round');
      icon.appendChild(stem);
      const dot = document.createElementNS('http://www.w3.org/2000/svg', 'circle');
      dot.setAttribute('cx', '8');
      dot.setAttribute('cy', '12.2');
      dot.setAttribute('r', '0.9');
      dot.setAttribute('fill', 'currentColor');
      icon.appendChild(dot);
      warn.appendChild(icon);
      const note = document.createElement('span');
      note.className = 'sg-warn-text';
      note.textContent = String(m.warning);
      warn.appendChild(note);
      card.appendChild(warn);
    }

    const actions = document.createElement('div');
    actions.className = 'actions';
    const values = ['message', 'conversation', 'keep'];
    const options = Array.isArray(m.options) ? m.options : [];
    for (let i = 0; i < options.length && i < values.length; i++) {
      const b = document.createElement('button');
      if (i > 0) b.className = 'no';
      b.dataset.value = values[i];
      b.textContent = String(options[i]);
      b.addEventListener('click', () => answerSkillsGrant(values[i]));
      actions.appendChild(b);
    }
    card.appendChild(actions);

    // Only the newest card stays live, the rule every card here follows.
    if (openSkillsGrantCard) { openSkillsGrantCard.classList.add('answered'); }
    openSkillsGrantCard = card;
    log.appendChild(card);
    scroll();
  }

  /** An answer closes the card; the host prints core's line after it. */
  function answerSkillsGrant(value) {
    const card = openSkillsGrantCard;
    if (!card) return;
    openSkillsGrantCard = null;
    card.classList.add('answered');
    const actions = card.querySelector('.actions');
    if (actions) actions.remove();
    vsapi.postMessage({ type: 'skills-grant-answer', value });
  }

  /** The host closed the card; an answer to it is now inert. */
  function dismissSkillsGrant() {
    const card = openSkillsGrantCard;
    if (!card) return;
    openSkillsGrantCard = null;
    card.classList.add('answered');
    const actions = card.querySelector('.actions');
    if (actions) actions.remove();
  }

  /**
   * Box 3 (2026-12-04): a skill asks to run its hooks. This is consent to
   * code, so it is asked in every mode and the red stripe is this card's
   * alone. Core owns the title, the body, each hook line, the caution, the
   * foot and the three answers; the page only lays them out. The hook list
   * is the one part that scrolls: the caution and the answers must stay on
   * screen however long the list is. A reload re-posts the card, so it is
   * drawn fresh, never reused from a detached node.
   */
  function showSkillsHooks(m) {
    flushToolBuffer();
    const card = document.createElement('div');
    card.className = 'card skills-hooks';
    card.dataset.skill = String(m.skill || '');

    const h = document.createElement('h3');
    h.textContent = String(m.title || '');
    const close = document.createElement('button');
    close.className = 'skills-close';
    close.type = 'button';
    close.title = 'Dismiss';
    close.setAttribute('aria-label', 'Dismiss');
    close.addEventListener('click', () => answerSkillsHooks('dismiss'));
    h.appendChild(close);
    card.appendChild(h);

    const body = document.createElement('div');
    body.className = 'skills-body';
    body.textContent = String(m.body || '');
    card.appendChild(body);

    // One line per hook: the moment and the command, in core's words.
    const list = document.createElement('div');
    list.className = 'sh-list';
    const lines = Array.isArray(m.lines) ? m.lines : [];
    for (const line of lines) {
      const row = document.createElement('div');
      row.className = 'sh-line';
      row.textContent = String(line);
      list.appendChild(row);
    }
    if (lines.length > 0) card.appendChild(list);

    // The caution: a 14px triangle on the sentence's baseline, in the theme's
    // error colour, with the bold lead core names first.
    const caution = document.createElement('div');
    caution.className = 'sh-caution';
    const icon = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
    icon.setAttribute('class', 'sh-caution-icon');
    icon.setAttribute('viewBox', '0 0 16 16');
    icon.setAttribute('width', '14');
    icon.setAttribute('height', '14');
    icon.setAttribute('role', 'img');
    icon.setAttribute('aria-label', String(m.cautionLead || ''));
    const tri = document.createElementNS('http://www.w3.org/2000/svg', 'path');
    tri.setAttribute('d', 'M8 2 14.4 13.4H1.6Z');
    tri.setAttribute('fill', 'none');
    tri.setAttribute('stroke', 'currentColor');
    tri.setAttribute('stroke-width', '1.3');
    tri.setAttribute('stroke-linejoin', 'round');
    icon.appendChild(tri);
    const stem = document.createElementNS('http://www.w3.org/2000/svg', 'path');
    stem.setAttribute('d', 'M8 6v4');
    stem.setAttribute('stroke', 'currentColor');
    stem.setAttribute('stroke-width', '1.6');
    stem.setAttribute('stroke-linecap', 'round');
    icon.appendChild(stem);
    const dot = document.createElementNS('http://www.w3.org/2000/svg', 'circle');
    dot.setAttribute('cx', '8');
    dot.setAttribute('cy', '12.2');
    dot.setAttribute('r', '0.9');
    dot.setAttribute('fill', 'currentColor');
    icon.appendChild(dot);
    caution.appendChild(icon);
    const cautionText = document.createElement('span');
    cautionText.className = 'sh-caution-text';
    const lead = document.createElement('strong');
    lead.className = 'sh-caution-lead';
    lead.textContent = String(m.cautionLead || '');
    cautionText.appendChild(lead);
    cautionText.appendChild(document.createTextNode(' ' + String(m.cautionBody || '')));
    caution.appendChild(cautionText);
    card.appendChild(caution);

    const foot = document.createElement('div');
    foot.className = 'skills-foot';
    foot.textContent = String(m.foot || '');
    card.appendChild(foot);

    const actions = document.createElement('div');
    actions.className = 'actions';
    const values = ['run', 'session', 'decline'];
    const options = Array.isArray(m.options) ? m.options : [];
    for (let i = 0; i < options.length && i < values.length; i++) {
      const b = document.createElement('button');
      if (i > 0) b.className = 'no';
      b.dataset.value = values[i];
      b.textContent = String(options[i]);
      b.addEventListener('click', () => answerSkillsHooks(values[i]));
      actions.appendChild(b);
    }
    card.appendChild(actions);

    // Only the newest card stays live, the rule every card here follows.
    if (openSkillsHooksCard) { openSkillsHooksCard.classList.add('answered'); }
    openSkillsHooksCard = card;
    log.appendChild(card);
    scroll();
  }

  /** An answer closes the card; the host prints core's line after it. */
  function answerSkillsHooks(value) {
    const card = openSkillsHooksCard;
    if (!card) return;
    openSkillsHooksCard = null;
    card.classList.add('answered');
    const actions = card.querySelector('.actions');
    if (actions) actions.remove();
    vsapi.postMessage({ type: 'skills-hooks-answer', value });
  }

  /** The host closed the card; an answer to it is now inert. */
  function dismissSkillsHooks() {
    const card = openSkillsHooksCard;
    if (!card) return;
    openSkillsHooksCard = null;
    card.classList.add('answered');
    const actions = card.querySelector('.actions');
    if (actions) actions.remove();
  }

  /**
   * D49cg: a spent approval card, rebuilt from the log. It carries the same
   * classes as the live card plus answered, so anything that keys off the class
   * (the field drivers, the render suites) reads it as closed — and it has no
   * actions because there is nothing left to answer.
   */
  function cardDone(t) {
    const card = document.createElement('div');
    card.className = 'card approval-card answered';
    if (t.tool) { card.dataset.tool = String(t.tool); }
    const h = document.createElement('h3');
    card.appendChild(h);
    // D49fr: the record carries the outcome and its time, so a replayed card
    // draws the same mark and the same minute the live one did.
    //
    // D49ft: a record written BEFORE the field existed carries neither, so the
    // outcome is read from the sentence core built — exact suffixes only. The
    // founder reopened a conversation recorded one version earlier and saw no
    // colour at all; without this, every answered card from before today stays
    // plain for as long as it is kept.
    markDecision(card, String(t.title), t.outcome ?? outcomeFromTitle(t.title), t.t);
    const pre = document.createElement('pre');
    pre.innerHTML = diffHtml(String(t.preview));
    card.appendChild(pre);
    log.appendChild(card);
  }

  /** The outcome a pre-D49fr answered heading names, or undefined. */
  function outcomeFromTitle(title) {
    const t = String(title);
    if (t.endsWith(' — allowed for the rest of this session')) return 'session';
    if (t.endsWith(' — allowed')) return 'allowed';
    if (t.endsWith(' — denied')) return 'denied';
    if (t.endsWith(' — cancelled')) return 'cancelled';
    return undefined;
  }

  /**
   * D49fr: how the card was answered — a coloured mark, the sentence core built,
   * and the time at the right end. It replaces a "You" message that read
   * "[allowed]": it claimed the person typed the answer, and it repeated what
   * the heading already said.
   *
   * D49fs: the founder asked for the LAST WORD itself in colour, and only that
   * word. Core builds the sentence as "<heading> — <word>", so the word is
   * split off only when the tail is exactly the word this outcome owes; if a
   * heading ever stops ending that way, the sentence is left plain rather than
   * coloured in the wrong place.
   */
  const OUTCOME_WORD = {
    allowed: 'allowed',
    denied: 'denied',
    cancelled: 'cancelled',
    session: 'allowed for the rest of this session',
  };

  function markDecision(card, text, outcome, ms) {
    const h = card.querySelector('h3');
    if (h === null) return;
    h.textContent = '';
    if (typeof outcome === 'string' && outcome.length > 0) {
      const mark = document.createElement('span');
      mark.className = 'out-mark';
      mark.setAttribute('aria-hidden', 'true');
      mark.textContent = outcome === 'denied' ? '✕'
        : outcome === 'cancelled' ? '–' : '✓';
      h.appendChild(mark);
      card.dataset.outcome = outcome;
    }
    const label = document.createElement('span');
    label.className = 'out-text';
    const sentence = String(text);
    const word = outcome ? OUTCOME_WORD[outcome] : null;
    const at = word ? sentence.lastIndexOf(' — ' + word) : -1;
    if (at !== -1) {
      label.appendChild(document.createTextNode(sentence.slice(0, at + 3)));
      const w = document.createElement('span');
      w.className = 'out-word';
      w.textContent = word;
      label.appendChild(w);
    } else {
      label.textContent = sentence;
    }
    h.appendChild(label);
    if (typeof ms === 'number') {
      const when = new Date(ms);
      const t = document.createElement('span');
      t.className = 'msg-time';
      t.textContent = when.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
      t.title = when.toLocaleString();
      t.setAttribute('datetime', when.toISOString());
      h.appendChild(t);
    }
  }

  function diffHtml(preview) {
    return preview.split('\\n').map((line) => {
      const cls = line.startsWith('+') ? ' class="add"'
                : line.startsWith('-') ? ' class="del"' : '';
      return '<span' + cls + '>' + esc(line) + '</span>';
    }).join('\\n');
  }

  function esc(s) {
    return String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;')
                    .replace(/>/g, '&gt;');
  }

  // D47g: a Role box fits its text plus one line, and the lines the text needs
  // depend on the PANEL WIDTH. Watching width only (not size) is essential:
  // a fit changes the box's own height, and a size-observer would loop on it.
  let roleFitW = window.innerWidth;
  window.addEventListener('resize', () => {
    // 2026-12-18: the composer's cap depends on the viewport height, and
    // crossing 300px switches between auto-grow and the fixed short-pane box.
    fitComposer();
    if (window.innerWidth === roleFitW) { return; }
    roleFitW = window.innerWidth;
    fitAllRoles();
  });

  // Follow new output only while the user is already near the bottom;
  // never yank the view if they scrolled up to read.
  let stick = true;
  log.addEventListener('scroll', () => {
    stick = log.scrollHeight - log.scrollTop - log.clientHeight < 48;
  });
  function scroll() { if (stick) { log.scrollTop = log.scrollHeight; } }
</script>
</body>
</html>`;
}

function getNonce(): string {
  let n = '';
  const chars =
    'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789';
  for (let i = 0; i < 32; i++) {
    n += chars.charAt(Math.floor(Math.random() * chars.length));
  }
  return n;
}
