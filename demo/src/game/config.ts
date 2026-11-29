export const GAME_TITLE = '明天，请再一次呼唤我'
// Set this in the project source for all five targets, or in the Vite build environment.
export const DEMO_OPENING_ENABLED = import.meta.env?.VITE_QUA_OPENING === '1'
export const GAME_SUBTITLE = '青叶 · 2019'
export const SAVE_LOAD_SLOT_COUNT = 9
export const DEMO_TITLE_REQUEST_EVENT = 'ui/title_request'
export const DEMO_QUIT_REQUEST_EVENT = 'ui/quit_request'

export const DEMO_SUPPORTED_LOCALES = [
  { locale: 'zh-cn', label: '简体中文' },
] as const

export const TRUSTED_RUNTIME_KEYS: Array<{ id: string, key: JsonWebKey }> = [
  // Register public keys here before activating signed production Runtime QPKs.
]
