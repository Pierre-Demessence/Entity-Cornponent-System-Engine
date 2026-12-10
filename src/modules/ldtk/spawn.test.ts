import type { EntityId } from '#index';
import type { LdtkEntity, LdtkLayer } from './ldtk';

import { describe, expect, it } from 'vitest';

import { OpacityDef, RenderableDef, RenderOrderDef } from '#modules/render-canvas2d/index';
import { PositionDef } from '#modules/transform/index';
import { createTestWorld } from '#test-utils';

import { makeEntity, makeLayer, makeLevel, makeProject, makeTile, makeTileset } from './ldtk-test-utils';
import { spawnLdtkLevel } from './spawn';

function setupWorld(withOpacity = true) {
  const world = createTestWorld();
  world.registerComponent(PositionDef);
  world.registerComponent(RenderableDef);
  world.registerComponent(RenderOrderDef);
  if (withOpacity)
    world.registerComponent(OpacityDef);
  return world;
}

function sprite(world: ReturnType<typeof setupWorld>, id: EntityId) {
  const renderable = world.getStore(RenderableDef).get(id);
  if (renderable?.kind !== 'sprite')
    throw new Error('expected a sprite renderable');
  return renderable;
}

function tileIds(world: ReturnType<typeof setupWorld>): EntityId[] {
  return world.query(RenderableDef).run().map(([id]) => id);
}

describe('spawnLdtkLevel tiles', () => {
  it('spawns one top-left sprite per tile, sized to the tileset grid, of the tileset\'s atlas', () => {
    const world = setupWorld();
    const layer = makeLayer({ tiles: [makeTile({ tileId: 3, x: 16, y: 32 }), makeTile({ tileId: 5 })] });
    const project = makeProject([makeLevel([layer])], { tilesets: [makeTileset({ gridSize: 8, identifier: 'Rocks' })] });
    const result = spawnLdtkLevel({ level: project.levels[0]!, project, world });
    expect(result.tiles).toBe(2);
    const ids = tileIds(world);
    expect(ids).toHaveLength(2);
    expect(sprite(world, ids[0]!)).toEqual({ anchor: 'top-left', atlas: 'Rocks', dh: 8, dw: 8, frame: '3', kind: 'sprite' });
    expect(sprite(world, ids[1]!).frame).toBe('5');
  });

  it('places a tile at origin + layer offset + the tile\'s px, the origin defaulting to the level\'s world position', () => {
    const layer = makeLayer({ offsetX: 4, offsetY: -2, tiles: [makeTile({ x: 16, y: 32 })] });
    const project = makeProject([makeLevel([layer], { worldX: 100, worldY: 200 })]);
    const level = project.levels[0]!;

    const byDefault = setupWorld();
    spawnLdtkLevel({ level, project, world: byDefault });
    expect(byDefault.getStore(PositionDef).get(tileIds(byDefault)[0]!)).toEqual({ x: 120, y: 230 });

    const explicit = setupWorld();
    spawnLdtkLevel({ level, origin: { x: 1000, y: 0 }, project, world: explicit });
    expect(explicit.getStore(PositionDef).get(tileIds(explicit)[0]!)).toEqual({ x: 1020, y: 30 });
  });

  it('mirrors flipped tiles with flipH and flipV only when set', () => {
    const world = setupWorld();
    const layer = makeLayer({ tiles: [
      makeTile({ flipX: true }),
      makeTile({ flipY: true }),
      makeTile({ flipX: true, flipY: true }),
      makeTile(),
    ] });
    const project = makeProject([makeLevel([layer])]);
    spawnLdtkLevel({ level: project.levels[0]!, project, world });
    const sprites = tileIds(world).map(id => sprite(world, id));
    expect(sprites.map(s => [s.flipH, s.flipV])).toEqual([[true, undefined], [undefined, true], [true, true], [undefined, undefined]]);
  });

  it('skips hidden layers', () => {
    const world = setupWorld();
    const level = makeLevel([
      makeLayer({ identifier: 'Hidden', tiles: [makeTile()], visible: false }),
      makeLayer({ identifier: 'Shown', iid: 'layer-2', tiles: [makeTile(), makeTile()] }),
    ]);
    const project = makeProject([level]);
    expect(spawnLdtkLevel({ level, project, world }).tiles).toBe(2);
    expect(tileIds(world)).toHaveLength(2);
  });

  it('orders by the layer\'s bottom-first index, counting layers without tiles', () => {
    const world = setupWorld();
    const level = makeLevel([
      makeLayer({ identifier: 'Bottom', tiles: [makeTile({ tileId: 1 })] }),
      makeLayer({ entities: [], identifier: 'Entities', iid: 'layer-2', type: 'Entities' }),
      makeLayer({ identifier: 'Top', iid: 'layer-3', tiles: [makeTile({ tileId: 2 })] }),
    ]);
    const project = makeProject([level]);
    spawnLdtkLevel({ level, project, world });
    const orders = world.getStore(RenderOrderDef);
    const byFrame = new Map(tileIds(world).map(id => [sprite(world, id).frame, orders.get(id)?.value]));
    expect(byFrame.get('1')).toBe(0);
    expect(byFrame.get('2')).toBe(2);
  });

  it('draws the tiles of an IntGrid layer\'s auto-layer through its tileset', () => {
    const world = setupWorld();
    const layer = makeLayer({ intGrid: new Int32Array(16), tiles: [makeTile({ tileId: 7 })], type: 'IntGrid' });
    const project = makeProject([makeLevel([layer])]);
    expect(spawnLdtkLevel({ level: project.levels[0]!, project, world }).tiles).toBe(1);
  });

  it('calls onTile for each tile after its components are written', () => {
    const world = setupWorld();
    const level = makeLevel([
      makeLayer({ tiles: [makeTile({ tileId: 4 })] }),
      makeLayer({ identifier: 'Top', iid: 'layer-2', tiles: [makeTile({ tileId: 6 })] }),
    ]);
    const project = makeProject([level]);
    const calls: [EntityId, number, string, number][] = [];
    spawnLdtkLevel({
      level,
      project,
      world,
      onTile: (id, tile, layer: LdtkLayer, layerIndex) => {
        expect(world.getStore(RenderableDef).has(id)).toBe(true);
        calls.push([id, tile.tileId, layer.identifier, layerIndex]);
      },
    });
    expect(calls.map(([, tileId, name, index]) => [tileId, name, index])).toEqual([[4, 'Floor', 0], [6, 'Top', 1]]);
    expect(calls.map(([id]) => id)).toEqual(tileIds(world));
  });
});

