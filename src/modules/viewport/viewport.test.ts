import type { Viewport, ViewportOptions } from './viewport';

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { createViewport } from './viewport';

/** A resize observer the test fires by hand. */
class FakeResizeObserver {
  readonly callback: () => void;
  disconnected = false;
  static instances: FakeResizeObserver[] = [];
  constructor(callback: () => void) {
    this.callback = callback;
    FakeResizeObserver.instances.push(this);
  }

  disconnect(): void {
    this.disconnected = true;
  }

  observe(): void {}
  unobserve(): void {}
}

/** A `matchMedia` result the test fires by hand. */
class FakeMediaQuery {
  listeners = new Set<() => void>();
  readonly media: string;
  constructor(media: string) {
    this.media = media;
  }

  addEventListener(_type: string, listener: () => void): void {
    this.listeners.add(listener);
  }

  fire(): void {
    for (const listener of [...this.listeners]) listener();
  }

  removeEventListener(_type: string, listener: () => void): void {
    this.listeners.delete(listener);
  }
}

let queries: FakeMediaQuery[];

function setDevicePixelRatio(value: number): void {
  Object.defineProperty(window, 'devicePixelRatio', { configurable: true, value });
}

/** Fire the live pixel-ratio query, as the browser does when the ratio leaves it. */
function changeDevicePixelRatio(value: number): void {
  setDevicePixelRatio(value);
  queries.at(-1)!.fire();
}

function fireResizeObservers(): void {
  for (const observer of FakeResizeObserver.instances) observer.callback();
}

interface Stage {
  parent: HTMLElement;
  resize: (w: number, h: number) => void;
}

function makeStage(w: number, h: number): Stage {
  const parent = document.createElement('div');
  parent.style.position = 'relative';
  let size = { h, w };
  Object.defineProperty(parent, 'clientWidth', { configurable: true, get: () => size.w });
  Object.defineProperty(parent, 'clientHeight', { configurable: true, get: () => size.h });
  document.body.append(parent);
  return {
    parent,
    resize(nextW, nextH) {
      size = { h: nextH, w: nextW };
      fireResizeObservers();
    },
  };
}

function make(options: Partial<ViewportOptions> & { parent: HTMLElement }): Viewport {
  return createViewport({ height: 100, width: 200, ...options });
}

beforeEach(() => {
  queries = [];
  FakeResizeObserver.instances = [];
  vi.stubGlobal('ResizeObserver', FakeResizeObserver);
  window.matchMedia = ((media: string) => {
    const query = new FakeMediaQuery(media);
    queries.push(query);
    return query;
  }) as unknown as typeof window.matchMedia;
  setDevicePixelRatio(2);
});

afterEach(() => {
  document.body.replaceChildren();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  // @ts-expect-error -- removing the stub so the next test starts without one
  delete window.matchMedia;
});

describe('fixed mode', () => {
  it('sizes the CSS box at the zoom and the backing store at the pixel ratio', () => {
    const { parent } = makeStage(0, 0);
    const vp = make({ parent, zoom: 1.5 });
    expect(vp.canvas.style.width).toBe('300px');
    expect(vp.canvas.style.height).toBe('150px');
    expect(vp.canvas.width).toBe(600);
    expect(vp.canvas.height).toBe(300);
    expect([vp.width, vp.height, vp.scale, vp.pixelRatio, vp.resolution]).toEqual([200, 100, 1.5, 2, 3]);
  });

  it('does not measure the parent or observe it, and leaves placement to the page', () => {
    const { parent } = makeStage(0, 0);
    const vp = make({ parent });
    expect(FakeResizeObserver.instances).toHaveLength(0);
    expect(vp.canvas.style.position).toBe('');
  });

  it('creates the canvas in the parent unless one is adopted', () => {
    const { parent } = makeStage(10, 10);
    const created = make({ parent });
    expect(created.canvas.parentElement).toBe(parent);
    const adopted = document.createElement('canvas');
    const vp = make({ canvas: adopted, parent });
    expect(vp.canvas).toBe(adopted);
    expect(adopted.parentElement).toBeNull();
  });
});

