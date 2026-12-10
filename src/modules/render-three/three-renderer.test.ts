import type { Viewport } from '../viewport';

import { describe, expect, it } from 'vitest';

import { resizeThreeRenderer } from './three-renderer';

function recordingRenderer(): { calls: unknown[][]; renderer: { setPixelRatio: (v: number) => void; setSize: (w: number, h: number, s?: boolean) => void } } {
  const calls: unknown[][] = [];
  return {
    calls,
    renderer: {
      setPixelRatio: (value) => { calls.push(['setPixelRatio', value]); },
      setSize: (...args) => { calls.push(['setSize', ...args]); },
    },
  };
}

describe('resizeThreeRenderer', () => {
  it('sets the pixel ratio, then the CSS size, writing the canvas style', () => {
    const { calls, renderer } = recordingRenderer();
    resizeThreeRenderer(renderer, { height: 540, pixelRatio: 2, width: 960 });
    expect(calls).toEqual([['setPixelRatio', 2], ['setSize', 960, 540, true]]);
  });

  it('leaves the CSS size alone with updateStyle: false', () => {
    const { calls, renderer } = recordingRenderer();
    resizeThreeRenderer(renderer, { height: 540, pixelRatio: 1.5, width: 960 }, { updateStyle: false });
    expect(calls).toEqual([['setPixelRatio', 1.5], ['setSize', 960, 540, false]]);
  });

  it('takes the CSS size as width × scale, so a viewport fits as it is', () => {
    const { calls, renderer } = recordingRenderer();
    resizeThreeRenderer(renderer, { height: 300, pixelRatio: 2, scale: 1.5, width: 400 }, { updateStyle: false });
    expect(calls).toEqual([['setPixelRatio', 2], ['setSize', 600, 450, false]]);
  });

  it('accepts a modules/viewport Viewport as the size', () => {
    const { calls, renderer } = recordingRenderer();
    const viewport = { height: 300, pixelRatio: 2, scale: 1.5, width: 400 } as Viewport;
    resizeThreeRenderer(renderer, viewport, { updateStyle: false });
    expect(calls).toEqual([['setPixelRatio', 2], ['setSize', 600, 450, false]]);
  });
});
