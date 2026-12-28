use std::collections::{BTreeMap, BTreeSet};

use ab_glyph::{point, Font, FontArc, FontVec, GlyphId, PxScale, ScaleFont, VariableFont};
use quajs_wgpu_renderer::fonts::{
    FontBackendAssetLoad, FontBackendAtlasFaceLayout, FontBackendAtlasGlyph,
    FontBackendAtlasLayout, FontBackendAtlasTexture, FontBackendCommandKind,
    FontBackendCommandPlan, FontBackendFaceState, FontBackendShapingFace, NativeFontBackend,
    NativeFontBackendResult, NATIVE_BITMAP_FONT_FAMILY,
};
use quajs_wgpu_renderer::frame::PreparedNativeFrame;
use quajs_wgpu_renderer::render_graph::{
    DrawCommandParams, TextOverflowDrawParam, TextTransformDrawParam, UiControlPartsDrawParam,
};
use quajs_wgpu_renderer::resources::ResourceId;

/// Fallback raster size when a frame has not yet told us which sizes it needs.
const RASTER_SCALE: f32 = 64.0;
const GLYPH_ATLAS_COLUMNS: usize = 16;
const MAX_DECODED_FONT_BYTES: usize = 64 * 1024 * 1024;

/// Smallest and largest raster bucket we will build. Below ~6px there is no
/// glyph detail left to preserve; above 320px a single atlas row gets huge.
const MIN_RASTER_BUCKET: f32 = 6.0;
const MAX_RASTER_BUCKET: f32 = 320.0;

/// Per-family bucket cap. Buckets are cheap individually but a resizing window
/// walks through many sizes, so the least-recently-drawn one is evicted.
const MAX_BUCKETS_PER_FAMILY: usize = 8;

/// Quantizes a physical font size onto a coarse ladder.
///
/// Glyphs are rasterized at the bucket size and drawn at `font_size / bucket`,
/// so the goal is to keep that ratio near 1.0. Rounding **up** means the draw
/// always minifies slightly rather than magnifying, which stays sharp under the
/// linear sampler; magnification is what makes text look soft.
///
/// The step widens with size because a fixed step would produce far more
/// buckets than the eye can tell apart at large sizes: worst-case error is
/// ~1 step, i.e. under 7% at every tier.
fn font_raster_bucket(physical_font_size: f32) -> u32 {
    let size = if physical_font_size.is_finite() {
        physical_font_size.clamp(MIN_RASTER_BUCKET, MAX_RASTER_BUCKET)
    } else {
        RASTER_SCALE
    };
    let step = if size <= 32.0 {
        2.0
    } else if size <= 64.0 {
        4.0
    } else if size <= 128.0 {
        8.0
    } else {
        16.0
    };
    (((size / step).ceil() * step) as u32).max(MIN_RASTER_BUCKET as u32)
}

/// Atlas cell geometry for a raster size.
///
/// These were hardcoded at 80/6 for the old fixed 64px atlas; deriving them
/// keeps that exact pairing at `raster == 64` while letting a 12px bucket use a
/// ~17px cell instead of wasting a 80px one. Padding must scale too, otherwise
/// neighbouring glyphs bleed into each other under linear filtering.
fn glyph_cell_metrics(raster: f32) -> (usize, usize) {
    let padding = ((raster * 0.09375).ceil() as usize).max(2);
    // Cell stride includes both the glyph area and padding on both sides.
    // ceil(raster * 1.25) reproduces the original GLYPH_CELL_SIZE=80 for
    // raster=64; padding is a sub-region of the cell, NOT added on top of it.
    let cell = (raster * 1.25).ceil() as usize;
    (cell, padding)
}

/// Pixel scale at which one em measures `raster` px, i.e. CSS font-size
/// semantics. `PxScale::from(raster)` would instead pin the
/// ascender-to-descender span, which for CJK faces is ~1.4 em and silently
/// renders every glyph ~30% smaller than the same font-size on the Web.
fn em_px_scale(font: &FontArc, raster: f32) -> PxScale {
    let units_per_em = font
        .units_per_em()
        .unwrap_or_else(|| font.height_unscaled());
    if units_per_em > 0.0 {
        PxScale::from(raster * font.height_unscaled() / units_per_em)
    } else {
        PxScale::from(raster)
    }
}

/// Atlas identity: one texture per font family *and* raster bucket.
type FontAtlasKey = (String, u32);

fn font_family_bucket_resource_id(family: &str, bucket: u32) -> ResourceId {
    ResourceId::new(format!("fonts:{family}@{bucket}"))
}

#[derive(Debug, Default)]
pub(crate) struct SimpleNativeFontAtlasBackend {
    loaded_assets: BTreeMap<String, FontBackendAssetLoad>,
    active_faces: BTreeMap<String, FontBackendFaceState>,
    active_atlas_resources: BTreeMap<FontAtlasKey, ResourceId>,
    pending_atlases: Vec<FontBackendAtlasTexture>,
    pending_releases: Vec<ResourceId>,
    requested_glyphs: BTreeMap<FontAtlasKey, BTreeSet<char>>,
    // Only the most recent request per bucket is retained. Dynamic HUD strings
    // are not a font resource and must not accumulate for the lifetime of a game.
    recent_texts: BTreeMap<FontAtlasKey, BTreeSet<String>>,
    requested_shaped_glyphs: BTreeMap<FontAtlasKey, BTreeMap<String, BTreeSet<u32>>>,
    shaping_faces: BTreeMap<String, FontBackendShapingFace>,
    raster_faces: BTreeMap<String, FontArc>,
    prewarm_texts: BTreeSet<String>,
    /// Frame ordinal of the last draw that requested each bucket, used to pick
    /// an eviction victim once `MAX_BUCKETS_PER_FAMILY` is exceeded.
    bucket_last_used: BTreeMap<FontAtlasKey, u64>,
    frame_ordinal: u64,
}

impl SimpleNativeFontAtlasBackend {
    pub(crate) fn new() -> Self {
        Self::default()
    }
}

impl NativeFontBackend for SimpleNativeFontAtlasBackend {
    fn wants_font_asset_loads(&self) -> bool {
        true
    }

    fn apply_font_asset_loads(
        &mut self,
        loads: &[FontBackendAssetLoad],
    ) -> NativeFontBackendResult {
        for load in loads {
            let Some(bytes) = decode_font_asset_bytes(&load.bytes) else {
                continue;
            };
            let mut load = load.clone();
            load.bytes = bytes;
            self.loaded_assets.insert(load.face_id.clone(), load);
        }
        Ok(())
    }

    fn apply_font_commands(&mut self, plan: &FontBackendCommandPlan) -> NativeFontBackendResult {
        for command in &plan.commands {
            let Some(face) = &command.face else {
                continue;
            };
            match command.kind {
                FontBackendCommandKind::LoadFace => self.load_face(face),
                FontBackendCommandKind::ActivateFace => {}
                FontBackendCommandKind::ReleaseFace => self.release_face(face),
            }
        }
        Ok(())
    }

    fn prewarm_texts(&mut self, texts: &[String]) -> NativeFontBackendResult {
        // The font and physical size are known only at frame preparation.
        // Do not copy dialogue glyphs into unrelated title/menu atlases.
        self.prewarm_texts = texts
            .iter()
            .filter(|text| !text.is_empty())
            .cloned()
            .collect();
        Ok(())
    }

