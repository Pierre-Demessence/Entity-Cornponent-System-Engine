import type { ComponentDef } from '#index';

import { Color } from 'pixi.js';

import { asObject, asString } from '#validation';

/**
 * Per-entity tint: a CSS colour string multiplied into the object's colours
 * (white leaves them unchanged). Any form PixiJS reads works: a name, `#rgb`,
 * `#rrggbb`, `rgb(...)` or `hsl(...)`. Only `PixiRenderer` reads it; Canvas 2D
 * ignores it.
 */
export interface Tint { color: string }

/** The 24-bit number for a colour string, or `undefined` when PixiJS cannot read it. */
export function parseTint(color: string): number | undefined {
  try {
    return new Color(color).toNumber();
  }
  catch {
    return undefined;
  }
}

function validate(raw: unknown, label: string): Tint {
  const obj = asObject(raw, label);
  const color = asString(obj.color, `${label}.color`);
  if (parseTint(color) === undefined)
    throw new Error(`${label}.color: expected a CSS colour, got "${color}"`);
  return { color };
}

/** The `Tint` component: `{ color }`, validated as a CSS colour when deserialized. */
export const TintDef: ComponentDef<Tint> = {
  name: 'tint',
  deserialize: validate,
  serialize(v: Tint): unknown { return { color: v.color }; },
};
