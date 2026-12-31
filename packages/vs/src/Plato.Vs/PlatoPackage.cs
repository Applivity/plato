using System;
using System.Collections.Generic;
using System.ComponentModel.Design;
using System.IO;
using System.Linq;
using System.Reflection;
using System.Runtime.InteropServices;
using System.Threading;
using System.Threading.Tasks;
using Microsoft.VisualStudio.Shell;
using Microsoft.VisualStudio.Shell.Interop;
using Microsoft.Web.WebView2.Core;
using Newtonsoft.Json;
using Newtonsoft.Json.Linq;
using Plato.Vs.Native;

namespace Plato.Vs
{
    /// <summary>
    /// The in-process Visual Studio package: commands and the tool window
    /// registry. Each window owns its own sidecar; the package owns the
    /// WebView2 environment they share.
    /// </summary>
    [PackageRegistration(UseManagedResourcesOnly = true, AllowsBackgroundLoading = true)]
    // 2026-12-09 (D49gk): the Add to Chat item is DefaultInvisible +
    // DynamicVisibility, so its state comes from this package's QueryStatus.
    // The shell does not load a package merely to ask a context menu's
    // questions; until something else loaded Plato, the item stayed invisible
    // and the command was unavailable. Loading the package in the background
    // for both solution states makes the menu answerable from the first
    // right-click, and costs nothing else: the sidecar still starts only when
    // the pane opens.
    [ProvideAutoLoad(UIContextGuids80.NoSolution, PackageAutoLoadFlags.BackgroundLoad)]
    [ProvideAutoLoad(UIContextGuids80.SolutionExists, PackageAutoLoadFlags.BackgroundLoad)]
    // 2026-12-09: an opened folder is neither of the two contexts above, so
    // the package never loaded there and the item could not answer at all.
    // The code-window context is where the command lives; loading on it makes
    // the menu answerable in every workspace shape, folder included.
    [ProvideAutoLoad(UIContextGuids80.CodeWindow, PackageAutoLoadFlags.BackgroundLoad)]
    [InstalledProductRegistration("Plato by Applivity", "AI coding agent for Visual Studio", ProductInfo.Version)]
    [ProvideMenuResource("Menus.ctmenu", 1)]
    // 2026-12-18: the window is persistent (Transient is false) so Visual
    // Studio restores its frame and dock layout across an IDE restart. The
    // package maps the frame's instance number to its state id and live
    // conversation; an explicit close removes the frame and its mapping.
    [ProvideToolWindow(
        typeof(PlatoToolWindow),
        Style = VsDockStyle.Tabbed,
        Window = "3ae79031-e1bc-11d0-8f78-00a0c9110057",
        MultiInstances = true)]
    [Guid(PackageGuidString)]
    public sealed class PlatoPackage : AsyncPackage
    {
        public const string PackageGuidString = "F847572D-4D51-4FFA-BEA4-8D41ABA11C98";

        public static readonly Guid CommandSet = new Guid("63D248E4-AF07-4A5F-B5A3-86F13D404ECD");

        private readonly List<PlatoToolWindow> _windows = new List<PlatoToolWindow>();

        private sealed class WindowRecord
        {
            public int InstanceId { get; set; }

            public string StateId { get; set; } = "";

            public int Number { get; set; }
        }

        private sealed class WindowRecordFile
        {
            public List<WindowRecord> Windows { get; set; } = new List<WindowRecord>();
        }

        private readonly Dictionary<int, WindowSlot> _pendingSlots = new Dictionary<int, WindowSlot>();
        private readonly object _pendingGate = new object();
        private Task<CoreWebView2Environment>? _webViewEnvironment;
        private int _windowNumber;
        private readonly object _recordGate = new object();
        private readonly Dictionary<int, WindowRecord> _records = new Dictionary<int, WindowRecord>();
        private readonly object _stopGate = new object();
        private readonly List<Task> _stops = new List<Task>();

