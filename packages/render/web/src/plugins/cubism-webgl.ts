import type { Live2DCubismRuntimeModel, Live2DLoadedModelBundle } from './live2d'

export interface CubismCoreMocLike {
  _release?: () => void
}

export interface CubismCoreModelLike {
  canvasinfo: {
    CanvasWidth: number
    CanvasHeight: number
    CanvasOriginX: number
    CanvasOriginY: number
    PixelsPerUnit: number
  }
  parameters: {
    count: number
    ids: string[]
    minimumValues: Float32Array
    maximumValues: Float32Array
    defaultValues: Float32Array
    values: Float32Array
  }
  parts: {
    count: number
    ids: string[]
    opacities: Float32Array
  }
  drawables: {
    count: number
    ids: string[]
    constantFlags: Uint8Array
    dynamicFlags: Uint8Array
    textureIndices: Int32Array
    drawOrders: Int32Array
    renderOrders: Int32Array
    opacities: Float32Array
    maskCounts: Int32Array
    masks: Int32Array[]
    vertexCounts: Int32Array
    indexCounts: Int32Array
    vertexPositions: Float32Array[]
    vertexUvs: Float32Array[]
    indices: Uint16Array[]
    multiplyColors?: Float32Array
    screenColors?: Float32Array
  }
  update: () => void
  release?: () => void
}

export interface CubismCoreRuntimeLike {
  Moc: {
    fromArrayBuffer: (buffer: ArrayBuffer) => CubismCoreMocLike | null
  }
  Model: {
    fromMoc: (moc: CubismCoreMocLike) => CubismCoreModelLike | null
  }
  Utils: {
    hasBlendAdditiveBit: (flags: number) => boolean
    hasBlendMultiplicativeBit: (flags: number) => boolean
    hasIsDoubleSidedBit: (flags: number) => boolean
    hasIsInvertedMaskBit: (flags: number) => boolean
    hasIsVisibleBit: (flags: number) => boolean
  }
}

export interface CubismCoreDriverOptions {
  core: CubismCoreRuntimeLike
  preserveDrawingBuffer?: boolean
}

interface ParsedExpressionParam {
  id: string
  value: number
  blend: 'Add' | 'Multiply' | 'Overwrite'
}

interface ParsedMotionCurve {
  target: 'Parameter' | 'PartOpacity' | string
  id: string
  fadeInTime?: number
  fadeOutTime?: number
  segments: readonly number[]
}

interface ParsedMotionClip {
  duration: number
  loop: boolean
  areBeziersRestricted: boolean
  curves: readonly ParsedMotionCurve[]
}

interface ActiveMotionState {
  clip: ParsedMotionClip
  loop: boolean
  speed: number
  fadeInSec: number
  fadeOutSec: number
  elapsedSec: number
  finished: boolean
  onFinish?: () => void
}

export function isCubismCoreRuntime(value: unknown): value is CubismCoreRuntimeLike {
  return Boolean(
    value
    && typeof value === 'object'
    && 'Moc' in value
    && 'Model' in value
    && 'Utils' in value
    && typeof (value as CubismCoreRuntimeLike).Moc?.fromArrayBuffer === 'function'
    && typeof (value as CubismCoreRuntimeLike).Model?.fromMoc === 'function',
  )
}

export function isCubismCoreDriverOptions(value: unknown): value is CubismCoreDriverOptions {
  return Boolean(
    value
    && typeof value === 'object'
    && 'core' in value
    && isCubismCoreRuntime((value as CubismCoreDriverOptions).core),
  )
}

