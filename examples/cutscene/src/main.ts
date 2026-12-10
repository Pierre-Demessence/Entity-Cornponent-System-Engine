import type { CutsceneAction } from './game';
import type { Layout, LayoutName } from './render';

import { createEventInput, Key, KeyboardProvider } from '@pierre/ecs/modules/input';
import { AnimationFrameTickSource } from '@pierre/ecs/modules/tick';
import { createViewport } from '@pierre/ecs/modules/viewport';

import { act, makeCutscene, tickCutscene } from './game';
import { layoutFor, LAYOUTS, render } from './render';

const KEYS = {
  back: [Key.ArrowLeft],
  finale: [Key.Digit3],
  forward: [Key.ArrowRight],
  intro: [Key.Digit1],
  loopMode: [Key.KeyL],
  meeting: [Key.Digit2],
  muteCamera: [Key.KeyM],
  play: [Key.Space],
  restart: [Key.KeyR],
  reverse: [Key.KeyB],
} satisfies Record<CutsceneAction, string[]>;

const HINT = 'Space play / pause  ·  ← → seek 1 s  ·  B reverse  ·  L once / loop / yoyo  ·  1 2 3 labels  ·  R restart  ·  M mute camera';

export function start(container: HTMLElement): () => void {
  container.innerHTML = '';
  const state = makeCutscene();

  const stage = document.createElement('div');
  stage.style.position = 'relative';
  stage.style.width = '100%';
  stage.style.background = '#0b0e14';
  const hint = document.createElement('div');
  hint.style.cssText = 'text-align:center;padding:8px;font:13px system-ui;color:#9aa';
  hint.textContent = HINT;
  container.append(stage, hint);

  let layoutName: LayoutName = layoutFor(container.clientWidth || window.innerWidth);
  let layout: Layout = LAYOUTS[layoutName];
  let vp = mountViewport(stage, layout);

  // A phone gets its own stacked layout, so crossing the width where one gives way to the other rebuilds the canvas.
  const onResize = (): void => {
    const next = layoutFor(container.clientWidth || window.innerWidth);
    if (next === layoutName)
      return;
    layoutName = next;
    layout = LAYOUTS[next];
    vp.dispose();
    vp = mountViewport(stage, layout);
  };
  window.addEventListener('resize', onResize);

  const keyboard = new KeyboardProvider({
    preventDefaultCodes: Object.values(KEYS).flat(),
  });
  const input = createEventInput<CutsceneAction>(KEYS, [keyboard]);
  const unsubscribeKeys = input.subscribe(({ action, kind }) => {
    if (kind === 'down')
      act(state, action);
  });

  const frames = new AnimationFrameTickSource();
  const unsubscribeFrames = frames.subscribe((info) => {
    tickCutscene(state, info.deltaMs ?? 0);
    const ctx = vp.canvas.getContext('2d')!;
    ctx.setTransform(vp.resolution, 0, 0, vp.resolution, 0, 0);
    render(ctx, state, layout);
  });
  frames.start();

  return (): void => {
    window.removeEventListener('resize', onResize);
    unsubscribeFrames();
    frames.stop();
    unsubscribeKeys();
    input.dispose();
    vp.dispose();
    container.innerHTML = '';
  };
}

function mountViewport(stage: HTMLElement, layout: Layout): ReturnType<typeof createViewport> {
  stage.style.maxWidth = `${layout.width}px`;
  stage.style.aspectRatio = `${layout.width} / ${layout.height}`;
  return createViewport({ height: layout.height, mode: 'fit', parent: stage, width: layout.width });
}
