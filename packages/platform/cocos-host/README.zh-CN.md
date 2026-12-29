# @quajs/cocos-host

面向 Cocos 投影、导入资源与持久化文件的平台契约。游戏状态与剧情推进仍由 QuaEngine 持有；用户输入通过管线事件回传。`./testing` 提供可记录操作日志的模拟宿主。

生成的 Creator 3.8.8 工作区使用具体的 `./creator-runtime` 入口。`cc` 由 Creator 提供，QuaEngine 各包不打包 SDK。在生成项目中，这项接线由 Quack 的目标解析器完成，业务入口通过 `bootstrap(services)` 接收宿主实例。下面是自定义 Creator 集成时使用的宿主工厂接缝（假设已有 Canvas 节点和已导入的 effect）：

```ts
import { createCreatorPreviewFileBridge } from '@quajs/cocos-host/creator-preview-storage'
import { createCocosCreatorRuntimeHost } from '@quajs/cocos-host/creator-runtime'
import * as cc from 'cc'

const host = createCocosCreatorRuntimeHost({
  cc,
  rootNode: canvasNode,
  namespace: 'dev.example.game',
  native: cc.native,
  projectionEffect: importedEffect,
  audioProcessor: cc.sys.isNative ? globalThis.__quaCreatorAudio : undefined,
  videoDecoder: cc.sys.isNative ? globalThis.__quaCreatorVideo : undefined,
  previewFiles: cc.sys.isNative
    ? undefined
    : createCreatorPreviewFileBridge({
        indexedDB: globalThis.indexedDB,
        namespace: 'dev.example.game',
      }),
})
```

`projectionEffect` 是 Quack 从 `./creator-effect` 导出并由 Creator 导入的特效资产，用于在实际精灵上投影光照、色调、背景模糊与 QSS `filter`。带 `blur()` 的 UI 节点会连同子节点先离屏绘制，再作为一张图显示；模糊总在最后执行，因此写在其后且会截断颜色的滤镜可能与 CSS 略有差异。`1 << 18` 与 `1 << 19` 两个图层保留给这些离屏绘制使用。图像帧保留原始透明画布；渲染纹理（RenderTexture）使用其捕获矩形区域。字体采用导入的 Creator Font 资产。字体 ID、逻辑资源名与资源包来源信息均与物理文件保持区分。

上述原生全局变量由从 `./creator-native-products` 复制并编译进生成 macOS 项目的静态产物注册。仅传入全局变量名而未编译对应产物，不会具备音频处理或视频解码能力。生成项目会自动完成这项接线；自定义宿主也可改为注入兼容的可选桥接实现。

原生文件存储在 `native.fileUtils.getWritablePath()` 对应的命名空间目录下。预览环境文件使用独立的字节数组 IndexedDB 数据库，避免 `localStorage` 容量受限和 JSON 序列化膨胀的问题。文件桥接层只负责字节存储，数据所有权仍归属于 QuaEngine 的 store 与设置适配器。自定义宿主可通过 `./creator` 注入自己的桥接实现。

Canvas 尺寸变更通知会在 Creator 更新相机之后重新测量。生成的独立 `web-desktop` 启动壳会在子系统初始化前设置 `screen.exactFitScreen`，确保浏览器窗口缩放能传递到 Creator 的屏幕适配器。输入坐标会从 Creator UI 坐标换算为逻辑舞台坐标，并上报鼠标按键、双向滚轮增量与键盘修饰键；点击黑边（letterbox）区域不会推进剧情。

## 渲染、文本与动态 2D

具体的 Creator 矩形盒投影使用内缩圆角描边保留圆角边框，而非矩形边缘条。QUI 下拉选择框的装饰角色会映射到可选的 `CocosHostBoxStyle.shape: "chevron-down"`；不支持该能力的宿主保留普通矩形回退。宿主文本测量（`measureText`）上报带样式的宽度、行高与基线度量，供混合样式 QuaUI 文本排版使用。QuaLix（`.qlx`）静态与动画纹理会解码为临时 Cocos 精灵帧，与标准 PNG/WebP/JPEG 资源并列工作；Creator 运行时宿主还可注册可选的 `embed`、`live2d` 与 `spine` 子宿主，使 `<Embed>` 插槽和动态 2D 模型原地挂载原生 Creator 节点。

截图使用实际的 `RenderTexture` 并返回 PNG 字节；原生与 Web 端的 GPU 行起始方向差异已分别处理。仅当原生 JSB 运行时缺少 `AbortController` 时，才会注入最小化的取消实现。

## QPK 资源与视频

