# @quajs/plugin-ui-surface

QuaEngine 的逻辑层 QuaUI TSX 界面插件。它在逻辑层将 TSX 与 QSS 编译为不可变的节点树并写入 `view.ui.overlays[overlayId].surface.root`，让 Web、Native（wgpu）、Cocos、Godot 与 Unity 五类渲染器以同一套管线事件驱动绘制，不在渲染器侧引入额外状态。

## 安装与注册

```ts
import { QuaEngine, UiOverlayPlugin } from '@quajs/engine'
import { UiSurfacePlugin } from '@quajs/plugin-ui-surface'

const engine = new QuaEngine()
const uiSurfaces = new UiSurfacePlugin()

// 打开模态覆盖层界面（默认 `hostMode: 'overlay'`）时需一并注册 UiOverlayPlugin，
// 由引擎自动创建返回检查点并切入 `@quajs/engine/ui-overlay-host` 承载界面。
engine.use(new UiOverlayPlugin()).use(uiSurfaces)
await engine.init()
```

在 Web 上，界面由 `@quajs/renderer-web/qui` 的 `createQuiWebOverlayHost` 绘制。不设键过滤时会显示全部界面；如果设置了 `surfaceKeys`，还需传入 `surfaceKeyPrefixes: ['surface/']` 才会显示游戏自己注册的界面。运行时包的界面（`runtime/...`）不受此影响，除非 `allowRuntimeSurfaces` 为 `false`。

Quack 为 Cocos、Godot 与 Unity 生成的工程会自动绘制这些界面。如果自行创建渲染器，请加入对应的 QUI 插件（如 `createQuiCocosRendererPlugin`）并传入 `surfaceKeyPrefixes: ['surface/']`，同时向视觉小说预设传入 `ui: { handledSurfaceKeyPrefixes: ['surface/', 'runtime/'] }`，避免内置 UI 重复绘制。

插件 ID 为 `ui-surface`（常量 `UI_SURFACE_PLUGIN_ID`）。运行时可从 `engine.getPluginById<UiSurfacePlugin>(UI_SURFACE_PLUGIN_ID)` 获取实例。对于不需要创建返回检查点、直接叠在当前运行场景上方的常驻 HUD、轻提示或浮动面板，请设置 `hostMode: 'none'`（或 `modal: false` / `slot: 'hud'`）。

## 定义与打开界面

使用 `defineUiSurface` 声明常规或运行期界面。交互回调（`onClick`、`onChange`、`onFocus`、`onKeyDown` 等）通过 QuaUI 的 `createQuiActions` 自动绑定为语义化 `ui/intent` 事件，由插件在逻辑层派发回组件回调：

