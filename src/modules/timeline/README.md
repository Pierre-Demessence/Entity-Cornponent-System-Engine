# `@pierre/ecs/modules/timeline`

A `Timeline` is one playhead over a list of **tracks**: a camera pan, a line of
dialogue, a one-off event, each placed on a shared clock. Play, pause, scrub,
reverse and loop the whole thing with one set of calls, and every track follows.

Plain data plus functions that mutate it in place, like
[`Timer`](../timer/README.md) — **not** an ECS component, with no world in any
signature. Call `tickTimeline` from whatever updates your game.

The timeline knows only time. What happens at a time is the track's business:
this module ships the clock, the track interface, a **cue track** for one-off
events, a **span track** for stretches of time, a **tween track** that animates a
value, and a clip that plays a **nested timeline**. Write a track of your own (a
camera mode, a dialogue runner) by returning an object with the four
`TimelineTrack` members.

## API

```ts
interface Timeline {
  tracks: TimelineTrack[];
  timeMs: number;          // playhead inside the current pass, 0 to the duration
  speed: number;           // playback rate; negative plays backward, 0 holds still
  playing: boolean;
  repeat: number;          // passes after the first; Infinity repeats forever
  repeatDelayMs: number;   // wait between passes
  yoyo: boolean;           // odd passes play backward
  cycle: number;           // index of the current pass
  holdLeftMs: number;      // repeat wait still to run
  fresh: boolean;          // whatever sits at the playhead has not played yet
  justFinished: boolean;   // true for the one tick the last pass finished
  durationMs?: number;     // one pass; unset, the latest track end
  labels: Map<string, number>;
  // plus controlCalls, needsSeek, sweptAt: bookkeeping, leave alone
}

interface TimelineOptions { durationMs?; labels?; paused?; repeat?; repeatDelayMs?; speed?; yoyo? }

makeTimeline(tracks, options?): Timeline   // plays from creation unless paused
tickTimeline(tl, dtMs): void               // advance the playhead and call the tracks
playTimeline(tl, from?: number | string): void
pauseTimeline(tl): void
stopTimeline(tl): void                     // pause and return to the start
seekTimeline(tl, to: number | string, { fireCues? }?): void
timelineDuration(tl): number               // one pass
timelineTotalDuration(tl): number          // every pass and wait; Infinity when repeating forever
timelineProgress(tl): number               // playhead as a fraction of one pass
timelineDone(tl): boolean                  // the playhead rests at the last pass's end; never true when repeating forever

interface TimelineTrack {
  muted: boolean;
  endMs(): number;                                   // where the track's content ends
  play(fromMs, toMs, fresh, direction): void;        // the playhead moved without a jump
  seek(toMs): void;                                  // the playhead jumped: go there silently
}

interface Cue { atMs: number; fire(direction: 1 | -1): void }
makeCueTrack(cues): TimelineTrack

interface SpanClip {
  startMs: number;
  durationMs: number;
  enter?(direction: 1 | -1, seeking: boolean, fresh: boolean): void;   // fresh: not played since a jump
  update?(localMs: number, direction: 1 | -1, seeking: boolean): void;   // localMs: 0 to durationMs
  exit?(direction: 1 | -1, seeking: boolean): void;
}
makeSpanTrack(clips): TimelineTrack
makeTimelineClip(child: Timeline, startMs): SpanClip   // a nested timeline as a span clip

interface TweenClip<V> { startMs: number; sequence: TweenSequence<V>; durationMs?: number }
makeTweenTrack(apply: (value: V) => void, clips, out?: V): TimelineTrack
```

- **Length.** One pass lasts `durationMs` when set, else the latest end among
  the tracks. The length is read on every call, so tracks and labels can change
  while the timeline runs.
- **Playhead.** `tickTimeline` moves it by `dtMs × speed`. A timeline plays
  `repeat + 1` passes, each followed by `repeatDelayMs` of rest. The direction
  is the sign of `speed`, flipped on every odd pass with `yoyo`. A loop jumps
  back to the first frame of the pass; a yoyo turns around in place.
- **Finishing.** When the last pass ends the playhead rests at its end, the
  timeline stops, any time left in the tick is dropped, and `timelineDone` and
  `justFinished` (one tick) are true. `playTimeline` on a finished timeline plays
  it again from its first frame. A timeline of zero length plays its cues at `0`
  once and is then done, unless it repeats forever.
- **Long ticks.** A tick that spans whole passes plays the partial pass at each
  end and skips the passes in between: no cue fires for them, so a stall costs
  no more than a short tick.
- **Fresh.** A cue exactly at the playhead fires when the timeline is *fresh*:
  just made, stopped, jumped to without `fireCues`, restarted by a loop, or
  started by `playTimeline` with a time or after finishing. Resuming with
  `playTimeline(tl)` is not fresh, so pausing on a cue does not fire it again,
  and a yoyo turnaround is not fresh either.
