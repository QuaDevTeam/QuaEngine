import type { BenchmarkDefinition } from '../types'
import type { NativeAuthoringSmokeContext } from './context'
import {
  formatNativeUiDocumentEdits,
  fullDocumentRange,
  getNativeUiAssetCodeActions,
  getNativeUiLanguageCompletions,
  getNativeUiLanguageHover,
  lintNativeUiDocument,
} from '@quajs/native-language-server'
import {
  analyzeNativeUiDocument,
  formatNativeUiDocument,
  resolveNativeQssDeclarations,
} from '@quajs/quaui/compiler'
import { byteLength } from '../measurement/runner'
import { createBenchmarkMenu } from './menu'
import { positionAtOffset } from './utils'

export function createNativeAuthoringDocumentParseBenchmarkDefinitions(
  context: NativeAuthoringSmokeContext,
): BenchmarkDefinition[] {
  const { fixtures } = context

  return [
    {
      bench: 'native.authoring.tsx.create_tree.smoke',
      defaultIterations: 32,
      documentBytes: byteLength(JSON.stringify(fixtures.sections)),
      run(iterations) {
        let panels = 0
        let children = 0
        for (let index = 0; index < iterations; index++) {
          const menu = createBenchmarkMenu(fixtures.sections)
          const items = menu.children[0].children
          panels += items.length
          children += items.reduce((count, item) => count + item.children.length, 0)
        }
        return { checksum: panels + children, diagnostics: 0, metrics: { panels, children } }
      },
    },
    {
      bench: 'native.authoring.qss.parse_validate.smoke',
      defaultIterations: 32,
      documentBytes: byteLength(fixtures.qss),
      run(iterations) {
        let checksum = 0
        let declarations = 0
        let diagnostics = 0
        let rules = 0
        for (let index = 0; index < iterations; index += 1) {
          const document = analyzeNativeUiDocument(fixtures.qss, {
            filePath: 'bench/menu.qss',
            lint: {
              strictComponents: true,
            },
          })
          if (document.kind === 'qss') {
            rules += document.rules.length
            declarations += document.rules.reduce((total, rule) => total + rule.declarations.length, 0)
            checksum += document.atRules.length + document.rules.length + declarations
          }
          diagnostics += document.diagnostics.length
        }
        return {
          checksum,
          diagnostics,
          metrics: {
            declarations,
            rules,
          },
        }
      },
    },
    {
      bench: 'native.authoring.qss.resolve_style.smoke',
      defaultIterations: 32,
      documentBytes: byteLength(fixtures.qss),
      run(iterations) {
        let checksum = 0
        let diagnostics = 0
        let resolvedDeclarations = 0
        let resolvedRules = 0
        let styleFields = 0
        let zIndexes = 0
        for (let index = 0; index < iterations; index += 1) {
          const document = analyzeNativeUiDocument(fixtures.qss, {
            filePath: 'bench/menu.qss',
            lint: {
              strictComponents: true,
            },
          })
          if (document.kind === 'qss') {
            for (const rule of document.rules) {
              const resolved = resolveNativeQssDeclarations(rule.declarations)
              const fieldCount = Object.keys(resolved.style).length
              resolvedRules += 1
              resolvedDeclarations += rule.declarations.length
              styleFields += fieldCount
              zIndexes += resolved.zIndex === undefined ? 0 : 1
              checksum += fieldCount + (resolved.zIndex ?? 0)
            }
          }
          diagnostics += document.diagnostics.length
        }
        return {
          checksum,
          diagnostics,
          metrics: {
            resolvedDeclarations,
            resolvedRules,
            styleFields,
            zIndexes,
          },
        }
      },
    },
  ]
}

