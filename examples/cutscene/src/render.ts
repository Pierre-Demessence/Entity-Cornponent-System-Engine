import type { CutsceneState, DialogueLine, LogEntry, Scene } from './game';

import { timelineDone } from '@pierre/ecs/modules/timeline';

import { cameraRow, DURATION_MS, GROUND_Y, LABELS, LIGHTHOUSE_X, SCENE_H, STRANGER_X } from './game';

interface Rect { h: number; w: number; x: number; y: number }

/** Where each piece goes, in game units. The phone layout stacks what the desktop one overlays. */
export interface Layout {
  /** Where the dialogue panel sits: over the ground, or in a block of its own. */
  dialogue: Rect;
  /** Text size of the log, the status line and the strip. */
  font: number;
  height: number;
  log: Rect;
  logOverlay: boolean;
  rowH: number;
  scene: Rect;
  /** Scene units to game units. */
  sceneScale: number;
  statusY: number;
  stripLabelW: number;
  stripY: number;
  width: number;
}

export type LayoutName = 'narrow' | 'wide';

export const LAYOUTS: Record<LayoutName, Layout> = {
  narrow: {
    dialogue: { h: 62, w: 400, x: 0, y: 156 },
    font: 13,
    height: 560,
    log: { h: 100, w: 400, x: 0, y: 224 },
    logOverlay: false,
    rowH: 20,
    scene: { h: 150, w: 400, x: 0, y: 0 },
    sceneScale: 0.5,
    statusY: 344,
    stripLabelW: 70,
    stripY: 368,
    width: 400,
  },
  wide: {
    dialogue: { h: 50, w: 500, x: 150, y: 242 },
    font: 13,
    height: 480,
    log: { h: 100, w: 380, x: 0, y: 0 },
    logOverlay: true,
    rowH: 16,
    scene: { h: 300, w: 800, x: 0, y: 0 },
    sceneScale: 1,
    statusY: 322,
    stripLabelW: 84,
    stripY: 336,
    width: 800,
  },
};

const FONT = 'system-ui, sans-serif';
const HERO_COLOR = '#7fb2ff';
const STRANGER_COLOR = '#f3a96b';

export function layoutFor(widthPx: number): LayoutName {
  return widthPx < 640 ? 'narrow' : 'wide';
}

function drawSky(ctx: CanvasRenderingContext2D, scene: Scene, w: number): void {
  const sky = ctx.createLinearGradient(0, 0, 0, GROUND_Y);
  sky.addColorStop(0, '#0d1b3a');
  sky.addColorStop(1, '#4a3562');
  ctx.fillStyle = sky;
  ctx.fillRect(0, 0, w, SCENE_H);

  ctx.fillStyle = 'rgba(255,255,255,0.7)';
  for (let i = 0; i < 40; i++) {
    const x = ((i * 197) % 1100) - ((scene.cameraX * 0.1) % 1100);
    const wrapped = ((x % 1100) + 1100) % 1100;
    ctx.fillRect(wrapped, (i * 53) % 150, 2, 2);
  }

  // Two ridges that drift slower than the ground, so the camera pan reads as depth.
  const ridges = [{ color: '#2a2450', factor: 0.3, height: 70 }, { color: '#1c1a3a', factor: 0.6, height: 40 }];
  for (const ridge of ridges) {
    ctx.fillStyle = ridge.color;
    ctx.beginPath();
    ctx.moveTo(0, GROUND_Y);
    const shift = scene.cameraX * ridge.factor;
    for (let x = 0; x <= w; x += 20)
      ctx.lineTo(x, GROUND_Y - ridge.height - Math.sin((x + shift) / 90) * ridge.height * 0.45);
    ctx.lineTo(w, GROUND_Y);
    ctx.closePath();
    ctx.fill();
  }
}

function drawLighthouse(ctx: CanvasRenderingContext2D, light: number): void {
  const x = LIGHTHOUSE_X;
  ctx.fillStyle = '#d8d4e6';
  ctx.beginPath();
  ctx.moveTo(x - 34, GROUND_Y);
  ctx.lineTo(x - 20, 96);
  ctx.lineTo(x + 20, 96);
  ctx.lineTo(x + 34, GROUND_Y);
  ctx.closePath();
  ctx.fill();
  ctx.fillStyle = '#a45c5c';
  ctx.fillRect(x - 28, 170, 56, 22);
  ctx.fillRect(x - 24, 120, 48, 14);
  ctx.fillStyle = '#3b3550';
  ctx.fillRect(x - 24, 82, 48, 14);
  ctx.fillStyle = light > 0.02 ? `rgba(255,224,130,${0.25 + light * 0.75})` : '#524a68';
  ctx.fillRect(x - 12, 62, 24, 22);
  ctx.fillStyle = '#3b3550';
  ctx.beginPath();
  ctx.moveTo(x - 16, 62);
  ctx.lineTo(x, 46);
  ctx.lineTo(x + 16, 62);
  ctx.closePath();
  ctx.fill();
  ctx.fillStyle = '#2a2438';
  ctx.fillRect(x - 7, GROUND_Y - 34, 14, 34);

  if (light > 0.02) {
    const beam = ctx.createLinearGradient(x, 73, x - 420, 73);
    beam.addColorStop(0, `rgba(255,236,160,${0.5 * light})`);
    beam.addColorStop(1, 'rgba(255,236,160,0)');
    ctx.fillStyle = beam;
    ctx.beginPath();
    ctx.moveTo(x - 12, 73);
    ctx.lineTo(x - 420, 20);
    ctx.lineTo(x - 420, 130);
    ctx.closePath();
    ctx.fill();
  }
}

