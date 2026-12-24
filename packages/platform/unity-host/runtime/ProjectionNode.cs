using System;
using System.Collections.Generic;
using System.Linq;
using Newtonsoft.Json.Linq;
using UnityEngine;
using UnityEngine.UI;
using UnityEngine.Video;

namespace QuaEngine.Unity
{
    // Native presentation handles only. All narrative state stays in JavaScript.
    internal sealed class ProjectionNode : MonoBehaviour
    {
        internal string Id;
        internal string Kind;
        internal JObject Metadata = new JObject();
        internal JObject TransformProjection = new JObject();
        internal JObject TextStyle = new JObject();
        internal RectTransform Rect;
        internal ProjectionNode Parent;
        ProjectionGroup group;
        Material filterMaterial;
        internal float Z;
        internal QuaEngineHost Host;
        Text text;
        RawImage image;
        Image box;
        readonly List<Image> borders = new List<Image>();
        VideoPlayer video;
        RenderTexture videoTexture;
        Texture2D qlxTexture;
        ulong qlxHandle;
        NativeVm.QlxVideoInfo qlxInfo;
        byte[] qlxPixels;
        bool qlxLoop = true;
        bool qlxPaused;
        double qlxRate = 1;
        double qlxAnchorPosMs;
        double qlxAnchorNowMs;
        int qlxLastFrame = -1;
        bool qlxCompleted;
        string qlxSeekKey;
        string videoResource;
        double? lastVideoSeek;
        double? pendingVideoSeek;
        float videoVolume = 1;
        bool videoMuted;
        Vector2? tile;

        internal void Initialize(QuaEngineHost host, string id, string kind)
        {
            Host = host; Id = id; Kind = kind; Rect = GetComponent<RectTransform>();
            Rect.anchorMin = Rect.anchorMax = new Vector2(0, 1); Rect.pivot = new Vector2(0, 1);
        }

        // Where the node sits among its siblings, and where the pointer meets it.
        internal RectTransform Place => group?.View ?? Rect;

        internal void SetParent(ProjectionNode parent)
        {
            DropGroup(true);
            Parent = parent;
            Rect.SetParent(parent ? parent.Rect : null, false);
        }

        // A node on its way out must not return to a parent that is being taken down.
        internal void DropGroup(bool leaving = false)
        {
            if (group == null) return;
            group.Dispose(Parent && !leaving ? Parent.Rect : null); group = null;
            ApplyPlace(Rect);
        }

        // A tiled sprite counts its repeats in uvRect, so they start at the top-left corner.
        void LayoutTiles()
        {
            if (!image || !tile.HasValue) return;
            float columns = Number(TransformProjection, "width", Rect.rect.width) / tile.Value.x;
            float rows = Number(TransformProjection, "height", Rect.rect.height) / tile.Value.y;
            image.uvRect = new Rect(0, 1 - rows, columns, rows);
        }

        internal void ApplyTransform(JObject value)
        {
            foreach (var property in value.Properties()) TransformProjection[property.Name] = property.Value.DeepClone();
            var p = TransformProjection;
            Rect.pivot = new Vector2(Number(p, "anchorX"), 1 - Number(p, "anchorY"));
            Rect.sizeDelta = new Vector2(Number(p, "width", Rect.rect.width), Number(p, "height", Rect.rect.height));
            ApplyPlace(Place);
            var fade = GetComponent<CanvasGroup>(); if (!fade) fade = gameObject.AddComponent<CanvasGroup>();
            fade.alpha = Mathf.Clamp01(Number(p, "opacity", 1)); fade.blocksRaycasts = false;
            Z = Number(p, "zIndex");
            LayoutTiles();
            if (value["clip"] is JObject)
            {
                if (!GetComponent<RectMask2D>()) gameObject.AddComponent<RectMask2D>();
                Host.WarnOnce("clip", "Unity clips to node bounds; inset clip rectangles need a custom projection plugin.");
            }
            if (Parent) foreach (var child in Host.Children(Parent).OrderBy(n => n.Z).ToArray()) child.Place.SetAsLastSibling();
        }