    fn prepare_frame_text(&mut self, frame: &PreparedNativeFrame) -> NativeFontBackendResult {
        // Draw commands carry logical font sizes; the atlas must be rasterized
        // at the *physical* size the glyph will occupy, or the sampler has to
        // minify/magnify and the text loses its edges.
        let physical_scale = frame.graph.layout.physical_scale as f32;
        let physical_scale = if physical_scale.is_finite() && physical_scale > 0.0 {
            physical_scale
        } else {
            1.0
        };
        self.frame_ordinal = self.frame_ordinal.saturating_add(1);

        let mut requested_glyphs = BTreeMap::<FontAtlasKey, BTreeSet<char>>::new();
        let mut requested_texts = BTreeMap::<FontAtlasKey, BTreeSet<String>>::new();
        // Popup and optimistic control labels are copied from their value
        // command during submission, after the font atlas has been uploaded.
        let mut alternatives = BTreeMap::<&str, Vec<&str>>::new();
        for control in frame
            .graph
            .commands()
            .iter()
            .filter_map(|c| c.control.as_ref())
        {
            let Some(parts) = &control.parts else {
                continue;
            };
            let value_id = match parts {
                UiControlPartsDrawParam::Select {
                    value_command_id,
                    chevron_command_id,
                } => {
                    alternatives
                        .entry(chevron_command_id)
                        .or_default()
                        .extend(["^", "v"]);
                    value_command_id
                }
                UiControlPartsDrawParam::Switch {
                    value_command_id, ..
                }
                | UiControlPartsDrawParam::Range {
                    value_command_id, ..
                } => value_command_id,
            };
            alternatives.entry(value_id).or_default().extend(
                control
                    .control
                    .options()
                    .iter()
                    .map(|option| option.label.as_str()),
            );
        }
        for command in frame.graph.commands() {
            let requests: Vec<_> = match &command.params {
                DrawCommandParams::Text(params) => {
                    let request = |text| {
                        (
                            text,
                            params.font_family.as_slice(),
                            params.text_transform,
                            params.font_size,
                            params.text_overflow,
                        )
                    };
                    let mut requests = vec![request(params.text.as_str())];
                    if let Some(labels) = alternatives.get(command.id.as_str()) {
                        requests.extend(labels.iter().copied().map(request));
                    }
                    if let Some(inline) = &params.inline {
                        requests.extend(
                            inline
                                .blocks
                                .iter()
                                .flat_map(|block| {
                                    std::iter::once(("", &block.style)).chain(
                                        block
                                            .runs
                                            .iter()
                                            .map(|run| (run.text.as_str(), &run.style)),
                                    )
                                })
                                .map(|(text, style)| {
                                    (
                                        text,
                                        style.font_family.as_slice(),
                                        params.text_transform,
                                        style.font_size,
                                        params.text_overflow,
                                    )
                                }),
                        );
                    }
                    requests
                }
                DrawCommandParams::UiButton(params) => vec![(
                    params.label.as_str(),
                    params.font_family.as_slice(),
                    params.text_transform,
                    params.font_size,
                    params.text_overflow,
                )],
                _ => continue,
            };
            for (text, families, transform, font_size, overflow) in requests {
                let Some(family) = self.resolve_family(families) else {
                    continue;
                };
                let bucket = font_raster_bucket(font_size as f32 * physical_scale);
                let key = (family, bucket);
                let text = transform_text(text, transform);
                self.bucket_last_used
                    .insert(key.clone(), self.frame_ordinal);
                requested_glyphs
                    .entry(key.clone())
                    .or_default()
                    .extend(text.chars().filter(|character| !character.is_control()));
                if !text.is_empty() || command.id == "dialogue:text" {
                    let texts = requested_texts.entry(key).or_default();
                    // The line breaker measures spaces between two of these.
                    if matches!(&command.params, DrawCommandParams::Text(p) if p.role == "ui-text-run")
                    {
                        texts.insert("x".into());
                    }
                    texts.insert(text);
                    if command.id == "dialogue:text"
                        && matches!(&command.params, DrawCommandParams::Text(params) if params.inline.is_none())
                    {
                        texts.extend(
                            self.prewarm_texts
                                .iter()
                                .map(|text| transform_text(text, transform)),
                        );
                    }
                    if overflow == TextOverflowDrawParam::Ellipsis {
                        texts.insert("…".into());
                    }
                }
            }
        }

        let mut touched_families = BTreeSet::<String>::new();
        for key in requested_glyphs
            .keys()
            .chain(requested_texts.keys())
            .cloned()
            .collect::<BTreeSet<_>>()
        {
            let texts = requested_texts.remove(&key).unwrap_or_default();
            if self.merge_requested_texts(&key.0, key.1, &texts) {
                self.rebuild_bucket_atlas(&key.0, key.1);
            }
            touched_families.insert(key.0);
        }
        for family in touched_families {
            self.evict_stale_buckets(&family);
        }
        Ok(())
    }

    fn drain_font_atlas_textures(&mut self) -> Vec<FontBackendAtlasTexture> {
        std::mem::take(&mut self.pending_atlases)
    }

    fn drain_font_atlas_texture_releases(&mut self) -> Vec<ResourceId> {
        std::mem::take(&mut self.pending_releases)
    }
}

fn decode_font_asset_bytes(bytes: &[u8]) -> Option<Vec<u8>> {
    if bytes.len() > MAX_DECODED_FONT_BYTES {
        return None;
    }
    match bytes.get(..4) {
        Some(b"wOFF") => decode_webfont(bytes, wuff::decompress_woff1),
        Some(b"wOF2") => decode_webfont(bytes, wuff::decompress_woff2),
        _ => Some(bytes.to_vec()),
    }
}

fn decode_webfont(
    bytes: &[u8],
    decode: impl FnOnce(&[u8]) -> Result<Vec<u8>, wuff::WuffErr>,
) -> Option<Vec<u8>> {
    let declared_size = bytes
        .get(16..20)
        .and_then(|size| <[u8; 4]>::try_from(size).ok())
        .map(u32::from_be_bytes)? as usize;
    if declared_size == 0 || declared_size > MAX_DECODED_FONT_BYTES {
        return None;
    }
    let decoded = decode(bytes).ok()?;
    (decoded.len() == declared_size).then_some(decoded)
}

impl SimpleNativeFontAtlasBackend {
    fn load_face(&mut self, face: &FontBackendFaceState) {
        let Some(load) = self.loaded_assets.get(&face.id) else {
            return;
        };
        let Some(font) = font_arc_for_face(load, face) else {
            return;
        };
        self.raster_faces.insert(face.id.clone(), font);
        if let Some(shaping) = FontBackendShapingFace::new(load.bytes.clone(), 0) {
            self.shaping_faces.insert(
                face.id.clone(),
                shaping.with_settings(
                    face.feature_settings.as_deref(),
                    face.variation_settings.as_deref(),
                ),
            );
        }
        self.active_faces.insert(face.id.clone(), face.clone());
        let buckets = self.family_buckets(&face.family);
        for bucket in buckets {
            let key = (face.family.clone(), bucket);
            let seeds = self.recent_texts.remove(&key).unwrap_or_default();
            self.requested_shaped_glyphs
                .entry(key)
                .or_default()
                .remove(&face.id);
            self.merge_requested_texts(&face.family, bucket, &seeds);
            self.rebuild_bucket_atlas(&face.family, bucket);
        }
    }

    fn release_face(&mut self, face: &FontBackendFaceState) {
        self.loaded_assets.remove(&face.id);
        self.shaping_faces.remove(&face.id);
        self.raster_faces.remove(&face.id);
        for glyphs in self.requested_shaped_glyphs.values_mut() {
            glyphs.remove(&face.id);
        }
        let family = self
            .active_faces
            .remove(&face.id)
            .map(|active| active.family)
            .unwrap_or_else(|| face.family.clone());
        if self
            .active_faces
            .values()
            .any(|active| active.family == family)
        {
            for bucket in self.family_buckets(&family) {
                self.rebuild_bucket_atlas(&family, bucket);
            }
        } else {
            for bucket in self.family_buckets(&family) {
                let key = (family.clone(), bucket);
                self.requested_glyphs.remove(&key);
                self.recent_texts.remove(&key);
                self.requested_shaped_glyphs.remove(&key);
                self.bucket_last_used.remove(&key);
                self.release_bucket_atlas(&family, bucket);
            }
        }
    }

