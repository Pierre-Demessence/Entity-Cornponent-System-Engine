# Backlog

Everything not done, one entry each. An entry is deleted in the commit that
finishes it. Decisions not to build something are in
[decisions.md](decisions.md); the games ladder is in [roadmap.md](roadmap.md).

Module entries carry a status about their **shape**, with the evidence
(the engines that ship it, or the examples that need it), then their **gate**:

- **Ready** — the shape is proven; authorized to build, waiting only on a build
  slot. Never "wait for a second consumer" against a Ready entry.
- **Deferred** — the shape is believable but not pinned; the gate names what
  would pin it.
- **Speculative** — the shape is undetermined or canon is split.

The rules behind the statuses, version suffixes (V2, V3) and the gap-triage
process are in [extending-the-engine.md](extending-the-engine.md).

## Core

Engine internals under `src/`. Entry ids are stable references; a gap in the
numbering is an entry that left the list. Order by value: 3.9, 3.10 and 4.8
once a profile or consumer asks for them; 3.5 is the storage endgame.

### Tier 1 — Critical foundations

### Tier 2 — Robustness & correctness

### Tier 3 — Performance & large scale

- **3.5 Archetype tables** — gather-free multi-component iteration: group
  entities by component set into tables with aligned columns, so a
  multi-component query is one index loop instead of a per-store `slotOf`
  gather. Very long: a storage-engine rewrite above the shipped archetype cache.
  - Target the Bevy "both" model (each component picks table or sparse
    storage). Add/remove-component becomes a copy between tables (O(1) today);
    `query` / `get` / `set` stay unchanged. A table pass can also drop the
    iterator generator and per-entity tuple a cached `Query` allocates.
- **3.9 Change-filter iteration from the changed set** — when `added` /
  `changed` is the most selective term, iterate the store's recently-stamped
  ids (a per-store change log trimmed to the oldest live query window) instead
  of every matched entity. Trigger: a profile of filtered passes dominated by
  unchanged entities.
- **3.10 Spawn-path allocation** — `spawn` `structuredClone`s every template
  component and object-store components are fresh objects per entity.
  Candidates: skip the clone for all-numeric components, reuse value objects on
  respawn. Measure first; trigger: a profile showing spawn-path GC.

### Tier 4 — Extensibility & developer experience

- **4.6 Inline-prose API-mention linter** — check backticked prose and
  non-runnable code fences in Manual sources against the public surface, the
  way `scripts/readme-symbols.ts` checks signature listings.
  - False-positive-bound: only 2 of 35 bare `` `foo()` `` prose mentions
    resolve to an export (the rest are members or external names), so it needs
    member-aware resolution (owner → type → members) or a conservative allowlist.
- **4.8 Entity-id remapping on merge-import** — an import entry point beside
  `loadJSON` (which stays a whole-world replace) that allocates fresh ids,
  rewrites row keys and id-valued fields, and returns the `old → new` map.
  Trigger: a mod/template pack, save merge or late-join feature, or a module
  that stores an `EntityId` in a component.
  - Id-valued fields are found through an `'entity'` field type in
    `simpleComponent` schemas or a per-def `remapRefs(value, map)` hook;
    `PileDef.items`, `InPileDef.pile`, `AttachDef.parent`, `JointDef.a` /
    `JointDef.b`, `Joint3DDef.a` / `Joint3DDef.b`, `ColliderDef.parent` and
    `Collider3DDef.parent` need it. A
    reference to an entity absent from the payload maps to a dead id.
    `EntityAllocator.claim` serves an explicit mapping.

## Modules

Order by value: canvas hit-testing. Other Ready entries
are unranked.

### 2D module extensions

- **`modules/camera` — shake** — **Deferred**: engines split between a trauma
  model and an impulse model (Cinemachine), and the `camera-3d` shake entry
  names the same open choice. Gate: a consumer that shakes, choosing a model for
  this and the 3D shake at once.
- **`RenderableDef` composite renderables** — **Ready**: one entity drawing
  several primitives, as a drawable list rather than a bigger union (Unity
  several `Renderer`s, Godot `CanvasItem` children, Phaser `Container`). Gate:
  finishing the `Renderable` surface; flappy's pipe pairs are the consumer.
- **`RenderableDef` billboard sprite + Canvas filters** — **Deferred**: doom is
  the only billboard consumer and three.js `Sprite` covers it; no request for
  `ctx.filter` effects. Gate: a second billboard consumer; a concrete filter
  request.
