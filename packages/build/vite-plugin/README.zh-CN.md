# @quajs/vite-plugin

面向 QuaEngine 项目的 Vite 集成插件，负责 QuaScript 编译、插件发现、开发态 VFS 资源服务、Quack 打包以及可选的 Web 安全响应头。

## 特性

- **统一项目配置与 PWA**：解析 `qua.project.yaml` 并暴露 `virtual:qua-project`（导出 `quaProject` 与 `quaWebRuntime`），注入 HTML 元数据与图标，并按配置输出 Web Manifest / PWA 产物
- **QuaScript 编译**：转换 `qs` 模板字面量与独立 `.qs` 文件，支持插件装饰器
- **插件发现**：从 `package.json` 元数据与 `qua.plugins.json` 中自动发现并打包 QuaJS 插件
- **资源打包**：开发阶段通过开发态 VFS 提供资源，生产构建阶段使用 Quack 打包资源
- **Web 安全加固**：生成 CSP（`csp.txt`）、Trusted Types 策略与子资源完整性（`sri`）属性，输出到 `dist/qua-security/*`
- **开发服务器**：针对脚本、资源与插件变更提供 HMR 热更新通知
- **功能插件扩展槽**：通过 `vitePlugins` 组合外部 Vite 插件，支持特定功能的 HMR 逻辑

## 安装

```bash
pnpm add -D @quajs/vite-plugin
```

## 基础用法

```javascript
// vite.config.js
import { quaEngine } from '@quajs/vite-plugin'

export default {
  plugins: [
    ...quaEngine({
      vitePlugins: [
        createMyFeatureVitePlugin(),
      ],
    }),
  ]
}
```

## 配置

```javascript
// vite.config.js
import { quaEngine } from '@quajs/vite-plugin'

export default {
  plugins: [
    ...quaEngine({
      // 统一项目配置（virtual:qua-project、HTML 元数据、PWA 产物）
      projectConfig: {
        enabled: true,
      },

      // 脚本编译选项
      scriptCompiler: {
        autoCollectDecorators: true,
        enabled: true,
        include: /\.(qs|ts|tsx|js|jsx)$/,
        exclude: /node_modules/,
        projectRoot: process.cwd()
      },

      // 插件发现选项
      pluginDiscovery: {
        enabled: true,
        generateVirtualRegistry: true,
        autoBundlePlugins: true
      },

      // 资源打包选项
      assetBundling: {
        enabled: true,
        source: 'assets',
        output: 'dist/assets',
        format: 'auto', // 'qpk' | 'zip' | 'auto'
        devVfs: true,
        devVfsBase: '/@qua-assets',
        ignore: ['**/*.tmp'],
        solidAudio: {
          enabled: false,
        },
        plugins: [],
        compression: {
          algorithm: 'deflate', // 'none' | 'deflate' | 'lzma'
          level: 6
        },
        encryption: {
          enabled: false,
          algorithm: 'xor', // 'none' | 'xor' | 'custom'
          key: 'your-encryption-key'
        }
      },

      // 生产环境 Web 安全产物（dist/qua-security/*）
      webSecurity: {
        enabled: true,
        csp: {
          mode: 'hash',
          allowWebAssembly: false, // 使用实时音效时设为 true 以加入 'wasm-unsafe-eval'
          allowRuntimeBlobModules: false,
          trustedTypes: true,
        },
        sri: {
          enabled: true,
          algorithm: 'sha384',
        },
      },

      // 开发服务器选项
      devServer: {
        hotReloadScripts: true,
        watchAssets: true
      },

      // 特定功能模块的 Vite 插件
      vitePlugins: [
        createMyFeatureVitePlugin(),
      ]
    })
  ]
}
```

## 单独使用子插件

如果需要更细粒度的控制，也可以分别引入各个子插件：

```javascript
import {
  projectConfigPlugin,
  quackPlugin,
  quaEnginePlugin,
  quaScriptCompilerPlugin,
  webSecurityPlugin,
} from '@quajs/vite-plugin'

export default {
  plugins: [
    projectConfigPlugin({ enabled: true }),
    quaScriptCompilerPlugin({ projectRoot: './src' }),
    quaEnginePlugin({ generateVirtualRegistry: true }),
    quackPlugin({ format: 'qpk', source: './game-assets' }),
    webSecurityPlugin({ csp: { allowWebAssembly: true }, sri: { enabled: true } }),
  ]
}
```

## 项目配置与 Web 安全

- **`projectConfig`（`projectConfigPlugin`）**：加载并校验 `qua.project.yaml` / `.yml` / `.json`，提供导出规范化 `quaProject` 元数据与 `quaWebRuntime` 的虚拟模块 `virtual:qua-project`，自动注入 HTML 标题/主题色/图标标签，并按配置生成 Web Manifest 与 PWA 产物。
- **`webSecurity`（`webSecurityPlugin`）**：计算脚本与样式哈希、可选的子资源完整性（`sri`）属性、`trustedTypes` 指令与 `csp` 策略头（启用实时音效时将 `allowWebAssembly` 设为 `true` 以附加 `'wasm-unsafe-eval'`；仅在显式开启 Blob 模块回退时才将 `allowRuntimeBlobModules` 设为 `true`），并将部署安全产物输出到 `dist/qua-security/*`（含 `csp.txt`）。

