import { describe, expect, it } from 'vitest';

import { TintDef } from './tint';

describe('@pierre/ecs/modules/render-pixi TintDef', () => {
  it('accepts CSS colour strings and round-trips them', () => {
    for (const color of ['#ff0000', '#f00', 'red', 'rgb(0, 128, 255)']) {
      const tint = TintDef.deserialize({ color }, 'tint');
      expect(tint).toEqual({ color });
      expect(TintDef.serialize(tint)).toEqual({ color });
    }
  });

  it('rejects an unreadable colour at definition, naming the field', () => {
    expect(() => TintDef.deserialize({ color: 'not a colour' }, 'tint')).toThrow(/tint\.color/);
    expect(() => TintDef.deserialize({ color: '' }, 'tint')).toThrow(/tint\.color/);
  });

  it('rejects a non-string colour or a non-object value', () => {
    expect(() => TintDef.deserialize({ color: 0xFF0000 }, 'tint')).toThrow(/tint\.color/);
    expect(() => TintDef.deserialize(null, 'tint')).toThrow(/tint/);
  });
});