- **`modules/kinematics` V2 — slopes + one-way platforms** — **Ready**: Unity
  `PlatformEffector2D`, Godot `CharacterBody2D` one-way collision, GameMaker.
  Gate: a platformer (ladder rungs 15–17).
- **`modules/kinematics-3d` V2 — slopes + one-way platforms** — **Ready**:
  Godot `floor_max_angle` / `one_way_collision`, Unity
  `CharacterController.slopeLimit`, Unreal walkable-floor angle. Gate: a 3D
  platformer.
- **`modules/motion` V2 — radial force fields** — **Deferred**: radial
  attraction is a game-side force in Unity and Godot, so the function is canon
  but the shape is not; spacewar is the only consumer. Gate: a second radial
  consumer.
- **`modules/motion-3d` V2 — attitude control + spherical bounds** —
  **Deferred**: free-flight controllers and spherical arenas are game-specific
  in every engine; starfighter is the only consumer. Gate: a second consumer
  for either.
- **`modules/camera` V3 — rotation + parallax layers** — **Ready**: Godot
  `Camera2D.rotation`, Phaser `Camera.rotation`, Unity; per-layer scroll
  factors in all three. Gate: a scrolling prototype that needs either.
  LDtk layer definitions carry parallax factors too (`modules/ldtk` parses
  them, nothing applies them).
  - Rotation needs a full affine view and a conservative rotated-AABB cull (the
    cull is axis-aligned today). Parallax is a layer list with scroll factors
    that the renderer reads beside `view`, not a camera flag.

### 3D siblings

- **`modules/camera-3d` V2 — spring arm** — **Ready**: Godot `SpringArm3D`,
  Unreal `USpringArmComponent`, Cinemachine deoccluder; the probe is a
  callback, not a dependency on `collision-3d`. Gate: build slot.
- **`modules/camera-3d` — camera shake** — **Deferred**: engines split between
  a trauma model and an impulse model (Cinemachine); no example shakes. Gate: a
  consumer that shakes, choosing a model for this and the 2D `modules/camera`
  shake at once.
- **`modules/camera-3d` — blending + active-camera priority** — **Deferred**:
  Cinemachine brain, Godot `Camera3D.current`, Bevy `Camera::order`; every 3D
  example has one camera. Gate: a consumer that switches cameras.
- **`modules/navmesh-3d`** — **Ready**: Recast/Detour, Godot
  `NavigationRegion3D`, Unity `NavMesh` (bake → regions → links → agent-radius
  inflation). Gate: a 3D consumer.
- **Smooth voxel terrain and LOD** — **Deferred**: marching cubes and
  Transvoxel (`godot_voxel`) mesh a density field, not block ids, so they are a
  separate data model and module from `modules/voxel`; one library ships the
  pair, which pins the algorithms but not a module shape. Gate: a smooth-terrain
  consumer.
- **`modules/voxel` — block LOD** — **Ready**: a level pyramid of the grid (each
  level halves every 2×2×2 group into one cell, the most common block when at
  least half is filled) meshed at 2×, 4×,
  8× scale for distant chunks, with the seams between levels hidden. Distant
  Horizons does this for Minecraft (most common block per merged slice, walls
  against cracks) and bevy_voxel_world ships it (`chunk_lod`, coarser chunks
  covering more ground); Unity `LODGroup`, Godot `visibility_range_*` and Unreal
  HLOD ship the distance-to-level switch for meshes; godot_voxel gives blocky
  meshers only limited LOD support. Plan: [voxel-lod](plans/voxel-lod.md). Gate:
  after the world-streaming plan, whose `modules/chunk-streaming` picks each
  chunk's level by distance; the endless minecraft is the consumer.
- **`modules/voxel` — block light** — **Ready**: per-cell sky light and block
  light (two channels, 0–15) spread by breadth-first flood fill. Sky light falls
  undimmed through open cells and loses one level per sideways step, emitting
  ids seed block light, and an edit runs a removal pass before refilling. Which
  ids emit or pass light is a callback, like `visibility`; `voxelQuadsToMesh`
  reads the result per vertex, as it reads ambient occlusion. Minecraft and
  Luanti (`light_source`, `sunlight_propagates`) ship this model; 0fps' "Voxel
  lighting" describes it. Plan: [voxel-light](plans/voxel-light.md). Gate: after
  the world-streaming plan, since light crosses into neighbour chunks that may
  not be loaded; minecraft, with a torch block, is the consumer.
