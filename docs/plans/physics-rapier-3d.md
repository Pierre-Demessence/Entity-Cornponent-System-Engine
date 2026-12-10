# `modules/physics-rapier-3d`

Delivers the Ready backlog entry `modules/physics-rapier-3d`: the 3D sibling of
the shipped [`modules/physics-rapier`](../../src/modules/physics-rapier/README.md),
on the adapter rule in
[decisions.md](../decisions.md#adapter-modules-type-their-library-structurally).
The entry has no ID, so items and commits say "item n", as the 2D plan did.

Status: approved; items 1–6 done. Next open item: 7.

## Goal

A 3D game gets rigid-body physics (stacks that rest, hinges and ball joints,
bounce, friction, sensors, ray casts) by putting body, collider and joint data
on its entities and running one system, as a 2D game does with
`physics-rapier`. Poses flow back into `Position3DDef` / `Rotation3DDef`.

## Acceptance criteria

- **AC1 Parity.** Every behaviour the 2D README states holds for the 3D module
  with the types of Design. Check: each 2D test file has a 3D counterpart, and
  a scratch script comparing `vitest list` titles of both modules finds every
  2D title matched by a 3D one or by a `// 2D only: <why>` comment.
- **AC2 Rest and gravity.** WHEN ten unit boxes stacked on fixed ground step
  10 s at 60 Hz, each rests within 0.05 units of its start column (x and z)
  and all sleep. WHEN no `gravity` is given it is `9.81 × lengthUnit` along
  −y. Check: unit tests.
- **AC3 Rotation.** WHEN `Rotation3DDef` is set or edited, the body takes that
  orientation; write-back stores Rapier's unit quaternion and is never taken
  for an edit; a non-unit quaternion is normalised before Rapier sees it, an
  all-zero one counts as identity. Check: unit tests.
- **AC4 Shapes.** Every shape kind builds at its stated size (a ray down onto
  each finds its top where expected). Validation rejects what 2D rejects, plus
  a `convex-hull` under 4 points or all on one plane, a `trimesh` with no
  triangle, an index count not a multiple of 3 or an index past its vertices,
  a `heightfield` with `rows` / `cols` not integers ≥ 2 or `heights` not
  `rows × cols` long, and a zero joint `axis`. Check: unit tests.
- **AC5 Big shapes.** WHEN a `trimesh`, `heightfield`, `convex-hull` or
  `polyline` keeps the same arrays, the step neither copies nor walks them;
  WHEN a new array replaces one, the collider rebuilds. Check: a unit test
  that edits an element in place (no rebuild) then replaces the array
  (rebuild).
- **AC6 Joints.** `spherical` keeps its anchors together while both bodies
  turn freely; `revolute` turns only about its axis and honours `limits` and
  `motor`; a revolute pendulum keeps its length within 1 % over 10 s; `fixed`
  holds its `rotation`. Check: unit tests.
- **AC7 Coexistence.** One `EcsWorld` registers the 2D and 3D components
  together with no name clash. Check: a unit test.
- **AC8 No Rapier import.** No non-test file under `src/` imports `@dimforge/*`;
  `@dimforge/rapier3d-compat` is an optional peer and a devDependency;
  `typeof import('@dimforge/rapier3d-compat')` extends `RapierApi3D` with no
  cast. Check: `scripts/architecture.test.ts`, the compile test.
- **AC9 Sandbox.** `game.test.ts` proves a fired ball knocks a crate, a ball in
  the zone raises "in zone", a hard hit raises "impacts". In headless Chrome
  with no console error and no pointer lock: the tower stands 3 s (HUD
  "moving: 0"); a click at the canvas centre (the camera starts on the tower)
  makes "moving" rise above 0. Check: the test, a Playwright script, and
  screenshots at 1280 × 720 and phone width.
- **AC10 Gate.** Green after every item: `lint`, `typecheck`,
  `typecheck:examples`, `test`, with `docs:api`, `docs:usage` and (item 6)
  `docs:examples` regenerated. Check: the commands.

## Design

- **A parallel sibling, not a shared core.** New files in
  `src/modules/physics-rapier-3d/`, copied from the 2D module file by file and
  changed where the dimension changes; the 2D module is not touched. Why:
  every 3D module so far is a parallel sibling, and nearly every method of
  `RapierPhysics` carries a pose, vector or rotation. Cost: a sync fix lands
  twice (recorded in `decisions.md`).
- **Dependency.** `@dimforge/rapier3d-compat` `^0.21.0` (2026-09-25, the 2D
  package's version) as optional peer (`peerDependenciesMeta`), root
  devDependency and example dependency; `npm audit` after. It inlines its wasm,
  so it loads in Vitest and any bundler with no wasm setup; the backlog entry
  and the 2D module use the same variant. A game can still pass the plain
  `@dimforge/rapier3d` build: `RapierApi3D` is structural. Approving this plan
  approves this package.
- **Names.** Every export carries `3D` (`RapierPhysics3D`, `RapierApi3D`,
  `RigidBody3DDef`, `Collider3DDef`, `BodyVelocity3DDef`, `ExternalForce3DDef`,
  `ExternalImpulse3DDef`, `Joint3DDef`, `PhysicsEvent3D`, …), as
  `transform-3d` does; component names follow `position3d`: `rigid-body3d`,
  `collider3d`, `body-velocity3d`, `external-force3d`, `external-impulse3d`,
  `joint3d`. Defs require `position3d`.
- **Module dependencies**, in its README: `transform-3d` and `math` (`Vec3`,
  `Quat`, `quatMul` / `quatRotate` / `quatNormalize`). Rapier's
  `{ x, y, z, w }` rotation takes a `Quat` as is.
- **Components**, the 2D fields except: `RigidBody3D` locks per axis
  (`lockX/Y/Z`, `lockRotationX/Y/Z`) and keeps `lockRotation` for all three;
  `BodyVelocity3D { vx, vy, vz, angularX, angularY, angularZ }` and
  `ExternalLoad3D { x, y, z, torqueX, torqueY, torqueZ }` are flat f64
  (`simpleComponent` takes flat fields; f64 as `transform-3d`); offsets,
  compound parts and query poses are `{ x, y, z, rotation?: Quat }`.
- **Shapes**, centred, full sizes, as 2D: `sphere`, `box` (`w, h, d`),
  `capsule` / `cylinder` / `cone` along y (`height` is the full height;
  capsule's is between cap centres, as 2D), `segment`, `triangle`,
  `convex-hull`, `trimesh`, `polyline`, `heightfield`, `compound`. A
  `borderRadius` stays inside `box`, `cylinder` and `cone`, and grows
  `triangle` and `convex-hull`, as 2D. Big geometry is flat `number[]`
  (`vertices` / `points` as xyz triples, `indices` as triples, `heights`
  row-major with rows along z, `rows × cols` samples spread over `width` ×
  `depth`, scaled by `height`); the item checks Rapier's own convention by a
  ray test and converts. `trimesh` and `heightfield` use Rapier's
  `FIX_INTERNAL_EDGES`, so a ball rolls over triangle seams without bumping.
- **Change detection for big shapes.** The record keeps the def's arrays by
  reference, not a copy, and treats those four kinds as unchanged while the
  same arrays are there; the README says to replace an array to change it.
- **Joints**, `Vec3` anchors: `fixed { rotation? }`; `spherical` (3D only);
  `revolute { axis, axisB?, limits?, motor? }` (`axis` in body a's frame,
  `axisB` in body b's, default `axis`; Rapier's `revoluteWithAxes`);
  `prismatic { axis, limits?, motor? }`; `rope`; `spring`. Multibody rules as
  2D.
- **Events and queries** as 2D, with `Vec3` forces, points and normals.
- **Out of scope**, to the backlog in item 7: spherical joint limits and motors
  (Rapier 0.21 exposes per-axis motors but no limits) and the generic joint
  (Deferred; gate: a ragdoll or vehicle consumer); convex decomposition and
  voxel colliders (Deferred; gate: a concave dynamic body / the voxel entry);
  the 2D extension entries widened to both modules; this sandbox added to the
  `modules/render-three` consumer list.
- **Example `examples/physics-sandbox-3d`** ("Physics sandbox 3D (Rapier)",
  group `subsystem`): `platformer-3d`'s three.js setup through
  `render-scene-graph` and `viewport`; the 2D sandbox's HUD and hint lines
  above the canvas; a `camera-3d` orbit (drag, wheel; no pointer lock). Scene,
  a placeholder the user judges at the end: crate tower, revolute door,
  spherical-joint wrecking ball, sensor zone, trimesh or heightfield ramp.
  Click fires a ball along `screenPointToRay` (3D has no 2D-style mouse
  drag); crates flash on `ContactForce`; R resets.

## Checklist

- [x] **Item 1 — Components and dependency.** `package.json`, lockfile;
  `RapierApi3D` and its compile test; six components with validation, JSDoc,
  tests; `index.ts`; architecture rule 5 and its peer test for the new
  package; README skeleton (`readme-symbols`, `SAMPLE_EXCLUSIONS` only for a
  block that cannot compile); `MODULE_CATEGORIES`. Verify AC4 (validation),
  AC7, AC8, AC10.
  Decided during the run: every Rapier structural type carries `3D`
  (`RapierWorld3D`, `RapierVector3D`, `RapierRotation3D`, …) and so do the
  shape, joint, collider and body-type types (`SimpleShape3D`,
  `JointMotor3D`, `RigidBodyType3D`, …), not only `RapierApi3D`: the plan says
  every export carries `3D`, and it keeps `engine-api.md` free of two modules
  exporting one name. Alternative: the 2D names unsuffixed, as the 2D module
  has them; change by renaming in `src/modules/physics-rapier-3d/`.
  Decided during the run: `polyline` takes `points` (flat xyz, at least two
  points), `convex-hull` `points`, `trimesh` `vertices` + `indices`,
  `heightfield` `rows`, `cols`, `heights`, `width`, `depth`, `height`; compound
  parts and offsets take an optional `rotation: Quat` (2D parts require
  `angle`). Why: the plan fixes the flat-array style but not every field name;
  these follow the 2D names. Change by renaming the fields in `collider.ts`.
  Decided during the run: the module has its own `validate.ts` (copied from the
  2D one with `asVec3` / `asQuat` / `asNumberArray`) and uses `Vec3` / `Quat`
  from `math` instead of a `PhysicsPoint3D`, so it imports nothing from the 2D
  module; its test file does, for the coexistence check. Joint `rotation` and
  offset / part rotations are validated as finite quaternions, not normalised
  or rejected when zero: item 2 normalises when it hands them to Rapier (AC3).
  Decided during the run: rule 5's allow-list is per library
  (`@dimforge/rapier2d` for `physics-rapier/`, `@dimforge/rapier3d` for
  `physics-rapier-3d/`), so neither module's tests may import the other's
  package.
- [x] **Item 2 — Bodies and colliders.** `RapierPhysics3D`, system,
  reconcile, edits, write-back, `positionIndexed`, `reset` / `dispose`;
  README usage; tests mirroring `rapier-physics*.test.ts`. Verify AC1 (its
  part), AC2–AC5, AC10.
  Decided during the run: a `Collider3DDef` with `parent` and no body of its
  own is `waiting` (no Rapier collider) until item 4 ships parent colliders,
  rather than being built as a fixed collider at the entity's pose; the
  README says the step does not read forces, joints and events yet and that a
  collider with a `parent` and no body is not built yet; items 3 and 4 delete
  those sentences, and item 4 restores the README's guidance on `parent`
  (several shapes or a sensor on one body). Alternative: build it as a fixed
  collider meanwhile; change in `attachmentOf`.
  Decided during the run: Rapier's 3D `heightfield(nrows, ncols, …)` counts
  the cells between samples, so the module passes `rows - 1`, `cols - 1`, and
  its heights are column-major; both were confirmed by a ray test (the test
  `reads heights row-major with rows along z…`), and `shapes.ts` converts the
  plan's row-major array.
  Decided during the run: the record of big shapes is a `snapshot` that keeps
  the arrays under the keys `points`, `vertices`, `indices` and `heights` by
  reference and compares them by identity, at any depth (so a compound part's
  hull is covered too); every other field is deep-copied and compared by
  value. Alternative: per-shape-kind code; change in `snapshot.ts`.
  Decided during the run: a ray cannot reliably hit a segment or a polyline
  (a line has no area), so those two kinds are checked in AC4 through the
  Rapier shape's own `a` / `b` / `vertices`, the other kinds by a ray down.
  Decided during the run: a rounded `cylinder` / `cone` stays inside its
  stated `height` and `radius` like the box (core shrunk by the border,
  clamped to the radius and half the height), as the plan's Shapes line says.
  Decided during the run: `RapierApi3D` needed no new member for this item,
  and `RapierPhysics3DOptions` has no `events` yet (item 4 adds it).
- [x] **Item 3 — Joints.** Mirroring `rapier-joints.test.ts`. Verify AC1 (its
  part), AC6, AC10.
  Decided during the run: the joint code is ported into `joints.ts` and
  `rapier-physics.ts` as the 2D module has it (impulse and multibody joints,
  waiting for bodies, the multibody refusal check and retry, one warning for a
  multibody revolute's limits and motor); `fixed.rotation` goes on Rapier's
  frame 1 and is normalised, an all-zero one is the identity. Two 2D test
  titles are renamed, the rest are identical: "holds the angle of a fixed
  joint between the two bodies" is "holds the rotation of a fixed joint between
  the two bodies", and "rebuilds the joint when its JointDef changes" is
  "rebuilds the joint when its Joint3DDef changes". No `// 2D only` comment was
  needed.
  Decided during the run: `revolute` and `prismatic` axes are normalised to
  unit length before Rapier gets them (the README says they need not be
  unit), and a revolute joint with `axisB` uses `revoluteWithAxes`, otherwise
  `revolute`. Alternative: pass them as given; change in `buildJointData`.
  Decided during the run: a `spherical` joint with `multibody` is built like
  any other (Rapier takes it); it has no limits or motor to warn about.
  `RapierApi3D` needed no new member (item 1 already listed the joint types).
- [x] **Item 4 — Events, parent colliders, forces.** Mirroring
  `rapier-interaction.test.ts`. Verify AC1 (its part), AC10.
  Decided during the run: four 2D test titles that name a type are renamed for
  the 3D type ("writes the collider rotation into Rotation3DDef when the entity
  has one", and the three that say `ExternalForce3DDef`), as item 3 did; every
  other title is identical. Added 3D-only tests: "pushes along every axis" and
  "normalises a non-unit offset rotation before Rapier sees it" (AC3 on a
  parent collider). Why: the type names differ, and a force has three axes.
  Decided during the run: two item 2 tests that held only while a parent
  collider stayed unbuilt are removed from `rapier-physics.test.ts`; the
  "ignores parent on an entity with a body of its own" test in the new file
  covers the second. The events are `PhysicsEvent3D` (`CollisionStarted3D`,
  `CollisionEnded3D`, `ContactForce3D`) with `Vec3` forces.
- [x] **Item 5 — Queries.** Mirroring `rapier-queries*.test.ts`. Verify AC1
  (all), AC10.
  Decided during the run: the query types are `PhysicsQueryOptions3D`,
  `PhysicsShapePose3D`, `PhysicsRayHit3D` and `PhysicsShapeHit3D`, in
  `queries.ts` (names follow the plan's "every export carries `3D`"); a shape
  pose is `{ x, y, z, rotation?: Quat }`, normalised like every other rotation
  (AC3) and checked finite with the rest of the pose. Alternative: the 2D
  names; change by renaming in `queries.ts`.
  Decided during the run: AC1 holds by a scratch comparison of `vitest list`
  leaf titles after replacing `3D`, `sphere` for `circle`, `rotation` for
  `angle` and `Def`; every 2D title is matched, or differs only in a dimension
  word (`polygon` is `convex-hull`, a `box of size 0 x 0` has a third 0). No
  `// 2D only` comment was needed. 3D-only tests: a ray along each axis, a
  slanted ray's three-coordinate point, a non-unit and an all-zero query
  rotation, a non-finite rotation.
  Decided during the run: a query shape is validated by `Collider3DDef`, so a
  `trimesh` or `heightfield` query shape copies its arrays on each call (the
  README says to query with a small shape). Alternative: skip validation for
  big shapes; not done, to keep the 2D module's single validation path.
- [x] **Item 6 — Physics sandbox 3D.** As Design; `three` / `@types/three` as
  `platformer-3d`; manifest (modules exactly those imported), `loaders.ts`,
  hub dependency, `hub/src/filter.test.ts` if it lists ids. Verify AC9, AC10.
  Decided during the run: the ramp is a `heightfield` hump (not a trimesh), the
  sensor zone counts crates and fired balls, the HUD has a fourth figure
  ("balls") and the page keeps at most 12 fired balls (the oldest goes), so a
  long session stays cheap. Alternative: trimesh ramp, three figures; change in
  `game.ts` / `main.ts`.
  Decided during the run: the canvas uses `createViewport` in `fit` mode inside
  a stage of the design's shape, so a phone gets the whole scene as a smaller,
  letterboxed picture rather than a cropped one; a press that moves under 5 px
  fires a ball, a longer one orbits; R rebuilds the scene and so also returns
  the camera to its start. Alternative: `expand` with a taller stage on phones
  (needs the camera lens to follow the viewport size); change in `main.ts`.
  Decided during the run: the HUD and hint lines sit above the canvas, as the
  Design says (the 2D sandbox puts them below it); the example's dev port is
  5205. `RapierApi3D` needed no new member: `main.ts` passes the
  `@dimforge/rapier3d-compat` namespace with no cast.
- [ ] **Item 7 — Finish.** Delete the backlog entry; add the out-of-scope
  entries; `Joint3DDef.a` / `.b` and `Collider3DDef.parent` in core 4.8;
  decisions as Design says; regenerate docs. The plan is deleted when the
  user says "finish".

For the user, whole checklist:

- Visible after: the "Physics sandbox 3D (Rapier)" example in the hub, from
  item 6; earlier items change nothing visible.
- Needs you: play with the sandbox once (at the end).
