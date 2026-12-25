import type { EditorPluginIndexContext } from '@quajs/editor-core'
import { AUDIO_ROOM_PRESETS } from '@quajs/plugin-audio/contracts'
import { describe, expect, it } from 'vitest'
import { resolveDraftSpatial } from '../src/editor/spatial-engine.js'
import { buildInsertSpatialDecoratorEdit, defaultSpatialDraftConfig, formatRoomDecoratorSnippet, spatialRoomItems } from '../src/index.js'
import { indexAudioPlugin } from '../src/indexing/audio-plugin.js'

function project(files: Record<string, string>): EditorPluginIndexContext {
  return {
    root: '/game',
    entries: Object.keys(files).map(path => ({ path, kind: 'document' as const, size: files[path].length, modified: 1 })),
    readDocument: async path => ({ path, text: files[path], revision: '1' }) as never,
  }
}

describe('rooms and live effects of the game in the editor', () => {
  it('finds rooms inline, through variables and in other files, without running code', async () => {
    const data = await indexAudioPlugin(project({
      'src/engine.ts': `import { AudioPlugin as Audio } from '@quajs/plugin-audio'
import { shared, options } from './audio/rooms.js'
const attic = { sizeMeters: 6, level: 0.1 }
new Audio({ rooms: { attic, 'boat-cabin': { sizeMeters: 5, decayMs: 250 }, tuned: { level: compute() } } })
new Audio({ rooms: shared })
new Audio(options)
class AudioPlugin {}
new AudioPlugin({ rooms: { other: {} } })
`,
      'src/audio/rooms.ts': 'export const shared = { archive: { decayMs: 900 } } as const\nconst rooms = { deck: { level: 0.2 } }\nexport const options = { rooms } satisfies object\n',
      'src/scene.ts': 'export const rooms = { unrelated: {} }\n',
    }))
    expect(data.rooms).toEqual([
      { name: 'attic', acoustics: { sizeMeters: 6, level: 0.1 } },
      { name: 'boat-cabin', acoustics: { sizeMeters: 5, decayMs: 250 } },
      { name: 'tuned' },
      { name: 'archive', acoustics: { decayMs: 900 } },
      { name: 'deck', acoustics: { level: 0.2 } },
    ])
  })

  it('finds live effects and the names of their parameters', async () => {
    const data = await indexAudioPlugin(project({
      'src/engine.ts': `import { AudioPlugin } from '@quajs/plugin-audio'
import { weakSignal } from './effects'
new AudioPlugin({ effects: { 'weak-signal': weakSignal, 'muffled': { steps: [{ type: 'lowpass', frequency: 900 }] }, 'made': build() } })
`,
      'src/effects.ts': 'const params = { signal: { default: 0.9 }, wind: {} }\nexport const weakSignal = { params, steps: [] } satisfies object\n',
    }))
    expect(data).toEqual({ rooms: [], effects: [
      { name: 'weak-signal', params: ['signal', 'wind'] },
      { name: 'muffled', params: [] },
      { name: 'made', params: [] },
    ] })
  })

  it('offers built-in rooms and lets the game replace one', () => {
    const items = spatialRoomItems([{ name: 'hall', acoustics: { sizeMeters: 40 } }, { name: 'attic' }])
    expect(items).toHaveLength(Object.keys(AUDIO_ROOM_PRESETS).length + 1)
    expect(items.find(item => item.name === 'hall')?.acoustics).toEqual({ sizeMeters: 40 })
    expect(items.at(-1)).toMatchObject({ name: 'attic', acoustics: undefined })
  })

  it('previews the room at the level that the runtime computes', () => {
    const config = { ...defaultSpatialDraftConfig(), room: AUDIO_ROOM_PRESETS.corridor }
    expect(resolveDraftSpatial(config, 'hrtf').room).toEqual(AUDIO_ROOM_PRESETS.corridor)
    expect(resolveDraftSpatial({ ...config, room: undefined }, 'hrtf')).not.toHaveProperty('room')
  })

  it('writes the room decorator and replaces the one of the same statement', () => {
    expect(formatRoomDecoratorSnippet('attic')).toBe('@SetAudioRoom(\'attic\')')
    expect(formatRoomDecoratorSnippet('')).toBe('@SetAudioRoom()')
    const text = '@SetAudioRoom(\'hall\')\n@SetAudioSpatial(\'voice:main\', {})\n凛: 你好\n'
    const edit = buildInsertSpatialDecoratorEdit('/game', { path: 'a.qs', text, revision: '1' } as never, 3, '@SetAudioRoom(\'attic\')')
    expect(text.slice(0, edit.start) + edit.newText + text.slice(edit.end)).toBe(text.replace('hall', 'attic'))
    expect(edit.expectedText).toBe('@SetAudioRoom(\'hall\')')
  })
})