        public static PlatoPackage? Instance { get; private set; }

        internal SolutionService? Solutions { get; private set; }

        internal string ExtensionDirectory { get; private set; } = AppDomain.CurrentDomain.BaseDirectory;

        /// <summary>
        /// The window the user last interacted with. The list is kept in
        /// activation order: a new window is appended, so it is active until
        /// another is focused, and an activation moves its window to the end.
        /// A closed window is removed before this is read, so the target falls
        /// back to the window that was active before it.
        /// </summary>
        private PlatoToolWindow? LastActive =>
            _windows.Count == 0 ? null : _windows[_windows.Count - 1];

        protected override async Task InitializeAsync(
            CancellationToken cancellationToken,
            IProgress<ServiceProgressData> progress)
        {
            await base.InitializeAsync(cancellationToken, progress);

            Instance = this;
            await JoinableTaskFactory.SwitchToMainThreadAsync(cancellationToken);

            ExtensionDirectory =
                Path.GetDirectoryName(Assembly.GetExecutingAssembly().Location)
                ?? AppDomain.CurrentDomain.BaseDirectory;
            Solutions = new SolutionService(this);
            // D49jw: a restored frame can be built before its solution is
            // loaded (the root reads null then); recover it when the root
            // arrives.
            Solutions.RootChanged += OnSolutionRootChanged;

            if (await GetServiceAsync(typeof(IMenuCommandService)) is OleMenuCommandService commands)
            {
                commands.AddCommand(new MenuCommand(
                    (_, __) => _ = RunGuardedAsync(() => OpenChatAsync()),
                    new CommandID(CommandSet, PackageIds.OpenChat)));
                commands.AddCommand(new MenuCommand(
                    (_, __) => _ = RunGuardedAsync(() => OpenNewWindowAsync()),
                    new CommandID(CommandSet, PackageIds.NewWindow)));
                commands.AddCommand(new MenuCommand(
                    (_, __) => _ = RunGuardedAsync(() => ExecutePlatoCommandAsync("plato.newChat")),
                    new CommandID(CommandSet, PackageIds.NewChat)));
                commands.AddCommand(new MenuCommand(
                    (_, __) => _ = RunGuardedAsync(() => ExecutePlatoCommandAsync("plato.setApiKey")),
                    new CommandID(CommandSet, PackageIds.SetApiKey)));
                commands.AddCommand(new MenuCommand(
                    (_, __) => _ = RunGuardedAsync(() => ExecutePlatoCommandAsync("plato.manageKeys")),
                    new CommandID(CommandSet, PackageIds.ManageKeys)));
                // 2026-12-07: shown in the editor's context menu only while
                // text is selected. Visual Studio's QueryStatus is the live
                // selector (the item is DefaultInvisible + DynamicVisibility
                // in VSCT); the log records the state it answered.
                var addToChat = new OleMenuCommand(
                    (_, __) => _ = RunGuardedAsync(() => AddSelectionToChatAsync()),
                    new CommandID(CommandSet, PackageIds.AddToChat));
                addToChat.BeforeQueryStatus += (sender, _) =>
                {
                    // 2026-12-09: a selection is not enough. The item also
                    // needs a workspace, because the tool window docks into
                    // Solution Explorer, which only exists with a solution or
                    // an opened folder. Without one the click would do nothing.
                    var visible = SelectionSource.HasSelection()
                        && (Solutions?.HasWorkspace ?? false);
                    ((OleMenuCommand)sender).Visible = visible;
                    LogAddToChatVisibility(visible);
                };
                commands.AddCommand(addToChat);
            }

            // D49jw: a frame can be initialized before this method assigns
            // Solutions (its root then read null); if the solution is already
            // open when this method finishes, its Opened event has passed, so
            // recover the windows already registered here too.
            await JoinableTaskFactory.SwitchToMainThreadAsync(cancellationToken);
            OnSolutionRootChanged();
        }

