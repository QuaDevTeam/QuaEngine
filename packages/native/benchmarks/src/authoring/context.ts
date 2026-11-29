import {
  buildNativeUiProjectIndex,
  lintNativeUiDocument,
} from '@quajs/native-language-server'
import { analyzeQssSource } from '@quajs/quaui/compiler'
import { byteLength } from '../measurement/runner'
import { createNativeAuthoringBenchmarkFixtures } from './fixtures'
import { createBenchmarkMenu } from './menu'
import { createInvalidAssetSourceFixture } from './utils'

export function createNativeAuthoringSmokeContext() {
  const fixtures = createNativeAuthoringBenchmarkFixtures()
  const qssCompletionOffset = fixtures.qss.indexOf('background-color')
  const qssHoverOffset = fixtures.qss.indexOf('border-radius')
  const invalidAssetSource = createInvalidAssetSourceFixture()
  const invalidAssetDiagnostics = lintNativeUiDocument(invalidAssetSource, {
    filePath: 'bench/invalid-assets.qss',
  }).diagnostics
  const projectIndexOptions = {
    language: {
      lint: {
        strictComponents: true,
      },
    },
  } as const
  const projectDocumentBytes = fixtures.projectFiles.reduce((total, file) => total + byteLength(file.source), 0)
  const initialProjectIndex = buildNativeUiProjectIndex(fixtures.projectFiles, projectIndexOptions)
  const menu = createBenchmarkMenu(fixtures.sections)
  const projectionQssDocument = analyzeQssSource(fixtures.qss, { filePath: 'bench/menu.qss', lint: projectIndexOptions.language.lint })

  return {
    fixtures,
    initialProjectIndex,
    invalidAssetDiagnostics,
    invalidAssetSource,
    projectDocumentBytes,
    projectIndexOptions,
    projectionQssDocument,
    menu,
    qssCompletionOffset,
    qssHoverOffset,
  }
}

export type NativeAuthoringSmokeContext = ReturnType<typeof createNativeAuthoringSmokeContext>
