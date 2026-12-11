# Decisions

Non-obvious decisions: what was decided, why, and what was rejected. A later
"should we build X?" or "why is it like this?" gets an answer here instead of a
re-litigation. Open work is in [backlog.md](backlog.md).

## Engine architecture

### Hybrid component storage, inferred from the schema

All-numeric components (every field `'number'` or a typed kind) are stored
columnar — typed-array columns indexed by a dense slot, with a paged sparse set
mapping ids to slots ([`src/column-store.ts`](../src/column-store.ts)). Any other
component, and any hand-written `ComponentDef` with custom
`serialize`/`deserialize`, stays an object in a `Map`. The engine picks the
layout from the schema; consumers never choose it, and there is one `PositionDef`,
not a `PositionSoADef` beside it.

- **Why two layouts:** a string or nested object cannot live in a `Float32Array`,
  so the object store remains only for components that cannot be columnized.
- **Why `get()` still returns a mutable object:** every consumer mutates
  components in place (`pos.x += vx * dt`). A columnar `get` returns a cached
  write-through view so that idiom keeps working; the fast path is the opt-in
  `column()` / `slotOf()` API.
- **Rejected:** a storage dial on the component def (duplicates definitions);
  columnar-only storage (cannot hold non-numeric data).
- **Not reached by this model:** gather-free multi-component iteration, which
  needs archetype tables (backlog: core 3.5).

### Scenes share the game's world

`modules/scene` is a stack of hook bundles (`enter`, `exit`, `cover`, `uncover`)
over the game's one world and scheduler, not a world per scene. Systems opt in
with `runIf: () => scenes.isUpdating('level')`; a scene's entities are tied to it
with `SceneScopedDef` and destroyed when it exits. A scene that needs a new world
builds it in `enter` and tells the stack through `getWorld`.

- **Why:** every example runs one world and one scheduler and gated systems on a
  phase string or a `dead` flag; the stack replaces that flag. Both consumers fit
  (pacman's pause over a frozen level; roguelike's per-floor world swap).
- **Rejected:** a world and scheduler per scene, as in Phaser: it duplicates
  registration of every component and system for each screen, and the pause menu
  over a live level then needs two worlds drawn together.
- **Revisit when:** a game needs two scenes updating different worlds at once.

### Task parallelism and data parallelism are separate tools

`modules/worker-pool` offloads whole jobs to workers by message passing
(pathfinding solves, generation, planning, decoding): the copy is small next to
the compute, it needs no cross-origin isolation, and it is the only option for
non-numeric work. Data parallelism — one operation over a large shared column —
needs `SharedArrayBuffer`-backed columns (`ColumnStore { shared: true }`) and
is proven only in `examples/parallel-kernel` (backlog: `modules/parallel`).

- **Rejected:** message-passing workers for the per-tick ECS loop — the copy
  cost dominates.

### Archetype bucket placement is committed lazily, not through a spawn API

`ArchetypeIndex` updates an entity's signature on every component or tag change
but moves it between buckets only at the next read of bucket state (`version`,
`selectBuckets`, `matching`). `createEntity` plus N `set`s, `spawn`, command
flushes, `loadJSON` and `destroyEntity` then cost one move each, and no bucket
(or `structuralVersion` bump that makes every query re-select) is created for a
signature the entity only passed through. Flecs defers table moves the same way.

- **Rejected:** a bundle API (`world.spawnWith(...)`, a builder, Bevy-style
  bundles) — it only fixes callers migrated to it, while the lazy commit fixes
  every existing call pattern with no public change. A bundle API can still be
  added for ergonomics; the move cost no longer needs it.

### 3D is a set of sibling modules, not a `z` on the 2D stack

3D ships as parallel modules (`transform-3d`, `motion-3d`, `collision-3d`,
`kinematics-3d`, `camera-3d`) beside the 2D ones.

- `PositionDef` gets no `z`: it would break `HashGrid2D`, every 2D query and
  the 2D contract.
- `PositionDef` is not renamed `Position2DDef` pre-emptively; only if mixed
  2D/3D games prove the name ambiguous.
