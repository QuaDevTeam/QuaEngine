import type { Plugin } from 'vite'
import type { QuaEngineVitePluginOptions } from '../core/types'
import { createHash, randomBytes } from 'node:crypto'
import { logPluginMessage } from '../core/utils'

type WebSecurityOptions = NonNullable<QuaEngineVitePluginOptions['webSecurity']>
type CspMode = NonNullable<NonNullable<WebSecurityOptions['csp']>['mode']>
type SriAlgorithm = NonNullable<NonNullable<WebSecurityOptions['sri']>['algorithm']>

interface CspOptions {
  allowRuntimeBlobModules: boolean
  allowWebAssembly: boolean
  connectSrc: readonly string[]
  mode: CspMode
  reportUri?: string
  trustedTypes: boolean
}

interface SecurityAssetHash {
  directive: 'script-src' | 'style-src'
  fileName: string
  integrity: string
  cspHash: string
}

type SecurityOutputBundle = Record<string, SecurityOutputAsset | SecurityOutputChunk>

interface SecurityOutputAsset {
  fileName?: string
  source: string | Uint8Array
  type: 'asset'
}

interface SecurityOutputChunk {
  code: string
  fileName?: string
  type: 'chunk'
}

const NONCE_PLACEHOLDER = '__QUA_CSP_NONCE__'

export function webSecurityPlugin(options: WebSecurityOptions = {}): Plugin {
  const {
    enabled = true,
    csp = {},
    sri = {},
  } = options

  if (!enabled) {
    return {
      name: 'qua-web-security-disabled',
      apply: () => false,
    }
  }

  const cspMode: CspMode = csp.mode || 'hash'
  const cspOptions: CspOptions = {
    allowRuntimeBlobModules: csp.allowRuntimeBlobModules === true,
    allowWebAssembly: csp.allowWebAssembly === true,
    connectSrc: csp.connectSrc || [],
    mode: cspMode,
    reportUri: csp.reportUri,
    trustedTypes: csp.trustedTypes === true,
  }
  const sriEnabled = sri.enabled !== false
  const sriAlgorithm: SriAlgorithm = sri.algorithm || 'sha384'
  const assetHashes = new Map<string, SecurityAssetHash>()
  let generatedCsp = ''

  return {
    name: 'qua-web-security',
    apply: 'build',
    enforce: 'post',

    // Vite's import-analysis pass rewrites dynamic-import/preload references in
    // generateBundle. Hash only after those normal hooks and HTML emission.
    generateBundle: {
      order: 'post',
      handler(_, bundle) {
        collectSecurityAssetHashes(bundle, assetHashes, sriAlgorithm)
        const inlineCspHashes: Array<{ cspHash: string, directive: 'script-src' | 'style-src' }> = []
        const stampNonces = cspMode === 'nonce' || cspMode === 'both'

        for (const [fileName, output] of Object.entries(bundle)) {
          if (output.type === 'asset' && fileName.endsWith('.html')) {
            let html = typeof output.source === 'string'
              ? output.source
              : Buffer.from(output.source).toString('utf8')
            if (sriEnabled) {
              html = injectSriAttributes(html, assetHashes)
            }
            if (stampNonces) {
              html = injectCspNonceAttributes(html, NONCE_PLACEHOLDER)
            }
            if (cspMode === 'hash' || cspMode === 'both') {
              collectInlineHtmlHashes(html, inlineCspHashes, sriAlgorithm)
            }
            if (sriEnabled || stampNonces) {
              output.source = html
            }
          }
        }

        generatedCsp = createCspHeader(assetHashes, inlineCspHashes, cspOptions)

        const manifest = createSecurityManifest(assetHashes, {
          ...cspOptions,
          csp: generatedCsp,
          noncePlaceholder: NONCE_PLACEHOLDER,
          sriAlgorithm,
          sriEnabled,
        })

        this.emitFile({
          type: 'asset',
          fileName: 'qua-security/csp.txt',
          source: generatedCsp,
        })
        this.emitFile({
          type: 'asset',
          fileName: 'qua-security/csp-meta.html',
          source: `<meta http-equiv="Content-Security-Policy" content="${escapeHtmlAttribute(generatedCsp)}">`,
        })
        this.emitFile({
          type: 'asset',
          fileName: 'qua-security/headers.json',
          source: JSON.stringify({ 'Content-Security-Policy': generatedCsp }, null, 2),
        })
        this.emitFile({
          type: 'asset',
          fileName: 'qua-security/nonce-node-middleware.js',
          source: createNonceMiddlewareTemplate(generatedCsp),
        })
        this.emitFile({
          type: 'asset',
          fileName: 'qua-security/security-manifest.json',
          source: JSON.stringify(manifest, null, 2),
        })

        logPluginMessage(`Web security metadata generated (${assetHashes.size} SRI assets, CSP ${cspMode} mode)`, 'info')
      },
    },
  }
}