export function createNativeAuthoringDocumentToolingBenchmarkDefinitions(
  context: NativeAuthoringSmokeContext,
): BenchmarkDefinition[] {
  const {
    fixtures,
    invalidAssetDiagnostics,
    invalidAssetSource,
    qssCompletionOffset,
    qssHoverOffset,
  } = context

  return [
    {
      bench: 'native.authoring.qss.format.smoke',
      defaultIterations: 24,
      documentBytes: byteLength(fixtures.qss),
      run(iterations) {
        let checksum = 0
        let declarations = 0
        let diagnostics = 0
        let formatIdempotentPasses = 0
        let formattedBytes = 0
        let resolvedRules = 0
        let styleFields = 0
        for (let index = 0; index < iterations; index += 1) {
          const formatted = formatNativeUiDocument(fixtures.qss, {
            filePath: 'bench/menu.qss',
            format: {
              indentSize: 2,
              insertFinalNewline: true,
            },
          })
          const formattedAgain = formatNativeUiDocument(formatted, {
            filePath: 'bench/menu.qss',
            format: {
              indentSize: 2,
              insertFinalNewline: true,
            },
          })
          const edits = formatNativeUiDocumentEdits(fixtures.qss, {
            filePath: 'bench/menu.qss',
          })
          const document = analyzeNativeUiDocument(formatted, {
            filePath: 'bench/menu.qss',
          })
          formattedBytes += byteLength(formatted)
          diagnostics += lintNativeUiDocument(formatted, {
            filePath: 'bench/menu.qss',
          }).diagnostics.length
          if (formattedAgain === formatted)
            formatIdempotentPasses += 1
          if (document.kind === 'qss') {
            declarations += document.rules.reduce((total, rule) => total + rule.declarations.length, 0)
            for (const rule of document.rules) {
              const resolved = resolveNativeQssDeclarations(rule.declarations)
              const fieldCount = Object.keys(resolved.style).length
              resolvedRules += 1
              styleFields += fieldCount
              checksum += fieldCount + (resolved.zIndex ?? 0)
            }
          }
          checksum += formatted.length + edits.length + (formattedAgain === formatted ? 1 : 0)
        }
        return {
          checksum,
          diagnostics,
          metrics: {
            declarations,
            formatIdempotentPasses,
            formattedBytes,
            resolvedRules,
            styleFields,
          },
        }
      },
    },
    {
      bench: 'native.authoring.completion_hover.smoke',
      defaultIterations: 128,
      documentBytes: byteLength(fixtures.qss),
      run(iterations) {
        let checksum = 0
        const diagnostics = 0
        let completionItems = 0
        let hoverHits = 0
        for (let index = 0; index < iterations; index += 1) {
          const completions = getNativeUiLanguageCompletions(fixtures.qss, positionAtOffset(fixtures.qss, qssCompletionOffset), { filePath: 'bench/menu.qss' })
          const hover = getNativeUiLanguageHover(fixtures.qss, positionAtOffset(fixtures.qss, qssHoverOffset), { filePath: 'bench/menu.qss' })
          completionItems += completions.length
          hoverHits += hover ? 1 : 0
          checksum += completionItems + hoverHits
        }
        return {
          checksum,
          diagnostics,
          metrics: {
            completionItems,
            hoverHits,
          },
        }
      },
    },
    {
      bench: 'native.authoring.asset_code_actions.smoke',
      defaultIterations: 64,
      documentBytes: byteLength(invalidAssetSource),
      run(iterations) {
        let checksum = 0
        let diagnostics = 0
        let assetDiagnostics = 0
        let codeActions = 0
        let fixAllActions = 0
        let fixAllEdits = 0
        let quickFixes = 0
        for (let index = 0; index < iterations; index += 1) {
          const actions = getNativeUiAssetCodeActions({
            diagnostics: invalidAssetDiagnostics,
            range: fullDocumentRange(invalidAssetSource),
            source: invalidAssetSource,
            uri: 'file:///bench/invalid-assets.qss',
          })
          const fixAll = actions.find(action => action.kind === 'source.fixAll.quaNativeAssets')
          diagnostics += invalidAssetDiagnostics.length - (fixAll?.diagnostics.length ?? 0)
          assetDiagnostics += invalidAssetDiagnostics.length
          codeActions += actions.length
          fixAllActions += fixAll ? 1 : 0
          fixAllEdits += fixAll?.edits.length ?? 0
          quickFixes += actions.filter(action => action.kind === 'quickfix').length
          checksum += actions.length
            + (fixAll?.edits.length ?? 0)
            + actions.reduce((total, action) => total + action.edits.length + action.diagnostics.length, 0)
        }
        return {
          checksum,
          diagnostics,
          metrics: {
            assetDiagnostics,
            codeActions,
            fixAllActions,
            fixAllEdits,
            quickFixes,
          },
        }
      },
    },
  ]
}
