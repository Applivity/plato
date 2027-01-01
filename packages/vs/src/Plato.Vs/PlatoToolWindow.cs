using System;
using System.Runtime.InteropServices;
using System.Threading.Tasks;
using EnvDTE;
using Microsoft.VisualStudio;
using Microsoft.VisualStudio.Shell;
using Microsoft.VisualStudio.Shell.Interop;
using Plato.Vs.Bridge;
using Plato.Vs.Native;

namespace Plato.Vs
{
    /// <summary>
    /// One dockable Plato window. Hiding keeps the page; closing disposes the
    /// panel, as closing a webview does in the VS Code host. The window owns
    /// its sidecar, so closing it stops only its own agent and archives only
    /// its own chat.
    /// </summary>
    [Guid("47671774-5F5A-46D9-B6BD-AA0236B8E959")]
    public sealed class PlatoToolWindow : ToolWindowPane, IVsWindowFrameNotify3
    {
        private readonly SidecarHost _sidecar;

        public PlatoToolWindow()
            : this(ClaimDefaultSlot())
        {
        }

        private static WindowSlot ClaimDefaultSlot()
        {
            var package = PlatoPackage.Instance
                ?? throw new InvalidOperationException("The Plato package is not initialized.");
            return package.ClaimWindowSlot();
        }

        public PlatoToolWindow(WindowSlot slot)
            : base(null)
        {
            var package = PlatoPackage.Instance
                ?? throw new InvalidOperationException("The Plato package is not initialized.");

            Slot = slot;
            Caption = "Plato " + Slot.Number;
            _sidecar = new SidecarHost(
                package,
                ThreadHelper.JoinableTaskFactory,
                package.ExtensionDirectory,
                Slot.StateId);
            // D49jw: a frame restored before its solution opened has no root
            // yet; its mapping (and saved chat) is read when the root arrives.
            WebViewControl = new PlatoWebViewControl(
                _sidecar,
                Slot.SkipAutoOpen,
                rootPending: Slot.Root == null && Slot.InstanceId >= 0);
            Content = WebViewControl;
            _sidecar.PanelAttention += OnPanelAttention;
            package.RegisterWindow(this);
            package.RememberWindow(Slot);
        }

        internal WindowSlot Slot { get; }

        public PlatoWebViewControl WebViewControl { get; }

        internal SidecarHost Sidecar => _sidecar;

        public Task ShutdownAsync() => _sidecar.StopAsync(true);

        /// <summary>
        /// D49jw: the caption follows the number the restored mapping saved,
        /// once the solution root has arrived and the slot adopted it.
        /// </summary>
        internal void RefreshCaption()
        {
            Caption = "Plato " + Slot.Number;
        }

        /// <summary>
        /// D49ik: an approval or a question card is waiting in this chat and
        /// its pane is not the tab on screen. Flash the taskbar and put the
        /// host's sentence in a main-window info bar whose "Show chat" button
        /// brings this window forward. Nothing here is modal: the Visual
        /// Studio information message is a dialog, so it is never used.
        /// </summary>
        private void OnPanelAttention(string message)
        {
            _ = ThreadHelper.JoinableTaskFactory.RunAsync(async () =>
            {
                await ThreadHelper.JoinableTaskFactory.SwitchToMainThreadAsync();
                try
                {
                    if (string.IsNullOrEmpty(message))
                    {
                        return;
                    }

                    _sidecar.LogNote("attention raised");
                    FlashTaskbar();
                    var package = PlatoPackage.Instance;
                    if (package == null)
                    {
                        return;
                    }

                    var shown = Notices.ShowInfoBar(
                        package,
                        "info",
                        message,
                        new[] { "Show chat" },
                        action =>
                        {
                            if (action == "Show chat")
                            {
                                Reveal();
                            }
                        });
                    if (!shown)
                    {
                        // No info-bar host: the status line still carries the words.
                        Notices.ShowStatus(package, message);
                    }
                }
                catch (Exception error)
                {
                    _sidecar.LogNote(
                        "attention failed: " + error.GetType().Name + ": " + error.Message);
                }
            });
        }

        /// <summary>
        /// D49ik: brings this window's tab to the front (the attention
        /// notice's "Show chat" button).
        /// </summary>
        private void Reveal()
        {
            ThreadHelper.ThrowIfNotOnUIThread();
            try
            {
                // ToolWindowPane.Frame is typed object; the runtime value is
                // the pane's IVsWindowFrame.
                (Frame as IVsWindowFrame)?.Show();
            }
            catch (Exception error)
            {
                _sidecar.LogNote("reveal failed: " + error.GetType().Name + ": " + error.Message);
            }
        }

        /// <summary>
        /// D49ik: flashes the Visual Studio main window's taskbar button
        /// until the window comes to the foreground. The shell names its main
        /// window; the DTE main window handle is the fallback.
        /// </summary>
        private void FlashTaskbar()
        {
            ThreadHelper.ThrowIfNotOnUIThread();
            var handle = IntPtr.Zero;
            if (ServiceProvider.GlobalProvider.GetService(typeof(SVsUIShell)) is IVsUIShell shell
                && shell.GetDialogOwnerHwnd(out var main) == VSConstants.S_OK)
            {
                handle = main;
            }

            if (handle == IntPtr.Zero
                && ServiceProvider.GlobalProvider.GetService(typeof(DTE)) is DTE dte)
            {
                try
                {
                    // EnvDTE.Window.HWnd is an IntPtr in this SDK.
                    handle = dte.MainWindow.HWnd;
                }
                catch (Exception)
                {
                    handle = IntPtr.Zero;
                }
            }

            if (handle != IntPtr.Zero)
            {
                Notices.FlashTaskbar(handle);
            }
        }