        void ApplyPlace(RectTransform place)
        {
            var p = TransformProjection;
            place.anchoredPosition = new Vector2(Number(p, "x") + Rect.sizeDelta.x * Number(p, "anchorX"), -Number(p, "y") - Rect.sizeDelta.y * Number(p, "anchorY"));
            place.localScale = new Vector3(Number(p, "scaleX", 1), Number(p, "scaleY", 1), 1);
            place.localRotation = Quaternion.Euler(0, 0, -Number(p, "rotation"));
        }

        internal bool MayGroup => group != null || Blur > 0 || GetComponent<RectMask2D>();
        float Blur => Mathf.Max(0, Number(TransformProjection, "blur"));

        internal int Depth { get { int depth = 0; for (var node = Parent; node; node = node.Parent) depth++; return depth; } }

        // Its own turn and scale. y points up in both.
        Matrix4x4 Linear => Matrix4x4.TRS(Vector3.zero, Quaternion.Euler(0, 0, -Number(TransformProjection, "rotation")), new Vector3(Number(TransformProjection, "scaleX", 1), Number(TransformProjection, "scaleY", 1), 1));

        // True while the node is drawn through a texture. `pixels` is the pixel size of a host unit.
        internal bool UpdateGroup(float pixels)
        {
            Matrix4x4 all = Linear, turn = all;
            bool upright = false;
            for (var node = Parent; node; node = node.Parent)
            {
                if (node.group != null) upright = true;
                if (!upright) turn = node.Linear * turn;
                all = node.Linear * all;
            }
            // RectMask2D clips to a box that is upright on the canvas.
            bool turned = GetComponent<RectMask2D>() && Mathf.Abs(turn.m10) > .0001f * Mathf.Abs(turn.m00);
            if (!Parent || (Blur <= 0 && !turned)) { DropGroup(); return false; }
            if (group == null)
            {
                if (!Host.FilterShaders(out var show, out var blur)) return false;
                group = new ProjectionGroup(this, show, blur);
                ApplyPlace(Place);
            }
            group.View.gameObject.SetActive(gameObject.activeSelf);
            if (!group.View.gameObject.activeInHierarchy) return false;
            float reach = Mathf.Ceil(Blur * 3) + 1;
            var area = Extent(Matrix4x4.identity);
            area.min -= new Vector2(reach, reach); area.max += new Vector2(reach, reach);
            group.Layout(area, new Vector2(new Vector2(all.m00, all.m10).magnitude, new Vector2(all.m01, all.m11).magnitude) * pixels);
            return true;
        }

        internal void DrawGroup() { group?.Draw(Blur); }

        // A point on the canvas around the node, on the canvas that draws it.
        internal Vector3 Enter(Vector3 point) => group == null ? point : Rect.TransformPoint(group.View.InverseTransformPoint(point));

        // Everything the node and its children draw.
        Rect Extent(Matrix4x4 toGroup)
        {
            var own = Rect.rect;
            Vector2 low = new Vector2(float.MaxValue, float.MaxValue), high = -low;
            foreach (var corner in new[] { own.min, own.max, new Vector2(own.xMin, own.yMax), new Vector2(own.xMax, own.yMin) })
            { Vector2 point = toGroup.MultiplyPoint3x4(corner); low = Vector2.Min(low, point); high = Vector2.Max(high, point); }
            if (!GetComponent<RectMask2D>())
                foreach (var child in Host.Children(this))
                {
                    if (!child.gameObject.activeSelf) continue;
                    var p = child.TransformProjection;
                    var pivot = new Vector2(own.xMin + Number(p, "x") + child.Rect.sizeDelta.x * Number(p, "anchorX"), own.yMax - Number(p, "y") - child.Rect.sizeDelta.y * Number(p, "anchorY"));
                    var inner = child.Extent(toGroup * Matrix4x4.Translate(pivot) * child.Linear);
                    low = Vector2.Min(low, inner.min); high = Vector2.Max(high, inner.max);
                }
            return UnityEngine.Rect.MinMaxRect(low.x, low.y, high.x, high.y);
        }

