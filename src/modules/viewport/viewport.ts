import type { ExpandAxis, Layout, ScaleMode } from './layout';

import { computeLayout } from './layout';

/** Options for {@link createViewport}. */
export interface ViewportOptions {
  /**
   * How the backing store relates to the canvas. `'device'` (default) gives it
   * one pixel per device pixel, so shapes and text stay sharp; `'design'` gives
   * it `width × height` pixels and lets the browser scale it, which suits
   * pixel art and code that writes a design-size buffer with `putImageData`.
   */
  backing?: 'design' | 'device';
  /**
   * An existing canvas to size, left where the page put it. Omitted: the
   * viewport creates one and appends it to `parent`.
   */
  canvas?: HTMLCanvasElement;
  /** Only for `expand`: which axes may grow past the design size. Default `'both'`. */
  expandAxis?: ExpandAxis;
  /** Design height, game units; `> 0`. */
  height: number;
  /** `fit` and `expand`: floor the scale to a whole number once it reaches 1×. Default `false`. */
  integerScale?: boolean;
  /** Cap on the pixel ratio the backing store follows. Default: none. */
  maxPixelRatio?: number;
  /** How the design size maps onto the parent. Default `'fixed'`. */
  mode?: ScaleMode;
  /**
   * The element the canvas lives in. Every mode but `fixed` measures it, and
   * then it needs a positioned box (`position: relative`) with a size of its own.
   */
  parent: HTMLElement;
  /** Sets `image-rendering: pixelated` on the canvas. Default `false`. */
  pixelArt?: boolean;
  /**
   * Backing pixels per CSS pixel. Default: the page's `window.devicePixelRatio`,
   * tracked as it changes. An explicit value stops the tracking.
   */
  pixelRatio?: number;
  /** Design width, game units; `> 0`. */
  width: number;
  /** CSS pixels per game unit, read by `fixed` and `resize` only. Default `1`. */
  zoom?: number;
}

/** A sized game canvas: see {@link createViewport}. */
export interface Viewport {
  /** The canvas it sizes. */
  readonly canvas: HTMLCanvasElement;
  /** Visible height, game units. */
  readonly height: number;
  /** Backing pixels per CSS pixel. */
  readonly pixelRatio: number;
  /** Backing pixels per game unit. */
  readonly resolution: number;
  /** CSS pixels per game unit: the CSS size is `width · scale` by `height · scale`. */
  readonly scale: number;
  /** Visible width, game units. */
  readonly width: number;
  /** Stops all tracking and removes the canvas when the viewport created it. */
  dispose: () => void;
  /** Subscribe to layout changes; returns the unsubscribe. */
  onResize: (listener: (viewport: Viewport) => void) => () => void;
  /**
   * Client coordinates to game units. A bound property, so it can be passed
   * detached, as `PointerProvider`'s `project` option calls it.
   */
  readonly projectPointer: (ev: { clientX: number; clientY: number }) => { x: number; y: number };
  /** Re-measure the parent and re-read the pixel ratio now. */
  refresh: () => void;
}

function requirePositive(name: string, value: number): void {
  if (!Number.isFinite(value) || value <= 0)
    throw new RangeError(`createViewport: ${name} must be a positive finite number, got ${value}`);
}

function devicePixelRatioOrOne(): number {
  const ratio = typeof window === 'undefined' ? 1 : window.devicePixelRatio;
  return Number.isFinite(ratio) && ratio > 0 ? ratio : 1;
}

/**
 * Create the game canvas and keep it sized: a scale mode, a backing store that
 * matches the screen's pixel density, resize tracking, and a pointer
 * projection into game units. Lays out synchronously, so the canvas is ready
 * to draw on when this returns.
 *
 * Game code draws in game units (`width × height`); the renderer scales its
 * context by `resolution` once per frame. Listeners from `onResize` run after
 * the backing store is rewritten, which clears it, so they redraw whatever
 * they keep.
 *
 * @example
 * ```ts
 * const vp = createViewport({ parent: stage, width: 800, height: 600, mode: 'fit' });
 * const ctx = vp.canvas.getContext('2d')!;
 * ctx.setTransform(vp.resolution, 0, 0, vp.resolution, 0, 0);
 * ```
 */