不透明 QPK 资源包作为 Creator 的 `.binary` 资源以通用 `cc.Asset` 形式导入；运行时接受 `ArrayBuffer` 与类型化数组类型的 `nativeAsset` 并保留字节偏移量（`.bin` 扩展名保留给 CCON 使用，且 `BufferAsset` 类型过滤器无法匹配该通用导入器）。在原生 JSB 环境中，通用资源可能只暴露 `nativeUrl`，此时由注入的 `native.fileUtils` 读取 Creator 解析后的打包文件；该路径必须在真实应用中验证，并与 Web 端类型化数组测试夹具分开覆盖。

视频传输与播放控制选项均为可选能力。具体运行时在受支持的 Creator Web 端使用 SDK `VideoPlayer`，在 macOS 端使用注入的 AVFoundation 解码器。生成的 Creator Web 启动壳会在图形初始化前启用透明 Canvas 并隔离游戏容器的层叠上下文，SDK `VideoPlayer` 使用负 `z-index`（这两项都是视频背景在 UI 下方正常可见的必要条件），位于 Canvas UI 下方且不在纯 GPU 截图范围内，可跳转定位的导入视频需服务端支持 HTTP Range。QSS `filter` 可作用于所有视频：由于 SDK `VideoPlayer` 是 DOM 元素，由 `creator-dom-video.ts` 直接为其设置包含外层节点模糊与不透明度的 CSS 滤镜，外层节点不再离屏绘制，其中的其他内容保持清晰。

在 macOS 端，Quack 会将静态解码器从公开的 `./creator-native-products` 构建入口复制到独立工作区，不修改已安装的 Creator SDK。解码后的 RGBA 帧单边上限为 4096 像素、总像素上限为 800 万，最多同时持有 8 个视频句柄，并上传到临时 Cocos 纹理。缺少原生解码能力时保留预设封面图（poster）回退；Web 与 macOS 实现均会在节点销毁时释放原生句柄、监听器与纹理。全屏静音 H.264 测试夹具尚未验收任意视频/图像图层排序以及非静音音画同步。

## Creator 3.8.8 音频处理

具体运行时在预览环境使用 Creator 现有的 SDK 音频播放器/上下文，在 macOS 端使用注入的静态 `AVAudioEngine` PCM 产物。音频处理实现会在不重启或不取消暂停句柄的前提下对轨道（track）、总线（bus）与主控（master）增益做乘算，支持大于 1 的增益放大、轨道/总线/主控三级作用域下的 8 种双二阶（biquad）滤波器类型、定位/循环、`0.25–4` 倍速（随速变调）、3D/HRTF 空间定位（Creator Web 预览使用 WebAudio `PannerNode`，macOS 使用带前方人声音色校正的 `quajs_audio_hrtf`），以及由设备驱动的自然播放结束事件。房间声学与实时音效在 Cocos 上不受支持，输出一次告警后按原声播放。播放器状态为临时状态，音频意图仍由引擎持有。仅使用 `AudioSource` 的通用宿主需分别声明各项可选能力，保留 SDK 的 `[0, 1]` 音量截断（声明不支持放大），遇到不支持的可选能力时仅输出告警而不接管游戏策略。生成的工作区会复制公开原生产物并在本地编译，不修改 SDK，也不依赖源码仓库链接。

macOS 资源上限：最多 32 个句柄、单段解码立体声 PCM 不超过 64 MiB、总计不超过 256 MiB、每级 EQ 最多 16 个滤波器；采样插值与滤波处理运行在 source-node 回调中，并使用预分配缓冲区。投影更新与状态检查之间通过短时互斥锁协调，因此不构成硬实时保证。检查接口采样的是处理器输出（4096 个采样点），而非系统音频采集。预览环境依赖经过验证的 Creator 3.8.8 SDK `AudioPlayer` 接缝；通用宿主仍按可选尽力而为能力处理。

## 验证

变更需依次通过本包的 `test`、`typecheck` 与 `build` 验证，随后执行 `renderer-cocos` 检查及真实 Creator 预览/原生运行验证。模拟宿主与 Creator 绘制测试夹具负责校验元数据与几何形状；视觉审查除检查面板边界外，还会核对实际的滑块手柄、下拉箭头形状以及真实浏览器视频像素输出。模拟宿主测试、封面图、告警日志或投影字段绝不能作为 GPU 渲染、物理输入、视频解码或可听音频输出的证据。在 Demo 中，`test:cocos:media` 用于检查受支持设备上的实际播放与时间轴变换，`test:cocos:media:parity` 会直接拒绝能力缺口，审查脚本则会记录实际验证过的证据以及尚未覆盖的范围。
