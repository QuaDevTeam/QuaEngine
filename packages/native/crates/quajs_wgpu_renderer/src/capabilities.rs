use quajs_native_runtime::RendererCapability;

pub fn native_wgpu_capabilities() -> Vec<RendererCapability> {
    vec![
        capability(
            "native-wgpu.stage-layout@1",
            &["QuaViewProjection.layout"],
            &[],
            &[],
            &["safe-area", "logical-stage"],
            &["Stage"],
            "reject-package",
        ),
        capability(
            "native-wgpu.scene-transition@1",
            &["view.sceneTransition"],
            &["scene/ready"],
            &[],
            &[],
            &[],
            "reject-package",
        ),
        capability(
            "native-wgpu.layer-shader@1",
            &["view.layerShaders", "ui.surface.root.shaders", "shaders"],
            &[],
            &[],
            &[],
            &[],
            "reject-package",
        ),
        capability(
            "native-wgpu.background-transition@1",
            &[
                "background.preparationId",
                "background.shaderTransition",
                "background.crossfade",
            ],
            &["background/ready"],
            &["images"],
            &[],
            &[],
            "reject-package",
        ),
        capability(
            "native-wgpu.effects@1",
            &["view.effects"],
            &[],
            &[],
            &[],
            &[],
            "reject-package",
        ),
        capability(
            "native-wgpu.asset-loading@1",
            &[
                "view.plugins.asset-loading.preparation",
                "view.plugins.asset-loading.nativeStartup",
            ],
            &[
                "asset-loading/renderer-progress",
                "asset-loading/startup-check",
            ],
            &["images", "characters"],
            &[],
            &[],
            "reject-package",
        ),
        capability(
            "native-wgpu.image@1",
            &["background", "characters", "ui.image"],
            &[],
            &["images", "characters"],
            &["filter", "object-fit", "object-position", "opacity"],
            &["Image"],
            "render-empty",
        ),
        capability(
            "native-wgpu.video@1",
            &["background.video"],
            &[],
            &["video", "images"],
            &["object-fit", "object-position", "opacity"],
            &[],
            "warn-once",
        ),
        capability(
            "native-wgpu.text@1",
            &["dialogue", "ui.text"],
            &[],
            &["fonts"],
            &[
                "font-family",
                "font-size",
                "font-style",
                "font-weight",
                "letter-spacing",
                "line-height",
                "text-align",
                "text-decoration",
                "text-overflow",
                "text-shadow",
                "text-transform",
                "white-space",
                "color",
            ],
            &["Text", "RichText"],
            "warn-once",
        ),
        capability(
            "native-wgpu.ui.surface@1",
            &["view.ui.overlays"],
            &["ui/intent", "choice/select"],
            &["data", "images", "fonts", "video", "qui", "qss", "tokens"],
            &[
                "align-items",
                "background-color",
                "background-image",
                "background-position",
                "background-size",
                "backdrop-filter",
                "border-color",
                "border-radius",
                "border-style",
                "border-width",
                "border-image-source",
                "border-image-slice",
                "border-image-width",
                "border-image-repeat",
                "bottom",
                "box-sizing",
                "box-shadow",
                "column-gap",
                "color",
                "display",
                "filter",
                "font-family",
                "font-size",
                "font-style",
                "font-weight",
                "gap",
                "inset",
                "letter-spacing",
                "height",
                "left",
                "line-height",
                "justify-content",
                "margin",
                "margin-bottom",
                "margin-left",
                "margin-right",
                "margin-top",
                "max-height",
                "max-width",
                "min-height",
                "min-width",
                "text-align",
                "text-decoration",
                "text-overflow",
                "text-transform",
                "text-shadow",
                "object-fit",
                "object-position",
                "opacity",
                "overflow",
                "padding",
                "padding-bottom",
                "padding-left",
                "padding-right",
                "padding-top",
                "pointer-events",
                "position",
                "right",
                "row-gap",
                "scale",
                "top",
                "transform",
                "transform-origin",
                "transition",
                "translate",
                "visibility",
                "white-space",
                "width",
                "z-index",
            ],
            &[
                "Box", "Backdrop", "Button", "Column", "Divider", "Embed", "Fragment", "Grid",
                "Layer", "Row", "Text", "RichText", "Image", "Audio", "Video", "Panel", "SafeArea",
                "Scroll", "Spacer", "Stack",
            ],
            "reject-package",
        ),
        capability(
            "native-wgpu.embed-surface@1",
            &["view.embedLayers", "view.characters", "view.ui.overlays"],
            &[],
            &[],
            &[],
            &["Embed"],
            "reject-package",
        ),
        capability(
            "native-wgpu.input.pointer@1",
            &["view.choices", "view.ui.overlays"],
            &["choice/select", "ui/intent"],
            &[],
            &[],
            &["Backdrop", "Box", "Button", "Embed", "Panel", "Row", "Text"],
            "reject-package",
        ),
        capability(
            "native-wgpu.input.text@1",
            &[],
            &["user/text_input"],
            &[],
            &[],
            &[],
            "reject-package",
        ),
    ]
}

pub fn native_wgpu_capabilities_with_audio_playback() -> Vec<RendererCapability> {
    let mut capabilities = native_wgpu_capabilities();
    capabilities.push(native_wgpu_audio_playback_capability());
    capabilities
}

/// Hosts that connect the product input controller can accept these input sources.
pub fn native_product_input_capabilities() -> [RendererCapability; 2] {
    ["native-wgpu.input.touch@1", "native-wgpu.input.gamepad@1"].map(|id| {
        capability(
            id,
            &["view.choices", "view.ui.overlays"],
            &["choice/select", "ui/intent", "user/input_command"],
            &[],
            &[],
            &[],
            "reject-package",
        )
    })
}

pub fn native_wgpu_mp4_playback_capability() -> RendererCapability {
    capability(
        "native-wgpu.video.mp4@1",
        &["background.video"],
        &["video/result"],
        &["video"],
        &[],
        &[],
        "warn-once",
    )
}

pub fn native_wgpu_audio_playback_capability() -> RendererCapability {
    capability(
        "native-wgpu.audio@1",
        &["view.plugins.audio"],
        &[],
        &["audio"],
        &[],
        &[],
        "reject-package",
    )
}

fn capability(
    id: &str,
    projection_keys: &[&str],
    intent_events: &[&str],
    asset_kinds: &[&str],
    qss_features: &[&str],
    qui_components: &[&str],
    fallback: &str,
) -> RendererCapability {
    RendererCapability {
        id: id.to_string(),
        target: "native".to_string(),
        version: "1.0.0".to_string(),
        owner_package: "@quajs/native-renderer".to_string(),
        projection_keys: projection_keys.iter().map(|key| key.to_string()).collect(),
        intent_events: intent_events
            .iter()
            .map(|event| event.to_string())
            .collect(),
        asset_kinds: asset_kinds.iter().map(|kind| kind.to_string()).collect(),
        qss_features: qss_features
            .iter()
            .map(|feature| feature.to_string())
            .collect(),
        qui_components: qui_components
            .iter()
            .map(|component| component.to_string())
            .collect(),
        fallback: fallback.to_string(),
    }
}

#[cfg(test)]
mod tests;
