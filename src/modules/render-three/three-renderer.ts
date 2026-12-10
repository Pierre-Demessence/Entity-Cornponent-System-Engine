import type { ThreeRenderer } from './three-types';

/**
 * A drawing surface: its size, the CSS pixels each unit takes, and the device
 * pixels per CSS pixel. A `modules/viewport` `Viewport` fits as it is.
 */
export interface RenderSize {
  /** Height in the same units as `width`. */
  height: number;
  /** Device pixels per CSS pixel; `window.devicePixelRatio` on a screen. */
  pixelRatio: number;
  /** CSS pixels per unit of `width` and `height`. Default `1`: the size is in CSS pixels. */
  scale?: number;
  /** Width, in units of `scale` CSS pixels. */
  width: number;
}

/** Options for {@link resizeThreeRenderer}. */
export interface ResizeThreeRendererOptions {
  /**
   * Write the canvas's CSS size, as three.js does by default. Pass `false` when
   * your layout owns the canvas's CSS size.
   */
  updateStyle?: boolean;
}

/**
 * Size a three.js renderer to `size`: the pixel ratio first, then the size in
 * CSS pixels (`width × scale` by `height × scale`), so the drawing buffer is
 * that times `pixelRatio` while the canvas keeps its on-page size. Update the
 * camera lens's `viewportW` / `viewportH` from the same size.
 */
export function resizeThreeRenderer(
  renderer: ThreeRenderer,
  size: RenderSize,
  options: ResizeThreeRendererOptions = {},
): void {
  const scale = size.scale ?? 1;
  renderer.setPixelRatio(size.pixelRatio);
  renderer.setSize(size.width * scale, size.height * scale, options.updateStyle ?? true);
}
