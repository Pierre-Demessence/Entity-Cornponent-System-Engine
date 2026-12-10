import type { TerrainRequest, TerrainResponse } from './terrain-jobs';

import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';

import { Block } from './blocks';
import { PADDED_SIZE } from './terrain-jobs';
import { CHUNK, HEIGHT } from './voxels';
import { workerJobs } from './worker-jobs';

// A worker script installs its protocol on the worker global (`handleJobs`), so these tests import
// it in the test's own global and drive it by hand, then through `workerJobs` over a loopback Worker.
interface WorkerGlobal {
  onmessage: ((e: { data: unknown }) => void) | null;
  postMessage: ((message: unknown, transfer?: Transferable[]) => void) | undefined;
}
const ctx = globalThis as unknown as WorkerGlobal;

interface Reply { id: number; error?: string; result?: TerrainResponse }

beforeAll(async () => {
  await import('./terrain.worker');
});

afterEach(() => {
  ctx.postMessage = undefined;
  vi.unstubAllGlobals();
});

/** Delivers one request to the worker script and returns the reply it posted, with its transfer list. */
async function send(request: TerrainRequest): Promise<{ reply: Reply; transfer: Transferable[] | undefined }> {
  const posted = new Promise<{ reply: Reply; transfer: Transferable[] | undefined }>((resolve) => {
    ctx.postMessage = (message, transfer): void => resolve({ reply: message as Reply, transfer });
  });
  ctx.onmessage!({ data: { id: 3, input: request } });
  return posted;
}

function paddedWithStone(): Uint8Array {
  const out = new Uint8Array(PADDED_SIZE.x * PADDED_SIZE.y * PADDED_SIZE.z);
  out[1 + PADDED_SIZE.x * (11 + PADDED_SIZE.y * 1)] = Block.Stone;
  return out;
}

describe('terrain.worker', () => {
  it('answers a generate request with the column and moves its buffer', async () => {
    const { reply, transfer } = await send({ cx: 2, cz: -1, seed: 7, type: 'generate' });
    expect(reply.id).toBe(3);
    const result = reply.result!;
    if (result.type !== 'generate')
      throw new Error('expected a generate response');
    expect(result.cells).toHaveLength(CHUNK * HEIGHT * CHUNK);
    expect(transfer).toEqual([result.cells.buffer]);
  });

  it('answers a mesh request with the mesh and moves its three distinct buffers', async () => {
    const { reply, transfer } = await send({ cx: 0, cz: 0, padded: paddedWithStone(), type: 'mesh' });
    const result = reply.result!;
    if (result.type !== 'mesh')
      throw new Error('expected a mesh response');
    const { colors, indices, positions } = result.mesh;
    expect(indices.length).toBeGreaterThan(0);
    expect(transfer).toEqual([positions.buffer, colors.buffer, indices.buffer]);
    expect(new Set(transfer).size).toBe(3);
    for (const buffer of transfer!)
      expect(buffer).toBeInstanceOf(ArrayBuffer);
  });

  it('reports a request it cannot serve instead of posting a result', async () => {
    const { reply, transfer } = await send({ cx: 0, cz: 0, padded: new Uint8Array(10), type: 'mesh' });
    expect(reply.error).toContain('RangeError');
    expect(transfer).toBeUndefined();
  });
});

describe('workerJobs', () => {
  /** A Worker that runs the worker script in this thread and hands its replies back to the pool. */
  function stubWorker(respond?: (request: TerrainRequest) => TerrainResponse): void {
    class LoopbackWorker {
      private listener: ((e: MessageEvent) => void) | null = null;
      addEventListener(_type: 'message', listener: (e: MessageEvent) => void): void {
        this.listener = listener;
      }

      postMessage(message: { id: number; input: TerrainRequest }): void {
        if (respond) {
          const result = respond(message.input);
          queueMicrotask(() => this.listener?.({ data: { id: message.id, result } } as MessageEvent));
          return;
        }
        ctx.postMessage = (reply): void => {
          queueMicrotask(() => this.listener?.({ data: reply } as MessageEvent));
        };
        ctx.onmessage!({ data: message });
      }

      terminate(): void {}
    }
    vi.stubGlobal('Worker', LoopbackWorker);
  }

  it('generates and meshes a column through the pool', async () => {
    stubWorker();
    const jobs = workerJobs(7, 1);
    const cells = await jobs.generate(0, 0);
    expect(cells).toHaveLength(CHUNK * HEIGHT * CHUNK);
    const mesh = await jobs.mesh(0, 0, paddedWithStone());
    expect(mesh.indices.length).toBeGreaterThan(0);
    jobs.dispose();
  });

  it('rejects a response of the wrong type', async () => {
    stubWorker(() => ({ cells: new Uint8Array(0), type: 'generate' }));
    const jobs = workerJobs(7, 1);
    await expect(jobs.mesh(0, 0, paddedWithStone())).rejects.toThrow('unexpected generate response to a mesh job');
    jobs.dispose();
  });
});