function collectSecurityAssetHashes(bundle: SecurityOutputBundle, hashes: Map<string, SecurityAssetHash>, sriAlgorithm: SriAlgorithm): void {
  hashes.clear()
  for (const [fileName, output] of Object.entries(bundle)) {
    if (isScriptChunk(output)) {
      hashes.set(fileName, createSecurityAssetHash(fileName, output.code, 'script-src', sriAlgorithm))
    }
    else if (isCssAsset(fileName, output)) {
      hashes.set(fileName, createSecurityAssetHash(fileName, output.source, 'style-src', sriAlgorithm))
    }
  }
}

function isScriptChunk(output: SecurityOutputAsset | SecurityOutputChunk): output is SecurityOutputChunk {
  return output.type === 'chunk'
}

function isCssAsset(fileName: string, output: SecurityOutputAsset | SecurityOutputChunk): output is SecurityOutputAsset {
  return output.type === 'asset' && fileName.endsWith('.css')
}

function createSecurityAssetHash(
  fileName: string,
  source: string | Uint8Array,
  directive: SecurityAssetHash['directive'],
  algorithm: SriAlgorithm,
): SecurityAssetHash {
  const buffer = typeof source === 'string' ? Buffer.from(source, 'utf8') : Buffer.from(source)
  const digest = createHash(algorithm).update(buffer).digest('base64')
  return {
    cspHash: `'${algorithm}-${digest}'`,
    directive,
    fileName,
    integrity: `${algorithm}-${digest}`,
  }
}

function createCspHeader(
  hashes: Map<string, SecurityAssetHash>,
  inlineHashes: ReadonlyArray<{ cspHash: string, directive: 'script-src' | 'style-src' }>,
  options: CspOptions,
): string {
  const scriptSrc = new Set<string>(['\'self\''])
  const styleSrc = new Set<string>(['\'self\''])
  const connectSrc = new Set<string>(['\'self\'', ...options.connectSrc])

  if (options.mode === 'hash' || options.mode === 'both') {
    for (const hash of hashes.values()) {
      if (hash.directive === 'script-src') {
        scriptSrc.add(hash.cspHash)
      }
      else {
        styleSrc.add(hash.cspHash)
      }
    }
    for (const inlineHash of inlineHashes) {
      if (inlineHash.directive === 'script-src') {
        scriptSrc.add(inlineHash.cspHash)
      }
      else {
        styleSrc.add(inlineHash.cspHash)
      }
    }
  }

  if (options.mode === 'nonce' || options.mode === 'both') {
    scriptSrc.add(`'nonce-${NONCE_PLACEHOLDER}'`)
    styleSrc.add(`'nonce-${NONCE_PLACEHOLDER}'`)
    scriptSrc.add('\'strict-dynamic\'')
  }

  if (options.allowRuntimeBlobModules) {
    scriptSrc.add('blob:')
  }
  if (options.allowWebAssembly) {
    scriptSrc.add('\'wasm-unsafe-eval\'')
  }

  const directives: Array<[string, string[]]> = [
    ['default-src', ['\'none\'']],
    ['base-uri', ['\'self\'']],
    ['object-src', ['\'none\'']],
    ['frame-ancestors', ['\'none\'']],
    ['script-src', [...scriptSrc]],
    ['style-src', [...styleSrc]],
    ['img-src', ['\'self\'', 'blob:', 'data:']],
    ['font-src', ['\'self\'', 'blob:', 'data:']],
    ['media-src', ['\'self\'', 'blob:', 'data:']],
    ['connect-src', [...connectSrc]],
  ]

  if (options.trustedTypes) {
    directives.push(['require-trusted-types-for', ['\'script\'']])
    directives.push(['trusted-types', ['quaengine']])
  }
  if (options.reportUri) {
    directives.push(['report-uri', [options.reportUri]])
  }

  return directives.map(([name, values]) => `${name} ${values.join(' ')}`).join('; ')
}