        /// <summary>
        /// The one WebView2 environment every window uses. Environments with
        /// the same user data folder share their browser process, and creating
        /// one per control is the documented way to get intermittent
        /// initialization failures.
        /// </summary>
        internal Task<CoreWebView2Environment> GetWebViewEnvironmentAsync() =>
            _webViewEnvironment ??= CreateWebViewEnvironmentAsync();

        private static async Task<CoreWebView2Environment> CreateWebViewEnvironmentAsync()
        {
            Directory.CreateDirectory(PlatoPaths.WebView2UserData);
            return await CoreWebView2Environment.CreateAsync(null, PlatoPaths.WebView2UserData);
        }

        /// <summary>
        /// Makes Visual Studio create Plato panes through the asynchronous
        /// tool-window factory. The base package answers null, so a restored
        /// frame was constructed without its instance number. Returning the
        /// package lets InitializeToolWindowAsync receive that number before
        /// the pane exists.
        /// </summary>
        public override IVsAsyncToolWindowFactory GetAsyncToolWindowFactory(Guid toolWindowType)
        {
            if (toolWindowType == typeof(PlatoToolWindow).GUID)
            {
                return this;
            }

            return base.GetAsyncToolWindowFactory(toolWindowType);
        }

        /// <summary>
        /// Prepares the window slot before the pane is constructed. A command
        /// that creates a window left its slot here; a frame restored by
        /// Visual Studio gets the state id and number saved for its instance
        /// number, or a new identity when no record exists. A restored frame
        /// whose saved state has no conversation opens no chat by itself.
        /// </summary>
        protected override async Task<object> InitializeToolWindowAsync(
            Type toolWindowType,
            int id,
            CancellationToken cancellationToken)
        {
            if (toolWindowType != typeof(PlatoToolWindow))
            {
                return await base.InitializeToolWindowAsync(toolWindowType, id, cancellationToken);
            }

            await JoinableTaskFactory.SwitchToMainThreadAsync(cancellationToken);
            WindowSlot? pending;
            lock (_pendingGate)
            {
                _pendingSlots.TryGetValue(id, out pending);
                if (pending != null)
                {
                    _pendingSlots.Remove(id);
                }
            }

            if (pending != null)
            {
                RememberWindow(pending);
                return pending;
            }

            return RestoreWindowSlot(id);
        }

        private WindowSlot RestoreWindowSlot(int id)
        {
            ThreadHelper.ThrowIfNotOnUIThread();
            var root = Solutions?.GetRoot();
            if (string.IsNullOrEmpty(root))
            {
                // No solution or folder: behave as before, and open no blank chat.
                return new WindowSlot(id, NewStateId(), ++_windowNumber, null, skipAutoOpen: true);
            }

            WindowRecord? record = null;
            lock (_recordGate)
            {
                if (LoadRecordsLocked(root!))
                {
                    _records.TryGetValue(id, out record);
                }
            }

            if (record != null)
            {
                return new WindowSlot(
                    id,
                    record.StateId,
                    record.Number,
                    root,
                    skipAutoOpen: !WorkspaceStateHasChat(root!, record.StateId));
            }

            var slot = new WindowSlot(
                id,
                NewStateId(),
                NextNumber(root),
                root,
                skipAutoOpen: true);
            RememberWindow(slot);
            return slot;
        }

        /// <summary>
        /// Takes the slot the package prepared for the pane that is being
        /// constructed. Visual Studio can also construct a pane on its own; in
        /// that case a fresh slot is issued so the window still has its own
        /// state, and it waits for an explicit open.
        /// </summary>
        internal WindowSlot ClaimWindowSlot()
        {
            // Do not call FindToolWindow here: this runs inside the pane
            // constructor, which Visual Studio is already creating. A pending
            // slot is taken only when there is exactly one, because this
            // constructor has no instance id to match it against.
            WindowSlot? pending = null;
            lock (_pendingGate)
            {
                if (_pendingSlots.Count == 1)
                {
                    pending = _pendingSlots.Values.First();
                    _pendingSlots.Clear();
                }
            }

            if (pending != null)
            {
                return pending;
            }

            var root = Solutions?.GetRoot();
            return new WindowSlot(
                -1,
                NewStateId(),
                ++_windowNumber,
                string.IsNullOrEmpty(root) ? null : root,
                skipAutoOpen: true);
        }

