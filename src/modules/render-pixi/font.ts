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
 * PixiJS `anchor.y` for a canvas `textBaseline`. `alphabetic` (Canvas's
 * default) sits at the font's measured ascent within PixiJS's text box, which
 * is `ascent + descent` high plus the stroke width; `hanging` is placed at the
 * top and `ideographic` at the bottom of that box.
 */
export function baselineAnchor(baseline: CanvasTextBaseline | undefined, text: Text, strokeWidth: number): number {
  switch (baseline) {
    case 'top':
    case 'hanging': return 0;
    case 'middle': return 0.5;
    case 'bottom':
    case 'ideographic': return 1;
    default: return alphabeticAnchor(text, strokeWidth);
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
