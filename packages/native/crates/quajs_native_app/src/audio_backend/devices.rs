//! Desktop output routing is local to this application. The game owns a
//! preference, never a CPAL handle or permission to change the system route.
use rodio::cpal::{self, traits::HostTrait};
use rodio::mixer::{mixer, Mixer, MixerSource};
use rodio::{
    ChannelCount, Device, DeviceSinkBuilder, DeviceTrait, MixerDeviceSink, SampleRate, Source,
};
use serde::Serialize;
use sha2::{Digest, Sha256};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{mpsc, Arc, Mutex};
use std::thread;
use std::time::{Duration, Instant};

const SYSTEM: &str = "system";
const RATE: u32 = 48_000;
const POLL: Duration = Duration::from_millis(1500);
const SILENT_TICK: Duration = Duration::from_millis(10);

#[derive(Clone, PartialEq, Eq, Serialize)]
struct Endpoint {
    id: String,
    label: String,
}

#[derive(PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
struct Outputs {
    devices: Vec<Endpoint>,
    default_id: Option<String>,
    active_id: Option<String>,
    preferred: String,
}

fn endpoint(device: &Device) -> Option<Endpoint> {
    let label = device.description().ok()?.name().trim().to_string();
    // A CPAL UID may contain serial numbers. Only send an opaque stable key
    // and the OS display name to the settings UI.
    let uid = device.id().ok()?.to_string();
    let id = format!("{:x}", Sha256::digest(uid.as_bytes()));
    Some(Endpoint { id, label })
}

pub(super) struct DesktopOutput {
    mixer: Mixer,
    requests: mpsc::Sender<String>,
    changed: Arc<Mutex<Option<String>>>,
    worker: Option<thread::JoinHandle<()>>,
}

impl DesktopOutput {
    pub(super) fn open() -> Result<Self, std::io::Error> {
        let (mixer, source) = mixer(
            ChannelCount::new(2).unwrap(),
            SampleRate::new(RATE).unwrap(),
        );
        let (requests, rx) = mpsc::channel();
        let changed = Arc::new(Mutex::new(None));
        let updates = changed.clone();
        let worker = thread::Builder::new()
            .name("qua-output".into())
            .spawn(move || run(source, rx, updates))?;
        Ok(Self {
            mixer,
            requests,
            changed,
            worker: Some(worker),
        })
    }

    pub(super) fn mixer(&self) -> &Mixer {
        &self.mixer
    }

    pub(super) fn select(&self, key: &str) {
        if key == SYSTEM || (key.len() == 64 && key.bytes().all(|byte| byte.is_ascii_hexdigit())) {
            let _ = self.requests.send(key.to_owned());
        }
    }

    pub(super) fn take_change(&self) -> Option<String> {
        self.changed.try_lock().ok()?.take()
    }
}

impl Drop for DesktopOutput {
    fn drop(&mut self) {
        let _ = self.requests.send(String::new());
        if let Some(worker) = self.worker.take() {
            let _ = worker.join();
        }
    }
}

struct Route {
    id: String,
    sink: MixerDeviceSink,
    failed: Arc<AtomicBool>,
    signal: Arc<AtomicBool>,
}

fn open_route(device: Device, id: String) -> Option<Route> {
    let failed = Arc::new(AtomicBool::new(false));
    let signal = failed.clone();
    let mut sink = DeviceSinkBuilder::from_device(device)
        .map(|builder| builder.with_error_callback(move |_| signal.store(true, Ordering::Release)))
        .and_then(|builder| builder.open_sink_or_fallback())
        .map_err(|error| log::warn!("Cannot open requested audio output: {error}"))
        .ok()?;
    sink.log_on_drop(false);
    Some(Route {
        id,
        sink,
        failed,
        signal: Arc::default(),
    })
}

