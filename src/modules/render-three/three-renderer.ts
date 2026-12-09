import type { ThreeRenderer } from './three-types';

/** A drawing surface size in CSS pixels, and the device pixels per CSS pixel. */
export interface RenderSize {
  /** Height in CSS pixels. */
  height: number;
  /** Device pixels per CSS pixel; `window.devicePixelRatio` on a screen. */
  pixelRatio: number;
  /** Width in CSS pixels. */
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
 * CSS pixels, so the drawing buffer is `size × pixelRatio` while the canvas
 * keeps its on-page size. Update the camera lens's `viewportW` / `viewportH`
 * from the same size.
 */
export function resizeThreeRenderer(
  renderer: ThreeRenderer,
  size: RenderSize,
  options: ResizeThreeRendererOptions = {},
): void {
  renderer.setPixelRatio(size.pixelRatio);
  renderer.setSize(size.width, size.height, options.updateStyle ?? true);
}
