import type { GameState } from './game';

import { Canvas2DRenderer } from '@pierre/ecs/modules/render-canvas2d';

import { CrateTag, PositionDef } from './components';
import { VIEW_H, VIEW_W } from './game';
import { countInBasket, countMoving } from './systems';

const renderer = new Canvas2DRenderer();

/** Draw the scene, and write the counters into the HUD line under the canvas. */
export function render(ctx2d: CanvasRenderingContext2D, hud: HTMLElement, state: GameState, drawDebug?: (ctx: CanvasRenderingContext2D) => void): void {
  const sky = ctx2d.createLinearGradient(0, 0, 0, VIEW_H);
  sky.addColorStop(0, '#1b2236');
  sky.addColorStop(1, '#2a3350');
  ctx2d.fillStyle = sky;
  ctx2d.fillRect(0, 0, VIEW_W, VIEW_H);

  renderer.render({ ctx2d, world: state.world });

  ctx2d.fillStyle = '#9fb8a0';
  ctx2d.font = '12px system-ui';
  ctx2d.textAlign = 'center';
  ctx2d.fillText('basket', 670, 410);
  drawDebug?.(ctx2d);

  const positions = state.world.getStore(PositionDef);
  const crates: { x: number; y: number }[] = [];
  for (const id of state.world.getTag(CrateTag)) {
    const p = positions.get(id);
    if (p)
      crates.push({ x: Math.round(p.x), y: Math.round(p.y) });
  }
  hud.textContent = `moving: ${countMoving(state)}  ·  in basket: ${countInBasket(state)}  ·  impacts: ${state.impacts}`;
  // Crate positions for the browser check, which reads them to aim its drag and drop.
  hud.dataset.crates = JSON.stringify(crates);
}
