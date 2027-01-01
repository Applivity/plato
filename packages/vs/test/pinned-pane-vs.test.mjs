/**
 * D49la: a pinned Plato pane under an unpinned tool window.
 *
 * The founder saw a pinned pane turn blank (white) while an unpinned tool
 * window was open over part of it, and draw again only when that window went
 * away. The C# shell used to hide the whole browser child window while any
 * other WPF visual covered the pane, so an auto-hide flyout that covers only a
 * strip turned the uncovered rest of the pane white.
 *
 * The behaviour itself is witnessed in the live Windows run (real Visual
 * Studio 2026): the flyout shows in its strip, the uncovered part of the pane
 * keeps showing the chat, and closing the flyout redraws the full pane with
 * the same page (no reload, no lost chat). This test pins the source rules
 * that make it work, so a later edit cannot quietly put the old hide back:
 *   - occlusion clips the browser child with a window region (the pane minus
 *     the covering panel's bounds) instead of hiding the whole child;
 *   - the covering panel is the top-level branch of the covering visual in the
 *     WPF tree, measured in screen pixels;
 *   - lifting the clip resets the region and repaints the browser at once;
 *   - the occlusion path never navigates, rebuilds or suspends the page;
 *   - a tab switch still hides the children, and the frame's content-focus
 *     reason (WinContentGotFocus, new in this Visual Studio) counts as the
 *     pane becoming active, so the clip is refreshed then too.
 */
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = dirname(fileURLToPath(import.meta.url));
const SRC = join(HERE, '..', 'src', 'Plato.Vs');