export async function createCubismCoreWebModel(
  canvas: HTMLCanvasElement,
  bundle: Live2DLoadedModelBundle,
  options: CubismCoreDriverOptions,
): Promise<Live2DCubismRuntimeModel> {
  const { core, preserveDrawingBuffer = false } = options
  const alignedMocBuffer = bundle.mocBytes.slice().buffer
  const moc = core.Moc.fromArrayBuffer(alignedMocBuffer)
  if (!moc) {
    throw new Error(`Failed to instantiate Cubism Moc for "${bundle.modelPath}".`)
  }
  const coreModel = core.Model.fromMoc(moc)
  if (!coreModel) {
    moc._release?.()
    throw new Error(`Failed to instantiate Cubism Model for "${bundle.modelPath}".`)
  }

  const gl = (
    canvas.getContext('webgl2', { alpha: true, premultipliedAlpha: true, stencil: true, preserveDrawingBuffer })
    || canvas.getContext('webgl', { alpha: true, premultipliedAlpha: true, stencil: true, preserveDrawingBuffer })
  ) as WebGLRenderingContext | null
  if (!gl) {
    coreModel.release?.()
    moc._release?.()
    throw new Error('Failed to create WebGL context for Live2D Cubism rendering.')
  }

  const textures = await Promise.all(
    bundle.textures.map(tex => createWebGLTextureFromBytes(gl, tex.bytes, tex.mimeType || 'image/png')),
  )

  const program = createCubismShaderProgram(gl)
  const maskProgram = createCubismMaskShaderProgram(gl)
  const positionBuffer = gl.createBuffer()
  const uvBuffer = gl.createBuffer()
  const indexBuffer = gl.createBuffer()
  if (!program || !maskProgram || !positionBuffer || !uvBuffer || !indexBuffer) {
    for (const tex of textures) {
      gl.deleteTexture(tex)
    }
    coreModel.release?.()
    moc._release?.()
    throw new Error('Failed to allocate WebGL resources for Live2D Cubism rendering.')
  }

  // Initial setup-pose update to derive clean visible framing bounds.
  coreModel.update()
  const bounds = computeSetupBounds(coreModel, core)

  const paramIndexById = new Map<string, number>()
  for (let i = 0; i < coreModel.parameters.count; i += 1) {
    paramIndexById.set(coreModel.parameters.ids[i], i)
  }
  const partIndexById = new Map<string, number>()
  for (let i = 0; i < coreModel.parts.count; i += 1) {
    partIndexById.set(coreModel.parts.ids[i], i)
  }

  const parsedExpressions = parseExpressionsMap(bundle.expressions)
  const eyeBlinkIds = bundle.manifest.eyeBlinkParameterIds.length > 0
    ? bundle.manifest.eyeBlinkParameterIds
    : ['ParamEyeLOpen', 'ParamEyeROpen']

  const explicitParams = new Map<string, { value: number, weight: number }>()
  let activeExpression: readonly ParsedExpressionParam[] | undefined
  let activeMotion: ActiveMotionState | undefined
  let autoBlinkEnabled = true
  let autoBreathEnabled = true
  let dragX = 0
  let dragY = 0
  let timeSec = 0

  const setParam = (id: string, value: number, weight = 1) => {
    const index = paramIndexById.get(id)
    if (index === undefined || !Number.isFinite(value)) {
      return
    }
    const min = coreModel.parameters.minimumValues[index]
    const max = coreModel.parameters.maximumValues[index]
    const current = coreModel.parameters.values[index]
    const blended = weight >= 1 ? value : current * (1 - weight) + value * weight
    coreModel.parameters.values[index] = Math.min(max, Math.max(min, blended))
  }

  const applyMotionToModel = (motion: ActiveMotionState, dtSec: number) => {
    motion.elapsedSec += Math.max(0, dtSec) * motion.speed
    const duration = motion.clip.duration
    let t = motion.elapsedSec
    if (duration <= 0) {
      if (!motion.loop && !motion.finished) {
        motion.finished = true
        const callback = motion.onFinish
        motion.onFinish = undefined
        callback?.()
      }
      return
    }
    if (motion.loop) {
      t = t % duration
    }
    else if (t >= duration) {
      t = duration
      if (!motion.finished) {
        motion.finished = true
        const callback = motion.onFinish
        motion.onFinish = undefined
        callback?.()
      }
    }

    let weight = 1
    if (motion.fadeInSec > 0 && motion.elapsedSec < motion.fadeInSec) {
      weight = Math.min(weight, Math.max(0, motion.elapsedSec / motion.fadeInSec))
    }
    if (!motion.loop && motion.fadeOutSec > 0) {
      const remaining = duration - t
      if (remaining < motion.fadeOutSec) {
        weight = Math.min(weight, Math.max(0, remaining / motion.fadeOutSec))
      }
    }

    for (const curve of motion.clip.curves) {
      const value = evaluateMotionSegments(curve.segments, t, motion.clip.areBeziersRestricted)
      if (value === undefined) {
        continue
      }
      if (curve.target === 'Parameter') {
        setParam(curve.id, value, weight)
      }
      else if (curve.target === 'PartOpacity') {
        const idx = partIndexById.get(curve.id)
        if (idx !== undefined) {
          coreModel.parts.opacities[idx] = Math.min(1, Math.max(0, value))
        }
      }
    }
  }

  const drawFrame = () => {
    if (canvas.width <= 0 || canvas.height <= 0) {
      return
    }
    gl.viewport(0, 0, canvas.width, canvas.height)
    gl.clearColor(0, 0, 0, 0)
    gl.clearStencil(0)
    gl.clear(gl.COLOR_BUFFER_BIT | gl.STENCIL_BUFFER_BIT)

    gl.disable(gl.DEPTH_TEST)
    gl.enable(gl.BLEND)

    const canvasAspect = canvas.width / canvas.height
    const boundsW = Math.max(0.05, bounds.maxX - bounds.minX)
    const boundsH = Math.max(0.05, bounds.maxY - bounds.minY)
    const centerX = (bounds.minX + bounds.maxX) / 2
    const centerY = (bounds.minY + bounds.maxY) / 2
    const scaleY = 1.76 / Math.max(boundsW / canvasAspect, boundsH)
    const scaleX = scaleY / canvasAspect

    const count = coreModel.drawables.count
    const order = Array.from({ length: count }, (_, i) => i)
    order.sort((a, b) => coreModel.drawables.renderOrders[a] - coreModel.drawables.renderOrders[b])

    for (const i of order) {
      const opacity = coreModel.drawables.opacities[i]
      if (opacity <= 0.001) {
        continue
      }
      if (!core.Utils.hasIsVisibleBit(coreModel.drawables.dynamicFlags[i])) {
        continue
      }
      const idxCount = coreModel.drawables.indexCounts[i]
      const vCount = coreModel.drawables.vertexCounts[i]
      if (idxCount <= 0 || vCount <= 0) {
        continue
      }

      const maskCount = coreModel.drawables.maskCounts[i]
      if (maskCount > 0) {
        gl.enable(gl.STENCIL_TEST)
        gl.clear(gl.STENCIL_BUFFER_BIT)
        gl.colorMask(false, false, false, false)
        gl.stencilMask(0xFF)
        gl.stencilFunc(gl.ALWAYS, 1, 0xFF)
        gl.stencilOp(gl.KEEP, gl.KEEP, gl.REPLACE)
        gl.disable(gl.CULL_FACE)

        const maskList = coreModel.drawables.masks[i]
        gl.useProgram(maskProgram.program)
        gl.uniform4f(maskProgram.uTransform, scaleX, scaleY, centerX, centerY)
        gl.activeTexture(gl.TEXTURE0)
        gl.uniform1i(maskProgram.uTexture, 0)

        for (let m = 0; m < maskCount; m += 1) {
          const maskIdx = maskList[m]
          const maskTexIdx = coreModel.drawables.textureIndices[maskIdx]
          const maskTex = textures[maskTexIdx]
          if (!maskTex || coreModel.drawables.indexCounts[maskIdx] <= 0) {
            continue
          }
          gl.bindTexture(gl.TEXTURE_2D, maskTex)
          bindDrawableGeometry(
            gl,
            maskProgram.aPosition,
            maskProgram.aUv,
            positionBuffer,
            uvBuffer,
            indexBuffer,
            coreModel.drawables.vertexPositions[maskIdx],
            coreModel.drawables.vertexUvs[maskIdx],
            coreModel.drawables.indices[maskIdx],
          )
          gl.drawElements(gl.TRIANGLES, coreModel.drawables.indexCounts[maskIdx], gl.UNSIGNED_SHORT, 0)
        }

        gl.colorMask(true, true, true, true)
        gl.stencilMask(0x00)
        const inverted = core.Utils.hasIsInvertedMaskBit(coreModel.drawables.constantFlags[i])
        gl.stencilFunc(inverted ? gl.NOTEQUAL : gl.EQUAL, 1, 0xFF)
        gl.stencilOp(gl.KEEP, gl.KEEP, gl.KEEP)
      }
      else {
        gl.disable(gl.STENCIL_TEST)
      }

      const cflags = coreModel.drawables.constantFlags[i]
      if (core.Utils.hasIsDoubleSidedBit(cflags)) {
        gl.disable(gl.CULL_FACE)
      }
      else {
        gl.disable(gl.CULL_FACE)
      }

      if (core.Utils.hasBlendAdditiveBit(cflags)) {
        gl.blendFunc(gl.ONE, gl.ONE)
      }
      else if (core.Utils.hasBlendMultiplicativeBit(cflags)) {
        gl.blendFuncSeparate(gl.DST_COLOR, gl.ONE_MINUS_SRC_ALPHA, gl.ZERO, gl.ONE)
      }
      else {
        gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA)
      }

      const texIdx = coreModel.drawables.textureIndices[i]
      const texture = textures[texIdx]
      if (!texture) {
        continue
      }

      gl.useProgram(program.program)
      gl.uniform4f(program.uTransform, scaleX, scaleY, centerX, centerY)
      gl.uniform1f(program.uOpacity, opacity)

      const mColors = coreModel.drawables.multiplyColors
      const sColors = coreModel.drawables.screenColors
      const baseOffset = i * 4
      if (mColors && baseOffset + 3 < mColors.length) {
        gl.uniform4f(
          program.uMultiplyColor,
          mColors[baseOffset],
          mColors[baseOffset + 1],
          mColors[baseOffset + 2],
          mColors[baseOffset + 3],
        )
      }
      else {
        gl.uniform4f(program.uMultiplyColor, 1, 1, 1, 1)
      }
      if (sColors && baseOffset + 3 < sColors.length) {
        gl.uniform4f(
          program.uScreenColor,
          sColors[baseOffset],
          sColors[baseOffset + 1],
          sColors[baseOffset + 2],
          sColors[baseOffset + 3],
        )
      }
      else {
        gl.uniform4f(program.uScreenColor, 0, 0, 0, 1)
      }

      gl.activeTexture(gl.TEXTURE0)
      gl.bindTexture(gl.TEXTURE_2D, texture)
      gl.uniform1i(program.uTexture, 0)

      bindDrawableGeometry(
        gl,
        program.aPosition,
        program.aUv,
        positionBuffer,
        uvBuffer,
        indexBuffer,
        coreModel.drawables.vertexPositions[i],
        coreModel.drawables.vertexUvs[i],
        coreModel.drawables.indices[i],
      )
      gl.drawElements(gl.TRIANGLES, idxCount, gl.UNSIGNED_SHORT, 0)
    }

    gl.disable(gl.STENCIL_TEST)
  }

  return {
    setExpression: (name) => {
      activeExpression = parsedExpressions.get(name)
    },
    resetExpression: () => {
      activeExpression = undefined
    },
    startMotion: (group, index, _priority, onFinish, motionOptions) => {
      const groupMotions = bundle.motions[group]
      const targetMotion = groupMotions?.[index] ?? groupMotions?.[0]
      if (!targetMotion) {
        onFinish?.()
        return
      }
      const clip = parseMotionClip(targetMotion.json)
      activeMotion = {
        clip,
        loop: motionOptions?.loop === true,
        speed: motionOptions?.speed && Number.isFinite(motionOptions.speed) && motionOptions.speed > 0
          ? motionOptions.speed
          : 1,
        fadeInSec: motionOptions?.fadeInMs !== undefined
          ? Math.max(0, motionOptions.fadeInMs / 1000)
          : (targetMotion.fadeInTime ?? 0.25),
        fadeOutSec: motionOptions?.fadeOutMs !== undefined
          ? Math.max(0, motionOptions.fadeOutMs / 1000)
          : (targetMotion.fadeOutTime ?? 0.25),
        elapsedSec: 0,
        finished: false,
        onFinish,
      }
    },
    stopAllMotions: () => {
      activeMotion = undefined
    },
    setParameterValueById: (id, value, weight = 1) => {
      explicitParams.set(id, { value, weight })
    },
    setDragging: (x, y) => {
      dragX = Number.isFinite(x) ? Math.max(-1, Math.min(1, x)) : 0
      dragY = Number.isFinite(y) ? Math.max(-1, Math.min(1, y)) : 0
    },
    setAutoBlinkEnabled: (enabled) => {
      autoBlinkEnabled = enabled
    },
    setAutoBreathEnabled: (enabled) => {
      autoBreathEnabled = enabled
    },
    update: (deltaSeconds) => {
      const dt = Math.max(0, Math.min(0.1, Number.isFinite(deltaSeconds) ? deltaSeconds : 0))
      timeSec += dt

      // Restore defaults each frame so animations/expressions/lip-sync compose without drift.
      coreModel.parameters.values.set(coreModel.parameters.defaultValues)

      if (activeMotion) {
        applyMotionToModel(activeMotion, dt)
      }

      if (activeExpression) {
        for (const item of activeExpression) {
          const idx = paramIndexById.get(item.id)
          if (idx === undefined) {
            continue
          }
          const cur = coreModel.parameters.values[idx]
          if (item.blend === 'Add') {
            setParam(item.id, cur + item.value, 1)
          }
          else if (item.blend === 'Multiply') {
            setParam(item.id, cur * item.value, 1)
          }
          else {
            setParam(item.id, item.value, 1)
          }
        }
      }

      if (autoBreathEnabled) {
        setParam('ParamBreath', 0.5 + 0.5 * Math.sin(timeSec * 1.9), 0.7)
        if (!activeMotion) {
          setParam('ParamAngleX', Math.sin(timeSec * 0.9) * 3, 0.35)
          setParam('ParamAngleZ', Math.sin(timeSec * 0.65) * 2.5, 0.35)
        }
      }

      if (autoBlinkEnabled) {
        const cycle = timeSec % 4.2
        const blinkOpen = cycle > 4.02 ? 0.5 - 0.5 * Math.cos(((cycle - 4.02) / 0.18) * Math.PI * 2) : 1
        for (const eyeId of eyeBlinkIds) {
          setParam(eyeId, blinkOpen, 1)
        }
      }

      if (dragX !== 0 || dragY !== 0) {
        setParam('ParamAngleX', dragX * 30, 0.8)
        setParam('ParamAngleY', dragY * 30, 0.8)
        setParam('ParamBodyAngleX', dragX * 10, 0.8)
        setParam('ParamEyeBallX', dragX, 0.9)
        setParam('ParamEyeBallY', dragY, 0.9)
      }

      for (const [id, entry] of explicitParams) {
        setParam(id, entry.value, entry.weight)
      }

      coreModel.update()
    },
    draw: () => {
      drawFrame()
    },
    destroy: () => {
      gl.deleteBuffer(positionBuffer)
      gl.deleteBuffer(uvBuffer)
      gl.deleteBuffer(indexBuffer)
      gl.deleteProgram(program.program)
      gl.deleteProgram(maskProgram.program)
      for (const tex of textures) {
        gl.deleteTexture(tex)
      }
      coreModel.release?.()
      moc._release?.()
    },
  }
}

