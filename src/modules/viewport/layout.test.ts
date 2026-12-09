import type { LayoutInput } from './layout';

import { describe, expect, it } from 'vitest';

import { computeLayout } from './layout';

function layoutOf(overrides: Partial<LayoutInput>) {
  return computeLayout({
    expandAxis: 'both',
    height: 100,
    integerScale: false,
    mode: 'fit',
    parentHeight: 300,
    parentWidth: 400,
    width: 200,
    zoom: 1,
    ...overrides,
  });
}

describe('computeLayout', () => {
  it('fixed uses the design size at the zoom and ignores the parent', () => {
    expect(layoutOf({ mode: 'fixed', parentHeight: 0, parentWidth: 0, zoom: 2 }))
      .toEqual({ height: 100, left: 0, scale: 2, top: 0, width: 200 });
  });

  it('fit takes the smaller ratio and centres the canvas', () => {
    // 400/200 = 2, 300/100 = 3 → 2; the canvas is 400 × 200 in a 400 × 300 parent.
    expect(layoutOf({ mode: 'fit' })).toEqual({ height: 100, left: 0, scale: 2, top: 50, width: 200 });
  });

  it('fit with integerScale floors from 1× up and stays fractional below 1×', () => {
    expect(layoutOf({ integerScale: true, mode: 'fit', parentHeight: 1000, parentWidth: 700 }).scale).toBe(3);
    expect(layoutOf({ integerScale: true, mode: 'fit', parentHeight: 1000, parentWidth: 150 }).scale).toBe(0.75);
  });

  it('cover takes the larger ratio and overflows on one axis', () => {
    // max(2, 3) = 3 → 600 × 300 canvas in a 400 × 300 parent.
    expect(layoutOf({ mode: 'cover' })).toEqual({ height: 100, left: -100, scale: 3, top: 0, width: 200 });
  });

  it('expand grows both axes to fill the parent', () => {
    // scale 2 as fit; the width stays 200, the height grows to 300 / 2.
    expect(layoutOf({ mode: 'expand' })).toEqual({ height: 150, left: 0, scale: 2, top: 0, width: 200 });
  });

  it('expand with integerScale fills the parent at a whole scale', () => {
    const layout = layoutOf({ integerScale: true, mode: 'expand', parentHeight: 300, parentWidth: 700 });
    expect(layout.scale).toBe(3);
    expect(layout.width * layout.scale).toBeCloseTo(700);
    expect(layout.height * layout.scale).toBeCloseTo(300);
  });

  it('expand on one axis grows only that axis', () => {
    // 600 × 500 parent: scale 3 (the width limits it); only the height may grow.
    const vertical = layoutOf({ expandAxis: 'vertical', mode: 'expand', parentHeight: 500, parentWidth: 600 });
    expect(vertical.width).toBe(200);
    expect(vertical.height).toBeCloseTo(500 / 3);
    expect(vertical.top).toBe(0);
  });

  it('expand on an axis that cannot grow letterboxes the other', () => {
    // Width limits the scale to 2, so a horizontal-only expand has nothing to grow
    // and the 400 × 200 canvas sits centred in the 400 × 300 parent.
    expect(layoutOf({ expandAxis: 'horizontal', mode: 'expand' }))
      .toEqual({ height: 100, left: 0, scale: 2, top: 50, width: 200 });
  });

  it('resize turns the parent size into game units at the zoom', () => {
    expect(layoutOf({ mode: 'resize', zoom: 2 })).toEqual({ height: 150, left: 0, scale: 2, top: 0, width: 200 });
  });
});
