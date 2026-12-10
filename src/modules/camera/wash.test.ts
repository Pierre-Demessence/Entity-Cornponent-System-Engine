import type { EntityId, TagDef } from '#index';

import { describe, expect, it } from 'vitest';

import { EcsWorld } from '#world';

import { easeInQuad, easeOutBack, easeOutQuad } from '../easing';
import {
  CameraWashDef,
  makeCameraFade,
  makeCameraFlash,
  makeCameraWashSystem,
} from './wash';

const CameraTag: TagDef = { name: 'cameraEntity' };

interface Ctx { dtMs?: number; world: EcsWorld }

function setup(): { cameraId: EntityId; ctx: Ctx } {
  const world = new EcsWorld();
  world.registerComponent(CameraWashDef);
  world.registerTag(CameraTag);
  const cameraId = world.createEntity();
  world.getTag(CameraTag).add(cameraId);
  return { cameraId, ctx: { world } };
}

function step(system: ReturnType<typeof makeCameraWashSystem<Ctx>>, ctx: Ctx, dtMs: number): void {
  ctx.dtMs = dtMs;
  system.run(ctx);
}

describe('makeCameraFlash', () => {
  it('starts at full white and clears to 0', () => {
    expect(makeCameraFlash({ durationMs: 200 })).toEqual({
      alpha: 1,
      color: '#fff',
      durationMs: 200,
      elapsedMs: 0,
      from: 1,
      kind: 'flash',
      to: 0,
    });
  });

  it('clamps an out-of-range intensity', () => {
    expect(makeCameraFlash({ durationMs: 100, intensity: 2 }).alpha).toBe(1);
    expect(makeCameraFlash({ durationMs: 100, intensity: -1 }).alpha).toBe(0);
  });

  it('keeps an explicit colour and intensity', () => {
    const wash = makeCameraFlash({ color: '#f00', durationMs: 200, intensity: 0.4 });
    expect(wash.color).toBe('#f00');
    expect(wash.alpha).toBe(0.4);
    expect(wash.from).toBe(0.4);
  });
});

describe('makeCameraFade', () => {
  it('fades out into black by default', () => {
    expect(makeCameraFade({ durationMs: 500 })).toEqual({
      alpha: 0,
      color: '#000',
      durationMs: 500,
      elapsedMs: 0,
      from: 0,
      kind: 'fade',
      to: 1,
    });
  });

  it('fades in from the colour when asked', () => {
    const wash = makeCameraFade({ color: '#123', direction: 'in', durationMs: 500 });
    expect(wash).toMatchObject({ alpha: 1, color: '#123', from: 1, to: 0 });
  });
});

describe('cameraWashDef', () => {
  it('has name "cameraWash" and round-trips', () => {
    expect(CameraWashDef.name).toBe('cameraWash');
    const wash = { ...makeCameraFade({ durationMs: 300 }), alpha: 0.25, elapsedMs: 75 };
    expect(CameraWashDef.deserialize(CameraWashDef.serialize(wash), 'wash')).toEqual(wash);
  });

  it('rejects an unknown kind', () => {
    const raw = { ...makeCameraFlash({ durationMs: 1 }), kind: 'shake' };
    expect(() => CameraWashDef.deserialize(raw, 'wash')).toThrow('wash.kind');
  });
});

