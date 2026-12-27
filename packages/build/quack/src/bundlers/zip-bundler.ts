import type { AssetContext, AssetInfo, BundleManifest, QuackPlugin } from '../core/types'
import { createWriteStream } from 'node:fs'
import { mkdir, readFile } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import { pipeline } from 'node:stream/promises'
import { createLogger } from '@quajs/logger'
import yauzl from 'yauzl'
import { ZipFile } from 'yazl'
import { getErrorMessage } from '../utils/error'

const logger = createLogger('quack:zip-bundler')

export class ZipBundler {
  private plugins: QuackPlugin[]

  constructor(plugins: QuackPlugin[] = []) {
    this.plugins = plugins
  }

  /**
   * Create ZIP bundle from assets
   */
  async createBundle(
    assets: AssetInfo[],
    manifest: BundleManifest,
    outputPath: string,
  ): Promise<void> {
    logger.info(`Creating ZIP bundle: ${outputPath}`)

    const zip = new ZipFile()

    // Add manifest first
    const manifestJson = JSON.stringify(manifest, null, 2)
    zip.addBuffer(Buffer.from(manifestJson, 'utf8'), 'manifest.json', {
      mtime: new Date(),
      compress: true,
    })

    // Process assets in batches to avoid memory issues
    await this.processAssetsBatch(assets, zip)

    const writePromise = pipeline(zip.outputStream, createWriteStream(outputPath))
    zip.end()
    await writePromise
    logger.info(`ZIP bundle created successfully: ${outputPath}`)
  }

  /**
   * Process assets in batches
   */
  private async processAssetsBatch(assets: AssetInfo[], zip: ZipFile): Promise<void> {
    const BATCH_SIZE = 50

    for (let i = 0; i < assets.length; i += BATCH_SIZE) {
      const batch = assets.slice(i, i + BATCH_SIZE)
      await this.processBatch(batch, zip)

      const progress = Math.round(((i + batch.length) / assets.length) * 100)
      logger.info(`Processing assets: ${progress}% (${i + batch.length}/${assets.length})`)
    }
  }

  /**
   * Process a batch of assets
   */
  private async processBatch(assets: AssetInfo[], zip: ZipFile): Promise<void> {
    const promises = assets.map(asset => this.processAsset(asset, zip))
    await Promise.all(promises)
  }

  /**
   * Process a single asset
   */
  private async processAsset(asset: AssetInfo, zip: ZipFile): Promise<void> {
    try {
      const buffer = await readAssetBuffer(asset)

      // Create asset context for plugins
      const context: AssetContext = {
        asset,
        buffer,
        metadata: {},
      }

      // Apply plugins
      for (const plugin of this.plugins) {
        if (plugin.processAsset) {
          await plugin.processAsset(context)
        }
      }

      // Add to ZIP with proper path structure
      const zipPath = this.getZipPath(asset)
      zip.addBuffer(context.buffer, zipPath, {
        mtime: new Date(),
        compress: true,
      })

      logger.debug(`Added asset to ZIP: ${zipPath}`)
    }
    catch (error) {
      logger.error(`Failed to process asset: ${asset.relativePath}`, error)
      throw error
    }
  }

