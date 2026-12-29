# @quajs/quack

> Asset bundler and project packager for QuaEngine

## Features

- **Game-Oriented Asset Detection**: Classifies images, characters, audio, video, scripts, fonts, and data files
- **Multiple Bundle Formats**: Supports standard ZIP archives and QuaEngine's binary QPK format
- **Media Metadata Extraction**: Reads dimensions, duration, codec, and format metadata
- **Compression**: Supports Deflate and LZMA compression with configurable levels
- **Image Optimization**: Recompresses PNG, JPEG, WebP, and AVIF via `sharp`, with PNG lossless recompression and optional `pngquant` support
- **Asset Encryption**: Supports XOR and custom encryption plugins
- **Localization Support**: Organizes multi-locale asset layouts
- **Patch Generation**: Builds incremental updates between bundle versions
- **Runtime QPK Metadata**: Generates runtime package manifests for scripts, scenes, plugins, story graph deltas, and store migrations
- **Runtime Signing**: Signs and verifies Runtime QPKs with ECDSA for production trust policies
- **Plugin System**: Extensible asset processing pipeline
- **Workspace Mode**: Multi-bundle project packaging and target project generation (Web, Cocos, Godot, Unity, Native)
- **Node.js CLI & API**: Usable from build scripts or the `quack` CLI

## Installation

```bash
# Using pnpm (recommended)
pnpm add @quajs/quack

# Using npm
npm install @quajs/quack

# Using yarn
yarn add @quajs/quack
```

## Quick Start

### Basic Bundle Creation

```typescript
import { QuackBundler } from '@quajs/quack'

const bundler = new QuackBundler({
  source: './assets',
  output: './dist/game.zip',
  format: 'zip',
  compression: {
    algorithm: 'deflate',
    level: 6
  }
})

const stats = await bundler.bundle()
console.log(`Bundle created: ${stats.totalFiles} files, ${stats.totalSize} bytes`)
```

### Media Metadata Extraction

```typescript
import { MediaMetadataExtractor } from '@quajs/quack'

const extractor = new MediaMetadataExtractor()

// Extract image metadata
const imageMetadata = await extractor.extractMetadata('./assets/background.png')
if (imageMetadata && 'width' in imageMetadata)
  console.log(`Image: ${imageMetadata.width}x${imageMetadata.height}, aspect ratio: ${imageMetadata.aspectRatio}`)

// Extract audio metadata
const audioMetadata = await extractor.extractMetadata('./assets/bgm.mp3')
if (audioMetadata && 'duration' in audioMetadata)
  console.log(`Audio: ${audioMetadata.duration}s, format: ${audioMetadata.format}`)
```

### Asset Discovery with Metadata

```typescript
import { AssetDetector } from '@quajs/quack'

const detector = new AssetDetector()
const assets = await detector.discoverAssets('./assets')

// Assets automatically include media metadata
assets.forEach((asset) => {
  console.log(`${asset.name}: ${asset.type}`)
  if (asset.mediaMetadata) {
    console.log(`  Metadata:`, asset.mediaMetadata)
  }
})
```

## Configuration

### Bundle Configuration

```typescript
import { defineConfig } from '@quajs/quack'

export default defineConfig({
  source: './src/assets',
  output: './dist',
  format: 'qpk', // or 'zip'

  compression: {
    algorithm: 'lzma', // 'none', 'deflate', 'lzma'
    level: 9 // 1-9 for deflate, 1-9 for lzma
  },

  encryption: {
    enabled: true,
    algorithm: 'xor', // 'none', 'xor', 'custom'
    key: process.env.QUACK_ENCRYPTION_KEY
  },

  versioning: {
    incrementVersion: true,
    buildNumber: process.env.BUILD_NUMBER
  },

  ignore: [
    '**/*.tmp',
    '**/.*',
    'node_modules/**'
  ]
})
```

### Workspace Configuration

For multi-bundle projects, use `quack.workspace.ts` (or `.js` / `.json`):

```typescript
// quack.workspace.ts
export default {
  name: 'my-game',
  version: '1.0.0',
  bundles: [
    {
      name: 'core',
      source: './assets/core',
      priority: 1,
      loadTrigger: 'immediate'
    },
    {
      name: 'level1',
      source: './assets/levels/level1',
      priority: 2,
      loadTrigger: 'lazy',
      dependencies: ['core']
    },
    {
      name: 'audio',
      source: './assets/audio',
      priority: 3,
      loadTrigger: 'manual'
    }
  ],
  globalSettings: {
    compression: { algorithm: 'lzma', level: 6 },
    encryption: { enabled: true, algorithm: 'xor' }
  }
}
```

