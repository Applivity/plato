using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.IO;
using System.Linq;
using System.Runtime.InteropServices;
using System.Text;
using System.Threading;
using System.Threading.Tasks;
using Microsoft.VisualStudio.Shell;
using Microsoft.VisualStudio.Threading;
using Newtonsoft.Json.Linq;
using Plato.Vs.Native;
using Task = System.Threading.Tasks.Task;

namespace Plato.Vs.Bridge
{
    /// <summary>
    /// The Node sidecar: start, stop, restart, and the stdio JSON protocol.
    /// A sidecar crash must not stop Visual Studio.
    /// </summary>
    internal sealed class SidecarHost : IDisposable
    {
        private sealed class PendingRequest
        {
            public TaskCompletionSource<JObject> Completion { get; } =
                new TaskCompletionSource<JObject>(TaskCreationOptions.RunContinuationsAsynchronously);
        }

        // 2026-12-18: a stuck sidecar must not hold the write gate (or its
        // callers) forever. A write that cannot enter the pipe in this time
        // surfaces a TimeoutException instead.
        private static readonly TimeSpan WriteTimeout = TimeSpan.FromSeconds(30);

        private readonly IServiceProvider _serviceProvider;
        private readonly JoinableTaskFactory _jtf;
        private readonly string _nodePath;
        private readonly string _entryPath;
        private readonly string _workingDirectory;
        private readonly string _logPath;
        private string _windowId;
        private readonly string _version;
        private readonly SemaphoreSlim _writeGate = new SemaphoreSlim(1, 1);
        private readonly Dictionary<long, PendingRequest> _pending = new Dictionary<long, PendingRequest>();
        private readonly object _logGate = new object();
        private readonly CopilotBridge _copilot;

        private Process? _process;
        private long _nextId;
        private volatile bool _disposed;
        private volatile bool _writeStuck;
        private Task? _stop;

        public SidecarHost(
            IServiceProvider serviceProvider,
            JoinableTaskFactory jtf,
            string extensionDirectory,
            string windowId)
        {
            _serviceProvider = serviceProvider;
            _jtf = jtf;
            _workingDirectory = extensionDirectory;
            _nodePath = Path.Combine(extensionDirectory, "sidecar", "node.exe");
            _entryPath = Path.Combine(extensionDirectory, "sidecar", "plato-host.cjs");
            _windowId = windowId;
            _logPath = PlatoPaths.NewLogFile(windowId);
            _version = ReadVersion(extensionDirectory);
            _copilot = new CopilotBridge(InvokeToolAsync, Log);
        }

        /// <summary>
        /// The version the user actually has, read from the manifest beside the
        /// DLL. The init call used to send a literal ("0.5.3") that no release
        /// ever touched, so every sidecar log named a build that was not
        /// installed.
        /// </summary>
        private static string ReadVersion(string extensionDirectory)
        {
            try
            {
                var manifest = System.Xml.Linq.XDocument.Load(
                    Path.Combine(extensionDirectory, "extension.vsixmanifest"));
                var version = manifest
                    .Descendants()
                    .Where(element => element.Name.LocalName == "Identity")
                    .Select(element => (string?)element.Attribute("Version"))
                    .FirstOrDefault(value => !string.IsNullOrEmpty(value));
                if (!string.IsNullOrEmpty(version))
                {
                    return version!;
                }
            }
            catch (Exception)
            {
                // A missing or unreadable manifest is not worth failing over.
            }

            return typeof(SidecarHost).Assembly.GetName().Version?.ToString(3) ?? "0.0.0";
        }

        public string? Root { get; private set; }

        public string? LastHtml { get; private set; }

        public bool IsRunning => _process != null && SafeHasExited(_process) == false;

        public event Action<string>? WebviewHtml;
        public event Action<JToken>? WebviewPost;
        public event Action? PanelReveal;
        /// <summary>
        /// D49ik: an approval or question card is waiting while the pane is
        /// not on screen. The message is the text the shared host wrote. Raised
        /// on the reader thread; the window marshals to the UI thread.
        /// </summary>
        public event Action<string>? PanelAttention;
        public event Action? PanelDisposed;
        public event Action<int>? Exited;