    /// Raster buckets this family currently tracks, in ascending size order.
    fn family_buckets(&self, family: &str) -> Vec<u32> {
        self.requested_glyphs
            .keys()
            .chain(self.recent_texts.keys())
            .chain(self.active_atlas_resources.keys())
            .filter(|(candidate, _)| candidate == family)
            .map(|(_, bucket)| *bucket)
            .collect::<BTreeSet<_>>()
            .into_iter()
            .collect()
    }

    fn rebuild_bucket_atlas(&mut self, family: &str, bucket: u32) {
        let key = (family.to_string(), bucket);
        let faces = self.loaded_family_faces(family);
        let Some(characters) = self.requested_glyphs.get(&key) else {
            return;
        };
        let texts = self.recent_texts.get(&key).cloned().unwrap_or_default();
        if faces.is_empty() {
            self.release_bucket_atlas(family, bucket);
            return;
        }
        let mut atlas = rasterize_font_family(
            family,
            bucket,
            &faces,
            characters,
            &texts,
            self.requested_shaped_glyphs
                .get(&key)
                .unwrap_or(&BTreeMap::new()),
            self.default_family().as_deref() == Some(family),
        );
        let metadata = package_metadata_for_loaded_faces(&faces);
        atlas.owner_package_id = metadata.owner_package_id;
        atlas.required_package_ids = metadata.required_package_ids;
        log::debug!(
            "rebuilt font atlas {} ({}x{}, {} glyphs, {} shaping texts)",
            atlas.resource_id.as_str(),
            atlas.width,
            atlas.height,
            characters.len(),
            texts.len()
        );
        self.active_atlas_resources
            .insert(key, atlas.resource_id.clone());
        // Only the newest bitmap can be uploaded for a resource. A second
        // face activation may rebuild this bucket before the host drains it.
        self.pending_atlases
            .retain(|pending| pending.resource_id != atlas.resource_id);
        self.pending_atlases.push(atlas);
    }

    fn merge_requested_texts(
        &mut self,
        family: &str,
        bucket: u32,
        texts: &BTreeSet<String>,
    ) -> bool {
        let key = (family.to_string(), bucket);
        let previous = self.recent_texts.get(&key);
        let new_texts = texts
            .iter()
            .filter(|text| previous.is_none_or(|old| !old.contains(*text)))
            .cloned()
            .collect::<BTreeSet<_>>();
        let characters = texts
            .iter()
            .flat_map(|text| text.chars())
            .filter(|character| !character.is_control())
            .collect::<BTreeSet<_>>();
        // Large title sizes must not retain as many old glyphs as body text.
        // This is a history budget; all glyphs in the current frame stay present.
        let (cell, _) = glyph_cell_metrics(bucket as f32);
        let retained_glyphs = (16 * 1024 * 1024 / (cell * cell * 4)).clamp(16, 2048);
        if self.requested_glyphs.get(&key).is_some_and(|known| {
            characters.difference(known).next().is_some()
                && known.len() + characters.difference(known).count() > retained_glyphs
        }) {
            self.requested_glyphs.remove(&key);
            self.requested_shaped_glyphs.remove(&key);
        }
        let new_bucket = !self.requested_glyphs.contains_key(&key);
        let glyphs = self.requested_glyphs.entry(key.clone()).or_default();
        let mut changed = new_bucket
            || characters
                .iter()
                .any(|character| !glyphs.contains(character));
        glyphs.extend(characters);
        // A new run may use contextual/ligature glyphs even when all its
        // Unicode characters already exist. Rebuild only for missing glyph IDs,
        // so changing numeric counters does not cause repeated atlas uploads.
        let requested = self.requested_shaped_glyphs.entry(key.clone()).or_default();
        for face in self
            .active_faces
            .values()
            .filter(|face| face.family == family)
        {
            let Some(shaping) = self.shaping_faces.get(&face.id) else {
                continue;
            };
            let ids = collect_shaped_glyph_ids(
                shaping,
                if new_bucket { texts } else { &new_texts },
                bucket as f32,
            );
            let known = requested.entry(face.id.clone()).or_default();
            changed |= ids.iter().any(|id| !known.contains(id));
            known.extend(ids);
        }
        self.recent_texts.insert(key, texts.clone());
        changed
    }

    /// Drops the least-recently-requested buckets once a family exceeds
    /// `MAX_BUCKETS_PER_FAMILY`, so a long resize drag cannot grow the atlas
    /// set without bound.
    fn evict_stale_buckets(&mut self, family: &str) {
        let mut buckets = self
            .active_atlas_resources
            .keys()
            .filter(|(candidate, _)| candidate == family)
            .map(|(_, bucket)| *bucket)
            .collect::<Vec<_>>();
        if buckets.len() <= MAX_BUCKETS_PER_FAMILY {
            return;
        }
        buckets.sort_by_key(|bucket| {
            self.bucket_last_used
                .get(&(family.to_string(), *bucket))
                .copied()
                .unwrap_or(0)
        });
        let evict_count = buckets.len() - MAX_BUCKETS_PER_FAMILY;
        for bucket in buckets.into_iter().take(evict_count) {
            let key = (family.to_string(), bucket);
            log::debug!("evicting stale font atlas bucket {family}@{bucket}");
            self.requested_glyphs.remove(&key);
            self.recent_texts.remove(&key);
            self.requested_shaped_glyphs.remove(&key);
            self.bucket_last_used.remove(&key);
            self.release_bucket_atlas(family, bucket);
        }
    }

    fn loaded_family_faces(&self, family: &str) -> Vec<LoadedFontFace> {
        let mut faces = self
            .active_faces
            .values()
            .filter(|face| face.family == family)
            .filter_map(|face| {
                let load = self.loaded_assets.get(&face.id)?;
                let font = self.raster_faces.get(&face.id)?.clone();
                Some(LoadedFontFace {
                    face: face.clone(),
                    shaping: self.shaping_faces.get(&face.id).cloned(),
                    font,
                    owner_package_id: load
                        .package_id
                        .clone()
                        .or_else(|| single_package_candidate(face)),
                })
            })
            .collect::<Vec<_>>();
        faces.sort_by(|left, right| {
            left.face
                .order
                .cmp(&right.face.order)
                .then_with(|| left.face.id.cmp(&right.face.id))
        });
        faces
    }

    fn release_bucket_atlas(&mut self, family: &str, bucket: u32) {
        let Some(resource_id) = self
            .active_atlas_resources
            .remove(&(family.to_string(), bucket))
        else {
            return;
        };
        // Host sync processes releases before uploads. Cancel the queued
        // bitmap too, otherwise an evicted atlas is resurrected without an owner.
        self.pending_atlases
            .retain(|atlas| atlas.resource_id != resource_id);
        if !self.pending_releases.contains(&resource_id) {
            self.pending_releases.push(resource_id);
        }
    }

    fn default_family(&self) -> Option<String> {
        self.active_faces
            .values()
            .min_by_key(|face| (face.order, face.id.as_str()))
            .map(|face| face.family.clone())
    }

    fn resolve_family(&self, requested: &[String]) -> Option<String> {
        if requested
            .iter()
            .any(|family| family == NATIVE_BITMAP_FONT_FAMILY)
        {
            return None;
        }
        requested
            .iter()
            .find(|family| {
                self.active_faces
                    .values()
                    .any(|face| face.family.as_str() == family.as_str())
            })
            .cloned()
            .or_else(|| self.default_family())
    }
}

#[derive(Clone)]
struct LoadedFontFace {
    face: FontBackendFaceState,
    font: FontArc,
    shaping: Option<FontBackendShapingFace>,
    owner_package_id: Option<String>,
}

#[derive(Default)]
struct FontAtlasPackageMetadata {
    owner_package_id: Option<String>,
    required_package_ids: BTreeSet<String>,
}