### Runtime QPK Configuration

Runtime packages are dynamic QPKs consumed by `RuntimeContentManager` on targets with an injected dynamic loader. Godot and Unity currently reject them. Save this example as `quack.runtime.config.js` before using the signing command below:

```typescript
import { defineConfig } from '@quajs/quack'

export default defineConfig({
  source: './runtime/chapter-2',
  output: './dist/runtime.chapter-2.qpk',
  format: 'qpk',
  compatibility: {
    minGameVersion: '0.1.0',
  },
  runtimePackage: {
    id: 'runtime.chapter-2',
    version: '1.0.0',
    compatibility: {
      minGameVersion: '0.1.0',
    },
    dependencies: ['base'],
    scripts: [
      { id: 'runtime.chapter-2.opening', version: '1.0.0', assetName: 'opening.js' },
    ],
    storyGraphDeltas: [
      { id: 'chapter-2-graph', graphId: 'main', nodes: [] },
    ],
  },
})
```

QuaScript story declarations, including `@Node`, thumbnails, and `@ChapterSelect`, are written into runtime script metadata and can generate story graph deltas for tooling/runtime activation. When targeting Native, Runtime QPKs and locale packs compile scripts to Hermes bytecode (`.hbc`) by default (`hermesAot`).

## Asset Types and Organization

Quack automatically detects and categorizes assets:

### Supported Asset Types

- **Images** (`.png`, `.jpg`, `.jpeg`, `.gif`, `.webp`, `.bmp`, `.svg`)
  - Subtypes: `backgrounds`, `cg`, `ui`
  - Metadata: width, height, aspect ratio, animated flag, alpha channel

- **Characters** (`.png`, `.jpg`, `.jpeg`, `.gif`, `.webp`, `.bmp`)
  - Subtypes: `sprites`
  - Metadata: width, height, aspect ratio, animated flag
- **Audio** (`.mp3`, `.wav`, `.ogg`, `.m4a`, `.flac`, `.aac`, `.qaa`)
  - Subtypes: `bgm`, `sfx`, `voice`
  - Metadata: duration, format, bitrate, sample rate, channels

- **Video** (`.mp4`, `.webm`, `.avi`, `.mov`, `.mkv`, `.m4v`, `.wmv`, `.flv`, `.qlx`)
  - Subtypes: `cutscenes`, `effects`, `intro`
  - Metadata: width, height, aspect ratio, duration, format, frame rate, codec, audio-track presence

- **Fonts** (`.woff2`, `.woff`, `.ttf`, `.otf`, `.ttc`)
  - Subtypes: `typefaces`, `fontFamilies`

- **Scripts** (`.qs`, `.js`, `.mjs`)
  - Subtypes: `logic`
- **Data** (`.json`, `.xml`, `.yaml`, `.yml`, `.txt`, `.csv`)
  - Subtypes: `config`, `save`

### Directory Structure

```
assets/
├── images/
│   ├── backgrounds/
│   ├── cg/
│   └── ui/
├── characters/
│   ├── alice/
│   └── bob/
├── audio/
│   ├── bgm/
│   ├── sfx/
│   └── voice/
├── video/
│   ├── cutscenes/
│   └── effects/
├── fonts/
├── scripts/
└── data/
```

## Localization

Assets can be organized by locale:

```
assets/
├── images/
│   ├── ui/
│   │   ├── button.en.png
│   │   ├── button.zh-cn.png
│   │   └── button.ja.png
│   └── en-us/
│       └── background.png
└── audio/
    ├── voice/
    │   ├── en/
    │   └── ja/
```

A script is identified by its path below `scripts/`, without the locale. `scripts/ch1/intro.qs` compiles to the asset `ch1/intro.js`, and its default module ID is `<package>.ch1.intro`. A script entry may use the bare file name only while no other folder has a script with that name.

Step IDs come from the module ID and the text of each step, not from the package version, so saves survive a new version. An edited line gets a new ID unless it was released with a `@LineId`. Localized scripts in a locale pack get the step IDs of the base package, so saves and rewind work in every language. The build fails when the base package has no such script.

## CLI Usage

Run Quack from your project terminal:

```bash
pnpm exec quack --help
```

### Basic Commands

