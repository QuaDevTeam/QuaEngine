import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { png } from './background-assets.mjs'

// Compare the shader endpoint with independently styled DOM at the same logical size.
export async function checkBackgroundPictures(page, output) {
  const assets = {
    'art.png': png(8, 8, (x, y) => [x < 4 ? 255 : 48, y < 4 ? 210 : 24, 32, 255]).toString('base64'),
    'mask.png': png(8, 8, (x, y) => [x < 4 ? 255 : 0, x >= 4 ? 255 : 0, 0, y < 4 ? 255 : 128]).toString('base64'),
  }
  const results = []
  for (const repeat of ['no-repeat', 'repeat-x', 'space repeat', 'round space']) {
    const info = await page.evaluate(async ({ assets, repeat }) => {
      const { setupBackgroundPreparation, projectBackgroundShaderCanvas } = await import('/packages/render/web/src/plugins/background-runtime/index.ts')
      const { Pipeline } = await import('/packages/core/pipeline/src/index.ts')
      const { LogicToRenderEvents } = await import('/packages/render/core/src/index.ts')
      const pipeline = new Pipeline()
      const callbacks = new Map()
      const dispose = []
      const mask = { assetName: 'mask.png', mode: 'luminance', position: 'right 2px top 1px', size: '10px 8px', repeat }
      const layer = { id: 'art', assetName: 'art.png', fit: 'fill', x: 32, y: 2, width: '50%', height: 28, origin: 'left top', rotation: 90,
        composition: { mask, filter: { dropShadow: '6px 0px 0px blue' } } }
      const side = { mode: 'layered', width: '75%', height: 24, x: 16, y: 4, origin: 'top left', opacity: 0.8, layers: [layer] }
      const background = { mode: 'layered', preparationId: 'geometry', layers: [layer], shaderTransition: {
        shader: { wgsl: '', glsl: 'vec4 transition(vec2 uv) { return sampleTo(uv); }' }, incomingLayerIds: ['art'], progress: 1,
        pictures: { from: { mode: 'layered', layers: [] }, to: side },
      } }
      let ready
      setupBackgroundPreparation({
        getPipeline: () => pipeline, getAssets: () => ({ on() {}, off() {},
          async getAsset(type, name) { return { data: Uint8Array.from(atob(assets[name]), c => c.charCodeAt(0)), mimeType: 'image/png' } },
        }), getViewState: () => ({ background, layout: { width: 108, height: 54, aspectRatio: 16/9 } }),
        onLogicToRender(event, cb) { callbacks.set(event, cb); return () => {} },
        addDisposer(fn) { dispose.push(fn) }, refresh() {}, async emitRenderToLogic(_, payload) { ready = payload },
      })
      await callbacks.get(LogicToRenderEvents.BACKGROUND_PREPARE)({ id:'geometry', background })
      if (ready?.error) throw new Error(ready.error)
      document.body.replaceChildren()
      document.body.style.cssText = 'margin:0;background:black'
      const stage = document.createElement('div')
      stage.style.cssText = 'position:relative;width:96px;height:54px;isolation:isolate;overflow:hidden'
      const box = document.createElement('div')
      box.style.cssText = 'position:absolute;top:0;left:0;width:75%;height:24px;transform:translate(16px,4px);transform-origin:top left;opacity:.8'
      const img = new Image()
      img.src = 'data:image/png;base64,' + assets['art.png']
      img.style.cssText = 'position:absolute;top:0;left:0;width:50%;height:28px;object-fit:fill;transform:translate(32px,2px) rotate(90deg);transform-origin:left top;filter:drop-shadow(6px 0px 0px blue)'
      Object.assign(img.style, { maskImage: 'url(data:image/png;base64,' + assets['mask.png'] + ')', maskMode:'luminance', maskPosition:'right 2px top 1px', maskSize:'10px 8px', maskRepeat:repeat })
      stage.append(box); box.append(img); document.body.append(stage)
      await img.decode()
      await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)))
      window.showPictureShader = () => stage.replaceChildren(projectBackgroundShaderCanvas(pipeline, background))
      window.releasePicture = () => dispose.reverse().forEach(fn => fn())
      // Chromium keeps transparent controls hit-testable while opacity animates.
      const button = document.createElement('button')
      button.style.cssText = 'position:absolute;left:0;top:0;width:10px;height:10px;padding:0;border:0;opacity:0'
      stage.append(button)
      const transparentHit = document.elementFromPoint(5, 5) === button
      const borderHit = document.elementFromPoint(10, 5) === button
      button.remove()
      return { transparentHit, borderHit }
    }, { assets, repeat })
    assert.equal(info.transparentHit, true)
    assert.equal(info.borderHit, false)
    const shot = { clip: { x: 0, y: 0, width: 96, height: 54 } }
    const name = repeat.replaceAll(' ', '-')
    const reference = await page.screenshot({ ...shot, path: resolve(output, `picture-${name}-dom.png`) })
    await page.evaluate(() => window.showPictureShader())
    const shader = await page.screenshot({ ...shot, path: resolve(output, `picture-${name}-shader.png`) })
    const diff = await page.evaluate(async samples => {
      const [a, b] = await Promise.all(samples.map(async data => {
        const img = new Image(); img.src = 'data:image/png;base64,' + data; await img.decode()
        const c = document.createElement('canvas'); c.width = 96; c.height = 54
        const ctx = c.getContext('2d'); ctx.drawImage(img, 0, 0); return ctx.getImageData(0, 0, 96, 54).data
      }))
      let mismatches = 0, painted = 0, maxError = 0
      for (let i = 0; i < a.length; i += 4) {
        const error = Math.max(...[0,1,2].map(c => Math.abs(a[i+c] - b[i+c])))
        if (a[i] + a[i+1] + a[i+2] > 10) painted++
        if (error > 3) mismatches++
        maxError = Math.max(maxError, error)
      }
      return { mismatches, painted, maxError }
    }, [reference, shader].map(buf => buf.toString('base64')))
    await page.evaluate(() => window.releasePicture())
    results.push({ repeat, ...diff })
  }
  for (const diff of results) assert.ok(diff.painted > 30 && diff.mismatches === 0, JSON.stringify(results))
  return results
}