- Spatial indexing is dimension-agnostic: `SpatialStructure<TPos>` and
  `world.enableSpatial` / `world.move` are generic in the position shape, and
  `HashGrid3D` is one more backend in `modules/spatial`.

### `EntityId | undefined` instead of a null-entity sentinel

Bevy's `Entity::PLACEHOLDER`, Unity's `Entity.Null` and EnTT's `entt::null`
exist because their languages lack a cheap optional. In TypeScript,
`EntityId | undefined` is the idiom — `pileTop`, `pileOf` and `query().first()`
already return it — and a sentinel would be a second, weaker spelling of "no
entity" that type-checks as a real id.

### No 1D simplex noise, no 1D cellular noise, no 1D domain warp

The simplex construction degenerates in 1D to a gradient noise
indistinguishable in shape from `perlin1D`, so shipping both would be two names
for one behaviour. No reference noise library (Godot `FastNoiseLite`, noise-rs,
Unity.Mathematics) ships 1D cellular, or a 1D domain warp, and a 1D cell field
is a row of random spans that `perlin1D` crossings or `valueNoise1D` steps
already cover; the README gives only that practical reason.

### Ridged noise follows FastNoiseLite, not Musgrave

`ridged*` per octave is `1 − 2|source|`, with `weightedStrength` for the
crest-gathered detail, as Godot's `FastNoiseLite` does. Musgrave's ridged
multifractal (noise-rs `RidgedMulti`) squares the crest and feeds a running
`offset` / `attenuation` weight through the octaves; the extra knobs buy little
over `weightedStrength`, and FastNoiseLite's form keeps the result inside
`[-1, 1]` by the same absolute-amplitude normalization `fbm` uses. Billow and
hybrid multifractals are declined for the same reason: a billow is
`-ridged(…)`.

### Domain warp returns a point; it does not wrap a sampler

`domainWarp2D` / `domainWarp3D` return the warped coordinates instead of taking
a sampler and returning a warped one. A point composes with every sampler
(`fbm`, `ridged`, `cellular`, a hand-written one) and with many reads of one
warp, where a wrapper would have to be rebuilt per sampler and could not share
the warp between, say, a height field and a moisture field. The optional `out`
target keeps a hot loop allocation-free. Godot's `domain_warp_type` is not
mirrored: the warp's `source` option picks the displacement field instead.

### Faster columnar view construction (prototype-accessor flyweight) — declined

A columnar store's `get(id)` builds a write-through view with
`Object.defineProperties` once per entity and caches it until the row is
deleted. A shared prototype with column-backed accessors would be cheaper but
**not own-enumerable**, so it silently breaks `{ ...view }` and
`Object.keys(view)`, which consumers rely on; codegen'd own accessors via
`new Function` cost complexity and CSP-friendliness for a one-time-per-entity
saving. Hot loops use the `column()` / `slotOf()` fast path instead.

### Entity hierarchy with full transform propagation — declined

Bevy-style `Parent(Entity)` / `Children` with recursive N-level transform
propagation bakes dirty tracking, cycle guards and lifetime-cascade rules into
every game whether it uses them or not. The follow/carrier slice covers the
observed demand and ships as `modules/attach`. Revisit only if a prototype needs
deep parent chains.

### Entity pooling via inactive rows — superseded

Pooling was sketched as "stores mark rows inactive on recycle, and queries skip
inactive entries". Generational id recycling solves the problem instead:
destroyed ids are reused behind a generation check, which bounds the id space
and the column store's sparse pages, and the column store's swap-remove delete
is already allocation-free. Inactive rows would add a liveness check to every
query pass for no remaining gain.

### Plugin sandboxing — declined

`world.use(plugin)` runs a plugin's `build(world)` as ordinary trusted code.
Meaningful JS sandboxing needs iframes, workers or realms, which a library
cannot impose without dictating the host, and no major engine sandboxes plugin
code (Bevy, Unity and Godot all run it trusted). A game that loads untrusted
content isolates it at its own boundary. Revisit only if the engine targets an
untrusted-mod platform.

