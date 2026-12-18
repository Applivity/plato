using System;
using System.Collections.Generic;
using System.Linq;
using System.Threading;
using System.Threading.Tasks;
using Microsoft.ServiceHub.Framework;
using Microsoft.VisualStudio.Copilot;
using Microsoft.VisualStudio.Shell;
using Microsoft.VisualStudio.Shell.ServiceBroker;
using Newtonsoft.Json.Linq;

namespace Plato.Vs.Bridge
{
    /// <summary>
    /// GitHub Copilot through Visual Studio's brokered service
    /// (Microsoft.VisualStudio.Copilot 0.3), the vscode.lm analogue the Node
    /// sidecar reaches through the shim. Every rule here was measured by the
    /// 2026-12-14 probe:
    /// - the proxy comes from SVsBrokeredServiceContainer and every call works
    ///   on a worker thread (no main-thread hop);
    /// - a session created with StartSessionAsync keeps context and is
    ///   isolated from other sessions;
    /// - concurrent sends on one session cross answers, so sends are
    ///   serialised per conversation;
    /// - a cancelled send returns Success with no parts, so the caller's token
    ///   is the truth;
    /// - a model is selected exactly (RequireExactFamily) or an unavailable id
    ///   silently falls back to gpt-5.3-codex; the exact miss is a Failure with
    ///   a CopilotContentSystemDiagnosticPart;
    /// - tools run only through a live ICopilotFunction attached to the
    ///   request; there is no tool-result follow-up message;
    /// - images cross as CopilotContentImagePart; no PDF/document part exists;
    /// - the model object has no Version and no context-window field.
    ///
    /// Privacy: only the sessions started here are used. No member that
    /// enumerates, reads or writes the user's own Copilot data is called.
    /// </summary>
    public sealed class CopilotBridge : IDisposable
    {
        private const string ClientId = "Plato.Vs";
        private const int MaxToolDescription = 1024;

        // 2026-12-18: a send that waits this long on the Copilot service with
        // no answer and no tool call in flight fails with a clear error and
        // releases the conversation gate. Time spent inside a live tool call
        // (an approval card, a long command) does not count: the deadline is
        // paused while the tool runs and re-armed when it returns.
        private static readonly TimeSpan SendIdleTimeout = TimeSpan.FromMinutes(10);
        private static readonly TimeSpan CancelGrace = TimeSpan.FromSeconds(10);

        /// <summary>
        /// The idle deadline for one send. Token is what the service sees
        /// (user cancel or timeout); Expired completes only when the timeout
        /// fired. Pause/Resume exclude live tool calls from the idle count.
        /// </summary>
        private sealed class SendDeadline : IDisposable
        {
            private readonly object _gate = new object();
            private readonly CancellationTokenSource _timeout = new CancellationTokenSource();
            private readonly CancellationTokenSource _linked;
            private int _paused;
            private bool _disposed;

            public SendDeadline(CancellationToken userToken)
            {
                _linked = CancellationTokenSource.CreateLinkedTokenSource(userToken, _timeout.Token);
                Expired = Task.Delay(Timeout.Infinite, _timeout.Token);
                _timeout.CancelAfter(SendIdleTimeout);
            }

            public CancellationToken Token => _linked.Token;

            public Task Expired { get; }

            public bool TimedOut
            {
                get
                {
                    lock (_gate)
                    {
                        return _timeout.IsCancellationRequested && _paused == 0;
                    }
                }
            }

            public void Pause()
            {
                lock (_gate)
                {
                    if (_disposed)
                    {
                        return;
                    }

                    _paused++;
                    try
                    {
                        _timeout.CancelAfter(Timeout.Infinite);
                    }
                    catch (ObjectDisposedException)
                    {
                    }
                }
            }

            public void Resume()
            {
                lock (_gate)
                {
                    if (_disposed)
                    {
                        return;
                    }

                    if (_paused > 0)
                    {
                        _paused--;
                    }

                    if (_paused == 0)
                    {
                        try
                        {
                            _timeout.CancelAfter(SendIdleTimeout);
                        }
                        catch (ObjectDisposedException)
                        {
                        }
                    }
                }
            }

            public void Dispose()
            {
                lock (_gate)
                {
                    if (_disposed)
                    {
                        return;
                    }

                    _disposed = true;
                }

                try
                {
                    _timeout.Cancel();
                }
                catch (ObjectDisposedException)
                {
                }

                try
                {
                    _timeout.Dispose();
                }
                catch (Exception)
                {
                }

                try
                {
                    _linked.Dispose();
                }
                catch (Exception)
                {
                }
            }
        }

