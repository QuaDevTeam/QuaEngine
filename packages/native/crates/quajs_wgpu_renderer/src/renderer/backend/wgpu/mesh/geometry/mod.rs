mod clip;
mod fit;
mod tile;
mod types;
mod uv;
mod vertices;

use super::super::physical::WgpuPhysicalRect;
use super::super::primitive::WgpuNativeRenderPrimitive;
use super::vertex::WgpuNativeRenderVertex;

use clip::media_scissor;
use fit::media_vertex_rect;
pub(super) use fit::primitive_rect;
pub(super) use tile::tile_repeat;
use tile::tiled;
use uv::texture_uv_rect;
use vertices::{
    apply_uv_flip_horizontal, apply_uv_flip_vertical, character_flip_horizontal, flip_vertical,
    quad_vertices, rotation_degrees,
};

#[derive(Clone, Copy, Debug, PartialEq)]
pub(super) struct WgpuPrimitiveGeometry {
    pub vertices: [WgpuNativeRenderVertex; 4],
    pub scissor: Option<WgpuPhysicalRect>,
}

pub(super) fn primitive_geometry(
    primitive: &WgpuNativeRenderPrimitive,
    texture_size: Option<(u32, u32)>,
) -> WgpuPrimitiveGeometry {
    let mut cropped;
    let primitive = if let (
        super::super::primitive::WgpuNativeRenderPrimitiveKind::Image { sampling, .. },
        Some((width, height)),
    ) = (&primitive.kind, texture_size)
    {
        if let Some(frame) = sampling.frame.filter(|_| width > 0 && height > 0) {
            cropped = primitive.clone();
            if let super::super::primitive::WgpuNativeRenderPrimitiveKind::Image {
                source, ..
            } = &mut cropped.kind
            {
                *source = crate::render_graph::LogicalRect {
                    x: frame.x / width as f64,
                    y: frame.y / height as f64,
                    width: frame.width / width as f64,
                    height: frame.height / height as f64,
                };
            }
            &cropped
        } else {
            primitive
        }
    } else {
        primitive
    };
    let mut vertex_rect = media_vertex_rect(primitive, texture_size);
    let mut uv = texture_uv_rect(primitive);
    if let Some(repeat) = tile_repeat(primitive) {
        (vertex_rect, uv) = tiled(vertex_rect, primitive_rect(primitive), repeat);
    }
    let mut vertices = quad_vertices(vertex_rect, uv, rotation_degrees(primitive));
    if character_flip_horizontal(primitive) {
        apply_uv_flip_horizontal(&mut vertices);
    }
    if flip_vertical(primitive) {
        apply_uv_flip_vertical(&mut vertices);
    }
    WgpuPrimitiveGeometry {
        vertices,
        scissor: media_scissor(primitive, vertex_rect),
    }
}