- **GPU voxel ray tracing for three.js** — **Deferred**: draws a `VoxelGrid` by
  walking rays through it on the GPU instead of meshing it. Chunks are copied to
  GPU textures and re-copied when their version changes, the shader walks the
  grid like `traverseVoxels`, a callback gives each id its colour and material,
  and lighting sits on top: sun shadows, sky light, ambient occlusion, frame
  accumulation, tone mapping. It draws into a three.js frame beside ordinary
  meshes, so it extends three.js rather than replacing it, and no library does
  it (THREE.js-PathTracing-Renderer traces shapes and meshes, not grids), so the
  adapter decision does not rule it out. Teardown and MagicaVoxel ship the
  technique as products; no major engine ships an API for it. Gate: a second
  voxel consumer with a different look, so the lighting options are not fixed
  to minecraft's.

### Rigid-body physics

- **`modules/physics-rapier` and `-3d` — character controller** — **Ready**: Rapier's
  `KinematicCharacterController` (slopes, steps, snap to ground) as a component
  and system; Godot `CharacterBody2D` / `CharacterBody3D`, Unity
  `CharacterController`. Gate: build slot, proven by a platformer on Rapier.
- **`modules/physics-rapier` and `-3d` — render interpolation** — **Deferred**: blending a
  drawn pose between two fixed steps needs a previous-pose primitive the engine
  lacks. Gate: a previous-pose primitive, and a consumer whose fixed step
  visibly stutters against its frame rate.
- **`modules/physics-rapier` and `-3d` — physics hooks, one-way platforms** — **Deferred**:
  Rapier's contact-filtering and contact-modification hooks run per pair across
  the wasm boundary, so the shape of a component form is open. Gate: a consumer
  needing one-way platforms or per-pair filtering.
- **`modules/physics-rapier` and `-3d` — joint break limits** — **Deferred**: Rapier has
  none built in, so the module would watch joint forces itself. Gate: a consumer
  with breakable joints.
- **`modules/physics-rapier` and `-3d` — multibody joint limits and motors** — **Deferred**:
  Rapier's multibody joints expose no `setLimits` or `configureMotor`, so a
  revolute multibody joint ignores `limits` and `motor` (with a warning). Gate: a
  consumer needing a limited or motorized multibody joint.
- **`modules/physics-rapier` — big-shape change detection** — **Deferred**:
  `RapierPhysics.reconcileColliders` deep-compares, and the record deep-copies,
  every `ColliderDef` each step, so a long `polyline` or `heightfield` costs
  time on every idle step. The 3D sibling keeps such arrays by reference.
  Gate: a 2D level with a polyline or heightfield in the thousands of points.
- **`modules/physics-rapier-3d` — spherical joint limits and motors, generic
  joint** — **Deferred**: Rapier 0.21 exposes per-axis motors on a spherical
  joint but no limits, and a generic joint (six freely configured axes) has no
  component shape yet. Gate: a ragdoll or vehicle consumer.
- **`modules/physics-rapier-3d` — convex decomposition and voxel colliders** —
  **Deferred**: a `trimesh` is hollow, so a concave dynamic body needs the mesh
  split into convex parts, and a voxel grid needs a collider of its own (Rapier's
  voxel shape or merged boxes). Gate: a concave dynamic body, or a voxel game
  that collides through Rapier.

