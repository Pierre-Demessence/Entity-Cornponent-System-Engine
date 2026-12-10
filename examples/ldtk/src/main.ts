import type { Step } from './game';

import { AssetLoader, imageAsset } from '@pierre/ecs/modules/asset-loader';
import { cameraToView } from '@pierre/ecs/modules/camera';
import { createEventInput, Key, KeyboardProvider } from '@pierre/ecs/modules/input';
import { buildLdtkAtlas, parseLdtk } from '@pierre/ecs/modules/ldtk';
import { Canvas2DRenderer } from '@pierre/ecs/modules/render-canvas2d';
import { createViewport } from '@pierre/ecs/modules/viewport';

import sheetUrl from '../../assets/kenney_tiny-dungeon/Tilemap/tilemap.png?url';
// The level file is bundled as text; the tileset image is fetched at runtime,
// at the path the file names (relative to it), through AssetLoader.
import ldtkText from './dungeon.ldtk?raw';
import { createGame, fitCamera, hudLine, KEY_BINDINGS, moveHero, STEPS } from './game';

export function start(container: HTMLElement): () => void {
  container.innerHTML = '';

  const hud = document.createElement('div');
  hud.style.cssText = 'text-align:center;padding:8px;font:13px system-ui;color:#ccc';
  hud.textContent = 'Loading…';

  // `fit` measures this box, so it needs a size of its own and a position.
  const stage = document.createElement('div');
  stage.style.cssText = 'position:relative;width:100%;background:#000';
  container.append(hud, stage);

  const abort = new AbortController();
  let disposed = false;
  let stopInput = (): void => {};
  let dispose = (): void => {};

  void (async () => {
    try {
      const project = parseLdtk(ldtkText);
      const relPath = project.tilesets[0]?.relPath;
      if (!relPath)
        throw new Error('the level file names no tileset image');
      const image = await new AssetLoader().load(imageAsset(sheetUrl), { signal: abort.signal });
      if (disposed)
        return;

      const game = createGame(project, 'Dungeon');
      const atlases = buildLdtkAtlas({ images: { [relPath]: image }, project });
      const { level } = game;
      stage.style.aspectRatio = `${level.pxWidth} / ${level.pxHeight}`;
      stage.style.maxWidth = `${level.pxWidth * 2}px`;
      // The design size is the level's, backed 1:1 and scaled by the browser, so the tiles stay crisp.
      const vp = createViewport({
        backing: 'design',
        height: level.pxHeight,
        mode: 'fit',
        parent: stage,
        pixelArt: true,
        width: level.pxWidth,
      });
      const ctx2d = vp.canvas.getContext('2d')!;
      const renderer = new Canvas2DRenderer();
      const cam = fitCamera(level, vp.width, vp.height);

      let pending = false;
      const render = (): void => {
        if (pending || disposed)
          return;
        pending = true;
        requestAnimationFrame(() => {
          pending = false;
          if (disposed)
            return;
          hud.textContent = hudLine(game);
          ctx2d.imageSmoothingEnabled = false;
          ctx2d.fillStyle = '#0b0b14';
          ctx2d.fillRect(0, 0, vp.width, vp.height);
          renderer.render({ atlases, ctx2d, view: cameraToView(cam), world: game.world });
        });
      };
      // A resize rewrites the backing store, which clears it: draw again.
      const stopResize = vp.onResize(render);

      const keyboard = new KeyboardProvider({
        preventDefaultCodes: [Key.ArrowDown, Key.ArrowLeft, Key.ArrowRight, Key.ArrowUp],
      });
      // Event mode: one key press is exactly one step.
      const input = createEventInput<Step>(KEY_BINDINGS, [keyboard]);
      input.subscribe((event) => {
        if (event.kind !== 'down')
          return;
        const [dx, dy] = STEPS[event.action];
        moveHero(game, dx, dy);
        render();
      });
      stopInput = (): void => {
        input.dispose();
        stopResize();
      };
      dispose = (): void => vp.dispose();

      render();
    }
    catch (error) {
      if (disposed)
        return;
      hud.style.color = '#f76';
      hud.textContent = `Failed to load level: ${error instanceof Error ? error.message : String(error)}`;
      console.error('ldtk example:', error);
    }
  })();

  return () => {
    disposed = true;
    abort.abort();
    stopInput();
    dispose();
    container.innerHTML = '';
  };
}
