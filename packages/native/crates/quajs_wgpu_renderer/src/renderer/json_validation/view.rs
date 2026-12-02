use std::collections::BTreeSet;

use crate::projection::audio::AudioTrackMemoryEstimate;
use crate::projection::character::{CharacterPosition, CharacterProjection};
use crate::projection::choices::{ChoiceProjection, ChoiceSetProjection};
use crate::projection::common::FontFamilyProjection;
use crate::projection::fonts::{FontFaceProjection, FontsProjection};
use crate::projection::view::{EmbedLayerProjection, ViewProjection};
use crate::renderer::json_input::NativeRendererJsonValidationError;

use super::audio_numbers::{
    invalid_native_json_audio_memory_reason, invalid_native_json_audio_timing_reason,
    invalid_native_json_audio_volume_reason,
};
use super::character_numbers::{
    invalid_native_json_character_opacity_reason, invalid_native_json_character_position_reason,
};
use super::safe_strings::invalid_native_json_character_id_reason;
use super::JsonProjectionValidator;

impl JsonProjectionValidator {
    pub(super) fn validate_view(&mut self, view: &ViewProjection) {
        if let Some(background) = &view.background {
            self.validate_background(background);
        }
        let mut character_ids = BTreeSet::new();
        for (index, character) in view.characters.iter().enumerate() {
            self.validate_character(
                character,
                &format!("view.characters[{index}]"),
                &mut character_ids,
            );
        }
        let mut embed_layer_ids = BTreeSet::new();
        for (index, layer) in view.embed_layers.iter().enumerate() {
            self.validate_embed_layer(
                layer,
                &format!("view.embedLayers[{index}]"),
                &mut embed_layer_ids,
            );
        }
        if let Some(dialogue) = &view.dialogue {
            self.validate_dialogue(dialogue);
        }
        if let Some(choices) = &view.choices {
            self.validate_choices(choices);
        }
        if let Some(ui) = &view.ui {
            self.validate_ui(ui);
        }
        if let Some(audio) = &view.audio {
            let mut audio_track_ids = BTreeSet::new();
            for (index, track) in audio.tracks.iter().enumerate() {
                let track_id_path = format!("view.audio.tracks[{index}].id");
                self.validate_ui_dispatch_identifier(&track_id_path, &track.id, "audio track ids");
                self.validate_unique_identifier(
                    &track_id_path,
                    &track.id,
                    &mut audio_track_ids,
                    "audio track ids",
                );
                self.validate_asset_type(
                    &format!("view.audio.tracks[{index}].assetType"),
                    &track.asset_type,
                );
                self.validate_asset_reference(
                    &format!("view.audio.tracks[{index}].assetName"),
                    &track.asset_name,
                );
                self.validate_audio_volume(
                    &format!("view.audio.tracks[{index}].volume"),
                    track.volume,
                );
                self.validate_audio_memory(
                    &format!("view.audio.tracks[{index}].memory"),
                    &track.memory,
                );
                self.validate_audio_timing(&format!("view.audio.tracks[{index}]"), track);
                self.validate_provenance(
                    &format!("view.audio.tracks[{index}].provenance"),
                    &track.provenance,
                );
            }
        }
        if let Some(fonts) = view
            .plugins
            .as_ref()
            .and_then(|plugins| plugins.fonts.as_ref())
        {
            self.validate_fonts(fonts);
        }
    }

    fn validate_fonts(&mut self, fonts: &FontsProjection) {
        for (index, package_id) in fonts.required_runtime_packages.iter().enumerate() {
            self.validate_package_id(
                &format!("view.plugins.fonts.requiredRuntimePackages[{index}]"),
                package_id,
            );
        }

        let mut face_ids = BTreeSet::new();
        for (index, face) in fonts.faces.iter().enumerate() {
            self.validate_font_face(
                face,
                &format!("view.plugins.fonts.faces[{index}]"),
                &mut face_ids,
            );
        }
    }

