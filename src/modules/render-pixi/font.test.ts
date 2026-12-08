import { CanvasTextMetrics, Text } from 'pixi.js';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { baselineAnchor, parseFont } from './font';

describe('@pierre/ecs/modules/render-pixi parseFont', () => {
  it('reads the size and family', () => {
    expect(parseFont('16px sans')).toEqual({ family: 'sans', size: 16, style: 'normal', weight: undefined });
    expect(parseFont('  8.5px   monospace  ')).toEqual({ family: 'monospace', size: 8.5, style: 'normal', weight: undefined });
  });

  it('reads the style and weight', () => {
    expect(parseFont('italic 12px serif')).toMatchObject({ style: 'italic', weight: undefined });
    expect(parseFont('bold 12px serif')).toMatchObject({ style: 'normal', weight: 'bold' });
    expect(parseFont('italic 700 30px system-ui')).toMatchObject({ family: 'system-ui', size: 30, style: 'italic', weight: '700' });
  });

  it('keeps a quoted, comma separated family whole', () => {
    expect(parseFont('12px "Press Start 2P", monospace')?.family).toBe('"Press Start 2P", monospace');
  });

  it.each(['', '12px', 'bold', '12px/1.6 ui-monospace', 'small-caps 12px serif', '1em serif', '650 12px serif', 'bold italic 12px serif', '0px serif'])(
    'rejects %j',
    (font) => {
      expect(parseFont(font)).toBeUndefined();
    },
  );
});

describe('@pierre/ecs/modules/render-pixi baselineAnchor', () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  const text = (): Text => new Text({ style: { fontFamily: 'sans', fontSize: 14 }, text: 'x' });

  it('falls back to the box edges where the canvas gives no font metrics', () => {
    vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(null);
    const t = text();
    expect([undefined, 'alphabetic'].map(b => baselineAnchor(b as CanvasTextBaseline | undefined, t, 0)).every(a => a > 0 && a <= 1)).toBe(true);
    expect((['top', 'hanging', 'middle', 'bottom', 'ideographic'] as const).map(b => baselineAnchor(b, t, 0))).toEqual([0, 0, 0.5, 1, 1]);
  });

  it('shifts the box by the canvas metrics: top a font ascent below the origin, bottom a descent above', () => {
    // PixiJS's box is 13 high with the baseline 10 down; the canvas, for a 14 px font, says descent 3, hanging 10.4, ideographic -3,
    // and puts the baseline 11 below a `top` origin (the em square) and 4 below a `middle` one.
    vi.spyOn(CanvasTextMetrics, 'measureFont').mockReturnValue({ ascent: 10, descent: 3, fontSize: 13 });
    vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue({
      font: '',
      measureText: () => ({ fontBoundingBoxAscent: 13, fontBoundingBoxDescent: 3, hangingBaseline: 10.4, ideographicBaseline: -3 }),
    } as never);
    const t = text();
    const at = (b: CanvasTextBaseline, stroke = 0): number => baselineAnchor(b, t, stroke);
    expect(at('alphabetic')).toBeCloseTo(10 / 13, 10);
    expect(at('top')).toBeCloseTo((10 - 11) / 13, 10);
    expect(at('middle')).toBeCloseTo((10 - 4) / 13, 10);
    expect(at('bottom')).toBeCloseTo((10 + 3) / 13, 10);
    expect(at('hanging')).toBeCloseTo((10 - 10.4) / 13, 10);
    expect(at('ideographic')).toBeCloseTo((10 + 3) / 13, 10);
    // The stroke widens the box and moves the baseline down by half of it.
    expect(at('top', 2)).toBeCloseTo((11 - 11) / 15, 10);
  });
});
