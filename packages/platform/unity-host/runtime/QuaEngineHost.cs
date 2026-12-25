using System;
using System.Collections.Generic;
using System.IO;
using System.Linq;
using System.Security.Cryptography;
using System.Text;
using Newtonsoft.Json;
using Newtonsoft.Json.Linq;
using UnityEngine;
using UnityEngine.UI;
using UnityEngine.Video;

namespace QuaEngine.Unity
{
    /// <summary>A scoped narrative module. Closing it never exits or changes the host application.</summary>
    [RequireComponent(typeof(RectTransform))]
    public sealed class QuaEngineHost : MonoBehaviour
    {
        [Tooltip("Resources prefix emitted by Quack, for example QuaContent/dev.example.game.")]
        public string contentPrefix;
        [Tooltip("Separate account/profile storage namespace. Set before StartModule.")]
        public string storageNamespace = "default";
        public bool autoStart = true;
        public bool captureInput = true;
        public bool controlApplicationFrameRate = false;
        [Tooltip("Delegate spatial audio to Unity's configured Project Settings Spatializer Plugin instead of QuaEngine's built-in Rust HRTF filter.")]
        public bool useUnitySpatializerPlugin = false;
        public event Action Closed;
        public event Action Ready;
        public event Action<Exception> Failed;
        public event Action<string> StoryMessage;
        public event Action<string> StoryResult;
        public bool IsRunning => vm != null && !stopRequested;

        internal sealed class Resource
        {
            internal string id, kind;
            internal Texture2D texture;
            internal AudioClip audio;
            internal bool ownedAudio;
            internal VideoClip video;
            internal ulong qlxHandle;
            internal NativeVm.QlxVideoInfo qlxInfo;
            internal Font font;
            internal byte[] bytes;
        }
        sealed class AudioHandle
        {
            internal AudioSource source;
            internal QuaAudioFilter filter;
            internal double[] spatialParams;
            internal string bus;
            internal float volume;
            internal bool playing, paused;
            internal double endsAt;
        }
        /// Runs the effects, the volume and the placement of a track behind its source.
        sealed class QuaAudioFilter : MonoBehaviour
        {
            internal ulong track;
            volatile bool released;
            void OnAudioFilterRead(float[] data, int channels)
            {
                ulong current = track;
                // The source itself is at full volume.
                if (released) Array.Clear(data, 0, data.Length);
                else if (current != 0) NativeVm.ProcessAudio(current, data, channels);
            }
            internal void Release()
            {
                ulong current = track;
                released = true;
                track = 0;
                if (current != 0) NativeVm.DestroyAudioTrack(current);
            }
            void OnDestroy() => Release();
        }
        sealed class MountedEmbed
        {
            internal string id, type, nodeId, src, targetNodeId, method;
            internal JObject args;
            internal object instance;
            internal GameObject gameObject;
            internal bool owned;
        }
        readonly Dictionary<string, ProjectionNode> nodes = new Dictionary<string, ProjectionNode>();
        readonly Dictionary<string, Resource> resources = new Dictionary<string, Resource>();
        readonly Dictionary<string, AudioHandle> audio = new Dictionary<string, AudioHandle>();
        readonly Dictionary<string, float> buses = new Dictionary<string, float>();
        readonly double[] audioListener = new double[] { 0, 0, 0, 0, 0, -1, 0, 1, 0 };
        readonly Dictionary<string, (string family, Font font)> fonts = new Dictionary<string, (string, Font)>();
        readonly Dictionary<string, object> registeredEmbeds = new Dictionary<string, object>();
        readonly Dictionary<string, MountedEmbed> mountedEmbeds = new Dictionary<string, MountedEmbed>();
        readonly HashSet<string> warnings = new HashSet<string>();
        readonly HashSet<string> keys = new HashSet<string>();
        // Mouse buttons that went down inside.
        readonly HashSet<int> pressedButtons = new HashSet<int>();
        readonly List<JObject> pendingInput = new List<JObject>();
        readonly List<JObject> pendingStoryMessages = new List<JObject>();
        JObject embeddedRequest;
        bool emittedStoryResult;
        NativeVm vm;
        ProjectionNode root, stage;
        Canvas canvas;
        string storageRoot;
        bool focused, stopRequested, stopping;
        bool readyPending;
        Exception failurePending;
        Vector2 previousSize;
        int previousFrameRate;
        bool changedFrameRate;
        internal float MasterVolume => buses.TryGetValue("master", out var value) ? value : 1;

        // Consumer callbacks cannot interrupt cleanup or suppress later listeners.
        void Notify(Action listeners)
        {
            if (listeners == null) return;
            foreach (Action listener in listeners.GetInvocationList())
                try { listener(); } catch (Exception error) { Debug.LogException(error, this); }
        }
        void Notify<T>(Action<T> listeners, T value)
        {
            if (listeners == null) return;
            foreach (Action<T> listener in listeners.GetInvocationList())
                try { listener(value); } catch (Exception error) { Debug.LogException(error, this); }
        }

        void Start() { if (autoStart) StartModule(); }

        public void OpenStory(string sessionId, string parametersJson = "{}")
        {
            if (vm != null || stopping) throw new InvalidOperationException("Close the previous story first.");
            if (Encoding.UTF8.GetByteCount(parametersJson) > 65536) throw new InvalidDataException("Embedded parameters exceed 64 KiB.");
            JObject parameters;
            using (var reader = new JsonTextReader(new StringReader(parametersJson)) { DateParseHandling = DateParseHandling.None, MaxDepth = 24 })
            {
                parameters = JObject.Load(reader);
                if (reader.Read()) throw new InvalidDataException("Unexpected content after embedded parameters.");
            }
            foreach (var token in parameters.DescendantsAndSelf())
            {
                if (token.Type == JTokenType.Constructor || token.Type == JTokenType.Undefined || token.Type == JTokenType.Raw)
                    throw new InvalidDataException("Embedded parameters must contain JSON values only.");
                if (token.Type == JTokenType.Float)
                {
                    double number = token.Value<double>();
                    if (double.IsNaN(number) || double.IsInfinity(number)) throw new InvalidDataException("Embedded numbers must be finite.");
                }
            }
            embeddedRequest = new JObject { ["protocol"] = "qua-embedded", ["version"] = 1, ["type"] = "open", ["sessionId"] = sessionId, ["storageNamespace"] = storageNamespace, ["parameters"] = parameters };
            emittedStoryResult = false;
            StartModule();
        }

        public void CancelStory()
        {
            if (embeddedRequest == null || vm == null) return;
            pendingInput.Add(new JObject { ["type"] = "embedded-command", ["command"] = new JObject { ["protocol"] = "qua-embedded", ["version"] = 1, ["type"] = "cancel", ["sessionId"] = embeddedRequest["sessionId"] } });
        }

        void FlushStoryMessages(bool includeClosed = false)
        {
            var pending = pendingStoryMessages.ToArray(); pendingStoryMessages.Clear();
            foreach (var message in pending)
            {
                if (message.Value<string>("sessionId") != embeddedRequest?.Value<string>("sessionId")) continue;
                if (message.Value<string>("type") == "closed" && !includeClosed) { pendingStoryMessages.Add(message); continue; }
                if (message.Value<string>("type") == "result")
                {
                    if (emittedStoryResult) continue;
                    emittedStoryResult = true;
                    Notify(StoryResult, message["outcome"].ToString(Formatting.None));
                }
                Notify(StoryMessage, message.ToString(Formatting.None));
            }
        }

