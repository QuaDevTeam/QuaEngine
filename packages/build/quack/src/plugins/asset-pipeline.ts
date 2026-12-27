import type {
  AssetContext,
  AssetPipelineExternalTool,
  AssetPipelineOptions,
  AudioPipelineFormat,
  AudioPipelineOptions,
  FontPipelineFormat,
  FontPipelineOptions,
  ImageMetadata,
  ImagePipelineFormat,
  ImagePipelineOptions,
  MediaMetadata,
  QuackConfig,
  VideoPipelineFormat,
  VideoPipelineOptions,
} from '../core/types'
import { createHash } from 'node:crypto'
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { extname, join } from 'node:path'
import { createLogger } from '@quajs/logger'
import { inspectQuaAudio, isQuaAudio, isQuaAudioPointer, parseQuaAudioPointer } from '@quajs/quaaudio/header'
import { QAA_MIME_TYPE, transcodeAudioBufferToQaa } from '@quajs/quaaudio/quack'
import { QLX_MIME_TYPE, transcodeVideoBufferToQlx } from '@quajs/qualix/quack'
import { MediaMetadataExtractor } from '../assets/media-extractor'
import { QuackPlugin } from '../core/types'
import { runCommand } from '../utils/command'
import { ImageOptimizationPlugin } from './image-optimization'

const logger = createLogger('quack:plugins:asset-pipeline')

type SharpFactory = typeof import('sharp')['default']

export interface AssetPipelinePluginOptions {
  enabled?: boolean
  pipeline?: AssetPipelineOptions
  tools?: {
    jxl?: AssetPipelineExternalTool
    audio?: AssetPipelineExternalTool
    video?: AssetPipelineExternalTool
    fonts?: AssetPipelineExternalTool
  }
}

interface ExternalTransformRequest {
  buffer: Buffer
  inputExtension: string
  outputExtension: string
  tool: Required<AssetPipelineExternalTool>
  args: string[]
  extractMetadata?: boolean
}

interface ExternalTransformResult {
  buffer: Buffer
  metadata?: MediaMetadata
  warning?: string
}

const IMAGE_MIME_TYPES: Record<Exclude<ImagePipelineFormat, 'source'>, string> = {
  png: 'image/png',
  jpeg: 'image/jpeg',
  webp: 'image/webp',
  avif: 'image/avif',
  jxl: 'image/jxl',
}

const AUDIO_MIME_TYPES: Record<Exclude<AudioPipelineFormat, 'source'>, string> = {
  mp3: 'audio/mpeg',
  ogg: 'audio/ogg',
  opus: 'audio/ogg; codecs=opus',
  aac: 'audio/aac',
  m4a: 'audio/mp4',
  flac: 'audio/flac',
  wav: 'audio/wav',
  qaa: QAA_MIME_TYPE,
}

const VIDEO_MIME_TYPES: Record<Exclude<VideoPipelineFormat, 'source'>, string> = {
  ogv: 'video/ogg',
  mp4: 'video/mp4',
  webm: 'video/webm',
  mov: 'video/quicktime',
  mkv: 'video/x-matroska',
  qlx: QLX_MIME_TYPE,
}

const FONT_MIME_TYPES: Record<Exclude<FontPipelineFormat, 'source'>, string> = {
  woff2: 'font/woff2',
  woff: 'font/woff',
  ttf: 'font/ttf',
  otf: 'font/otf',
}

const IMAGE_EXTENSIONS = new Set(['.png', '.jpg', '.jpeg', '.webp', '.avif', '.jxl'])
const AUDIO_EXTENSIONS = new Set(['.mp3', '.ogg', '.opus', '.aac', '.m4a', '.flac', '.wav', '.qaa'])
const VIDEO_EXTENSIONS = new Set(['.mp4', '.webm', '.ogv', '.mov', '.mkv', '.avi', '.m4v', '.wmv', '.flv', '.qlx'])
const FONT_EXTENSIONS = new Set(['.woff2', '.woff', '.ttf', '.otf', '.ttc'])

