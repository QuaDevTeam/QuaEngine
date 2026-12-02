use serde_json::Value;

use crate::renderer::json_input::{
    NativeRendererJsonFrameError, NativeRendererJsonValidationError,
};

mod assets;
mod audio;
mod background;
mod choices;
mod dialogue;
mod fonts;
mod ui_surface;

pub(crate) fn validate_json_frame_required_fields(
    input: &Value,
) -> Result<(), NativeRendererJsonFrameError> {
    let mut errors = Vec::new();
    validate_top_level_required_fields(input, &mut errors);
    background::validate_background_required_fields(input, &mut errors);
    dialogue::validate_dialogue_required_fields(input, &mut errors);
    validate_character_required_fields(input, &mut errors);
    validate_embed_layers_required_fields(input, &mut errors);
    choices::validate_choices_required_fields(input, &mut errors);
    validate_ui_projection_required_fields(input, &mut errors);
    ui_surface::validate_ui_surface_required_fields(input, &mut errors);
    audio::validate_audio_track_required_fields(input, &mut errors);
    fonts::validate_fonts_required_fields(input, &mut errors);
    if let Some(error) = errors.into_iter().next() {
        return Err(NativeRendererJsonFrameError::Validation(error));
    }
    Ok(())
}

fn validate_top_level_required_fields(
    input: &Value,
    errors: &mut Vec<NativeRendererJsonValidationError>,
) {
    match input.get("view") {
        Some(value) if value.is_null() => {
            errors.push(NativeRendererJsonValidationError {
                path: "view".to_string(),
                asset_name: String::new(),
                reason: "must be explicitly provided for native renderer frame projection JSON"
                    .to_string(),
            });
        }
        Some(value) if !value.is_object() => {
            errors.push(NativeRendererJsonValidationError {
                path: "view".to_string(),
                asset_name: String::new(),
                reason: "must be an object for native renderer frame projection JSON".to_string(),
            });
        }
        Some(_) => {}
        None => {
            errors.push(NativeRendererJsonValidationError {
                path: "view".to_string(),
                asset_name: String::new(),
                reason: "must be explicitly provided for native renderer frame projection JSON"
                    .to_string(),
            });
        }
    }
}

fn validate_character_required_fields(
    input: &Value,
    errors: &mut Vec<NativeRendererJsonValidationError>,
) {
    let Some(characters_value) = input.get("view").and_then(|view| view.get("characters")) else {
        return;
    };
    let Some(characters) = characters_value.as_array() else {
        errors.push(NativeRendererJsonValidationError {
            path: "view.characters".to_string(),
            asset_name: String::new(),
            reason: "must be an array for native character projections in resolved projection JSON"
                .to_string(),
        });
        return;
    };

    for (character_index, character) in characters.iter().enumerate() {
        let Some(character_object) = character.as_object() else {
            errors.push(NativeRendererJsonValidationError {
                path: format!("view.characters[{character_index}]"),
                asset_name: String::new(),
                reason:
                    "must be an object for native character projections in resolved projection JSON"
                        .to_string(),
            });
            return;
        };
        let missing_visible = match character_object.get("visible") {
            Some(value) => value.is_null(),
            None => true,
        };
        if missing_visible {
            errors.push(NativeRendererJsonValidationError {
                path: format!("view.characters[{character_index}].visible"),
                asset_name: String::new(),
                reason:
                    "must be explicitly provided for native character projections in resolved projection JSON"
                        .to_string(),
            });
            return;
        }
        if let Some(embed_value) = character_object.get("embed").filter(|value| !value.is_null()) {
            let Some(embed_object) = embed_value.as_object() else {
                errors.push(NativeRendererJsonValidationError {
                    path: format!("view.characters[{character_index}].embed"),
                    asset_name: String::new(),
                    reason: "must be an object when provided for native character embed projections".to_string(),
                });
                return;
            };
            for field in ["type", "src"] {
                if let Some(val) = embed_object.get(field).filter(|value| !value.is_null()) {
                    if val.as_str().is_none_or(|s| s.is_empty()) {
                        errors.push(NativeRendererJsonValidationError {
                            path: format!("view.characters[{character_index}].embed.{field}"),
                            asset_name: String::new(),
                            reason: "must be a non-empty string when provided for native character embed projections".to_string(),
                        });
                        return;
                    }
                }
            }
            if let Some(props) = embed_object.get("props").filter(|value| !value.is_null()) {
                if !props.is_object() {
                    errors.push(NativeRendererJsonValidationError {
                        path: format!("view.characters[{character_index}].embed.props"),
                        asset_name: String::new(),
                        reason: "must be an object when provided for native character embed projections".to_string(),
                    });
                    return;
                }
            }
        }
    }
}