function computeSetupBounds(
  model: CubismCoreModelLike,
  core: CubismCoreRuntimeLike,
): { minX: number, maxX: number, minY: number, maxY: number } {
  let minX = Number.POSITIVE_INFINITY
  let maxX = Number.NEGATIVE_INFINITY
  let minY = Number.POSITIVE_INFINITY
  let maxY = Number.NEGATIVE_INFINITY

  for (let i = 0; i < model.drawables.count; i += 1) {
    if (!core.Utils.hasIsVisibleBit(model.drawables.dynamicFlags[i]) || model.drawables.opacities[i] <= 0.01) {
      continue
    }
    const positions = model.drawables.vertexPositions[i]
    const count = model.drawables.vertexCounts[i] * 2
    for (let j = 0; j + 1 < count; j += 2) {
      const x = positions[j]
      const y = positions[j + 1]
      if (x < minX)
        minX = x
      if (x > maxX)
        maxX = x
      if (y < minY)
        minY = y
      if (y > maxY)
        maxY = y
    }
  }

  if (!Number.isFinite(minX) || !Number.isFinite(minY)) {
    const ppu = model.canvasinfo.PixelsPerUnit || 1000
    const halfW = (model.canvasinfo.CanvasWidth || ppu) / (2 * ppu)
    const halfH = (model.canvasinfo.CanvasHeight || ppu) / (2 * ppu)
    return { minX: -halfW, maxX: halfW, minY: -halfH, maxY: halfH }
  }
  return { minX, maxX, minY, maxY }
}