    fn validate_font_face(
        &mut self,
        face: &FontFaceProjection,
        path: &str,
        face_ids: &mut BTreeSet<String>,
    ) {
        let identity = face.identity();
        if let Some(id) = &face.id {
            self.validate_ui_dispatch_identifier(&format!("{path}.id"), id, "font face ids");
        } else {
            self.validate_ui_dispatch_identifier(
                &format!("{path}.identity"),
                &identity,
                "font face ids",
            );
        }
        self.validate_unique_identifier(
            &format!("{path}.id"),
            &identity,
            face_ids,
            "font face ids",
        );
        self.validate_font_family(
            &format!("{path}.family"),
            &FontFamilyProjection::new([face.family.clone()]),
        );
        self.validate_asset_type(&format!("{path}.assetType"), &face.asset_type);
        self.validate_asset_reference(&format!("{path}.assetName"), &face.asset_name);
        self.validate_provenance(&format!("{path}.provenance"), &face.provenance);
    }

    fn validate_character(
        &mut self,
        character: &CharacterProjection,
        path: &str,
        character_ids: &mut BTreeSet<String>,
    ) {
        if let Some(reason) = invalid_native_json_character_id_reason(&character.id) {
            self.errors.push(NativeRendererJsonValidationError {
                path: format!("{path}.id"),
                asset_name: character.id.clone(),
                reason,
            });
        }
        self.validate_unique_identifier(
            &format!("{path}.id"),
            &character.id,
            character_ids,
            "character ids",
        );
        if let Some(sprite) = &character.sprite {
            self.validate_asset_reference(&format!("{path}.sprite"), sprite);
        }
        for (index, layer) in character
            .sprite_layers
            .iter()
            .chain(character.sprite_base.iter())
            .enumerate()
        {
            let path = if index == character.sprite_layers.len() {
                format!("{path}.spriteBase")
            } else {
                format!("{path}.spriteLayers[{index}]")
            };
            if let Some(mask) = &layer.mask {
                self.validate_asset_reference(&format!("{path}.mask"), mask);
            }
            if let Some(frame) = &layer.frame {
                if ![frame.x, frame.y, frame.width, frame.height]
                    .into_iter()
                    .all(|v| v.is_finite() && (0.0..=1_000_000.0).contains(&v))
                    || frame.width <= 0.0
                    || frame.height <= 0.0
                {
                    self.errors.push(NativeRendererJsonValidationError {
                        path: format!("{path}.frame"),
                        asset_name: layer.asset.clone(),
                        reason:
                            "requires positive bounded texel dimensions and non-negative offsets"
                                .into(),
                    });
                }
            }
            self.validate_asset_reference(&format!("{path}.asset"), &layer.asset);
            self.validate_character_opacity(&format!("{path}.opacity"), layer.opacity);
            self.validate_z_index(
                &format!("{path}.zIndex"),
                layer.z_index,
                "sprite layer z-index",
            );
            if let Some((field, value, reason)) =
                invalid_native_json_character_position_reason(&CharacterPosition {
                    x: Some(layer.offset_x),
                    y: Some(layer.offset_y),
                    // Zero collapses a layer; signed non-zero scales use the
                    // same bounded geometry checks as character transforms.
                    scale: (layer.scale != 0.0).then_some(layer.scale as f64),
                    rotation: Some(layer.rotation),
                    ..Default::default()
                })
            {
                let field = match field {
                    "x" => "offsetX",
                    "y" => "offsetY",
                    field => field,
                };
                self.errors.push(NativeRendererJsonValidationError {
                    path: format!("{path}.{field}"),
                    asset_name: value,
                    reason,
                });
            }
        }
        self.validate_character_position(&format!("{path}.position"), &character.position);
        self.validate_character_opacity(&format!("{path}.opacity"), character.opacity);
        self.validate_character_opacity(
            &format!("{path}.presenceOpacity"),
            character.presence_opacity,
        );
        self.validate_z_index(
            &format!("{path}.layer"),
            character.layer,
            "character layers",
        );
        if let Some(embed) = &character.embed {
            let embed_path = format!("{path}.embed");
            if let Some(embed_type) = &embed.embed_type {
                self.validate_ui_dispatch_identifier(
                    &format!("{embed_path}.type"),
                    embed_type,
                    "character embed surface types",
                );
            }
            if let Some(src) = &embed.src {
                self.validate_asset_reference(&format!("{embed_path}.src"), src);
            }
            for (field, value, max) in [
                ("width", embed.width, 1_000_000.0),
                ("height", embed.height, 1_000_000.0),
            ] {
                if let Some(v) = value {
                    if !v.is_finite() || v < 0.0 || v > max {
                        self.errors.push(NativeRendererJsonValidationError {
                            path: format!("{embed_path}.{field}"),
                            asset_name: v.to_string(),
                            reason: "character embed dimensions must be finite non-negative logical pixels"
                                .into(),
                        });
                    }
                }
            }
            for (field, value) in [
                ("scale", embed.scale),
                ("scaleX", embed.scale_x),
                ("scaleY", embed.scale_y),
                ("offsetX", embed.offset_x),
                ("offsetY", embed.offset_y),
                ("anchorX", embed.anchor_x),
                ("anchorY", embed.anchor_y),
            ] {
                if let Some(v) = value {
                    if !v.is_finite() || v.abs() > 1_000_000.0 {
                        self.errors.push(NativeRendererJsonValidationError {
                            path: format!("{embed_path}.{field}"),
                            asset_name: v.to_string(),
                            reason: "character embed transforms must be finite bounded numbers"
                                .into(),
                        });
                    }
                }
            }
            self.validate_embed_props(&format!("{embed_path}.props"), &embed.props);
            self.validate_provenance(&format!("{embed_path}.provenance"), &embed.provenance);
        }
        self.validate_provenance(&format!("{path}.provenance"), &character.provenance);
    }

