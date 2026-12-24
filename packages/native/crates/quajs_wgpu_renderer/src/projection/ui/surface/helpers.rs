use std::borrow::Cow;
use std::ops::Deref;

use quaui::motion::Frame;
use quaui::renderer::PaintNode;

use crate::projection::common::{is_safe_native_dispatch_identifier, PackageProvenance};
use crate::render_graph::{
    DrawCommand, LogicalRect, RendererIntent, UiControlDrawParam, UiControlOptionDrawParam,
    UiControlPartsDrawParam, UiNodeEventsDrawParam, UiTextFieldDrawParam, UiToggleDrawParam,
    UiToggleKind,
};

use super::super::types::{
    UiIntentProjection, UiOverlayProjection, UiSurfaceControlProjection, UiSurfaceNodeProjection,
    UiSurfaceNodeRect, UiSurfaceResolvedStyle,
};

/// One surface node as it is painted now, in stage units: its transition frame
/// or interaction state, magnified by its own `scale` and those around it.
/// Everything else is read from the authored node.
#[derive(Clone)]
pub(super) struct StageNode<'a> {
    node: &'a UiSurfaceNodeProjection,
    pub bounds: LogicalRect,
    pub style: Cow<'a, UiSurfaceResolvedStyle>,
    pub opacity: f32,
    pub magnification: [f64; 2],
    border_box: UiSurfaceNodeRect,
}

impl<'a> StageNode<'a> {
    pub fn new<C>(entry: &PaintNode<'a, C>, frame: Frame<'a>) -> Self {
        let scale = entry.magnification();
        let border_box = entry.bounds();
        Self {
            node: entry.node,
            bounds: logical_rect(border_box),
            style: if scale.is_identity() {
                frame.style
            } else {
                Cow::Owned(frame.style.magnified(scale).into_owned())
            },
            opacity: frame.opacity,
            magnification: [scale.x, scale.y],
            border_box,
        }
    }

    /// The resting style, before any scale.
    pub fn authored_style(&self) -> &UiSurfaceResolvedStyle {
        &self.node.style
    }

    pub fn padding_box(&self) -> LogicalRect {
        logical_rect(self.style.padding_box(self.border_box))
    }

    pub fn content_box(&self) -> LogicalRect {
        logical_rect(self.style.content_box(self.border_box))
    }
}

impl Deref for StageNode<'_> {
    type Target = UiSurfaceNodeProjection;

    fn deref(&self) -> &UiSurfaceNodeProjection {
        self.node
    }
}

pub(super) fn renderer_intent(
    overlay: &UiOverlayProjection,
    node: &UiSurfaceNodeProjection,
    intent: &UiIntentProjection,
) -> Option<RendererIntent> {
    if node.accessibility.as_ref().is_some_and(|a| a.disabled) {
        return None;
    }
    surface_renderer_intent(format!("{}:{}", overlay.element_id, node.id), intent)
}

/// `element_id` names the overlay and the node that send the intent.
pub(crate) fn surface_renderer_intent(
    element_id: String,
    intent: &UiIntentProjection,
) -> Option<RendererIntent> {
    if !is_projectable_native_ui_intent_event(&intent.event) {
        return None;
    }

    let action = match intent.action.as_deref() {
        Some(action) if is_safe_native_dispatch_identifier(action) => Some(action.to_string()),
        Some(_) => return None,
        None => None,
    };
    let choice_id = match intent.choice_id.as_deref() {
        Some(choice_id) if is_safe_native_dispatch_identifier(choice_id) => {
            Some(choice_id.to_string())
        }
        Some(_) => return None,
        None if intent.event == "choice/select" => return None,
        None => None,
    };
    let metadata = intent
        .metadata
        .iter()
        .filter(|(key, _)| is_safe_native_dispatch_identifier(key))
        .map(|(key, value)| (key.clone(), value.clone()))
        .collect();

    Some(RendererIntent {
        event: intent.event.clone(),
        choice_id,
        element_id: Some(element_id),
        action,
        metadata,
    })
}

