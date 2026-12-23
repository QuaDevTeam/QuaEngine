use std::collections::{BTreeMap, BTreeSet};

use crate::resources::ResourceId;
use crate::stage_layout::StageSafeArea;

use super::style::{
    DrawCommandParams, RendererIntent, UiControlDrawParam, UiNodeEventsDrawParam,
    UiTextFieldDrawParam, UiToggleDrawParam,
};
use super::DrawCompositeGroup;

#[derive(
    Clone, Copy, Debug, PartialEq, Eq, PartialOrd, Ord, Hash, serde::Deserialize, serde::Serialize,
)]
#[serde(rename_all = "lowercase")]
pub enum RenderPlane {
    Scene,
    Subject,
    Stage,
    Safe,
    Overlay,
    Screen,
}

impl RenderPlane {
    pub const ORDERED: [RenderPlane; 6] = [
        RenderPlane::Scene,
        RenderPlane::Subject,
        RenderPlane::Stage,
        RenderPlane::Safe,
        RenderPlane::Overlay,
        RenderPlane::Screen,
    ];

    pub fn z_base(self) -> i32 {
        match self {
            RenderPlane::Scene => 0,
            RenderPlane::Subject => 1_000,
            RenderPlane::Stage => 2_000,
            RenderPlane::Safe => 3_000,
            RenderPlane::Overlay => 4_000,
            RenderPlane::Screen => 5_000,
        }
    }
}

#[derive(Clone, Copy, Debug, PartialEq, Eq, PartialOrd, Ord, Hash)]
pub enum DrawCommandKind {
    Clear,
    Image,
    NineSlice,
    Text,
    RichText,
    Rect,
    RoundedRect,
    ClipStart,
    ClipEnd,
    VideoFrame,
    UiSurface,
    BackdropBlur,
    Embed,
    Custom,
}

#[derive(Clone, Copy, Debug, Default, PartialEq)]
pub struct LogicalRect {
    pub x: f64,
    pub y: f64,
    pub width: f64,
    pub height: f64,
}

/// Renderer-local rounded clipping shared by painting and pointer hit testing.
#[derive(Clone, Copy, Debug, PartialEq)]
pub struct RoundedClip {
    pub bounds: LogicalRect,
    pub radius: f64,
    pub corner_radii: Option<[f64; 4]>,
    /// Clockwise, about the center of `bounds`.
    pub rotation_degrees: f64,
}

/// `point` turned clockwise about `center`. Right angles are exact.
pub(crate) fn rotate_about(point: [f64; 2], center: [f64; 2], degrees: f64) -> [f64; 2] {
    if degrees == 0.0 {
        return point;
    }
    let (sin, cos) = turn(degrees);
    let (x, y) = (point[0] - center[0], point[1] - center[1]);
    [center[0] + x * cos - y * sin, center[1] + x * sin + y * cos]
}

/// Sine and cosine, rounded so that right angles are exact.
pub(crate) fn turn(degrees: f64) -> (f64, f64) {
    let (sin, cos) = degrees.to_radians().sin_cos();
    let round = |value: f64| (value * 1e12).round() / 1e12;
    (round(sin), round(cos))
}

impl RoundedClip {
    /// An upright clip with square corners.
    pub(crate) fn square(bounds: LogicalRect) -> Self {
        Self {
            bounds,
            radius: 0.0,
            corner_radii: None,
            rotation_degrees: 0.0,
        }
    }

    pub fn contains(self, x: f64, y: f64) -> bool {
        let b = self.bounds;
        let [x, y] = rotate_about([x, y], b.center(), -self.rotation_degrees);
        if b.is_empty() || x < b.x || y < b.y || x >= b.x + b.width || y >= b.y + b.height {
            return false;
        }
        let radii = self.resolved_radii();
        for (cx, cy, radius, in_corner) in [
            (
                b.x + radii[0],
                b.y + radii[0],
                radii[0],
                x < b.x + radii[0] && y < b.y + radii[0],
            ),
            (
                b.x + b.width - radii[1],
                b.y + radii[1],
                radii[1],
                x > b.x + b.width - radii[1] && y < b.y + radii[1],
            ),
            (
                b.x + b.width - radii[2],
                b.y + b.height - radii[2],
                radii[2],
                x > b.x + b.width - radii[2] && y > b.y + b.height - radii[2],
            ),
            (
                b.x + radii[3],
                b.y + b.height - radii[3],
                radii[3],
                x < b.x + radii[3] && y > b.y + b.height - radii[3],
            ),
        ] {
            if in_corner {
                return (x - cx).powi(2) + (y - cy).powi(2) <= radius.powi(2);
            }
        }
        true
    }
    pub fn resolved_radii(self) -> [f64; 4] {
        let r = self
            .corner_radii
            .unwrap_or([self.radius; 4])
            .map(|r| r.max(0.0));
        let b = self.bounds;
        let factor = [
            (b.width, r[0] + r[1]),
            (b.width, r[2] + r[3]),
            (b.height, r[0] + r[3]),
            (b.height, r[1] + r[2]),
        ]
        .into_iter()
        .filter(|(_, sum)| *sum > 0.0)
        .map(|(extent, sum)| extent / sum)
        .fold(1.0, f64::min);
        r.map(|r| r * factor.max(0.0))
    }
}