    fn validate_embed_layer(
        &mut self,
        layer: &EmbedLayerProjection,
        path: &str,
        layer_ids: &mut BTreeSet<String>,
    ) {
        self.validate_ui_dispatch_identifier(&format!("{path}.id"), &layer.id, "embed layer ids");
        self.validate_unique_identifier(
            &format!("{path}.id"),
            &layer.id,
            layer_ids,
            "embed layer ids",
        );
        if let Some(embed_type) = &layer.embed_type {
            self.validate_ui_dispatch_identifier(
                &format!("{path}.type"),
                embed_type,
                "embed layer types",
            );
        }
        if let Some(src) = &layer.src {
            self.validate_asset_reference(&format!("{path}.src"), src);
        }
        self.validate_character_opacity(&format!("{path}.opacity"), layer.opacity);
        self.validate_z_index(&format!("{path}.zIndex"), layer.z_index, "embed layer zIndex");
        if !layer.rotation.is_finite() || layer.rotation.abs() > 360_000.0 {
            self.errors.push(NativeRendererJsonValidationError {
                path: format!("{path}.rotation"),
                asset_name: layer.rotation.to_string(),
                reason: "embed layer rotation must be finite and bounded".into(),
            });
        }
        for (field, value) in [
            ("width", layer.width),
            ("height", layer.height),
        ] {
            if let Some(v) = value {
                if !v.is_finite() || v < 0.0 || v > 1_000_000.0 {
                    self.errors.push(NativeRendererJsonValidationError {
                        path: format!("{path}.{field}"),
                        asset_name: v.to_string(),
                        reason: "embed layer dimensions must be finite non-negative logical pixels".into(),
                    });
                }
            }
        }
        for (field, value) in [
            ("x", layer.x),
            ("y", layer.y),
            ("xPercent", layer.x_percent),
            ("yPercent", layer.y_percent),
            ("anchorX", layer.anchor_x),
            ("anchorY", layer.anchor_y),
            ("scale", layer.scale),
            ("scaleX", layer.scale_x),
            ("scaleY", layer.scale_y),
        ] {
            if let Some(v) = value {
                if !v.is_finite() || v.abs() > 1_000_000.0 {
                    self.errors.push(NativeRendererJsonValidationError {
                        path: format!("{path}.{field}"),
                        asset_name: v.to_string(),
                        reason: "embed layer transforms must be finite bounded numbers".into(),
                    });
                }
            }
        }
        self.validate_embed_props(&format!("{path}.props"), &layer.props);
        self.validate_provenance(&format!("{path}.provenance"), &layer.provenance);
    }

