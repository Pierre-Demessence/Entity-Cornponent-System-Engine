/**
 * Tracks for a {@link Timeline}. A track is anything that follows the playhead
 * through the {@link TimelineTrack} seam; this file holds the seam itself and the
 * built-in cue and span tracks, and the clip that nests a timeline in a span track.
 */
import type { Timeline } from './timeline';

import { timelineDuration } from './timeline';

/** Which way the playhead is moving: `1` forward, `-1` backward. */
export type TimelineDirection = 1 | -1;

/**
 * What a timeline drives. The timeline calls `play` for each stretch of
 * continuous movement and `seek` when the playhead jumps; a track keeps whatever
 * state it needs between calls. Write your own (a camera mode, a dialogue
 * runner) by returning an object with these four members.
 */
export interface TimelineTrack {
  /** A muted track gets no calls; unmuting it sends a `seek` to the playhead first. */
  muted: boolean;
  /** The time this track's content ends, in timeline milliseconds. */
  endMs: () => number;
  /**
   * The playhead moved from `fromMs` to `toMs` without a jump, in `direction`
   * (which also says which way a zero-length move faces). `fresh` is true when
   * whatever sits exactly at `fromMs` has not been played yet.
   */
  play: (fromMs: number, toMs: number, fresh: boolean, direction: TimelineDirection) => void;
  /** The playhead jumped to `toMs`: bring the track to that time without events. */
  seek: (toMs: number) => void;
}

/** A one-off event for {@link makeCueTrack}. */
export interface Cue {
  /** When the cue fires, in timeline milliseconds. */
  atMs: number;
  /** Called when the playhead crosses `atMs`, with the direction it was moving. */
  fire: (direction: TimelineDirection) => void;
}

/**
 * Create a track that calls each cue's `fire` as the playhead crosses its time.
 * Moving forward a cue fires on `(from, to]`, moving backward on `[to, from)`;
 * the cue exactly at `from` also fires when `fresh` (nothing has played there
 * yet). Cues fire in the order the playhead meets them. Throws a `RangeError`
 * when a cue's time is negative or not finite.
 */
export function makeCueTrack(cues: readonly Cue[]): TimelineTrack {
  for (const cue of cues) {
    if (!Number.isFinite(cue.atMs) || cue.atMs < 0)
      throw new RangeError(`Cue time must be a finite number of milliseconds, 0 or more; got ${cue.atMs}`);
  }
  const sorted = [...cues].sort((a, b) => a.atMs - b.atMs);
  const endMs = sorted.length > 0 ? sorted[sorted.length - 1]!.atMs : 0;
  return {
    muted: false,
    endMs: () => endMs,
    seek() {},
    play(fromMs, toMs, fresh, direction) {
      if (direction > 0) {
        for (const cue of sorted) {
          if (cue.atMs > toMs)
            break;
          if (cue.atMs > fromMs || (fresh && cue.atMs === fromMs))
            cue.fire(1);
        }
      }
      else {
        for (let i = sorted.length - 1; i >= 0; i--) {
          const cue = sorted[i]!;
          if (cue.atMs < toMs)
            break;
          if (cue.atMs < fromMs || (fresh && cue.atMs === fromMs))
            cue.fire(-1);
        }
      }
    },
  };
}

/** A stretch of time for {@link makeSpanTrack}: it is active from `startMs` up to `startMs + durationMs`. */
export interface SpanClip {
  /** How long the clip lasts, in milliseconds. */
  durationMs: number;
  /** When the clip starts, in timeline milliseconds. */
  startMs: number;
  /**
   * Called when the clip becomes active. `seeking` is true when the playhead
   * jumped there; `fresh` is true when it has not been played since a jump, so a
   * cue under it has not fired yet (false at a yoyo turnaround).
   */
  enter?: (direction: TimelineDirection, seeking: boolean, fresh: boolean) => void;
  /** Called when the clip stops being active, after a last `update` at the edge it left by (none when a jump ends it). */
  exit?: (direction: TimelineDirection, seeking: boolean) => void;
  /** Called with the playhead's time inside the clip, `0` to `durationMs`, as it moves or jumps. */
  update?: (localMs: number, direction: TimelineDirection, seeking: boolean) => void;
}

interface SpanSlot {
  active: boolean;
  clip: SpanClip;
  endMs: number;
  startMs: number;
}

interface SpanEvent {
  index: number;
  kind: 'enter' | 'exit' | 'full';
  ms: number;
}

const SPAN_EVENT_RANK = { enter: 2, exit: 0, full: 1 } as const;

