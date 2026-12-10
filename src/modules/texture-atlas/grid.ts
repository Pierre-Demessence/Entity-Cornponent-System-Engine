import type { AtlasFrame } from './texture-atlas';

/** Options for {@link sliceGrid}. */
export interface SliceGridOptions {
  /**
   * Column count. Defaults to however many frames fit across `imageWidth`
   * (counting `margin` once); set it when that is wrong, e.g. a margin wider
   * than a frame, or padding on the right edge that is not a frame.
   */
  columns?: number;
  /** Number of frames to produce, counted row by row. Defaults to every cell of the grid. */
  frameCount?: number;
  /** Frame height in pixels. */
  frameHeight: number;
  /** Frame width in pixels. */
  frameWidth: number;
  /** Source-image height in pixels. */
  imageHeight: number;
  /** Source-image width in pixels. */
  imageWidth: number;
  /** Gap before the first frame, at the left and top edges, in pixels. Default 0. */
  margin?: number;
  /** Gap between adjacent frames, in pixels. Default 0. */
  spacing?: number;
  /** Key of the first frame; the rest count up from it. Default 0 (Tiled sheets start at their `firstgid`, 1). */
  startIndex?: number;
}

function requireNumber(name: string, value: number, min: number, integer: boolean): void {
  if (!Number.isFinite(value) || value < min || (integer && !Number.isInteger(value)))
    throw new Error(`sliceGrid: ${name} must be ${integer ? 'an integer' : 'a number'} >= ${min}, got ${value}.`);
}

/**
 * Cuts a sheet of equally sized frames into a frame map, row by row from the
 * top-left. Each frame is keyed by its index as a string (`'0'`, `'1'`, …), the
 * key a `sprite` renderable's `frame` takes. Pass the result to
 * `TextureAtlasRegistry.add`.
 *
 * ```ts
 * registry.add('hero', image, sliceGrid({
 *   frameHeight: 16, frameWidth: 16, imageHeight: image.height, imageWidth: image.width,
 * }));
 * ```
 *
 * @throws When a size is not positive, the image holds no frame, or
 *   `frameCount` is more than the grid holds.
 */
export function sliceGrid(options: SliceGridOptions): Record<string, AtlasFrame> {
  const { frameHeight, frameWidth, imageHeight, imageWidth, margin = 0, spacing = 0, startIndex = 0 } = options;
  requireNumber('frameWidth', frameWidth, 1, false);
  requireNumber('frameHeight', frameHeight, 1, false);
  requireNumber('imageWidth', imageWidth, 0, false);
  requireNumber('imageHeight', imageHeight, 0, false);
  requireNumber('margin', margin, 0, false);
  requireNumber('spacing', spacing, 0, false);
  requireNumber('startIndex', startIndex, 0, true);

  const columns = options.columns ?? Math.floor((imageWidth - margin + spacing) / (frameWidth + spacing));
  const rows = Math.floor((imageHeight - margin + spacing) / (frameHeight + spacing));
  if (columns < 1 || rows < 1)
    throw new Error(`sliceGrid: a ${imageWidth}x${imageHeight} image holds no ${frameWidth}x${frameHeight} frame.`);
  requireNumber('columns', columns, 1, true);

  const capacity = columns * rows;
  const count = options.frameCount ?? capacity;
  requireNumber('frameCount', count, 0, true);
  if (count > capacity)
    throw new Error(`sliceGrid: frameCount ${count} is more than the ${columns}x${rows} grid holds (${capacity}).`);

  // Null-prototype, like the parsers: keys are plain own properties.
  const frames: Record<string, AtlasFrame> = Object.create(null);
  for (let i = 0; i < count; i++) {
    frames[String(startIndex + i)] = {
      h: frameHeight,
      w: frameWidth,
      x: margin + (i % columns) * (frameWidth + spacing),
      y: margin + Math.floor(i / columns) * (frameHeight + spacing),
    };
  }
  return frames;
}
