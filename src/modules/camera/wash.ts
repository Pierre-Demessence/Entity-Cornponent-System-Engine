import type { ComponentDef, EcsWorld, SchedulableSystem, TagDef } from '#index';
import type { Easing } from '../easing';

import { simpleComponent } from '#index';

import { linear } from '../easing';
import { clamp01, lerp } from '../math';

/** Which effect a {@link CameraWash} is; the wash system eases a flash, a fade-in and a fade-out each with its own curve. */
export type CameraWashKind = 'fade' | 'flash';

/**
 * A full-view colour wash on a camera: a flash or a fade. The wash system
 * advances `elapsedMs` and rewrites `alpha` each tick; the game draws `color` at
 * `alpha` over the whole view, after the world (see the README).
 *
 * A flash and a fade-in run from a visible alpha down to `0` and remove the
 * component when they finish. A fade-out runs up to its target and is held
 * there until the game deletes the component, as in Phaser's `Camera.fade`.
 */
export interface CameraWash {
  /** Current overlay opacity in `[0, 1]`; at the start of the effect it equals `from`. */
  alpha: number;
  /** Any CSS colour string. */
  color: string;
  durationMs: number;
  elapsedMs: number;
  /** Alpha at `elapsedMs = 0`. */
  from: number;
  kind: CameraWashKind;
  /** Alpha once `elapsedMs = durationMs`. */
  to: number;
}

const baseWashDef = simpleComponent<CameraWash>('cameraWash', {
  alpha: 'number',
  color: 'string',
  durationMs: 'number',
  elapsedMs: 'number',
  from: 'number',
  kind: 'string',
  to: 'number',
});

/** Component def for {@link CameraWash}; registered under `'cameraWash'`, which no tag may reuse. */
export const CameraWashDef: ComponentDef<CameraWash> = {
  ...baseWashDef,
  deserialize(raw, label) {
    const wash = baseWashDef.deserialize(raw, label);
    if (wash.kind !== 'fade' && wash.kind !== 'flash')
      throw new Error(`${label}.kind: expected 'fade' or 'flash', got '${wash.kind}'`);
    return wash;
  },
};

/** Options for {@link makeCameraFlash}. */
export interface CameraFlashOptions {
  /** Default `'#fff'`. */
  color?: string;
  durationMs: number;
  /** Starting opacity, clamped to `[0, 1]`; default `1`. */
  intensity?: number;
}

/** A flash: the colour appears at `intensity` and clears over `durationMs` (Phaser `Camera.flash`). */
export function makeCameraFlash(options: CameraFlashOptions): CameraWash {
  const from = clamp01(options.intensity ?? 1);
  return {
    alpha: from,
    color: options.color ?? '#fff',
    durationMs: options.durationMs,
    elapsedMs: 0,
    from,
    kind: 'flash',
    to: 0,
  };
}

/** `'out'` fades the view into the colour; `'in'` fades it back out of the colour. */
export type CameraFadeDirection = 'in' | 'out';

/** Options for {@link makeCameraFade}. */
export interface CameraFadeOptions {
  /** Default `'#000'`. */
  color?: string;
  /** Default `'out'`. */
  direction?: CameraFadeDirection;
  durationMs: number;
}

/**
 * A fade to or from a solid colour over `durationMs`. A fade-out is held at full
 * opacity until the game deletes the {@link CameraWashDef} component, so the
 * scene stays hidden through a level change; a fade-in then clears it.
 */
export function makeCameraFade(options: CameraFadeOptions): CameraWash {
  const out = (options.direction ?? 'out') === 'out';
  const from = out ? 0 : 1;
  return {
    alpha: from,
    color: options.color ?? '#000',
    durationMs: options.durationMs,
    elapsedMs: 0,
    from,
    kind: 'fade',
    to: out ? 1 : 0,
  };
}

/** The tick-context {@link makeCameraWashSystem} reads: `world` and optional `dtMs`. */
export interface CameraWashTickCtx { dtMs?: number; world: EcsWorld }

/** Options for {@link makeCameraWashSystem}. */
export interface CameraWashSystemOptions {
  name?: string;
  cameraTag: TagDef;
  /** Curve for fade-ins (the colour clearing); default `linear`. */
  fadeInEasing?: Easing;
  /** Curve for fade-outs (the view dissolving into the colour); default `linear`. */
  fadeOutEasing?: Easing;
  /** Curve for flashes; default `linear`. Use an ease-out for a bright start that settles quickly. */
  flashEasing?: Easing;
  runAfter?: string[];
}

/**
 * Returns a system that, each tick, advances the {@link CameraWash} on every
 * `cameraTag`-tagged entity by `ctx.dtMs` and rewrites its `alpha` along the
 * kind's easing curve (clamped to `[0, 1]`, so overshooting curves stay valid).
 * A wash that has cleared to `0` is removed. Without `dtMs` nothing advances.
 *
 * Starting a wash on a camera replaces the one running there.
 */
export function makeCameraWashSystem<TCtx extends CameraWashTickCtx>(
  options: CameraWashSystemOptions,
): SchedulableSystem<TCtx> {
  const {
    name = 'camera-wash',
    cameraTag,
    fadeInEasing = linear,
    fadeOutEasing = linear,
    flashEasing = linear,
    runAfter,
  } = options;
  return {
    name,
    runAfter,
    run(ctx) {
      const dtMs = ctx.dtMs ?? 0;
      const washes = ctx.world.getStore(CameraWashDef);
      for (const cameraId of ctx.world.getTag(cameraTag)) {
        const wash = washes.get(cameraId);
        if (!wash)
          continue;
        wash.elapsedMs = Math.min(wash.durationMs, wash.elapsedMs + dtMs);
        const t = wash.durationMs > 0 ? wash.elapsedMs / wash.durationMs : 1;
        const easing = wash.kind === 'flash' ? flashEasing : wash.to === 0 ? fadeInEasing : fadeOutEasing;
        wash.alpha = clamp01(lerp(wash.from, wash.to, easing(t)));
        if (t >= 1 && wash.to === 0)
          washes.delete(cameraId);
      }
    },
  };
}
