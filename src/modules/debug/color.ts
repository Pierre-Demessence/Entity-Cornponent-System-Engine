/** A colour as red, green, blue and alpha floats from 0 to 1. */
export type Rgba = readonly [r: number, g: number, b: number, a: number];

const HEX = /^#(?:[0-9a-f]{3,4}|[0-9a-f]{6}|[0-9a-f]{8})$/i;
const parsed = new Map<string, Rgba>();

/**
 * Read a CSS hex colour (`#rgb`, `#rgba`, `#rrggbb` or `#rrggbbaa`) into RGBA
 * floats. Any other string throws.
 */
export function parseColor(css: string): Rgba {
  const cached = parsed.get(css);
  if (cached)
    return cached;
  if (!HEX.test(css))
    throw new Error(`Gizmo colour "${css}" is not a CSS hex colour (#rgb, #rgba, #rrggbb or #rrggbbaa)`);
  const digits = css.slice(1);
  const wide = digits.length <= 4;
  const step = wide ? 1 : 2;
  const channel = (i: number): number => {
    const part = digits.slice(i * step, i * step + step);
    return Number.parseInt(wide ? part + part : part, 16) / 255;
  };
  const rgba: Rgba = [channel(0), channel(1), channel(2), digits.length === 4 || digits.length === 8 ? channel(3) : 1];
  parsed.set(css, rgba);
  return rgba;
}

/** The `rgba(…)` string a canvas context accepts for four 0–1 floats read from `source` at `offset`. */
export function toCssColor(source: ArrayLike<number>, offset = 0): string {
  const byte = (i: number): number => Math.round((source[offset + i] ?? 0) * 255);
  const alpha = Math.round((source[offset + 3] ?? 1) * 1000) / 1000;
  return `rgba(${byte(0)},${byte(1)},${byte(2)},${alpha})`;
}
