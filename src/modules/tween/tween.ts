/**
 * The `Tween` value primitive — interpolates a number, `Vec2` or `Vec3` from
 * `from → to` over a duration along an easing curve, with an optional start
 * delay, repeat count and yoyo. A {@link TweenSequence} chains tweens one after
 * another. Composes the existing building blocks rather than reinventing them:
 * a {@link Timer} tracks each leg's time, an {@link Easing} reshapes progress,
 * and `lerp` does the interpolation.
 *
 * Plain data plus functions that mutate it in place (like `Timer`), not an ECS
 * component — read the current value each tick wherever you animate (render, a
 * system, a callback).
 */
import type { Easing } from '../easing';
import type { Vec2, Vec3 } from '../math';
import type { Timer } from '../timer';

import { linear } from '../easing';
import { lerp } from '../math';
import { finished, fraction, makeTimer, restart, tickTimer } from '../timer';

/** What a {@link Tween} interpolates: a scalar, a 2D point or a 3D point. */
export type TweenValue = number | Vec2 | Vec3;

/**
 * A value interpolated `from → to` over `timer.durationMs` along `easing`.
 * The run is `repeat + 1` legs; with `yoyo` the odd legs play backward. The
 * `timer` holds the current leg's progress.
 */
export interface Tween<V extends TweenValue = number> {
  /** Index of the current leg, `0` for the first. */
  cycle: number;
  /** Start delay still to wait out. */
  delayLeftMs: number;
  /** Wait before the first leg starts; {@link resetTween} re-arms it. */
  delayMs: number;
  easing: Easing;
  from: V;
  /** Repeat wait still to wait out, between two legs. */
  holdLeftMs: number;
  /** Legs after the first; `Infinity` repeats forever. */
  repeat: number;
  /** Wait between one leg and the next, holding the value the leg ended on. */
  repeatDelayMs: number;
  readonly timer: Timer;
  to: V;
  /** Play every odd leg backward, so a repeating tween swings `from → to → from`. */
  yoyo: boolean;
}

/** Optional behaviour of a {@link Tween}; each field defaults to "off". */
export interface TweenOptions {
  /** Wait before the first leg starts. Default `0`. */
  delayMs?: number;
  /** Legs after the first; `Infinity` repeats forever. Default `0`. */
  repeat?: number;
  /** Wait between one leg and the next. Default `0`. */
  repeatDelayMs?: number;
  /** Play every odd leg backward. Default `false`. */
  yoyo?: boolean;
}

/**
 * Chain of tweens played one after another. Each step starts when the one
 * before it is done, taking over the time that tick had left. A step that
 * repeats forever never ends, so it holds the sequence on itself.
 */
export interface TweenSequence<V extends TweenValue = number> {
  /** Index of the step currently playing. */
  index: number;
  readonly steps: Tween<V>[];
}

/**
 * Create a {@link Tween} from `from` to `to` over `durationMs` per leg.
 * Defaults to a `linear` curve and a single leg; `options` adds a start delay,
 * a repeat count (a whole number, or `Infinity`) and yoyo.
 */
export function makeTween(
  durationMs: number,
  from: number,
  to: number,
  easing?: Easing,
  options?: TweenOptions,
): Tween<number>;
export function makeTween<V extends Vec2 | Vec3>(
  durationMs: number,
  from: V,
  to: V,
  easing?: Easing,
  options?: TweenOptions,
): Tween<V>;
export function makeTween(
  durationMs: number,
  from: TweenValue,
  to: TweenValue,
  easing: Easing = linear,
  options: TweenOptions = {},
): Tween<TweenValue> {
  const delayMs = options.delayMs ?? 0;
  return {
    cycle: 0,
    delayLeftMs: delayMs,
    delayMs,
    easing,
    from,
    holdLeftMs: 0,
    repeat: Math.floor(options.repeat ?? 0),
    repeatDelayMs: options.repeatDelayMs ?? 0,
    timer: makeTimer(durationMs),
    to,
    yoyo: options.yoyo ?? false,
  };
}

/**
 * Current eased value without advancing time. A `Vec2` / `Vec3` tween returns a
 * new object, or fills `out` when given one so a per-frame read allocates
 * nothing.
 */
export function tweenValue<V extends TweenValue>(tw: Tween<V>, out?: V): V {
  const progress = tw.delayLeftMs > 0 ? 0 : fraction(tw.timer);
  const eased = tw.easing(tw.yoyo && tw.cycle % 2 === 1 ? 1 - progress : progress);
  const { from, to } = tw;
  if (typeof from === 'number')
    return lerp(from, to as number, eased) as V;
  const start = from as Vec3;
  const end = to as Vec3;
  const target = (out ?? {}) as Vec3;
  target.x = lerp(start.x, end.x, eased);
  target.y = lerp(start.y, end.y, eased);
  if ('z' in start)
    target.z = lerp(start.z, end.z, eased);
  return target as V;
}

/** Advance the tween by `dtMs` and return the new eased value (see {@link tweenValue} for `out`). */
export function tickTween<V extends TweenValue>(tw: Tween<V>, dtMs: number, out?: V): V {
  advance(tw, dtMs);
  return tweenValue(tw, out);
}

/** Whether every leg has played; a tween that repeats forever is never done. */
export function tweenDone(tw: Tween<TweenValue>): boolean {
  return tw.delayLeftMs <= 0 && tw.cycle >= tw.repeat && finished(tw.timer);
}

/**
 * Length of the whole run: the start delay, every leg and the waits between
 * them. `Infinity` when the tween repeats forever.
 */