        private Task? _startTask;
        private readonly object _stopGate = new object();

        private bool IsStopping
        {
            get
            {
                lock (_stopGate)
                {
                    return _disposed || _stop != null;
                }
            }
        }

        /// <summary>
        /// D49jw: a frame restored before its solution opened first received
        /// a provisional state id. Once the root is known its saved state id
        /// is adopted, before the sidecar starts: it names the workspace
        /// state file the conversation is restored from.
        /// </summary>
        internal void AdoptStateId(string stateId)
        {
            if (IsRunning || string.IsNullOrEmpty(stateId))
            {
                return;
            }

            _windowId = stateId;
        }

        public async Task StartAsync(string root)
        {
            if (IsStopping)
            {
                return;
            }

            if (IsRunning)
            {
                if (!string.Equals(Root, root, StringComparison.OrdinalIgnoreCase))
                {
                    Root = root;
                    await RequestAsync("solution.changed", new { root }, TimeSpan.FromSeconds(10)).ConfigureAwait(false);
                }

                return;
            }

            // 2026-12-07 cold start: two commands can ask at the same moment —
            // the pane creation and the command from a menu. One start task is
            // shared, so the second caller waits for it instead of racing a
            // second process or seeing "not running".
            var inFlight = _startTask;
            if (inFlight != null && !inFlight.IsCompleted)
            {
                await inFlight.ConfigureAwait(false);
                return;
            }

            if (IsStopping)
            {
                return;
            }

            var task = StartCoreAsync(root);
            _startTask = task;
            await task.ConfigureAwait(false);
        }

        /// <summary>
        /// A request that arrives while the sidecar is still starting waits for
        /// that start rather than throwing; a start failure surfaces here too.
        /// </summary>
        private async Task AwaitStartAsync()
        {
            var task = _startTask;
            if (task != null && !task.IsCompleted)
            {
                await task.ConfigureAwait(false);
            }
        }

        private async Task StartCoreAsync(string root)
        {
            if (IsStopping)
            {
                return;
            }

            if (!File.Exists(_nodePath))
            {
                throw new FileNotFoundException("The Plato sidecar runtime is missing. Reinstall the extension.", _nodePath);
            }

            if (!File.Exists(_entryPath))
            {
                throw new FileNotFoundException("The Plato sidecar bundle is missing. Reinstall the extension.", _entryPath);
            }

            if (IsStopping)
            {
                return;
            }

            Root = root;

            var startInfo = new ProcessStartInfo
            {
                FileName = _nodePath,
                Arguments = Quote(_entryPath),
                WorkingDirectory = _workingDirectory,
                UseShellExecute = false,
                CreateNoWindow = true,
                RedirectStandardInput = true,
                RedirectStandardOutput = true,
                RedirectStandardError = true,
                StandardOutputEncoding = Encoding.UTF8,
                StandardErrorEncoding = Encoding.UTF8,
            };
            startInfo.EnvironmentVariables["PLATO_VS"] = "1";
            startInfo.EnvironmentVariables["PLATO_VS_LOG"] = _logPath;

            var process = new Process { StartInfo = startInfo, EnableRaisingEvents = true };
            process.Exited += (_, __) => OnProcessExited(process);
            lock (_stopGate)
            {
                if (_disposed || _stop != null)
                {
                    return;
                }

                process.Start();
                _writeStuck = false;
                _process = process;
            }

            Log("sidecar started: pid " + process.Id + " runtime " + ProcessImagePath(process));

            _ = Task.Run(() => ReadStdoutAsync(process));
            _ = Task.Run(() => ReadStderrAsync(process));

            await RequestAsync(
                "init",
                new
                {
                    root,
                    settingsPath = PlatoPaths.SettingsFile,
                    stateDir = PlatoPaths.RoamingRoot,
                    workspaceStateFile = PlatoPaths.WorkspaceStateFile(root, _windowId),
                    sharedStateFile = PlatoPaths.SharedChatsFile(root),
                    version = _version,
                },
                TimeSpan.FromSeconds(20)).ConfigureAwait(false);

            if (IsStopping)
            {
                return;
            }

            Log("sidecar initialized for " + root);
        }