fn rasterize_font_family(
    family: &str,
    bucket: u32,
    faces: &[LoadedFontFace],
    characters: &BTreeSet<char>,
    texts: &BTreeSet<String>,
    requested_shaped_glyphs: &BTreeMap<String, BTreeSet<u32>>,
    is_default: bool,
) -> FontBackendAtlasTexture {
    // Derived from the bucket rather than passed separately, so the resource id
    // and the layout's `raster_size` can never disagree.
    let raster = bucket as f32;
    let shaping_faces = faces
        .iter()
        .map(|loaded| {
            loaded
                .shaping
                .clone()
                .or_else(|| FontBackendShapingFace::new(loaded.font.font_data().to_vec(), 0))
                .map(|shaping| {
                    shaping.with_settings(
                        loaded.face.feature_settings.as_deref(),
                        loaded.face.variation_settings.as_deref(),
                    )
                })
        })
        .collect::<Vec<_>>();
    let shaped_glyph_ids = shaping_faces
        .iter()
        .enumerate()
        .map(|(index, face)| {
            let mut ids = requested_shaped_glyphs
                .get(&faces[index].face.id)
                .cloned()
                .unwrap_or_default();
            if let Some(face) = face {
                ids.extend(collect_shaped_glyph_ids(face, texts, raster));
            }
            ids
        })
        .collect::<Vec<_>>();
    let character_keys = characters
        .iter()
        .copied()
        .map(|character| (character, family_glyph_key(faces, character)))
        .collect::<BTreeMap<_, _>>();
    let mut keys = character_keys.values().copied().collect::<BTreeSet<_>>();
    for (face_index, glyph_ids) in shaped_glyph_ids.iter().enumerate() {
        keys.extend(
            glyph_ids
                .iter()
                .copied()
                .map(|glyph_id| RasterGlyphKey::Face {
                    face_index,
                    glyph_id,
                }),
        );
    }

    let (cell_size, cell_padding) = glyph_cell_metrics(raster);
    let rows = keys.len().div_ceil(GLYPH_ATLAS_COLUMNS).max(1);
    // A strut-only bucket still carries metrics, but needs no glyph bitmap.
    let (width, height) = if keys.is_empty() {
        (1, 1)
    } else {
        (
            (GLYPH_ATLAS_COLUMNS * cell_size) as u32,
            (rows * cell_size) as u32,
        )
    };
    let mut rgba = vec![0; width as usize * height as usize * 4];
    let mut rasterized = BTreeMap::new();

    for (index, key) in keys.into_iter().enumerate() {
        let cell_x = (index % GLYPH_ATLAS_COLUMNS) * cell_size + cell_padding;
        let cell_y = (index / GLYPH_ATLAS_COLUMNS) * cell_size + cell_padding;
        let glyph = match key {
            RasterGlyphKey::Face {
                face_index,
                glyph_id,
            } => rasterize_font_glyph(
                &faces[face_index].font,
                GlyphId(glyph_id as u16),
                cell_x,
                cell_y,
                &mut rgba,
                width as usize,
                height as usize,
                raster,
                cell_size,
                cell_padding,
            ),
            RasterGlyphKey::Missing => rasterize_missing_glyph(
                cell_x,
                cell_y,
                &mut rgba,
                width as usize,
                height as usize,
                raster,
            ),
        };
        rasterized.insert(key, glyph);
    }

    let glyphs = character_keys
        .into_iter()
        .filter_map(|(character, key)| Some((character, rasterized.get(&key)?.clone())))
        .collect();
    let face_layouts = shaping_faces
        .into_iter()
        .enumerate()
        .filter_map(|(face_index, shaping_face)| {
            let shaping_face = shaping_face?;
            let glyphs_by_id = shaped_glyph_ids[face_index]
                .iter()
                .filter_map(|glyph_id| {
                    let key = RasterGlyphKey::Face {
                        face_index,
                        glyph_id: *glyph_id,
                    };
                    Some((*glyph_id, rasterized.get(&key)?.clone()))
                })
                .collect();
            Some(FontBackendAtlasFaceLayout {
                face_id: faces[face_index].face.id.clone(),
                style: faces[face_index].face.style.clone(),
                weight: faces[face_index].face.weight.clone(),
                glyphs_by_id,
                shaping_face: Box::new(shaping_face),
            })
        })
        .collect::<Vec<_>>();
    let shaping_face = face_layouts.first().map(|face| {
        (*face.shaping_face)
            .clone()
            .with_atlas_faces(face_layouts.clone())
    });
    let glyphs_by_id = shaped_glyph_ids[0]
        .iter()
        .filter_map(|glyph_id| {
            let key = RasterGlyphKey::Face {
                face_index: 0,
                glyph_id: *glyph_id,
            };
            Some((*glyph_id, rasterized.get(&key)?.clone()))
        })
        .collect();

    let scaled = faces[0].font.as_scaled(em_px_scale(&faces[0].font, raster));
    let resource_id = font_family_bucket_resource_id(family, bucket);
    let layout = FontBackendAtlasLayout {
        resource_id: resource_id.clone(),
        family: family.to_string(),
        raster_size: raster,
        ascent: scaled.ascent(),
        descent: scaled.descent(),
        line_height: scaled.height() + scaled.line_gap(),
        is_default,
        glyphs,
        glyphs_by_id,
        shaping_face,
    };
    FontBackendAtlasTexture::new(resource_id, width, height, rgba).with_layout(layout)
}

fn collect_shaped_glyph_ids(
    face: &FontBackendShapingFace,
    texts: &BTreeSet<String>,
    raster: f32,
) -> BTreeSet<u32> {
    let mut glyph_ids = BTreeSet::new();
    for text in texts {
        let mut variants = BTreeSet::from([text.clone()]);
        variants.extend(text.split_whitespace().map(ToString::to_string));
        for character in text.chars().filter(|character| !character.is_control()) {
            variants.insert(character.to_string());
        }
        for variant in variants {
            if let Some(run) = face.shape(&variant, raster) {
                glyph_ids.extend(
                    run.glyphs
                        .into_iter()
                        .map(|glyph| glyph.glyph_id)
                        .filter(|glyph_id| *glyph_id != 0 && *glyph_id <= u16::MAX as u32),
                );
            }
        }
    }
    glyph_ids
}

fn transform_text(text: &str, transform: TextTransformDrawParam) -> String {
    match transform {
        TextTransformDrawParam::Uppercase => text.to_uppercase(),
        TextTransformDrawParam::Lowercase => text.to_lowercase(),
        TextTransformDrawParam::Capitalize => text
            .split_whitespace()
            .map(|word| {
                let mut characters = word.chars();
                characters
                    .next()
                    .map(|first| first.to_uppercase().collect::<String>() + characters.as_str())
                    .unwrap_or_default()
            })
            .collect::<Vec<_>>()
            .join(" "),
        TextTransformDrawParam::None => text.to_string(),
    }
}

#[derive(Clone, Copy, Debug, PartialEq, Eq, PartialOrd, Ord)]
enum RasterGlyphKey {
    Face { face_index: usize, glyph_id: u32 },
    Missing,
}

fn family_glyph_key(faces: &[LoadedFontFace], character: char) -> RasterGlyphKey {
    faces
        .iter()
        .enumerate()
        .find_map(|(face_index, face)| {
            let glyph_id = face.font.glyph_id(character).0;
            (glyph_id != 0).then_some(RasterGlyphKey::Face {
                face_index,
                glyph_id: u32::from(glyph_id),
            })
        })
        .unwrap_or(RasterGlyphKey::Missing)
}

fn font_arc_for_face(load: &FontBackendAssetLoad, face: &FontBackendFaceState) -> Option<FontArc> {
    let mut font = FontVec::try_from_vec(load.bytes.clone()).ok()?;
    if let Some(settings) = face.variation_settings.as_deref() {
        for variation in settings.split(',').filter_map(parse_variation_axis) {
            font.set_variation(&variation.0, variation.1);
        }
    }
    Some(FontArc::new(font))
}

fn parse_variation_axis(value: &str) -> Option<([u8; 4], f32)> {
    let mut parts = value.trim().split_whitespace();
    let tag = parts.next()?.trim_matches(['\'', '"']).as_bytes();
    let value = parts.next()?.parse().ok()?;
    if tag.len() != 4 || parts.next().is_some() {
        return None;
    }
    Some((tag.try_into().ok()?, value))
}

