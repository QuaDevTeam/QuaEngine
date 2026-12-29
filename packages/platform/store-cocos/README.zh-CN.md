# @quajs/store-cocos

Cocos 文件后端通过注入的 CocosHost 存储 API 持久化 QuaStore 快照、存档槽索引/载荷以及预览记录。需要持久化原生文件或预览环境 IndexedDB 时请使用具体的 Creator 运行时桥接；纯内存模拟宿主仅用于测试。

请等待事务完成（await）；嵌套或并发重叠的事务会被拒绝。读写事务仅会将受影响文件的变更前副本保存在 `qua-store/transaction-backups` 中，内存中只记录路径而非全部存档内容。当操作失败时，事务会恢复被覆盖或删除的记录，并移除新写入的记录。提交或回滚成功后会清理备份文件；若回滚失败，则保留备份文件以便恢复。该机制提供尽力而为的文件级错误回滚，不保证进程崩溃或断电时的跨文件原子性。

请运行 `pnpm --filter @quajs/store-cocos test -- --run`、`typecheck` 与 `build` 进行验证。Demo 的原生生命周期与完整一致性验证命令会覆盖真实持久化、大体积存档及进程重启场景。
