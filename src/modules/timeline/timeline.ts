/**
 * The `Timeline` clock: one playhead that plays, pauses, scrubs, reverses and
 * loops a set of {@link TimelineTrack tracks}, which do the actual work (fire
 * cues, drive values, run clips). The timeline knows only time; a track knows
 * its own content.
 *
 * Plain data plus functions that mutate it in place (like `Timer`), not an ECS
 * component and with no world in any signature — call {@link tickTimeline} from
 * whatever updates your game.
 */
import type { TimelineDirection, TimelineTrack } from './tracks';

/**
 * A playhead over a list of tracks. `timeMs` is where the playhead sits inside
 * the current pass (`0` to {@link timelineDuration}); a repeating timeline plays
 * `repeat + 1` passes, and with `yoyo` the odd ones run backward.
 */
export interface Timeline {
  /** Bookkeeping for control calls made inside a track callback; leave alone. */
  controlCalls: number;
  /** Index of the current pass, `0` for the first. */
  cycle: number;
  /** Length of one pass; unset, the latest track end is used. */
  durationMs?: number;
  /** True when whatever sits exactly at the playhead has not been played yet. */
  fresh: boolean;
  /** Repeat wait still to wait out, between two passes. */
  holdLeftMs: number;
  /** True for the one tick on which the last pass finished. */
  justFinished: boolean;
  /** Named times for {@link seekTimeline} and {@link playTimeline}. */
  labels: Map<string, number>;
  /** Tracks that missed some playhead movement and are sent a `seek` before their next call; leave alone. */
  needsSeek: Set<TimelineTrack>;
  /** Whether {@link tickTimeline} moves the playhead; {@link pauseTimeline} and finishing clear it. */
  playing: boolean;
  /** Passes after the first; `Infinity` repeats forever. */
  repeat: number;
  /** Wait between one pass and the next, holding the playhead where the pass ended. */
  repeatDelayMs: number;
  /** Playback rate; negative plays backward, `0` holds still. */
  speed: number;
  /** Bookkeeping for control calls made inside a track callback; leave alone. */
  sweptAt: number;
  /** The playhead inside the current pass, in milliseconds. */
  timeMs: number;
  /** Tracks in call order; the list may change between calls. */
  tracks: TimelineTrack[];
  /** Play every odd pass backward, so a repeating timeline swings forth and back. */
  yoyo: boolean;
}

/** Optional behaviour of a {@link Timeline}; each field defaults to "off". */
export interface TimelineOptions {
  /** Length of one pass. Default: the latest track end. */
  durationMs?: number;
  /** Named times. Default none. */
  labels?: Readonly<Record<string, number>>;
  /** Create the timeline stopped on its first frame instead of playing. Default `false`. */
  paused?: boolean;
  /** Passes after the first; `Infinity` repeats forever. Default `0`. */
  repeat?: number;
  /** Wait between one pass and the next. Default `0`. */
  repeatDelayMs?: number;
  /** Playback rate, negative for backward. Default `1`. */
  speed?: number;
  /** Play every odd pass backward. Default `false`. */
  yoyo?: boolean;
}

/** Options for {@link seekTimeline}. */
export interface SeekTimelineOptions {
  /**
   * Fire the cues and run the clips between the old and the new playhead, as
   * playback over that stretch would. Default `false`: the jump is silent.
   */
  fireCues?: boolean;
}

/**
 * Create a {@link Timeline} over `tracks`. It plays from the moment it is made
 * unless `paused`, one pass at speed `1` with no repeat. Throws a `RangeError`
 * when `durationMs` is negative or not finite.
 */
export function makeTimeline(tracks: readonly TimelineTrack[], options: TimelineOptions = {}): Timeline {
  if (options.durationMs !== undefined)
    assertDuration(options.durationMs);
  return {
    controlCalls: 0,
    cycle: 0,
    durationMs: options.durationMs,
    fresh: true,
    holdLeftMs: 0,
    justFinished: false,
    labels: new Map(Object.entries(options.labels ?? {})),
    needsSeek: new Set(),
    playing: !(options.paused ?? false),
    repeat: Math.max(0, Math.floor(options.repeat ?? 0)),
    repeatDelayMs: options.repeatDelayMs ?? 0,
    speed: options.speed ?? 1,
    sweptAt: 0,
    timeMs: 0,
    tracks: [...tracks],
    yoyo: options.yoyo ?? false,
  };
}