export function tweenDuration(tw: Tween<TweenValue>): number {
  if (tw.repeat === Infinity)
    return Infinity;
  return tw.delayMs + (tw.repeat + 1) * tw.timer.durationMs + tw.repeat * tw.repeatDelayMs;
}

/**
 * Jump to `ms` after the start of the run and return the eased value there
 * (see {@link tweenValue} for `out`). The same value as ticking that long from
 * the start; a negative `ms` counts as `0`, and a time past the end rests on the
 * end. The cost is one long tick, so a seek is cheap whatever the distance.
 * Throws a `RangeError` when `ms` is not finite.
 */
export function seekTween<V extends TweenValue>(tw: Tween<V>, ms: number, out?: V): V {
  assertFiniteTime(ms);
  resetTween(tw);
  return tickTween(tw, Math.max(0, ms), out);
}

/**
 * Restart the tween from the beginning, start delay included. Optionally
 * retarget `from`/`to` and the leg duration in one call (e.g. to chase a new
 * value).
 */
export function resetTween<V extends TweenValue>(
  tw: Tween<V>,
  options: { durationMs?: number; from?: V; to?: V } = {},
): void {
  if (options.from !== undefined)
    tw.from = options.from;
  if (options.to !== undefined)
    tw.to = options.to;
  tw.cycle = 0;
  tw.delayLeftMs = tw.delayMs;
  tw.holdLeftMs = 0;
  restart(tw.timer, options.durationMs);
}

/** Create a {@link TweenSequence} playing `steps` in order. */
export function makeTweenSequence<V extends TweenValue>(
  first: Tween<V>,
  ...rest: Tween<V>[]
): TweenSequence<V> {
  return { index: 0, steps: [first, ...rest] };
}

/** Current value of the playing step without advancing time (see {@link tweenValue} for `out`). */
export function tweenSequenceValue<V extends TweenValue>(seq: TweenSequence<V>, out?: V): V {
  return tweenValue(seq.steps[seq.index]!, out);
}

/**
 * Advance the sequence by `dtMs` and return its value. A step that finishes
 * hands the rest of the tick to the next one, so a long tick still lands on
 * the right step.
 */
export function tickTweenSequence<V extends TweenValue>(seq: TweenSequence<V>, dtMs: number, out?: V): V {
  let dt = dtMs;
  for (;;) {
    const step = seq.steps[seq.index]!;
    dt = advance(step, dt);
    if (!tweenDone(step) || seq.index === seq.steps.length - 1)
      break;
    seq.index++;
  }
  return tweenSequenceValue(seq, out);
}

/** Length of the whole sequence: its steps' runs added up; `Infinity` when a step repeats forever. */
export function tweenSequenceDuration(seq: TweenSequence<TweenValue>): number {
  let total = 0;
  for (const step of seq.steps)
    total += tweenDuration(step);
  return total;
}

/** Jump the sequence to `ms` after its start and return the value there; see {@link seekTween}. */
export function seekTweenSequence<V extends TweenValue>(seq: TweenSequence<V>, ms: number, out?: V): V {
  assertFiniteTime(ms);
  resetTweenSequence(seq);
  return tickTweenSequence(seq, Math.max(0, ms), out);
}

/** Whether the last step is done. */
export function tweenSequenceDone(seq: TweenSequence<TweenValue>): boolean {
  return seq.index === seq.steps.length - 1 && tweenDone(seq.steps[seq.index]!);
}

/** Restart every step and play the sequence from its first. */
export function resetTweenSequence(seq: TweenSequence<TweenValue>): void {
  for (const step of seq.steps)
    resetTween(step);
  seq.index = 0;
}

function assertFiniteTime(ms: number): void {
  if (!Number.isFinite(ms))
    throw new RangeError(`Cannot seek a tween to ${ms} ms: the time must be finite`);
}

/** Start the next leg: full timer, one leg further. */
function startLeg(tw: Tween<TweenValue>): void {
  tw.cycle++;
  restart(tw.timer);
}

/**
 * Spend `dtMs` on the tween: the start delay, then legs and the waits between
 * them. Returns the time left over once the tween is done, `0` while it runs.
 */
function advance(tw: Tween<TweenValue>, dtMs: number): number {
  let dt = dtMs;
  if (tw.delayLeftMs > 0) {
    if (dt < tw.delayLeftMs) {
      tw.delayLeftMs -= dt;
      return 0;
    }
    dt -= tw.delayLeftMs;
    tw.delayLeftMs = 0;
  }
  while (!tweenDone(tw)) {
    if (tw.holdLeftMs > 0) {
      if (dt < tw.holdLeftMs) {
        tw.holdLeftMs -= dt;
        return 0;
      }
      dt -= tw.holdLeftMs;
      tw.holdLeftMs = 0;
      startLeg(tw);
    }
    const timer = tw.timer;
    // Skip the whole legs (and their waits) this tick spans, so a long tick
    // after a pause costs the same as a short one.
    const period = timer.durationMs + tw.repeatDelayMs;
    if (period > 0 && timer.remainingMs === timer.durationMs && dt >= period) {
      const skipped = Math.min(Math.floor(dt / period), tw.repeat - tw.cycle);
      tw.cycle += skipped;
      dt -= skipped * period;
    }
    if (dt < timer.remainingMs) {
      tickTimer(timer, dt);
      return 0;
    }
    dt -= timer.remainingMs;
    tickTimer(timer, timer.remainingMs);
    if (tw.cycle >= tw.repeat)
      break;
    if (tw.repeatDelayMs > 0)
      tw.holdLeftMs = tw.repeatDelayMs;
    else if (period > 0 || tw.repeat !== Infinity)
      startLeg(tw);
    else
      return 0; // zero-length legs repeating forever: nothing to wait for, hold the end
  }
  return dt;
}
