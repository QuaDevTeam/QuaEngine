use super::test_layout;
use crate::projection::ui::{UiOverlayProjection, UiOverlaySurfaceProjection, UiProjection};
use crate::projection::view::ViewProjection;
use crate::renderer::NativeRendererState;
use crate::video::{VideoBackendCommandKind, VideoBackendFrameResource};
use quaui::Surface;

mod rust_author {
    include!(concat!(
        env!("CARGO_MANIFEST_DIR"),
        "/../../../quaui/native/examples/support/parity.rs"
    ));
}

fn compiled() -> Surface {
    serde_json::from_str(include_str!(concat!(
        env!("CARGO_MANIFEST_DIR"),
        "/../../../quaui/test/fixtures/authoring.json"
    )))
    .unwrap()
}

fn view(surface: Surface) -> ViewProjection {
    let overlay = UiOverlayProjection {
        interactive: Some(false),
        surface: Some(
            UiOverlaySurfaceProjection::new("ui/sample").with_root(surface.root.unwrap()),
        ),
        ..UiOverlayProjection::new("sample")
    };
    ViewProjection {
        ui: Some(UiProjection::new(vec![overlay])),
        ..Default::default()
    }
}

#[test]
fn identical_native_frames_hits_and_media_lifetimes_from_both_authors() {
    let (mut ts, mut rs) = (
        NativeRendererState::default(),
        NativeRendererState::default(),
    );
    let (a, b) = (view(compiled()), view(rust_author::surface()));
    let left = ts.prepare_frame(test_layout(), &a);
    let right = rs.prepare_frame(test_layout(), &b);
    assert_eq!(ts.frame(), rs.frame());
    assert_eq!(left.audio_backend_commands, right.audio_backend_commands);
    assert_eq!(left.video_backend_commands, right.video_backend_commands);
    let frame = ts.frame().unwrap();
    let painted: Vec<_> = frame
        .graph
        .commands()
        .iter()
        .map(|c| c.id.as_str())
        .collect();
    let index = |id| painted.iter().position(|s| *s == id).unwrap();
    assert!(index("ui:sample:negative") < index("ui:sample:plain"));
    assert!(index("ui:sample:nested") < index("ui:sample:peer"));
    assert!(index("ui:sample:peer") < index("ui:sample:raised"));
    assert_eq!(
        frame.graph.hit_test(32.0, 32.0).unwrap().id,
        "ui:sample:raised"
    );
    let movie_index = index("ui:sample:movie");
    let stream = &left.video_backend_commands.next_streams["ui:sample:movie"];
    assert!(!stream.paused);
    assert!(stream.looped && stream.muted);
    let track = left
        .audio_backend_commands
        .next_tracks
        .values()
        .next()
        .unwrap();
    assert_eq!((track.volume, track.playback_rate), (0.0, 1.25));
    ts.replace_video_backend_frame_resources(
        [(
            stream.id.clone(),
            VideoBackendFrameResource {
                stream_id: stream.id.clone(),
                resource_id: stream.texture_ring_resource_id.clone(),
            },
        )]
        .into_iter()
        .collect(),
    );
    let next = ts.prepare_frame(test_layout(), &a);
    assert!(next.video_backend_commands.commands.is_empty());
    assert!(next.audio_backend_commands.commands.is_empty());
    let movie = &ts.frame().unwrap().graph.commands()[movie_index];
    assert!(movie
        .resource_ids
        .contains(&stream.texture_ring_resource_id));
    let mut paused = a;
    let nodes = &mut paused.ui.as_mut().unwrap().overlays[0]
        .surface
        .as_mut()
        .unwrap()
        .root
        .as_mut()
        .unwrap()
        .children;
    nodes
        .iter_mut()
        .find_map(|n| n.video.as_mut())
        .unwrap()
        .autoplay = false;
    let next = ts.prepare_frame(test_layout(), &paused);
    assert_eq!(
        next.video_backend_commands.commands[0].kind,
        VideoBackendCommandKind::UpdateStream
    );
    assert!(next.video_backend_commands.next_streams[&stream.id].paused);
    let removed = ts.prepare_frame(test_layout(), &ViewProjection::default());
    assert!(removed.audio_backend_commands.next_tracks.is_empty());
    assert!(removed.video_backend_commands.next_streams.is_empty());
    assert!(removed
        .video_backend_commands
        .commands
        .iter()
        .any(|c| c.kind == VideoBackendCommandKind::ReleaseDecoder));
}

/// Run with --ignored --nocapture. Alternate order to reduce thermal and warm-up bias.
#[test]
#[ignore = "local paired frame benchmark"]
fn measure_shared_native_frame_path() {
    use std::{hint::black_box, time::Instant};
    let views = [view(compiled()), view(rust_author::surface())];
    let mut samples = [Vec::new(), Vec::new()];
    let mut renderer = NativeRendererState::default();
    for pair in 0..25 {
        for i in [pair % 2, 1 - pair % 2] {
            let before = Instant::now();
            for _ in 0..200 {
                black_box(renderer.prepare_frame(test_layout(), black_box(&views[i])));
            }
            if pair > 0 {
                samples[i].push(before.elapsed().as_micros() as f64 / 200.0);
            }
        }
    }
    for (label, mut times) in ["TSX", "Rust"].into_iter().zip(samples) {
        times.sort_by(f64::total_cmp);
        println!(
            "{label}: {:.2} us/frame, median of 24 batches of 200",
            times[times.len() / 2]
        );
    }
}
