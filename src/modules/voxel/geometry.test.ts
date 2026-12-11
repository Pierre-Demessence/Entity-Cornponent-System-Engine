import type { VoxelMesh } from './geometry';
import type { VoxelQuads } from './mesher';

import { describe, expect, it } from 'vitest';

import { voxelQuadsToMesh } from './geometry';
import { meshGreedyQuads, meshVisibleFaces, VOXEL_FACE_NORMALS, VoxelFace } from './mesher';
import { VoxelGrid } from './voxel-grid';

const v3 = (x: number, y: number, z: number) => ({ x, y, z });

function point(mesh: VoxelMesh, vertex: number): number[] {
  return [...mesh.positions.slice(vertex * 3, vertex * 3 + 3)];
}

/** The geometric normal of a triangle of the mesh, by the cross product of two edges. */
function triangleNormal(mesh: VoxelMesh, i0: number, i1: number, i2: number): number[] {
  const a = point(mesh, i0);
  const b = point(mesh, i1);
  const c = point(mesh, i2);
  const e1 = [b[0]! - a[0]!, b[1]! - a[1]!, b[2]! - a[2]!];
  const e2 = [c[0]! - a[0]!, c[1]! - a[1]!, c[2]! - a[2]!];
  return [
    e1[1]! * e2[2]! - e1[2]! * e2[1]!,
    e1[2]! * e2[0]! - e1[0]! * e2[2]!,
    e1[0]! * e2[1]! - e1[1]! * e2[0]!,
  ];
}

function handBuilt(face: number, ao: number[], size = [1, 1], origin = [0, 0, 0]): VoxelQuads {
  return {
    id: Uint32Array.of(1),
    ambientOcclusion: true,
    ao: Uint8Array.from(ao),
    count: 1,
    face: Uint8Array.of(face),
    min: v3(0, 0, 0),
    origin: Int32Array.from(origin),
    size: Int32Array.from(size),
  };
}

function cube(): VoxelQuads {
  const grid = new VoxelGrid({ idType: 'uint8' });
  grid.set(0, 0, 0, 1);
  return meshVisibleFaces(grid, { min: v3(0, 0, 0), size: v3(1, 1, 1) });
}

