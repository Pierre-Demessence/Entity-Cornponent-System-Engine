# `@pierre/ecs/modules/debug`

Debug drawing for development: record lines, circles, boxes and text from
anywhere in your systems, then draw them over the scene. Nothing is recorded in
a production build.

## Dependencies

- **Core and the point types.** `Gizmos` records plain numbers; the one other
  module it imports is `@pierre/ecs/modules/math`, for the `Vec2` and `Vec3`
  types its calls take.
- **`@pierre/ecs/modules/render-canvas2d`.** `drawGizmos` takes its `RenderView`
  type, so the gizmos land on the same pixels as the scene.
- **`@pierre/ecs/modules/stats`.** The debug panel draws its frame readout
  and graph with `drawStatsOverlay`.
- **`@pierre/ecs/modules/transform` and `@pierre/ecs/modules/collision`.**
  `drawColliderShapes` reads `PositionDef`, `ShapeAabbDef` and `ShapeCircleDef`.
- **`@pierre/ecs/modules/transform-3d` and `@pierre/ecs/modules/collision-3d`.**
  `drawColliderShapes3` reads `Position3DDef`, `ShapeAabb3Def` and
  `ShapeSphere3Def`.

## Recording shapes

```ts
import { Gizmos } from '@pierre/ecs/modules/debug';

const gizmos = new Gizmos();

gizmos.line({ x: 0, y: 0 }, { x: 100, y: 40 }, { color: '#ff4444' });
gizmos.circle({ x: 50, y: 50 }, 12, { group: 'ai' });
gizmos.text({ x: 50, y: 30 }, 'target', { durationMs: 2000 });
```

Every call takes a trailing style, `{ color?, durationMs?, group? }`. `color` is
a CSS hex string (`#rgb`, `#rgba`, `#rrggbb` or `#rrggbbaa`); any other string
throws. Points are plain `{ x, y }` objects and are copied, so a vector you
reuse each frame is safe to pass.

