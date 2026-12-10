# `modules/timeline`

Delivers the Ready backlog entry `modules/timeline` (Standard engine modules),
with a tween track built on `modules/tween`'s sequences, and a cutscene example
as its first consumer (the entry's gate, "a prototype with a scripted
sequence").

Canon: Unity Timeline (`PlayableDirector` time / `Play` / `Pause` / `Stop` /
`Evaluate`, play on awake, tracks owning clips, Activation and Signal tracks,
Control track for nesting, track mute), Godot `AnimationPlayer` (`seek`,
`speed_scale` with negative play, method call tracks, `animation_finished`),
Unreal Sequencer (tracks of sections, event track, subsequence track, play
rate, loop count), GSAP `Timeline` (`seek(position, suppressEvents = true)`,
labels, `call()`, `repeat` / `repeatDelay` / `yoyo`, `timeScale`, nesting,
autoplay).

Status: approved; items 1 to 5 done, next is item 6.

## Goal

A game scripts a timed sequence (a camera pan, a character walking, lines of
dialogue, one-off events) as tracks on one timeline, then plays, pauses,
scrubs, reverses and loops it with one clock. A new "Cutscene" example in the
hub shows it, with keys to scrub and jump.

## Acceptance criteria

Tests use integer milliseconds, `speed` 1 or powers of two, and
`makeSeededRng` from `modules/rng` for seeded cases, so equalities are exact.

- **AC1** `tweenDuration` returns `delayMs + (repeat + 1) × durationMs + repeat
  × repeatDelayMs`, and `Infinity` whenever `repeat` is `Infinity`;
  `tweenSequenceDuration` sums its steps. `seekTween` / `seekTweenSequence`
  match hand-computed values for delay, repeat wait, yoyo and repeat, match 1 ms
  ticks away from leg boundaries, and clamp a negative time to `0`. Check: tests.
- **AC2** Within one pass, a cue fires when the playhead crosses it: forward on
  `(from, to]`, backward on `[to, from)`, once, in time order, with its
  direction. A cue at the playhead also fires when the timeline is *fresh*: just
  made, stopped, sought without `fireCues`, restarted by a loop, or started by
  `playTimeline` with a `from` or after finishing. Resuming with
  `playTimeline(tl)` is not fresh, so a pause on a cue does not refire it.
  Splitting a pass into 1 or 100 ticks fires the same cues in the same order.
  Check: tests, cues at `0`, mid and the end.
- **AC3** `seekTimeline` fires no cue unless `fireCues: true`, which fires the
  crossed cues as playback would and leaves the timeline not fresh. Seeking
  clamps the time to the pass `[0, end]`, keeps `cycle` and `playing`, and
  clears the repeat wait and `justFinished`. Check: tests.
- **AC4** A span clip is active on `[start, end)`. Crossing its start calls
  `enter` then `update(local)`; crossing its end calls `update(durationMs)`
  (`update(0)` backward) then `exit`; a tick that skips a whole clip calls all
  three; a zero-length clip gets all three on a crossing only. Adjacent clips
  exit before the next enters. A silent seek calls `enter` / `exit` only where
  the active state changes and `update` on the active clips, each with
  `seeking: true`; with `fireCues: true` it replays as playback. Check: tests,
  adjacent clips and a whole-timeline clip across a loop restart.
- **AC5** `repeat`, `repeatDelayMs` and `yoyo` behave as in `modules/tween`;
  direction is `sign(speed)`, flipped on odd yoyo passes. A loop restart is
  fresh; a yoyo turnaround is not, so a cue at the end fires once per arrival.
  When the last pass ends, the timeline clamps, stops, drops the leftover time,
  and `timelineDone` and `justFinished` (one tick) are true; `repeat: Infinity`
  is never done. A tick spanning whole passes plays the partial passes at both
  ends and skips the whole ones (no cues, no span calls). Speed `0` moves
  nothing and clears `justFinished`; a negative speed at `0` with no repeat
  finishes on its first tick. A zero-length timeline fires its cues at `0` once,
  then holds (done when `repeat` is finite). Check: tests.
- **AC6** A control call (`pauseTimeline`, `seekTimeline`, `playTimeline`,
  `stopTimeline`) from inside a track callback ends the tick when that callback
  returns; later segments and tracks are not called that tick. Check: tests.
- **AC7** The tween track writes on every call the value of the latest-starting
  clip that has begun (array order breaks ties), sampled at `min(time −
  startMs, durationMs)`; before its first clip it writes that clip's value at
  `0`; after a clip it holds its end value. It matches `seekTweenSequence` on
  200 seeded seeks and tick runs, both directions. `apply` is called once per
  call the timeline makes to the track (a tick can make two or three: an unmute's
  catch-up seek, a loop restart), with the same `out` object for a `Vec2` /
  `Vec3` track.
  Check: tests.
- **AC8** A nested timeline clip lasts `timelineDuration(child)` and plays one
  pass of the child in step with the parent; the child's `speed`, `playing`,
  `repeat` and `yoyo` are ignored. On `enter` the child is silently sought to the
  entry point; its cues fire with the parent's direction and stay silent on a
  silent parent seek. Check: tests, parent backward and parent seek.
- **AC9** These throw, naming the value: an unknown label, a non-finite time, a
  negative or non-finite `dtMs`, a fixed `durationMs` or clip duration that is
  negative or non-finite, a tween clip whose sequence repeats forever without a
  `durationMs`. A muted track gets no calls; once unmuted, its next call is a
  `seek` to the playhead. Check: tests.
- **AC10** The cutscene example plays a 12-second scene by itself and loops; the
  keys in its manifest entry play, pause, scrub, reverse, change the loop mode
  and jump to its three labels; the strip shows each clip and the playhead.
  Check: `game.test.ts` drives the timeline; headless screenshots at the three
  labels, looked at by the main agent; the user plays it in the hub.
- **AC11** The module imports only `modules/tween` and `modules/math` (types),
  both documented in its README; README and JSDoc describe use only. Check:
  `scripts/architecture.test.ts`; review.
- **AC12** Gate green after every item: lint, `typecheck`, `typecheck:examples`,
  `test`, `docs:api` and `docs:usage` regenerated, README samples compiled.

## Design

- **Tween additions** (item 1): `tweenDuration`, `tweenSequenceDuration`,
  `seekTween`, `seekTweenSequence`. A seek is a reset plus one `advance` from
  the start, so it costs one long tick. The tween README's "Parallel tracks"
  line points to `modules/timeline`.
- **Module.** `src/modules/timeline/`: `timeline.ts`, `tracks.ts` (cue, span,
  nested clip), `tween-track.ts`, `index.ts`, `README.md`, tests beside each.
  Plain data and functions, no world in signatures. Listed under "Input and
  timing" in `MODULE_CATEGORIES`.
- **Timeline** `{ tracks, timeMs, speed, playing, repeat, repeatDelayMs, yoyo,
  cycle, holdLeftMs, fresh, justFinished, durationMs?, labels: Map<string,
  number> }` from `makeTimeline(tracks, { durationMs?, repeat?, repeatDelayMs?,
  yoyo?, speed?, paused?, labels? })`; it plays from creation unless `paused`.
  `tracks` and `labels` may change later: the length is computed per call.
  Functions: `tickTimeline(tl, dtMs)`, `playTimeline(tl, from?: number |
  string)`, `pauseTimeline`, `stopTimeline` (pause, time `0`, `cycle` `0`),
  `seekTimeline(tl, to: number | string, { fireCues? })`, `timelineDuration`
  (one pass: `durationMs` when set, else the latest track end),
  `timelineTotalDuration`, `timelineProgress`, `timelineDone`.
- **Track seam.** `TimelineTrack { muted; endMs(): number; play(fromMs, toMs,
  fresh, direction): void; seek(toMs): void }`. A tick is split into continuous segments
  (one per pass, waits between); each unmuted track gets `play` per segment, and
  a jump (silent seek, loop restart) gets `seek`. The timeline remembers which
  tracks it skipped while muted and sends them `seek` first. A control call made
  inside a callback bumps a counter the tick loop checks after each callback. A
  game writes its own track (a camera mode, a dialogue runner) on this seam.
- **Built-in tracks.** `makeCueTrack(cues: { atMs, fire(direction) }[])`; a
  cue that should fire one way only checks `direction`. `makeSpanTrack(clips: {
  startMs, durationMs, enter?(direction, seeking), update?(localMs, direction,
  seeking), exit?(direction, seeking) }[])`. `makeTweenTrack(apply(value),
  clips: { startMs, sequence, durationMs? }[], out?)` copies and sorts the clips
  by start; forward moves inside one clip tick the sequence by the delta, any
  other move seeks it. A sequence belongs to one clip, since the track mutates
  it. `makeTimelineClip(child, startMs)` returns a span clip.
- **Overlap.** The latest-starting tween clip wins; no blending.
- **Decisions.** Whole skipped passes do not replay their cues, as
  `modules/tween` skips whole legs: a tick runner does not clamp `dtMs`, and a
  long stall on a 1-second loop would otherwise fire thousands of cues; the
  alternative is to fire every pass. Per-clip speed and start offset are left
  out: a tween clip's sequence sets its own pace and a span clip gets local time
  to scale. Both go to `docs/decisions.md` at the finish.
- **Deferred** (backlog entry `modules/timeline` V2, added with this plan):
  blending overlapping clips, playing or looping a range between two labels, a
  `TimelineDef` component.
- **Example** `examples/cutscene` ("Proving a subsystem"), files as
  `examples/rhythm` (`package.json`, `tsconfig.json`, `index.html`,
  `vite.config.ts`, `src/main.ts` exporting `start`): canvas 2D, a small scene
  of shapes. Tracks: camera x (tween), hero position (`Vec2` tween) with a
  nested hop timeline, fade overlay (tween), three dialogue lines (span), events
  written to an on-screen log (cue); labels `intro`, `meeting`, `finale`. Keys:
  Space play / pause, ← → seek 1 s, B reverse, L once / loop / yoyo, 1–3
  labels, R restart, M mute the camera track. A strip along the bottom draws
  each track's clips and the playhead, in the plain look of the other
  playgrounds.

## Checklist

- [x] **1. Tween duration and seek.** `tween.ts`, tests, README API, Usage and
  "Not included". Verify AC1, AC12.
  Visible after: nothing: API only. Needs you: nothing.
- [x] **2. Timeline clock, track seam, cue track.** `timeline.ts`, `tracks.ts`
  (cue), `index.ts`, README, `MODULE_CATEGORIES`, regenerated docs. Verify AC2,
  AC3, AC5, AC6, AC9, AC11, AC12.
  Visible after: nothing: API only. Needs you: nothing.
  Decided during the run: the track seam is `play(fromMs, toMs, fresh,
  direction)`, one argument more than the plan's `play(fromMs, toMs, fresh)`: a
  zero-length stretch (a cue at the playhead on a fresh timeline, a zero-length
  timeline) still knows which way it faces, so AC2's "with its direction" holds
  there. Alternative: derive it from `sign(toMs - fromMs)`, which makes every
  zero-length stretch forward. Change: drop the parameter in `tracks.ts` and the
  calls in `timeline.ts`; items 3 to 5 build on the four arguments.
  Decided during the run: a track the tick did not reach because a callback made
  a control call (AC6) is marked in `Timeline.needsSeek`, like a muted track, and
  gets a `seek` to the playhead before its next call, unless that control call
  already seeked every track. Without it a span clip could miss its `enter`.
  Alternative: leave such a track stale. Change: remove `interrupted`'s marking
  loop and `sweptAt` in `timeline.ts`.
  Decided during the run: whole-pass skipping starts only after the tick has
  crossed a pass boundary, so the pass a tick starts in is always played, and a
  tick of exactly one pass fires its cues even when the timeline repeats.
  Alternative: skip from the first pass, as `modules/tween` does for legs.
  Change: drop the `crossed` flag in `tickTimeline`.
  Decided during the run: the finish (`playing = false`, `justFinished`) is
  written after the last stretch's track calls return, so a control call from
  that stretch (seek back to a label) overrides it and the timeline keeps
  playing. Alternative: write it before the calls. Change: move the block in
  `tickTimeline` and `tickInstant`.
  Decided during the run: `timelineDone` is false while `fresh`, so a timeline
  at the end of its last pass is not done until a tick has played the cues at
  its playhead; `playTimeline(tl)` on a done timeline restarts it, on a not-done
  one resumes. `timelineProgress` is the playhead over one pass's length (`0`
  for no length). A cue time that is negative or not finite, a non-finite track
  end with no `durationMs`, and a non-finite `speed` also throw `RangeError`.
  The alternatives are narrower checks; each is a one-line change.
