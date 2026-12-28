import type { Plugin } from 'vite'
import { createHash } from 'node:crypto'
import { copyFile, mkdir, mkdtemp, readFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { basename, dirname, join } from 'node:path'
import { QuackBundler } from '@quajs/quack'
import { LOADING_BACKGROUND } from '../src/game/config.ts'

/** Keep the startup illustration independently mountable, using the same deployment manifest. */
export function loadingArtBundle(): Plugin {
  let root: string
  return {
    name: 'demo-loading-art',
    configResolved(config) { root = config.root },
    transformIndexHtml(_html, { server }) {
      // Dev can spend several seconds compiling modules and indexing the VFS.
      // Paint once from that VFS before scripts run, then reuse the same image.
      if (server) {
        const url = `${server.config.base}@qua-assets/images/${LOADING_BACKGROUND}`
        return [{ tag: 'style', children: `:root { --qua-vfs-harbor: url(${JSON.stringify(url)}) }` }]
      }
    },
    async generateBundle(_, output) {
      const index = output['asset-manifest.json']
      if (index?.type !== 'asset' || typeof index.source !== 'string')
        throw new Error('Missing Web asset manifest')

      const directory = await mkdtemp(join(tmpdir(), 'qua-loading-'))
      try {
        const source = join(directory, 'assets')
        const image = join('images', LOADING_BACKGROUND)
        await mkdir(dirname(join(source, image)), { recursive: true })
        await copyFile(join(root, 'assets', image), join(source, image))
        await new QuackBundler({
          source,
          output: join(directory, 'loading.qpk'),
          format: 'qpk',
          projectConfig: false,
          compression: { algorithm: 'none' },
          plugins: [{
            name: 'demo-loading-art-output',
            version: '1.0.0',
            postBundle: async (path, manifest) => {
              const bytes = await readFile(path)
              const loading = {
                bundleFile: basename(path),
                bundleIdentity: {
                  name: manifest.name,
                  version: manifest.bundleVersion,
                  buildNumber: manifest.buildNumber,
                  hash: createHash('sha256').update(bytes).digest('hex'),
                },
              }
              this.emitFile({ type: 'asset', fileName: loading.bundleFile, source: bytes })
              index.source = JSON.stringify({ ...JSON.parse(String(index.source)), loading }, null, 2)
            },
          }],
        }).bundle('demo-loading')
      }
      finally {
        await rm(directory, { recursive: true, force: true })
      }
    },
  }
}