// Hold two independent playback positions while the DOM renderer rebuilds the stage.
export async function checkVideoContinuity(page) {
  const bytes = readFileSync(new URL('../../packages/native/crates/quajs_native_app/src/video_backend/test-avc.mp4', import.meta.url))
  const samples = {}
  for (const adapter of ['dom', 'vue']) {
    for (const transition of ['crossfade', 'shader', 'numeric']) {
      const sample = await page.evaluate(videoContinuitySample, { base64: bytes.toString('base64'), adapter, transition })
      samples[`${adapter}-${transition}`] = sample
      assert.ok(sample.sameOnUpdate && sample.sameOutgoing && sample.sameIncoming && sample.released, JSON.stringify(sample))
      assert.ok(Math.abs(sample.unrelatedTime - 0.42) < 0.03 && Math.abs(sample.oldTime - 0.42) < 0.03 && Math.abs(sample.settledTime - 0.64) < 0.03, JSON.stringify(sample))
      if (transition === 'shader') assert.ok(sample.shaderError <= 2, JSON.stringify(sample))
    }
  }
  return samples
}

async function videoContinuitySample({ base64, adapter, transition }) {
  const { Pipeline } = await import('/packages/core/pipeline/src/index.ts')
  const { createViewLayoutProjection, LogicToRenderEvents } = await import('/packages/render/core/src/index.ts')
  const { QuaWebDomRenderer } = await import('/packages/render/web/src/dom.ts')
  const { createBackgroundWebRendererPlugin } = await import('/packages/render/web/src/plugins/background.ts')
  const pipeline = new Pipeline()
  const container = document.createElement('div')
  document.body.replaceChildren(container)
  const assets = { on() {}, off() {}, async getAsset() {
    return { data: Uint8Array.from(atob(base64), c => c.charCodeAt(0)), mimeType: 'video/mp4' }
  } }
  const picture = id => ({ mode: 'video', assetName: 'shared.mp4', video: { assetName: 'shared.mp4', playbackId: id } })
  const from = picture('outgoing'), to = picture('incoming')
  let view = { background: from, layout: createViewLayoutProjection({ width:64, height:48, minAspectRatio:1, maxAspectRatio:2 }), characters: [], dialogue: { visible: false }, choices: [], ui: { visible: true }, effects: [], animations: [], plugins: {} }
  let renderer
  if (adapter === 'vue') {
    const { createApp, h, nextTick, QuaRenderer, createBackgroundRendererPlugin } = await import('/scripts/native-render-audit/background-vue.ts')
    const app = createApp({ render: () => h(QuaRenderer, { pipeline, assets, initialView: view, plugins: [createBackgroundRendererPlugin()] }) })
    renderer = { async mount() { app.mount(container); await nextTick() }, async unmount() { app.unmount(); await nextTick() } }
  } else {
    renderer = new QuaWebDomRenderer({ container, pipeline, assets, initialView: view, plugins: [createBackgroundWebRendererPlugin()] })
  }
  const update = async background => {
    view = { ...view, background }
    await pipeline.emit(LogicToRenderEvents.VIEW_UPDATE, { view })
  }
  const at = async (video, position) => {
    const limit = performance.now() + 5000
    while (!video || video.readyState < HTMLMediaElement.HAVE_CURRENT_DATA) {
      if (performance.now() > limit) throw new Error('Background video did not decode')
      await new Promise(resolve => setTimeout(resolve, 10))
    }
    video.pause()
    if (position !== undefined) {
      const seek = new Promise(resolve => video.addEventListener('seeked', resolve, { once: true }))
      video.currentTime = position
      await seek
    }
    return video.currentTime
  }
  await renderer.mount()
  await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)))
  const old = container.querySelector('video')
  await at(old, 0.42)
  await update(from)
  const afterUpdate = container.querySelector('video')
  const unrelatedTime = await at(afterUpdate)
  const side = b => ({ mode: 'layered', layers: [{ id: '__qua_transition_' + b.video.playbackId, videoSlot: 'base',
    assetType: 'video', assetName: b.assetName, video: b.video }] })
  const pictures = { from: side(from), to: side(to) }
  const layers = [...pictures.from.layers, ...pictures.to.layers]
  const replacement = transition === 'crossfade'
    ? { mode: 'layered', layers: [], crossfade: { ...pictures, progress: 0.5 } }
    : transition === 'numeric' ? { mode: 'layered', layers: layers.map(layer => ({ ...layer, opacity: 0.5 })) }
    : { mode: 'layered', preparationId: 'video-clock', layers, shaderTransition: {
      progress: 0, pictures, incomingLayerIds: [pictures.to.layers[0].id], shader: {
        glsl: 'vec4 transition(vec2 uv) { return mix(sampleFrom(uv),sampleTo(uv),progress); }',
        wgsl: 'fn transition(uv:vec2<f32>)->vec4<f32>{return mix(sampleFrom(uv),sampleTo(uv),progress);}',
      },
    } }
  await update(replacement)
  if (transition === 'shader')
    await pipeline.emit(LogicToRenderEvents.BACKGROUND_PREPARE, { id: replacement.preparationId, background: replacement })
  const [outgoing, incoming] = container.querySelectorAll('video')
  const oldTime = await at(outgoing)
  await at(incoming, 0.64)
  let shaderError
  if (transition === 'shader') {
    const sample = source => {
      const probe = document.createElement('canvas')
      probe.width = 64
      probe.height = 48
      const ctx = probe.getContext('2d')
      ctx.drawImage(source, 0, 0, 64, 48)
      return ctx.getImageData(0, 0, 64, 48).data
    }
    await update({ ...replacement, shaderTransition: { ...replacement.shaderTransition, progress: 1 } })
    const canvas = container.querySelector('.qua-background--shader')
    if (!canvas) throw new Error('Video shader did not become ready')
    const actual = sample(canvas), expected = sample(incoming)
    shaderError = Math.max(...actual.map((v, i) => Math.abs(v - expected[i])))
  }
  await update(to)
  const settled = container.querySelector('video')
  const settledTime = await at(settled)
  await renderer.unmount()
  return { sameOnUpdate: old === afterUpdate, sameOutgoing: outgoing === old, sameIncoming: settled === incoming,
    unrelatedTime, oldTime, settledTime, shaderError, released: [outgoing,incoming].every(video => video.paused && !video.hasAttribute('src')) }
}
