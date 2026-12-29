# QuaEngine 插件系统

QuaEngine 采用包内自包含的功能插件与元数据驱动的自动发现机制。具体功能逻辑由对应的插件包自行维护，引擎只负责提供生命周期管理、状态访问、API 注册以及运行时资源包钩子。

## 分层结构

| 层级             | 归属                                                     | 职责                                                         |
| ---------------- | -------------------------------------------------------- | ------------------------------------------------------------ |
| 引擎插件         | `@quajs/engine` 契约与 `packages/plugins/*` 实现         | 权威功能状态、API、装饰器及运行时资源包清理                  |
| 插件发现         | `@quajs/plugin-discovery`                                | 读取 `package.json#quajs`、`qua.plugins.json` 与自定义注册表 |
| QuaScript 编译器 | `@quajs/script-compiler`                                 | 解析装饰器元数据并调用插件包本地的编译降级（lowering）逻辑   |
| 渲染器插件       | `@quajs/render-core`、`@quajs/renderer-web` 及框架适配器 | 无状态投影层与渲染器本地资源管理                             |
| 管线插件         | `@quajs/pipeline`                                        | 事件传输与拦截，不充当第二套渲染器总线                       |

## 包元数据

只有显式声明了 `quajs` 元数据的包才会被插件发现机制识别。包名只是命名约定，不是发现机制的判定依据。

```json
{
  "name": "@quajs/plugin-inventory",
  "quajs": {
    "type": "plugin",
    "category": "data",
    "description": "Persistent profile inventory item catalog and quantities",
    "decorators": {
      "GrantInventoryItem": {
        "function": "grantInventoryItemWithEngine",
        "module": "@quajs/plugin-inventory"
      }
    },
    "language": {
      "decorators": {
        "GrantInventoryItem": {
          "description": "Grant an inventory item quantity to the active profile",
          "args": [
            { "name": "itemId", "detail": "Inventory item id" },
            { "name": "options", "detail": "Optional quantity, profileId, source, or metadata" }
          ]
        }
      }
    }
  }
}
```

支持渲染扩展的包还可以声明渲染器入口：

```json
{
  "quajs": {
    "renderer": {
      "web": "@quajs/renderer-web/plugins/gallery",
      "vue": "@quajs/renderer-vue/plugins/gallery"
    }
  }
}
```

React 和 Svelte 渲染器包针对 Web 功能插件集暴露了对应的框架子入口，通用的 DOM 行为仍应放在 `@quajs/renderer-web` 中。对于非 Web 的场景目标，`@quajs/renderer-scene` 及各目标封装包（`@quajs/renderer-cocos`、`@quajs/renderer-godot`、`@quajs/renderer-unity`）同样暴露对应的场景渲染器插件子入口。

## 引擎插件实现

```ts
import { BaseEnginePlugin } from '@quajs/engine'

export class MyFeaturePlugin extends BaseEnginePlugin {
  readonly name = '@quajs/plugin-my-feature'

  myFeature(payload) {
    return myFeatureWithEngine(this.getEngine(), payload)
  }

  protected override async setup(ctx) {
    // 初始化由引擎持有的功能状态。
  }

  override async onRuntimePackageDeactivate(ctx) {
    // 停止该包驱动的内容，之后它可能再次激活。
  }

  override async onRuntimePackageUnload(ctx) {
    const packageId = ctx.runtimePackage?.package.id
    if (packageId) {
      // 移除归属于该资源包或依赖该资源包的定义与投影。
    }
  }

  registerAPIs() {
    return {
      pluginName: this.name,
      apis: [
        { name: 'myFeature', fn: this.myFeature.bind(this), module: this.name },
      ],
      decorators: {
        MyFeature: {
          function: 'myFeatureWithEngine',
          module: this.name,
        },
      },
    }
  }
}
```

实现规则：

- 通过引擎/Store API 存储权威状态。
- 面向开发者的 JS API 应注册为已初始化插件的实例方法。QuaScript 装饰器仍可编译降级为从所属包导入的显式 `*WithEngine` 运行时辅助函数。
- 属于玩家档案级别的数据（如画廊、成就、设置、物品栏），应与剧情存读档隔离。
- 来自运行时资源包的定义与投影必须携带来源信息（provenance），并在资源包卸载时清理干净。
- 装饰器定义与编译降级逻辑应放在对应功能包内，通常位于 `./script-compiler` 子入口下。
- 渲染器可以投影功能状态，但不得直接修改权威游戏状态。
- 可以在 `setup` 中 `await ctx.pipeline.emit()`，它只会等待当前插件之前安装的插件完成初始化。