        // Rows of [r, g, b, offset], three for each matrix, applied in order.
        void ApplyFilter(JObject filter)
        {
            var matrices = filter?["color"] as JArray;
            var other = filter?.Properties().FirstOrDefault(property => property.Name != "color");
            if (other != null) Host.WarnOnce("sprite:filter", "Unity base sprite projection does not implement filter." + other.Name + ".");
            if (matrices == null || matrices.Count == 0 || !Host.FilterShaders(out var shader, out _))
            {
                image.material = null;
                if (filterMaterial) Destroy(filterMaterial);
                filterMaterial = null;
                return;
            }
            if (!filterMaterial) filterMaterial = new Material(shader);
            var rows = new Vector4[24];
            int count = Math.Min(8, matrices.Count);
            for (int i = 0; i < count * 3; i++) for (int j = 0; j < 4; j++) rows[i][j] = matrices[i / 3][i % 3][j].Value<float>();
            filterMaterial.SetVectorArray("_MatrixRows", rows); filterMaterial.SetFloat("_MatrixCount", count);
            image.material = filterMaterial; image.SetMaterialDirty();
        }

        RectTransform GraphicRect(string name)
        {
            var child = new GameObject(name, typeof(RectTransform));
            child.layer = gameObject.layer;
            var rect = (RectTransform)child.transform; rect.SetParent(Rect, false);
            rect.anchorMin = Vector2.zero; rect.anchorMax = Vector2.one; rect.offsetMin = rect.offsetMax = Vector2.zero;
            return rect;
        }

        internal void ApplyText(string value, JObject style, bool rich)
        {
            if (!text) { text = GraphicRect("Text").gameObject.AddComponent<Text>(); text.raycastTarget = false; }
            TextStyle = style; text.text = value; text.supportRichText = rich;
            text.font = Host.ResolveFont(style.Value<string>("fontFamily"));
            text.fontSize = Mathf.Max(1, Mathf.RoundToInt(Number(style, "fontSize", 24)));
            text.color = ColorValue(style["color"], Color.white);
            text.fontStyle = StyleOf(style);
            bool wrap = style.Value<bool?>("wrap") ?? true;
            text.horizontalOverflow = wrap ? HorizontalWrapMode.Wrap : HorizontalWrapMode.Overflow; text.verticalOverflow = VerticalWrapMode.Overflow;
            text.lineSpacing = wrap ? Number(style, "lineHeight", text.fontSize * 1.2f) / (text.fontSize * 1.2f) : 1;
            var vertical = style.Value<string>("verticalAlign") ?? "top";
            var align = style.Value<string>("align") ?? "left";
            int row = vertical == "bottom" ? 6 : vertical == "center" ? 3 : 0;
            int col = align == "right" ? 2 : align == "center" ? 1 : 0;
            text.alignment = (TextAnchor)(row + col);
            if (style["padding"] is JObject pad)
            {
                text.rectTransform.offsetMin = new Vector2(Number(pad, "left"), Number(pad, "bottom"));
                text.rectTransform.offsetMax = new Vector2(-Number(pad, "right"), -Number(pad, "top"));
            }
            if (Number(style, "letterSpacing") != 0) Host.WarnOnce("letterSpacing", "uGUI Text does not implement authored letter spacing.");
        }

        internal static FontStyle StyleOf(JObject style)
        {
            string weight = style.Value<string>("fontWeight"), slant = style.Value<string>("fontStyle");
            bool bold = weight == "bold" || (float.TryParse(weight, System.Globalization.NumberStyles.Float, System.Globalization.CultureInfo.InvariantCulture, out var value) && value >= 600);
            return (bold ? FontStyle.Bold : FontStyle.Normal) | (slant == "italic" || slant == "oblique" ? FontStyle.Italic : FontStyle.Normal);
        }

        internal void RefreshFont() { if (text) text.font = Host.ResolveFont(TextStyle.Value<string>("fontFamily")); }