function parseExpressionsMap(expressions: Readonly<Record<string, unknown>>): Map<string, readonly ParsedExpressionParam[]> {
  const map = new Map<string, readonly ParsedExpressionParam[]>()
  for (const [name, raw] of Object.entries(expressions)) {
    if (!raw || typeof raw !== 'object') {
      continue
    }
    const params = (raw as { Parameters?: unknown }).Parameters
    if (!Array.isArray(params)) {
      continue
    }
    const parsed: ParsedExpressionParam[] = []
    for (const item of params) {
      if (!item || typeof item !== 'object') {
        continue
      }
      const id = (item as { Id?: unknown }).Id
      const value = (item as { Value?: unknown }).Value
      const blend = (item as { Blend?: unknown }).Blend
      if (typeof id === 'string' && typeof value === 'number' && Number.isFinite(value)) {
        parsed.push({
          id,
          value,
          blend: blend === 'Add' || blend === 'Multiply' || blend === 'Overwrite' ? blend : 'Add',
        })
      }
    }
    map.set(name, parsed)
  }
  return map
}

function parseMotionClip(raw: unknown): ParsedMotionClip {
  const obj = raw && typeof raw === 'object' ? raw as Record<string, unknown> : {}
  const meta = obj.Meta && typeof obj.Meta === 'object' ? obj.Meta as Record<string, unknown> : {}
  const duration = typeof meta.Duration === 'number' && Number.isFinite(meta.Duration) ? meta.Duration : 0
  const loop = meta.Loop === true
  const areBeziersRestricted = meta.AreBeziersRestricted !== false
  const rawCurves = Array.isArray(obj.Curves) ? obj.Curves : []
  const curves: ParsedMotionCurve[] = []

  for (const item of rawCurves) {
    if (!item || typeof item !== 'object') {
      continue
    }
    const curve = item as Record<string, unknown>
    if (typeof curve.Target !== 'string' || typeof curve.Id !== 'string' || !Array.isArray(curve.Segments)) {
      continue
    }
    const segments = curve.Segments.filter((n): n is number => typeof n === 'number' && Number.isFinite(n))
    if (segments.length >= 2) {
      curves.push({
        target: curve.Target,
        id: curve.Id,
        ...(typeof curve.FadeInTime === 'number' ? { fadeInTime: curve.FadeInTime } : {}),
        ...(typeof curve.FadeOutTime === 'number' ? { fadeOutTime: curve.FadeOutTime } : {}),
        segments,
      })
    }
  }
  return { duration, loop, areBeziersRestricted, curves }
}

