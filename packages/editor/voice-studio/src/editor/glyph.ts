import { html, svg } from '@quajs/editor-controls'

export function glyph(name: 'play' | 'stop' | 'refresh' | 'pin' | 'sliders' | 'package' | 'sparkles' | 'wave' | 'headphones' | 'copy' | 'download') {
  const path = name === 'play'
    ? svg`<path d="m7 4 13 8-13 8z"/>`
    : name === 'stop'
      ? svg`<rect x="5" y="5" width="14" height="14" rx="1"/>`
      : name === 'refresh'
        ? svg`<path d="M20 8a8 8 0 1 0 0 8M20 3v6h-6"/>`
        : name === 'pin'
          ? svg`<path d="M12 17v5M9 10.76a2 2 0 0 1-1.11 1.79l-1.78.9A2 2 0 0 0 5 15.24V16h14v-.76a2 2 0 0 0-1.11-1.79l-1.78-.9A2 2 0 0 1 15 10.76V7a1 1 0 0 1 1-1 2 2 0 0 0 0-4H8a2 2 0 0 0 0 4 1 1 0 0 1 1 1z"/>`
          : name === 'sliders'
            ? svg`<path d="M4 21v-7M4 10V3M12 21v-9M12 8V3M20 21v-5M20 12V3M2 14h4M10 8h4M18 16h4"/>`
            : name === 'package'
              ? svg`<path d="m12 2 9 5v10l-9 5-9-5V7zM3 7l9 5 9-5M12 12v10"/>`
              : name === 'sparkles'
                ? svg`<path d="M12 3l1.9 5.1L19 10l-5.1 1.9L12 17l-1.9-5.1L5 10l5.1-1.9z"/>`
                : name === 'headphones'
                  ? svg`<path d="M3 14v3a2 2 0 0 0 2 2h1a1 1 0 0 0 1-1v-4a1 1 0 0 0-1-1H3zm18 0v3a2 2 0 0 1-2 2h-1a1 1 0 0 1-1-1v-4a1 1 0 0 1 1-1h3zM3 14a9 9 0 0 1 18 0"/>`
                  : name === 'copy'
                    ? svg`<rect x="9" y="9" width="11" height="11" rx="2"/><path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1"/>`
                    : name === 'download'
                      ? svg`<path d="M12 3v12m0 0-4-4m4 4 4-4M4 19h16"/>`
                      : svg`<path d="M2 12h3l2-6 3 12 3-9 2 6 2-3h5"/>`
  return html`<svg class="vs-icon" viewBox="0 0 24 24" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round">${path}</svg>`
}
