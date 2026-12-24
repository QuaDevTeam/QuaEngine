use serde::{Deserialize, Serialize};

use crate::projection::common::PackageProvenance;
use crate::projection::defaults::default_true;

use super::UiOverlayProjection;

/// Focus a node, or drop the focus of an overlay when `node_id` is absent.
#[derive(Clone, Debug, Deserialize, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct UiFocusRequest {
    /// Grows with each request. A renderer applies each one once.
    pub sequence: u64,
    pub element_id: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub node_id: Option<String>,
}

#[derive(Clone, Debug, Deserialize, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct UiProjection {
    #[serde(default = "default_true")]
    pub visible: bool,
    #[serde(default, skip_serializing_if = "std::ops::Not::not")]
    pub hide_hud_chrome: bool,
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub overlays: Vec<UiOverlayProjection>,
    /// Recent `native-ui/focus` events, oldest first. Added by
    /// `NativeRendererProjectionRuntime`; absent from engine projections.
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub focus_requests: Vec<UiFocusRequest>,
    #[serde(default, skip_serializing_if = "PackageProvenance::is_empty")]
    pub provenance: PackageProvenance,
}

impl Default for UiProjection {
    fn default() -> Self {
        Self {
            visible: true,
            hide_hud_chrome: false,
            overlays: Vec::new(),
            focus_requests: Vec::new(),
            provenance: PackageProvenance::default(),
        }
    }
}

impl UiProjection {
    pub fn new(overlays: Vec<UiOverlayProjection>) -> Self {
        Self {
            overlays,
            ..Default::default()
        }
    }
}