- [x] **3. Span track.** `tracks.ts`, tests, README section. Verify AC4, AC12.
  Visible after: nothing: API only. Needs you: nothing.
  Decided during the run: the span track keeps an active flag per clip and
  settles it at the start of every `play` call to the clip set the playhead
  faces (`[start, end)` forward, `(start, end]` backward), then plays the edge
  crossings; a yoyo turnaround at a clip's edge therefore exits on arrival and
  enters on the way back, and a stale state (a track added mid-run, a call cut
  short by a control call) is repaired by the next `play`. A silent seek always
  uses `[start, end)` as AC4 says. Alternative: crossings only, no state, which
  loses the re-entry after a turnaround. Change: drop the settle loops at the
  top of `play` in `tracks.ts`.
  Decided during the run: `update(localMs)` is called once per `play` or `seek`
  call on each active clip, with the local time at the end of the move (after
  all enters and exits), not once per crossing. Alternative: also update at
  each edge crossed, which only a skipped or ended clip needs (it already gets
  `update(durationMs)` / `update(0)` before `exit`). Change: `play` in
  `tracks.ts`.
  Decided during the run: a `seek` reports the direction of the last `play`
  (`1` before any), since the seam's `seek(toMs)` carries none; a loop restart
  is a seek, so a clip starting at the loop's first frame enters with
  `seeking: true` after the first pass. Alternative: add a direction (or a
  "restart" flag) to `seek`. Change: the seam in `tracks.ts` and its calls in
  `timeline.ts`.
  Decided during the run: a control call that moves the timeline from inside a
  span callback (a seek, which re-enters the track) stops the rest of that track
  call through an epoch counter, so each clip is entered and exited once, in
  step with the new playhead. Alternative: let the call run on, which can enter
  a clip the jump already left. Change: the `epoch` checks in `makeSpanTrack`.
  Decided during the run: a zero-length clip also fires when the playhead is
  fresh on it, not only on a crossing, so a clip at 0 and a clip on a
  zero-length timeline work (the same reading as AC2 and AC5 for cues).
  Alternative: crossing only, as AC4's text reads, which never fires a clip at
  time 0. Change: drop the `fresh && start === fromMs` terms in `play`.
