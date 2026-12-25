import type { EditorAuthoring } from '@quajs/editor-core'

export interface VisualPreset {
  name: string
  label: string
  module: string
  binding: string
  fields: { label: string, value: string, kind: 'string' | 'number', optional?: boolean, source?: 'image' | 'audio' | 'video' | 'scene' | 'character' | 'expression' | 'room' | 'effect', choices?: { value: string, title: string }[] }[]
  standalone?: boolean
  /** Add it after the other calls of the statement, because it changes what they started. */
  last?: boolean
  args: (values: string[]) => string
}
const quoted = (value: string) => JSON.stringify(value)
const asset = (source: 'image' | 'audio' | 'video') => ({ label: '资源', value: '', kind: 'string' as const, source })
const character = { label: '角色', value: '', kind: 'string' as const, source: 'character' as const }
const number = (label: string, value: string) => ({ label, value, kind: 'number' as const })
const effect = {
  label: '音效',
  value: 'phone',
  kind: 'string' as const,
  source: 'effect' as const,
  choices: [
    { value: 'phone', title: '电话' },
    { value: 'radio', title: '收音机' },
    { value: 'walkie-talkie', title: '对讲机' },
    { value: 'tape', title: '磁带' },
    { value: 'behind-door', title: '隔门' },
    { value: 'loudspeaker', title: '扩音喇叭' },
  ],
}
const sceneId = { label: '目标场景', value: '', kind: 'string' as const, source: 'scene' as const }
const presets: VisualPreset[] = [
  { name: 'GotoScene', label: '切换场景', module: '@quajs/engine', binding: 'gotoScene', standalone: true, fields: [sceneId], args: ([id]) => `scene(${quoted(id)})` },
  { name: 'PushScene', label: '压入场景', module: '@quajs/engine', binding: 'pushScene', standalone: true, fields: [sceneId, { label: '显示方式', value: 'scene', kind: 'string', choices: [{ value: 'scene', title: '独立场景' }, { value: 'overlay', title: '叠加显示' }] }], args: ([id, mode]) => `scene(${quoted(id)}), { presentation: ${quoted(mode)} }` },
  { name: 'PopScene', label: '返回上层场景', module: '@quajs/engine', binding: 'popScene', standalone: true, fields: [], args: () => '' },
  { name: 'VideoBackground', label: '视频背景', module: '@quajs/plugin-background', binding: 'setVideoBackgroundWithEngine', fields: [asset('video'), { label: '播放方式', kind: 'string', value: 'false', choices: [{ value: 'false', title: '播放一次' }, { value: 'true', title: '循环播放' }] }, { label: '播放标识', value: '', kind: 'string', optional: true }], args: ([path, loop, playbackId]) => `${quoted(path)}, { loop: ${loop === 'true'}, muted: true${playbackId ? `, playbackId: ${quoted(playbackId)}` : ''} }` },
  { name: 'SetBackground', label: '背景图片', module: '@quajs/plugin-background', binding: 'setBackgroundWithEngine', fields: [asset('image')], args: values => quoted(values[0]) },
  { name: 'ClearBackground', label: '清除背景', module: '@quajs/plugin-background', binding: 'clearBackgroundWithEngine', fields: [], args: () => '' },
  { name: 'PlayVoice', label: '本句语音', module: '@quajs/plugin-audio', binding: 'playVoiceWithEngine', fields: [asset('audio')], args: values => quoted(values[0]) },
  { name: 'PlayBGM', label: '背景音乐', module: '@quajs/plugin-audio', binding: 'playBGMWithEngine', fields: [asset('audio')], args: values => quoted(values[0]) },
  { name: 'PlaySFX', label: '音效', module: '@quajs/plugin-audio', binding: 'playSFXWithEngine', fields: [asset('audio')], args: values => quoted(values[0]) },
  { name: 'PlayAmbient', label: '环境音', module: '@quajs/plugin-audio', binding: 'playAmbientWithEngine', fields: [asset('audio')], args: values => quoted(values[0]) },
  {
    name: 'SetAudioSpatial',
    label: '空间音频 (HRTF)',
    module: '@quajs/plugin-audio',
    binding: 'setAudioSpatialWithEngine',
    last: true,
    fields: [
      { label: '目标音轨 ID', value: 'voice:main', kind: 'string' },
      { label: '声像模式', value: 'hrtf', kind: 'string', choices: [{ value: 'hrtf', title: 'HRTF 双耳' }, { value: 'equalpower', title: 'EqualPower 立体声' }] },
      number('方位角 (°)', '-85'),
      number('仰角 (°)', '0'),
      number('距离 (m)', '0.3'),
    ],
    args: ([trackId, panningModel, az, el, dist]) => `${quoted(trackId || 'voice:main')}, { enabled: true, mode: 'polar', panningModel: ${quoted(panningModel || 'hrtf')}, azimuthDeg: ${az || '0'}, elevationDeg: ${el || '0'}, distance: ${dist || '1.5'} }`,
  },
  {
    name: 'SetAudioRoom',
    label: '房间混响',
    module: '@quajs/plugin-audio',
    binding: 'setAudioRoomWithEngine',
    fields: [
      { label: '房间', value: 'small-room', kind: 'string', optional: true, source: 'room', choices: [
        { value: 'small-room', title: '小房间' },
        { value: 'studio', title: '录音室' },
        { value: 'corridor', title: '走廊' },
        { value: 'hall', title: '大厅' },
        { value: 'tunnel', title: '隧道' },
        { value: 'outdoors', title: '室外' },
        { value: '', title: '无混响' },
      ] },
    ],
    args: ([room]) => room ? quoted(room) : '',
  },
  {
    name: 'SetAudioEffect',
    label: '实时音效',
    module: '@quajs/plugin-audio',
    binding: 'setAudioEffectWithEngine',
    last: true,
    fields: [
      { label: '声道或音轨 ID', value: 'voice', kind: 'string' },
      effect,
      number('强度（0–1）', '1'),
      number('过渡时长 (ms)', '0'),
    ],
    args: ([target, name, amount, durationMs]) => [
      quoted(target || 'voice'),
      quoted(name),
      ...(amount !== '1' || durationMs !== '0' ? [`{ amount: ${amount} }`] : []),
      ...(durationMs !== '0' ? [`{ durationMs: ${durationMs} }`] : []),
    ].join(', '),
  },
  {
    name: 'ClearAudioEffect',
    label: '清除实时音效',
    module: '@quajs/plugin-audio',
    binding: 'clearAudioEffectWithEngine',
    last: true,
    fields: [
      { label: '声道或音轨 ID', value: 'voice', kind: 'string' },
      { ...effect, value: '', optional: true, choices: [{ value: '', title: '全部音效' }, ...effect.choices] },
    ],
    args: ([target, name]) => [target || 'voice', ...(name ? [name] : [])].map(quoted).join(', '),
  },
  {
    name: 'SetAudioListener',
    label: '听者朝向 (HRTF)',
    module: '@quajs/plugin-audio',
    binding: 'setAudioListenerWithEngine',
    fields: [
      number('位置 X (m)', '0'),
      number('位置 Y (m)', '0'),
      number('位置 Z (m)', '0'),
      number('朝向 Z', '-1'),
    ],
    args: ([x, y, z, fz]) => `{ position: { x: ${x || '0'}, y: ${y || '0'}, z: ${z || '0'} }, forward: { x: 0, y: 0, z: ${fz || '-1'} } }`,
  },
  { name: 'ShowCharacter', label: '角色登场', module: '@quajs/character', binding: 'show', fields: [character, number('不透明度', '1')], args: values => `${quoted(values[0])}, { opacity: ${values[1]} }` },
  { name: 'HideCharacter', label: '角色退场', module: '@quajs/character', binding: 'hide', fields: [character], args: values => quoted(values[0]) },
  { name: 'SetExpression', label: '角色表情', module: '@quajs/character', binding: 'expression', fields: [{ label: '表情', value: '', kind: 'string', source: 'expression' }, character], args: values => `${quoted(values[0])}, ${quoted(values[1])}` },
  { name: 'SetSprite', label: '角色立绘', module: '@quajs/character', binding: 'sprite', fields: [asset('image'), character], args: values => `${quoted(values[0])}, ${quoted(values[1])}` },
  { name: 'MoveCharacter', label: '角色位置', module: '@quajs/character', binding: 'move', fields: [character, number('X（逻辑坐标）', '0'), number('Y（逻辑坐标）', '0')], args: values => `${quoted(values[0])}, ${values[1]}, ${values[2]}` },
]

