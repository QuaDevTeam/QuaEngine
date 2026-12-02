import * as t from '@babel/types'
import { inferSpineAtlasPath } from './contracts'
import { spineDecoratorMappings } from './decorators'

export { spineDecoratorMappings } from './decorators'

const SUPPORTED_FUNCTIONS = new Set([
  'showSpineWithEngine',
  'updateSpineWithEngine',
  'hideSpineWithEngine',
  'removeSpineWithEngine',
  'clearSpineWithEngine',
  'bindCharacterSpineWithEngine',
  'unbindCharacterSpineWithEngine',
  'playSpineAnimationWithEngine',
  'clearSpineTrackWithEngine',
  'setSpineSkinWithEngine',
  'setSpineLipSyncWithEngine',
])

export function createSpineDecoratorCompiler() {
  return {
    module: '@quajs/plugin-spine',
    runtimeHelperModules: {
      showSpineWithEngine: '@quajs/plugin-spine',
      updateSpineWithEngine: '@quajs/plugin-spine',
      hideSpineWithEngine: '@quajs/plugin-spine',
      removeSpineWithEngine: '@quajs/plugin-spine',
      clearSpineWithEngine: '@quajs/plugin-spine',
      bindCharacterSpineWithEngine: '@quajs/plugin-spine',
      unbindCharacterSpineWithEngine: '@quajs/plugin-spine',
      playSpineAnimationWithEngine: '@quajs/plugin-spine',
      clearSpineTrackWithEngine: '@quajs/plugin-spine',
      setSpineSkinWithEngine: '@quajs/plugin-spine',
      setSpineLipSyncWithEngine: '@quajs/plugin-spine',
    },
    supports(_decoratorName: string, mapping: { function: string, module: string }) {
      return mapping.module === '@quajs/plugin-spine' && SUPPORTED_FUNCTIONS.has(mapping.function)
    },
    compile({ decorator, context, mapping }: {
      decorator: { name: string, args: unknown[] }
      context: { characterName?: string, characterRef?: t.Expression, stepType: 'dialogue' | 'action' }
      mapping: { function: string }
    }) {
      const args = decorator.args.map(arg => toExpression(arg))
      const engineArg = t.memberExpression(t.identifier('ctx'), t.identifier('engine'))
      const helper = t.identifier(mapping.function)

      switch (mapping.function) {
        case 'showSpineWithEngine': {
          const id = requireDecoratorArg(decorator.name, args[0], 'instance id')
          const skeletonOrOptions = requireDecoratorArg(decorator.name, args[1], 'skeleton path or options')
          const callArgs = [engineArg, id, skeletonOrOptions, ...(args[2] ? [args[2]] : [])]
          return {
            call: t.callExpression(helper, callArgs),
            assetHints: extractSkeletonAssetHints(skeletonOrOptions, args[2]),
            runtimeHelpers: [mapping.function],
          }
        }
        case 'updateSpineWithEngine': {
          const id = requireDecoratorArg(decorator.name, args[0], 'instance id')
          const patch = requireDecoratorArg(decorator.name, args[1], 'patch options')
          return {
            call: t.callExpression(helper, [engineArg, id, patch]),
            runtimeHelpers: [mapping.function],
          }
        }
        case 'hideSpineWithEngine':
        case 'removeSpineWithEngine': {
          const id = requireDecoratorArg(decorator.name, args[0], 'instance id')
          return {
            call: t.callExpression(helper, [engineArg, id]),
            runtimeHelpers: [mapping.function],
          }
        }
        case 'clearSpineWithEngine': {
          return {
            call: t.callExpression(helper, [engineArg]),
            runtimeHelpers: [mapping.function],
          }
        }
        case 'bindCharacterSpineWithEngine': {
          if (args.length === 1) {
            const character = requireDialogueTarget(decorator.name, context, 'character')
            return {
              call: t.callExpression(helper, [engineArg, character, args[0]]),
              assetHints: extractSkeletonAssetHints(args[0]),
              runtimeHelpers: [mapping.function],
            }
          }
          const character = requireDecoratorArg(decorator.name, args[0], 'character id')
          const skeletonOrOptions = requireDecoratorArg(decorator.name, args[1], 'skeleton path or options')
          const callArgs = [engineArg, character, skeletonOrOptions, ...(args[2] ? [args[2]] : [])]
          return {
            call: t.callExpression(helper, callArgs),
            assetHints: extractSkeletonAssetHints(skeletonOrOptions, args[2]),
            runtimeHelpers: [mapping.function],
          }
        }
        case 'unbindCharacterSpineWithEngine': {
          const character = args[0] || requireDialogueTarget(decorator.name, context, 'character')
          return {
            call: t.callExpression(helper, [engineArg, character]),
            runtimeHelpers: [mapping.function],
          }
        }
        case 'playSpineAnimationWithEngine': {
          if (args.length === 1) {
            const target = requireDialogueTarget(decorator.name, context, 'target and animation name')
            return {
              call: t.callExpression(helper, [engineArg, target, args[0]]),
              runtimeHelpers: [mapping.function],
            }
          }
          const target = requireDecoratorArg(decorator.name, args[0], 'target id')
          const animation = requireDecoratorArg(decorator.name, args[1], 'animation name')
          const callArgs = [engineArg, target, animation, ...(args[2] ? [args[2]] : [])]
          return {
            call: t.callExpression(helper, callArgs),
            runtimeHelpers: [mapping.function],
          }
        }
        case 'clearSpineTrackWithEngine': {
          if (args.length === 0) {
            const target = requireDialogueTarget(decorator.name, context, 'target')
            return {
              call: t.callExpression(helper, [engineArg, target]),
              runtimeHelpers: [mapping.function],
            }
          }
          if (args.length === 1 && t.isNumericLiteral(args[0])) {
            const target = requireDialogueTarget(decorator.name, context, 'target')
            return {
              call: t.callExpression(helper, [engineArg, target, args[0]]),
              runtimeHelpers: [mapping.function],
            }
          }
          const target = args[0]!
          const callArgs = [engineArg, target, ...(args[1] ? [args[1]] : []), ...(args[2] ? [args[2]] : [])]
          return {
            call: t.callExpression(helper, callArgs),
            runtimeHelpers: [mapping.function],
          }
        }
        case 'setSpineSkinWithEngine': {
          if (args.length === 1) {
            const target = requireDialogueTarget(decorator.name, context, 'target and skin name')
            return {
              call: t.callExpression(helper, [engineArg, target, args[0]]),
              runtimeHelpers: [mapping.function],
            }
          }
          const target = requireDecoratorArg(decorator.name, args[0], 'target id')
          const skinOrSkins = args[1] || t.identifier('undefined')
          return {
            call: t.callExpression(helper, [engineArg, target, skinOrSkins]),
            runtimeHelpers: [mapping.function],
          }
        }
        case 'setSpineLipSyncWithEngine': {
          if (args.length === 1) {
            const target = requireDialogueTarget(decorator.name, context, 'target and lip-sync config')
            return {
              call: t.callExpression(helper, [engineArg, target, args[0]]),
              runtimeHelpers: [mapping.function],
            }
          }
          const target = requireDecoratorArg(decorator.name, args[0], 'target id')
          const config = requireDecoratorArg(decorator.name, args[1], 'lip-sync config')
          return {
            call: t.callExpression(helper, [engineArg, target, config]),
            runtimeHelpers: [mapping.function],
          }
        }
        default:
          return null
      }
    },
  }
}

