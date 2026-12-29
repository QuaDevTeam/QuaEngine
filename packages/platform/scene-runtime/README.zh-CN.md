# @quajs/scene-runtime

由 Godot 与 Unity 脚本宿主共用的平台中立、面向字节的运行时。本包不选择任何目标核心，也不导入任一目标宿主；`@quajs/scene-host` 则继续仅保留契约定义。

`createSceneScriptHost({ bridge, resourcePath, storagePath, onTick, capabilities })` 负责管理临时节点、`measureText` 度量委托、资源租约、打包后的实时音效与房间声学传输、Live2D/Spine/`<Embed>` 生命周期事件转发、有序异步输入、帧回调以及待完成的截图请求。调用 `destroy()` 会拒绝尚未完成的截图请求并移除监听器；根据宿主声明的能力，不受支持的截图 API 会自动省略。

包内附带的 `native/` 目录包含由 Godot GDExtension 与 Unity C ABI 宿主共用的 `quajs_scene_vm` Rust crate。它封装了 Hermes 字节码与 QuickJS 两种后端，并通过单步调度器在每帧 4 ms 预算内逐个推进 Hermes 的 `drainMicrotasks(1)` 或 QuickJS 的 `JS_ExecutePendingJob`。在宿主包构建阶段，`scripts/host-runtime.ts` 会将 `quajs_scene_vm` 及其配套 Rust crate 归档到各发布宿主的 `dist/runtime` 目录中，使生成的 Godot 与 Unity 工程无需源码单仓即可独立编译。

子入口 `./bridge`、`./globals`、`./assets`、`./store` 与 `./security` 分别提供严格的相对路径校验、按 Realm 隔离的 UTF-8/取消信号/定时器调度、精确字节级资源哈希、支持事务回滚的类型化文件记录，以及仅限静态内容的信任校验。Godot 薄适配器保留其公开命名与存储布局，各目标自行决定格式 ID 与命名空间。DOM/网络模拟、目标启动引导、QuaScript 装饰器以及松散的运行时内容路径均不属于本包职责。

叙事权威仍归属 engine/store，渲染器意图通过 `@quajs/pipeline` 流转。修改本包时需执行包测试、类型检查与构建，并同步运行 Godot/Unity 宿主测试及原生回归测试。模拟桥接仅验证调度、取消、固定租约与回滚逻辑，不能证明 SDK 渲染或物理磁盘持久化的正确性。
