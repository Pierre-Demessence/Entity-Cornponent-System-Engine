import type { TerrainRequest, TerrainResponse } from './terrain-jobs';

import { handleJobs } from '@pierre/ecs/modules/worker-pool';

import { meshChunk, meshCoarse, ownLight } from './terrain-jobs';
import { generateChunk } from './worldgen';

handleJobs<TerrainRequest, TerrainResponse>(
  (request) => {
    switch (request.type) {
      case 'coarse':
        return { mesh: meshCoarse(request.x, request.z, request.level, request.edits, (cx, cz) => generateChunk(cx, cz, request.seed)), type: 'coarse' };
      case 'generate': {
        const cells = generateChunk(request.cx, request.cz, request.seed);
        return { cells, light: ownLight(cells), type: 'generate' };
      }
      case 'mesh':
        return { mesh: meshChunk(request.cx, request.cz, request.padded, request.sides, request.light), type: 'mesh' };
    }
  },
  {
    // The worker keeps nothing of a result, so its buffers move to the main thread.
    transfer: response => response.type === 'generate'
      ? [response.cells.buffer as ArrayBuffer, response.light.buffer as ArrayBuffer]
      : [response.mesh.positions.buffer as ArrayBuffer, response.mesh.colors.buffer as ArrayBuffer, response.mesh.indices.buffer as ArrayBuffer],
  },
);
