using System;
using System.Collections.Generic;
using System.Runtime.InteropServices;
using System.Text;
using System.Threading.Tasks;
using System.Windows;
using System.Windows.Controls;
using System.Windows.Input;
using System.Windows.Interop;
using System.Windows.Media;
using System.Windows.Threading;
using Microsoft.VisualStudio.Shell;
using Microsoft.VisualStudio.Threading;
using Microsoft.Web.WebView2.Core;
using Microsoft.Web.WebView2.Wpf;
using Newtonsoft.Json;
using Newtonsoft.Json.Linq;
using Plato.Vs.Bridge;
using Plato.Vs.Native;

namespace Plato.Vs
{
    /// <summary>
    /// The chat page in a WebView2, and the bridge that makes the page believe
    /// it is running in a VS Code webview.
    ///
    /// The browser element is created only when this control has a real
    /// surface: loaded, visible, with a non-zero size. Visual Studio can place a
    /// new tool window in more than one host while it docks it, and a WebView2
    /// created early can stay attached to a host that the finished layout
    /// replaces, which leaves a pane that is drawn but empty. If the surface is
    /// ever lost, the control notices and rebuilds the browser element on the
    /// same sidecar, so the conversation survives.
    /// </summary>
    public partial class PlatoWebViewControl : UserControl, IDisposable
    {
        private const string InjectedScript = @"
(function () {
  window.acquireVsCodeApi = function () {
    return {
      postMessage: function (m) { window.chrome.webview.postMessage(m); },
      getState: function () { return undefined; },
      setState: function () { }
    };
  };
  window.chrome.webview.addEventListener('message', function (e) {
    window.dispatchEvent(new MessageEvent('message', { data: e.data }));
  });
})();
";

        private const string HealTestVariable = "PLATO_VS_HEAL_TEST";
        private const string BrowserChildClass = "Chrome_WidgetWin_0";
        private static readonly TimeSpan HealthInterval = TimeSpan.FromSeconds(2);

        // 2026-12-18: the browser window must stay inside the pane. HwndHost
        // bounds and GetWindowRect are physical pixels; a few pixels of
        // rounding at high DPI are not drift.
        private const int BoundsTolerance = 4;
        private const int SwHide = 0;
        private const int SwShowNoActivate = 8;
        private const uint SwpNoZOrder = 0x0004;
        private const uint SwpNoActivate = 0x0010;
        private const uint SwpNoOwnerZOrder = 0x0200;
        private const uint GaRoot = 2;
        private const int RgnDiff = 4;
        private const uint RdwInvalidate = 0x0001;
        private const uint RdwAllChildren = 0x0080;
        private const uint RdwUpdateNow = 0x0100;
        private const uint RdwFrame = 0x0400;

        // 2026-12-18: a WebView2 native child window draws above all WPF
        // content in its Visual Studio window (airspace). Visual Studio does
        // not send the pane an OnShow event when another tool window's
        // auto-hide flyout slides over a pinned pane, so check the WPF tree at
        // a few points inside the pane.
        //
        // D49la: while another visual covers part of the pane, clip the
        // browser child to the part the visual does not cover with a window
        // region, instead of hiding the whole child. An auto-hide flyout
        // covers only a strip of a pinned pane (a bottom flyout the lower
        // rows, a right flyout the right columns); hiding the whole child
        // turned the rest of the pane white until the flyout went away.
        private static readonly TimeSpan OcclusionInterval = TimeSpan.FromMilliseconds(120);
        private static readonly Point[] OcclusionSamples =
        {
            new Point(0.5, 0.5),
            new Point(0.1, 0.1), new Point(0.9, 0.1),
            new Point(0.1, 0.9), new Point(0.9, 0.9),
            new Point(0.1, 0.5), new Point(0.9, 0.5),
            new Point(0.5, 0.1), new Point(0.5, 0.9),
        };

        private readonly JoinableTaskFactory _jtf;
        private readonly TaskCompletionSource<bool> _surface =
            new TaskCompletionSource<bool>(TaskCreationOptions.RunContinuationsAsynchronously);

        // 2026-12-18: one ordered path for every message to the page. The
        // sidecar writes on its reader thread; the pump moves messages onto
        // the UI thread and the outbox delivers them in order once the page is
        // ready, visible and awake. Nothing overtakes a pending message.
        private readonly object _incomingGate = new object();
        private readonly Queue<string> _incomingPosts = new Queue<string>();
        private readonly List<string> _outbox = new List<string>();

        private Task? _initialize;
        private Task? _opening;
        private readonly SidecarHost _sidecar;
        private WebView2? _webView;
        private DispatcherTimer? _health;
        private string? _pendingHtml;
        private string? _lastHtml;
        private bool _coreReady;
        private bool _navigated;
        private bool _disposed;
        private bool _rebuilding;
        private bool? _browserChildrenVisible;
        private int _browserChildCount = -1;
        private bool _chatOpenRequested;
        private readonly bool _skipAutoOpen;
        private readonly bool _rootPending;
        private int _misses;
        private int _faultsInjected;
        private bool _postPumpScheduled;
        private bool _drainingOutbox;
        private int _navigationGeneration;
        private bool _paneHidden;
        private bool? _reportedPaneVisible;
        private bool _restoreFocusOnShow;
        private bool _focusRestorePending;
        private bool _focusRestoreInFlight;
        private string _focusIdBeforeHide = "";
        private bool _suspendRequested;
        private Task? _suspendTask;
        private bool _boundsResyncScheduled;
        private DispatcherTimer? _occlusionWatch;
        private bool _occluded;
        private readonly List<DependencyObject> _occluders = new List<DependencyObject>();
        private bool _focusWasInBrowser;
        private readonly List<RECT> _occludedRects = new List<RECT>();
        private bool _clipApplied;
        private string _clipNote = "";
        private string _occlusionTrace = "";

        internal PlatoWebViewControl(
            SidecarHost sidecar,
            bool skipAutoOpen = false,
            bool rootPending = false)
        {
            InitializeComponent();
            _sidecar = sidecar;
            _skipAutoOpen = skipAutoOpen;
            _rootPending = rootPending;
            _jtf = ThreadHelper.JoinableTaskFactory;
            Loaded += OnLoaded;
            Unloaded += OnUnloaded;
            SizeChanged += OnSurfaceChanged;
            IsVisibleChanged += OnVisibilityChanged;
        }

        /// <summary>
        /// Loaded, visible and big enough to draw. A pane that is a hidden tab
        /// is deliberately not ready: its browser is created when it is shown.
        /// </summary>
        private bool SurfaceReady =>
            IsLoaded && IsVisible && ActualWidth > 0 && ActualHeight > 0;

        private void OnLoaded(object sender, RoutedEventArgs e)
        {
            _sidecar.LogNote(
                "control loaded (paneHidden=" + _paneHidden +
                ", coreReady=" + _coreReady +
                ", core=" + (_webView?.CoreWebView2 != null) + ")");
            NoteSurface();
            if (!SurfaceReady)
            {
                _ = WaitForSurfaceAsync();
            }

            // A Visual Studio tab switch or dock drag unloads and reloads the
            // WPF control while the WebView2 core stays alive. That is not a
            // new page: reattach the browser and keep the DOM, draft, scroll
            // and sidecar. Only a genuinely missing core is rebuilt.
            if (_coreReady && !_paneHidden && _webView?.CoreWebView2 == null)
            {
                _ = RebuildAsync("the browser core was gone after the control loaded again");
                return;
            }

            if (_coreReady && !_paneHidden)
            {
                EnsureResumed();
                RefreshOcclusion();
                SetBrowserChildrenVisible(true);
                ScheduleBoundsResync();
                DrainOutbox();
                if (_focusRestorePending && _webView != null)
                {
                    ScheduleFocusRestore(_webView);
                }
            }

            if (!_chatOpenRequested)
            {
                _chatOpenRequested = true;
                if (_skipAutoOpen)
                {
                    // D49jw: a frame restored before the solution loaded has
                    // no root yet; the package opens it when the root arrives.
                    _sidecar.LogNote(_rootPending
                        ? "restored pane is waiting for its solution root"
                        : "restored pane is waiting for an explicit open");
                }
                else
                {
                    _ = OpenChatGuardedAsync();
                }
            }
        }

        private void OnUnloaded(object sender, RoutedEventArgs e)
        {
            _sidecar.LogNote(
                "control unloaded (paneHidden=" + _paneHidden +
                ", coreReady=" + _coreReady +
                ", visible=" + IsVisible + ")");
        }

        private void OnSurfaceChanged(object sender, SizeChangedEventArgs e) => NoteSurface();

        private void OnVisibilityChanged(object sender, DependencyPropertyChangedEventArgs e) => NoteSurface();

        private void NoteSurface()
        {
            if (SurfaceReady)
            {
                _surface.TrySetResult(true);
            }
        }