        public void StartModule()
        {
            if (vm != null || stopping) throw new InvalidOperationException("Stop the previous QuaEngine module before starting another.");
            try
            {
                if (!Application.unityVersion.StartsWith("6000.3.", StringComparison.Ordinal))
                    throw new NotSupportedException("QuaEngine Unity adapter declares the Unity 6.3 LTS (6000.3) series only.");
                if (Application.platform != RuntimePlatform.OSXEditor && Application.platform != RuntimePlatform.OSXPlayer
                    && Application.platform != RuntimePlatform.WindowsEditor && Application.platform != RuntimePlatform.WindowsPlayer
                    && Application.platform != RuntimePlatform.LinuxEditor && Application.platform != RuntimePlatform.LinuxPlayer)
                    throw new NotSupportedException("QuaEngine native plugins currently target desktop Unity only.");
                canvas = GetComponentInParent<Canvas>();
                if (!canvas) throw new InvalidOperationException("Mount QuaEngineHost under a host-owned Canvas.");
                ValidateRelative(contentPrefix); ValidateRelative(storageNamespace);
                var config = JObject.Parse(LoadText("session.json"));
                if (config.Value<int>("schemaVersion") != 1 || config.Value<string>("target") != "unity") throw new InvalidDataException("Invalid Unity session manifest.");
                var target = JObject.Parse(LoadText("target-bundle-manifest.json"));
                if (target.Value<string>("target") != "unity" || target.Value<string>("targetCoreResolver") != "unity-core-resolver") throw new InvalidDataException("Unity active-target manifest mismatch.");
                string bundleId = config.Value<string>("bundleId"); ValidateRelative(bundleId);
                storageRoot = Path.GetFullPath(Path.Combine(Application.persistentDataPath, "QuaEngine", bundleId, storageNamespace));
                Directory.CreateDirectory(storageRoot);
                var owned = new GameObject("QuaEngine projection", typeof(RectTransform));
                owned.layer = gameObject.layer;
                var rect = (RectTransform)owned.transform; rect.SetParent(transform, false);
                rect.anchorMin = Vector2.zero; rect.anchorMax = Vector2.one; rect.offsetMin = rect.offsetMax = Vector2.zero;
                root = owned.AddComponent<ProjectionNode>(); root.Initialize(this, "root", "root");
                // The root stretches to the mount region; child coordinates remain logical.
                rect.anchorMin = Vector2.zero; rect.anchorMax = Vector2.one; rect.offsetMin = rect.offsetMax = Vector2.zero;
                nodes.Add("root", root); previousSize = rect.rect.size;
                stopRequested = false; focused = false; warnings.Clear();
                var program = LoadBytes(config.Value<string>("runtime"));
                if (Hash(program) != config.Value<string>("runtimeHash")) throw new InvalidDataException("Unity runtime bundle hash mismatch.");
                vm = new NativeVm(program, Bridge);
            }
            catch (Exception error) { Release(); Notify(Failed, error); throw; }
        }

        public void StopModule()
        {
            if (vm?.IsDispatching == true) { stopRequested = true; return; }
            if (stopping || (vm == null && root == null)) return;
            stopping = true;
            try { vm?.Shutdown(Time.realtimeSinceStartupAsDouble * 1000); }
            catch (Exception error) { Debug.LogException(error, this); QueueForcedClose(error); Notify(Failed, error); }
            finally { Release(); FlushStoryMessages(true); stopping = false; Notify(Closed); }
        }

        void QueueForcedClose(Exception error)
        {
            if (embeddedRequest == null) return;
            string text = error.Message.Length > 4096 ? error.Message.Substring(0, 4096) : error.Message;
            JObject Envelope(string type) => new JObject { ["protocol"] = "qua-embedded", ["version"] = 1, ["sessionId"] = embeddedRequest["sessionId"], ["type"] = type };
            if (!emittedStoryResult && !pendingStoryMessages.Any(item => item.Value<string>("type") == "result"))
            {
                var message = Envelope("result"); message["outcome"] = new JObject { ["status"] = "error", ["code"] = "SHUTDOWN_TIMEOUT", ["message"] = text }; pendingStoryMessages.Add(message);
            }
            var failure = Envelope("error"); failure["error"] = new JObject { ["code"] = "SHUTDOWN_TIMEOUT", ["message"] = text }; pendingStoryMessages.Add(failure);
            if (!pendingStoryMessages.Any(item => item.Value<string>("type") == "closed")) pendingStoryMessages.Add(Envelope("closed"));
        }

        void OnDisable() { StopModule(); }
        void OnDestroy() { StopModule(); }
        internal void VideoResult(ProjectionNode node, string playbackId, string outcome)
        {
            if (!string.IsNullOrEmpty(playbackId))
                pendingInput.Add(new JObject { ["type"] = "video-result", ["id"] = node.Id, ["playbackId"] = playbackId, ["outcome"] = outcome });
        }

        void Update()
        {
            if (vm == null) return;
            var activeVm = vm;
            if (root && previousSize != root.Rect.rect.size) { previousSize = root.Rect.rect.size; pendingInput.Add(new JObject { ["type"] = "layout" }); }
            foreach (var pair in audio.ToArray())
            {
                var handle = pair.Value;
                if (handle.playing && !handle.source.loop && !handle.source.isPlaying && AudioSettings.dspTime >= handle.endsAt)
                { handle.playing = false; pendingInput.Add(new JObject { ["type"] = "audio-ended", ["id"] = pair.Key }); }
            }
            var events = new JArray(pendingInput); pendingInput.Clear();
            try { activeVm.Tick(Time.realtimeSinceStartupAsDouble * 1000, events.ToString(Formatting.None)); }
            catch (Exception error) { Debug.LogException(error, this); stopRequested = true; Notify(Failed, error); }
            if (vm != activeVm) return;
            FlushStoryMessages();
            if (vm != activeVm) return;
            if (readyPending) { readyPending = false; Notify(Ready); }
            if (vm != activeVm) return;
            if (failurePending != null) { var error = failurePending; failurePending = null; Notify(Failed, error); }
            if (vm != activeVm) return;
            if (stopRequested) StopModule();
        }

        // Blurred nodes and turned clips draw through textures, the innermost first.
        void LateUpdate()
        {
            if (!root) return;
            var outer = canvas.rootCanvas;
            float pixels = outer.scaleFactor * Mathf.Abs(root.Rect.lossyScale.x / Mathf.Max(.0001f, Mathf.Abs(outer.transform.lossyScale.x)));
            // Outermost first: a turned clip inside a group no longer turns on its canvas.
            var groups = nodes.Values.Where(n => n && n != root && n.MayGroup).Select(n => (node: n, depth: n.Depth)).OrderBy(n => n.depth).ToArray()
                .Where(n => n.node.UpdateGroup(pixels)).ToArray();
            if (groups.Length == 0) return;
            Canvas.ForceUpdateCanvases();
            foreach (var item in groups.OrderByDescending(n => n.depth)) item.node.DrawGroup();
        }

