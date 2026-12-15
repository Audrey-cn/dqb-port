import { describe, expect, it } from 'vitest';
import { FLUID_TOP_LIFT, meshChunk } from '../src/world/mesher';
import type { MesherInput, MesherPalette, MeshBuffers } from '../src/world/mesher';

const STONE = 1;

function palette(): MesherPalette {
  return [
    undefined,
    { id: STONE, opaque: true, transparent: false, tiles: [0, 0, 0, 0, 0, 0] },
  ];
}

/** Builds a padded snapshot of a size³ chunk from a fill function. */
function paddedSnapshot(
  size: number,
  fill: (x: number, y: number, z: number) => number,
): Uint16Array {
  const p = size + 2;
  const padded = new Uint16Array(p * p * p);
  for (let y = 0; y < size; y++) {
    for (let z = 0; z < size; z++) {
      for (let x = 0; x < size; x++) {
        padded[x + 1 + (z + 1) * p + (y + 1) * p * p] = fill(x, y, z);
      }
    }
  }
  return padded;
}

function baseInput(size: number, padded: Uint16Array): MesherInput {
  return {
    size,
    padded,
    palette: palette(),
    atlasColumns: 8,
    atlasRows: 8,
    atlasInsetU: 0,
    atlasInsetV: 0,
  };
}

/** Finds the quad whose centroid matches and returns its per-vertex AO tuple. */
function quadAoAt(
  buffers: MeshBuffers,
  cx: number,
  cy: number,
  cz: number,
  nx: number,
  ny: number,
  nz: number,
): number[] {
  for (let q = 0; q < buffers.faceCount; q++) {
    const base = q * 4;
    let sx = 0;
    let sy = 0;
    let sz = 0;
    let normalOk = true;
    for (let v = 0; v < 4; v++) {
      const i = (base + v) * 3;
      sx += buffers.positions[i];
      sy += buffers.positions[i + 1];
      sz += buffers.positions[i + 2];
      if (
        buffers.normals[i] !== nx ||
        buffers.normals[i + 1] !== ny ||
        buffers.normals[i + 2] !== nz
      ) {
        normalOk = false;
      }
    }
    if (!normalOk) continue;
    if (
      Math.abs(sx / 4 - cx) < 1e-6 &&
      Math.abs(sy / 4 - cy) < 1e-6 &&
      Math.abs(sz / 4 - cz) < 1e-6
    ) {
      return Array.from(buffers.ao.subarray(base, base + 4));
    }
  }
  throw new Error(`No quad found at (${cx}, ${cy}, ${cz}) with normal (${nx}, ${ny}, ${nz})`);
}

