import type { IncomingMessage, ServerResponse } from 'node:http'
import type { Plugin } from 'vite'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { defineConfig } from 'vite'

const __dirname = path.dirname(fileURLToPath(import.meta.url))
const cacheDir = path.resolve(__dirname, '.cache')
const PUBLIC_ASSETS_PREFIX = '/@public-assets/'

const MIME_TYPES: Record<string, string> = {
  '.atlas': 'text/plain; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.moc3': 'application/octet-stream',
  '.png': 'image/png',
  '.skel': 'application/octet-stream',
}

function attachCacheMiddleware(
  middlewares: { use: (handler: (req: IncomingMessage, res: ServerResponse, next: () => void) => void) => void },
): void {
  middlewares.use((req, res, next) => {
    const rawUrl = req.url || ''
    const pathname = rawUrl.split('?', 1)[0]
    if (!pathname.startsWith(PUBLIC_ASSETS_PREFIX)) {
      next()
      return
    }
    const relativePath = decodeURIComponent(pathname.slice(PUBLIC_ASSETS_PREFIX.length)).replace(/^\/+/, '')
    const resolved = path.resolve(cacheDir, relativePath)
    if (!resolved.startsWith(`${cacheDir}${path.sep}`)) {
      res.statusCode = 403
      res.end('Forbidden')
      return
    }
    if (!fs.existsSync(resolved) || !fs.statSync(resolved).isFile()) {
      res.statusCode = 404
      res.end(`Cached public asset not found: ${relativePath}\nRun: pnpm --filter @quajs/example-live2d-spine fetch-assets`)
      return
    }
    const ext = path.extname(resolved).toLowerCase()
    res.setHeader('Content-Type', MIME_TYPES[ext] || 'application/octet-stream')
    res.setHeader('Cache-Control', 'no-cache')
    fs.createReadStream(resolved).pipe(res)
  })
}

function serveCachedPublicAssets(): Plugin {
  return {
    name: 'qua-example-public-assets',
    configureServer(server) {
      attachCacheMiddleware(server.middlewares)
    },
    configurePreviewServer(server) {
      attachCacheMiddleware(server.middlewares)
    },
  }
}

export default defineConfig({
  plugins: [serveCachedPublicAssets()],
  server: {
    host: '127.0.0.1',
    port: 4178,
  },
  preview: {
    host: '127.0.0.1',
    port: 4179,
  },
})
