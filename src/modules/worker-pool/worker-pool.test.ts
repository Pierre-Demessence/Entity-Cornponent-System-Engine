import type { WorkerLike } from './worker-pool';

import { afterEach, describe, expect, it } from 'vitest';

import { handleJobs, WorkerPool } from './worker-pool';

interface Envelope { id: number; error?: unknown; input?: unknown; result?: unknown }

/** Wraps one end of a Node `MessageChannel` as a `WorkerLike`, so transfers really detach buffers. */
function portWorker(port: MessagePort): WorkerLike {
  return {
    postMessage: (message: unknown, transfer?: Transferable[]): void => port.postMessage(message, transfer ?? []),
    terminate: (): void => port.close(),
    addEventListener: (_type, listener): void => {
      port.addEventListener('message', listener as EventListener);
      port.start();
    },
  };
}

/** Resolves with the next message the far end of `port` receives. */
function nextMessage(port: MessagePort): Promise<Envelope> {
  return new Promise((resolve) => {
    port.addEventListener('message', (e) => {
      resolve((e as MessageEvent).data as Envelope);
    }, { once: true });
    port.start();
  });
}

// `handleJobs` installs its protocol on the worker global; tests fake that global.
afterEach(() => {
  const ctx = globalThis as unknown as Record<string, unknown>;
  delete ctx.onmessage;
  delete ctx.postMessage;
});

/** A fake worker that replies asynchronously by applying `handler` to the input. */
function makeMockWorker(handler: (input: unknown) => unknown): WorkerLike & { calls: number } {
  let listener: ((e: MessageEvent) => void) | null = null;
  const w = {
    calls: 0,
    addEventListener: (_type: 'message', l: (e: MessageEvent) => void): void => { listener = l; },
    terminate: (): void => {},
    postMessage: (message: unknown): void => {
      w.calls++;
      const { id, input } = message as { id: number; input: unknown };
      queueMicrotask(() => {
        let env: { error?: unknown; id: number; result?: unknown };
        try {
          env = { id, result: handler(input) };
        }
        catch (e) {
          env = { id, error: String(e) };
        }
        listener?.({ data: env } as MessageEvent);
      });
    },
  };
  return w;
}

describe('workerPool', () => {
  it('runs a job and resolves with the result', async () => {
    const pool = new WorkerPool<number, number>(() => makeMockWorker(n => (n as number) * 2), { size: 1 });
    expect(await pool.run(21)).toBe(42);
  });

  it('distributes jobs across all workers', async () => {
    const workers: Array<WorkerLike & { calls: number }> = [];
    const pool = new WorkerPool<number, number>(() => {
      const w = makeMockWorker(n => n as number);
      workers.push(w);
      return w;
    }, { size: 3 });
    await Promise.all([pool.run(1), pool.run(2), pool.run(3)]);
    expect(workers.filter(w => w.calls === 1).length).toBe(3);
  });

  it('queues jobs when every worker is busy (size 1)', async () => {
    const pool = new WorkerPool<number, number>(() => makeMockWorker(n => (n as number) + 100), { size: 1 });
    const results = await Promise.all([pool.run(1), pool.run(2), pool.run(3)]);
    expect(results).toEqual([101, 102, 103]);
  });

  it('rejects when the job throws', async () => {
    const boom = (): never => {
      throw new Error('boom');
    };
    const pool = new WorkerPool<number, number>(() => makeMockWorker(boom), { size: 1 });
    await expect(pool.run(1)).rejects.toBe('Error: boom');
  });

  it('dispose terminates every worker', () => {
    const terminated: number[] = [];
    let i = 0;
    const pool = new WorkerPool<number, number>(() => {
      const id = i++;
      const w = makeMockWorker(n => n as number);
      w.terminate = (): void => {
        terminated.push(id);
      };
      return w;
    }, { size: 2 });
    pool.dispose();
    expect(terminated.sort()).toEqual([0, 1]);
  });

  it('size is the worker count', () => {
    const pool = new WorkerPool<number, number>(() => makeMockWorker(n => n as number), { size: 3 });
    expect(pool.size).toBe(3);
    pool.dispose();
    expect(pool.size).toBe(0);
  });
});