        private WindowSlot AllocateSlot(int instanceId)
        {
            ThreadHelper.ThrowIfNotOnUIThread();
            var root = Solutions?.GetRoot();
            var slot = new WindowSlot(
                instanceId,
                NewStateId(),
                NextNumber(string.IsNullOrEmpty(root) ? null : root),
                string.IsNullOrEmpty(root) ? null : root);
            RememberWindow(slot);
            return slot;
        }

        private int NextNumber(string? root)
        {
            if (!string.IsNullOrEmpty(root))
            {
                lock (_recordGate)
                {
                    LoadRecordsLocked(root!);
                }
            }

            return ++_windowNumber;
        }

        internal void RememberWindow(WindowSlot slot)
        {
            var root = slot.Root;
            if (string.IsNullOrEmpty(root) || slot.InstanceId < 0)
            {
                return;
            }

            lock (_recordGate)
            {
                if (!LoadRecordsLocked(root!))
                {
                    return;
                }

                // One state id belongs to one frame only.
                foreach (var other in _records
                    .Where(pair => pair.Key != slot.InstanceId && pair.Value.StateId == slot.StateId)
                    .Select(pair => pair.Key)
                    .ToList())
                {
                    _records.Remove(other);
                }

                _records[slot.InstanceId] = new WindowRecord
                {
                    InstanceId = slot.InstanceId,
                    StateId = slot.StateId,
                    Number = slot.Number,
                };
                if (slot.Number > _windowNumber)
                {
                    _windowNumber = slot.Number;
                }

                SaveRecordsLocked(root!);
            }
        }

        internal void ForgetWindow(WindowSlot slot)
        {
            var root = slot.Root;
            if (string.IsNullOrEmpty(root) || slot.InstanceId < 0)
            {
                return;
            }

            lock (_recordGate)
            {
                if (!LoadRecordsLocked(root!))
                {
                    return;
                }

                if (_records.Remove(slot.InstanceId))
                {
                    SaveRecordsLocked(root!);
                }
            }
        }

        /// <summary>
        /// Binds a live window to the workspace root that Open Chat starts on.
        /// A frame restored before its solution opened has no root yet, and a
        /// window whose solution changed keeps its old project's mapping until
        /// it starts a chat; both are moved here.
        /// </summary>
        internal void BindWindow(PlatoWebViewControl control, string root)
        {
            ThreadHelper.ThrowIfNotOnUIThread();
            var window = _windows.FirstOrDefault(
                candidate => ReferenceEquals(candidate.WebViewControl, control));
            if (window == null || window.Slot.InstanceId < 0)
            {
                return;
            }

            var slot = window.Slot;
            if (string.Equals(slot.Root, root, StringComparison.OrdinalIgnoreCase))
            {
                return;
            }

            if (!string.IsNullOrEmpty(slot.Root))
            {
                ForgetWindow(slot);
            }

            slot.Root = root;
            RememberWindow(slot);
        }