| Call | Draws |
| --- | --- |
| `line(a, b)`, `ray(origin, direction)`, `arrow(a, b)` | A segment; a ray is as long as its direction; an arrow has a head at `b`. |
| `rect({ x, y, w, h })` | A box outline, top-left at `x`, `y`. |
| `circle(center, radius)`, `arc(center, radius, start, end)` | A circle, or the part of it between two angles in radians (from +x toward +y). |
| `capsule(a, b, radius)` | A pill around the segment `a`–`b`. |
| `polyline(points, closed?)` | A path through the points. |
| `point(p, size?)` | A filled square, `size` base units wide (default 4). |
| `axes(origin, size?, rotation?)` | Two arrows, +x red and +y green. |
| `text(p, text)` | A label, 12 px in base units. |
| `grid(origin, cols, rows, cell)` | A grid of cells. |
| `line3`, `ray3`, `arrow3`, `box3({ center, half })`, `sphere3`, `point3`, `axes3` | The 3D versions, for renderers fed by [`toLineBuffers`](#other-renderers). |
| `lineBuffers({ vertices, colors }, { dims })` | Raw line-list buffers with a colour per vertex; the buffers are copied. See [Physics](#physics). |

### Lifetime

A shape recorded without `durationMs` lasts from the call to the next
`advance(dtMs)`, so it can be drawn any number of times in between. With
`durationMs` it stays until that much time has passed. Call `advance` once per
frame, before the frame's calls.

```ts
scheduler.add({
  name: 'debug-gizmos',
  run: (ctx) => {
    gizmos.advance(ctx.dtMs);
    gizmos.circle(player, 24);
  },
});
```

`clear()` drops everything. `entries` lists what is recorded, in call order.

### Groups and switches

`group` names a set of shapes (default `'default'`). `setGroupEnabled(group,
false)` stops recording that group, `isGroupEnabled(group)` reads the switch, and
`groups()` lists every group recorded or switched so far. Setting `enabled` to
`false` stops all recording. `isGroupEnabled` is `false` for every group while
`enabled` is `false`, so guard expensive work with it:

```ts
if (gizmos.isGroupEnabled('ai'))
  for (const path of paths) gizmos.polyline(path, false, { group: 'ai' });
```

A `Gizmos` holds at most 20,000 shapes and 200,000 raw segments; a call past
either records nothing, and logs one warning in a development build.

## Drawing on a Canvas2D

```ts
import { drawGizmos } from '@pierre/ecs/modules/debug';

renderer.render({ ctx2d, view, world });
drawGizmos(ctx2d, gizmos, view);
```

Pass the same `view` the scene was drawn with and a world point lands on the
same pixel as `Canvas2DRenderer` puts it. Line widths, point sizes and text keep
one size in the context's base units at any zoom. `drawGizmos` leaves the
context's state as it found it, and skips 3D shapes. Raw line buffers are drawn
with one path per colour.

## Collider outlines

```ts
import { drawColliderShapes } from '@pierre/ecs/modules/debug';

scheduler.add({ name: 'debug-colliders', run: ctx => drawColliderShapes(gizmos, ctx.world) });
```

`drawColliderShapes(gizmos, world)` outlines every entity with `PositionDef` and
`ShapeAabbDef` (top-left at the position) or `ShapeCircleDef` (centred on it), in
the `'colliders'` group. `drawColliderShapes3` does the same for `Position3DDef`
with `ShapeAabb3Def` (centred, full extents) and `ShapeSphere3Def`. Entities
without a position, and components the world never registered, are skipped.

## Physics

`world.debugRender()` of a Rapier world returns line-list buffers in game units,
which `lineBuffers` takes as they are. Feed it from a system that runs after the
physics step, only while its group is on:

```ts
scheduler.add({
  name: 'debug-physics',
  runAfter: ['physics'],
  run: () => {
    if (!gizmos.isGroupEnabled('physics'))
      return;
    const { vertices, colors } = physics.world.debugRender();
    gizmos.lineBuffers({ vertices, colors }, { dims: 2, group: 'physics' });
  },
});
```

`lineBuffers` throws when the buffers' lengths do not fit `dims`, even while
recording is off; when recording is off or the group is off it copies nothing.
For a 3D Rapier build, pass `dims: 3`; a 2D canvas drawer skips those buffers, so
draw them with [`toLineBuffers(3)`](#other-renderers). Rapier's JavaScript
`debugRender` takes no mode flags, so contacts are not drawn.

## Other renderers

`toLineBuffers(dims)` returns every recorded shape as `{ vertices, colors }`:
`dims` floats per vertex, four RGBA floats from 0 to 1 per vertex, every two
vertices one segment. Circles, arcs, capsules and spheres become 32-segment
outlines, a 2D shape sits at z = 0 in 3D, a 3D shape loses its z in 2D, and text
is left out. Rebuild the buffers when `entries` changes, usually once per frame.

```ts
// three.js: one LineSegments object, refreshed each frame. A colour
// attribute of four floats makes the lines honour each vertex's alpha.
const { vertices, colors } = gizmos.toLineBuffers(3);
geometry.setAttribute('position', new THREE.BufferAttribute(vertices, 3));
geometry.setAttribute('color', new THREE.BufferAttribute(colors, 4));
const lines = new THREE.LineSegments(geometry, new THREE.LineBasicMaterial({ transparent: true, vertexColors: true }));
```

```ts
// Pixi: one Graphics, redrawn each frame. An array of four 0-1 floats is a
// Pixi colour, alpha included.
const { vertices, colors } = gizmos.toLineBuffers(2);
graphics.clear();
for (let s = 0; s < vertices.length / 4; s++) {
  const v = s * 4;
  const c = s * 8;
  graphics
    .moveTo(vertices[v], vertices[v + 1])
    .lineTo(vertices[v + 2], vertices[v + 3])
    .stroke({ color: [colors[c], colors[c + 1], colors[c + 2], colors[c + 3]], width: 1 });
}
```

## Keep it out of production

`Gizmos` records nothing in a production build: `enabled` defaults to
`import.meta.env.DEV`, so each call is a single check. To leave the module's
code out of the bundle too, import it only in development:

```ts
if (import.meta.env.DEV) {
  const { Gizmos, drawGizmos } = await import('@pierre/ecs/modules/debug');
  // Build the gizmos and hook drawGizmos into your render function here.
}
```

The bundler removes the branch and the module with it. Pass `enabled: true` to
keep recording in a production build.
