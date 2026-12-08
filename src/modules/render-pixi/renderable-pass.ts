import type { Container } from 'pixi.js';

import type { Renderable } from '#modules/render-canvas2d/index';
import type { SceneGraphRendererOptions } from '#modules/render-scene-graph/index';
import type { Position } from '#modules/transform/index';
import type { PixiTextureSource } from './texture-source';

import { Container as PixiContainer } from 'pixi.js';

import { RenderableDef } from '#modules/render-canvas2d/index';
import { PositionDef } from '#modules/transform/index';

/**
 * The built-in pass: one wrapper `Container` per entity carrying
 * `PositionDef + RenderableDef`. Shared sync moves the wrapper; the drawable
 * (`Graphics`, `Text` or `Sprite`) is the wrapper's one child.
 */
export function renderablePassOptions(
  _textures: PixiTextureSource | undefined,
): SceneGraphRendererOptions<Container, [Position, Renderable]> {
  return {
    create: () => new PixiContainer(),
    select: world => world.query(PositionDef, RenderableDef),
  };
}
