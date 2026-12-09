import type { BundleManifest, RuntimePackageSignatureManifest } from '@quajs/assets'
import type {
  LocalDeviceP384SignerOptions,
  PackageSigner,
  RemoteAttestationSignerOptions,
} from './types'
import { QUA_RUNTIME_SIGNATURE_ALGORITHM } from '@quajs/assets'
import { signRuntimePackageManifest } from '@quajs/quack'

/**
 * Per-device local ECDSA P-384 signer for offline / player-side generative runtime packages.
 */
export function createLocalDeviceP384Signer(options: LocalDeviceP384SignerOptions): PackageSigner {
  return {
    mode: 'local-device-p384',
    keyId: options.keyId,
    async signManifest(manifest: BundleManifest): Promise<RuntimePackageSignatureManifest> {
      const signed = await signRuntimePackageManifest(manifest as any, {
        keyId: options.keyId,
        privateKey: options.privateKey,
      })
      if (!signed.signature) {
        throw new Error('Local P-384 signing did not produce a signature.')
      }
      return signed.signature
    },
  }
}

/**
 * Remote attestation signer: sends the verified manifest/merkleRoot to a signing service
 * and validates that the returned signature strictly uses `ecdsa-p384-sha384`.
 */
export function createRemoteAttestationSigner(options: RemoteAttestationSignerOptions): PackageSigner {
  return {
    mode: 'remote-attestation',
    keyId: options.keyId,
    async signManifest(manifest: BundleManifest): Promise<RuntimePackageSignatureManifest> {
      const runtimePackage = manifest.runtimePackage
      if (!runtimePackage) {
        throw new Error('Cannot attest and sign a bundle manifest without runtimePackage metadata.')
      }
      const signature = await options.attestAndSign({
        manifest,
        packageId: runtimePackage.id,
        version: runtimePackage.version,
        merkleRoot: manifest.merkleRoot,
      })
      if (!signature?.value) {
        throw new Error('Remote attestation signer returned an empty signature.')
      }
      if (signature.algorithm && signature.algorithm !== QUA_RUNTIME_SIGNATURE_ALGORITHM) {
        throw new Error(`Remote attestation signer returned unsupported algorithm "${signature.algorithm}"; expected "${QUA_RUNTIME_SIGNATURE_ALGORITHM}".`)
      }
      return {
        algorithm: QUA_RUNTIME_SIGNATURE_ALGORITHM,
        keyId: signature.keyId || options.keyId,
        value: signature.value,
      }
    },
  }
}
