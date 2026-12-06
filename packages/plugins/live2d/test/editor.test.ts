import { describe, expect, it, vi } from 'vitest'
import { live2dEditorIndexer } from '../src/indexer.js'

describe('@quajs/plugin-live2d editor devtools', () => {
  it('indexes .model3.json manifests, textures, expressions, motions, groups, and script usages', async () => {
    const modelJson = JSON.stringify({
      Version: 3,
      FileReferences: {
        Moc: 'haru.moc3',
        Textures: ['haru.2048/texture_00.png', 'haru.2048/missing.png'],
        Expressions: [
          { Name: 'F01', File: 'expressions/F01.exp3.json' },
        ],
        Motions: {
          Idle: [{ File: 'motions/idle_01.motion3.json' }],
          TapBody: [{ File: 'motions/tap_01.motion3.json' }, { File: 'motions/tap_02.motion3.json' }],
        },
        Physics: 'haru.physics3.json',
      },
      Groups: [
        { Name: 'LipSync', Ids: ['ParamMouthOpenY'] },
        { Name: 'EyeBlink', Ids: ['ParamEyeLOpen', 'ParamEyeROpen'] },
      ],
    })
    const scriptText = [
      `@ShowLive2D('haru', 'live2d/haru/haru.model3.json')`,
      `@BindCharacterLive2D('rin', 'live2d/haru/haru.model3.json')`,
    ].join('\n')

    const docs: Record<string, string> = {
      'assets/live2d/haru/haru.model3.json': modelJson,
      'scripts/scene.qs': scriptText,
    }

    const result = await live2dEditorIndexer.index({
      root: '/tmp/project',
      entries: [
        { path: 'assets/live2d/haru/haru.model3.json', kind: 'document', size: modelJson.length, modified: 1 },
        { path: 'assets/live2d/haru/haru.moc3', kind: 'model', size: 1024, modified: 1 },
        { path: 'assets/live2d/haru/haru.2048/texture_00.png', kind: 'image', size: 512, modified: 1 },
        { path: 'assets/live2d/haru/expressions/F01.exp3.json', kind: 'document', size: 120, modified: 1 },
        { path: 'scripts/scene.qs', kind: 'document', size: scriptText.length, modified: 1 },
      ],
      async readDocument(path) {
        return {
          path,
          text: docs[path] ?? '',
          encoding: 'utf-8',
          revision: '1',
          modified: 1,
        }
      },
    }) as {
      version: number
      models: Array<{
        name: string
        mocExists: boolean
        textures: Array<{ path: string, exists: boolean }>
        expressions: Array<{ name: string, exists: boolean }>
        motions: Array<{ group: string, count: number }>
        groups: Array<{ name: string, ids: string[] }>
      }>
      usages: Array<{ path: string, line: number, symbol: string }>
    }

    expect(result.version).toBe(1)
    expect(result.models).toHaveLength(1)
    const model = result.models[0]
    expect(model.name).toBe('haru')
    expect(model.mocExists).toBe(true)
    expect(model.textures).toEqual([
      { relative: 'haru.2048/texture_00.png', path: 'assets/live2d/haru/haru.2048/texture_00.png', exists: true },
      { relative: 'haru.2048/missing.png', path: 'assets/live2d/haru/haru.2048/missing.png', exists: false },
    ])
    expect(model.expressions).toEqual([
      { name: 'F01', file: 'expressions/F01.exp3.json', path: 'assets/live2d/haru/expressions/F01.exp3.json', exists: true },
    ])
    expect(model.motions.map(m => ({ group: m.group, count: m.count }))).toEqual([
      { group: 'Idle', count: 1 },
      { group: 'TapBody', count: 2 },
    ])
    expect(model.groups[0]?.ids).toEqual(['ParamMouthOpenY'])
    expect(result.usages.map(u => ({ line: u.line, symbol: u.symbol }))).toEqual([
      { line: 1, symbol: '@ShowLive2D' },
      { line: 2, symbol: '@BindCharacterLive2D' },
    ])
  })

  it('mounts panel, accepts model sources, and reveals matching model', async () => {
    const elements: Array<{ tag: string, textContent: string, className: string, children: unknown[], dataset: Record<string, string> }> = []
    const makeEl = (tag: string) => {
      const node: any = {
        tag,
        className: '',
        textContent: '',
        dataset: {},
        children: [] as unknown[],
        listeners: new Map<string, Array<() => void>>(),
        append(...items: unknown[]) {
          node.children.push(...items)
        },
        replaceChildren(...items: unknown[]) {
          node.children = [...items]
        },
        addEventListener(type: string, fn: () => void) {
          const list = node.listeners.get(type) ?? []
          list.push(fn)
          node.listeners.set(type, list)
        },
        removeAttribute() {},
      }
      elements.push(node)
      return node
    }
    vi.stubGlobal('document', {
      createElement: makeEl,
      createDocumentFragment: () => makeEl('#fragment'),
    })
    const { live2dEditorPlugin } = await import('../src/editor.js')
    try {
      const host: any = makeEl('div')
      const openSource = vi.fn()
      const panelDef = live2dEditorPlugin.panels[0]!
      const indexData = {
        version: 1,
        models: [
          {
            id: 'assets/live2d/haru.model3.json',
            name: 'haru',
            path: 'assets/live2d/haru.model3.json',
            directory: 'assets/live2d',
            version: 3,
            mocFile: 'haru.moc3',
            mocPath: 'assets/live2d/haru.moc3',
            mocExists: true,
            textures: [],
            expressions: [],
            motions: [],
            groups: [],
          },
        ],
        usages: [{ path: 'scripts/a.qs', line: 3, column: 1, symbol: '@ShowLive2D', excerpt: '' }],
        truncated: false,
      }
      const project: any = {
        root: '/tmp/project',
        name: 'demo',
        entries: [],
        plugins: { 'qua.live2d.runtime': { data: indexData } },
      }
      expect(panelDef.acceptsSource?.(project, { path: 'assets/live2d/haru.model3.json', line: 1, column: 1 })).toBe(true)
      expect(panelDef.acceptsSource?.(project, { path: 'scripts/a.qs', line: 3, column: 1 })).toBe(true)
      expect(panelDef.acceptsSource?.(project, { path: 'README.md', line: 1, column: 1 })).toBe(false)

      const mounted = await panelDef.mount(host, {
        openSource,
        applyEdit: vi.fn(async () => {}),
        assetUrl: vi.fn(async () => 'qua-asset://tex'),
        reportError: vi.fn(),
        mountStatus: vi.fn(),
      })
      mounted.update(project)
      mounted.revealSource?.({ path: 'assets/live2d/haru.moc3', line: 1, column: 1 })
      mounted.setVisible(false)
      mounted.dispose()
      expect(host.children).toHaveLength(0)
    }
    finally {
      vi.unstubAllGlobals()
    }
  })
})