describe('spawnLdtkLevel opacity', () => {
  it('adds OpacityDef with alpha × layer opacity only below 1', () => {
    const world = setupWorld();
    const layer = makeLayer({ opacity: 0.5, tiles: [makeTile({ alpha: 0.5 }), makeTile({ alpha: 1 })] });
    const solid = makeLayer({ iid: 'layer-2', tiles: [makeTile({ alpha: 1, tileId: 9 })] });
    const project = makeProject([makeLevel([layer, solid])]);
    spawnLdtkLevel({ level: project.levels[0]!, project, world });
    const opacities = world.getStore(OpacityDef);
    const [quarter, half, opaque] = tileIds(world);
    expect(opacities.get(quarter!)).toEqual({ value: 0.25 });
    expect(opacities.get(half!)).toEqual({ value: 0.5 });
    expect(opacities.has(opaque!)).toBe(false);
  });

  it('throws naming OpacityDef, before spawning anything, when a tile is translucent and it is unregistered', () => {
    const world = setupWorld(false);
    const layer = makeLayer({ identifier: 'Glass', tiles: [makeTile(), makeTile({ alpha: 0.5 })] });
    const project = makeProject([makeLevel([layer])]);
    expect(() => spawnLdtkLevel({ level: project.levels[0]!, project, world })).toThrow(/Glass.*OpacityDef/);
    expect(tileIds(world)).toHaveLength(0);
  });

  it('needs no OpacityDef for opaque tiles', () => {
    const world = setupWorld(false);
    const project = makeProject([makeLevel([makeLayer({ tiles: [makeTile()] })])]);
    expect(spawnLdtkLevel({ level: project.levels[0]!, project, world }).tiles).toBe(1);
  });
});

