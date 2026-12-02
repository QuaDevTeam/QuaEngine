import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { QuaSceneRendererController } from '@quajs/renderer-scene'
import { createEmbedSceneRendererPlugin } from '@quajs/renderer-scene/plugins/embed'
import { createLive2DSceneRendererPlugin } from '@quajs/renderer-scene/plugins/live2d'
import { createSpineSceneRendererPlugin } from '@quajs/renderer-scene/plugins/spine'
import { describe, expect, it } from 'vitest'
import { QuaGodotRendererController } from '../src'
import { createEmbedGodotRendererPlugin } from '../src/plugins/embed'
import { createLive2DGodotRendererPlugin } from '../src/plugins/live2d'
import { createSpineGodotRendererPlugin } from '../src/plugins/spine'

describe('godot renderer adapter', () => {
  it('uses the shared scene runtime without a separate state implementation', () => {
    expect(QuaGodotRendererController).toBe(QuaSceneRendererController)
    expect(createEmbedGodotRendererPlugin).toBe(createEmbedSceneRendererPlugin)
    expect(createLive2DGodotRendererPlugin).toBe(createLive2DSceneRendererPlugin)
    expect(createSpineGodotRendererPlugin).toBe(createSpineSceneRendererPlugin)
  })

  it('publishes Godot entries for renderer-facing feature plugins', () => {
    const root = resolve(import.meta.dirname, '../../../..')
    for (const feature of ['achievement', 'audio', 'background', 'backlog', 'fonts', 'gallery', 'live2d', 'settings', 'spine', 'sprite']) {
      const pkg = JSON.parse(readFileSync(resolve(root, `packages/plugins/${feature}/package.json`), 'utf8'))
      expect(pkg.quajs.renderer.godot).toBe(`@quajs/renderer-godot/plugins/${feature}`)
    }
    const character = JSON.parse(readFileSync(resolve(root, 'packages/game/character/package.json'), 'utf8'))
    expect(character.quajs.renderer.godot).toBe('@quajs/renderer-godot/plugins/character')
  })
})
