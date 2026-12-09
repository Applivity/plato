using System;
using System.IO;
using EnvDTE;
using EnvDTE80;
using Microsoft.VisualStudio.Shell;
using Microsoft.VisualStudio.Shell.Interop;

namespace Plato.Vs.Native
{
    /// <summary>
    /// The workspace root: the solution directory, the open folder, or the
    /// active document's directory, in that order.
    /// </summary>
    internal sealed class SolutionService : IDisposable
    {
        private readonly DTE2? _dte;
        private readonly SolutionEvents? _events;
        private bool _disposed;

        public event Action? RootChanged;

        public SolutionService(IServiceProvider serviceProvider)
        {
            ThreadHelper.ThrowIfNotOnUIThread();
            _dte = ServiceProvider.GlobalProvider.GetService(typeof(DTE)) as DTE2
                ?? serviceProvider.GetService(typeof(DTE)) as DTE2;

            if (_dte?.Events is Events2 events)
            {
                _events = events.SolutionEvents;
                _events.Opened += OnChanged;
                _events.AfterClosing += OnChanged;
            }
        }

        /// <summary>
        /// 2026-12-09: true when a solution or an opened folder is the
        /// workspace. The editor's Add to Chat item must not be offered
        /// otherwise. The tool window is registered to dock into Solution
        /// Explorer, and with no solution or folder that window does not
        /// exist, so the command would create nothing and look broken.
        ///
        /// Measured on Visual Studio 2026 before this was written:
        /// - an open solution: Solution.FullName is the .sln path;
        /// - an opened folder: Solution.FullName is the folder path;
        /// - a loose file and no solution: Solution.FullName is empty
        ///   (Solution.IsOpen is still true, and IVsSolution's solution
        ///   directory is NOT empty, so neither of those is a test for this).
        /// Never <see cref="GetRoot"/>: it falls back to the active
        /// document's folder, which would call a loose file a workspace.
        /// </summary>
        public bool HasWorkspace
        {
            get
            {
                ThreadHelper.ThrowIfNotOnUIThread();
                var fullName = _dte?.Solution?.FullName;
                return !string.IsNullOrEmpty(fullName);
            }
        }

        public string? GetRoot()
        {
            ThreadHelper.ThrowIfNotOnUIThread();
            var solution = ServiceProvider.GlobalProvider.GetService(typeof(SVsSolution)) as IVsSolution;
            if (solution != null)
            {
                solution.GetSolutionInfo(out var directory, out _, out _);
                if (!string.IsNullOrEmpty(directory) && Directory.Exists(directory))
                {
                    return directory.TrimEnd(Path.DirectorySeparatorChar);
                }
            }

            var document = _dte?.ActiveDocument;
            var path = document?.FullName;
            if (!string.IsNullOrEmpty(path) && File.Exists(path))
            {
                return Path.GetDirectoryName(path);
            }

            return null;
        }

        private void OnChanged()
        {
            RootChanged?.Invoke();
        }

        public void Dispose()
        {
            if (_disposed)
            {
                return;
            }

            _disposed = true;
            if (ThreadHelper.CheckAccess() && _events != null)
            {
                _events.Opened -= OnChanged;
                _events.AfterClosing -= OnChanged;
            }
        }
    }
}
