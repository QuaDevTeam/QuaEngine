mod audio_numbers;
mod background;
mod background_numbers;
mod background_origin;
mod character_numbers;
mod dialogue;
mod layout;
mod required_fields;
mod rich_text_numbers;
mod safe_strings;
mod text_payload;
mod ui;
mod ui_geometry;
mod ui_intent;
mod ui_style_numbers;
mod unsupported_fields;
mod view;
mod z_order;

pub(super) use required_fields::validate_json_frame_required_fields;
pub(crate) use ui_intent::is_valid_native_ui_intent_metadata_payload;
pub(super) use unsupported_fields::validate_json_frame_unsupported_fields;

use std::collections::BTreeSet;

use crate::projection::common::{FontFamilyProjection, PackageProvenance};
use crate::projection::dialogue::RichTextStyle;
use crate::projection::ui::UiSurfaceResolvedStyle;
use crate::projection::view::ViewProjection;
use crate::renderer::json_input::{
    NativeRendererJsonFrameError, NativeRendererJsonValidationError,
};
use crate::stage_layout::{StageContainerInput, ViewLayoutInput};
use layout::{invalid_native_json_container_reason, invalid_native_json_layout_reason};
use rich_text_numbers::invalid_native_json_rich_text_style_number_reason;
use safe_strings::{
    invalid_native_json_asset_reference_reason, invalid_native_json_asset_type_reason,
    invalid_native_json_color_literal_reason, invalid_native_json_font_family_reason,
    invalid_native_json_package_id_reason, invalid_native_json_ui_dispatch_identifier_reason,
};
use text_payload::invalid_native_json_text_payload_reason;
use ui_geometry::{invalid_native_json_scroll_offset_reason, invalid_native_json_ui_rect_reason};
use ui_style_numbers::{
    invalid_native_json_ui_node_opacity_reason, invalid_native_json_ui_style_number_reason,
};
use z_order::{invalid_native_json_stack_priority_reason, invalid_native_json_z_index_reason};

pub(super) fn validate_json_frame_input(
    layout: Option<&ViewLayoutInput>,
    container: Option<&StageContainerInput>,
    view: &ViewProjection,
) -> Result<(), NativeRendererJsonFrameError> {
    let mut validator = JsonProjectionValidator::default();
    validator.validate_layout(layout);
    validator.validate_container(container);
    validator.validate_view(view);
    if let Some(error) = validator.errors.into_iter().next() {
        return Err(NativeRendererJsonFrameError::Validation(error));
    }
    Ok(())
}

#[derive(Default)]
struct JsonProjectionValidator {
    errors: Vec<NativeRendererJsonValidationError>,
}

impl JsonProjectionValidator {
    fn validate_layout(&mut self, layout: Option<&ViewLayoutInput>) {
        if let Some((field, value, reason)) = invalid_native_json_layout_reason(layout) {
            self.errors.push(NativeRendererJsonValidationError {
                path: format!("layout.{field}"),
                asset_name: value,
                reason,
            });
        }
    }

    fn validate_container(&mut self, container: Option<&StageContainerInput>) {
        if let Some((field, value, reason)) = invalid_native_json_container_reason(container) {
            self.errors.push(NativeRendererJsonValidationError {
                path: format!("container.{field}"),
                asset_name: value,
                reason,
            });
        }
    }

    fn validate_text_payload(&mut self, path: &str, text: &str, noun: &str) {
        if let Some((value, reason)) = invalid_native_json_text_payload_reason(text, noun) {
            self.errors.push(NativeRendererJsonValidationError {
                path: path.to_string(),
                asset_name: value,
                reason,
            });
        }
    }

    fn validate_asset_type(&mut self, path: &str, asset_type: &str) {
        if let Some(reason) = invalid_native_json_asset_type_reason(asset_type) {
            self.errors.push(NativeRendererJsonValidationError {
                path: path.to_string(),
                asset_name: asset_type.to_string(),
                reason,
            });
        }
    }

    fn validate_asset_reference(&mut self, path: &str, asset_name: &str) {
        if let Some(reason) = invalid_native_json_asset_reference_reason(asset_name) {
            self.errors.push(NativeRendererJsonValidationError {
                path: path.to_string(),
                asset_name: asset_name.to_string(),
                reason,
            });
        }
    }

    fn validate_font_family(&mut self, path: &str, font_family: &FontFamilyProjection) {
        for (index, family) in font_family.families.iter().enumerate() {
            if let Some(reason) = invalid_native_json_font_family_reason(family) {
                self.errors.push(NativeRendererJsonValidationError {
                    path: format!("{path}[{index}]"),
                    asset_name: family.to_string(),
                    reason,
                });
            }
        }
    }