        internal void ApplyBox(JObject style)
        {
            if (!box) { box = GraphicRect("Box").gameObject.AddComponent<Image>(); box.raycastTarget = false; box.transform.SetAsFirstSibling(); }
            box.color = ColorValue(style["backgroundColor"], Color.clear);
            while (borders.Count < 4) { var border = GraphicRect("Border").gameObject.AddComponent<Image>(); border.raycastTarget = false; borders.Add(border); }
            var names = new[] { "Top", "Right", "Bottom", "Left" };
            for (int i = 0; i < 4; i++)
            {
                var border = borders[i]; var rect = border.rectTransform;
                float width = Number(style, "border" + names[i] + "Width", Number(style, "borderWidth"));
                border.color = ColorValue(style["border" + names[i] + "Color"] ?? style["borderColor"], Color.clear);
                border.gameObject.SetActive(width > 0);
                if (i == 0 || i == 2) { rect.anchorMin = new Vector2(0, i == 0 ? 1 : 0); rect.anchorMax = new Vector2(1, i == 0 ? 1 : 0); rect.pivot = new Vector2(.5f, i == 0 ? 1 : 0); rect.sizeDelta = new Vector2(0, width); }
                else { rect.anchorMin = new Vector2(i == 1 ? 1 : 0, 0); rect.anchorMax = new Vector2(i == 1 ? 1 : 0, 1); rect.pivot = new Vector2(i == 1 ? 1 : 0, .5f); rect.sizeDelta = new Vector2(width, 0); }
                rect.anchoredPosition = Vector2.zero;
            }
            foreach (var key in new[] { "backgroundGradient", "boxShadow", "borderRadius", "shape" })
                if (style[key] != null && style[key].ToString() != "0") Host.WarnOnce(key, "Unity base projection does not implement " + key + ".");
        }

        internal void ApplySprite(QuaEngineHost.Resource resource, JObject options)
        {
            if (!image) { image = GraphicRect("Media").gameObject.AddComponent<RawImage>(); image.raycastTarget = false; image.transform.SetAsFirstSibling(); }
            string playbackId = (options["video"] as JObject)?.Value<string>("playbackId");
            if (playbackId != videoPlaybackId) StopVideo();
            videoPlaybackId = playbackId;
            StopVideo(resource?.id);
            image.texture = resource?.texture;
            image.color = ColorValue(options["tint"], Color.white) * new Color(1, 1, 1, Number(options, "opacity", 1));
            image.uvRect = new Rect(0, 0, 1, 1);
            if (resource?.texture && options["frame"] is JObject frame)
                image.uvRect = new Rect(Number(frame, "x") / resource.texture.width,
                    1 - (Number(frame, "y") + Number(frame, "height")) / resource.texture.height,
                    Number(frame, "width") / resource.texture.width, Number(frame, "height") / resource.texture.height);
            tile = null;
            if (resource?.texture && options.Value<string>("mode") == "tiled" && !(options["frame"] is JObject))
            {
                var size = options["tile"] as JObject ?? new JObject();
                float tileWidth = Number(size, "width", resource.texture.width), tileHeight = Number(size, "height", resource.texture.height);
                if (tileWidth > 0 && tileHeight > 0)
                {
                    resource.texture.wrapMode = TextureWrapMode.Repeat;
                    tile = new Vector2(tileWidth, tileHeight);
                    LayoutTiles();
                }
            }
            if (resource?.qlxHandle != 0)
            {
                if (qlxHandle != resource.qlxHandle)
                {
                    qlxHandle = resource.qlxHandle;
                    qlxInfo = resource.qlxInfo;
                    videoResource = resource.id;
                    int pxBytes = checked((int)qlxInfo.width * (int)qlxInfo.height * 4);
                    qlxTexture = new Texture2D((int)Math.Max(1, qlxInfo.width), (int)Math.Max(1, qlxInfo.height), TextureFormat.RGBA32, false);
                    qlxPixels = new byte[pxBytes];
                    qlxAnchorNowMs = Time.realtimeSinceStartupAsDouble * 1000.0;
                    qlxAnchorPosMs = 0;
                    qlxLastFrame = -1;
                    qlxCompleted = false;
                    qlxSeekKey = null;
                }
                else
                {
                    qlxAnchorPosMs = QlxPositionMs();
                    qlxAnchorNowMs = Time.realtimeSinceStartupAsDouble * 1000.0;
                }
                image.texture = qlxTexture;
                image.uvRect = new Rect(0, 1, 1, -1);
                var intent = options["video"] as JObject ?? new JObject();
                qlxLoop = intent.Value<bool?>("loop") ?? true;
                qlxPaused = intent.Value<bool?>("paused") ?? false;
                qlxRate = Math.Max(0.01, (double)Number(intent, "playbackRate", 1));
                string seekKey = intent["seekMs"] != null
                    ? "seek:" + Number(intent, "seekMs")
                    : qlxSeekKey == null && intent["offsetMs"] != null
                        ? "offset:" + Number(intent, "offsetMs")
                        : qlxSeekKey;
                if (seekKey != qlxSeekKey)
                {
                    qlxSeekKey = seekKey;
                    qlxAnchorPosMs = Math.Max(0, (double)Number(intent, intent["seekMs"] != null ? "seekMs" : "offsetMs"));
                    qlxLastFrame = -1;
                    qlxCompleted = false;
                }
                StepQlx();
            }
            if (resource?.video)
            {
                if (!video)
                {
                    video = gameObject.AddComponent<VideoPlayer>(); videoResource = resource.id;
                    video.playOnAwake = false; video.clip = resource.video; video.renderMode = VideoRenderMode.RenderTexture;
                    videoTexture = new RenderTexture((int)Math.Max(1, resource.video.width), (int)Math.Max(1, resource.video.height), 0);
                    video.targetTexture = videoTexture; image.texture = videoTexture;
                    video.loopPointReached += VideoEnded; video.errorReceived += VideoFailed;
                    video.prepareCompleted += PreparedVideo;
                    video.Prepare();
                }
                else image.texture = videoTexture;
                var intent = options["video"] as JObject ?? new JObject();
                bool pause = intent.Value<bool?>("paused") ?? false;
                if (video.isPrepared && pause != videoPaused) { if (pause) video.Pause(); else video.Play(); }
                videoPaused = pause;
                video.isLooping = intent.Value<bool?>("loop") ?? true;
                video.playbackSpeed = Number(intent, "playbackRate", 1);
                videoMuted = intent.Value<bool?>("muted") ?? false;
                videoVolume = Number(intent, "volume", 1);
                ApplyMasterVolume();
                if (intent["seekMs"] != null && lastVideoSeek != Number(intent, "seekMs"))
                { lastVideoSeek = Number(intent, "seekMs"); pendingVideoSeek = lastVideoSeek; ApplyVideoSeek(); }
            }
            ApplyFilter(options["filter"] as JObject);
            foreach (var key in new[] { "mask", "composition", "lighting", "slice" })
                if (options[key] != null) Host.WarnOnce("sprite:" + key, "Unity base sprite projection does not implement " + key + ".");
            if (options.Value<string>("blendMode") is string blend && blend != "normal") Host.WarnOnce("blend", "Unity base sprites use normal alpha blending.");
        }