export function createViewport(options: ViewportOptions): Viewport {
  const { height, maxPixelRatio, parent, pixelRatio: explicitPixelRatio, width } = options;
  const mode = options.mode ?? 'fixed';
  const zoom = options.zoom ?? 1;
  const expandAxis = options.expandAxis ?? 'both';
  const integerScale = options.integerScale ?? false;
  const backing = options.backing ?? 'device';

  requirePositive('width', width);
  requirePositive('height', height);
  requirePositive('zoom', zoom);
  if (explicitPixelRatio !== undefined)
    requirePositive('pixelRatio', explicitPixelRatio);
  if (maxPixelRatio !== undefined)
    requirePositive('maxPixelRatio', maxPixelRatio);

  const measures = mode !== 'fixed';
  const createdCanvas = options.canvas === undefined;
  const canvas = options.canvas ?? parent.ownerDocument.createElement('canvas');
  if (createdCanvas)
    parent.append(canvas);
  if (options.pixelArt)
    canvas.style.imageRendering = 'pixelated';

  const listeners = new Set<(viewport: Viewport) => void>();
  const warned = new Set<string>();
  let disposed = false;
  let applied = false;
  // Until the parent measures non-empty, the canvas shows the design size as is.
  let layout: Layout = { height, left: 0, scale: 1, top: 0, width };
  let pixelRatio = 1;
  let resolution = 1;
  let resizeObserver: ResizeObserver | null = null;
  let disarmPixelRatio: (() => void) | null = null;

  const viewport: Viewport = {
    canvas,
    refresh: relayout,
    dispose() {
      if (disposed)
        return;
      disposed = true;
      resizeObserver?.disconnect();
      disarmPixelRatio?.();
      listeners.clear();
      if (createdCanvas)
        canvas.remove();
    },
    get height() {
      return layout.height;
    },
    onResize(listener) {
      if (disposed)
        return () => {};
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
    get pixelRatio() {
      return pixelRatio;
    },
    projectPointer(ev) {
      const rect = canvas.getBoundingClientRect();
      const localX = ev.clientX - rect.left;
      const localY = ev.clientY - rect.top;
      // A hidden canvas has no rect to divide by; the scale stands in for it.
      if (rect.width > 0 && rect.height > 0)
        return { x: localX * (layout.width / rect.width), y: localY * (layout.height / rect.height) };
      return { x: localX / layout.scale, y: localY / layout.scale };
    },
    get resolution() {
      return resolution;
    },
    get scale() {
      return layout.scale;
    },
    get width() {
      return layout.width;
    },
  };

  function warnOnce(key: string, message: string): void {
    if (import.meta.env.DEV && !warned.has(key)) {
      warned.add(key);
      console.warn(`[viewport] ${message}`);
    }
  }

  function currentPixelRatio(): number {
    const ratio = explicitPixelRatio ?? devicePixelRatioOrOne();
    return maxPixelRatio === undefined ? ratio : Math.min(ratio, maxPixelRatio);
  }

  function measure(): Layout {
    const parentWidth = parent.clientWidth;
    const parentHeight = parent.clientHeight;
    if (!(parentWidth > 0 && parentHeight > 0)) {
      warnOnce('empty-parent', 'the parent measures 0 × 0, so the canvas keeps its last size; give the parent a size (and `position: relative`)');
      return layout;
    }
    return computeLayout({ expandAxis, height, integerScale, mode, parentHeight, parentWidth, width, zoom });
  }

  function writeStyle(cssWidth: number, cssHeight: number): void {
    const { style } = canvas;
    style.width = `${cssWidth}px`;
    style.height = `${cssHeight}px`;
    if (measures) {
      style.position = 'absolute';
      style.left = `${layout.left}px`;
      style.top = `${layout.top}px`;
    }
  }

  function relayout(): void {
    if (disposed)
      return;
    const nextRatio = currentPixelRatio();
    const nextLayout = measures ? measure() : computeLayout({ expandAxis, height, integerScale, mode, parentHeight: 0, parentWidth: 0, width, zoom });
    const changed = !applied
      || nextRatio !== pixelRatio
      || nextLayout.width !== layout.width
      || nextLayout.height !== layout.height
      || nextLayout.scale !== layout.scale
      || nextLayout.left !== layout.left
      || nextLayout.top !== layout.top;
    if (!changed)
      return;

    layout = nextLayout;
    pixelRatio = nextRatio;
    const cssWidth = layout.width * layout.scale;
    const cssHeight = layout.height * layout.scale;
    writeStyle(cssWidth, cssHeight);
    const backingWidth = Math.max(1, Math.round(backing === 'design' ? layout.width : cssWidth * pixelRatio));
    const backingHeight = Math.max(1, Math.round(backing === 'design' ? layout.height : cssHeight * pixelRatio));
    resolution = backing === 'design' ? 1 : layout.scale * pixelRatio;
    // Writing either dimension clears the canvas, so only write what changed.
    if (canvas.width !== backingWidth)
      canvas.width = backingWidth;
    if (canvas.height !== backingHeight)
      canvas.height = backingHeight;

    if (!applied) {
      applied = true;
      return;
    }
    for (const listener of [...listeners]) {
      // An earlier listener may have disposed the viewport or unsubscribed this one.
      if (disposed || !listeners.has(listener))
        break;
      try {
        listener(viewport);
      }
      catch (error) {
        console.error('[viewport] an onResize listener threw', error);
      }
    }
  }

  /** Watch for the pixel ratio leaving its current value, then re-arm on the new one. */
  function armPixelRatio(): void {
    if (explicitPixelRatio !== undefined || typeof window === 'undefined' || typeof window.matchMedia !== 'function')
      return;
    const query = window.matchMedia(`(resolution: ${window.devicePixelRatio}dppx)`);
    const onChange = (): void => {
      query.removeEventListener('change', onChange);
      armPixelRatio();
      relayout();
    };
    query.addEventListener('change', onChange);
    disarmPixelRatio = () => query.removeEventListener('change', onChange);
  }

  if (measures && import.meta.env.DEV && getComputedStyle(parent).position === 'static')
    warnOnce('static-parent', 'the parent is statically positioned, so the canvas is placed against an ancestor; give the parent `position: relative`');

  relayout();

  if (measures && typeof ResizeObserver !== 'undefined') {
    resizeObserver = new ResizeObserver(relayout);
    resizeObserver.observe(parent);
  }
  armPixelRatio();
  return viewport;
}