        Shader showShader, blurShader;
        internal bool FilterShaders(out Shader show, out Shader blur)
        {
            if (!showShader) showShader = Resources.Load<Shader>("QuaProjection");
            if (!blurShader) blurShader = Resources.Load<Shader>("QuaBlur");
            show = showShader; blur = blurShader;
            if (show && blur && show.isSupported && blur.isSupported) return true;
            WarnOnce("filter-shaders", "QuaEngine filter shaders are missing or unsupported; filters are not drawn.");
            return false;
        }

        void OnGUI()
        {
            if (vm == null || !captureInput || !root) return;
            var current = Event.current;
            var camera = canvas.renderMode == RenderMode.ScreenSpaceOverlay ? null : canvas.worldCamera;
            var screen = new Vector2(current.mousePosition.x, Screen.height - current.mousePosition.y);
            RectTransformUtility.ScreenPointToLocalPointInRectangle(root.Rect, screen, camera, out var local);
            var point = new Vector2(local.x - root.Rect.rect.xMin, root.Rect.rect.yMax - local.y);
            bool inside = new Rect(Vector2.zero, root.Rect.rect.size).Contains(point);
            if (current.type == EventType.MouseDown)
            {
                if (focused != inside) { focused = inside; keys.Clear(); pendingInput.Add(new JObject { ["kind"] = "focus", ["phase"] = inside ? "focus" : "blur" }); }
            }
            // A drag goes on outside, where a release has only the raw type.
            var type = current.rawType == EventType.MouseUp ? EventType.MouseUp : current.type;
            bool pressed = pressedButtons.Count > 0;
            if (type == EventType.MouseDown && inside) pressedButtons.Add(current.button);
            else if (type == EventType.MouseUp) pressedButtons.Remove(current.button);
            if ((inside && (type == EventType.MouseDown || type == EventType.MouseMove || type == EventType.ScrollWheel)) || ((inside || pressed) && (type == EventType.MouseUp || type == EventType.MouseDrag)))
            {
                var metadata = Modifiers(current);
                if (type == EventType.ScrollWheel) { metadata["deltaX"] = current.delta.x * 24; metadata["deltaY"] = current.delta.y * 24; }
                // Unity counts left, right, middle. The DOM counts left, middle, right.
                else if (type != EventType.MouseMove) metadata["button"] = current.button == 1 ? 2 : current.button == 2 ? 1 : current.button;
                if (current.pointerType == PointerType.Touch) metadata["pointerType"] = "touch";
                pendingInput.Add(new JObject { ["kind"] = "pointer", ["phase"] = type == EventType.MouseDown ? "down" : type == EventType.MouseUp ? "up" : type == EventType.ScrollWheel ? "wheel" : "move", ["x"] = point.x, ["y"] = point.y, ["metadata"] = metadata });
                if (type != EventType.MouseMove) current.Use();
            }
            else if (focused && (current.type == EventType.KeyDown || current.type == EventType.KeyUp))
            {
                string code = KeyCodeName(current.keyCode); if (code == null) return;
                bool repeat = current.type == EventType.KeyDown && !keys.Add(code);
                if (current.type == EventType.KeyUp) keys.Remove(code);
                pendingInput.Add(new JObject { ["kind"] = "keyboard", ["phase"] = current.type == EventType.KeyDown ? "down" : "up", ["code"] = code, ["key"] = current.character == 0 ? current.keyCode.ToString() : current.character.ToString(), ["repeat"] = repeat, ["metadata"] = Modifiers(current) });
                current.Use();
            }
        }

        static JObject Modifiers(Event current) => new JObject { ["shift"] = current.shift, ["ctrl"] = current.control, ["alt"] = current.alt, ["meta"] = current.command };

        void OnApplicationFocus(bool active)
        {
            if (!active && vm != null) { focused = false; keys.Clear(); pressedButtons.Clear(); pendingInput.Add(new JObject { ["kind"] = "focus", ["phase"] = "blur" }); }
        }

        static string KeyCodeName(KeyCode code)
        {
            if (code >= KeyCode.A && code <= KeyCode.Z) return "Key" + code.ToString().ToUpperInvariant();
            if (code >= KeyCode.Alpha0 && code <= KeyCode.Alpha9) return "Digit" + ((int)code - (int)KeyCode.Alpha0);
            switch (code)
            {
                case KeyCode.Return: case KeyCode.KeypadEnter: return "Enter";
                case KeyCode.LeftControl: return "ControlLeft"; case KeyCode.RightControl: return "ControlRight";
                case KeyCode.LeftShift: return "ShiftLeft"; case KeyCode.RightShift: return "ShiftRight";
                case KeyCode.LeftArrow: return "ArrowLeft"; case KeyCode.RightArrow: return "ArrowRight";
                case KeyCode.UpArrow: return "ArrowUp"; case KeyCode.DownArrow: return "ArrowDown";
                case KeyCode.Menu: return "ContextMenu";
                case KeyCode.Home: case KeyCode.End: case KeyCode.F10:
                case KeyCode.Space: case KeyCode.Escape: case KeyCode.PageDown: case KeyCode.PageUp: return code.ToString();
                default: return null;
            }
        }

        byte[] Bridge(string method, string payload, byte[] bytes)
        {
            if (method == "read_bytes") return LoadBytes(payload.StartsWith("store://", StringComparison.Ordinal) ? payload : ResourcePath(payload));
            if (method == "write_bytes") { AtomicWrite(StoragePath(payload), bytes); return Encoding.UTF8.GetBytes("true"); }
            var args = JObject.Parse(payload);
            if (method == "resource_create") return Json(CreateResource(args, bytes));
            return Json(new JObject { ["value"] = Call(method, args) });
        }
        static byte[] Json(JToken value) => Encoding.UTF8.GetBytes(value.ToString(Formatting.None));