#[allow(clippy::too_many_arguments)]
fn rasterize_font_glyph(
    font: &FontArc,
    glyph_id: GlyphId,
    cell_x: usize,
    cell_y: usize,
    rgba: &mut [u8],
    atlas_width: usize,
    atlas_height: usize,
    raster: f32,
    cell_size: usize,
    cell_padding: usize,
) -> FontBackendAtlasGlyph {
    let raster_scale = em_px_scale(font, raster);
    let scaled = font.as_scaled(raster_scale);
    let advance = scaled.h_advance(glyph_id);
    let glyph = glyph_id.with_scale_and_position(raster_scale, point(0.0, 0.0));
    let Some(outlined) = font.outline_glyph(glyph) else {
        return empty_glyph(advance, cell_x, cell_y, atlas_width, atlas_height);
    };
    let bounds = outlined.px_bounds();
    let max_size = cell_size.saturating_sub(cell_padding * 2);
    let glyph_width = bounds.width().ceil().max(1.0).min(max_size as f32) as usize;
    let glyph_height = bounds.height().ceil().max(1.0).min(max_size as f32) as usize;
    outlined.draw(|x, y, coverage| {
        let x = x as usize;
        let y = y as usize;
        if x >= glyph_width || y >= glyph_height || coverage <= 0.0 {
            return;
        }
        blend_atlas_pixel(
            rgba,
            atlas_width,
            cell_x + x,
            cell_y + y,
            (coverage.clamp(0.0, 1.0) * 255.0).round() as u8,
        );
    });
    FontBackendAtlasGlyph {
        uv_top_left: [
            cell_x as f32 / atlas_width as f32,
            cell_y as f32 / atlas_height as f32,
        ],
        uv_bottom_right: [
            (cell_x + glyph_width) as f32 / atlas_width as f32,
            (cell_y + glyph_height) as f32 / atlas_height as f32,
        ],
        advance,
        bearing_x: bounds.min.x,
        bearing_y: bounds.min.y,
        width: glyph_width as f32,
        height: glyph_height as f32,
    }
}

fn empty_glyph(
    advance: f32,
    cell_x: usize,
    cell_y: usize,
    atlas_width: usize,
    atlas_height: usize,
) -> FontBackendAtlasGlyph {
    let uv = [
        cell_x as f32 / atlas_width as f32,
        cell_y as f32 / atlas_height as f32,
    ];
    FontBackendAtlasGlyph {
        uv_top_left: uv,
        uv_bottom_right: uv,
        advance,
        bearing_x: 0.0,
        bearing_y: 0.0,
        width: 0.0,
        height: 0.0,
    }
}

fn rasterize_missing_glyph(
    cell_x: usize,
    cell_y: usize,
    rgba: &mut [u8],
    atlas_width: usize,
    atlas_height: usize,
    raster: f32,
) -> FontBackendAtlasGlyph {
    let width = ((raster * 0.55) as usize).max(3);
    let height = ((raster * 0.8) as usize).max(4);
    for y in 0..height {
        for x in 0..width {
            if x < 2 || y < 2 || x + 2 >= width || y + 2 >= height {
                blend_atlas_pixel(rgba, atlas_width, cell_x + x, cell_y + y, 0xff);
            }
        }
    }
    FontBackendAtlasGlyph {
        uv_top_left: [
            cell_x as f32 / atlas_width as f32,
            cell_y as f32 / atlas_height as f32,
        ],
        uv_bottom_right: [
            (cell_x + width) as f32 / atlas_width as f32,
            (cell_y + height) as f32 / atlas_height as f32,
        ],
        advance: width as f32 + 4.0,
        bearing_x: 0.0,
        bearing_y: -(height as f32),
        width: width as f32,
        height: height as f32,
    }
}

fn package_metadata_for_loaded_faces(faces: &[LoadedFontFace]) -> FontAtlasPackageMetadata {
    let mut owners = BTreeSet::new();
    let mut required_package_ids = BTreeSet::new();
    for face in faces {
        required_package_ids.extend(face.face.package_candidates.clone());
        if let Some(owner) = &face.owner_package_id {
            owners.insert(owner.clone());
            required_package_ids.insert(owner.clone());
        }
    }
    let owner_package_id = if owners.len() == 1 {
        owners.iter().next().cloned()
    } else {
        None
    };
    if let Some(owner) = &owner_package_id {
        required_package_ids.remove(owner);
    }
    FontAtlasPackageMetadata {
        owner_package_id,
        required_package_ids,
    }
}

fn blend_atlas_pixel(rgba: &mut [u8], atlas_width: usize, x: usize, y: usize, alpha: u8) {
    let offset = (y * atlas_width + x) * 4;
    let next_alpha = rgba[offset + 3].max(alpha);
    rgba[offset..offset + 4].copy_from_slice(&[0xff, 0xff, 0xff, next_alpha]);
}

fn single_package_candidate(face: &FontBackendFaceState) -> Option<String> {
    if face.package_candidates.len() == 1 {
        face.package_candidates.iter().next().cloned()
    } else {
        None
    }
}

#[cfg(test)]
mod tests {
    use std::path::PathBuf;

    use super::*;
    use quajs_wgpu_renderer::fonts::FontBackendCommand;

    #[test]
    fn undrained_font_uploads_are_coalesced_and_cancelled_on_eviction_and_release() {
        let bytes = std::fs::read(demo_font_path()).expect("demo font bytes");
        let face = demo_face("noto-regular", "400", "fonts/NotoSans-Regular.ttf");
        let mut backend = SimpleNativeFontAtlasBackend::new();
        backend
            .apply_font_asset_loads(&[load(&face, bytes, Some("base.fonts"))])
            .unwrap();
        backend.load_face(&face);
        for cycle in 0..32 {
            let bucket = 16 + cycle;
            backend.merge_requested_texts(&face.family, bucket, &BTreeSet::from(["ABC".into()]));
            backend.rebuild_bucket_atlas(&face.family, bucket);
            backend.rebuild_bucket_atlas(&face.family, bucket);
            backend.evict_stale_buckets(&face.family);
            assert!(backend.pending_atlases.len() <= MAX_BUCKETS_PER_FAMILY);
            assert!(backend.pending_atlases.iter().all(|atlas| backend
                .active_atlas_resources
                .values()
                .any(|id| id == &atlas.resource_id)));
        }
        backend.release_face(&face);
        assert!(backend.drain_font_atlas_textures().is_empty());
        assert!(backend.active_atlas_resources.is_empty());
        assert!(backend.loaded_assets.is_empty());
        assert!(backend.raster_faces.is_empty());
        assert!(backend.shaping_faces.is_empty());
        assert_eq!(backend.drain_font_atlas_texture_releases().len(), 32);
    }

    #[test]
    fn large_raster_buckets_recycle_history_earlier() {
        let mut backend = SimpleNativeFontAtlasBackend::new();
        let old: String = (0x4e00..0x4e00 + 30).filter_map(char::from_u32).collect();
        backend.merge_requested_texts("Title", 320, &BTreeSet::from([old]));
        backend.merge_requested_texts("Title", 320, &BTreeSet::from(["XYZ".into()]));
        assert_eq!(
            backend.requested_glyphs[&("Title".into(), 320)],
            BTreeSet::from(['X', 'Y', 'Z'])
        );
    }

    #[test]
    fn historical_glyphs_are_recycled_but_a_large_current_passage_is_kept() {
        let mut backend = SimpleNativeFontAtlasBackend::new();
        let key = ("CJK".to_string(), 32);
        let old: String = (0x4e00..0x4e00 + 2048).filter_map(char::from_u32).collect();
        backend.merge_requested_texts(&key.0, key.1, &BTreeSet::from([old]));
        let current = BTreeSet::from(["新的一段对白".to_string(), "Latin".to_string()]);
        assert!(backend.merge_requested_texts(&key.0, key.1, &current));
        assert_eq!(
            backend.requested_glyphs[&key],
            current.iter().flat_map(|text| text.chars()).collect()
        );
        let large: String = (0x4e00..0x4e00 + 2100).filter_map(char::from_u32).collect();
        let current = BTreeSet::from([large]);
        assert!(backend.merge_requested_texts(&key.0, key.1, &current));
        assert_eq!(backend.requested_glyphs[&key].len(), 2100);
        assert!(!backend.merge_requested_texts(&key.0, key.1, &current));
    }

