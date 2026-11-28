use super::{layout::ui_overlay_surface, UiProjection, UiSurfaceNodeProjection as Node};
use crate::projection::audio::{AudioTrackKind, AudioTrackPlaybackState, AudioTrackProjection};
use crate::projection::common::{is_safe_native_asset_ref, is_safe_native_dispatch_identifier};
use crate::projection::safety::{
    is_safe_native_ui_overlay_numbers, is_safe_native_ui_surface_node_numbers,
    is_safe_native_video_playback_rate, is_safe_native_video_volume,
};
use crate::video::{ui_video_stream, VideoBackendStreamStateMap};
use quaui::{PackageProvenance, UiSurfaceMedia};
use std::collections::BTreeSet;

#[derive(Default)]
pub(crate) struct SurfaceMedia {
    pub audio: Vec<AudioTrackProjection>,
    pub video: VideoBackendStreamStateMap,
}

impl SurfaceMedia {
    pub fn collect(ui: Option<&UiProjection>) -> Self {
        let mut media = Self::default();
        let mut seen = BTreeSet::new();
        for overlay in ui
            .into_iter()
            .filter(|ui| ui.visible)
            .flat_map(|ui| &ui.overlays)
        {
            if !overlay.visible
                || !is_safe_native_ui_overlay_numbers(overlay)
                || !is_safe_native_dispatch_identifier(&overlay.element_id)
                || !seen.insert(&overlay.element_id)
            {
                continue;
            }
            if let Some(root) =
                ui_overlay_surface(overlay).and_then(|surface| surface.root.as_ref())
            {
                media.visit(
                    &overlay.element_id,
                    root,
                    &overlay.provenance,
                    &mut BTreeSet::new(),
                );
            }
        }
        media
    }

    fn visit<'a>(
        &mut self,
        overlay: &str,
        node: &'a Node,
        inherited: &PackageProvenance,
        seen: &mut BTreeSet<&'a str>,
    ) {
        if !node.visible
            || !is_safe_native_ui_surface_node_numbers(node)
            || !is_safe_native_dispatch_identifier(&node.id)
            || !seen.insert(&node.id)
        {
            return;
        }
        let provenance = if node.provenance.is_empty() {
            inherited
        } else {
            &node.provenance
        };
        let valid = |m: &&UiSurfaceMedia| {
            is_safe_native_asset_ref(&m.asset_type, &m.asset_name)
                && is_safe_native_video_playback_rate(m.playback_rate)
                && is_safe_native_video_volume(m.volume)
        };
        if let Some(m) = node.audio.as_ref().filter(valid) {
            let mut track = AudioTrackProjection::new(
                format!("quaui:{}:{overlay}:{}", overlay.len(), node.id),
                AudioTrackKind::Ui,
                &m.asset_name,
            );
            track.asset_type = m.asset_type.clone();
            track.playback_state = if m.autoplay {
                AudioTrackPlaybackState::Playing
            } else {
                AudioTrackPlaybackState::Paused
            };
            track.looped = m.looped;
            track.volume = if m.muted {
                0.0
            } else {
                m.volume.unwrap_or(1.0)
            };
            track.playback_rate = m.playback_rate.unwrap_or(1.0);
            track.provenance = provenance.clone();
            self.audio.push(track);
        }
        if let Some(m) = node.video.as_ref().filter(valid) {
            let stream = ui_video_stream(format!("ui:{overlay}:{}", node.id), m, provenance);
            self.video.insert(stream.id.clone(), stream);
        }
        for child in &node.children {
            self.visit(overlay, child, provenance, seen);
        }
    }
}
