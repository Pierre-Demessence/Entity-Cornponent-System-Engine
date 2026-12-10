import type { GameState } from './game';

import * as RAPIER from '@dimforge/rapier2d-compat';
import { Scheduler } from '@pierre/ecs';
import { Gizmos } from '@pierre/ecs/modules/debug';
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';

import { CrateTag, PositionDef } from './components';
import { physicsDebugSystem } from './debug';
import { addCrate, makeState, resetScene } from './game';
import { countInBasket, countMoving, flashSystem, onContactForce, pointerSystem, ropeSystem } from './systems';

const DT = 1000 / 60;

let live: GameState | null = null;

/** The sandbox with every system and no renderer, driven one fixed tick at a time. */
function harness(): { state: GameState; tick: (n?: number) => void } {
  const state = makeState(RAPIER, DT);
  live = state;
  state.events.on('ContactForce', e => onContactForce(state, e.a, e.b));
  const scheduler = new Scheduler<GameState>()
    .add(pointerSystem)
    .add(state.physics.system({ runAfter: ['pointer'] }))
    .add(ropeSystem)
    .add(flashSystem);
  const tick = (n = 1): void => {
    for (let i = 0; i < n; i++) {
      scheduler.run(state);
      state.events.flush();
    }
  };
  return { state, tick };
}

function crateCount(state: GameState): number {
  return [...state.world.getTag(CrateTag)].length;
}

