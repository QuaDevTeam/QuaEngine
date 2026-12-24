//! Font metrics for projections that lay out text before it is drawn.
use crate::render_graph::TextDrawParams;

/// One line of text in its font, in logical units.
#[derive(Clone, Copy, Debug, PartialEq)]
pub struct TextLineMetrics {
    /// The advance of the text, with letter spacing after every cluster.
    pub width: f64,
    pub ascent: f64,
    /// Below the baseline, positive.
    pub descent: f64,
    /// The height of a line with CSS `line-height: normal`.
    pub normal_height: f64,
}

/// Measures with the fonts a renderer has loaded; never writes engine state.
/// Both answers are `None` while there is no font to measure with.
pub trait TextMeasurer {
    /// The height of an inline paragraph wrapped in `width`.
    fn paragraph_height(&self, text: &TextDrawParams, width: f64) -> Option<f64>;

    /// The text of these params on one line. Ignores padding and line height.
    fn line(&self, text: &TextDrawParams) -> Option<TextLineMetrics>;
}

/// A renderer without fonts.
pub struct NoFonts;

impl TextMeasurer for NoFonts {
    fn paragraph_height(&self, _: &TextDrawParams, _: f64) -> Option<f64> {
        None
    }

    fn line(&self, _: &TextDrawParams) -> Option<TextLineMetrics> {
        None
    }
}
