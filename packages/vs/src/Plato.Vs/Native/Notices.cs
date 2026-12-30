using System;
using System.Collections.Generic;
using System.Linq;
using System.Runtime.InteropServices;
using Microsoft.VisualStudio;
using Microsoft.VisualStudio.Imaging;
using Microsoft.VisualStudio.Shell;
using Microsoft.VisualStudio.Shell.Interop;

namespace Plato.Vs.Native
{
    /// <summary>
    /// 2026-12-09: a notice must never block Visual Studio. The WPF message
    /// window this package used for every ui.message is a modal dialog: while
    /// it was open the IDE could not be used, which is the defect this class
    /// replaces for notices. A notice with a button becomes an info bar on the
    /// main window (the shell's own channel: the window stays usable, the bar
    /// carries the button and can be dismissed); a notice without one becomes
    /// a status-bar line. Messages that need a decision — a modal confirmation,
    /// a quick pick, an input box — stay with their own windows.
    /// </summary>
    internal static class Notices
    {
        /// <summary>
        /// Shows the message in the shell's main-window info bar. The returned
        /// task completes when the person clicks an action (its label) or
        /// closes the bar (null). False means the shell offered no host or
        /// factory, so nothing was shown.
        /// </summary>
        public static bool ShowInfoBar(
            IServiceProvider provider,
            string kind,
            string message,
            IReadOnlyList<string> actions,
            Action<string?> done)
        {
            ThreadHelper.ThrowIfNotOnUIThread();
            if (provider.GetService(typeof(SVsShell)) is not IVsShell shell)
            {
                return false;
            }

            // The managed enum of this SDK omits the value; it is
            // VSSPROPID_MainWindowInfoBarHost in vsshell140.h.
            const int MainWindowInfoBarHost = -9080;
            if (shell.GetProperty(MainWindowInfoBarHost, out var hostObject) != VSConstants.S_OK)
            {
                return false;
            }

            if (hostObject is not IVsInfoBarHost host)
            {
                return false;
            }

            if (provider.GetService(typeof(SVsInfoBarUIFactory)) is not IVsInfoBarUIFactory factory)
            {
                return false;
            }

            var image = kind == "error"
                ? KnownMonikers.StatusError
                : kind == "warning"
                    ? KnownMonikers.StatusWarning
                    : KnownMonikers.StatusInformation;
            var buttons = actions
                .Select(label => (IVsInfoBarActionItem)new InfoBarButton(label, label))
                .ToArray();
            var model = new InfoBarModel(
                new[] { new InfoBarTextSpan(message, false, false, false) },
                buttons,
                image,
                isCloseButtonVisible: true);
            var element = factory.CreateInfoBar(model);
            if (element == null)
            {
                return false;
            }

            element.Advise(new Sink(done, element), out _);
            host.AddInfoBar(element);
            return true;
        }

        /// <summary>
        /// A pure-text notice: the status bar line. No window is created, so
        /// the person keeps working.
        /// </summary>
        public static void ShowStatus(IServiceProvider provider, string message)
        {
            ThreadHelper.ThrowIfNotOnUIThread();
            if (provider.GetService(typeof(SVsStatusbar)) is IVsStatusbar bar)
            {
                bar.SetText("Plato: " + message);
            }
        }

        // FLASHW_ALL flashes the caption and the taskbar button;
        // FLASHW_TIMERNOFG keeps flashing until the window is in the foreground.
        private const uint FlashAll = 0x00000003;
        private const uint FlashTimerNoForeground = 0x0000000C;

        /// <summary>
        /// D49ik: flashes the window's taskbar button until it comes to the
        /// foreground. Visual Studio's information message is a modal dialog,
        /// so the taskbar flash is the non-blocking "needs you" signal.
        /// </summary>
        public static void FlashTaskbar(IntPtr hwnd)
        {
            ThreadHelper.ThrowIfNotOnUIThread();
            if (hwnd == IntPtr.Zero)
            {
                return;
            }

            var info = new FLASHWINFO
            {
                cbSize = (uint)Marshal.SizeOf(typeof(FLASHWINFO)),
                hwnd = hwnd,
                dwFlags = FlashAll | FlashTimerNoForeground,
                uCount = 0,
                dwTimeout = 0,
            };
            FlashWindowEx(ref info);
        }

        [StructLayout(LayoutKind.Sequential)]
        private struct FLASHWINFO
        {
            public uint cbSize;
            public IntPtr hwnd;
            public uint dwFlags;
            public uint uCount;
            public uint dwTimeout;
        }

        [DllImport("user32.dll")]
        private static extern bool FlashWindowEx(ref FLASHWINFO pwfi);

        private sealed class Sink : IVsInfoBarUIEvents
        {
            private readonly Action<string?> _done;
            private readonly IVsInfoBarUIElement _element;

            public Sink(Action<string?> done, IVsInfoBarUIElement element)
            {
                _done = done;
                _element = element;
            }

            public void OnClosed(IVsInfoBarUIElement infoBarUIElement)
            {
                _done(null);
            }

            public void OnActionItemClicked(
                IVsInfoBarUIElement infoBarUIElement,
                IVsInfoBarActionItem actionItem)
            {
                _done(actionItem?.ActionContext as string);
                _element.Close();
            }
        }
    }
}
