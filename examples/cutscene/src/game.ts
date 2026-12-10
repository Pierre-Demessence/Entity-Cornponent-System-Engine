/**
 * The scene as data: one timeline of seven tracks, the state the tracks write,
 * and the controls that move the playhead. No DOM here; `render.ts` draws it
 * and `main.ts` feeds it keys and frames.
 */

import type { Vec2 } from '@pierre/ecs/modules/math';
import type { Timeline, TimelineDirection, TimelineTrack } from '@pierre/ecs/modules/timeline';

import { easeInOutQuad, easeInQuad, easeOutQuad, linear } from '@pierre/ecs/modules/easing';
import {
  makeCueTrack,
  makeSpanTrack,
  makeTimeline,
  makeTimelineClip,
  makeTweenTrack,
  pauseTimeline,
  playTimeline,
  seekTimeline,
  stopTimeline,
  tickTimeline,
  timelineDone,
} from '@pierre/ecs/modules/timeline';
import { makeTween, makeTweenSequence } from '@pierre/ecs/modules/tween';

export const DURATION_MS = 12000;
/** Where the ground is, in scene units. */
export const GROUND_Y = 250;
/** Height of the scene, in scene units. */
export const SCENE_H = 300;
/** Where the lighthouse stands, in scene units. */
export const LIGHTHOUSE_X = 1300;
/** Where the stranger stands, in scene units. */
export const STRANGER_X = 820;

export const LABELS = { finale: 9000, intro: 0, meeting: 4000 } as const;
export type LabelName = keyof typeof LABELS;

export type LoopMode = 'loop' | 'once' | 'yoyo';
const LOOP_MODES: readonly LoopMode[] = ['once', 'loop', 'yoyo'];

export type CutsceneAction
  = | 'back' | 'finale' | 'forward' | 'intro' | 'loopMode' | 'meeting' | 'muteCamera' | 'play' | 'restart' | 'reverse';

export interface DialogueLine {
  /** How much of the text shows, 0 to 1. */
  reveal: number;
  speaker: string;
  text: string;
}

export interface LogEntry {
  atMs: number;
  /** The way the playhead moved when the event fired. */
  direction: TimelineDirection;
  text: string;
}

/** What the tracks write and the renderer reads. */
export interface Scene {
  cameraX: number;
  /** Black overlay, 0 clear to 1 solid. */
  fade: number;
  hero: Vec2;
  /** Hero's lift above the ground while hopping, 0 or less. */
  hopY: number;
  /** Lighthouse lamp, 0 dark to 1 lit. */
  light: number;
  line: DialogueLine | null;
  log: LogEntry[];
}

export interface RowClip {
  endMs: number;
  startMs: number;
}

/** One track as the strip draws it: a name, a color and where its clips sit. */
export interface TrackRow {
  name: string;
  clips: RowClip[];
  color: string;
  track: TimelineTrack;
}

export interface CutsceneState {
  mode: LoopMode;
  rows: TrackRow[];
  scene: Scene;
  timeline: Timeline;
}

const LOG_LIMIT = 5;
const HOP_MS = 500;
const HOP_HEIGHT = 44;
const HOP_STARTS = [4300, 10200] as const;

const CAMERA_CLIPS = [
  { durationMs: 4000, from: 0, startMs: 0, to: 450 },
  { durationMs: 4000, from: 450, startMs: 7000, to: 960 },
] as const;

const HERO_CLIPS = [
  { durationMs: 4000, from: 150, startMs: 0, to: 650 },
  { durationMs: 4000, from: 650, startMs: 7000, to: 1260 },
] as const;

const FADE_CLIPS = [
  { durationMs: 1500, from: 0.5, startMs: 0, to: 0 },
  { durationMs: 1500, from: 0, startMs: 10500, to: 1 },
] as const;

const LIGHT_CLIP = { durationMs: 1000, from: 0, startMs: 8000, to: 1 } as const;

const LINES = [
  { durationMs: 2400, speaker: 'Wanderer', startMs: 1600, text: 'A long road to the lighthouse.' },
  { durationMs: 2200, speaker: 'Stranger', startMs: 4800, text: 'Who goes there?' },
  { durationMs: 2400, speaker: 'Stranger', startMs: 9400, text: 'Come in. The light is waiting.' },
] as const;

const EVENTS = [
  { atMs: 0, forwardOnly: false, text: 'Fade in' },
  { atMs: 4000, forwardOnly: false, text: 'The stranger appears' },
  { atMs: 7000, forwardOnly: false, text: 'They walk on together' },
  { atMs: 9000, forwardOnly: false, text: 'The lamp is lit' },
  { atMs: 11500, forwardOnly: true, text: 'Curtain' },
] as const;

function pushLog(scene: Scene, atMs: number, text: string, direction: TimelineDirection): void {
  scene.log.push({ atMs, direction, text });
  if (scene.log.length > LOG_LIMIT)
    scene.log.shift();
}

function numberTrack(write: (value: number) => void, clips: readonly { durationMs: number; from: number; startMs: number; to: number }[], easing = easeInOutQuad): TimelineTrack {
  return makeTweenTrack(write, clips.map(clip => ({
    sequence: makeTweenSequence(makeTween(clip.durationMs, clip.from, clip.to, easing)),
    startMs: clip.startMs,
  })));
}

function rowClips(clips: readonly { durationMs: number; startMs: number }[]): RowClip[] {
  return clips.map(clip => ({ endMs: clip.startMs + clip.durationMs, startMs: clip.startMs }));
}