        private sealed class SessionEntry
        {
            public SemaphoreSlim Gate { get; } = new SemaphoreSlim(1, 1);
            public ICopilotSession? Session { get; set; }
        }

        private readonly Func<string, string, JToken?, CancellationToken, Task<string>> _invokeTool;
        private readonly Action<string> _log;
        private readonly SemaphoreSlim _connectGate = new SemaphoreSlim(1, 1);
        private readonly object _gate = new object();
        private readonly Dictionary<string, SessionEntry> _sessions = new Dictionary<string, SessionEntry>();
        private readonly Dictionary<string, CancellationTokenSource> _inflight = new Dictionary<string, CancellationTokenSource>();

        private ICopilotService? _service;
        private SessionEntry? _modelsEntry;
        private bool _disposed;

        public CopilotBridge(
            Func<string, string, JToken?, CancellationToken, Task<string>> invokeTool,
            Action<string>? log = null)
        {
            _invokeTool = invokeTool;
            _log = log ?? (_ => { });
        }

        /* ----------------------------------------------------------- service */

        private async Task<ICopilotService> GetServiceAsync(CancellationToken cancellationToken)
        {
            var existing = _service;
            if (existing != null)
            {
                return existing;
            }

            await _connectGate.WaitAsync(cancellationToken).ConfigureAwait(false);
            try
            {
                existing = _service;
                if (existing != null)
                {
                    return existing;
                }

                var container = await AsyncServiceProvider.GlobalProvider
                    .GetServiceAsync<SVsBrokeredServiceContainer, IBrokeredServiceContainer>()
                    .ConfigureAwait(false);
                if (container == null)
                {
                    throw new InvalidOperationException("Visual Studio's Copilot service container is not available.");
                }

                var broker = container.GetFullAccessServiceBroker();
                var service = await broker
                    .GetProxyAsync<ICopilotService>(CopilotDescriptors.CopilotService, cancellationToken)
                    .ConfigureAwait(false);
                if (service == null)
                {
                    throw new InvalidOperationException("Visual Studio's Copilot service is not available.");
                }

                _service = service;
                return service;
            }
            finally
            {
                _connectGate.Release();
            }
        }

        private static async Task RequireBackendAsync(ICopilotService service, CancellationToken cancellationToken)
        {
            bool enabled;
            try
            {
                enabled = await service.IsBackendModeEnabledAsync(cancellationToken).ConfigureAwait(false);
            }
            catch (Exception error)
            {
                throw new InvalidOperationException(
                    "Visual Studio's Copilot backend could not be asked whether it is enabled: " + error.Message);
            }

            if (!enabled)
            {
                throw new InvalidOperationException("The Visual Studio Copilot backend is not enabled.");
            }
        }

        private static async Task<ICopilotSession> StartSessionAsync(
            ICopilotService service,
            string name,
            CancellationToken cancellationToken)
        {
            var session = await service.StartSessionAsync(
                new CopilotSessionOptions(new CopilotClientId(ClientId))
                {
                    Name = name,
                    ShouldPersist = false,
                },
                cancellationToken).ConfigureAwait(false);
            if (session == null)
            {
                throw new InvalidOperationException("Visual Studio's Copilot service returned no session.");
            }

            return session;
        }

        private SessionEntry GetSessionEntry(string key)
        {
            lock (_gate)
            {
                if (!_sessions.TryGetValue(key, out var entry))
                {
                    entry = new SessionEntry();
                    _sessions[key] = entry;
                }

                return entry;
            }
        }

        /* ------------------------------------------------------------ models */

        /// <summary>The contract assembly version: the stable version fallback.</summary>
        private static readonly string ModelVersion =
            typeof(ICopilotService).Assembly.GetName().Version?.ToString() ?? "0";

