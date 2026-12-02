export const spineDecoratorMappings = {
  ShowSpine: {
    function: 'showSpineWithEngine',
    module: '@quajs/plugin-spine',
  },
  UpdateSpine: {
    function: 'updateSpineWithEngine',
    module: '@quajs/plugin-spine',
  },
  HideSpine: {
    function: 'hideSpineWithEngine',
    module: '@quajs/plugin-spine',
  },
  RemoveSpine: {
    function: 'removeSpineWithEngine',
    module: '@quajs/plugin-spine',
  },
  ClearSpine: {
    function: 'clearSpineWithEngine',
    module: '@quajs/plugin-spine',
  },
  BindCharacterSpine: {
    function: 'bindCharacterSpineWithEngine',
    module: '@quajs/plugin-spine',
  },
  UnbindCharacterSpine: {
    function: 'unbindCharacterSpineWithEngine',
    module: '@quajs/plugin-spine',
  },
  PlaySpineAnimation: {
    function: 'playSpineAnimationWithEngine',
    module: '@quajs/plugin-spine',
  },
  ClearSpineTrack: {
    function: 'clearSpineTrackWithEngine',
    module: '@quajs/plugin-spine',
  },
  SetSpineSkin: {
    function: 'setSpineSkinWithEngine',
    module: '@quajs/plugin-spine',
  },
  SetSpineLipSync: {
    function: 'setSpineLipSyncWithEngine',
    module: '@quajs/plugin-spine',
  },
} as const

export const decorators = spineDecoratorMappings