fn candidates<'a>(
    devices: &'a [Endpoint],
    preferred: &str,
    default: Option<&'a str>,
) -> Vec<&'a str> {
    let mut keys = Vec::with_capacity(2);
    if let Some(device) = devices.iter().find(|d| d.id == preferred) {
        keys.push(device.id.as_str());
    }
    if let Some(key) = default {
        if !keys.contains(&key) {
            keys.push(key);
        }
    }
    keys
}

fn run(source: MixerSource, requests: mpsc::Receiver<String>, changed: Arc<Mutex<Option<String>>>) {
    let host = cpal::default_host();
    let source = Arc::new(Mutex::new(source));
    let mut preferred = SYSTEM.to_string();
    let mut subscribed = false;
    let mut previous = None;
    let mut route: Option<Route> = None;
    let mut refresh = Instant::now();
    loop {
        if Instant::now() >= refresh
            || route
                .as_ref()
                .is_some_and(|r| r.failed.load(Ordering::Acquire))
        {
            if route
                .as_ref()
                .is_some_and(|r| r.signal.swap(false, Ordering::Relaxed))
            {
                log::info!("Native output received non-silent mixed PCM");
            }
            let default = host.default_output_device();
            let mut outputs = Vec::new();
            let mut hardware = Vec::new();
            let default_id = default.as_ref().map(|device| {
                let info = endpoint(device).unwrap_or_else(|| Endpoint {
                    id: SYSTEM.to_string(),
                    label: String::new(),
                });
                let id = info.id.clone();
                outputs.push(info);
                hardware.push(device.clone());
                id
            });
            if subscribed {
                if let Ok(devices) = host.output_devices() {
                    for device in devices {
                        if let Some(info) = endpoint(&device) {
                            if !outputs.iter().any(|d| d.id == info.id) {
                                outputs.push(info);
                                hardware.push(device);
                            }
                        }
                    }
                }
            }
            let mut found = false;
            for id in candidates(&outputs, &preferred, default_id.as_deref()) {
                if route
                    .as_ref()
                    .is_some_and(|r| r.id == id && !r.failed.load(Ordering::Acquire))
                {
                    found = true;
                    break;
                }
                let Some(index) = outputs.iter().position(|d| d.id == id) else {
                    continue;
                };
                if let Some(next) = open_route(hardware[index].clone(), id.to_string()) {
                    // Open first, then detach the old consumer before the new one
                    // starts pulling. Players, seek offsets and DSP state survive.
                    drop(route.take());
                    let mut feed = MixFeed::new(source.clone());
                    if log::log_enabled!(log::Level::Info) {
                        feed.signal = Some(next.signal.clone());
                    }
                    next.sink.mixer().add(feed);
                    route = Some(next);
                    found = true;
                    log::info!("Native audio output connected");
                    break;
                }
            }
            if !found && (route.take().is_some() || previous.is_none()) {
                log::warn!("No audio output available; retrying while the media clock advances");
            }
            let snapshot = Outputs {
                devices: outputs,
                default_id,
                active_id: route.as_ref().map(|r| r.id.clone()),
                preferred: preferred.clone(),
            };
            if subscribed && previous.as_ref() != Some(&snapshot) {
                if let Ok(mut slot) = changed.lock() {
                    *slot = serde_json::to_string(&snapshot).ok();
                }
            }
            previous = Some(snapshot);
            refresh = Instant::now() + POLL;
        }
        let remaining = refresh.saturating_duration_since(Instant::now());
        let wait = if route.is_some() {
            remaining
        } else {
            SILENT_TICK.min(remaining)
        };
        match requests.recv_timeout(wait) {
            Ok(key) if !key.is_empty() => {
                subscribed = true;
                preferred = key;
                previous = None;
                refresh = Instant::now();
            }
            Ok(_) | Err(mpsc::RecvTimeoutError::Disconnected) => break,
            Err(mpsc::RecvTimeoutError::Timeout) if route.is_none() => {
                // Also service Player::try_seek and natural-end notifications
                // while a USB output is unplugged or no sound card is present.
                if let Ok(mut mix) = source.try_lock() {
                    for _ in 0..(wait.as_millis() * RATE as u128 / 1000) {
                        mix.next();
                        mix.next();
                    }
                }
            }
            Err(mpsc::RecvTimeoutError::Timeout) => {}
        }
    }
}