        public Task<JToken?> RequestAsync(string method, object parameters, TimeSpan timeout) =>
            RequestAsync(method, parameters, timeout, CancellationToken.None);

        public async Task<JToken?> RequestAsync(
            string method,
            object parameters,
            TimeSpan timeout,
            CancellationToken cancellationToken)
        {
            await AwaitStartAsync().ConfigureAwait(false);
            var process = _process;
            if (process == null || SafeHasExited(process))
            {
                throw new InvalidOperationException("The Plato agent process is not running.");
            }

            var id = Interlocked.Increment(ref _nextId);
            var pending = new PendingRequest();
            lock (_pending)
            {
                _pending[id] = pending;
            }

            try
            {
                await WriteLineAsync(Protocol.Request(id, method, parameters)).ConfigureAwait(false);
            }
            catch (Exception)
            {
                lock (_pending)
                {
                    _pending.Remove(id);
                }

                throw;
            }

            using (var delayGate = CancellationTokenSource.CreateLinkedTokenSource(cancellationToken))
            {
                var delay = Task.Delay(timeout, delayGate.Token);
                var completed = await Task.WhenAny(pending.Completion.Task, delay).ConfigureAwait(false);
                if (completed != pending.Completion.Task)
                {
                    lock (_pending)
                    {
                        _pending.Remove(id);
                    }

                    if (cancellationToken.IsCancellationRequested)
                    {
                        throw new OperationCanceledException(cancellationToken);
                    }

                    throw new TimeoutException(method + " timed out after " + timeout.TotalSeconds.ToString("0") + " s");
                }

                delayGate.Cancel();
            }

            var response = await pending.Completion.Task.ConfigureAwait(false);
            var error = response["error"];
            if (error != null)
            {
                throw new InvalidOperationException(error.Value<string>("message") ?? "The Plato agent returned an error.");
            }

            return response["result"];
        }

        public async Task NotifyAsync(string method, object parameters)
        {
            await AwaitStartAsync().ConfigureAwait(false);
            await WriteLineAsync(Protocol.Notification(method, parameters)).ConfigureAwait(false);
        }

        public Task SendCommandAsync(string command) =>
            RequestAsync("command", new { command }, TimeSpan.FromSeconds(30));

        private async Task WriteLineAsync(string line)
        {
            var process = _process;
            if (process == null || SafeHasExited(process))
            {
                throw new InvalidOperationException("The Plato agent process is not running.");
            }

            if (_writeStuck)
            {
                throw new TimeoutException("The Plato agent process is not accepting input.");
            }

            if (!await _writeGate.WaitAsync(WriteTimeout).ConfigureAwait(false))
            {
                throw new TimeoutException(
                    "The Plato agent process is busy; no write slot was free within " +
                    (int)WriteTimeout.TotalSeconds + " s.");
            }

            try
            {
                if (_writeStuck)
                {
                    throw new TimeoutException("The Plato agent process is not accepting input.");
                }

                // D49ch: the protocol is UTF-8, and `StandardInput` is a
                // StreamWriter whose encoding is the system ANSI codepage on
                // .NET Framework (StandardInputEncoding does not exist there).
                // An en dash typed into a Settings field was written as 0x97,
                // which Node's UTF-8 reader reported as U+FFFD and the host then
                // saved that way — so every non-ASCII character the user sent
                // arrived corrupted. Write the bytes ourselves.
                var bytes = Encoding.UTF8.GetBytes(line + "\n");
                var stream = process.StandardInput.BaseStream;
                using (var cancel = new CancellationTokenSource())
                {
                    var write = stream.WriteAsync(bytes, 0, bytes.Length, cancel.Token);
                    if (!await CompletesWithin(write, WriteTimeout).ConfigureAwait(false))
                    {
                        _writeStuck = true;
                        cancel.Cancel();
                        ObserveAbandoned(write);
                        throw new TimeoutException(
                            "The Plato agent process did not accept a write within " +
                            (int)WriteTimeout.TotalSeconds + " s.");
                    }

                    await write.ConfigureAwait(false);
                    var flush = stream.FlushAsync(cancel.Token);
                    if (!await CompletesWithin(flush, WriteTimeout).ConfigureAwait(false))
                    {
                        _writeStuck = true;
                        cancel.Cancel();
                        ObserveAbandoned(flush);
                        throw new TimeoutException(
                            "The Plato agent process did not accept a write within " +
                            (int)WriteTimeout.TotalSeconds + " s.");
                    }

                    await flush.ConfigureAwait(false);
                }
            }
            catch (OperationCanceledException)
            {
                throw new TimeoutException(
                    "The Plato agent process did not accept a write within " +
                    (int)WriteTimeout.TotalSeconds + " s.");
            }
            finally
            {
                _writeGate.Release();
            }
        }

