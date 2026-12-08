# `modules/physics-rapier`

Delivers the 2D half of the Ready backlog entry `modules/physics-rapier` /
`modules/physics-rapier-3d`, built on the adapter rule in
[decisions.md](../decisions.md#standard-libraries-are-wrapped-by-adapter-modules-not-rebuilt).
The 3D sibling stays in the backlog.

Status: every item is done and committed. Next: the user reviews the logged
decisions and plays with the sandbox; the final commit then deletes this plan.

## Goal

A 2D game gets real rigid-body physics (stacks that rest, joints, bounce,
friction, sensors) by putting body, collider and joint data on its entities and
running one system. Rapier does the solving; poses flow back into the transform
components every renderer already reads.

## Acceptance criteria

- **AC1** WHEN an entity has `PositionDef + RigidBodyDef + ColliderDef`, the
  step creates one body and collider at its pose (and `BodyVelocityDef` if
  present), and after the step writes pose and velocity back for every awake
  dynamic or kinematic body only — fixed and sleeping bodies are not written,
  so a resting stack stamps no changes. Rotation is written only with
  `RotationDef`. WHEN `positionIndexed` is set, writes go through `world.move`
  and a `HashGrid2D` on `PositionDef` stays correct. Check: unit tests.
- **AC2** WHEN ten boxes stacked on fixed ground step 10 s at 60 Hz, each rests
  within 0.05 units of its start column and all sleep. WHEN no `gravity` is
  given it is `9.81 × lengthUnit` downward (+y), and `lengthUnit` reaches
  Rapier's world. Check: unit tests.
- **AC3** WHEN game code edits `PositionDef` / `RotationDef` between steps (by
  `set` or in place through `get`), a dynamic or fixed body, or a body-less
  collider, teleports there; a `kinematic-position` body moves there through
  the step, pushing what it meets. WHEN `BodyVelocityDef` is edited the body
  takes it; a `kinematic-velocity` body is driven by it. WHEN nothing was
  edited nothing is pushed (f32 rounding of `PositionDef` is not an edit).
  Check: unit tests.
- **AC4** WHEN a `RigidBodyDef` value changes, the body updates in place,
  keeping its colliders and joints; WHEN a `ColliderDef` value changes, the
  collider is rebuilt. WHEN `RigidBodyDef` is removed and `ColliderDef` stays,
  the collider becomes a fixed, body-less collider at the entity's pose; WHEN
  the entity or a component goes, its Rapier objects go. Check: unit tests.
- **AC5** Every shape kind in Design builds. Validation rejects an unknown
  `type` or shape kind, a negative size, and a `polygon` with fewer than 3
  points or all points collinear; `RigidBodyDef` and `ColliderDef` require
  `position`. A shape Rapier still refuses is skipped with one console warning,
  never a throw mid-step. Check: unit tests.
- **AC6** WHEN a `JointDef` names two live entities with bodies, a joint of its
  kind links them with the kind's options (table in Design); WHEN an endpoint is
  alive but has no body yet, the joint waits and is created the step it gets
  one; WHEN an endpoint is dead, no joint exists; WHEN the `JointDef` entity
  goes, the joint goes. A revolute pendulum keeps its length within 1 % over
  10 s. A multibody joint Rapier refuses (a loop) is skipped with one warning.
  Check: unit tests.
- **AC7** WHEN an `events` sink is given and a collider has `collisionEvents`,
  each step emits `CollisionStarted` / `CollisionEnded` (with `sensor`); WHEN it
  has `contactForceThreshold`, `ContactForce` above it; payloads as in Design.
  An event whose collider was removed that step is dropped. WHEN no sink is
  given nothing is built. Check: unit tests.
- **AC8** A collider with `parent` and no body of its own attaches to the
  parent's body at `offset`; its entity's pose is output only (written each
  step, edits ignored) and its id is what its events carry. WHEN the parent has
  or loses no body, the collider waits, unattached; an entity with its own
  `RigidBodyDef` ignores `parent` and warns once. Check: unit tests.
- **AC9** `ExternalForceDef` applies its force and torque every step while
  present; `ExternalImpulseDef` applies once at the next step and is then
  removed. Check: unit tests.
- **AC10** `castRay`, `castShape`, `intersectionsWithPoint`,
  `intersectionsWithShape`, `contactsWith(id)` and `intersectingWith(id)`
  identify entities (the two casts return `{ entity, distance, … }`, the others
  entity ids), honour collision groups and an `exclude` id, skip sensors unless
  asked, and return `null` / empty on a miss. Check: unit tests.
- **AC11** WHEN the system runs with a different `EcsWorld`, or after `reset()`,
  every Rapier object is dropped and rebuilt from components; `dispose()` frees
  the Rapier world and event queue. The README says to call `reset()` after
  `clearAll()` / `loadJSON()`. Check: unit tests.
- **AC12** No non-test file under `src/` imports any `@dimforge/*` package;
  only `src/modules/physics-rapier/**/*.test.ts` and examples do;
  `@dimforge/rapier2d-compat` is an optional peer; the Rapier namespace type
  accepts both `@dimforge/rapier2d` and `-compat` namespaces with no cast.
  Check: new tests in `scripts/architecture.test.ts`; a compile test in the
  module.
- **AC13** WHEN the physics sandbox runs in headless Chrome with no console
  error: the crate tower stands 3 s untouched (HUD "moving: 0"); a scripted drag
  moves a picked crate at least 100 px; a scripted crate drop into the basket
  raises "in basket" by 1; a hard hit raises "impacts". Check: Playwright
  script plus screenshots.
- **AC14** The gate is green after every item: lint, `typecheck`,
  `typecheck:examples`, `test`, with `docs:api` / `docs:usage` regenerated and
  README samples compiled. Check: the commands.

## Design

- **No Rapier import in the module.** It declares `RapierApi2D`, a structural
  type of only the Rapier members it calls, written with method syntax so any
  build's namespace fits (checked by proof of concept against 0.21.0 plain and
  `-compat`). `RapierPhysics<R extends RapierApi2D>` keeps the caller's type:
  `world` is `InstanceType<R['World']>`, `body(id)` returns that build's
  `RigidBody`, so escape hatches carry the full Rapier API. Why: a type import
  from the engine's source resolves from the engine's folder, so a game that
  links the engine by `file:` without installing it fails to type-check (tried),
  and the plain and `-compat` packages' classes are not assignable to each
  other. A compile test pins `typeof import('@dimforge/rapier2d-compat')` to
  `RapierApi2D`, so a Rapier upgrade that drifts fails `typecheck`.