export class AssetPipelinePlugin extends QuackPlugin {
  name = 'asset-pipeline'
  version = '1.0.0'

  private enabled: boolean
  private options: AssetPipelinePluginOptions
  private pipeline: AssetPipelineOptions = {}
  private bundleFormat?: string
  private sharpModule?: SharpFactory | null
  private warnedSharpUnavailable = false
  private mediaExtractor = new MediaMetadataExtractor()

  constructor(options: AssetPipelinePluginOptions = {}) {
    super()
    this.options = options
    this.enabled = options.enabled ?? true
  }

  async initialize(config: QuackConfig): Promise<void> {
    if (!this.enabled) {
      logger.info('Asset pipeline plugin disabled')
      return
    }

    this.pipeline = config.assetTarget?.pipeline ?? this.options.pipeline ?? {}
    this.bundleFormat = config.format
    const targetName = config.assetTarget?.name ? ` for target "${config.assetTarget.name}"` : ''
    logger.info(`Asset pipeline plugin initialized${targetName}`)
  }

  async processAsset(context: AssetContext): Promise<void> {
    if (!this.enabled) {
      return
    }

    if (isImageContext(context)) {
      const options = context.asset.type === 'characters'
        ? this.pipeline.characters ?? this.pipeline.images
        : this.pipeline.images
      if (options) {
        await this.processImage(context, options)
      }
      return
    }

    if (isAudioContext(context) && this.pipeline.audio) {
      await this.processAudio(context, this.pipeline.audio)
      return
    }

    if (isVideoContext(context) && this.pipeline.video) {
      await this.processVideo(context, this.pipeline.video)
      return
    }

    if (isFontContext(context) && this.pipeline.fonts) {
      await this.processFont(context, this.pipeline.fonts)
    }
  }

  async cleanup(): Promise<void> {
    this.pipeline = {}
  }

  private async processImage(context: AssetContext, options: ImagePipelineOptions): Promise<void> {
    const format = options.format ?? 'webp'
    if (format === 'png' && context.asset.mimeType === 'image/png' && options.optimize === false)
      return

    if (options.skipAnimated !== false && context.asset.mediaMetadata && 'animated' in context.asset.mediaMetadata && context.asset.mediaMetadata.animated) {
      return
    }

    if (format === 'source') {
      if (options.optimize === false) {
        return
      }

      await new ImageOptimizationPlugin({
        quality: options.quality,
        progressive: options.progressive,
        stripMetadata: options.stripMetadata,
        sharp: true,
        pngquant: options.pngquant,
        skipAnimated: options.skipAnimated,
      }).processAsset(context)
      return
    }

    const converted = format === 'jxl'
      ? await this.convertImageWithExternalTool(context.buffer, format, options, extname(context.asset.name) || '.img')
      : await this.convertImageWithSharp(context.buffer, format, options)
    const metadata = format === 'jxl'
      ? undefined
      : await this.extractImageMetadata(converted, format)

    this.applyTransformedAsset(context, converted, {
      format,
      mimeType: IMAGE_MIME_TYPES[format],
      extension: imageExtension(format),
      rewriteExtension: options.rewriteExtension ?? false,
      metadata,
      tool: format === 'jxl' ? normalizeTool(options.externalTool ?? this.options.tools?.jxl, 'cjxl').binary : 'sharp',
    })
  }

