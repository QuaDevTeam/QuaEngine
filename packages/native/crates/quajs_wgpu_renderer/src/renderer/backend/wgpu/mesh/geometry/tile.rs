use super::super::super::primitive::{WgpuNativeRenderPrimitive, WgpuNativeRenderPrimitiveKind};
use super::types::{WgpuFloatRect, WgpuNativeRenderUvRect};

/// The axes a picture repeats on. An atlas frame cannot repeat, since its
/// neighbours in the texture are other pictures.
pub(in super::super) fn tile_repeat(primitive: &WgpuNativeRenderPrimitive) -> Option<[bool; 2]> {
    match &primitive.kind {
        WgpuNativeRenderPrimitiveKind::Image { sampling, .. } if sampling.frame.is_none() => {
            sampling.repeat.filter(|axes| axes.contains(&true))
        }
        _ => None,
    }
}

/// Extend `tile` over `area` on the repeated axes. The texture coordinates of
/// the result count tiles, so one quad draws them all.
pub(super) fn tiled(
    tile: WgpuFloatRect,
    area: WgpuFloatRect,
    repeat: [bool; 2],
) -> (WgpuFloatRect, WgpuNativeRenderUvRect) {
    let axis = |repeats: bool, start: f32, size: f32, area_start: f32, area_size: f32| {
        if !repeats || size <= 0.0 {
            return (start, size, 0.0, 1.0);
        }
        let first = (area_start - start) / size;
        (area_start, area_size, first, first + area_size / size)
    };
    let (x, width, min_u, max_u) = axis(repeat[0], tile.x, tile.width, area.x, area.width);
    let (y, height, min_v, max_v) = axis(repeat[1], tile.y, tile.height, area.y, area.height);
    (
        WgpuFloatRect {
            x,
            y,
            width,
            height,
        },
        WgpuNativeRenderUvRect {
            min_u,
            min_v,
            max_u,
            max_v,
        },
    )
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn repeats_from_the_positioned_tile_in_both_directions() {
        let tile = WgpuFloatRect {
            x: 30.0,
            y: 5.0,
            width: 20.0,
            height: 10.0,
        };
        let area = WgpuFloatRect {
            x: 10.0,
            y: 0.0,
            width: 60.0,
            height: 40.0,
        };
        let (rect, uv) = tiled(tile, area, [true, false]);
        assert_eq!(
            [rect.x, rect.y, rect.width, rect.height],
            [10.0, 5.0, 60.0, 10.0]
        );
        assert_eq!(
            [uv.min_u, uv.max_u, uv.min_v, uv.max_v],
            [-1.0, 2.0, 0.0, 1.0]
        );
        let (rect, uv) = tiled(tile, area, [true, true]);
        assert_eq!([rect.y, rect.height], [0.0, 40.0]);
        assert_eq!([uv.min_v, uv.max_v], [-0.5, 3.5]);
    }
}