        JToken Call(string method, JObject args)
        {
            string id = args.Value<string>("id"); nodes.TryGetValue(id ?? "", out var node);
            switch (method)
            {
                case "embedded_open": return embeddedRequest;
                case "embedded_event": pendingStoryMessages.Add((JObject)args.DeepClone()); break;
                case "clock": return Time.realtimeSinceStartupAsDouble * 1000;
                case "ready": readyPending = true; break;
                case "log":
                    string text = args.Value<string>("text"); string level = args.Value<string>("level");
                    if (level == "error") Debug.LogError(text, this); else if (level == "warn") Debug.LogWarning(text, this); else Debug.Log(text, this); break;
                case "container_size": return new JObject { ["width"] = root.Rect.rect.width, ["height"] = root.Rect.rect.height };
                case "frame_rate":
                    if (controlApplicationFrameRate) { if (!changedFrameRate) previousFrameRate = Application.targetFrameRate; changedFrameRate = true; Application.targetFrameRate = Math.Clamp(args.Value<int>("value"), 0, 240); }
                    break;
                case "node_create":
                    if (nodes.ContainsKey(id)) throw new InvalidOperationException("Duplicate projection node " + id);
                    var item = new GameObject(args.Value<string>("name") ?? id, typeof(RectTransform)).AddComponent<ProjectionNode>();
                    item.gameObject.layer = gameObject.layer;
                    item.Initialize(this, id, args.Value<string>("kind")); item.SetParent(nodes[args.Value<string>("parent") ?? "root"]); nodes.Add(id, item);
                    if (item.Kind == "stage") stage = item; break;
                case "node_destroy": if (node && node != root) RemoveNode(node); break;
                case "node_clear": if (node) foreach (var child in Children(node).ToArray()) RemoveNode(child); break;
                case "node_parent": if (node && node != root) node.SetParent(args["parent"] == null ? null : nodes[args.Value<string>("parent")]); break;
                case "node_visible": if (node) node.gameObject.SetActive(args.Value<bool>("visible")); break;
                case "node_transform": if (node) node.ApplyTransform((JObject)args["transform"]); break;
                case "node_text": if (node) node.ApplyText(args.Value<string>("text") ?? "", args["style"] as JObject ?? new JObject(), args.Value<bool?>("rich") ?? false); break;
                case "node_sprite":
                    resources.TryGetValue(args.Value<string>("resource") ?? "", out var resource);
                    if (node) node.ApplySprite(resource, args["options"] as JObject ?? new JObject()); break;
                case "node_metadata": if (node) node.Metadata = (JObject)args["metadata"]; break;
                case "node_box": if (node) node.ApplyBox((JObject)args["style"]); break;
                case "node_control": if (node) node.Metadata["control"] = args["control"]; break;
                case "hit_test":
                    var point = (JObject)args["point"]; var p = new Vector3(point.Value<float>("x"), -point.Value<float>("y"));
                    if (stage) p = stage.Rect.TransformPoint(new Vector3(stage.Rect.rect.xMin + p.x, stage.Rect.rect.yMax + p.y));
                    return Hit(node, p, args["options"] as JObject ?? new JObject());
                case "measure_text": return MeasureText(args);
                case "font_register":
                    var options = (JObject)args["options"]; fonts[options.Value<string>("id")] = (options.Value<string>("family"), resources[args.Value<string>("resource")].font); RefreshFonts(); break;
                case "font_unregister": fonts.Remove(id); RefreshFonts(); break;
                case "resource_release":
                    if (resources.TryGetValue(id, out var released))
                    {
                        resources.Remove(id);
                        if (released.texture) Destroy(released.texture);
                        if (released.audio)
                        {
                            if (released.ownedAudio) Destroy(released.audio);
                            else if (!IsAudioClipReferenced(released.audio)) Resources.UnloadAsset(released.audio);
                        }
                        if (released.qlxHandle != 0) { NativeVm.CloseQlx(released.qlxHandle); released.qlxHandle = 0; }
                    }
                    break;
                case "file_exists": return args.Value<string>("path").StartsWith("store://", StringComparison.Ordinal) ? File.Exists(StoragePath(args.Value<string>("path"))) : Resources.Load<TextAsset>(contentPrefix + "/" + ResourcePath(args.Value<string>("path"))) != null;
                case "file_mkdir": Directory.CreateDirectory(StoragePath(args.Value<string>("path"))); break;
                case "file_delete": File.Delete(StoragePath(args.Value<string>("path"))); break;
                case "file_move": MoveFile(StoragePath(args.Value<string>("from")), StoragePath(args.Value<string>("to"))); break;
                case "file_list":
                    var directory = StoragePath(args.Value<string>("path")); var list = new JArray();
                    if (Directory.Exists(directory)) foreach (var file in Directory.GetFiles(directory)) { var info = new FileInfo(file); list.Add(new JObject { ["path"] = file.Substring(storageRoot.Length + 1).Replace('\\', '/'), ["size"] = info.Length, ["mtime"] = new DateTimeOffset(info.LastWriteTimeUtc).ToUnixTimeMilliseconds() }); }
                    return list;
                case "audio_create": case "audio_play": case "audio_pause": case "audio_stop": case "audio_volume": case "audio_loop": case "audio_rate": case "audio_seek": case "audio_position": case "audio_dispose": case "audio_bus_volume": case "audio_spatial": case "audio_effects": case "audio_listener": return AudioCall(method, args);
                case "live2d_mount": case "live2d_update": case "live2d_motion": case "live2d_dispose":
                case "spine_mount": case "spine_update": case "spine_dispose":
                case "embed_mount": case "embed_update": case "embed_dispose":
                    return EmbedCall(method, args);
                case "quit": stopRequested = true; break;
                case "startup_error":
                    var error = new InvalidOperationException(args.Value<string>("message"));
                    Debug.LogException(error, this); failurePending = error; stopRequested = true; break;
                case "destroy": ReleaseProjection(); break;
                default: throw new NotSupportedException("Unsupported Unity host operation: " + method);
            }
            return null;
        }

        JObject CreateResource(JObject args, byte[] bytes)
        {
            string kind = args.Value<string>("kind"), hash = Hash(bytes);
            if (kind == "sha256") return new JObject { ["value"] = hash };
            string id = args.Value<string>("id"); if (resources.ContainsKey(id)) throw new InvalidOperationException("Duplicate native resource " + id);
            var resource = new Resource { id = id, kind = kind }; var value = new JObject { ["id"] = id, ["kind"] = kind };
            try
            {
                switch (kind)
                {
                    case "texture": case "spriteFrame": case "renderTexture":
                        resource.texture = new Texture2D(2, 2, TextureFormat.RGBA32, false);
                        if (!ImageConversion.LoadImage(resource.texture, bytes)) throw new InvalidDataException("Unity could not decode QPK image " + id);
                        value["width"] = resource.texture.width; value["height"] = resource.texture.height; break;
                    case "audio":
                        resource.audio = Resources.Load<AudioClip>("QuaMedia/" + hash);
                        if (!resource.audio && TryCreateWavAudioClip("qua-audio-" + id, bytes, out var runtimeClip))
                        {
                            resource.audio = runtimeClip;
                            resource.ownedAudio = true;
                        }
                        if (!resource.audio) throw new InvalidDataException("Missing QPK-derived imported audio " + hash);
                        value["duration"] = resource.audio.length * 1000;
                        break;
                    case "font": resource.font = Resources.Load<Font>("QuaMedia/" + hash); if (!resource.font) throw new InvalidDataException("Missing QPK-derived imported font " + hash); break;
                    case "video":
                        if (bytes != null && bytes.Length >= 4 && bytes[0] == 0x51 && bytes[1] == 0x4C && bytes[2] == 0x58)
                        {
                            resource.qlxHandle = NativeVm.OpenQlx(bytes, out resource.qlxInfo);
                            value["width"] = resource.qlxInfo.width;
                            value["height"] = resource.qlxInfo.height;
                            value["duration"] = resource.qlxInfo.durationMs;
                            break;
                        }
                        resource.video = Resources.Load<VideoClip>("QuaMedia/" + hash); if (!resource.video) throw new InvalidDataException("Missing QPK-derived imported video " + hash); value["width"] = resource.video.width; value["height"] = resource.video.height; break;
                    case "custom": resource.bytes = bytes; value["byteLength"] = bytes?.Length ?? 0; break;
                    default: throw new NotSupportedException("Unsupported Unity resource kind " + kind);
                }
                resources.Add(id, resource); return new JObject { ["value"] = value };
            }
            catch { if (resource.texture) Destroy(resource.texture); if (resource.ownedAudio && resource.audio) Destroy(resource.audio); if (resource.qlxHandle != 0) { NativeVm.CloseQlx(resource.qlxHandle); resource.qlxHandle = 0; } throw; }
        }

