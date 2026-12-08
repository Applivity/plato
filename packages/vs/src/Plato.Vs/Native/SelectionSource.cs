using System;
using Microsoft.VisualStudio;
using Microsoft.VisualStudio.Shell;
using Microsoft.VisualStudio.Shell.Interop;
using Microsoft.VisualStudio.TextManager.Interop;

namespace Plato.Vs.Native
{
    /// <summary>
    /// 2026-12-07: the text an editor has selected, read from the active code
    /// window's text view. The shared Add to Chat command does the label, the
    /// caps and the refusals; this only reports what the real editor holds, in
    /// the shape a VS Code selection has (0-based lines and characters).
    /// </summary>
    internal sealed class EditorSelection
    {
        public string Path { get; set; } = string.Empty;

        public int StartLine { get; set; }

        public int EndLine { get; set; }

        public int StartCharacter { get; set; }

        public int EndCharacter { get; set; }

        public string Body { get; set; } = string.Empty;
    }

    internal static class SelectionSource
    {
        /// <summary>True when the context-menu item should be offered.</summary>
        public static bool HasSelection()
        {
            ThreadHelper.ThrowIfNotOnUIThread();
            var selection = Read();
            return selection != null
                && !string.IsNullOrWhiteSpace(selection.Body);
        }

        /// <summary>
        /// The active code window's selection, or null when there is none. A
        /// reversed selection is normalized; a selection that ends at column 0
        /// of the next line keeps that end column so the shared range helper
        /// can drop the line the user did not select.
        /// </summary>
        public static EditorSelection? Read()
        {
            ThreadHelper.ThrowIfNotOnUIThread();
            var manager =
                ServiceProvider.GlobalProvider.GetService(typeof(SVsTextManager))
                as IVsTextManager;
            if (manager == null)
            {
                return null;
            }

            // 2026-12-09 (D49gk): the view of the active code window, whether
            // or not it currently holds keyboard focus. GetActiveView(1) needs
            // the view to have focus, which a context menu does not require:
            // the command lives only in the code-window popup, so the active
            // view is the editor under the menu either way. The focus test
            // also made the item and its handler depend on a shell focus state
            // that is absent when the window is not foreground.
            if (manager.GetActiveView(0, null, out var view) != VSConstants.S_OK
                || view == null)
            {
                return null;
            }

            if (view.GetSelection(
                    out var anchorLine,
                    out var anchorIndex,
                    out var endLine,
                    out var endIndex) != VSConstants.S_OK)
            {
                return null;
            }

            var startLine = anchorLine;
            var startCharacter = anchorIndex;
            var stopLine = endLine;
            var stopCharacter = endIndex;
            if (startLine > stopLine
                || (startLine == stopLine && startCharacter > stopCharacter))
            {
                startLine = endLine;
                startCharacter = endIndex;
                stopLine = anchorLine;
                stopCharacter = anchorIndex;
            }

            if (startLine == stopLine && startCharacter == stopCharacter)
            {
                return null;
            }

            if (view.GetBuffer(out var lines) != VSConstants.S_OK || lines == null)
            {
                return null;
            }

            if (lines.GetLineText(
                    startLine,
                    startCharacter,
                    stopLine,
                    stopCharacter,
                    out var body) != VSConstants.S_OK
                || body.Length == 0)
            {
                return null;
            }

            var path = ActiveDocumentPath();
            if (string.IsNullOrEmpty(path))
            {
                return null;
            }

            return new EditorSelection
            {
                Path = path,
                StartLine = startLine,
                EndLine = stopLine,
                StartCharacter = startCharacter,
                EndCharacter = stopCharacter,
                Body = body,
            };
        }

        /// <summary>
        /// The file behind the active text view. DTE already tracks the active
        /// document for this package (the editor's own open command uses it),
        /// so it is the one source that needs no buffer-moniker interop.
        /// </summary>
        private static string? ActiveDocumentPath()
        {
            var dte = ServiceProvider.GlobalProvider.GetService(typeof(EnvDTE.DTE))
                as EnvDTE.DTE;
            return dte?.ActiveDocument?.FullName;
        }
    }
}