/** Only offer known DSL calls when the compiler resolved the matching provider. */
export function visualPresets(authoring: EditorAuthoring): VisualPreset[] {
  return presets.filter(preset => authoring.decorators.some(item => item.name === preset.name && item.module === preset.module && item.binding === preset.binding))
}

export function visualFieldLabel(label: string): string {
  return label.split('.').map(part => ({
    sceneId: '目标场景',
    presentation: '显示方式',
    playbackId: '播放标识',
    muted: '静音',
    asset: '资源',
    character: '角色',
    characterId: '绑定角色',
    expression: '表情',
    options: '选项',
    position: '位置',
    transition: '转场',
    type: '类型',
    duration: '时长（ms）',
    opacity: '不透明度',
    scale: '缩放',
    rotation: '旋转',
    visible: '显示',
    loop: '循环',
    volume: '音量',
    gainDb: '增益（dB）',
    playbackRate: '倍速',
    spatial: '空间音频',
    enabled: '启用',
    mode: '定位模式',
    panningModel: '声像模式',
    distanceModel: '衰减模型',
    azimuthDeg: '方位角（°）',
    elevationDeg: '仰角（°）',
    distance: '距离（m）',
    refDistance: '参考距离（m）',
    maxDistance: '最大距离（m）',
    rolloffFactor: '衰减斜率',
    bakedBinaural: '已离线烘焙双耳',
    roomSend: '房间混响量',
    room: '房间',
    sizeMeters: '房间大小（m）',
    decayMs: '余响时长（ms）',
    damping: '高频吸收',
    level: '混响电平',
    trackId: '音轨 ID',
    target: '目标',
    effect: '实时音效',
    name: '名称',
    params: '参数',
    amount: '强度（0–1）',
    durationMs: '时长（ms）',
    forward: '听者朝向',
    up: '听者上方向',
    x: 'X（逻辑坐标）',
    y: 'Y（逻辑坐标）',
    z: 'Z（深度）',
  } as Record<string, string>)[part] || part).join(' / ')
}
export function visualDecoratorLabel(name: string): string {
  return presets.find(item => item.name === name)?.label || name
}
