import type { GameState } from './game';

import * as RAPIER from '@dimforge/rapier3d-compat';
import { getCameraPose, screenPointToRay } from '@pierre/ecs/modules/camera-3d';
import { afterEach, beforeAll, describe, expect, it } from 'vitest';

import { BallTag, Camera3DDef, CrateTag, Position3DDef, RodDef, Rotation3DDef } from './components';
import { addBall, addCrate, HILL, HILL_SIZE, hillSample, makeState, MAX_BALLS, resetScene, VIEW_H, VIEW_W, ZONE } from './game';
import { countBalls, countInZone, countMoving, makeScheduler, onContactForce } from './systems';

const DT = 1000 / 60;

let live: GameState | null = null;

/** The sandbox with every system and no renderer, driven one fixed tick at a time. */
function harness(): { state: GameState; tick: (n?: number, each?: () => void) => void } {
  const state = makeState(RAPIER, DT);
  live = state;
  state.events.on('ContactForce', e => onContactForce(state, e.a, e.b));
  const scheduler = makeScheduler(state);
  const tick = (n = 1, each?: () => void): void => {
    for (let i = 0; i < n; i++) {
      scheduler.run(state);
      state.events.flush();
      each?.();
    }
  };
  return { state, tick };
}

function crateCount(state: GameState): number {
  return [...state.world.getTag(CrateTag)].length;
}

describe('physics sandbox 3D', () => {
  beforeAll(async () => {
    await RAPIER.init();
  });

  afterEach(() => {
    live?.physics.dispose();
    live = null;
  });

  it('keeps the starting tower standing', () => {
    const { state, tick } = harness();
    tick(180);
    expect(crateCount(state)).toBe(6);
    expect(countMoving(state)).toBe(0);
    expect(state.impacts).toBe(0);
  });

  it('starts with the canvas centre on the tower', () => {
    const { state, tick } = harness();
    tick(1);
    const lens = state.world.getStore(Camera3DDef).get(state.camera!)!;
    const pose = getCameraPose(state.world, state.camera!);
    const ray = screenPointToRay(VIEW_W / 2, VIEW_H / 2, lens, pose);
    const hit = state.physics.castRay(ray.origin, ray.dir, 100);
    expect(hit).not.toBeNull();
    expect(state.world.getTag(CrateTag).has(hit!.entity)).toBe(true);
  });

  it('knocks the tower with a ball fired at the canvas centre', () => {
    const { state, tick } = harness();
    tick(60);
    state.shot = { x: VIEW_W / 2, y: VIEW_H / 2 };
    let movingMost = 0;
    tick(150, () => {
      movingMost = Math.max(movingMost, countMoving(state));
    });
    expect(countBalls(state)).toBe(1);
    expect(movingMost).toBeGreaterThan(0);
    expect(state.impacts).toBeGreaterThan(0);
  });

  it('counts a ball that settles in the zone', () => {
    const { state, tick } = harness();
    expect(countInZone(state)).toBe(0);
    addBall(state, { x: ZONE.x, y: 3, z: ZONE.z });
    tick(120);
    expect(countInZone(state)).toBe(1);
  });

  it('counts a hard landing as an impact', () => {
    const { state, tick } = harness();
    addCrate(state, -8, 4, 8);
    tick(150);
    expect(state.impacts).toBeGreaterThan(0);
  });

  it('swings the door when a ball hits it, within its limits', () => {
    const { state, tick } = harness();
    tick(10);
    addBall(state, { x: 6.8, y: 1.25, z: 6 }, { x: 0, y: 0, z: -14 });
    let widest = 0;
    tick(120, () => {
      const q = state.world.getStore(Rotation3DDef).get(state.door!)!;
      widest = Math.max(widest, Math.abs(2 * Math.asin(q.y)));
    });
    expect(widest).toBeGreaterThan(0.3);
    expect(widest).toBeLessThanOrEqual(1.6 + 0.05);
  });

  it('keeps the wrecking ball on its rod while it swings', () => {
    const { state, tick } = harness();
    tick(10);
    const pivot = { x: -4, y: 7.6, z: 0 };
    addBall(state, { x: -9, y: 1, z: 1 }, { x: 18, y: 0, z: 0 });
    const positions = state.world.getStore(Position3DDef);
    let moved = 0;
    let drift = 0;
    tick(300, () => {
      const p = positions.get(state.wrecker!)!;
      moved = Math.max(moved, Math.hypot(p.x - pivot.x, p.z - pivot.z));
      drift = Math.max(drift, Math.abs(Math.hypot(p.x - pivot.x, p.y - pivot.y, p.z - pivot.z) - 6.6));
    });
    expect(moved).toBeGreaterThan(1);
    expect(drift).toBeLessThan(0.07);
  });

  it('draws the rod from the pivot to the wrecking ball', () => {
    const { state, tick } = harness();
    tick(5);
    const rod = state.world.getStore(RodDef).get(state.rods[0]!.visual)!;
    expect(rod.length).toBeCloseTo(6.6, 1);
  });

  it('builds the hill from its samples, on the right side and at the right height', () => {
    const { state, tick } = harness();
    tick(1);
    const down = { x: 0, y: -1, z: 0 };
    const spacing = HILL.width / (HILL_SIZE - 1);
    const mid = (HILL_SIZE - 1) / 2;
    // Samples two grid steps from the middle each way: the hill leans towards +x, so a mirrored or transposed grid fails.
    for (const [row, col] of [[mid, mid], [mid, mid + 2], [mid, mid - 2], [mid + 2, mid], [mid - 2, mid]] as const) {
      const hit = state.physics.castRay({ x: HILL.x + (col - mid) * spacing, y: 10, z: HILL.z + (row - mid) * spacing }, down, 20);
      expect(hit!.point.y).toBeCloseTo(hillSample(row, col) * HILL.height, 2);
    }
  });

  it('counts a crate in the zone, and not the wrecking ball', () => {
    const { state, tick } = harness();
    addCrate(state, ZONE.x, 2, ZONE.z);
    tick(120);
    expect(countInZone(state)).toBe(1);
    expect(state.physics.intersectingWith(state.zone!)).not.toContain(state.wrecker);
  });

  it('keeps at most a dozen balls, dropping the oldest', () => {
    const { state } = harness();
    const first = addBall(state, { x: -8, y: 5, z: 8 });
    for (let i = 0; i < MAX_BALLS; i++)
      addBall(state, { x: -8, y: 5, z: 8 });
    expect(countBalls(state)).toBe(MAX_BALLS);
    expect(state.world.getTag(BallTag).has(first)).toBe(false);
  });

  it('removes a ball that falls out of the world', () => {
    const { state, tick } = harness();
    addBall(state, { x: 40, y: 2, z: 0 });
    tick(240);
    expect(countBalls(state)).toBe(0);
  });

  it('builds the scene again on reset, with no ball left', () => {
    const { state, tick } = harness();
    state.shot = { x: VIEW_W / 2, y: VIEW_H / 2 };
    tick(120);
    resetScene(state);
    tick(180);
    expect(crateCount(state)).toBe(6);
    expect(countBalls(state)).toBe(0);
    expect(countMoving(state)).toBe(0);
    expect(state.impacts).toBe(0);
  });
});
