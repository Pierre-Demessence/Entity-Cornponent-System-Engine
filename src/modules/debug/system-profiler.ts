import type { SchedulerProfiler } from '#scheduler';

/** Options for {@link SystemProfiler}. */
export interface SystemProfilerOptions {
  /** Runs kept per system for the average and the maximum; at least 1. Default 120. */
  historySize?: number;
  /** Also record each run as a `performance.measure` named `system <name>`, so it shows in the browser's Performance panel. The browser keeps every entry, so use it for a short session. Default `false`. */
  userTiming?: boolean;
  /** Clock in ms. Default `performance.now`. */
  now?: () => number;
}

/** One system's duration over its recent runs, in ms. */
export interface SystemTiming {
  readonly name: string;
  readonly avgMs: number;
  readonly lastMs: number;
  readonly maxMs: number;
}

interface SystemRecord {
  count: number;
  head: number;
  last: number;
  readonly ring: Float64Array;
  start: number;
}

const DEFAULT_HISTORY = 120;

/**
 * Times each system a {@link Scheduler} runs: attach it with
 * `scheduler.setProfiler(profiler)`. It keeps, per system, the last, average
 * and maximum duration over the last `historySize` runs. A run allocates
 * nothing; the readers build their result arrays on each call. A system that
 * stops running keeps its last figures until {@link SystemProfiler.reset}.
 */
export class SystemProfiler implements SchedulerProfiler {
  private readonly historySize: number;
  private readonly now: () => number;
  private readonly records = new Map<string, SystemRecord>();
  private readonly userTiming: boolean;

  constructor(options: SystemProfilerOptions = {}) {
    const size = Math.floor(options.historySize ?? DEFAULT_HISTORY);
    this.historySize = Number.isFinite(size) ? Math.max(1, size) : DEFAULT_HISTORY;
    this.now = options.now ?? (() => performance.now());
    this.userTiming = options.userTiming ?? false;
  }

  begin(name: string): void {
    let record = this.records.get(name);
    if (!record) {
      record = { count: 0, head: 0, last: 0, ring: new Float64Array(this.historySize), start: 0 };
      this.records.set(name, record);
    }
    record.start = this.now();
  }

  end(name: string): void {
    const record = this.records.get(name);
    if (!record)
      return;
    const stop = this.now();
    const duration = stop - record.start;
    record.last = duration;
    record.ring[record.head] = duration;
    record.head = (record.head + 1) % this.historySize;
    record.count = Math.min(record.count + 1, this.historySize);
    if (this.userTiming)
      performance.measure(`system ${name}`, { end: stop, start: record.start });
  }

  /** Forgets every system's figures. */
  reset(): void {
    this.records.clear();
  }

  /** Every system seen so far, in the order it first ran. */
  systems(): SystemTiming[] {
    const out: SystemTiming[] = [];
    for (const [name, record] of this.records) {
      let sum = 0;
      let max = 0;
      for (let i = 0; i < record.count; i++) {
        const value = record.ring[i]!;
        sum += value;
        max = Math.max(max, value);
      }
      out.push({ name, avgMs: record.count === 0 ? 0 : sum / record.count, lastMs: record.last, maxMs: max });
    }
    return out;
  }

  /** The sum of each system's last duration: what one tick cost. */
  get tickMs(): number {
    let total = 0;
    for (const record of this.records.values()) total += record.last;
    return total;
  }
}