fn validate_embed_layers_required_fields(
    input: &Value,
    errors: &mut Vec<NativeRendererJsonValidationError>,
) {
    let Some(layers_value) = input
        .get("view")
        .and_then(|view| view.get("embedLayers"))
        .filter(|value| !value.is_null())
    else {
        return;
    };
    let Some(layers) = layers_value.as_array() else {
        errors.push(NativeRendererJsonValidationError {
            path: "view.embedLayers".to_string(),
            asset_name: String::new(),
            reason: "must be an array for native embed layer projections in resolved projection JSON".to_string(),
        });
        return;
    };
    for (index, layer) in layers.iter().enumerate() {
        let Some(layer_object) = layer.as_object() else {
            errors.push(NativeRendererJsonValidationError {
                path: format!("view.embedLayers[{index}]"),
                asset_name: String::new(),
                reason: "must be an object for native embed layer projections".to_string(),
            });
            return;
        };
        if layer_object
            .get("id")
            .and_then(Value::as_str)
            .is_none_or(|value| value.is_empty())
        {
            errors.push(NativeRendererJsonValidationError {
                path: format!("view.embedLayers[{index}].id"),
                asset_name: String::new(),
                reason:
                    "must be explicitly provided as a non-empty string for native embed layer projections"
                        .to_string(),
            });
            return;
        }
        for field in ["type", "src"] {
            if let Some(val) = layer_object.get(field).filter(|value| !value.is_null()) {
                if val.as_str().is_none_or(|value| value.is_empty()) {
                    errors.push(NativeRendererJsonValidationError {
                        path: format!("view.embedLayers[{index}].{field}"),
                        asset_name: String::new(),
                        reason:
                            "must be a non-empty string when provided for native embed layer projections"
                                .to_string(),
                    });
                    return;
                }
            }
        }
        if let Some(props) = layer_object.get("props").filter(|value| !value.is_null()) {
            if !props.is_object() {
                errors.push(NativeRendererJsonValidationError {
                    path: format!("view.embedLayers[{index}].props"),
                    asset_name: String::new(),
                    reason:
                        "must be an object when provided for native embed layer projections"
                            .to_string(),
                });
                return;
            }
        }
    }
}

fn validate_ui_projection_required_fields(
    input: &Value,
    errors: &mut Vec<NativeRendererJsonValidationError>,
) {
    let Some(ui) = input.get("view").and_then(|view| view.get("ui")) else {
        return;
    };
    let Some(ui_object) = ui.as_object() else {
        errors.push(NativeRendererJsonValidationError {
            path: "view.ui".to_string(),
            asset_name: String::new(),
            reason: "must be an object for native UI projections in resolved projection JSON"
                .to_string(),
        });
        return;
    };

    let missing_visible = match ui_object.get("visible") {
        Some(value) => value.is_null(),
        None => true,
    };
    if missing_visible {
        errors.push(NativeRendererJsonValidationError {
            path: "view.ui.visible".to_string(),
            asset_name: String::new(),
            reason:
                "must be explicitly provided for native UI projections in resolved projection JSON"
                    .to_string(),
        });
    }
}
