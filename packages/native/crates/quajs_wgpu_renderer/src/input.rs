pub(crate) mod control;
pub mod event;
pub mod focus;
pub mod intent;
pub(crate) mod nodes;
pub mod pointer;

pub use event::{
    resolve_pointer_event, resolve_pointer_event_with_interaction, NativePointerButton,
    NativePointerEvent, NativePointerEventPhase, NativePointerEventResolution,
    NativePointerInteractionState, NativePointerPress,
};
pub use focus::{KeyModifiers, NativeKeyInput};
pub use intent::{
    native_renderer_intent_from_hit, native_renderer_intent_from_renderer_intent,
    renderer_intent_from_command, resolve_renderer_intent_at, RendererIntentHit,
};
pub use pointer::{resolve_pointer_intent_at, PointerIntentResolution};
pub use quaui::UiSurfaceCursor;

#[cfg(test)]
mod tests;