describe('mesher', () => {
  it('emits 6 faces for a single solid block and nothing for air', () => {
    const solid = meshChunk(baseInput(1, paddedSnapshot(1, () => STONE)));
    expect(solid.opaque).not.toBeNull();
    expect(solid.opaque?.faceCount).toBe(6);
    expect(solid.opaque?.positions.length).toBe(6 * 4 * 3);
    expect(solid.opaque?.indices.length).toBe(6 * 6);
    expect(solid.opaque?.ao.every((value) => value === 3)).toBe(true);

    const air = meshChunk(baseInput(1, paddedSnapshot(1, () => 0)));
    expect(air.opaque).toBeNull();
    expect(air.transparent).toBeNull();
  });

  it('N×N×N solid chunk with one air corner block: 6N² faces and exact AO', () => {
    const size = 3;
    const padded = paddedSnapshot(size, (x, y, z) =>
      x === 0 && y === 0 && z === 0 ? 0 : STONE,
    );
    const output = meshChunk(baseInput(size, padded));
    const opaque = output.opaque;
    expect(opaque).not.toBeNull();
    if (opaque === null) throw new Error('expected opaque mesh');

    // Removing a corner block replaces its three outside faces (x-, y-, z-)
    // with three inner faces, so the total stays 6N² = 54.
    expect(opaque.faceCount).toBe(6 * size * size);
    expect(opaque.positions.length).toBe(216 * 3);
    expect(opaque.indices.length).toBe(54 * 6);
    expect(opaque.ao.length).toBe(216);
    expect(output.transparent).toBeNull();

    // Outer boundary faces touch only the air padding, so AO is fully open.
    expect(opaque.ao.filter(value => value === 0)).toHaveLength(3);
    expect(opaque.ao.filter(value => value === 2)).toHaveLength(6);
    expect(opaque.ao.filter(value => value < 3)).toHaveLength(9);

    // The three faces that look into the hole have one doubly-occluded
    // vertex (both edge neighbours solid -> AO 0, per the classic rule).
    // The two ends of each occluding edge also see that edge.
    expect(quadAoAt(opaque, 1, 0.5, 0.5, -1, 0, 0)).toEqual([3, 2, 0, 2]);
    expect(quadAoAt(opaque, 0.5, 1, 0.5, 0, -1, 0)).toEqual([3, 2, 0, 2]);
    expect(quadAoAt(opaque, 0.5, 0.5, 1, 0, 0, -1)).toEqual([3, 2, 0, 2]);
  });

  it('samples the correct diagonal at all four corners, independent of winding', () => {
    for (const [dx,dy] of [[-1,-1],[1,-1],[1,1],[-1,1]]) {
      for (const dz of [1,-1]) {
        const padded = paddedSnapshot(3,(x,y,z) =>
          (x===1 && y===1 && z===1) || (x===1+dx && y===1+dy && z===1+dz) ? STONE : 0);
        const mesh = meshChunk(baseInput(3,padded)).opaque!;
        const corners = dz === 1 ? [[-1,-1],[1,-1],[1,1],[-1,1]] : [[-1,-1],[-1,1],[1,1],[1,-1]];
        expect(quadAoAt(mesh,1.5,1.5,1.5+dz/2,0,0,dz))
          .toEqual(corners.map(([x,y]) => x===dx && y===dy ? 2 : 3));
      }
    }
  });

  it('gives coplanar faces identical AO at each end of a shared edge', () => {
    const padded = paddedSnapshot(3,(x,y,z) =>
      (x<=1 && y===1 && z===1) || (x===1 && y===2 && z===2) ? STONE : 0);
    const mesh = meshChunk(baseInput(3,padded)).opaque!;
    expect(quadAoAt(mesh,.5,1.5,2,0,0,1)).toEqual([3,3,2,3]);
    expect(quadAoAt(mesh,1.5,1.5,2,0,0,1)).toEqual([3,3,2,2]);
  });

  it('culls shared faces between two opaque blocks', () => {
    // Two blocks side by side along x; only the 10 outer faces survive.
    const padded = paddedSnapshot(2, (x, y, z) => (y === 0 && z === 0 && x < 2 ? STONE : 0));
    const output = meshChunk(baseInput(2, padded));
    expect(output.opaque?.faceCount).toBe(10);
  });

  it('meshes transparent blocks in the second pass and culls water-water faces', () => {
    const water = 2;
    const waterPalette: MesherPalette = [
      undefined,
      { id: STONE, opaque: true, transparent: false, tiles: [0, 0, 0, 0, 0, 0] },
      { id: water, opaque: false, transparent: true, tiles: [1, 1, 1, 1, 1, 1] },
    ];
    const padded = paddedSnapshot(2, (x, y, z) => (x === 0 && y === 0 && z === 0 ? water : 0));
    const input: MesherInput = {
      size: 2,
      padded,
      palette: waterPalette,
      atlasColumns: 8,
      atlasRows: 8,
      atlasInsetU: 0,
      atlasInsetV: 0,
    };
    const output = meshChunk(input);
    expect(output.opaque).toBeNull();
    expect(output.transparent?.faceCount).toBe(6);

    // A 2×1×1 water line: 6 faces per block minus 2 shared caps = 10.
    const line = paddedSnapshot(2, (_x, y, z) => (y === 0 && z === 0 ? water : 0));
    const output2 = meshChunk({ ...input, padded: line });
    expect(output2.transparent?.faceCount).toBe(10);
  });

  it('lifts only the exposed fluid top face by FLUID_TOP_LIFT (W10b)', () => {
    const water = 2;
    const fluidPalette: MesherPalette = [
      undefined,
      { id: STONE, opaque: true, transparent: false, tiles: [0, 0, 0, 0, 0, 0] },
      { id: water, opaque: false, transparent: true, fluid: true, tiles: [1, 1, 1, 1, 1, 1] },
    ];
    const padded = paddedSnapshot(2, (x, y, z) => (x === 0 && y === 0 && z === 0 ? water : 0));
    const output = meshChunk({ ...baseInput(2, padded), palette: fluidPalette });
    const buffers = output.transparent;
    expect(buffers).not.toBeNull();
    if (buffers === null) return;
    // Six faces; only the +Y top face is raised. Top quad vertices are the four
    // whose normal is +Y at the cell's upper plane (1).
    for (let v = 0; v < buffers.positions.length / 3; v++) {
      const ny = buffers.normals[v * 3 + 1];
      const y = buffers.positions[v * 3 + 1];
      if (ny === 1) expect(y).toBeCloseTo(1 + FLUID_TOP_LIFT, 6);
      else expect(y).toBeLessThanOrEqual(1);
    }
    // The opaque pass is untouched (no lift leaks into solid blocks).
    const mixed = paddedSnapshot(2, (x, y, z) => {
      if (x === 0 && y === 0 && z === 0) return water;
      if (x === 1 && y === 0 && z === 0) return STONE;
      return 0;
    });
    const mixedOut = meshChunk({ ...baseInput(2, mixed), palette: fluidPalette });
    for (let v = 0; v < (mixedOut.opaque?.positions.length ?? 0) / 3; v++) {
      expect(mixedOut.opaque?.positions[v * 3 + 1]).toBeLessThanOrEqual(1);
    }
  });
});