  private async processAudio(context: AssetContext, options: AudioPipelineOptions): Promise<void> {
    const format = options.format ?? 'aac'
    if (format === 'source') {
      return
    }

    if (format === 'qaa') {
      if (options.solidBank !== false && this.bundleFormat === 'qpk') {
        // Defer encoding to QuackBundler's single-pass cross-track solid bank (.qaab) builder
        // so lossy VBR tracks are never quantized twice and share the trained LBG codebook.
        return
      }
      const converted = await transcodeAudioBufferToQaa(context.buffer, {
        mode: options.mode ?? 'lossless',
        targetRatio: options.targetRatio,
        quality: options.quality,
        compressionLevel: options.compressionLevel,
        solid: options.solid !== false,
        sampleRate: options.sampleRate,
        channels: options.channels,
        extensionHint: extname(context.asset.name) || '.audio',
        ffmpegBinary: (options.externalTool ?? this.options.tools?.audio)?.binary,
      })
      this.applyTransformedAsset(context, converted.buffer, {
        format: 'qaa',
        mimeType: QAA_MIME_TYPE,
        extension: '.qaa',
        rewriteExtension: options.rewriteExtension ?? false,
        metadata: {
          duration: converted.info.durationSeconds,
          sampleRate: converted.info.sampleRate,
          channels: converted.info.channels,
          format: 'QAA',
        },
        tool: 'quaaudio',
      })
      return
    }

    const extension = audioExtension(format)
    const toolOptions = options.externalTool ?? this.options.tools?.audio
    const tool = normalizeTool(toolOptions, 'ffmpeg')
    const sourceSampleRate = resolveContextAudioSampleRate(context)
    const args = toolOptions?.args ?? defaultAudioArgs(format, options, sourceSampleRate)
    const converted = await this.runExternalTransform({
      buffer: context.buffer,
      inputExtension: extname(context.asset.name) || '.audio',
      outputExtension: extension,
      tool,
      args,
      extractMetadata: true,
    })

    this.applyTransformedAsset(context, converted.buffer, {
      format,
      mimeType: AUDIO_MIME_TYPES[format],
      extension,
      rewriteExtension: options.rewriteExtension ?? false,
      metadata: converted.metadata,
      warning: converted.warning,
      tool: tool.binary,
    })
  }

  private async processVideo(context: AssetContext, options: VideoPipelineOptions): Promise<void> {
    const format = options.format ?? 'webm'
    if (format === 'source') {
      return
    }

    if (format === 'qlx') {
      if (this.bundleFormat === 'qpk') {
        // Defer encoding to QuackBundler's QuaLix pass so videos are never transcoded twice.
        return
      }
      const converted = await transcodeVideoBufferToQlx(context.buffer, extname(context.asset.name) || '.video', {
        mode: options.mode ?? 'vbr',
        quality: options.quality,
        profile: options.profile ?? 'fast',
        bitrate: options.bitrate ?? options.videoBitrate,
        keyInterval: options.keyInterval,
        stripAudio: options.stripAudio,
        allowPassthroughWithAudio: options.allowPassthroughWithAudio,
        allowPassthroughOnEncodeError: options.allowPassthroughOnEncodeError,
        cliBinary: options.cliBinary,
        ffmpegBinary: (options.externalTool ?? this.options.tools?.video)?.binary,
      })
      if (converted.passthrough || !converted.info) {
        return
      }
      this.applyTransformedAsset(context, converted.buffer, {
        format: 'qlx',
        mimeType: QLX_MIME_TYPE,
        extension: '.qlx',
        rewriteExtension: options.rewriteExtension ?? false,
        metadata: {
          width: converted.info.width,
          height: converted.info.height,
          aspectRatio: converted.info.height > 0 ? converted.info.width / converted.info.height : 0,
          duration: converted.info.durationSeconds,
          frameRate: converted.info.fps,
          codec: 'qlx',
          format: 'QLX',
          hasAudio: false,
        },
        tool: 'qualix',
      })
      return
    }

    const extension = videoExtension(format)
    const toolOptions = options.externalTool ?? this.options.tools?.video
    const tool = normalizeTool(toolOptions, 'ffmpeg')
    const args = toolOptions?.args ?? defaultVideoArgs(format, options)
    const converted = await this.runExternalTransform({
      buffer: context.buffer,
      inputExtension: extname(context.asset.name) || '.video',
      outputExtension: extension,
      tool,
      args,
      extractMetadata: true,
    })

    this.applyTransformedAsset(context, converted.buffer, {
      format,
      mimeType: VIDEO_MIME_TYPES[format],
      extension,
      rewriteExtension: options.rewriteExtension ?? false,
      metadata: converted.metadata,
      warning: converted.warning,
      tool: tool.binary,
    })
  }