        /// <summary>
        /// Activation is what makes a command act on the window the user is
        /// working in. Visual Studio calls this for tab and floating-window
        /// activation; the pane then moves itself to the end of the package's
        /// ordered list, which is where the command target is read from.
        ///
        /// 2026-12-18: the same notification is also the signal that a tab
        /// pane lost or regained its tab. A WPF WebView2 hosts a native child
        /// window (airspace) and Visual Studio keeps a tabbed pane's frame
        /// alive while another tab is in front, so the browser window stayed
        /// above Git Changes and Developer PowerShell. Hide the browser on
        /// every hide reason and show it again on every show reason.
        /// </summary>
        public int OnShow(int fShow)
        {
            ThreadHelper.ThrowIfNotOnUIThread();
            var name = FrameShowName(fShow);
            switch (fShow)
            {
                case (int)__FRAMESHOW.FRAMESHOW_WinShown:
                case (int)__FRAMESHOW.FRAMESHOW_TabActivated:
                case (int)__FRAMESHOW.FRAMESHOW_AutoHideSlideBegin:
                case (int)__FRAMESHOW3.FRAMESHOW_WinActivated:
                // D49la: focus moving into this pane's content is the pane
                // becoming the active one; refresh the occlusion clip and
                // resume the view, like any other activation.
                case (int)__FRAMESHOW4.FRAMESHOW_WinContentGotFocus:
                    _sidecar.LogNote("OnShow " + fShow + " (" + name + ") -> show");
                    PlatoPackage.Instance?.NoteActive(this);
                    WebViewControl?.SetPaneVisible(true, name);
                    break;
                case (int)__FRAMESHOW.FRAMESHOW_WinHidden:
                case (int)__FRAMESHOW.FRAMESHOW_TabDeactivated:
                case (int)__FRAMESHOW2.FRAMESHOW_BeforeWinHidden:
                case (int)__FRAMESHOW2.FRAMESHOW_AutoHideSlideEnd:
                    _sidecar.LogNote("OnShow " + fShow + " (" + name + ") -> hide");
                    WebViewControl?.SetPaneVisible(false, name);
                    break;
                default:
                    _sidecar.LogNote("OnShow " + fShow + " (" + name + ") -> no change");
                    break;
            }

            return VSConstants.S_OK;
        }

        /// <summary>
        /// The names recorded by reflection from Microsoft.VisualStudio.Interop
        /// on the field box (2026-12-18, and again 2027-01-01 for the
        /// focus reasons): __FRAMESHOW carries 0-9, __FRAMESHOW2 adds
        /// BeforeWinHidden=10 and AutoHideSlideEnd=11, __FRAMESHOW3 adds
        /// WinActivated=12, __FRAMESHOW4 adds WinContentGotFocus=13 and
        /// WinContentLostFocus=14, and __FRAMESHOW5 adds
        /// LoadingWindowActivated=15 and LoadingWindowShown=16.
        /// </summary>
        private static string FrameShowName(int fShow)
        {
            switch (fShow)
            {
                case 0: return "WinHidden";
                case 1: return "WinShown";
                case 2: return "TabActivated";
                case 3: return "TabDeactivated";
                case 4: return "WinRestored";
                case 5: return "WinMinimized";
                case 6: return "WinMaximized";
                case 7: return "WinClosed";
                case 8: return "DestroyMultInst";
                case 9: return "AutoHideSlideBegin";
                case 10: return "BeforeWinHidden";
                case 11: return "AutoHideSlideEnd";
                case 12: return "WinActivated";
                case 13: return "WinContentGotFocus";
                case 14: return "WinContentLostFocus";
                case 15: return "LoadingWindowActivated";
                case 16: return "LoadingWindowShown";
                default: return "Reason" + fShow;
            }
        }

        public int OnClose(ref uint pgrfSaveOptions) => VSConstants.S_OK;

        public int OnMove(int x, int y, int w, int h)
        {
            WebViewControl?.NotifyFrameGeometryChanged();
            return VSConstants.S_OK;
        }

        public int OnSize(int x, int y, int w, int h)
        {
            WebViewControl?.NotifyFrameGeometryChanged();
            return VSConstants.S_OK;
        }

        public int OnDockableChange(int fDockable, int x, int y, int w, int h)
        {
            WebViewControl?.NotifyFrameGeometryChanged();
            return VSConstants.S_OK;
        }

        protected override void Dispose(bool disposing)
        {
            if (disposing)
            {
                var package = PlatoPackage.Instance;
                var keepState = VsShellUtilities.ShutdownToken.IsCancellationRequested;
                if (package != null && !keepState)
                {
                    package.ForgetWindow(Slot);
                }

                package?.UnregisterWindow(this);
                var stop = _sidecar.StopAsync(keepState);
                package?.TrackShutdown(stop);
                WebViewControl.Dispose();
            }

            base.Dispose(disposing);
        }
    }
}
