/** How the game's design size maps onto the space its canvas lives in. */
export type ScaleMode = 'cover' | 'expand' | 'fit' | 'fixed' | 'resize';

/** Which axes `expand` may grow past the design size. */
export type ExpandAxis = 'both' | 'horizontal' | 'vertical';

/** Everything the layout depends on; the pixel ratio comes in later, for the backing store. */
export interface LayoutInput {
  expandAxis: ExpandAxis;
  /** Design height, game units. */
  height: number;
  integerScale: boolean;
  mode: ScaleMode;
  /** Parent height, CSS pixels. Read by every mode but `fixed`. */
  parentHeight: number;
  /** Parent width, CSS pixels. Read by every mode but `fixed`. */
  parentWidth: number;
  /** Design width, game units. */
  width: number;
  /** Read by `fixed` and `resize` only. */
  zoom: number;
}

/** The canvas's size in game units, its CSS scale and its place in the parent. */
export interface Layout {
  /** Height in game units; the CSS height is `height · scale`. */
  height: number;
  /** CSS pixels from the parent's left edge; only the measuring modes place the canvas. */
  left: number;
  /** CSS pixels per game unit. */
  scale: number;
  /** CSS pixels from the parent's top edge. */
  top: number;
  /** Width in game units; the CSS width is `width · scale`. */
  width: number;
}

/** Floor a scale of 1× or more to a whole number; below 1× it stays fractional so the game still fits. */
function wholeScale(scale: number): number {
  return scale >= 1 ? Math.floor(scale) : scale;
}

/**
 * Compute a {@link Layout} from the design size, the scale mode and the
 * parent's size. Pure: no DOM, so every mode is testable on numbers alone.
 */
export function computeLayout(input: LayoutInput): Layout {
  const { height, mode, parentHeight, parentWidth, width } = input;
  if (mode === 'fixed')
    return { height, left: 0, scale: input.zoom, top: 0, width };

  if (mode === 'resize') {
    const zoom = input.zoom;
    return { height: parentHeight / zoom, left: 0, scale: zoom, top: 0, width: parentWidth / zoom };
  }

  if (mode === 'cover') {
    const scale = Math.max(parentWidth / width, parentHeight / height);
    return { height, left: (parentWidth - width * scale) / 2, scale, top: (parentHeight - height * scale) / 2, width };
  }

  const fitScale = Math.min(parentWidth / width, parentHeight / height);
  const scale = input.integerScale ? wholeScale(fitScale) : fitScale;
  if (mode === 'fit')
    return { height, left: (parentWidth - width * scale) / 2, scale, top: (parentHeight - height * scale) / 2, width };

  // expand: a grown axis fills the parent exactly, so its offset is 0 rather
  // than the rounding residue of `size / scale * scale`.
  const growX = input.expandAxis !== 'vertical';
  const growY = input.expandAxis !== 'horizontal';
  return {
    height: growY ? Math.max(height, parentHeight / scale) : height,
    left: growX ? 0 : (parentWidth - width * scale) / 2,
    scale,
    top: growY ? 0 : (parentHeight - height * scale) / 2,
    width: growX ? Math.max(width, parentWidth / scale) : width,
  };
}
