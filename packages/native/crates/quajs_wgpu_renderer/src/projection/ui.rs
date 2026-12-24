pub mod builder;
pub mod layout;
pub(crate) mod media;
pub(crate) mod pose;
pub mod style;
pub mod surface;
pub mod types;

pub use builder::{append_ui_commands, build_ui_commands};
pub use types::{
    UiFocusRequest, UiIntentProjection, UiOverlayProjection, UiOverlayRenderMode, UiOverlaySceneProjection,
    UiOverlaySceneShellProjection, UiOverlaySurfaceProjection, UiProjection,
    UiSurfaceAccessibilityProjection, UiSurfaceBackdropFilterProjection,
    UiSurfaceBackgroundPositionProjection, UiSurfaceBackgroundRepeatProjection,
    UiSurfaceBorderImageProjection, UiSurfaceBorderStyleProjection,
    UiSurfaceControlOptionProjection, UiSurfaceControlProjection, UiSurfaceEdgeInsetsProjection,
    UiSurfaceFilterFunction, UiSurfaceFilterProjection, UiSurfaceFontStyleProjection,
    UiSurfaceGradientKindProjection, UiSurfaceGradientProjection, UiSurfaceGradientStopProjection,
    UiSurfaceImageProjection, UiSurfaceNodeKind, UiSurfaceNodeProjection, UiSurfaceNodeRect,
    UiSurfaceNodeStateProjection, UiSurfaceObjectFitProjection, UiSurfacePseudoStateProjection,
    UiSurfaceRadialGradientShapeProjection, UiSurfaceRangeControlPartsProjection,
    UiSurfaceResolvedStyle, UiSurfaceScaleProjection, UiSurfaceSelectControlPartsProjection,
    UiSurfaceShadowProjection, UiSurfaceSwitchControlPartsProjection, UiSurfaceTextAlignProjection,
    UiSurfaceTextDecorationProjection, UiSurfaceTextOverflowProjection,
    UiSurfaceTextTransformProjection, UiSurfaceTransitionEasingProjection,
    UiSurfaceTransitionProjection, UiSurfaceTransitionPropertyProjection,
    UiSurfaceWhiteSpaceProjection,
};

#[cfg(test)]
mod tests;
