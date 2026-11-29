//! Per-device cache for active and recently used programs. Only one compilation runs
//! at a time. Other first-use requests are retried on the next frame.
use super::super::RealWgpuNativeRenderRuntimeTarget;
pub(super) use quaui::shader_pipeline::ShaderKind;
use std::{
    collections::VecDeque,
    sync::{Arc, Mutex},
};

type PipelineResult = Result<wgpu::RenderPipeline, String>;

#[derive(Clone, Debug)]
pub(super) struct ShaderCompiler {
    device: wgpu::Device,
    layout: wgpu::BindGroupLayout,
    format: wgpu::TextureFormat,
    samples: u32,
    state: Arc<Mutex<State>>,
}

#[derive(Debug, Default)]
struct State {
    cached: VecDeque<Entry>,
    frame: u64,
    running: bool,
}

#[derive(Debug)]
struct Entry {
    kind: ShaderKind,
    source: String,
    result: PipelineResult,
    last_frame: u64,
}

impl ShaderCompiler {
    pub(super) fn new(
        target: &RealWgpuNativeRenderRuntimeTarget,
        layout: &wgpu::BindGroupLayout,
    ) -> Self {
        Self {
            device: target.device().clone(),
            layout: layout.clone(),
            format: target.frame_color_format(),
            samples: target.sample_count(),
            state: Default::default(),
        }
    }

    pub(super) fn begin_frame(&self) {
        let mut state = self.state.lock().unwrap();
        state.frame = state.frame.saturating_add(1);
        let previous = state.frame.saturating_sub(1);
        // Keep last frame's working set even when it contains many simultaneous
        // effects. Evicting an active pipeline here would recompile it every frame.
        while state.cached.len() > 64
            && state
                .cached
                .front()
                .is_some_and(|e| e.last_frame < previous)
        {
            state.cached.pop_front();
        }
    }

    pub(super) fn prepare(
        &self,
        kind: ShaderKind,
        source: &str,
        asynchronous: bool,
    ) -> Option<PipelineResult> {
        if source.is_empty() || source.len() > 65536 {
            return Some(Err("WGSL source must contain 1..65536 bytes".into()));
        }
        let mut state = self.state.lock().unwrap();
        if let Some(index) = state
            .cached
            .iter()
            .position(|e| e.kind == kind && e.source == source)
        {
            let mut entry = state.cached.remove(index).unwrap();
            entry.last_frame = state.frame;
            let result = entry.result.clone();
            state.cached.push_back(entry);
            return Some(result);
        }
        if state.running {
            return None;
        }
        state.running = true;
        drop(state);
        let compiler = self.clone();
        let owned = source.to_owned();
        let work = move || {
            let result = pollster::block_on(quaui::shader_pipeline::compile(
                &compiler.device,
                &compiler.layout,
                compiler.format,
                compiler.samples,
                kind,
                &owned,
            ));
            if let Err(error) = &result {
                log::warn!("WGSL {kind:?} compilation failed: {error}");
            }
            compiler.finish(kind, owned, result.clone());
            result
        };
        if !asynchronous {
            return Some(work());
        }
        if let Err(error) = std::thread::Builder::new()
            .name("qua-composite-shader".into())
            .spawn(work)
        {
            self.finish(kind, source.into(), Err(error.to_string()));
        }
        None
    }

    fn finish(&self, kind: ShaderKind, source: String, result: PipelineResult) {
        let mut state = self.state.lock().unwrap();
        let last_frame = state.frame;
        state.cached.push_back(Entry {
            kind,
            source,
            result,
            last_frame,
        });
        state.running = false;
    }

    pub(super) fn status(&self, kind: ShaderKind, source: &str) -> Result<bool, String> {
        if source.is_empty() || source.len() > 65536 {
            return Err("WGSL source must contain 1..65536 bytes".into());
        }
        let state = self.state.lock().unwrap();
        match state
            .cached
            .iter()
            .find(|e| e.kind == kind && e.source == source)
            .map(|e| &e.result)
        {
            Some(Ok(_)) => Ok(true),
            Some(Err(error)) => Err(error.clone()),
            None => Ok(false),
        }
    }
}
#[cfg(all(test, feature = "real-wgpu-noop"))]
mod tests {
    use super::*;
    #[test]
    fn background_shader_compiles_author_function_and_reports_invalid_source() {
        let target = RealWgpuNativeRenderRuntimeTarget::noop(16, 16);
        let entries: Vec<_> = (0..3)
            .map(|binding| wgpu::BindGroupLayoutEntry {
                binding,
                visibility: wgpu::ShaderStages::FRAGMENT,
                count: None,
                ty: if binding == 1 {
                    wgpu::BindingType::Buffer {
                        ty: wgpu::BufferBindingType::Uniform,
                        has_dynamic_offset: false,
                        min_binding_size: None,
                    }
                } else {
                    wgpu::BindingType::Texture {
                        sample_type: wgpu::TextureSampleType::Float { filterable: false },
                        view_dimension: wgpu::TextureViewDimension::D2,
                        multisampled: false,
                    }
                },
            })
            .collect();
        let layout = target
            .device()
            .create_bind_group_layout(&wgpu::BindGroupLayoutDescriptor {
                label: None,
                entries: &entries,
            });
        let valid = "fn transition(uv: vec2<f32>) -> vec4<f32> { return mix(sampleFrom(uv), sampleTo(uv), smoothstep(uv.x-params.x, uv.x+params.x, progress)); }";
        for asynchronous in [false, true] {
            let compiler = ShaderCompiler::new(&target, &layout);
            for (source, success) in [(valid, true), ("invalid wgsl", false)] {
                let result = compiler.prepare(ShaderKind::Transition, source, asynchronous);
                if asynchronous {
                    assert!(result.is_none());
                }
                let deadline = std::time::Instant::now() + std::time::Duration::from_secs(5);
                while compiler.status(ShaderKind::Transition, source) == Ok(false) {
                    assert!(
                        std::time::Instant::now() < deadline,
                        "shader worker stalled"
                    );
                    std::thread::sleep(std::time::Duration::from_millis(1));
                }
                assert_eq!(
                    compiler.status(ShaderKind::Transition, source).is_ok(),
                    success
                );
                assert_eq!(
                    compiler
                        .prepare(ShaderKind::Transition, source, asynchronous)
                        .unwrap()
                        .is_ok(),
                    success
                );
            }
        }
    }
}