        static bool TryCreateWavAudioClip(string name, byte[] bytes, out AudioClip clip)
        {
            clip = null;
            if (bytes == null || bytes.Length < 44) return false;
            if (bytes[0] != (byte)'R' || bytes[1] != (byte)'I' || bytes[2] != (byte)'F' || bytes[3] != (byte)'F') return false;
            if (bytes[8] != (byte)'W' || bytes[9] != (byte)'A' || bytes[10] != (byte)'V' || bytes[11] != (byte)'E') return false;
            int offset = 12; ushort audioFormat = 0; ushort channels = 0; int sampleRate = 0; ushort bitsPerSample = 0; int dataOffset = -1; int dataSize = 0;
            while (offset + 8 <= bytes.Length)
            {
                string chunkId = Encoding.ASCII.GetString(bytes, offset, 4);
                int chunkSize = BitConverter.ToInt32(bytes, offset + 4);
                int payload = offset + 8;
                if (chunkSize < 0 || payload + chunkSize > bytes.Length) break;
                if (chunkId == "fmt " && chunkSize >= 16)
                {
                    audioFormat = BitConverter.ToUInt16(bytes, payload);
                    channels = BitConverter.ToUInt16(bytes, payload + 2);
                    sampleRate = BitConverter.ToInt32(bytes, payload + 4);
                    bitsPerSample = BitConverter.ToUInt16(bytes, payload + 14);
                }
                else if (chunkId == "data")
                {
                    dataOffset = payload;
                    dataSize = chunkSize;
                    break;
                }
                offset = payload + chunkSize + (chunkSize & 1);
            }
            if (dataOffset < 0 || channels == 0 || sampleRate <= 0) return false;
            int bytesPerSample = bitsPerSample / 8;
            if ((audioFormat != 1 && audioFormat != 3) || bytesPerSample <= 0) return false;
            int sampleCount = dataSize / bytesPerSample;
            int frames = sampleCount / channels;
            if (frames <= 0) return false;
            var samples = new float[frames * channels];
            if (audioFormat == 1 && bitsPerSample == 16)
            {
                for (int i = 0; i < samples.Length; i++) samples[i] = BitConverter.ToInt16(bytes, dataOffset + i * 2) / 32768f;
            }
            else if (audioFormat == 3 && bitsPerSample == 32)
            {
                for (int i = 0; i < samples.Length; i++) samples[i] = BitConverter.ToSingle(bytes, dataOffset + i * 4);
            }
            else return false;
            clip = AudioClip.Create(name, frames, channels, sampleRate, false);
            clip.SetData(samples, 0);
            return true;
        }

        JToken AudioCall(string method, JObject args)
        {
            string id = args.Value<string>("id"); audio.TryGetValue(id ?? "", out var handle);
            if (method == "audio_bus_volume") { buses[args.Value<string>("bus")] = args.Value<float>("volume"); foreach (var item in audio.Values) ApplyVolume(item); foreach (var item in nodes.Values) if (item) item.ApplyMasterVolume(); return null; }
            if (method == "audio_listener")
            {
                var l = args["value"] as JObject;
                audioListener[0] = l != null ? ProjectionNode.Number(l, "positionX", 0) : 0;
                audioListener[1] = l != null ? ProjectionNode.Number(l, "positionY", 0) : 0;
                audioListener[2] = l != null ? ProjectionNode.Number(l, "positionZ", 0) : 0;
                audioListener[3] = l != null ? ProjectionNode.Number(l, "forwardX", 0) : 0;
                audioListener[4] = l != null ? ProjectionNode.Number(l, "forwardY", 0) : 0;
                audioListener[5] = l != null ? ProjectionNode.Number(l, "forwardZ", -1) : -1;
                audioListener[6] = l != null ? ProjectionNode.Number(l, "upX", 0) : 0;
                audioListener[7] = l != null ? ProjectionNode.Number(l, "upY", 1) : 1;
                audioListener[8] = l != null ? ProjectionNode.Number(l, "upZ", 0) : 0;
                foreach (var item in audio.Values)
                {
                    if (item.filter && item.spatialParams != null)
                        NativeVm.PlaceAudioTrack(item.filter.track, item.spatialParams, audioListener);
                }
                return null;
            }
            if (method == "audio_create")
            {
                if (handle != null) throw new InvalidOperationException("Duplicate audio handle " + id);
                var owned = new GameObject("Qua audio " + id); owned.transform.SetParent(root.Rect, false);
                owned.layer = gameObject.layer;
                var source = owned.AddComponent<AudioSource>(); source.playOnAwake = false; source.clip = resources[args.Value<string>("resource")].audio;
                if (!source.clip) { Destroy(owned); throw new InvalidDataException("Audio resource has no clip"); }
                var options = args["options"] as JObject ?? new JObject();
                handle = new AudioHandle { source = source, bus = options.Value<string>("bus") ?? "master", volume = ProjectionNode.Number(options, "volume", 1) };
                source.loop = options.Value<bool?>("loop") ?? false; source.pitch = Math.Clamp(ProjectionNode.Number(options, "playbackRate", 1), .25f, 4);
                audio.Add(id, handle); ApplyVolume(handle);
                if (options["spatial"] is JObject initialSpatial) ApplyAudioSpatial(handle, initialSpatial);
                return null;
            }
            if (handle == null) return null;
            var itemSource = handle.source;
            switch (method)
            {
                case "audio_play": if (handle.paused) itemSource.UnPause(); else if (!handle.playing) itemSource.Play(); handle.paused = false; handle.playing = true; break;
                case "audio_pause": itemSource.Pause(); handle.playing = false; handle.paused = true; break;
                case "audio_stop": itemSource.Stop(); handle.playing = false; handle.paused = false; if (handle.filter) NativeVm.ResetAudioTrack(handle.filter.track); break;
                case "audio_volume": handle.volume = args.Value<float>("value"); ApplyVolume(handle); break;
                case "audio_loop": itemSource.loop = args.Value<bool>("value"); break;
                case "audio_rate": itemSource.pitch = Math.Clamp(args.Value<float>("value"), .25f, 4); break;
                case "audio_seek": itemSource.time = Math.Clamp(args.Value<float>("value") / 1000, 0, Math.Max(0, itemSource.clip.length - .001f)); if (handle.filter) NativeVm.ResetAudioTrack(handle.filter.track); break;
                case "audio_position": return itemSource.time * 1000;
                case "audio_spatial": ApplyAudioSpatial(handle, args["value"] as JObject); return null;
                case "audio_effects":
                    // The layout of TrackEffect::from_packed in quajs_audio_effects.
                    var effects = ((JArray)args["value"]).Select(number => (double)number).ToArray();
                    if ((effects[1] > 0 || handle.filter) && !NativeVm.SetAudioEffects(FilterAudio(handle).track, effects))
                        WarnOnce("audio-effects:" + id, "Unity cannot run the live effects of audio track " + id);
                    return null;
                case "audio_dispose":
                    itemSource.Stop();
                    if (handle.filter) handle.filter.Release();
                    Destroy(itemSource.gameObject); audio.Remove(id); return null;
            }
            handle.endsAt = AudioSettings.dspTime + (itemSource.clip.length - itemSource.time) / itemSource.pitch;
            return null;
        }
        void ApplyAudioSpatial(AudioHandle handle, JObject spatial)
        {
            bool enabled = spatial != null && (spatial.Value<bool?>("enabled") ?? false) && !(spatial.Value<bool?>("bakedBinaural") ?? false);
            if (useUnitySpatializerPlugin)
            {
                handle.source.spatialBlend = enabled ? 1f : 0f;
                if (enabled && spatial["room"] is JObject) WarnOnce("audio-room", "The Unity spatializer plugin plays QuaEngine tracks without their room.");
                handle.source.spatialize = enabled && (spatial.Value<string>("panningModel") ?? "hrtf") == "hrtf";
                // Effects belong to the sound, not to the place.
                handle.source.spatializePostEffects = true;
                if (enabled)
                {
                    handle.source.transform.localPosition = new Vector3(
                        ProjectionNode.Number(spatial, "x", 0),
                        ProjectionNode.Number(spatial, "y", 0),
                        -ProjectionNode.Number(spatial, "z", -1));
                    handle.source.minDistance = Math.Max(0.01f, ProjectionNode.Number(spatial, "refDistance", 1));
                    handle.source.maxDistance = Math.Max(handle.source.minDistance, ProjectionNode.Number(spatial, "maxDistance", 10000));
                }
                return;
            }
            handle.source.spatialBlend = 0f;
            handle.source.spatialize = false;
            // The layout of SpatialParams::from_packed in quajs_audio_hrtf.
            var packed = new double[20];
            if (enabled)
            {
                string dm = spatial.Value<string>("distanceModel") ?? "inverse";
                packed[0] = 1.0;
                packed[1] = (spatial.Value<string>("panningModel") ?? "hrtf") == "equalpower" ? 1.0 : 0.0;
                packed[2] = dm == "linear" ? 0.0 : dm == "exponential" ? 2.0 : 1.0;
                packed[3] = ProjectionNode.Number(spatial, "x", 0);
                packed[4] = ProjectionNode.Number(spatial, "y", 0);
                packed[5] = ProjectionNode.Number(spatial, "z", -1);
                packed[6] = ProjectionNode.Number(spatial, "orientationX", 0);
                packed[7] = ProjectionNode.Number(spatial, "orientationY", 0);
                packed[8] = ProjectionNode.Number(spatial, "orientationZ", 1);
                packed[9] = ProjectionNode.Number(spatial, "refDistance", 1);
                packed[10] = ProjectionNode.Number(spatial, "maxDistance", 10000);
                packed[11] = ProjectionNode.Number(spatial, "rolloffFactor", 1);
                packed[12] = ProjectionNode.Number(spatial, "coneInnerAngle", 360);
                packed[13] = ProjectionNode.Number(spatial, "coneOuterAngle", 360);
                packed[14] = ProjectionNode.Number(spatial, "coneOuterGain", 0);
                packed[15] = 0.0;
                if (spatial["room"] is JObject room)
                {
                    packed[16] = ProjectionNode.Number(room, "sizeMeters", 5);
                    packed[17] = ProjectionNode.Number(room, "decayMs", 400);
                    packed[18] = ProjectionNode.Number(room, "damping", .5f);
                    packed[19] = ProjectionNode.Number(room, "level", 0);
                }
                FilterAudio(handle);
            }
            handle.spatialParams = packed;
            if (handle.filter) NativeVm.PlaceAudioTrack(handle.filter.track, packed, audioListener);
        }
        QuaAudioFilter FilterAudio(AudioHandle handle)
        {
            if (handle.filter) return handle.filter;
            handle.filter = handle.source.gameObject.AddComponent<QuaAudioFilter>();
            handle.filter.track = NativeVm.CreateAudioTrack(AudioSettings.outputSampleRate);
            ApplyVolume(handle);
            return handle.filter;
        }
        void ApplyVolume(AudioHandle handle)
        {
            float master = buses.TryGetValue("master", out var m) ? m : 1;
            float bus = handle.bus == "master" ? 1 : buses.TryGetValue(handle.bus, out var v) ? v : 1;
            float volume = Mathf.Clamp01(handle.volume * master * bus);
            // Effects come before the volume, so the filter that runs them has to set it.
            handle.source.volume = handle.filter ? 1 : volume;
            if (handle.filter) NativeVm.SetAudioGain(handle.filter.track, volume);
        }