#[cfg(test)]
mod corner_tests {
    use super::*;

    #[test]
    fn corner_hit_testing_uses_independent_radii_and_css_overlap_reduction() {
        let clip = RoundedClip {
            bounds: LogicalRect {
                x: 0.0,
                y: 0.0,
                width: 100.0,
                height: 100.0,
            },
            radius: 0.0,
            corner_radii: Some([80.0, 80.0, 0.0, 0.0]),
            rotation_degrees: 0.0,
        };
        assert_eq!(clip.resolved_radii(), [50.0, 50.0, 0.0, 0.0]);
        assert!(!clip.contains(1.0, 1.0));
        assert!(!clip.contains(99.0, 1.0));
        assert!(clip.contains(1.0, 99.0));
        assert!(clip.contains(99.0, 99.0));

        // A clockwise quarter turn moves the round top edge to the right.
        let turned = RoundedClip {
            rotation_degrees: 90.0,
            ..clip
        };
        assert!(turned.contains(1.0, 1.0));
        assert!(!turned.contains(99.0, 1.0));
        assert!(turned.contains(1.0, 99.0));
        assert!(!turned.contains(99.0, 99.0));
    }
}

impl LogicalRect {
    pub(crate) fn corners(self) -> [[f64; 2]; 4] {
        let (x, y) = (self.x, self.y);
        [
            [x, y],
            [x + self.width, y],
            [x, y + self.height],
            [x + self.width, y + self.height],
        ]
    }

    pub(crate) fn from_corners(points: [[f64; 2]; 4]) -> Self {
        let xs = points.map(|p| p[0]);
        let ys = points.map(|p| p[1]);
        let x = xs.into_iter().fold(f64::INFINITY, f64::min);
        let y = ys.into_iter().fold(f64::INFINITY, f64::min);
        Self {
            x,
            y,
            width: xs.into_iter().fold(f64::NEG_INFINITY, f64::max) - x,
            height: ys.into_iter().fold(f64::NEG_INFINITY, f64::max) - y,
        }
    }

    pub(crate) fn center(self) -> [f64; 2] {
        [self.x + self.width / 2.0, self.y + self.height / 2.0]
    }

    /// This box with `margin` more on each side.
    pub(crate) fn grown(self, margin: f64) -> Self {
        Self {
            x: self.x - margin,
            y: self.y - margin,
            width: self.width + margin * 2.0,
            height: self.height + margin * 2.0,
        }
    }

    /// The upright box around this one turned clockwise about its center.
    pub(crate) fn turned(self, degrees: f64) -> Self {
        if degrees == 0.0 {
            return self;
        }
        let turned = |point| rotate_about(point, self.center(), degrees);
        Self::from_corners(self.corners().map(turned))
    }

    pub(crate) fn contains(self, [x, y]: [f64; 2]) -> bool {
        x >= self.x && y >= self.y && x < self.x + self.width && y < self.y + self.height
    }

    /// The common part, with no size when there is none.
    pub(crate) fn intersection(self, other: Self) -> Self {
        let (x, y) = (self.x.max(other.x), self.y.max(other.y));
        let right = (self.x + self.width).min(other.x + other.width);
        let bottom = (self.y + self.height).min(other.y + other.height);
        Self {
            x,
            y,
            width: (right - x).max(0.0),
            height: (bottom - y).max(0.0),
        }
    }

    /// The box around both.
    pub(crate) fn union(self, other: Self) -> Self {
        let (x, y) = (self.x.min(other.x), self.y.min(other.y));
        Self {
            x,
            y,
            width: (self.x + self.width).max(other.x + other.width) - x,
            height: (self.y + self.height).max(other.y + other.height) - y,
        }
    }

    pub fn from_safe_area(safe_area: StageSafeArea) -> Self {
        Self {
            x: safe_area.x,
            y: safe_area.y,
            width: safe_area.width,
            height: safe_area.height,
        }
    }

    pub fn is_empty(self) -> bool {
        self.width <= 0.0 || self.height <= 0.0
    }
}