## 插件发现

插件会自动从以下两个来源发现 QuaJS 插件：

1. **包依赖**：`package.json` 中声明了显式 `quajs` 元数据的依赖包
2. **自定义注册表**：在 `qua.plugins.json` 中定义的插件

### 虚拟插件注册表

启用 `generateVirtualRegistry` 后，可以直接导入已发现的插件：

```typescript
// 访问虚拟插件注册表
import { hasPlugins, pluginMeta, plugins } from 'virtual:qua-plugins'

// 使用已发现的插件
if (hasPlugins) {
  const audioPlugin = plugins['@quajs/plugin-audio']
  // 初始化插件...
}
```

## 资源处理

Quack 集成提供以下能力：

- **资源发现**：自动扫描游戏资源
- **资源包生成**：构建优化后的资源包
- **清单生成**：生成资源元数据清单
- **开发监听**：资源变更时触发热更新

## 开发期特性

### 模块热替换（HMR）

- **脚本 HMR**：QuaScript 变更后自动重载
- **资源 HMR**：游戏资源修改后实时刷新
- **插件 HMR**：插件变动时触发重载
- **功能模块 HMR**：外部插件可通过 `vitePlugins` 自行维护热更新规则

### 开发期事件

可在客户端代码中监听自定义热更新事件：

```javascript
if (import.meta.hot) {
  import.meta.hot.on('qua-assets:update', (data) => {
    console.warn('Asset changed:', data.file)
    // 重新加载资源...
  })

  import.meta.hot.on('qua-script-update', (data) => {
    console.warn('Script updated:', data.file)
    // 重新编译脚本...
  })
}
```

动画、立绘/精灵、角色、剧情图、背包、画廊、成就等特定功能模块，应将自身的 HMR 和构建逻辑保留在独立的 Vite 插件或包元数据中，并通过 `vitePlugins` 向宿主注入 Vite 行为，从而让宿主保持组合器定位，而不是演变为单体插件。

## 构建管线

该插件按以下顺序组织构建管线：

1. **插件发现**：扫描项目中的 QuaJS 插件
2. **脚本编译**：转换 QuaScript 模板
3. **资源打包**：使用 Quack 处理游戏资源
4. **产物生成**：输出优化后的资源包
5. **清单创建**：生成资源清单文件

## TypeScript 支持

提供完整的 TypeScript 类型定义：

```typescript
import type { QuaEngineVitePluginOptions } from '@quajs/vite-plugin'

const config: QuaEngineVitePluginOptions = {
  scriptCompiler: {
    autoCollectDecorators: true,
    enabled: true,
    projectRoot: './src'
  }
}
```

当未设置 `scriptCompiler.autoCollectDecorators` 或 `scriptCompiler.decoratorMappings` 时，Vite 集成会回退读取 `quascript.config.json`、`qua.config.json#quascript` 或 `package.json#quascript` 中的 QuaScript 工具链配置。若希望在 Vite 配置中覆盖默认行为、强制要求装饰器只能来自显式 `decoratorMappings` 或当前 `.qs` / 宿主模块内的导入语句，请设置 `scriptCompiler.autoCollectDecorators: false`。

独立 `.qs` 文件会先通过核心 QuaScript 编译器编译为 TypeScript，再由 Vite 适配器交由 Vite 的 Oxc 转换流程输出可在浏览器运行的 JavaScript。`@ChapterSelect`、`@GrantInventoryItem`、`@SetBackground`、`@PlayBGM` 等包自带装饰器会通过共享的 QuaScript 装饰器发现机制解析。在 `.qs` 文件中，使用 `<script lang="ts">` 编写导入与类型定义，使用 `<script setup lang="ts">` 编写工厂函数局部绑定：

```qs
<script lang="ts">
import { formatName } from './logic.ts'

export interface Scope {
  playerName: string
}
</script>

<script setup lang="ts">
const displayName = formatName(scope.playerName)
</script>

Yuki: Hello ${displayName}!
```

## 进阶配置

### 自定义插件发现

```json
// qua.plugins.json
{
  "version": "1.0",
  "plugins": [
    {
      "name": "custom-plugin",
      "entry": "./plugins/custom.js",
      "enabled": true
    }
  ]
}
```

### 按环境切换配置

```javascript
export default {
  plugins: [
    ...quaEngine({
      assetBundling: {
        format: process.env.NODE_ENV === 'production' ? 'qpk' : 'zip',
        compression: {
          algorithm: process.env.NODE_ENV === 'production' ? 'lzma' : 'deflate'
        }
      }
    })
  ]
}
```

## 许可证

Apache-2.0