function evaluateMotionSegments(segments: readonly number[], time: number, restricted: boolean): number | undefined {
  if (segments.length < 2) {
    return undefined
  }
  let p0t = segments[0]
  let p0v = segments[1]
  if (time <= p0t) {
    return p0v
  }
  let i = 2
  while (i < segments.length) {
    const type = segments[i]
    if (type === 0 && i + 2 < segments.length) {
      const t1 = segments[i + 1]
      const v1 = segments[i + 2]
      if (time <= t1) {
        const span = t1 - p0t
        if (span <= 0) {
          return v1
        }
        return p0v + ((time - p0t) / span) * (v1 - p0v)
      }
      p0t = t1
      p0v = v1
      i += 3
    }
    else if (type === 1 && i + 6 < segments.length) {
      const ct1 = segments[i + 1]
      const cv1 = segments[i + 2]
      const ct2 = segments[i + 3]
      const cv2 = segments[i + 4]
      const t1 = segments[i + 5]
      const v1 = segments[i + 6]
      if (time <= t1) {
        const span = t1 - p0t
        if (span <= 0) {
          return v1
        }
        const u = restricted
          ? (time - p0t) / span
          : solveCubicTime(p0t, ct1, ct2, t1, time)
        return evalCubic(p0v, cv1, cv2, v1, u)
      }
      p0t = t1
      p0v = v1
      i += 7
    }
    else if ((type === 2 || type === 3) && i + 2 < segments.length) {
      const t1 = segments[i + 1]
      const v1 = segments[i + 2]
      if (time < t1) {
        return type === 2 ? p0v : v1
      }
      p0t = t1
      p0v = v1
      i += 3
    }
    else {
      break
    }
  }
  return p0v
}