/**
 * Create a track that runs clips: stretches of time with an `enter`, an
 * `update` and an `exit`. A clip is active on `[startMs, startMs + durationMs)`
 * and tracks its own state, so each `enter` is followed by one `exit`.
 *
 * Playing forward, crossing the start calls `enter`, and crossing the end calls
 * `update(durationMs)` then `exit`; playing backward the two edges swap, and the
 * last `update` is `update(0)`. Every call to `play` ends by calling `update`
 * with the playhead's local time on each clip still active. A move that skips a
 * whole clip calls all three in order, and a zero-length clip gets all three,
 * with local time `0`, when the playhead crosses it (or sits on it fresh).
 * Adjacent clips exit before the next one enters. Within one call, events come
 * in the order the playhead meets them.
 *
 * A jump (`seek`) calls `enter` or `exit` only on the clips whose state
 * changes, and `update` on the clips active at the new time, every call with
 * `seeking: true` and the direction of the last `play` (`1` before any). A
 * control call that moves the timeline from inside a clip callback stops the
 * rest of that `play` or `seek`, since the jump has already brought the clips
 * to the new time.
 *
 * Events at the same time come in array order, reversed going backward. Throws a
 * `RangeError` when a clip's start or duration is negative or not finite.
 */
export function makeSpanTrack(clips: readonly SpanClip[]): TimelineTrack {
  const slots: SpanSlot[] = clips.map((clip) => {
    if (!Number.isFinite(clip.startMs) || clip.startMs < 0)
      throw new RangeError(`Clip start must be a finite number of milliseconds, 0 or more; got ${clip.startMs}`);
    if (!Number.isFinite(clip.durationMs) || clip.durationMs < 0)
      throw new RangeError(`Clip duration must be a finite number of milliseconds, 0 or more; got ${clip.durationMs}`);
    return { active: false, clip, endMs: clip.startMs + clip.durationMs, startMs: clip.startMs };
  });
  let endMs = 0;
  for (const slot of slots)
    endMs = Math.max(endMs, slot.endMs);
  // A control call from a callback seeks or replays this track while one of its
  // calls is still running; bumping the epoch tells that call to stop.
  let epoch = 0;
  let facing: TimelineDirection = 1;

  const localAt = (slot: SpanSlot, ms: number): number => Math.min(Math.max(ms - slot.startMs, 0), slot.clip.durationMs);

  /** Whether the playhead at `ms`, facing `direction`, is inside the clip: `[start, end)` forward, `(start, end]` backward. */
  const insideFacing = (slot: SpanSlot, ms: number, direction: TimelineDirection): boolean =>
    direction > 0 ? slot.startMs <= ms && ms < slot.endMs : slot.startMs < ms && ms <= slot.endMs;

  /** Returns false when a callback moved the timeline, so the caller stops. */
  const enterSlot = (slot: SpanSlot, direction: TimelineDirection, seeking: boolean, fresh: boolean, mine: number): boolean => {
    slot.active = true;
    slot.clip.enter?.(direction, seeking, fresh);
    return epoch === mine;
  };

  /** The last `update` at the edge the playhead left by, then `exit`. */
  const leaveSlot = (slot: SpanSlot, atMs: number, direction: TimelineDirection, mine: number): boolean => {
    slot.clip.update?.(localAt(slot, atMs), direction, false);
    if (epoch !== mine)
      return false;
    slot.active = false;
    slot.clip.exit?.(direction, false);
    return epoch === mine;
  };

  return {
    muted: false,
    endMs: () => endMs,
    play(fromMs, toMs, fresh, direction) {
      const mine = ++epoch;
      facing = direction;
      // The state may lag the playhead (a turnaround, a track added mid-run, a
      // control call that cut an earlier call short): bring it to `fromMs` first.
      for (const slot of slots) {
        if (slot.active && !insideFacing(slot, fromMs, direction) && !leaveSlot(slot, fromMs, direction, mine))
          return;
      }
      for (const slot of slots) {
        if (!slot.active && insideFacing(slot, fromMs, direction) && !enterSlot(slot, direction, false, fresh, mine))
          return;
      }
      const events: SpanEvent[] = [];
      for (let index = 0; index < slots.length; index++) {
        const { endMs: end, startMs: start } = slots[index]!;
        if (direction > 0) {
          const crossed = (ms: number): boolean => ms > fromMs && ms <= toMs;
          if (start === end) {
            if (crossed(start) || (fresh && start === fromMs))
              events.push({ index, kind: 'full', ms: start });
          }
          else {
            if (crossed(start))
              events.push({ index, kind: 'enter', ms: start });
            if (crossed(end))
              events.push({ index, kind: 'exit', ms: end });
          }
        }
        else {
          const crossed = (ms: number): boolean => ms >= toMs && ms < fromMs;
          if (start === end) {
            if (crossed(start) || (fresh && start === fromMs))
              events.push({ index, kind: 'full', ms: start });
          }
          else {
            if (crossed(end))
              events.push({ index, kind: 'enter', ms: end });
            if (crossed(start))
              events.push({ index, kind: 'exit', ms: start });
          }
        }
      }
      events.sort((a, b) =>
        (direction > 0 ? a.ms - b.ms : b.ms - a.ms)
        || SPAN_EVENT_RANK[a.kind] - SPAN_EVENT_RANK[b.kind]
        || (direction > 0 ? a.index - b.index : b.index - a.index));
      for (const event of events) {
        const slot = slots[event.index]!;
        if (event.kind === 'enter') {
          if (!slot.active && !enterSlot(slot, direction, false, fresh, mine))
            return;
        }
        else if (event.kind === 'exit') {
          if (slot.active && !leaveSlot(slot, event.ms, direction, mine))
            return;
        }
        else if (!enterSlot(slot, direction, false, fresh, mine) || !leaveSlot(slot, event.ms, direction, mine)) {
          return;
        }
      }
      for (const slot of slots) {
        if (!slot.active)
          continue;
        slot.clip.update?.(localAt(slot, toMs), direction, false);
        if (epoch !== mine)
          return;
      }
    },
    seek(toMs) {
      const mine = ++epoch;
      const settled = slots.map(slot => slot.startMs <= toMs && toMs < slot.endMs);
      for (let i = 0; i < slots.length; i++) {
        const slot = slots[i]!;
        if (slot.active && !settled[i]) {
          slot.active = false;
          slot.clip.exit?.(facing, true);
          if (epoch !== mine)
            return;
        }
      }
      for (let i = 0; i < slots.length; i++) {
        const slot = slots[i]!;
        if (!settled[i])
          continue;
        if (!slot.active && !enterSlot(slot, facing, true, true, mine))
          return;
        slot.clip.update?.(localAt(slot, toMs), facing, true);
        if (epoch !== mine)
          return;
      }
    },
  };
}