/**
 * Length of one pass: `durationMs` when set, else the latest end among the
 * tracks (muted ones included). Throws a `RangeError` when that is not finite.
 */
export function timelineDuration(tl: Timeline): number {
  if (tl.durationMs !== undefined) {
    assertDuration(tl.durationMs);
    return tl.durationMs;
  }
  let end = 0;
  for (const track of tl.tracks) {
    const trackEnd = track.endMs();
    if (!Number.isFinite(trackEnd))
      throw new RangeError(`A track ends at ${trackEnd} ms: set the timeline's durationMs or give it a finite end`);
    end = Math.max(end, trackEnd);
  }
  return end;
}

/**
 * Length of the whole run: every pass and the waits between them. `Infinity`
 * when the timeline repeats forever.
 */
export function timelineTotalDuration(tl: Timeline): number {
  if (tl.repeat === Infinity)
    return Infinity;
  return (tl.repeat + 1) * timelineDuration(tl) + tl.repeat * tl.repeatDelayMs;
}

/** The playhead as a fraction of one pass, `0` to `1`; `0` for a zero-length timeline. */
export function timelineProgress(tl: Timeline): number {
  const length = timelineDuration(tl);
  return length > 0 ? tl.timeMs / length : 0;
}

/**
 * Whether the playhead rests at the end of the last pass, wherever it got
 * there: a timeline sought to its end with `fireCues: true` is done while still
 * `playing`. A timeline that repeats forever is never done, and neither is one
 * whose playhead has not been played yet (`fresh`).
 */
export function timelineDone(tl: Timeline): boolean {
  if (tl.repeat === Infinity || tl.cycle < tl.repeat || tl.fresh || tl.holdLeftMs > 0)
    return false;
  return tl.timeMs === (directionOf(tl) > 0 ? timelineDuration(tl) : 0);
}

/**
 * Advance the playhead by `dtMs` (times `speed`), calling the tracks for what it
 * crossed. A tick that spans whole passes plays the partial passes at both ends
 * and skips the whole ones. When the last pass ends the playhead rests at its
 * end, the timeline stops, and `justFinished` is true until the next tick.
 *
 * A control call ({@link pauseTimeline}, {@link seekTimeline},
 * {@link playTimeline}, {@link stopTimeline}) made inside a track callback ends
 * the tick when that track call returns: later passes and tracks are not called
 * this tick. Throws a `RangeError` when `dtMs` is negative or not finite.
 */
export function tickTimeline(tl: Timeline, dtMs: number): void {
  if (!Number.isFinite(dtMs) || dtMs < 0)
    throw new RangeError(`A timeline tick must be a finite number of milliseconds, 0 or more; got ${dtMs}`);
  tl.justFinished = false;
  if (!tl.playing)
    return;
  if (!Number.isFinite(tl.speed))
    throw new RangeError(`A timeline speed must be finite; got ${tl.speed}`);
  if (tl.speed === 0)
    return;
  const length = timelineDuration(tl);
  const calls = tl.controlCalls;
  tl.timeMs = Math.min(Math.max(tl.timeMs, 0), length);
  if (length + tl.repeatDelayMs <= 0) {
    tickInstant(tl, calls);
    return;
  }
  const period = length + tl.repeatDelayMs;
  let budget = dtMs * Math.abs(tl.speed);
  let crossed = false;
  for (;;) {
    if (tl.holdLeftMs > 0) {
      if (budget < tl.holdLeftMs) {
        tl.holdLeftMs -= budget;
        return;
      }
      budget -= tl.holdLeftMs;
      tl.holdLeftMs = 0;
      if (!beginPass(tl, length, calls))
        return;
      crossed = true;
    }
    let direction = directionOf(tl);
    // Whole passes (and their waits) between the first and the last partial pass
    // cost nothing to skip, so a long stall is as cheap as a short tick.
    if (crossed && budget >= period && tl.timeMs === (direction > 0 ? 0 : length)) {
      const skipped = Math.min(Math.floor(budget / period), tl.repeat - tl.cycle);
      if (skipped > 0) {
        budget -= skipped * period;
        tl.cycle += skipped;
        direction = directionOf(tl);
        const landedAt = direction > 0 ? 0 : length;
        const moved = landedAt !== tl.timeMs;
        tl.timeMs = landedAt;
        tl.fresh ||= !tl.yoyo;
        // The tracks already stand at the pass's first frame after a loop restart
        // or an even number of yoyo passes; seeking them again would repeat a seek.
        if (moved && !seekTracks(tl, landedAt, calls))
          return;
      }
    }
    const from = tl.timeMs;
    const exit = direction > 0 ? length : 0;
    const remaining = Math.abs(exit - from);
    if (budget < remaining) {
      playSegment(tl, from, from + direction * budget, direction, calls);
      return;
    }
    budget -= remaining;
    if (!playSegment(tl, from, exit, direction, calls))
      return;
    if (tl.cycle >= tl.repeat) {
      tl.playing = false;
      tl.justFinished = true;
      return;
    }
    if (tl.repeatDelayMs > 0)
      tl.holdLeftMs = tl.repeatDelayMs;
    else if (!beginPass(tl, length, calls))
      return;
    crossed = true;
  }
}

