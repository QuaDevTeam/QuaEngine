import { describe, expect, it, vi } from 'vitest'
import { spineEditorIndexer } from '../src/indexer.js'

describe('@quajs/plugin-spine editor devtools', () => {
  it('indexes .atlas pages/regions, paired .json skeleton skins/animations, and script usages', async () => {
    const atlasText = [
      'spineboy.png',
      'size: 1024, 512',
      'format: RGBA8888',
      'filter: Linear, Linear',
      'pma: true',
      'head',
      '  bounds: 10, 20, 80, 90',
      '  rotate: 90',
      'torso',
      '  bounds: 100, 20, 60, 120',
      '',
    ].join('\n')

    const jsonText = JSON.stringify({
      skeleton: { spine: '4.2.00', width: 320, height: 480, fps: 30 },
      bones: [{ name: 'root' }, { name: 'hip' }],
      slots: [{ name: 'head', bone: 'root' }],
      skins: [{ name: 'default' }, { name: 'goggles' }],
      animations: {
        idle: { bones: { root: { translate: [{ time: 0 }, { time: 1.5 }] } } },
        run: { bones: { root: { translate: [{ time: 0 }, { time: 0.75 }] } } },
      },
    })

    const scriptText = [
      `@ShowSpine('boy', 'spine/spineboy-pro.json')`,
      `@BindCharacterSpine('hero', 'spine/spineboy-pro.json')`,
    ].join('\n')

    const docs: Record<string, string> = {
      'assets/spine/spineboy-pma.atlas': atlasText,
      'assets/spine/spineboy-pro.json': jsonText,
      'scripts/scene.qs': scriptText,
    }

    const result = await spineEditorIndexer.index({
      root: '/tmp/project',
      entries: [
        { path: 'assets/spine/spineboy-pma.atlas', kind: 'document', size: atlasText.length, modified: 1 },
        { path: 'assets/spine/spineboy-pro.json', kind: 'document', size: jsonText.length, modified: 1 },
        { path: 'assets/spine/spineboy.png', kind: 'image', size: 2048, modified: 1 },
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
      skeletons: Array<{
        name: string
        skeletonPath?: string
        skeletonFormat?: string
        spineVersion?: string
        skins: string[]
        animations: Array<{ name: string, duration: number }>
        pages: Array<{ name: string, exists: boolean, pma: boolean, regions: Array<{ name: string, width: number, height: number, rotate: number }> }>
      }>
      usages: Array<{ line: number, symbol: string }>
    }

    expect(result.version).toBe(1)
    expect(result.skeletons).toHaveLength(1)
    const skeleton = result.skeletons[0]!
    expect(skeleton.name).toBe('spineboy')
    expect(skeleton.skeletonPath).toBe('assets/spine/spineboy-pro.json')
    expect(skeleton.skeletonFormat).toBe('json')
    expect(skeleton.spineVersion).toBe('4.2.00')
    expect(skeleton.skins).toEqual(['default', 'goggles'])
    expect(skeleton.animations).toEqual([
      { name: 'idle', duration: 1.5 },
      { name: 'run', duration: 0.75 },
    ])
    expect(skeleton.pages[0]).toMatchObject({
      name: 'spineboy.png',
      exists: true,
      pma: true,
      regions: [
        { name: 'head', x: 10, y: 20, width: 80, height: 90, rotate: 90 },
        { name: 'torso', x: 100, y: 20, width: 60, height: 120, rotate: 0 },
      ],
    })
    expect(result.usages.map(u => ({ line: u.line, symbol: u.symbol }))).toEqual([
      { line: 1, symbol: '@ShowSpine' },
      { line: 2, symbol: '@BindCharacterSpine' },
    ])
  })

  it('mounts panel, accepts spine sources, and disposes cleanly', async () => {
    const makeEl = (tag: string) => {
      const node: any = {
        tag,
        className: '',
        textContent: '',
        dataset: {},
        width: 0,
        height: 0,
        children: [] as unknown[],
        classList: { toggle() {} },
        append(...items: unknown[]) {
          node.children.push(...items)
        },
        replaceChildren(...items: unknown[]) {
          node.children = [...items]
        },
        addEventListener() {},
        getContext() {
          return null
        },
      }
      return node
    }
    vi.stubGlobal('document', {
      createElement: makeEl,
      createDocumentFragment: () => makeEl('#fragment'),
    })
    const { spineEditorPlugin } = await import('../src/editor.js')
    try {
      const host: any = makeEl('div')
      const panelDef = spineEditorPlugin.panels[0]!
      const indexData = {
        version: 1,
        skeletons: [
          {
            id: 'assets/spine/spineboy.json',
            name: 'spineboy',
            atlasPath: 'assets/spine/spineboy.atlas',
            skeletonPath: 'assets/spine/spineboy.json',
            skeletonFormat: 'json' as const,
            directory: 'assets/spine',
            pages: [],
            skins: ['default'],
            animations: [{ name: 'idle', duration: 1 }],
          },
        ],
        usages: [{ path: 'scripts/scene.qs', line: 2, column: 1, symbol: '@ShowSpine', excerpt: '' }],
        truncated: false,
      }
      const project: any = {
        root: '/tmp/project',
        name: 'demo',
        entries: [],
        plugins: { 'qua.spine.runtime': { data: indexData } },
      }
      expect(panelDef.acceptsSource?.(project, { path: 'assets/spine/spineboy.atlas', line: 1, column: 1 })).toBe(true)
      expect(panelDef.acceptsSource?.(project, { path: 'assets/spine/spineboy.json', line: 1, column: 1 })).toBe(true)
      expect(panelDef.acceptsSource?.(project, { path: 'notes.txt', line: 1, column: 1 })).toBe(false)

      const mounted = await panelDef.mount(host, {
        openSource: vi.fn(),
        applyEdit: vi.fn(async () => {}),
        assetUrl: vi.fn(async () => 'qua-asset://page'),
        reportError: vi.fn(),
        mountStatus: vi.fn(),
      })
      mounted.update(project)
      mounted.revealSource?.({ path: 'assets/spine/spineboy.json', line: 1, column: 1 })
      mounted.setVisible(false)
      mounted.dispose()
      expect(host.children).toHaveLength(0)
    }
    finally {
      vi.unstubAllGlobals()
    }
  })
})