        internal void ApplyMasterVolume()
        {
            if (!video || video.audioTrackCount == 0) return;
            video.SetDirectAudioMute(0, videoMuted);
            video.SetDirectAudioVolume(0, Mathf.Clamp01(videoVolume * Host.MasterVolume));
        }

        string videoPlaybackId;
        void VideoEnded(VideoPlayer player) { if (player == video && !player.isLooping) Host.VideoResult(this, videoPlaybackId, "ended"); }
        void VideoFailed(VideoPlayer player, string error) { if (player == video) Host.VideoResult(this, videoPlaybackId, "error"); }

        bool videoPaused;
        void PreparedVideo(VideoPlayer player)
        {
            if (player != video) return;
            ApplyMasterVolume(); ApplyVideoSeek(); if (!videoPaused) player.Play();
        }

        void ApplyVideoSeek()
        {
            if (!video || !video.isPrepared || !video.canSetTime || !pendingVideoSeek.HasValue) return;
            video.time = pendingVideoSeek.Value / 1000.0; pendingVideoSeek = null;
        }

        void Update() { if (qlxHandle != 0) StepQlx(); }

        double QlxPositionMs()
        {
            if (qlxHandle == 0) return 0;
            double dur = qlxInfo.durationMs;
            double now = Time.realtimeSinceStartupAsDouble * 1000.0;
            double elapsed = qlxPaused ? qlxAnchorPosMs : qlxAnchorPosMs + Math.Max(0.0, now - qlxAnchorNowMs) * qlxRate;
            if (!qlxLoop) return Math.Min(dur, Math.Max(0.0, elapsed));
            if (dur <= 0) return 0;
            double mod = elapsed % dur;
            return mod < 0 ? mod + dur : mod;
        }