        JToken Hit(ProjectionNode node, Vector3 point, JObject options)
        {
            if (!node || !node.gameObject.activeInHierarchy || !node.Place.gameObject.activeInHierarchy) return null;
            if (options["exclude"] is JArray left && left.Any(id => id.Value<string>() == node.Id)) return null;
            point = node.Enter(point);
            Vector2 local = node.Rect.InverseTransformPoint(point);
            bool contains = node.Rect.rect.Contains(local);
            if (node.GetComponent<RectMask2D>() && !contains) return null;
            foreach (var child in Children(node).OrderByDescending(n => n.Place.GetSiblingIndex())) { var found = Hit(child, point, options); if (found != null) return found; }
            if (!contains || node == root) return null;
            if (options.Value<string>("metadataKey") is string key && node.Metadata[key] == null) return null;
            if (options["metadataKeys"] is JArray names && !names.Any(name => node.Metadata[name.Value<string>()] != null)) return null;
            return node.Id;
        }
        JObject MeasureText(JObject args)
        {
            var style = args["style"] as JObject ?? new JObject(); var font = ResolveFont(style.Value<string>("fontFamily"));
            int size = Math.Max(1, Mathf.RoundToInt(ProjectionNode.Number(style, "fontSize", 24)));
            var settings = new TextGenerationSettings { font = font, fontSize = size, lineSpacing = ProjectionNode.Number(style, "lineHeight", size * 1.2f) / (size * 1.2f), generationExtents = new Vector2(ProjectionNode.Number(args, "maxWidth", 10000), 10000), scaleFactor = 1, richText = false, horizontalOverflow = HorizontalWrapMode.Wrap, verticalOverflow = VerticalWrapMode.Overflow, textAnchor = TextAnchor.UpperLeft, color = Color.white, pivot = new Vector2(0, 1) };
            settings.fontStyle = ProjectionNode.StyleOf(style);
            var generator = new TextGenerator(); string text = args.Value<string>("text") ?? "";
            if (style.Value<bool?>("wrap") == false)
            {
                settings.horizontalOverflow = HorizontalWrapMode.Overflow; settings.lineSpacing = 1;
                float line = ProjectionNode.Number(style, "lineHeight", size * 1.2f), scale = font.fontSize > 0 ? (float)size / font.fontSize : 1;
                return new JObject { ["width"] = generator.GetPreferredWidth(text, settings), ["height"] = generator.GetPreferredHeight(text, settings), ["baseline"] = line / 2 + (font.ascent - font.lineHeight / 2f) * scale };
            }
            return new JObject { ["width"] = generator.GetPreferredWidth(text, settings), ["height"] = generator.GetPreferredHeight(text, settings) };
        }
        internal Font ResolveFont(string family)
        {
            foreach (string candidate in (family ?? "").Split(','))
            {
                string wanted = candidate.Trim().Trim('\'', '"');
                var registered = fonts.Values.FirstOrDefault(item => string.Equals(item.family, wanted, StringComparison.OrdinalIgnoreCase)).font;
                if (registered) return registered;
            }
            return Resources.GetBuiltinResource<Font>("LegacyRuntime.ttf");
        }
        void RefreshFonts() { foreach (var node in nodes.Values) if (node) node.RefreshFont(); }
        internal void WarnOnce(string key, string message) { if (warnings.Add(key)) Debug.LogWarning(message, this); }
        static string Hash(byte[] bytes) { using (var sha = SHA256.Create()) return BitConverter.ToString(sha.ComputeHash(bytes)).Replace("-", "").ToLowerInvariant(); }
        string LoadText(string path) => Encoding.UTF8.GetString(LoadBytes(path));
        byte[] LoadBytes(string path)
        {
            if (path.StartsWith("store://", StringComparison.Ordinal)) return File.ReadAllBytes(StoragePath(path));
            ValidateRelative(path); var asset = Resources.Load<TextAsset>(contentPrefix + "/" + path);
            if (!asset) throw new FileNotFoundException("Missing QuaEngine packaged resource", path);
            var copy = asset.bytes;
            Resources.UnloadAsset(asset);
            return copy;
        }
        static string ResourcePath(string path) { if (!path.StartsWith("qua://", StringComparison.Ordinal)) throw new InvalidDataException("Invalid Unity resource scheme"); string relative = path.Substring(6); ValidateRelative(relative); return relative; }
        string StoragePath(string path)
        {
            if (!path.StartsWith("store://", StringComparison.Ordinal)) throw new InvalidDataException("Read-only resource path");
            string relative = path.Substring(8); ValidateRelative(relative); string full = Path.GetFullPath(Path.Combine(storageRoot, relative));
            if (!full.StartsWith(storageRoot + Path.DirectorySeparatorChar, StringComparison.Ordinal)) throw new InvalidDataException("Storage path escaped its namespace");
            for (var p = full; p != null && p.StartsWith(storageRoot, StringComparison.Ordinal); p = Path.GetDirectoryName(p))
                if ((File.Exists(p) || Directory.Exists(p)) && (File.GetAttributes(p) & FileAttributes.ReparsePoint) != 0) throw new InvalidDataException("Symlinks are not allowed in module storage");
            return full;
        }
        static void ValidateRelative(string path) { if (string.IsNullOrEmpty(path) || path.Contains('\\') || path.Contains(':') || path.Contains('\0') || path.Split('/').Any(part => part == "" || part == "." || part == "..")) throw new InvalidDataException("Invalid module-relative path"); }
        static void MoveFile(string source, string destination) { Directory.CreateDirectory(Path.GetDirectoryName(destination)); if (File.Exists(destination)) File.Replace(source, destination, null); else File.Move(source, destination); }
        static void AtomicWrite(string path, byte[] bytes) { Directory.CreateDirectory(Path.GetDirectoryName(path)); string temp = path + "." + Guid.NewGuid().ToString("N") + ".tmp"; try { File.WriteAllBytes(temp, bytes); MoveFile(temp, path); } finally { if (File.Exists(temp)) File.Delete(temp); } }
        internal IEnumerable<ProjectionNode> Children(ProjectionNode parent) => nodes.Values.Where(n => n && n.Parent == parent);
        void RemoveNode(ProjectionNode node) { foreach (var child in Children(node).ToArray()) RemoveNode(child); nodes.Remove(node.Id); node.DropGroup(true); node.gameObject.SetActive(false); Destroy(node.gameObject); }
        bool IsAudioClipReferenced(AudioClip clip)
        {
            if (!clip) return false;
            foreach (var r in resources.Values) if (r.audio == clip) return true;
            foreach (var h in audio.Values) if (h.source && h.source.clip == clip) return true;
            return false;
        }
        void ReleaseProjection()
        {
            foreach (var mountId in mountedEmbeds.Keys.ToArray()) DisposeEmbedMount(mountId);
            mountedEmbeds.Clear();
            foreach (var item in audio.Values) { if (item.filter) item.filter.Release(); if (item.source) { item.source.Stop(); Destroy(item.source.gameObject); } } audio.Clear();
            foreach (var node in nodes.Values.Where(n => n && n != root).ToArray()) if (node) { node.DropGroup(true); Destroy(node.gameObject); }
            var nonOwnedClips = new HashSet<AudioClip>();
            foreach (var resource in resources.Values)
            {
                if (resource.texture) Destroy(resource.texture);
                if (resource.audio)
                {
                    if (resource.ownedAudio) Destroy(resource.audio);
                    else nonOwnedClips.Add(resource.audio);
                }
                if (resource.qlxHandle != 0) { NativeVm.CloseQlx(resource.qlxHandle); resource.qlxHandle = 0; }
            }
            foreach (var clip in nonOwnedClips) Resources.UnloadAsset(clip);
            resources.Clear(); nodes.Clear(); fonts.Clear(); buses.Clear(); stage = null;
        }

