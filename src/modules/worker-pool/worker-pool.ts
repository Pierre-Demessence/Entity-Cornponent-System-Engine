/**
 * Minimal Worker surface the pool needs — satisfied by a real DOM `Worker`,
 * and easy to fake in tests.
 */
export interface WorkerLike {
  postMessage: {
    (message: unknown): void;
    (message: unknown, transfer: Transferable[]): void;
  };
  addEventListener: (type: 'message', listener: (e: MessageEvent) => void) => void;
  terminate: () => void;
}

/** Options for a `WorkerPool`: the number of workers (`size`, default `navigator.hardwareConcurrency`). */
export interface WorkerPoolOptions {
  /** Number of workers. Defaults to `navigator.hardwareConcurrency` (or 4). */
  size?: number;
}

/** Options for one {@link WorkerPool.run} call. */
export interface RunOptions {
  /**
   * Objects moved to the worker instead of copied (`ArrayBuffer`, `MessagePort`,
   * `ImageBitmap`, …). The sender's side is detached once the job is posted, so
   * a buffer listed here must not be read or written again by the caller.
   */
  transfer?: Transferable[];
}

/** Options for {@link handleJobs}. */
export interface HandleJobsOptions<TOut> {
  /**
   * Picks the objects of a job's result that move back to the pool instead of
   * being copied, e.g. `r => [r.positions.buffer]`. They are detached in the
   * worker once the result is posted. Without it the result is copied.
   */
  transfer?: (result: TOut) => Transferable[];
}

interface PoolJob {
  input: unknown;
  transfer: Transferable[] | undefined;
  reject: (error: unknown) => void;
  resolve: (result: unknown) => void;
}

interface Envelope {
  id: number;
  error?: unknown;
  input?: unknown;
  result?: unknown;
}

function defaultSize(): number {
  const n = (globalThis.navigator as Navigator | undefined)?.hardwareConcurrency;
  return typeof n === 'number' && n > 0 ? n : 4;
}

/**
 * A fixed pool of Web Workers that runs jobs off the main thread. Pass a spawn
 * function (typically `() => new Worker(new URL('./job.worker.ts',
 * import.meta.url), { type: 'module' })`); each {@link run} returns a Promise
 * that resolves with the worker's result. Jobs queue when every worker is busy
 * and dispatch as workers free up. The worker script wires the message protocol
 * via {@link handleJobs}.
 *
 * This is task parallelism (offload a whole job), distinct from data
 * parallelism over shared memory — see docs/decisions.md, "Task parallelism
 * and data parallelism are separate tools".
 */
export class WorkerPool<TIn, TOut> {
  private readonly busy = new Map<WorkerLike, { id: number; job: PoolJob }>();
  private readonly idle: WorkerLike[] = [];
  private nextId = 1;
  private readonly queue: PoolJob[] = [];
  private readonly workers: WorkerLike[] = [];

  constructor(spawn: () => WorkerLike, options: WorkerPoolOptions = {}) {
    const size = options.size ?? defaultSize();
    for (let i = 0; i < size; i++) {
      const w = spawn();
      w.addEventListener('message', (e: MessageEvent) => this.onMessage(w, e.data as Envelope));
      this.workers.push(w);
      this.idle.push(w);
    }
  }

  private dispatch(w: WorkerLike, job: PoolJob): void {
    const id = this.nextId++;
    this.busy.set(w, { id, job });
    const env: Envelope = { id, input: job.input };
    try {
      if (job.transfer)
        w.postMessage(env, job.transfer);
      else
        w.postMessage(env);
    }
    catch (error) {
      // A post can throw (DataCloneError: detached or duplicate buffer, non-cloneable input);
      // the worker never got the job, so it must not stay marked busy.
      this.busy.delete(w);
      job.reject(error);
      this.release(w);
    }
  }

  /** Terminate every worker and drop any queued jobs. */
  dispose(): void {
    for (const w of this.workers) w.terminate();
    this.workers.length = 0;
    this.idle.length = 0;
    this.busy.clear();
    this.queue.length = 0;
  }

  private onMessage(w: WorkerLike, env: Envelope): void {
    const entry = this.busy.get(w);
    if (!entry || entry.id !== env.id)
      return;
    this.busy.delete(w);
    if (env.error !== undefined)
      entry.job.reject(env.error);
    else
      entry.job.resolve(env.result);

    this.release(w);
  }

  /** Hands a free worker the next queued job, or parks it as idle. */
  private release(w: WorkerLike): void {
    const next = this.queue.shift();
    if (next)
      this.dispatch(w, next);
    else
      this.idle.push(w);
  }

  /**
   * Run one job. Resolves with the worker's result, or rejects if it threw.
   * `options.transfer` moves the listed objects to the worker (detaching them
   * here) instead of copying them; a job that waits in the queue keeps its list
   * and detaches when it is dispatched. The Promise also rejects when the job
   * cannot be posted (e.g. a buffer in `transfer` is already detached); the
   * worker stays in the pool.
   */
  run(input: TIn, options: RunOptions = {}): Promise<TOut> {
    return new Promise<TOut>((resolve, reject) => {
      const job: PoolJob = { input, reject, resolve: resolve as (r: unknown) => void, transfer: options.transfer };
      const w = this.idle.pop();
      if (w)
        this.dispatch(w, job);
      else
        this.queue.push(job);
    });
  }

  /** Number of workers in the pool; `0` after {@link dispose}. */
  get size(): number {
    return this.workers.length;
  }
}

/**
 * Worker-side counterpart to {@link WorkerPool}: wires the message protocol so
 * the worker script only supplies the job function. Handles both sync and async
 * jobs and reports thrown errors back to the pool (rejecting the Promise).
 *
 * @example
 * // job.worker.ts
 * handleJobs((input: MyInput) => heavyCompute(input));
 *
 * @example
 * // Hand a typed array's buffer back without copying it (the buffer must be
 * // an `ArrayBuffer`, not a `SharedArrayBuffer`).
 * handleJobs(
 *   (input: MyInput) => ({ positions: new Float32Array(build(input)) }),
 *   { transfer: result => [result.positions.buffer] },
 * );
 */
export function handleJobs<TIn, TOut>(
  fn: (input: TIn) => Promise<TOut> | TOut,
  options: HandleJobsOptions<TOut> = {},
): void {
  const ctx = globalThis as unknown as {
    onmessage: ((e: MessageEvent) => void) | null;
    postMessage: (message: unknown, transfer?: Transferable[]) => void;
  };
  ctx.onmessage = (e): void => {
    const { id, input } = e.data as { id: number; input: unknown };
    void (async () => {
      try {
        const result = await fn(input as TIn);
        const transfer = options.transfer?.(result);
        if (transfer)
          ctx.postMessage({ id, result }, transfer);
        else
          ctx.postMessage({ id, result });
      }
      catch (err) {
        ctx.postMessage({ id, error: String(err) });
      }
    })();
  };
}
