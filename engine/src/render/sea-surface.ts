/**
 * W17-WORLDGEN: one merged ocean surface mesh.
 *
 * The native game never voxel-fills level area 0 (`BlockGrid.Generate` skips it,
 * RVA 0x46C500) and renders the sea through `WaterManager` (spec/worldgen.md §7
 * item 4). W16 approximated that with one block-80 skin per sea column, which
 * produced thousands of coplanar transparent quads. W17 replaces it with a
 * single mesh + material:
 *
 *  - one quad per level-area-0 biomap cell (cell-aligned, so it never overlaps
 *    land columns);
 *  - the plane sits at `OCEAN_SURFACE_Y + FLUID_TOP_LIFT` (the same 0.1-block
 *    bias land water uses), so no coplanar z-fighting with sea-level land and
 *    no checkerboard;
 *  - `renderOrder` is pinned just after the merged block-transparent mesh and
 *    `depthWrite` is off, matching the W15 flicker fix.
 */
import {
  BufferGeometry,
  DoubleSide,
  Float32BufferAttribute,
  Mesh,
  MeshBasicNodeMaterial,
  Uint32BufferAttribute,
} from 'three/webgpu';
import type { Material } from 'three/webgpu';
import { vec3 } from 'three/tsl';
import { FLUID_TOP_LIFT } from '../world/mesher';

/** Mask + placement of the level-area-0 sea. */
export interface SeaSurfaceSpec {
  /** Biomap cells horizontally. */
  cellsX: number;
  cellsZ: number;
  /** Blocks per cell (1 for the default 1-cell=1-block world, 16 at scale 16). */
  cellSize: number;
  /** World-space y of the plane (OCEAN_SURFACE_Y + FLUID_TOP_LIFT). */
  surfaceY: number;
  /** 1 = sea (level area 0), row-major cellsX × cellsZ. */
  mask: Uint8Array;
}

/**
 * Procedural sea material: flat translucent blue. W15 note: a single mesh +
 * one material means no per-quad sorting and no atlas/uv seams.
 */
export function createSeaMaterial(): MeshBasicNodeMaterial {
  const material = new MeshBasicNodeMaterial({
    transparent: true,
    depthWrite: false,
    side: DoubleSide,
    opacity: 0.72,
  });
  material.name = 'sea-surface';
  material.colorNode = vec3(0.247, 0.498, 0.71);
  return material;
}

export interface SeaMeshData {
  positions: Float32Array;
  normals: Float32Array;
  indices: Uint32Array;
  quadCount: number;
}

/**
 * Build the merged quad geometry for every sea cell. Pure (no three object)
 * so the geometry can be asserted in Node tests.
 */
export function buildSeaSurfaceMeshData(spec: SeaSurfaceSpec): SeaMeshData {
  let quadCount = 0;
  for (let i = 0; i < spec.cellsX * spec.cellsZ; i++) if (spec.mask[i] !== 0) quadCount++;
  const vertices = quadCount * 4;
  const positions = new Float32Array(vertices * 3);
  const normals = new Float32Array(vertices * 3);
  const indices = new Uint32Array(quadCount * 6);
  let v = 0;
  let index = 0;
  for (let cz = 0; cz < spec.cellsZ; cz++) {
    for (let cx = 0; cx < spec.cellsX; cx++) {
      if (spec.mask[cz * spec.cellsX + cx] === 0) continue;
      const x0 = cx * spec.cellSize;
      const z0 = cz * spec.cellSize;
      const x1 = x0 + spec.cellSize;
      const z1 = z0 + spec.cellSize;
      const y = spec.surfaceY;
      const base = v * 3;
      // CCW seen from above (+Y normal).
      positions[base] = x0; positions[base + 1] = y; positions[base + 2] = z1;
      positions[base + 3] = x1; positions[base + 4] = y; positions[base + 5] = z1;
      positions[base + 6] = x1; positions[base + 7] = y; positions[base + 8] = z0;
      positions[base + 9] = x0; positions[base + 10] = y; positions[base + 11] = z0;
      for (let k = 0; k < 4; k++) {
        normals[base + k * 3] = 0;
        normals[base + k * 3 + 1] = 1;
        normals[base + k * 3 + 2] = 0;
      }
      indices[index++] = v;
      indices[index++] = v + 1;
      indices[index++] = v + 2;
      indices[index++] = v;
      indices[index++] = v + 2;
      indices[index++] = v + 3;
      v += 4;
    }
  }
  return { positions, normals, indices, quadCount };
}

/** Render order just after ChunkManager's merged block-transparent surface. */
export const SEA_RENDER_ORDER = 1_000_000_001;

export function createSeaSurfaceMesh(spec: SeaSurfaceSpec, material: Material): Mesh {
  const data = buildSeaSurfaceMeshData(spec);
  const geometry = new BufferGeometry();
  geometry.setAttribute('position', new Float32BufferAttribute(data.positions, 3));
  geometry.setAttribute('normal', new Float32BufferAttribute(data.normals, 3));
  // No uv/ao attributes: the material is a flat colour, so there is no atlas
  // sampling seam and no per-vertex AO to interpolate.
  geometry.setIndex(new Uint32BufferAttribute(data.indices, 1));
  geometry.computeBoundingSphere();
  const mesh = new Mesh(geometry, material);
  mesh.name = 'sea surface';
  mesh.renderOrder = SEA_RENDER_ORDER;
  mesh.frustumCulled = false;
  mesh.matrixAutoUpdate = false;
  mesh.updateMatrixWorld(true);
  return mesh;
}

/** Sea plane height: the transcribed y=2 surface plus the shared fluid lift. */
export function seaSurfaceHeight(surfaceYZero: number): number {
  return surfaceYZero + FLUID_TOP_LIFT;
}