describe('voxelQuadsToMesh', () => {
  it('lays out four vertices and six indices per quad', () => {
    const mesh = voxelQuadsToMesh(cube());
    expect(mesh.positions.length).toBe(6 * 12);
    expect(mesh.normals.length).toBe(6 * 12);
    expect(mesh.uvs.length).toBe(6 * 8);
    expect(mesh.indices.length).toBe(36);
    expect(mesh.indices).toBeInstanceOf(Uint32Array);
    expect(mesh.colors).toBeUndefined();
    expect(mesh.occlusion).toBeUndefined();
    expect(Math.max(...mesh.indices)).toBe(23);
  });

  it('returns empty arrays for no quads', () => {
    const grid = new VoxelGrid();
    const mesh = voxelQuadsToMesh(meshVisibleFaces(grid, { min: v3(0, 0, 0), size: v3(4, 4, 4) }), { color: () => 0 });
    expect(mesh.positions.length).toBe(0);
    expect(mesh.indices.length).toBe(0);
    expect(mesh.colors?.length).toBe(0);
  });

  it('winds both triangles of every face counter-clockwise seen from outside', () => {
    const quads = cube();
    const mesh = voxelQuadsToMesh(quads);
    for (let q = 0; q < quads.count; q++) {
      const normal = VOXEL_FACE_NORMALS[quads.face[q]!]!;
      for (let t = 0; t < 2; t++) {
        const i = q * 6 + t * 3;
        const cross = triangleNormal(mesh, mesh.indices[i]!, mesh.indices[i + 1]!, mesh.indices[i + 2]!);
        expect(cross.map(c => c + 0)).toEqual([normal.x, normal.y, normal.z]);
      }
      // The normal attribute agrees on all four vertices.
      for (let k = 0; k < 4; k++)
        expect([...mesh.normals.slice((q * 4 + k) * 3, (q * 4 + k) * 3 + 3)]).toEqual([normal.x, normal.y, normal.z]);
    }
  });

  it('winds greedy quads of every face the same way', () => {
    const grid = new VoxelGrid({ idType: 'uint8' });
    grid.fill(v3(-2, 1, 3), v3(5, 2, 3), 1);
    const quads = meshGreedyQuads(grid, { min: v3(-3, 0, 2), size: v3(8, 5, 6) });
    const mesh = voxelQuadsToMesh(quads);
    expect(quads.count).toBe(6);
    for (let q = 0; q < quads.count; q++) {
      const normal = VOXEL_FACE_NORMALS[quads.face[q]!]!;
      for (let t = 0; t < 2; t++) {
        const i = q * 6 + t * 3;
        const cross = triangleNormal(mesh, mesh.indices[i]!, mesh.indices[i + 1]!, mesh.indices[i + 2]!);
        const length = Math.hypot(...cross);
        expect(length).toBeGreaterThan(0);
        expect(cross.map(c => c / length + 0)).toEqual([normal.x, normal.y, normal.z]);
      }
    }
  });

  it('winds a flipped diagonal the same way', () => {
    for (let f = 0; f < 6; f++) {
      const mesh = voxelQuadsToMesh(handBuilt(f, [0, 2, 0, 2], [3, 2]));
      const normal = VOXEL_FACE_NORMALS[f]!;
      expect([...mesh.indices]).toEqual([0, 1, 3, 1, 2, 3]);
      for (let t = 0; t < 2; t++) {
        const i = t * 3;
        const cross = triangleNormal(mesh, mesh.indices[i]!, mesh.indices[i + 1]!, mesh.indices[i + 2]!);
        const length = Math.hypot(...cross);
        expect(cross.map(c => c / length + 0)).toEqual([normal.x, normal.y, normal.z]);
      }
    }
  });

  it('orders the vertices from the origin, counter-clockwise from outside', () => {
    const mesh = voxelQuadsToMesh(cube());
    const quads = cube();
    const quadOf = (face: number): number => [...quads.face].indexOf(face);
    const vertices = (face: number): number[][] => [0, 1, 2, 3].map(k => point(mesh, quadOf(face) * 4 + k));
    expect(vertices(VoxelFace.PosX)).toEqual([[1, 0, 0], [1, 1, 0], [1, 1, 1], [1, 0, 1]]);
    expect(vertices(VoxelFace.NegX)).toEqual([[0, 0, 0], [0, 0, 1], [0, 1, 1], [0, 1, 0]]);
    expect(vertices(VoxelFace.PosY)).toEqual([[0, 1, 0], [0, 1, 1], [1, 1, 1], [1, 1, 0]]);
    expect(vertices(VoxelFace.NegY)).toEqual([[0, 0, 0], [1, 0, 0], [1, 0, 1], [0, 0, 1]]);
    expect(vertices(VoxelFace.PosZ)).toEqual([[0, 0, 1], [1, 0, 1], [1, 1, 1], [0, 1, 1]]);
    expect(vertices(VoxelFace.NegZ)).toEqual([[0, 0, 0], [0, 1, 0], [1, 1, 0], [1, 0, 0]]);
  });

  it('runs uvs from 0 to w along u and from 0 to h along v', () => {
    const grid = new VoxelGrid({ idType: 'uint8' });
    grid.fill(v3(0, 0, 0), v3(4, 1, 3), 1);
    const quads = meshGreedyQuads(grid, { min: v3(0, 0, 0), size: v3(4, 1, 3) });
    const mesh = voxelQuadsToMesh(quads);
    for (let q = 0; q < quads.count; q++) {
      const w = quads.size[q * 2]!;
      const h = quads.size[q * 2 + 1]!;
      const uv = [0, 1, 2, 3].map(k => [...mesh.uvs.slice((q * 4 + k) * 2, (q * 4 + k) * 2 + 2)]);
      const positive = quads.face[q]! % 2 === 0;
      expect(uv).toEqual(positive ? [[0, 0], [w, 0], [w, h], [0, h]] : [[0, 0], [0, h], [w, h], [w, 0]]);
    }
    const top = [...quads.face].indexOf(VoxelFace.PosY);
    // The top face is z by x: u runs along z (3) and v along x (4).
    expect([quads.size[top * 2], quads.size[top * 2 + 1]]).toEqual([3, 4]);
  });

  it('puts positions in region-local cells and asks colour in world cells', () => {
    const grid = new VoxelGrid({ idType: 'uint8' });
    grid.fill(v3(-5, -3, -4), v3(2, 1, 2), 7);
    const quads = meshGreedyQuads(grid, { min: v3(-6, -4, -5), size: v3(4, 3, 4) });
    const seen: { f: number; id: number; x: number; y: number; z: number }[] = [];
    const mesh = voxelQuadsToMesh(quads, {
      color: (id, f, x, y, z) => {
        seen.push({ id, f, x, y, z });
        return 0xFF8040;
      },
    });
    expect(seen.length).toBe(quads.count);
    expect(quads.count).toBe(6);
    // Every quad's first cell is the slab's minimum corner cell on its plane axes, in world coordinates.
    for (let q = 0; q < quads.count; q++) {
      const f = quads.face[q]!;
      const axis = f >> 1;
      const expected = [-5, -3, -4];
      if (f % 2 === 0)
        expected[axis] = [-4, -3, -3][axis]!;
      expect([seen[q]!.x, seen[q]!.y, seen[q]!.z]).toEqual(expected);
      expect(seen[q]!.f).toBe(f);
      expect(seen[q]!.id).toBe(7);
    }
    const all = [...mesh.positions];
    expect(Math.min(...all)).toBeGreaterThanOrEqual(0);
    expect(mesh.positions.slice(0, 3)).toEqual(Float32Array.from(quads.origin.slice(0, 3)));
  });

  it('gives each vertex the colour as byte / 255 per channel, once per quad', () => {
    let calls = 0;
    const mesh = voxelQuadsToMesh(cube(), {
      color: () => {
        calls++;
        return 0x7D8086;
      },
    });
    expect(calls).toBe(6);
    expect(mesh.colors).toBeInstanceOf(Float32Array);
    expect(mesh.colors!.length).toBe(24 * 3);
    for (let v = 0; v < 24; v++)
      expect([...mesh.colors!.slice(v * 3, v * 3 + 3)]).toEqual([...Float32Array.of(0x7D / 255, 0x80 / 255, 0x86 / 255)]);
  });

  it('multiplies colour channels by brightness in floating point, without rounding or clamping', () => {
    const asked: number[][] = [];
    const mesh = voxelQuadsToMesh(cube(), {
      color: () => 0x806040,
      brightness: (id, f, x, y, z) => {
        asked.push([id, f, x, y, z]);
        return f === VoxelFace.PosY ? 1.5 : 0.65;
      },
    });
    expect(asked.length).toBe(6);
    const quads = cube();
    for (let q = 0; q < 6; q++) {
      const scale = quads.face[q] === VoxelFace.PosY ? 1.5 : 0.65;
      for (let k = 0; k < 4; k++) {
        const c = (q * 4 + k) * 3;
        expect([...mesh.colors!.slice(c, c + 3)]).toEqual([0x80 / 255 * scale, 0x60 / 255 * scale, 0x40 / 255 * scale].map(n => Math.fround(n)));
      }
    }
    expect(mesh.colors![3]).not.toBe(Math.fround(Math.round(0x80 * 0.65) / 255));
  });

  it('gives brightness the callback arguments of color, and does nothing without color', () => {
    const grid = new VoxelGrid({ idType: 'uint8' });
    grid.set(-3, 2, 5, 9);
    const quads = meshVisibleFaces(grid, { min: v3(-4, 1, 4), size: v3(2, 2, 2) });
    const fromColor: number[][] = [];
    const fromBrightness: number[][] = [];
    voxelQuadsToMesh(quads, {
      brightness: (id, f, x, y, z) => {
        fromBrightness.push([id, f, x, y, z]);
        return 1;
      },
      color: (id, f, x, y, z) => {
        fromColor.push([id, f, x, y, z]);
        return 0;
      },
    });
    expect(fromBrightness).toEqual(fromColor);
    expect(fromColor.every(a => a[2] === -3 && a[3] === 2 && a[4] === 5)).toBe(true);
    let calls = 0;
    const mesh = voxelQuadsToMesh(quads, { brightness: () => {
      calls++;
      return 1;
    } });
    expect(calls).toBe(0);
    expect(mesh.colors).toBeUndefined();
  });

  it('keeps occlusion separate from brightness', () => {
    const quads = handBuilt(VoxelFace.PosY, [0, 1, 2, 3]);
    const plain = voxelQuadsToMesh(quads, { color: () => 0xFFFFFF });
    const bright = voxelQuadsToMesh(quads, { brightness: () => 0.5, color: () => 0xFFFFFF });
    expect([...bright.occlusion!]).toEqual([...plain.occlusion!]);
    expect(bright.colors![0]).toBe(0.5);
    expect(plain.colors![0]).toBe(1);
  });

  it('has an occlusion attribute only for quads that carry occlusion', () => {
    const grid = new VoxelGrid({ idType: 'uint8' });
    grid.fill(v3(0, 0, 0), v3(3, 1, 3), 1);
    grid.set(3, 1, 1, 1);
    const region = { min: v3(0, 0, 0), size: v3(3, 1, 3) };
    expect(voxelQuadsToMesh(meshVisibleFaces(grid, region)).occlusion).toBeUndefined();
    const quads = meshVisibleFaces(grid, region, { ambientOcclusion: true });
    const mesh = voxelQuadsToMesh(quads);
    expect(mesh.occlusion).toBeInstanceOf(Float32Array);
    expect(mesh.occlusion!.length).toBe(quads.count * 4);
    const levels = [1, 0.8, 0.6, 0.45].map(n => Math.fround(n));
    for (let i = 0; i < quads.ao.length; i++)
      expect(mesh.occlusion![i]).toBe(levels[quads.ao[i]!]);
    // The top face of (2, 0, 1) has an opaque neighbour at +x: its two +x vertices are darker.
    const q = [...quads.face].findIndex((f, i) => f === VoxelFace.PosY && quads.origin[i * 3] === 2 && quads.origin[i * 3 + 2] === 1);
    expect([...mesh.occlusion!.slice(q * 4, q * 4 + 4)]).toEqual([1, 1, 0.8, 0.8].map(n => Math.fround(n)));
    // The vertices of those two lie at x = 3.
    expect(point(mesh, q * 4 + 2)[0]).toBe(3);
    expect(point(mesh, q * 4 + 3)[0]).toBe(3);
    expect(point(mesh, q * 4)[0]).toBe(2);
  });

  it('maps occlusion through custom aoLevels and rejects fewer than four', () => {
    const mesh = voxelQuadsToMesh(handBuilt(VoxelFace.PosY, [0, 1, 2, 3]), { aoLevels: [1, 0.5, 0.25, 0] });
    expect([...mesh.occlusion!]).toEqual([1, 0.5, 0.25, 0]);
    expect(() => voxelQuadsToMesh(handBuilt(VoxelFace.PosY, [0, 0, 0, 0]), { aoLevels: [1, 0.5] })).toThrow(RangeError);
  });

  it('flips the diagonal to 1-3 only when ao[0] + ao[2] < ao[1] + ao[3]', () => {
    const indices = (ao: number[]): number[] => [...voxelQuadsToMesh(handBuilt(VoxelFace.PosZ, ao)).indices];
    const straight = [0, 1, 2, 0, 2, 3];
    const flipped = [0, 1, 3, 1, 2, 3];
    expect(indices([0, 0, 0, 0])).toEqual(straight);
    expect(indices([0, 1, 0, 1])).toEqual(flipped);
    expect(indices([1, 0, 1, 0])).toEqual(straight);
    expect(indices([1, 1, 1, 1])).toEqual(straight);
    expect(indices([0, 0, 3, 0])).toEqual(straight);
    expect(indices([0, 2, 0, 0])).toEqual(flipped);
    expect(indices([1, 0, 0, 1])).toEqual(straight);
    expect(indices([0, 3, 1, 0])).toEqual(flipped);
  });

  it('flips a quad the mesher shades with dark corners on the 1-3 diagonal', () => {
    const grid = new VoxelGrid({ idType: 'uint8' });
    grid.fill(v3(0, 0, 0), v3(3, 1, 3), 1);
    // Cell (1, 0, 1), top face (u = z, v = x): the blocks sit on the corners of vertices 1 (z+, x-) and 3 (z-, x+).
    grid.set(0, 1, 2, 1);
    grid.set(2, 1, 0, 1);
    const quads = meshVisibleFaces(grid, { min: v3(0, 0, 0), size: v3(3, 1, 3) }, { ambientOcclusion: true });
    const mesh = voxelQuadsToMesh(quads);
    const q = [...quads.face].findIndex((f, i) => f === VoxelFace.PosY && quads.origin[i * 3] === 1 && quads.origin[i * 3 + 2] === 1);
    expect([...quads.ao.slice(q * 4, q * 4 + 4)]).toEqual([0, 1, 0, 1]);
    expect([...mesh.indices.slice(q * 6, q * 6 + 6)].map(i => i - q * 4)).toEqual([0, 1, 3, 1, 2, 3]);
    // Its neighbour (1, 0, 2) has a single dark vertex, so it keeps the default diagonal.
    const other = [...quads.face].findIndex((f, i) => f === VoxelFace.PosY && quads.origin[i * 3] === 1 && quads.origin[i * 3 + 2] === 2);
    expect([...mesh.indices.slice(other * 6, other * 6 + 6)].map(i => i - other * 4)).toEqual([0, 1, 2, 0, 2, 3]);
  });
});