```bash
# Bundle assets
quack bundle ./assets --output ./dist/game.zip

# Choose compression.algorithm in quack.config.js
quack bundle ./assets -o ./dist/game.qpk -f qpk --config ./quack.config.js

# Sign an existing runtime QPK or sign during bundling
quack bundle ./runtime/chapter-2 --config ./quack.runtime.config.js -o ./dist/runtime.chapter-2.qpk -f qpk --sign-key ./keys/runtime-private.pem --sign-key-id release-2026-01
quack sign ./dist/runtime.chapter-2.qpk --key ./keys/runtime-private.pem --key-id release-2026-01

# Verify runtime QPK signature
quack verify ./dist/runtime.chapter-2.qpk --public-key ./keys/runtime-public.pem --require-signature --key-id release-2026-01

# Initialize single-bundle or multi-bundle workspace configs
quack init
quack workspace:init

# Workspace bundling, status, and incremental patches
quack workspace:bundle --all
quack workspace:status
quack workspace:patch --from 1 --to 2
quack workspace:patches

# Generate, inspect, and validate single-bundle patches and build history
quack patch --from 1 --to 2
quack validate-patch ./dist/patch-1-to-2.qpk
quack version-info ./dist/game.qpk
quack builds
quack patches

# Localization skeleton sync and locale-pack Runtime QPK packaging
quack i18n sync
quack i18n pack

# Multi-target project validation, doctor checks, standalone builds, and embedded module export
quack project validate
quack project doctor
quack project build --target web
quack project build --target native --platform macos
quack project build --target web --embedded --all

# List bundle contents
quack list ./dist/game.qpk

# Extract bundle
quack extract ./dist/game.qpk ./extracted
```

### Advanced CLI Options

```bash
# Enable encryption in the config; inject QUACK_ENCRYPTION_KEY from the environment
quack bundle ./assets -o game.qpk --config ./quack.config.js

# Verbose output
quack bundle ./assets -o game.zip --verbose

# Set ignore patterns and compression.algorithm in the config; override its level
quack bundle ./assets -o game.qpk --config ./quack.config.js --compression-level 9

# Workspace specific bundle
quack workspace:bundle --bundle core
```

`-c` means `--config`, not a compression algorithm. Ignore patterns, compression algorithm, and enabling encryption are configured in the config file (the CLI provides `--compression-level`, `--no-compress`, `--no-encrypt`, and `--encryption-key` overrides, not `--ignore` or `--encrypt` flags). Patch versions are numeric archive versions. Signing requires `runtimePackage` metadata and matching assets; a plain static bundle is insufficient.

### Sound Effects on Raw Files

`quack audio process` renders effects into recordings, so every target plays the same treated file and no effect runs in the game. Keep the raw recordings outside the asset folder and list the ones that need an effect:

```yaml
# audio.effects.yaml
source: sound/raw
output: assets/audio
format: mp3
effects:
  old-intercom:
    levelDb: -1
    steps:
      - {type: noise, levelDb: -38, color: pink}
      - {type: highpass, frequency: 260, order: 4}
      - {type: lowpass, frequency: 3300, order: 4}
      - {type: drive, gainDb: 5}
files:
  voice/ja/call-*.wav: phone
  voice/ja/door-*.wav: old-intercom
```

```bash
quack audio process
quack audio process take.wav /tmp/listen.wav --effect phone
quack audio effects        # list all effects
quack audio effects phone  # print one as YAML to adapt it
```

Raw files are only read. Results keep their relative path under `output`, so scripts play them like any other asset. The first matching pattern wins, and files without a rule are left alone. The second command renders a single file to try an effect.

Built-in effects are `phone`, `radio`, `walkie-talkie`, `tape`, `behind-door` and `loudspeaker`. An effect of the same name in `effects` replaces the built-in one. Steps run in order:

| Step                               | Fields                                                              |
| ---------------------------------- | ------------------------------------------------------------------- |
| `highpass`, `lowpass`              | `frequency`, `order` (2 or 4)                                       |
| `bandpass`, `notch`                | `frequency`, `q`                                                    |
| `peaking`, `lowshelf`, `highshelf` | `frequency`, `gainDb`, `q`                                          |
| `compress`                         | `thresholdDb`, `ratio`, `attackMs`, `releaseMs`                     |
| `drive`                            | `gainDb`                                                            |
| `crush`                            | `bits`, `sampleRate`                                                |
| `wow`                              | `rateHz`, `depth` (0–1)                                             |
| `echo`                             | `delayMs`, `levelDb`, `repeats`                                     |
| `noise`                            | `levelDb` relative to the voice, `color` (`white`, `pink`, `brown`) |
| `dropout`                          | `amount` (share of the time that is lost, 0–1), `lengthMs`          |
| `pitch`                            | `semitones`                                                         |
| `ffmpeg`                           | `filter`: any ffmpeg audio filter with one input and one output     |
| `custom`                           | `processor`: a module of your own, `options`                        |
| `command`                          | `binary`, `args` with `{input}` and `{output}`, `timeoutMs`         |