  /**
   * Get the path for asset in ZIP file
   */
  private getZipPath(asset: AssetInfo): string {
    // Organize assets by type in the ZIP
    const basePath = `assets/${asset.type}`

    if (asset.type === 'characters') {
      // characters/alice/normal.png -> assets/characters/alice/normal.png
      return join(basePath, asset.relativePath.replace(/^characters\//, '')).replace(/\\/g, '/')
    }

    // For other types, remove the type prefix if it exists
    let relativePath = asset.relativePath
    if (relativePath.startsWith(`${asset.type}/`)) {
      relativePath = relativePath.substring(asset.type.length + 1)
    }

    return join(basePath, relativePath).replace(/\\/g, '/')
  }

  /**
   * Extract ZIP bundle
   */
  async extractBundle(zipPath: string, outputDir: string): Promise<BundleManifest> {
    return new Promise((resolve, reject) => {
      logger.info(`Extracting ZIP bundle: ${zipPath}`)

      yauzl.open(zipPath, { lazyEntries: true }, (err: Error | null, zipfile: any) => {
        if (err) {
          reject(err)
          return
        }

        let manifest: BundleManifest | null = null
        let extractedCount = 0
        let settled = false
        const closeZip = () => {
          try {
            zipfile.close()
          }
          catch {}
        }
        const fail = (error: unknown) => {
          if (settled)
            return
          settled = true
          closeZip()
          reject(error)
        }

        zipfile.readEntry()

        zipfile.on('entry', (entry: any) => {
          if (settled)
            return
          if (/\/$/.test(entry.fileName)) {
            // Directory entry
            zipfile.readEntry()
            return
          }

          // Extract file
          zipfile.openReadStream(entry, (err: Error | null, readStream: any) => {
            if (err) {
              fail(err)
              return
            }

            const outputPath = join(outputDir, entry.fileName)

            mkdir(dirname(outputPath), { recursive: true })
              .then(() => pipeline(readStream, createWriteStream(outputPath)))
              .then(async () => {
                if (settled)
                  return
                extractedCount++

                if (entry.fileName === 'manifest.json') {
                  try {
                    const manifestContent = await readFile(outputPath, 'utf8')
                    manifest = JSON.parse(manifestContent)
                  }
                  catch (error) {
                    logger.warn('Failed to parse manifest:', error)
                  }
                }

                zipfile.readEntry()
              })
              .catch(fail)
          })
        })

        zipfile.on('end', () => {
          if (settled)
            return
          settled = true
          closeZip()
          logger.info(`Extracted ${extractedCount} files from ZIP bundle`)

          if (!manifest) {
            reject(new Error('Manifest not found in bundle'))
            return
          }

          resolve(manifest)
        })

        zipfile.on('error', fail)
      })
    })
  }

  /**
   * Read selected entries of a ZIP bundle
   */
  async readEntries(zipPath: string, paths: ReadonlySet<string>): Promise<Map<string, Buffer>> {
    return new Promise((resolve, reject) => {
      const contents = new Map<string, Buffer>()

      yauzl.open(zipPath, { lazyEntries: true }, (err: Error | null, zipfile: any) => {
        if (err) {
          reject(err)
          return
        }

        let settled = false
        const closeZip = () => {
          try {
            zipfile.close()
          }
          catch {}
        }
        const fail = (error: unknown) => {
          if (settled)
            return
          settled = true
          closeZip()
          reject(error)
        }

        zipfile.on('entry', (entry: any) => {
          if (settled)
            return
          if (!paths.has(entry.fileName)) {
            zipfile.readEntry()
            return
          }
          zipfile.openReadStream(entry, (streamError: Error | null, readStream: any) => {
            if (streamError) {
              fail(streamError)
              return
            }
            const chunks: Buffer[] = []
            readStream.on('data', (chunk: Buffer) => chunks.push(chunk))
            readStream.on('error', fail)
            readStream.on('end', () => {
              if (settled)
                return
              contents.set(entry.fileName, Buffer.concat(chunks))
              zipfile.readEntry()
            })
          })
        })
        zipfile.on('end', () => {
          if (settled)
            return
          settled = true
          closeZip()
          resolve(contents)
        })
        zipfile.on('error', fail)

        zipfile.readEntry()
      })
    })
  }

  /**
   * List contents of ZIP bundle
   */
  async listContents(zipPath: string): Promise<string[]> {
    return new Promise((resolve, reject) => {
      const entries: string[] = []

      yauzl.open(zipPath, { lazyEntries: true }, (err: Error | null, zipfile: any) => {
        if (err) {
          reject(err)
          return
        }

        let settled = false
        const closeZip = () => {
          try {
            zipfile.close()
          }
          catch {}
        }
        const fail = (error: unknown) => {
          if (settled)
            return
          settled = true
          closeZip()
          reject(error)
        }

        zipfile.readEntry()

        zipfile.on('entry', (entry: any) => {
          if (settled)
            return
          entries.push(entry.fileName)
          zipfile.readEntry()
        })

        zipfile.on('end', () => {
          if (settled)
            return
          settled = true
          closeZip()
          resolve(entries)
        })

        zipfile.on('error', fail)
      })
    })
  }

  /**
   * Verify ZIP bundle integrity
   */
  async verifyBundle(zipPath: string): Promise<{ valid: boolean, errors: string[] }> {
    try {
      const contents = await this.listContents(zipPath)
      const errors: string[] = []

      // Check for manifest
      if (!contents.includes('manifest.json')) {
        errors.push('Missing manifest.json')
      }

      // Check for assets directory
      const hasAssets = contents.some(path => path.startsWith('assets/'))
      if (!hasAssets) {
        errors.push('No assets found in bundle')
      }

      return {
        valid: errors.length === 0,
        errors,
      }
    }
    catch (error) {
      return {
        valid: false,
        errors: [`Failed to verify bundle: ${getErrorMessage(error)}`],
      }
    }
  }
}

async function readAssetBuffer(asset: AssetInfo): Promise<Buffer> {
  if (asset.content) {
    return Buffer.isBuffer(asset.content) ? asset.content : Buffer.from(asset.content)
  }

  return await readFile(asset.path)
}
