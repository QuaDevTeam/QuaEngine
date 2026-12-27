import { cp, mkdir, readFile, writeFile } from 'node:fs/promises'
import { join } from 'node:path'

/**
 * Copy the core `qualix` Rust crate into a generated standalone native addon (`Godot` / `Unity`)
 * and normalize `.workspace = true` fields so `cargo` builds outside the `QuaLix` Cargo workspace.
 */
export async function vendorStandaloneQualixCrate(
  qualixCrateDir: string,
  destinationDir: string,
): Promise<void> {
  await mkdir(destinationDir, { recursive: true })
  await cp(join(qualixCrateDir, 'src'), join(destinationDir, 'src'), { recursive: true })
  const rawCargoToml = await readFile(join(qualixCrateDir, 'Cargo.toml'), 'utf8')
  const standaloneCargoToml = rawCargoToml
    .replace(/^version\.workspace\s*=\s*true$/m, 'version = "0.1.0"')
    .replace(/^edition\.workspace\s*=\s*true$/m, 'edition = "2024"')
    .replace(/^authors\.workspace\s*=\s*true$/m, 'authors = ["QuaDevTeam"]')
    .replace(/^license\.workspace\s*=\s*true$/m, 'license = "Apache-2.0"')
    .replace(/^repository\.workspace\s*=\s*true$/m, 'repository = "https://github.com/QuaDevTeam/QuaLix"')
    .replace(/^homepage\.workspace\s*=\s*true$/m, 'homepage = "https://qualix.quaengine.com"')
    .replace(/^publish\.workspace\s*=\s*true$/m, 'publish = false')
  await writeFile(join(destinationDir, 'Cargo.toml'), standaloneCargoToml)
}