function evalCubic(p0: number, p1: number, p2: number, p3: number, u: number): number {
  const inv = 1 - u
  return inv * inv * inv * p0 + 3 * inv * inv * u * p1 + 3 * inv * u * u * p2 + u * u * u * p3
}

function solveCubicTime(t0: number, ct1: number, ct2: number, t1: number, targetT: number): number {
  let lo = 0
  let hi = 1
  for (let step = 0; step < 8; step += 1) {
    const mid = (lo + hi) * 0.5
    const t = evalCubic(t0, ct1, ct2, t1, mid)
    if (t < targetT) {
      lo = mid
    }
    else {
      hi = mid
    }
  }
  return (lo + hi) * 0.5
}

async function createWebGLTextureFromBytes(
  gl: WebGLRenderingContext,
  bytes: Uint8Array,
  mimeType: string,
): Promise<WebGLTexture> {
  const imageSource = await decodeImageBytes(bytes, mimeType)
  const texture = gl.createTexture()
  if (!texture) {
    throw new Error('Failed to create WebGL texture.')
  }
  gl.bindTexture(gl.TEXTURE_2D, texture)
  const isBitmap = 'ImageBitmap' in globalThis && imageSource instanceof ImageBitmap
  gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, isBitmap ? 0 : 1)
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR)
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR)
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE)
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE)
  gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, imageSource as TexImageSource)
  if ('close' in imageSource && typeof imageSource.close === 'function') {
    imageSource.close()
  }
  return texture
}