        /// <summary>
        /// D49ik: tells the sidecar whether this pane is the tab on screen.
        /// The shared host asks the panel whether it is active before it
        /// raises an attention notice, and the Visual Studio shim's panel
        /// answers from this. A send before the sidecar runs is dropped; the
        /// start of the chat reports the state again (force).
        /// </summary>
        private void ReportPaneVisible(bool visible, bool force = false)
        {
            ThreadHelper.ThrowIfNotOnUIThread();
            if (!force && _reportedPaneVisible == visible)
            {
                return;
            }

            var sidecar = _sidecar;
            if (sidecar == null || !sidecar.IsRunning)
            {
                _reportedPaneVisible = null;
                return;
            }

            _reportedPaneVisible = visible;
            _ = sidecar.NotifyAsync("panel.visible", new { visible }).ContinueWith(
                task => { _ = task.Exception; },
                TaskContinuationOptions.OnlyOnFaulted);
        }

        private async Task WaitForSurfaceAsync()
        {
            while (!_disposed && !SurfaceReady)
            {
                await Task.Delay(100);
            }

            _surface.TrySetResult(true);
        }

        /* --------------------------------------------------- pane visibility */

        /// <summary>
        /// Shows or hides the pane's browser on tab and frame changes
        /// (PlatoToolWindow.OnShow). A WPF WebView2 hosts a native child
        /// window; in a tab group the frame stays alive while another tab is
        /// in front, so the child window was drawn above Git Changes and
        /// Developer PowerShell. Hiding does not unload the control and does
        /// not navigate: draft text and scroll position stay in the DOM.
        /// </summary>
        public void SetPaneVisible(bool visible, string reason)
        {
            ThreadHelper.ThrowIfNotOnUIThread();
            if (_disposed)
            {
                return;
            }

            ReportPaneVisible(visible);
            var view = _webView;
            if (!visible)
            {
                var alreadyHidden = _paneHidden;
                if (!alreadyHidden)
                {
                    _restoreFocusOnShow = view != null &&
                        (view.IsKeyboardFocusWithin || view.IsFocused || IsKeyboardFocusWithin);
                    _focusRestorePending = false;
                    _focusIdBeforeHide = "";
                    if (view != null && _coreReady)
                    {
                        _ = CaptureFocusBeforeHideAsync(view, _navigationGeneration);
                    }
                }

                _paneHidden = true;
                _occluded = false;
                _occluders.Clear();
                _occludedRects.Clear();
                _clipNote = "";
                _focusWasInBrowser = false;
                if (alreadyHidden)
                {
                    SetBrowserChildrenVisible(false);
                    return;
                }

                _sidecar.LogNote("pane hidden (" + reason + ")");
                Visibility = Visibility.Collapsed;
                if (view != null)
                {
                    view.Visibility = Visibility.Collapsed;
                }

                SetBrowserChildrenVisible(false);
                if (view != null && _coreReady)
                {
                    // Hold outgoing messages until the suspend attempt settles,
                    // so a message cannot be posted into a WebView that is
                    // about to sleep (and lost there).
                    _suspendRequested = true;
                    if (_suspendTask == null || _suspendTask.IsCompleted)
                    {
                        _suspendTask = SuspendForHiddenPaneAsync();
                    }
                }
                else
                {
                    _suspendRequested = false;
                }

                return;
            }

            var wasHidden = _paneHidden;
            _paneHidden = false;
            _sidecar.LogNote("pane shown (" + reason + ")" + (wasHidden ? "" : " (already visible)"));
            Visibility = Visibility.Visible;
            if (view != null)
            {
                view.Visibility = Visibility.Visible;
            }

            NoteSurface();
            if (view != null)
            {
                RefreshOcclusion();
                SetBrowserChildrenVisible(true);
            }

            var pendingSuspend = _suspendTask;
            if (pendingSuspend == null || pendingSuspend.IsCompleted)
            {
                _suspendTask = null;
                EnsureResumed();
                _suspendRequested = false;
                DrainOutbox();
            }
            // Otherwise the suspend continuation sees _paneHidden false, wakes
            // the view if it was suspended, releases the outbox and clears the
            // flag.

            ScheduleBoundsResync();
            if (_restoreFocusOnShow && !_focusRestorePending && view != null)
            {
                _restoreFocusOnShow = false;
                try
                {
                    view.Focus();
                    Keyboard.Focus(view);
                }
                catch (Exception error)
                {
                    _sidecar.LogNote("focus restore failed: " + error.GetType().Name + ": " + error.Message);
                }
            }
            else if (!wasHidden)
            {
                ScheduleBoundsResync();
            }
            else
            {
                _restoreFocusOnShow = false;
            }

            if (_focusRestorePending && view != null)
            {
                ScheduleFocusRestore(view);
            }

            // A second chance for the outbox once WPF's layout and WebView2's
            // IsVisibleChanged have settled (Resume is immediate, but a very
            // fast tab switch can race the wake-up).
            Dispatcher.BeginInvoke(new Action(() =>
            {
                if (_disposed || _paneHidden)
                {
                    return;
                }

                EnsureResumed();
                DrainOutbox();
                RefreshOcclusion();
            }), DispatcherPriority.Background);
        }

        private void EnsureResumed()
        {
            ThreadHelper.ThrowIfNotOnUIThread();
            var core = _webView?.CoreWebView2;
            if (core == null)
            {
                return;
            }

            try
            {
                if (core.IsSuspended)
                {
                    core.Resume();
                    _sidecar.LogNote("view resumed");
                }
            }
            catch (Exception error)
            {
                _sidecar.LogNote("view resume failed: " + error.GetType().Name + ": " + error.Message);
            }
        }

        /// <summary>
        /// A hidden tab keeps its DOM, but the browser selects its first control
        /// when the pane is focused again. Remember the element the user was in
        /// so the page focus and keyboard input return to it.
        /// </summary>
        private async Task CaptureFocusBeforeHideAsync(WebView2 view, int generation)
        {
            try
            {
                var core = view.CoreWebView2;
                if (core == null)
                {
                    return;
                }

                var result = await core.ExecuteScriptAsync(
                    "(function () { var a = document.activeElement; return a && a.id ? a.id : ''; })()");
                await _jtf.SwitchToMainThreadAsync();
                if (_disposed || generation != _navigationGeneration)
                {
                    return;
                }

                var id = JsonConvert.DeserializeObject<string>(result) ?? "";
                if (id.Length == 0)
                {
                    return;
                }

                _focusIdBeforeHide = id;
                _focusRestorePending = true;
                _sidecar.LogNote("focus to restore after show: " + id);
                if (!_paneHidden && _webView != null)
                {
                    ScheduleFocusRestore(_webView);
                }
            }
            catch (Exception error)
            {
                _sidecar.LogNote("focus capture failed: " + error.GetType().Name + ": " + error.Message);
            }
        }

        private void ScheduleFocusRestore(WebView2 view)
        {
            ThreadHelper.ThrowIfNotOnUIThread();
            var generation = _navigationGeneration;
            Dispatcher.BeginInvoke(new Action(() =>
            {
                if (_disposed || _paneHidden || !_focusRestorePending || _focusRestoreInFlight ||
                    generation != _navigationGeneration || !ReferenceEquals(_webView, view))
                {
                    return;
                }

                _ = RestoreFocusAsync(view, generation);
            }), DispatcherPriority.Background);
        }

        private async Task RestoreFocusAsync(WebView2 view, int generation)
        {
            if (_focusRestoreInFlight)
            {
                return;
            }

            _focusRestoreInFlight = true;
            try
            {
                var core = view.CoreWebView2;
                if (core == null)
                {
                    return;
                }

                var id = _focusIdBeforeHide;
                if (id.Length == 0)
                {
                    _focusRestorePending = false;
                    return;
                }

                try
                {
                    view.Focus();
                    Keyboard.Focus(view);
                }
                catch (Exception)
                {
                    // The script below still restores the page focus.
                }

                var script =
                    "(function () { var el = document.getElementById(" + JsonConvert.SerializeObject(id) +
                    "); if (!el) { return 'missing'; } try { el.focus(); if (typeof el.setSelectionRange === 'function' && " +
                    "typeof el.value === 'string') { var n = el.value.length; el.setSelectionRange(n, n); } " +
                    "return document.activeElement && document.activeElement.id ? document.activeElement.id : ''; } " +
                    "catch (e) { return ''; } })()";
                var result = await core.ExecuteScriptAsync(script);
                await _jtf.SwitchToMainThreadAsync();
                if (_disposed || generation != _navigationGeneration)
                {
                    return;
                }

                var active = JsonConvert.DeserializeObject<string>(result) ?? "";
                if (active == id)
                {
                    _focusRestorePending = false;
                    _sidecar.LogNote("view focus restored to " + id);
                }
                else if (active == "missing")
                {
                    _focusRestorePending = false;
                    _sidecar.LogNote("focus element no longer on the page: " + id);
                }
            }
            catch (Exception error)
            {
                _sidecar.LogNote("focus restore script failed: " + error.GetType().Name + ": " + error.Message);
            }
            finally
            {
                try
                {
                    await _jtf.SwitchToMainThreadAsync();
                }
                catch (Exception)
                {
                    // Shutting down.
                }

                _focusRestoreInFlight = false;
            }
        }