        /// <summary>
        /// D49jw: Visual Studio can restore a tool-window frame before the
        /// solution has loaded. At restore time the root read null, so the
        /// frame's mapping could not be read, the pane got a provisional
        /// state id and no sidecar ever started — the window stayed blank
        /// (founder report, 2026-12-31). When the workspace root arrives,
        /// every restored frame that was not bound to it adopts the state id
        /// and number its mapping saved and opens its chat: the saved
        /// conversation when there is one, a live page otherwise.
        /// </summary>
        private void OnSolutionRootChanged()
        {
            ThreadHelper.ThrowIfNotOnUIThread();
            if (Solutions == null)
            {
                return;
            }

            var root = Solutions.GetRoot();
            if (string.IsNullOrEmpty(root))
            {
                return;
            }

            foreach (var window in _windows.ToArray())
            {
                try
                {
                    RecoverRestoredWindow(window, root!);
                }
                catch (Exception error)
                {
                    window.Sidecar.LogNote(
                        "restore recovery failed: " + error.GetType().Name + ": " + error.Message);
                }
            }
        }

        private void RecoverRestoredWindow(PlatoToolWindow window, string root)
        {
            ThreadHelper.ThrowIfNotOnUIThread();
            var slot = window.Slot;
            if (slot.InstanceId < 0)
            {
                // Not a frame Visual Studio restored by instance number.
                return;
            }

            if (string.Equals(slot.Root, root, StringComparison.OrdinalIgnoreCase))
            {
                // Bound to this root at restore time: the ordinary path has
                // already opened it, or waits because its state has no chat.
                return;
            }

            if (window.Sidecar.IsRunning)
            {
                // A live pane follows solution changes through the control's
                // own solution.changed message.
                return;
            }

            if (!string.IsNullOrEmpty(slot.Root))
            {
                // It had been provisionally bound to another root; that
                // mapping no longer owns this frame.
                ForgetWindow(slot);
            }

            WindowRecord? record = null;
            lock (_recordGate)
            {
                if (LoadRecordsLocked(root))
                {
                    _records.TryGetValue(slot.InstanceId, out record);
                }
            }

            if (record != null)
            {
                slot.StateId = record.StateId;
                slot.Number = record.Number;
                window.RefreshCaption();
                window.Sidecar.AdoptStateId(record.StateId);
            }

            slot.Root = root;
            RememberWindow(slot);
            window.Sidecar.LogNote(
                "restored frame " + slot.InstanceId + " bound to " + root
                + (record != null
                    ? " (saved state " + record.StateId + ")"
                    : " (no saved state for this frame)"));
            _ = window.WebViewControl.OpenChatGuardedAsync();
        }

        private bool LoadRecordsLocked(string root)
        {
            var loaded = new Dictionary<int, WindowRecord>();
            var maxNumber = 0;
            try
            {
                var path = PlatoPaths.WindowsStateFile(root);
                if (File.Exists(path))
                {
                    var file = JsonConvert.DeserializeObject<WindowRecordFile>(File.ReadAllText(path));
                    if (file?.Windows != null)
                    {
                        foreach (var record in file.Windows)
                        {
                            if (record == null
                                || string.IsNullOrEmpty(record.StateId)
                                || loaded.Values.Any(existing => existing.StateId == record.StateId))
                            {
                                continue;
                            }

                            loaded[record.InstanceId] = record;
                            if (record.Number > maxNumber)
                            {
                                maxNumber = record.Number;
                            }
                        }
                    }
                }
            }
            catch (Exception)
            {
                // A broken mapping is a missing conversation, not a broken
                // window. Leave the file untouched: the next read retries and
                // a save skips writing until the file can be read.
                _records.Clear();
                return false;
            }

            _records.Clear();
            foreach (var pair in loaded)
            {
                _records[pair.Key] = pair.Value;
            }

            if (maxNumber > _windowNumber)
            {
                _windowNumber = maxNumber;
            }

            return true;
        }

