export function capitalize(str: string): string {
  return str.charAt(0).toUpperCase() + str.slice(1)
}

export function camelCase(str: string): string {
  return str
    .replace(/^\w|[A-Z]|\b\w/g, (word, index) => {
      return index === 0 ? word.toLowerCase() : word.toUpperCase()
    })
    .replace(/\s+/g, '')
}

export function kebabCase(str: string): string {
  return str
    .replace(/([a-z])([A-Z])/g, '$1-$2')
    .replace(/[\s_]+/g, '-')
    .toLowerCase()
}

export function snakeCase(str: string): string {
  return str
    .replace(/([a-z])([A-Z])/g, '$1_$2')
    .replace(/[\s-]+/g, '_')
    .toLowerCase()
}

export function pascalCase(str: string): string {
  return str
    .replace(/^\w|[A-Z]|\b\w/g, word => word.toUpperCase())
    .replace(/\s+/g, '')
}

export function truncate(str: string, length: number, suffix: string = '...'): string {
  if (str.length <= length)
    return str
  if (length <= suffix.length)
    return suffix.slice(0, Math.max(0, length))
  return str.slice(0, length - suffix.length) + suffix
}

export function slugify(str: string): string {
  return str
    .toLowerCase()
    .trim()
    .replace(/[^\w\s-]/g, '')
    .replace(/[\s_-]+/g, '-')
    .replace(/^-+|-+$/g, '')
}

export function escapeHtml(str: string): string {
  const htmlEscapes: Record<string, string> = {
    '&': '&amp;',
    '<': '&lt;',
    '>': '&gt;',
    '"': '&quot;',
    '\'': '&#39;',
  }

  return str.replace(/[&<>"']/g, match => htmlEscapes[match])
}

export function unescapeHtml(str: string): string {
  const htmlUnescapes: Record<string, string> = {
    '&amp;': '&',
    '&lt;': '<',
    '&gt;': '>',
    '&quot;': '"',
    '&#39;': '\'',
  }

  return str.replace(/&(?:amp|lt|gt|quot|#39);/g, match => htmlUnescapes[match])
}

export function padStart(str: string, targetLength: number, padString: string = ' '): string {
  if (str.length >= targetLength || padString.length === 0)
    return str

  const padLength = targetLength - str.length
  const pad = padString.repeat(Math.ceil(padLength / padString.length))

  return pad.slice(0, padLength) + str
}

export function padEnd(str: string, targetLength: number, padString: string = ' '): string {
  if (str.length >= targetLength || padString.length === 0)
    return str

  const padLength = targetLength - str.length
  const pad = padString.repeat(Math.ceil(padLength / padString.length))

  return str + pad.slice(0, padLength)
}
