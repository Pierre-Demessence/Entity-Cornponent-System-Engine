/**
 * Tracks for a {@link Timeline}. A track is anything that follows the playhead
 * through the {@link TimelineTrack} seam; this file holds the seam itself and the
 * built-in cue track.
 */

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
