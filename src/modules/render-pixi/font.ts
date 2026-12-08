import type { Text } from 'pixi.js';

import { CanvasTextMetrics, fontStringFromTextStyle } from 'pixi.js';

/** The parts of a canvas `font` string `PixiRenderer` understands. */
export interface ParsedFont {
  family: string;
  /** Size in pixels. */
  size: number;
  style: 'italic' | 'normal';
  /** `'bold'` or a hundred weight (`'100'` to `'900'`); `undefined` for the normal weight. */
  weight: string | undefined;
}

// [italic] [bold|<weight>] <n>px <family>
const FONT = /^\s*(italic\s+)?(bold\s+|[1-9]00\s+)?(\d+(?:\.\d+)?|\.\d+)px\s+(\S.*)$/;

/** Where the baseline sits when the font cannot be measured (jsdom, no canvas): a typical ascent share of the line box. */
const FALLBACK_ALPHABETIC = 0.8;

/**
 * Reads a canvas `font` string of the form `[italic] [bold|<weight>] <n>px
 * <family>`; `undefined` for anything else (`12px/1.6 ui-monospace`, `small-caps
 * 12px serif`, a size in `em`, an empty string).
 */
export function parseFont(font: string): ParsedFont | undefined {
  const match = FONT.exec(font);
  if (match === null)
    return undefined;
  const size = Number(match[3]);
  if (!(size > 0))
    return undefined;
  const weight = match[2]?.trim();
  return {
    family: match[4]!.trim(),
    size,
    style: match[1] === undefined ? 'normal' : 'italic',
    weight: weight === '' ? undefined : weight,
  };
}

/** PixiJS `anchor.x` for a canvas `textAlign`: Canvas places the text relative to the draw origin, PixiJS relative to the anchor. */
export function alignAnchor(align: CanvasTextAlign | undefined): number {
  switch (align) {
    case 'center': return 0.5;
    case 'end':
    case 'right': return 1;
    default: return 0;
  }
}

/**
 * PixiJS `anchor.y` for a canvas `textBaseline`. PixiJS's text box is `ascent +
 * descent` high plus the stroke width, with the alphabetic baseline at the
 * font's measured ascent. Canvas places `top`, `middle`, `bottom`, `hanging`
 * and `ideographic` from the em square, which differs from that box by a pixel
 * or two, so the box is shifted by the canvas's offset. Where the
 * metrics cannot be read (no canvas), `top` and `hanging` fall back to the top
 * of the box, `middle` to its middle and `bottom` and `ideographic` to its
 * bottom.
 */
export function baselineAnchor(baseline: CanvasTextBaseline | undefined, text: Text, strokeWidth: number): number {
  const alphabetic = alphabeticAnchor(text, strokeWidth);
  if (baseline === undefined || baseline === 'alphabetic')
    return alphabetic;
  const offset = baselineOffset(baseline, fontStringFromTextStyle(text.style), text.style.fontSize);
  if (offset === undefined) {
    switch (baseline) {
      case 'top':
      case 'hanging': return 0;
      case 'middle': return 0.5;
      default: return 1;
    }
  }
  const height = boxHeight(text, strokeWidth);
  return height > 0 ? alphabetic - offset / height : alphabetic;
}

/**
 * A 2D context to read font metrics from, or `undefined` when there is none. Made
 * per call, never kept: the text is rebuilt only when its renderable changes, and
 * nothing stale outlives a test or a changed environment.
 */
function metricsContext(): CanvasRenderingContext2D | undefined {
  try {
    return typeof document === 'undefined' ? undefined : document.createElement('canvas').getContext('2d') ?? undefined;
  }
  catch {
    return undefined;
  }
}

/**
 * How far below the draw origin the alphabetic baseline sits for a canvas
 * `textBaseline`. Canvas measures `top`, `middle` and `bottom` on the font's em
 * square (`fontSize` high, with the font's descent below the baseline), so
 * `top` puts the baseline `fontSize - descent` below the origin, `bottom` a
 * descent above it and `middle` halfway between. `undefined` when the browser
 * gives no font metrics.
 */
function baselineOffset(baseline: CanvasTextBaseline, font: string, fontSize: number): number | undefined {
  const context = metricsContext();
  if (context === undefined)
    return undefined;
  context.font = font;
  const m = context.measureText('M');
  const descent = m.fontBoundingBoxDescent;
  if (typeof descent !== 'number')
    return undefined;
  switch (baseline) {
    case 'top': return fontSize - descent;
    case 'middle': return (fontSize - 2 * descent) / 2;
    case 'bottom': return -descent;
    case 'hanging': return typeof m.hangingBaseline === 'number' ? m.hangingBaseline : undefined;
    case 'ideographic': return typeof m.ideographicBaseline === 'number' ? m.ideographicBaseline : undefined;
    default: return 0;
  }
}

/** PixiJS's text box height for the style: the measured font height plus the stroke width. */
function boxHeight(text: Text, strokeWidth: number): number {
  try {
    const metrics = CanvasTextMetrics.measureFont(fontStringFromTextStyle(text.style));
    return metrics.fontSize > 0 ? metrics.fontSize + strokeWidth : 0;
  }
  catch {
    return 0;
  }
}

function alphabeticAnchor(text: Text, strokeWidth: number): number {
  try {
    const metrics = CanvasTextMetrics.measureFont(fontStringFromTextStyle(text.style));
    // PixiJS itself falls back to a box that is all ascent when the font measures empty.
    if (metrics.fontSize <= 0)
      return 1;
    return (metrics.ascent + strokeWidth / 2) / (metrics.fontSize + strokeWidth);
  }
  catch {
    return FALLBACK_ALPHABETIC;
  }
}