        /// <summary>
        /// Memory while hidden: a sleeping tab (TrySuspendAsync) pauses script
        /// timers and lets the OS reclaim the renderer's memory. The page
        /// keeps its DOM and resumes without a reload. Any failure (for
        /// example the controller still being visible) is logged and the page
        /// simply stays live. Outgoing posts are held in the outbox while the
        /// attempt is in flight and while the view sleeps.
        /// </summary>
        private async Task SuspendForHiddenPaneAsync()
        {
            try
            {
                // Let WPF's IsVisibleChanged reach WebView2Controller.IsVisible
                // first: TrySuspendAsync requires an invisible controller.
                await Dispatcher.Yield(DispatcherPriority.Background);
                await _jtf.SwitchToMainThreadAsync();
                var view = _webView;
                var core = view?.CoreWebView2;
                if (_disposed || !_paneHidden || view == null || core == null)
                {
                    _suspendTask = null;
                    if (!_disposed && !_paneHidden)
                    {
                        EnsureResumed();
                        _suspendRequested = false;
                        DrainOutbox();
                    }

                    return;
                }

                if (core.IsSuspended)
                {
                    _sidecar.LogNote("view already suspended while pane hidden");
                    return;
                }

                bool suspended;
                try
                {
                    suspended = await core.TrySuspendAsync();
                }
                catch (Exception error)
                {
                    _sidecar.LogNote("view suspend skipped: " + error.GetType().Name + ": " + error.Message);
                    await _jtf.SwitchToMainThreadAsync();
                    _suspendTask = null;
                    if (!_disposed && _paneHidden)
                    {
                        _suspendRequested = false;
                        DrainOutbox();
                    }

                    return;
                }

                await _jtf.SwitchToMainThreadAsync();
                _suspendTask = null;
                if (_disposed)
                {
                    return;
                }

                if (!_paneHidden)
                {
                    // Shown again while TrySuspendAsync ran: wake the view and
                    // release everything queued while it was asleep.
                    if (suspended || (view.CoreWebView2?.IsSuspended ?? false))
                    {
                        EnsureResumed();
                        _sidecar.LogNote("view resumed after late suspend");
                    }

                    _suspendRequested = false;
                    DrainOutbox();
                    return;
                }

                if (suspended)
                {
                    _sidecar.LogNote("view suspended while pane hidden");
                }
                else
                {
                    _sidecar.LogNote("view suspend declined by WebView2; page stays live");
                    _suspendRequested = false;
                    DrainOutbox();
                }
            }
            catch (Exception error)
            {
                _sidecar.LogNote("view suspend failed: " + error.GetType().Name + ": " + error.Message);
                try
                {
                    await _jtf.SwitchToMainThreadAsync();
                }
                catch (Exception)
                {
                    // Shutting down.
                }

                _suspendTask = null;
                _suspendRequested = false;
                if (!_disposed)
                {
                    DrainOutbox();
                }
            }
        }

        private void SetBrowserChildrenVisible(bool visible)
        {
            ThreadHelper.ThrowIfNotOnUIThread();
            var host = GetBrowserHostHandle();
            if (host == IntPtr.Zero)
            {
                return;
            }

            var count = 0;
            if (visible)
            {
                VisitBrowserChildren(host, child =>
                {
                    ShowWindow(child, SwShowNoActivate);
                    count += 1;
                    return true;
                });
                // The occlusion clip follows the shown children, so a pane
                // shown again while a flyout is still over it stays clipped.
                ApplyClipToBrowserChildren();
            }
            else
            {
                var wasClipped = _clipApplied;
                VisitBrowserChildren(host, child =>
                {
                    if (wasClipped)
                    {
                        SetWindowRgn(child, IntPtr.Zero, true);
                    }

                    ShowWindow(child, SwHide);
                    count += 1;
                    return true;
                });
                _clipApplied = false;
            }

            if (_browserChildrenVisible != visible || _browserChildCount != count)
            {
                _browserChildrenVisible = visible;
                _browserChildCount = count;
                _sidecar.LogNote(
                    "browser child " + (visible ? "shown" : "hidden") + " (count " + count + ")");
            }
        }

        /// <summary>
        /// The native window that hosts this control's browser element. Every
        /// geometry call is scoped to it: the Visual Studio main window also
        /// contains the browsers of every other Plato pane.
        /// </summary>
        private IntPtr GetBrowserHostHandle()
        {
            ThreadHelper.ThrowIfNotOnUIThread();
            var view = _webView;
            if (view == null)
            {
                return IntPtr.Zero;
            }

            try
            {
                return view.Handle;
            }
            catch (Exception)
            {
                return IntPtr.Zero;
            }
        }

        /// <summary>
        /// Visits the direct Chrome_WidgetWin_0 children of this browser's
        /// HwndHost window. The visitor returns false to stop enumeration.
        /// </summary>
        private static void VisitBrowserChildren(IntPtr host, Func<IntPtr, bool> visit)
        {
            if (host == IntPtr.Zero)
            {
                return;
            }

            EnumChildWindows(host, (child, _) =>
            {
                if (GetParent(child) != host || ClassOf(child) != BrowserChildClass)
                {
                    return true;
                }

                return visit(child);
            }, IntPtr.Zero);
        }

        internal async Task OpenChatGuardedAsync()
        {
            try
            {
                await OpenChatAsync();
            }
            catch (Exception error)
            {
                await _jtf.SwitchToMainThreadAsync();
                if (_disposed)
                {
                    return;
                }

                var package = PlatoPackage.Instance;
                if (package != null)
                {
                    _sidecar.LogNote(
                        "automatic chat open failed: " + error.GetType().Name + ": " + error.Message);
                    Notices.ShowStatus(package, error.Message);
                }
            }
        }

        public Task InitializeAsync() => _initialize ??= InitializeCoreAsync();

        private async Task InitializeCoreAsync()
        {
            if (_disposed)
            {
                return;
            }

            await _surface.Task;
            if (_disposed)
            {
                return;
            }

            var package = PlatoPackage.Instance
                ?? throw new InvalidOperationException("The Plato package is not initialized.");

            await _jtf.SwitchToMainThreadAsync();
            if (_disposed)
            {
                return;
            }

            var environment = await package.GetWebViewEnvironmentAsync();
            if (_disposed)
            {
                return;
            }

            ThemeService.Initialize();
            await CreateViewAsync(environment);
            if (_disposed)
            {
                return;
            }

            ThemeService.Changed += OnThemeChanged;
            if (package.Solutions != null)
            {
                package.Solutions.RootChanged += OnSolutionChanged;
            }

            _sidecar.WebviewHtml += OnWebviewHtml;
            _sidecar.WebviewPost += OnWebviewPost;
            _sidecar.PanelDisposed += OnPanelDisposed;
            _sidecar.Exited += OnSidecarExited;

            _coreReady = true;
            StartHealthCheck();
            StartOcclusionWatch();
            InjectFaultIfAsked();

            if (_pendingHtml != null)
            {
                Navigate(_pendingHtml);
                _pendingHtml = null;
            }
            else if (_sidecar.LastHtml != null)
            {
                Navigate(_sidecar.LastHtml);
            }
        }

        /// <summary>
        /// Creates the browser element and binds the page events. Called once at
        /// startup and again on every rebuild; everything it sets up belongs to
        /// that one element.
        /// </summary>
        private async Task CreateViewAsync(CoreWebView2Environment environment)
        {
            if (_disposed)
            {
                return;
            }

            await _jtf.SwitchToMainThreadAsync();
            if (_disposed)
            {
                return;
            }

            var view = new WebView2
            {
                HorizontalAlignment = HorizontalAlignment.Stretch,
                VerticalAlignment = VerticalAlignment.Stretch,
                Visibility = _paneHidden ? Visibility.Collapsed : Visibility.Visible,
            };
            view.DefaultBackgroundColor = ThemeService.WebViewBackground();
            _webView = view;
            Host.Children.Add(view);

            await view.EnsureCoreWebView2Async(environment);
            if (_disposed || !ReferenceEquals(_webView, view))
            {
                if (ReferenceEquals(_webView, view))
                {
                    DetachView();
                }

                return;
            }

            var core = view.CoreWebView2;
            await core.AddScriptToExecuteOnDocumentCreatedAsync(InjectedScript);
            if (_disposed || !ReferenceEquals(_webView, view))
            {
                if (ReferenceEquals(_webView, view))
                {
                    DetachView();
                }

                return;
            }

            core.WebMessageReceived += OnWebMessageReceived;
            core.NavigationStarting += OnNavigationStarting;
            core.NavigationCompleted += OnNavigationCompleted;
            core.NewWindowRequested += OnNewWindowRequested;
            core.ProcessFailed += OnProcessFailed;
            core.Settings.IsStatusBarEnabled = false;
            core.Settings.AreDefaultContextMenusEnabled = true;
            core.Settings.AreDevToolsEnabled = true;
            _navigated = false;
        }

