import type { TemplateResult } from 'lit'
import type { IconName } from './icons'
import { html, nothing } from 'lit'
import { unsafeHTML } from 'lit/directives/unsafe-html.js'
import { icon } from './icons'

const types: readonly (readonly [RegExp, IconName, string])[] = [
  [/\.qs$/iu, 'dialogue', 'script'],
  [/\.(?:[cm]?tsx?|d\.ts)$/iu, 'code', 'typescript'],
  [/\.[cm]?jsx?$/iu, 'code', 'javascript'],
  [/\.jsonc?$/iu, 'braces', 'json'],
  [/\.(?:s?css|less)$/iu, 'hash', 'style'],
  [/\.(?:html?|vue|svelte|xml)$/iu, 'code', 'markup'],
  [/\.(?:ya?ml|toml|ini|env)$/iu, 'list', 'config'],
]

/** One file type language for the explorer, tabs, Quick Open and source control. */
export function fileIcon(path: string, kind: string = 'document', className = 'file-icon'): TemplateResult {
  const type = kind === 'document' ? types.find(([pattern]) => pattern.test(path)) : undefined
  return html`<span class=${`${className} kind-${kind}`} data-file-type=${type?.[2] ?? nothing} aria-hidden="true">${unsafeHTML(icon(type?.[1] ?? kind as IconName))}</span>`
}
