import type { NativeSignatureVerifyRequest, QuaNativeHostInfo, QuaNativeResidentHost } from '@quajs/native-contracts'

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
    readInstalledPackage: name =>
      new Uint8Array(service(JSON.stringify({ op: 'readInstalledPackage', name })) as ArrayBuffer),
  }
}