export async function decodeImageBytes(
  bytes: Uint8Array,
  mimeType = 'image/png',
  premultiply: 'premultiply' | 'none' = 'premultiply',
): Promise<ImageBitmap | HTMLImageElement> {
  const blob = new Blob([bytes.slice().buffer], { type: mimeType })
  if (typeof createImageBitmap === 'function') {
    return await createImageBitmap(blob, { premultiplyAlpha: premultiply })
  }
  const url = URL.createObjectURL(blob)
  try {
    return await new Promise<HTMLImageElement>((resolve, reject) => {
      const img = new Image()
      img.onload = () => resolve(img)
      img.onerror = () => reject(new Error('Failed to decode image asset.'))
      img.src = url
    })
  }
  finally {
    URL.revokeObjectURL(url)
  }
}

function bindDrawableGeometry(
  gl: WebGLRenderingContext,
  aPosition: number,
  aUv: number,
  positionBuffer: WebGLBuffer,
  uvBuffer: WebGLBuffer,
  indexBuffer: WebGLBuffer,
  positions: Float32Array,
  uvs: Float32Array,
  indices: Uint16Array,
): void {
  gl.bindBuffer(gl.ARRAY_BUFFER, positionBuffer)
  gl.bufferData(gl.ARRAY_BUFFER, positions, gl.DYNAMIC_DRAW)
  gl.enableVertexAttribArray(aPosition)
  gl.vertexAttribPointer(aPosition, 2, gl.FLOAT, false, 0, 0)

  gl.bindBuffer(gl.ARRAY_BUFFER, uvBuffer)
  gl.bufferData(gl.ARRAY_BUFFER, uvs, gl.DYNAMIC_DRAW)
  gl.enableVertexAttribArray(aUv)
  gl.vertexAttribPointer(aUv, 2, gl.FLOAT, false, 0, 0)

  gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, indexBuffer)
  gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, indices, gl.DYNAMIC_DRAW)
}