        public void RegisterEmbed(string key, object target)
        {
            if (string.IsNullOrEmpty(key)) return;
            registeredEmbeds[key] = target;
            RemountEmbedsForKey(key);
        }

        public void UnregisterEmbed(string key)
        {
            if (string.IsNullOrEmpty(key)) return;
            registeredEmbeds.Remove(key);
            RemountEmbedsForKey(key);
        }

        public void EmitLive2DMotionEnded(string mountId, string playbackId, string groupName, int index = 0, string motionName = null)
        {
            var payload = new JObject { ["type"] = "live2d-motion-ended", ["id"] = mountId, ["playbackId"] = playbackId, ["group"] = groupName, ["index"] = index };
            if (!string.IsNullOrEmpty(motionName)) payload["name"] = motionName;
            pendingInput.Add(payload);
        }

        public void EmitSpineAnimationEnded(string mountId, string playbackId, int trackIndex, string animationName)
        {
            pendingInput.Add(new JObject { ["type"] = "spine-animation-ended", ["id"] = mountId, ["playbackId"] = playbackId, ["trackIndex"] = trackIndex, ["animation"] = animationName });
        }

        public void EmitEmbedEvent(string mountId, string eventName, JObject payload = null)
        {
            pendingInput.Add(new JObject { ["type"] = "embed-event", ["id"] = mountId, ["event"] = eventName, ["payload"] = payload ?? new JObject() });
        }

        internal Resource ResolveEmbedResource(string resourceId)
        {
            return string.IsNullOrEmpty(resourceId) ? null : resources.TryGetValue(resourceId, out var found) ? found : null;
        }

        static Type FindOptionalComponentType(string fullName)
        {
            foreach (var assembly in AppDomain.CurrentDomain.GetAssemblies())
            {
                var found = assembly.GetType(fullName, false);
                if (found != null && typeof(Component).IsAssignableFrom(found)) return found;
            }
            return null;
        }

        object LookupRegisteredEmbed(JObject args, string embedType)
        {
            var src = args.Value<string>("src");
            if (!string.IsNullOrEmpty(src) && registeredEmbeds.TryGetValue(src, out var bySrc)) return bySrc;
            var targetNodeId = args.Value<string>("nodeId");
            if (!string.IsNullOrEmpty(targetNodeId) && registeredEmbeds.TryGetValue(targetNodeId, out var byNodeId)) return byNodeId;
            if (!string.IsNullOrEmpty(embedType) && registeredEmbeds.TryGetValue(embedType, out var byType)) return byType;
            return null;
        }