describe('spawnLdtkLevel entities', () => {
  function entityProject(entities: LdtkEntity[], over: Partial<LdtkLayer> = {}) {
    const layer = makeLayer({ entities, identifier: 'Entities', iid: 'layer-e', tilesetUid: null, type: 'Entities', ...over });
    return makeProject([makeLevel([makeLayer({ tiles: [makeTile()] }), layer], { worldX: 10, worldY: 20 })]);
  }

  it('gives each entity PositionDef at origin + layer offset + its pivot point, and fills ids by iid', () => {
    const world = setupWorld();
    const project = entityProject([makeEntity({ iid: 'a', x: 5, y: 6 }), makeEntity({ iid: 'b', x: 0, y: 1 })], { offsetX: 100, offsetY: 200 });
    const { ids } = spawnLdtkLevel({ level: project.levels[0]!, project, world });
    expect([...ids.keys()]).toEqual(['a', 'b']);
    expect(world.getStore(PositionDef).get(ids.get('a')!)).toEqual({ x: 115, y: 226 });
    expect(world.getStore(PositionDef).get(ids.get('b')!)).toEqual({ x: 110, y: 221 });
    expect(world.getStore(RenderableDef).has(ids.get('a')!)).toBe(false);
  });

  it('spawns the entities of a hidden layer', () => {
    const world = setupWorld();
    const project = entityProject([makeEntity({ iid: 'a' })], { visible: false });
    expect(spawnLdtkLevel({ level: project.levels[0]!, project, world }).ids.size).toBe(1);
  });

  it('uses an explicit origin for entities too', () => {
    const world = setupWorld();
    const project = entityProject([makeEntity({ iid: 'a', x: 1, y: 2 })]);
    const { ids } = spawnLdtkLevel({ level: project.levels[0]!, origin: { x: 0, y: 0 }, project, world });
    expect(world.getStore(PositionDef).get(ids.get('a')!)).toEqual({ x: 1, y: 2 });
  });

  it('runs the handler of the entity\'s identifier with the entity, its layer and the level', () => {
    const world = setupWorld();
    const chest = makeEntity({ identifier: 'Chest', iid: 'c' });
    const door = makeEntity({ identifier: 'Door', iid: 'd' });
    const project = entityProject([chest, door, makeEntity({ identifier: 'Unhandled', iid: 'u' })]);
    const level = project.levels[0]!;
    const calls: string[] = [];
    const seen: EntityId[] = [];
    const { ids } = spawnLdtkLevel({
      level,
      project,
      world,
      entities: {
        Door: () => calls.push('Door'),
        Chest: (id, entity, ctx) => {
          expect(world.getStore(PositionDef).has(id)).toBe(true);
          seen.push(id);
          expect(entity).toBe(chest);
          expect(ctx.level).toBe(level);
          expect(ctx.layer.identifier).toBe('Entities');
          expect(ctx.layerIndex).toBe(1);
          calls.push('Chest');
        },
      },
    });
    expect(calls).toEqual(['Chest', 'Door']);
    expect(seen).toEqual([ids.get('c')]);
  });

  it('creates every entity before any handler runs, so resolve finds one created later', () => {
    const world = setupWorld();
    const first = makeEntity({ identifier: 'Portal', iid: 'p1' });
    const second = makeEntity({ identifier: 'Portal', iid: 'p2' });
    const project = entityProject([first, second]);
    const resolved = new Map<string, EntityId | undefined>();
    const { ids } = spawnLdtkLevel({
      level: project.levels[0]!,
      project,
      world,
      entities: {
        Portal: (_id, entity, ctx) => {
          const other = entity.iid === 'p1' ? 'p2' : 'p1';
          resolved.set(entity.iid, ctx.resolve(other));
        },
      },
    });
    expect(resolved.get('p1')).toBe(ids.get('p2'));
    expect(resolved.get('p2')).toBe(ids.get('p1'));
  });

  it('resolves an EntityRef, and returns undefined for an entity outside the call', () => {
    const world = setupWorld();
    const project = entityProject([makeEntity({ identifier: 'Portal', iid: 'p1' })]);
    let inside: EntityId | undefined;
    let outside: EntityId | undefined = 0 as EntityId;
    const { ids } = spawnLdtkLevel({
      level: project.levels[0]!,
      project,
      world,
      entities: {
        Portal: (_id, _entity, ctx) => {
          inside = ctx.resolve({ entityIid: 'p1', layerIid: 'layer-e', levelIid: 'level-0', worldIid: 'world-1' });
          outside = ctx.resolve('elsewhere');
        },
      },
    });
    expect(inside).toBe(ids.get('p1'));
    expect(outside).toBeUndefined();
  });

  it('does not take an inherited property of the handlers for a handler', () => {
    const world = setupWorld();
    const project = entityProject([makeEntity({ identifier: 'Chest', iid: 'x' })]);
    const inherited = Object.create({ Chest: () => {
      throw new Error('inherited handler ran');
    } }) as Record<string, never>;
    expect(() => spawnLdtkLevel({ entities: inherited, level: project.levels[0]!, project, world })).not.toThrow();
  });
});

describe('spawnLdtkLevel errors', () => {
  it('throws clearly for a level whose layers are not loaded', () => {
    const level = makeLevel(null, { externalRelPath: 'levels/Level_0.ldtkl' });
    const project = makeProject([level]);
    expect(() => spawnLdtkLevel({ level, project, world: setupWorld() })).toThrow(/Level_0.*no layers loaded/);
  });

  it('throws naming the layer when it places tiles with no tileset', () => {
    const level = makeLevel([makeLayer({ identifier: 'Orphan', tiles: [makeTile()], tilesetUid: null })]);
    expect(() => spawnLdtkLevel({ level, project: makeProject([level]), world: setupWorld() })).toThrow(/Orphan.*no tileset/);
  });

  it('throws naming the layer when its tileset is not in the project', () => {
    const level = makeLevel([makeLayer({ identifier: 'Lost', tiles: [makeTile()], tilesetUid: 42 })]);
    expect(() => spawnLdtkLevel({ level, project: makeProject([level]), world: setupWorld() })).toThrow(/Lost.*uid 42/);
  });
});
