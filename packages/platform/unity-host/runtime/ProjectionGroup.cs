using System;
using System.Collections.Generic;
using UnityEngine;
using UnityEngine.UI;

namespace QuaEngine.Unity
{
    // Draws a node together with its children into a texture and shows that in the
    // node's place, blurred. The node waits upright on a canvas of its own, far from
    // any other, so a RectMask2D inside a turned node still follows its edges.
    internal sealed class ProjectionGroup
    {
        const int Limit = 4096;
        const float Span = 10000;
        static readonly HashSet<int> slots = new HashSet<int>();
        static readonly int step = Shader.PropertyToID("_Step");

        // Stands in for the node among its siblings.
        internal readonly RectTransform View;
        readonly ProjectionNode node;
        readonly int slot;
        readonly GameObject offstage;
        readonly Camera camera;
        readonly RawImage picture;
        readonly Material show;
        readonly Material blur;
        readonly List<RenderTexture> passes = new List<RenderTexture>();
        RenderTexture drawn;
        int width, height;

        internal ProjectionGroup(ProjectionNode node, Shader showShader, Shader blurShader)
        {
            this.node = node;
            slot = 1;
            while (!slots.Add(slot)) slot++;
            show = new Material(showShader); show.SetFloat("_Premultiplied", 1);
            blur = new Material(blurShader);
            var view = new GameObject(node.name + " (group)", typeof(RectTransform)); view.layer = node.gameObject.layer;
            View = (RectTransform)view.transform; View.SetParent(node.Rect.parent, false); View.SetSiblingIndex(node.Rect.GetSiblingIndex());
            View.anchorMin = View.anchorMax = new Vector2(0, 1);
            picture = view.AddComponent<RawImage>(); picture.raycastTarget = false; picture.material = show; picture.enabled = false;

            offstage = new GameObject(node.name + " (offstage)", typeof(RectTransform), typeof(Canvas)); offstage.layer = node.gameObject.layer;
            // The host outlives scene changes when its owner keeps it.
            UnityEngine.Object.DontDestroyOnLoad(offstage);
            offstage.GetComponent<Canvas>().renderMode = RenderMode.WorldSpace;
            var stage = (RectTransform)offstage.transform; stage.sizeDelta = Vector2.zero; stage.position = new Vector3(0, -slot * Span, -Span);
            var eye = new GameObject("Camera", typeof(Camera)); eye.transform.SetParent(stage, false);
            camera = eye.GetComponent<Camera>();
            camera.enabled = false; camera.orthographic = true; camera.nearClipPlane = 1; camera.farClipPlane = 200;
            camera.clearFlags = CameraClearFlags.SolidColor; camera.backgroundColor = Color.clear;
            camera.cullingMask = 1 << node.gameObject.layer; camera.allowHDR = false; camera.allowMSAA = false;
            node.Rect.SetParent(stage, false);
        }

        // Size and place both the node and its picture. `density` is in pixels per unit.
        internal void Layout(Rect area, Vector2 density)
        {
            var fit = Mathf.Min(1, Limit / Mathf.Max(1, area.width * density.x, area.height * density.y));
            density = Vector2.Max(density * fit, new Vector2(.01f, .01f));
            // Whole steps of 32 keep the textures while a node grows or turns.
            int nextWidth = Math.Max(32, Mathf.CeilToInt(area.width * density.x / 32) * 32), nextHeight = Math.Max(32, Mathf.CeilToInt(area.height * density.y / 32) * 32);
            if (!drawn || nextWidth != width || nextHeight != height)
            {
                ReleaseTextures();
                width = nextWidth; height = nextHeight;
                drawn = Target(width, height, 24);
                camera.targetTexture = drawn;
            }
            var size = new Vector2(width / density.x, height / density.y);
            node.Rect.anchoredPosition = Vector2.zero; node.Rect.localScale = Vector3.one; node.Rect.localRotation = Quaternion.identity;
            View.pivot = new Vector2(-area.x / size.x, -area.y / size.y); View.sizeDelta = size;
            camera.aspect = size.x / size.y; camera.orthographicSize = size.y / 2;
            camera.transform.localPosition = new Vector3(area.x + size.x / 2, area.y + size.y / 2, -100);
        }

        internal void Draw(float radius)
        {
            camera.Render();
            var sigma = new Vector2(radius * width / View.sizeDelta.x, radius * height / View.sizeDelta.y);
            int used = 0, w = width, h = height;
            var source = drawn;
            void Pass(int toWidth, int toHeight, Vector3 value)
            {
                if (used == passes.Count) passes.Add(null);
                if (!passes[used] || passes[used].width != toWidth || passes[used].height != toHeight)
                {
                    Release(passes[used]);
                    passes[used] = Target(toWidth, toHeight, 0);
                }
                blur.SetVector(step, value);
                Graphics.Blit(source, passes[used], blur);
                source = passes[used++];
            }
            if (radius > 0)
            {
                while (Mathf.Max(sigma.x, sigma.y) > 8 && (w > 1 || h > 1))
                {
                    int nextWidth = Math.Max(1, (w + 1) / 2), nextHeight = Math.Max(1, (h + 1) / 2);
                    Pass(nextWidth, nextHeight, Vector3.zero);
                    sigma = new Vector2(sigma.x * nextWidth / w, sigma.y * nextHeight / h); w = nextWidth; h = nextHeight;
                }
                Pass(w, h, new Vector3(1f / w, 0, sigma.x));
                Pass(w, h, new Vector3(0, 1f / h, sigma.y));
            }
            for (int i = passes.Count - 1; i >= used; i--) { Release(passes[i]); passes.RemoveAt(i); }
            picture.texture = source; picture.enabled = true;
        }

        static RenderTexture Target(int width, int height, int depth) => new RenderTexture(width, height, depth, RenderTextureFormat.ARGB32) { filterMode = FilterMode.Bilinear, wrapMode = TextureWrapMode.Clamp, useMipMap = false };
        static void Release(RenderTexture texture) { if (!texture) return; texture.Release(); UnityEngine.Object.Destroy(texture); }
        void ReleaseTextures()
        {
            camera.targetTexture = null; if (picture) picture.texture = null;
            Release(drawn); drawn = null;
            foreach (var pass in passes) Release(pass);
            passes.Clear();
        }

        // Puts the node back under `parent`, or leaves it without one.
        internal void Dispose(Transform parent)
        {
            int index = View ? View.GetSiblingIndex() : 0;
            ReleaseTextures();
            node.Rect.SetParent(parent, false);
            if (parent) node.Rect.SetSiblingIndex(index);
            // Destroyed at the end of the frame, after it would have been drawn.
            if (View) { picture.enabled = false; UnityEngine.Object.Destroy(View.gameObject); }
            UnityEngine.Object.Destroy(offstage); UnityEngine.Object.Destroy(show); UnityEngine.Object.Destroy(blur);
            slots.Remove(slot);
        }
    }
}