        private static async Task<bool> CompletesWithin(Task operation, TimeSpan timeout)
        {
            using (var delayGate = new CancellationTokenSource())
            {
                var delay = Task.Delay(timeout, delayGate.Token);
                if (await Task.WhenAny(operation, delay).ConfigureAwait(false) != operation)
                {
                    return false;
                }

                delayGate.Cancel();
                return true;
            }
        }

        private static void ObserveAbandoned(Task task)
        {
            _ = task.ContinueWith(
                completed => { _ = completed.Exception; },
                CancellationToken.None,
                TaskContinuationOptions.OnlyOnFaulted | TaskContinuationOptions.ExecuteSynchronously,
                TaskScheduler.Default);
        }

        private async Task ReadStdoutAsync(Process process)
        {
            try
            {
                while (true)
                {
                    var line = await process.StandardOutput.ReadLineAsync().ConfigureAwait(false);
                    if (line == null)
                    {
                        break;
                    }

                    if (line.Length > 0)
                    {
                        // 2026-12-18: one bad line or a throwing event handler
                        // must not end the reader for the life of the window.
                        // Log it and keep reading the next line.
                        try
                        {
                            HandleLine(line);
                        }
                        catch (Exception lineError)
                        {
                            Log("stdout line failed: " + lineError.GetType().Name + ": " + lineError.Message);
                        }
                    }
                }
            }
            catch (Exception error)
            {
                if (!_disposed)
                {
                    Log("stdout reader stopped: " + error.Message);
                }
            }
        }

        private async Task ReadStderrAsync(Process process)
        {
            try
            {
                while (true)
                {
                    var line = await process.StandardError.ReadLineAsync().ConfigureAwait(false);
                    if (line == null)
                    {
                        break;
                    }

                    Log("stderr: " + line);
                }
            }
            catch (Exception)
            {
                // The process left; nothing to read.
            }
        }

        private void HandleLine(string line)
        {
            var message = Protocol.Parse(line);
            if (message == null)
            {
                Log("protocol: a line was not JSON: " + Truncate(line));
                return;
            }

            var id = Protocol.IdOf(message);
            var method = message.Value<string>("method");
            if (method == null)
            {
                if (id == null)
                {
                    return;
                }

                PendingRequest? pending = null;
                lock (_pending)
                {
                    if (_pending.TryGetValue(id.Value, out pending))
                    {
                        _pending.Remove(id.Value);
                    }
                }

                pending?.Completion.TrySetResult(message);
                return;
            }

            var parameters = message["params"] as JObject ?? new JObject();
            switch (method)
            {
                case "webview.html":
                    LastHtml = parameters.Value<string>("html") ?? string.Empty;
                    WebviewHtml?.Invoke(LastHtml);
                    break;
                case "webview.post":
                    WebviewPost?.Invoke(parameters["message"] ?? JValue.CreateNull());
                    break;
                case "panel.reveal":
                    PanelReveal?.Invoke();
                    break;
                case "panel.attention":
                    PanelAttention?.Invoke(parameters.Value<string>("message") ?? string.Empty);
                    break;
                case "panel.disposed":
                    PanelDisposed?.Invoke();
                    break;
                case "log":
                    Log("[sidecar] " + parameters.Value<string>("level") + ": " + parameters.Value<string>("message"));
                    break;
                case "secrets.get":
                case "secrets.store":
                case "secrets.delete":
                    if (HandleSecrets(id, method, parameters))
                    {
                        return;
                    }

                    break;
                case "ui.quickPick":
                case "ui.inputBox":
                case "ui.openDialog":
                case "ui.message":
                    HandleUi(id, method, parameters);
                    return;
                case "editor.open":
                case "editor.closeActive":
                    HandleEditor(id, method, parameters);
                    return;
                case "env.openExternal":
                    HandleExternal(id, method, parameters);
                    return;
                case "copilot.listModels":
                case "copilot.send":
                case "copilot.cancel":
                case "copilot.status":
                    HandleCopilot(id, method, parameters);
                    return;
                default:
                    if (id != null)
                    {
                        _ = RespondErrorAsync(id.Value, -32601, "unknown method: " + method);
                    }

                    break;
            }
        }

