import type { Vec3 } from '../math';

/** Largest chunk coordinate, positive or negative, a {@link ChunkStreamer} addresses on each axis. */
const MAX_CHUNK_COORD = 65536;
const KEY_BASE = 2 * MAX_CHUNK_COORD + 1;

/**
 * Where a chunk stands: `'unloaded'` (no record), `'waiting'` (wanted, held back
 * by `ready`), `'loading'` (its job is running or finished but not yet applied),
 * `'loaded'` (it has a value) or `'failed'` (its job threw).
 */
export type ChunkStatus = 'failed' | 'loaded' | 'loading' | 'unloaded' | 'waiting';

/** An inclusive box of chunk coordinates. */
export interface ChunkBounds {
  /** Largest chunk coordinate on each axis. */
  max: Vec3;
  /** Smallest chunk coordinate on each axis. */
  min: Vec3;
}

/** Options for {@link ChunkStreamer}. */
export interface ChunkStreamerOptions<T> {
  /**
   * Chunks that exist, as inclusive chunk coordinates. Default: every chunk up to
   * 65,536 either side of the origin on each axis. A 2D game sets the `z` range to
   * `0..0`; a column world sets the `y` range to `0..0`.
   */
  bounds?: ChunkBounds;
  /** Size of one chunk in world units on each axis, positive numbers. Chunk `(0, 0, 0)` starts at the origin. */
  chunkSize: Vec3;
  /** Distance, in world units, from a source within which chunks are loaded. */
  loadRadius: number;
  /** The most results applied by one `update`. Default `Infinity`. */
  maxAppliedPerUpdate?: number;
  /** The most jobs running or finished but not yet applied at once. Default `4`. */
  maxInFlight?: number;
  /** Distance from every source beyond which a chunk is unloaded. Default `loadRadius`. */
  unloadRadius?: number;
  /**
   * Builds a chunk's value. Return the value, or a promise of it for work done
   * elsewhere (a worker, a fetch). A throw or a rejection calls `onError`.
   */
  load: (coord: Readonly<Vec3>) => PromiseLike<T> | T;
  /** Called when a job throws or rejects; the chunk is then `'failed'`. */
  onError?: (coord: Readonly<Vec3>, error: unknown) => void;
  /** Called when a result is applied; `previous` is the value it replaces, if any. */
  onLoad?: (coord: Readonly<Vec3>, value: T, previous: T | undefined) => void;
  /** Called once when a chunk that has a value is unloaded. */
  onUnload?: (coord: Readonly<Vec3>, value: T) => void;
  /**
   * Return `false` to hold a chunk back; it is asked again on every `update`.
   * Only asked while a job slot is free, so a held chunk reads `'waiting'` only
   * then. Default: always ready.
   */
  ready?: (coord: Readonly<Vec3>) => boolean;
}

interface Job<T> {
  cancelled: boolean;
  error: unknown;
  ok: boolean;
  settled: boolean;
  value: T | undefined;
}

interface ChunkRecord<T> {
  readonly coord: Readonly<Vec3>;
  hasValue: boolean;
  job: Job<T> | undefined;
  readonly key: number;
  /** A loaded chunk waits for a slot to re-run its job. */
  reloadPending: boolean;
  /** A reload was requested while the first job ran: run once more after it is applied. */
  rerun: boolean;
  status: ChunkStatus;
  value: T | undefined;
}

interface Candidate {
  cx: number;
  cy: number;
  cz: number;
  distance: number;
}

function keyOf(cx: number, cy: number, cz: number): number {
  if (!Number.isInteger(cx) || !Number.isInteger(cy) || !Number.isInteger(cz))
    return -1;
  if (Math.abs(cx) > MAX_CHUNK_COORD || Math.abs(cy) > MAX_CHUNK_COORD || Math.abs(cz) > MAX_CHUNK_COORD)
    return -1;
  return (cx + MAX_CHUNK_COORD) + KEY_BASE * ((cy + MAX_CHUNK_COORD) + KEY_BASE * (cz + MAX_CHUNK_COORD));
}