describe('measuring modes', () => {
  it('fit centres the canvas with bars around it', () => {
    const { parent } = makeStage(400, 300);
    const vp = make({ mode: 'fit', parent });
    const { style } = vp.canvas;
    expect([style.position, style.left, style.top, style.width, style.height]).toEqual(['absolute', '0px', '50px', '400px', '200px']);
    expect(vp.scale).toBe(2);
    expect(vp.canvas.width).toBe(800);
  });

  it('cover overflows on one axis', () => {
    const { parent } = makeStage(400, 300);
    const vp = make({ mode: 'cover', parent });
    expect([vp.scale, vp.canvas.style.left, vp.canvas.style.width]).toEqual([3, '-100px', '600px']);
  });

  it('expand grows the visible area to fill the parent', () => {
    const { parent } = makeStage(400, 300);
    const vp = make({ mode: 'expand', parent });
    expect([vp.width, vp.height, vp.scale]).toEqual([200, 150, 2]);
    expect([vp.canvas.style.width, vp.canvas.style.height]).toEqual(['400px', '300px']);
  });

  it('resize turns the parent size into game units', () => {
    const { parent } = makeStage(400, 300);
    const vp = make({ mode: 'resize', parent, zoom: 2 });
    expect([vp.width, vp.height, vp.scale, vp.resolution]).toEqual([200, 150, 2, 4]);
  });

  it('design backing keeps the backing store at the visible game size', () => {
    const { parent } = makeStage(400, 300);
    const vp = make({ backing: 'design', mode: 'fit', parent, pixelArt: true });
    expect([vp.canvas.width, vp.canvas.height, vp.resolution]).toEqual([200, 100, 1]);
    expect(vp.canvas.style.imageRendering).toBe('pixelated');
  });

  it('integerScale floors the fit scale', () => {
    const { parent } = makeStage(700, 1000);
    expect(make({ integerScale: true, mode: 'fit', parent }).scale).toBe(3);
  });
});