- **`modules/debug` — physics contacts** — **Deferred**: the physics debug draw
  has no contact points or normals, because rapier.js's `debugRender` takes no
  mode flags (Rapier's Rust `DebugRenderMode` does). Gate: rapier.js exposing the
  mode, or a consumer drawing contacts from `contactPair` itself.

### Standard engine modules

- **`modules/parallel` — `parallelFor` over shared columns** — **Deferred**:
  `examples/parallel-kernel` proves the win (13 → 75 fps at 600k × 64) but its
  splitting is harness-local, and no engine's API transfers to browser workers.
  Gate: a second CPU-bound kernel consumer.
  - The kernel is a worker-defined module (closures cannot cross the worker
    boundary), and shared memory needs cross-origin isolation (`COOP`/`COEP`).
- **`modules/audio` V2 — event adapters, clip loading** — **Deferred**:
  conventions over a shipped module; each engine wires them differently. Gate:
  a second consumer sharing the event or clip-binding flow.
- **`modules/audio` V3 — 3D HRTF panning** — **Deferred**: Unity
  `spatialBlend`, Godot `AudioStreamPlayer3D`, Web Audio `PannerNode`; distance
  attenuation already works in 3D, only panning is 2D. Gate: a 3D consumer that
  needs positional audio.
- **`modules/audio` — occlusion** — **Speculative**: no engine ships it built
  in; it needs level geometry and a per-voice lowpass. Gate: a consumer with a
  geometry model and a concrete request.
- **`modules/animation` V2 — 2D rig, `TweenDef` component** — **Deferred**: 2D
  rig canon is thin (Godot `Skeleton2D`, Unity 2D Animation) and the tween
  component has no single shape. Gate: a consumer requesting either.
- **`modules/ui`** — **Speculative**: canon is split between ECS-native UI
  (`bevy_ui`) and a separate scene graph (Unity UGUI, Godot `Control`). Gate: a
  second prototype needing in-game widgets.
  - The most frequently missing surface for commercial-scale games (an
    inventory, level-up or menu layer); the interim path is DOM via
    `modules/render-dom`.
- **`modules/dialogue`** — **Speculative**: only the runner/presenter seam
  (`DialogueRunner` `advance()` / `choose(i)`, a `DialoguePresenter`), no
  script language or VM. Gate: a narrative prototype with branching.
  - rpg is strictly linear, so the choices model is unproven. Ink's runtime
    (`Continue` / `currentChoices` / `ChooseChoiceIndex`) is the verified shape;
    bundling Ink or Yarn would pick an authoring model for every consumer.
    Sequencing belongs to `modules/timeline`.
- **`modules/render-dom` V2** — **Deferred**: lifecycle-driven DOM updates and
  zone reparenting helpers; engines' reconcilers differ. Gate: a second
  DOM-heavy consumer.
- **`modules/render-target`** — **Ready**: render-to-texture through a
  secondary camera (Unity `RenderTexture`, Godot `SubViewport`, Unreal
  `SceneCaptureComponent2D`, three.js `WebGLRenderTarget`). Gate: build slot
  with the 3D render family.
  - portal hand-rolls it (`examples/portal/src/render.ts`). The portal
    transform, oblique near-plane clip and recursion stay in the example.
- **`modules/lighting`** — **Ready**: 2D lights and shadow-casting occluders
  (Godot `Light2D` + `LightOccluder2D`, Unity 2D Lights, Phaser `Light2D`);
  ship Godot's surface (texture, energy, colour, shadows, occluder polygons).
  Gate: a game about light or darkness.
- **`modules/timeline` V2 — clip blending, label ranges, `TimelineDef`** —
  **Deferred**: Unity and Unreal blend overlapping clips while Godot and GSAP
  let the last one win; looping a range between two labels (GSAP
  `tweenFromTo`, Godot `play_section`) and a per-entity component have no
  consumer. Gate: a consumer that crossfades two clips, loops a section, or
  declares timelines per entity.
- **`modules/ldtk` V2 — backgrounds, entity tiles, IntGrid cells** —
  **Deferred**: drawing a level's background colour and image, drawing an
  entity's tile by LDtk's render modes (cover, fit, repeat, nine-slice), and an
  optional ECS entity per IntGrid cell (`bevy_ecs_ldtk` `IntGridCell`); the
  Godot and Unity importers draw the first two. The parser keeps the data.
  Gate: a consumer that wants the importer to draw them.
- **`modules/save` V2** — **Deferred**: slot policy and metadata schemas; no two
  engines agree. Gate: a second consumer needing a shared convention.
- **`modules/asset-loader` V2** — **Deferred**: manifest grouping, per-byte
  progress, hot-reload hooks; APIs differ across Addressables, Godot, Phaser and
  Bevy. Gate: a second consumer needing them.
- **`modules/tilemap` V2 — batched renderable** — **Ready**: a `TilemapDef` and
  a renderer pass drawing a layer in one go (Unity `Tilemap`, Godot `TileMap`,
  Phaser `Tilemap`). Gate: a grid large enough that per-cell entities hurt
  (`examples/tilemap` bakes to a bitmap as a workaround). `modules/ldtk`'s
  spawner has the same one-entity-per-tile cost.
- **`modules/pathfinding` V2** — **Deferred**: JPS, flow fields,
  bidirectional, D\* Lite, smoothing, a heap open-set; engines leave these to
  libraries. Gate: per algorithm (many simultaneous pathers; a profile).
- **`modules/navmesh` (2D)** — **Deferred**: Godot ships a 2D variant
  (`NavigationPolygon`, `NavigationRegion2D`), Unity's is 3D only. Gate: a 2D
  game whose obstacles are not grid-aligned.
- **`modules/noise` V3** — **Ready**: ridged / ping-pong fractals,
  cellular, value-cubic, domain warp (Godot `FastNoiseLite` ships all five,
  `noise-rs` ridged, Worley and turbulence, Unity.Mathematics `noise.cellular`).
  Gate: build slot; minecraft's mountains are the consumer.
- **`modules/grid-based` V2** — **Deferred**: permissive FOV, directional cones,
  richer visibility states; the set depends on the game. Gate: a second consumer
  needing one.
- **`modules/steering` — `SteeringAgentDef` component** — **Deferred**: the
  pure-function surface is the proven shape. Gate: a consumer wanting the
  component form (see the steering-integration gap below).
- **`modules/fsm` V2** — **Ready** for hierarchical, parallel and history
  states (Unity Animator sub-state machines, Godot
  `AnimationNodeStateMachine`, Unreal state machines). The `FsmDef` component
  wrapper stays deferred. Gate: build slot.
- **`modules/behavior-tree` V2** — **Deferred**: `parallel`, `cooldown`,
  `repeat` decorators and a stateful tree; Unreal is the reference, Godot has
  none. Gate: a consumer needing one.
- **`modules/goap` V2** — **Deferred**: heap open-set, plan runner, typed
  facts; canon is papers, not engine APIs. Gate: a consumer needing one.
- **`modules/particles` V2** — **Ready**: sub-emitters, trails, collision,
  sprite particles (Unity `ParticleSystem`, Godot `GPUParticles2D`, Niagara).
  Gate: build slot.
- **`modules/ai` — Utility AI, HTN** — **Speculative**: neither has a canonical
  API. Gate: a prototype needing fuzzy trade-offs or task decomposition.
- **`modules/networking`** — **Speculative**: replication shapes diverge
  (Photon, Mirror, bevy_replicon, Unity Netcode). Gate: a scoped multiplayer
  prototype.
- **Local-multiplayer player-slot / input-owner helper** — **Deferred**: Unity
  `PlayerInputManager`, Unreal local-player index; local-pong and spacewar each
  kept an app-level union. Gate: a second local-multiplayer example converging
  on a slot model.

### Gameplay & utility modules

- **`modules/game-search` V2** — **Deferred**: quiescence search, reusing the
  transposition table or the MCTS tree across moves, the principal variation,
  chance nodes (expectimax), MCTS-solver and max^n (chess-engine and OpenSpiel
  canon). Gate: a consumer needing one (Checkers' horizon effect, a dice game
  wanting look-ahead over rolls).
- **`modules/grid-movement`** — **Deferred**: snake, frogger, rpg, roguelike and
  pacman each move on a grid in a different shape. Gate: a further consumer
  converging on one of those shapes.
  - Likely shape: `GridPositionDef { col, row }`, a step on a movement tick,
    snap to cell centres, an occupancy lookup and a reversal guard.
- **`modules/rhythm`** — **Speculative**: hit-window, timing-point and
  calibration models disagree across rhythm games. Gate: a second rhythm
  prototype.
- **App-host mount / teardown helper** — **Speculative**: a `start(container) =>
  Teardown` contract with a lazy-load race guard; too thin for one shape. Gate:
  a second app host beside `examples/hub`.
- **`modules/destructible-terrain`** — **Ready**: runtime tile erase keeping
  collision, rendering and path data in step (Godot `erase_cell`, Unity
  `SetTile(null)`, Phaser `removeTileAt`). Gate: `modules/tilemap` V2's
  dirty-region re-upload; ladder rungs 18–20 need it.
- **World streaming / chunking** — **Speculative**: loading and unloading world
  regions around the player, with chunked or binary saves for large worlds
  (a save payload is one checksummed JSON string today); no example needs it.
  Gate: an open-world or farm-scale consumer.

### Existing-module gaps

- **`modules/input` — wheel + multi-touch** — **Deferred**: Unity polls a
  delta, Godot sends wheel-button events, Phaser a wheel event; the raw-event
  union cannot carry a delta and `PointerProvider` tracks one pointer. tilemap
  and game-of-life hand-roll a wheel listener. Gate: the model decision.
- **`modules/input` — rebinding registry** — **Deferred**: persisted overrides
  and conflict detection are settled canon (Godot `InputMap`, Unity Input
  System); the modifier-chord model is not, and no example remaps. Gate: a
  remapping consumer plus a chord model.
- **`modules/render-canvas2d` — pointer hit-testing** — **Ready**: the entity
  under a canvas point — camera-aware, topmost by `RenderOrderDef`, tested
  against each `Renderable`'s shape — plus enter/leave tracking for hover
  (Phaser `setInteractive`, Pixi `eventMode`, Godot
  `CollisionObject2D.input_event`). `render-dom` ships the DOM version
  (`entityAtPoint`). Gate: build slot.
- **`modules/texture-atlas` — rotated and trimmed frames** — **Deferred**: every
  parser rejects a rotated frame (JSON and XML) and the JSON ones a trimmed
  one; the XML parser reads a trimmed frame without its offset, so it draws
  shifted. TexturePacker trims by default, so supporting both needs an
  `AtlasFrame` rotation flag and trim offset that the renderers honour
  (Phaser, Pixi `Spritesheet`). Gate: a consumer whose art ships packed that
  way.
- **`modules/render-canvas2d` — stroke width in the cull bound** — **Ready**:
  a stroked `rect` / `circle` whose line straddles the view edge is culled by up
  to half its `lineWidth` (times scale), because `isCulled` bounds the fill
  geometry only. Pad the bound by that amount.
- **`modules/tilemap` — hidden layers are spawned** — **Ready**: the README
  says `spawnTilemap` spawns every visible layer, but `spawn.ts` never reads
  `TmxLayer.visible`, so a layer hidden in Tiled is drawn. Skip it (or take an
  option), with a test.
- **`modules/spatial` — `QuadTree` / `BVH` backends** — **Deferred**: solid
  canon, but `HashGrid2D` serves every consumer. Gate: one consumer a uniform
  grid cannot serve. An `Octree` waits for a 3D consumer.
- **`modules/worker-pool` — priority and abort of queued jobs** — **Deferred**:
  the queue is first-in first-out and a queued job cannot be cancelled (Godot
  `WorkerThreadPool.add_task` takes `high_priority`; the web analogue is an
  `AbortSignal`). Gate: a consumer queueing more jobs than workers with mixed
  urgency.

## Website

- **Poster image per example** on the Examples pages — needs a capture step and
  a place for the images.
- **Cross-origin isolation for the hosted `parallel-kernel`** — GitHub Pages
  cannot send `COOP`/`COEP`, so its parallel mode is off on the published site;
  fixing it is a hosting choice.
- **Runnable example inside module guides** ("see it in use") — the manifest
  records the modules each example exercises, so it could drive an embedded
  stage on a module's Manual page.
- **HUD and menus guide** — a Manual page drawing a HUD and menus as DOM over
  the game canvas with `modules/render-dom`, the interim UI path the
  `modules/ui` entry names.
- **Duplicate `/api/readme/` page** — TypeDoc emits the repo `README.md` even
  with `readme: 'none'`; nothing links to it.

## Docs

- **Broken glyph in the Utility AI line** — `docs/game-ai-landscape.md:30`
  shows `�` where a status emoji was.
- **Canon citation step contradicts the consumer-docs rule** — the Promotion
  Workflow in `docs/extending-the-engine.md` says to paste the canon reference
  into the module docs, which `AGENTS.md` forbids for READMEs and JSDoc.
- **Stale orientation claim in `collision-3d`** — its README says the engine has
  no orientation component for a `ShapeObb3Def` to pair with, but
  `modules/transform-3d` ships `Rotation3DDef`.
- **Stale scope in the `tmx` README** — its Scope section says `csv`, `gzip`,
  several tilesets, external `.tsx` files, object layers and flip flags are
  unsupported or masked; `tmx.ts` parses all of them and exposes
  `TmxLayer.flags`, `objectGroups` and `resolveGid`, which the README omits.
- **Backlog status in consumer docs** — the `input`, `motion-3d`, `noise`,
  `pathfinding`, `render-canvas2d` and `spatial` READMEs cite backlog
  entries and their status, which `AGENTS.md` forbids in Manual pages.
- **`AGENTS.md` above the size bar** — 252 lines, above the ~200 the Claude
  Code docs give for reliable adherence, and every request loads it whole: move
  how parts behave into the docs it points to, keeping where things are,
  commands, conventions and invariants.
- **`engine-api.test.ts` times out in a full `npm test` run** — the catalog sync
  test builds a TypeScript program and passes alone in ~2 s, but exceeds
  Vitest's 5 s default when the whole suite runs in parallel (seen on `main` and
  on branches). Give it its own timeout.

