import * as RAPIER from '@dimforge/rapier2d-compat';
import { beforeAll, describe, expect, it } from 'vitest';

import { Gizmos } from '../debug';
import { DT, noGravity, setup, spawn } from './physics-test-utils';

beforeAll(async () => {
  await RAPIER.init();
});

describe('debug gizmos fed from a real Rapier debugRender (debug AC6)', () => {
  it('records the outline of a body at the body\'s position', () => {
    const s = setup(RAPIER, noGravity);
    spawn(s.ecs, { body: { type: 'fixed' }, collider: { shape: { h: 6, kind: 'box', w: 10 } }, x: 100, y: 50 });
    s.physics.step(s.ecs, DT);

    const { colors, vertices } = s.physics.world.debugRender();
    const gizmos = new Gizmos({ enabled: true });
    gizmos.lineBuffers({ colors, vertices }, { dims: 2, group: 'physics' });
    const out = gizmos.toLineBuffers(2);

    expect(out.vertices.length).toBeGreaterThanOrEqual(8);
    expect(out.colors.length).toBe(out.vertices.length * 2);
    let minX = Infinity;
    let maxX = -Infinity;
    let minY = Infinity;
    let maxY = -Infinity;
    for (let i = 0; i < out.vertices.length; i += 2) {
      minX = Math.min(minX, out.vertices[i]!);
      maxX = Math.max(maxX, out.vertices[i]!);
      minY = Math.min(minY, out.vertices[i + 1]!);
      maxY = Math.max(maxY, out.vertices[i + 1]!);
    }
    expect((minX + maxX) / 2).toBeCloseTo(100, 1);
    expect((minY + maxY) / 2).toBeCloseTo(50, 1);
    expect(maxX - minX).toBeGreaterThan(5);
    expect(maxY - minY).toBeGreaterThan(3);
  });
});
