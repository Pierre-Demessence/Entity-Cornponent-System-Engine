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
| `Collider3DDef` | `Collider3D` | The shape and material. One per entity. Requires `Position3DDef`. With no `RigidBody3DDef` it is a fixed collider. |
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
relative to body `a` that the weld holds. A `spherical` joint keeps the
anchors together and lets the bodies turn freely. A `revolute` joint turns
about `axis` in body `a`'s frame, and about `axisB` in body `b`'s, `axis` by
default. `limits` are radians for a revolute joint and units for a prismatic
one. A joint between an entity and itself, and a zero `axis` or `axisB`, are
rejected.

## Rapier types

```ts
interface RapierApi3D { /* the members of the Rapier namespace the module calls */ }
```

`RapierApi3D` lists only what the module calls, with the matching
`RapierWorld3D`, `RapierRigidBody3D`, `RapierCollider3D` and description types.