- **Cues** fire as the playhead crosses them: forward on `(from, to]`, backward
  on `[to, from)`, once each, in the order the playhead meets them, with the
  direction it was moving. Splitting a pass into one tick or a hundred fires the
  same cues in the same order. A cue that should fire one way only checks
  `direction`.
- **Seek.** `seekTimeline` moves the playhead to a time or a label, clamped to
  the pass. It keeps `cycle` and `playing`, and clears the repeat wait and
  `justFinished`. By default it is silent: each track gets a `seek`, no cue
  fires, and the cue at the new playhead fires when playback next runs. With
  `fireCues: true` the stretch between the old and the new playhead plays as
  playback would, and the timeline is left not fresh.
- **Mute.** A muted track (`track.muted = true`) gets no calls and still counts
  toward the length. Once unmuted, its next call is a `seek` to the playhead.
  A track added to `tracks` while the timeline runs gets `play` calls from then
  on, with no `seek` first; seek it yourself if it needs a starting point.
- **Errors.** `RangeError`, naming the value, for an unknown label, a time that
  is not finite, a negative or non-finite `dtMs` or `durationMs`, a cue time
  that is negative or not finite, a clip whose start or duration is negative or
  not finite, and a track that ends at a non-finite time when `durationMs` is not
  set.

### Span track

A clip is **active** on `[startMs, startMs + durationMs)` and gets three
callbacks, all optional:

- **Forward**, crossing the start calls `enter`, and crossing the end calls
  `update(durationMs)` then `exit`. **Backward** the edges swap: `enter` at the
  end, then `update(0)` and `exit` at the start.
- Every `play` call ends with `update(localMs)` on each clip still active, where
  `localMs` is the playhead inside the clip, `0` to `durationMs`: one `update`
  per call, however far the playhead moved. Use it to scale a value (a fade, a
  line of dialogue revealing).
- A move that skips a whole clip calls all three. A zero-length clip gets all
  three, with `localMs` `0`, when the playhead crosses it, or when the
  timeline is fresh on it.
- Adjacent clips exit before the next one enters. In one call, events come in
  the order the playhead meets them, and clips at the same time in array order
  (reversed going backward).
- A silent seek calls `enter` or `exit` only on the clips whose state changes,
  and `update` on the clips active at the new time, each with `seeking: true`.
  The `direction` it reports is the last play's, `1` before any. A loop restart
  is such a jump, so a clip that starts at `0` enters with `seeking: true` on
  every loop after the first pass. With `fireCues: true` the seek plays the
  stretch instead, and `seeking` is `false`.
- A yoyo turnaround at a clip's edge exits on arrival and enters on the way
  back.
- A control call that moves the timeline from inside a clip callback
  (`seekTimeline`, `playTimeline`, `stopTimeline`) stops the rest of that track
  call, since the clips already stand at the new time; each clip is entered
  and exited consistently.

### Tween track

`makeTweenTrack(apply, clips, out?)` animates a value with
[`modules/tween`](../tween/README.md) sequences. Each clip places a
`TweenSequence` at `startMs`; `apply` receives the value on every call the
timeline makes to the track: once per stretch of a tick, once per jump, and
once on unmute.

- **Which clip.** The clip that started latest at or before the playhead (the
  later one in `clips` when two start together) supplies the value, read at the
  playhead's time inside that clip. Overlapping clips do not blend.
- **Outside a clip.** Before the first clip the track writes that clip's value
  at `0`. After a clip it holds the clip's end value, until a later clip starts.
- **Length.** A clip lasts the whole sequence by default, and `durationMs`
  overrides it: shorter cuts the sequence off, longer holds its end value. A
  sequence that repeats forever needs a `durationMs`.
- **Exact.** The value is the one `seekTweenSequence` gives at that time, so
  scrubbing and reversing land on the same values as playing. Moving forward
  inside a clip costs the distance moved, and any other move costs one seek.
- **Vectors.** A `Vec2` / `Vec3` track fills `out` on every call when given one;
  without it, each call allocates a new object.
- A sequence belongs to one clip, since the track moves it. `clips` is copied
  and sorted by start.

### Nested timeline

`makeTimelineClip(child, startMs)` returns a span clip that plays one pass of
`child` inside a span track. It lasts `timelineDuration(child)`, read when the
clip is made.

- The child follows the parent's playhead step for step and is not ticked: its
  own `speed`, `playing`, `repeat` and `yoyo` are ignored, and `child.timeMs`
  mirrors the clip's local time while the clip is active.
- Entering the clip seeks the child silently to its first frame (its last when
  the parent plays backward), and the cue exactly there fires on the next call.
- The child's cues fire with the parent's direction. A silent parent seek or a
  loop restart jumps the child with no cue; the cue at the new playhead fires
  when playback next runs, as for the parent's own cues.
  With `fireCues: true` the parent's seek plays the child's stretch too.
- At a yoyo turnaround on the clip's edge the child stays where it stands, so
  its cue at the edge fires once, on arrival.
- A muted child track gets no calls and a `seek` to where the child last stood once unmuted, then plays on to the
  clip time.
