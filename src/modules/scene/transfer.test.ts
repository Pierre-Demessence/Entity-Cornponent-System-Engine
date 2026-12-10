import { describe, expect, it } from 'vitest';

import { simpleComponent } from '#component-store';
import { EcsWorld } from '#world';

import { transferEntities } from './transfer';

const PositionDef = simpleComponent('position', {
  x: 'number',
  y: 'number',
});

const HealthDef = simpleComponent('health', {
  hp: 'number',
});

describe('transferEntities', () => {
  it('copies selected entities between worlds', () => {
    const from = new EcsWorld();
    const fromPos = from.registerComponent(PositionDef);

    const to = new EcsWorld();
    const toPos = to.registerComponent(PositionDef);

    const a = from.createEntity();
    const b = from.createEntity();
    fromPos.set(a, { x: 1, y: 2 });
    fromPos.set(b, { x: 3, y: 4 });

    transferEntities(to, from, [a, b]);

    expect(toPos.get(a)).toEqual({ x: 1, y: 2 });
    expect(toPos.get(b)).toEqual({ x: 3, y: 4 });
  });

  it('respects optional component filter', () => {
    const from = new EcsWorld();
    const fromPos = from.registerComponent(PositionDef);
    const fromHealth = from.registerComponent(HealthDef);

    const to = new EcsWorld();
    const toPos = to.registerComponent(PositionDef);
    const toHealth = to.registerComponent(HealthDef);

    const id = from.createEntity();
    fromPos.set(id, { x: 5, y: 6 });
    fromHealth.set(id, { hp: 10 });

    transferEntities(to, from, [id], ['position']);

    expect(toPos.get(id)).toEqual({ x: 5, y: 6 });
    expect(toHealth.get(id)).toBeUndefined();
  });
});