fn is_unclipped([x, y]: [f64; 2], clips: &[LogicalRect], rounded: &[RoundedClip]) -> bool {
    clips.iter().all(|clip| clip.contains([x, y])) && rounded.iter().all(|c| c.contains(x, y))
}

#[derive(Clone, Debug, PartialEq)]
pub struct EmbedSurfaceDescriptor {
    pub resource_id: ResourceId,
    pub surface_id: String,
    pub slot_id: String,
    pub embed_type: Option<String>,
    pub src: Option<String>,
    pub props: BTreeMap<String, serde_json::Value>,
    pub logical_bounds: LogicalRect,
    pub pixel_width: u32,
    pub pixel_height: u32,
    pub intent: Option<RendererIntent>,
    pub owner_package_id: Option<String>,
    pub required_package_ids: BTreeSet<String>,
}

#[derive(Clone, Debug, PartialEq)]
pub struct DrawCommand {
    pub composite_groups: Vec<DrawCompositeGroup>,
    pub id: String,
    pub plane: RenderPlane,
    pub z_index: i32,
    pub kind: DrawCommandKind,
    pub bounds: LogicalRect,
    pub opacity: f32,
    pub resource_ids: Vec<ResourceId>,
    /// Clips inside the innermost composite group that has a transform. Those
    /// around it are on the group.
    pub clip_bounds: Vec<LogicalRect>,
    pub rounded_clips: Vec<RoundedClip>,
    pub params: DrawCommandParams,
    pub embed_surface: Option<EmbedSurfaceDescriptor>,
    pub owner_package_id: Option<String>,
    pub required_package_ids: BTreeSet<String>,
    pub interactive: bool,
    pub control: Option<UiControlDrawParam>,
    pub text_field: Option<UiTextFieldDrawParam>,
    pub toggle: Option<UiToggleDrawParam>,
    pub node_events: Option<UiNodeEventsDrawParam>,
    pub label: Option<String>,
    /// The surface declares how this command looks while hovered, focused or
    /// pressed, so the renderer adds no feedback of its own.
    pub state_styled: bool,
    /// Stage units per layout unit of a node inside a CSS `scale`. Media is
    /// fitted, and pointer positions are reported, in layout units.
    pub magnification: [f64; 2],
}

impl DrawCommand {
    pub fn new(
        id: impl Into<String>,
        plane: RenderPlane,
        kind: DrawCommandKind,
        bounds: LogicalRect,
    ) -> Self {
        Self {
            composite_groups: Vec::new(),
            id: id.into(),
            plane,
            z_index: 0,
            kind,
            bounds,
            opacity: 1.0,
            resource_ids: Vec::new(),
            clip_bounds: Vec::new(),
            rounded_clips: Vec::new(),
            params: DrawCommandParams::None,
            embed_surface: None,
            owner_package_id: None,
            required_package_ids: BTreeSet::new(),
            interactive: false,
            control: None,
            text_field: None,
            toggle: None,
            node_events: None,
            label: None,
            state_styled: false,
            magnification: [1.0; 2],
        }
    }

    /// A fragment shader may generate pixels even when its input picture is empty.
    pub(crate) fn transparent_input(id: String, plane: RenderPlane, bounds: LogicalRect) -> Self {
        let params = super::style::PanelDrawParams {
            role: "shader-input".into(),
            corner_radius: 0.0,
            fill_color: "transparent".into(),
            border: Default::default(),
            padding: Default::default(),
            intent: None,
            rotation_degrees: 0.0,
        };
        Self::new(id, plane, DrawCommandKind::Rect, bounds).params(DrawCommandParams::Panel(params))
    }

    pub(crate) fn prepend_group(&mut self, group: &DrawCompositeGroup) {
        self.composite_groups.insert(0, group.clone());
    }

    /// The point of the space of `bounds` that is painted at a stage point.
    /// There is none when a group is scaled to nothing.
    pub fn local_point(&self, x: f64, y: f64) -> Option<[f64; 2]> {
        let point = self
            .composite_groups
            .iter()
            .try_fold([x, y], |point, group| group.local_point(point))?;
        Some(rotate_about(
            point,
            self.bounds.center(),
            -self.params.rotation_degrees(),
        ))
    }

    /// Where a point of the space of `bounds` is painted on the stage.
    pub fn stage_point(&self, x: f64, y: f64) -> [f64; 2] {
        let point = rotate_about([x, y], self.bounds.center(), self.params.rotation_degrees());
        self.composite_groups
            .iter()
            .rev()
            .fold(point, |point, group| group.outer_point(point))
    }