- A control call on the parent made from a child's cue stops the rest of that
  update, since the parent's jump has already moved the clip.
- A child belongs to one clip, since the clip moves its tracks.

### Writing a track

The timeline splits a tick into stretches of continuous movement, one per pass,
and calls each unmuted track in array order with `play(fromMs, toMs, fresh,
direction)` for each. A jump (a silent seek, a loop restart) calls `seek(toMs)`
instead. `direction` is `1` or `-1`, and says which way a zero-length stretch
faces. A track keeps whatever state it needs between calls.

A control call (`pauseTimeline`, `seekTimeline`, `playTimeline`, `stopTimeline`)
made from inside a track callback ends the tick when that track call returns:
later passes and tracks are not called. A track that missed a stretch this way
gets a `seek` to the playhead before its next call. The track call that made the
control call still runs to its end, so a cue track fires the rest of that
stretch's cues. (The span track is the exception: it stops at once after a
seek, as above.)

## Usage

```ts
import { makeCueTrack, makeSpanTrack, makeTimeline, pauseTimeline, playTimeline, seekTimeline, tickTimeline } from '@pierre/ecs/modules/timeline';

// A 12-second scene: events at fixed times, a line of dialogue, three labelled moments.
const events = makeCueTrack([
  { atMs: 0, fire: () => log('Fade in') },
  { atMs: 4000, fire: () => log('The stranger arrives') },
  { atMs: 9000, fire: direction => direction > 0 && log('Curtain') },
]);
const dialogue = makeSpanTrack([
  {
    startMs: 4500,
    durationMs: 2000,
    enter: () => showLine('Who goes there?'),
    update: localMs => revealLetters(localMs / 2000),
    exit: hideLine,
  },
]);
const scene = makeTimeline([events, dialogue], {
  durationMs: 12000,
  labels: { intro: 0, meeting: 4000, finale: 9000 },
});

// Each frame:
tickTimeline(scene, dtMs);

// Controls:
pauseTimeline(scene);
playTimeline(scene);              // resume
playTimeline(scene, 'meeting');   // jump to a label and play
scene.speed = -1;                 // play backward
seekTimeline(scene, 6000);        // scrub, silently
seekTimeline(scene, 'finale', { fireCues: true });   // scrub, firing what is crossed
```

```ts
import { makeCueTrack, makeTimeline, pauseTimeline, tickTimeline, type Timeline } from '@pierre/ecs/modules/timeline';

// Loop a scene with a pause between runs; a cue can pause the timeline itself.
let scene: Timeline;
const prompt = makeCueTrack([{ atMs: 3000, fire: () => pauseTimeline(scene) }]);
scene = makeTimeline([prompt], { durationMs: 5000, repeat: Infinity, repeatDelayMs: 1000 });
tickTimeline(scene, dtMs);

// A custom track: log every stretch the playhead covers.
const tracer = {
  endMs: () => 0,
  muted: false,
  play: (fromMs: number, toMs: number) => console.log(`${fromMs} to ${toMs}`),
  seek: (toMs: number) => console.log(`jump to ${toMs}`),
};
scene.tracks.push(tracer);
```

```ts
import { makeCueTrack, makeSpanTrack, makeTimeline, makeTimelineClip, makeTweenTrack } from '@pierre/ecs/modules/timeline';
import { easeInOutQuad } from '@pierre/ecs/modules/easing';
import { makeTween, makeTweenSequence } from '@pierre/ecs/modules/tween';

// A camera that pans right, and a hero position that fills one `out` object.
const cameraX = makeTweenTrack(x => { camera.x = x; }, [
  { startMs: 0, sequence: makeTweenSequence(makeTween(4000, 0, 800, easeInOutQuad)) },
]);
const heroOut = { x: 0, y: 0 };
const heroPosition = makeTweenTrack(position => { sprite.position = position; }, [
  { startMs: 1000, sequence: makeTweenSequence(makeTween(3000, { x: 0, y: 0 }, { x: 300, y: 40 })) },
], heroOut);

// A short timeline played twice as clips of the scene: a hop with a sound cue.
const makeHop = () => makeTimeline([makeCueTrack([{ atMs: 200, fire: playLandSound }])], { durationMs: 400, paused: true });
const hops = makeSpanTrack([makeTimelineClip(makeHop(), 2000), makeTimelineClip(makeHop(), 6000)]);
const scene = makeTimeline([cameraX, heroPosition, hops], { durationMs: 8000 });
```

## Not included

- **Blending overlapping clips, playing a range between two labels, a
  `TimelineDef` component** — not provided. Use one timeline per range and one
  track per channel.
- **Per-track speed and start offset** — the playhead is one clock. Scale the
  time inside a track instead.

Import via `@pierre/ecs/modules/timeline`. Depends on
[`modules/tween`](../tween/README.md) (the tween track's sequences; `Vec2` and
`Vec3` values come from [`modules/math`](../math/README.md)).