Each file enters the chain at −20 LUFS and leaves as loud as it was, plus `levelDb`. Thresholds and noise therefore act the same on quiet and loud takes. `echo` makes the file longer.

The game can also run these steps, except `pitch`, `ffmpeg`, `custom` and `command`, while it plays, and change their values from a script. Both use the same processor, so they sound alike. See [live effects](../../plugins/audio/README.md#live-effects).

A second run renders only files whose recording or effect changed. `audio.effects.state.json` records the results; commit it with the configuration. The command stops before it replaces an asset that it did not write, unless you pass `--force`. It needs `ffmpeg` (`--ffmpeg <path>`) and reads WAV, FLAC, MP3, Ogg, Opus, M4A, AAC and QAA. Prefer lossless recordings, because an MP3 is encoded a second time. `processAudioEffects()` and `processAudioFile()` do the same from Node.

Tools can pass `--result-file <path>` to either command and read the result as JSON. [`@quajs/audio-effects`](../../utils/audio-effects/README.md) exports the built-in effects and `createAudioEffectsSchema()`, a JSON Schema for this file that also runs in browsers. QuaEngine Editor uses both: it completes and checks `audio.effects.yaml`, and Voice Studio plays recordings with an effect before you assign it.

#### Your Own Processing

Add any processing between the built-in steps, either as code or as another program:

```ts
// audio/ring-modulator.ts
import { defineAudioProcessor } from '@quajs/quack'

export default defineAudioProcessor<{ frequency: number }>(({ channels, sampleRate, options }) => {
  for (const samples of channels) {
    for (let i = 0; i < samples.length; i++)
      samples[i] *= Math.sin(2 * Math.PI * options.frequency * i / sampleRate)
  }
})
```

```yaml
effects:
  robot:
    steps:
      - {type: highpass, frequency: 120}
      - {type: custom, processor: ./audio/ring-modulator.ts, options: {frequency: 45}}
      - {type: command, binary: sox, args: ['{input}', '{output}', phaser, 0.8, 0.74, 3, 0.4, 0.5]}
```

A `custom` step calls the default export of a JavaScript or TypeScript module. The function changes the 48 kHz sample arrays in `channels`, or returns new ones when the length or the number of channels changes. It may be asynchronous. It also receives:

- `options`: the values from the step.
- `random()`: random numbers that repeat for each file, so a second run gives the same sound.
- `loadSound(path)`: the samples of another sound, such as an impulse response.
- `file`: the name of the raw file.

A `command` step passes a WAV file to any program, such as SoX, a Python script or a plug-in host, and reads the WAV file that the program writes.

Paths and the working directory are relative to `audio.effects.yaml`. Files are rendered again when the module, a local file it imports, a package version, a loaded sound or a script named in `args` changes. For other dependencies, such as a new version of the program, delete the results or change an option. From Node, `processor` can also be a function.

### Cocos Creator Workspace

Configure `targets.cocos` in `qua.project.yaml`: enable the target, set
`creatorVersion: 3.8.8`, a generated `projectDir`, `platforms: [web-desktop, mac]`
and `build.entry` pointing to a business module exporting `bootstrap(services)`.
Set `build.viteConfig` for QuaScript/shared QUI compilation and configure hybrid
media domains under `assetTarget.cocos.hybrid`; structured content stays in QPK.
The [demo manifest](../../../demo/qua.project.yaml) is the complete example.

Run from the game source project:

```bash
# Only sync platform build configs and icons
quack project sync --target cocos
# Build all bundles, runtime ESM, scene and complete portable Creator workspace
quack project build --target cocos --all
```

The public `@quajs/quack/project` API provides
`buildQuaProjectCocosWorkspace({ cwd, configPath?, workspaceConfig?, signal? })`,
returning `{ target: 'cocos', artifact, manifest }`. `artifact` is the workspace
directory; `manifest` is its emitted target manifest path. Cocos rejects partial
`--bundle`, Creator `--platform` and native `--progress-fd` arguments.

Only `cocos-core-resolver` injects target bootstrap. Dependencies use public
package `dist` entries, `cc` remains external, and the retained-module graph
proves no Web/Godot/Unity/Native target cores, DOM, Node or development server leaked into
the runtime. The workspace shell consumes `target-bundle-manifest.json` rather
than declaring another target core list. Hybrid imported media preserves QPK
logical names/package provenance; QPK itself uses generic Creator `.binary`
assets. Generated macOS host audio/video products are copied from the public
`@quajs/cocos-host/creator-native-products` export and compiled inside the workspace.

Generation stages in a temporary directory and replaces only a validated
generated destination. Failure retains the last workspace; authored Creator
projects are rejected as replacement destinations. A successful regeneration
replaces the complete directory, including old platform build outputs.

Quack generates the workspace, not a finished platform application. Use the
emitted `qua-build/<platform>.build.json` with Creator's `configPath`; success
exits with code 36, and macOS needs both `stage=build` and `stage=make` plus an
actual app launch. Build platforms from fresh raw workspace copies to avoid
Creator 3.8.8 importer database reuse errors. The
[demo builder and review commands](../../../demo/README.md) automate independent import copies, bounded
Editor import recovery, startup-scene validation and failure-preserving platform
publication. The copied workspace needs no repository links or QuaEngine server.

### Godot Workspace

Configure `targets.godot` with `enabled: true`, `build.entry` exporting
`bootstrap(services)`, and optionally `projectDir`, `layout`, `build.viteConfig`,
`build.profile: debug|release`, `build.jsEngine: hermes|quickjs` and
`assetTarget`. Godot uses static QPKs; video
conversion should use `video: { format: ogv, rewriteExtension: false }` in the
asset target pipeline. The [Godot project guide](../../../docs/content/docs/en/platforms/godot.md)
includes the configuration and demo commands.

```bash
quack project build --target godot --all
godot --path dist/godot/workspace
```

The public `@quajs/quack/project` API provides
`buildQuaProjectGodotWorkspace({ cwd, configPath?, workspaceConfig?, signal?, onLog? })`,
returning `{ target: 'godot', artifact, manifest, hostPlatform }`. `@quajs/godot-host` ships self-contained Rust runtime sources and `Cargo.lock` under `dist/runtime` (no QuaEngine monorepo checkout is needed); generation requires Rust/Cargo, a C compiler, and—when `build.jsEngine` is `hermes`—the Hermes SDK (`build.jsEngine: quickjs` requires no Hermes SDK). The output contains a Godot 4.7+ project, current-host GDExtension
library, game program (`runtime.hbc` or `runtime.js`), QPKs, Rust source, retained-module graph and target manifest. Video
conversion requires FFmpeg with libtheora/libvorbis. Application export also
requires matching Godot export templates and platform export configuration.

Only `godot-core-resolver` injects bootstrap. The shared `@quajs/renderer-scene`
and `@quajs/scene-host` are neutral; Web/Cocos/Unity/Native target cores are rejected.
Runtime requires no browser, Node service or source checkout. The host verifies
exact static QPK hashes and rejects dynamic Runtime Packages/executable modules.

Generation stages the complete artifact and replaces only its marked output
directory after success; failures preserve the prior workspace and authored
directories cannot be replaced. Rust compilation caches stay in the source
project's `node_modules/.cache/qua-godot-runtime`. Rebuild on each target OS and
architecture and validate its actual application; macOS evidence does not prove
Windows/Linux runtime acceptance. See the [Godot host](../../platform/godot-host/README.md)
for service contracts, media/effect differences and native fixture checks.

### Unity Workspace

Configure `targets.unity` in `qua.project.yaml` with `enabled: true`, `build.entry` exporting `bootstrap(services)`, optional `editorVersion` (defaulting to `6000.3.28f1`), and optional `build.jsEngine` (defaulting to `hermes`, or `quickjs`).

```bash
quack project build --target unity --all
```

The public `@quajs/quack/project` API provides `buildQuaProjectUnityWorkspace({ cwd, configPath?, workspaceConfig?, signal?, onLog? })`, emitting a Unity 6.3 LTS workspace and local `com.quajs.unity-host` UPM package isolated through `unity-core-resolver` (Web/Cocos/Godot/Native target cores are rejected). `@quajs/unity-host` ships self-contained Rust runtime sources and `Cargo.lock` under `dist/runtime` so building requires no QuaEngine repository checkout—default `hermes` uses the Hermes SDK while `quickjs` does not. Like Godot, the Unity target currently accepts build-time static QPKs only (rejecting dynamic Runtime Packages and executable modules) and still awaits real Unity Editor, Player, and IL2CPP verification.

### Web and Native Production Builds

Run `quack project build --target web` or `quack project build --target native` (with optional `--platform macos|windows|linux|ios|ios-simulator|android`, or `--embedded --all` for exportable embedded modules; programmatic entries `buildQuaProjectProduction` and `buildQuaProjectEmbeddedModule` live under `@quajs/quack/project`). See [Production project builds](./docs/production-build.md) for Native Hermes AOT packaging, mobile signing, desktop texture compression, and notarization.

## Plugin Development

Create custom plugins to extend Quack's functionality:

```typescript
import { defineConfig } from '@quajs/quack'
import { AssetPipelinePlugin, ImageOptimizationPlugin } from '@quajs/quack/plugins'

export default defineConfig({
  assetTargets: [
    {
      name: 'safari-jxl',
      suffix: 'safari-jxl',
      browserCondition: 'image/jxl',
      pipeline: {
        images: { format: 'jxl', quality: 90 },
        characters: { format: 'jxl', quality: 90 },
      },
    },
    {
      name: 'modern-avif',
      suffix: 'modern-avif',
      browserCondition: 'image/avif',
      pipeline: {
        images: { format: 'avif', quality: 82 },
        characters: { format: 'avif', quality: 82 },
        video: { format: 'webm', codec: 'libvpx-vp9', crf: 32 },
        audio: { format: 'opus', bitrate: '96k' },
        fonts: { format: 'woff2', text: 'QuaEngine' },
      },
    },
    {
      name: 'fallback-webp',
      suffix: 'fallback-webp',
      browserCondition: 'image/webp',
      pipeline: {
        images: { format: 'webp', quality: 84 },
        characters: { format: 'webp', quality: 84 },
        audio: { bitrate: '128k' },
        video: { crf: 34 },
        fonts: { format: 'woff2' },
      },
    },
  ],
  plugins: [
    new AssetPipelinePlugin({
      tools: {
        jxl: { binary: 'cjxl' },
        audio: { binary: 'ffmpeg' },
        video: { binary: 'ffmpeg' },
        fonts: { binary: 'pyftsubset' },
      },
    }),
    new ImageOptimizationPlugin({
      quality: 85,
      progressive: true,
      stripMetadata: true,
      pngquant: {
        enabled: true,
        quality: [65, 90],
        speed: 3,
      },
    }),
  ]
})
```

The built-in image optimizer updates the bundle manifest size/hash after compression. It uses `sharp` for PNG/JPEG/WebP/AVIF when available, falls back to safe PNG IDAT recompression for PNG files, and can call an installed `pngquant` binary for palette quantization.

`AssetPipelinePlugin` is the target-aware pipeline for production packaging. Quack writes one QPK per configured `assetTargets` entry and records target metadata in `index.json` / `workspace-index.json`. Image conversion uses `sharp` for PNG/JPEG/WebP/AVIF and an external `cjxl` command for JPEG XL. When a pipeline is enabled without an explicit format, images/characters default to WebP, audio defaults to AAC, and video defaults to WebM. Audio/video use configurable external commands, defaulting to `ffmpeg`, and font subsetting/conversion defaults to `pyftsubset`.

### QuaAudio (`solidAudio` / `.qaa`) and QuaLix Video (`qualixVideo` / `.qlx`)

Quack includes dedicated media codecs and solid bank packers in `@quajs/quack/plugins` (also configurable via `solidAudio` and `qualixVideo` on bundle configs or `format: 'qaa'` / `format: 'qlx'` in target pipelines):

- **`solidAudio` (`QuaAudioPlugin`, `packAudioAssetsIntoSolidBank`, `transcodeAudioBufferToQaa`)**: Transcodes audio into `.qaa` containers with cleanroom Kaiser-sinc resampling, supporting lossless coding as well as perceptual VBR (`targetRatio` or Constant-Quality `quality` in `0.0..1.0`). Enabling `solidBank` packs short clips together into `.qaab` solid audio banks while keeping tracks at or above `streamThresholdSeconds` as individually streamable `.qaa` entries.
- **`qualixVideo` (`QuaLixPlugin`, `packVideoAssetsWithQuaLix`, `transcodeVideoBufferToQlx`)**: Encodes video assets into `.qlx` containers for deterministic cross-target QuaLix video playback.

## API Reference

### Core Classes

#### QuackBundler

Main bundler class for creating asset bundles.

```typescript
const bundler = new QuackBundler(config)
const result = await bundler.bundle()
```

#### AssetDetector

Discovers and analyzes assets in directories.

```typescript
const detector = new AssetDetector(ignoredPatterns)
const assets = await detector.discoverAssets(sourcePath)
const asset = await detector.analyzeAsset(filePath, basePath)
```

#### MediaMetadataExtractor

Extracts metadata from media files. Image metadata uses Quack's lightweight header readers; modern audio/video metadata uses Mediabunny as a Node build-time dependency, with Quack metadata-only readers for AVI, WMV/ASF, and FLV.

```typescript
const extractor = new MediaMetadataExtractor()
const metadata = await extractor.extractMetadata(filePath)
```

MP3, WAV, M4A, FLAC, AAC, OGG, MP4/MOV/M4V, WebM/MKV, AVI, WMV/ASF, and FLV expose structured duration and track metadata when the container provides it. If parsing fails, Quack keeps format-level metadata with zero/undefined fields as an asset QA signal. Mediabunny is included under MPL-2.0.

#### MetadataGenerator

Generates bundle manifests and metadata.

```typescript
const generator = new MetadataGenerator()
const manifest = generator.generateManifest(assets, bundleName, options)
```

#### WorkspaceManager

Manages multi-bundle workspaces.

```typescript
const workspace = new WorkspaceManager(process.cwd())
const config = await workspace.loadConfig('./quack.workspace.ts')
const bundler = new QuackBundler({ workspace: config })
const result = await bundler.bundleWorkspace()
console.log(result.bundleStats)
```

#### PatchGenerator

Creates incremental patches between bundle versions.

```typescript
const patchGen = new PatchGenerator()
await patchGen.generatePatch(patchOptions)
```

A patch is a ZIP or QPK with the added and changed assets. `QuaAssets.applyPatch()` turns the loaded version into the target version. Keep the build logs of both versions and the target bundle: compiled, optimized and packed assets are copied from the published bundle. Build logs from older Quack releases lack asset details, so rebuild those versions first.

### Utility Classes

#### EncryptionManager

Handles asset encryption and decryption.

```typescript
const encryption = new EncryptionManager('xor', secretKey)
const encrypted = await encryption.encrypt(buffer)
const decrypted = await encryption.decrypt(encrypted)
```

#### VersionManager

Manages bundle versions and build tracking.

```typescript
const versions = new VersionManager(outputDir)
const logs = await versions.listBuildLogs()
console.log(logs)
```

#### PluginManager

Manages and executes plugins.

```typescript
const plugins = new PluginManager()
plugins.register(new MyPlugin())
await plugins.initialize(config)
await plugins.processAsset(context)
```

### Runtime QPK Memory Builder, P-384 Signing, and Host SDK

`@quajs/quack` exports in-memory Runtime QPK packaging, static validation, ECDSA P-384 signing, and zero-source-disclosure Host SDK helpers used by both server-side and client-side pipelines (such as `@quajs/generative`):

- **In-memory packaging & inspection**: `buildRuntimePackageBuffer(input)` packs scripts, TSX/QSS UI surfaces, migrations, contract `.d.ts`, `source-snapshot.json`, and asset bytes directly into a QPK `Buffer`; `readQpkBuffer(buffer)` and `readQpkBufferSummary(buffer)` inspect manifests and entries without touching disk.
- **Static validation gate**: `validateRuntimePackage(input)` checks `additive` asset collisions, colon-free `runtime/<packageId>/<surfaceId>` surface keys, QSS compatibility, target-core isolation, and semver constraints.
- **ECDSA P-384 + SHA-384 signing**: `generateP384KeyPair()`, `signQpkFile` / `verifyQpkFile`, `verifyQpkBuffer`, and `signRuntimePackageManifest` / `verifyRuntimePackageSignature` standardize on `ecdsa-p384-sha384` (96-byte raw R‖S signatures under schema `quajs.runtime-package-signature.v2`).
- **Host SDK artifact**: `buildHostSdkArtifact(options)` emits a `host-sdk.json` artifact containing public `.d.ts` declarations, registered Host Actions, public scope schemas, UI slots, and non-spoiler asset catalogs without exposing game source files.

## Bundle Formats

### ZIP Format

Standard ZIP archives with JSON manifest:

- Widely supported
- Good compression with deflate
- Easy to inspect and extract
- Cross-platform compatibility

### QPK Format (Quack Package)

Custom binary format optimized for games:

- LZMA compression of the manifest (`.lzma` format, readable in Node and browsers)
- Built-in encryption support
- Optimized for sequential reading
- Metadata embedding
- Version tracking

## Performance Considerations

### Compression

- **LZMA**: Best compression ratio, slower processing
- **Deflate**: Good balance of speed and compression
- **None**: Fastest processing, no compression

### Memory Usage

QPK packaging reads asset bytes into buffers. Split large games into bounded
workspace packs and measure peak build memory; the API has no hard process memory quota.

### Caching

Version/build identities, member hashes and build logs support patches and
runtime cache validation. They do not guarantee that unchanged assets skip processing.

## Error Handling

Quack throws descriptive errors when bundling or validation fails:

```typescript
try {
  const result = await bundler.bundle()
}
catch (error) {
  console.error(error instanceof Error ? error.message : String(error))
  throw error
}
```

## Environment Variables

The built-in XOR key resolver reads `QUACK_ENCRYPTION_KEY` when no key is supplied
in configuration. Inject it from your build environment:

```bash
# Encryption key
QUACK_ENCRYPTION_KEY=your-secret-key

```

`BUILD_NUMBER` affects a build only when the config explicitly reads it. Use
`verbose` / `--verbose` for logging and `compression` for algorithm/level; there
are no built-in `QUACK_VERBOSE` or `QUACK_LZMA_MEMORY` switches.

## Integration Examples

### Node.js Build Script

```typescript
import { QuackBundler } from '@quajs/quack'

async function buildAssets() {
  const bundler = new QuackBundler({
    source: './src/assets',
    output: './dist/assets.qpk',
    format: 'qpk',
    compression: { algorithm: 'lzma', level: 6 },
    encryption: { enabled: true, algorithm: 'xor' }
  })

  const stats = await bundler.bundle()

  console.log(`✅ Bundle created!`)
  console.log(`📁 Files: ${stats.totalFiles}`)
  console.log(`📏 Size: ${(stats.totalSize / 1024 / 1024).toFixed(2)} MB`)
  console.log(`🏷️ Version: v${stats.bundleVersion} (${stats.buildNumber})`)
  console.log(`⏱️ Time: ${stats.processingTime} ms`)
}

buildAssets().catch(console.error)
```

### GitHub Actions

```yaml
name: Build Assets
on: [push]

jobs:
  build:
    runs-on: ubuntu-latest
    steps:
      - uses: actions/checkout@v6.0.2
      - uses: pnpm/action-setup@v6.0.7
        with:
          version: 12.30.1
      - uses: actions/setup-node@v6.4.0
        with:
          node-version: '22'

      - name: Install dependencies
        run: pnpm install --frozen-lockfile

      - name: Build assets
        run: pnpm exec quack bundle ./assets -o ./dist/game.qpk --config ./quack.config.js --compression-level 9
        env:
          QUACK_ENCRYPTION_KEY: ${{ secrets.ENCRYPTION_KEY }}

      - name: Upload artifacts
        uses: actions/upload-artifact@v7
        with:
          name: game-assets
          path: ./dist/
```

## Contributing

See the [contribution guide](../../../docs/content/docs/en/project/contributing.md).

### Development Setup

```bash
git clone --recurse-submodules https://github.com/QuaDevTeam/QuaEngine.git
cd QuaEngine
pnpm install
pnpm exec turbo run build --filter=@quajs/quack...
pnpm --filter @quajs/quack test -- --run
```

### Running Tests

```bash
# Run all tests
pnpm test

# Run with coverage
pnpm test --coverage

# Run specific test file
pnpm test media-extractor.test.ts
```

## License

Apache-2.0 © QuaDevTeam

Version history is recorded in the [repository commits](https://github.com/QuaDevTeam/QuaEngine/commits/main/packages/build/quack).

## Related Packages

- [`@quajs/engine`](../../core/engine) - QuaEngine core runtime
- [`@quajs/assets`](../../core/assets) - Runtime asset management
- [`@quajs/store`](../../core/store) - State management
- [`@quajs/logger`](../../utils/logger) - Logging utilities
- [`@quajs/utils`](../../utils/common) - Common utilities