describe('voxelQuadsToMesh scale', () => {
  const slab = (): VoxelQuads => {
    const grid = new VoxelGrid({ idType: 'uint8' });
    grid.fill(v3(1, 2, 3), v3(3, 1, 2), 1);
    return meshGreedyQuads(grid, { min: v3(1, 2, 3), size: v3(3, 1, 2) });
  };

  it('multiplies positions and uvs, and leaves normals, indices and occlusion alone', () => {
    const grid = new VoxelGrid({ idType: 'uint8' });
    grid.fill(v3(1, 2, 3), v3(3, 1, 2), 1);
    grid.set(2, 3, 3, 1);
    const quads = meshGreedyQuads(grid, { min: v3(1, 2, 3), size: v3(3, 1, 2) }, { ambientOcclusion: true });
    const one = voxelQuadsToMesh(quads);
    const four = voxelQuadsToMesh(quads, { scale: 4 });
    expect([...four.positions]).toEqual([...one.positions].map(n => n * 4));
    expect([...four.uvs]).toEqual([...one.uvs].map(n => n * 4));
    expect(four.normals).toEqual(one.normals);
    expect(four.indices).toEqual(one.indices);
    expect(four.occlusion).toEqual(one.occlusion);
    expect(voxelQuadsToMesh(quads, { scale: 1 })).toEqual(one);
  });

  it('accepts a fractional scale', () => {
    const quads = slab();
    const half = voxelQuadsToMesh(quads, { scale: 0.5 });
    expect([...half.positions]).toEqual([...voxelQuadsToMesh(quads).positions].map(n => n * 0.5));
  });

  it('gives color and brightness the world cells: the first cell times the scale', () => {
    const quads = slab();
    const plain: number[][] = [];
    voxelQuadsToMesh(quads, {
      color: (id, f, x, y, z) => {
        plain.push([id, f, x, y, z]);
        return 0;
      },
    });
    const scaled: number[][] = [];
    const shaded: number[][] = [];
    voxelQuadsToMesh(quads, {
      scale: 8,
      brightness: (id, f, x, y, z) => {
        shaded.push([id, f, x, y, z]);
        return 1;
      },
      color: (id, f, x, y, z) => {
        scaled.push([id, f, x, y, z]);
        return 0;
      },
    });
    expect(scaled.length).toBe(quads.count);
    expect(scaled).toEqual(plain.map(([id, f, x, y, z]) => [id, f, x! * 8, y! * 8, z! * 8]));
    expect(shaded).toEqual(scaled);
  });

  it('throws a RangeError for a scale that is not positive and finite', () => {
    const quads = slab();
    for (const bad of [0, -1, Number.NaN, Number.POSITIVE_INFINITY, Number.NEGATIVE_INFINITY])
      expect(() => voxelQuadsToMesh(quads, { scale: bad })).toThrow(RangeError);
  });
});