describe('makeCameraWashSystem', () => {
  it('eases a flash down to 0 and removes it when it ends', () => {
    const { cameraId, ctx } = setup();
    const system = makeCameraWashSystem<Ctx>({ cameraTag: CameraTag });
    const washes = ctx.world.getStore(CameraWashDef);
    washes.set(cameraId, makeCameraFlash({ durationMs: 200 }));

    step(system, ctx, 50);
    expect(washes.get(cameraId)?.alpha).toBeCloseTo(0.75, 10);
    step(system, ctx, 100);
    expect(washes.get(cameraId)?.alpha).toBeCloseTo(0.25, 10);
    step(system, ctx, 50);
    expect(washes.has(cameraId)).toBe(false);
  });

  it('removes a flash even when one tick overshoots its duration', () => {
    const { cameraId, ctx } = setup();
    const system = makeCameraWashSystem<Ctx>({ cameraTag: CameraTag });
    ctx.world.getStore(CameraWashDef).set(cameraId, makeCameraFlash({ durationMs: 100 }));
    step(system, ctx, 5000);
    expect(ctx.world.getStore(CameraWashDef).has(cameraId)).toBe(false);
  });

  it('holds a fade-out at full opacity once it ends', () => {
    const { cameraId, ctx } = setup();
    const system = makeCameraWashSystem<Ctx>({ cameraTag: CameraTag });
    const washes = ctx.world.getStore(CameraWashDef);
    washes.set(cameraId, makeCameraFade({ durationMs: 400 }));

    step(system, ctx, 100);
    expect(washes.get(cameraId)?.alpha).toBeCloseTo(0.25, 10);
    step(system, ctx, 300);
    expect(washes.get(cameraId)?.alpha).toBe(1);
    step(system, ctx, 1000);
    expect(washes.get(cameraId)?.alpha).toBe(1);
  });

  it('runs a level-change fade: held out, then faded back in and removed', () => {
    const { cameraId, ctx } = setup();
    const system = makeCameraWashSystem<Ctx>({ cameraTag: CameraTag });
    const washes = ctx.world.getStore(CameraWashDef);
    washes.set(cameraId, makeCameraFade({ durationMs: 100 }));
    step(system, ctx, 100);
    step(system, ctx, 500);
    const held = washes.get(cameraId)!;
    expect(held.alpha).toBe(1);
    expect(held.elapsedMs >= held.durationMs).toBe(true);

    washes.set(cameraId, makeCameraFade({ direction: 'in', durationMs: 100 }));
    step(system, ctx, 100);
    expect(washes.has(cameraId)).toBe(false);
  });

  it('lets a flash replace a held fade-out, which then clears the screen', () => {
    const { cameraId, ctx } = setup();
    const system = makeCameraWashSystem<Ctx>({ cameraTag: CameraTag });
    const washes = ctx.world.getStore(CameraWashDef);
    washes.set(cameraId, makeCameraFade({ durationMs: 100 }));
    step(system, ctx, 100);
    washes.set(cameraId, makeCameraFlash({ durationMs: 100 }));
    step(system, ctx, 100);
    expect(washes.has(cameraId)).toBe(false);
  });

  it('removes a fade-in when it ends', () => {
    const { cameraId, ctx } = setup();
    const system = makeCameraWashSystem<Ctx>({ cameraTag: CameraTag });
    const washes = ctx.world.getStore(CameraWashDef);
    washes.set(cameraId, makeCameraFade({ direction: 'in', durationMs: 400 }));

    step(system, ctx, 200);
    expect(washes.get(cameraId)?.alpha).toBeCloseTo(0.5, 10);
    step(system, ctx, 200);
    expect(washes.has(cameraId)).toBe(false);
  });

  it('eases each kind with its own curve', () => {
    const { cameraId, ctx } = setup();
    const system = makeCameraWashSystem<Ctx>({
      cameraTag: CameraTag,
      fadeInEasing: easeOutQuad,
      fadeOutEasing: easeInQuad,
      flashEasing: easeOutQuad,
    });
    const washes = ctx.world.getStore(CameraWashDef);

    washes.set(cameraId, makeCameraFlash({ durationMs: 100 }));
    step(system, ctx, 50);
    expect(washes.get(cameraId)?.alpha).toBeCloseTo(1 - easeOutQuad(0.5), 10);

    washes.set(cameraId, makeCameraFade({ durationMs: 100 }));
    step(system, ctx, 50);
    expect(washes.get(cameraId)?.alpha).toBeCloseTo(easeInQuad(0.5), 10);

    washes.set(cameraId, makeCameraFade({ direction: 'in', durationMs: 100 }));
    step(system, ctx, 50);
    expect(washes.get(cameraId)?.alpha).toBeCloseTo(1 - easeOutQuad(0.5), 10);
  });

  it('keeps alpha in [0, 1] under an overshooting curve', () => {
    const { cameraId, ctx } = setup();
    const system = makeCameraWashSystem<Ctx>({ cameraTag: CameraTag, fadeOutEasing: easeOutBack });
    const washes = ctx.world.getStore(CameraWashDef);
    washes.set(cameraId, makeCameraFade({ durationMs: 100 }));
    // easeOutBack overshoots 1 mid-way; the clamped alpha never leaves the range.
    step(system, ctx, 60);
    expect(easeOutBack(0.6)).toBeGreaterThan(1);
    expect(washes.get(cameraId)?.alpha).toBe(1);
  });

  it('applies a zero-duration wash at once', () => {
    const { cameraId, ctx } = setup();
    const system = makeCameraWashSystem<Ctx>({ cameraTag: CameraTag });
    const washes = ctx.world.getStore(CameraWashDef);
    washes.set(cameraId, makeCameraFade({ durationMs: 0 }));
    step(system, ctx, 16);
    expect(washes.get(cameraId)?.alpha).toBe(1);
    washes.set(cameraId, makeCameraFlash({ durationMs: 0 }));
    step(system, ctx, 16);
    expect(washes.has(cameraId)).toBe(false);
  });

  it('does not advance without dtMs', () => {
    const { cameraId, ctx } = setup();
    const system = makeCameraWashSystem<Ctx>({ cameraTag: CameraTag });
    const washes = ctx.world.getStore(CameraWashDef);
    washes.set(cameraId, makeCameraFlash({ durationMs: 100 }));
    system.run(ctx);
    expect(washes.get(cameraId)).toMatchObject({ alpha: 1, elapsedMs: 0 });
  });

  it('replaces a running wash when a new one is set, and ignores untagged entities', () => {
    const { cameraId, ctx } = setup();
    const system = makeCameraWashSystem<Ctx>({ cameraTag: CameraTag });
    const washes = ctx.world.getStore(CameraWashDef);
    const other = ctx.world.createEntity();
    washes.set(other, makeCameraFlash({ durationMs: 100 }));

    washes.set(cameraId, makeCameraFlash({ durationMs: 100 }));
    step(system, ctx, 50);
    washes.set(cameraId, makeCameraFlash({ color: '#f00', durationMs: 100 }));
    step(system, ctx, 25);

    expect(washes.get(cameraId)).toMatchObject({ color: '#f00', elapsedMs: 25 });
    expect(washes.get(other)?.elapsedMs).toBe(0);
  });

  it('skips a tagged camera that has no wash', () => {
    const { ctx } = setup();
    const system = makeCameraWashSystem<Ctx>({ cameraTag: CameraTag });
    expect(() => step(system, ctx, 16)).not.toThrow();
  });
});
