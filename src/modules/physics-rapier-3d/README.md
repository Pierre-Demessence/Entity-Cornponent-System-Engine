# `@pierre/ecs/modules/physics-rapier-3d`

Rigid-body physics for 3D games on [Rapier](https://rapier.rs): bodies,
colliders, joints and forces as plain components on your entities. The 3D
sibling of [`physics-rapier`](../physics-rapier/README.md), with the same
shape and its own components, so one world can hold both.

## Dependencies

- **Rapier.** Install `@dimforge/rapier3d-compat` in your game; it is an
  optional peer dependency, so projects that do not use this module never
  pull it. The module imports nothing from it: it describes the part of the
  Rapier namespace it calls as `RapierApi3D`, and the `@dimforge/rapier3d-compat`
  namespace fits that type without a cast.
- **`@pierre/ecs/modules/transform-3d`.** `Position3DDef` is the pose of every
  body and collider, and `Rotation3DDef`, when present, its orientation.
- **`@pierre/ecs/modules/math`.** `Vec3` and `Quat` are the vector and
  rotation types of every field below. A `Quat` is `{ w, x, y, z }`; it need
  not be a unit quaternion.

## Running the simulation

```ts
import * as RAPIER from '@dimforge/rapier3d-compat';
import { RapierPhysics3D } from '@pierre/ecs/modules/physics-rapier-3d';

await RAPIER.init();
const physics = new RapierPhysics3D(RAPIER, { lengthUnit: 1 });
scheduler.add(physics.system({ phase: 'physics' }));
```

`RapierPhysics3D` owns one Rapier world. Each `step(world, dtMs)` builds Rapier
bodies and colliders from the components, pushes what game code changed,
steps Rapier, then writes poses and velocities back. `system()` does the same
from a scheduler's tick context (`dtMs`, `world`). Run it under a fixed tick:
Rapier is steadier with a constant, short timestep.

| Option | Default | Meaning |
| --- | --- | --- |
| `events` | none | Where collision and contact-force events go; see [Events](#events). |
| `gravity` | `{ x: 0, y: -9.81 * lengthUnit, z: 0 }` | Units per second squared; −y is down. |
| `lengthUnit` | `1` | Game units per metre. Rapier's default tolerances follow it, so set it to roughly the size of one metre in your game. |
| `positionIndexed` | `false` | Write positions through `world.move(Position3DDef, …)`, so a spatial index enabled on `Position3DDef` stays correct. |

What the step does for each entity:

- **Created.** An entity with `Position3DDef` and `RigidBody3DDef` gets a body
  at its pose, with `Rotation3DDef` as its orientation and `BodyVelocity3DDef`
  as its velocity. `Collider3DDef` adds a collider to that body. A collider
  without `RigidBody3DDef` and without `parent` is a fixed collider at the
  entity's pose, shifted and turned by its `offset`. A body may have no collider.
  `ExternalForce3DDef` and `ExternalImpulse3DDef` push the body, see
  [Forces and impulses](#forces-and-impulses).
- **Written back.** After the step, every awake `dynamic` or `kinematic` body
  writes its position into `Position3DDef`, its orientation into
  `Rotation3DDef` and its velocity into `BodyVelocity3DDef`, for the
  components the entity has. Add `Rotation3DDef` to see a body turn. Fixed and
  sleeping bodies are not written, so a stack at rest changes nothing.
- **Edited.** Set `Position3DDef`, `Rotation3DDef` or `BodyVelocity3DDef`
  between steps, with `set` or in place through `get`, and the body takes the
  new value: a teleport for dynamic and fixed bodies, a pushing move for
  `kinematic-position`, the driving velocity for `kinematic-velocity`. Values
  the step wrote itself count as unedited, and so does a `Rotation3DDef` or
  `BodyVelocity3DDef` added to a body that already moves: it starts from the
  body's state instead of snapping the body to its first value.
- **Changed.** Editing a `RigidBody3DDef` updates the body in place, with its
  colliders; changing `canSleep` rebuilds the body, keeping its motion.
  Editing a `Collider3DDef` rebuilds the collider. Removing `RigidBody3DDef`
  leaves its collider as a fixed one. Removing a component or the entity
  removes the Rapier objects.
- **Refused.** A shape Rapier cannot build, such as a convex hull whose points
  coincide, is skipped with one console warning and the entity keeps its body.

A `Rotation3DDef` need not be a unit quaternion: Rapier gets it normalised,
and an all-zero one counts as the identity. The step writes Rapier's own unit
quaternion back, and never reads it as an edit.

The geometry of a `convex-hull`, `trimesh`, `polyline` or `heightfield` is
checked by array identity, never element by element, so a step costs nothing
for a big mesh. Changing a point or a height in place is not seen: replace the
array (`shape.vertices = [...]`, or set a new `Collider3DDef`) to rebuild the
collider.

After `clearAll()` or `loadJSON()` replace the entities, call `reset()`: it
drops every Rapier object, and the next step rebuilds them from the
components. Stepping a different `EcsWorld` does the same. `dispose()` frees
the Rapier world.

`physics.world` is the Rapier `World`, `physics.body(id)` and
`physics.collider(id)` an entity's Rapier objects, all typed as your Rapier
build, and `physics.entityOfCollider(handle)` maps a collider handle back to
its entity. Read `physics.world` again after `reset()`: it is a new object.

## Components

```ts
import { Collider3DDef, RigidBody3DDef } from '@pierre/ecs/modules/physics-rapier-3d';
import { Position3DDef } from '@pierre/ecs/modules/transform-3d';

world.registerComponent(Position3DDef);
world.registerComponent(RigidBody3DDef);
world.registerComponent(Collider3DDef);

const crate = world.createEntity();
world.getStore(Position3DDef).set(crate, { x: 0, y: 5, z: 0 });
world.getStore(RigidBody3DDef).set(crate, { type: 'dynamic' });
world.getStore(Collider3DDef).set(crate, { friction: 0.6, shape: { d: 1, h: 1, kind: 'box', w: 1 } });
```

| Component | Value | Purpose |
| --- | --- | --- |
| `RigidBody3DDef` | `RigidBody3D` | How the entity moves: `type`, damping, gravity scale, locks per axis. Requires `Position3DDef`. |
| `Collider3DDef` | `Collider3D` | The shape and material. One per entity. Requires `Position3DDef`. With no `RigidBody3DDef` and no `parent` it is a fixed collider. |
| `BodyVelocity3DDef` | `BodyVelocity3D` | `vx`, `vy`, `vz` in units per second and `angularX`, `angularY`, `angularZ` in radians per second. Not `Velocity3DDef`, which the `motion-3d` integrator also moves. |
| `ExternalForce3DDef` | `ExternalLoad3D` | A force `x`, `y`, `z` and a torque `torqueX`, `torqueY`, `torqueZ`, applied on every step while present. |
| `ExternalImpulse3DDef` | `ExternalLoad3D` | A force and torque applied once, at the next step. |
| `Joint3DDef` | `Joint3D` | A joint between the bodies of two entities, on an entity of its own. |

All of them are plain JSON data. Deserializing validates every field and
throws on an unknown `type` or shape `kind`, a negative size, a joint with a
zero axis or a missing anchor, and the malformed geometry listed under
[Shapes](#shapes).

The component names carry `3d` (`rigid-body3d`, `collider3d`, `body-velocity3d`,
`external-force3d`, `external-impulse3d`, `joint3d`), so the 2D physics
components register in the same world without a clash.

### Body types

| `type` | Moves by |
| --- | --- |
| `dynamic` | the simulation: gravity, contacts, joints, forces |
| `fixed` | never |
| `kinematic-position` | following `Position3DDef` / `Rotation3DDef`, pushing what it meets |
| `kinematic-velocity` | its `BodyVelocity3DDef`, pushing what it meets |

`lockX`, `lockY` and `lockZ` stop the body moving along an axis;
`lockRotationX`, `lockRotationY` and `lockRotationZ` stop it turning about
one, and `lockRotation` locks all three.

### Shapes

```ts
type SimpleShape3D =
  | { kind: 'sphere'; radius: number }
  | { kind: 'box'; w: number; h: number; d: number; borderRadius?: number }
  | { kind: 'capsule'; height: number; radius: number }
  | { kind: 'cylinder'; height: number; radius: number; borderRadius?: number }
  | { kind: 'cone'; height: number; radius: number; borderRadius?: number }
  | { kind: 'segment'; a: Vec3; b: Vec3 }
  | { kind: 'triangle'; a: Vec3; b: Vec3; c: Vec3; borderRadius?: number }
  | { kind: 'convex-hull'; points: readonly number[]; borderRadius?: number }
  | { kind: 'trimesh'; vertices: readonly number[]; indices: readonly number[] }
  | { kind: 'polyline'; points: readonly number[] }
  | { kind: 'heightfield'; rows: number; cols: number; heights: readonly number[]; width: number; depth: number; height: number };

interface CompoundShape3D { kind: 'compound'; parts: readonly CompoundPart3D[] }
interface CompoundPart3D { shape: SimpleShape3D; x: number; y: number; z: number; rotation?: Quat }

type ColliderShape3D = SimpleShape3D | CompoundShape3D;
```

Every shape is centred on the entity's position, and sizes are full lengths:
a `box` of `w: 2` is 2 units wide, and a `cylinder` or `cone` of `height: 2`
is 2 units tall. `capsule`, `cylinder` and `cone` stand along y; a
`capsule`'s `height` is the distance between its two cap centres. A
`segment`, `triangle` and the geometry kinds take their points relative to
the position. A `borderRadius` rounds the corners: a rounded `box`,
`cylinder` or `cone` stays inside its size, while a rounded `triangle` or
`convex-hull` grows by `borderRadius` around its points.

The geometry kinds hold flat number arrays, so a mesh of thousands of
triangles stays a few objects: `points` and `vertices` are x, y, z triples
and `indices` are vertex-index triples, one per triangle. A `convex-hull`
needs at least four points that are not all on one plane. A `trimesh` needs a
triangle, an index count that is a multiple of 3 and indices within its
vertices; a `polyline` needs two points. A `trimesh` and a `polyline`
are hollow, so they suit fixed bodies. A `heightfield` has
`rows` × `cols` samples, both integers of at least 2; `heights` lists them
row by row with the rows along z, spread over `width` (x) and `depth` (z) and
scaled by `height`. Deserializing rejects every one of these when it is
violated.

Parts of a `compound` do not nest. For several shapes with different
materials, or a sensor riding on a body, give each its own entity and set
`parent` on its `Collider3DDef`.

### Colliders on another entity

```ts
const sensor = world.createEntity();
world.getStore(Position3DDef).set(sensor, { x: 0, y: 0, z: 0 });
world.getStore(Collider3DDef).set(sensor, {
  collisionEvents: true,
  offset: { x: 0, y: -1, z: 0 },
  parent: crate,
  sensor: true,
  shape: { d: 1, h: 0.2, kind: 'box', w: 1 },
});
```

A `Collider3DDef` with `parent`, on an entity with no `RigidBody3DDef`, rides the
parent entity's body at its `offset`, with its own shape, material and events.
Its events carry its own entity id. Its entity's `Position3DDef`, and
`Rotation3DDef` when it has one, are an output: each step writes where the
collider is, and an edit is undone. While the parent has no body the collider
waits, with nothing in Rapier; it attaches the step the parent gets one and
waits again when the parent loses it. An entity with its own `RigidBody3DDef`
ignores `parent`, with one console warning.

### Forces and impulses

`ExternalForce3DDef` pushes its body on every step while it is present, in units
per second squared times the body's mass; change or remove the component to
change or stop the push. A body with a non-zero force never falls asleep, so
it is written back on every step. The step resets the forces of a body that
has `ExternalForce3DDef`, so a force added through `physics.body(id)` on it is
lost. `ExternalImpulse3DDef` pushes once, at the next step, and the step then
removes the component. An impulse for an entity that has no body yet waits for
it, and one for a `fixed` or kinematic body is removed with no effect. Both
take `x`, `y`, `z` and `torqueX`, `torqueY`, `torqueZ`; a non-zero impulse
wakes a sleeping body.

### Queries

```ts
const hit = physics.castRay({ x: 0, y: 2, z: 0 }, { x: 0, y: 0, z: -1 }, 500, { exclude: player });
if (hit) console.log(hit.entity, hit.distance, hit.point, hit.normal);

const under = physics.intersectionsWithPoint(probe, { sensors: true });
const inZone = physics.intersectingWith(zone);
```

| Method | Returns |
| --- | --- |
| `castRay(origin, direction, maxDistance, options?)` | The nearest hit `{ entity, distance, point, normal }`, or `null`. |
| `castShape(shape, from, direction, maxDistance, options?)` | The first collider a moving shape touches, `{ entity, distance }`, or `null`. |
| `intersectionsWithPoint(point, options?)` | The entities whose colliders contain the point. |
| `intersectionsWithShape(shape, at, options?)` | The entities whose colliders overlap the shape. |
| `contactsWith(id)` | The entities touching this entity's collider. Sensors are not included. |
| `intersectingWith(id)` | The entities overlapping this entity's collider, where either is a sensor. |

A miss gives `null` or an empty array. `shape` is any `ColliderShape3D`, placed
at `{ x, y, z, rotation? }`; the rotation need not be a unit quaternion, and an
all-zero one is the identity. `options` takes `exclude`, an entity to skip along
with the other colliders on its body; `groups`, a `ColliderGroups3D` filter
matched as contacts match it; and `sensors`, to include sensors, which queries
skip by default. Queries see the world as of the last step: an entity created
since then is not found yet, and one destroyed since then still is. They return
only the colliders this module owns; one added through `physics.world` is
ignored. `contactsWith` counts a pair as touching when Rapier has a contact
point between them, which includes a gap of a hair's width. A sensor detects
every kind of body, so `intersectingWith` also lists a `kinematic-position` body
inside a fixed sensor. A `direction` is normalised; a zero one, a negative
distance, and a point, origin or pose that is not finite throw a
`RangeError`; so does a shape that a `Collider3DDef` would reject for its
sizes or geometry. A ray that starts inside a collider reports a zero
`normal`. A query shape is checked
like a collider's, so a `trimesh` or `heightfield` copies its arrays on every
call: query with a small shape.

### Events

```ts
import { EventBus } from '@pierre/ecs';
import type { PhysicsEvent3D } from '@pierre/ecs/modules/physics-rapier-3d';

const events = new EventBus<PhysicsEvent3D>();
const physics = new RapierPhysics3D(RAPIER, { events });
events.on('CollisionStarted', e => console.log(e.a, e.b, e.sensor));
// after the physics step, in your own system:
events.flush();
```

With an `events` sink, colliders with `collisionEvents` send `CollisionStarted`
and `CollisionEnded` when a pair starts and stops touching; for a sensor, when
it starts and stops overlapping. A collider with `contactForceThreshold` sends
`ContactForce` on each step the force on it passes that value. `a` and `b` are
the entities of the two colliders, and `sensor` is true when either is a
sensor. An event for a collider that was removed that step is dropped: editing
a `Collider3DDef` rebuilds the collider, so the old pair never sends its
`CollisionEnded` and the new collider sends a new `CollisionStarted`. `events`
is any object with an `emit`, so a game's `EventBus` fits; the module emits at
the end of the step and never flushes. If `emit` throws, the step still sends
the rest of its events, then rethrows the first error. With no sink, nothing is
built and the two collider settings do nothing.

### Joints

```ts
type Joint3D =
  | (JointBase3D & { kind: 'fixed'; rotation?: Quat })
  | (JointBase3D & { kind: 'spherical' })
  | (JointBase3D & { kind: 'revolute'; axis: Vec3; axisB?: Vec3; limits?: JointLimits3D; motor?: JointMotor3D })
  | (JointBase3D & { kind: 'prismatic'; axis: Vec3; limits?: JointLimits3D; motor?: JointMotor3D })
  | (JointBase3D & { kind: 'rope'; length: number })
  | (JointBase3D & { kind: 'spring'; damping: number; restLength: number; stiffness: number });
```

`JointBase3D` holds the two entities `a` and `b`, the `anchorA` and `anchorB`
points in each body's local frame, `contactsEnabled` (default false) and
`multibody`. A `fixed` joint's `rotation` is the orientation of body `b`
relative to body `a` that the weld holds; it need not be a unit quaternion,
and an all-zero one counts as the identity. A `spherical` joint keeps the
anchors together and lets the bodies turn freely. A `revolute` joint turns
about `axis` in body `a`'s frame, and about `axisB` in body `b`'s, `axis` by
default; give `axisB` when the two bodies start turned differently, so both
axes name the same hinge in the world. A prismatic joint slides along `axis`.
`axis` and `axisB` need not be unit vectors. `limits` are radians for a
revolute joint and units for a prismatic one. A joint between an entity and
itself, and a zero `axis` or `axisB`, are rejected.

A joint exists while both its entities have bodies. If one of them has none yet,
the joint waits and is created the step it gets one; if one is destroyed, the
joint goes with it, and it goes when its own entity goes. Editing a `Joint3DDef`
rebuilds the joint. `physics.joint(id)` is the Rapier joint, an impulse joint
or, with `multibody`, a multibody joint, or `undefined` while it waits.
`spring` and `rope` act between the two anchors. A motor with only a
`velocity` spins at that speed with `damping` as its strength (`stiffness` is
unused); with a `target`, or with neither, `stiffness` and `damping` pull
towards the target, 0 by default. A `spherical` joint has no `limits` and no
motor.

```ts
import { Joint3DDef } from '@pierre/ecs/modules/physics-rapier-3d';

world.registerComponent(Joint3DDef);

// A door: body `door` hangs from `frame` and turns about y, up to a quarter turn.
const hinge = world.createEntity();
world.getStore(Joint3DDef).set(hinge, {
  a: frame,
  anchorA: { x: 1, y: 0, z: 0 },
  anchorB: { x: -1, y: 0, z: 0 },
  axis: { x: 0, y: 1, z: 0 },
  b: door,
  kind: 'revolute',
  limits: [0, Math.PI / 2],
});
```

With `multibody: true` a body can hang from at most one multibody joint, and
the joints cannot form a loop. Rapier panics on a loop and cannot recover, so
the module checks first and skips such a joint with one console warning. A
skipped joint is tried again each step, so it appears once the joint that
blocked it is gone. Rapier's multibody joints take no revolute `limits` and no
`motor`: such a joint is built without them, with one warning. Prismatic
`limits` work in both modes.

## Rapier types

```ts
interface RapierApi3D { /* the members of the Rapier namespace the module calls */ }
```

`RapierApi3D` lists only what the module calls, with the matching
`RapierWorld3D`, `RapierRigidBody3D`, `RapierCollider3D` and description types.
