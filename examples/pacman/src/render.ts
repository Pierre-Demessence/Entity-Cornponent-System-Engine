import type { GameState } from './game';

import { CameraDef, CameraTag, CameraWashDef } from './components';
import { TILE } from './game';
import { COLS, isDoor, isWall, ROWS } from './maze';

const INSET = 3;

function open(c: number, r: number): boolean {
  return c < 0 || c >= COLS || r < 0 || r >= ROWS || !isWall(c, r);
}

/**
 * Draws the walls once, as outlines along every edge where a wall meets open floor or the screen border.
 * `resolution` is the backing pixels per game unit of the canvas it is drawn on, so it stays sharp; draw the
 * result `COLS * TILE` by `ROWS * TILE` game units.
 */
export function bakeMaze(doc: Document, color: string, resolution = 1): HTMLCanvasElement {
  const canvas = doc.createElement('canvas');
  canvas.width = Math.round(COLS * TILE * resolution);
  canvas.height = Math.round(ROWS * TILE * resolution);
  const ctx = canvas.getContext('2d')!;
  ctx.scale(canvas.width / (COLS * TILE), canvas.height / (ROWS * TILE));
  ctx.strokeStyle = color;
  ctx.lineWidth = 2;
  ctx.lineCap = 'square';
  ctx.beginPath();
  for (let r = 0; r < ROWS; r++) {
    for (let c = 0; c < COLS; c++) {
      if (!isWall(c, r))
        continue;
      const x = c * TILE;
      const y = r * TILE;
      if (open(c, r - 1)) {
        ctx.moveTo(x, y + INSET);
        ctx.lineTo(x + TILE, y + INSET);
      }
      if (open(c, r + 1)) {
        ctx.moveTo(x, y + TILE - INSET);
        ctx.lineTo(x + TILE, y + TILE - INSET);
      }
      if (open(c - 1, r)) {
        ctx.moveTo(x + INSET, y);
        ctx.lineTo(x + INSET, y + TILE);
      }
      if (open(c + 1, r)) {
        ctx.moveTo(x + TILE - INSET, y);
        ctx.lineTo(x + TILE - INSET, y + TILE);
      }
    }
  }
  ctx.stroke();
  ctx.fillStyle = '#ffb8ff';
  for (let c = 0; c < COLS; c++) {
    if (isDoor(c, 12))
      ctx.fillRect(c * TILE, 12 * TILE + TILE / 2 - 2, TILE, 4);
  }
  return canvas;
}

/** Whether the cleared maze is in the white half of its blink. */
export function mazeFlashing(g: GameState): boolean {
  return g.phase.current === 'clear' && Math.floor(g.phase.elapsedMs / 250) % 2 === 1;
}

/** Fills the whole view with the camera's fade wash, over the world and the HUD. */
export function drawWash(ctx2d: CanvasRenderingContext2D, g: GameState): void {
  for (const id of g.world.getTag(CameraTag)) {
    const wash = g.world.getStore(CameraWashDef).get(id);
    const cam = g.world.getStore(CameraDef).get(id);
    if (!wash || !cam)
      continue;
    ctx2d.globalAlpha = wash.alpha;
    ctx2d.fillStyle = wash.color;
    ctx2d.fillRect(0, 0, cam.viewportW, cam.viewportH);
    ctx2d.globalAlpha = 1;
  }
}
