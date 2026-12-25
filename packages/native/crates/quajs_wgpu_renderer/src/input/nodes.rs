//! What the pointer does to the nodes of the UI.
use std::collections::{BTreeMap, HashMap};

use quaui::focus::NodeIntent;
use quaui::pointer::{Pointer, PointerHost, PointerInput, WheelInput, WheelOutcome};
use quaui::query::ScrollMetrics;
use quaui::{UiSurfaceCursor, UiSurfaceEvent as Event, UiSurfaceEventsProjection};

use super::focus::renderer_hit;
use super::{KeyModifiers, RendererIntentHit};
use crate::projection::ui::builder::stacked_overlays;
use crate::projection::ui::layout::ui_overlay_surface;
use crate::projection::ui::{
    UiProjection, UiSurfaceControlProjection as Control, UiSurfaceNodeProjection,
};
use crate::render_graph::{DrawCommand, RenderGraph};

/// Milliseconds and a place on the stage.
#[derive(Clone, Copy, Debug)]
pub(crate) struct NodePointerInput {
    pub pointer_id: u64,
    pub x: f64,
    pub y: f64,
    /// Numbered as in a DOM `PointerEvent`.
    pub button: u16,
    pub touch: bool,
    pub time: f64,
}

#[derive(Clone, Debug, Default)]
struct Entry {
    parent: Option<String>,
    events: UiSurfaceEventsProjection,
    disabled: bool,
    /// A click activates it.
    clickable: bool,
    /// It has looks for `:hover` or `:active`.
    styled: bool,
    /// It listens to the pointer or can be dragged.
    listens: bool,
    scroll: Option<ScrollMetrics>,
}

/// The nodes of all overlays and QuaUI's pointer session for them. Their ids
/// are those of the draw commands.
#[derive(Clone, Debug, Default)]
pub(crate) struct NativeNodePointer {
    session: Pointer,
    entries: HashMap<String, Entry>,
    /// The innermost node under each pointer.
    pointed: BTreeMap<u64, String>,
    /// The pointer whose primary button is down.
    contact: Option<u64>,
    /// What cancelled drags and long presses send, in order.
    pending: Vec<RendererIntentHit>,
}

/// The nodes as they are drawn, so that whatever is painted over them, such as
/// a story choice, also covers them for the pointer.
struct Painted<'a> {
    graph: &'a RenderGraph,
    entries: &'a HashMap<String, Entry>,
}

impl PointerHost for Painted<'_> {
    fn hit(&self, x: f64, y: f64, skip: &dyn Fn(&str) -> bool) -> Option<String> {
        let command = self.graph.commands().iter().rev().find(|command| {
            command.interactive && command.is_at(x, y) && !skip(command.target_id())
        })?;
        Some(command.target_id().to_owned())
    }

    fn local(&self, id: &str, x: f64, y: f64) -> Option<(f64, f64)> {
        // Handlers receive the node's own pixels, before any `rotate` or `scale`.
        let command = target_command(self.graph, id)?;
        let [scale_x, scale_y] = command.magnification;
        let [x, y] = command.local_point(x, y)?;
        Some((
            (x - command.bounds.x) / scale_x,
            (y - command.bounds.y) / scale_y,
        ))
    }

    fn can_scroll(&self, id: &str, delta_x: f64, delta_y: f64) -> bool {
        let room =
            |delta: f64, at: f64, max: f64| (delta < 0.0 && at > 0.0) || (delta > 0.0 && at < max);
        let metrics = self.entries.get(id).and_then(|entry| entry.scroll);
        metrics.is_some_and(|m| {
            room(delta_x, m.scroll_x, m.max_scroll_x) || room(delta_y, m.scroll_y, m.max_scroll_y)
        })
    }
}

/// The command that takes the input of a node.
fn target_command<'a>(graph: &'a RenderGraph, id: &str) -> Option<&'a DrawCommand> {
    let mut commands = graph.commands().iter();
    commands.find(|command| command.interactive && command.target_id() == id)
}

impl NativeNodePointer {
    pub fn commit(&mut self, ui: Option<&UiProjection>) {
        let overlays: Vec<_> = ui
            .filter(|ui| ui.visible)
            .map(stacked_overlays)
            .unwrap_or_default()
            .into_iter()
            .filter_map(|overlay| {
                let root = ui_overlay_surface(overlay)?.root.as_ref()?;
                Some((format!("ui:{}:", overlay.element_id), root))
            })
            .collect();
        self.entries.clear();
        for (prefix, root) in &overlays {
            self.add(prefix, root, None);
        }
        let entries = &self.entries;
        self.pointed.retain(|_, id| entries.contains_key(id));
        let roots = overlays.iter().map(|(prefix, root)| (prefix, *root));
        self.session.commit_all(roots);
    }

