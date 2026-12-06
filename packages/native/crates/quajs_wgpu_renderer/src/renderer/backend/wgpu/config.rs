use crate::renderer::backend::NativeRenderBackendResourcePolicy;

#[derive(Clone, Debug, PartialEq, Eq)]
pub struct WgpuNativeRenderBackendConfig {
    pub adapter_name: Option<String>,
    pub surface_format: Option<String>,
    pub present_mode: WgpuPresentMode,
    pub resource_policy: NativeRenderBackendResourcePolicy,
}

impl Default for WgpuNativeRenderBackendConfig {
    fn default() -> Self {
        Self {
            adapter_name: None,
            surface_format: None,
            present_mode: WgpuPresentMode::Fifo,
            resource_policy: NativeRenderBackendResourcePolicy::AllowMissingResources,
        }
    }
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum WgpuPresentMode {
    /// Opaque standalone window. The optional LUID identifies the output
    /// authorized by the host's per-monitor driver probe.
    Automatic {
        dxgi_vrr_adapter: Option<(u32, i32)>,
    },
    Fifo,
    Mailbox,
    Immediate,
}

#[cfg(feature = "real-wgpu")]
impl WgpuPresentMode {
    pub(super) fn for_adapter(self, luid: Option<(u32, i32)>) -> Self {
        match self {
            Self::Automatic {
                dxgi_vrr_adapter: Some(expected),
            } if luid == Some(expected) => Self::Immediate,
            Self::Automatic { .. } => Self::Fifo,
            explicit => explicit,
        }
    }
}