describe('resize tracking', () => {
  it('relayouts, rewrites the backing store and calls listeners in that order', () => {
    const stage = makeStage(400, 300);
    const vp = make({ mode: 'fit', parent: stage.parent });
    const seen: number[] = [];
    vp.onResize((v) => {
      seen.push(v.canvas.width, v.scale);
    });
    stage.resize(800, 600);
    expect(seen).toEqual([1600, 4]);
  });

  it('does not call listeners or touch the backing store when nothing changed', () => {
    const stage = makeStage(400, 300);
    const vp = make({ mode: 'fit', parent: stage.parent });
    const listener = vi.fn();
    vp.onResize(listener);
    const widthSetter = vi.spyOn(vp.canvas, 'width', 'set');
    stage.resize(400, 300);
    expect(listener).not.toHaveBeenCalled();
    expect(widthSetter).not.toHaveBeenCalled();
  });

  it('writes only the dimension that changed', () => {
    const stage = makeStage(400, 300);
    const vp = make({ mode: 'resize', parent: stage.parent });
    const widthSetter = vi.spyOn(vp.canvas, 'width', 'set');
    const heightSetter = vi.spyOn(vp.canvas, 'height', 'set');
    stage.resize(400, 200);
    expect(widthSetter).not.toHaveBeenCalled();
    expect(heightSetter).toHaveBeenCalledTimes(1);
  });

  it('keeps running the other listeners when one throws, and reports it', () => {
    const stage = makeStage(400, 300);
    const vp = make({ mode: 'fit', parent: stage.parent });
    const error = vi.spyOn(console, 'error').mockImplementation(() => {});
    const after = vi.fn();
    vp.onResize(() => {
      throw new Error('boom');
    });
    vp.onResize(after);
    stage.resize(800, 600);
    expect(error).toHaveBeenCalledTimes(1);
    expect(after).toHaveBeenCalledTimes(1);
  });

  it('skips a listener that an earlier one unsubscribed or whose viewport it disposed', () => {
    const stage = makeStage(400, 300);
    const vp = make({ mode: 'fit', parent: stage.parent });
    const later = vi.fn();
    let offLater = (): void => {};
    vp.onResize(() => offLater());
    offLater = vp.onResize(later);
    stage.resize(800, 600);
    expect(later).not.toHaveBeenCalled();

    const last = vi.fn();
    vp.onResize(() => vp.dispose());
    vp.onResize(last);
    stage.resize(400, 300);
    expect(last).not.toHaveBeenCalled();
  });

  it('calls listeners for a layout change that leaves the backing store alone', () => {
    const stage = makeStage(400, 300);
    // A design-size backing store does not change when `cover` only shifts the canvas.
    const vp = make({ backing: 'design', mode: 'cover', parent: stage.parent });
    const listener = vi.fn();
    vp.onResize(listener);
    const widthSetter = vi.spyOn(vp.canvas, 'width', 'set');
    stage.resize(500, 300);
    expect(listener).toHaveBeenCalledTimes(1);
    expect(widthSetter).not.toHaveBeenCalled();
  });

  it('rounds the backing size of a fractional CSS size', () => {
    const { parent } = makeStage(0, 0);
    const vp = make({ parent, pixelRatio: 1.5, width: 101 });
    expect(vp.canvas.width).toBe(152); // 101 × 1.5 = 151.5
  });

  it('onResize after dispose subscribes nothing', () => {
    const { parent } = makeStage(0, 0);
    const vp = make({ parent });
    vp.dispose();
    expect(() => vp.onResize(() => {})()).not.toThrow();
  });

  it('onResize returns an unsubscribe', () => {
    const stage = makeStage(400, 300);
    const vp = make({ mode: 'fit', parent: stage.parent });
    const listener = vi.fn();
    const off = vp.onResize(listener);
    off();
    stage.resize(800, 600);
    expect(listener).not.toHaveBeenCalled();
  });

  it('follows a pixel ratio change and re-arms on the new ratio', () => {
    const { parent } = makeStage(0, 0);
    const vp = make({ parent });
    const listener = vi.fn();
    vp.onResize(listener);
    expect(queries.at(-1)!.media).toBe('(resolution: 2dppx)');
    changeDevicePixelRatio(1.5);
    expect([vp.pixelRatio, vp.canvas.width, listener.mock.calls.length]).toEqual([1.5, 300, 1]);
    expect(queries.at(-1)!.media).toBe('(resolution: 1.5dppx)');
    changeDevicePixelRatio(1);
    expect([vp.pixelRatio, vp.canvas.width]).toEqual([1, 200]);
  });
});

describe('pixel ratio options', () => {
  it('defaults to the window ratio', () => {
    const { parent } = makeStage(0, 0);
    expect(make({ parent }).pixelRatio).toBe(2);
  });

  it('maxPixelRatio caps it', () => {
    const { parent } = makeStage(0, 0);
    const vp = make({ maxPixelRatio: 1.5, parent });
    expect(vp.pixelRatio).toBe(1.5);
    changeDevicePixelRatio(3);
    expect(vp.pixelRatio).toBe(1.5);
  });

  it('an explicit ratio turns tracking off', () => {
    const { parent } = makeStage(0, 0);
    const vp = make({ parent, pixelRatio: 1 });
    expect(queries).toHaveLength(0);
    expect([vp.pixelRatio, vp.canvas.width]).toEqual([1, 200]);
  });
});