## Examples

Adoption follow-ups: an example still hand-rolls something the engine ships.

- **snake** — adopt a `CameraDef` zoom instead of baking the cells → pixels
  scale into every renderable.
- **river-raid** — replace the summed sines in `game.ts` with `fbm1D`; changes
  the river's look, so it needs a playtest.
- **doom** — move enemy AI onto `modules/fsm` (an `AiDef` schema change:
  `mode: number` → `current: string` + `elapsedMs`); needs a playtest.
- **doom** — move pickups onto `makeTriggerSystem`, as platformer does.
- **indy-500** — replace the `phase: 'menu' | …` string and its menu, race and
  results flow with `modules/scene` scenes, as pacman and roguelike do.
- **examples** — fill the hub stage in fullscreen (`fit` mode of
  `modules/viewport`).

## Untriaged engine gaps

The inbox for gaps the examples hit. Whoever builds an example adds a row
(symptom only, with an engine pointer and a pointer per consumer); a separate
triage pass turns each row into a module entry, a decision, or a fix, and
deletes it. Rules: [extending-the-engine.md](extending-the-engine.md#how-gaps-reach-the-engine).

| Gap (symptom) | Consumers | Engine today | Notes |
|---|---|---|---|
| `modules/attach`'s carrier path (`inheritVelocity`) has no adopter; only the follow case is used. | frogger (motivation) | `attach/attach.ts`; asteroids `game.ts:131` and spacewar `game.ts:173` use `snapPosition` only; frogger imports nothing from it | Adoption: migrate frogger's rider, or record the carrier path as canon-only. |
| Every steering consumer re-writes "velocity += force·dt, truncate to max speed" plus an ad-hoc brake. | boids, critters, stealth-guard, woodcutter | ABSENT: `steering/steering.ts:22,175` produces forces only. boids `flock.ts:91`, critters `tree.ts:38`, stealth-guard `systems.ts:94`, woodcutter `actions.ts:110` | Bears on the `SteeringAgentDef` entry. |
| AI brains live outside the ECS, in arrays on game state with an `activeX` pointer set around each tick. | critters (BT), stealth-guard (FSM), woodcutter (GOAP), pacman (FSM in a local `BrainDef`) | ABSENT: `fsm/fsm.ts:30,48` ships `makeFsm`/`tickFsm` only; BT and GOAP are pure functions. critters `game.ts:59`, stealth-guard `game.ts:74`, woodcutter `game.ts:50` | Bears on `FsmDef` and the BT/GOAP V2 entries. |
| Movement vector from four directional actions is computed and normalised by hand. | rpg, stealth-guard, doom, portal, platformer-3d | ABSENT: `input/input-state.ts:17` has `isDown`/`justPressed`/`justReleased` only. rpg `main.ts:296`, stealth-guard `systems.ts:31`, doom `input.ts:41`, portal `input.ts:36`, platformer-3d `input.ts:36` | |
| Despawn on leaving the play area is a hand-written sweep per scroller. | jetpack, flappy, river-raid, space-invaders | ABSENT: `lifetime/lifetime.ts:44` is time-based; `motion/motion.ts:19` boundaries wrap or clamp. jetpack `systems.ts:115`, flappy `systems.ts:87`, river-raid `systems.ts:193`, space-invaders `systems.ts:346` | river-raid's play area scrolls. |
| `Vec2` lacks `vec2Length`/`vec2Distance`/`vec2ClampLength`, so 2D code inlines `Math.hypot`. | boids, critters, stealth-guard, woodcutter, asteroids, spacewar, local-pong, pacman | ABSENT: `math/vec2.ts:9,22,40`, while `vec3.ts` ships all three. stealth-guard `states.ts:19`, woodcutter `actions.ts:49`, spacewar `input.ts:35` | |
| Circle-vs-AABB push-out and avoidance of box obstacles are hand-rolled. | stealth-guard | ABSENT: `collision/narrowphase.ts:63` `aabbVsCircle` is boolean; `steering/steering.ts:233` avoids circles. stealth-guard `systems.ts:105,160` | One consumer. |
| A rAF tick source on a non-wall clock (`AudioContext.currentTime`) had to be written from scratch. | rhythm | ABSENT: `tick/animation-frame-tick-source.ts:8` injects `raf`/`cancelRaf` only. rhythm `audio.ts:87` | One consumer. |
| Frame-time graphs are hand-drawn per example instead of using `modules/stats` or the debug overlay. | stress-storage, parallel-kernel, worker-offload | `stats/draw-stats-overlay.ts` `drawStatsOverlay`; `debug/overlay.ts` `createDebugOverlay`. stress-storage `main.ts:192` `drawGraph`, parallel-kernel `main.ts:109` `drawGraph`, worker-offload `main.ts:142` (own panel rows) | Each plots its own signal (sim vs render, kernel vs frame), which `FrameStats` does not split. Triage: adopt, or record why not. |
| A tiny synchronous persisted value (a high score) is a copied `try { localStorage… }` pair. | breakout, space-invaders, frogger, river-raid, jetpack; pacman uses `LocalStorageBackend` (async, checksummed) | Wrong shape: `save/save-storage.ts:57,83,135` is a whole-save store. breakout `main.ts:22`, space-invaders `main.ts:36`, frogger `main.ts:33`, river-raid `main.ts:30`, jetpack `main.ts:27` | |
| Grid-cell movement, more shapes: roguelike keeps a cell per actor and tweens to the centre (turn-driven); pacman moves continuously between centres with a `decide(tile)` callback. | roguelike, pacman | ABSENT: no grid-movement module. roguelike `defs.ts` (`GridPosDef`), `rules.ts` (`moveTo`, `actorAt`); pacman `movement.ts` (`stepMover`) | Kept local. Evidence for the `modules/grid-movement` entry. |
| No way to keep entities out of a save; HUD and camera entities are serialized and rebuilt after load. | roguelike, game-of-life | ABSENT: `world.ts:584` `toJSON()` has no entity filter. roguelike `main.ts` (`adopt`), game-of-life `main.ts:219` | Kept local. |
| 4-way A\* needs `neighbors`, `cost` and `heuristic` passed together. | roguelike, pacman | Recipe only: `pathfinding/pathfinding.ts:18`. roguelike `ai.ts` (`chase`), pacman `systems.ts` (`ghostDecide`) | Kept local. Godot `AStarGrid2D.diagonal_mode` is the familiar preset. |
| The DEV `requires` warning depends on set order outside `spawn`, so `transferEntities` lists must put `position` first. | roguelike | `world.ts:494`; `RenderableDef.requires` at `render-canvas2d/renderable.ts:290`. roguelike `main.ts` (`PLAYER_COMPONENTS`) | Kept local. |
| `TurnCycler` is round-robin only; no speed / energy scheduling. | roguelike | `turn-based/turn-cycler.ts` `advance()`. roguelike `main.ts` (`runTurns`) | Kept local. rot.js `Scheduler.Speed`, libtcod energy. |
| World-space `text` fonts scale with the camera zoom, undocumented (`'bold 0.9px …'` under a 20× zoom). | pacman | `render-canvas2d/canvas2d-renderer.ts:177` `applyView`; `ScreenSpaceDef` is the escape hatch. pacman `game.ts` (`WORLD_FONT`) | Kept local. A README line would have saved the debugging. |
| One-shot audio still requires registering `AudioSourceDef`, or the first tick throws. | pacman | `audio/audio-system.ts` reads the store unconditionally. pacman `game.ts` (`makeWorld`) | Kept local. |
| After `clearAll()`, ids restart at 0, so a stale id names a new entity and `isAlive` answers `true`. | pacman | By design: `world.ts` `clearAll()` resets the allocator, documented in `src/world.md`. pacman `game.ts` (`startLevel`) | Kept local. |
| A `Timer` that starts already finished is built by ticking a fresh one for its full duration. | frogger, pacman | ABSENT: `timer/timer.ts` `makeTimer` starts full. frogger `game.ts:332`, pacman `game.ts` (`spentTimer`) | Kept local. |
| `enableSpatial` indexes every `PositionDef` holder, so HUD text and ghosts share the cells' index. | game-of-life | `world.ts:185`; no filter option. game-of-life `defs.ts:101` (`cellAt`) | Kept local. |
| Registering a list of component defs in a loop needs a cast. | roguelike, game-of-life | `world.ts:465` `registerComponent<T>`. roguelike `defs.ts:85`, game-of-life `defs.ts:43` | Kept local. |