        /// <summary>
        /// Replaces the browser element on the same sidecar. The conversation
        /// lives in the sidecar, so a rebuild redraws it; it does not restart
        /// the agent or archive the chat.
        /// </summary>
        private async Task RebuildAsync(string reason)
        {
            if (_disposed || _rebuilding || !_coreReady)
            {
                return;
            }

            _rebuilding = true;
            try
            {
                var package = PlatoPackage.Instance;
                if (package == null)
                {
                    return;
                }

                var environment = await package.GetWebViewEnvironmentAsync();
                await _jtf.SwitchToMainThreadAsync();
                if (_disposed)
                {
                    return;
                }

                _sidecar.LogNote("view rebuilt: " + reason);
                DetachView();
                await CreateViewAsync(environment);
                if (_disposed)
                {
                    return;
                }

                InjectFaultIfAsked();
                if (_lastHtml != null)
                {
                    Navigate(_lastHtml);
                }
                else if (_sidecar.LastHtml != null)
                {
                    Navigate(_sidecar.LastHtml);
                }
            }
            catch (Exception error)
            {
                _sidecar.LogNote(
                    "view rebuild failed (" + reason + "): " +
                    error.GetType().FullName + ": " + error.Message);
            }
            finally
            {
                _rebuilding = false;
            }
        }

        private void DetachView()
        {
            var view = _webView;
            _webView = null;
            _navigated = false;
            _misses = 0;
            _suspendTask = null;
            _suspendRequested = false;
            _boundsResyncScheduled = false;
            _focusRestorePending = false;
            _occluded = false;
            _occluders.Clear();
            _occludedRects.Clear();
            _clipNote = "";
            _clipApplied = false;
            _focusWasInBrowser = false;
            _browserChildrenVisible = null;
            _browserChildCount = -1;
            if (view == null)
            {
                return;
            }

            try
            {
                var core = view.CoreWebView2;
                if (core != null)
                {
                    core.WebMessageReceived -= OnWebMessageReceived;
                    core.NavigationStarting -= OnNavigationStarting;
                    core.NavigationCompleted -= OnNavigationCompleted;
                    core.NewWindowRequested -= OnNewWindowRequested;
                    core.ProcessFailed -= OnProcessFailed;
                }
            }
            catch (Exception)
            {
                // The element is being thrown away; a missing core is expected.
            }

            Host.Children.Remove(view);
            try
            {
                view.Dispose();
            }
            catch (Exception)
            {
                // Same: disposal of a broken element must not stop the rebuild.
            }
        }

        /// <summary>
        /// Shows the chat. Starts the sidecar when it is not running and lets
        /// the existing IDE host create or reveal its panel.
        /// </summary>
        public async Task OpenChatAsync()
        {
            if (_disposed)
            {
                return;
            }

            var existing = _opening;
            if (existing != null)
            {
                await existing;
                return;
            }

            var task = OpenChatCoreAsync();
            _opening = task;
            try
            {
                await task;
            }
            finally
            {
                if (ReferenceEquals(_opening, task))
                {
                    _opening = null;
                }
            }
        }

        private async Task OpenChatCoreAsync()
        {
            if (_disposed)
            {
                return;
            }

            await _surface.Task;
            if (_disposed)
            {
                return;
            }

            await InitializeAsync();
            if (_disposed)
            {
                return;
            }

            var package = PlatoPackage.Instance
                ?? throw new InvalidOperationException("The Plato package is not initialized.");
            await _jtf.SwitchToMainThreadAsync();
            if (_disposed)
            {
                return;
            }

            var root = package.Solutions?.GetRoot();
            if (string.IsNullOrEmpty(root))
            {
                _sidecar.LogNote("open chat skipped: no solution or folder is open");
                Notices.ShowStatus(package, "Open a solution or folder first.");
                return;
            }

            package.BindWindow(this, root!);
            await _sidecar.StartAsync(root!);
            if (_disposed)
            {
                return;
            }

            // D49ik: the sidecar is running now, so it learns whether this
            // pane is the tab on screen before the chat can ask for attention.
            ReportPaneVisible(!_paneHidden, force: true);
            await _sidecar.RequestAsync("command", new { command = "plato.openChat" }, TimeSpan.FromSeconds(30));
        }

        private void Navigate(string html)
        {
            _lastHtml = html;
            var view = _webView;
            if (!_coreReady || view == null)
            {
                _pendingHtml = html;
                return;
            }

            _navigationGeneration++;
            _focusRestorePending = false;
            // A replacement navigation starts a new page. Messages still
            // queued for the page it replaces belong to that page; the new
            // page asks for its own state when it is ready. The very first
            // navigation keeps what arrived before the page existed.
            if (_navigationGeneration > 1)
            {
                _outbox.Clear();
            }

            _navigated = false;
            view.NavigateToString(html);
        }

        private void OnWebviewHtml(string html)
        {
            _ = _jtf.RunAsync(async () =>
            {
                await _jtf.SwitchToMainThreadAsync();
                if (!_disposed)
                {
                    Navigate(html);
                }
            });
        }

        /* ------------------------------------------------------ page posts */

        private void OnWebviewPost(JToken message)
        {
            var json = message.ToString(Formatting.None);
            var schedule = false;
            lock (_incomingGate)
            {
                _incomingPosts.Enqueue(json);
                if (!_postPumpScheduled)
                {
                    _postPumpScheduled = true;
                    schedule = true;
                }
            }

            if (!schedule)
            {
                return;
            }

            _ = _jtf.RunAsync(async () =>
            {
                try
                {
                    await _jtf.SwitchToMainThreadAsync();
                    PumpIncomingPosts();
                }
                catch (Exception error)
                {
                    _sidecar.LogNote("post pump failed: " + error.GetType().Name + ": " + error.Message);
                    lock (_incomingGate)
                    {
                        _postPumpScheduled = false;
                    }
                }
            });
        }

        /// <summary>Moves the sidecar's posts into the outbox on the UI thread.</summary>
        private void PumpIncomingPosts()
        {
            ThreadHelper.ThrowIfNotOnUIThread();
            while (true)
            {
                List<string>? batch = null;
                lock (_incomingGate)
                {
                    if (_disposed)
                    {
                        _incomingPosts.Clear();
                        _postPumpScheduled = false;
                        return;
                    }

                    if (_incomingPosts.Count == 0)
                    {
                        _postPumpScheduled = false;
                        break;
                    }

                    batch = new List<string>(_incomingPosts);
                    _incomingPosts.Clear();
                }

                _outbox.AddRange(batch);
                DrainOutbox();
            }
        }

        /// <summary>
        /// Sends queued messages in order. A message posted while one is
        /// already waiting always queues behind it. A failed post is logged
        /// and dropped; the page is rebuilt on the next health miss if it is
        /// really gone.
        /// </summary>
        private void DrainOutbox(bool allowBeforeReady = false)
        {
            ThreadHelper.ThrowIfNotOnUIThread();
            if (_drainingOutbox || _disposed)
            {
                return;
            }

            _drainingOutbox = true;
            try
            {
                while (_outbox.Count > 0 && CanDeliverToPage(allowBeforeReady))
                {
                    var core = _webView?.CoreWebView2;
                    if (core == null)
                    {
                        break;
                    }

                    var json = _outbox[0];
                    _outbox.RemoveAt(0);
                    try
                    {
                        core.PostWebMessageAsJson(json);
                    }
                    catch (Exception error)
                    {
                        _sidecar.LogNote("post to page failed: " + error.GetType().Name + ": " + error.Message);
                    }
                }
            }
            finally
            {
                _drainingOutbox = false;
            }
        }

        private bool CanDeliverToPage(bool allowBeforeReady)
        {
            if (_disposed || !_coreReady || _paneHidden || _suspendRequested)
            {
                return false;
            }

            if (!allowBeforeReady && !_navigated)
            {
                return false;
            }

            var core = _webView?.CoreWebView2;
            if (core == null)
            {
                return false;
            }

            try
            {
                return !core.IsSuspended;
            }
            catch (Exception)
            {
                return false;
            }
        }

        private void QueuePostToPage(string json)
        {
            ThreadHelper.ThrowIfNotOnUIThread();
            _outbox.Add(json);
            DrainOutbox();
        }

        /* ------------------------------------------------------ navigation */

        private ulong _navigationId;

        private void OnNavigationStarting(object? sender, CoreWebView2NavigationStartingEventArgs e)
        {
            if (ReferenceEquals(sender, _webView?.CoreWebView2))
            {
                _navigationId = e.NavigationId;
                // D49ij: the page sends every link through open-external, so
                // the chat page never navigates. This is the backstop for a
                // stray web navigation: cancel it and hand the address to the
                // browser. The page itself is NavigateToString (about:blank).
                if (Links.IsWeb(e.Uri))
                {
                    e.Cancel = true;
                    _sidecar.LogNote("navigation cancelled (web link handed to the browser)");
                    var url = e.Uri;
                    _ = Task.Run(() => Links.Open(url));
                }
            }
        }

        private void OnNavigationCompleted(object? sender, CoreWebView2NavigationCompletedEventArgs e)
        {
            if (!ReferenceEquals(sender, _webView?.CoreWebView2))
            {
                return;
            }

            // A completion for a navigation this control already replaced is
            // not the page's outcome.
            if (e.NavigationId != _navigationId)
            {
                return;
            }

            if (!e.IsSuccess)
            {
                // A failed navigation is not a ready page: leave _navigated
                // false so queued messages wait, and leave the evidence in
                // the window log.
                _sidecar.LogNote(
                    "navigation failed: " + e.WebErrorStatus +
                    " (HTTP " + e.HttpStatusCode + ", navigation " + e.NavigationId + ")");
                _navigated = false;
                return;
            }

            var generation = _navigationGeneration;
            var navigationId = e.NavigationId;
            _ = FinishNavigationAsync(generation, navigationId);
        }

