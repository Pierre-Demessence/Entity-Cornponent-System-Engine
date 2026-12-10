import type { TerrainJobs, TerrainRequest, TerrainResponse } from './terrain-jobs';

import { WorkerPool } from '@pierre/ecs/modules/worker-pool';

/** The terrain jobs on a pool of Web Workers, and the pool's size and teardown. */
export interface WorkerJobs extends TerrainJobs {
  /** Workers in the pool: the world's data and mesh streamers share them, so their job caps add up to this. */
  size: number;
  dispose: () => void;
}

/** One worker fewer than the CPU's threads leaves the main thread its own, and two workers are the least that lets a mesh job run beside a generation job. */
function defaultPoolSize(): number {
  return Math.max(2, (globalThis.navigator?.hardwareConcurrency ?? 4) - 1);
}

/**
 * The terrain jobs of chunk columns generated from `seed` and meshed in Web
 * Workers. Cells go to a worker and meshes come back as moved buffers, never
 * copies.
 */
export function workerJobs(seed: number, size: number = defaultPoolSize()): WorkerJobs {
  const pool = new WorkerPool<TerrainRequest, TerrainResponse>(
    () => new Worker(new URL('./terrain.worker.ts', import.meta.url), { type: 'module' }),
    { size },
  );
  return {
    size: pool.size,
    dispose: () => pool.dispose(),
    generate: async (cx, cz) => {
      const response = await pool.run({ cx, cz, seed, type: 'generate' });
      if (response.type !== 'generate')
        throw new Error(`unexpected ${response.type} response to a generate job`);
      return response.cells;
    },
    mesh: async (cx, cz, padded) => {
      const response = await pool.run({ cx, cz, padded, type: 'mesh' }, { transfer: [padded.buffer as ArrayBuffer] });
      if (response.type !== 'mesh')
        throw new Error(`unexpected ${response.type} response to a mesh job`);
      return response.mesh;
    },
  };
}
