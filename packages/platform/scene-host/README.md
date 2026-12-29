# @quajs/scene-host

Platform-neutral native scene host interfaces for `@quajs/renderer-scene`. `SceneHost` (`SceneRuntimeHostBundle`) composes 13 sub-host domains—7 required (`runtime`, `nodes` including container layout and `measureText` width/baseline metrics, `assets`, `audio` including 3D/HRTF listener and track placement, room acoustics, and live audio effect chains, `storage`, `input` including pointer button, two-axis wheel, and keyboard modifier metadata, and `scheduler`) plus 6 optional (`fonts`, `capture`, `live2d`, `spine`, `embed`, and `capabilities`). This package contains TypeScript types only, with no bootstrap or game state.

`@quajs/cocos-host` re-exports the same interfaces under Cocos names, `@quajs/godot-host` implements them with native Godot nodes, and `@quajs/unity-host` implements them for Unity uGUI. Declare optional capabilities accurately so shared feature plugins can warn once or fall back when a capability is absent.