/**
 * Create a {@link SpanClip} that plays one pass of `child` inside a span track,
 * starting at `startMs` and lasting `timelineDuration(child)` (read once, now).
 * The child's tracks follow the parent's playhead step for step: its cues fire
 * with the parent's direction, and stay silent when the parent jumps (a silent
 * seek, a loop restart). The child's own `speed`, `playing`, `repeat` and `yoyo`
 * are not used, and it is not ticked; `child.timeMs` mirrors the clip's local
 * time while the clip is active. Entering the clip seeks the child to its first
 * frame (its last, playing backward), and the cue exactly there fires.
 *
 * A child belongs to one clip, since the clip moves its tracks. A control call
 * made on the parent from a child's cue stops the rest of that update.
 */
export function makeTimelineClip(child: Timeline, startMs: number): SpanClip {
  const durationMs = timelineDuration(child);
  // Where the child's tracks stand, in clip milliseconds; unset while the clip is not active.
  let cursor: number | undefined;
  let fresh = true;
  // Where the last played (not jumped) exit left the child, to tell a turnaround from a new entry.
  let leftAt: number | undefined;
  // Bumped by every call into the clip, so a parent seek made by a child's cue
  // (which re-enters the clip) tells the call still running to stop.
  let generation = 0;

  /** Calls `visit` on each unmuted child track, stopping when a re-entry made `mine` stale. */
  const visitChild = (mine: number, resumeMs: number | undefined, visit: (track: TimelineTrack) => void): void => {
    // A track taken out of the list while it waited must not stay referenced.
    for (const waiting of child.needsSeek) {
      if (!child.tracks.includes(waiting))
        child.needsSeek.delete(waiting);
    }
    for (let i = 0; i < child.tracks.length; i++) {
      const track = child.tracks[i]!;
      if (track.muted) {
        child.needsSeek.add(track);
        continue;
      }
      if (child.needsSeek.delete(track) && resumeMs !== undefined) {
        track.seek(resumeMs);
        if (generation !== mine)
          return;
      }
      visit(track);
      if (generation !== mine)
        return;
    }
  };

  const jumpTo = (ms: number): void => {
    const mine = ++generation;
    cursor = ms;
    fresh = true;
    child.timeMs = ms;
    visitChild(mine, undefined, track => track.seek(ms));
  };

  return {
    durationMs,
    startMs,
    enter(direction, seeking, isFresh) {
      // A silent seek calls `update` right after, which jumps the child straight to its time.
      if (seeking)
        return;
      const edge = direction > 0 ? 0 : durationMs;
      const turnaround = !isFresh && leftAt === edge;
      leftAt = undefined;
      if (!turnaround) {
        jumpTo(edge);
        return;
      }
      // A yoyo turnaround re-enters the edge the clip just left: the child's tracks
      // already stand there and its cue at the edge has fired, so nothing replays.
      generation++;
      cursor = edge;
      fresh = false;
      child.timeMs = edge;
    },
    exit(_direction, seeking) {
      generation++;
      leftAt = seeking ? undefined : cursor;
      cursor = undefined;
    },
    update(localMs, direction, seeking) {
      if (seeking || cursor === undefined) {
        jumpTo(localMs);
        return;
      }
      const mine = ++generation;
      const from = cursor;
      const first = fresh;
      cursor = localMs;
      fresh = false;
      child.timeMs = localMs;
      visitChild(mine, from, track => track.play(from, localMs, first, direction));
    },
  };
}