describe('voxelQuadsToMesh light', () => {
  /** A one-cell quad with light given as `[sky, block]` per vertex, in sixteenths. */
  function lit(ao: number[], vertices: [number, number][]): VoxelQuads {
    return { ...handBuilt(VoxelFace.PosY, ao), light: Uint8Array.from(vertices.flat()) };
  }

  const FIRST_DIAGONAL = [0, 1, 2, 0, 2, 3];
  const SECOND_DIAGONAL = [0, 1, 3, 1, 2, 3];

  it('returns the light per vertex as levels over 15, only when the quads carry it', () => {
    const quads = lit([0, 0, 0, 0], [[240, 0], [120, 16], [0, 240], [60, 32]]);
    const mesh = voxelQuadsToMesh(quads);
    expect(mesh.light).toBeInstanceOf(Float32Array);
    expect([...mesh.light!]).toEqual([1, 0, 0.5, 16 / 240, 0, 1, 0.25, 32 / 240].map(Math.fround));
    expect(voxelQuadsToMesh(handBuilt(VoxelFace.PosY, [0, 0, 0, 0])).light).toBeUndefined();
    const meshed = meshVisibleFaces(new VoxelGrid(), { min: v3(0, 0, 0), size: v3(1, 1, 1) }, { light: { get: () => 0xF0 } });
    expect(voxelQuadsToMesh(meshed).light?.length).toBe(0);
  });

  it('follows the diagonal with the lower sum of the brighter channel when the occlusion ties', () => {
    const bright02 = lit([0, 0, 0, 0], [[240, 0], [0, 32], [0, 240], [16, 0]]);
    expect([...voxelQuadsToMesh(bright02).indices]).toEqual(SECOND_DIAGONAL);
    const bright13 = lit([0, 0, 0, 0], [[0, 0], [240, 0], [16, 0], [0, 240]]);
    expect([...voxelQuadsToMesh(bright13).indices]).toEqual(FIRST_DIAGONAL);
    // Each vertex counts its brighter channel, not the sum of the two.
    const channels = lit([0, 0, 0, 0], [[100, 100], [0, 120], [0, 0], [0, 0]]);
    expect([...voxelQuadsToMesh(channels).indices]).toEqual(FIRST_DIAGONAL);
  });

  it('keeps the first diagonal when the light ties too, and with no light at all', () => {
    expect([...voxelQuadsToMesh(lit([1, 1, 1, 1], [[64, 0], [0, 64], [64, 0], [0, 64]])).indices]).toEqual(FIRST_DIAGONAL);
    expect([...voxelQuadsToMesh(handBuilt(VoxelFace.PosY, [0, 0, 0, 0])).indices]).toEqual(FIRST_DIAGONAL);
  });

  it('lets a difference in occlusion decide before the light does', () => {
    // The second diagonal is the more occluded; light alone would put the seam on the first, where it is dimmer.
    const quads = lit([0, 1, 0, 1], [[0, 0], [240, 0], [0, 0], [240, 0]]);
    expect([...voxelQuadsToMesh(quads).indices]).toEqual(SECOND_DIAGONAL);
    const flipped = lit([1, 0, 1, 0], [[240, 0], [0, 0], [240, 0], [0, 0]]);
    expect([...voxelQuadsToMesh(flipped).indices]).toEqual(FIRST_DIAGONAL);
  });
});
