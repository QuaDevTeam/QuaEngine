import { cp, mkdir, readFile, rm, writeFile } from 'node:fs/promises'
import { join, resolve } from 'node:path'

/** Build one portable Cargo project per npm host. Never ship targets or a local SDK. */
export function hostRuntime(host: string) {
  const packages = resolve(host, '../..')
  const runtime = join(host, 'runtime')
  const output = join(host, 'dist/runtime')

  return {
    name: 'qua-host-runtime',
    async writeBundle() {
      await rm(output, { recursive: true, force: true })
      await mkdir(output, { recursive: true })
      const copy = async (from: string, to: string, files: string[]) => {
        for (const file of files)
          await cp(join(from, file), join(to, file), { recursive: true, dereference: true })
      }
      await copy(runtime, output, ['Cargo.lock', 'src'])
      await copy(resolve(packages, '..'), output, ['LICENSE', 'NOTICE'])

      const manifest = await readFile(join(runtime, 'Cargo.toml'), 'utf8')
      const scene = join(output, 'vendor/quajs_scene_vm')
      const hermes = join(output, 'vendor/quajs_hermes')
      await copy(join(packages, 'platform/scene-runtime/native'), scene, ['Cargo.toml', 'build.rs', 'src', 'THIRD-PARTY-NOTICES.md'])
      await copy(join(packages, 'native/crates/quajs_hermes'), hermes, ['Cargo.toml', 'build.rs', 'aot-hermes.json', 'include', 'src', 'THIRD-PARTY-NOTICES.md'])
      const vm = await readFile(join(scene, 'Cargo.toml'), 'utf8')
      await writeFile(join(scene, 'Cargo.toml'), vm.replace('../../../native/crates/quajs_hermes', '../quajs_hermes'))

      for (const name of ['quajs_audio_effects', 'quajs_audio_hrtf'])
        await copy(join(packages, 'native/crates', name), join(output, 'vendor', name), ['Cargo.toml', 'src'])
      if (manifest.includes('../../../quaaudio/native')) {
        const audio = join(output, 'vendor/quaaudio')
        await copy(join(packages, 'quaaudio/native'), audio, ['Cargo.toml', 'src'])
        await copy(join(packages, 'quaaudio'), audio, ['LICENSE', 'NOTICE'])
      }

      const qualix = join(output, 'vendor/qualix')
      await copy(join(packages, 'qualix/crates/qualix'), qualix, ['Cargo.toml', 'src'])
      await copy(join(packages, 'qualix'), qualix, ['LICENSE', 'NOTICE', 'THIRD_PARTY/lz4_flex-MIT.txt'])
      // The codec inherits its manifest fields from the QuaLix workspace.
      const workspace = await readFile(join(packages, 'qualix/Cargo.toml'), 'utf8')
      const fields = workspace.split('[workspace.package]')[1].split('\n[')[0]
      const codec = await readFile(join(qualix, 'Cargo.toml'), 'utf8')
      await writeFile(join(qualix, 'Cargo.toml'), codec.replace(/^(\w+)\.workspace\s*=\s*true$/gm, (_, key: string) => {
        if (key === 'publish')
          return 'publish = false'
        const field = fields.split('\n').find(line => line.startsWith(`${key} = `))
        if (!field)
          throw new Error(`Missing QuaLix workspace field: ${key}`)
        return field
      }))
      const standalone = manifest
        .replaceAll('../../../native/crates/', 'vendor/')
        .replaceAll('../../../quaaudio/native', 'vendor/quaaudio')
        .replaceAll('../../../qualix/crates/qualix', 'vendor/qualix')
        .replaceAll('../../scene-runtime/native', 'vendor/quajs_scene_vm')
      if (standalone.includes('../'))
        throw new Error('Host Cargo dependencies must stay inside dist/runtime')
      await writeFile(join(output, 'Cargo.toml'), standalone)
    },
  }
}
