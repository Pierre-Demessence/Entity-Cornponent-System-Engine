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

Every shape is centred on the entity's position. That differs from
`ShapeAabbDef`, which anchors at its top-left corner. Sizes are full lengths:
a `box` of `w: 32` is 32 units wide, and a `capsule`'s `height` is the
distance between its two cap centres. A `polygon` is the convex hull of its
points. A `polyline` is hollow, so it suits fixed bodies. A `heightfield`
spreads its `heights` evenly over `width` and scales them by `height`.

Parts of a `compound` do not nest. For several shapes with different
materials, or a sensor riding on a body, give each its own entity and set
`parent` on its `ColliderDef`.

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

## Rapier types

```ts
interface RapierApi2D { /* the members of the Rapier namespace the module calls */ }
```

`RapierApi2D` lists only what the module calls, with the matching
`RapierWorld`, `RapierRigidBody`, `RapierCollider` and description types.
