/* eslint-disable no-console */
import fs from 'node:fs/promises'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const __dirname = path.dirname(fileURLToPath(import.meta.url))
const exampleDir = path.resolve(__dirname, '..')
const cacheDir = path.join(exampleDir, '.cache')
const sdkDir = path.join(cacheDir, 'sdk')
const assetsDir = path.join(cacheDir, 'assets')
const forceDownload = process.argv.includes('--force')

const SDK_FILES = [
  {
    name: 'live2dcubismcore.min.js',
    url: 'https://cubism.live2d.com/sdk-web/cubismcore/live2dcubismcore.min.js',
  },
  {
    name: 'spine-webgl.js',
    url: 'https://unpkg.com/@esotericsoftware/spine-webgl@4.2.66/dist/iife/spine-webgl.js',
  },
]

const LIVE2D_SAMPLES = [
  {
    name: 'Haru',
    baseUrl: 'https://raw.githubusercontent.com/Live2D/CubismWebSamples/develop/Samples/Resources/Haru/',
    manifestFile: 'Haru.model3.json',
    destSubdir: 'live2d/Haru',
  },
  {
    name: 'Rice',
    baseUrl: 'https://raw.githubusercontent.com/Live2D/CubismWebSamples/develop/Samples/Resources/Rice/',
    manifestFile: 'Rice.model3.json',
    destSubdir: 'live2d/Rice',
  },
]

const SPINE_SAMPLES = [
  {
    name: 'mix-and-match',
    baseUrl: 'https://raw.githubusercontent.com/EsotericSoftware/spine-runtimes/4.2/examples/mix-and-match/export/',
    destSubdir: 'spine/mix-and-match',
    files: ['mix-and-match-pro.json', 'mix-and-match-pma.atlas', 'mix-and-match-pma.png'],
  },
  {
    name: 'spineboy',
    baseUrl: 'https://raw.githubusercontent.com/EsotericSoftware/spine-runtimes/4.2/examples/spineboy/export/',
    destSubdir: 'spine/spineboy',
    files: ['spineboy-pro.skel', 'spineboy-pma.atlas', 'spineboy-pma.png'],
  },
]

const MIME_BY_EXT = {
  '.atlas': 'text/plain',
  '.json': 'application/json',
  '.moc3': 'application/octet-stream',
  '.png': 'image/png',
  '.skel': 'application/octet-stream',
}

async function fileExistsNonEmpty(filePath) {
  try {
    const stat = await fs.stat(filePath)
    return stat.isFile() && stat.size > 0
  }
  catch {
    return false
  }
}

async function downloadFile(url, destPath) {
  if (!forceDownload && (await fileExistsNonEmpty(destPath))) {
    return { status: 'cached', destPath }
  }
  const response = await fetch(url)
  if (!response.ok) {
    throw new Error(`Failed to download ${url}: ${response.status} ${response.statusText}`)
  }
  const buffer = Buffer.from(await response.arrayBuffer())
  if (buffer.byteLength === 0) {
    throw new Error(`Downloaded empty file from ${url}`)
  }
  await fs.mkdir(path.dirname(destPath), { recursive: true })
  await fs.writeFile(destPath, buffer)
  return { status: 'downloaded', destPath, bytes: buffer.byteLength }
}

function collectLive2DRelativeFiles(model3Json) {
  const refs = model3Json?.FileReferences || {}
  const files = new Set()
  if (typeof refs.Moc === 'string' && refs.Moc) {
    files.add(refs.Moc)
  }
  if (Array.isArray(refs.Textures)) {
    for (const tex of refs.Textures) {
      if (typeof tex === 'string' && tex) {
        files.add(tex)
      }
    }
  }
  for (const optionalField of [refs.Physics, refs.Pose, refs.DisplayInfo, refs.UserData]) {
    if (typeof optionalField === 'string' && optionalField) {
      files.add(optionalField)
    }
  }
  if (Array.isArray(refs.Expressions)) {
    for (const expr of refs.Expressions) {
      if (typeof expr?.File === 'string' && expr.File) {
        files.add(expr.File)
      }
    }
  }
  if (refs.Motions && typeof refs.Motions === 'object') {
    for (const groupEntries of Object.values(refs.Motions)) {
      if (!Array.isArray(groupEntries)) {
        continue
      }
      for (const motionRef of groupEntries) {
        if (typeof motionRef?.File === 'string' && motionRef.File) {
          files.add(motionRef.File)
        }
      }
    }
  }
  return [...files]
}

