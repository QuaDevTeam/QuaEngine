import type {
  SceneHost,
  SceneHostCaptureResult,
  SceneHostInputEvent,
  SceneHostInputListener,
  SceneHostNode,
  SceneHostResource,
} from '@quajs/scene-host'
import type { SceneScriptBridge } from './bridge'
import type { SceneTickListener } from './globals'
import { packAudioLiveEffects } from '@quajs/audio-effects'
import { callSceneHost } from './bridge'

export type { SceneScriptBridge } from './bridge'
export interface SceneScriptHostOptions {
  bridge: SceneScriptBridge
  resourcePath: (path: string) => string
  storagePath: (path: string) => string
  onTick: (listener: SceneTickListener) => () => void
  capabilities: SceneHost['capabilities']
}

/** A native projection host. Its maps contain resource leases and node handles only. */
export function createSceneScriptHost(options: SceneScriptHostOptions): SceneHost & { destroy: () => void } {
  const { bridge, resourcePath, storagePath, onTick } = options
  const call = <T = void>(method: string, payload?: unknown) => callSceneHost<T>(bridge, method, payload)
  let sequence = 0
  const nodes = new Map<string, SceneHostNode>()
  const children = new Map<string, SceneHostNode[]>()
  const parents = new Map<string, string>()
  const metadata = new Map<string, Record<string, unknown>>()
  const leases = new Map<string, { resource: SceneHostResource, count: number }>()
  const inputs = new Set<SceneHostInputListener>()
  const layouts = new Set<() => void>()
  const ended = new Map<string, Set<() => void>>()
  const videoResults = new Map<string, { playbackId: string, apply: (outcome: 'ended' | 'error') => void }>()
  const frames = new Map<number, (time: number) => void>()
  const captures = new Map<string, { resolve: (capture: SceneHostCaptureResult) => void, reject: (error: Error) => void }>()
  const live2dMotionListeners = new Map<string, Set<(payload: { playbackId: string, group: string, index?: number, name?: string }) => void>>()
  const spineAnimListeners = new Map<string, Set<(payload: { playbackId: string, trackIndex: number, animation: string }) => void>>()
  const embedEventListeners = new Map<string, Set<(event: string, payload?: Record<string, unknown>) => void>>()
  const activeDynamicDisposers = new Set<() => void>()
  let destroyed = false
  const root = { id: 'root', kind: 'root' }
  nodes.set(root.id, root)
  const remove = (node: SceneHostNode) => {
    for (const child of children.get(node.id) || [])
      remove(child)
    const parent = parents.get(node.id)
    if (parent)
      children.set(parent, (children.get(parent) || []).filter(child => child.id !== node.id))
    parents.delete(node.id)
    children.delete(node.id)
    videoResults.delete(node.id)
    nodes.delete(node.id)
    metadata.delete(node.id)
  }
  const read = (path: string) => call<boolean>('file_exists', { path }) ? bridge.read(path) : undefined
  const write = (path: string, bytes: Uint8Array) => {
    if (!bridge.write(path, bytes))
      throw new Error(`Cannot write Scene storage: ${path}`)
  }
  let dispatch: Promise<void> = Promise.resolve()
  const disposeTick = onTick((time, events) => {
    const callbacks = [...frames.values()]
    frames.clear()
    for (const callback of callbacks)
      callback(time)
    for (const entry of events) {
      const event = entry as SceneHostInputEvent & { type?: string, id?: string }
      if (event.type === 'layout') {
        for (const listener of layouts)
          listener()
      }
      else if (event.type === 'video-result') {
        const result = entry as { id: string, playbackId: string, outcome: 'ended' | 'error' }
        const current = videoResults.get(result.id)
        if (current && current.playbackId === result.playbackId && (result.outcome === 'ended' || result.outcome === 'error')) {
          videoResults.delete(result.id)
          current.apply(result.outcome)
        }
      }
      else if (event.type === 'audio-ended') {
        for (const listener of ended.get(event.id || '') || [])
          listener()
      }
      else if (event.type === 'live2d-motion-ended') {
        const payload = entry as { id?: string, playbackId?: string, group?: string, index?: number, name?: string }
        if (payload.id && payload.playbackId && payload.group) {
          for (const listener of live2dMotionListeners.get(payload.id) || [])
            listener({ playbackId: payload.playbackId, group: payload.group, ...(payload.index !== undefined ? { index: payload.index } : {}), ...(payload.name !== undefined ? { name: payload.name } : {}) })
        }
      }
      else if (event.type === 'spine-animation-ended') {
        const payload = entry as { id?: string, playbackId?: string, trackIndex?: number, animation?: string }
        if (payload.id && payload.playbackId && payload.trackIndex !== undefined && payload.animation) {
          for (const listener of spineAnimListeners.get(payload.id) || [])
            listener({ playbackId: payload.playbackId, trackIndex: payload.trackIndex, animation: payload.animation })
        }
      }
      else if (event.type === 'embed-event') {
        const payload = entry as { id?: string, event?: string, payload?: Record<string, unknown> }
        if (payload.id && payload.event) {
          for (const listener of embedEventListeners.get(payload.id) || [])
            listener(payload.event, payload.payload)
        }
      }
      else if (event.type === 'capture-ready') {
        const result = entry as { id: string, path?: string, error?: string, mimeType: string, width: number, height: number }
        const pending = captures.get(result.id)
        captures.delete(result.id)
        if (!pending)
          continue
        try {
          if (result.error || !result.path)
            throw new Error(result.error || 'Scene capture returned no image')
          pending.resolve({ bytes: bridge.read(result.path), mimeType: result.mimeType, width: result.width, height: result.height, capturedAt: time })
        }
        catch (error) { pending.reject(error instanceof Error ? error : new Error(String(error))) }
        finally {
          if (result.path)
            call('file_delete', { path: result.path })
        }
      }
      else {
        // Preserve event ordering across asynchronous pipeline dispatch.
        dispatch = dispatch.then(async () => {
          if (destroyed)
            return
          for (const listener of [...inputs])
            await listener(event)
        }).catch(error => call('log', { level: 'error', text: String(error) }))
      }
    }
  })
  const release = (resource: SceneHostResource) => {
    const lease = leases.get(resource.id)
    if (!lease || --lease.count > 0)
      return
    leases.delete(resource.id)
    call('resource_release', { id: resource.id })
  }
  const retain = (resource: SceneHostResource) => {
    const lease = leases.get(resource.id)
    if (!lease)
      throw new Error(`Scene resource already released: ${resource.id}`)
    lease.count++
  }
  const capture = (node: string, options: Record<string, unknown>, viewport?: unknown): Promise<SceneHostCaptureResult> => {
    if (destroyed)
      return Promise.reject(new Error('Scene host is destroyed'))
    const id = `capture${++sequence}`
    return new Promise((resolve, reject) => {
      captures.set(id, { resolve, reject })
      try {
        call('capture_node', { id, node, options, viewport })
      }
      catch (error) {
        captures.delete(id)
        reject(error)
      }
    })
  }
  const host: SceneHost & { destroy: () => void } = {
    runtime: {
      now: () => performance.now(),
      setTargetFrameRate: value => call('frame_rate', { value }),
      warn: (message, details) => call('log', { level: 'warn', text: message, details }),
      error: (message, details) => call('log', { level: 'error', text: message, details }),
    },
    nodes: {
      getRootNode: () => root,
      getNodeChildren: node => children.get(node.id) || [],
      createNode(kind, options = {}) {
        const node = { id: `n${++sequence}`, kind, name: options.name }
        nodes.set(node.id, node)
        call('node_create', { ...node, parent: options.parent?.id || root.id })
        const parent = options.parent || root
        parents.set(node.id, parent.id)
        children.set(parent.id, [...(children.get(parent.id) || []), node])
        return node
      },
      destroyNode(node) {
        call('node_destroy', { id: node.id })
        remove(node)
      },
      appendChild(parent, child) {
        const oldParent = parents.get(child.id)
        if (oldParent)
          children.set(oldParent, (children.get(oldParent) || []).filter(node => node.id !== child.id))
        parents.set(child.id, parent.id)
        children.set(parent.id, [...(children.get(parent.id) || []), child])
        call('node_parent', { id: child.id, parent: parent.id })
      },
      removeChild(parent, child) {
        children.set(parent.id, (children.get(parent.id) || []).filter(node => node.id !== child.id))
        parents.delete(child.id)
        call('node_parent', { id: child.id })
      },
      clearChildren(node) {
        for (const child of [...(children.get(node.id) || [])])
          remove(child)
        call('node_clear', { id: node.id })
      },
      setNodeVisible: (node, visible) => call('node_visible', { id: node.id, visible }),
      setNodeTransform: (node, transform) => call('node_transform', { id: node.id, transform }),
      measureText: (text, style, maxWidth) => call('measure_text', { text, style, maxWidth }),
      setNodeText: (node, text, style) => call('node_text', { id: node.id, text, style }),
      setNodeRichText: (node, text, style) => call('node_text', { id: node.id, text, style, rich: true }),
      setNodeSprite(node, resource, options) {
        const video = options?.video
        if (video?.playbackId && video.onResult)
          videoResults.set(node.id, { playbackId: video.playbackId, apply: video.onResult })
        else
          videoResults.delete(node.id)
        call('node_sprite', { id: node.id, resource: resource?.id, options })
      },
      setNodeControl: (node, control) => call('node_control', { id: node.id, control }),
      setNodeColor: (node, color) => call('node_box', { id: node.id, style: { backgroundColor: color } }),
      setNodeBoxStyle: (node, style) => call('node_box', { id: node.id, style }),
      setNodeMetadata(node, value) {
        metadata.set(node.id, value)
        call('node_metadata', { id: node.id, metadata: value })
      },
      getNodeMetadata: node => metadata.get(node.id),
      hitTest(node, point, options) {
        const id = call<string | null>('hit_test', { id: node.id, point, options })
        return id && nodes.has(id) ? { node: nodes.get(id)!, metadata: metadata.get(id) } : undefined
      },
      getContainerSize: () => call('container_size'),
      getDevicePixelRatio: () => 1,
      onLayoutChange(listener) {
        layouts.add(listener)
        return () => layouts.delete(listener)
      },
    },
    assets: {
      async loadBytes(source) { return bridge.read(resourcePath(source)) },
      async writeBytes(path, bytes) { write(storagePath(path), bytes) },
      async readBytes(path) { return read(storagePath(path)) },
      async deleteFile(path) { call('file_delete', { path: storagePath(path) }) },
      async listFiles(path) { return call('file_list', { path: storagePath(path) }) },
      async createResource(kind, bytes, options = {}) {
        const id = options.id || `r${++sequence}`
        const existing = leases.get(id)
        if (existing) {
          if (existing.resource.kind !== kind)
            throw new Error(`Scene resource kind mismatch: ${id}`)
          existing.count++
          return existing.resource
        }
        const result = JSON.parse(bridge.resource(JSON.stringify({ ...options, id, kind }), bytes))
        if (result.error)
          throw new Error(result.error)
        const resource = result.value as SceneHostResource
        leases.set(id, { resource, count: 1 })
        return resource
      },
      retainResource: retain,
      releaseResource: release,
    },
    storage: {
      async readText(path) {
        const bytes = read(storagePath(path))
        return bytes ? new TextDecoder().decode(bytes) : undefined
      },
      async writeText(path, value) { write(storagePath(path), new TextEncoder().encode(value)) },
      async readBytes(path) { return read(storagePath(path)) },
      async writeBytes(path, bytes) { write(storagePath(path), bytes) },
      async delete(path) { call('file_delete', { path: storagePath(path) }) },
      async list(path) { return call('file_list', { path: storagePath(path) }) },
      async ensureDir(path) { call('file_mkdir', { path: storagePath(path) }) },
      async move(from, to) { call('file_move', { from: storagePath(from), to: storagePath(to) }) },
    },
    audio: {
      async createAudioHandle(resource, options = {}) {
        const id = options.id || `a${++sequence}`
        retain(resource)
        try {
          call('audio_create', { id, resource: resource.id, options })
        }
        catch (error) {
          release(resource)
          throw error
        }
        let disposed = false
        const action = (method: string, value?: unknown) => {
          if (!disposed)
            call(method, { id, value })
        }
        return {
          id,
          play: () => action('audio_play'),
          pause: () => action('audio_pause'),
          stop: () => action('audio_stop'),
          setVolume: value => action('audio_volume', value),
          setLoop: value => action('audio_loop', value),
          setPlaybackRate: value => action('audio_rate', value),
          setSpatial: value => action('audio_spatial', value ?? null),
          setEffects: (effects, trackId) => action('audio_effects', packAudioLiveEffects(trackId, effects)),
          seek: value => action('audio_seek', value),
          getPosition: () => disposed ? undefined : call<number>('audio_position', { id }),
          onEnded(listener) {
            const listeners = ended.get(id) || new Set()
            listeners.add(listener)
            ended.set(id, listeners)
            return () => listeners.delete(listener)
          },
          dispose() {
            if (disposed)
              return
            action('audio_dispose')
            disposed = true
            ended.delete(id)
            release(resource)
          },
        }
      },
      setBusVolume: (bus, volume) => call('audio_bus_volume', { bus, volume }),
      setListener: listener => call('audio_listener', { value: listener ?? null }),
    },
    fonts: {
      registerFontFace: (resource, options) => call('font_register', { resource: resource.id, options }),
      unregisterFontFace: id => call('font_unregister', { id }),
    },
    live2d: {
      async mountModel(node, mountOptions) {
        const id = mountOptions.id || `live2d${++sequence}`
        const leased: SceneHostResource[] = []
        const leaseBinary = async (kind: 'custom' | 'texture', bytes: Uint8Array, source: string, mimeType?: string) => {
          try {
            const res = await host.assets.createResource(kind, bytes, { source, mimeType })
            leased.push(res)
            return res
          }
          catch (error) {
            if (kind === 'texture') {
              const fallback = await host.assets.createResource('custom', bytes, { source, mimeType })
              leased.push(fallback)
              return fallback
            }
            throw error
          }
        }
        const releaseLeased = (items: SceneHostResource[]) => {
          for (const res of items)
            release(res)
        }
        let disposed = false
        const serializeModel = async (opts: typeof mountOptions) => {
          const prev = leased.splice(0, leased.length)
          try {
            const mocResource = await leaseBinary('custom', opts.mocBytes, opts.modelPath, 'application/octet-stream')
            const textureResources = await Promise.all(opts.textures.map(async tex => ({
              path: tex.path,
              resource: (await leaseBinary('texture', tex.bytes, tex.path, tex.mimeType)).id,
              mimeType: tex.mimeType,
            })))
            releaseLeased(prev)
            return {
              id,
              tag: 'live2d',
              node: node.id,
              modelPath: opts.modelPath,
              manifestJson: opts.manifestJson,
              mocResource: mocResource.id,
              textures: textureResources,
              physicsJson: opts.physicsJson,
              poseJson: opts.poseJson,
              expressions: opts.expressions,
              motions: opts.motions,
              width: opts.width,
              height: opts.height,
              expression: opts.expression,
              motion: opts.motion,
              params: opts.params,
              lipSync: opts.lipSync,
              autoBlink: opts.autoBlink,
              autoBreath: opts.autoBreath,
              physics: opts.physics,
              lookAt: opts.lookAt,
              contentPackageId: opts.contentPackageId,
              metadata: opts.metadata,
            }
          }
          catch (error) {
            releaseLeased(leased.splice(0, leased.length))
            if (disposed)
              releaseLeased(prev)
            else
              leased.push(...prev)
            throw error
          }
        }
        try {
          call('live2d_mount', await serializeModel(mountOptions))
        }
        catch (error) {
          releaseLeased(leased.splice(0, leased.length))
          throw error
        }
        const dispose = () => {
          if (disposed)
            return
          disposed = true
          activeDynamicDisposers.delete(dispose)
          live2dMotionListeners.delete(id)
          releaseLeased(leased.splice(0, leased.length))
          call('live2d_dispose', { id })
        }
        activeDynamicDisposers.add(dispose)
        return {
          async update(nextOptions) {
            if (disposed)
              return
            const payload = await serializeModel(nextOptions)
            if (disposed) {
              releaseLeased(leased.splice(0, leased.length))
              return
            }
            call('live2d_update', payload)
          },
          playMotion(motion) {
            if (!disposed)
              call('live2d_motion', { id, motion })
          },
          onMotionEnded(listener) {
            const set = live2dMotionListeners.get(id) || new Set()
            set.add(listener)
            live2dMotionListeners.set(id, set)
            return () => set.delete(listener)
          },
          dispose,
        }
      },
    },
    spine: {
      async mountSkeleton(node, mountOptions) {
        const id = mountOptions.id || `spine${++sequence}`
        const leased: SceneHostResource[] = []
        const leaseBinary = async (kind: 'custom' | 'texture', bytes: Uint8Array, source: string, mimeType?: string) => {
          try {
            const res = await host.assets.createResource(kind, bytes, { source, mimeType })
            leased.push(res)
            return res
          }
          catch (error) {
            if (kind === 'texture') {
              const fallback = await host.assets.createResource('custom', bytes, { source, mimeType })
              leased.push(fallback)
              return fallback
            }
            throw error
          }
        }
        const releaseLeased = (items: SceneHostResource[]) => {
          for (const res of items)
            release(res)
        }
        let disposed = false
        const serializeSkeleton = async (opts: typeof mountOptions) => {
          const prev = leased.splice(0, leased.length)
          try {
            const skeletonResource = await leaseBinary('custom', opts.skeletonBytes, opts.skeletonPath, opts.format === 'binary' ? 'application/octet-stream' : 'application/json')
            const pageResources = await Promise.all(opts.pages.map(async page => ({
              name: page.name,
              path: page.path,
              resource: (await leaseBinary('texture', page.bytes, page.path, page.mimeType)).id,
              mimeType: page.mimeType,
            })))
            releaseLeased(prev)
            return {
              id,
              tag: 'spine',
              node: node.id,
              skeletonPath: opts.skeletonPath,
              atlasPath: opts.atlasPath,
              format: opts.format,
              skeletonResource: skeletonResource.id,
              skeletonText: opts.skeletonText,
              atlasText: opts.atlasText,
              pages: pageResources,
              premultipliedAlpha: opts.premultipliedAlpha,
              width: opts.width,
              height: opts.height,
              skin: opts.skin,
              skins: opts.skins,
              defaultMix: opts.defaultMix,
              timeScale: opts.timeScale,
              tracks: opts.tracks,
              lipSync: opts.lipSync,
              contentPackageId: opts.contentPackageId,
              metadata: opts.metadata,
            }
          }
          catch (error) {
            releaseLeased(leased.splice(0, leased.length))
            if (disposed)
              releaseLeased(prev)
            else
              leased.push(...prev)
            throw error
          }
        }
        try {
          call('spine_mount', await serializeSkeleton(mountOptions))
        }
        catch (error) {
          releaseLeased(leased.splice(0, leased.length))
          throw error
        }
        const dispose = () => {
          if (disposed)
            return
          disposed = true
          activeDynamicDisposers.delete(dispose)
          spineAnimListeners.delete(id)
          releaseLeased(leased.splice(0, leased.length))
          call('spine_dispose', { id })
        }
        activeDynamicDisposers.add(dispose)
        return {
          async update(nextOptions) {
            if (disposed)
              return
            const payload = await serializeSkeleton(nextOptions)
            if (disposed) {
              releaseLeased(leased.splice(0, leased.length))
              return
            }
            call('spine_update', payload)
          },
          onAnimationEnded(listener) {
            const set = spineAnimListeners.get(id) || new Set()
            set.add(listener)
            spineAnimListeners.set(id, set)
            return () => set.delete(listener)
          },
          dispose,
        }
      },
    },
    embed: {
      mountEmbed(node, mountOptions) {
        const id = mountOptions.id || `embed${++sequence}`
        call('embed_mount', {
          id,
          nodeId: mountOptions.nodeId,
          type: mountOptions.type,
          src: mountOptions.src,
          node: node.id,
          width: mountOptions.width,
          height: mountOptions.height,
          props: mountOptions.props,
          contentPackageId: mountOptions.contentPackageId,
          requiredRuntimePackages: mountOptions.requiredRuntimePackages,
          metadata: mountOptions.metadata,
        })
        let disposed = false
        const dispose = () => {
          if (disposed)
            return
          disposed = true
          activeDynamicDisposers.delete(dispose)
          embedEventListeners.delete(id)
          call('embed_dispose', { id, nodeId: mountOptions.nodeId, type: mountOptions.type, src: mountOptions.src })
        }
        activeDynamicDisposers.add(dispose)
        return {
          update(nextOptions) {
            if (!disposed) {
              call('embed_update', {
                id,
                nodeId: nextOptions.nodeId,
                type: nextOptions.type,
                src: nextOptions.src,
                node: node.id,
                width: nextOptions.width,
                height: nextOptions.height,
                props: nextOptions.props,
                contentPackageId: nextOptions.contentPackageId,
                requiredRuntimePackages: nextOptions.requiredRuntimePackages,
                metadata: nextOptions.metadata,
              })
            }
          },
          onEvent(listener) {
            const set = embedEventListeners.get(id) || new Set()
            set.add(listener)
            embedEventListeners.set(id, set)
            return () => set.delete(listener)
          },
          dispose,
        }
      },
    },
    input: { onInput(listener) {
      inputs.add(listener)
      return () => inputs.delete(listener)
    } },
    capture: {
      async captureBackdrop(viewport, options = {}) {
        const downsample = Math.max(1, options.downsample || 1)
        const captured = await capture(root.id, { mimeType: 'image/png', maxWidth: viewport.width / downsample, maxHeight: viewport.height / downsample }, viewport)
        const resource = await host.assets.createResource('renderTexture', captured.bytes, { mimeType: 'image/png', metadata: { renderTexture: true } })
        let disposed = false
        return { resource, dispose() {
          if (!disposed) {
            disposed = true
            release(resource)
          }
        } }
      },
      captureNode(node, options = {}) {
        return capture(node.id, options)
      },
    },
    scheduler: {
      requestFrame(callback) {
        const id = ++sequence
        frames.set(id, callback)
        return id
      },
      cancelFrame: (id) => { frames.delete(id) },
      setTimeout: (callback, ms) => globalThis.setTimeout(callback, ms) as unknown as number,
      clearTimeout: id => globalThis.clearTimeout(id),
    },
    capabilities: options.capabilities,
    destroy() {
      if (destroyed)
        return
      destroyed = true
      disposeTick()
      for (const disposeDynamic of [...activeDynamicDisposers])
        disposeDynamic()
      activeDynamicDisposers.clear()
      for (const pending of captures.values())
        pending.reject(new Error('Scene host destroyed during capture'))
      captures.clear()
      inputs.clear()
      layouts.clear()
      frames.clear()
      ended.clear()
      live2dMotionListeners.clear()
      spineAnimListeners.clear()
      embedEventListeners.clear()
      leases.clear()
      nodes.clear()
      children.clear()
      parents.clear()
      metadata.clear()
      call('destroy')
    },
  }
  if (options.capabilities?.capture === false)
    delete host.capture
  if (options.capabilities?.live2d === false)
    delete host.live2d
  if (options.capabilities?.spine === false)
    delete host.spine
  if (options.capabilities?.embed === false)
    delete host.embed
  return host
}
