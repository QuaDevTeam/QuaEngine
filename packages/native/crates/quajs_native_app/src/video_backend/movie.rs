//! AVC samples are decoded on demand from mounted package bytes. A seek starts
//! at a sync sample, and each render tick has a bounded decode budget.
use super::{DecodedVideoFrame, VideoBackendStreamState};
use mp4::{Mp4Reader, TrackType};
use openh264::{
    decoder::{DecodeOptions, Decoder, Flush},
    formats::YUVSource,
};
use std::{fmt, io::Cursor, sync::Arc};

pub(super) struct Movie {
    reader: Mp4Reader<Cursor<Arc<[u8]>>>,
    track: u32,
    decoder: Decoder,
    header: Vec<u8>,
    nal_length: usize,
    times: Vec<f64>,
    pub duration_ms: f64,
    next_sample: u32,
    last_output: usize,
    #[cfg(feature = "native-audio-rodio")]
    audio: Option<MovieAudio>,
}

impl fmt::Debug for Movie {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        f.debug_struct("Movie")
            .field("track", &self.track)
            .finish_non_exhaustive()
    }
}

impl Movie {
    pub fn open(bytes: &[u8], stream: &VideoBackendStreamState) -> Option<Self> {
        let bytes: Arc<[u8]> = Arc::from(bytes);
        let reader = Mp4Reader::read_header(Cursor::new(bytes.clone()), bytes.len() as u64).ok()?;
        let track = reader
            .tracks()
            .values()
            .find(|t| t.trak.mdia.minf.stbl.stsd.avc1.is_some())?;
        let avcc = &track.trak.mdia.minf.stbl.stsd.avc1.as_ref()?.avcc;
        let count = track.sample_count() as usize;
        let scale = track.timescale();
        if !(1..=2_000_000).contains(&count)
            || scale == 0
            || u32::from(track.width()) * u32::from(track.height()) > 8_847_360
        {
            return None;
        }
        let mut header = Vec::new();
        for nal in avcc
            .sequence_parameter_sets
            .iter()
            .chain(&avcc.picture_parameter_sets)
        {
            header.extend_from_slice(&[0, 0, 0, 1]);
            header.extend_from_slice(&nal.bytes);
        }
        let mut times = Vec::with_capacity(count);
        let mut timestamp: u64 = 0;
        for run in &track.trak.mdia.minf.stbl.stts.entries {
            if run.sample_delta == 0 || run.sample_count as usize > count - times.len() {
                return None;
            }
            for _ in 0..run.sample_count {
                times.push(timestamp as f64 * 1000.0 / f64::from(scale));
                timestamp += u64::from(run.sample_delta);
            }
        }
        if times.len() != count {
            return None;
        }
        if let Some(offsets) = &track.trak.mdia.minf.stbl.ctts {
            let mut pos = 0;
            for run in &offsets.entries {
                let end = pos + run.sample_count as usize;
                for time in times.get_mut(pos..end)? {
                    *time += f64::from(run.sample_offset) * 1000.0 / f64::from(scale);
                }
                pos = end;
            }
            if pos != count {
                return None;
            }
            times.sort_unstable_by(f64::total_cmp);
            let origin = times[0];
            for time in &mut times {
                *time -= origin;
            }
        }
        let duration_ms = timestamp as f64 * 1000.0 / f64::from(scale);
        #[cfg(feature = "native-audio-rodio")]
        let audio = if reader
            .tracks()
            .values()
            .any(|t| t.track_type().ok() == Some(TrackType::Audio))
        {
            MovieAudio::new(bytes, stream)
        } else {
            None
        };
        #[cfg(not(feature = "native-audio-rodio"))]
        let _ = (stream, TrackType::Audio);
        Some(Self {
            track: track.track_id(),
            nal_length: usize::from(avcc.length_size_minus_one & 3) + 1,
            reader,
            decoder: Decoder::new().ok()?,
            header,
            times,
            duration_ms,
            next_sample: 1,
            last_output: 0,
            #[cfg(feature = "native-audio-rodio")]
            audio,
        })
    }

    pub fn index_at(&self, position_ms: f64) -> usize {
        self.times
            .partition_point(|time| *time <= position_ms)
            .saturating_sub(1)
    }

