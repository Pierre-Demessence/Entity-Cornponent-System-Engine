import type { Vec3 } from '../math';

/** Largest chunk coordinate, positive or negative, a {@link ChunkStreamer} addresses on each axis. */
const MAX_CHUNK_COORD = 65536;
const KEY_BASE = 2 * MAX_CHUNK_COORD + 1;
/** Most entries `lodRadii` takes: a top-level node then spans 2^16 chunks, the whole coordinate range. */
const MAX_LOD_RADII = 16;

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
  /**
   * Extra distance, in world units, a source must move past a level's radius
   * before its nodes merge back (see `lodRadii`), so a source hovering at the
   * radius does not split and merge the same nodes over and over. Default `0`.
   */
  lodMargin?: number;
  /**
   * Levels of detail, as the distance each level reaches: strictly ascending,
   * positive, each below `loadRadius`, at most 16. `lodRadii[k]` is how far level
   * `k` reaches: a level `k + 1` node is split into its eight level `k` children
   * while a source is nearer than it. Nodes at level `lodRadii.length` tile the
   * world within `loadRadius`. Default: none, every chunk is a level-0 node.
   */
  lodRadii?: readonly number[];
  /**
   * The most results applied by one `update`. A swap (see `lodRadii`) counts as
   * many results as it has new nodes and is never split. Default `Infinity`.
   */
  maxAppliedPerUpdate?: number;
  /** The most jobs running or finished but not yet applied at once. Default `4`. */
  maxInFlight?: number;
  /** Distance from every source beyond which a chunk is unloaded. Default `loadRadius`. */
  unloadRadius?: number;
  /**
   * Builds a node's value. Return the value, or a promise of it for work done
   * elsewhere (a worker, a fetch). A throw or a rejection calls `onError`. `coord`
   * is the node's coordinate on its level's grid, and `level` its level.
   */
  load: (coord: Readonly<Vec3>, level: number) => PromiseLike<T> | T;
  /** Called when a job throws or rejects; the node is then `'failed'`. */
  onError?: (coord: Readonly<Vec3>, error: unknown, level: number) => void;
  /** Called when a result is applied; `previous` is the value it replaces, if any. */
  onLoad?: (coord: Readonly<Vec3>, value: T, previous: T | undefined, level: number) => void;
  /** Called once when a node that has a value is unloaded. */
  onUnload?: (coord: Readonly<Vec3>, value: T, level: number) => void;
  /**
   * Return `false` to hold a node back; it is asked again on every `update`.
   * Only asked while a job slot is free, so a held node reads `'waiting'` only
   * then. Default: always ready.
   */
  ready?: (coord: Readonly<Vec3>, level: number) => boolean;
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
  /** The swap this record's pending value belongs to, set by each `update`. */
  group: SwapGroup<T> | undefined;
  hasValue: boolean;
  job: Job<T> | undefined;
  readonly key: number;
  readonly level: number;
  /** A loaded chunk waits for a slot to re-run its job. */
  reloadPending: boolean;
  /** A reload was requested while the first job ran: run once more after it is applied. */
  rerun: boolean;
  status: ChunkStatus;
  value: T | undefined;
}

/** A node of the wanted layout. */
interface LayoutNode<T> {
  readonly coord: Vec3;
  readonly distance: number;
  group: SwapGroup<T> | undefined;
  readonly key: number;
  readonly level: number;
}

/** The wanted layout: its leaves (the nodes to show) and the split nodes above them, per level. */
interface Layout<T> {
  leaves: Map<number, LayoutNode<T>>[];
  split: Map<number, LayoutNode<T>>[];
}

/**
 * The nodes to load and the shown nodes they replace. The new nodes are applied
 * together once all are loaded, then the old ones unloaded.
 */
interface SwapGroup<T> {
  readonly adds: LayoutNode<T>[];
  distance: number;
  /** Slots of in-flight jobs this group's settled members do not hold while it waits. */
  held: number;
  readonly removes: ChunkRecord<T>[];
  settledOk: number;
}

interface Placed {
  readonly coord: Readonly<Vec3>;
  readonly distance: number;
  readonly level: number;
}

interface ApplyItem<T> extends Placed {
  readonly group: SwapGroup<T> | undefined;
  readonly kind: 'error' | 'group' | 'value';
  readonly record: ChunkRecord<T> | undefined;
}

