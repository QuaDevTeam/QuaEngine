import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { QuaSceneRendererController } from '@quajs/renderer-scene'
import { createEmbedSceneRendererPlugin } from '@quajs/renderer-scene/plugins/embed'
import { createLive2DSceneRendererPlugin } from '@quajs/renderer-scene/plugins/live2d'
import { createSpineSceneRendererPlugin } from '@quajs/renderer-scene/plugins/spine'
import { describe, expect, it } from 'vitest'
import { QuaUnityRendererController } from '../src'
import { createEmbedUnityRendererPlugin } from '../src/plugins/embed'
import { createLive2DUnityRendererPlugin } from '../src/plugins/live2d'
import { createSpineUnityRendererPlugin } from '../src/plugins/spine'

describe('unity renderer adapter', () => {
  it('uses the shared scene runtime without a separate state implementation', () => {
    expect(QuaUnityRendererController).toBe(QuaSceneRendererController)
    expect(createEmbedUnityRendererPlugin).toBe(createEmbedSceneRendererPlugin)
    expect(createLive2DUnityRendererPlugin).toBe(createLive2DSceneRendererPlugin)
    expect(createSpineUnityRendererPlugin).toBe(createSpineSceneRendererPlugin)
  })

  it('publishes Unity entries for renderer-facing feature plugins', () => {
    const root = resolve(import.meta.dirname, '../../../..')
    for (const feature of ['achievement', 'audio', 'background', 'backlog', 'fonts', 'gallery', 'live2d', 'settings', 'spine', 'sprite']) {
      const pkg = JSON.parse(readFileSync(resolve(root, `packages/plugins/${feature}/package.json`), 'utf8'))
      expect(pkg.quajs.renderer.unity).toBe(`@quajs/renderer-unity/plugins/${feature}`)
    }
    const character = JSON.parse(readFileSync(resolve(root, 'packages/game/character/package.json'), 'utf8'))
    expect(character.quajs.renderer.unity).toBe('@quajs/renderer-unity/plugins/character')
  })
})