- [x] **4. Tween track and nested timelines.** `tween-track.ts`, the nested
  clip in `tracks.ts`, README sections. Verify AC7, AC8, AC12.
  Visible after: nothing: API only. Needs you: nothing.
  Decided during the run: the nested clip does not seek the child on an `enter`
  made by a silent parent seek, since the span track calls `update(local,
  seeking: true)` right after, which jumps the child straight to its time; the
  entry seek would only make a tween track write a second value. Alternative:
  always seek on enter, as the plan's text reads. Change: the `seeking` guard in
  `enter` of `makeTimelineClip` in `tracks.ts`.
  Decided during the run: a call into a nested clip (`enter`, `update`, `exit`)
  bumps a counter, and a clip update still walking the child's tracks stops when
  a child cue's control call on the parent re-enters the clip (a seek). A pause
  or play from a child cue does not re-enter, so the update runs on, as a cue
  track does at the top level. Alternative: let it run on over stale ranges.
  Change: the `generation` checks in `makeTimelineClip`.
  Decided during the run: a tween track writes on every `play` and `seek` call
  (an unmute's catch-up `seek` included), once per call, and a `Vec2` / `Vec3`
  track allocates a new object per call unless given `out`. Alternative: reuse
  one internal object. Change: `sample` in `tween-track.ts`.
  Decided during the run: `SpanClip.enter` takes a third, required argument,
  `fresh`, beyond the plan's `enter(direction, seeking)`. It tells a yoyo
  turnaround on a clip edge from a silent seek followed by play, which otherwise
  look alike. Alternative: clip-local state only, which would drop the cue after
  a seek back to the edge. Change: `enter` in `makeTimelineClip` and `enterSlot`
  in `tracks.ts`.
- [x] **5. Cutscene example.** `examples/cutscene` with `game.test.ts`; manifest
  entry whose `modules` equal its imports (`scripts/examples.test.ts`), loader,
  hub dependency, `npm install` for the workspace link and lockfile,
  regenerated docs. Verify AC10, AC12.
  Visible after: the Cutscene example in the hub. Needs you: play it in the hub
  (at the end).
  Decided during the run: the strip has seven rows, not five: the hop timeline
  needs a span track of its own (`hop`) and a `lamp` tween track (the lighthouse
  lamp, lit at the finale label) makes the label visible. Alternative: five rows,
  the hop clips inside the dialogue track. Change: `makeCutscene` in `game.ts`.
  Decided during the run: keys 1 to 3 and the arrows are silent seeks, so they
  keep the paused or playing state and the cue on a label fires when playback
  next runs; the plan did not say. Alternative: `playTimeline(tl, label)`, which
  also starts playback. Change: the `intro` / `meeting` / `finale` cases in `act`.
  Decided during the run: L cycles once, loop, yoyo and the scene starts in loop;
  a mode change resets `cycle` to 0 so the playhead never lands on a backward
  yoyo pass. Alternative: keep `cycle`. Change: `applyMode` in `game.ts`.
  Decided during the run: below 640 px of stage width the canvas switches to a
  stacked phone layout (design size 400 x 560, scene at half scale, dialogue and
  log in blocks of their own) and rebuilds on a resize across that width, since
  the desktop text would be about 6 px on a phone. Alternative: one layout
  scaled down. Change: `LAYOUTS` and `layoutFor` in `render.ts`.
  Decided during the run: the opening fade starts at 0.5, not solid black, so
  the `intro` label shows the scene. Alternative: 1. Change: `FADE_CLIPS` in
  `game.ts`.
- [ ] **6. Finish.** Move the two decisions above and the track seam replacing
  the backlog's flat clip list to `docs/decisions.md`; delete the backlog entry
  and its name in the Modules "Order by value" line; delete this plan.
  Visible after: nothing. Needs you: say "finish" (stops the run).
