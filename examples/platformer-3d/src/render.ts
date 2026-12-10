import type { EcsWorld, TagDef } from '@pierre/ecs';
import type { SceneGraphEntry } from '@pierre/ecs/modules/render-scene-graph';
import type { RenderSize } from '@pierre/ecs/modules/render-three';

import type { Position3D, ShapeAabb3D } from './components';
import type { GameState } from './game';

import { SceneGraphRenderer } from '@pierre/ecs/modules/render-scene-graph';
import { resizeThreeRenderer, syncThreeCamera } from '@pierre/ecs/modules/render-three';
import * as THREE from 'three';

import {
  CoinTag,
  PlayerTag,
  Position3DDef,
  ShapeAabb3DDef,
  StaticBodyTag,
} from './components';

export interface Renderer3D {
  domElement: HTMLCanvasElement;
  dispose: () => void;
  render: (state: GameState) => void;
  /** Resize the drawing buffer. The aspect follows the camera's `Camera3D` viewport — update that too. */
  resize: (size: RenderSize) => void;
}

/**
 * three.js adapter. Owns the scene graph; reconciles every render
 * frame by walking player + static + coin tags and mirroring their
 * Position3D/ShapeAabb3D into a matching `THREE.Mesh`. ECS is the
 * source of truth; meshes are purely derived.
 */
export function makeRenderer(canvas: HTMLCanvasElement, size: RenderSize): Renderer3D {
  const renderer = new THREE.WebGLRenderer({ antialias: true, canvas });
  resizeThreeRenderer(renderer, size, { updateStyle: false });
  renderer.setClearColor(0x0B0D10, 1);

  const scene = new THREE.Scene();
  scene.fog = new THREE.Fog(0x0B0D10, 20, 50);

  const camera = new THREE.PerspectiveCamera(60, size.width / size.height, 0.1, 200);

  scene.add(new THREE.AmbientLight(0xFFFFFF, 0.55));
  const dir = new THREE.DirectionalLight(0xFFFFFF, 0.9);
  dir.position.set(6, 12, 4);
  scene.add(dir);

  // Soft ground grid for spatial reference
  const grid = new THREE.GridHelper(40, 40, 0x3A4150, 0x222832);
  grid.position.y = -0.99;
  scene.add(grid);

  // Reusable shared geometry (each mesh still gets its own scaled transform)
  const unitBox = new THREE.BoxGeometry(1, 1, 1);
  const unitSphere = new THREE.SphereGeometry(0.5, 20, 14);

  const playerMat = new THREE.MeshStandardMaterial({ color: 0x58C4FF, metalness: 0.1, roughness: 0.4 });
  const staticMat = new THREE.MeshStandardMaterial({ color: 0x5A6577, roughness: 0.9 });
  const coinMat = new THREE.MeshStandardMaterial({ color: 0xF4C542, emissive: 0x664A00, roughness: 0.3 });

  const boxOf = (material: THREE.Material) => (): THREE.Mesh => new THREE.Mesh(unitBox, material);
  const syncBox = (mesh: THREE.Mesh, [, p, a]: SceneGraphEntry<[Position3D, ShapeAabb3D]>): void => {
    mesh.position.set(p.x, p.y, p.z);
    mesh.scale.set(a.w, a.h, a.d);
  };
  const bodiesTagged = (tag: TagDef) => (world: EcsWorld) =>
    world.query(Position3DDef, ShapeAabb3DDef).withTag(world.getTag(tag));

  const passes = [
    new SceneGraphRenderer({ create: boxOf(playerMat), select: bodiesTagged(PlayerTag), sync: syncBox }),
    new SceneGraphRenderer({ create: boxOf(staticMat), select: bodiesTagged(StaticBodyTag), sync: syncBox }),
    new SceneGraphRenderer({
      select: bodiesTagged(CoinTag),
      create: () => new THREE.Mesh(unitSphere, coinMat),
      sync: (mesh, [, p, a]) => {
        mesh.position.set(p.x, p.y, p.z);
        mesh.scale.setScalar(a.w);
        mesh.rotation.y += 0.03;
      },
    }),
  ];

  return {
    domElement: renderer.domElement,
    dispose() {
      // Meshes are not disposed individually; they share the unitBox / unitSphere
      // geometries and the three *Mat materials, all disposed below.
      for (const pass of passes)
        pass.dispose(scene);
      scene.remove(grid);
      grid.geometry.dispose();
      (grid.material as THREE.Material).dispose();
      unitBox.dispose();
      unitSphere.dispose();
      playerMat.dispose();
      staticMat.dispose();
      coinMat.dispose();
      renderer.dispose();
    },
    render(state) {
      for (const pass of passes)
        pass.render({ graph: scene, world: state.world });
      if (state.cameraId != null)
        syncThreeCamera(state.world, state.cameraId, camera);
      renderer.render(scene, camera);
    },
    resize(next) {
      resizeThreeRenderer(renderer, next, { updateStyle: false });
    },
  };
}

// Re-export the tag refs used above so consumers can import them from here if they want;
// the renderer itself walks the tags directly.
export { CoinTag, PlayerTag, StaticBodyTag };