    fn add(&mut self, prefix: &str, node: &UiSurfaceNodeProjection, parent: Option<&str>) {
        let id = format!("{prefix}{}", node.id);
        let controls = |control: &Control| !matches!(control, Control::Progress { .. });
        let disabled = node.accessibility.as_ref().is_some_and(|a| a.disabled);
        for run in &node.runs {
            if let (Some(run_id), Some(_)) = (&run.id, &run.intent) {
                let entry = Entry {
                    parent: Some(id.clone()),
                    disabled: run.accessibility.as_ref().is_some_and(|a| a.disabled),
                    clickable: true,
                    styled: !run.state_styles.is_empty(),
                    ..Entry::default()
                };
                self.entries.insert(format!("{prefix}{run_id}"), entry);
            }
        }
        for child in &node.children {
            self.add(prefix, child, Some(&id));
        }
        let entry = Entry {
            parent: parent.map(str::to_owned),
            events: node.events.clone(),
            disabled,
            clickable: node.intent.is_some() || node.control.as_ref().is_some_and(controls),
            styled: !node.state_styles.is_empty(),
            listens: node.events.wants_pointer() || node.drag.is_some(),
            scroll: ScrollMetrics::of(node),
        };
        self.entries.insert(id, entry);
    }

    /// A node and everything around it, from the inside out.
    fn around<'a>(&'a self, id: Option<&'a str>) -> impl Iterator<Item = (&'a str, &'a Entry)> {
        let entry = |id: &'a str| Some((id, self.entries.get(id)?));
        std::iter::successors(id.and_then(entry), move |(_, node)| {
            entry(node.parent.as_deref()?)
        })
    }

    /// The command that a click on a node activates: its own or that of the
    /// innermost node around it. Commands of no node stand for themselves.
    pub fn click_target<'a>(&self, graph: &'a RenderGraph, id: &str) -> Option<&'a DrawCommand> {
        if !self.entries.contains_key(id) {
            return target_command(graph, id);
        }
        let (id, entry) = self.around(Some(id)).find(|(_, entry)| entry.clickable)?;
        target_command(graph, id).filter(|_| !entry.disabled)
    }

    /// The node that looks hovered or pressed when the pointer is on a node.
    pub fn look_target<'a>(&'a self, id: &'a str) -> Option<&'a str> {
        if !self.entries.contains_key(id) {
            return Some(id);
        }
        let mut around = self.around(Some(id));
        around
            .find(|(_, entry)| entry.clickable || entry.styled)
            .map(|(id, _)| id)
    }

    /// Whether a node is `outer` or inside of it.
    pub fn is_within(&self, id: &str, outer: &str) -> bool {
        self.around(Some(id)).any(|(id, _)| id == outer)
    }

    /// Whether a press on a node is for the UI and not for the story.
    pub fn takes_press(&self, id: &str) -> bool {
        self.around(Some(id))
            .any(|(_, entry)| entry.clickable || entry.listens)
    }

    /// Move a pointer to a node. Returns what the nodes it left and entered send.
    pub fn point_at(
        &mut self,
        graph: &RenderGraph,
        id: Option<&str>,
        input: NodePointerInput,
    ) -> Vec<RendererIntentHit> {
        let id = id.filter(|id| self.entries.contains_key(*id));
        let last = match id {
            Some(id) => self.pointed.insert(input.pointer_id, id.to_owned()),
            None => self.pointed.remove(&input.pointer_id),
        };
        if last.as_deref() == id {
            return Vec::new();
        }
        let chain = |id| self.around(id).map(|(id, _)| id).collect::<Vec<_>>();
        let (before, after) = (chain(last.as_deref()), chain(id));
        let left = before.iter().filter(|id| !after.contains(id));
        let entered = after.iter().rev().filter(|id| !before.contains(id));
        left.map(|id| (*id, Event::PointerLeave))
            .chain(entered.map(|id| (*id, Event::PointerEnter)))
            .filter_map(|(id, event)| self.plain(graph, id, event, input))
            .collect()
    }

    /// What the innermost enabled node with a binding sends for an event.
    pub fn innermost(
        &self,
        graph: &RenderGraph,
        id: &str,
        event: Event,
        input: NodePointerInput,
    ) -> Option<RendererIntentHit> {
        let (id, _) = self
            .around(Some(id))
            .find(|(_, entry)| !entry.disabled && entry.events.get(event).is_some())?;
        self.plain(graph, id, event, input)
    }

    fn plain(
        &self,
        graph: &RenderGraph,
        id: &str,
        event: Event,
        input: NodePointerInput,
    ) -> Option<RendererIntentHit> {
        let entry = self.entries.get(id).filter(|entry| !entry.disabled)?;
        let intent = entry.events.get(event)?.clone();
        let (x, y) = self
            .painted(graph)
            .local(id, input.x, input.y)
            .unwrap_or_default();
        renderer_hit(NodeIntent {
            id: id.to_owned(),
            intent: intent
                .with_pointer(x, y, input.button)
                .with_stage_point(input.x, input.y),
        })
    }

    fn painted<'a>(&'a self, graph: &'a RenderGraph) -> Painted<'a> {
        Painted {
            graph,
            entries: &self.entries,
        }
    }

    pub fn press(
        &mut self,
        graph: &RenderGraph,
        input: NodePointerInput,
    ) -> Vec<RendererIntentHit> {
        if input.button == 0 {
            self.contact = Some(input.pointer_id);
        }
        self.run(graph, |session, host| {
            session.press(host, session_input(input))
        })
    }

    pub fn move_to(
        &mut self,
        graph: &RenderGraph,
        input: NodePointerInput,
    ) -> Vec<RendererIntentHit> {
        self.run(graph, |session, host| {
            session.move_to(host, session_input(input))
        })
    }

    pub fn release(
        &mut self,
        graph: &RenderGraph,
        input: NodePointerInput,
    ) -> Vec<RendererIntentHit> {
        if input.button == 0 && self.contact == Some(input.pointer_id) {
            self.contact = None;
        }
        self.run(graph, |session, host| {
            session.release(host, session_input(input))
        })
    }

    /// End what a pointer does without a click or a drop. What that sends goes
    /// to [`take_pending`](Self::take_pending).
    pub fn cancel(&mut self, graph: Option<&RenderGraph>, pointer_id: u64) {
        self.pointed.remove(&pointer_id);
        if self.contact != Some(pointer_id) {
            return;
        }
        self.contact = None;
        if let Some(graph) = graph {
            let sent = self.run(graph, |session, host| session.cancel(host));
            self.pending.extend(sent);
        }
    }

    /// Time passed. A finger that rested long enough opens a context menu.
    pub fn tick(&mut self, graph: &RenderGraph, time: f64) {
        let sent = self.run(graph, |session, host| session.tick(host, time));
        self.pending.extend(sent);
    }

    pub fn take_pending(&mut self) -> Vec<RendererIntentHit> {
        std::mem::take(&mut self.pending)
    }

    /// When a resting finger opens a context menu.
    pub fn deadline(&self) -> Option<f64> {
        self.session.deadline()
    }

    /// The node a pointer drags.
    pub fn dragging(&self, pointer_id: u64) -> Option<&str> {
        self.session
            .dragging()
            .filter(|_| self.contact == Some(pointer_id))
    }

    /// Whether the press of this pointer became more than a click.
    pub fn claimed(&self, pointer_id: u64) -> bool {
        self.session.claimed(pointer_id)
    }

    /// Whether moving this pointer that way drags a node instead of scrolling.
    pub fn captures(&self, pointer_id: u64, delta_x: f64, delta_y: f64) -> bool {
        self.contact == Some(pointer_id) && self.session.captures(delta_x, delta_y)
    }

    /// The node a wheel scrolls, or what it sends instead.
    pub fn wheel(
        &self,
        graph: &RenderGraph,
        input: WheelInput,
    ) -> (Option<String>, Vec<RendererIntentHit>) {
        let WheelOutcome { scroll, intents } = self.session.wheel(&self.painted(graph), input);
        (
            scroll,
            intents.into_iter().filter_map(renderer_hit).collect(),
        )
    }

    /// Cancel a drag, open a context menu or change a size with a key. `None`
    /// when it does none of these.
    pub fn key(
        &mut self,
        graph: &RenderGraph,
        focused: Option<&str>,
        key: &str,
        modifiers: KeyModifiers,
    ) -> Option<Vec<RendererIntentHit>> {
        let mut session = std::mem::take(&mut self.session);
        let sent = session.key(&self.painted(graph), focused, key, modifiers);
        self.session = session;
        Some(sent?.into_iter().filter_map(renderer_hit).collect())
    }

    pub fn cursor(&self, graph: &RenderGraph, x: f64, y: f64) -> UiSurfaceCursor {
        self.session.cursor(&self.painted(graph), x, y)
    }

    pub fn clear(&mut self) {
        *self = Self::default();
    }

    fn run(
        &mut self,
        graph: &RenderGraph,
        input: impl FnOnce(&mut Pointer, &Painted<'_>) -> Vec<NodeIntent>,
    ) -> Vec<RendererIntentHit> {
        // The host reads the entries while the session changes.
        let mut session = std::mem::take(&mut self.session);
        let sent = input(&mut session, &self.painted(graph));
        self.session = session;
        sent.into_iter().filter_map(renderer_hit).collect()
    }
}

fn session_input(input: NodePointerInput) -> PointerInput {
    PointerInput {
        x: input.x,
        y: input.y,
        time: input.time,
        button: u8::try_from(input.button).unwrap_or(u8::MAX),
        pointer: input.pointer_id,
        touch: input.touch,
    }
}