    #[test]
    fn dialogue_prewarm_does_not_pollute_existing_title_buckets() {
        let mut backend = SimpleNativeFontAtlasBackend::new();
        let key = ("Title".to_string(), 80);
        backend.merge_requested_texts(&key.0, key.1, &BTreeSet::from(["Title".into()]));
        let previous = backend.requested_glyphs[&key].clone();
        backend.prewarm_texts(&["后续完整对白".into()]).unwrap();
        assert_eq!(backend.requested_glyphs[&key], previous);
        assert!(backend.drain_font_atlas_textures().is_empty());
    }

    #[test]
    fn a_closed_select_prepares_other_popup_labels_in_the_value_font() {
        let mut backend = SimpleNativeFontAtlasBackend::new();
        let mut face = demo_face("output-font", "400", "fonts/NotoSans-Regular.ttf");
        face.family = "Output Font".into();
        backend
            .apply_font_asset_loads(&[load(&face, std::fs::read(demo_font_path()).unwrap(), None)])
            .unwrap();
        backend.load_face(&face);
        let view = serde_json::from_value(serde_json::json!({
            "ui": { "overlays": [{
                "elementId": "settings",
                "surface": { "key": "settings", "root": {
                    "id": "select", "kind": "Button", "bounds": {"width": 300, "height": 48},
                    "control": {
                        "kind": "select", "selectedIndex": 0,
                        "parts": {"value": "label", "chevron": "chevron"},
                        "options": [
                            {"label": "Default", "intent": {"action": "default"}},
                            {"label": "USB 外置", "intent": {"action": "usb"}}
                        ]
                    },
                    "children": [{
                        "id": "label", "kind": "Text", "text": "Default",
                        "style": { "fontFamily": ["Output Font"], "fontSize": 42 },
                        "bounds": { "width": 260, "height": 48 }
                    }]
                }}
            }]}
        }))
        .unwrap();
        let layout = quajs_wgpu_renderer::stage_layout::resolve_stage_layout(
            None,
            quajs_wgpu_renderer::stage_layout::StageContainerInput {
                width: Some(960.0),
                height: Some(540.0),
                ..Default::default()
            },
        );
        let frame = quajs_wgpu_renderer::frame::prepare_native_frame(layout, &view);
        backend.prepare_frame_text(&frame).unwrap();
        let key = ("Output Font".into(), font_raster_bucket(21.0));
        assert!(backend.recent_texts[&key].contains("USB 外置"));
        assert!(backend.requested_glyphs[&key].contains(&'U'));
        assert!(backend.requested_glyphs[&key].contains(&'置'));
    }

    #[test]
    fn rich_reveal_prepares_unrevealed_fonts_and_physical_size_buckets() {
        let mut backend = SimpleNativeFontAtlasBackend::new();
        let mut face = demo_face("inline-font", "400", "fonts/NotoSans-Regular.ttf");
        face.family = "Inline Font".into();
        backend
            .apply_font_asset_loads(&[load(
                &face,
                std::fs::read(demo_font_path()).unwrap(),
                Some("runtime.fonts"),
            )])
            .unwrap();
        backend.load_face(&face);
        let source = serde_json::json!({ "style": {}, "blocks": [{ "style": { "fontFamily": ["Inline Font"], "fontSize": 60, "lineHeight": "normal" }, "spans": [
            { "text": "office", "style": { "fontFamily": ["Inline Font"], "fontSize": 42 } }
        ] }] });
        let mut visible = source.clone();
        visible["blocks"][0]["spans"][0]["text"] = serde_json::json!("");
        let view = serde_json::from_value(serde_json::json!({ "dialogue": {
            "visible": true, "mode": "say", "text": visible, "layoutText": source
        } }))
        .unwrap();
        let layout = quajs_wgpu_renderer::stage_layout::resolve_stage_layout(
            None,
            quajs_wgpu_renderer::stage_layout::StageContainerInput {
                width: Some(960.0),
                height: Some(540.0),
                device_pixel_ratio: Some(1.0),
                ..Default::default()
            },
        );
        let frame = quajs_wgpu_renderer::frame::prepare_native_frame(layout, &view);
        backend.prepare_frame_text(&frame).unwrap();
        let key = ("Inline Font".into(), font_raster_bucket(21.0));
        assert!(backend.recent_texts[&key].contains("office"));
        assert!(backend.requested_glyphs[&key].contains(&'f'));
        let uploads = backend.drain_font_atlas_textures();
        let strut = uploads
            .iter()
            .find(|atlas| {
                atlas
                    .layout
                    .as_ref()
                    .is_some_and(|layout| layout.raster_size == font_raster_bucket(30.0) as f32)
            })
            .expect("prewarm a block font bucket even when no run has this size");
        assert_eq!((strut.width, strut.height), (1, 1));
        assert!(strut.layout.as_ref().unwrap().line_height > 0.0);
        assert!(strut.layout.as_ref().unwrap().glyphs.is_empty());
        let atlas = uploads
            .iter()
            .filter_map(|upload| upload.layout.as_ref())
            .find(|atlas| atlas.raster_size == key.1 as f32)
            .unwrap();
        let shaped = atlas
            .shaping_face
            .as_ref()
            .unwrap()
            .shape("office", atlas.raster_size)
            .unwrap();
        assert!(shaped.glyphs.len() < "office".len());
        assert!(shaped
            .glyphs
            .iter()
            .all(|g| atlas.glyphs_by_id.contains_key(&g.glyph_id)));
    }

    #[test]
    #[cfg(target_os = "macos")]
    fn product_font_backend_rasterizes_high_resolution_proportional_glyphs() {
        let Some(bytes) = read_system_font("/System/Library/Fonts/Supplemental/Arial.ttf") else {
            return;
        };
        let font = FontArc::try_from_vec(bytes).unwrap();
        let faces = vec![LoadedFontFace {
            shaping: None,
            face: face("latin", 0, "fonts/latin.ttf"),
            font,
            owner_package_id: Some("base.fonts".to_string()),
        }];
        let atlas = rasterize_font_family(
            "Qua Fallback",
            font_raster_bucket(RASTER_SCALE),
            &faces,
            &['I', 'M'].into_iter().collect(),
            &BTreeSet::from(["IM".to_string()]),
            &BTreeMap::new(),
            true,
        );
        let layout = atlas.layout.as_ref().unwrap();

        assert_eq!(layout.raster_size, font_raster_bucket(RASTER_SCALE) as f32);
        assert!(layout.is_default);
        assert!(layout.glyphs[&'M'].width > 5.0);
        assert!(layout.glyphs[&'M'].height > 7.0);
        assert!(layout.glyphs[&'M'].advance > layout.glyphs[&'I'].advance);
        assert!(atlas.rgba.iter().skip(3).step_by(4).any(|alpha| *alpha > 0));
    }