// A single stereo mix feeds whichever device is active. Rodio converts the
// stream to that sink's sample rate and channel layout. Never block its callback.
struct MixFeed {
    source: Arc<Mutex<MixerSource>>,
    // Report once per output on the worker, never log on the audio callback.
    signal: Option<Arc<AtomicBool>>,
    block: [f32; 256],
    index: usize,
}

impl MixFeed {
    fn new(source: Arc<Mutex<MixerSource>>) -> Self {
        Self {
            source,
            signal: None,
            block: [0.; 256],
            index: 256,
        }
    }
}

impl Iterator for MixFeed {
    type Item = f32;
    fn next(&mut self) -> Option<f32> {
        if self.index == self.block.len() {
            if let Ok(mut mix) = self.source.try_lock() {
                for sample in &mut self.block {
                    *sample = mix.next().unwrap_or(0.);
                }
            } else {
                self.block.fill(0.);
            }
            if let Some(signal) = &self.signal {
                if self
                    .block
                    .iter()
                    .any(|sample| sample.is_finite() && sample.abs() > 0.0001)
                {
                    signal.store(true, Ordering::Relaxed);
                    self.signal = None;
                }
            }
            self.index = 0;
        }
        self.index += 1;
        Some(self.block[self.index - 1])
    }
}

impl Source for MixFeed {
    fn current_span_len(&self) -> Option<usize> {
        None
    }
    fn channels(&self) -> ChannelCount {
        ChannelCount::new(2).unwrap()
    }
    fn sample_rate(&self) -> SampleRate {
        SampleRate::new(RATE).unwrap()
    }
    fn total_duration(&self) -> Option<Duration> {
        None
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn default_changes_and_unplug_do_not_erase_the_preference() {
        let devices = ["a", "b"].map(|id| Endpoint {
            id: id.into(),
            label: "USB".into(),
        });
        assert_eq!(candidates(&devices, SYSTEM, Some("a")), ["a"]);
        assert_eq!(candidates(&devices, SYSTEM, Some("b")), ["b"]);
        assert_eq!(candidates(&devices, "b", Some("a")), ["b", "a"]);
        assert_eq!(candidates(&devices[..1], "b", Some("a")), ["a"]);
        assert_eq!(candidates(&devices, "b", Some("b")), ["b"]);
        assert!(candidates(&[], "b", None).is_empty());
    }

    #[test]
    fn a_new_sink_continues_playback_and_accepts_new_tracks_after_idle() {
        let channels = ChannelCount::new(2).unwrap();
        let rate = SampleRate::new(RATE).unwrap();
        let (mixer, source) = mixer(channels, rate);
        let shared = Arc::new(Mutex::new(source));
        mixer.add(rodio::buffer::SamplesBuffer::new(
            channels,
            rate,
            (0..512).map(|i| i as f32 / 512.).collect::<Vec<_>>(),
        ));
        let mut first = MixFeed::new(shared.clone());
        let signal = Arc::new(AtomicBool::default());
        first.signal = Some(signal.clone());
        assert_eq!(first.nth(255), Some(255. / 512.));
        assert!(signal.load(Ordering::Relaxed));
        drop(first);
        let mut second = MixFeed::new(shared);
        assert_eq!(second.next(), Some(0.5));
        assert_eq!(second.nth(510), Some(0.));
        mixer.add(rodio::buffer::SamplesBuffer::new(
            channels,
            rate,
            vec![0.25, 0.25],
        ));
        assert_eq!(second.next(), Some(0.25));
    }
}
