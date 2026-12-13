import type { NormalizedQuaProjectConfig } from './project'
import { copyFile, mkdir, symlink, writeFile } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import sharp from 'sharp'

export function isExternalAssetPath(path: string): boolean {
  return /^[a-z][a-z0-9+.-]*:\/\//i.test(path) || path.startsWith('data:')
}

/** Application artwork belongs to the standalone workspace, outside game bundles and host packages. */
export function desktopIconPath(root: string, project: NormalizedQuaProjectConfig): string | undefined {
  const source = project.icons.desktop ?? project.icons.source
  return source && !isExternalAssetPath(source) ? resolve(root, source) : undefined
}

export function iconPng(source: string, size: number) {
  return sharp(source).resize(size, size, { fit: 'contain', background: '#00000000' }).ensureAlpha().png()
}

export async function writeWindowsIcon(source: string, destination: string): Promise<void> {
  const sizes = [16, 24, 32, 48, 64, 128, 256]
  const images = await Promise.all(sizes.map(size => iconPng(source, size).toBuffer()))
  const directory = Buffer.alloc(6 + 16 * sizes.length)
  directory.writeUInt16LE(1, 2)
  directory.writeUInt16LE(sizes.length, 4)
  let offset = directory.length
  images.forEach((image, index) => {
    const entry = 6 + 16 * index
    // ICO encodes a 256-pixel dimension as zero.
    directory[entry] = directory[entry + 1] = sizes[index]! % 256
    directory.writeUInt16LE(1, entry + 4)
    directory.writeUInt16LE(32, entry + 6)
    directory.writeUInt32LE(image.length, entry + 8)
    directory.writeUInt32LE(offset, entry + 12)
    offset += image.length
  })
  await writeFile(destination, Buffer.concat([directory, ...images]))
}

export async function writeMacIconSet(source: string, directory: string) {
  await mkdir(directory, { recursive: true })
  const slots = []
  for (const size of [16, 32, 128, 256, 512]) {
    for (const scale of [1, 2]) {
      const pixels = size * scale
      const filename = `icon_${size}x${size}${scale === 2 ? '@2x' : ''}.png`
      await iconPng(source, pixels).toFile(join(directory, filename))
      slots.push({ filename, pixels, scale })
    }
  }
  return slots
}

/**
 * The desktop file, the Wayland app ID and the hicolor resource must agree.
 * Keep both the launcher and the portable game independent of the staging directory.
 */
export async function writeLinuxLauncher(app: string, id: string, name: string, icon: string): Promise<void> {
  if (!/^[a-z0-9][\w.-]*$/i.test(id))
    throw new Error('Linux desktop integration requires a filename-safe native app bundleId.')
  const entries = join(app, 'share/applications')
  const icons = join(app, 'share/icons/hicolor/512x512/apps')
  await Promise.all([entries, icons, join(app, 'bin')].map(path => mkdir(path, { recursive: true })))
  await symlink('../game', join(app, 'bin', id))
  await copyFile(icon, join(icons, `${id}.png`))
  const title = name.replaceAll('\\', '\\\\').replace(/[\r\n\t]+/g, ' ')
  await writeFile(join(entries, `${id}.desktop`), `[Desktop Entry]
Type=Application
Name=${title}
Exec=${id}
TryExec=${id}
Icon=${id}
StartupWMClass=${id}
Categories=Game;
Terminal=false
`)
}

/**
 * Precreating native/engine/mac prevents Creator from installing its CMake project.
 * Populate Creator 3.8.8's AppIcon slots only after it has copied the platform template.
 */
export async function creatorMacIconCommands(source: string, stage: string): Promise<string> {
  const slots = await writeMacIconSet(source, join(stage, 'native/engine/common/AppIcon.iconset'))
  const from = `\${CMAKE_CURRENT_LIST_DIR}/AppIcon.iconset`
  const to = `\${CC_PROJECT_DIR}/Assets.xcassets/AppIcon.appiconset`
  return [
    ...slots.map(({ filename, pixels, scale }) => ` configure_file("${from}/${filename}" "${to}/${pixels}@${scale}x.png" COPYONLY)`),
    ` execute_process(COMMAND /usr/bin/iconutil -c icns "${from}" -o "\${CC_PROJECT_DIR}/Icon.icns" RESULT_VARIABLE icon_result)`,
    ' if(NOT icon_result EQUAL 0)',
    '  message(FATAL_ERROR "Failed to compile macOS application icon")',
    ' endif()',
    '',
  ].join('\n')
}