- **Dependency.** `@dimforge/rapier2d-compat` `^0.21.0` (released 2026-09-25)
  as a root devDependency (tests: the plain build does not load under Vitest),
  as an optional peer (`peerDependenciesMeta`), and in the example's
  `dependencies`; `npm audit` after. Approving this plan approves it.
- **`RapierPhysics`** — `new RapierPhysics(rapier, { gravity?, lengthUnit?,
  events?, positionIndexed? })` owns one Rapier `World` and `EventQueue`.
  `lengthUnit` (game units per metre, default 1) is Rapier's `world.lengthUnit`,
  so values stay in game units. `system({ name?, phase?, runAfter?, runBefore?
  })` returns a `SchedulableSystem<{ dtMs, world }>` named `physics`;
  `step(world, dtMs)` is the same without a scheduler. Each step: reconcile
  bodies, then colliders, then joints (so a joint spawned with its bodies links
  that step); push edits, forces and impulses; `timestep = dtMs / 1000`; step;
  write back; emit. The README says to run it under a fixed tick and to add
  `RotationDef` to see bodies turn. Escape hatches: `rapier`, `world`,
  `body(id)`, `collider(id)`, `joint(id)`, `entityOfCollider(handle)`;
  lifecycle `reset()`, `dispose()`.
- **Components** — plain JSON-safe data with `validate` / `deserialize` like
  `RenderableDef`:
  - `RigidBodyDef` `{ type: 'dynamic' | 'fixed' | 'kinematic-position' |
    'kinematic-velocity'; gravityScale?; linearDamping?; angularDamping?; ccd?;
    canSleep?; dominance?; lockRotation?; lockX?; lockY? }`.
  - `ColliderDef` `{ shape; offset?: { x, y, angle }; density? | mass?;
    friction?; restitution?; sensor?; groups?: { memberships, filter }
    (16-bit masks); solverGroups?; collisionEvents?; contactForceThreshold?;
    parent?: EntityId }`. One collider per entity: several shapes on one body
    use `compound`, per-part material or a sensor riding a body use `parent`.
  - Shapes, all centred on the entity's position (unlike `ShapeAabbDef`'s
    top-left; the README says so), sizes full not half: `circle { radius }`,
    `box { w, h, borderRadius? }`, `capsule { height, radius }` (vertical,
    height between cap centres), `segment { a, b }`, `triangle { a, b, c,
    borderRadius? }`, `polygon { points, borderRadius? }` (convex hull),
    `polyline { points }`, `heightfield { heights, width, height }` (samples
    spread over `width`, scaled by `height`), `compound { parts: { shape, x, y,
    angle }[] }` (no nested compound).
  - `BodyVelocityDef` `{ vx, vy, angular }` — its own, not `VelocityDef`, which
    `motion`'s integrator would also move.
  - `ExternalForceDef` / `ExternalImpulseDef` `{ x, y, torque }`, as
    `bevy_rapier`'s `ExternalForce` / `ExternalImpulse`.
  - `JointDef` `{ kind, a, b, anchorA, anchorB, contactsEnabled?, multibody?,
    ... }` on its own entity. Per kind: `fixed` — `angle?` between frames;
    `revolute` — `limits?: [min, max]` (radians), `motor?: { velocity?,
    target?, stiffness, damping }`; `prismatic` — `axis`, `limits?` (units),
    `motor?`; `rope` — `length`; `spring` — `restLength`, `stiffness`,
    `damping`. Anchors are in each body's local frame.