```tsx
import { defineUiSurface, UiSlot } from '@quajs/plugin-ui-surface'
import { Button, Column, Text } from '@quajs/quaui'

const statusPanel = defineUiSurface({
  id: 'status-panel',
  slot: 'panel',
  modal: true,
  watchScopes: ['player:stats'],
  qss: `
    .panel { padding: 24px; gap: 12px; background-color: #1c1f26; border-radius: 12px; }
    .title { font-size: 28px; color: #f5f2eb; }
  `,
  render(ctx) {
    const hp = ctx.getScopeValue<number>('player:stats', 'hp') ?? 100
    return (
      <Column id="status-root" class="panel">
        <Text class="title">{`HP: ${hp}`}</Text>
        <UiSlot id="status:badges" fallback={<Text>暂无状态效果</Text>} />
        <Button onClick={() => ctx.close()}>关闭</Button>
      </Column>
    )
  },
})

uiSurfaces.registerSurface(statusPanel)
await uiSurfaces.openSurface('status-panel')
```

### 响应式作用域订阅

- 界面可以通过 `watchScopes` 显式声明依赖的作用域，或在 `render(ctx)` 内调用 `ctx.getScope(scopeId)` / `ctx.getScopeValue(scopeId, path)` 自动建立依赖追踪。
- 当依赖的 `state.engine.scopes` 变化，或语言包切换、槽位贡献增减、逻辑舞台尺寸改变（`setLayoutProjection`）、读档/回退完成时，插件自动重新编译投影并原子替换回调绑定表（渲染报错不会破坏上一次有效绑定）。

### 文本中的混排样式与链接

`Span` 为 `Text` 的一部分设置样式。加上 `onClick` 后它就成为链接，可用指针、Tab 键和手柄操作。变量可以直接写在文本里：

```tsx
<Text>
  已将
  {' '}
  <Span class="strong">
    {count}
    {' '}
    个文件
  </Span>
  {' '}
  保存到
  {' '}
  <Span onClick={openFolder}>存档目录</Span>
  。
</Text>
```

所有渲染器都按同一套规则断行。原生渲染器以及 Cocos、Godot、Unity 宿主用各自的字体测量文字。未显式指定宽度的 `Text` 在逻辑层仍按通用字宽估算布局尺寸，因此较长的混排文本建议显式指定 `width`。

### 吸顶表头（Sticky）与表格

`Table`、`TableRow` 与 `TableCell` 让各行共享列宽。在 `Scroll` 中，设置了 `position: sticky` 的表头会保持可见，并绘制在各行之上：

```tsx
<Scroll width={640} height={320}>
  <Table columns="auto 1fr 96px">
    <TableRow header style={{ position: 'sticky', top: 0, backgroundColor: '#1b2030' }}>
      <TableCell>栏位</TableCell>
      <TableCell>场景</TableCell>
      <TableCell>时长</TableCell>
    </TableRow>
    {saves.map(save => (
      <TableRow id={`save-${save.id}`} onClick={() => load(save.id)}>
        <TableCell>{save.slot}</TableCell>
        <TableCell>{save.scene}</TableCell>
        <TableCell>{save.played}</TableCell>
      </TableRow>
    ))}
  </Table>
</Scroll>
```

在所有渲染器上，表格行都支持背景、边框和点击。滚动时表格行会从吸顶表头下方穿行，因此请为表头设置不透明背景。吸顶表头会正常拦截指针点击，不会穿透到下方的表格行。

### 滚轮、菜单与拖动

`onWheel`、`onContextMenu`、`onDoubleClick` 和拖放在所有渲染器上都可用：

```tsx
<Column>
  <Box id="map" onWheel={zoom} onContextMenu={openMenu}>
    {items.map(item => (
      <Row id={`item-${item.id}`} drag={{ data: item.id }} onDrag={carry} onDragEnd={putDown}>
        <Text>{item.name}</Text>
      </Row>
    ))}
  </Box>
  <Box id="weapon-slot" onDrop={({ metadata }) => equip(metadata.data)} />
</Column>
```

- 可以拖放到另一个覆盖层，例如从背包拖到角色界面。`metadata.source` 是被拖动节点的 ID，`metadata.data` 是它的 `drag.data`。
- 指针事件带有 `metadata.stageX` 和 `metadata.stageY`，菜单可以据此在指针处打开。
- 界面先于游戏的输入绑定处理输入。节点已使用的滚轮、右键或按下操作不会再触发绑定；拖动过程中，Escape 先结束拖动，不会触发 `ui:cancel`。
- 在 Web 以外的渲染器上，点击可拖动或绑定了任何指针事件的节点时，也不会推进剧情。
- 编写可调整尺寸的分隔条（splitter）时，配置 `drag={{ axis: 'x', size: { value, min, max } }}` 并在 `onDrag` 的 `metadata.size` 中读取逻辑舞台像素尺寸（表格列宽调整也可直接使用 `<TableCell>` 的 `onResize` 与 `resize` 属性）。在触屏设备上，请将拖拽属性挂在独立的拖动手柄节点上，不要直接挂在整行可滚动列表项上，避免垂直滚动与拖拽手势冲突。

### 表单控件规则与页面切换过渡

QuaUI 表单控件在 Web、Native 与场景宿主上共用同一套受控规则：

- **`Slider`**：拖动或按键步进期间持续触发 `onChange`（适合实时预览），交互结束落定数值时触发一次 `onCommit`（适合开销较大的持久化、试听音效或外部请求）。
- **`TextField`** 与 **`TextArea`**：由逻辑层受控提供 `value` 与 `placeholder`，编辑内容通过 `onChange`（`metadata.value`）回传；单行 `TextField` 按回车会触发 `onSubmit`，多行 `TextArea` 按回车则直接换行。
- **`Select`**：接收受控的 `selectedIndex` 与 `options`。选项可以是 `{ label, intent }`，也可以是纯字符串，此时共用一个 `onChange` 并读取 `metadata.selectedIndex`。请为它设置尺寸：没有子节点时，它会自行绘制当前选项与箭头。Web 端挂载语义化 `<select>`，Native wgpu 与各场景宿主在展开时绘制 QuaUI 的 `SelectPopup` 浮层下拉列表（单屏最多显示 8 行，并在安全区内滚动）。
- **`List`**、**`ListItem`** 与 **`VirtualList`**：可滚动列表。`VirtualList` 只构建可见行，适合较长的历史记录和物品栏。请保存 `onScroll` 回传的偏移（`metadata.scrollY`），并在下次渲染时作为 `scrollY` 传回。
- **`Dialog`**、**`Drawer`** 与 **`Popup`**：带遮罩并限制焦点的模态层。传入 `stage={ctx.viewport}` 使其跟随逻辑舞台，并在 `onDismiss` 中关闭。
- **`FilePicker`**：仅支持浏览器。`onChange` 提供第一个文件的 `metadata.name` 与文件数 `metadata.count`，不包含文件内容；关闭选择窗口时触发 `onCancel`。在 Native、Cocos、Godot 与 Unity 上，它只显示为按钮，点击无效，请为这些平台提供其他方式。
- **覆盖层 `pageTransition`**：自定义 QUI 特性界面覆盖层（`UiFeatureSurfaceOverlay`）可在覆盖层记录上设置 `surface.pageTransition: { key, durationMs }`，由 Web QUI 与 Native wgpu 执行页面交叉淡入淡出；若过渡中途切回原 `key`，会从当前插值透明度平滑折返而不会跳变。

### 键盘与手柄焦点

在对话框的根元素上设置 QuaUI 的 `modal`，并在初始控件上设置 `autoFocus`。这样在所有渲染器上焦点都会留在对话框内，关闭后回到原先的控件，即使该控件位于另一个覆盖层：

```tsx
import type { UiSurfaceRenderContext } from '@quajs/plugin-ui-surface'

function render(ctx: UiSurfaceRenderContext) {
  return (
    <Stack id="quit" modal role="dialog" ariaLabel="退出游戏？" onKeyDown={onKey}>
      <Backdrop onDismiss={() => ctx.close()} />
      <Panel>
        <Button autoFocus onClick={() => ctx.close()}>取消</Button>
        <Button onClick={quit}>退出</Button>
      </Panel>
    </Stack>
  )
}
```

`defineUiSurface` 的 `modal` 选项只决定由哪个场景承载覆盖层，不会限制焦点。

需要在之后移动焦点时，在引擎 pipeline 上发送 `native-ui/focus`，载荷为 `{ elementId, nodeId }`；Web 界面设有 `windowId` 时一并传入。`elementId` 是覆盖层 ID，省略 `nodeId` 会清除焦点。

## 跨包槽位组合（`<UiSlot>`）

宿主界面或上游运行期包可以通过 `<UiSlot id="..." />`（也接受别名 `name="..."`）暴露扩展点。下游运行期包既可以调用 `registerSlotContribution(slotId, contribution)`，也可以在 `runtimePackage.uiSurfaces[]` 中设置 `slotTarget` 与 `order` 自动挂入槽位：

```tsx
uiSurfaces.registerSlotContribution('status:badges', {
  id: 'buff-badge',
  ownerPackageId: 'dlc-alchemy',
  priority: 10,
  watchScopes: ['pkg:dlc-alchemy:buffs'],
  render(ctx) {
    const active = ctx.getScopeValue<boolean>('pkg:dlc-alchemy:buffs', 'shield')
    return active ? <Text>护盾生效中</Text> : null
  },
})
```

- 槽位贡献按 `priority` / `order` 降序排列。不同包的贡献可以使用相同的 `id`。
- 编译整棵树时，插件会自动合并宿主界面和所有贡献者的 `qss` 与 `requiredRuntimePackages`，并在每个节点上打上 `data-qua-surface-key`、`data-qua-package-id`、`data-qua-slot` 与 `data-qua-action` 溯源属性。
- 若启用了 `compatibilityShims.slotAliases`，旧槽位名会自动映射到新的规范槽位名。

## Runtime QPK 与故障隔离边界（Fault Boundary）

- 运行期包的 `surfaceKey` 必须使用不含冒号的斜杠格式 `runtime/<packageId>/<surfaceId>`（可通过 `@quajs/assets` 的 `createRuntimeSurfaceKey` 生成）。
- `RuntimeContentManager` 在激活包时调用 `activatePackageSurfaces`。
- 每个界面 `id` 只有一个所有者。无论内容策略如何，包注册的 `id` 若已属于宿主或其他包，激活都会失败，错误信息会指出所有者。请使用包内唯一的 id、改为向 `<UiSlot>` 贡献内容，或用 `disables` 与 `replacedBy` 替换该界面。宿主可以接管包的 `id`。
- 包在代码中调用 `registerSurface` 或 `registerSlotContribution` 时，必须传入 `packageId` 或 `ownerPackageId`，否则注册内容归宿主所有。
- 当某个运行期包的界面在 `render` 或 `onIntent` / 回调中抛出异常，插件不会让整屏渲染崩溃，而是调用 `engine.quarantineRuntimePackage(packageId, 'ui-render' | 'ui-intent', error)` 隔离该包并关闭其界面；如果是槽位贡献者出错，只隔离该贡献者包，其余界面与贡献继续显示。
- 包或单个界面/槽位贡献被 `disableRuntimeTarget` 禁用后会隐藏，但不会卸载包。打开记录与 `props` 会保留，因此重新 `enableRuntimeTarget`、恢复或升级包后界面会回来。只有 `closeSurface` 和卸载包会删除该记录。

## 存档、读档与回退

当前打开的界面 ID 与 `props` 持久化在插件投影 `view.plugins['ui-surface']`（`UiSurfacePluginProjection`）中。插件实现了 `onAfterLoad`、`onAfterRollback` 与 `onAfterJump`，在读档、回退或跳转后自动将活动运行时界面同步回快照记录。包的剧情打开或更新宿主界面时，界面仍归宿主所有，该包停止后界面继续运行。

## QuaScript 装饰器与引擎辅助函数

| 装饰器             | 辅助函数                    | 参数                      | 说明                                    |
| ------------------ | --------------------------- | ------------------------- | --------------------------------------- |
| `@OpenUiSurface`   | `openUiSurfaceWithEngine`   | `(surfaceId, props?)`     | 打开已注册界面并传入初始 `props`        |
| `@UpdateUiSurface` | `updateUiSurfaceWithEngine` | `(surfaceId, propsPatch)` | 增量合并已打开界面的 `props` 并重新投影 |
| `@CloseUiSurface`  | `closeUiSurfaceWithEngine`  | `(surfaceId)`             | 关闭界面并清理绑定与订阅                |

```qs
@OpenUiSurface("status-panel", { tab: "overview" })
@UpdateUiSurface("status-panel", { tab: "buffs" })
@CloseUiSurface("status-panel")
```
