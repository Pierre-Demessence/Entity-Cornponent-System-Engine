import type { RenderSize } from '@pierre/ecs/modules/render-three';

import type { GameState } from './game';

import { SceneGraphRenderer } from '@pierre/ecs/modules/render-scene-graph';
import { resizeThreeRenderer, syncThreeCamera } from '@pierre/ecs/modules/render-three';
import * as THREE from 'three';

import { ChunkDef, ChunkTag } from './components';
import { CAMERA_FAR, CAMERA_NEAR } from './game';
import { CHUNK } from './voxels';

export interface Renderer3D {
  domElement: HTMLCanvasElement;
  dispose: () => void;
  render: (state: GameState) => void;
  /** Drop every chunk mesh; call after `resetGame`, whose entity ids restart. */
  reset: () => void;
  /** Resize the drawing buffer to the viewport's size. The aspect follows the camera's `Camera3D` viewport. */
  resize: (size: RenderSize) => void;
}

const SKY = 0x8EC5F0;
/** Fog starts here and is total at `FOG_FAR`, inside the mesh load radius (mesh-streamer.ts), so the edge of the meshed world is never seen. */
const FOG_NEAR = 600;
const FOG_FAR = 1000;

/** What a renderer draws the sky and the distance with; the defaults are the game's own. */
export interface RendererLook {
  /** The colour behind the world. */
  clearColor?: number;
  /** Whether distant terrain fades into the sky. Default `true`. */
  fog?: boolean;
}

/**
 * three.js adapter. Each chunk entity gets one `THREE.Mesh` at its node's
 * origin; its geometry is rebuilt from the mesh streamer's arrays only when the
 * entity's `mesh` counter differs from the one last built, and the mesh is
 * hidden when the frustum cull marked it out of view.
 */
export function makeRenderer(canvas: HTMLCanvasElement, size: RenderSize, look: RendererLook = {}): Renderer3D {
  const renderer = new THREE.WebGLRenderer({ antialias: true, canvas });
  resizeThreeRenderer(renderer, size, { updateStyle: false });
  const sky = look.clearColor ?? SKY;
  renderer.setClearColor(sky, 1);

  const scene = new THREE.Scene();
  if (look.fog ?? true)
    scene.fog = new THREE.Fog(sky, FOG_NEAR, FOG_FAR);
  const camera = new THREE.PerspectiveCamera(70, size.width / size.height, CAMERA_NEAR, CAMERA_FAR);

  const material = new THREE.MeshBasicMaterial({ vertexColors: true });
  const builtCount = new WeakMap<THREE.Mesh, number>();

  const chunks = new SceneGraphRenderer({
    create: () => new THREE.Mesh(new THREE.BufferGeometry(), material),
    select: world => world.query(ChunkDef).withTag(world.getTag(ChunkTag)),
    remove: (mesh) => {
      mesh.geometry.dispose();
    },
    sync: (mesh, [, chunk], world) => {
      mesh.visible = chunk.visible === 1;
      if (builtCount.get(mesh) === chunk.mesh || !mesh.visible)
        return;
      const entry = (world as GameState['world']).meshStreamer.get(chunk.cx, 0, chunk.cz, chunk.level);
      if (!entry)
        return;
      const { colors, indices, positions } = entry.mesh;
      mesh.geometry.dispose();
      const geo = new THREE.BufferGeometry();
      geo.setAttribute('position', new THREE.BufferAttribute(positions, 3));
      geo.setAttribute('color', new THREE.BufferAttribute(colors, 3));
      geo.setIndex(new THREE.BufferAttribute(indices, 1));
      geo.computeBoundingSphere();
      mesh.geometry = geo;
      const span = CHUNK * 2 ** chunk.level;
      mesh.position.set(chunk.cx * span, 0, chunk.cz * span); // positions are local to the node's corner
      mesh.frustumCulled = false; // the ECS cull already decided
      builtCount.set(mesh, chunk.mesh);
    },
  });

  // Wireframe cube around the targeted block.
  const outlineGeo = new THREE.EdgesGeometry(new THREE.BoxGeometry(1.004, 1.004, 1.004));
  const outlineMat = new THREE.LineBasicMaterial({ color: 0x000000 });
  const outline = new THREE.LineSegments(outlineGeo, outlineMat);
  outline.visible = false;
  scene.add(outline);

  return {
    domElement: renderer.domElement,
    dispose() {
      chunks.dispose(scene);
      material.dispose();
      outlineGeo.dispose();
      outlineMat.dispose();
      renderer.dispose();
    },
    render(state) {
      chunks.render({ graph: scene, world: state.world });
      const t = state.target;
      outline.visible = t != null;
      if (t)
        outline.position.set(t.cell.x + 0.5, t.cell.y + 0.5, t.cell.z + 0.5);
      if (state.cameraId != null)
        syncThreeCamera(state.world, state.cameraId, camera);
      renderer.render(scene, camera);
    },
    reset() {
      chunks.dispose(scene);
    },
    resize(next) {
      resizeThreeRenderer(renderer, next, { updateStyle: false });
    },
  };
}