describe('workerPool transfer', () => {
  it('posts the input buffer with run({ transfer }) and detaches it here', async () => {
    const { port1, port2 } = new MessageChannel();
    const pool = new WorkerPool<Uint8Array, number>(() => portWorker(port1), { size: 1 });
    const arrived = nextMessage(port2);
    const input = new Uint8Array([1, 2, 3]);
    void pool.run(input, { transfer: [input.buffer] });
    expect(input.byteLength).toBe(0);
    const env = await arrived;
    expect([...(env.input as Uint8Array)]).toEqual([1, 2, 3]);
    pool.dispose();
    port2.close();
  });

  it('copies the input and leaves it usable without options', async () => {
    const { port1, port2 } = new MessageChannel();
    const pool = new WorkerPool<Uint8Array, number>(() => portWorker(port1), { size: 1 });
    const arrived = nextMessage(port2);
    const input = new Uint8Array([4, 5]);
    void pool.run(input);
    expect(input.byteLength).toBe(2);
    expect([...((await arrived).input as Uint8Array)]).toEqual([4, 5]);
    pool.dispose();
    port2.close();
  });

  it('passes no transfer list to the worker without options', () => {
    const calls: unknown[][] = [];
    const worker = makeMockWorker(n => n);
    const post = worker.postMessage;
    worker.postMessage = (...args: unknown[]): void => {
      calls.push(args);
      (post as (...a: unknown[]) => void)(...args);
    };
    const pool = new WorkerPool<number, number>(() => worker, { size: 1 });
    void pool.run(1);
    expect(calls[0]).toHaveLength(1);
  });

  it('keeps the transfer list of a queued job until it is dispatched', async () => {
    const { port1, port2 } = new MessageChannel();
    const pool = new WorkerPool<Uint8Array, number>(() => portWorker(port1), { size: 1 });
    const first = nextMessage(port2);
    void pool.run(new Uint8Array([1]));
    const queued = new Uint8Array([9, 9]);
    void pool.run(queued, { transfer: [queued.buffer] });
    expect(queued.byteLength).toBe(2);

    const firstId = (await first).id;
    const second = nextMessage(port2);
    port2.postMessage({ id: firstId, result: 0 });
    const env = await second;
    expect(queued.byteLength).toBe(0);
    expect([...(env.input as Uint8Array)]).toEqual([9, 9]);
    pool.dispose();
    port2.close();
  });

  it('rejects a job that cannot be posted and keeps the worker usable', async () => {
    const { port1, port2 } = new MessageChannel();
    const pool = new WorkerPool<Uint8Array, number>(() => portWorker(port1), { size: 1 });
    const bad = new Uint8Array([1]);
    await expect(pool.run(bad, { transfer: [bad.buffer, bad.buffer] })).rejects.toBeDefined();

    const arrived = nextMessage(port2);
    void pool.run(new Uint8Array([7]));
    expect([...((await arrived).input as Uint8Array)]).toEqual([7]);
    pool.dispose();
    port2.close();
  });

  it('rejects a queued job that cannot be posted and moves on to the next one', async () => {
    const { port1, port2 } = new MessageChannel();
    const pool = new WorkerPool<Uint8Array, number>(() => portWorker(port1), { size: 1 });
    const first = nextMessage(port2);
    const firstDone = pool.run(new Uint8Array([1]));
    const bad = new Uint8Array([2]);
    const badDone = pool.run(bad, { transfer: [bad.buffer, bad.buffer] });
    const third = new Uint8Array([3]);
    const thirdDone = pool.run(third);

    const firstId = (await first).id;
    const next = nextMessage(port2);
    port2.postMessage({ id: firstId, result: 10 });
    await expect(badDone).rejects.toBeDefined();
    const thirdEnv = await next;
    expect([...(thirdEnv.input as Uint8Array)]).toEqual([3]);
    port2.postMessage({ id: thirdEnv.id, result: 30 });
    expect(await firstDone).toBe(10);
    expect(await thirdDone).toBe(30);
    pool.dispose();
    port2.close();
  });

  it('round-trips a job through handleJobs with the result buffer transferred', async () => {
    const { port1, port2 } = new MessageChannel();
    const ctx = globalThis as unknown as Record<string, unknown>;
    let producedBuffer: ArrayBuffer | undefined;
    ctx.postMessage = (message: unknown, transfer?: Transferable[]): void => port2.postMessage(message, transfer ?? []);
    handleJobs(
      (n: number) => {
        const out = new Float32Array([n, n * 2]);
        producedBuffer = out.buffer as ArrayBuffer;
        return out;
      },
      { transfer: out => [out.buffer] },
    );
    const onmessage = ctx.onmessage as (e: { data: unknown }) => void;
    port2.addEventListener('message', (e) => {
      onmessage({ data: (e as MessageEvent).data });
    });
    port2.start();

    const pool = new WorkerPool<number, Float32Array>(() => portWorker(port1), { size: 1 });
    const result = await pool.run(21);
    expect([...result]).toEqual([21, 42]);
    expect(producedBuffer?.byteLength).toBe(0);
    pool.dispose();
    port2.close();
  });
});

describe('handleJobs', () => {
  const ctx = globalThis as unknown as Record<string, unknown>;

  /** Fakes the worker global, then delivers one job and returns what was posted back. */
  async function runJob<TIn, TOut>(
    fn: (input: TIn) => TOut,
    options: Parameters<typeof handleJobs<TIn, TOut>>[1],
    input: TIn,
  ): Promise<unknown[]> {
    const posted = new Promise<unknown[]>((resolve) => {
      ctx.postMessage = (...args: unknown[]): void => resolve(args);
    });
    handleJobs(fn, options);
    (ctx.onmessage as (e: { data: unknown }) => void)({ data: { id: 7, input } });
    return posted;
  }

  it('posts the picked buffers as the transfer list', async () => {
    const out = new Uint8Array([1, 2]);
    const args = await runJob(() => out, { transfer: r => [r.buffer] }, 0);
    expect(args[0]).toEqual({ id: 7, result: out });
    expect(args[1]).toEqual([out.buffer]);
  });

  it('posts a single argument without options', async () => {
    const args = await runJob((n: number) => n + 1, undefined, 1);
    expect(args).toEqual([{ id: 7, result: 2 }]);
  });

  it('reports a thrown error without a transfer list', async () => {
    const args = await runJob(
      (): number => {
        throw new Error('nope');
      },
      { transfer: () => [new ArrayBuffer(1)] },
      0,
    );
    expect(args).toEqual([{ id: 7, error: 'Error: nope' }]);
  });
});