## 自定义插件注册表

项目可以在 `qua.plugins.json` 中为非包形式的自定义插件声明元数据：

```json
{
  "version": "1.0",
  "plugins": [
    {
      "name": "custom-plugin",
      "entry": "./plugins/custom-plugin.js",
      "enabled": true,
      "decorators": {
        "CustomDecorator": {
          "function": "customFunction",
          "module": "custom-plugin"
        }
      }
    }
  ]
}
```

该文件仅用于声明发现期元数据。运行时的插件实例仍需显式安装到引擎中，或由运行时资源包的生命周期负责挂载。

## QuaScript 集成

插件发现机制仅提供装饰器元数据。插件不能扩展 QuaScript 语法，也不能向核心编译器注入自定义编译模块。

```ts
import { createPluginAwareTransformerAsync } from '@quajs/script-compiler'

const transformer = await createPluginAwareTransformerAsync(
  {},
  { projectRoot: process.cwd() },
)

const compiled = transformer.transformSource(source)
```

CLI、Vite、语言服务器与 VS Code 扩展共用同一套装饰器解析优先级：

1. 内置装饰器
2. 显式配置映射
3. 当前文件中的值导入
4. 自动收集的包元数据

## 运行时资源包

运行时资源包可通过 `RuntimeContentManager` 激活引擎插件、剧情图增量（deltas）、渲染器插件清单、脚本模块、场景模块以及 Store 迁移逻辑。

持有资源包级定义或投影的功能插件应实现以下运行时生命周期钩子：

- `onRuntimePackageActivate`
- `onRuntimePackageDeactivate`：资源包停止运行，原因见 `ctx.runtimePackage.reason`（`disable`、`dormant`、`upgrade`、`unload`、`activation-failed`）。应释放它驱动的音频、动画、回调等内容，并保留玩家记录。
- `onRuntimePackageUnload`：资源包离开游戏，在 `onRuntimePackageDeactivate` 之后调用。
- `onRuntimePackageMigrate`
- `onRuntimePackageDisable`
- `onRuntimePackageEnable`
- `onRuntimePackageFault`

`EnginePlugin` / `BaseEnginePlugin` 还支持执行、存读档与导航生命周期钩子：

- 执行与跳转：`onStep`、`onStepStart`、`onStepComplete`、`onBeforeCheckpoint`、`onAfterCheckpoint`、`onBeforeJump`、`onAfterJump`、`destroy`
- 回退与存读档自定义：`onResolveRollback`、`onBeforeRollback`、`onAfterRollback`、`onBeforeSave`、`onAfterSave`、`onBeforeLoad`、`onAfterLoad`（其中 `onResolveRollback`、`onBeforeSave`、`onBeforeLoad` 可返回阻断、重定向或自定义处理结果，与 `Scene` 实例钩子及 `engine.registerLifecycleHooks` 协同工作）

资源包的步骤调用插件辅助函数时，`ctx.engine` 是包作用域引擎，且每一步都可能是新的对象。它会应用该资源包的限制，并在资源包停止时结束其定时器和监听器。因此插件需要遵守两条规则：

- 以 `engine.getStore()` 作为引擎级状态的键，绝不能使用引擎对象。
- 辅助函数应在第一个 `await` 之前读取当前引擎。

卸载时必须只移除归属于该资源包或依赖该资源包的状态。长期保留的档案记录（例如画廊解锁状态或物品栏数量）应当保留；若其对应的当前定义已被移除，只需在派生视图投影中变为不可用即可。

## 当前工作区插件

- `@quajs/plugin-achievement`
- `@quajs/plugin-animation`
- `@quajs/plugin-asset-loading`
- `@quajs/plugin-audio`
- `@quajs/plugin-background`
- `@quajs/plugin-backlog`
- `@quajs/plugin-embedded`
- `@quajs/plugin-fonts`
- `@quajs/plugin-gallery`
- `@quajs/plugin-inventory`
- `@quajs/plugin-live2d`
- `@quajs/plugin-settings`
- `@quajs/plugin-spine`
- `@quajs/plugin-sprite`
- `@quajs/plugin-story-graph`
- `@quajs/plugin-ui-surface`

引擎核心依然只包含通用基础设施，例如 `BaseEnginePlugin`、`PluginFramework`、API 注册机制、`UiOverlayPlugin` 和 `ScreenshotModePlugin`。产品级 UI 行为应保留在各自的功能包或渲染器插件子入口中。