### Discrete game logic is plain data first, components second

A module that models discrete game state (a pile of cards, a turn order) ships
its core as JSON-safe values plus functions over them; the ECS component and
any world-aware helpers are a thin wrapper over that core. `modules/timer` is
the model: `Timer` is a plain struct that `modules/cooldown` and
`modules/lifetime` wrap as components.

- **Why:** turn-based consumers keep their whole game state outside the world
  (BoardGames). Undo is an array of earlier states, a save is
  `JSON.stringify(state)`, rules are tested without a world, and a computer
  opponent's look-ahead search copies thousands of states per move — cheap for
  plain data, impractical for a world snapshot.
- **Plain helpers mutate in place,** like `shuffle` and `tickTimer`. A consumer
  with immutable rules copies the state once per move and edits the copy, so
  helpers that returned new arrays would add a copy per call.
- **Not covered:** real-time per-entity behaviour (`motion`, `kinematics`,
  `lifetime`), whose state belongs on the entities it moves.
- **Rejected:** world-only logic modules, which force world serialization into
  undo and saves; immutable helpers that return fresh values.

### Standard libraries are wrapped by adapter modules, not rebuilt

GPU 2D drawing comes from PixiJS (`modules/render-pixi`), rigid-body physics
from Rapier (`modules/physics-rapier`, `-3d`) and 3D drawing from three.js
(`modules/render-three`). Each adapter module wraps one library, declared as an
optional peer dependency, so core and every other module stay dependency-free
and a game installs only the libraries it uses.

- **Why:** a GPU 2D renderer (batching, filters, text) and a rigid-body solver
  (stability, joints, determinism) are large ongoing commitments these
  libraries already meet; the engine's value is the ECS and the modules around
  it.
- **Rejected:** an own WebGL / WebGPU renderer, 2D or 3D; an own solver, or
  `planck.js` (2D only); Babylon.js or PlayCanvas as a second 3D backend;
  adapters for Phaser or Construct, which own the loop, scenes and physics and
  would run a second world beside the ECS.

### Adapter modules type their library structurally

`modules/physics-rapier` declares `RapierApi2D` (and `physics-rapier-3d`
`RapierApi3D`), a type of only the Rapier members it calls, and imports nothing
from `@dimforge/*`. A game passes in its own initialized Rapier namespace; `RapierPhysics<R extends RapierApi2D>` keeps
that namespace's type, so `world`, `body(id)` and the other escape hatches carry
the full Rapier API of the build the game chose. A compile test pins
`typeof import('@dimforge/rapier2d-compat')` to the structural type.

- **Why:** a type import written in the engine's source resolves from the
  engine's folder, so a game that links the engine by `file:` and does not
  install the library there fails to type-check (tried). The plain and
  `-compat` packages also ship classes that are not assignable to each other,
  so one imported type would fit only one of them; a structural type fits any
  build (`-compat`, `-simd`, `-deterministic`). Only plain `@dimforge/rapier2d`
  was checked outside the repo, once, by hand.
- **Cost:** the structural type is written by hand and grows with each Rapier
  member the module starts to call; the compile test catches a drift against
  `-compat`, and an architecture rule keeps `@dimforge` strings out of the
  module's shipped code.
- **Rejected:** `import type` from `@dimforge/rapier2d-compat` (breaks the
  `file:` consumer, and ties the module to one build).

`modules/render-three` follows the same rule with `ThreeCamera` and
`ThreeRenderer`, pinned by a compile test against the real `THREE.*` classes.
It differs from `modules/render-pixi`, which imports `pixi.js` at runtime to
build its display objects: render-three only calls methods on a camera and a
renderer the game already made, so it has no runtime import of `three` at all.

### Rapier 3D is a copy of the 2D module, not a shared core

