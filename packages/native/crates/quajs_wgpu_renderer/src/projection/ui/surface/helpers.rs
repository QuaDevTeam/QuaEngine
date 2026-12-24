use std::borrow::Cow;
use std::ops::Deref;

use quaui::motion::Frame;
use quaui::renderer::PaintNode;

use crate::projection::common::{is_safe_native_dispatch_identifier, PackageProvenance};
use crate::render_graph::{
    DrawCommand, LogicalRect, RendererIntent, UiControlDrawParam, UiControlPartsDrawParam,
    UiNodeEventsDrawParam,
};

use super::super::types::{
    UiIntentProjection, UiOverlayProjection, UiSurfaceControlOptionProjection,
    UiSurfaceControlProjection, UiSurfaceNodeProjection, UiSurfaceNodeRect, UiSurfaceResolvedStyle,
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

/// The control of a node, ready to take input. A disabled slider, select or
/// switch is only a picture of itself.
pub(super) fn renderer_control(
    overlay: &UiOverlayProjection,
    node: &UiSurfaceNodeProjection,
) -> Option<UiControlDrawParam> {
    let mut control = node.control.clone()?;
    let safe = |intent: &UiIntentProjection| {
        renderer_intent(overlay, node, intent).map(|intent| UiIntentProjection {
            event: intent.event,
            action: intent.action,
            choice_id: intent.choice_id,
            metadata: intent.metadata.into_iter().collect(),
        })
    };
    let keep_safe = |intent: &mut Option<UiIntentProjection>| {
        *intent = intent.as_ref().and_then(safe);
    };
    let keep_safe_options = |options: &mut Vec<UiSurfaceControlOptionProjection>| {
        options.retain_mut(|option| match safe(&option.intent) {
            Some(intent) => {
                option.intent = intent;
                true
            }
            None => false,
        });
    };
    let command_id = |part: &str| format!("ui:{}:{}", overlay.element_id, part);
    let mut has_scale = false;
    let parts = match &mut control {
        UiSurfaceControlProjection::Range {
            options,
            parts,
            scale,
            change,
            commit,
            ..
        } => {
            has_scale = scale.is_some();
            keep_safe_options(options);
            keep_safe(change);
            keep_safe(commit);
            Some(UiControlPartsDrawParam::Range {
                progress_command_id: command_id(&parts.progress),
                thumb_command_id: command_id(&parts.thumb),
                thumb_halo_command_id: parts.thumb_halo.as_deref().map(command_id),
                value_command_id: command_id(&parts.value),
            })
        }
        UiSurfaceControlProjection::Select { options, parts, .. } => {
            keep_safe_options(options);
            Some(UiControlPartsDrawParam::Select {
                chevron_command_id: command_id(&parts.chevron),
                value_command_id: command_id(&parts.value),
            })
        }
        UiSurfaceControlProjection::Switch { options, parts, .. } => {
            keep_safe_options(options);
            Some(UiControlPartsDrawParam::Switch {
                track_command_id: command_id(&parts.track),
                thumb_command_id: command_id(&parts.thumb),
                value_command_id: command_id(&parts.value),
            })
        }
        UiSurfaceControlProjection::TextField { change, submit, .. } => {
            keep_safe(change);
            keep_safe(submit);
            None
        }
        UiSurfaceControlProjection::Checkbox { change, .. }
        | UiSurfaceControlProjection::Radio { change, .. } => {
            keep_safe(change);
            None
        }
        UiSurfaceControlProjection::Progress { .. } => return None,
    };
    if parts.is_some() {
        let disabled = node.accessibility.as_ref().is_some_and(|a| a.disabled);
        if disabled || !has_scale && control.selected_index() >= control.options().len() {
            return None;
        }
    }
    Some(UiControlDrawParam {
        control,
        element_id: format!("{}:{}", overlay.element_id, node.id),
        parts,
    })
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
