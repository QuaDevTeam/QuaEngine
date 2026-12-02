export const live2dDecoratorMappings = {
  ShowLive2D: {
    function: 'showLive2DWithEngine',
    module: '@quajs/plugin-live2d',
  },
  UpdateLive2D: {
    function: 'updateLive2DWithEngine',
    module: '@quajs/plugin-live2d',
  },
  HideLive2D: {
    function: 'hideLive2DWithEngine',
    module: '@quajs/plugin-live2d',
  },
  RemoveLive2D: {
    function: 'removeLive2DWithEngine',
    module: '@quajs/plugin-live2d',
  },
  ClearLive2D: {
    function: 'clearLive2DWithEngine',
    module: '@quajs/plugin-live2d',
  },
  BindCharacterLive2D: {
    function: 'bindCharacterLive2DWithEngine',
    module: '@quajs/plugin-live2d',
  },
  UnbindCharacterLive2D: {
    function: 'unbindCharacterLive2DWithEngine',
    module: '@quajs/plugin-live2d',
  },
  PlayLive2DMotion: {
    function: 'playLive2DMotionWithEngine',
    module: '@quajs/plugin-live2d',
  },
  SetLive2DExpression: {
    function: 'setLive2DExpressionWithEngine',
    module: '@quajs/plugin-live2d',
  },
  SetLive2DParams: {
    function: 'setLive2DParamsWithEngine',
    module: '@quajs/plugin-live2d',
  },
  SetLive2DLipSync: {
    function: 'setLive2DLipSyncWithEngine',
    module: '@quajs/plugin-live2d',
  },
} as const

export const decorators = live2dDecoratorMappings