    #[test]
    fn product_font_backend_rasterizes_shaped_ligature_glyph_ids() {
        let bytes = std::fs::read(demo_font_path()).expect("demo font bytes");
        let font = FontArc::try_from_vec(bytes).unwrap();
        let faces = vec![LoadedFontFace {
            shaping: None,
            face: FontBackendFaceState {
                id: "noto-latin".to_string(),
                order: 0,
                family: "Noto Sans".to_string(),
                asset_type: "fonts".to_string(),
                asset_name: "fonts/NotoSans-Regular.ttf".to_string(),
                style: Some("normal".to_string()),
                weight: Some("400".to_string()),
                stretch: None,
                display: None,
                unicode_range: None,
                feature_settings: None,
                variation_settings: None,
                package_candidates: BTreeSet::from(["base.fonts".to_string()]),
                face_resource_id: ResourceId::from("font:face:fonts:fonts/NotoSans-Regular.ttf"),
            },
            font,
            owner_package_id: Some("base.fonts".to_string()),
        }];
        let text = "office".to_string();
        let atlas = rasterize_font_family(
            "Noto Sans",
            font_raster_bucket(RASTER_SCALE),
            &faces,
            &text.chars().collect(),
            &BTreeSet::from([text.clone()]),
            &BTreeMap::new(),
            true,
        );
        let layout = atlas.layout.as_ref().unwrap();
        let run = layout
            .shaping_face
            .as_ref()
            .unwrap()
            .shape(&text, RASTER_SCALE)
            .unwrap();
        let legacy_advance = text
            .chars()
            .filter_map(|character| layout.glyphs.get(&character))
            .map(|glyph| glyph.advance)
            .sum::<f32>();

        assert!(run.glyphs.len() < text.chars().count());
        assert!(
            (run.advance() - legacy_advance).abs() < legacy_advance * 0.2,
            "shaped advance {} diverged from legacy advance {legacy_advance}",
            run.advance(),
        );
        assert!(run
            .glyphs
            .iter()
            .all(|glyph| layout.glyphs_by_id.contains_key(&glyph.glyph_id)));
        assert!(atlas.rgba.iter().skip(3).step_by(4).any(|alpha| *alpha > 0));
    }

    #[test]
    fn glyph_coverage_detects_new_ligatures_without_retaining_dynamic_strings() {
        let bytes = std::fs::read(demo_font_path()).expect("demo font bytes");
        let face = demo_face("noto-regular", "400", "fonts/NotoSans-Regular.ttf");
        let mut backend = SimpleNativeFontAtlasBackend::new();
        backend
            .apply_font_asset_loads(&[load(&face, bytes, Some("base.fonts"))])
            .unwrap();
        backend.load_face(&face);
        let bucket = font_raster_bucket(RASTER_SCALE);
        let key = (face.family.clone(), bucket);
        assert!(backend.merge_requested_texts(
            &face.family,
            bucket,
            &BTreeSet::from(["o f i c e HUD 0123456789".into()])
        ));
        backend.rebuild_bucket_atlas(&face.family, bucket);
        backend.drain_font_atlas_textures();
        let characters = backend.requested_glyphs[&key].clone();
        assert!(backend.merge_requested_texts(
            &face.family,
            bucket,
            &BTreeSet::from(["office".into()])
        ));
        assert_eq!(backend.requested_glyphs[&key], characters);
        backend.rebuild_bucket_atlas(&face.family, bucket);
        let atlases = backend.drain_font_atlas_textures();
        assert_eq!(atlases.len(), 1);
        let layout = atlases[0].layout.as_ref().unwrap();
        let run = layout
            .shaping_face
            .as_ref()
            .unwrap()
            .shape("office", bucket as f32)
            .unwrap();
        assert!(run.glyphs.len() < "office".len());
        assert!(run
            .glyphs
            .iter()
            .all(|g| layout.glyphs_by_id.contains_key(&g.glyph_id)));
        for value in 0..1000 {
            assert!(!backend.merge_requested_texts(
                &face.family,
                bucket,
                &BTreeSet::from([format!("HUD {value}")])
            ));
        }
        assert_eq!(
            backend.recent_texts[&key],
            BTreeSet::from(["HUD 999".into()])
        );
        // Rebuilding after older strings leave the request window still keeps
        // the contextual glyphs needed to replay previously displayed text.
        backend.rebuild_bucket_atlas(&face.family, bucket);
        let atlases = backend.drain_font_atlas_textures();
        let layout = atlases[0].layout.as_ref().unwrap();
        assert!(run
            .glyphs
            .iter()
            .all(|g| layout.glyphs_by_id.contains_key(&g.glyph_id)));
        backend.release_face(&face);
        assert!(backend.recent_texts.is_empty());
        assert!(backend.requested_shaped_glyphs.is_empty());
        assert!(backend.shaping_faces.is_empty());
    }

    #[test]
    fn product_font_backend_prewarms_full_typewriter_text_before_face_activation() {
        let bytes = std::fs::read(demo_font_path()).expect("demo font bytes");
        let face = demo_face("noto-regular", "400", "fonts/NotoSans-Regular.ttf");
        let mut backend = SimpleNativeFontAtlasBackend::new();
        backend
            .prewarm_texts(&["Typewriter complete text".to_string()])
            .unwrap();
        backend
            .apply_font_asset_loads(&[load(&face, bytes, Some("base.fonts"))])
            .unwrap();
        backend
            .apply_font_commands(&FontBackendCommandPlan {
                commands: vec![command(FontBackendCommandKind::LoadFace, &face)],
                next_faces: Default::default(),
                skipped_asset_resource_ids: Vec::new(),
            })
            .unwrap();

        assert!(backend.drain_font_atlas_textures().is_empty());
        let view = serde_json::from_value(serde_json::json!({ "dialogue": {
            "visible": true, "mode": "say", "text": "", "layoutText": "Typewriter complete text"
        } }))
        .unwrap();
        let layout =
            quajs_wgpu_renderer::stage_layout::resolve_stage_layout(None, Default::default());
        backend
            .prepare_frame_text(&quajs_wgpu_renderer::frame::prepare_native_frame(
                layout, &view,
            ))
            .unwrap();
        let atlases = backend.drain_font_atlas_textures();
        let glyphs = &atlases
            .iter()
            .find(|atlas| {
                atlas
                    .layout
                    .as_ref()
                    .is_some_and(|layout| layout.glyphs.contains_key(&'T'))
            })
            .expect("actual dialogue bucket is prewarmed")
            .layout
            .as_ref()
            .unwrap()
            .glyphs;
        assert!("Typewriter complete text"
            .chars()
            .filter(|character| !character.is_whitespace())
            .all(|character| glyphs.contains_key(&character)));
    }

    #[test]
    fn product_font_backend_keeps_each_family_face_in_one_atlas() {
        let bytes = std::fs::read(demo_font_path()).expect("demo font bytes");
        let regular_face = demo_face("noto-regular", "400", "fonts/NotoSans-Regular.ttf");
        let bold_face = demo_face("noto-bold", "700", "fonts/NotoSans-Bold.ttf");
        let faces = vec![
            LoadedFontFace {
                shaping: None,
                face: regular_face,
                font: FontArc::try_from_vec(bytes.clone()).unwrap(),
                owner_package_id: Some("base.fonts".to_string()),
            },
            LoadedFontFace {
                shaping: None,
                face: bold_face,
                font: FontArc::try_from_vec(bytes).unwrap(),
                owner_package_id: Some("base.fonts".to_string()),
            },
        ];
        let text = "office".to_string();

        let atlas = rasterize_font_family(
            "Noto Sans",
            font_raster_bucket(RASTER_SCALE),
            &faces,
            &text.chars().collect(),
            &BTreeSet::from([text]),
            &BTreeMap::new(),
            true,
        );
        let atlas_faces = atlas
            .layout
            .as_ref()
            .unwrap()
            .shaping_face
            .as_ref()
            .unwrap()
            .atlas_faces();

        assert_eq!(atlas_faces.len(), 2);
        assert_eq!(atlas_faces[0].weight.as_deref(), Some("400"));
        assert_eq!(atlas_faces[1].weight.as_deref(), Some("700"));
        assert!(atlas_faces.iter().all(|face| !face.glyphs_by_id.is_empty()));
    }