function compareByDistance(a: Candidate, b: Candidate): number {
  return a.distance - b.distance || a.cx - b.cx || a.cy - b.cy || a.cz - b.cz;
}

function isThenable<T>(value: PromiseLike<T> | T): value is PromiseLike<T> {
  return typeof value === 'object' && value !== null && typeof (value as { then?: unknown }).then === 'function';
}

function requirePositive(name: string, value: number): void {
  if (!(value > 0) || !Number.isFinite(value))
    throw new RangeError(`ChunkStreamer: ${name} must be a positive number, got ${value}`);
}

function requireCoord(name: string, value: number): void {
  if (!Number.isInteger(value) || Math.abs(value) > MAX_CHUNK_COORD)
    throw new RangeError(`ChunkStreamer: bounds.${name} must be an integer within ±${MAX_CHUNK_COORD}, got ${value}`);
}

/**
 * Keeps chunks of a world loaded around the points that need them. Each
 * {@link update} takes the current source positions (a player, a camera),
 * loads the chunks within `loadRadius` of one of them, nearest first, through
 * the `load` job you supply, and unloads the ones left farther than
 * `unloadRadius` from all of them. It holds plain data and callbacks: no world,
 * no entities, and the value of a chunk is whatever `load` returns.
 *
 * Distances are measured from a source's exact position to the chunk's box, in
 * the same world units as `chunkSize`. At most `maxInFlight` jobs run or wait to
 * be applied at once; a synchronous `load` counts as in flight until the same
 * `update` applies it, so an update starts at most `maxInFlight` of them. An
 * asynchronous result is applied in the first `update` after it settles, and at
 * most `maxAppliedPerUpdate` results are applied per `update`.
 *
 * Callbacks may call {@link reload}, {@link unload} and the read methods; they
 * must not call {@link update}, which throws when re-entered. An exception from
 * a callback leaves the streamer consistent and propagates out of `update`.
 */
export class ChunkStreamer<T> {
  private applying = false;
  private readonly bounds: ChunkBounds;
  private readonly chunkSize: Readonly<Vec3>;
  private readonly loadFn: (coord: Readonly<Vec3>) => PromiseLike<T> | T;
  private readonly loadRadius: number;
  private readonly maxApplied: number;
  private readonly maxInFlight: number;
  private readonly onError: ((coord: Readonly<Vec3>, error: unknown) => void) | undefined;
  private readonly onLoad: ((coord: Readonly<Vec3>, value: T, previous: T | undefined) => void) | undefined;
  private readonly onUnload: ((coord: Readonly<Vec3>, value: T) => void) | undefined;
  private readonly ready: ((coord: Readonly<Vec3>) => boolean) | undefined;
  private readonly records = new Map<number, ChunkRecord<T>>();
  /** Jobs running, plus finished ones not applied yet, plus discarded ones still running. */
  private running = 0;
  private sources: readonly Readonly<Vec3>[] = [];
  private readonly unloadRadius: number;

