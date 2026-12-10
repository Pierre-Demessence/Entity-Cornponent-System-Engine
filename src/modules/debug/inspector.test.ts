import type { ComponentDef, TagDef } from '#component-store';

import { describe, expect, it } from 'vitest';

import { simpleComponent } from '#component-store';
import { EcsWorld } from '#world';

import { formatValue, listEntities, MAX_ENTITY_ROWS } from './inspector';

const Position = simpleComponent<{ x: number; y: number }>('position', { x: 'number', y: 'number' });
const Path: ComponentDef<{ points: { x: number; y: number }[] }> = { name: 'path', deserialize: raw => raw as { points: { x: number; y: number }[] }, serialize: v => v };
const Player: TagDef = { name: 'player' };

function makeWorld(): EcsWorld {
  const world = new EcsWorld();
  world.registerComponent(Position);
  world.registerComponent(Path);
  world.registerTag(Player);
  return world;
}

describe('listEntities', () => {
  it('lists every live entity by index, with its component and tag names', () => {
    const world = makeWorld();
    const a = world.createEntity();
    const b = world.createEntity();
    world.getStore(Position).set(b, { x: 1, y: 2 });
    world.getTag(Player).add(b);
    const listing = listEntities(world);
    expect(listing.rows.map(r => r.id)).toEqual([a, b]);
    expect(listing.rows[1]).toMatchObject({ label: '1v0', summary: 'position player' });
    expect(listing.total).toBe(2);
  });

  it('caps the rows and counts every match', () => {
    const world = makeWorld();
    for (let i = 0; i < MAX_ENTITY_ROWS + 5; i++) world.createEntity();
    const listing = listEntities(world);
    expect(listing.rows).toHaveLength(MAX_ENTITY_ROWS);
    expect(listing.total).toBe(MAX_ENTITY_ROWS + 5);
    expect(listing.rows[0]!.label).toBe('0v0');
  });

  it('filters by component or tag name and by the start of the printed id', () => {
    const world = makeWorld();
    const ids = Array.from({ length: 12 }, () => world.createEntity());
    world.getStore(Position).set(ids[3]!, { x: 0, y: 0 });
    world.getTag(Player).add(ids[10]!);
    expect(listEntities(world, { filter: 'position' }).rows.map(r => r.label)).toEqual(['3v0']);
    expect(listEntities(world, { filter: 'player' }).rows.map(r => r.label)).toEqual(['10v0']);
    expect(listEntities(world, { search: '1' }).rows.map(r => r.label)).toEqual(['1v0', '10v0', '11v0']);
    expect(listEntities(world, { filter: 'unknown' }).total).toBe(0);
  });

  it('reads the selected entity\'s fields from a columnar (position) and an object (path) component', () => {
    const world = makeWorld();
    const id = world.createEntity();
    world.getStore(Position).set(id, { x: 1.23456, y: -2 });
    world.getStore(Path).set(id, { points: [{ x: 1, y: 2 }] });
    world.getTag(Player).add(id);
    expect(listEntities(world, { selected: id }).selection).toEqual({
      id,
      alive: true,
      label: '0v0',
      tags: ['player'],
      components: [
        { name: 'position', fields: [['x', '1.235'], ['y', '-2']] },
        { name: 'path', fields: [['points', '[{ x: 1, y: 2 }]']] },
      ],
    });
  });

  it('combines a filter with an id search', () => {
    const world = makeWorld();
    const ids = Array.from({ length: 12 }, () => world.createEntity());
    for (const id of [ids[1]!, ids[2]!, ids[10]!]) world.getStore(Position).set(id, { x: 0, y: 0 });
    expect(listEntities(world, { filter: 'position', search: '1' }).rows.map(r => r.label)).toEqual(['1v0', '10v0']);
  });

  it('reports a stale id as destroyed, while its slot is reused', () => {
    const world = makeWorld();
    const old = world.createEntity();
    world.destroyEntity(old);
    const reused = world.createEntity();
    expect(listEntities(world, { selected: old }).selection).toMatchObject({ alive: false, label: '0v0' });
    expect(listEntities(world).rows.map(r => r.id)).toEqual([reused]);
    expect(listEntities(world).rows[0]!.label).toBe('0v1');
  });

  it('reports a destroyed selection', () => {
    const world = makeWorld();
    const id = world.createEntity();
    world.destroyEntity(id);
    expect(listEntities(world, { selected: id }).selection).toEqual({ id, alive: false, label: '0v0' });
  });

  it('shows a throwing value as an error field', () => {
    const world = makeWorld();
    const id = world.createEntity();
    const value = { points: [] as { x: number; y: number }[] };
    Object.defineProperty(value, 'broken', {
      enumerable: true,
      get: () => {
        throw new Error('boom');
      },
    });
    world.getStore(Path).set(id, value);
    const selection = listEntities(world, { selected: id }).selection;
    expect(selection?.alive && selection.components[0]!.fields).toEqual([['error', 'boom']]);
  });
});

describe('formatValue', () => {
  it('prints nested values to a depth of 3', () => {
    expect(formatValue({ a: { b: { c: { d: 1 } } } })).toBe('{ a: { b: { c: {…} } } }');
    expect(formatValue([[[[1]]]])).toBe('[[[[…]]]]');
  });

  it('shortens long lists, objects and strings', () => {
    expect(formatValue(Array.from({ length: 10 }, (_, i) => i))).toBe('[0, 1, 2, 3, 4, 5, 6, 7, … 10 items]');
    expect(formatValue('x'.repeat(100))).toBe(`"${'x'.repeat(80)}…"`);
    expect(formatValue(new Map([[1, 2]]))).toBe('Map(1)');
    expect(formatValue(new Float32Array([0.5, 1]))).toBe('[0.5, 1]');
    expect(formatValue(() => 0)).toBe('ƒ');
    expect(formatValue(null)).toBe('null');
    expect(formatValue({})).toBe('{}');
    expect(formatValue(0.0004)).toBe('4.00e-4');
    expect(formatValue(1.23456)).toBe('1.235');
  });
});