        private bool HandleSecrets(long? id, string method, JObject parameters)
        {
            if (id == null)
            {
                return true;
            }

            var requestId = id.Value;
            _ = Task.Run(async () =>
            {
                try
                {
                    var key = parameters.Value<string>("key");
                    if (key == null || key.Length == 0)
                    {
                        await RespondErrorAsync(requestId, -32602, "secrets: key is required").ConfigureAwait(false);
                        return;
                    }

                    switch (method)
                    {
                        case "secrets.get":
                            var value = CredentialStore.Get(key);
                            await RespondAsync(requestId, value != null ? new { value } : (object)new { }).ConfigureAwait(false);
                            break;
                        case "secrets.store":
                            CredentialStore.Store(key, parameters.Value<string>("value") ?? string.Empty);
                            await RespondAsync(requestId, new { ok = true }).ConfigureAwait(false);
                            break;
                        case "secrets.delete":
                            CredentialStore.Delete(key);
                            await RespondAsync(requestId, new { ok = true }).ConfigureAwait(false);
                            break;
                    }
                }
                catch (Exception error)
                {
                    Log("secrets." + method + ": " + error.Message);
                    await RespondErrorAsync(requestId, -32000, error.Message).ConfigureAwait(false);
                }
            });
            return true;
        }

        private void HandleUi(long? id, string method, JObject parameters)
        {
            if (id == null)
            {
                return;
            }

            var requestId = id.Value;
            _ = _jtf.RunAsync(async () =>
            {
                try
                {
                    await _jtf.SwitchToMainThreadAsync();
                    switch (method)
                    {
                        case "ui.quickPick":
                        {
                            var items = parameters["items"]?.ToObject<List<QuickPickEntry>>() ?? new List<QuickPickEntry>();
                            var index = QuickPickWindow.Show(_serviceProvider, parameters.Value<string>("placeHolder"), items);
                            await RespondAsync(requestId, index.HasValue ? new { index = index.Value } : (object)new { }).ConfigureAwait(false);
                            break;
                        }

                        case "ui.inputBox":
                        {
                            var value = InputBoxWindow.Show(
                                _serviceProvider,
                                parameters.Value<string>("prompt"),
                                parameters.Value<bool>("password"),
                                parameters.Value<string>("value"));
                            await RespondAsync(requestId, value != null ? new { value } : (object)new { }).ConfigureAwait(false);
                            break;
                        }

                        case "ui.openDialog":
                        {
                            var paths = FileDialogService.Show(
                                parameters.Value<string>("openLabel"),
                                parameters.Value<string>("defaultPath"),
                                parameters.Value<bool>("canSelectMany"));
                            await RespondAsync(
                                requestId,
                                paths == null ? (object)new { } : new { paths }).ConfigureAwait(false);
                            break;
                        }

                        case "ui.message":
                        {
                            // 2026-12-09: a notice must not block. Only a modal
                            // confirmation keeps the dialog; a notice with a
                            // button is an info bar on the main window, and a
                            // pure-text notice is a status-bar line. The answer
                            // to the caller is the clicked action, or nothing
                            // when the bar is dismissed or the line is shown.
                            var actions = parameters["actions"]?.ToObject<List<string>>() ?? new List<string>();
                            var message = parameters.Value<string>("message") ?? string.Empty;
                            var kind = parameters.Value<string>("kind") ?? "info";
                            if (parameters.Value<bool?>("modal") == true)
                            {
                                var action = MessageWindow.Show(
                                    _serviceProvider,
                                    kind,
                                    message,
                                    actions);
                                await RespondAsync(requestId, action != null ? new { action } : (object)new { }).ConfigureAwait(false);
                                break;
                            }

                            if (actions.Count == 0)
                            {
                                Notices.ShowStatus(_serviceProvider, message);
                                await RespondAsync(requestId, new { }).ConfigureAwait(false);
                                break;
                            }

                            var responded = false;
                            var gate = new object();
                            void Finish(string? action)
                            {
                                lock (gate)
                                {
                                    if (responded)
                                    {
                                        return;
                                    }

                                    responded = true;
                                }

                                _ = Task.Run(async () =>
                                {
                                    try
                                    {
                                        await RespondAsync(requestId, action != null ? new { action } : (object)new { }).ConfigureAwait(false);
                                    }
                                    catch (Exception error)
                                    {
                                        Log("ui.message answer: " + error.Message);
                                    }
                                });
                            }

                            if (!Notices.ShowInfoBar(_serviceProvider, kind, message, actions, Finish))
                            {
                                // The shell offered no info-bar host. A notice
                                // must still not block: the line carries the
                                // text and the caller gets no action.
                                Notices.ShowStatus(_serviceProvider, message);
                                Finish(null);
                            }

                            break;
                        }
                    }
                }
                catch (Exception error)
                {
                    Log(method + ": " + error.Message);
                    await RespondErrorAsync(requestId, -32000, error.Message).ConfigureAwait(false);
                }
            });
        }