function createSecurityManifest(
  hashes: Map<string, SecurityAssetHash>,
  options: CspOptions & {
    csp: string
    noncePlaceholder: string
    sriAlgorithm: SriAlgorithm
    sriEnabled: boolean
  },
) {
  return {
    csp: {
      allowRuntimeBlobModules: options.allowRuntimeBlobModules,
      allowWebAssembly: options.allowWebAssembly,
      header: options.csp,
      mode: options.mode,
      noncePlaceholder: options.noncePlaceholder,
      trustedTypes: options.trustedTypes,
    },
    generatedAt: new Date().toISOString(),
    sri: {
      algorithm: options.sriAlgorithm,
      enabled: options.sriEnabled,
      assets: Array.from(hashes.values()).map(hash => ({
        directive: hash.directive,
        fileName: hash.fileName,
        integrity: hash.integrity,
      })),
    },
  }
}

interface SplitHtmlOpenTag {
  attrsPrefix: string
  close: string
}

function splitHtmlOpenTagAttrs(rawAttrs: string): SplitHtmlOpenTag {
  const trimmed = rawAttrs.trimEnd()
  const selfClosing = trimmed.endsWith('/')
    && (trimmed.length === 1 || /[\s"']/.test(trimmed[trimmed.length - 2]))
  if (selfClosing) {
    const slashIndex = rawAttrs.lastIndexOf('/')
    const beforeSlash = rawAttrs.slice(0, slashIndex)
    const attrsPrefix = beforeSlash.trimEnd()
    return {
      attrsPrefix,
      close: `${rawAttrs.slice(attrsPrefix.length)}>`,
    }
  }
  return {
    attrsPrefix: trimmed,
    close: `${rawAttrs.slice(trimmed.length)}>`,
  }
}

function getHtmlAttributeValue(attrs: string, attributeName: 'href' | 'rel' | 'src'): string | undefined {
  const pattern = attributeName === 'src'
    ? /(?:^|\s)src\s*=\s*(?:"([^"]*)"|'([^']*)')/i
    : attributeName === 'href'
      ? /(?:^|\s)href\s*=\s*(?:"([^"]*)"|'([^']*)')/i
      : /(?:^|\s)rel\s*=\s*(?:"([^"]*)"|'([^']*)')/i
  const match = pattern.exec(attrs)
  if (!match) {
    return undefined
  }
  return match[1] ?? match[2]
}

function hasHtmlAttribute(attrs: string, attributeName: 'integrity' | 'nonce' | 'src'): boolean {
  const pattern = attributeName === 'integrity'
    ? /(?:^|\s)integrity(?:\s|=|$)/i
    : attributeName === 'nonce'
      ? /(?:^|\s)nonce(?:\s|=|$)/i
      : /(?:^|\s)src(?:\s|=|$)/i
  return pattern.test(attrs)
}

function findMatchingSecurityHash(
  attrValue: string | undefined,
  hashes: Map<string, SecurityAssetHash>,
  directive: SecurityAssetHash['directive'],
): SecurityAssetHash | undefined {
  if (!attrValue) {
    return undefined
  }
  for (const hash of hashes.values()) {
    if (hash.directive !== directive) {
      continue
    }
    if (attrValue === hash.fileName || attrValue.endsWith(`/${hash.fileName}`)) {
      return hash
    }
  }
  return undefined
}