        /// <summary>
        /// Applies the theme, then sends everything queued for this page before
        /// marking it ready. Awaiting the script runs on the UI thread in
        /// between; messages posted during that await join the outbox and are
        /// sent in order by the final drain.
        /// </summary>
        private async Task FinishNavigationAsync(int generation, ulong navigationId)
        {
            await _jtf.SwitchToMainThreadAsync();
            var view = _webView;
            if (_disposed || !_coreReady || generation != _navigationGeneration ||
                navigationId != _navigationId || view?.CoreWebView2 == null)
            {
                return;
            }

            view.DefaultBackgroundColor = ThemeService.WebViewBackground();
            var colors = ThemeService.Read();
            var json = JsonConvert.SerializeObject(colors);
            try
            {
                await view.CoreWebView2.ExecuteScriptAsync(
                    "(function (c) { for (var k in c) { document.documentElement.style.setProperty(k, c[k]); } })(" +
                    json +
                    ");");
            }
            catch (Exception error)
            {
                _sidecar.LogNote("theme script failed: " + error.GetType().Name + ": " + error.Message);
            }

            await _jtf.SwitchToMainThreadAsync();
            if (_disposed || generation != _navigationGeneration ||
                navigationId != _navigationId ||
                !ReferenceEquals(_webView, view) || view.CoreWebView2 == null)
            {
                return;
            }

            // Pending posts flush before the page counts as ready.
            DrainOutbox(true);
            _navigated = true;
            DrainOutbox();
            _sidecar.LogNote("page navigation completed");
        }

        private async Task ApplyThemeAsync()
        {
            await _jtf.SwitchToMainThreadAsync();
            var view = _webView;
            if (_disposed || !_coreReady || view?.CoreWebView2 == null)
            {
                return;
            }

            view.DefaultBackgroundColor = ThemeService.WebViewBackground();
            var colors = ThemeService.Read();
            var json = JsonConvert.SerializeObject(colors);
            try
            {
                await view.CoreWebView2.ExecuteScriptAsync(
                    "(function (c) { for (var k in c) { document.documentElement.style.setProperty(k, c[k]); } })(" +
                    json +
                    ");");
            }
            catch (Exception error)
            {
                _sidecar.LogNote("theme script failed: " + error.GetType().Name + ": " + error.Message);
            }
        }

        private void OnWebMessageReceived(object? sender, CoreWebView2WebMessageReceivedEventArgs e)
        {
            // A page message is proof the user is working in this window, even
            // if the frame notification has not arrived yet.
            _ = _jtf.RunAsync(async () =>
            {
                await _jtf.SwitchToMainThreadAsync();
                PlatoPackage.Instance?.NoteActive(this);
            });

            var sidecar = _sidecar;
            if (sidecar == null)
            {
                return;
            }

            JToken message;
            try
            {
                message = JToken.Parse(e.WebMessageAsJson);
            }
            catch (JsonException)
            {
                return;
            }

            _ = sidecar.NotifyAsync("webview.message", new { message });
        }

        private void OnNewWindowRequested(object? sender, CoreWebView2NewWindowRequestedEventArgs e)
        {
            // The page has no external windows, and a new window would bypass
            // the single-page lifecycle the host depends on.
            e.Handled = true;
        }

        /// <summary>
        /// A browser process died or stopped answering (bug 6, 2026-12-18).
        /// Log what happened and rebuild the element on the same sidecar; the
        /// sidecar and the run live outside the browser and survive. A GPU,
        /// utility or sandbox helper exit does not take the page with it, so
        /// those are logged and left to recover by themselves.
        /// </summary>
        private void OnProcessFailed(object? sender, CoreWebView2ProcessFailedEventArgs e)
        {
            var kind = e.ProcessFailedKind;
            _sidecar.LogNote(
                "browser process failed: kind=" + kind +
                " reason=" + e.Reason +
                " exit=" + e.ExitCode +
                " process=" + (e.ProcessDescription ?? string.Empty));
            var rebuild =
                kind == CoreWebView2ProcessFailedKind.BrowserProcessExited ||
                kind == CoreWebView2ProcessFailedKind.RenderProcessExited ||
                kind == CoreWebView2ProcessFailedKind.RenderProcessUnresponsive ||
                kind == CoreWebView2ProcessFailedKind.FrameRenderProcessExited;
            if (!rebuild || _disposed)
            {
                return;
            }

            _ = _jtf.RunAsync(async () =>
            {
                await _jtf.SwitchToMainThreadAsync();
                if (_disposed || !ReferenceEquals(sender, _webView?.CoreWebView2))
                {
                    return;
                }

                await RebuildAsync("browser process failed (" + kind + ")");
            });
        }

        private void OnThemeChanged()
        {
            _ = ApplyThemeAsync();
            var sidecar = _sidecar;
            if (sidecar != null)
            {
                _ = sidecar.NotifyAsync("theme.changed", new { });
            }
        }

        private void OnSolutionChanged()
        {
            ThreadHelper.ThrowIfNotOnUIThread();
            // 2026-12-09: the empty root is sent too. It used to be skipped,
            // so after a solution closed the sidecar kept the old folder and
            // a send or an Add to Chat still acted on it. The shared host now
            // treats an empty root as no folder and answers with its notice.
            var root = PlatoPackage.Instance?.Solutions?.GetRoot() ?? string.Empty;
            _ = _sidecar.RequestAsync("solution.changed", new { root }, TimeSpan.FromSeconds(10));
        }

        private void OnPanelDisposed()
        {
            // The host disposed the panel. A new Open Chat creates another one.
            _navigated = false;
        }

        private void OnSidecarExited(int code)
        {
            _ = _jtf.RunAsync(async () =>
            {
                await _jtf.SwitchToMainThreadAsync();
                if (_disposed || !_coreReady || _webView?.CoreWebView2 == null)
                {
                    return;
                }

                QueuePostToPage(JsonConvert.SerializeObject(new
                {
                    type = "error",
                    // D49iq: the copy audit's one sentence for a stopped sidecar.
                    text = "Plato stopped. Run a Plato command to start it again.",
                }));
            });
        }

        /* ----------------------------------------------------------- occlusion */

        private void StartOcclusionWatch()
        {
            if (_occlusionWatch != null || _disposed)
            {
                return;
            }

            _occlusionWatch = new DispatcherTimer { Interval = OcclusionInterval };
            _occlusionWatch.Tick += (_, __) => OcclusionTick();
            _occlusionWatch.Start();
        }

        private void OcclusionTick()
        {
            if (_disposed || !_coreReady || _paneHidden || !SurfaceReady)
            {
                return;
            }

            RefreshOcclusion();
        }

        /// <summary>
        /// D49la: while another WPF visual (an auto-hide flyout, for example)
        /// covers part of this pane, clips only this pane's browser child to
        /// the part that is still visible, and lifts the clip and repaints
        /// the browser when the visual is gone. The pane stays visible and
        /// awake: its DOM, draft and scroll position are untouched, and
        /// nothing reloads, rebuilds or suspends.
        /// </summary>
        private void RefreshOcclusion()
        {
            ThreadHelper.ThrowIfNotOnUIThread();
            if (_disposed || _paneHidden || !_coreReady || !SurfaceReady)
            {
                return;
            }

            var view = _webView;
            if (view == null || view.CoreWebView2 == null)
            {
                return;
            }

            if (!IsVsWindowActive())
            {
                return;
            }

            var occluders = FindOccludingVisuals();
            var covers = new List<RECT>();
            foreach (var occluder in occluders)
            {
                if (TryGetVisualScreenBounds(occluder, out var bounds))
                {
                    covers.Add(bounds);
                }
                else if (_occlusionTrace.Length > 0)
                {
                    _occlusionTrace += " [no bounds for " + occluder.GetType().Name + "]";
                }
            }

            if (covers.Count > 0)
            {
                if (_occluded && SameRects(covers, _occludedRects))
                {
                    return;
                }

                var entering = !_occluded;
                _occluded = true;
                _occluders.Clear();
                _occluders.AddRange(occluders);
                if (entering)
                {
                    _focusWasInBrowser = FocusIsInBrowser(GetBrowserHostHandle(), view);
                }

                _occludedRects.Clear();
                _occludedRects.AddRange(covers);
                var note = DescribeOcclusion(occluders, covers) +
                    (_occlusionTrace.Length > 0 ? "; " + _occlusionTrace : "");
                if (entering)
                {
                    _clipNote = note;
                    _sidecar.LogNote("browser clipped: another panel covers part of the pane (" + note + ")");
                }
                else if (note != _clipNote)
                {
                    _clipNote = note;
                    _sidecar.LogNote("browser clip moved: another panel covers part of the pane (" + note + ")");
                }

                ApplyClipToBrowserChildren();
                return;
            }

            if (!_occluded)
            {
                return;
            }

            _occluded = false;
            var previous = new List<DependencyObject>(_occluders);
            _occluders.Clear();
            _occludedRects.Clear();
            _clipNote = "";
            _sidecar.LogNote("browser unclipped: another panel is no longer over the pane");
            ApplyClipToBrowserChildren();
            RestoreOcclusionFocus(view, previous);
        }