  constructor(options: ChunkStreamerOptions<T>) {
    const { chunkSize, loadRadius } = options;
    requirePositive('chunkSize.x', chunkSize.x);
    requirePositive('chunkSize.y', chunkSize.y);
    requirePositive('chunkSize.z', chunkSize.z);
    if (!(loadRadius >= 0) || !Number.isFinite(loadRadius))
      throw new RangeError(`ChunkStreamer: loadRadius must be a non-negative number, got ${loadRadius}`);
    const unloadRadius = options.unloadRadius ?? loadRadius;
    if (!(unloadRadius >= loadRadius))
      throw new RangeError(`ChunkStreamer: unloadRadius (${unloadRadius}) must not be below loadRadius (${loadRadius})`);
    const maxInFlight = options.maxInFlight ?? 4;
    if (!(maxInFlight >= 1))
      throw new RangeError(`ChunkStreamer: maxInFlight must be at least 1, got ${maxInFlight}`);
    const maxApplied = options.maxAppliedPerUpdate ?? Infinity;
    if (!(maxApplied >= 1))
      throw new RangeError(`ChunkStreamer: maxAppliedPerUpdate must be at least 1, got ${maxApplied}`);
    const bounds = options.bounds ?? {
      max: { x: MAX_CHUNK_COORD, y: MAX_CHUNK_COORD, z: MAX_CHUNK_COORD },
      min: { x: -MAX_CHUNK_COORD, y: -MAX_CHUNK_COORD, z: -MAX_CHUNK_COORD },
    };
    for (const axis of ['x', 'y', 'z'] as const) {
      requireCoord(`min.${axis}`, bounds.min[axis]);
      requireCoord(`max.${axis}`, bounds.max[axis]);
      if (bounds.min[axis] > bounds.max[axis])
        throw new RangeError(`ChunkStreamer: bounds.min.${axis} (${bounds.min[axis]}) is above bounds.max.${axis} (${bounds.max[axis]})`);
    }
    this.bounds = { max: { ...bounds.max }, min: { ...bounds.min } };
    this.chunkSize = { ...chunkSize };
    this.loadRadius = loadRadius;
    this.unloadRadius = unloadRadius;
    this.maxInFlight = maxInFlight;
    this.maxApplied = maxApplied;
    this.loadFn = options.load;
    this.ready = options.ready;
    this.onLoad = options.onLoad;
    this.onUnload = options.onUnload;
    this.onError = options.onError;
  }

  private apply(): void {
    const settled: Candidate[] = [];
    for (const record of this.records.values()) {
      if (record.job?.settled)
        settled.push({ cx: record.coord.x, cy: record.coord.y, cz: record.coord.z, distance: this.distanceToBox(record.coord.x, record.coord.y, record.coord.z) });
    }
    if (settled.length === 0)
      return;
    settled.sort(compareByDistance);
    let applied = 0;
    for (const { cx, cy, cz } of settled) {
      const record = this.records.get(keyOf(cx, cy, cz));
      const job = record?.job;
      if (!record || !job?.settled)
        continue;
      if (job.ok) {
        if (applied >= this.maxApplied)
          continue;
        applied++;
        this.applyValue(record, job);
      }
      else {
        this.applyError(record, job);
      }
    }
  }

  private applyError(record: ChunkRecord<T>, job: Job<T>): void {
    const retry = record.rerun;
    record.job = undefined;
    record.rerun = false;
    record.reloadPending = false;
    record.status = 'failed';
    this.running--;
    this.onError?.(record.coord, job.error);
    if (retry && this.records.get(record.key) === record)
      this.reload(record.coord.x, record.coord.y, record.coord.z);
  }

  private applyValue(record: ChunkRecord<T>, job: Job<T>): void {
    const previous = record.value;
    record.job = undefined;
    record.hasValue = true;
    record.value = job.value;
    record.status = 'loaded';
    record.reloadPending = record.rerun;
    record.rerun = false;
    this.running--;
    this.onLoad?.(record.coord, job.value as T, previous);
  }

  private cancel(job: Job<T>): void {
    job.cancelled = true;
    if (job.settled)
      this.running--;
  }

  /** The chunk containing a world position, as chunk coordinates. */
  chunkCoordOf(position: Readonly<Vec3>): Vec3 {
    return {
      x: Math.floor(position.x / this.chunkSize.x),
      y: Math.floor(position.y / this.chunkSize.y),
      z: Math.floor(position.z / this.chunkSize.z),
    };
  }

  /** Unloads every chunk, calling `onUnload` for each one that has a value, and discards running jobs. */
  clear(): void {
    for (const record of [...this.records.values()])
      this.drop(record);
  }

