---
title: "自定义存档、读档与回退"
description: "在常规视觉小说项目与动态 Runtime QPK 中自定义作用域持久化、场景与插件级 Save / Load / Rollback 行为。"
order: 4
---

## 为什么需要自定义生命周期

标准的线性对白和选项可以由引擎自动快照和回退，但实际项目经常包含难以直接按默认规则处理的自定义玩法，例如：

- 不可逆的小游戏结算、抽卡或实时战斗阶段（需要禁止回退或重定向到进入前的锚点）；
- 跨周目保留的统计、图鉴或好感缓存（在回退或读档时应保留或合并，而非被旧快照覆写）；
- 需要校验存档兼容性、补齐派生状态或重建外部子系统连接的自定义场景。

QuaEngine 在**常规开发**与**动态 Runtime QPK** 中提供同一套一等生命周期钩子，覆盖四个层次：**作用域（Scope）策略**、**场景（Scene）钩子**、**插件（EnginePlugin）钩子**与**引擎级全局钩子**。

## 1. 作用域级声明式策略（`defineScope`）

通过 `engine.defineScope` 声明游戏系统数据时，可以在 `lifecycle` 中直接配置 `onSave`、`onLoad` 与 `onRollback` 策略，无需手写底层快照代码：

```ts
engine.defineScope('combat:session', {
  initialState: { turn: 0, hp: 100, bestScore: 0 },
  version: 1,
  externalAccess: 'read-only',
  lifecycle: {
    // 'include' | 'exclude' | (current, ctx) => JsonSerializableRecord | undefined
    onSave: (current) => ({ ...current }),
    // 'restore' | 'preserve' | 'merge' | (current, saved, ctx) => T
    onLoad: (current, saved) => ({
      ...saved,
      bestScore: Math.max(current.bestScore, saved.bestScore),
    }),
    // 'restore' | 'preserve' | 'reset' | (prev, target, ctx) => T
    onRollback: (prev, target) => ({
      ...target,
      bestScore: Math.max(prev.bestScore, target.bestScore),
    }),
  },
})
```

- `onSave: 'exclude'` 可跳过临时缓存作用域，避免写入存档。
- `onRollback: 'preserve'` 常用于保留已解锁提示或跨回退计数；`'reset'` 会回到 `initialState`。
- `onLoad: 'merge'` 会将存档字段浅合并进当前作用域。

## 2. 场景级钩子（`Scene`）

自定义 `Scene` 子类可以声明 `rollbackPolicy`（`'allow'`、`'block'` 或 `'custom'`）并实现以下可选方法：

```ts
import { Scene } from '@quajs/engine'

export class MiniGameScene extends Scene {
  readonly name = 'harbor-dice'
  readonly rollbackPolicy = 'custom'

  async init() {}
  async run() {}

  async onRollback(ctx) {
    // 禁止在摇骰子阶段直接回退，重定向到开局剧情节点
    if (ctx.direction === 'rollback') {
      return { mode: 'redirect', target: { point: { sceneId: 'harbor', nodeId: 'before-dice' } } }
    }
    return 'default'
  }

  async onBeforeSave(ctx) {
    return {
      mode: 'custom',
      metadataPatch: { subtitle: '港口骰子小游戏' },
      extraData: { diceRound: 3 },
    }
  }

  async onAfterSave(ctx) {
    // 存档完成后的通知或清理
  }

  async onBeforeLoad(ctx) {
    // 可返回 'default'、{ mode: 'block', reason } 或 { mode: 'custom', handler }
    return 'default'
  }

  async onRestore(ctx) {
    // 读档状态恢复后重建当前场景的派生状态
  }
}
```

### 返回值约定

| 钩子 | 可选返回值 | 说明 |
| --- | --- | --- |
| `onRollback` / `onResolveRollback` | `'default'` \| `{ mode: 'block', reason? }` \| `{ mode: 'redirect', target }` \| `{ mode: 'custom', handler }` | 放行默认回退、阻断、改道至指定目标，或在自定义 `handler(ctx)` 中按需调用 `ctx.runDefault(...)` |
| `onBeforeSave` | `'allow'` \| `{ mode: 'block', reason? }` \| `{ mode: 'custom', metadataPatch?, extraData? }` | 允许保存、阻断保存（如不可存档区间），或向存档槽注入附加元数据与扩展数据 |
| `onBeforeLoad` | `'default'` \| `{ mode: 'block', reason? }` \| `{ mode: 'custom', handler }` | 放行默认读档、阻断，或在自定义 `handler(ctx)` 中自行编排并按需调用 `ctx.runDefault()` |

## 3. 插件级与引擎级钩子

当逻辑跨越多个场景（例如全局战斗系统、经济系统或成就规则）时，可以在插件或引擎实例上挂载同类钩子：

- **引擎插件（`EnginePlugin` / `BaseEnginePlugin`）**：实现 `onResolveRollback`、`onBeforeRollback`、`onAfterRollback`、`onBeforeSave`、`onAfterSave`、`onBeforeLoad`、`onAfterLoad`。
- **引擎全局注册**：在 `new QuaEngine({ lifecycle: { ... } })` 中配置，或在运行期调用 `const dispose = engine.registerLifecycleHooks({ ... })` 动态挂载并获取注销函数。

```ts
const dispose = engine.registerLifecycleHooks({
  async onBeforeSave(ctx) {
    if (engine.getScopeValue<boolean>('battle', 'inCutscene')) {
      return { mode: 'block', reason: '演出结算中暂不允许存档' }
    }
    return 'allow'
  },
  async onResolveRollback(ctx) {
    if (ctx.currentSceneName === 'ironman-trial') {
      return { mode: 'block', reason: '铁人模式已禁用回退' }
    }
    return 'default'
  },
})
```

### 执行顺序与冲突规则

- **回退解析**：先检查当前场景 `rollbackPolicy` 与 `Scene.onRollback`，再依次执行引擎级 `lifecycle.onResolveRollback` 与已注册插件的 `onResolveRollback`。第一个返回 `block`、`redirect` 或 `custom` 的处理方生效；自定义 `handler` 内部始终可以通过 `ctx.runDefault()` 组合引擎默认回退逻辑。
- **存档与读档**：`onBeforeSave` / `onBeforeLoad` 同样按当前场景 → 引擎级钩子 → 插件顺序执行；任意一方返回 `block` 即中止本次存读档，多个 `custom` 保存钩子的 `metadataPatch` 与 `extraData` 会合并写入槽位。
- **动态包隔离**：来自 Runtime QPK 的场景或插件若在存读档/回退钩子中抛出异常，会被 Fault Boundary 捕获并隔离该包，不会阻断宿主游戏的存读档流程。

## 4. 确定性随机与托管计时器

在自定义逻辑或动态包中，避免直接调用 `Math.random()` 或全局 `setTimeout`：

- 使用 `engine.createScopedRandom(scopeId, seed?)`：随机流种子保存在 `state.engine.runtime.randomStreams`，随存档与回退自动同步，保证读档和回退后的随机序列可重现。
- 使用 `engine.timers.setTimeout` / `engine.timers.setInterval`：计时器归属引擎与包上下文，测试时可通过 `engine.timers.advance(ms)` 精确推进，包被禁用、隔离或卸载时自动清理。
