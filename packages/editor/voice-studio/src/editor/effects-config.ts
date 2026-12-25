import type { AudioEffect } from '@quajs/audio-effects'
import type { EditorDocument, EditorSourceEdit } from '@quajs/editor-core'

export const AUDIO_EFFECTS_FILE = 'audio.effects.yaml'

/** Path of a recording inside the raw folder, or undefined when it is somewhere else. */
export function recordingPath(source: string, path: string): string | undefined {
  const folder = source.replace(/^\.\//u, '').replace(/\/+$/u, '')
  if (!folder || folder === '.')
    return path
  return path.startsWith(`${folder}/`) ? path.slice(folder.length + 1) : undefined
}

export function createEffectsConfigText(source: string, output: string): string {
  return `# Render with: quack audio process\nsource: ${scalar(source)}\noutput: ${scalar(output)}\nfiles: {}\n`
}

/**
 * Give one recording an effect. The first matching rule wins, so a new rule goes to
 * the top; everything else in the file stays as the author wrote it.
 */
export function buildEffectRuleEdit(root: string, document: EditorDocument, recording: string, effect: string): EditorSourceEdit {
  if (/[*?[\]{}()!+@\\]/u.test(recording))
    throw new Error('文件名包含通配符字符，请在 audio.effects.yaml 中手动填写规则。')
  const { text } = document
  const newline = text.includes('\r\n') ? '\r\n' : '\n'
  const edit = (start: number, end: number, newText: string): EditorSourceEdit =>
    ({ root, path: document.path, revision: document.revision, start, end, expectedText: text.slice(start, end), newText })
  const rule = (indent: string) => `${indent}${scalar(recording)}: ${scalar(effect)}`

  const header = /^files[ \t]*:([^\r\n]*)$/mu.exec(text)
  if (!header)
    return edit(text.length, text.length, `${text && !text.endsWith('\n') ? newline : ''}files:${newline}${rule('  ')}${newline}`)
  const headerEnd = header.index + header[0].length
  const value = header[1].replace(/(?:^|\s)#.*$/u, '').trim()
  if (/^\{\s*\}$/u.test(value))
    return edit(header.index, headerEnd, `files:${newline}${rule('  ')}`)
  if (value)
    throw new Error('files 使用了单行写法，请在 audio.effects.yaml 中手动添加规则。')

  let indent: string | undefined
  let at = headerEnd
  for (const line of text.slice(headerEnd).split('\n').slice(1)) {
    at = text.indexOf('\n', at) + 1
    const content = line.replace(/\r$/u, '')
    if (/^\s*(?:#.*)?$/u.test(content))
      continue
    const margin = /^[ \t]+/u.exec(content)?.[0]
    if (!margin)
      break
    indent ??= margin
    if (ruleName(content.slice(margin.length)) === recording)
      return edit(at, at + content.length, rule(margin))
  }
  return edit(headerEnd, headerEnd, `${newline}${rule(indent ?? '  ')}`)
}

/** A built-in effect as YAML that can be pasted under `effects` and changed. */
export function formatEffectYaml(name: string, effect: AudioEffect): string {
  const value = (item: unknown) => typeof item === 'string' ? scalar(item) : JSON.stringify(item)
  return [
    'effects:',
    `  ${scalar(name)}:`,
    ...(effect.levelDb ? [`    levelDb: ${effect.levelDb}`] : []),
    '    steps:',
    ...effect.steps.map(step => `      - { ${Object.entries(step).map(([key, item]) => `${key}: ${value(item)}`).join(', ')} }`),
    '',
  ].join('\n')
}

function scalar(value: string): string {
  return /^[\p{L}_./][\p{L}\p{N}_./ -]*$/u.test(value) && value === value.trim() && !/^(?:true|false|null|yes|no|on|off)$/iu.test(value) ? value : JSON.stringify(value)
}

/** The pattern of a rule line, without quotes. */
function ruleName(line: string): string | undefined {
  const quoted = /^"(?:[^"\\]|\\.)*"/u.exec(line)?.[0]
  if (quoted)
    return JSON.parse(quoted) as string
  const single = /^'(?:[^']|'')*'/u.exec(line)?.[0]
  if (single)
    return single.slice(1, -1).replaceAll('\'\'', '\'')
  const end = line.search(/:(?:\s|$)/u)
  return end < 0 ? undefined : line.slice(0, end).trim()
}