  private async processFont(context: AssetContext, options: FontPipelineOptions): Promise<void> {
    const format = options.format ?? 'source'
    const extension = format === 'source' ? extname(context.asset.name) || '.font' : fontExtension(format)
    const toolOptions = options.externalTool ?? this.options.tools?.fonts
    const tool = normalizeTool(toolOptions, 'pyftsubset')
    const args = toolOptions?.args ?? defaultFontArgs(format, options)
    const transformed = await this.runExternalTransform({
      buffer: context.buffer,
      inputExtension: extname(context.asset.name) || '.font',
      outputExtension: extension,
      tool,
      args,
    })

    this.applyTransformedAsset(context, transformed.buffer, {
      format,
      mimeType: format === 'source' ? context.asset.mimeType : FONT_MIME_TYPES[format],
      extension,
      rewriteExtension: options.rewriteExtension ?? false,
      tool: tool.binary,
    })
  }

  private async convertImageWithSharp(
    buffer: Buffer,
    format: Exclude<ImagePipelineFormat, 'source' | 'jxl'>,
    options: ImagePipelineOptions,
  ): Promise<Buffer> {
    const sharp = await this.loadSharp()
    if (!sharp) {
      throw new Error('sharp is required for image pipeline conversion')
    }

    let pipeline = sharp(buffer, {
      animated: false,
      failOn: 'none',
    })

    if (options.stripMetadata === false) {
      pipeline = pipeline.withMetadata()
    }

    if (format === 'png') {
      return await pipeline.png({
        adaptiveFiltering: options.optimize !== false,
        compressionLevel: options.optimize === false ? 3 : 9,
        palette: false,
        effort: clampInteger(options.effort ?? 6, 1, 10),
      }).toBuffer()
    }

    if (format === 'jpeg') {
      return await pipeline.jpeg({
        quality: clampInteger(options.quality ?? 85, 1, 100),
        progressive: options.progressive ?? true,
        mozjpeg: true,
      }).toBuffer()
    }

    if (format === 'webp') {
      return await pipeline.webp({
        effort: clampInteger(options.effort ?? 6, 0, 6),
        quality: clampInteger(options.quality ?? 85, 1, 100),
      }).toBuffer()
    }

    return await pipeline.avif({
      effort: clampInteger(options.effort ?? 6, 0, 9),
      quality: clampInteger(options.quality ?? 85, 1, 100),
    }).toBuffer()
  }

  private async convertImageWithExternalTool(
    buffer: Buffer,
    format: Exclude<ImagePipelineFormat, 'source' | 'png' | 'jpeg' | 'webp' | 'avif'>,
    options: ImagePipelineOptions,
    inputExtension: string,
  ): Promise<Buffer> {
    const extension = imageExtension(format)
    const toolOptions = options.externalTool ?? this.options.tools?.jxl
    const tool = normalizeTool(toolOptions, 'cjxl')
    const args = toolOptions?.args ?? defaultJxlArgs(options)
    return (await this.runExternalTransform({
      buffer,
      inputExtension,
      outputExtension: extension,
      tool,
      args,
    })).buffer
  }