`modules/physics-rapier-3d` is the 2D module copied file by file and changed
where the dimension changes, as every other 3D module is a sibling of its 2D
one ([3D is a set of sibling modules](#3d-is-a-set-of-sibling-modules-not-a-z-on-the-2d-stack)).
Nearly every method of `RapierPhysics` carries a pose, a vector or a rotation,
so a shared core would be generic over all three and read worse than two plain
modules.

- **Cost:** a fix to the reconcile, write-back, joint or query code lands twice.
  Port it in the same change, and keep the two test suites' titles in step: a
  scratch comparison of `vitest list` titles (swapping `3D`, `sphere` for
  `circle`, `rotation` for `angle`) found every 2D title matched in the 3D suite.
- **Rejected:** a generic `RapierPhysics<Dim>` core with a 2D and a 3D skin.

### The canvas is the game area; renderers stay unaware of the viewport

`modules/viewport` sizes the canvas to the game area only: letterbox bars are
the parent's background, and the canvas's own rect drives `projectPointer`. A
renderer never imports the viewport. The consumer applies its numbers: Canvas 2D
starts each frame with `ctx.setTransform(vp.resolution, …)` and draws in game
units (`Canvas2DRenderer` culls by the context's scale for that reason), Pixi
gets `renderer.resize(vp.width, vp.height, vp.resolution)` with `autoDensity`
off, three.js gets `resizeThreeRenderer(renderer, vp, { updateStyle: false })`.

- **Why:** a camera, a HUD or a second canvas needs the game area to be the
  canvas, not a letterboxed region inside a larger one; keeping renderers
  unaware means one viewport serves all of them and every renderer module
  stays usable without it.
- **Left out:** Godot's distorting `ignore` stretch (it stretches pixels and
  skews pointer axes); min/max size clamps (the parent's CSS does it);
  fullscreen (the page chooses which element goes fullscreen, and the viewport
  follows the size change).
- **Rejected:** the viewport owning a context or a renderer (couples it to one
  library); a wrapper element the viewport creates (the parent already has a
  size and a position).

### Camera flash and fade ease per kind on the system, not per effect

`CameraWash` is plain data on the camera entity, so it saves and loads like any
component. An easing function is not data, so the curve is a
`makeCameraWashSystem` option for each of flash, fade-in and fade-out (the shape
of the particle system's `fadeEasing`); duration, colour and intensity are per
call.

- **Why:** a per-effect curve would have to be dropped on save, or named through
  a registry of the 31 curves in `modules/easing`.
- **Rejected:** a curve field on the component that serializes to nothing (a
  restored wash silently changes curve); an easing-name registry in `camera`.
- **Revisit when:** a game needs two flashes with different curves on one camera.

### Pixi-only effects are code, not components

`modules/render-pixi` draws `PositionDef + RenderableDef` unchanged, so one
scene runs on either renderer. Filters, masks, `NineSliceSprite` and
`BitmapText` are not components: they come from a custom pass's `create`
(`PixiRenderer.addPass`), which gets the same transform, alpha, order, layer and
tint sync as the built-in pass. Only `TintDef` is data.

- **Why:** a filter or a mask holds GPU objects and a nine-slice or bitmap font
  needs setup that a serializable component cannot carry; saving a world must
  not need a renderer. Tint is one validated colour string, as in Unity, Godot,
  Phaser and Bevy, and Canvas 2D ignores it.
- **Rejected:** `FilterDef` / `MaskDef` / `NineSliceDef` components (they would
  tie saved data to one renderer and a Pixi version); a Pixi-specific field on
  `RenderableDef` (core data would name a library).
- **Known differences from Canvas 2D:** a newline in `text` breaks the line in
  Pixi only, and a text with both fill and stroke draws the stroke under the
  fill (Canvas 2D draws it over). Both are in the module README.

### Voxel block rules are callbacks, not a block registry

`modules/voxel` stores plain integer ids and never learns what a block is.
Solidity is an `isSolid(x, y, z)` callback (ray walk and box sweep) and mesh
visibility a `visibility(id)` callback (`'empty' | 'translucent' | 'opaque'`,
default: `0` empty, anything else opaque). The game decides, per call, what
counts as solid, which also keeps map limits (a bounded world, solid walls and
floor, open sky) in the game instead of in the grid.

- **Why:** the module stays genre-neutral and has no per-id table to keep in
  step with the game's own block definitions; minecraft's `collidesAt` and
  `pickableAt` differ on purpose (walls are solid to the body, the outside is
  air to the ray), which a single per-id flag could not express.
- **Rejected:** a block registry (id → solid / opaque / texture) owned by the
  module: it would duplicate the game's block table and fix one meaning of
  "solid" for every query.

### The chunk streamer owns load order and its own job cap; data and meshes are two streamers

`modules/chunk-streaming` picks the chunks to load (nearest source first, ties
by coordinate) and never has more than `maxInFlight` jobs running or settled
but unapplied. The worker pool behind `load` therefore keeps an empty queue and
has no priority or abort. A chunk's data and its mesh are separate streamers:
the mesh streamer's `ready` waits for the nine data chunks its padded box
reads, and a version scan re-runs a mesh when an edit moved the grid.

- **Why:** ordering and the cap are the same rule for every consumer, and
  keeping them in the streamer lets a pool stay a plain FIFO. Separate radii and
  caps let an edit's re-mesh run on its own worker while generation fills the
  others.
- **Rejected:** a priority and abort API on the worker pool (backlog, until a
  consumer queues mixed urgency), and one streamer whose value is data plus
  mesh (it would load a chunk's data only when its neighbours' data is also
  wanted, and hold meshes and grid data to one radius).

### Block LOD seams are open sides, not transition meshes

Where two levels of detail meet, the finer chunk is meshed with the border side
listed in `emptySides`: the cells along it draw their faces toward it, which
makes vertical walls on the border, and coarse nodes are meshed from an array
source with every side open. Both sides of a level change are open, since a
coarse surface can sit higher or lower than the fine one.

- **Why:** on a solid heightfield a wall sits inside the other area's ground
  except where the surface steps, where it is the step's real face, so no
  neighbour data and no per-pair mesh variants are needed. Distant Horizons
  closes cracks the same way.
- **Cost:** a cave or overhang crossing a coarse border is walled off (seen only
  from far), and a crack can show for the frames between a neighbour's swap and
  a level-0 chunk's re-mesh.
- **Rejected:** transition meshes (Transvoxel-style cells for each level pair
  and side: a variant per case, which godot_voxel's blocky meshers support
  only in a limited way); skirts (bevy_voxel_world's example), which only hang down from one
  side while both sides of a level change can be the higher one.

### Far terrain is generated in full and downsampled, not generated coarse

A coarse node in minecraft generates each chunk it covers with `generateChunk`,
downsamples it chunk by chunk and meshes the result, so far terrain is the near
terrain at lower resolution and nothing pops when a level changes.

- **Why:** a separate coarse generator (godot_voxel's `lod` argument) would
  produce terrain that differs from the downsampled near terrain at every ring.
  The cost is acceptable: `generateChunk` takes 5.6 ms, and filling to 1,024
  blocks generates about 13,000 chunks, which about 15 coarse workers do in
  about 5 s on a 32-thread machine (24 s on 3 workers, 73 s on one core).
- **Rejected:** a coarse generator sampling the noise at `2^level` spacing.

### Downsampling keeps a cell when half its group is filled

`downsampleVoxels` makes a 2×2×2 group non-empty when at least half its cells
are, with the most common non-empty id of the upper layer (the lower layer when
the upper one is empty).

- **Why:** the coarse surface is then on average as high as the real one. An
  "any solid" rule raises it by up to `2^level − 1` blocks and turns forests
  into plateaus at 8×. The upper layer picks the block seen from above (grass
  over dirt), as Distant Horizons' top-block colour does.
- **Cost:** a feature thinner than half a coarse cell (a one-block bridge, a
  lone trunk) disappears at that level.
- **Rejected:** "any solid" and "all solid" groups.

### Light is stored beside the grid, with unlit chunks passing no light

`VoxelLight` keeps one byte per cell (`sky << 4 | block`) per lit chunk, in its
own store with its own versions, and treats every chunk that is not lit as solid
opaque. The store therefore always equals one flood fill over the lit chunks
alone, which is exact after any add, remove or edit and has one reference to
test against. A chunk's light is final once its 8 neighbours are lit; unloading a
chunk darkens its neighbours' border cells until it loads again.

- **Why:** a game scales sky light at draw time (day and night) without
  relighting, and a chunk that streams in later only adds light, which cannot
  lower what the lit chunks already hold.
- **Rejected:** light packed into the grid's cells (a light change would version
  the grid and re-mesh chunks whose data did not change); unlit chunks as open
  sky or as air (the store would then depend on load order, and a later load
  would have to remove light).

### One opacity per id covers both light channels

`opacity(id)` (0 to 15) gives what a cell takes from the light that crosses it:
`max(1, opacity)` from either channel, and opacity 0 only for the undimmed sky
falling straight down. Leaves and water are opacity 1, glass and air 0, stone 15,
which reproduces Minecraft Java's rules.

- **Why:** the callback stays one number per id, like `visibility`.
- **Rejected:** separate sky and block opacities, and a transmission flag per
  id, which no block game the engine follows needs.

### Timeline tracks are objects on a small seam, not a clip list

`modules/timeline` owns one clock and a list of tracks; a track is an object
with `play(fromMs, toMs, fresh, direction)` and `seek(toMs)` (plus `muted` and
`endMs()`). The cue, span, tween and nested-timeline tracks are built on that
seam, and a game writes its own (a camera mode, a dialogue runner) on it. The
timeline splits a tick into continuous stretches, one per pass, and hands each
unmuted track the stretches; a jump (silent seek, loop restart) gets `seek`.

- **Why:** the kinds of clip differ in what a crossing means: a cue fires once,
  a span enters, updates and exits, a tween writes a value, a nested timeline
  plays a child. A flat `{ startMs, durationMs, track }` list would have to
  know every kind. `direction` is an argument because a zero-length stretch
  (a cue at the playhead on a fresh timeline) has no `from` to `to` sign to
  derive it from.
- **Rejected:** a flat clip list with per-kind adapters; per-clip speed and
  start offset (a tween clip's sequence sets its own pace and a span clip gets
  local time to scale); blending overlapping tween clips (the latest-starting
  clip wins, as in Godot and GSAP).

### A long timeline tick skips whole passes without replaying their cues

A tick that spans several whole passes of a repeating timeline plays the
partial passes at both ends and skips the ones between: no cues, no span
calls, as `modules/tween` skips whole legs. A tick runner does not clamp
`dtMs`, and a long stall on a one-second loop would otherwise fire thousands of
cues.

- **Rejected:** firing every pass's cues; a game that must see each one ticks in
  smaller steps.

### The profiler is a scheduler hook, not a wrapper per system

`Scheduler.setProfiler({ begin, end })` is called around each system that runs,
so `modules/debug` times systems added after it was attached and costs one null
check per system when unset. The module's `SystemProfiler` implements it.

- **Why:** wrapping each system at `add` time would miss later additions and
  change what `scheduler.order` and the system objects are; a hook leaves both
  alone. Loops that call `shouldRun` themselves are not timed (documented in
  `src/scheduler.md`).
- **Rejected:** a timing wrapper per system, and a profiler built into the
  scheduler: the scheduler would own a clock and a ring buffer that only a dev
  tool wants.

### LDtk is one importer module, and its layers are stored bottom-first

`modules/ldtk` holds the parser, the atlas builder and the spawner together, as
`bevy_ecs_ldtk` does, and `modules/tilemap` stays Tiled-shaped. LDtk places a
tile by pixel and stacks several per cell, where `tilemap` holds one gid per
grid cell. `LdtkLevel.layers` is bottom-most first although LDtk's file lists
the top-most first, so a layer's index is its render order and a later layer
draws above an earlier one, as everywhere else in the engine.

- **Why one module:** the three parts share one model and are never used apart;
  a second module would only re-export that model.
- **Rejected:** folding LDtk into `tilemap` (its cell grid cannot hold stacked,
  pixel-placed tiles); keeping the file's top-first order (every consumer would
  reverse it to draw).

## Engine scope

### Scoring / lives / game-over scaffold — declined

Content, not engine. Scoring rules, life counts and game-over semantics differ
per game and belong in app state; the primitives they need already ship
(`EventBus` for score events, `modules/save` for high scores).

### Visual editor / inspector as part of the engine — declined

This is a code-first engine. A dev-mode inspector belongs in `modules/debug`
(scope: diagnose, not author); persistent authoring lives in content files plus
code. A Unity- or Godot-style editor is not engine surface.

### Generic asset pipeline / build plugin — declined

Vite covers the current scale. A game with large asset volumes points its build
at an external tool (TexturePacker, ffmpeg) from a `package.json` script.

### Content hot-reload as engine surface — declined

HMR content reloading (`import.meta.hot.accept()` re-registering a mutable
content registry) is consumer-side Vite wiring with no engine primitive under it.
A game that wants it keeps a small app-side registry. Revisit only if a reusable
shape emerges across several consumers.

### Kill-plane / out-of-bounds respawn helper — declined

Content, not engine. portal and doom each check `y < RESPAWN_Y` in the tick
runner's `onBeforeFlush` — a one-liner over shipped primitives (`transform` plus
`queueDestroy`).

### Pickup / collectible-on-overlap — declined

Composes from shipped primitives: platformer's pickup is `makeTriggerSystem`
with an `onOverlap` callback that emits a `CoinCollected` event
(`examples/platformer/src/systems/pickup.ts:20`). doom's hand-rolled version is
an adoption follow-up (backlog: Examples), not a module.

### `modules/motion` boundary inset / per-entity size — superseded

Size- and margin-aware clampers use `modules/math`'s `clamp`
(`clamp(value, half, width − half)`) directly, so an `inset` / `halfExtentOf`
option on `VelocityIntegrationBoundary` would express nothing `clamp` does not.
The `clamp` boundary mode keeps pinning the origin to `[0, width] × [0, height]`.

### Pixel / tile coordinate helpers stay in app code

Converting between cells and pixels is game-specific (tile size, grid origin,
isometric or not); each example keeps its own. Converting between page and
canvas coordinates is not: that is [`modules/viewport`](../src/modules/viewport/README.md)'s
`projectPointer`.

## Docs and site

### No per-primitive guide for 13 core sources

Core sources without a same-named guide get none, for reasons that differ per
file: `tick-source.ts` and `tick-runner.ts` are covered by `src/tick.md`;
`index.ts` is a barrel; `archetype-index.ts` and `column-store.ts` are storage
internals behind `ComponentStore` and `Query`; `entity-id.ts`, `lifecycle.ts`,
`input-source.ts`, `renderer.ts` and `audio-provider.ts` are interface contracts
of 2–26 lines; `validation.ts`, `plugin.ts` and `test-utils.ts` are small
utilities.

### `docs/**` is internal and never published

The site publishes the home page, the Manual (module READMEs, core guides,
`website/manual/**`), the API reference and the Examples. The Manual generator
drops any link into `docs/`, so governance docs can change shape without
breaking the site.

## Process

### One backlog file, one line per item

All open work — core, modules, site, example adoption, untriaged gaps — is in
[backlog.md](backlog.md), one entry each, grouped by area in sections. An entry
gets an indented note of at most three lines only when its design cannot be
re-derived from other engines' documentation (core internals, split-canon
modules). Repo-grep evidence ("ABSENT, a grep finds…") is not kept: it goes
stale and is re-checked when the item is built.

- **Rejected:** multi-paragraph entries (the module backlog reached 1,272 lines
  of mostly re-derivable detail); one file per area (the site backlog holds two
  items).

### The engine gap ledger stays a two-role inbox

Engine gaps from the examples land in the "Untriaged engine gaps" section of
the backlog, written by whoever built the example (symptom only), and are
decided in a separate triage pass. The process is in
[extending-the-engine.md](extending-the-engine.md#how-gaps-reach-the-engine).

- **Why separate roles:** the example builder's single game biases the
  abstraction; keeping the module decision out of their hands prevents one
  game's shape from becoming the engine's.
