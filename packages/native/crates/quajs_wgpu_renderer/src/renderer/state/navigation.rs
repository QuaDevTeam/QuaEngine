use super::NativeRendererState;
use crate::input::{renderer_intent_from_command, RendererIntentHit};
use crate::projection::ui::UiSurfaceControlProjection as Control;
use crate::render_graph::{DrawCommand, DrawCommandParams, RenderGraph, RendererIntent};

#[derive(Clone, Copy, Debug)]
pub enum FocusAction {
    Previous,
    Next,
    Left,
    Right,
    Activate,
}

pub enum FocusResult {
    Unhandled,
    Focused,
    Intent(RendererIntentHit),
}

// Use the clipped, transformed graph that was actually presented. A covered
// button must never be reachable through a controller behind the pointer target.
fn focus_center(graph: &RenderGraph, command: &DrawCommand) -> Option<(f64, f64)> {
    if !command.interactive {
        return None;
    }
    let bounds = command.bounds;
    if bounds.width >= graph.layout.logical_width && bounds.height >= graph.layout.logical_height {
        return None;
    }
    let [x, y] = bounds.center();
    let [x, y] = command.stage_point(x, y);
    if !(0.0..graph.layout.logical_width).contains(&x)
        || !(0.0..graph.layout.logical_height).contains(&y)
    {
        return None;
    }
    graph
        .hit_test(x, y)
        .filter(|hit| hit.id == command.id)
        .map(|_| (x, y))
}

impl NativeRendererState {
    pub fn navigate_focus(&mut self, action: FocusAction) -> FocusResult {
        let result = self.move_focus(action);
        self.refresh_interaction();
        result
    }

    fn move_focus(&mut self, action: FocusAction) -> FocusResult {
        let Some(frame) = self.frame.as_ref() else {
            return FocusResult::Unhandled;
        };
        let graph = &frame.graph;
        let controls = &mut self.pointer_interaction.controls;
        if controls.open_select().is_some() {
            let key = match action {
                FocusAction::Previous | FocusAction::Left => "ArrowUp",
                FocusAction::Next | FocusAction::Right => "ArrowDown",
                FocusAction::Activate => "Enter",
            };
            let chosen = controls.select_key(graph, key).flatten();
            return chosen.map_or(FocusResult::Focused, FocusResult::Intent);
        }
        let surface = graph
            .commands()
            .iter()
            .rev()
            .find_map(|cmd| match &cmd.params {
                DrawCommandParams::UiSurface(surface)
                    if surface.surface_key.is_some() || surface.interactive =>
                {
                    Some((cmd, surface))
                }
                _ => None,
            });
        // An open dialog comes before a surface stacked over it, such as a notice.
        let dialog = self.pointer_interaction.focus.is_modal();
        let modal = dialog || surface.is_some_and(|(_, s)| s.interactive || graph.hide_hud_chrome);
        let focusable = self.pointer_interaction.focus.focusable();
        let mut targets = graph
            .commands()
            .iter()
            .filter(|command| focusable.contains(command.target_id()))
            .filter_map(|command| {
                let intent = renderer_intent_from_command(command);
                if intent.is_none() && command.control.is_none() {
                    return None;
                }
                let (x, y) = focus_center(graph, command)?;
                Some((command, x, y, intent))
            })
            .collect::<Vec<_>>();
        let is_choice = |intent: &Option<RendererIntent>| {
            intent.as_ref().is_some_and(|i| i.event == "choice/select")
        };
        if !dialog {
            if let Some((root, _)) = surface {
                let node_prefix = format!("{}:", root.id);
                targets.retain(|(cmd, _, _, intent)| {
                    cmd.id.starts_with(&node_prefix) || (!modal && is_choice(intent))
                });
            }
            // Narrative choices have the same initial navigation priority as on Web.
            if targets.iter().any(|(_, _, _, intent)| is_choice(intent)) {
                targets.retain(|(_, _, _, intent)| is_choice(intent));
            }
        }
        targets.sort_by(|a, b| a.2.total_cmp(&b.2).then(a.1.total_cmp(&b.1)));
        let mut seen = std::collections::HashSet::new();
        targets.retain(|(cmd, _, _, _)| seen.insert(cmd.target_id()));
        let len = targets.len();
        if len == 0 {
            return if modal {
                FocusResult::Focused
            } else {
                FocusResult::Unhandled
            };
        }
        let focused = self
            .pointer_interaction
            .focused_command_id()
            .and_then(|id| {
                targets
                    .iter()
                    .position(|(cmd, _, _, _)| cmd.target_id() == id)
            });
        if let Some((command, _, _, _)) = focused.map(|index| &targets[index]) {
            if let Some(control) = command.control.as_ref() {
                let backwards = matches!(action, FocusAction::Left);
                if (backwards || matches!(action, FocusAction::Right))
                    && self
                        .pointer_interaction
                        .controls
                        .step(&command.id, control, backwards)
                {
                    return FocusResult::Focused;
                }
            }
        }
        let index = match action {
            FocusAction::Activate => match focused {
                Some(index) => index,
                None if modal || is_choice(&targets[0].3) => 0,
                None => return FocusResult::Unhandled,
            },
            FocusAction::Previous | FocusAction::Left => {
                focused.map_or(len - 1, |i| (i + len - 1) % len)
            }
            FocusAction::Next | FocusAction::Right => focused.map_or(0, |i| (i + 1) % len),
        };
        let (command, _, _, intent) = &targets[index];
        self.pointer_interaction.navigate_to(command.target_id());
        if matches!(action, FocusAction::Activate) {
            // Activating a text field only focuses it, to type into.
            let intent = match command.control.as_ref() {
                Some(control) => {
                    let controls = &mut self.pointer_interaction.controls;
                    if let Control::Select { .. } = control.control {
                        controls.toggle_select(graph, &command.id, control);
                    }
                    controls.toggle(&command.id, control)
                }
                None => intent.clone().map(|intent| RendererIntentHit {
                    command_id: command.target_id().to_owned(),
                    intent,
                }),
            };
            intent.map_or(FocusResult::Focused, FocusResult::Intent)
        } else {
            FocusResult::Focused
        }
    }
}