    fn validate_color_literal(&mut self, path: &str, color: &str) {
        if let Some(reason) = invalid_native_json_color_literal_reason(color) {
            self.errors.push(NativeRendererJsonValidationError {
                path: path.to_string(),
                asset_name: color.to_string(),
                reason,
            });
        }
    }

    fn validate_ui_rect(&mut self, path: &str, rect: &crate::projection::ui::UiSurfaceNodeRect) {
        if let Some((field, value, reason)) = invalid_native_json_ui_rect_reason(rect) {
            self.errors.push(NativeRendererJsonValidationError {
                path: format!("{path}.{field}"),
                asset_name: value,
                reason,
            });
        }
    }

    fn validate_scroll_offset(&mut self, path: &str, value: f64) {
        if let Some(reason) = invalid_native_json_scroll_offset_reason(value) {
            self.errors.push(NativeRendererJsonValidationError {
                path: path.to_string(),
                asset_name: value.to_string(),
                reason,
            });
        }
    }

    fn validate_ui_node_opacity(&mut self, path: &str, value: f32) {
        if let Some(reason) = invalid_native_json_ui_node_opacity_reason(value) {
            self.errors.push(NativeRendererJsonValidationError {
                path: path.to_string(),
                asset_name: value.to_string(),
                reason,
            });
        }
    }

    fn validate_ui_style_numbers(&mut self, path: &str, style: &UiSurfaceResolvedStyle) {
        if let Some((field, value, reason)) = invalid_native_json_ui_style_number_reason(style) {
            self.errors.push(NativeRendererJsonValidationError {
                path: format!("{path}.{field}"),
                asset_name: value,
                reason,
            });
        }
    }

    fn validate_rich_text_style_numbers(&mut self, path: &str, style: &RichTextStyle) {
        if let Some((field, value, reason)) =
            invalid_native_json_rich_text_style_number_reason(style)
        {
            self.errors.push(NativeRendererJsonValidationError {
                path: format!("{path}.{field}"),
                asset_name: value,
                reason,
            });
        }
    }

    fn validate_provenance(&mut self, path: &str, provenance: &PackageProvenance) {
        if let Some(package_id) = &provenance.content_package_id {
            self.validate_package_id(&format!("{path}.contentPackageId"), package_id);
        }
        for (index, package_id) in provenance.required_runtime_packages.iter().enumerate() {
            self.validate_package_id(
                &format!("{path}.requiredRuntimePackages[{index}]"),
                package_id,
            );
        }
    }

    fn validate_package_id(&mut self, path: &str, package_id: &str) {
        if let Some(reason) = invalid_native_json_package_id_reason(package_id) {
            self.errors.push(NativeRendererJsonValidationError {
                path: path.to_string(),
                asset_name: package_id.to_string(),
                reason,
            });
        }
    }

    fn validate_ui_dispatch_identifier(&mut self, path: &str, value: &str, noun: &str) {
        if let Some(reason) = invalid_native_json_ui_dispatch_identifier_reason(value, noun) {
            self.errors.push(NativeRendererJsonValidationError {
                path: path.to_string(),
                asset_name: value.to_string(),
                reason,
            });
        }
    }

    fn validate_unique_identifier(
        &mut self,
        path: &str,
        value: &str,
        seen: &mut BTreeSet<String>,
        noun: &str,
    ) {
        if !seen.insert(value.to_string()) {
            self.errors.push(NativeRendererJsonValidationError {
                path: path.to_string(),
                asset_name: value.to_string(),
                reason: format!("{noun} must be unique within their native UI scope"),
            });
        }
    }

    fn validate_z_index(&mut self, path: &str, value: i32, noun: &str) {
        if let Some(reason) = invalid_native_json_z_index_reason(value, noun) {
            self.errors.push(NativeRendererJsonValidationError {
                path: path.to_string(),
                asset_name: value.to_string(),
                reason,
            });
        }
    }

    fn validate_stack_priority(&mut self, path: &str, value: i32, noun: &str) {
        if let Some(reason) = invalid_native_json_stack_priority_reason(value, noun) {
            self.errors.push(NativeRendererJsonValidationError {
                path: path.to_string(),
                asset_name: value.to_string(),
                reason,
            });
        }
    }