function drawFigure(ctx: CanvasRenderingContext2D, x: number, feetY: number, color: string, cloak: boolean): void {
  ctx.fillStyle = color;
  if (cloak) {
    ctx.beginPath();
    ctx.moveTo(x - 16, feetY);
    ctx.lineTo(x, feetY - 60);
    ctx.lineTo(x + 16, feetY);
    ctx.closePath();
    ctx.fill();
  }
  else {
    ctx.fillRect(x - 9, feetY - 44, 18, 44);
  }
  ctx.beginPath();
  ctx.arc(x, feetY - (cloak ? 68 : 54), 10, 0, Math.PI * 2);
  ctx.fill();
}

function drawShadow(ctx: CanvasRenderingContext2D, x: number, w: number): void {
  ctx.fillStyle = 'rgba(0,0,0,0.3)';
  ctx.beginPath();
  ctx.ellipse(x, GROUND_Y + 3, w, 4, 0, 0, Math.PI * 2);
  ctx.fill();
}

function drawScene(ctx: CanvasRenderingContext2D, scene: Scene, rect: Rect, scale: number): void {
  ctx.save();
  ctx.beginPath();
  ctx.rect(rect.x, rect.y, rect.w, rect.h);
  ctx.clip();
  ctx.translate(rect.x, rect.y);
  ctx.scale(scale, scale);
  const viewW = rect.w / scale;

  drawSky(ctx, scene, viewW);

  ctx.save();
  ctx.translate(-scene.cameraX, 0);
  ctx.fillStyle = '#26303a';
  ctx.fillRect(scene.cameraX, GROUND_Y, viewW, SCENE_H - GROUND_Y);
  ctx.fillStyle = '#34414d';
  ctx.fillRect(scene.cameraX, GROUND_Y, viewW, 4);
  drawLighthouse(ctx, scene.light);
  drawShadow(ctx, STRANGER_X, 16);
  drawFigure(ctx, STRANGER_X, GROUND_Y, STRANGER_COLOR, true);
  drawShadow(ctx, scene.hero.x, 12 + scene.hopY / 8);
  drawFigure(ctx, scene.hero.x, scene.hero.y + scene.hopY, HERO_COLOR, false);
  ctx.restore();

  ctx.fillStyle = `rgba(0,0,0,${scene.fade})`;
  ctx.fillRect(0, 0, viewW, SCENE_H);
  ctx.restore();
}

function drawDialogue(ctx: CanvasRenderingContext2D, line: DialogueLine | null, rect: Rect, layout: Layout): void {
  ctx.save();
  if (line || !layout.logOverlay) {
    ctx.fillStyle = layout.logOverlay ? 'rgba(0,0,0,0.6)' : '#10131a';
    ctx.fillRect(rect.x, rect.y, rect.w, rect.h);
  }
  if (line) {
    ctx.textBaseline = 'top';
    ctx.font = `600 ${layout.font}px ${FONT}`;
    ctx.fillStyle = line.speaker === 'Stranger' ? STRANGER_COLOR : HERO_COLOR;
    ctx.fillText(line.speaker, rect.x + 14, rect.y + 8);
    ctx.font = `${layout.font + 4}px ${FONT}`;
    ctx.fillStyle = '#f2f4f8';
    ctx.fillText(line.text.slice(0, Math.ceil(line.text.length * line.reveal)), rect.x + 14, rect.y + 8 + layout.font + 6);
  }
  ctx.restore();
}

function formatEntry(entry: LogEntry): string {
  return `${entry.direction < 0 ? '◂' : '▸'} ${(entry.atMs / 1000).toFixed(1)}s  ${entry.text}`;
}

function drawLog(ctx: CanvasRenderingContext2D, log: readonly LogEntry[], rect: Rect, layout: Layout): void {
  ctx.save();
  if (layout.logOverlay) {
    ctx.fillStyle = 'rgba(0,0,0,0.45)';
    ctx.fillRect(rect.x, rect.y, rect.w, rect.h);
  }
  ctx.textBaseline = 'top';
  ctx.font = `${layout.font}px ${FONT}`;
  const lineH = layout.font + 5;
  ctx.fillStyle = '#7d8795';
  ctx.fillText('Events', rect.x + 12, rect.y + 6);
  log.forEach((entry, i) => {
    ctx.fillStyle = i === log.length - 1 ? '#f2f4f8' : '#aab3c0';
    ctx.fillText(formatEntry(entry), rect.x + 12, rect.y + 6 + lineH * (i + 1));
  });
  ctx.restore();
}

