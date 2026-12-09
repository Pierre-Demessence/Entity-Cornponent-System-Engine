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
});
