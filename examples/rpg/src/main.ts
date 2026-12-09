import type { SchedulableSystem, TagDef } from '@pierre/ecs';
import type { InputState } from '@pierre/ecs/modules/input';
import type { Canvas2DRenderContext } from '@pierre/ecs/modules/render-canvas2d';

import { EcsWorld, Scheduler, TickRunner } from '@pierre/ecs';
import {
  makeSpriteAnimator,
  makeSpriteClipAnimationSystem,
  playClip,
  SpriteAnimatorDef,
  SpriteClipRegistry,
} from '@pierre/ecs/modules/animation';
import { AssetLoader, imageAsset, textAsset } from '@pierre/ecs/modules/asset-loader';
import { CameraDef, cameraToView, makeCamera, makeFollowCameraSystem } from '@pierre/ecs/modules/camera';
import { createInput, Key, KeyboardProvider } from '@pierre/ecs/modules/input';
import { vec2ScaleToLength } from '@pierre/ecs/modules/math';
import {
  Canvas2DRenderer,
  RenderableDef,
  RenderOrderDef,
} from '@pierre/ecs/modules/render-canvas2d';
import { AnimationFrameTickSource } from '@pierre/ecs/modules/tick';
import { PositionDef, RotationDef, ScaleDef } from '@pierre/ecs/modules/transform';
import { createViewport } from '@pierre/ecs/modules/viewport';

import tmxUrl from '../../assets/kenney_tiny-dungeon/Tiled/sampleMap.tmx?url';
// `.tsx` is a code extension to Vite, so the tileset text is imported via
// `?raw` (inlined file contents); a `?url` import would be transpiled as JSX.
import tsxText from '../../assets/kenney_tiny-dungeon/Tiled/sampleSheet.tsx?raw';
import mapSheetUrl from '../../assets/kenney_tiny-dungeon/Tilemap/tilemap.png?url';
// `?url` makes Vite fingerprint + emit these assets and hand back their served
// URLs; the text/images are then fetched at runtime through AssetLoader.
import packedUrl from '../../assets/kenney_tiny-dungeon/Tilemap/tilemap_packed.png?url';
import panelUrl from '../../assets/kenney_ui-pack/PNG/Grey/Default/button_rectangle_depth_border.png?url';
import tinyCharsUrl from '../../assets/tiny-16-basic/characters.png?url';
import { addCharAtlas, addTinyCharAtlas, findNpcPlacements, NPC_DIALOGUES, TINY_CHAR_ATLAS, TINY_DIRECTION_FRAMES } from './characters';
import { DialogueBox } from './dialogue';
import { buildCollision, loadMap, spawnTiles } from './map';

const TILE = 16;
const VIEW_W = 24 * TILE; // 384
const VIEW_H = 15 * TILE; // 240
const SCALE = 2;
/** Camera follow easing (per second); higher = snappier. */
const CAMERA_SMOOTHING = 10;
const PLAYER_SPEED = 70; // px/s
const PLAYER_HALF = 5; // collision half-extent
const TALK_RANGE = 22;
const RENDER_LAYER = 100; // the player draws above all map layers

// Ground-layer tiles the player may stand on (the stone-floor variants of
// sampleMap.tmx). Any other ground tile — walls, voids — blocks movement.
const FLOOR_GROUND = new Set<number>([37, 38, 39, 43, 49, 50, 51, 52, 53, 54]);

// Objects/Carts-layer tiles the player may walk over (chairs, rail tracks, the
// bridge, and other floor decor). Any other prop on those layers — furniture,
// pillars, and the baked-in NPC characters — keeps blocking movement.
const WALKABLE_PROPS = new Set<number>([
  31,
  37,
  38,
  39,
  40,
  43,
  44,
  45,
  61,
  62,
  63,
  67,
  68,
  69,
  70,
  71,
  72,
  74,
  80,
  81,
  82,
  84,
  94,
  95,
  96,
]);

const PlayerTag: TagDef = { name: 'player' };
// Not 'camera' — a tag sharing CameraDef's component name collides on save/load.
const CameraTag: TagDef = { name: 'cameraEntity' };