  private dispatch(): void {
    if (this.running >= this.maxInFlight)
      return;
    const reloads: Candidate[] = [];
    for (const record of this.records.values()) {
      if (record.reloadPending && !record.job)
        reloads.push({ cx: record.coord.x, cy: record.coord.y, cz: record.coord.z, distance: this.distanceToBox(record.coord.x, record.coord.y, record.coord.z) });
    }
    reloads.sort(compareByDistance);
    for (const { cx, cy, cz } of reloads) {
      if (this.running >= this.maxInFlight)
        return;
      const record = this.records.get(keyOf(cx, cy, cz));
      if (!record || record.job || !record.reloadPending || this.ready?.(record.coord) === false)
        continue;
      // A callback may have unloaded the record meanwhile.
      if (this.records.get(record.key) !== record)
        continue;
      record.reloadPending = false;
      this.start(record);
    }
    if (this.running >= this.maxInFlight)
      return;
    for (const { cx, cy, cz } of this.wantedCandidates()) {
      if (this.running >= this.maxInFlight)
        return;
      const key = keyOf(cx, cy, cz);
      let record = this.records.get(key);
      if (record && record.status !== 'waiting')
        continue;
      if (!record) {
        record = { coord: { x: cx, y: cy, z: cz }, hasValue: false, job: undefined, key, reloadPending: false, rerun: false, status: 'waiting', value: undefined };
        this.records.set(key, record);
      }
      if (this.ready?.(record.coord) === false)
        continue;
      // A callback may have unloaded the record meanwhile.
      if (this.records.get(key) === record)
        this.start(record);
    }
  }

  /** Distance from the nearest source to the chunk's box; `Infinity` with no source. */
  private distanceToBox(cx: number, cy: number, cz: number): number {
    const { x: sx, y: sy, z: sz } = this.chunkSize;
    const minX = cx * sx;
    const minY = cy * sy;
    const minZ = cz * sz;
    let best = Infinity;
    for (const source of this.sources) {
      const dx = Math.max(minX - source.x, 0, source.x - (minX + sx));
      const dy = Math.max(minY - source.y, 0, source.y - (minY + sy));
      const dz = Math.max(minZ - source.z, 0, source.z - (minZ + sz));
      const d = Math.hypot(dx, dy, dz);
      if (d < best)
        best = d;
    }
    return best;
  }

  private drop(record: ChunkRecord<T>): void {
    this.records.delete(record.key);
    if (record.job)
      this.cancel(record.job);
    record.job = undefined;
    if (record.hasValue) {
      const { value } = record;
      record.hasValue = false;
      record.value = undefined;
      this.onUnload?.(record.coord, value as T);
    }
  }

  /** The chunks that have a value, with their coordinates. Includes failed chunks that keep an earlier value. */
  * entries(): IterableIterator<[Readonly<Vec3>, T]> {
    for (const record of this.records.values()) {
      if (record.hasValue)
        yield [record.coord, record.value as T];
    }
  }

  /** The chunk's value, or `undefined` while it has none. */
  get(cx: number, cy: number, cz: number): T | undefined {
    return this.records.get(keyOf(cx, cy, cz))?.value;
  }

  /** Whether the chunk has a value (a failed chunk keeps the one it had before its reload failed). */
  has(cx: number, cy: number, cz: number): boolean {
    return this.records.get(keyOf(cx, cy, cz))?.hasValue ?? false;
  }

  /** Number of chunks whose status is `'loaded'`. */
  get loadedCount(): number {
    let count = 0;
    for (const record of this.records.values()) {
      if (record.status === 'loaded')
        count++;
    }
    return count;
  }

  /** Number of chunks whose job is running or finished but not yet applied, reloads included. */
  get pendingCount(): number {
    let count = 0;
    for (const record of this.records.values()) {
      if (record.job)
        count++;
    }
    return count;
  }

  /**
   * Runs a chunk's job again. A loaded chunk keeps its value until the new one is
   * applied, and re-runs ahead of new loads (still subject to `ready`). A chunk
   * that is loading applies its running result, then runs once more. A failed
   * chunk retries. Anything else is left alone: an unloaded or waiting chunk loads
   * on its own.
   */
  reload(cx: number, cy: number, cz: number): void {
    const record = this.records.get(keyOf(cx, cy, cz));
    if (!record)
      return;
    if (record.status === 'loaded') {
      if (record.job)
        record.rerun = true;
      else
        record.reloadPending = true;
    }
    else if (record.status === 'loading') {
      record.rerun = true;
    }
    else if (record.status === 'failed') {
      if (record.hasValue) {
        record.status = 'loaded';
        record.reloadPending = true;
      }
      else {
        record.status = 'waiting';
      }
    }
  }