        private void HandleEditor(long? id, string method, JObject parameters)
        {
            var requestId = id;
            _ = _jtf.RunAsync(async () =>
            {
                try
                {
                    await _jtf.SwitchToMainThreadAsync();
                    if (method == "editor.open")
                    {
                        var path = parameters.Value<string>("path");
                        if (path != null && path.Length > 0)
                        {
                            EditorService.Open(_serviceProvider, path);
                        }
                    }
                    else
                    {
                        EditorService.CloseActive(_serviceProvider);
                    }

                    if (requestId != null)
                    {
                        await RespondAsync(requestId.Value, new { ok = true }).ConfigureAwait(false);
                    }
                }
                catch (Exception error)
                {
                    Log(method + ": " + error.Message);
                    if (requestId != null)
                    {
                        await RespondErrorAsync(requestId.Value, -32000, error.Message).ConfigureAwait(false);
                    }
                }
            });
        }

        /// <summary>
        /// D49ij: opens an http(s) link from a reply in the system browser.
        /// The shared host accepts http and https only and this is the second
        /// gate (Links.Open). The reply says whether the shell started the
        /// browser; the host then tells the chat if it did not.
        /// </summary>
        private void HandleExternal(long? id, string method, JObject parameters)
        {
            var requestId = id;
            _ = _jtf.RunAsync(async () =>
            {
                try
                {
                    await _jtf.SwitchToMainThreadAsync();
                    var url = parameters.Value<string>("url");
                    var opened = Links.Open(url);
                    Log("env.openExternal: " + (opened ? "opened" : "refused"));
                    if (requestId != null)
                    {
                        await RespondAsync(requestId.Value, new { ok = opened }).ConfigureAwait(false);
                    }
                }
                catch (Exception error)
                {
                    Log(method + ": " + error.Message);
                    if (requestId != null)
                    {
                        await RespondErrorAsync(requestId.Value, -32000, error.Message).ConfigureAwait(false);
                    }
                }
            });
        }

        /// <summary>
        /// Copilot calls run on a worker thread: the probe measured every
        /// ICopilotService and ICopilotSession call succeeding from the thread
        /// pool, and a turn can wait minutes on the model or a tool approval.
        /// </summary>
        private void HandleCopilot(long? id, string method, JObject parameters)
        {
            if (id == null)
            {
                return;
            }

            var requestId = id.Value;
            _ = Task.Run(async () =>
            {
                try
                {
                    object result;
                    switch (method)
                    {
                        case "copilot.listModels":
                            result = await _copilot.ListModelsAsync().ConfigureAwait(false);
                            break;
                        case "copilot.send":
                            result = await _copilot.SendAsync(parameters).ConfigureAwait(false);
                            break;
                        case "copilot.cancel":
                            result = _copilot.Cancel(parameters);
                            break;
                        case "copilot.status":
                            result = await _copilot.StatusAsync().ConfigureAwait(false);
                            break;
                        default:
                            result = new { ok = false };
                            break;
                    }

                    await RespondAsync(requestId, result).ConfigureAwait(false);
                }
                catch (Exception error)
                {
                    Log(method + ": " + error);
                    await RespondErrorAsync(requestId, -32000, error.Message).ConfigureAwait(false);
                }
            });
        }