        private static bool SameRects(List<RECT> a, List<RECT> b)
        {
            if (a.Count != b.Count)
            {
                return false;
            }

            for (var i = 0; i < a.Count; i += 1)
            {
                if (a[i].Left != b[i].Left || a[i].Top != b[i].Top ||
                    a[i].Right != b[i].Right || a[i].Bottom != b[i].Bottom)
                {
                    return false;
                }
            }

            return true;
        }

        private static string DescribeOcclusion(
            List<DependencyObject> occluders,
            List<RECT> covers)
        {
            var parts = new List<string>();
            for (var i = 0; i < covers.Count && i < occluders.Count; i += 1)
            {
                var rect = covers[i];
                parts.Add(
                    occluders[i].GetType().Name + " " +
                    (rect.Right - rect.Left) + "x" + (rect.Bottom - rect.Top) +
                    " at " + rect.Left + "," + rect.Top);
            }

            return string.Join("; ", parts);
        }

        /// <summary>
        /// D49la: clips every browser child window to the part of its client
        /// area that no other panel covers, or lifts the clip when nothing
        /// covers the pane. The window keeps its size, so the page viewport,
        /// layout, DOM and scroll position do not change; only the pixels
        /// under the covering panel are cut out.
        /// </summary>
        private void ApplyClipToBrowserChildren()
        {
            ThreadHelper.ThrowIfNotOnUIThread();
            var host = GetBrowserHostHandle();
            if (host == IntPtr.Zero)
            {
                return;
            }

            var clipping = _occluded && _occludedRects.Count > 0;
            var wasClipped = _clipApplied;
            var applied = false;
            VisitBrowserChildren(host, child =>
            {
                if (clipping)
                {
                    if (ClipChildToUncoveredArea(child))
                    {
                        applied = true;
                    }
                }
                else if (wasClipped)
                {
                    SetWindowRgn(child, IntPtr.Zero, true);
                    RepaintBrowserChild(child);
                }

                return true;
            });
            _clipApplied = clipping && applied;
        }

        /// <summary>
        /// Sets the child's window region to its whole client area minus the
        /// covered rectangles. Returns false when nothing covers the child.
        /// </summary>
        private bool ClipChildToUncoveredArea(IntPtr child)
        {
            ThreadHelper.ThrowIfNotOnUIThread();
            if (!TryGetClientRectInScreen(child, out var client))
            {
                return false;
            }

            var width = client.Right - client.Left;
            var height = client.Bottom - client.Top;
            if (width <= 0 || height <= 0)
            {
                return false;
            }

            var region = CreateRectRgn(0, 0, width, height);
            if (region == IntPtr.Zero)
            {
                return false;
            }

            var covered = false;
            foreach (var rect in _occludedRects)
            {
                var left = Math.Max(rect.Left, client.Left) - client.Left;
                var top = Math.Max(rect.Top, client.Top) - client.Top;
                var right = Math.Min(rect.Right, client.Right) - client.Left;
                var bottom = Math.Min(rect.Bottom, client.Bottom) - client.Top;
                if (right <= left || bottom <= top)
                {
                    continue;
                }

                covered = true;
                var hole = CreateRectRgn(left, top, right, bottom);
                if (hole != IntPtr.Zero)
                {
                    CombineRgn(region, region, hole, RgnDiff);
                    DeleteObject(hole);
                }
            }

            if (!covered)
            {
                DeleteObject(region);
                if (_clipApplied)
                {
                    SetWindowRgn(child, IntPtr.Zero, true);
                    RepaintBrowserChild(child);
                }

                return false;
            }

            // SetWindowRgn takes ownership of the region on success.
            SetWindowRgn(child, region, true);
            RepaintBrowserChild(child);
            return true;
        }

        /// <summary>
        /// Makes the child repaint after its region changed, so the newly
        /// visible part of the page is drawn at once instead of staying
        /// blank until something else invalidates it.
        /// </summary>
        private static void RepaintBrowserChild(IntPtr child)
        {
            InvalidateRect(child, IntPtr.Zero, true);
            RedrawWindow(
                child,
                IntPtr.Zero,
                IntPtr.Zero,
                RdwInvalidate | RdwAllChildren | RdwUpdateNow | RdwFrame);
        }

        private bool IsVsWindowActive()
        {
            ThreadHelper.ThrowIfNotOnUIThread();
            var window = Window.GetWindow(this);
            if (window != null && window.IsActive)
            {
                return true;
            }

            var source = PresentationSource.FromVisual(this) as HwndSource;
            if (source == null || source.Handle == IntPtr.Zero)
            {
                return false;
            }

            var foreground = GetForegroundWindow();
            if (foreground == IntPtr.Zero)
            {
                return false;
            }

            if (foreground == source.Handle)
            {
                return true;
            }

            var ours = GetAncestor(source.Handle, GaRoot);
            return ours != IntPtr.Zero && GetAncestor(foreground, GaRoot) == ours;
        }

        /// <summary>
        /// D49la: returns the visible panels from other branches of the tree
        /// that cover a sample point inside this pane. Each result is the
        /// highest ancestor of the hit visual whose rendered bounds still
        /// contain the point (see OccludingPanelFor): for an auto-hide flyout
        /// that is the flyout itself (AutoHideHwndContentControl), so its
        /// bounds are the visible flyout and not the dock, the auto-hide
        /// channel or the whole window. An empty list means nothing is over
        /// the pane.
        /// </summary>
        private List<DependencyObject> FindOccludingVisuals()
        {
            ThreadHelper.ThrowIfNotOnUIThread();
            _occlusionTrace = "";
            var found = new List<DependencyObject>();
            var root = (PresentationSource.FromVisual(this) as HwndSource)?.RootVisual as Visual;
            if (root == null)
            {
                return found;
            }

            var width = ActualWidth;
            var height = ActualHeight;
            if (width <= 0 || height <= 0)
            {
                return found;
            }

            GeneralTransform transform;
            try
            {
                transform = TransformToAncestor(root);
            }
            catch (Exception)
            {
                return found;
            }

            foreach (var sample in OcclusionSamples)
            {
                Point point;
                try
                {
                    point = transform.Transform(new Point(width * sample.X, height * sample.Y));
                }
                catch (Exception)
                {
                    return found;
                }

                HitTestResult? hit;
                try
                {
                    hit = VisualTreeHelper.HitTest(root, point);
                }
                catch (Exception)
                {
                    return found;
                }

                var visual = hit?.VisualHit;
                if (visual == null || IsOwnBranchOrAncestor(visual))
                {
                    continue;
                }

                var panel = OccludingPanelFor(visual, root, point);
                if (!found.Contains(panel))
                {
                    if (_occlusionTrace.Length == 0)
                    {
                        _occlusionTrace = TraceHit(visual, panel, root, point);
                    }

                    found.Add(panel);
                }
            }

            return found;
        }

        /// <summary>
        /// One line for the log: the sample point that hit another panel,
        /// the visual under it and its first ancestors with render sizes, up
        /// to the panel that covers the pane.
        /// </summary>
        private static string TraceHit(
            DependencyObject visual,
            DependencyObject panel,
            Visual root,
            Point point)
        {
            var text = new StringBuilder();
            try
            {
                var screen = root.PointToScreen(point);
                text.Append("hit ").Append(visual.GetType().Name)
                    .Append(" at ").Append((int)screen.X).Append(',').Append((int)screen.Y);
            }
            catch (Exception)
            {
                text.Append("hit ").Append(visual.GetType().Name);
            }

            var node = visual;
            for (var depth = 0; node != null && depth < 8; depth += 1)
            {
                text.Append(" <- ").Append(node.GetType().Name);
                if (node is UIElement element)
                {
                    text.Append('[').Append((int)element.RenderSize.Width)
                        .Append('x').Append((int)element.RenderSize.Height).Append(']');
                }

                if (ReferenceEquals(node, panel))
                {
                    text.Append(" (panel)");
                    break;
                }

                node = ParentOf(node);
            }

            return text.ToString();
        }

