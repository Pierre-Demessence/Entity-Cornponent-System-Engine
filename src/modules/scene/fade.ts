import type { EcsWorld, EntityId, TagDef } from '#index';
import type { SceneTransition, SceneTransitionPhase } from './scene-stack';

import { CameraWashDef, makeCameraFade } from '../camera';

/** Options for {@link makeFadeTransition}. */
export interface FadeTransitionOptions {
  /** The cameras that fade: every entity with this tag, looked up when each half starts. */
  cameraTag: TagDef;
  /** Any CSS colour; default `'#000'`. */
  color?: string;
  /** Length of the fade-out in milliseconds, and of the fade-in unless `inDurationMs` is given. */
  durationMs: number;
  /** Length of the fade-in in milliseconds; default `durationMs`. */
  inDurationMs?: number;
}

/**
 * A scene transition that fades every `cameraTag` camera to a colour before the
 * change and back after it, with `modules/camera`'s fade. The game registers
 * `CameraWashDef`, runs the camera wash system (not gated by scenes) and draws
 * the wash, as the camera README shows.
 *
 * With no tagged camera both halves are done at once. The fade-in starts on the
 * cameras of the world current after the hooks, so a world swapped in or a
 * camera respawned by `enter` is covered.
 */
export function makeFadeTransition(options: FadeTransitionOptions): SceneTransition {
  const { cameraTag, color, durationMs, inDurationMs = durationMs } = options;

  function cameras(world: EcsWorld): EntityId[] {
    return [...world.getTag(cameraTag)];
  }

  return {
    cancel(world) {
      const washes = world.getStore(CameraWashDef);
      for (const id of cameras(world)) {
        if (washes.get(id)?.kind === 'fade')
          washes.delete(id);
      }
    },
    isDone(world, phase: SceneTransitionPhase) {
      const washes = world.getStore(CameraWashDef);
      for (const id of cameras(world)) {
        const wash = washes.get(id);
        if (wash?.kind !== 'fade')
          continue;
        if (phase === 'in' ? wash.to === 0 : wash.to === 1 && wash.elapsedMs < wash.durationMs)
          return false;
      }
      return true;
    },
    start(world, phase) {
      const washes = world.getStore(CameraWashDef);
      const fade = makeCameraFade({
        color,
        direction: phase,
        durationMs: phase === 'out' ? durationMs : inDurationMs,
      });
      for (const id of cameras(world))
        washes.set(id, { ...fade });
    },
  };
}