    #[test]
    fn font_asset_decoder_preserves_sfnt_and_rejects_unsafe_webfont_headers() {
        let sfnt = std::fs::read(demo_font_path()).expect("demo font bytes");
        assert_eq!(
            decode_font_asset_bytes(&sfnt).as_deref(),
            Some(sfnt.as_slice())
        );

        let mut oversized = vec![0; 20];
        oversized[..4].copy_from_slice(b"wOF2");
        oversized[16..20].copy_from_slice(&((MAX_DECODED_FONT_BYTES as u32) + 1).to_be_bytes());
        assert!(decode_font_asset_bytes(&oversized).is_none());

        let mut malformed = vec![0; 20];
        malformed[..4].copy_from_slice(b"wOFF");
        malformed[16..20].copy_from_slice(&1024u32.to_be_bytes());
        assert!(decode_font_asset_bytes(&malformed).is_none());
    }

    #[test]
    #[cfg(target_os = "macos")]
    fn product_font_backend_merges_same_family_faces_for_fallback_slots() {
        let Some(latin_bytes) = read_system_font("/System/Library/Fonts/Supplemental/Arial.ttf")
        else {
            return;
        };
        let Some(cjk_bytes) =
            read_system_font("/System/Library/Fonts/Supplemental/Arial Unicode.ttf")
        else {
            return;
        };
        if font_supports_character(&latin_bytes, '界') || !font_supports_character(&cjk_bytes, '界')
        {
            return;
        }

        let latin = face("latin", 0, "fonts/latin.ttf");
        let cjk = face("cjk", 1, "fonts/cjk.ttf");
        let mut backend = SimpleNativeFontAtlasBackend::new();
        backend.requested_glyphs.insert(
            ("Qua Fallback".to_string(), font_raster_bucket(RASTER_SCALE)),
            ['A', '界'].into_iter().collect(),
        );
        backend
            .apply_font_asset_loads(&[
                load(&latin, latin_bytes, Some("base.fonts")),
                load(&cjk, cjk_bytes, Some("runtime.cjk")),
            ])
            .unwrap();
        backend
            .apply_font_commands(&FontBackendCommandPlan {
                commands: vec![
                    command(FontBackendCommandKind::LoadFace, &latin),
                    command(FontBackendCommandKind::LoadFace, &cjk),
                ],
                next_faces: Default::default(),
                skipped_asset_resource_ids: Vec::new(),
            })
            .unwrap();

        let atlases = backend.drain_font_atlas_textures();
        assert_eq!(atlases.len(), 1);
        assert!(atlases[0]
            .layout
            .as_ref()
            .unwrap()
            .glyphs
            .contains_key(&'界'));
        assert!(atlases[0].layout.as_ref().unwrap().glyphs[&'界'].width > 0.0);
        assert_eq!(atlases[0].owner_package_id, None);
        assert!(atlases[0].required_package_ids.contains("base.fonts"));
        assert!(atlases[0].required_package_ids.contains("runtime.cjk"));
    }

    #[cfg(target_os = "macos")]
    fn read_system_font(path: &str) -> Option<Vec<u8>> {
        std::fs::read(path).ok()
    }

    fn demo_font_path() -> PathBuf {
        PathBuf::from(env!("CARGO_MANIFEST_DIR"))
            .join("../../../../demo/assets/fonts/NotoSans-Regular.ttf")
    }

    fn demo_face(id: &str, weight: &str, asset_name: &str) -> FontBackendFaceState {
        FontBackendFaceState {
            id: id.to_string(),
            order: usize::from(weight == "700"),
            family: "Noto Sans".to_string(),
            asset_type: "fonts".to_string(),
            asset_name: asset_name.to_string(),
            style: Some("normal".to_string()),
            weight: Some(weight.to_string()),
            stretch: None,
            display: None,
            unicode_range: None,
            feature_settings: None,
            variation_settings: None,
            package_candidates: BTreeSet::from(["base.fonts".to_string()]),
            face_resource_id: ResourceId::from(format!("font:face:fonts:{asset_name}")),
        }
    }

    #[cfg(target_os = "macos")]
    fn font_supports_character(bytes: &[u8], character: char) -> bool {
        let Ok(font) = FontArc::try_from_vec(bytes.to_vec()) else {
            return false;
        };
        let glyph_id = font.glyph_id(character);
        glyph_id.0 != 0
            && font
                .outline_glyph(glyph_id.with_scale(PxScale::from(RASTER_SCALE)))
                .is_some()
    }

    #[cfg(target_os = "macos")]
    fn face(id: &str, order: usize, asset_name: &str) -> FontBackendFaceState {
        FontBackendFaceState {
            id: id.to_string(),
            order,
            family: "Qua Fallback".to_string(),
            asset_type: "fonts".to_string(),
            asset_name: asset_name.to_string(),
            style: None,
            weight: None,
            stretch: None,
            display: None,
            unicode_range: None,
            feature_settings: None,
            variation_settings: None,
            package_candidates: Default::default(),
            face_resource_id: ResourceId::from(format!("font:face:fonts:{asset_name}")),
        }
    }

    fn load(
        face: &FontBackendFaceState,
        bytes: Vec<u8>,
        package_id: Option<&str>,
    ) -> FontBackendAssetLoad {
        FontBackendAssetLoad {
            face_id: face.id.clone(),
            resource_id: face.face_resource_id.clone(),
            asset_type: face.asset_type.clone(),
            asset_name: face.asset_name.clone(),
            package_id: package_id.map(ToString::to_string),
            bytes,
        }
    }

    fn command(kind: FontBackendCommandKind, face: &FontBackendFaceState) -> FontBackendCommand {
        FontBackendCommand {
            face_id: face.id.clone(),
            kind,
            face: Some(face.clone()),
        }
    }

    // ── Bucketing unit tests ──────────────────────────────────────────────────

    #[test]
    fn font_raster_bucket_rounds_up_to_nearest_step() {
        // Tier ≤32: step 2
        assert_eq!(font_raster_bucket(10.0), 10);
        assert_eq!(font_raster_bucket(11.0), 12);
        assert_eq!(font_raster_bucket(12.0), 12);
        assert_eq!(font_raster_bucket(13.0), 14);
        assert_eq!(font_raster_bucket(16.0), 16);
        assert_eq!(font_raster_bucket(24.0), 24);
        assert_eq!(font_raster_bucket(32.0), 32);

        // Tier 33–64: step 4
        assert_eq!(font_raster_bucket(33.0), 36);
        assert_eq!(font_raster_bucket(36.0), 36);
        assert_eq!(font_raster_bucket(38.0), 40);
        assert_eq!(font_raster_bucket(56.0), 56);
        assert_eq!(font_raster_bucket(64.0), 64);

        // Tier 65–128: step 8
        assert_eq!(font_raster_bucket(65.0), 72);
        assert_eq!(font_raster_bucket(104.0), 104);
        assert_eq!(font_raster_bucket(128.0), 128);

        // Tier >128: step 16
        assert_eq!(font_raster_bucket(129.0), 144);
        assert_eq!(font_raster_bucket(256.0), 256);
        assert_eq!(font_raster_bucket(320.0), 320);

        // Edge cases
        assert_eq!(font_raster_bucket(0.0), MIN_RASTER_BUCKET as u32);
        assert_eq!(
            font_raster_bucket(f32::NAN),
            font_raster_bucket(RASTER_SCALE)
        );
    }

    #[test]
    fn glyph_cell_metrics_returns_backward_compatible_values_for_raster_64() {
        // The old GLYPH_CELL_SIZE/GLYPH_CELL_PADDING constants were 80/6.
        // Deriving them from raster 64 must reproduce those exact values so
        // existing atlases and snapshot tests stay stable.
        let (cell, padding) = glyph_cell_metrics(64.0);
        assert_eq!(cell, 80);
        assert_eq!(padding, 6);
    }

    #[test]
    fn glyph_cell_metrics_scales_proportionally_and_keeps_minimum_padding() {
        let (cell_12, padding_12) = glyph_cell_metrics(12.0);
        assert!(padding_12 >= 2, "padding must be at least 2 px");
        assert!(
            cell_12 > padding_12 * 2,
            "cell must have room for the glyph"
        );
        // Larger raster = larger cell
        let (cell_128, _) = glyph_cell_metrics(128.0);
        assert!(cell_128 > cell_12);
    }
}