        private void SaveRecordsLocked(string root)
        {
            string temp = "";
            try
            {
                var path = PlatoPaths.WindowsStateFile(root);
                var directory = Path.GetDirectoryName(path)!;
                Directory.CreateDirectory(directory);
                var file = new WindowRecordFile
                {
                    Windows = _records.Values
                        .OrderBy(record => record.InstanceId)
                        .Select(record => new WindowRecord
                        {
                            InstanceId = record.InstanceId,
                            StateId = record.StateId,
                            Number = record.Number,
                        })
                        .ToList(),
                };
                temp = path + "." + Guid.NewGuid().ToString("N") + ".tmp";
                File.WriteAllText(temp, JsonConvert.SerializeObject(file, Formatting.Indented));
                if (File.Exists(path))
                {
                    File.Replace(temp, path, null);
                }
                else
                {
                    File.Move(temp, path);
                }

                temp = "";
            }
            catch (Exception)
            {
                // The pane still works; only the next restore loses its identity.
            }
            finally
            {
                if (!string.IsNullOrEmpty(temp))
                {
                    try
                    {
                        if (File.Exists(temp))
                        {
                            File.Delete(temp);
                        }
                    }
                    catch (Exception)
                    {
                        // Best-effort cleanup of our own temp file.
                    }
                }
            }
        }

        private static bool WorkspaceStateHasChat(string root, string stateId)
        {
            try
            {
                var path = PlatoPaths.WorkspaceStateFile(root, stateId);
                if (!File.Exists(path))
                {
                    return false;
                }

                var state = JObject.Parse(File.ReadAllText(path));
                if (state["plato.chat.tabIndex"] is JArray index && index.Count > 0)
                {
                    return true;
                }

                foreach (var property in state.Properties())
                {
                    if (property.Name.StartsWith("plato.chat.", StringComparison.Ordinal)
                        && property.Name.EndsWith(".log", StringComparison.Ordinal)
                        && property.Value is JArray log
                        && log.Count > 0)
                    {
                        return true;
                    }
                }
            }
            catch (Exception)
            {
                // An unreadable state file has no conversation to restore.
            }

            return false;
        }

        private static string NewStateId() =>
            Guid.NewGuid().ToString("N").Substring(0, 8);

        private int FirstFreeInstanceId()
        {
            ThreadHelper.ThrowIfNotOnUIThread();
            var root = Solutions?.GetRoot();
            if (!string.IsNullOrEmpty(root))
            {
                lock (_recordGate)
                {
                    LoadRecordsLocked(root!);
                }
            }

            var id = 0;
            while (true)
            {
                var constructed = FindToolWindow(typeof(PlatoToolWindow), id, false) != null;
                var recorded = false;
                if (!string.IsNullOrEmpty(root))
                {
                    lock (_recordGate)
                    {
                        recorded = _records.ContainsKey(id);
                    }
                }

                bool pending;
                lock (_pendingGate)
                {
                    pending = _pendingSlots.ContainsKey(id);
                }

                if (!constructed && !recorded && !pending)
                {
                    return id;
                }

                id++;
            }
        }

        internal void RegisterWindow(PlatoToolWindow window)
        {
            if (!_windows.Contains(window))
            {
                _windows.Add(window);
            }
        }

        internal void UnregisterWindow(PlatoToolWindow window)
        {
            _windows.Remove(window);
        }

        /// <summary>
        /// Moves an activated window to the end of the activation order. The
        /// frame notification is the primary signal; a message from the page
        /// also counts, because a click can land before the frame reports it.
        /// </summary>
        internal void NoteActive(PlatoToolWindow window)
        {
            ThreadHelper.ThrowIfNotOnUIThread();
            if (!_windows.Contains(window))
            {
                return;
            }

            _windows.Remove(window);
            _windows.Add(window);
        }

        internal void NoteActive(PlatoWebViewControl control)
        {
            ThreadHelper.ThrowIfNotOnUIThread();
            var window = _windows.FirstOrDefault(
                candidate => ReferenceEquals(candidate.WebViewControl, control));
            if (window != null)
            {
                NoteActive(window);
            }
        }