    fn validate_embed_props(
        &mut self,
        path: &str,
        props: &std::collections::BTreeMap<String, serde_json::Value>,
    ) {
        const MAX_DEPTH: usize = 8;
        const MAX_STRING_BYTES: usize = 16 * 1024;
        const MAX_ARRAY_ITEMS: usize = 512;
        const MAX_OBJECT_FIELDS: usize = 128;
        const MAX_TOTAL_BYTES: usize = 64 * 1024;

        fn check_value(
            value: &serde_json::Value,
            path: &str,
            depth: usize,
            total_bytes: &mut usize,
        ) -> Option<(String, String, String)> {
            if depth > MAX_DEPTH {
                return Some((
                    path.to_string(),
                    depth.to_string(),
                    "embed props nesting must stay within native renderer payload limits"
                        .to_string(),
                ));
            }
            match value {
                serde_json::Value::Null => {
                    *total_bytes = total_bytes.saturating_add(4);
                }
                serde_json::Value::Bool(v) => {
                    *total_bytes = total_bytes.saturating_add(if *v { 4 } else { 5 });
                }
                serde_json::Value::Number(v) => {
                    if let Some(f) = v.as_f64() {
                        if !f.is_finite() {
                            return Some((
                                path.to_string(),
                                v.to_string(),
                                "embed props numbers must be finite".to_string(),
                            ));
                        }
                    }
                    *total_bytes = total_bytes.saturating_add(v.to_string().len());
                }
                serde_json::Value::String(s) => {
                    if s.len() > MAX_STRING_BYTES {
                        return Some((
                            path.to_string(),
                            s.len().to_string(),
                            "embed props strings must stay within native renderer payload limits"
                                .to_string(),
                        ));
                    }
                    *total_bytes = total_bytes.saturating_add(s.len() + 2);
                }
                serde_json::Value::Array(items) => {
                    if items.len() > MAX_ARRAY_ITEMS {
                        return Some((
                            path.to_string(),
                            items.len().to_string(),
                            "embed props arrays must stay within native renderer payload limits"
                                .to_string(),
                        ));
                    }
                    *total_bytes = total_bytes.saturating_add(2);
                    for (index, item) in items.iter().enumerate() {
                        if let Some(error) =
                            check_value(item, &format!("{path}[{index}]"), depth + 1, total_bytes)
                        {
                            return Some(error);
                        }
                    }
                }
                serde_json::Value::Object(entries) => {
                    if entries.len() > MAX_OBJECT_FIELDS {
                        return Some((
                            path.to_string(),
                            entries.len().to_string(),
                            "embed props objects must stay within native renderer payload limits"
                                .to_string(),
                        ));
                    }
                    *total_bytes = total_bytes.saturating_add(2);
                    for (key, val) in entries {
                        if key.is_empty()
                            || key.len() > 256
                            || key.chars().any(char::is_control)
                        {
                            return Some((
                                format!("{path}.{key}"),
                                key.to_string(),
                                "embed props keys must be non-empty safe identifiers".to_string(),
                            ));
                        }
                        *total_bytes = total_bytes.saturating_add(key.len() + 4);
                        if let Some(error) =
                            check_value(val, &format!("{path}.{key}"), depth + 1, total_bytes)
                        {
                            return Some(error);
                        }
                    }
                }
            }
            if *total_bytes > MAX_TOTAL_BYTES {
                return Some((
                    path.to_string(),
                    total_bytes.to_string(),
                    "embed props must stay within native renderer payload limits".to_string(),
                ));
            }
            None
        }

        if props.len() > MAX_OBJECT_FIELDS {
            self.errors.push(NativeRendererJsonValidationError {
                path: path.to_string(),
                asset_name: props.len().to_string(),
                reason: "embed props objects must stay within native renderer payload limits"
                    .to_string(),
            });
            return;
        }
        let mut total_bytes = 2usize;
        for (key, value) in props {
            if key.is_empty() || key.len() > 256 || key.chars().any(char::is_control) {
                self.errors.push(NativeRendererJsonValidationError {
                    path: format!("{path}.{key}"),
                    asset_name: key.to_string(),
                    reason: "embed props keys must be non-empty safe identifiers".to_string(),
                });
                return;
            }
            total_bytes = total_bytes.saturating_add(key.len() + 4);
            if let Some((err_path, asset_name, reason)) =
                check_value(value, &format!("{path}.{key}"), 1, &mut total_bytes)
            {
                self.errors.push(NativeRendererJsonValidationError {
                    path: err_path,
                    asset_name,
                    reason,
                });
                return;
            }
        }
    }
}