function compileShader(gl: WebGLRenderingContext, type: number, source: string): WebGLShader | null {
  const shader = gl.createShader(type)
  if (!shader) {
    return null
  }
  gl.shaderSource(shader, source)
  gl.compileShader(shader)
  if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS)) {
    gl.deleteShader(shader)
    return null
  }
  return shader
}

function linkProgram(gl: WebGLRenderingContext, vsSource: string, fsSource: string): WebGLProgram | null {
  const vs = compileShader(gl, gl.VERTEX_SHADER, vsSource)
  const fs = compileShader(gl, gl.FRAGMENT_SHADER, fsSource)
  if (!vs || !fs) {
    if (vs)
      gl.deleteShader(vs)
    if (fs)
      gl.deleteShader(fs)
    return null
  }
  const program = gl.createProgram()
  if (!program) {
    gl.deleteShader(vs)
    gl.deleteShader(fs)
    return null
  }
  gl.attachShader(program, vs)
  gl.attachShader(program, fs)
  gl.linkProgram(program)
  gl.deleteShader(vs)
  gl.deleteShader(fs)
  if (!gl.getProgramParameter(program, gl.LINK_STATUS)) {
    gl.deleteProgram(program)
    return null
  }
  return program
}

function createCubismShaderProgram(gl: WebGLRenderingContext) {
  const program = linkProgram(
    gl,
    `attribute vec2 a_position;
attribute vec2 a_uv;
uniform vec4 u_transform;
varying vec2 v_texCoord;
void main() {
  vec2 pos = (a_position - u_transform.zw) * u_transform.xy;
  gl_Position = vec4(pos, 0.0, 1.0);
  v_texCoord = vec2(a_uv.x, 1.0 - a_uv.y);
}`,
    `precision mediump float;
uniform sampler2D u_texture;
uniform float u_opacity;
uniform vec4 u_multiplyColor;
uniform vec4 u_screenColor;
varying vec2 v_texCoord;
void main() {
  vec4 texColor = texture2D(u_texture, v_texCoord);
  texColor.rgb *= u_multiplyColor.rgb;
  texColor.rgb = clamp(texColor.rgb + u_screenColor.rgb * texColor.a - texColor.rgb * u_screenColor.rgb, 0.0, 1.0);
  gl_FragColor = texColor * (u_opacity * u_multiplyColor.a);
}`,
  )
  if (!program) {
    return null
  }
  return {
    program,
    aPosition: gl.getAttribLocation(program, 'a_position'),
    aUv: gl.getAttribLocation(program, 'a_uv'),
    uTransform: gl.getUniformLocation(program, 'u_transform'),
    uTexture: gl.getUniformLocation(program, 'u_texture'),
    uOpacity: gl.getUniformLocation(program, 'u_opacity'),
    uMultiplyColor: gl.getUniformLocation(program, 'u_multiplyColor'),
    uScreenColor: gl.getUniformLocation(program, 'u_screenColor'),
  }
}

function createCubismMaskShaderProgram(gl: WebGLRenderingContext) {
  const program = linkProgram(
    gl,
    `attribute vec2 a_position;
attribute vec2 a_uv;
uniform vec4 u_transform;
varying vec2 v_texCoord;
void main() {
  vec2 pos = (a_position - u_transform.zw) * u_transform.xy;
  gl_Position = vec4(pos, 0.0, 1.0);
  v_texCoord = vec2(a_uv.x, 1.0 - a_uv.y);
}`,
    `precision mediump float;
uniform sampler2D u_texture;
varying vec2 v_texCoord;
void main() {
  float a = texture2D(u_texture, v_texCoord).a;
  if (a < 0.02) discard;
  gl_FragColor = vec4(1.0);
}`,
  )
  if (!program) {
    return null
  }
  return {
    program,
    aPosition: gl.getAttribLocation(program, 'a_position'),
    aUv: gl.getAttribLocation(program, 'a_uv'),
    uTransform: gl.getUniformLocation(program, 'u_transform'),
    uTexture: gl.getUniformLocation(program, 'u_texture'),
  }
}
