mod assembly;
mod border;
mod color;
mod geometry;
mod plan;
mod rounded_clip;
pub(crate) mod text_geometry;
mod types;

pub use plan::{WgpuNativeRenderBufferPass, WgpuNativeRenderBufferPlan};
#[cfg(feature = "real-wgpu")]
pub(crate) use rounded_clip::clipped_target;
pub use types::{
    WgpuNativeRenderBufferVertex, WgpuNativeRenderDrawCall, WgpuNativeRenderSkippedQuad,
    WgpuNativeRenderSkippedQuadReason,
};

#[cfg(test)]
mod tests;
