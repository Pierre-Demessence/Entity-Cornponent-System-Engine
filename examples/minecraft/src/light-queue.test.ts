import { VoxelGrid, VoxelLight } from '@pierre/ecs/modules/voxel';
import { describe, expect, it } from 'vitest';

import { LIGHT_BACKLOG, LIGHT_BURST, LightQueue } from './light-queue';
import { CHUNK, HEIGHT, LIGHT_RULES } from './voxels';

function makeQueue(): { grid: VoxelGrid; light: VoxelLight; queue: LightQueue } {
  const grid = new VoxelGrid({ chunkSize: { x: CHUNK, y: HEIGHT, z: CHUNK }, idType: 'uint8' });
  const light = new VoxelLight(grid, LIGHT_RULES);
  return { grid, light, queue: new LightQueue(light) };
}

describe('lightQueue', () => {
  it('lights nothing until it runs, then the oldest jobs up to the budget', () => {
    const { light, queue } = makeQueue();
    queue.add(0, 0);
    queue.add(1, 0);
    queue.add(2, 0);
    expect(queue.size).toBe(3);
    expect(light.isLit(0, 0, 0)).toBe(false);
    expect(queue.run(2)).toBe(2);
    expect(light.isLit(0, 0, 0)).toBe(true);
    expect(light.isLit(1, 0, 0)).toBe(true);
    expect(light.isLit(2, 0, 0)).toBe(false);
    expect(queue.size).toBe(1);
    expect(queue.run(2)).toBe(1);
    expect(queue.run(2)).toBe(0);
  });

  it('forgets a load whose chunk unloads before it runs', () => {
    const { light, queue } = makeQueue();
    queue.add(0, 0);
    queue.remove(0, 0);
    expect(queue.size).toBe(0);
    expect(queue.run(1)).toBe(0);
    expect(light.isLit(0, 0, 0)).toBe(false);
  });

  it('unlights a lit chunk when its unload runs, and keeps it lit when it loads again first', () => {
    const { light, queue } = makeQueue();
    queue.add(0, 0);
    queue.add(1, 0);
    queue.run(2);
    queue.remove(0, 0);
    queue.remove(1, 0);
    queue.add(1, 0);
    expect(queue.size).toBe(2);
    queue.run(2);
    expect(light.isLit(0, 0, 0)).toBe(false);
    expect(light.isLit(1, 0, 0)).toBe(true);
  });

  it('drops the light a waiting load carries when its cells changed', () => {
    const { grid, light, queue } = makeQueue();
    const own = new Uint8Array(CHUNK * HEIGHT * CHUNK);
    queue.add(0, 0, own);
    queue.invalidate(0, 0);
    queue.invalidate(5, 5);
    queue.run(1);
    // Lit from the grid's cells, all air: open sky down to the floor, and the carried zeros ignored.
    expect(grid.hasChunk(0, 0, 0)).toBe(false);
    expect(light.sky(3, 0, 3)).toBe(15);
  });

  it('runs loads in arrival order before unloads, whatever order they arrived in', () => {
    const { light, queue } = makeQueue();
    queue.add(0, 0);
    queue.add(1, 0);
    queue.run(2);
    queue.remove(0, 0);
    queue.add(2, 0);
    queue.add(3, 0);
    expect(queue.run(1)).toBe(1);
    expect(light.isLit(2, 0, 0)).toBe(true);
    expect(light.isLit(3, 0, 0)).toBe(false);
    expect(queue.run(1)).toBe(1);
    expect(light.isLit(3, 0, 0)).toBe(true);
    expect(light.isLit(0, 0, 0)).toBe(true);
    expect(queue.run(1)).toBe(1);
    expect(light.isLit(0, 0, 0)).toBe(false);
    expect(queue.size).toBe(0);
  });

  it('starts no job past its time, but runs one after a few ticks held back', () => {
    const { light, queue } = makeQueue();
    queue.add(0, 0);
    let held = 0;
    while (queue.run(1, -Infinity) === 0 && held < 100)
      held++;
    expect(held).toBeGreaterThan(0);
    expect(held).toBeLessThan(100);
    expect(light.isLit(0, 0, 0)).toBe(true);
    queue.add(1, 0);
    expect(queue.run(1, Infinity)).toBe(1);
  });

  it('catches up a long backlog a few jobs per tick whatever the time, until no load waits', () => {
    const { queue } = makeQueue();
    for (let i = 0; i < LIGHT_BACKLOG + 1; i++)
      queue.add(i, 0);
    expect(queue.tick(1, -Infinity)).toBe(LIGHT_BURST);
    while (queue.size > 0)
      expect(queue.tick(1, -Infinity)).toBeLessThanOrEqual(LIGHT_BURST);
    expect(queue.tick(1, -Infinity)).toBe(0);
    queue.add(0, 5);
    queue.add(1, 5);
    // A short backlog again: one job, held back by a late clock until the guard lets one through.
    let ticks = 0;
    while (queue.size === 2 && ticks < 100) {
      queue.tick(1, -Infinity);
      ticks++;
    }
    expect(ticks).toBeGreaterThan(1);
    expect(queue.size).toBe(1);
  });

  it('forgets every job on clear', () => {
    const { light, queue } = makeQueue();
    queue.add(0, 0);
    queue.clear();
    expect(queue.size).toBe(0);
    queue.run(1);
    expect(light.isLit(0, 0, 0)).toBe(false);
  });
});