export const scriptCompiler = {
  compilers: [createSpineDecoratorCompiler()],
} as const

export const decorators = spineDecoratorMappings

function requireDecoratorArg(name: string, value: t.Expression | undefined, detail: string): t.Expression {
  if (!value) {
    throw new Error(`@${name} requires ${detail}.`)
  }
  return value
}

function requireDialogueTarget(
  name: string,
  context: { characterName?: string, characterRef?: t.Expression, stepType: 'dialogue' | 'action' },
  detail: string,
): t.Expression {
  if (context.stepType === 'dialogue') {
    if (context.characterRef) {
      return context.characterRef
    }
    if (context.characterName) {
      return t.stringLiteral(context.characterName)
    }
  }
  throw new Error(`@${name} requires ${detail} outside dialogue lines.`)
}

function extractSkeletonAssetHints(primary: t.Expression, secondary?: t.Expression): Array<{ type: string, name: string }> {
  const skeleton = t.isStringLiteral(primary) && primary.value
    ? primary.value
    : staticObjectStringProperty(primary, 'skeleton')
  if (!skeleton) {
    return []
  }
  const assetType = staticObjectStringProperty(t.isStringLiteral(primary) ? secondary : primary, 'assetType') ?? 'characters'
  const explicitAtlas = staticObjectStringProperty(t.isStringLiteral(primary) ? secondary : primary, 'atlas')
  const atlas = explicitAtlas || inferSpineAtlasPath(skeleton)
  return [
    { type: assetType, name: skeleton },
    { type: assetType, name: atlas },
  ]
}

function staticObjectStringProperty(expr: t.Expression | undefined, key: string): string | undefined {
  if (!expr || !t.isObjectExpression(expr)) {
    return undefined
  }
  for (const prop of expr.properties) {
    if (!t.isObjectProperty(prop) || prop.computed) {
      continue
    }
    const propName = t.isIdentifier(prop.key) ? prop.key.name : t.isStringLiteral(prop.key) ? prop.key.value : undefined
    if (propName === key && t.isStringLiteral(prop.value) && prop.value.value) {
      return prop.value.value
    }
  }
  return undefined
}

function toExpression(value: unknown): t.Expression {
  if (typeof value === 'object' && value !== null && t.isExpression(value as t.Node)) {
    return value as t.Expression
  }
  if (typeof value === 'string') {
    return t.stringLiteral(value)
  }
  if (typeof value === 'number') {
    return t.numericLiteral(value)
  }
  if (typeof value === 'boolean') {
    return t.booleanLiteral(value)
  }
  if (value === null) {
    return t.nullLiteral()
  }
  if (value === undefined) {
    return t.identifier('undefined')
  }
  if (Array.isArray(value)) {
    return t.arrayExpression(value.map(item => toExpression(item)))
  }
  if (typeof value === 'object') {
    return t.objectExpression(
      Object.entries(value as Record<string, unknown>).map(([key, item]) =>
        t.objectProperty(t.isValidIdentifier(key) ? t.identifier(key) : t.stringLiteral(key), toExpression(item)),
      ),
    )
  }
  return t.objectExpression([])
}
