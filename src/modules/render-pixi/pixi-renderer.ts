import type { ComponentStoreLike } from '#component-store';
import type { EntityId } from '#entity-id';
import type { Renderable, RenderView } from '#modules/render-canvas2d/index';
import type {
  SceneGraph,
  SceneGraphRenderContext,
  SceneGraphRendererOptions,
} from '#modules/render-scene-graph/index';
import type { Position } from '#modules/transform/index';
import type { Renderer } from '#renderer';
import type { EcsWorld } from '#world';
import type { PixiTextureSource } from './texture-source';

import { Container } from 'pixi.js';

import { OpacityDef, RenderOrderDef, ScreenSpaceDef } from '#modules/render-canvas2d/index';
import { SceneGraphRenderer } from '#modules/render-scene-graph/index';
import { PositionDef, RotationDef, ScaleDef } from '#modules/transform/index';

import { renderablePassOptions } from './renderable-pass';
import { parseTint, TintDef } from './tint';

/** Anything that answers "which display object is topmost at this point": PixiJS's `app.renderer.events.rootBoundary` does. */
export interface PixiHitTester {
  hitTest: (x: number, y: number) => Container | null;
}

/** {@link PixiRenderer} options. */
export interface PixiRendererOptions {
  /**
   * What {@link PixiRenderer.entityAt} asks for the object under a point. Pass
   * `app.renderer.events.rootBoundary`; without it `entityAt` throws.
   */
  hitTester?: PixiHitTester;
  /**
   * Makes the renderer's objects hit-testable (`eventMode = 'static'`) so
   * {@link PixiRenderer.entityAt} can find them. Off by default, which keeps
   * PixiJS's event system idle.
   */
  interactive?: boolean;
  /** The container the renderer adds its world and screen layers to, usually `app.stage`. */
  stage: Container;
  /** Resolves `sprite` renderables' `atlas` + `frame` to textures. */
  textures?: PixiTextureSource;
}

/** The context a {@link PixiRenderer} syncs the scene from: the `world` and an optional camera `view`. */
export interface PixiRenderContext {
  /** When set, the world layer shows the scene through this camera transform; dropped, it returns to identity. */
  view?: RenderView;
  world: EcsWorld;
}

/** The optional components shared sync reads, resolved once per `render`. */
interface SharedStores {
  opacity: ComponentStoreLike<{ value: number }> | undefined;
  order: ComponentStoreLike<{ value: number }> | undefined;
  position: ComponentStoreLike<{ x: number; y: number }> | undefined;
  rotation: ComponentStoreLike<{ angle: number }> | undefined;
  scale: ComponentStoreLike<{ x: number; y: number }> | undefined;
  screen: ComponentStoreLike<unknown> | undefined;
  tint: ComponentStoreLike<{ color: string }> | undefined;
}

/** The pass surface `PixiRenderer` drives, whatever the pass's row type. */
interface Pass {
  dispose: (graph: SceneGraph<Container>) => void;
  render: (ctx: SceneGraphRenderContext<Container>) => void;
}

const WHITE = 0xFFFFFF;
const TINT_CACHE_LIMIT = 1024;

function resolveStores(world: EcsWorld): SharedStores {
  const find = <T>(def: { name: string }): ComponentStoreLike<T> | undefined =>
    world.getStoreByName(def.name) as ComponentStoreLike<T> | undefined;
  return {
    opacity: find(OpacityDef),
    order: find(RenderOrderDef),
    position: find(PositionDef),
    rotation: find(RotationDef),
    scale: find(ScaleDef),
    screen: find(ScreenSpaceDef),
    tint: find(TintDef),
  };
}

/**
 * Draws entities through PixiJS. The renderer keeps one display object per
 * selected entity in two layers it adds to `stage`: a world layer, moved by the
 * camera `view`, and a screen layer for entities with `ScreenSpaceDef`, which
 * stays in pixels. The consumer owns the `Application` and calls
 * `app.render()` after {@link render}.
 *
 * Every pass is a `SceneGraphRenderer`: the built-in one draws `PositionDef +
 * RenderableDef`, and {@link addPass} adds a pass that builds any PixiJS object
 * (`NineSliceSprite`, `BitmapText`, an object with filters or a mask). Each
 * frame, before a pass's own `sync`, every object takes its position
 * (`PositionDef`), rotation, scale, alpha (`OpacityDef`), `zIndex`
 * (`RenderOrderDef`), tint (`TintDef`) and layer (`ScreenSpaceDef`) from the
 * entity; a component the entity lacks puts the property back to its default
 * (position excepted: it stays where it is). Objects tied in `zIndex` draw in
 * the order they joined their layer, not in store order.
 *
 * Objects built by the built-in pass are destroyed when their entity leaves;
 * objects a custom pass built are only removed from the layer, so what `create`
 * built stays the caller's to destroy, in `remove`.
 *
 * Entity ids restart after `world.clearAll()` or `world.loadJSON(...)`; a
 * `render` with a different `world` therefore disposes every object first.
 */
export class PixiRenderer implements Renderer<PixiRenderContext> {
  private readonly builtIn: SceneGraphRenderer<Container, [Position, Renderable]>;
  private readonly graph: SceneGraph<Container>;
  private readonly hitTester: PixiHitTester | undefined;
  private readonly interactive: boolean;
  private readonly owners = new Map<Container, EntityId>();
  private readonly passes: Pass[] = [];
  readonly screenLayer: Container;
  private shared: SharedStores | undefined;
  private readonly tints = new Map<string, number>();
  private world: EcsWorld | undefined;
  readonly worldLayer: Container;