        /// <summary>
        /// Shows the last window the user worked in, or creates the first one.
        /// Commands act on that window, so a command never points at a window
        /// the user cannot see.
        /// </summary>
        public async Task<PlatoToolWindow?> OpenChatAsync()
        {
            await JoinableTaskFactory.SwitchToMainThreadAsync(DisposalToken);
            // 2026-12-09: every path that opens the pane (Tools, View >
            // Other Windows, the editor item, New Window) ends here. With no
            // solution or folder the pane has no place to dock, so say what
            // to do in the status bar instead of producing nothing.
            if (Solutions != null && !Solutions.HasWorkspace)
            {
                Notices.ShowStatus(this, "Open a solution or folder first.");
                return null;
            }

            var pane = LastActive;
            if (pane == null)
            {
                return await CreateWindowAsync();
            }

            if (pane.Slot.InstanceId >= 0)
            {
                await ShowToolWindowAsync(
                    typeof(PlatoToolWindow),
                    pane.Slot.InstanceId,
                    true,
                    DisposalToken);
            }

            await pane.WebViewControl.OpenChatAsync();
            return pane;
        }

        /// <summary>
        /// Creates another independent window. The instance id is the first
        /// free one; the window's state id is new and is never reused.
        /// </summary>
        public async Task<PlatoToolWindow?> OpenNewWindowAsync()
        {
            var pane = await CreateWindowAsync();
            if (pane != null)
            {
                await pane.WebViewControl.OpenChatAsync();
            }

            return pane;
        }

        private async Task<PlatoToolWindow?> CreateWindowAsync()
        {
            await JoinableTaskFactory.SwitchToMainThreadAsync(DisposalToken);
            var slot = AllocateSlot(FirstFreeInstanceId());
            lock (_pendingGate)
            {
                _pendingSlots[slot.InstanceId] = slot;
            }

            try
            {
                return await ShowToolWindowAsync(
                    typeof(PlatoToolWindow),
                    slot.InstanceId,
                    true,
                    DisposalToken) as PlatoToolWindow;
            }
            finally
            {
                lock (_pendingGate)
                {
                    if (_pendingSlots.TryGetValue(slot.InstanceId, out var pending)
                        && ReferenceEquals(pending, slot))
                    {
                        _pendingSlots.Remove(slot.InstanceId);
                    }
                }
            }
        }

        /// <summary>
        /// Opens the active window and then runs one of the extension's own
        /// commands, so the sidecar stays the only place a command is defined.
        /// </summary>
        public async Task ExecutePlatoCommandAsync(string command)
        {
            var pane = await OpenChatAsync();
            if (pane != null)
            {
                // A command such as New Chat or Set API Key waits for a person,
                // so this must not give up while its dialog is still open.
                await pane.Sidecar.RequestAsync(
                    "command",
                    new { command },
                    TimeSpan.FromMinutes(10));
            }
        }

        /// <summary>
        /// 2026-12-07: "Plato: Add to Chat". The selection is read from the
        /// active text view and handed to the extension's own command, so the
        /// label, the caps, the secret and Office refusals and the chip are
        /// the shared ones — never a second implementation. With nothing
        /// selected the command is still handed over, so the shared
        /// "Select some text in the editor first." is the one answer to a
        /// programmatic invocation (the menu item itself is hidden then).
        /// </summary>
        public async Task AddSelectionToChatAsync()
        {
            await JoinableTaskFactory.SwitchToMainThreadAsync(DisposalToken);
            var selection = SelectionSource.Read();

            var pane = await OpenChatAsync();
            if (pane == null)
            {
                return;
            }

            object payload = selection == null
                ? new { command = "plato.addSelectionToChat" }
                : (object)new
                {
                    command = "plato.addSelectionToChat",
                    selection = new
                    {
                        path = selection.Path,
                        startLine = selection.StartLine,
                        endLine = selection.EndLine,
                        startCharacter = selection.StartCharacter,
                        endCharacter = selection.EndCharacter,
                        body = selection.Body,
                    },
                };

            await pane.Sidecar.RequestAsync(
                "command",
                payload,
                TimeSpan.FromSeconds(30));
        }