type RpgAction = 'down' | 'interact' | 'left' | 'right' | 'up';

type Direction = 'down' | 'left' | 'right' | 'up';
const DIRECTIONS: readonly Direction[] = ['down', 'left', 'right', 'up'];
const walkClip = (dir: Direction): string => `walk-${dir}`;

/** Per-tick context: the frame's (clamped) delta and the world. */
interface RpgTick { dtMs: number; world: EcsWorld }

/** Longest simulated step, so a stalled tab does not tunnel the player through walls. */
const MAX_STEP_MS = 50;

function makeWorld(): EcsWorld {
  const world = new EcsWorld();
  world.registerComponent(PositionDef);
  world.registerComponent(RenderableDef);
  world.registerComponent(RenderOrderDef);
  world.registerComponent(ScaleDef);
  world.registerComponent(RotationDef);
  world.registerComponent(CameraDef);
  world.registerComponent(SpriteAnimatorDef);
  world.registerTag(PlayerTag);
  world.registerTag(CameraTag);
  return world;
}

export function start(container: HTMLElement): () => void {
  container.innerHTML = '';

  const viewport = document.createElement('div');
  viewport.style.cssText = `position:relative;width:${VIEW_W * SCALE}px;height:${VIEW_H * SCALE}px;`
    + 'margin:0 auto;overflow:hidden;background:#0b0d12;image-rendering:pixelated';

  const vp = createViewport({ backing: 'design', height: VIEW_H, parent: viewport, pixelArt: true, width: VIEW_W, zoom: SCALE });
  const { canvas } = vp;
  canvas.style.display = 'block';

  const prompt = document.createElement('div');
  prompt.style.cssText = 'position:absolute;left:50%;bottom:14px;transform:translateX(-50%);'
    + 'padding:4px 10px;border-radius:4px;background:rgba(0,0,0,.6);color:#fff;'
    + 'font:13px system-ui;pointer-events:none;display:none';
  prompt.textContent = 'Space to talk';
  viewport.append(prompt);

  const hint = document.createElement('div');
  hint.style.cssText = 'text-align:center;padding:8px;font:13px system-ui;color:#888';
  hint.textContent = 'Loading dungeon…';

  container.append(viewport, hint);

  const dialogue = new DialogueBox(viewport, panelUrl);
  const ctx2d = canvas.getContext('2d')!;
  const assetLoader = new AssetLoader();
  const abort = new AbortController();
  let disposed = false;
  let runner: TickRunner<RpgTick> | null = null;
  let input: InputState<RpgAction> | null = null;

  void (async () => {
    try {
      const [tmxText, mapImage, packedImage, tinyCharsImage] = await Promise.all([
        assetLoader.load(textAsset(tmxUrl), { signal: abort.signal }),
        assetLoader.load(imageAsset(mapSheetUrl), { signal: abort.signal }),
        assetLoader.load(imageAsset(packedUrl), { signal: abort.signal }),
        assetLoader.load(imageAsset(tinyCharsUrl), { signal: abort.signal }),
      ]);
      if (disposed)
        return;

      const { atlas, map } = await loadMap(tmxText, tsxText, 'sampleSheet.tsx', mapImage);
      if (disposed)
        return;
      addCharAtlas(atlas, packedImage);
      addTinyCharAtlas(atlas, tinyCharsImage);

      const world = makeWorld();
      const tileCount = spawnTiles(world, map);
      const collision = buildCollision(map, FLOOR_GROUND, WALKABLE_PROPS);

      const mapW = map.width * TILE;
      const mapH = map.height * TILE;

      const positions = world.getStore(PositionDef);
      const renderables = world.getStore(RenderableDef);
      const orders = world.getStore(RenderOrderDef);

      const isSolid = (px: number, py: number): boolean => {
        if (px < 0 || py < 0 || px >= mapW || py >= mapH)
          return true;
        const col = Math.floor(px / TILE);
        const row = Math.floor(py / TILE);
        return collision.solid[row * collision.width + col] === 1;
      };
      const canStand = (cx: number, cy: number): boolean =>
        !isSolid(cx - PLAYER_HALF, cy - PLAYER_HALF)
        && !isSolid(cx + PLAYER_HALF, cy - PLAYER_HALF)
        && !isSolid(cx - PLAYER_HALF, cy + PLAYER_HALF)
        && !isSolid(cx + PLAYER_HALF, cy + PLAYER_HALF);

      const spawn = findSpawn(collision, canStand);

      // One walk clip per facing; standing pauses the walk clip on its middle frame.
      const clips = new SpriteClipRegistry();
      for (const dir of DIRECTIONS)
        clips.register(walkClip(dir), { fps: 8, frames: TINY_DIRECTION_FRAMES[dir], loop: true });

      // Spawn animated player with the tiny-16-basic character sheet.
      const playerId = world.createEntity();
      positions.set(playerId, { x: spawn.x, y: spawn.y });
      renderables.set(playerId, {
        anchor: 'center',
        atlas: TINY_CHAR_ATLAS,
        dh: TILE,
        dw: TILE,
        frame: TINY_DIRECTION_FRAMES.down[1]!, // initial — animation system overwrites
        kind: 'sprite',
      });
      orders.set(playerId, { value: RENDER_LAYER });
      const animator = makeSpriteAnimator(walkClip('down'), false);
      animator.currentIndex = 1;
      world.getStore(SpriteAnimatorDef).set(playerId, animator);
      world.getTag(PlayerTag).add(playerId);

      // NPCs reuse characters already painted into the Objects layer: each is an
      // invisible interaction point centred on its baked tile.
      const npcs = findNpcPlacements(map, NPC_DIALOGUES).map(npc => ({
        name: npc.name,
        dialog: npc.dialog,
        x: npc.tileX * TILE + TILE / 2,
        y: npc.tileY * TILE + TILE / 2,
      }));

      const cameraId = world.createEntity();
      world.getStore(CameraDef).set(cameraId, makeCamera({
        limitBottom: mapH,
        limitLeft: 0,
        limitRight: mapW,
        limitTop: 0,
        viewportH: VIEW_H,
        viewportW: VIEW_W,
        x: spawn.x,
        y: spawn.y,
      }));
      world.getTag(CameraTag).add(cameraId);

      const keyboard = new KeyboardProvider({
        preventDefaultCodes: [Key.ArrowDown, Key.ArrowLeft, Key.ArrowRight, Key.ArrowUp, Key.Space],
      });
      const inputState = createInput<RpgAction>(
        {
          down: [Key.ArrowDown, Key.KeyS],
          interact: [Key.Space, Key.KeyE],
          left: [Key.ArrowLeft, Key.KeyA],
          right: [Key.ArrowRight, Key.KeyD],
          up: [Key.ArrowUp, Key.KeyW],
        },
        [keyboard],
      );
      input = inputState;

      const nearestNpc = (): typeof npcs[number] | undefined => {
        const pos = positions.get(playerId)!;
        let best: typeof npcs[number] | undefined;
        let bestDist = TALK_RANGE * TALK_RANGE;
        for (const npc of npcs) {
          const d = (npc.x - pos.x) ** 2 + (npc.y - pos.y) ** 2;
          if (d <= bestDist) {
            bestDist = d;
            best = npc;
          }
        }
        return best;
      };

      const renderer = new Canvas2DRenderer();
      const renderCtx: Canvas2DRenderContext = { atlases: atlas, ctx2d, world };

      hint.textContent = `${map.width}×${map.height} dungeon · ${map.layers.length} layers · `
        + `${tileCount.toLocaleString()} tiles · WASD/arrows to move · Space/E to talk`;

      /** Space/E opens the nearest NPC's dialogue, or advances the open one. */
      const interactSystem: SchedulableSystem<RpgTick> = {
        name: 'interact',
        run() {
          if (!inputState.justPressed('interact'))
            return;
          if (dialogue.open) {
            dialogue.advance();
            return;
          }
          const npc = nearestNpc();
          if (npc)
            dialogue.start(npc.name, npc.dialog);
        },
      };

      /** Walks the player tile-collision-aware and picks the facing's walk clip. */
      const moveSystem: SchedulableSystem<RpgTick> = {
        name: 'player-move',
        runAfter: ['interact'],
        run({ dtMs }) {
          if (dialogue.open)
            return;
          const anim = world.getStore(SpriteAnimatorDef).get(playerId)!;
          let dx = (inputState.isDown('right') ? 1 : 0) - (inputState.isDown('left') ? 1 : 0);
          let dy = (inputState.isDown('down') ? 1 : 0) - (inputState.isDown('up') ? 1 : 0);
          if (dx === 0 && dy === 0) {
            // Standing — hold the current facing's middle frame.
            anim.playing = false;
            anim.currentIndex = 1;
            return;
          }
          const step = vec2ScaleToLength({ x: dx, y: dy }, PLAYER_SPEED * (dtMs / 1000));
          dx = step.x;
          dy = step.y;
          const pos = positions.get(playerId)!;
          if (canStand(pos.x + dx, pos.y))
            pos.x += dx;
          if (canStand(pos.x, pos.y + dy))
            pos.y += dy;
          playClip(anim, walkClip(dy > 0 ? 'down' : dy < 0 ? 'up' : dx > 0 ? 'right' : 'left'));
        },
      };

      const scheduler = new Scheduler<RpgTick>()
        .add(interactSystem)
        .add(moveSystem)
        .add(makeSpriteClipAnimationSystem<RpgTick>({ registry: clips, runAfter: ['player-move'] }))
        .add(makeFollowCameraSystem<RpgTick>({
          cameraTag: CameraTag,
          positionDef: PositionDef,
          runAfter: ['player-move'],
          smoothing: CAMERA_SMOOTHING,
          targetTag: PlayerTag,
        }));

      const draw = (): void => {
        const cam = world.getStore(CameraDef).get(cameraId)!;
        const view = cameraToView(cam);
        // Round to whole pixels so the pixel-art tiles stay crisp.
        view.x = Math.round(view.x);
        view.y = Math.round(view.y);

        prompt.style.display = !dialogue.open && nearestNpc() ? 'block' : 'none';

        ctx2d.imageSmoothingEnabled = false;
        ctx2d.fillStyle = '#0b0d12';
        ctx2d.fillRect(0, 0, VIEW_W, VIEW_H);
        renderer.render({ ...renderCtx, view });
      };

      // One variable-rate tick per display frame: simulate, then draw.
      const tick: RpgTick = { dtMs: 0, world };
      runner = new TickRunner<RpgTick>({
        scheduler,
        source: new AnimationFrameTickSource(),
        getWorld: () => world,
        contextFactory: (info) => {
          tick.dtMs = Math.min(MAX_STEP_MS, info.deltaMs ?? 0);
          return tick;
        },
        onTickComplete: () => {
          draw();
          inputState.clearEdges();
        },
      });
      runner.start();
    }
    catch (error) {
      if (disposed)
        return;
      const message = error instanceof Error ? error.message : String(error);
      hint.style.color = '#f76';
      hint.textContent = `Failed to load: ${message}`;
      console.error('rpg example:', error);
    }
  })();

  return () => {
    disposed = true;
    runner?.stop();
    input?.dispose();
    abort.abort();
    vp.dispose();
    container.innerHTML = '';
  };
}

/** Spiral out from the map centre to the nearest standable tile. */
function findSpawn(
  collision: { height: number; solid: Uint8Array; width: number },
  canStand: (cx: number, cy: number) => boolean,
): { x: number; y: number } {
  const cx = Math.floor(collision.width / 2);
  const cy = Math.floor(collision.height / 2);
  for (let radius = 0; radius < Math.max(collision.width, collision.height); radius++) {
    for (let dy = -radius; dy <= radius; dy++) {
      for (let dx = -radius; dx <= radius; dx++) {
        const col = cx + dx;
        const row = cy + dy;
        if (col < 0 || row < 0 || col >= collision.width || row >= collision.height)
          continue;
        const x = col * TILE + TILE / 2;
        const y = row * TILE + TILE / 2;
        if (canStand(x, y))
          return { x, y };
      }
    }
  }
  return { x: TILE / 2, y: TILE / 2 };
}