function injectSriAttributes(html: string, hashes: Map<string, SecurityAssetHash>): string {
  return html.replace(/<(script|link)\b([^>]*)>/gi, (full, rawTag: string, rawAttrs: string) => {
    if (hasHtmlAttribute(rawAttrs, 'integrity')) {
      return full
    }
    const tag = rawTag.toLowerCase()
    const hash = tag === 'script'
      ? findMatchingSecurityHash(getHtmlAttributeValue(rawAttrs, 'src'), hashes, 'script-src')
      : findMatchingSecurityHash(getHtmlAttributeValue(rawAttrs, 'href'), hashes, 'style-src')
    if (!hash) {
      return full
    }
    const { attrsPrefix, close } = splitHtmlOpenTagAttrs(rawAttrs)
    return `<${rawTag}${ensureAnonymousCrossorigin(attrsPrefix)} integrity="${hash.integrity}"${close}`
  })
}

function ensureAnonymousCrossorigin(tagPrefix: string): string {
  if (/(?:^|\s)crossorigin\s*=/i.test(tagPrefix)) {
    return tagPrefix
  }
  if (/(?:^|\s)crossorigin(?=\s|$)/i.test(tagPrefix)) {
    return tagPrefix.replace(/(^|\s)crossorigin(?=\s|$)/i, '$1crossorigin="anonymous"')
  }
  return `${tagPrefix} crossorigin="anonymous"`
}

function injectCspNonceAttributes(html: string, noncePlaceholder: string): string {
  return html.replace(/<(script|style|link)\b([^>]*)>/gi, (full, rawTag: string, rawAttrs: string) => {
    if (hasHtmlAttribute(rawAttrs, 'nonce')) {
      return full
    }
    const tag = rawTag.toLowerCase()
    if (tag === 'link') {
      const rel = getHtmlAttributeValue(rawAttrs, 'rel')
      if (!rel || rel.toLowerCase() !== 'stylesheet') {
        return full
      }
    }
    const { attrsPrefix, close } = splitHtmlOpenTagAttrs(rawAttrs)
    return `<${rawTag}${attrsPrefix} nonce="${noncePlaceholder}"${close}`
  })
}

function collectInlineHtmlHashes(
  html: string,
  target: Array<{ cspHash: string, directive: 'script-src' | 'style-src' }>,
  algorithm: SriAlgorithm,
): void {
  const inlineScriptPattern = /<script\b([^>]*)>([\s\S]*?)<\/script>/gi
  let scriptMatch = inlineScriptPattern.exec(html)
  while (scriptMatch) {
    if (!hasHtmlAttribute(scriptMatch[1], 'src') && scriptMatch[2].length > 0) {
      target.push({
        cspHash: createSecurityAssetHash('inline-script', scriptMatch[2], 'script-src', algorithm).cspHash,
        directive: 'script-src',
      })
    }
    scriptMatch = inlineScriptPattern.exec(html)
  }

  const inlineStylePattern = /<style\b[^>]*>([\s\S]*?)<\/style>/gi
  let styleMatch = inlineStylePattern.exec(html)
  while (styleMatch) {
    if (styleMatch[1].length > 0) {
      target.push({
        cspHash: createSecurityAssetHash('inline-style', styleMatch[1], 'style-src', algorithm).cspHash,
        directive: 'style-src',
      })
    }
    styleMatch = inlineStylePattern.exec(html)
  }
}

function createNonceMiddlewareTemplate(cspHeader: string): string {
  const nonceInterpolation = '$' + '{nonce}'
  const templateHeader = cspHeader.split(NONCE_PLACEHOLDER).join(nonceInterpolation)
  const previewNonce = randomBytes(16).toString('base64url')
  return `import { randomBytes } from 'node:crypto'

const headerTemplate = ${JSON.stringify(templateHeader)}

export function quaCspNonceMiddleware(_request, response, next) {
  const nonce = randomBytes(16).toString('base64url')
  response.locals = { ...(response.locals || {}), quaCspNonce: nonce }
  response.setHeader('Content-Security-Policy', headerTemplate.replaceAll(${JSON.stringify(nonceInterpolation)}, nonce))
  next()
}

export const quaCspNoncePlaceholder = ${JSON.stringify(NONCE_PLACEHOLDER)}
export const quaCspPreviewNonce = ${JSON.stringify(previewNonce)}
`
}

function escapeHtmlAttribute(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/"/g, '&quot;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
}