  private settle(job: Job<T>, ok: boolean, valueOrError: unknown): void {
    job.settled = true;
    if (job.cancelled) {
      this.running--;
      return;
    }
    job.ok = ok;
    if (ok)
      job.value = valueOrError as T;
    else
      job.error = valueOrError;
  }

  private start(record: ChunkRecord<T>): void {
    const job: Job<T> = { cancelled: false, error: undefined, ok: false, settled: false, value: undefined };
    record.job = job;
    if (record.status === 'waiting')
      record.status = 'loading';
    this.running++;
    let result: PromiseLike<T> | T;
    try {
      result = this.loadFn(record.coord);
    }
    catch (error) {
      this.settle(job, false, error);
      return;
    }
    if (isThenable(result))
      result.then(value => this.settle(job, true, value), (error: unknown) => this.settle(job, false, error));
    else
      this.settle(job, true, result);
  }

  /** The chunk's state; `'unloaded'` for one with no record. */
  status(cx: number, cy: number, cz: number): ChunkStatus {
    return this.records.get(keyOf(cx, cy, cz))?.status ?? 'unloaded';
  }

  /**
   * Drops a chunk at once: `onUnload` is called if it has a value and a running
   * job is discarded. A chunk still within range of a source loads again on the
   * next `update`.
   */
  unload(cx: number, cy: number, cz: number): void {
    const record = this.records.get(keyOf(cx, cy, cz));
    if (record)
      this.drop(record);
  }

  private unloadFarChunks(): void {
    const far: ChunkRecord<T>[] = [];
    for (const record of this.records.values()) {
      const distance = this.distanceToBox(record.coord.x, record.coord.y, record.coord.z);
      // Written so that an unmeasurable distance counts as far.
      if (!(distance <= this.unloadRadius) || (record.status === 'waiting' && !(distance <= this.loadRadius)))
        far.push(record);
    }
    for (const record of far) {
      if (this.records.get(record.key) === record)
        this.drop(record);
    }
  }

  /**
   * Moves the streaming window to `sources`, the world positions that need
   * chunks around them: unloads chunks beyond `unloadRadius` of all of them,
   * starts jobs (reloads first, then new loads nearest first), then applies the
   * results that have settled. With no sources every chunk is unloaded.
   */
  update(sources: Iterable<Readonly<Vec3>>): void {
    if (this.applying)
      throw new Error('ChunkStreamer: update cannot be called from a callback');
    this.applying = true;
    try {
      this.sources = Array.isArray(sources) ? sources as readonly Readonly<Vec3>[] : [...sources];
      this.unloadFarChunks();
      this.dispatch();
      this.apply();
    }
    finally {
      this.applying = false;
      this.sources = [];
    }
  }

  /** Chunks inside the load radius and the bounds with no job yet, nearest first. */
  private wantedCandidates(): Candidate[] {
    const { max, min } = this.bounds;
    const found = new Map<number, Candidate>();
    const r = this.loadRadius;
    const { x: sx, y: sy, z: sz } = this.chunkSize;
    for (const source of this.sources) {
      const x0 = Math.max(min.x, Math.floor((source.x - r) / sx) - 1);
      const x1 = Math.min(max.x, Math.floor((source.x + r) / sx));
      const y0 = Math.max(min.y, Math.floor((source.y - r) / sy) - 1);
      const y1 = Math.min(max.y, Math.floor((source.y + r) / sy));
      const z0 = Math.max(min.z, Math.floor((source.z - r) / sz) - 1);
      const z1 = Math.min(max.z, Math.floor((source.z + r) / sz));
      for (let cz = z0; cz <= z1; cz++) {
        for (let cy = y0; cy <= y1; cy++) {
          for (let cx = x0; cx <= x1; cx++) {
            const key = keyOf(cx, cy, cz);
            if (found.has(key))
              continue;
            const record = this.records.get(key);
            if (record && record.status !== 'waiting')
              continue;
            const distance = this.distanceToBox(cx, cy, cz);
            if (distance <= r)
              found.set(key, { cx, cy, cz, distance });
          }
        }
      }
    }
    return [...found.values()].sort(compareByDistance);
  }
}