        /// <summary>
        /// Runs one live Copilot tool through the sidecar's tool runner. The
        /// approval card can wait minutes, so the call waits up to 30 minutes
        /// and stops early when the Copilot request is cancelled.
        /// </summary>
        private async Task<string> InvokeToolAsync(
            string requestId,
            string toolName,
            JToken? args,
            CancellationToken cancellationToken)
        {
            var started = Stopwatch.StartNew();
            Log("copilot.tool.invoke " + toolName + " request=" + requestId);
            try
            {
                var result = await RequestAsync(
                    "copilot.tool.invoke",
                    new { requestId, name = toolName, args = args ?? JValue.CreateNull() },
                    TimeSpan.FromMinutes(30),
                    cancellationToken).ConfigureAwait(false);
                if (result == null)
                {
                    Log("copilot.tool.invoke " + toolName + " returned nothing in " + started.ElapsedMilliseconds + " ms");
                    return string.Empty;
                }

                var output = result.Type == JTokenType.String
                    ? result.Value<string>() ?? string.Empty
                    : result.Value<string>("output") ?? string.Empty;
                Log("copilot.tool.invoke " + toolName + " -> " + output.Length + " chars in " + started.ElapsedMilliseconds + " ms");
                return output;
            }
            catch (Exception error)
            {
                Log("copilot.tool.invoke " + toolName + " failed after " + started.ElapsedMilliseconds + " ms: " + error.Message);
                throw;
            }
        }

        private Task RespondAsync(long id, object result) => WriteLineAsync(Protocol.Success(id, result));

        private Task RespondErrorAsync(long id, long code, string message) =>
            WriteLineAsync(Protocol.Failure(id, code, message));

        private void OnProcessExited(Process process)
        {
            Log("sidecar exited with " + SafeExitCode(process));
            // D49iq: the same sentence the page shows for a stopped sidecar.
            FailPending("Plato stopped. Run a Plato command to start it again.");

            if (!_disposed)
            {
                Exited?.Invoke(SafeExitCode(process));
            }
        }

        private void FailPending(string reason)
        {
            List<PendingRequest> pending;
            lock (_pending)
            {
                pending = new List<PendingRequest>(_pending.Values);
                _pending.Clear();
            }

            foreach (var request in pending)
            {
                request.Completion.TrySetException(new InvalidOperationException(reason));
            }
        }

        /// <summary>
        /// Stops the sidecar in the order the chat lifecycle needs. The host
        /// disposes the panel first, which cancels and awaits the run and then
        /// archives the chat (D41/D49bn); only when that call returns is the
        /// process ended. A window that closes therefore cannot cut its own
        /// archive short.
        /// </summary>
        public Task StopAsync(bool keepState = true)
        {
            lock (_stopGate)
            {
                return _stop ??= StopCoreAsync(keepState);
            }
        }

        private async Task StopCoreAsync(bool keepState)
        {
            if (_disposed)
            {
                return;
            }

            try
            {
                await RequestAsync("panel.close", new { keepState }, TimeSpan.FromSeconds(60)).ConfigureAwait(false);
            }
            catch (Exception error)
            {
                Log("panel.close: " + error.Message);
            }

            Dispose();
        }