    fn validate_choices(&mut self, choices: &ChoiceSetProjection) {
        self.validate_provenance("view.choices.provenance", &choices.provenance);
        if let Some(chrome) = &choices.chrome {
            for (name, value, minimum) in [
                ("width", chrome.width, 1.0),
                ("fontSize", chrome.font_size, 1.0),
                ("lineHeight", chrome.line_height, 1.0),
                ("paddingX", chrome.padding_x, 0.0),
                ("paddingY", chrome.padding_y, 0.0),
                ("gap", chrome.gap, 0.0),
            ] {
                if !value.is_finite() || !(minimum..=4096.0).contains(&value) {
                    self.errors.push(NativeRendererJsonValidationError {
                        path: format!("view.choices.chrome.{name}"),
                        asset_name: value.to_string(),
                        reason: "chrome lengths must be finite, bounded logical pixels".into(),
                    });
                }
            }
            for (name, color) in [
                ("fillColor", &chrome.fill_color),
                ("textColor", &chrome.text_color),
                ("borderColor", &chrome.border_color),
            ] {
                self.validate_color_literal(&format!("view.choices.chrome.{name}"), color);
            }
        }

        let mut choice_ids = BTreeSet::new();
        for (index, choice) in choices.choices.iter().enumerate() {
            self.validate_choice(
                choice,
                &format!("view.choices.choices[{index}]"),
                &mut choice_ids,
            );
        }
    }

    fn validate_choice(
        &mut self,
        choice: &ChoiceProjection,
        path: &str,
        choice_ids: &mut BTreeSet<String>,
    ) {
        self.validate_ui_dispatch_identifier(&format!("{path}.id"), &choice.id, "choice ids");
        self.validate_unique_identifier(
            &format!("{path}.id"),
            &choice.id,
            choice_ids,
            "choice ids",
        );
        self.validate_text_payload(&format!("{path}.text"), &choice.text, "choice text");
        self.validate_provenance(&format!("{path}.provenance"), &choice.provenance);
    }

    fn validate_character_position(&mut self, path: &str, position: &CharacterPosition) {
        if let Some((field, value, reason)) =
            invalid_native_json_character_position_reason(position)
        {
            self.errors.push(NativeRendererJsonValidationError {
                path: format!("{path}.{field}"),
                asset_name: value,
                reason,
            });
        }
    }

    fn validate_character_opacity(&mut self, path: &str, value: f32) {
        if let Some(reason) = invalid_native_json_character_opacity_reason(value) {
            self.errors.push(NativeRendererJsonValidationError {
                path: path.to_string(),
                asset_name: value.to_string(),
                reason,
            });
        }
    }

    fn validate_audio_volume(&mut self, path: &str, value: f32) {
        if let Some(reason) = invalid_native_json_audio_volume_reason(value) {
            self.errors.push(NativeRendererJsonValidationError {
                path: path.to_string(),
                asset_name: value.to_string(),
                reason,
            });
        }
    }

    fn validate_audio_memory(&mut self, path: &str, memory: &AudioTrackMemoryEstimate) {
        if let Some((field, value, reason)) = invalid_native_json_audio_memory_reason(memory) {
            self.errors.push(NativeRendererJsonValidationError {
                path: format!("{path}.{field}"),
                asset_name: value,
                reason,
            });
        }
    }

    fn validate_audio_timing(
        &mut self,
        path: &str,
        track: &crate::projection::audio::AudioTrackProjection,
    ) {
        if let Some((field, value, reason)) = invalid_native_json_audio_timing_reason(track) {
            self.errors.push(NativeRendererJsonValidationError {
                path: format!("{path}.{field}"),
                asset_name: value,
                reason,
            });
        }
    }
}