/** A short timeline of its own: a hop with a landing cue. It plays as a clip of the scene. */
function makeHop(scene: Scene, startMs: number): Timeline {
  const rise = makeTween(HOP_MS / 2, 0, -HOP_HEIGHT, easeOutQuad);
  const fall = makeTween(HOP_MS / 2, -HOP_HEIGHT, 0, easeInQuad);
  const height = makeTweenTrack(
    (value: number) => { scene.hopY = value; },
    [{ sequence: makeTweenSequence(rise, fall), startMs: 0 }],
  );
  const landing = makeCueTrack([
    { atMs: HOP_MS, fire: direction => pushLog(scene, startMs + HOP_MS, 'The wanderer lands', direction) },
  ]);
  return makeTimeline([height, landing], { durationMs: HOP_MS, paused: true });
}

export function makeScene(): Scene {
  return { cameraX: 0, fade: 1, hero: { x: 150, y: GROUND_Y }, hopY: 0, light: 0, line: null, log: [] };
}

export function makeCutscene(): CutsceneState {
  const scene = makeScene();

  const camera = numberTrack(x => (scene.cameraX = x), CAMERA_CLIPS);
  const hero = makeTweenTrack(
    (position: Vec2) => { scene.hero = position; },
    HERO_CLIPS.map(clip => ({
      startMs: clip.startMs,
      sequence: makeTweenSequence(makeTween(
        clip.durationMs,
        { x: clip.from, y: GROUND_Y },
        { x: clip.to, y: GROUND_Y },
        easeInOutQuad,
      )),
    })),
    { x: 0, y: 0 },
  );
  const hops = makeSpanTrack(HOP_STARTS.map(startMs => makeTimelineClip(makeHop(scene, startMs), startMs)));
  const light = numberTrack(value => (scene.light = value), [LIGHT_CLIP], easeOutQuad);
  const fade = numberTrack(value => (scene.fade = value), FADE_CLIPS, linear);
  const dialogue = makeSpanTrack(LINES.map(line => ({
    durationMs: line.durationMs,
    startMs: line.startMs,
    enter: () => { scene.line = { reveal: 0, speaker: line.speaker, text: line.text }; },
    exit: () => { scene.line = null; },
    update: (localMs) => {
      // The text types out over the first 60% of the clip and then holds.
      if (scene.line)
        scene.line.reveal = Math.min(1, localMs / (line.durationMs * 0.6));
    },
  })));
  const events = makeCueTrack(EVENTS.map(event => ({
    atMs: event.atMs,
    fire: (direction: TimelineDirection) => {
      if (!event.forwardOnly || direction > 0)
        pushLog(scene, event.atMs, event.text, direction);
    },
  })));

  const rows: TrackRow[] = [
    { name: 'camera', clips: rowClips(CAMERA_CLIPS), color: '#5b8def', track: camera },
    { name: 'hero', clips: rowClips(HERO_CLIPS), color: '#4cc38a', track: hero },
    { name: 'hop', clips: HOP_STARTS.map(startMs => ({ endMs: startMs + HOP_MS, startMs })), color: '#38bdb0', track: hops },
    { name: 'lamp', clips: rowClips([LIGHT_CLIP]), color: '#f0c24b', track: light },
    { name: 'fade', clips: rowClips(FADE_CLIPS), color: '#9a8fb3', track: fade },
    { name: 'dialogue', clips: rowClips(LINES), color: '#e8896b', track: dialogue },
    { name: 'events', clips: EVENTS.map(event => ({ endMs: event.atMs, startMs: event.atMs })), color: '#e5e7eb', track: events },
  ];

  const timeline = makeTimeline(rows.map(row => row.track), {
    durationMs: DURATION_MS,
    labels: LABELS,
    repeat: Infinity,
  });
  return { mode: 'loop', rows, scene, timeline };
}

/** The track the M key mutes. */
export function cameraRow(state: CutsceneState): TrackRow {
  return state.rows[0]!;
}

export function tickCutscene(state: CutsceneState, dtMs: number): void {
  tickTimeline(state.timeline, dtMs);
}

function applyMode(state: CutsceneState, mode: LoopMode): void {
  const { timeline } = state;
  state.mode = mode;
  timeline.repeat = mode === 'once' ? 0 : Infinity;
  timeline.yoyo = mode === 'yoyo';
  // Pass 0 plays forward, so a mode change never leaves the playhead on a backward yoyo pass.
  timeline.cycle = 0;
}

/** Applies one key's action to the cutscene. */
export function act(state: CutsceneState, action: CutsceneAction): void {
  const { timeline } = state;
  switch (action) {
    case 'play':
      if (timelineDone(timeline) || !timeline.playing)
        playTimeline(timeline);
      else
        pauseTimeline(timeline);
      break;
    case 'back':
      seekTimeline(timeline, timeline.timeMs - 1000);
      break;
    case 'forward':
      seekTimeline(timeline, timeline.timeMs + 1000);
      break;
    case 'reverse':
      timeline.speed = -timeline.speed;
      break;
    case 'loopMode':
      applyMode(state, LOOP_MODES[(LOOP_MODES.indexOf(state.mode) + 1) % LOOP_MODES.length]!);
      break;
    case 'intro':
    case 'meeting':
    case 'finale':
      seekTimeline(timeline, action);
      break;
    case 'restart':
      state.scene.log.length = 0;
      // A restart plays from the top, so it never keeps a reverse speed.
      timeline.speed = 1;
      stopTimeline(timeline);
      playTimeline(timeline);
      break;
    case 'muteCamera':
      cameraRow(state).track.muted = !cameraRow(state).track.muted;
      break;
  }
}
