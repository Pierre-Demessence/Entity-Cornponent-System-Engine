import type { CutsceneState } from './game';

import { seekTimeline, timelineDone } from '@pierre/ecs/modules/timeline';
import { describe, expect, it } from 'vitest';

import { act, DURATION_MS, GROUND_Y, LABELS, makeCutscene, tickCutscene } from './game';

const DT = 20;

/** Plays `ms` of the scene in 20 ms frames. */
function run(state: CutsceneState, ms: number): void {
  for (let elapsed = 0; elapsed < ms; elapsed += DT)
    tickCutscene(state, DT);
}

function logTexts(state: CutsceneState): string[] {
  return state.scene.log.map(entry => entry.text);
}

/** The scene's written state, to compare two ways of reaching one time. */
function snapshot(state: CutsceneState) {
  const { cameraX, fade, hero, hopY, light, line } = state.scene;
  return { cameraX, fade, hero: { ...hero }, hopY, light, line: line && { ...line } };
}

describe('cutscene', () => {
  it('plays by itself and starts faded out', () => {
    const state = makeCutscene();
    expect(state.timeline.playing).toBe(true);
    run(state, 3000);
    expect(state.timeline.timeMs).toBe(3000);
    expect(state.scene.fade).toBeCloseTo(0, 6);
    expect(state.scene.cameraX).toBeGreaterThan(0);
    expect(state.scene.hero.x).toBeGreaterThan(150);
  });

  it('shows each line of dialogue while its clip is active', () => {
    const state = makeCutscene();
    run(state, 1000);
    expect(state.scene.line).toBeNull();
    run(state, 1500);
    expect(state.scene.line?.speaker).toBe('Wanderer');
    expect(state.scene.line?.reveal).toBeGreaterThan(0);
    run(state, 1500);
    expect(state.scene.line).toBeNull();
    run(state, 2500);
    expect(state.scene.line?.text).toBe('Who goes there?');
  });

  it('logs each event once as the playhead crosses it', () => {
    const state = makeCutscene();
    run(state, 9000);
    expect(logTexts(state)).toEqual([
      'Fade in',
      'The stranger appears',
      'The wanderer lands',
      'They walk on together',
      'The lamp is lit',
    ]);
  });

  it('loops back to the start and fires the first cue again', () => {
    const state = makeCutscene();
    run(state, DURATION_MS + 400);
    expect(state.timeline.cycle).toBe(1);
    expect(state.timeline.timeMs).toBe(400);
    expect(logTexts(state).slice(-2)).toEqual(['Curtain', 'Fade in']);
  });

  it('pauses on Space and resumes without refiring the cue under the playhead', () => {
    const state = makeCutscene();
    run(state, 4000);
    const logged = state.scene.log.length;
    act(state, 'play');
    expect(state.timeline.playing).toBe(false);
    run(state, 2000);
    expect(state.timeline.timeMs).toBe(4000);
    act(state, 'play');
    run(state, DT);
    expect(state.scene.log.length).toBe(logged);
    expect(state.timeline.timeMs).toBe(4020);
  });

  it('seeks one second at a time, silently, and clamps at the ends', () => {
    const state = makeCutscene();
    run(state, 500);
    act(state, 'forward');
    expect(state.timeline.timeMs).toBe(1500);
    act(state, 'back');
    act(state, 'back');
    expect(state.timeline.timeMs).toBe(0);
    const logged = logTexts(state);
    act(state, 'forward');
    act(state, 'forward');
    act(state, 'forward');
    act(state, 'forward');
    act(state, 'forward');
    expect(logTexts(state)).toEqual(logged);
  });

  it('lands on the same scene by scrubbing as by playing', () => {
    for (const target of [1200, 4500, 4700, 8000, 9600, 11000]) {
      const played = makeCutscene();
      run(played, target);
      const scrubbed = makeCutscene();
      seekTimeline(scrubbed.timeline, target);
      const a = snapshot(played);
      const b = snapshot(scrubbed);
      expect(b.cameraX).toBeCloseTo(a.cameraX, 6);
      expect(b.fade).toBeCloseTo(a.fade, 6);
      expect(b.hero.x).toBeCloseTo(a.hero.x, 6);
      expect(b.hero.y).toBeCloseTo(a.hero.y, 6);
      expect(b.hopY).toBeCloseTo(a.hopY, 6);
      expect(b.light).toBeCloseTo(a.light, 6);
      expect(b.line?.text).toBe(a.line?.text);
      expect(b.line?.reveal ?? 0).toBeCloseTo(a.line?.reveal ?? 0, 6);
    }
  });

  it('plays backward on B, firing the events in reverse', () => {
    const state = makeCutscene();
    run(state, 9400);
    act(state, 'reverse');
    expect(state.timeline.speed).toBe(-1);
    run(state, 800);
    expect(state.timeline.timeMs).toBe(8600);
    const last = state.scene.log.at(-1)!;
    expect(last.text).toBe('The lamp is lit');
    expect(last.direction).toBe(-1);
    act(state, 'reverse');
    expect(state.timeline.speed).toBe(1);
  });

  it('cycles once, loop and yoyo on L', () => {
    const state = makeCutscene();
    expect(state.mode).toBe('loop');
    act(state, 'loopMode');
    expect(state.mode).toBe('yoyo');
    expect(state.timeline.yoyo).toBe(true);
    expect(state.timeline.repeat).toBe(Infinity);
    act(state, 'loopMode');
    expect(state.mode).toBe('once');
    expect(state.timeline.repeat).toBe(0);
    expect(state.timeline.yoyo).toBe(false);
    act(state, 'loopMode');
    expect(state.mode).toBe('loop');
  });

  it('stops at the end in once mode, and Space plays it again', () => {
    const state = makeCutscene();
    act(state, 'loopMode');
    act(state, 'loopMode');
    run(state, DURATION_MS + 1000);
    expect(timelineDone(state.timeline)).toBe(true);
    expect(state.timeline.timeMs).toBe(DURATION_MS);
    expect(state.scene.fade).toBe(1);
    act(state, 'play');
    run(state, DT);
    expect(state.timeline.timeMs).toBe(DT);
    expect(state.timeline.playing).toBe(true);
  });

  it('turns around at the end in yoyo mode', () => {
    const state = makeCutscene();
    act(state, 'loopMode');
    run(state, DURATION_MS + 1000);
    expect(state.timeline.cycle).toBe(1);
    expect(state.timeline.timeMs).toBe(DURATION_MS - 1000);
    expect(state.scene.cameraX).toBeCloseTo(960, 6);
  });

  it('jumps to each label and keeps the pause', () => {
    const state = makeCutscene();
    act(state, 'play');
    for (const [name, ms] of Object.entries(LABELS) as [keyof typeof LABELS, number][]) {
      act(state, name);
      expect(state.timeline.timeMs).toBe(ms);
      expect(state.timeline.playing).toBe(false);
    }
    act(state, 'finale');
    // The cue exactly on the label fires once playback starts there.
    act(state, 'play');
    run(state, DT);
    expect(state.scene.log.at(-1)?.text).toBe('The lamp is lit');
  });

  it('puts the scene at the meeting label: camera across, hero in the greeting', () => {
    const state = makeCutscene();
    act(state, 'meeting');
    expect(state.scene.cameraX).toBeCloseTo(450, 5);
    expect(state.scene.hero.x).toBeCloseTo(650, 5);
    expect(state.scene.hero.y).toBe(GROUND_Y);
    expect(state.scene.fade).toBeCloseTo(0, 6);
  });

  it('shows the hop only while its nested clip is active', () => {
    const state = makeCutscene();
    act(state, 'meeting');
    run(state, 200);
    expect(state.scene.hopY).toBeCloseTo(0, 6);
    run(state, 250);
    expect(state.scene.hopY).toBeLessThan(0);
    run(state, 400);
    expect(state.scene.hopY).toBeCloseTo(0, 6);
  });

  it('freezes the camera while its track is muted, then catches up', () => {
    const state = makeCutscene();
    run(state, 1000);
    const held = state.scene.cameraX;
    expect(held).toBeGreaterThan(0);
    act(state, 'muteCamera');
    run(state, 2000);
    expect(state.scene.cameraX).toBe(held);
    expect(state.scene.hero.x).toBeGreaterThan(150);
    act(state, 'muteCamera');
    run(state, DT);
    expect(state.scene.cameraX).toBeGreaterThan(held);
  });

  it('restarts from the top with an empty log', () => {
    const state = makeCutscene();
    run(state, 6000);
    act(state, 'play');
    act(state, 'restart');
    expect(state.timeline.timeMs).toBe(0);
    expect(state.timeline.playing).toBe(true);
    expect(state.scene.log).toHaveLength(0);
    run(state, DT);
    expect(logTexts(state)).toEqual(['Fade in']);
  });

  it('restarts forward even after a reverse in once mode', () => {
    const state = makeCutscene();
    act(state, 'reverse');
    act(state, 'loopMode');
    act(state, 'restart');
    expect(state.timeline.speed).toBe(1);
    run(state, 1000);
    expect(state.timeline.timeMs).toBe(1000);
    expect(timelineDone(state.timeline)).toBe(false);
  });
});