function statusText(state: CutsceneState): string {
  const { timeline } = state;
  const run = timelineDone(timeline) ? 'Done' : timeline.playing ? 'Playing' : 'Paused';
  const speed = timeline.speed < 0 ? `reverse ${-timeline.speed}x` : `${timeline.speed}x`;
  const muted = cameraRow(state).track.muted ? '  ·  camera muted' : '';
  return `${run}  ·  ${(timeline.timeMs / 1000).toFixed(1)} / ${DURATION_MS / 1000} s  ·  ${speed}  ·  ${state.mode}${muted}`;
}

function drawStrip(ctx: CanvasRenderingContext2D, state: CutsceneState, layout: Layout): void {
  const left = layout.stripLabelW;
  const right = layout.width - 10;
  const span = right - left;
  const toX = (ms: number): number => left + (ms / DURATION_MS) * span;
  const rulerH = 18;
  const rowsTop = layout.stripY + rulerH;
  const bottom = rowsTop + state.rows.length * layout.rowH;

  ctx.save();
  ctx.textBaseline = 'middle';
  ctx.font = `${layout.font - 2}px ${FONT}`;

  // Ruler: a tick per second, a marker and a name at each label.
  ctx.strokeStyle = '#3a4250';
  ctx.fillStyle = '#7d8795';
  ctx.lineWidth = 1;
  for (let s = 0; s <= DURATION_MS / 1000; s++) {
    const x = Math.round(toX(s * 1000)) + 0.5;
    ctx.beginPath();
    ctx.moveTo(x, rowsTop - 5);
    ctx.lineTo(x, rowsTop);
    ctx.stroke();
  }
  for (const [name, ms] of Object.entries(LABELS)) {
    const x = toX(ms);
    ctx.strokeStyle = '#6a7486';
    ctx.beginPath();
    ctx.moveTo(x, layout.stripY + 12);
    ctx.lineTo(x, bottom);
    ctx.stroke();
    ctx.fillStyle = '#c3cad6';
    ctx.textAlign = ms === 0 ? 'left' : 'center';
    ctx.fillText(name, ms === 0 ? x + 3 : x, layout.stripY + 6);
  }

  // Rows: one per track, a bar per clip, a diamond per cue.
  ctx.textAlign = 'left';
  state.rows.forEach((row, i) => {
    const y = rowsTop + i * layout.rowH;
    ctx.fillStyle = i % 2 === 0 ? 'rgba(255,255,255,0.04)' : 'rgba(255,255,255,0.0)';
    ctx.fillRect(0, y, layout.width, layout.rowH);
    ctx.globalAlpha = row.track.muted ? 0.35 : 1;
    ctx.fillStyle = '#aab3c0';
    ctx.fillText(row.name, 8, y + layout.rowH / 2);
    ctx.fillStyle = row.color;
    for (const clip of row.clips) {
      if (clip.endMs === clip.startMs) {
        const x = toX(clip.startMs);
        ctx.beginPath();
        ctx.moveTo(x, y + 3);
        ctx.lineTo(x + 5, y + layout.rowH / 2);
        ctx.lineTo(x, y + layout.rowH - 3);
        ctx.lineTo(x - 5, y + layout.rowH / 2);
        ctx.closePath();
        ctx.fill();
      }
      else {
        ctx.fillRect(toX(clip.startMs), y + 3, Math.max(3, toX(clip.endMs) - toX(clip.startMs)), layout.rowH - 6);
      }
    }
    ctx.globalAlpha = 1;
  });

  // Playhead.
  const head = toX(state.timeline.timeMs);
  ctx.fillStyle = '#ffffff';
  ctx.fillRect(head - 1, layout.stripY + 14, 2, bottom - layout.stripY - 14);
  ctx.beginPath();
  ctx.moveTo(head - 5, layout.stripY + 10);
  ctx.lineTo(head + 5, layout.stripY + 10);
  ctx.lineTo(head, layout.stripY + 17);
  ctx.closePath();
  ctx.fill();
  ctx.restore();
}

export function render(ctx: CanvasRenderingContext2D, state: CutsceneState, layout: Layout): void {
  ctx.fillStyle = '#0b0e14';
  ctx.fillRect(0, 0, layout.width, layout.height);

  drawScene(ctx, state.scene, layout.scene, layout.sceneScale);
  drawDialogue(ctx, state.scene.line, layout.dialogue, layout);
  drawLog(ctx, state.scene.log, layout.log, layout);

  ctx.save();
  ctx.textBaseline = 'middle';
  ctx.font = `600 ${layout.font}px ${FONT}`;
  ctx.fillStyle = '#d8dde6';
  ctx.fillText(statusText(state), 12, layout.statusY);
  ctx.restore();

  drawStrip(ctx, state, layout);
}