function keyOf(cx: number, cy: number, cz: number): number {
  if (!Number.isInteger(cx) || !Number.isInteger(cy) || !Number.isInteger(cz))
    return -1;
  if (Math.abs(cx) > MAX_CHUNK_COORD || Math.abs(cy) > MAX_CHUNK_COORD || Math.abs(cz) > MAX_CHUNK_COORD)
    return -1;
  return (cx + MAX_CHUNK_COORD) + KEY_BASE * ((cy + MAX_CHUNK_COORD) + KEY_BASE * (cz + MAX_CHUNK_COORD));
}

function comparePlaced(a: Placed, b: Placed): number {
  return a.distance - b.distance || a.level - b.level || a.coord.x - b.coord.x || a.coord.y - b.coord.y || a.coord.z - b.coord.z;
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

function emptyTables<V>(count: number): Map<number, V>[] {
  return Array.from({ length: count }, () => new Map<number, V>());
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
 * With `lodRadii` the world is tiled by nodes of different sizes: a level-`k`
 * node covers `2^k` chunks per axis, finer near a source and coarser far from it.
 * Nodes that replace shown ones are applied together, so the shown nodes never
 * leave a hole or overlap. Without `lodRadii` every node is one chunk.
 *
 * Callbacks may call {@link reload}, {@link unload} and the read methods; they
 * must not call {@link update}, which throws when re-entered. An exception from
 * a callback leaves the streamer consistent and propagates out of `update`.
 */
export class ChunkStreamer<T> {
  private applying = false;
  private readonly bounds: ChunkBounds;
  /** Wanted nodes still to load, collected by each `update`. */
  private candidates: LayoutNode<T>[] = [];
  private readonly chunkSize: Readonly<Vec3>;
  /** Nodes dropped so far, to tell whether a callback dropped one. */
  private dropped = 0;
  /** Swaps with new nodes to apply, collected by each `update`. */
  private groups: SwapGroup<T>[] = [];
  private layout: Layout<T>;
  private readonly loadFn: (coord: Readonly<Vec3>, level: number) => PromiseLike<T> | T;
  private readonly loadRadius: number;
  private readonly lodMargin: number;
  private readonly lodRadii: readonly number[];
  private readonly maxApplied: number;
  private readonly maxInFlight: number;
  private readonly onError: ((coord: Readonly<Vec3>, error: unknown, level: number) => void) | undefined;
  private readonly onLoad: ((coord: Readonly<Vec3>, value: T, previous: T | undefined, level: number) => void) | undefined;
  private readonly onUnload: ((coord: Readonly<Vec3>, value: T, level: number) => void) | undefined;
  private readonly ready: ((coord: Readonly<Vec3>, level: number) => boolean) | undefined;
  /** One table per level, 0 to `lodRadii.length`. */
  private readonly records: Map<number, ChunkRecord<T>>[];
  /** Jobs running, plus finished ones not applied yet, plus discarded ones still running. */
  private running = 0;
  private sources: readonly Readonly<Vec3>[] = [];
  private readonly topLevel: number;
  private readonly unloadRadius: number;
  /** Settled jobs of swap members that wait for the rest of their swap, which hold no slot. */
  private waitingHeld = 0;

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
    const lodRadii = options.lodRadii ?? [];
    if (lodRadii.length > MAX_LOD_RADII)
      throw new RangeError(`ChunkStreamer: lodRadii takes at most ${MAX_LOD_RADII} entries, got ${lodRadii.length}`);
    for (const [index, radius] of lodRadii.entries()) {
      requirePositive(`lodRadii[${index}]`, radius);
      if (index > 0 && !(radius > (lodRadii[index - 1] as number)))
        throw new RangeError(`ChunkStreamer: lodRadii must be strictly ascending, got ${lodRadii.join(', ')}`);
      if (!(radius < loadRadius))
        throw new RangeError(`ChunkStreamer: lodRadii[${index}] (${radius}) must be below loadRadius (${loadRadius})`);
    }
    const lodMargin = options.lodMargin ?? 0;
    if (!(lodMargin >= 0) || !Number.isFinite(lodMargin))
      throw new RangeError(`ChunkStreamer: lodMargin must be a non-negative number, got ${lodMargin}`);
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
    this.lodRadii = [...lodRadii];
    this.lodMargin = lodMargin;
    this.topLevel = lodRadii.length;
    this.records = emptyTables(this.topLevel + 1);
    this.layout = this.emptyLayout();
    this.loadFn = options.load;
    this.ready = options.ready;
    this.onLoad = options.onLoad;
    this.onUnload = options.onUnload;
    this.onError = options.onError;
  }

  private apply(): void {
    const items: ApplyItem<T>[] = [];
    for (const table of this.records) {
      for (const record of table.values()) {
        const job = record.job;
        if (!job?.settled)
          continue;
        if (!job.ok)
          items.push({ coord: record.coord, distance: this.distanceOf(record), group: undefined, kind: 'error', level: record.level, record });
        else if (record.hasValue || !record.group)
          items.push({ coord: record.coord, distance: this.distanceOf(record), group: undefined, kind: 'value', level: record.level, record });
      }
    }
    for (const group of this.groups) {
      if (group.adds.length === 0 || group.settledOk !== group.adds.length)
        continue;
      const nearest = [...group.adds].sort(comparePlaced)[0] as LayoutNode<T>;
      items.push({ coord: nearest.coord, distance: group.distance, group, kind: 'group', level: nearest.level, record: undefined });
    }
    if (items.length === 0)
      return;
    items.sort(comparePlaced);
    let applied = 0;
    let full = false;
    for (const item of items) {
      if (item.kind === 'error') {
        const record = item.record as ChunkRecord<T>;
        const job = record.job;
        if (this.recordAt(record.level, record.key) === record && job?.settled && !job.ok)
          this.applyError(record, job);
        continue;
      }
      if (full)
        continue;
      if (item.kind === 'value') {
        const record = item.record as ChunkRecord<T>;
        const job = record.job;
        if (this.recordAt(record.level, record.key) !== record || !job?.settled || !job.ok)
          continue;
        if (applied >= this.maxApplied) {
          full = true;
          continue;
        }
        applied++;
        this.applyValue(record, job);
        continue;
      }
      const group = item.group as SwapGroup<T>;
      // A group never splits: it may exceed the budget only as the first thing applied.
      if (applied > 0 && applied + group.adds.length > this.maxApplied) {
        full = true;
        continue;
      }
      if (this.applyGroup(group))
        applied += group.adds.length;
    }
  }

  private applyError(record: ChunkRecord<T>, job: Job<T>): void {
    const retry = record.rerun;
    record.job = undefined;
    record.rerun = false;
    record.reloadPending = false;
    record.status = 'failed';
    this.running--;
    this.onError?.(record.coord, job.error, record.level);
    if (retry && this.recordAt(record.level, record.key) === record)
      this.reload(record.coord.x, record.coord.y, record.coord.z, record.level);
  }

  /** Applies a complete swap: every new node's `onLoad`, then the replaced nodes' `onUnload`. */
  private applyGroup(group: SwapGroup<T>): boolean {
    const records: ChunkRecord<T>[] = [];
    for (const node of [...group.adds].sort(comparePlaced)) {
      const record = this.recordAt(node.level, node.key);
      if (!record || record.hasValue || !record.job?.settled || !record.job.ok)
        return false;
      records.push(record);
    }
    for (const record of records) {
      const job = record.job;
      // An earlier callback may have unloaded or reloaded a member.
      if (this.recordAt(record.level, record.key) !== record || !job?.settled || !job.ok)
        continue;
      this.applyValue(record, job);
    }
    const removes = [...group.removes].sort((a, b) => a.level - b.level || a.coord.x - b.coord.x || a.coord.y - b.coord.y || a.coord.z - b.coord.z);
    for (const record of removes) {
      if (this.recordAt(record.level, record.key) === record)
        this.drop(record);
    }
    return true;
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
    this.onLoad?.(record.coord, job.value as T, previous, record.level);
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

  /** Unloads every node, calling `onUnload` for each one that has a value, and discards running jobs. */
  clear(): void {
    for (const table of this.records) {
      for (const record of [...table.values()])
        this.drop(record);
    }
    this.layout = this.emptyLayout();
  }

  /** The wanted layout's nodes: top-level nodes near a source, each split while a source is within its level's radius. */
  private computeLayout(): void {
    const top = this.topLevel;
    const previous = this.layout.split;
    const layout: Layout<T> = { leaves: emptyTables(top + 1), split: emptyTables(top + 1) };
    const tops = new Map<number, LayoutNode<T>>();
    const seen = new Set<number>();
    const retained = new Set<number>();
    const { max, min } = this.bounds;
    const { x: sx, y: sy, z: sz } = this.chunkSize;
    const r = this.loadRadius;
    const span = 2 ** top;
    for (const source of this.sources) {
      const x0 = Math.floor(Math.max(min.x, Math.floor((source.x - r) / sx) - 1) / span);
      const x1 = Math.floor(Math.min(max.x, Math.floor((source.x + r) / sx)) / span);
      const y0 = Math.floor(Math.max(min.y, Math.floor((source.y - r) / sy) - 1) / span);
      const y1 = Math.floor(Math.min(max.y, Math.floor((source.y + r) / sy)) / span);
      const z0 = Math.floor(Math.max(min.z, Math.floor((source.z - r) / sz) - 1) / span);
      const z1 = Math.floor(Math.min(max.z, Math.floor((source.z + r) / sz)) / span);
      for (let tz = z0; tz <= z1; tz++) {
        for (let ty = y0; ty <= y1; ty++) {
          for (let tx = x0; tx <= x1; tx++) {
            const key = keyOf(tx, ty, tz);
            if (seen.has(key))
              continue;
            seen.add(key);
            const node = this.makeNode(top, tx, ty, tz);
            if (node && node.distance <= r)
              tops.set(key, node);
          }
        }
      }
    }
    // A top-level node that already has something loaded or running stays up to the unload radius.
    const retain = (level: number, coord: Readonly<Vec3>): void => {
      const shift = top - level;
      const tx = coord.x >> shift;
      const ty = coord.y >> shift;
      const tz = coord.z >> shift;
      const key = keyOf(tx, ty, tz);
      if (tops.has(key) || retained.has(key))
        return;
      retained.add(key);
      const node = this.makeNode(top, tx, ty, tz);
      if (node && node.distance <= this.unloadRadius)
        tops.set(key, node);
    };
    for (const table of this.records) {
      for (const record of table.values()) {
        if (record.status !== 'waiting')
          retain(record.level, record.coord);
      }
    }
    for (const node of tops.values())
      this.descend(node, layout, previous);
    this.layout = layout;
  }

  /** Splits a node into its children while a source is within its level's radius, keeping a split one split until the margin is passed. */
  private descend(node: LayoutNode<T>, layout: Layout<T>, previous: Map<number, LayoutNode<T>>[]): void {
    const { level } = node;
    if (level > 0) {
      const radius = this.lodRadii[level - 1] as number;
      const wasSplit = (previous[level] as Map<number, LayoutNode<T>>).has(node.key);
      if (node.distance < radius || (wasSplit && node.distance < radius + this.lodMargin)) {
        (layout.split[level] as Map<number, LayoutNode<T>>).set(node.key, node);
        for (let dz = 0; dz < 2; dz++) {
          for (let dy = 0; dy < 2; dy++) {
            for (let dx = 0; dx < 2; dx++) {
              const child = this.makeNode(level - 1, node.coord.x * 2 + dx, node.coord.y * 2 + dy, node.coord.z * 2 + dz);
              if (child)
                this.descend(child, layout, previous);
            }
          }
        }
        return;
      }
    }
    (layout.leaves[level] as Map<number, LayoutNode<T>>).set(node.key, node);
  }

  private dispatch(): void {
    if (this.inFlight() >= this.maxInFlight)
      return;
    const droppedBefore = this.dropped;
    const reloads: (Placed & { record: ChunkRecord<T> })[] = [];
    for (const table of this.records) {
      for (const record of table.values()) {
        if (record.reloadPending && !record.job)
          reloads.push({ coord: record.coord, distance: this.distanceOf(record), level: record.level, record });
      }
    }
    reloads.sort(comparePlaced);
    for (const { record } of reloads) {
      if (this.inFlight() >= this.maxInFlight)
        return;
      if (this.recordAt(record.level, record.key) !== record || record.job || !record.reloadPending || this.ready?.(record.coord, record.level) === false)
        continue;
      // A callback may have unloaded the record meanwhile.
      if (this.recordAt(record.level, record.key) !== record)
        continue;
      record.reloadPending = false;
      this.start(record);
    }
    // A callback that unloaded a node leaves the swaps and the nodes to load out of date.
    if (this.dropped !== droppedBefore)
      this.reconcile();
    if (this.inFlight() >= this.maxInFlight)
      return;
    this.candidates.sort(comparePlaced);
    for (const node of this.candidates) {
      if (this.inFlight() >= this.maxInFlight)
        return;
      let record = this.recordAt(node.level, node.key);
      if (record && record.status !== 'waiting')
        continue;
      if (!record) {
        record = { coord: node.coord, group: node.group, hasValue: false, job: undefined, key: node.key, level: node.level, reloadPending: false, rerun: false, status: 'waiting', value: undefined };
        (this.records[node.level] as Map<number, ChunkRecord<T>>).set(node.key, record);
      }
      if (this.ready?.(record.coord, record.level) === false)
        continue;
      // A callback may have unloaded the record meanwhile.
      if (this.recordAt(node.level, node.key) === record) {
        this.start(record);
        this.noteStarted(record);
      }
    }
  }

  private distanceOf(record: ChunkRecord<T>): number {
    return this.distanceToNode(record.level, record.coord.x, record.coord.y, record.coord.z) ?? Infinity;
  }

  /** Distance from the nearest source to a node's box clipped to the bounds; `Infinity` with no source, `undefined` for a node holding no chunk. */
  private distanceToNode(level: number, x: number, y: number, z: number): number | undefined {
    const { max, min } = this.bounds;
    const span = 2 ** level;
    const x0 = Math.max(min.x, x * span);
    const x1 = Math.min(max.x, (x + 1) * span - 1);
    const y0 = Math.max(min.y, y * span);
    const y1 = Math.min(max.y, (y + 1) * span - 1);
    const z0 = Math.max(min.z, z * span);
    const z1 = Math.min(max.z, (z + 1) * span - 1);
    if (x0 > x1 || y0 > y1 || z0 > z1)
      return undefined;
    const { x: sx, y: sy, z: sz } = this.chunkSize;
    const minX = x0 * sx;
    const minY = y0 * sy;
    const minZ = z0 * sz;
    const lenX = (x1 - x0 + 1) * sx;
    const lenY = (y1 - y0 + 1) * sy;
    const lenZ = (z1 - z0 + 1) * sz;
    let best = Infinity;
    for (const source of this.sources) {
      const dx = Math.max(minX - source.x, 0, source.x - (minX + lenX));
      const dy = Math.max(minY - source.y, 0, source.y - (minY + lenY));
      const dz = Math.max(minZ - source.z, 0, source.z - (minZ + lenZ));
      const d = Math.hypot(dx, dy, dz);
      if (d < best)
        best = d;
    }
    return best;
  }

  private drop(record: ChunkRecord<T>): void {
    this.dropped++;
    (this.records[record.level] as Map<number, ChunkRecord<T>>).delete(record.key);
    if (record.job)
      this.cancel(record.job);
    record.job = undefined;
    if (record.hasValue) {
      const { value } = record;
      record.hasValue = false;
      record.value = undefined;
      this.onUnload?.(record.coord, value as T, record.level);
    }
  }

  private emptyLayout(): Layout<T> {
    return { leaves: emptyTables(this.topLevel + 1), split: emptyTables(this.topLevel + 1) };
  }

  /** The nodes that have a value, with their coordinates and levels. Includes failed nodes that keep an earlier value. */
  * entries(): IterableIterator<[Readonly<Vec3>, T, number]> {
    for (const table of this.records) {
      for (const record of table.values()) {
        if (record.hasValue)
          yield [record.coord, record.value as T, record.level];
      }
    }
  }

  /** The node's value, or `undefined` while it has none. `level` defaults to 0. */
  get(cx: number, cy: number, cz: number, level = 0): T | undefined {
    return this.recordAt(level, keyOf(cx, cy, cz))?.value;
  }

  /** Whether the node has a value (a failed node keeps the one it had before its reload failed). `level` defaults to 0. */
  has(cx: number, cy: number, cz: number, level = 0): boolean {
    return this.recordAt(level, keyOf(cx, cy, cz))?.hasValue ?? false;
  }

  /** Slots held by jobs running or finished but not applied, leaving out settled swap members waiting for the rest of their swap. */
  private inFlight(): number {
    return this.running - this.waitingHeld;
  }

  /**
   * The level of the wanted layout over a chunk, as of the latest `update`, or
   * `undefined` for a chunk the layout does not cover (outside the bounds or
   * the load radius, or before the first `update`).
   */
  levelOf(cx: number, cy: number, cz: number): number | undefined {
    if (!Number.isInteger(cx) || !Number.isInteger(cy) || !Number.isInteger(cz))
      return undefined;
    for (let level = 0; level <= this.topLevel; level++) {
      const key = keyOf(cx >> level, cy >> level, cz >> level);
      if ((this.layout.leaves[level] as Map<number, LayoutNode<T>>).has(key))
        return level;
    }
    return undefined;
  }

  /** Number of nodes whose status is `'loaded'`. */
  get loadedCount(): number {
    let count = 0;
    for (const table of this.records) {
      for (const record of table.values()) {
        if (record.status === 'loaded')
          count++;
      }
    }
    return count;
  }

  private makeNode(level: number, x: number, y: number, z: number): LayoutNode<T> | undefined {
    const distance = this.distanceToNode(level, x, y, z);
    if (distance === undefined)
      return undefined;
    return { coord: { x, y, z }, distance, group: undefined, key: keyOf(x, y, z), level };
  }

  /** Records a job that settled inside `start`, which frees or keeps its slot with the rest of its swap. */
  private noteStarted(record: ChunkRecord<T>): void {
    const { group, job } = record;
    if (!group || !job?.settled || !job.ok)
      return;
    group.settledOk++;
    const held = group.settledOk === group.adds.length ? 0 : group.settledOk;
    this.waitingHeld += held - group.held;
    group.held = held;
  }

  /** Number of nodes whose job is running or finished but not yet applied, reloads included. */
  get pendingCount(): number {
    let count = 0;
    for (const table of this.records) {
      for (const record of table.values()) {
        if (record.job)
          count++;
      }
    }
    return count;
  }

  /**
   * Settles the wanted layout against what is held: drops what the layout no
   * longer covers, and groups each node to load with the shown nodes it replaces.
   */
  private reconcile(): void {
    this.computeLayout();
    const { leaves, split } = this.layout;
    const top = this.topLevel;
    const anchors = emptyTables<SwapGroup<T>>(top + 1);
    const groupAt = (level: number, key: number): SwapGroup<T> => {
      const table = anchors[level] as Map<number, SwapGroup<T>>;
      let group = table.get(key);
      if (!group) {
        group = { adds: [], distance: Infinity, held: 0, removes: [], settledOk: 0 };
        table.set(key, group);
      }
      return group;
    };
    const drops: ChunkRecord<T>[] = [];
    for (let level = 0; level <= top; level++) {
      const wanted = leaves[level] as Map<number, LayoutNode<T>>;
      const interior = split[level] as Map<number, LayoutNode<T>>;
      for (const record of (this.records[level] as Map<number, ChunkRecord<T>>).values()) {
        record.group = undefined;
        if (wanted.has(record.key))
          continue;
        const ancestor = this.wantedAncestor(level, record.coord);
        // A node outside the layout, or without a value, has nothing to hand over.
        if ((!ancestor && !interior.has(record.key)) || !record.hasValue)
          drops.push(record);
        else if (ancestor)
          groupAt(ancestor.level, ancestor.key).removes.push(record);
        else
          groupAt(level, record.key).removes.push(record);
      }
    }
    for (let level = 0; level <= top; level++) {
      for (const node of (leaves[level] as Map<number, LayoutNode<T>>).values()) {
        if (this.recordAt(level, node.key)?.hasValue)
          continue;
        const shown = this.shownAncestor(level, node.coord);
        const group = shown ? groupAt(shown.level, shown.key) : groupAt(level, node.key);
        group.adds.push(node);
        group.distance = Math.min(group.distance, node.distance);
      }
    }
    for (const table of anchors) {
      for (const group of table.values()) {
        if (group.adds.length === 0)
          drops.push(...group.removes);
      }
    }
    for (const record of drops) {
      // A callback may have unloaded the record meanwhile.
      if (this.recordAt(record.level, record.key) === record)
        this.drop(record);
    }
    this.groups = [];
    this.candidates = [];
    this.waitingHeld = 0;
    for (const table of anchors) {
      for (const group of table.values()) {
        if (group.adds.length === 0)
          continue;
        for (const node of group.adds) {
          node.group = group;
          const record = this.recordAt(node.level, node.key);
          if (record) {
            record.group = group;
            if (record.job?.settled && record.job.ok)
              group.settledOk++;
          }
          if (!record || record.status === 'waiting')
            this.candidates.push(node);
        }
        group.held = group.settledOk === group.adds.length ? 0 : group.settledOk;
        this.waitingHeld += group.held;
        this.groups.push(group);
      }
    }
  }

  private recordAt(level: number, key: number): ChunkRecord<T> | undefined {
    return this.records[level]?.get(key);
  }

  /**
   * Runs a node's job again. A loaded node keeps its value until the new one is
   * applied, and re-runs ahead of new loads (still subject to `ready`). A node
   * that is loading applies its running result, then runs once more. A failed
   * node retries, which also retries a member of a swap that failed. Anything
   * else is left alone: an unloaded or waiting node loads on its own. `level`
   * defaults to 0.
   */
  reload(cx: number, cy: number, cz: number, level = 0): void {
    const record = this.recordAt(level, keyOf(cx, cy, cz));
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

  /** The shown ancestor of a node: the nearest coarser node that has a value. */
  private shownAncestor(level: number, coord: Readonly<Vec3>): { key: number; level: number } | undefined {
    for (let up = level + 1; up <= this.topLevel; up++) {
      const shift = up - level;
      const record = this.recordAt(up, keyOf(coord.x >> shift, coord.y >> shift, coord.z >> shift));
      if (record?.hasValue)
        return { key: record.key, level: up };
    }
    return undefined;
  }

  private start(record: ChunkRecord<T>): void {
    const job: Job<T> = { cancelled: false, error: undefined, ok: false, settled: false, value: undefined };
    record.job = job;
    if (record.status === 'waiting')
      record.status = 'loading';
    this.running++;
    let result: PromiseLike<T> | T;
    try {
      result = this.loadFn(record.coord, record.level);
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

  /** The node's state; `'unloaded'` for one with no record. `level` defaults to 0. */
  status(cx: number, cy: number, cz: number, level = 0): ChunkStatus {
    return this.recordAt(level, keyOf(cx, cy, cz))?.status ?? 'unloaded';
  }

  /**
   * Drops a node at once: `onUnload` is called if it has a value and a running
   * job is discarded. A node still wanted loads again on the next `update`.
   * `level` defaults to 0.
   */
  unload(cx: number, cy: number, cz: number, level = 0): void {
    const record = this.recordAt(level, keyOf(cx, cy, cz));
    if (record)
      this.drop(record);
  }

  /**
   * Moves the streaming window to `sources`, the world positions that need
   * chunks around them: works out the wanted layout, unloads nodes it no longer
   * covers (beyond `unloadRadius` of all sources), starts jobs (reloads first,
   * then new loads nearest first), then applies the results that have settled.
   * With no sources every node is unloaded.
   */
  update(sources: Iterable<Readonly<Vec3>>): void {
    if (this.applying)
      throw new Error('ChunkStreamer: update cannot be called from a callback');
    this.applying = true;
    try {
      this.sources = Array.isArray(sources) ? sources as readonly Readonly<Vec3>[] : [...sources];
      this.reconcile();
      this.dispatch();
      this.apply();
    }
    finally {
      this.applying = false;
      this.sources = [];
      this.groups = [];
      this.candidates = [];
      this.waitingHeld = 0;
    }
  }

  /** The nearest wanted node above `level` that covers a node, if any. */
  private wantedAncestor(level: number, coord: Readonly<Vec3>): { key: number; level: number } | undefined {
    for (let up = level + 1; up <= this.topLevel; up++) {
      const shift = up - level;
      const key = keyOf(coord.x >> shift, coord.y >> shift, coord.z >> shift);
      if ((this.layout.leaves[up] as Map<number, LayoutNode<T>>).has(key))
        return { key, level: up };
    }
    return undefined;
  }
}