  private async extractImageMetadata(
    buffer: Buffer,
    format: Exclude<ImagePipelineFormat, 'source' | 'jxl'>,
  ): Promise<ImageMetadata | undefined> {
    const sharp = await this.loadSharp()
    if (!sharp) {
      return undefined
    }

    try {
      const metadata = await sharp(buffer, {
        animated: false,
        failOn: 'none',
      }).metadata()
      if (!metadata.width || !metadata.height) {
        return undefined
      }

      return {
        width: metadata.width,
        height: metadata.height,
        aspectRatio: metadata.width / metadata.height,
        animated: (metadata.pages ?? 1) > 1,
        format: format.toUpperCase(),
        hasAlpha: metadata.hasAlpha ?? false,
      }
    }
    catch {
      return undefined
    }
  }

  private async runExternalTransform(request: ExternalTransformRequest): Promise<ExternalTransformResult> {
    const directory = await mkdtemp(join(tmpdir(), 'quack-asset-pipeline-'))
    const inputPath = join(directory, `input${request.inputExtension}`)
    const outputPath = join(directory, `output${request.outputExtension}`)

    try {
      await writeFile(inputPath, request.buffer)
      await runCommand(
        request.tool.binary,
        request.args.map(arg => arg.replaceAll('{input}', inputPath).replaceAll('{output}', outputPath)),
        request.tool.timeoutMs,
      )
      const buffer = await readFile(outputPath)
      if (!request.extractMetadata) {
        return { buffer }
      }

      try {
        const metadata = await this.mediaExtractor.extractMetadata(outputPath)
        return {
          buffer,
          metadata: metadata || undefined,
          warning: metadata ? undefined : 'metadata-unavailable',
        }
      }
      catch (error) {
        return {
          buffer,
          warning: `metadata-unavailable: ${getErrorMessage(error)}`,
        }
      }
    }
    finally {
      await rm(directory, { recursive: true, force: true })
    }
  }

  private applyTransformedAsset(
    context: AssetContext,
    buffer: Buffer,
    options: {
      format: string
      mimeType?: string
      extension: string
      rewriteExtension: boolean
      metadata?: MediaMetadata
      warning?: string
      tool?: string
    },
  ): void {
    const originalSize = context.buffer.length
    const sourceFormat = context.asset.mediaMetadata?.format
    const sourceMimeType = context.asset.mimeType
    context.buffer = buffer
    context.asset.content = buffer
    context.asset.size = buffer.length
    context.asset.hash = calculateHash(buffer)
    context.asset.mimeType = options.mimeType
    context.asset.mediaMetadata = options.metadata
      ? updateMediaFormat(options.metadata, options.format)
      : updateMediaFormat(context.asset.mediaMetadata, options.format)

    if (options.rewriteExtension) {
      context.asset.relativePath = replaceExtension(context.asset.relativePath, options.extension)
      context.asset.path = replaceExtension(context.asset.path, options.extension)
      context.asset.name = replaceExtension(context.asset.name, options.extension)
    }

    const pipelineResult = {
      kind: context.asset.type as 'images' | 'characters' | 'audio' | 'video' | 'fonts',
      sourceFormat,
      sourceMimeType,
      targetFormat: options.format,
      targetMimeType: options.mimeType,
      tool: options.tool,
      originalSize,
      outputSize: buffer.length,
      savedBytes: originalSize - buffer.length,
      warning: options.warning,
    }
    context.asset.pipeline = pipelineResult
    context.metadata.assetPipeline = pipelineResult

    logger.debug(`Processed ${context.asset.relativePath} through ${context.asset.type} pipeline (${options.format})`)
  }

  private async loadSharp(): Promise<SharpFactory | null> {
    if (this.sharpModule !== undefined) {
      return this.sharpModule
    }

    try {
      const module = await import('sharp')
      this.sharpModule = module.default
    }
    catch {
      if (!this.warnedSharpUnavailable) {
        this.warnedSharpUnavailable = true
        logger.warn('sharp is unavailable; image conversion cannot run')
      }
      this.sharpModule = null
    }

    return this.sharpModule
  }
}