        /// <summary>
        /// Every offered model: { id, name, family, version, maxInputTokens,
        /// toolCalling, imageInput, endpoint }. The service exposes no Version
        /// and no context window, so version is the Copilot contract assembly
        /// version and maxInputTokens is 0 (the host's rough fallback).
        /// Models the service marks Disabled or Unavailable, or does not mark
        /// UserSelectable, are left out: UserSelectable is the set Visual
        /// Studio's own model picker offers (14 models on 2026-12-15).
        /// </summary>
        public async Task<IReadOnlyList<object>> ListModelsAsync()
        {
            var ct = CancellationToken.None;
            var service = await GetServiceAsync(ct).ConfigureAwait(false);
            await RequireBackendAsync(service, ct).ConfigureAwait(false);
            var entry = _modelsEntry ??= new SessionEntry();
            await entry.Gate.WaitAsync(ct).ConfigureAwait(false);
            try
            {
                entry.Session ??= await StartSessionAsync(service, "plato-models", ct).ConfigureAwait(false);
                var models = await entry.Session.GetDefaultModelsAsync(ct).ConfigureAwait(false);
                var list = new List<object>();
                if (models != null)
                {
                    foreach (var model in models)
                    {
                        if (model == null)
                        {
                            continue;
                        }

                        if (model.State == CopilotModelState.Disabled ||
                            model.State == CopilotModelState.Unavailable ||
                            !model.UserSelectable)
                        {
                            continue;
                        }

                        var capabilities = model.Capabilities;
                        var tools =
                            (capabilities & (CopilotModelCapabilities.ToolCalls | CopilotModelCapabilities.ParallelToolCalls)) != 0;
                        var vision = (capabilities & CopilotModelCapabilities.Vision) != 0;
                        var id = model.Id ?? string.Empty;
                        list.Add(new
                        {
                            id,
                            name = !string.IsNullOrEmpty(model.DisplayName)
                                ? model.DisplayName
                                : !string.IsNullOrEmpty(model.Name) ? model.Name : id,
                            family = !string.IsNullOrEmpty(model.Family) ? model.Family : id,
                            version = ModelVersion,
                            maxInputTokens = 0,
                            toolCalling = tools ? (bool?)true : null,
                            imageInput = vision ? (bool?)true : null,
                            endpoint = model.Endpoint.ToString(),
                        });
                    }
                }

                return list;
            }
            finally
            {
                entry.Gate.Release();
            }
        }

        /// <summary>Minimal card state: backend enabled, models present.</summary>
        public async Task<object> StatusAsync()
        {
            try
            {
                var service = await GetServiceAsync(CancellationToken.None).ConfigureAwait(false);
                var enabled = await service.IsBackendModeEnabledAsync(CancellationToken.None).ConfigureAwait(false);
                if (!enabled)
                {
                    return new { backendEnabled = false, signedIn = false, models = 0 };
                }

                var models = await ListModelsAsync().ConfigureAwait(false);
                return new { backendEnabled = true, signedIn = models.Count > 0, models = models.Count };
            }
            catch (Exception error)
            {
                return new { backendEnabled = false, signedIn = false, models = 0, error = error.Message };
            }
        }

        /* -------------------------------------------------------------- send */

        /// <summary>
        /// One blocking Copilot turn. Parameters: { requestId, conversationId?,
        /// model, family?, endpoint?, messages, tools }. Returns
        /// { status, model, canRetry, parts, error }.
        /// </summary>
        public async Task<object> SendAsync(JObject parameters)
        {
            var requestId = parameters.Value<string>("requestId") ?? string.Empty;
            var modelId = parameters.Value<string>("model");
            if (string.IsNullOrEmpty(modelId))
            {
                throw new ArgumentException("copilot.send: model is required");
            }

            var family = parameters.Value<string>("family");
            var endpoint = parameters.Value<string>("endpoint");
            var conversationId = parameters.Value<string>("conversationId");
            var messages = parameters["messages"] as JArray ?? new JArray();
            var tools = parameters["tools"] as JArray ?? new JArray();

            var cts = new CancellationTokenSource();
            using var deadline = new SendDeadline(cts.Token);
            lock (_gate)
            {
                _inflight[requestId] = cts;
            }

            var started = System.Diagnostics.Stopwatch.StartNew();
            _log("copilot.send " + requestId + " model=" + modelId + " tools=" + tools.Count);
            try
            {
                var service = await GetServiceAsync(deadline.Token).ConfigureAwait(false);
                await RequireBackendAsync(service, deadline.Token).ConfigureAwait(false);
                var key = string.IsNullOrEmpty(conversationId) ? "default" : conversationId!;
                var entry = GetSessionEntry(key);
                await entry.Gate.WaitAsync(deadline.Token).ConfigureAwait(false);
                try
                {
                    entry.Session ??= await StartSessionAsync(
                        service,
                        "plato-" + key,
                        deadline.Token).ConfigureAwait(false);
                    var request = BuildRequest(
                        modelId!,
                        family,
                        endpoint,
                        messages,
                        tools,
                        requestId,
                        deadline);
                    var session = entry.Session;
                    var sendTask = session.SendRequestAsync(request, deadline.Token);
                    if (await Task.WhenAny(sendTask, deadline.Expired).ConfigureAwait(false) != sendTask)
                    {
                        // The idle deadline fired and the service has not
                        // answered yet. Give cancellation a short grace to
                        // unwind the call; if the service ignores it, detach
                        // this session so the conversation gate is not held
                        // forever by a send that never returns.
                        var settled = await Task.WhenAny(sendTask, Task.Delay(CancelGrace)).ConfigureAwait(false);
                        ObserveAbandoned(sendTask);
                        if (cts.IsCancellationRequested)
                        {
                            _log("copilot.send " + requestId + " cancelled after " + started.ElapsedMilliseconds + " ms");
                            return new { status = "Cancelled", model = (string?)null, canRetry = false, parts = Array.Empty<object>() };
                        }

                        if (settled != sendTask)
                        {
                            DetachSession(key, entry);
                            _log("copilot.send " + requestId + " timed out after " + started.ElapsedMilliseconds + " ms; the service ignored cancellation, session detached");
                        }
                        else
                        {
                            _log("copilot.send " + requestId + " timed out after " + started.ElapsedMilliseconds + " ms");
                        }

                        return TimeoutResult();
                    }

                    var response = await sendTask.ConfigureAwait(false);
                    var mapped = MapResponse(requestId, response, cts.IsCancellationRequested);
                    _log("copilot.send " + requestId + " finished in " + started.ElapsedMilliseconds + " ms");
                    return mapped;
                }
                finally
                {
                    entry.Gate.Release();
                }
            }
            catch (OperationCanceledException) when (cts.IsCancellationRequested)
            {
                return new { status = "Cancelled", model = (string?)null, canRetry = false, parts = Array.Empty<object>() };
            }
            catch (OperationCanceledException) when (deadline.TimedOut)
            {
                _log("copilot.send " + requestId + " timed out after " + started.ElapsedMilliseconds + " ms while waiting on the Copilot service");
                return TimeoutResult();
            }
            catch (Exception error) when (deadline.TimedOut && !cts.IsCancellationRequested)
            {
                _log("copilot.send " + requestId + " timed out after " + started.ElapsedMilliseconds +
                    " ms while waiting on the Copilot service (" + error.GetType().Name + ": " + error.Message + ")");
                return TimeoutResult();
            }
            finally
            {
                lock (_gate)
                {
                    _inflight.Remove(requestId);
                }

                deadline.Dispose();
                cts.Dispose();
            }
        }