let failure = null;
try {
  const control = readFileSync(
    join(SRC, 'PlatoWebViewControl.xaml.cs'),
    'utf8',
  );
  const refresh = control.slice(
    control.indexOf('private void RefreshOcclusion()'),
    control.indexOf('private static bool SameRects('),
  );
  assert.ok(refresh.length > 500, 'RefreshOcclusion was found');

  /* 1. Occlusion clips with a window region; it never hides the child. */
  assert.ok(
    refresh.includes('FindOccludingVisuals()') &&
      refresh.includes('TryGetVisualScreenBounds(') &&
      refresh.includes('ApplyClipToBrowserChildren();') &&
      refresh.includes('"browser clipped: another panel covers part of the pane') &&
      refresh.includes('"browser unclipped: another panel is no longer over the pane'),
    'occlusion measures the covering panel and clips the browser, logging clipped/unclipped',
  );
  assert.ok(
    !refresh.includes('SetBrowserChildrenVisible(') &&
      !refresh.includes('ShowWindow('),
    'the occlusion path no longer hides or shows the whole browser child',
  );

  const clip = control.slice(
    control.indexOf('private void ApplyClipToBrowserChildren()'),
    control.indexOf('/* ------------------------------------------------------------ health */'),
  );
  assert.ok(clip.length > 500, 'the clip helpers were found');
  assert.ok(
    clip.includes('private bool ClipChildToUncoveredArea(IntPtr child)') &&
      clip.includes('CreateRectRgn(0, 0, width, height)') &&
      clip.includes('CombineRgn(region, region, hole, RgnDiff)') &&
      clip.includes('SetWindowRgn(child, region, true)'),
    'the child region is its client area minus each covered rectangle',
  );
  assert.ok(
    clip.includes('SetWindowRgn(child, IntPtr.Zero, true)') &&
      clip.includes('RepaintBrowserChild(child);'),
    'lifting the clip resets the window region and repaints the child',
  );
  assert.ok(
    clip.includes('InvalidateRect(child, IntPtr.Zero, true)') &&
      clip.includes('RdwInvalidate | RdwAllChildren | RdwUpdateNow | RdwFrame'),
    'the repaint invalidates and redraws the browser child now, not later',
  );
  assert.ok(
    !clip.includes('ShowWindow(') &&
      !clip.includes('Navigate(') &&
      !clip.includes('RebuildAsync'),
    'clipping keeps the child shown and the page untouched',
  );

  /* 2. The covering panel is the highest ancestor of the hit visual whose
        rendered bounds still contain the hit point, measured in physical
        screen pixels like the child's window rectangles. An auto-hide flyout
        is laid out on a Canvas inside the 27 px auto-hide channel; the
        channel's bounds do not contain the flyout, so the panel is the
        flyout itself, not the channel or the dock. */
  const find = control.slice(
    control.indexOf('private List<DependencyObject> FindOccludingVisuals()'),
    control.indexOf('private bool IsOwnBranchOrAncestor('),
  );
  assert.ok(
    find.includes('VisualTreeHelper.HitTest(root, point)') &&
      find.includes('OccludingPanelFor(visual, root, point)') &&
      find.includes('private DependencyObject OccludingPanelFor(') &&
      find.includes('private bool TryGetVisualScreenBounds(DependencyObject node, out RECT rect)') &&
      find.includes('root.PointToScreen(bounds.TopLeft)') &&
      find.includes('visual.TransformToAncestor(root)'),
    'the occluding panel is measured in screen pixels from the visual tree',
  );
  assert.ok(
    find.includes('own.Contains(parent)') &&
      find.includes('if (!ContainsPoint(bounds, screen))') &&
      find.includes('CoversWholeWindow(bounds, window)'),
    'the walk up stops at this control\'s own line, at an ancestor whose bounds no longer cover the point (the auto-hide channel), and at a window-wide layer',
  );
  assert.ok(
    find.includes('private static bool ContainsPoint(RECT rect, Point point)') &&
      find.includes('rect.Right >= window.Right - BoundsTolerance'),
    'containment and the whole-window guard are part of the panel rule',
  );

  /* 3. A shown pane re-applies the clip; a hidden tab still hides the
        children with SW_HIDE and resets the region first. */
  const visible = control.slice(
    control.indexOf('private void SetBrowserChildrenVisible(bool visible)'),
    control.indexOf('private IntPtr GetBrowserHostHandle()'),
  );
  assert.ok(
    !visible.includes('if (visible && _occluded)') &&
      visible.includes('ApplyClipToBrowserChildren();') &&
      visible.includes('ShowWindow(child, SwShowNoActivate)'),
    'a shown pane keeps its children visible and clipped to the uncovered area',
  );
  assert.ok(
    visible.includes('ShowWindow(child, SwHide)') &&
      visible.includes('SetWindowRgn(child, IntPtr.Zero, true)'),
    'a hidden tab still hides the children, after resetting any clip',
  );
  assert.ok(
    control.includes('RefreshOcclusion();') &&
      control.includes('RestoreOcclusionFocus(view, previous);') &&
      control.includes('if (IsDescendantOrSelf(focused, occluder))'),
    'showing or activating the pane refreshes the clip and restores focus from the covering panel',
  );

  /* 4. The frame's content-focus reason counts as activation. */
  const window = readFileSync(join(SRC, 'PlatoToolWindow.cs'), 'utf8');
  const onShow = window.slice(
    window.indexOf('public int OnShow(int fShow)'),
    window.indexOf('private static string FrameShowName(int fShow)'),
  );
  const showGroup = onShow.slice(0, onShow.indexOf('-> hide'));
  assert.ok(
    showGroup.includes('(int)__FRAMESHOW4.FRAMESHOW_WinContentGotFocus') &&
      showGroup.includes('SetPaneVisible(true, name)'),
    'focus moving into the pane content reactivates the pane (clip refresh, resume)',
  );
  assert.ok(
    !onShow.includes('FRAMESHOW_WinContentLostFocus') &&
      onShow.includes('default:'),
    'content losing focus leaves the pane alone',
  );
  assert.ok(
    window.includes('case 13: return "WinContentGotFocus";') &&
      window.includes('case 14: return "WinContentLostFocus";') &&
      window.includes('case 15: return "LoadingWindowActivated";') &&
      window.includes('case 16: return "LoadingWindowShown";'),
    'the log names the Visual Studio 2026 frame reasons instead of Reason13/Reason14',
  );

  console.log(
    'PASS vs pinned pane: occlusion clips the browser child to the uncovered area and repaints on unclip; content focus reactivates the pane',
  );
} catch (error) {
  failure = error;
}

if (failure !== null) {
  console.error('FAIL vs pinned pane');
  console.error(failure instanceof Error ? failure.stack : failure);
  process.exitCode = 1;
}
