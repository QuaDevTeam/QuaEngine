# @quajs/plugin-inventory

QuaEngine 的编程式物品栏插件。它提供物品与分类定义、按档案持久化的物品数量、QuaScript 装饰器以及管线事件。

该插件刻意不包含渲染器 UI 和渲染器插件入口。后续如需物品栏界面，应基于投影单独构建渲染器或插件层。

## 安装

```ts
import { QuaEngine } from '@quajs/engine'
import { InventoryPlugin } from '@quajs/plugin-inventory'

const engine = new QuaEngine()
const inventory = new InventoryPlugin({
  profileId: 'default',
})

engine.use(inventory)
await engine.init()
```

如果安装了 `@quajs/plugin-settings`，物品栏插件会为 `defaultProfileId` 注册开发者设置作用域，但不会注册玩家 UI 设置。

## 状态模型

- 物品和分类定义保存在插件运行时状态中。
- 玩家持有的物品数量通过 `@quajs/plugin-inventory:profile:<profileId>` 保存在 `QuaStore` 的档案快照中。
- 档案物品栏独立于剧情存档、读档和回滚，与画廊及成就的档案语义保持一致。
- 如果已保存的档案无法读取，插件会报告错误并重试，在档案成功加载或调用 `resetProfile()` 之前不会写入。
- 卸载运行时资源包时，会移除归属或依赖该资源包的物品与分类定义，但会保留档案中的持有记录。资源包被禁用或休眠期间定义保持注册，升级时由新版本的定义替换。
- 数量按物品 id 保存，因此每个物品或分类 id 只有一个所有者。资源包注册的 id 若已属于宿主或其他资源包，会抛出错误，且该次调用不会注册任何内容。宿主可以重新定义任意 id。
- 缺失定义的条目会继续保留在档案数据中，并在投影里标记为 `available: false`。

活动视图中的插件投影刻意保持轻量。它只保留用于观察版本号和档案标识的必要元数据，不会在 `QuaViewProjection.plugins` 中保存物品定义、图标资源引用或档案记录。

## 注册定义

```ts
import {
  defineInventoryCategory,
  defineInventoryItem,
} from '@quajs/plugin-inventory'

await inventory.registerCategory(defineInventoryCategory({
  id: 'keys',
  title: 'Keys',
  order: 10,
}))

await inventory.registerItem(defineInventoryItem({
  id: 'old-key',
  title: 'Old Key',
  summary: 'A small brass key.',
  categoryId: 'keys',
  icon: { type: 'images', name: 'ui/items/old-key.png' },
  maxQuantity: 1,
  consumable: false,
}))
```

在运行时资源包激活期间注册定义时，会自动继承该资源包的来源信息；也可以显式传入 `contentPackageId` 和 `requiredRuntimePackages`。

## 修改档案物品

```ts
await inventory.grantItem('old-key')
await inventory.grantItem('coin', 3, { source: 'quest:opening' })
await inventory.consumeItem('coin', 1)
await inventory.setItemQuantity('potion', 2)

const hasKey = inventory.hasItem('old-key')
const coins = inventory.getItemQuantity('coin')
```

变更规则：

- 数量必须是非负安全整数；
- 发放、消耗和设置数量都要求目标物品已完成定义注册；
- 超过 `maxQuantity` 上限时抛出异常；
- 消耗数量大于当前持有量时抛出异常；
- `inventory.clearItem()` 和 `inventory.resetProfile()` 允许清理对应定义已不存在的记录。

## 读取投影

```ts
const profile = inventory.getProfile()
const projection = inventory.getProjection()
```

`InventoryProjection` 包含分类投影、已注册定义、可用物品记录以及缺失定义的物品记录，由运行时定义与当前选中的档案快照共同计算得出。

## QuaScript 装饰器

该包通过 `@quajs/plugin-inventory/script-compiler` 导出包内装饰器元数据和编译器 lowering 实现。

```qs
@GrantInventoryItem('old-key')
Narrator: You found an old key.

@ConsumeInventoryItem('old-key')
Narrator: The lock turns.

@SetInventoryItemQuantity('coin', 0)
Narrator: Your purse is empty.
```

装饰器映射：

| 装饰器                                                  | 运行时辅助函数                       |
| ------------------------------------------------------- | ------------------------------------ |
| `@GrantInventoryItem(itemId, options?)`                 | `grantInventoryItemWithEngine`       |
| `@ConsumeInventoryItem(itemId, options?)`               | `consumeInventoryItemWithEngine`     |
| `@SetInventoryItemQuantity(itemId, quantity, options?)` | `setInventoryItemQuantityWithEngine` |

## 管线事件

物品栏插件仅发出逻辑侧管线事件：

- `inventory/item_changed`
- `inventory/profile_reset`

订阅事件时请使用契约辅助函数：

```ts
import {
  InventoryLogicEvents,
  onInventoryLogic,
} from '@quajs/plugin-inventory/contracts'

const dispose = onInventoryLogic(
  engine.getPipeline(),
  InventoryLogicEvents.ITEM_CHANGED,
  async (payload) => {
    console.log(payload.itemId, payload.previousQuantity, payload.quantity)
  },
)
```

该包不包含渲染层到逻辑层的物品栏事件。
