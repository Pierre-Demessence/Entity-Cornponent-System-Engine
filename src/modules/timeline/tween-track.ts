/**
 * The tween track: drives a value from tween sequences placed on a timeline.
 */
import type { TweenSequence, TweenValue } from '../tween';
import type { TimelineTrack } from './tracks';

import { seekTweenSequence, tickTweenSequence, tweenSequenceDuration, tweenSequenceValue } from '../tween';

/** A sequence placed on a tween track (see {@link makeTweenTrack}). */
export interface TweenClip<V extends TweenValue = number> {
  /**
   * How long the clip lasts. Default: the whole sequence. A shorter time cuts the
   * sequence off, a longer one holds its end value. Required when the sequence
   * repeats forever.
   */
  durationMs?: number;
  /** The sequence to play. It belongs to this clip: the track moves it. */
  sequence: TweenSequence<V>;
  /** When the clip starts, in timeline milliseconds. */
  startMs: number;
}

interface TweenSlot<V extends TweenValue> {
  /** Where the sequence stands, in clip milliseconds; unset until first sampled. */
  at: number | undefined;
  durationMs: number;
  endMs: number;
  sequence: TweenSequence<V>;
  startMs: number;
}

/**
 * Create a track that calls `apply` with an animated value on every call the
 * timeline makes to it (a tick's stretch, a silent seek, an unmute).
 *
 * The value comes from the clip that started latest at or before the playhead
 * (the later one in `clips` when two start together), read at the playhead's
 * time inside that clip: before its first clip the track writes that clip's
 * value at `0`, and after a clip it holds the clip's end value. Clips that
 * overlap do not blend. The value is the same as seeking the sequence to that
 * time, so scrubbing in either direction is exact.
 *
 * `clips` is copied and sorted by start. A `Vec2` / `Vec3` track fills `out` on
 * every call when given one, so a per-frame update allocates nothing. Throws a
 * `RangeError` when a clip's start or `durationMs` is negative or not finite, or
 * when a sequence repeats forever and the clip has no `durationMs`.
 */
export function makeTweenTrack<V extends TweenValue>(
  apply: (value: V) => void,
  clips: readonly TweenClip<V>[],
  out?: V,
): TimelineTrack {
  const slots: TweenSlot<V>[] = clips.map((clip) => {
    if (!Number.isFinite(clip.startMs) || clip.startMs < 0)
      throw new RangeError(`Clip start must be a finite number of milliseconds, 0 or more; got ${clip.startMs}`);
    const durationMs = clip.durationMs ?? tweenSequenceDuration(clip.sequence);
    if (clip.durationMs === undefined && durationMs === Infinity)
      throw new RangeError('A tween clip whose sequence repeats forever needs a durationMs');
    if (!Number.isFinite(durationMs) || durationMs < 0)
      throw new RangeError(`Clip duration must be a finite number of milliseconds, 0 or more; got ${durationMs}`);
    return { at: undefined, durationMs, endMs: clip.startMs + durationMs, sequence: clip.sequence, startMs: clip.startMs };
  }).sort((a, b) => a.startMs - b.startMs);
  let endMs = 0;
  for (const slot of slots)
    endMs = Math.max(endMs, slot.endMs);

  const sample = (toMs: number): void => {
    if (slots.length === 0)
      return;
    let slot = slots[0]!;
    for (const candidate of slots) {
      if (candidate.startMs <= toMs)
        slot = candidate;
    }
    const local = Math.min(Math.max(toMs - slot.startMs, 0), slot.durationMs);
    const { at, sequence } = slot;
    // Moving forward inside the clip costs the distance; any other move starts over.
    const value = at !== undefined && local >= at
      ? (local > at ? tickTweenSequence(sequence, local - at, out) : tweenSequenceValue(sequence, out))
      : seekTweenSequence(sequence, local, out);
    slot.at = local;
    apply(value);
  };

  return {
    muted: false,
    seek: sample,
    endMs: () => endMs,
    play: (_fromMs, toMs) => sample(toMs),
  };
}
