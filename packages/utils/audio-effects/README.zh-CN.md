# @quajs/audio-effects

`quack audio process`、`@quajs/plugin-audio`、Web 渲染器与 QuaEngine Editor 共用的音效步骤、取值范围和内置音效，以及运行它们的处理器。

游戏无需直接使用此包。播放过程中变化的声音使用[实时音效](../../plugins/audio/README.zh-CN.md#实时音效)，录音文件使用 [`quack audio process`](../../build/quack/README.zh-CN.md#为原始录音添加音效)。

## 数据

主入口没有依赖，可在浏览器中运行：

- `AUDIO_EFFECT_PRESETS`、`AUDIO_LIVE_EFFECT_PRESETS`：分别用于文件和实时音轨的内置音效。两者步骤相同；实时音轨无法预先测量响度，因此实时版本带有增益。
- `AUDIO_EFFECT_STEP_RANGES`、`AUDIO_SHARED_STEP_RANGES`：各步骤的取值范围与默认值。
- `normalizeAudioEffect()`、`normalizeAudioLiveEffect()`：检查定义并补全默认值。
- `createAudioLiveEffectState()`：音轨上某个音效的完整状态，用于存档和渲染。
- `packAudioLiveEffects()`：把一条音轨的效果打包成数字，供链接该 crate 的宿主使用，由 `TrackEffect::from_packed` 读取。
- `createAudioEffectsSchema()`：`audio.effects.yaml` 的 JSON Schema。

## 处理器

```ts
import { createAudioLiveEffectState, resolveAudioLiveEffect } from '@quajs/audio-effects'
import { createAudioEffectChain } from '@quajs/audio-effects/processor'

const state = createAudioLiveEffectState('phone', resolveAudioLiveEffect('phone'))
const chain = createAudioEffectChain(state, { sampleRate: 48000, channels: 1 })
chain.process([samples]) // 直接修改 Float32Array
chain.setParam('amount', 0, 0.5)
chain.dispose()
```

处理器是编译为 WebAssembly 的 Rust crate `quajs_audio_effects`，Native、Godot 和 Unity 链接同一个 crate，并用其中的 `EffectRack` 运行音轨上的效果。WebAssembly 会同步编译，因此应在 worklet、worker 或 Node 中加载，不要在页面主线程中加载。

## 修改步骤

1. 修改 `packages/native/crates/quajs_audio_effects`，并在 `src/steps.ts` 中加入新的字段与取值范围。
2. 运行 `pnpm build:wasm`。该命令需要 Rust 目标 `wasm32-unknown-unknown`，会写入 `src/wasm-binary.generated.ts`。该文件与 crate 不一致时测试会失败。
3. 有意改变 crate 的声音时，运行 `UPDATE_FIXTURES=1 cargo test -p quajs_audio_effects` 并提交测试数据。
4. 提高 Quack `src/audio/process.ts` 中的 `RENDER_VERSION`，使已处理的文件重新生成。
