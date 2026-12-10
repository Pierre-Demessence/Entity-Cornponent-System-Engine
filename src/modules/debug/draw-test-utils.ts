/** A recording canvas context for the module's tests: it tracks the transform and logs what is drawn in device space. */

/** One path step in device space; an `arc` also keeps its radius, its angles and its direction. */
export interface PathPoint { anticlockwise?: boolean; end?: number; kind: 'arc' | 'line' | 'move'; radius?: number; start?: number; x: number; y: number }

export type Call
  = | { op: 'fillRect'; fillStyle: string; h: number; w: number; x: number; y: number }
    | { op: 'fillText'; fillStyle: string; font: string; scale: number; text: string; x: number; y: number }
    | { op: 'stroke'; closed: boolean; lineWidth: number; path: PathPoint[]; strokeStyle: string }
    | { op: 'strokeRect'; h: number; lineWidth: number; strokeStyle: string; w: number; x: number; y: number };

export interface Recorder { calls: Call[]; ctx2d: CanvasRenderingContext2D; readonly state: { fillStyle: string; lineWidth: number; matrix: number[]; strokeStyle: string } }

type Matrix = [number, number, number, number, number, number];

/** A context whose canvas is `width` × `height` and whose base transform is `base` (a viewport resolution). */
export function makeRecorder(base: readonly number[] = [1, 0, 0, 1, 0, 0], size = { height: 600, width: 800 }): Recorder {
  const calls: Call[] = [];
  let mat = [...base] as Matrix;
  let fillStyle = '#000';
  let strokeStyle = '#000';
  let lineWidth = 1;
  let font = '10px sans-serif';
  const stack: { fillStyle: string; font: string; lineWidth: number; mat: Matrix; strokeStyle: string }[] = [];
  let path: PathPoint[] = [];
  let closed = false;

  const apply = (x: number, y: number): [number, number] => [mat[0] * x + mat[2] * y + mat[4], mat[1] * x + mat[3] * y + mat[5]];

  const ctx = {
    canvas: size as HTMLCanvasElement,
    getTransform: (): DOMMatrix => ({ a: mat[0], b: mat[1], c: mat[2], d: mat[3], e: mat[4], f: mat[5] }) as DOMMatrix,
    arc(x: number, y: number, r: number, start: number, end: number, anticlockwise = false): void {
      const [dx, dy] = apply(x, y);
      path.push({ anticlockwise, end, kind: 'arc', radius: r * mat[0], start, x: dx, y: dy });
    },
    beginPath(): void {
      path = [];
      closed = false;
    },
    closePath(): void {
      closed = true;
    },
    fillRect(x: number, y: number, w: number, h: number): void {
      const [dx, dy] = apply(x, y);
      calls.push({ fillStyle, h: h * mat[3], op: 'fillRect', w: w * mat[0], x: dx, y: dy });
    },
    fillText(text: string, x: number, y: number): void {
      const [dx, dy] = apply(x, y);
      calls.push({ fillStyle, font, op: 'fillText', scale: mat[0], text, x: dx, y: dy });
    },
    lineTo(x: number, y: number): void {
      const [dx, dy] = apply(x, y);
      path.push({ kind: 'line', x: dx, y: dy });
    },
    moveTo(x: number, y: number): void {
      const [dx, dy] = apply(x, y);
      path.push({ kind: 'move', x: dx, y: dy });
    },
    restore(): void {
      const s = stack.pop();
      if (!s)
        return;
      mat = s.mat;
      fillStyle = s.fillStyle;
      strokeStyle = s.strokeStyle;
      lineWidth = s.lineWidth;
      font = s.font;
    },
    save(): void {
      stack.push({ fillStyle, font, lineWidth, mat: [...mat], strokeStyle });
    },
    scale(sx: number, sy: number): void {
      mat = [mat[0] * sx, mat[1] * sx, mat[2] * sy, mat[3] * sy, mat[4], mat[5]];
    },
    stroke(): void {
      calls.push({ closed, lineWidth: lineWidth * mat[0], op: 'stroke', path: [...path], strokeStyle });
    },
    strokeRect(x: number, y: number, w: number, h: number): void {
      const [dx, dy] = apply(x, y);
      calls.push({ h: h * mat[3], lineWidth: lineWidth * mat[0], op: 'strokeRect', strokeStyle, w: w * mat[0], x: dx, y: dy });
    },
    translate(tx: number, ty: number): void {
      mat = [mat[0], mat[1], mat[2], mat[3], mat[0] * tx + mat[2] * ty + mat[4], mat[1] * tx + mat[3] * ty + mat[5]];
    },
  };
  // The accessors are defined apart so each reads the live variable.
  Object.defineProperties(ctx, {
    fillStyle: { get: () => fillStyle, set: (v: string) => { fillStyle = v; } },
    font: { get: () => font, set: (v: string) => { font = v; } },
    lineWidth: { get: () => lineWidth, set: (v: number) => { lineWidth = v; } },
    strokeStyle: { get: () => strokeStyle, set: (v: string) => { strokeStyle = v; } },
    textAlign: { get: () => 'left', set: () => {} },
    textBaseline: { get: () => 'alphabetic', set: () => {} },
  });
  const state = {
    get fillStyle(): string { return fillStyle; },
    get lineWidth(): number { return lineWidth; },
    get matrix(): number[] { return [...mat]; },
    get strokeStyle(): string { return strokeStyle; },
  };
  return { calls, ctx2d: ctx as unknown as CanvasRenderingContext2D, state };
}