        private static object TimeoutResult() => new
        {
            status = "Failure",
            model = (string?)null,
            canRetry = true,
            parts = Array.Empty<object>(),
            error = "GitHub Copilot in Visual Studio did not answer within " +
                (int)SendIdleTimeout.TotalMinutes +
                " minutes. Plato cancelled the request; send again to retry.",
        };

        private void DetachSession(string key, SessionEntry entry)
        {
            lock (_gate)
            {
                if (_sessions.TryGetValue(key, out var current) && ReferenceEquals(current, entry))
                {
                    _sessions.Remove(key);
                }
            }

            var session = entry.Session;
            entry.Session = null;
            try
            {
                (session as IDisposable)?.Dispose();
            }
            catch (Exception)
            {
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

        /// <summary>copilot.cancel { requestId }: abort the send's token.</summary>
        public object Cancel(JObject parameters)
        {
            var requestId = parameters.Value<string>("requestId");
            if (string.IsNullOrEmpty(requestId))
            {
                return new { ok = false };
            }

            CancellationTokenSource? cts;
            lock (_gate)
            {
                _inflight.TryGetValue(requestId!, out cts);
            }

            if (cts == null)
            {
                return new { ok = false };
            }

            try
            {
                cts.Cancel();
                return new { ok = true };
            }
            catch (ObjectDisposedException)
            {
                return new { ok = false };
            }
        }

        private CopilotRequest BuildRequest(
            string modelId,
            string? family,
            string? endpoint,
            JArray messages,
            JArray tools,
            string requestId,
            SendDeadline deadline)
        {
            var requestedFamily = string.IsNullOrEmpty(family) ? modelId : family!;
            CopilotModelRequest modelRequest;
            if (!string.Equals(requestedFamily, modelId, StringComparison.Ordinal))
            {
                modelRequest = new CopilotModelRequest(
                    requestedFamily,
                    modelId,
                    CopilotModelCapabilities.None,
                    CopilotModelPurpose.Chat,
                    ParseEndpoint(endpoint),
                    true,
                    null);
            }
            else
            {
                modelRequest = new CopilotModelRequest(requestedFamily) { RequireExactFamily = true };
            }

            var request = new CopilotRequest { Model = modelRequest };

            // The session keeps earlier turns; the new content is the last
            // user message the provider sent.
            var content = LastUserContent(messages);
            if (content == null)
            {
                throw new InvalidOperationException("copilot.send: the request has no user message.");
            }

            var partCount = 0;
            foreach (var item in content.OfType<JObject>())
            {
                var type = item.Value<string>("type");
                switch (type)
                {
                    case "text":
                        request = request.WithContent(new CopilotContentTextPart(item.Value<string>("value") ?? string.Empty));
                        partCount++;
                        break;
                    case "data":
                    case "image":
                        request = request.WithContent(ImagePart(item));
                        partCount++;
                        break;
                    case "toolResult":
                        var text = ToolResultText(item);
                        if (text.Length > 0)
                        {
                            request = request.WithContent(new CopilotContentTextPart(text));
                            partCount++;
                        }

                        break;
                }
            }

            if (partCount == 0)
            {
                throw new InvalidOperationException("copilot.send: the last user message has no content the Copilot service accepts.");
            }

            if (tools.Count > 0)
            {
                var functions = new List<CopilotFunctionDescriptor>();
                foreach (var tool in tools.OfType<JObject>())
                {
                    var name = tool.Value<string>("name");
                    if (string.IsNullOrEmpty(name))
                    {
                        continue;
                    }

                    var description = tool.Value<string>("description") ?? string.Empty;
                    // The GitHub Copilot API enforces a 1024-character limit
                    // on a function description and answers 400 BadRequest
                    // above it (ask_user's was 1065 characters).
                    if (description.Length > MaxToolDescription)
                    {
                        description = description.Substring(0, MaxToolDescription - 1) + "…";
                        _log("copilot.send " + requestId + " truncated tool description " + name + " to " + MaxToolDescription + " chars");
                    }

                    var arguments = BuildArguments(tool["inputSchema"] as JObject);
                    // The Copilot API answers 400 BadRequest for a function
                    // tool whose parameters object is missing (the service
                    // emits none for a zero-property tool), so a tool with
                    // no parameters gets one optional dummy input to make
                    // the service emit a parameters object.
                    if (arguments.Count == 0)
                    {
                        arguments = new List<CopilotFunctionInputDescriptor>
                        {
                            new CopilotFunctionInputDescriptor("_unused", "Leave empty.", typeof(string))
                            {
                                IsRequired = false,
                            },
                        };
                        _log("copilot.send " + requestId + " added optional _unused input to no-parameter tool " + name);
                    }

                    var descriptor = new CopilotLocalFunctionDescriptor(
                        name!,
                        description,
                        CopilotConfirmationRequirement.NotRequired)
                    {
                        Arguments = arguments,
                        IsEnabledByDefault = true,
                        ReturnType = CopilotTypeName.Get(typeof(string)),
                        Function = new BridgeFunction(
                            _invokeTool,
                            requestId,
                            name!,
                            deadline.Token,
                            deadline.Pause,
                            deadline.Resume),
                    };
                    functions.Add(descriptor);
                }

                if (functions.Count > 0)
                {
                    request = request.WithFunctions(functions);
                }
            }

            return request;
        }

        private static CopilotModelEndpoint ParseEndpoint(string? endpoint)
        {
            if (!string.IsNullOrEmpty(endpoint) &&
                Enum.TryParse<CopilotModelEndpoint>(endpoint, true, out var parsed))
            {
                return parsed;
            }

            return CopilotModelEndpoint.GitHub;
        }

        private static JArray? LastUserContent(JArray messages)
        {
            for (var i = messages.Count - 1; i >= 0; i--)
            {
                if (messages[i] is JObject message &&
                    string.Equals(message.Value<string>("role"), "user", StringComparison.OrdinalIgnoreCase))
                {
                    return message["content"] as JArray;
                }
            }

            return null;
        }

        private static string ToolResultText(JObject part)
        {
            var content = part["content"];
            if (content is JArray items)
            {
                return string.Join("\n", items.Select(item => item?.ToString() ?? string.Empty));
            }

            return content?.ToString() ?? string.Empty;
        }

        private static CopilotContentImagePart ImagePart(JObject part)
        {
            var mime = part.Value<string>("mimeType") ?? "application/octet-stream";
            if (!mime.StartsWith("image/", StringComparison.OrdinalIgnoreCase))
            {
                throw new NotSupportedException(
                    "GitHub Copilot in Visual Studio cannot accept " + mime + " attachments here; only images are supported.");
            }

            var data = part.Value<string>("data") ?? string.Empty;
            var comma = data.StartsWith("data:", StringComparison.Ordinal) ? data.IndexOf(',') : -1;
            var bytes = Convert.FromBase64String(comma >= 0 ? data.Substring(comma + 1) : data);
            var size = ImageSize(bytes);
            return new CopilotContentImagePart(bytes, mime, size.Width, size.Height);
        }

        private static (int Width, int Height) ImageSize(byte[] data)
        {
            // PNG: signature 8 bytes, IHDR length 4, "IHDR" 4, then big-endian width and height.
            if (data.Length >= 24 &&
                data[0] == 0x89 && data[1] == 0x50 && data[2] == 0x4E && data[3] == 0x47)
            {
                var width = (data[16] << 24) | (data[17] << 16) | (data[18] << 8) | data[19];
                var height = (data[20] << 24) | (data[21] << 16) | (data[22] << 8) | data[23];
                return (width, height);
            }

            // GIF: little-endian width and height at bytes 6..9.
            if (data.Length >= 10 &&
                data[0] == (byte)'G' && data[1] == (byte)'I' && data[2] == (byte)'F')
            {
                return (data[6] | (data[7] << 8), data[8] | (data[9] << 8));
            }

            // JPEG: walk segments to a start-of-frame marker (height then width).
            if (data.Length > 4 && data[0] == 0xFF && data[1] == 0xD8)
            {
                var i = 2;
                while (i + 9 < data.Length)
                {
                    if (data[i] != 0xFF)
                    {
                        i++;
                        continue;
                    }

                    var marker = data[i + 1];
                    if (marker == 0xD8 || marker == 0xD9 || (marker >= 0xD0 && marker <= 0xD7))
                    {
                        i += 2;
                        continue;
                    }

                    var length = (data[i + 2] << 8) | data[i + 3];
                    if (length < 2)
                    {
                        break;
                    }

                    var frame = (marker >= 0xC0 && marker <= 0xC3) || (marker >= 0xC5 && marker <= 0xC7) ||
                                (marker >= 0xC9 && marker <= 0xCB) || (marker >= 0xCD && marker <= 0xCF);
                    if (frame)
                    {
                        return ((data[i + 7] << 8) | data[i + 8], (data[i + 5] << 8) | data[i + 6]);
                    }

                    i += 2 + length;
                }
            }

            // WebP (VP8X): canvas width-1 and height-1 as 24-bit little-endian.
            if (data.Length >= 30 &&
                data[0] == (byte)'R' && data[1] == (byte)'I' && data[2] == (byte)'F' && data[3] == (byte)'F' &&
                data[8] == (byte)'W' && data[9] == (byte)'E' && data[10] == (byte)'B' && data[11] == (byte)'P' &&
                data[12] == (byte)'V' && data[13] == (byte)'P' && data[14] == (byte)'8' && data[15] == (byte)'X')
            {
                var width = 1 + (data[24] | (data[25] << 8) | (data[26] << 16));
                var height = 1 + (data[27] | (data[28] << 8) | (data[29] << 16));
                return (width, height);
            }

            return (0, 0);
        }

        /// <summary>
        /// Tool parameters from the canonical JSON schema: one typed input
        /// descriptor per top-level property, with ONLY the shape the round-5
        /// probe proved — CopilotFunctionInputDescriptor(name, description,
        /// Type) with primitive types (string, number, integer, boolean).
        /// The Copilot API answered 400 BadRequest to requests carrying the
        /// richer schemas (JsonNode/CopilotJsonSchema arrays and objects,
        /// minItems/maxLength/enum keywords), so array and object properties
        /// are offered as JSON-encoded strings here and every tool has at
        /// least one required property (no empty `required` array).
        /// A tool with no parameters returns an EMPTY list (never null) and
        /// the caller skips it.
        /// </summary>
        private static IReadOnlyList<CopilotFunctionInputDescriptor> BuildArguments(JObject? schema)
        {
            var arguments = new List<CopilotFunctionInputDescriptor>();
            var properties = schema?["properties"] as JObject;
            if (properties == null || properties.Count == 0)
            {
                return arguments;
            }

            var required = new HashSet<string>(StringComparer.Ordinal);
            if (schema!["required"] is JArray requiredNames)
            {
                foreach (var item in requiredNames)
                {
                    var name = item.Value<string>();
                    if (!string.IsNullOrEmpty(name))
                    {
                        required.Add(name!);
                    }
                }
            }

            var hasRequired = properties.Properties().Any(p => required.Contains(p.Name));
            var index = 0;
            foreach (var property in properties.Properties())
            {
                var propertySchema = property.Value as JObject;
                var jsonType = propertySchema?.Value<string>("type");
                var description = propertySchema?.Value<string>("description");
                if (string.IsNullOrEmpty(description))
                {
                    description = "The " + property.Name.Replace('_', ' ') + " input.";
                }

                if (jsonType == "array" || jsonType == "object")
                {
                    description += " (JSON-encoded " + jsonType + ".)";
                }

                var isRequired = required.Contains(property.Name) || (!hasRequired && index == 0);
                arguments.Add(new CopilotFunctionInputDescriptor(
                    property.Name,
                    description!,
                    ClrTypeFor(jsonType))
                {
                    IsRequired = isRequired,
                });
                index++;
            }

            return arguments;
        }

        private static Type ClrTypeFor(string? jsonType)
        {
            switch (jsonType)
            {
                case "number":
                    return typeof(double);
                case "integer":
                    return typeof(int);
                case "boolean":
                    return typeof(bool);
                default:
                    return typeof(string);
            }
        }

        private object MapResponse(string requestId, CopilotResponse? response, bool cancelled)
        {
            if (cancelled || (response != null && response.Status == CopilotResponseStatus.Success &&
                              (response.Content == null || response.Content.Count == 0) && response.Model == null))
            {
                _log("copilot.send " + requestId + " cancelled");
                return new { status = "Cancelled", model = (string?)null, canRetry = false, parts = Array.Empty<object>() };
            }

            if (response == null)
            {
                _log("copilot.send " + requestId + " returned no response");
                return new
                {
                    status = "Failure",
                    model = (string?)null,
                    canRetry = false,
                    parts = Array.Empty<object>(),
                    error = "Visual Studio's Copilot service returned no response.",
                };
            }

            var parts = new List<object>();
            string? firstDiagnostic = null;
            string? failureCode = null;
            string? failureHttp = null;
            if (response.Content != null)
            {
                foreach (var part in response.Content)
                {
                    switch (part)
                    {
                        case CopilotContentTextPart text:
                            parts.Add(new { type = "text", text = text.Content ?? string.Empty });
                            break;
                        case CopilotContentFunctionPart function:
                            parts.Add(new
                            {
                                type = "function",
                                name = function.Function?.Name ?? string.Empty,
                                result = FunctionResultText(function.Result),
                            });
                            break;
                        case CopilotContentSystemDiagnosticPart diagnostic:
                            var message = diagnostic.Message ?? string.Empty;
                            if (firstDiagnostic == null || firstDiagnostic.Length == 0)
                            {
                                firstDiagnostic = message;
                            }

                            failureCode ??= diagnostic.Code;
                            if (failureHttp == null &&
                                diagnostic.Data != null &&
                                diagnostic.Data.TryGetValue("http_status", out var httpStatus) &&
                                !string.IsNullOrEmpty(httpStatus))
                            {
                                failureHttp = httpStatus;
                            }

                            _log("copilot.send " + requestId + " diagnostic severity=" + diagnostic.Severity
                                + " source=" + (diagnostic.Source ?? string.Empty)
                                + " code=" + (diagnostic.Code ?? string.Empty)
                                + " message=" + message
                                + " data=" + DescribeMap(diagnostic.Data)
                                + " localData=" + DescribeMap(diagnostic.LocalData)
                                + " stackTrace=" + (diagnostic.StackTrace ?? string.Empty));
                            parts.Add(new
                            {
                                type = "diagnostic",
                                severity = diagnostic.Severity.ToString(),
                                source = diagnostic.Source ?? string.Empty,
                                code = diagnostic.Code ?? string.Empty,
                                message,
                                data = ToMap(diagnostic.Data),
                                localData = ToMap(diagnostic.LocalData),
                                stackTrace = diagnostic.StackTrace ?? string.Empty,
                            });
                            break;
                        case CopilotContentReasoningPart reasoning:
                            parts.Add(new { type = "reasoning", text = reasoning.Content ?? string.Empty });
                            break;
                        default:
                            parts.Add(new { type = "other", kind = part?.GetType().Name ?? "null" });
                            break;
                    }
                }
            }

            var status = response.Status.ToString();
            string? error = null;
            if (status != "Success")
            {
                if (!string.IsNullOrEmpty(firstDiagnostic))
                {
                    error = firstDiagnostic;
                }
                else
                {
                    var detail = string.IsNullOrEmpty(failureCode) ? string.Empty : failureCode;
                    if (!string.IsNullOrEmpty(failureHttp))
                    {
                        detail = detail.Length > 0 ? detail + ", HTTP " + failureHttp : "HTTP " + failureHttp;
                    }

                    error = "GitHub Copilot in Visual Studio returned " + status +
                        (detail.Length > 0 ? " (" + detail + ")." : ".");
                }

                _log("copilot.send " + requestId + " status=" + status + " model=" + (response.Model?.Id ?? "") + " error=" + error);
            }

            return new
            {
                status,
                model = response.Model?.Id,
                canRetry = response.CanRetry,
                parts,
                error,
            };
        }

        private static string DescribeMap(IReadOnlyDictionary<string, string>? map)
        {
            if (map == null || map.Count == 0)
            {
                return "{}";
            }

            return "{" + string.Join("; ", map.Select(pair => pair.Key + "=" + (pair.Value ?? string.Empty))) + "}";
        }

        private static string FunctionResultText(CopilotFunctionResult? result)
        {
            if (result is CopilotFunctionValueResult value && value.Value?.Value != null)
            {
                return Convert.ToString(value.Value.Value, System.Globalization.CultureInfo.InvariantCulture) ?? string.Empty;
            }

            return result == null ? string.Empty : result.ToString() ?? string.Empty;
        }

        private static Dictionary<string, string> ToMap(IReadOnlyDictionary<string, string>? map)
        {
            var copy = new Dictionary<string, string>(StringComparer.Ordinal);
            if (map != null)
            {
                foreach (var pair in map)
                {
                    copy[pair.Key] = pair.Value ?? string.Empty;
                }
            }

            return copy;
        }

        public void Dispose()
        {
            if (_disposed)
            {
                return;
            }

            _disposed = true;
            List<SessionEntry> entries;
            List<CancellationTokenSource> inflight;
            ICopilotService? service;
            lock (_gate)
            {
                entries = _sessions.Values.ToList();
                if (_modelsEntry != null)
                {
                    entries.Add(_modelsEntry);
                }

                inflight = _inflight.Values.ToList();
                _inflight.Clear();
                _sessions.Clear();
                _modelsEntry = null;
                service = _service;
                _service = null;
            }

            foreach (var cts in inflight)
            {
                try
                {
                    cts.Cancel();
                }
                catch (ObjectDisposedException)
                {
                }
            }

            foreach (var entry in entries)
            {
                var session = entry.Session;
                entry.Session = null;
                try
                {
                    (session as IDisposable)?.Dispose();
                }
                catch (Exception)
                {
                }
            }

            try
            {
                (service as IDisposable)?.Dispose();
            }
            catch (Exception)
            {
            }
        }

        /// <summary>
        /// One live tool for one request. The model calls it mid-turn; the
        /// call is forwarded to the sidecar, which runs Plato's tool runner
        /// and answers with the string the model reads as the tool result.
        /// Dispose is idempotent and has no action of its own.
        /// </summary>
        private sealed class BridgeFunction : ICopilotFunction
        {
            private readonly Func<string, string, JToken?, CancellationToken, Task<string>> _invoke;
            private readonly string _requestId;
            private readonly string _name;
            private readonly CancellationToken _requestToken;
            private readonly Action? _activityStarted;
            private readonly Action? _activityFinished;
            private int _disposed;

            public BridgeFunction(
                Func<string, string, JToken?, CancellationToken, Task<string>> invoke,
                string requestId,
                string name,
                CancellationToken requestToken,
                Action? activityStarted,
                Action? activityFinished)
            {
                _invoke = invoke;
                _requestId = requestId;
                _name = name;
                _requestToken = requestToken;
                _activityStarted = activityStarted;
                _activityFinished = activityFinished;
            }

            public async Task<CopilotFunctionResult> InvokeAsync(
                CopilotFunctionInvocationContext context,
                CopilotFunctionArguments arguments,
                CancellationToken cancellationToken)
            {
                string output;
                try
                {
                    JToken args = JValue.CreateNull();
                    try
                    {
                        var json = arguments == null ? "null" : arguments.ToJson();
                        if (!string.IsNullOrWhiteSpace(json))
                        {
                            args = JToken.Parse(json);
                        }
                    }
                    catch (Exception parseError)
                    {
                        output = "Tool error: the arguments were not valid JSON (" + parseError.Message + ")";
                        return Result(output);
                    }

                    // Time spent inside a live tool call (an approval card,
                    // a long command) is not time the model kept the send
                    // waiting; pause the idle deadline and re-arm it after.
                    _activityStarted?.Invoke();
                    try
                    {
                        using (var linked = CancellationTokenSource.CreateLinkedTokenSource(_requestToken, cancellationToken))
                        {
                            output = await _invoke(_requestId, _name, args, linked.Token).ConfigureAwait(false);
                        }
                    }
                    finally
                    {
                        _activityFinished?.Invoke();
                    }
                }
                catch (OperationCanceledException)
                {
                    output = "Tool error: cancelled";
                }
                catch (Exception error)
                {
                    output = "Tool error: " + error.Message;
                }

                return Result(output);
            }

            private static CopilotFunctionResult Result(string text) =>
                new CopilotFunctionValueResult(new CopilotValue(CopilotTypeName.Get(typeof(string)), text));

            public void Dispose()
            {
                Interlocked.Exchange(ref _disposed, 1);
            }
        }
    }
}