        /// <summary>
        /// D49la: the visible panel that covers the hit point: the highest
        /// ancestor of the hit visual whose rendered bounds still contain the
        /// point, without crossing into this control's own branch or a layer
        /// that spans the whole Visual Studio window.
        ///
        /// An auto-hide flyout is laid out on a Canvas inside the bottom
        /// auto-hide channel (a 27 px strip). The channel's layout bounds do
        /// not contain the flyout, so walking up by containment stops at the
        /// flyout itself (the AutoHideHwndContentControl, 1588x300) and not at
        /// the channel the branch under DockRoot would have named.
        /// </summary>
        private DependencyObject OccludingPanelFor(
            DependencyObject visual,
            Visual root,
            Point rootPoint)
        {
            ThreadHelper.ThrowIfNotOnUIThread();
            if (!(visual is Visual))
            {
                return visual;
            }

            Point screen;
            try
            {
                screen = root.PointToScreen(rootPoint);
            }
            catch (Exception)
            {
                return visual;
            }

            var own = new HashSet<DependencyObject>();
            for (var current = (DependencyObject)this; current != null; current = ParentOf(current))
            {
                own.Add(current);
            }

            RECT window = new RECT();
            var source = PresentationSource.FromVisual(this) as HwndSource;
            if (source != null && source.Handle != IntPtr.Zero)
            {
                GetWindowRect(source.Handle, out window);
            }

            var panel = visual;
            var node = visual;
            for (var parent = ParentOf(node); parent != null; parent = ParentOf(parent))
            {
                if (own.Contains(parent) || !TryGetVisualScreenBounds(parent, out var bounds))
                {
                    break;
                }

                if (!ContainsPoint(bounds, screen))
                {
                    break;
                }

                if (window.Right > window.Left && CoversWholeWindow(bounds, window))
                {
                    break;
                }

                panel = parent;
                node = parent;
            }

            return panel;
        }

        private static bool ContainsPoint(RECT rect, Point point) =>
            point.X >= rect.Left && point.X <= rect.Right &&
            point.Y >= rect.Top && point.Y <= rect.Bottom;

        private static bool CoversWholeWindow(RECT rect, RECT window) =>
            rect.Left <= window.Left + BoundsTolerance &&
            rect.Top <= window.Top + BoundsTolerance &&
            rect.Right >= window.Right - BoundsTolerance &&
            rect.Bottom >= window.Bottom - BoundsTolerance;

        /// <summary>
        /// The visual's bounds in physical screen pixels, the same unit as
        /// GetWindowRect and GetClientRect on the browser child.
        /// </summary>
        private bool TryGetVisualScreenBounds(DependencyObject node, out RECT rect)
        {
            ThreadHelper.ThrowIfNotOnUIThread();
            rect = new RECT();
            var visual = node as Visual;
            if (visual == null)
            {
                return false;
            }

            Rect local;
            if (node is UIElement element)
            {
                local = new Rect(0, 0, element.RenderSize.Width, element.RenderSize.Height);
            }
            else
            {
                try
                {
                    local = VisualTreeHelper.GetContentBounds(visual);
                }
                catch (Exception)
                {
                    return false;
                }
            }

            if (local.Width <= 0 || local.Height <= 0)
            {
                return false;
            }

            try
            {
                var root = (PresentationSource.FromVisual(this) as HwndSource)?.RootVisual as Visual;
                if (root == null)
                {
                    return false;
                }

                GeneralTransform transform = visual.TransformToAncestor(root);
                Rect bounds = transform.TransformBounds(local);
                Point topLeft = root.PointToScreen(bounds.TopLeft);
                Point bottomRight = root.PointToScreen(bounds.BottomRight);
                rect = new RECT
                {
                    Left = (int)Math.Floor(Math.Min(topLeft.X, bottomRight.X)),
                    Top = (int)Math.Floor(Math.Min(topLeft.Y, bottomRight.Y)),
                    Right = (int)Math.Ceiling(Math.Max(topLeft.X, bottomRight.X)),
                    Bottom = (int)Math.Ceiling(Math.Max(topLeft.Y, bottomRight.Y)),
                };
                return rect.Right > rect.Left && rect.Bottom > rect.Top;
            }
            catch (Exception)
            {
                rect = new RECT();
                return false;
            }
        }

        private bool IsOwnBranchOrAncestor(DependencyObject node) =>
            IsDescendantOrSelf(node, this) || IsDescendantOrSelf(this, node);

        private static bool IsDescendantOrSelf(DependencyObject? node, DependencyObject? ancestor)
        {
            if (node == null || ancestor == null)
            {
                return false;
            }

            for (var current = node; current != null; current = ParentOf(current))
            {
                if (ReferenceEquals(current, ancestor))
                {
                    return true;
                }
            }

            return false;
        }

        private static DependencyObject? ParentOf(DependencyObject node)
        {
            try
            {
                if (node is Visual || node is System.Windows.Media.Media3D.Visual3D)
                {
                    return VisualTreeHelper.GetParent(node);
                }

                return LogicalTreeHelper.GetParent(node);
            }
            catch (Exception)
            {
                return null;
            }
        }

        private bool FocusIsInBrowser(IntPtr host, WebView2 view)
        {
            try
            {
                if (view.IsKeyboardFocusWithin || view.IsFocused || IsKeyboardFocusWithin)
                {
                    return true;
                }
            }
            catch (Exception)
            {
                // Fall through to the native focus check.
            }

            if (host == IntPtr.Zero)
            {
                return false;
            }

            var root = GetAncestor(host, GaRoot);
            for (var current = GetFocus(); current != IntPtr.Zero; current = GetParent(current))
            {
                if (current == host)
                {
                    return true;
                }

                if (current == root)
                {
                    return false;
                }
            }

            return false;
        }

        /// <summary>
        /// Gives keyboard focus back to the page only when focus is still on
        /// this control or on the visual that covered it. Focus that the user
        /// moved elsewhere (for example, clicking the editor to dismiss the
        /// flyout) is left alone.
        /// </summary>
        private void RestoreOcclusionFocus(WebView2 view, IReadOnlyList<DependencyObject> occluders)
        {
            if (!_focusWasInBrowser)
            {
                return;
            }

            _focusWasInBrowser = false;
            var focused = Keyboard.FocusedElement as DependencyObject;
            if (focused == null)
            {
                return;
            }

            var onOccluder = false;
            foreach (var occluder in occluders)
            {
                if (IsDescendantOrSelf(focused, occluder))
                {
                    onOccluder = true;
                    break;
                }
            }

            if (!IsOwnBranchOrAncestor(focused) && !onOccluder)
            {
                return;
            }

            try
            {
                view.Focus();
                Keyboard.Focus(view);
            }
            catch (Exception)
            {
                // Focus is best effort; the page keeps its state either way.
            }
        }

        /* ------------------------------------------------------------ health */

        private void StartHealthCheck()
        {
            if (_health != null || _disposed)
            {
                return;
            }

            _health = new DispatcherTimer { Interval = HealthInterval };
            _health.Tick += (_, __) => HealthTick();
            _health.Start();
        }

        /// <summary>
        /// A drawn pane whose browser child is gone cannot recover by itself:
        /// the core object still answers, so navigation and posts succeed and
        /// nothing is drawn. Two consecutive misses rebuild the element. A
        /// hidden tab is not checked and not rebuilt; while it is hidden the
        /// browser is meant to be invisible (and may be asleep).
        /// </summary>
        private void HealthTick()
        {
            if (_disposed || _rebuilding || !_coreReady)
            {
                return;
            }

            if (_paneHidden || !IsVisible)
            {
                _misses = 0;
                return;
            }

            if (!SurfaceReady)
            {
                return;
            }

            var core = _webView?.CoreWebView2;
            if (core != null)
            {
                try
                {
                    if (core.IsSuspended)
                    {
                        // The pane is showing, so a sleeping view must wake.
                        EnsureResumed();
                        DrainOutbox();
                        return;
                    }
                }
                catch (Exception)
                {
                    // The check below handles a dead core.
                }
            }

            if (HasBrowserChild())
            {
                _misses = 0;
                if (BrowserBoundsDrifted())
                {
                    ScheduleBoundsResync();
                }

                return;
            }

            _misses += 1;
            if (_misses < 2)
            {
                return;
            }

            _misses = 0;
            _ = RebuildAsync("no browser child under the pane");
        }

        private bool HasBrowserChild()
        {
            ThreadHelper.ThrowIfNotOnUIThread();
            var host = GetBrowserHostHandle();
            if (host == IntPtr.Zero)
            {
                return false;
            }

            if (!TryGetClientRectInScreen(host, out var pane))
            {
                return false;
            }

            var found = false;
            VisitBrowserChildren(host, child =>
            {
                if (!_occluded && !IsWindowVisible(child))
                {
                    return true;
                }

                if (!GetWindowRect(child, out var rect) || !Overlaps(rect, pane))
                {
                    return true;
                }

                found = true;
                return false;
            });
            return found;
        }

        /// <summary>
        /// A window's client area in screen coordinates. This comes from
        /// Win32, so it is the same unit as GetWindowRect at any DPI.
        /// </summary>
        private static bool TryGetClientRectInScreen(IntPtr handle, out RECT rect)
        {
            rect = new RECT();
            if (handle == IntPtr.Zero || !GetClientRect(handle, out var client))
            {
                return false;
            }

            var topLeft = new POINT { X = client.Left, Y = client.Top };
            if (!ClientToScreen(handle, ref topLeft))
            {
                return false;
            }

            var bottomRight = new POINT { X = client.Right, Y = client.Bottom };
            if (!ClientToScreen(handle, ref bottomRight))
            {
                return false;
            }

            rect = new RECT
            {
                Left = topLeft.X,
                Top = topLeft.Y,
                Right = bottomRight.X,
                Bottom = bottomRight.Y,
            };
            return true;
        }

