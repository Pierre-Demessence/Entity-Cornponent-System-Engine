import type { EntityId } from '@pierre/ecs';
import type { PixiRenderer as PixiRendererType } from '@pierre/ecs/modules/render-pixi';

import { Canvas2DRenderer } from '@pierre/ecs/modules/render-canvas2d';
import { PixiRenderer, pixiTextureSource } from '@pierre/ecs/modules/render-pixi';
import { TextureAtlasRegistry } from '@pierre/ecs/modules/texture-atlas';
import { PositionDef, RotationDef } from '@pierre/ecs/modules/transform';
import { createViewport } from '@pierre/ecs/modules/viewport';
import { Application, BitmapText, BlurFilter, Container, Graphics, NineSliceSprite, Sprite, Texture } from 'pixi.js';

import sheetUrl from '../../assets/kenney_tiny-dungeon/Tilemap/tilemap_packed.png?url';
import {
  add,
  ATLAS,
  buildPixiOnly,
  buildShared,
  FilterTag,
  HEIGHT,
  HERO,
  HighlightTag,
  LabelTag,
  MaskTag,
  PanelTag,
  PlaygroundWorld,
  TILE,
  TILE_COUNT,
  WIDTH,
} from './scene';

type Kind = 'canvas' | 'pixi';

const BACKGROUND = '#1b1d23';
const SPRITE_COUNT = 10_000;
const SAMPLES = 60;
const COMPARE_MS = 2000;
const READOUT_MS = 250;
/** Frames dropped from the timings after a renderer or scene change: the first Pixi frame builds 10,000 objects. */
const WARMUP_FRAMES = 5;
const NAMES: Record<Kind, string> = { canvas: 'Canvas 2D', pixi: 'Pixi' };

/** Rolling window of per-frame costs for one renderer in the 10,000-sprite mode. */
class Rolling {
  private readonly frames: number[] = [];
  private readonly work: number[] = [];

  clear(): void {
    this.frames.length = 0;
    this.work.length = 0;
  }

  push(workMs: number, frameMs: number): void {
    this.work.push(workMs);
    this.frames.push(frameMs);
    if (this.work.length > SAMPLES) {
      this.work.shift();
      this.frames.shift();
    }
  }

  text(): string {
    if (this.work.length === 0)
      return '–';
    const mean = (xs: number[]): number => xs.reduce((a, b) => a + b, 0) / xs.length;
    return `${mean(this.work).toFixed(1)} ms script · ${(1000 / mean(this.frames)).toFixed(0)} fps`;
  }
}

function loadImage(url: string, signal: AbortSignal): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const image = new Image();
    image.onload = () => resolve(image);
    image.onerror = () => reject(new Error(`could not load ${url}`));
    signal.addEventListener('abort', () => reject(new Error('aborted')), { once: true });
    image.src = url;
  });
}

/** A 32 px panel: a 10 px border that keeps its size and a middle that stretches. */
function panelTexture(): Texture {
  const canvas = document.createElement('canvas');
  canvas.width = 32;
  canvas.height = 32;
  const g = canvas.getContext('2d')!;
  g.fillStyle = '#232b40';
  g.fillRect(0, 0, 32, 32);
  g.strokeStyle = '#7aa2ff';
  g.lineWidth = 3;
  g.strokeRect(1.5, 1.5, 29, 29);
  g.fillStyle = '#ffd479';
  for (const [x, y] of [[0, 0], [24, 0], [0, 24], [24, 24]] as const)
    g.fillRect(x, y, 8, 8);
  const texture = Texture.from(canvas);
  texture.source.scaleMode = 'nearest';
  return texture;
}

function button(label: string): HTMLButtonElement {
  const el = document.createElement('button');
  el.textContent = label;
  el.style.cssText = 'font:13px system-ui;padding:4px 12px;border:1px solid #3a4152;border-radius:4px;'
    + 'background:#232733;color:#dde;cursor:pointer';
  return el;
}