function isImageContext(context: AssetContext): boolean {
  if (context.asset.type !== 'images' && context.asset.type !== 'characters') {
    return false
  }
  if (context.asset.mimeType === 'image/svg+xml') {
    return false
  }
  return context.asset.mimeType?.startsWith('image/') === true || IMAGE_EXTENSIONS.has(extname(context.asset.name).toLowerCase())
}

function isAudioContext(context: AssetContext): boolean {
  return context.asset.type === 'audio'
    && (context.asset.mimeType?.startsWith('audio/') === true || AUDIO_EXTENSIONS.has(extname(context.asset.name).toLowerCase()))
}

function isVideoContext(context: AssetContext): boolean {
  return context.asset.type === 'video'
    && (context.asset.mimeType?.startsWith('video/') === true || VIDEO_EXTENSIONS.has(extname(context.asset.name).toLowerCase()))
}

function isFontContext(context: AssetContext): boolean {
  return context.asset.type === 'fonts'
    && (context.asset.mimeType?.startsWith('font/') === true || FONT_EXTENSIONS.has(extname(context.asset.name).toLowerCase()))
}

function normalizeTool(tool: AssetPipelineExternalTool | undefined, defaultBinary: string): Required<AssetPipelineExternalTool> {
  return {
    binary: tool?.binary ?? defaultBinary,
    args: tool?.args ?? [],
    timeoutMs: Math.max(1000, tool?.timeoutMs ?? 120000),
  }
}

function defaultJxlArgs(options: ImagePipelineOptions): string[] {
  return [
    '{input}',
    '{output}',
    '--quality',
    String(clampInteger(options.quality ?? 85, 1, 100)),
    '--effort',
    String(clampInteger(options.effort ?? 7, 1, 9)),
  ]
}

const FFMPEG_HIGH_QUALITY_RESAMPLE_ARGS = [
  '-resampler',
  'swr',
  '-filter_size',
  '64',
  '-phase_shift',
  '10',
  '-cutoff',
  '0.96',
] as const

const OPUS_SAMPLE_RATES = [8000, 12000, 16000, 24000, 48000] as const
const MP3_SAMPLE_RATES = [8000, 11025, 12000, 16000, 22050, 24000, 32000, 44100, 48000] as const

function normalizeCodecOutputSampleRate(
  format: Exclude<AudioPipelineFormat, 'source'>,
  rate: number,
): number {
  if (format === 'opus') {
    if (rate >= 44100) {
      return 48000
    }
    let best: number = 48000
    for (const candidate of OPUS_SAMPLE_RATES) {
      if (candidate >= rate) {
        best = candidate
        break
      }
    }
    return best
  }
  if (format === 'mp3') {
    if (MP3_SAMPLE_RATES.includes(rate as typeof MP3_SAMPLE_RATES[number])) {
      return rate
    }
    return rate > 48000 ? 48000 : 44100
  }
  return rate
}

function resolveContextAudioSampleRate(context: AssetContext): number | undefined {
  const meta = context.asset.mediaMetadata
  if (meta && 'sampleRate' in meta && typeof meta.sampleRate === 'number' && Number.isFinite(meta.sampleRate) && meta.sampleRate > 0) {
    return Math.round(meta.sampleRate)
  }
  return probeAudioSampleRateFromBuffer(context.buffer)
}