        private static bool Overlaps(RECT a, RECT b) =>
            a.Right > b.Left && a.Left < b.Right && a.Bottom > b.Top && a.Top < b.Bottom;

        private static bool BoundsDiffer(RECT a, RECT b, int tolerance) =>
            Math.Abs(a.Left - b.Left) > tolerance ||
            Math.Abs(a.Top - b.Top) > tolerance ||
            Math.Abs(a.Right - b.Right) > tolerance ||
            Math.Abs(a.Bottom - b.Bottom) > tolerance;

        private bool BrowserBoundsDrifted()
        {
            ThreadHelper.ThrowIfNotOnUIThread();
            var host = GetBrowserHostHandle();
            if (host == IntPtr.Zero)
            {
                return false;
            }

            if (!TryGetClientRectInScreen(host, out var pane))
            {
                return false;
            }

            var drifted = false;
            VisitBrowserChildren(host, child =>
            {
                if (!GetWindowRect(child, out var rect) || !Overlaps(rect, pane))
                {
                    return true;
                }

                if (BoundsDiffer(rect, pane, BoundsTolerance))
                {
                    drifted = true;
                    return false;
                }

                return true;
            });
            return drifted;
        }

        /// <summary>
        /// Called by the tool window's OnMove, OnSize and OnDockableChange
        /// (and after a show): let WPF layout run, then make the native
        /// browser window match the pane again if it is still behind.
        /// </summary>
        internal void NotifyFrameGeometryChanged()
        {
            ThreadHelper.ThrowIfNotOnUIThread();
            if (_disposed || _paneHidden)
            {
                return;
            }

            ScheduleBoundsResync();
        }

        private void ScheduleBoundsResync()
        {
            ThreadHelper.ThrowIfNotOnUIThread();
            if (_disposed || _paneHidden || _boundsResyncScheduled || !SurfaceReady)
            {
                return;
            }

            _boundsResyncScheduled = true;
            Dispatcher.BeginInvoke(new Action(() =>
            {
                _boundsResyncScheduled = false;
                ResyncBrowserBounds();
            }), DispatcherPriority.Background);
        }

        private void ResyncBrowserBounds()
        {
            ThreadHelper.ThrowIfNotOnUIThread();
            if (_disposed || _paneHidden || !_coreReady || !SurfaceReady)
            {
                return;
            }

            var view = _webView;
            if (view == null)
            {
                return;
            }

            try
            {
                InvalidateMeasure();
                InvalidateArrange();
                Host.InvalidateMeasure();
                Host.InvalidateArrange();
                UpdateLayout();
                Host.UpdateLayout();
                view.UpdateLayout();
            }
            catch (Exception error)
            {
                _sidecar.LogNote("layout resync failed: " + error.GetType().Name + ": " + error.Message);
                return;
            }

            var host = GetBrowserHostHandle();
            if (host == IntPtr.Zero)
            {
                return;
            }

            if (!TryGetClientRectInScreen(host, out var pane))
            {
                return;
            }

            SetBrowserChildrenVisible(true);
            VisitBrowserChildren(host, child =>
            {
                if (!GetWindowRect(child, out var rect) || !Overlaps(rect, pane))
                {
                    return true;
                }

                if (!BoundsDiffer(rect, pane, BoundsTolerance))
                {
                    return true;
                }

                var origin = new POINT { X = pane.Left, Y = pane.Top };
                if (ScreenToClient(host, ref origin))
                {
                    SetWindowPos(
                        child,
                        IntPtr.Zero,
                        origin.X,
                        origin.Y,
                        pane.Right - pane.Left,
                        pane.Bottom - pane.Top,
                        SwpNoZOrder | SwpNoActivate | SwpNoOwnerZOrder);
                    _sidecar.LogNote(
                        "browser bounds resynced to " + (pane.Right - pane.Left) + "x" + (pane.Bottom - pane.Top));
                }

                return false;
            });
        }

        /// <summary>
        /// Fault injection for the self-heal path. Read only when the variable
        /// is set, and never set by the product: the value is how many times to
        /// tear the browser child out of a live pane after it draws.
        /// </summary>
        private void InjectFaultIfAsked()
        {
            var asked = Environment.GetEnvironmentVariable(HealTestVariable);
            if (string.IsNullOrEmpty(asked))
            {
                return;
            }

            if (!int.TryParse(asked, out var times) || times <= 0)
            {
                times = 1;
            }

            if (_faultsInjected >= times)
            {
                return;
            }

            _faultsInjected += 1;
            var timer = new DispatcherTimer { Interval = TimeSpan.FromSeconds(3) };
            timer.Tick += (_, __) =>
            {
                timer.Stop();
                if (_disposed)
                {
                    return;
                }

                var host = GetBrowserHostHandle();
                if (host == IntPtr.Zero)
                {
                    return;
                }

                var target = IntPtr.Zero;
                VisitBrowserChildren(host, child =>
                {
                    target = child;
                    return false;
                });

                if (target != IntPtr.Zero)
                {
                    _sidecar.LogNote("heal test: browser child torn out");
                    DestroyWindow(target);
                }
            };
            timer.Start();
        }

        /* -------------------------------------------------------------- win32 */

        private delegate bool EnumChildProc(IntPtr hWnd, IntPtr lParam);

        [StructLayout(LayoutKind.Sequential)]
        private struct RECT
        {
            public int Left;
            public int Top;
            public int Right;
            public int Bottom;
        }

        [StructLayout(LayoutKind.Sequential)]
        private struct POINT
        {
            public int X;
            public int Y;
        }

        [DllImport("user32.dll")]
        private static extern bool EnumChildWindows(IntPtr parent, EnumChildProc callback, IntPtr lParam);

        [DllImport("user32.dll", CharSet = CharSet.Unicode)]
        private static extern int GetClassName(IntPtr hWnd, StringBuilder buffer, int max);

        [DllImport("user32.dll")]
        private static extern bool GetWindowRect(IntPtr hWnd, out RECT rect);

        [DllImport("user32.dll")]
        private static extern bool GetClientRect(IntPtr hWnd, out RECT rect);

        [DllImport("user32.dll")]
        private static extern bool ClientToScreen(IntPtr hWnd, ref POINT point);

        [DllImport("user32.dll")]
        private static extern bool ScreenToClient(IntPtr hWnd, ref POINT point);

        [DllImport("user32.dll")]
        private static extern bool IsWindowVisible(IntPtr hWnd);

        [DllImport("user32.dll")]
        private static extern bool ShowWindow(IntPtr hWnd, int command);

        [DllImport("user32.dll")]
        private static extern bool SetWindowPos(
            IntPtr hWnd,
            IntPtr insertAfter,
            int x,
            int y,
            int width,
            int height,
            uint flags);

        [DllImport("user32.dll")]
        private static extern IntPtr GetParent(IntPtr hWnd);

        [DllImport("user32.dll")]
        private static extern IntPtr GetForegroundWindow();

        [DllImport("user32.dll")]
        private static extern IntPtr GetAncestor(IntPtr hWnd, uint flags);

        [DllImport("user32.dll")]
        private static extern IntPtr GetFocus();

        [DllImport("user32.dll")]
        private static extern bool DestroyWindow(IntPtr hWnd);

        [DllImport("user32.dll")]
        private static extern int SetWindowRgn(IntPtr hWnd, IntPtr hRgn, bool redraw);

        [DllImport("user32.dll")]
        private static extern bool InvalidateRect(IntPtr hWnd, IntPtr rect, bool erase);

        [DllImport("user32.dll")]
        private static extern bool RedrawWindow(
            IntPtr hWnd,
            IntPtr rect,
            IntPtr region,
            uint flags);

        [DllImport("gdi32.dll")]
        private static extern IntPtr CreateRectRgn(int left, int top, int right, int bottom);

        [DllImport("gdi32.dll")]
        private static extern int CombineRgn(IntPtr dest, IntPtr sourceA, IntPtr sourceB, int mode);

        [DllImport("gdi32.dll")]
        private static extern bool DeleteObject(IntPtr obj);

        private static string ClassOf(IntPtr hWnd)
        {
            var buffer = new StringBuilder(128);
            GetClassName(hWnd, buffer, buffer.Capacity);
            return buffer.ToString();
        }

        public void Dispose()
        {
            if (_disposed)
            {
                return;
            }

            _disposed = true;
            if (_health != null)
            {
                _health.Stop();
                _health = null;
            }

            if (_occlusionWatch != null)
            {
                _occlusionWatch.Stop();
                _occlusionWatch = null;
            }

            ThemeService.Changed -= OnThemeChanged;
            var package = PlatoPackage.Instance;
            if (package?.Solutions != null)
            {
                package.Solutions.RootChanged -= OnSolutionChanged;
            }

            if (_sidecar != null)
            {
                _sidecar.WebviewHtml -= OnWebviewHtml;
                _sidecar.WebviewPost -= OnWebviewPost;
                _sidecar.PanelDisposed -= OnPanelDisposed;
                _sidecar.Exited -= OnSidecarExited;
            }

            lock (_incomingGate)
            {
                _incomingPosts.Clear();
            }

            _outbox.Clear();
            DetachView();
        }
    }
}