pub(super) fn renderer_control(
    overlay: &UiOverlayProjection,
    node: &UiSurfaceNodeProjection,
) -> Option<UiControlDrawParam> {
    let control = node.control.as_ref()?;
    let options = control
        .options()
        .iter()
        .filter_map(|option| {
            renderer_intent(overlay, node, &option.intent).map(|intent| UiControlOptionDrawParam {
                label: option.label.clone(),
                intent,
            })
        })
        .collect::<Vec<_>>();
    if options.is_empty() || control.selected_index() >= options.len() {
        return None;
    }

    let command_id = |part: &str| format!("ui:{}:{}", overlay.element_id, part);
    let parts = match control {
        UiSurfaceControlProjection::Range { parts, .. } => UiControlPartsDrawParam::Range {
            progress_command_id: command_id(&parts.progress),
            thumb_command_id: command_id(&parts.thumb),
            thumb_halo_command_id: parts.thumb_halo.as_deref().map(command_id),
            value_command_id: command_id(&parts.value),
        },
        UiSurfaceControlProjection::Select { parts, .. } => UiControlPartsDrawParam::Select {
            chevron_command_id: command_id(&parts.chevron),
            value_command_id: command_id(&parts.value),
        },
        UiSurfaceControlProjection::Switch { parts, .. } => UiControlPartsDrawParam::Switch {
            track_command_id: command_id(&parts.track),
            thumb_command_id: command_id(&parts.thumb),
            value_command_id: command_id(&parts.value),
        },
        _ => return None,
    };

    Some(UiControlDrawParam {
        options,
        parts,
        selected_index: control.selected_index(),
    })
}

pub(super) fn renderer_text_field(
    overlay: &UiOverlayProjection,
    node: &UiSurfaceNodeProjection,
) -> Option<UiTextFieldDrawParam> {
    let UiSurfaceControlProjection::TextField {
        value,
        placeholder,
        max_length,
        multiline,
        change,
        submit,
    } = node.control.as_ref()?
    else {
        return None;
    };
    Some(UiTextFieldDrawParam {
        value: value.clone(),
        placeholder: placeholder.clone(),
        max_length: *max_length,
        multiline: *multiline,
        change: change
            .as_ref()
            .and_then(|intent| renderer_intent(overlay, node, intent)),
        submit: submit
            .as_ref()
            .and_then(|intent| renderer_intent(overlay, node, intent)),
    })
}

pub(super) fn renderer_toggle(
    overlay: &UiOverlayProjection,
    node: &UiSurfaceNodeProjection,
) -> Option<UiToggleDrawParam> {
    match node.control.as_ref()? {
        UiSurfaceControlProjection::Checkbox {
            checked,
            indeterminate,
            change,
        } => Some(UiToggleDrawParam {
            kind: UiToggleKind::Checkbox,
            checked: *checked,
            indeterminate: *indeterminate,
            change: change
                .as_ref()
                .and_then(|intent| renderer_intent(overlay, node, intent)),
        }),
        UiSurfaceControlProjection::Radio {
            checked, change, ..
        } => Some(UiToggleDrawParam {
            kind: UiToggleKind::Radio,
            checked: *checked,
            indeterminate: false,
            change: change
                .as_ref()
                .and_then(|intent| renderer_intent(overlay, node, intent)),
        }),
        _ => None,
    }
}

pub(super) fn renderer_node_events(
    overlay: &UiOverlayProjection,
    node: &UiSurfaceNodeProjection,
) -> Option<UiNodeEventsDrawParam> {
    if node.events.is_empty() {
        return None;
    }
    let events = &node.events;
    let mapped = UiNodeEventsDrawParam {
        key_down: events
            .key_down
            .as_ref()
            .and_then(|intent| renderer_intent(overlay, node, intent)),
        pointer_down: events
            .pointer_down
            .as_ref()
            .and_then(|intent| renderer_intent(overlay, node, intent)),
        pointer_up: events
            .pointer_up
            .as_ref()
            .and_then(|intent| renderer_intent(overlay, node, intent)),
        pointer_move: events
            .pointer_move
            .as_ref()
            .and_then(|intent| renderer_intent(overlay, node, intent)),
        pointer_enter: events
            .pointer_enter
            .as_ref()
            .and_then(|intent| renderer_intent(overlay, node, intent)),
        pointer_leave: events
            .pointer_leave
            .as_ref()
            .and_then(|intent| renderer_intent(overlay, node, intent)),
        scroll: events
            .scroll
            .as_ref()
            .and_then(|intent| renderer_intent(overlay, node, intent)),
    };
    if mapped.key_down.is_none()
        && mapped.pointer_down.is_none()
        && mapped.pointer_up.is_none()
        && mapped.pointer_move.is_none()
        && mapped.pointer_enter.is_none()
        && mapped.pointer_leave.is_none()
        && mapped.scroll.is_none()
    {
        return None;
    }
    Some(mapped)
}

fn is_projectable_native_ui_intent_event(event: &str) -> bool {
    matches!(event, "ui/intent" | "choice/select")
}

pub(super) fn logical_rect(rect: UiSurfaceNodeRect) -> LogicalRect {
    LogicalRect {
        x: rect.x,
        y: rect.y,
        width: rect.width,
        height: rect.height,
    }
}

pub(super) fn apply_provenance(
    mut command: DrawCommand,
    provenance: &PackageProvenance,
) -> DrawCommand {
    if let Some(package_id) = provenance.safe_content_package_id() {
        command = command.owned_by(package_id);
    }

    for package_id in provenance.safe_required_runtime_packages() {
        command = command.require_package(package_id);
    }

    command
}