        private static bool? _lastAddToChatVisible;

        /// <summary>
        /// 2026-12-07: the Add to Chat item's QueryStatus answer, recorded
        /// only when it changes. A context menu cannot be read from outside
        /// Visual Studio, and on a disconnected desktop its popup may not
        /// paint; this line is the item's state record for that case.
        /// </summary>
        private static void LogAddToChatVisibility(bool visible)
        {
            if (_lastAddToChatVisible == visible)
            {
                return;
            }

            _lastAddToChatVisible = visible;
            try
            {
                Directory.CreateDirectory(PlatoPaths.LogsDirectory);
                File.AppendAllText(
                    Path.Combine(PlatoPaths.LogsDirectory, "menu.log"),
                    DateTime.Now.ToString("yyyy-MM-dd HH:mm:ss.fff")
                    + " add-to-chat visible=" + (visible ? "true" : "false")
                    + Environment.NewLine);
            }
            catch
            {
                // A diagnostic must never break the menu item it describes.
            }
        }

        /// <summary>
        /// 2026-12-07: a workspace copy that failed while the sidecar was still
        /// starting put "The Plato agent process is not running." in a blocking
        /// dialog before the pane appeared. A cold start is expected: ensure
        /// the window/sidecar and retry once. Only what a person can act on is
        /// modal; an internal transport state becomes a status-bar line.
        /// </summary>
        private async Task RunGuardedAsync(Func<Task> action)
        {
            try
            {
                await action();
            }
            catch (Exception error) when (IsSidecarNotRunning(error))
            {
                try
                {
                    var pane = await OpenChatAsync();
                    if (pane != null)
                    {
                        await pane.WebViewControl.OpenChatAsync();
                    }

                    await action();
                }
                catch (Exception retryError)
                {
                    await JoinableTaskFactory.SwitchToMainThreadAsync();
                    ShowNonModal(retryError);
                }
            }
            catch (Exception error)
            {
                await JoinableTaskFactory.SwitchToMainThreadAsync();
                MessageWindow.Show(this, "error", error.Message, Array.Empty<string>());
            }
        }

        private static bool IsSidecarNotRunning(Exception error)
        {
            while (error != null)
            {
                if (error is InvalidOperationException
                    && error.Message.IndexOf(
                        "agent process is not running",
                        StringComparison.OrdinalIgnoreCase) >= 0)
                {
                    return true;
                }

                error = error.InnerException!;
            }

            return false;
        }

        /// <summary>
        /// A non-modal report for an internal state: the status bar keeps the
        /// person working; the pane's own lines carry the rest.
        /// </summary>
        private void ShowNonModal(Exception error)
        {
            try
            {
                if (ServiceProvider.GlobalProvider.GetService(typeof(SVsStatusbar))
                    is IVsStatusbar bar)
                {
                    bar.SetText("Plato: " + error.Message);
                }
            }
            catch
            {
                // A status bar that is gone must not throw out of a guard.
            }
        }

        internal void TrackShutdown(Task stop)
        {
            lock (_stopGate)
            {
                _stops.Add(stop);
            }
        }

        protected override void Dispose(bool disposing)
        {
            if (disposing)
            {
                var windows = _windows.ToArray();
                Task[] stops;
                lock (_stopGate)
                {
                    stops = _stops.ToArray();
                }

                try
                {
                    Task.WhenAll(
                        windows.Select(window => window.ShutdownAsync()).Concat(stops))
                        .Wait(TimeSpan.FromSeconds(5));
                }
                catch (Exception)
                {
                    // A sidecar that is already gone needs no further stop.
                }

                if (Solutions != null)
                {
                    Solutions.RootChanged -= OnSolutionRootChanged;
                }

                Solutions?.Dispose();
                Instance = null;
            }

            base.Dispose(disposing);
        }
    }
}
