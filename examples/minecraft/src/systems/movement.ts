import type { SchedulableSystem } from '@pierre/ecs';
import type { Aabb3 } from '@pierre/ecs/modules/collision-3d';

import type { GameState } from '../game';

import { moveVoxelBox } from '@pierre/ecs/modules/voxel';

import { GroundedDef, Position3DDef, ShapeAabb3DDef, Velocity3DDef } from '../components';
import { GRAVITY, MAX_FALL_SPEED } from '../game';
import { collidesAt } from '../voxels';

/**
 * Gravity, then one voxel move of the player's box. Blocks are not entities, so
 * `moveVoxelBox` moves it through the solid cells of the grid (`collidesAt`)
 * instead of running `modules/kinematics-3d`: a blocked axis stops there and
 * zeroes its velocity, and a downward contact sets `onGround`. While the
 * player is held at spawn there is neither gravity nor motion.
 */
export const movementSystem: SchedulableSystem<GameState> = {
  name: 'movement',
  runAfter: ['input'],
  run(ctx) {
    if (ctx.playerId == null || ctx.spawning)
      return;
    const pos = ctx.world.getStore(Position3DDef).get(ctx.playerId);
    const vel = ctx.world.getStore(Velocity3DDef).get(ctx.playerId);
    const shape = ctx.world.getStore(ShapeAabb3DDef).get(ctx.playerId);
    const grounded = ctx.world.getStore(GroundedDef).get(ctx.playerId);
    if (!pos || !vel || !shape || !grounded)
      return;

    const dt = ctx.dtMs / 1000;
    vel.vy = Math.max(vel.vy - GRAVITY * dt, -MAX_FALL_SPEED);

    const grid = ctx.world.grid;
    const box: Aabb3 = { center: pos, half: { x: shape.w / 2, y: shape.h / 2, z: shape.d / 2 } };
    const { motion, resting } = moveVoxelBox(
      (x, y, z) => collidesAt(grid, ctx.world.hasData, x, y, z),
      box,
      { x: vel.vx * dt, y: vel.vy * dt, z: vel.vz * dt },
    );
    pos.x += motion.x;
    pos.y += motion.y;
    pos.z += motion.z;
    if (resting.x !== 0)
      vel.vx = 0;
    if (resting.y !== 0)
      vel.vy = 0;
    if (resting.z !== 0)
      vel.vz = 0;
    grounded.onGround = resting.y === -1;
  },
};
