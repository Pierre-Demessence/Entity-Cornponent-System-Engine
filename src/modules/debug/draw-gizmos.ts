import type { RenderView } from '../render-canvas2d';
import type { GizmoEntry, Gizmos } from './gizmos';

import { toCssColor } from './color';

const FONT = '12px ui-monospace, monospace';
const HEAD_COS = Math.cos(Math.PI / 6);
const HEAD_SIN = Math.sin(Math.PI / 6);

/**
 * Draw the 2D shapes `gizmos` holds into `ctx2d`. Pass the same `view` the
 * scene was drawn with (see `Canvas2DRenderer`) and a world point lands on
 * the pixel the renderer puts it on. Line widths, point sizes and text keep
 * one size in the context's base units at any zoom. The context's state is the
 * same afterwards, and 3D shapes are skipped.
 */
export function drawGizmos(ctx2d: CanvasRenderingContext2D, gizmos: Gizmos, view?: RenderView): void {
  const entries = gizmos.entries;
  if (entries.length === 0)
    return;
  const zoom = view?.zoom ?? 1;
  ctx2d.save();
  try {
    if (view) {
      ctx2d.scale(zoom, zoom);
      ctx2d.translate(-view.x, -view.y);
    }
    ctx2d.lineWidth = 1 / zoom;
    for (const entry of entries)
      drawEntry(ctx2d, entry, zoom);
  }
  finally {
    ctx2d.restore();
  }
}

function drawEntry(ctx2d: CanvasRenderingContext2D, entry: GizmoEntry, zoom: number): void {
  if (entry.kind === 'raw') {
    if (entry.dims === 2)
      drawRaw(ctx2d, entry.vertices, entry.colors);
    return;
  }
  const css = toCssColor(entry.color);
  ctx2d.strokeStyle = css;
  ctx2d.fillStyle = css;
  switch (entry.kind) {
    case 'arc':
      ctx2d.beginPath();
      ctx2d.arc(entry.x, entry.y, entry.radius, entry.start, entry.end, entry.end < entry.start);
      ctx2d.stroke();
      return;
    case 'capsule': {
      const axis = Math.atan2(entry.by - entry.ay, entry.bx - entry.ax);
      ctx2d.beginPath();
      ctx2d.arc(entry.bx, entry.by, entry.radius, axis - Math.PI / 2, axis + Math.PI / 2);
      ctx2d.arc(entry.ax, entry.ay, entry.radius, axis + Math.PI / 2, axis + Math.PI * 1.5);
      ctx2d.closePath();
      ctx2d.stroke();
      return;
    }
    case 'circle':
      ctx2d.beginPath();
      ctx2d.arc(entry.x, entry.y, entry.radius, 0, Math.PI * 2);
      ctx2d.stroke();
      return;
    case 'grid': {
      const w = entry.cols * entry.cell;
      const h = entry.rows * entry.cell;
      ctx2d.beginPath();
      for (let i = 0; i <= entry.cols; i++) {
        ctx2d.moveTo(entry.x + i * entry.cell, entry.y);
        ctx2d.lineTo(entry.x + i * entry.cell, entry.y + h);
      }
      for (let j = 0; j <= entry.rows; j++) {
        ctx2d.moveTo(entry.x, entry.y + j * entry.cell);
        ctx2d.lineTo(entry.x + w, entry.y + j * entry.cell);
      }
      ctx2d.stroke();
      return;
    }
    case 'line':
      ctx2d.beginPath();
      ctx2d.moveTo(entry.ax, entry.ay);
      ctx2d.lineTo(entry.bx, entry.by);
      addHead(ctx2d, entry.ax, entry.ay, entry.bx, entry.by, entry.head);
      ctx2d.stroke();
      return;
    case 'point': {
      const half = entry.size / (2 * zoom);
      ctx2d.fillRect(entry.x - half, entry.y - half, half * 2, half * 2);
      return;
    }
    case 'polyline': {
      if (entry.points.length < 4)
        return;
      ctx2d.beginPath();
      ctx2d.moveTo(entry.points[0]!, entry.points[1]!);
      for (let i = 2; i < entry.points.length; i += 2)
        ctx2d.lineTo(entry.points[i]!, entry.points[i + 1]!);
      if (entry.closed)
        ctx2d.closePath();
      ctx2d.stroke();
      return;
    }
    case 'rect':
      ctx2d.strokeRect(entry.x, entry.y, entry.w, entry.h);
      return;
    case 'text':
      ctx2d.save();
      ctx2d.translate(entry.x, entry.y);
      ctx2d.scale(1 / zoom, 1 / zoom);
      ctx2d.font = FONT;
      ctx2d.textAlign = 'left';
      ctx2d.textBaseline = 'alphabetic';
      ctx2d.fillText(entry.text, 0, 0);
      ctx2d.restore();
      break;
    case 'box3':
    case 'line3':
    case 'point3':
    case 'sphere3':
      break;
  }
}

/** Add the two wings of an arrow head at `b` to the current path. */
function addHead(ctx2d: CanvasRenderingContext2D, ax: number, ay: number, bx: number, by: number, head: number): void {
  const len = Math.hypot(bx - ax, by - ay);
  if (head <= 0 || len === 0)
    return;
  const ux = (bx - ax) / len;
  const uy = (by - ay) / len;
  for (const side of [-1, 1] as const) {
    ctx2d.moveTo(bx, by);
    ctx2d.lineTo(bx - ux * HEAD_COS * head - uy * side * HEAD_SIN * head, by - uy * HEAD_COS * head + ux * side * HEAD_SIN * head);
  }
}

/** Stroke raw line-list segments, one path per colour; a segment takes the colour of its first vertex. */
function drawRaw(ctx2d: CanvasRenderingContext2D, vertices: Float32Array, colors: Float32Array): void {
  const byColor = new Map<string, number[]>();
  for (let s = 0; s + 1 < vertices.length / 2; s += 2) {
    const css = toCssColor(colors, s * 4);
    let segments = byColor.get(css);
    if (!segments) {
      segments = [];
      byColor.set(css, segments);
    }
    segments.push(vertices[s * 2]!, vertices[s * 2 + 1]!, vertices[s * 2 + 2]!, vertices[s * 2 + 3]!);
  }
  for (const [css, segments] of byColor) {
    ctx2d.strokeStyle = css;
    ctx2d.beginPath();
    for (let i = 0; i < segments.length; i += 4) {
      ctx2d.moveTo(segments[i]!, segments[i + 1]!);
      ctx2d.lineTo(segments[i + 2]!, segments[i + 3]!);
    }
    ctx2d.stroke();
  }
}
