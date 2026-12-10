import type { TerrainJobs } from './terrain-jobs';

import { meshChunk } from './terrain-jobs';
import { generateChunk } from './worldgen';

/** The terrain jobs run on the calling thread, answering at once: the world's default jobs. */
export function inlineJobs(seed: number): TerrainJobs {
  return {
    mesh: meshChunk,
    generate: (cx, cz) => generateChunk(cx, cz, seed),
  };
}
