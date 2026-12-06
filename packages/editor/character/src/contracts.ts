import type {
  EditorSourceEdit,
  EditorSourceLocation,
} from '@quajs/editor-core'

export const CHARACTER_EDITOR_ID = 'qua.character'
export type SourceTarget = Omit<EditorSourceEdit, 'newText'> & {
  appendComma?: boolean
}
export interface CharacterField {
  value: string
  edit?: SourceTarget
}
export interface CharacterAsset {
  name: string
  path?: string
  source?: EditorSourceLocation
  edit?: SourceTarget
}
export interface CharacterDynamicBinding {
  kind: 'live2d' | 'spine' | 'embed'
  source: EditorSourceLocation
  assetPath?: CharacterField
  resolvedAssetPath?: string
  atlasPath?: CharacterField
  skin?: string
  idleMotion?: string
  previewAssetPath?: string
  expressions: string[]
  motions: string[]
}
export interface CharacterExpression {
  name: string
  source: EditorSourceLocation
  assets: CharacterAsset[]
  /** Whole expression entry; preserves arbitrary layer metadata through source editing. */
  remove?: SourceTarget
}
export interface CharacterRecord {
  key: string
  id: CharacterField
  displayName: CharacterField
  aliases: string[]
  source: EditorSourceLocation
  manifest?: EditorSourceLocation
  expressions: CharacterExpression[]
  base: CharacterAsset[]
  dynamicBindings?: CharacterDynamicBinding[]
  addExpression?: SourceTarget
  remove?: SourceTarget
  warnings: string[]
}
export interface CharacterCatalog {
  characters: CharacterRecord[]
  registrations: { source: EditorSourceLocation, append: SourceTarget }[]
  issues: { message: string, source?: EditorSourceLocation }[]
}