  constructor(options: PixiRendererOptions) {
    const { hitTester, interactive = false, stage, textures } = options;
    this.hitTester = hitTester;
    this.interactive = interactive;
    this.worldLayer = new Container({ label: 'ecs-world', sortableChildren: true });
    this.screenLayer = new Container({ label: 'ecs-screen', sortableChildren: true });
    stage.addChild(this.worldLayer, this.screenLayer);
    this.graph = {
      add: object => this.worldLayer.addChild(object),
      remove: (object) => {
        object.parent?.removeChild(object);
      },
    };
    this.builtIn = this.createPass(renderablePassOptions(textures), true);
  }

  /**
   * Add a pass that draws the entities `select` yields with any PixiJS object
   * `create` builds, and return it: its `get(id)` finds that pass's object. The
   * object gets the shared sync described on {@link PixiRenderer} before
   * `sync` runs. `remove` runs once the object leaves its layer; the renderer
   * never destroys it.
   */
  addPass<TObject extends Container, TRow extends unknown[] = unknown[]>(
    options: SceneGraphRendererOptions<TObject, TRow>,
  ): SceneGraphRenderer<TObject, TRow> {
    return this.createPass(options, false);
  }

  private applyView(view: RenderView | undefined): void {
    const zoom = view?.zoom ?? 1;
    this.worldLayer.scale.set(zoom);
    this.worldLayer.position.set(view ? -view.x * zoom : 0, view ? -view.y * zoom : 0);
  }

  private createPass<TObject extends Container, TRow extends unknown[]>(
    options: SceneGraphRendererOptions<TObject, TRow>,
    ownsObjects: boolean,
  ): SceneGraphRenderer<TObject, TRow> {
    const { create, remove, sync } = options;
    const pass = new SceneGraphRenderer<TObject, TRow>({
      select: options.select,
      create: (entry, world) => {
        const object = create(entry, world);
        this.owners.set(object, entry[0]);
        // `create` may already have chosen a mode (say 'none' for a click-through object): only PixiJS's default is replaced.
        if (this.interactive && (!object.eventMode || object.eventMode === 'passive'))
          object.eventMode = 'static';
        return object;
      },
      remove: (object, id, world) => {
        this.owners.delete(object);
        remove?.(object, id, world);
        if (ownsObjects)
          object.destroy({ children: true });
      },
      sync: (object, entry, world) => {
        this.syncShared(object, entry[0]);
        sync?.(object, entry, world);
      },
    });
    this.passes.push(pass);
    return pass;
  }

  /**
   * Remove every pass's objects from the layers (destroying the built-in
   * pass's, calling each custom pass's `remove`) and forget them. The next
   * `render` rebuilds what is still selected; the two layers stay in the stage.
   */
  dispose(): void {
    for (const pass of this.passes)
      pass.dispose(this.graph);
    this.owners.clear();
  }

  /**
   * The entity whose object, or a child of it, is topmost at `(x, y)` in PixiJS
   * screen coordinates, or `null` on a miss or when `interactive` is off. Throws
   * when no `hitTester` was given. Like `render-dom`'s `entityAtPoint` it answers
   * an id or `null`, but takes the renderer's coordinates, not client ones.
   */
  entityAt(x: number, y: number): EntityId | null {
    if (this.hitTester === undefined)
      throw new Error('PixiRenderer.entityAt needs the `hitTester` option (for example app.renderer.events.rootBoundary)');
    if (!this.interactive)
      return null;
    let node: Container | null | undefined = this.hitTester.hitTest(x, y);
    while (node) {
      const id = this.owners.get(node);
      if (id !== undefined)
        return id;
      node = node.parent;
    }
    return null;
  }

  /** The object the built-in `RenderableDef` pass holds for `entityId`, if it was selected on the last `render`. */
  get(entityId: EntityId): Container | undefined {
    return this.builtIn.get(entityId);
  }

  render({ view, world }: PixiRenderContext): void {
    if (this.world !== undefined && this.world !== world)
      this.dispose();
    this.world = world;
    this.shared = resolveStores(world);
    this.applyView(view);
    for (const pass of this.passes)
      pass.render({ graph: this.graph, world });
  }

  private syncShared(object: Container, id: EntityId): void {
    const stores = this.shared;
    if (stores === undefined)
      return;
    const position = stores.position?.get(id);
    if (position)
      object.position.set(position.x, position.y);
    object.rotation = stores.rotation?.get(id)?.angle ?? 0;
    const scale = stores.scale?.get(id);
    object.scale.set(scale?.x ?? 1, scale?.y ?? 1);
    object.alpha = stores.opacity?.get(id)?.value ?? 1;
    object.zIndex = stores.order?.get(id)?.value ?? 0;
    const tint = stores.tint?.get(id);
    object.tint = tint ? this.tintNumber(tint.color) : WHITE;
    const layer = stores.screen?.has(id) ? this.screenLayer : this.worldLayer;
    if (object.parent !== layer)
      layer.addChild(object);
  }

  /** Parsed colours are cached: a tint is usually one of a few strings shared by many entities. */
  private tintNumber(color: string): number {
    let value = this.tints.get(color);
    if (value === undefined) {
      value = parseTint(color) ?? WHITE;
      if (this.tints.size >= TINT_CACHE_LIMIT)
        this.tints.clear();
      this.tints.set(color, value);
    }
    return value;
  }
}
