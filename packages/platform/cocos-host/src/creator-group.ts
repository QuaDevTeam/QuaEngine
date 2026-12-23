import type { CocosCreatorNodeBlur, CocosCreatorNodeBlurFrame } from './creator'

/** World units between the areas of off-screen cameras. Larger than any target. */
const SPAN = 8192
const LIMIT = 4096
/** A pass must not draw the picture of its own target, which the next pass shows. */
const PASS_LAYERS = [1 << 18, 1 << 19]

interface Pass { width: number, height: number, stepX: number, stepY: number, sigma: number }

/** Smaller copies first for a wide blur, then across and down. */
export function creatorBlurPasses(width: number, height: number, sigmaX: number, sigmaY: number): Pass[] {
  const passes: Pass[] = []
  while (Math.max(sigmaX, sigmaY) > 8 && (width > 1 || height > 1)) {
    const next = { width: Math.max(1, Math.ceil(width / 2)), height: Math.max(1, Math.ceil(height / 2)) }
    passes.push({ ...next, stepX: 0, stepY: 0, sigma: 0 })
    sigmaX *= next.width / width
    sigmaY *= next.height / height
    ;({ width, height } = next)
  }
  passes.push({ width, height, stepX: 1, stepY: 0, sigma: sigmaX }, { width, height, stepX: 0, stepY: 1, sigma: sigmaY })
  return passes
}

/**
 * Draws a node together with its children into a texture on every frame, and
 * shows the texture, blurred, in the node's place. The node waits off screen,
 * where clips and opacity around it have no effect on what its camera sees.
 */