    /// The upright box around where `bounds` is painted on the stage.
    pub fn stage_bounds(&self) -> LogicalRect {
        if !self
            .composite_groups
            .iter()
            .any(DrawCompositeGroup::is_moved)
        {
            return self.turned_bounds();
        }
        LogicalRect::from_corners(self.bounds.corners().map(|[x, y]| self.stage_point(x, y)))
    }

    /// The upright box around the draw itself, inside its composite groups.
    pub(crate) fn turned_bounds(&self) -> LogicalRect {
        self.bounds.turned(self.params.rotation_degrees())
    }

    /// Whether a stage point is on this command and inside all its clips.
    pub(crate) fn is_at(&self, x: f64, y: f64) -> bool {
        let mut point = [x, y];
        for group in &self.composite_groups {
            // Opacity affects paint only; a transparent box still receives input.
            let Some(inside) = group
                .local_point(point)
                .filter(|_| is_unclipped(point, &group.clip_bounds, &group.rounded_clips))
            else {
                return false;
            };
            point = inside;
        }
        let shape = RoundedClip {
            bounds: self.bounds,
            corner_radii: None,
            radius: match &self.params {
                DrawCommandParams::Panel(panel) => panel.corner_radius,
                DrawCommandParams::UiButton(button) => button.corner_radius,
                _ => 0.0,
            },
            rotation_degrees: self.params.rotation_degrees(),
        };
        shape.contains(point[0], point[1])
            && is_unclipped(point, &self.clip_bounds, &self.rounded_clips)
    }

    pub fn z_index(mut self, z_index: i32) -> Self {
        self.z_index = z_index;
        self
    }

    pub fn opacity(mut self, opacity: f32) -> Self {
        self.opacity = opacity.clamp(0.0, 1.0);
        self
    }

    pub fn resource(mut self, resource_id: impl Into<ResourceId>) -> Self {
        self.resource_ids.push(resource_id.into());
        self
    }

    pub fn resources<I, R>(mut self, resource_ids: I) -> Self
    where
        I: IntoIterator<Item = R>,
        R: Into<ResourceId>,
    {
        self.resource_ids
            .extend(resource_ids.into_iter().map(Into::into));
        self
    }

    pub fn control(mut self, control: UiControlDrawParam) -> Self {
        self.control = Some(control);
        self
    }

    pub fn text_field(mut self, text_field: UiTextFieldDrawParam) -> Self {
        self.text_field = Some(text_field);
        self
    }

    pub fn toggle(mut self, toggle: UiToggleDrawParam) -> Self {
        self.toggle = Some(toggle);
        self
    }

    pub fn node_events(mut self, events: UiNodeEventsDrawParam) -> Self {
        self.node_events = Some(events);
        self
    }

    pub fn clip_bounds<I>(mut self, clip_bounds: I) -> Self
    where
        I: IntoIterator<Item = LogicalRect>,
    {
        self.clip_bounds.extend(clip_bounds);
        self
    }

    pub fn params(mut self, params: DrawCommandParams) -> Self {
        self.params = params;
        self
    }

    pub fn embed_surface(mut self, mut descriptor: EmbedSurfaceDescriptor) -> Self {
        if descriptor.owner_package_id.is_none() {
            descriptor.owner_package_id = self.owner_package_id.clone();
        }
        descriptor
            .required_package_ids
            .extend(self.required_package_ids.iter().cloned());
        self.embed_surface = Some(descriptor);
        self
    }

    pub fn owned_by(mut self, package_id: impl Into<String>) -> Self {
        let package_id = package_id.into();
        self.owner_package_id = Some(package_id.clone());
        if let Some(embed) = &mut self.embed_surface {
            embed.owner_package_id = Some(package_id);
        }
        self
    }

    pub fn require_package(mut self, package_id: impl Into<String>) -> Self {
        let package_id = package_id.into();
        self.required_package_ids.insert(package_id.clone());
        if let Some(embed) = &mut self.embed_surface {
            embed.required_package_ids.insert(package_id);
        }
        self
    }

    pub fn require_packages<I, S>(mut self, package_ids: I) -> Self
    where
        I: IntoIterator<Item = S>,
        S: Into<String>,
    {
        for package_id in package_ids {
            let package_id = package_id.into();
            self.required_package_ids.insert(package_id.clone());
            if let Some(embed) = &mut self.embed_surface {
                embed.required_package_ids.insert(package_id);
            }
        }
        self
    }

    pub fn interactive(mut self, interactive: bool) -> Self {
        self.interactive = interactive;
        self
    }

    pub fn label(mut self, label: impl Into<String>) -> Self {
        self.label = Some(label.into());
        self
    }
}