describe('projectPointer', () => {
  function withRect(vp: Viewport, rect: { height: number; left: number; top: number; width: number }): void {
    vp.canvas.getBoundingClientRect = () => ({ ...rect, bottom: 0, right: 0, x: rect.left, y: rect.top, toJSON: () => ({}) }) as DOMRect;
  }

  it('maps client coordinates to game units, letterbox offset included', () => {
    const { parent } = makeStage(400, 300);
    const vp = make({ mode: 'fit', parent });
    // The canvas is 400 × 200 at (30, 80) on the page.
    withRect(vp, { height: 200, left: 30, top: 80, width: 400 });
    expect(vp.projectPointer({ clientX: 130, clientY: 180 })).toEqual({ x: 50, y: 50 });
  });

  it('maps through the visible part of a cover canvas', () => {
    const { parent } = makeStage(400, 300);
    const vp = make({ mode: 'cover', parent });
    withRect(vp, { height: 300, left: -100, top: 0, width: 600 });
    const p = vp.projectPointer({ clientX: 0, clientY: 150 });
    expect(p.x).toBeCloseTo(100 / 3);
    expect(p.y).toBe(50);
  });

  it('works detached', () => {
    const { parent } = makeStage(0, 0);
    const vp = make({ parent });
    withRect(vp, { height: 100, left: 10, top: 10, width: 200 });
    const { projectPointer } = vp;
    expect(projectPointer({ clientX: 60, clientY: 60 })).toEqual({ x: 50, y: 50 });
  });

  it('falls back to the scale when the canvas rect is empty', () => {
    const { parent } = makeStage(0, 0);
    const vp = make({ parent, zoom: 2 });
    withRect(vp, { height: 0, left: 0, top: 0, width: 0 });
    expect(vp.projectPointer({ clientX: 100, clientY: 40 })).toEqual({ x: 50, y: 20 });
  });
});

describe('dispose', () => {
  it('stops all tracking and removes a canvas it created', () => {
    const stage = makeStage(400, 300);
    const vp = make({ mode: 'fit', parent: stage.parent });
    const listener = vi.fn();
    vp.onResize(listener);
    vp.dispose();
    stage.resize(800, 600);
    queries.at(-1)!.fire();
    vp.refresh();
    expect(listener).not.toHaveBeenCalled();
    expect(FakeResizeObserver.instances[0]!.disconnected).toBe(true);
    expect(queries.at(-1)!.listeners.size).toBe(0);
    expect(vp.canvas.isConnected).toBe(false);
  });

  it('leaves an adopted canvas in place', () => {
    const { parent } = makeStage(0, 0);
    const canvas = document.createElement('canvas');
    parent.append(canvas);
    make({ canvas, parent }).dispose();
    expect(canvas.parentElement).toBe(parent);
  });
});

describe('failures', () => {
  it.each([
    ['width', { width: 0 }],
    ['height', { height: -1 }],
    ['zoom', { zoom: Number.NaN }],
    ['pixelRatio', { pixelRatio: Number.POSITIVE_INFINITY }],
    ['maxPixelRatio', { maxPixelRatio: 0 }],
  ])('throws a RangeError for a bad %s', (_name, bad) => {
    const { parent } = makeStage(0, 0);
    expect(() => make({ parent, ...bad })).toThrow(RangeError);
  });

  it('keeps its last layout and warns once when the parent measures 0 × 0', () => {
    const stage = makeStage(400, 300);
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const vp = make({ mode: 'fit', parent: stage.parent });
    stage.resize(0, 0);
    stage.resize(0, 0);
    expect(vp.scale).toBe(2);
    expect(warn).toHaveBeenCalledTimes(1);
  });

  it('shows the design size at scale 1 while the parent is still empty', () => {
    const stage = makeStage(0, 0);
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    const vp = make({ mode: 'fit', parent: stage.parent });
    expect([vp.width, vp.height, vp.scale]).toEqual([200, 100, 1]);
    stage.resize(400, 300);
    expect(vp.scale).toBe(2);
  });

  it('warns once about a statically positioned parent', () => {
    const { parent } = makeStage(400, 300);
    parent.style.position = 'static';
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    make({ mode: 'fit', parent });
    expect(warn).toHaveBeenCalledTimes(1);
    expect(warn.mock.calls[0]![0]).toContain('position: relative');
  });

  it('lays out once and refreshes by hand without ResizeObserver or matchMedia', () => {
    vi.unstubAllGlobals();
    // @ts-expect-error -- jsdom has neither; make that explicit
    delete window.matchMedia;
    const stage = makeStage(400, 300);
    const vp = make({ mode: 'fit', parent: stage.parent });
    expect(vp.scale).toBe(2);
    Object.defineProperty(stage.parent, 'clientWidth', { get: () => 800 });
    Object.defineProperty(stage.parent, 'clientHeight', { get: () => 600 });
    vp.refresh();
    expect(vp.scale).toBe(4);
  });
});