function checkbox(label: string): { box: HTMLInputElement; row: HTMLLabelElement } {
  const row = document.createElement('label');
  const box = document.createElement('input');
  box.type = 'checkbox';
  row.style.cssText = 'font:13px system-ui;color:#dde;display:flex;gap:4px;align-items:center;cursor:pointer';
  row.append(box, label);
  return { box, row };
}

export function start(container: HTMLElement): () => void {
  container.replaceChildren();
  const abort = new AbortController();
  let disposed = false;
  let raf = 0;

  // ── DOM ──────────────────────────────────────────────────────────────────
  const bar = document.createElement('div');
  bar.style.cssText = 'display:flex;gap:12px;align-items:center;padding:8px 0;flex-wrap:wrap';
  const canvasButton = button(NAMES.canvas);
  const pixiButton = button(NAMES.pixi);
  const sprites = checkbox(`${SPRITE_COUNT.toLocaleString('en-US')} sprites`);
  const pause = checkbox('Pause');
  const compareButton = button('Compare');
  const readout = document.createElement('span');
  readout.style.cssText = 'font:13px system-ui;color:#9fb;margin-left:auto';
  bar.append(canvasButton, pixiButton, sprites.row, pause.row, compareButton, readout);

  const stage = document.createElement('div');
  stage.style.cssText = `position:relative;width:100%;max-width:${WIDTH}px;aspect-ratio:${WIDTH}/${HEIGHT};background:${BACKGROUND}`;
  const status = document.createElement('div');
  status.style.cssText = 'font:12px system-ui;color:#8b93a6;padding:6px 0;min-height:16px';
  status.textContent = 'Loading…';
  container.append(bar, stage, status);

  // Two stacked 'fit' viewports share the stage, one per renderer: a canvas holds one context type.
  const vp2d = createViewport({ height: HEIGHT, mode: 'fit', parent: stage, width: WIDTH });
  const canvas2d = vp2d.canvas;
  canvas2d.style.display = 'block';
  const vpPixi = createViewport({ height: HEIGHT, mode: 'fit', parent: stage, width: WIDTH });
  vpPixi.canvas.style.display = 'none';

  const ctx = canvas2d.getContext('2d')!;
  ctx.imageSmoothingEnabled = false;
  // A resize rewrites the backing store, which clears it and resets the context state.
  vp2d.onResize(() => {
    ctx.imageSmoothingEnabled = false;
  });

  // ── State ────────────────────────────────────────────────────────────────
  const atlases = new TextureAtlasRegistry();
  const canvasRenderer = new Canvas2DRenderer();
  const stats: Record<Kind, Rolling> = { canvas: new Rolling(), pixi: new Rolling() };

  let kind: Kind = 'canvas';
  let showSprites = false;
  let paused = false;
  let world = new PlaygroundWorld();
  let spinner: EntityId | undefined;
  let pixiOnly: EntityId[] = [];
  let hovered: EntityId | null = null;
  let clock = 0;
  let lastNow = 0;
  let nextReadout = 0;
  let warmup = 0;
  let compare: { phase: Kind; prev: { kind: Kind; sprites: boolean }; until: number } | null = null;

  // The 10,000-sprite mode: ids with their velocities.
  let ids: EntityId[] = [];
  let vx = new Float32Array(0);
  let vy = new Float32Array(0);

  // Pixi is created asynchronously; until `pixi` is set the Pixi button stays off.
  let app: Application | undefined;
  let unsubscribePixiResize: (() => void) | undefined;
  let pixi: PixiRendererType | undefined;
  let objectOf: (id: EntityId) => Container | undefined = () => undefined;
  let panelTex: Texture | undefined;
  canvasButton.disabled = true;
  pixiButton.disabled = true;
  compareButton.disabled = true;

  const hoverText = (): string => `Hover: ${hovered === null ? 'none' : (world.names.get(hovered) ?? 'entity')}`;

  // ── Scenes ───────────────────────────────────────────────────────────────
  function drop(list: EntityId[]): void {
    for (const id of list) {
      world.labels.delete(id);
      world.names.delete(id);
      world.destroyEntity(id);
    }
  }

  function showShared(): void {
    // A new world, so both renderers start clean: ids restart and PixiRenderer disposes on the change.
    world = new PlaygroundWorld();
    spinner = buildShared(world);
    pixiOnly = [];
    ids = [];
    hovered = null;
    if (kind === 'pixi')
      pixiOnly = buildPixiOnly(world, hoverText);
  }

  function showSpriteField(): void {
    world = new PlaygroundWorld();
    spinner = undefined;
    pixiOnly = [];
    hovered = null;
    ids = [];
    vx = new Float32Array(SPRITE_COUNT);
    vy = new Float32Array(SPRITE_COUNT);
    for (let i = 0; i < SPRITE_COUNT; i++) {
      const frame = 84 + (i % (TILE_COUNT - 84));
      ids.push(add(world, {
        shape: { atlas: ATLAS, frame: String(frame), kind: 'sprite' },
        x: Math.random() * WIDTH,
        y: Math.random() * HEIGHT,
      }));
      vx[i] = (Math.random() - 0.5) * 120;
      vy[i] = (Math.random() - 0.5) * 120;
    }
  }

  function setSprites(on: boolean): void {
    showSprites = on;
    warmup = WARMUP_FRAMES;
    sprites.box.checked = on;
    if (on)
      showSpriteField();
    else
      showShared();
    updateUi();
  }

  function setKind(next: Kind): void {
    if (next === 'pixi' && pixi === undefined)
      return;
    kind = next;
    hovered = null;
    warmup = WARMUP_FRAMES;
    // A canvas holds one context type, so the two stack and one is shown.
    canvas2d.style.display = kind === 'canvas' ? 'block' : 'none';
    vpPixi.canvas.style.display = kind === 'pixi' ? 'block' : 'none';
    if (!showSprites) {
      if (kind === 'pixi' && pixiOnly.length === 0) {
        pixiOnly = buildPixiOnly(world, hoverText);
      }
      else if (kind === 'canvas' && pixiOnly.length > 0) {
        drop(pixiOnly);
        pixiOnly = [];
      }
    }
    updateUi();
  }

  function updateUi(): void {
    const ready = pixi !== undefined;
    canvasButton.disabled = false;
    pixiButton.disabled = !ready;
    compareButton.disabled = !ready || compare !== null;
    canvasButton.style.borderColor = kind === 'canvas' ? '#7aa2ff' : '#3a4152';
    pixiButton.style.borderColor = kind === 'pixi' ? '#7aa2ff' : '#3a4152';
    canvasButton.setAttribute('aria-pressed', String(kind === 'canvas'));
    pixiButton.setAttribute('aria-pressed', String(kind === 'pixi'));
    if (ready)
      status.textContent = kind === 'pixi' || showSprites ? '' : 'Tint, filter, mask, nine-slice and bitmap text need Pixi.';
  }

  // ── Frame ────────────────────────────────────────────────────────────────
  function step(dt: number): void {
    if (showSprites) {
      const positions = world.getStore(PositionDef);
      for (let i = 0; i < ids.length; i++) {
        const p = positions.get(ids[i]!)!;
        let x = p.x + vx[i]! * dt;
        let y = p.y + vy[i]! * dt;
        if (x < 0 || x > WIDTH) {
          vx[i] = -vx[i]!;
          x = Math.min(Math.max(x, 0), WIDTH);
        }
        if (y < 0 || y > HEIGHT) {
          vy[i] = -vy[i]!;
          y = Math.min(Math.max(y, 0), HEIGHT);
        }
        p.x = x;
        p.y = y;
      }
    }
    else if (spinner !== undefined) {
      world.getStore(RotationDef).set(spinner, { angle: clock * 1.2 });
    }
  }

  function draw(): void {
    if (kind === 'pixi' && pixi && app) {
      pixi.render({ world });
      app.render();
    }
    else {
      ctx.setTransform(vp2d.resolution, 0, 0, vp2d.resolution, 0, 0);
      ctx.fillStyle = BACKGROUND;
      ctx.fillRect(0, 0, WIDTH, HEIGHT);
      canvasRenderer.render({ atlases, ctx2d: ctx, world });
    }
  }

  function advanceCompare(now: number): void {
    if (compare === null || now < compare.until)
      return;
    if (compare.phase === 'canvas') {
      compare = { ...compare, phase: 'pixi', until: now + COMPARE_MS };
      stats.pixi.clear();
      setKind('pixi');
    }
    else {
      const { prev } = compare;
      compare = null;
      setKind(prev.kind);
      setSprites(prev.sprites);
    }
  }

  function frame(now: number): void {
    raf = requestAnimationFrame(frame);
    const frameMs = lastNow === 0 ? 16.7 : now - lastNow;
    lastNow = now;
    if (!paused)
      clock += Math.min(frameMs, 50) / 1000;
    advanceCompare(now);
    const t0 = performance.now();
    step(paused ? 0 : Math.min(frameMs, 50) / 1000);
    draw();
    if (warmup > 0)
      warmup--;
    else if (showSprites)
      stats[kind].push(performance.now() - t0, frameMs);
    if (now >= nextReadout) {
      nextReadout = now + READOUT_MS;
      readout.textContent = `${NAMES.canvas} ${stats.canvas.text()} · ${NAMES.pixi} ${stats.pixi.text()}`;
    }
  }

  // ── Controls ─────────────────────────────────────────────────────────────
  canvasButton.addEventListener('click', () => setKind('canvas'));
  pixiButton.addEventListener('click', () => setKind('pixi'));
  sprites.box.addEventListener('change', () => setSprites(sprites.box.checked));
  pause.box.addEventListener('change', () => {
    paused = pause.box.checked;
  });
  compareButton.addEventListener('click', () => {
    if (compare !== null)
      return;
    compare = { phase: 'canvas', prev: { kind, sprites: showSprites }, until: performance.now() + COMPARE_MS };
    stats.canvas.clear();
    if (!showSprites)
      setSprites(true);
    setKind('canvas');
  });

  function onPointerMove(ev: PointerEvent): void {
    if (kind !== 'pixi' || !pixi || !app)
      return;
    // entityAt takes game units, which the viewport projects whatever the window or pixel ratio.
    const { x, y } = vpPixi.projectPointer(ev);
    hovered = pixi.entityAt(x, y);
  }
  const onPointerLeave = (): void => {
    hovered = null;
  };

  // ── Startup ──────────────────────────────────────────────────────────────
  void (async () => {
    try {
      const sheet = await loadImage(sheetUrl, abort.signal);
      const frames: Record<string, { h: number; w: number; x: number; y: number }> = {};
      for (let i = 0; i < TILE_COUNT; i++)
        frames[String(i)] = { h: TILE, w: TILE, x: (i % 12) * TILE, y: Math.floor(i / 12) * TILE };
      atlases.add(ATLAS, sheet, frames);

      showShared();
      updateUi();
      raf = requestAnimationFrame(frame);

      const application = new Application();
      // autoDensity is off so Pixi writes only the backing store; the viewport owns the CSS size.
      await application.init({
        antialias: true,
        autoDensity: false,
        autoStart: false,
        background: BACKGROUND,
        canvas: vpPixi.canvas,
        height: vpPixi.height,
        preference: 'webgl',
        resolution: vpPixi.resolution,
        width: vpPixi.width,
      });
      if (disposed) {
        application.destroy(true, { children: true });
        return;
      }
      app = application;
      unsubscribePixiResize = vpPixi.onResize(() => {
        application.renderer.resize(vpPixi.width, vpPixi.height, vpPixi.resolution);
      });
      // The pixel ratio may have changed while Pixi was starting.
      application.renderer.resize(vpPixi.width, vpPixi.height, vpPixi.resolution);

      const textures = pixiTextureSource(atlases, { scaleMode: 'nearest' });
      const renderer = new PixiRenderer({
        hitTester: app.renderer.events.rootBoundary,
        interactive: true,
        stage: app.stage,
        textures,
      });

      // The effects below hold GPU objects, so they are passes, not components.
      panelTex = panelTexture();
      const panelSource = panelTex;
      const frameTexture = (): Texture => textures.getTexture(ATLAS, String(HERO)) ?? Texture.WHITE;
      const panel = renderer.addPass({
        select: w => w.query(PositionDef).withTag(w.getTag(PanelTag)),
        create: () => new NineSliceSprite({
          bottomHeight: 10,
          height: 110,
          leftWidth: 10,
          rightWidth: 10,
          texture: panelSource,
          topHeight: 10,
          width: 380,
        }),
        remove: (object) => {
          object.destroy();
        },
      });
      const labels = renderer.addPass({
        create: () => new BitmapText({ style: { fill: 0xFFFFFF, fontFamily: 'Arial', fontSize: 24 }, text: '' }),
        select: w => w.query(PositionDef).withTag(w.getTag(LabelTag)),
        remove: (object) => {
          object.destroy();
        },
        sync: (object, [id], w) => {
          const text = (w as PlaygroundWorld).labels.get(id)?.() ?? '';
          if (object.text !== text)
            object.text = text;
        },
      });
      const filtered = renderer.addPass({
        select: w => w.query(PositionDef).withTag(w.getTag(FilterTag)),
        create: () => {
          const sprite = new Sprite(frameTexture());
          sprite.filters = [new BlurFilter({ strength: 2 })];
          return sprite;
        },
        remove: (object) => {
          for (const filter of object.filters)
            filter.destroy();
          object.destroy();
        },
      });
      const masked = renderer.addPass({
        select: w => w.query(PositionDef).withTag(w.getTag(MaskTag)),
        // A Container holds the sprite and its mask: PixiJS 8 deprecates children on a Sprite.
        create: () => {
          const fog = new Container();
          const content = new Sprite(frameTexture());
          content.setSize(96, 96);
          const hole = new Graphics().circle(48, 48, 42).fill(0xFFFFFF);
          fog.addChild(content, hole);
          fog.mask = hole;
          return fog;
        },
        remove: (object) => {
          object.destroy({ children: true });
        },
      });
      // Draws a frame round the hovered object. It ignores the pointer, or it would be the thing hovered.
      let outlined = '';
      renderer.addPass({
        select: w => w.query(PositionDef).withTag(w.getTag(HighlightTag)),
        create: () => {
          const g = new Graphics();
          g.eventMode = 'none';
          return g;
        },
        remove: (object) => {
          object.destroy();
        },
        sync: (g) => {
          const target = hovered === null ? undefined : objectOf(hovered);
          const b = target?.getBounds();
          const key = b ? `${b.x},${b.y},${b.width},${b.height}` : '';
          if (key === outlined)
            return;
          outlined = key;
          g.clear();
          if (b)
            g.rect(b.x - 2, b.y - 2, b.width + 4, b.height + 4).stroke({ color: 0xFFDD00, width: 2 });
        },
      });
      objectOf = id => renderer.get(id) ?? panel.get(id) ?? labels.get(id) ?? filtered.get(id) ?? masked.get(id);

      app.canvas.addEventListener('pointermove', onPointerMove);
      app.canvas.addEventListener('pointerleave', onPointerLeave);
      pixi = renderer;
      updateUi();
    }
    catch (error) {
      if (!disposed) {
        status.textContent = `Could not start: ${error instanceof Error ? error.message : String(error)}`;
        console.error(error);
      }
    }
  })();

  return () => {
    disposed = true;
    abort.abort();
    cancelAnimationFrame(raf);
    pixi?.dispose();
    app?.canvas.removeEventListener('pointermove', onPointerMove);
    app?.canvas.removeEventListener('pointerleave', onPointerLeave);
    unsubscribePixiResize?.();
    app?.destroy({ removeView: true }, { children: true });
    vpPixi.dispose();
    vp2d.dispose();
    panelTex?.destroy(true);
    container.replaceChildren();
  };
}