- **Change detection.** A per-entity snapshot, as the Pixi plan chose: the
  pose and velocity last written (read back from the store, so f32 rounding is
  no edit) and a structural copy of each def. Change ticks are not used: they
  miss in-place edits through `get`.
- **Events.** `events` is any `{ emit(e: PhysicsEvent): void }`, fixed at
  construction, so a game passes its own `EventBus` and flushes it.
  `CollisionStarted` / `CollisionEnded` `{ a, b, sensor }`; `ContactForce` `{ a,
  b, totalForce: { x, y }, totalForceMagnitude, maxForceDirection: { x, y },
  maxForceMagnitude }`. `a` / `b` are the collider entities.
- **Out of scope**, each to the backlog with a status: the character
  controller (Ready; gate: a platformer on Rapier); render interpolation between
  fixed steps (Deferred; needs a previous-pose primitive); physics hooks for
  contact filtering and one-way platforms (Deferred; gate: a consumer); joint
  break limits (Deferred; Rapier has none built in); debug drawing (goes to the
  `modules/debug` entry).
- **Example: `examples/physics-sandbox`** ("Physics sandbox (Rapier)", group
  `subsystem`), drawn with `render-canvas2d`. A crate tower; a plank bridge on
  revolute joints; a wrecking ball on a rope joint (ropes drawn as thin rects
  an example system lays between anchors); a basket sensor counting what is in
  it; crates flash on `ContactForce`; mouse drag through a `kinematic-position`
  cursor body and a spring joint to the body under the pointer; click empty
  space to drop a crate; R resets. A HUD shows moving bodies, basket count and
  impacts. Arcade physics (`kinematics`) can do none of it: no rotation, no
  resting contact between movers, no joints.

## Checklist

- [x] **Components and dependency.** Package as in Design; `RapierApi2D` and
  its compile test; the six components with validation; architecture tests;
  README skeleton naming the `transform` dependency; `MODULE_CATEGORIES`
  ("Transform, motion and collision"); a `SAMPLE_EXCLUSIONS` entry only for a
  block that cannot compile. Verify AC5 (validation), AC12, AC14.
- [x] **Bodies and colliders.** `RapierPhysics`, system, reconcile, edits,
  write-back, `positionIndexed`, `reset` / `dispose`; README usage. Validation
  lets zero-size shapes and near-collinear slivers (under 1e-6) through, so
  test what Rapier does with a zero size and make the skip-with-warning path
  cover it. `RapierApi2D` grows with each item to the members it calls; Rapier
  0.21 has no in-place `canSleep` setter, so a `canSleep` change needs another
  route (rebuild the body, keeping its colliders and joints). Verify AC1–AC5,
  AC11, AC14.
- [x] **Joints.** Verify AC6, AC14.
- [x] **Events, parent colliders, forces.** Verify AC7–AC9, AC14.
- [x] **Queries.** Verify AC10, AC14.
  Decided during the run: the casts return a hit object (the entity plus the
  distance a caller needs) instead of a bare id; queries skip sensors unless
  `sensors: true`, as Godot's raycasts do; sensors get Rapier's all-pairs
  collision types so a kinematic body is seen inside a fixed sensor; the public
  names carry a `Physics` prefix because core already exports a `RayHit`. To
  change any of them, edit `queries.ts` and `RapierPhysics.queryFilter`.
- [x] **Physics sandbox.** As in Design, with manifest entry (modules exactly
  those imported), `loaders.ts`, hub dependency. Verify AC13, AC14.
- [x] **Finish.** Narrow the backlog entry to the 3D sibling and rewrite its
  peer line to `-compat` and structural types; update "Order by value"; add the
  out-of-scope entries; add `JointDef.a` / `.b` and `ColliderDef.parent` to core
  4.8; add the decision "Adapter modules type their library structurally";
  regenerate docs. Done except the last step: delete this plan in the final
  commit, once the user has reviewed the decisions logged above.
  Decided during the run: the plan stays until the user says "finish", because
  a run never deletes its plan. To change it, delete the file and commit.
  Also added to the backlog: multibody joint limits and motors (Deferred).

For the user, whole checklist:

- Visible after: the "Physics sandbox (Rapier)" example in the hub, from the
  Physics sandbox item; earlier items change nothing visible.
- Needs you: play with the sandbox once (at the end).