        void StepQlx()
        {
            if (qlxHandle == 0 || !qlxTexture || qlxPixels == null) return;
            double dur = qlxInfo.durationMs;
            double now = Time.realtimeSinceStartupAsDouble * 1000.0;
            double elapsed = qlxPaused ? qlxAnchorPosMs : qlxAnchorPosMs + Math.Max(0.0, now - qlxAnchorNowMs) * qlxRate;
            bool finished = !qlxLoop && dur > 0 && elapsed >= dur;
            double posMs = finished
                ? dur
                : qlxLoop && dur > 0
                    ? ((elapsed % dur) + dur) % dur
                    : Math.Max(0.0, elapsed);
            int frameCount = (int)Math.Max(1, qlxInfo.frames);
            int frameIdx = finished
                ? frameCount - 1
                : qlxInfo.fpsNum > 0 && qlxInfo.fpsDen > 0
                    ? Math.Clamp((int)Math.Floor((posMs * qlxInfo.fpsNum) / (1000.0 * qlxInfo.fpsDen)), 0, frameCount - 1)
                    : 0;
            if (frameIdx != qlxLastFrame)
            {
                try
                {
                    NativeVm.DecodeQlxRgba8(qlxHandle, (uint)frameIdx, qlxPixels);
                    qlxTexture.LoadRawTextureData(qlxPixels);
                    qlxTexture.Apply(false, false);
                    qlxLastFrame = frameIdx;
                }
                catch
                {
                    if (!qlxCompleted)
                    {
                        qlxCompleted = true;
                        Host.VideoResult(this, videoPlaybackId, "error");
                    }
                    return;
                }
            }
            if (finished && !qlxCompleted)
            {
                qlxCompleted = true;
                Host.VideoResult(this, videoPlaybackId, "ended");
            }
        }

        void StopVideo(string keep = null)
        {
            if ((video || qlxHandle != 0) && videoResource == keep) return;
            if (video) { video.loopPointReached -= VideoEnded; video.errorReceived -= VideoFailed; video.prepareCompleted -= PreparedVideo; video.Stop(); Destroy(video); video = null; }
            if (videoTexture) { videoTexture.Release(); Destroy(videoTexture); videoTexture = null; }
            if (qlxTexture) { Destroy(qlxTexture); qlxTexture = null; }
            qlxHandle = 0;
            qlxPixels = null;
            qlxLastFrame = -1;
            qlxCompleted = false;
            qlxSeekKey = null;
            videoResource = null;
            lastVideoSeek = null;
            pendingVideoSeek = null;
        }
        void OnDestroy() { StopVideo(); if (filterMaterial) Destroy(filterMaterial); }
        internal static float Number(JObject value, string key, float fallback = 0) => value[key]?.Type == JTokenType.Integer || value[key]?.Type == JTokenType.Float ? value.Value<float>(key) : fallback;
        internal static Color ColorValue(JToken value, Color fallback)
        {
            string text = value?.Value<string>();
            if (text == "transparent") return Color.clear;
            if (text != null && ColorUtility.TryParseHtmlString(text, out var color)) return color;
            if (text != null && text.StartsWith("rgba(") && text.EndsWith(")"))
            {
                var parts = text.Substring(5, text.Length - 6).Split(',');
                if (parts.Length == 4 && parts.All(p => float.TryParse(p, System.Globalization.NumberStyles.Float, System.Globalization.CultureInfo.InvariantCulture, out _)))
                    return new Color(float.Parse(parts[0], System.Globalization.CultureInfo.InvariantCulture) / 255, float.Parse(parts[1], System.Globalization.CultureInfo.InvariantCulture) / 255,
                        float.Parse(parts[2], System.Globalization.CultureInfo.InvariantCulture) / 255, float.Parse(parts[3], System.Globalization.CultureInfo.InvariantCulture));
            }
            return fallback;
        }
    }
}