        void RemountEmbedsForKey(string key)
        {
            if (string.IsNullOrEmpty(key)) return;
            foreach (var pair in mountedEmbeds.ToArray())
            {
                var entry = pair.Value;
                if (entry.src == key || entry.targetNodeId == key || entry.type == key)
                    MountEmbedEntry(pair.Key, entry.method, (JObject)entry.args.DeepClone());
            }
        }

        JToken EmbedCall(string method, JObject args)
        {
            string id = args.Value<string>("id") ?? "";
            if (string.IsNullOrEmpty(id)) throw new InvalidDataException("Missing embed mount id");
            switch (method)
            {
                case "live2d_dispose": case "spine_dispose": case "embed_dispose":
                    DisposeEmbedMount(id);
                    break;
                case "live2d_update": case "spine_update": case "embed_update":
                    if (mountedEmbeds.TryGetValue(id, out var entry))
                    {
                        foreach (var prop in args.Properties()) entry.args[prop.Name] = prop.Value?.DeepClone();
                        if (args["src"] != null) entry.src = args.Value<string>("src") ?? "";
                        if (args["type"] != null) entry.type = args.Value<string>("type") ?? entry.type;
                        if (entry.gameObject && (args["width"] != null || args["height"] != null))
                        {
                            var rt = entry.gameObject.GetComponent<RectTransform>();
                            if (rt) rt.sizeDelta = new Vector2(ProjectionNode.Number(args, "width", rt.sizeDelta.x), ProjectionNode.Number(args, "height", rt.sizeDelta.y));
                        }
                        if (entry.instance != null)
                        {
                            var updateMethod = entry.instance.GetType().GetMethod("UpdateProjection") ?? entry.instance.GetType().GetMethod("UpdateEmbed");
                            if (updateMethod != null && updateMethod.GetParameters().Length == 1) updateMethod.Invoke(entry.instance, new object[] { args });
                        }
                    }
                    break;
                case "live2d_motion":
                    if (mountedEmbeds.TryGetValue(id, out var live2dEntry) && live2dEntry.instance != null)
                    {
                        var motionMethod = live2dEntry.instance.GetType().GetMethod("PlayMotion");
                        if (motionMethod != null && motionMethod.GetParameters().Length == 1) motionMethod.Invoke(live2dEntry.instance, new object[] { args["motion"] as JObject ?? new JObject() });
                    }
                    break;
                case "live2d_mount": case "spine_mount": case "embed_mount":
                    MountEmbedEntry(id, method, args);
                    break;
            }
            return null;
        }

        void MountEmbedEntry(string id, string method, JObject args)
        {
            DisposeEmbedMount(id);
            string embedType = method == "live2d_mount" ? "live2d" : method == "spine_mount" ? "spine" : (args.Value<string>("type") ?? "");
            string nodeId = args.Value<string>("node") ?? "";
            if (!nodes.TryGetValue(nodeId, out var parentNode) || !parentNode)
                throw new InvalidOperationException("Missing parent projection node for embed mount: " + nodeId);

            object instance = null;
            GameObject mountedObject = null;
            bool owned = true;
            var target = LookupRegisteredEmbed(args, embedType);
            if (target is Func<RectTransform, JObject, Func<string, object>, object> factory)
            {
                instance = factory(parentNode.Rect, args, ResolveEmbedResource);
            }
            else if (target is GameObject existingObject)
            {
                instance = existingObject;
                mountedObject = existingObject;
                owned = false;
            }
            else if (target is Component existingComponent)
            {
                instance = existingComponent;
                mountedObject = existingComponent.gameObject;
                owned = false;
            }
            else if (embedType == "live2d" && FindOptionalComponentType("Live2D.Cubism.Core.CubismModel") is Type cubismType)
            {
                mountedObject = new GameObject("qua-live2d:" + id, typeof(RectTransform));
                instance = mountedObject.AddComponent(cubismType);
            }
            else if (embedType == "spine" && FindOptionalComponentType("Spine.Unity.SkeletonGraphic") is Type spineType)
            {
                mountedObject = new GameObject("qua-spine:" + id, typeof(RectTransform));
                instance = mountedObject.AddComponent(spineType);
            }
            else
            {
                string label = !string.IsNullOrEmpty(embedType) ? embedType : (args.Value<string>("src") ?? args.Value<string>("nodeId") ?? id);
                WarnOnce("embed:" + label, "No Unity embed registered for '" + label + "'; call RegisterEmbed(key, target) or install the matching SDK.");
            }

            if (instance is GameObject goInstance) mountedObject = goInstance;
            else if (instance is Component compInstance) mountedObject = compInstance.gameObject;

            if (mountedObject)
            {
                mountedObject.layer = parentNode.gameObject.layer;
                var rt = mountedObject.GetComponent<RectTransform>() ?? mountedObject.AddComponent<RectTransform>();
                rt.SetParent(parentNode.Rect, false);
                rt.anchorMin = new Vector2(0, 1);
                rt.anchorMax = new Vector2(0, 1);
                rt.pivot = new Vector2(0, 1);
                rt.anchoredPosition = Vector2.zero;
                if (args["width"] != null || args["height"] != null)
                    rt.sizeDelta = new Vector2(ProjectionNode.Number(args, "width", rt.sizeDelta.x), ProjectionNode.Number(args, "height", rt.sizeDelta.y));
            }
            if (instance != null && !(instance is GameObject))
            {
                var setupMethod = instance.GetType().GetMethod("SetupProjection");
                if (setupMethod != null && setupMethod.GetParameters().Length == 2)
                    setupMethod.Invoke(instance, new object[] { args, (Func<string, object>)ResolveEmbedResource });
            }

            mountedEmbeds[id] = new MountedEmbed
            {
                id = id,
                type = embedType,
                nodeId = nodeId,
                src = args.Value<string>("src") ?? "",
                targetNodeId = args.Value<string>("nodeId") ?? "",
                method = method,
                args = (JObject)args.DeepClone(),
                instance = instance,
                gameObject = mountedObject,
                owned = owned,
            };
        }

        void DisposeEmbedMount(string mountId)
        {
            if (!mountedEmbeds.TryGetValue(mountId, out var entry)) return;
            mountedEmbeds.Remove(mountId);
            if (entry.owned && entry.instance != null)
            {
                var disposeMethod = entry.instance.GetType().GetMethod("Dispose");
                if (disposeMethod != null && disposeMethod.GetParameters().Length == 0) disposeMethod.Invoke(entry.instance, null);
            }
            if (entry.gameObject)
            {
                if (!entry.owned) entry.gameObject.transform.SetParent(null, false);
                else Destroy(entry.gameObject);
            }
        }
        void Release()
        {
            vm?.Dispose(); vm = null; ReleaseProjection();
            if (root) { root.gameObject.SetActive(false); Destroy(root.gameObject); root = null; }
            pendingInput.Clear(); keys.Clear(); focused = false; stopRequested = false;
            readyPending = false; failurePending = null;
            if (changedFrameRate) { Application.targetFrameRate = previousFrameRate; changedFrameRate = false; }
        }
    }
}
