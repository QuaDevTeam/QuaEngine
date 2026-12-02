import * as t from '@babel/types'
import { live2dDecoratorMappings } from './decorators'

export { live2dDecoratorMappings } from './decorators'

const SUPPORTED_FUNCTIONS = new Set([
  'showLive2DWithEngine',
  'updateLive2DWithEngine',
  'hideLive2DWithEngine',
  'removeLive2DWithEngine',
  'clearLive2DWithEngine',
  'bindCharacterLive2DWithEngine',
  'unbindCharacterLive2DWithEngine',
  'playLive2DMotionWithEngine',
  'setLive2DExpressionWithEngine',
  'setLive2DParamsWithEngine',
  'setLive2DLipSyncWithEngine',
])

export function createLive2DDecoratorCompiler() {
  return {
    module: '@quajs/plugin-live2d',
    runtimeHelperModules: {
      showLive2DWithEngine: '@quajs/plugin-live2d',
      updateLive2DWithEngine: '@quajs/plugin-live2d',
      hideLive2DWithEngine: '@quajs/plugin-live2d',
      removeLive2DWithEngine: '@quajs/plugin-live2d',
      clearLive2DWithEngine: '@quajs/plugin-live2d',
      bindCharacterLive2DWithEngine: '@quajs/plugin-live2d',
      unbindCharacterLive2DWithEngine: '@quajs/plugin-live2d',
      playLive2DMotionWithEngine: '@quajs/plugin-live2d',
      setLive2DExpressionWithEngine: '@quajs/plugin-live2d',
      setLive2DParamsWithEngine: '@quajs/plugin-live2d',
      setLive2DLipSyncWithEngine: '@quajs/plugin-live2d',
    },
    supports(_decoratorName: string, mapping: { function: string, module: string }) {
      return mapping.module === '@quajs/plugin-live2d' && SUPPORTED_FUNCTIONS.has(mapping.function)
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
        case 'showLive2DWithEngine': {
          const id = requireDecoratorArg(decorator.name, args[0], 'instance id')
          const modelOrOptions = requireDecoratorArg(decorator.name, args[1], 'model path or options')
          const callArgs = [engineArg, id, modelOrOptions, ...(args[2] ? [args[2]] : [])]
          return {
            call: t.callExpression(helper, callArgs),
            assetHints: extractModelAssetHints(modelOrOptions, args[2]),
            runtimeHelpers: [mapping.function],
          }
        }
        case 'updateLive2DWithEngine': {
          const id = requireDecoratorArg(decorator.name, args[0], 'instance id')
          const patch = requireDecoratorArg(decorator.name, args[1], 'patch options')
          return {
            call: t.callExpression(helper, [engineArg, id, patch]),
            runtimeHelpers: [mapping.function],
          }
        }
        case 'hideLive2DWithEngine':
        case 'removeLive2DWithEngine': {
          const id = requireDecoratorArg(decorator.name, args[0], 'instance id')
          return {
            call: t.callExpression(helper, [engineArg, id]),
            runtimeHelpers: [mapping.function],
          }
        }
        case 'clearLive2DWithEngine': {
          return {
            call: t.callExpression(helper, [engineArg]),
            runtimeHelpers: [mapping.function],
          }
        }
        case 'bindCharacterLive2DWithEngine': {
          if (args.length === 1) {
            const character = requireDialogueTarget(decorator.name, context, 'character')
            return {
              call: t.callExpression(helper, [engineArg, character, args[0]]),
              assetHints: extractModelAssetHints(args[0]),
              runtimeHelpers: [mapping.function],
            }
          }
          const character = requireDecoratorArg(decorator.name, args[0], 'character id')
          const modelOrOptions = requireDecoratorArg(decorator.name, args[1], 'model path or options')
          const callArgs = [engineArg, character, modelOrOptions, ...(args[2] ? [args[2]] : [])]
          return {
            call: t.callExpression(helper, callArgs),
            assetHints: extractModelAssetHints(modelOrOptions, args[2]),
            runtimeHelpers: [mapping.function],
          }
        }
        case 'unbindCharacterLive2DWithEngine': {
          const character = args[0] || requireDialogueTarget(decorator.name, context, 'character')
          return {
            call: t.callExpression(helper, [engineArg, character]),
            runtimeHelpers: [mapping.function],
          }
        }
        case 'playLive2DMotionWithEngine': {
          if (args.length === 1) {
            const target = requireDialogueTarget(decorator.name, context, 'target and motion group')
            return {
              call: t.callExpression(helper, [engineArg, target, args[0]]),
              runtimeHelpers: [mapping.function],
            }
          }
          const target = requireDecoratorArg(decorator.name, args[0], 'target id')
          const group = requireDecoratorArg(decorator.name, args[1], 'motion group')
          const callArgs = [engineArg, target, group, ...(args[2] ? [args[2]] : [])]
          return {
            call: t.callExpression(helper, callArgs),
            runtimeHelpers: [mapping.function],
          }
        }
        case 'setLive2DExpressionWithEngine': {
          if (args.length === 1) {
            const target = requireDialogueTarget(decorator.name, context, 'target and expression')
            return {
              call: t.callExpression(helper, [engineArg, target, args[0]]),
              runtimeHelpers: [mapping.function],
            }
          }
          const target = requireDecoratorArg(decorator.name, args[0], 'target id')
          const expression = args[1] || t.identifier('undefined')
          return {
            call: t.callExpression(helper, [engineArg, target, expression]),
            runtimeHelpers: [mapping.function],
          }
        }
        case 'setLive2DParamsWithEngine': {
          if (args.length === 1) {
            const target = requireDialogueTarget(decorator.name, context, 'target and parameter overrides')
            return {
              call: t.callExpression(helper, [engineArg, target, args[0]]),
              runtimeHelpers: [mapping.function],
            }
          }
          const target = requireDecoratorArg(decorator.name, args[0], 'target id')
          const params = requireDecoratorArg(decorator.name, args[1], 'parameter overrides')
          return {
            call: t.callExpression(helper, [engineArg, target, params]),
            runtimeHelpers: [mapping.function],
          }
        }
        case 'setLive2DLipSyncWithEngine': {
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
  compilers: [createLive2DDecoratorCompiler()],
} as const

export const decorators = live2dDecoratorMappings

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

function extractModelAssetHints(primary: t.Expression, secondary?: t.Expression): Array<{ type: string, name: string }> {
  if (t.isStringLiteral(primary) && primary.value) {
    const assetType = staticObjectStringProperty(secondary, 'assetType') ?? 'characters'
    return [{ type: assetType, name: primary.value }]
  }
  const model = staticObjectStringProperty(primary, 'model')
  if (!model) {
    return []
  }
  const assetType = staticObjectStringProperty(primary, 'assetType') ?? 'characters'
  return [{ type: assetType, name: model }]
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
