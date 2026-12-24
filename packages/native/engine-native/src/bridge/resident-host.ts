import type { NativeDownloadOptions, NativeSignatureVerifyRequest, QuaNativeHostInfo, QuaNativeResidentHost } from '@quajs/native-contracts'

declare const setTimeout: (callback: () => void, delay: number) => unknown

const DOWNLOAD_POLL_MS = 50
const DOWNLOAD_STALL_MS = 30_000

/** Installed by the Native host in packaged Hermes apps. Returns JSON text or raw bytes. */
type NativeHostService = (request: string, bytes?: Uint8Array) => string | ArrayBuffer

export interface NativeResidentHostOptions {
  /**
   * Public ECDSA P-384 keys that may sign runtime packages, by key id. Each is an SPKI PEM or a
   * JWK JSON string. The first call fixes the keys for the rest of the process.
   */
  trustedKeys: Readonly<Record<string, string>>
}

/** Returns the host of a packaged Hermes app, or `undefined` in every other environment. */
export function resolveNativeResidentHost(options: NativeResidentHostOptions): QuaNativeResidentHost | undefined {
  const service = (globalThis as { __quaNativeHostService?: NativeHostService }).__quaNativeHostService
  if (typeof service !== 'function')
    return undefined

  const call = <T>(request: { op: string } & Record<string, unknown>, bytes?: Uint8Array): T =>
    JSON.parse(service(JSON.stringify(request), bytes) as string) as T

  const readBytes = (request: { op: string } & Record<string, unknown>): Uint8Array | undefined => {
    const reply = service(JSON.stringify(request))
    return typeof reply === 'string' ? undefined : new Uint8Array(reply)
  }
  const download = async (url: string, options: NativeDownloadOptions = {}): Promise<Uint8Array> => {
    const signal = options.signal as { aborted?: boolean, reason?: unknown } | undefined
    const id = call<number>({ op: 'startDownload', url })
    let seen = 0
    let idle = 0
    try {
      for (;;) {
        if (signal?.aborted)
          throw signal.reason ?? new Error(`Downloading ${url} was aborted.`)
        const { loaded, total, done } = call<{ loaded: number, total: number, done: boolean }>({ op: 'pollDownload', id })
        if (loaded !== seen) {
          seen = loaded
          idle = 0
          options.onProgress?.(loaded, total)
        }
        if (done)
          return readBytes({ op: 'takeDownload', id, package: options.package === true })!
        if (idle >= (options.timeout || DOWNLOAD_STALL_MS))
          throw new Error(`Downloading ${url} timed out.`)
        await new Promise<void>(resolve => setTimeout(resolve, DOWNLOAD_POLL_MS))
        // Counting polls instead of reading the clock ignores time the device spent asleep.
        idle += DOWNLOAD_POLL_MS
      }
    }
    catch (error) {
      call({ op: 'cancelDownload', id })
      throw error
    }
  }

  call({ op: 'setTrustedKeys', keys: options.trustedKeys })
  return {
    getHostInfo: () => call<QuaNativeHostInfo>({ op: 'getHostInfo' }),
    hashBytes: bytes => call<string>({ op: 'hashBytes' }, bytes),
    verifySignature: ({ bytes, signature, keyId, algorithm }: NativeSignatureVerifyRequest) =>
      call<boolean>({ op: 'verifySignature', signature: Array.from(signature), keyId, algorithm }, bytes),
    mountRuntimeBundle({ bundle, textureFormat, assets }) {
      try {
        for (const { path, data } of assets)
          call({ op: 'stageRuntimeAsset', path }, data)
      }
      catch (error) {
        call({ op: 'discardStagedAssets' })
        throw error
      }
      call({ op: 'mountRuntimeBundle', bundle, textureFormat })
    },
    unmountRuntimeBundle: name => void call({ op: 'unmountRuntimeBundle', name }),
    listInstalledPackages: () => call<string[]>({ op: 'listInstalledPackages' }),
    readInstalledPackage: name => readBytes({ op: 'readInstalledPackage', name })!,
    download,
    keepDownload: hash => void call({ op: 'keepDownload', hash }),
    readDownloadedPackage: url => readBytes({ op: 'readDownloadedPackage', url }),
    removeDownloadedPackage: url => void call({ op: 'removeDownloadedPackage', url }),
  }
}