function probeAudioSampleRateFromBuffer(buffer: Uint8Array): number | undefined {
  if (buffer.byteLength < 12) {
    return undefined
  }
  if (isQuaAudio(buffer) && buffer.byteLength >= 48) {
    return inspectQuaAudio(buffer).sampleRate
  }
  if (isQuaAudioPointer(buffer)) {
    return parseQuaAudioPointer(buffer).sampleRate
  }
  const view = new DataView(buffer.buffer, buffer.byteOffset, buffer.byteLength)
  // RIFF/WAVE
  if (
    buffer[0] === 0x52 && buffer[1] === 0x49 && buffer[2] === 0x46 && buffer[3] === 0x46
    && buffer[8] === 0x57 && buffer[9] === 0x41 && buffer[10] === 0x56 && buffer[11] === 0x45
  ) {
    let pos = 12
    while (pos + 8 <= buffer.byteLength) {
      const id = view.getUint32(pos, false)
      const size = view.getUint32(pos + 4, true)
      if (id === 0x666D7420 && pos + 16 <= buffer.byteLength) {
        const sr = view.getUint32(pos + 12, true)
        return sr > 0 ? sr : undefined
      }
      pos += 8 + size + (size & 1)
    }
  }
  // FLAC ('fLaC' + STREAMINFO block)
  if (
    buffer.byteLength >= 22
    && buffer[0] === 0x66 && buffer[1] === 0x4C && buffer[2] === 0x61 && buffer[3] === 0x43
    && (buffer[4]! & 0x7F) === 0
  ) {
    const sr = (buffer[18]! << 12) | (buffer[19]! << 4) | (buffer[20]! >> 4)
    return sr > 0 ? sr : undefined
  }
  // Ogg Vorbis / Opus ('OggS')
  if (
    buffer.byteLength >= 48
    && buffer[0] === 0x4F && buffer[1] === 0x67 && buffer[2] === 0x67 && buffer[3] === 0x53
  ) {
    const segCount = buffer[26]!
    const payloadPos = 27 + segCount
    if (payloadPos + 16 <= buffer.byteLength) {
      if (
        buffer[payloadPos] === 0x01
        && buffer[payloadPos + 1] === 0x76 && buffer[payloadPos + 2] === 0x6F
        && buffer[payloadPos + 3] === 0x72 && buffer[payloadPos + 4] === 0x62
        && buffer[payloadPos + 5] === 0x69 && buffer[payloadPos + 6] === 0x73
      ) {
        const sr = view.getUint32(payloadPos + 12, true)
        return sr > 0 ? sr : undefined
      }
      if (
        buffer[payloadPos] === 0x4F && buffer[payloadPos + 1] === 0x70
        && buffer[payloadPos + 2] === 0x75 && buffer[payloadPos + 3] === 0x73
      ) {
        return 48000
      }
    }
  }
  return undefined
}

function defaultAudioArgs(
  format: Exclude<AudioPipelineFormat, 'source'>,
  options: AudioPipelineOptions,
  sourceSampleRate?: number,
): string[] {
  const args = ['-y', '-i', '{input}']
  const codec = options.codec ?? defaultAudioCodec(format)
  if (codec) {
    args.push('-c:a', codec)
  }
  if (options.channels) {
    args.push('-ac', String(options.channels))
  }
  // FFmpeg's `loudnorm` filter internally upsamples to 192 kHz for true-peak measurement and
  // leaves the output stream at 192 kHz unless an output sample rate is specified.
  const targetSampleRate = options.sampleRate
    ?? (options.loudnessNormalization && sourceSampleRate
      ? normalizeCodecOutputSampleRate(format, sourceSampleRate)
      : undefined)
  if (targetSampleRate) {
    args.push(...FFMPEG_HIGH_QUALITY_RESAMPLE_ARGS, '-ar', String(targetSampleRate))
  }
  if (options.bitrate) {
    args.push('-b:a', options.bitrate)
  }
  if (options.loudnessNormalization) {
    args.push('-af', 'loudnorm=I=-16:TP=-1.5:LRA=11')
  }
  if (options.extraArgs?.length) {
    args.push(...options.extraArgs)
  }
  args.push('{output}')
  return args
}