async function fetchLive2DSample(sample) {
  const manifestUrl = new URL(sample.manifestFile, sample.baseUrl).href
  const manifestDest = path.join(assetsDir, sample.destSubdir, sample.manifestFile)
  const manifestResult = await downloadFile(manifestUrl, manifestDest)
  console.log(`[live2d:${sample.name}] ${manifestResult.status}: ${sample.manifestFile}`)

  const rawText = await fs.readFile(manifestDest, 'utf8')
  const model3Json = JSON.parse(rawText)
  const relativeFiles = collectLive2DRelativeFiles(model3Json)

  let downloadedCount = 0
  for (const rel of relativeFiles) {
    const fileUrl = new URL(rel, sample.baseUrl).href
    const dest = path.join(assetsDir, sample.destSubdir, rel)
    const res = await downloadFile(fileUrl, dest)
    if (res.status === 'downloaded') {
      downloadedCount += 1
    }
  }
  console.log(`[live2d:${sample.name}] verified ${relativeFiles.length} referenced files (${downloadedCount} newly downloaded)`)
}

async function fetchSpineSample(sample) {
  let downloadedCount = 0
  for (const file of sample.files) {
    const fileUrl = new URL(file, sample.baseUrl).href
    const dest = path.join(assetsDir, sample.destSubdir, file)
    const res = await downloadFile(fileUrl, dest)
    if (res.status === 'downloaded') {
      downloadedCount += 1
    }
  }
  console.log(`[spine:${sample.name}] verified ${sample.files.length} files (${downloadedCount} newly downloaded)`)
}

async function walkFiles(dir) {
  const entries = await fs.readdir(dir, { withFileTypes: true })
  const results = []
  for (const entry of entries) {
    const fullPath = path.join(dir, entry.name)
    if (entry.isDirectory()) {
      results.push(...(await walkFiles(fullPath)))
    }
    else if (entry.isFile()) {
      results.push(fullPath)
    }
  }
  return results
}

async function writeAssetManifest() {
  const files = (await walkFiles(assetsDir))
    .filter(filePath => path.basename(filePath) !== 'manifest.json')
    .sort()

  const assets = []
  for (const filePath of files) {
    const stat = await fs.stat(filePath)
    const posixRel = path.relative(assetsDir, filePath).split(path.sep).join('/')
    const ext = path.extname(filePath).toLowerCase()
    assets.push({
      id: `characters:${posixRel}`,
      name: posixRel,
      type: 'characters',
      locale: 'default',
      path: posixRel,
      mimeType: MIME_BY_EXT[ext] || 'application/octet-stream',
      size: stat.size,
    })
  }

  const manifest = {
    version: '1.0.0',
    provider: 'dev-vfs',
    assets,
  }
  const manifestPath = path.join(assetsDir, 'manifest.json')
  await fs.writeFile(manifestPath, `${JSON.stringify(manifest, null, 2)}\n`, 'utf8')
  console.log(`[manifest] wrote ${assets.length} assets to ${path.relative(exampleDir, manifestPath)}`)
}

async function main() {
  await fs.mkdir(sdkDir, { recursive: true })
  await fs.mkdir(assetsDir, { recursive: true })

  for (const sdk of SDK_FILES) {
    const dest = path.join(sdkDir, sdk.name)
    const res = await downloadFile(sdk.url, dest)
    console.log(`[sdk] ${res.status}: ${sdk.name}`)
  }

  for (const sample of LIVE2D_SAMPLES) {
    await fetchLive2DSample(sample)
  }

  for (const sample of SPINE_SAMPLES) {
    await fetchSpineSample(sample)
  }

  await writeAssetManifest()
}

await main()