/**
 * Start playing. A paused timeline resumes where it stopped; the cue under the
 * playhead does not fire again. With `from` (a time or a label) it first jumps
 * there silently, and the cue at that time fires. A finished timeline restarts
 * from its first frame. Throws a `RangeError` for an unknown label or a time
 * that is not finite.
 */
export function playTimeline(tl: Timeline, from?: number | string): void {
  const target = from === undefined ? undefined : clampTime(tl, resolveTime(tl, from));
  const finished = timelineDone(tl);
  const calls = ++tl.controlCalls;
  tl.justFinished = false;
  tl.playing = true;
  if (target === undefined && !finished)
    return;
  if (finished)
    tl.cycle = 0;
  tl.holdLeftMs = 0;
  tl.timeMs = target ?? (headingOf(tl) > 0 ? 0 : timelineDuration(tl));
  tl.fresh = true;
  seekTracks(tl, tl.timeMs, calls);
}

/** Stop playing and keep the playhead where it is. */
export function pauseTimeline(tl: Timeline): void {
  tl.controlCalls++;
  tl.playing = false;
}

/** Pause and return to the first frame of the first pass. */
export function stopTimeline(tl: Timeline): void {
  const calls = ++tl.controlCalls;
  tl.playing = false;
  tl.cycle = 0;
  tl.holdLeftMs = 0;
  tl.justFinished = false;
  tl.timeMs = 0;
  tl.fresh = true;
  seekTracks(tl, 0, calls);
}

/**
 * Move the playhead to `to`, a time or a label, clamped to the current pass
 * (`0` to {@link timelineDuration}). The pass number and `playing` stay, and a
 * repeat wait or `justFinished` is cleared. By default the jump is silent: no
 * cue fires, and the cue at the new playhead fires when playback next runs. With
 * `fireCues` the stretch between the old and the new playhead plays as playback
 * would. Throws a `RangeError` for an unknown label or a time that is not
 * finite.
 */
export function seekTimeline(tl: Timeline, to: number | string, options: SeekTimelineOptions = {}): void {
  const target = clampTime(tl, resolveTime(tl, to));
  const calls = ++tl.controlCalls;
  const from = tl.timeMs;
  tl.holdLeftMs = 0;
  tl.justFinished = false;
  tl.timeMs = target;
  if (options.fireCues) {
    const fresh = tl.fresh;
    tl.fresh = false;
    const direction = target > from ? 1 : target < from ? -1 : directionOf(tl);
    if (visitTracks(tl, calls, from, track => track.play(from, target, fresh, direction)))
      tl.sweptAt = tl.controlCalls;
    return;
  }
  tl.fresh = true;
  seekTracks(tl, target, calls);
}

function assertDuration(durationMs: number): void {
  if (!Number.isFinite(durationMs) || durationMs < 0)
    throw new RangeError(`A timeline duration must be a finite number of milliseconds, 0 or more; got ${durationMs}`);
}

function resolveTime(tl: Timeline, to: number | string): number {
  const ms = typeof to === 'string' ? tl.labels.get(to) : to;
  if (ms === undefined)
    throw new RangeError(`Unknown timeline label "${to}"`);
  if (!Number.isFinite(ms))
    throw new RangeError(`Cannot move a timeline to ${typeof to === 'string' ? `label "${to}" at ${ms}` : ms} ms: the time must be finite`);
  return ms;
}

