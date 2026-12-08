import { describe, expect, it } from 'vitest';

import { parseFont } from './font';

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
