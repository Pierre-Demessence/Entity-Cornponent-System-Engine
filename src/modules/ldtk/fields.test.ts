import type { LdtkFields } from './ldtk';

import { describe, expect, it } from 'vitest';

import { ldtkArrayField, ldtkField } from './fields';

const REF = { entityIid: 'e', layerIid: 'l', levelIid: 'v', worldIid: 'w' };
const TILE = { h: 16, tilesetUid: 2, w: 16, x: 32, y: 48 };

const fields: LdtkFields = {
  name: { type: 'String', value: 'Bob' },
  alive: { type: 'Bool', value: true },
  armor: { type: 'Int', value: null },
  colour: { type: 'Color', value: '#ff8000' },
  doc: { type: 'FilePath', value: 'docs/readme.md' },
  extern: { type: 'ExternEnum.Mood', value: 'Calm' },
  hp: { type: 'Int', value: 12 },
  icon: { type: 'Tile', value: TILE },
  items: { type: 'Array<LocalEnum.Item>', value: ['Knife', 'Boots'] },
  lines: { type: 'Array<Multilines>', value: ['a', 'b'] },
  loot: { type: 'LocalEnum.Item', value: 'Gem' },
  nobody: { type: 'Array<Int>', value: [] },
  notes: { type: 'Multilines', value: 'one\ntwo' },
  patrol: { type: 'Array<Point>', value: [{ cx: 1, cy: 2 }, { cx: 3, cy: 4 }] },
  speed: { type: 'Float', value: 1.5 },
  spot: { type: 'Point', value: { cx: 4, cy: 5 } },
  target: { type: 'EntityRef', value: REF },
  unsetArray: { type: 'Array<Int>', value: null },
  unsetPoint: { type: 'Point', value: null },
  unsetRef: { type: 'EntityRef', value: null },
  unsetText: { type: 'String', value: null },
};

describe('ldtkField', () => {
  it('returns the typed value of each kind', () => {
    expect(ldtkField(fields, 'hp', 'Int')).toBe(12);
    expect(ldtkField(fields, 'speed', 'Float')).toBe(1.5);
    expect(ldtkField(fields, 'name', 'String')).toBe('Bob');
    expect(ldtkField(fields, 'alive', 'Bool')).toBe(true);
    expect(ldtkField(fields, 'colour', 'Color')).toBe('#ff8000');
    expect(ldtkField(fields, 'spot', 'Point')).toEqual({ cx: 4, cy: 5 });
    expect(ldtkField(fields, 'target', 'EntityRef')).toEqual(REF);
    expect(ldtkField(fields, 'doc', 'FilePath')).toBe('docs/readme.md');
    expect(ldtkField(fields, 'icon', 'Tile')).toEqual(TILE);
  });

  it('reads Multilines as String and both enum families as Enum', () => {
    expect(ldtkField(fields, 'notes', 'String')).toBe('one\ntwo');
    expect(ldtkField(fields, 'loot', 'Enum')).toBe('Gem');
    expect(ldtkField(fields, 'extern', 'Enum')).toBe('Calm');
  });

  it('returns null when the editor left the field empty', () => {
    expect(ldtkField(fields, 'armor', 'Int')).toBeNull();
    expect(ldtkField(fields, 'unsetText', 'String')).toBeNull();
    expect(ldtkField(fields, 'unsetPoint', 'Point')).toBeNull();
    expect(ldtkField(fields, 'unsetRef', 'EntityRef')).toBeNull();
  });

  it('throws naming the field when it is missing', () => {
    expect(() => ldtkField(fields, 'mana', 'Int')).toThrow('ldtk: field \'mana\' not found (expected Int)');
  });

  it('throws naming both kinds when the field is of another kind', () => {
    expect(() => ldtkField(fields, 'hp', 'String')).toThrow('ldtk: field \'hp\' is Int, not String');
    expect(() => ldtkField(fields, 'speed', 'Int')).toThrow('ldtk: field \'speed\' is Float, not Int');
    expect(() => ldtkField(fields, 'loot', 'String')).toThrow('ldtk: field \'loot\' is LocalEnum.Item, not String');
    expect(() => ldtkField(fields, 'name', 'Enum')).toThrow('ldtk: field \'name\' is String, not Enum');
  });

  it('throws on an array field, naming the array type', () => {
    expect(() => ldtkField(fields, 'items', 'Enum')).toThrow('ldtk: field \'items\' is Array<LocalEnum.Item>, not Enum');
  });

  it('throws when the stored value does not fit its kind', () => {
    const bad: LdtkFields = {
      count: { type: 'Int', value: 1.5 },
      spot: { type: 'Point', value: { cx: 1 } },
      tile: { type: 'Tile', value: 'x' },
    };
    expect(() => ldtkField(bad, 'count', 'Int')).toThrow('ldtk: field \'count\' has a malformed Int value');
    expect(() => ldtkField(bad, 'spot', 'Point')).toThrow('malformed Point');
    expect(() => ldtkField(bad, 'tile', 'Tile')).toThrow('malformed Tile');
  });
});

describe('ldtkArrayField', () => {
  it('returns the typed elements', () => {
    expect(ldtkArrayField(fields, 'items', 'Enum')).toEqual(['Knife', 'Boots']);
    expect(ldtkArrayField(fields, 'patrol', 'Point')).toEqual([{ cx: 1, cy: 2 }, { cx: 3, cy: 4 }]);
    expect(ldtkArrayField(fields, 'lines', 'String')).toEqual(['a', 'b']);
  });

  it('returns [] for an empty array and null for an empty field', () => {
    expect(ldtkArrayField(fields, 'nobody', 'Int')).toEqual([]);
    expect(ldtkArrayField(fields, 'unsetArray', 'Int')).toBeNull();
  });

  it('does not mistake an inherited property for a field', () => {
    expect(() => ldtkField(fields, 'constructor', 'Int')).toThrow('ldtk: field \'constructor\' not found');
  });

  it('throws naming the field when it is missing', () => {
    expect(() => ldtkArrayField(fields, 'mana', 'Int')).toThrow('ldtk: field \'mana\' not found (expected Array<Int>)');
  });

  it('throws naming both kinds when the elements are of another kind', () => {
    expect(() => ldtkArrayField(fields, 'items', 'Int')).toThrow('ldtk: field \'items\' is Array<LocalEnum.Item>, not Array<Int>');
    expect(() => ldtkArrayField(fields, 'patrol', 'EntityRef')).toThrow('ldtk: field \'patrol\' is Array<Point>, not Array<EntityRef>');
  });

  it('throws on a field that is not an array', () => {
    expect(() => ldtkArrayField(fields, 'hp', 'Int')).toThrow('ldtk: field \'hp\' is Int, not Array<Int>');
  });

  it('returns an unset element as null', () => {
    const cells: LdtkFields = { cells: { type: 'Array<Point>', value: [{ cx: 1, cy: 2 }, null] } };
    expect(ldtkArrayField(cells, 'cells', 'Point')).toEqual([{ cx: 1, cy: 2 }, null]);
  });

  it('throws when an element does not fit its kind', () => {
    const bad: LdtkFields = { cells: { type: 'Array<Point>', value: [{ cx: 1, cy: 2 }, 'x'] } };
    expect(() => ldtkArrayField(bad, 'cells', 'Point')).toThrow('ldtk: field \'cells\' has a malformed Array<Point> value');
  });
});