function defaultVideoArgs(format: Exclude<VideoPipelineFormat, 'source'>, options: VideoPipelineOptions): string[] {
  const args = ['-y', '-i', '{input}']
  if (options.width || options.height) {
    args.push('-vf', `scale=${options.width ?? -2}:${options.height ?? -2}`)
  }
  if (options.fps) {
    args.push('-r', String(options.fps))
  }
  const codec = options.codec ?? defaultVideoCodec(format)
  if (codec) {
    args.push('-c:v', codec)
  }
  const audioCodec = options.audioCodec ?? defaultVideoAudioCodec(format)
  if (audioCodec) {
    args.push('-c:a', audioCodec)
  }
  if (options.videoBitrate) {
    args.push('-b:v', options.videoBitrate)
  }
  else if (format === 'webm' && codec === 'libvpx-vp9') {
    args.push('-b:v', '0')
  }
  if (options.audioBitrate) {
    args.push('-b:a', options.audioBitrate)
  }
  const crf = options.crf ?? (format === 'webm' && codec === 'libvpx-vp9' ? 32 : undefined)
  if (crf !== undefined) {
    args.push('-crf', String(crf))
  }
  if (options.preset) {
    args.push('-preset', options.preset)
  }
  if (options.pixelFormat) {
    args.push('-pix_fmt', options.pixelFormat)
  }
  if (format === 'mp4' && options.fastStart !== false) {
    args.push('-movflags', '+faststart')
  }
  if (options.extraArgs?.length) {
    args.push(...options.extraArgs)
  }
  args.push('{output}')
  return args
}

function defaultAudioCodec(format: Exclude<AudioPipelineFormat, 'source'>): string | undefined {
  if (format === 'opus') {
    return 'libopus'
  }
  if (format === 'ogg') {
    return 'libvorbis'
  }
  if (format === 'mp3') {
    return 'libmp3lame'
  }
  if (format === 'aac' || format === 'm4a') {
    return 'aac'
  }
  return undefined
}

function defaultVideoCodec(format: Exclude<VideoPipelineFormat, 'source'>): string | undefined {
  if (format === 'ogv')
    return 'libtheora'
  if (format === 'mp4') {
    return 'libx264'
  }
  if (format === 'webm') {
    return 'libvpx-vp9'
  }
  return undefined
}

function defaultVideoAudioCodec(format: Exclude<VideoPipelineFormat, 'source'>): string | undefined {
  if (format === 'ogv')
    return 'libvorbis'
  if (format === 'mp4') {
    return 'aac'
  }
  if (format === 'webm') {
    return 'libopus'
  }
  return undefined
}

function defaultFontArgs(format: FontPipelineFormat, options: FontPipelineOptions): string[] {
  const args = ['{input}', '--output-file={output}']
  if (format === 'woff2' || format === 'woff') {
    args.push(`--flavor=${format}`)
  }
  if (options.text) {
    args.push(`--text=${options.text}`)
  }
  if (options.unicodes?.length) {
    args.push(`--unicodes=${options.unicodes.join(',')}`)
  }
  if (options.glyphs?.length) {
    args.push(`--glyphs=${options.glyphs.join(',')}`)
  }
  return args
}

function imageExtension(format: Exclude<ImagePipelineFormat, 'source'>): string {
  return format === 'jpeg' ? '.jpg' : `.${format}`
}

function audioExtension(format: Exclude<AudioPipelineFormat, 'source'>): string {
  return format === 'opus' ? '.ogg' : `.${format}`
}

function videoExtension(format: Exclude<VideoPipelineFormat, 'source'>): string {
  return `.${format}`
}

function fontExtension(format: Exclude<FontPipelineFormat, 'source'>): string {
  return `.${format}`
}

function updateMediaFormat(metadata: MediaMetadata | undefined, format: string): MediaMetadata | undefined {
  return metadata ? { ...metadata, format: format.toUpperCase() } : undefined
}

function replaceExtension(path: string, extension: string): string {
  const current = extname(path)
  return current ? `${path.slice(0, -current.length)}${extension}` : `${path}${extension}`
}

function calculateHash(buffer: Buffer): string {
  return createHash('sha256').update(buffer).digest('hex')
}

function getErrorMessage(error: unknown): string {
  if (error instanceof Error) {
    return error.message
  }
  return String(error)
}

function clampInteger(value: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, Math.round(value)))
}