function clampTime(tl: Timeline, ms: number): number {
  return Math.min(Math.max(ms, 0), timelineDuration(tl));
}

/** Direction the speed points to: `-1` for a negative speed, else `1`. */
function headingOf(tl: Timeline): TimelineDirection {
  return tl.speed < 0 ? -1 : 1;
}

/** Direction of the current pass: the speed's, flipped on odd yoyo passes. */
function directionOf(tl: Timeline): TimelineDirection {
  const heading = headingOf(tl);
  return tl.yoyo && tl.cycle % 2 === 1 ? (heading > 0 ? -1 : 1) : heading;
}

/**
 * Start the next pass. A yoyo turns around where it is; otherwise the playhead
 * jumps back to the pass's first frame, which counts as fresh.
 */
function beginPass(tl: Timeline, length: number, calls: number): boolean {
  tl.cycle++;
  if (tl.yoyo)
    return true;
  tl.timeMs = headingOf(tl) > 0 ? 0 : length;
  tl.fresh = true;
  return seekTracks(tl, tl.timeMs, calls);
}

/**
 * A timeline with no length and no repeat wait has nothing to travel: its cues
 * fire once at the playhead, and it is done unless it repeats forever.
 */
function tickInstant(tl: Timeline, calls: number): void {
  const direction = directionOf(tl);
  tl.timeMs = 0;
  if (!playSegment(tl, 0, 0, direction, calls) || tl.repeat === Infinity)
    return;
  tl.cycle = tl.repeat;
  tl.holdLeftMs = 0;
  tl.playing = false;
  tl.justFinished = true;
}

/**
 * Move the playhead to `to` and play that stretch on the tracks. The state is
 * written first, so a track callback reading the timeline sees where the
 * playhead is now. Returns false when a control call ended the tick.
 */
function playSegment(tl: Timeline, from: number, to: number, direction: TimelineDirection, calls: number): boolean {
  const fresh = tl.fresh;
  tl.timeMs = to;
  if (from === to && !fresh)
    return true;
  tl.fresh = false;
  return visitTracks(tl, calls, from, track => track.play(from, to, fresh, direction));
}

/** Jump every unmuted track to `toMs`. Returns false when a control call ended the tick. */
function seekTracks(tl: Timeline, toMs: number, calls: number): boolean {
  tl.sweptAt = tl.controlCalls;
  return visitTracks(tl, calls, undefined, track => track.seek(toMs));
}

/**
 * Call `visit` on each unmuted track in order. A muted track is skipped and
 * remembered; a remembered track that is unmuted gets a `seek` to `resumeMs`
 * first (none when `resumeMs` is undefined, as the visit itself is a seek).
 * Returns false when a control call, made by one of the callbacks, ended the
 * tick.
 */
function visitTracks(
  tl: Timeline,
  calls: number,
  resumeMs: number | undefined,
  visit: (track: TimelineTrack) => void,
): boolean {
  // A track taken out of the list while it waited must not stay referenced.
  for (const waiting of tl.needsSeek) {
    if (!tl.tracks.includes(waiting))
      tl.needsSeek.delete(waiting);
  }
  for (let i = 0; i < tl.tracks.length; i++) {
    const track = tl.tracks[i]!;
    if (track.muted) {
      tl.needsSeek.add(track);
      continue;
    }
    if (tl.needsSeek.delete(track) && resumeMs !== undefined) {
      track.seek(resumeMs);
      if (interrupted(tl, calls, i))
        return false;
    }
    visit(track);
    if (interrupted(tl, calls, i))
      return false;
  }
  return true;
}

/**
 * Whether a control call came in since `calls`. The tracks after index `i` were
 * not called, so they are marked to catch up with a `seek` unless the control
 * call already moved every track.
 */
function interrupted(tl: Timeline, calls: number, i: number): boolean {
  if (tl.controlCalls === calls)
    return false;
  if (tl.sweptAt !== tl.controlCalls) {
    for (let j = i + 1; j < tl.tracks.length; j++)
      tl.needsSeek.add(tl.tracks[j]!);
  }
  return true;
}
