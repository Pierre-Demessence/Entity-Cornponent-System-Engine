# `@pierre/ecs/modules/physics-rapier`

Rigid-body physics for 2D games on [Rapier](https://rapier.rs): bodies,
colliders, joints and forces as plain components on your entities.

## Dependencies

- **Rapier.** Install `@dimforge/rapier2d-compat` in your game; it is an
  optional peer dependency, so projects that do not use this module never
  pull it. The module imports nothing from it: it describes the part of the
  Rapier namespace it calls as `RapierApi2D`, and the `@dimforge/rapier2d-compat`
  namespace fits that type without a cast.
- **`@pierre/ecs/modules/transform`.** `PositionDef` is the pose of every
  body and collider, and `RotationDef`, when present, its angle.

## Running the simulation

```ts
import * as RAPIER from '@dimforge/rapier2d-compat';
import { RapierPhysics } from '@pierre/ecs/modules/physics-rapier';

await RAPIER.init();
const physics = new RapierPhysics(RAPIER, { lengthUnit: 32 });
scheduler.add(physics.system({ phase: 'physics' }));
```

`RapierPhysics` owns one Rapier world. Each `step(world, dtMs)` builds Rapier
bodies and colliders from the components, pushes what game code changed,
steps Rapier, then writes poses and velocities back. `system()` does the same
from a scheduler's tick context (`dtMs`, `world`). Run it under a fixed tick,
and keep the step short: a step of half a second or more makes Rapier stand
still.

| Option | Default | Meaning |
| --- | --- | --- |
| `events` | none | Where collision and contact-force events go; see [Events](#events). |
| `gravity` | `{ x: 0, y: 9.81 * lengthUnit }` | Units per second squared; +y is down. |
| `lengthUnit` | `1` | Game units per metre. Rapier's default tolerances follow it, so set it to roughly the size of one metre in your game. |
| `positionIndexed` | `false` | Write positions through `world.move(PositionDef, …)`, so a spatial index enabled on `PositionDef` stays correct. |

What the step does for each entity:

- **Created.** An entity with `PositionDef` and `RigidBodyDef` gets a body at
  its pose, with `RotationDef` as its angle and `BodyVelocityDef` as its
  velocity. `ColliderDef` adds a collider to that body. A collider without
  `RigidBodyDef` is a fixed collider at the entity's pose, shifted by its
  `offset`. A body may have no collider. `ExternalForceDef` and
  `ExternalImpulseDef` push the body, see [Forces and impulses](#forces-and-impulses).
- **Written back.** After the step, every awake `dynamic` or `kinematic` body
  writes its position into `PositionDef`, its angle into `RotationDef` and its
  velocity into `BodyVelocityDef`, for the components the entity has. Add
  `RotationDef` to see a body turn. Fixed and sleeping bodies are not written,
  so a stack at rest changes nothing.
- **Edited.** Set `PositionDef`, `RotationDef` or `BodyVelocityDef` between
  steps, with `set` or in place through `get`, and the body takes the new
  value: a teleport for dynamic and fixed bodies, a pushing move for
  `kinematic-position`, the driving velocity for `kinematic-velocity`. Values
  the step wrote itself count as unedited, and so does a `RotationDef` or
  `BodyVelocityDef` added to a body that already moves: it starts from the
  body's state instead of snapping the body to its first value.
- **Changed.** Editing a `RigidBodyDef` updates the body in place, with its
  colliders; changing `canSleep` rebuilds the body, keeping its motion.
  Editing a `ColliderDef` rebuilds the collider. Removing `RigidBodyDef`
  leaves its collider as a fixed one. Removing a component or the entity
  removes the Rapier objects.
- **Refused.** A shape Rapier cannot build, such as a polygon whose points
  coincide, is skipped with one console warning and the entity keeps its body.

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
import { ColliderDef, RigidBodyDef } from '@pierre/ecs/modules/physics-rapier';
import { PositionDef } from '@pierre/ecs/modules/transform';

world.registerComponent(PositionDef);
world.registerComponent(RigidBodyDef);
world.registerComponent(ColliderDef);

const crate = world.createEntity();
world.getStore(PositionDef).set(crate, { x: 120, y: 40 });
world.getStore(RigidBodyDef).set(crate, { type: 'dynamic' });
world.getStore(ColliderDef).set(crate, { friction: 0.6, shape: { h: 32, kind: 'box', w: 32 } });
```

| Component | Value | Purpose |
| --- | --- | --- |
| `RigidBodyDef` | `RigidBody` | How the entity moves: `type`, damping, gravity scale, locks. Requires `PositionDef`. |
| `ColliderDef` | `Collider` | The shape and material. One per entity. Requires `PositionDef`. With no `RigidBodyDef` it is a fixed collider. |
| `BodyVelocityDef` | `BodyVelocity` | `vx`, `vy` and `angular`, in units and radians per second. Not `VelocityDef`, which the `motion` integrator also moves. |
| `ExternalForceDef` | `ExternalLoad` | A force and torque applied on every step while present. |
| `ExternalImpulseDef` | `ExternalLoad` | A force and torque applied once, at the next step. |
| `JointDef` | `Joint` | A joint between the bodies of two entities, on an entity of its own. |

All of them are plain JSON data. Deserializing validates every field and
throws on an unknown `type` or shape `kind`, a negative size, a polygon with
fewer than three points or with all points on one line, and a joint with a
missing anchor.

### Body types

| `type` | Moves by |
| --- | --- |
| `dynamic` | the simulation: gravity, contacts, joints, forces |
| `fixed` | never |
| `kinematic-position` | following `PositionDef` / `RotationDef`, pushing what it meets |
| `kinematic-velocity` | its `BodyVelocityDef`, pushing what it meets |

### Shapes

```ts
type SimpleShape =
  | { kind: 'circle'; radius: number }
  | { kind: 'box'; w: number; h: number; borderRadius?: number }
  | { kind: 'capsule'; height: number; radius: number }
  | { kind: 'segment'; a: PhysicsPoint; b: PhysicsPoint }
  | { kind: 'triangle'; a: PhysicsPoint; b: PhysicsPoint; c: PhysicsPoint; borderRadius?: number }
  | { kind: 'polygon'; points: readonly PhysicsPoint[]; borderRadius?: number }
  | { kind: 'polyline'; points: readonly PhysicsPoint[] }
  | { kind: 'heightfield'; heights: readonly number[]; width: number; height: number };

interface CompoundShape { kind: 'compound'; parts: readonly CompoundPart[] }
interface CompoundPart { shape: SimpleShape; x: number; y: number; angle: number }

type ColliderShape = SimpleShape | CompoundShape;
```

Circles, boxes, capsules and heightfields are centred on the entity's
position. That differs from `ShapeAabbDef`, which anchors at its top-left
corner. Segments, triangles, polygons and polylines take their points
relative to the position. Sizes are full lengths:
a `box` of `w: 32` is 32 units wide, and a `capsule`'s `height` is the
distance between its two cap centres. A `polygon` is the convex hull of its
points. A `borderRadius` rounds the corners: a rounded `box` stays inside its
`w` × `h`, while a rounded `triangle` or `polygon` grows by `borderRadius`
around its points. A `polyline` is hollow, so it suits fixed bodies. A `heightfield`
spreads its `heights` evenly over `width` and scales them by `height`.

Parts of a `compound` do not nest. For several shapes with different
materials, or a sensor riding on a body, give each its own entity and set
`parent` on its `ColliderDef`.

### Colliders on another entity

```ts
const sensor = world.createEntity();
world.getStore(PositionDef).set(sensor, { x: 0, y: 0 });
world.getStore(ColliderDef).set(sensor, {
  collisionEvents: true,
  offset: { angle: 0, x: 0, y: -24 },
  parent: crate,
  sensor: true,
  shape: { h: 8, kind: 'box', w: 32 },
});
```

A `ColliderDef` with `parent`, on an entity with no `RigidBodyDef`, rides the
parent entity's body at its `offset`, with its own shape, material and events.
Its events carry its own entity id. Its entity's `PositionDef`, and `RotationDef`
when it has one, are an output: each step writes where the collider is, and an
edit is undone. While the parent has no body the collider waits, with nothing
in Rapier; it attaches the step the parent gets one and waits again when the
parent loses it. An entity with its own `RigidBodyDef` ignores `parent`, with
one console warning.

### Forces and impulses

`ExternalForceDef` pushes its body on every step while it is present, in units
per second squared times the body's mass; change or remove the component to
change or stop the push. A body with a non-zero force never falls asleep, so
it is written back on every step. The step resets the forces of a body that
has `ExternalForceDef`, so a force added through `physics.body(id)` on it is
lost. `ExternalImpulseDef` pushes once, at the next step, and the step then
removes the component. An impulse for an entity that has no body yet waits for
it, and one for a `fixed` or kinematic body is removed with no effect. Both
take `x`, `y` and `torque`; a non-zero impulse wakes a sleeping body.

### Queries

```ts
const hit = physics.castRay({ x: 100, y: 40 }, { x: 1, y: 0 }, 500, { exclude: player });
if (hit) console.log(hit.entity, hit.distance, hit.point, hit.normal);

const under = physics.intersectionsWithPoint(pointer, { sensors: true });
const inBasket = physics.intersectingWith(basket);
```

| Method | Returns |
| --- | --- |
| `castRay(origin, direction, maxDistance, options?)` | The nearest hit `{ entity, distance, point, normal }`, or `null`. |
| `castShape(shape, from, direction, maxDistance, options?)` | The first collider a moving shape touches, `{ entity, distance }`, or `null`. |
| `intersectionsWithPoint(point, options?)` | The entities whose colliders contain the point. |
| `intersectionsWithShape(shape, at, options?)` | The entities whose colliders overlap the shape. |
| `contactsWith(id)` | The entities touching this entity's collider. Sensors are not included. |
| `intersectingWith(id)` | The entities overlapping this entity's collider, where either is a sensor. |

A miss gives `null` or an empty array. `shape` is any `ColliderShape`, placed
at `{ x, y, angle? }`. `options` takes `exclude`, an entity to skip along with
the other colliders on its body; `groups`, a `ColliderGroups` filter matched
as contacts match it; and `sensors`, to include sensors, which queries skip by
default. Queries see the world as of the last step: an entity created since
then is not found yet, and one destroyed since then still is. They return only
the colliders this module owns; one added through `physics.world` is ignored.
`contactsWith` counts a pair as touching when Rapier has a contact point
between them, which includes a gap of a hair's width. A sensor detects every
kind of body, so `intersectingWith` also lists a `kinematic-position` body
inside a fixed sensor. A `direction` is normalised; a zero one, a negative
distance, a point, origin or pose that is not finite, and a shape that a
`ColliderDef` would reject, throw a `RangeError`.

### Events

```ts
import { EventBus } from '@pierre/ecs';
import type { PhysicsEvent } from '@pierre/ecs/modules/physics-rapier';

const events = new EventBus<PhysicsEvent>();
const physics = new RapierPhysics(RAPIER, { events });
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
a `ColliderDef` rebuilds the collider, so the old pair never sends its
`CollisionEnded` and the new collider sends a new `CollisionStarted`. `events`
is any object with an `emit`, so a game's `EventBus` fits; the module emits at
the end of the step and never flushes. If `emit` throws, the step still sends
the rest of its events, then rethrows the first error. With no sink, nothing is
built and the two collider settings do nothing.

### Joints

```ts
type Joint =
  | (JointBase & { kind: 'fixed'; angle?: number })
  | (JointBase & { kind: 'revolute'; limits?: JointLimits; motor?: JointMotor })
  | (JointBase & { kind: 'prismatic'; axis: PhysicsPoint; limits?: JointLimits; motor?: JointMotor })
  | (JointBase & { kind: 'rope'; length: number })
  | (JointBase & { kind: 'spring'; damping: number; restLength: number; stiffness: number });
```

`JointBase` holds the two entities `a` and `b`, the `anchorA` and `anchorB`
points in each body's local frame, `contactsEnabled` (default false) and
`multibody`. `limits` are radians for a revolute joint and units for a
prismatic one. A joint between an entity and itself is rejected.

A joint exists while both its entities have bodies. If one of them has none yet,
the joint waits and is created the step it gets one; if one is destroyed, the
joint goes with it, and it goes when its own entity goes. Editing a `JointDef`
rebuilds the joint. `physics.joint(id)` is the Rapier joint, an impulse joint
or, with `multibody`, a multibody joint, or `undefined` while it waits. A `fixed` joint's `angle` is the rotation of body `b` relative
to body `a` that the weld holds; `spring` and `rope` act between the two
anchors. A motor with only a `velocity` spins at that speed with `damping` as
its strength (`stiffness` is unused); with a `target`, or with neither,
`stiffness` and `damping` pull towards the target, 0 by default.

With `multibody: true` a body can hang from at most one multibody joint, and
the joints cannot form a loop. Rapier panics on a loop and cannot recover, so
the module checks first and skips such a joint with one console warning. A
skipped joint is tried again each step, so it appears once the joint that
blocked it is gone. Rapier's multibody joints take no revolute `limits` and no
`motor`: such a joint is built without them, with one warning. Prismatic
`limits` work in both modes.

## Rapier types

```ts
interface RapierApi2D { /* the members of the Rapier namespace the module calls */ }
```

`RapierApi2D` lists only what the module calls, with the matching
`RapierWorld`, `RapierRigidBody`, `RapierCollider` and description types.