describe('physics sandbox', () => {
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

  it('counts a crate dropped over the basket once it settles inside', () => {
    const { state, tick } = harness();
    expect(countInBasket(state)).toBe(0);
    addCrate(state, 670, 430);
    tick(120);
    expect(countInBasket(state)).toBe(1);
  });

  it('counts a hard landing as an impact', () => {
    const { state, tick } = harness();
    addCrate(state, 40, 20);
    tick(150);
    expect(state.impacts).toBeGreaterThan(0);
  });

  it('drags a crate with the pointer, then lets go on release', () => {
    const { state, tick } = harness();
    tick(60);
    const positions = state.world.getStore(PositionDef);
    const top = [...state.world.getTag(CrateTag)].map(id => ({ id, y: positions.get(id)!.y })).sort((a, b) => a.y - b.y)[0]!;
    const start = { ...positions.get(top.id)! };
    state.pointer.x = start.x;
    state.pointer.y = start.y;
    state.pointer.down = true;
    state.pointer.pressed = true;
    tick();
    expect(state.drag?.target).toBe(top.id);
    state.pointer.x = start.x + 150;
    tick(90);
    expect(positions.get(top.id)!.x).toBeGreaterThan(start.x + 100);
    const joint = state.drag!.joint;
    state.pointer.down = false;
    state.pointer.released = true;
    tick();
    expect(state.drag).toBeNull();
    expect(state.world.isAlive(joint)).toBe(false);
    expect(state.physics.joint(joint)).toBeUndefined();
  });

  it('ignores a second press while a drag is live', () => {
    const { state, tick } = harness();
    tick(30);
    const positions = state.world.getStore(PositionDef);
    const [first, second] = [...state.world.getTag(CrateTag)];
    state.pointer.x = positions.get(first!)!.x;
    state.pointer.y = positions.get(first!)!.y;
    state.pointer.down = true;
    state.pointer.pressed = true;
    tick();
    const joint = state.drag!.joint;
    state.pointer.x = positions.get(second!)!.x;
    state.pointer.y = positions.get(second!)!.y;
    state.pointer.pressed = true;
    tick();
    expect(state.drag).toEqual({ joint, target: first });
  });

  it('does not drop a crate onto solid scenery', () => {
    const { state, tick } = harness();
    state.pointer.x = 400;
    tick(2);
    state.pointer.y = 490;
    state.pointer.pressed = true;
    tick();
    expect(crateCount(state)).toBe(6);
  });

  it('lays each rope picture between its two anchors', () => {
    const { state, tick } = harness();
    tick(30);
    expect(state.ropes).toHaveLength(1);
    const rope = state.ropes[0]!;
    const positions = state.world.getStore(PositionDef);
    const pivot = positions.get(rope.a)!;
    const ball = positions.get(rope.b)!;
    const visual = positions.get(rope.visual)!;
    expect(visual.x).toBeCloseTo((pivot.x + ball.x) / 2, 3);
    expect(visual.y).toBeCloseTo((pivot.y + ball.y) / 2, 3);
  });

  it('drops a crate when the pointer presses empty space', () => {
    const { state, tick } = harness();
    state.pointer.x = 400;
    state.pointer.y = 100;
    state.pointer.pressed = true;
    tick();
    expect(crateCount(state)).toBe(7);
  });

  it('rebuilds the starting scene on reset', () => {
    const { state, tick } = harness();
    addCrate(state, 400, 100);
    tick(30);
    resetScene(state);
    tick(120);
    expect(crateCount(state)).toBe(6);
    expect(state.impacts).toBe(0);
    expect(countMoving(state)).toBe(0);
    expect(state.ropes).toHaveLength(1);
  });

  it('drops a live drag on reset', () => {
    const { state, tick } = harness();
    tick(30);
    const positions = state.world.getStore(PositionDef);
    const [first] = [...state.world.getTag(CrateTag)];
    state.pointer.x = positions.get(first!)!.x;
    state.pointer.y = positions.get(first!)!.y;
    state.pointer.down = true;
    state.pointer.pressed = true;
    tick();
    expect(state.drag).not.toBeNull();
    resetScene(state);
    expect(state.drag).toBeNull();
    state.pointer.down = false;
    tick(10);
    expect(crateCount(state)).toBe(6);
  });

  describe('debug physics feed (debug AC13)', () => {
    afterEach(() => {
      vi.restoreAllMocks();
    });

    function withFeed(gizmos: Gizmos): { state: GameState; tick: () => void } {
      const state = makeState(RAPIER, DT);
      live = state;
      const scheduler = new Scheduler<GameState>()
        .add(state.physics.system())
        .add(physicsDebugSystem(gizmos));
      return { state, tick: () => scheduler.run(state) };
    }

    it('records every line Rapier draws, colliders and joints included', () => {
      const gizmos = new Gizmos({ enabled: true });
      const { state, tick } = withFeed(gizmos);
      tick();
      const drawn = state.physics.world.debugRender().vertices.length;
      expect(drawn).toBeGreaterThan(0);
      expect(gizmos.toLineBuffers(2).vertices.length).toBe(drawn);
      expect(gizmos.groups()).toContain('physics');
    });

    it('replaces the lines each tick instead of piling them up', () => {
      const gizmos = new Gizmos({ enabled: true });
      const { tick } = withFeed(gizmos);
      tick();
      const count = gizmos.entries.length;
      tick();
      tick();
      expect(gizmos.entries).toHaveLength(count);
    });

    it('clears the lines when the group is switched off', () => {
      const gizmos = new Gizmos({ enabled: true });
      const { tick } = withFeed(gizmos);
      tick();
      expect(gizmos.entries.length).toBeGreaterThan(0);
      gizmos.setGroupEnabled('physics', false);
      tick();
      expect(gizmos.entries).toHaveLength(0);
    });

    it('does not call debugRender while the group is off', () => {
      const gizmos = new Gizmos({ enabled: true });
      gizmos.setGroupEnabled('physics', false);
      const { state, tick } = withFeed(gizmos);
      const spy = vi.spyOn(state.physics.world, 'debugRender');
      tick();
      expect(spy).not.toHaveBeenCalled();
      expect(gizmos.entries).toHaveLength(0);
    });

    it('does not call debugRender while the gizmos are disabled', () => {
      const gizmos = new Gizmos({ enabled: false });
      const { state, tick } = withFeed(gizmos);
      const spy = vi.spyOn(state.physics.world, 'debugRender');
      tick();
      expect(spy).not.toHaveBeenCalled();
    });
  });
});