export function createCreatorNodeBlur(cc: Record<string, any>, rootNode: any, effect: any) {
  const groups = new Set<{ slot: number, update: () => void }>()
  let offstage: any

  const update = () => {
    for (const group of groups) group.update()
  }

  const target = (width: number, height: number) => {
    const texture = new cc.RenderTexture()
    texture.reset({ width, height })
    texture.setFilters(cc.Texture2D.Filter.LINEAR, cc.Texture2D.Filter.LINEAR)
    const frame = new cc.SpriteFrame()
    frame.texture = texture
    return { texture, frame, width, height, destroy() {
      frame.destroy()
      texture.destroy()
    } }
  }

  const camera = (parent: any, name: string, visibility: number, priority: number) => {
    const node = new cc.Node(name)
    parent.addChild(node)
    const component = node.addComponent(cc.Camera)
    component.projection = cc.Camera.ProjectionType.ORTHO
    component.near = 1
    component.far = 2000
    component.visibility = visibility
    component.clearFlags = cc.Camera.ClearFlag.SOLID_COLOR
    component.clearColor = new cc.Color(0, 0, 0, 0)
    component.priority = priority
    return { node, component }
  }

  const quad = (parent: any, name: string, layer: number, material: any) => {
    const node = new cc.Node(name)
    node.layer = layer
    parent.addChild(node)
    const ui = node.addComponent(cc.UITransform)
    const sprite = node.addComponent(cc.Sprite)
    sprite.sizeMode = cc.Sprite.SizeMode.CUSTOM
    sprite.customMaterial = material
    return { node, ui, sprite }
  }

  const projection = (states?: unknown) => {
    const material = new cc.Material()
    material.initialize({ effectAsset: effect, defines: { USE_TEXTURE: true, SAMPLE_FROM_RT: true }, ...(states ? { states } : {}) })
    return material
  }

  return (native: any, measure: () => CocosCreatorNodeBlurFrame): CocosCreatorNodeBlur => {
    if (!offstage) {
      offstage = new cc.Node('qua-offstage')
      offstage.layer = PASS_LAYERS[0]
      offstage.addComponent(cc.UITransform)
      offstage.addComponent(cc.RenderRoot2D)
      cc.director.getScene().addChild(offstage)
      cc.director.on(cc.Director.EVENT_BEFORE_DRAW, update)
    }
    let slot = 1
    while ([...groups].some(group => group.slot === slot)) slot++
    const parent = native.parent
    const holder = new cc.Node('qua-group')
    offstage.addChild(holder)
    holder.setPosition(0, -slot * SPAN, 0)
    holder.addChild(native)
    const source = camera(native, 'qua-group-camera', native.layer, -900)
    const viewMaterial = projection()
    viewMaterial.setProperty('blurInfo', new cc.Vec4(0, 0, 1, 0))
    const view = quad(parent, `${native.name}:blurred`, native.layer, viewMaterial)

    let drawn: ReturnType<typeof target> | undefined
    let passes: { quad: ReturnType<typeof quad>, camera: ReturnType<typeof camera>, material: any, target: ReturnType<typeof target> }[] = []
    let layout = ''

    const release = () => {
      view.sprite.spriteFrame = null
      source.component.targetTexture = null
      for (const pass of passes) {
        pass.camera.component.targetTexture = null
        pass.quad.node.destroy()
        pass.camera.node.destroy()
        pass.material.destroy()
        pass.target.destroy()
      }
      passes = []
      drawn?.destroy()
      drawn = undefined
    }

    // Rebuilt when a target changes size. Otherwise only numbers change.
    const build = (width: number, height: number, steps: Pass[]) => {
      release()
      drawn = target(width, height)
      source.component.targetTexture = drawn.texture
      let input = drawn
      passes = steps.map((step, index) => {
        const x = (index + 1) * SPAN
        const layer = PASS_LAYERS[index % 2]
        const material = projection({ blendState: { targets: [{ blend: false }] } })
        const output = target(step.width, step.height)
        const picture = quad(offstage, 'qua-group-pass', layer, material)
        picture.node.setPosition(x, -slot * SPAN, 0)
        picture.sprite.spriteFrame = input.frame
        picture.ui.setContentSize(step.width, step.height)
        const eye = camera(offstage, 'qua-group-pass-camera', layer, 0)
        eye.node.setPosition(x, -slot * SPAN, 1000)
        eye.component.orthoHeight = step.height / 2
        eye.component.targetTexture = output.texture
        input = output
        return { quad: picture, camera: eye, material, target: output }
      })
      view.sprite.spriteFrame = input.frame
    }

    const group = { slot, update() {
      view.node.active = native.active
      if (!native.active)
        return
      const { area, magnification, radius, depth } = measure()
      // Both follow the canvas camera, whose view fills the window.
      const canvas = rootNode.getComponent(cc.Canvas)?.cameraComponent
      const pixels = canvas && cc.screen?.windowSize?.height ? cc.screen.windowSize.height / (canvas.orthoHeight * 2) : cc.view?.getScaleY?.() ?? 1
      const fit = Math.min(1, LIMIT / Math.max(1, area.width * magnification.x * pixels, area.height * magnification.y * pixels))
      const densityX = Math.max(0.01, magnification.x * pixels * fit)
      const densityY = Math.max(0.01, magnification.y * pixels * fit)
      // Whole steps of 32 keep the targets while a node grows or turns.
      const width = Math.max(32, Math.ceil(area.width * densityX / 32) * 32)
      const height = Math.max(32, Math.ceil(area.height * densityY / 32) * 32)
      const steps = creatorBlurPasses(width, height, radius * densityX, radius * densityY)
      const next = [width, height, steps.length].join()
      if (next !== layout) {
        layout = next
        build(width, height, steps)
      }
      // The innermost group is drawn first, and each before its own passes.
      const first = -900 - depth * 16
      source.component.priority = first
      steps.forEach((step, index) => {
        const { material, camera: eye } = passes[index]
        const input = index ? passes[index - 1].target : drawn!
        eye.component.priority = first + 1 + index
        material.setProperty('blurStep', new cc.Vec4(step.stepX / input.width, step.stepY / input.height, 0, 0))
        material.setProperty('blurInfo', new cc.Vec4(step.sigma, 0, 0, 0))
        material.setProperty('blurBounds', new cc.Vec4(0.5 / input.width, 0.5 / input.height, 1 - 0.5 / input.width, 1 - 0.5 / input.height))
      })
      const shownWidth = width / densityX
      const shownHeight = height / densityY
      // `clearChildren` also takes the camera out of the node.
      if (source.node.parent !== native)
        native.addChild(source.node)
      source.node.setPosition(area.x + shownWidth / 2, area.y + shownHeight / 2, 1000)
      // A camera ignores the scale of its node, so it covers scaled units.
      const scale = source.node.worldScale
      source.component.orthoHeight = shownHeight / 2 * Math.abs(scale.y)
      view.node.setPosition(native.position)
      view.node.setRotation(native.rotation)
      view.node.setScale(native.scale)
      view.ui.setContentSize(shownWidth, shownHeight)
      view.ui.setAnchorPoint(-area.x / shownWidth, -area.y / shownHeight)
    } }
    groups.add(group)

    return { view: view.node, dispose() {
      if (!groups.delete(group))
        return
      release()
      view.node.destroy()
      viewMaterial.destroy()
      source.node.destroy()
      native.removeFromParent()
      holder.destroy()
      if (!groups.size) {
        cc.director.off(cc.Director.EVENT_BEFORE_DRAW, update)
        offstage.destroy()
        offstage = undefined
      }
    } }
  }
}