        public void Dispose()
        {
            Process? process;
            lock (_stopGate)
            {
                if (_disposed)
                {
                    return;
                }

                _disposed = true;
                process = _process;
                _process = null;
            }

            _copilot.Dispose();
            if (process == null)
            {
                return;
            }

            try
            {
                if (!SafeHasExited(process))
                {
                    if (!_writeStuck && _writeGate.Wait(500))
                    {
                        try
                        {
                            var shutdown = Protocol.Request(Interlocked.Increment(ref _nextId), "shutdown", new { });
                            var writer = Task.Run(() =>
                            {
                                process.StandardInput.WriteLine(shutdown);
                                process.StandardInput.Flush();
                            });
                            if (!writer.Wait(2000))
                            {
                                ObserveAbandoned(writer);
                            }
                        }
                        catch (Exception error)
                        {
                            Log("shutdown write: " + error.Message);
                        }
                        finally
                        {
                            _writeGate.Release();
                        }
                    }

                    process.WaitForExit(2000);
                }
            }
            catch (Exception error)
            {
                Log("shutdown: " + error.Message);
            }

            if (!SafeHasExited(process))
            {
                KillTree(process);
            }

            process.Dispose();
            Log("sidecar stopped");
        }

        private static void KillTree(Process process)
        {
            try
            {
                var startInfo = new ProcessStartInfo("taskkill", "/PID " + process.Id + " /T /F")
                {
                    UseShellExecute = false,
                    CreateNoWindow = true,
                };
                using (var killer = Process.Start(startInfo))
                {
                    killer?.WaitForExit(5000);
                }
            }
            catch (Exception)
            {
                try
                {
                    process.Kill();
                }
                catch (Exception)
                {
                    // Already gone.
                }
            }
        }

        /// <summary>
        /// Writes one line into this window's log. The window's own file is the
        /// only place a person can look later, so a state change the shell
        /// makes on its own (a rebuilt view) must appear here.
        /// </summary>
        internal void LogNote(string message) => Log(message);

        private void Log(string message)
        {
            try
            {
                lock (_logGate)
                {
                    File.AppendAllText(
                        _logPath,
                        DateTime.Now.ToString("O") + " " + message + Environment.NewLine);
                }
            }
            catch (Exception)
            {
                // A log failure must not break a run.
            }
        }

        /// <summary>
        /// The image the sidecar process actually started from. This is the
        /// witness that a run used the bundled runtime and not a Node found on
        /// PATH, so it is logged at start.
        /// <see cref="Process.MainModule"/> is not reliable here: inside
        /// devenv.exe it returned the process's first loaded module
        /// (ntdll.dll) instead of the executable, so it named the wrong image
        /// in a field run. QueryFullProcessImageName asks the kernel for the
        /// image path directly.
        /// </summary>
        private static string ProcessImagePath(Process process)
        {
            var handle = IntPtr.Zero;
            try
            {
                handle = OpenProcess(ProcessQueryLimitedInformation, false, process.Id);
                if (handle == IntPtr.Zero)
                {
                    return "(unavailable)";
                }

                var length = 1024;
                var buffer = new StringBuilder(length);
                if (!QueryFullProcessImageName(handle, 0, buffer, ref length))
                {
                    return "(unavailable)";
                }

                return buffer.ToString();
            }
            catch (Exception)
            {
                return "(unavailable)";
            }
            finally
            {
                if (handle != IntPtr.Zero)
                {
                    CloseHandle(handle);
                }
            }
        }

        private const uint ProcessQueryLimitedInformation = 0x1000;

        [DllImport("kernel32.dll", SetLastError = true)]
        private static extern IntPtr OpenProcess(
            uint desiredAccess,
            bool inheritHandle,
            int processId);

        [DllImport("kernel32.dll", SetLastError = true, CharSet = CharSet.Unicode)]
        private static extern bool QueryFullProcessImageName(
            IntPtr process,
            uint flags,
            StringBuilder exeName,
            ref int size);

        [DllImport("kernel32.dll", SetLastError = true)]
        private static extern bool CloseHandle(IntPtr handle);

        private static bool SafeHasExited(Process process)
        {
            try
            {
                return process.HasExited;
            }
            catch (InvalidOperationException)
            {
                return true;
            }
        }

        private static int SafeExitCode(Process process)
        {
            try
            {
                return process.ExitCode;
            }
            catch (InvalidOperationException)
            {
                return -1;
            }
        }

        private static string Quote(string value) => "\"" + value + "\"";

        private static string Truncate(string value) =>
            value.Length <= 200 ? value : value.Substring(0, 200) + "…";
    }
}