    pub fn frame(&mut self, index: usize) -> Result<Option<DecodedVideoFrame>, ()> {
        let wanted = index as u32 + 1;
        if index < self.last_output || wanted > self.next_sample.saturating_add(12) {
            let track = &self.reader.tracks()[&self.track];
            let key = track
                .trak
                .mdia
                .minf
                .stbl
                .stss
                .as_ref()
                .map_or(wanted, |ss| {
                    let pos = ss.entries.partition_point(|n| *n <= wanted);
                    pos.checked_sub(1).map_or(1, |i| ss.entries[i])
                });
            if index < self.last_output || key > self.next_sample {
                self.decoder = Decoder::new().map_err(|_| ())?;
                self.next_sample = key;
                self.last_output = key.saturating_sub(1) as usize;
            }
        }
        for _ in 0..12 {
            let mut packet = Vec::new();
            let draining = self.next_sample as usize > self.times.len();
            if !draining {
                let sample = self
                    .reader
                    .read_sample(self.track, self.next_sample)
                    .map_err(|_| ())?
                    .ok_or(())?;
                self.next_sample += 1;
                if sample.is_sync {
                    packet.extend_from_slice(&self.header);
                }
                let mut data = &sample.bytes[..];
                while !data.is_empty() {
                    let (prefix, rest) = data.split_at_checked(self.nal_length).ok_or(())?;
                    let size = prefix
                        .iter()
                        .fold(0usize, |n, b| (n << 8) | usize::from(*b));
                    let (nal, rest) = rest.split_at_checked(size).ok_or(())?;
                    packet.extend_from_slice(&[0, 0, 0, 1]);
                    packet.extend_from_slice(nal);
                    data = rest;
                }
            }
            let options = DecodeOptions::new().flush_after_decode(if draining {
                Flush::Flush
            } else {
                Flush::NoFlush
            });
            let decoded = self
                .decoder
                .decode_with_options(&packet, options)
                .map_err(|error| {
                    log::debug!("AVC sample {}: {error}", self.next_sample.saturating_sub(1));
                })?;
            if draining && decoded.is_none() {
                return Ok(None);
            }
            if let Some(yuv) = decoded {
                let frame_index = self.last_output;
                self.last_output += 1;
                if frame_index >= index {
                    let (width, height) = yuv.dimensions();
                    let pixels = width
                        .checked_mul(height)
                        .filter(|p| *p <= 8_847_360)
                        .ok_or(())?;
                    let mut rgba = vec![0; pixels * 4];
                    yuv.write_rgba8(&mut rgba);
                    return Ok(Some(DecodedVideoFrame {
                        width: width as u32,
                        height: height as u32,
                        rgba,
                        duration_ms: 0.0,
                    }));
                }
            }
        }
        Ok(None)
    }

    pub fn project_audio(&mut self, stream: &VideoBackendStreamState, seek: Option<f64>) {
        #[cfg(feature = "native-audio-rodio")]
        if let Some(audio) = &self.audio {
            audio.project(stream, seek);
        }
        let _ = (stream, seek);
    }

    pub fn position(&self) -> Option<f64> {
        #[cfg(feature = "native-audio-rodio")]
        if let Some(audio) = &self.audio {
            if !audio.player.empty() {
                return Some(audio.player.get_pos().as_secs_f64() * 1000.0);
            }
        }
        None
    }
}

#[cfg(feature = "native-audio-rodio")]
struct MovieAudio {
    player: rodio::Player,
    _output: rodio::MixerDeviceSink,
}

#[cfg(feature = "native-audio-rodio")]
impl MovieAudio {
    fn new(bytes: Arc<[u8]>, stream: &VideoBackendStreamState) -> Option<Self> {
        let mut output = rodio::DeviceSinkBuilder::open_default_sink().ok()?;
        output.log_on_drop(false);
        let player = rodio::Player::connect_new(output.mixer());
        player.pause();
        if stream.looped {
            let source = rodio::Decoder::new_looped(Cursor::new(bytes)).ok()?;
            player.append(crate::audio_backend::output::OutputSource::new(source));
        } else {
            let source = rodio::Decoder::try_from(Cursor::new(bytes)).ok()?;
            player.append(crate::audio_backend::output::OutputSource::new(source));
        }
        let result = Self {
            player,
            _output: output,
        };
        result.project(stream, stream.seek_ms.or(stream.offset_ms));
        Some(result)
    }
    fn project(&self, stream: &VideoBackendStreamState, seek: Option<f64>) {
        self.player.set_speed(stream.playback_rate);
        self.player
            .set_volume(if stream.muted { 0.0 } else { stream.volume });
        if let Some(ms) = seek {
            let _ = self
                .player
                .try_seek(std::time::Duration::from_secs_f64(ms / 1000.0));
        }
        if stream.paused {
            self.player.pause();
        } else {
            self.player.play();
        }
    }
}
