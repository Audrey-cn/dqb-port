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
 *
 * Stage 4A upgrades the flat blue into a TSL water shader: gentle animated
 * ripple glints + Fresnel sky reflection + a shoreline band driven by a
 * per-cell `shore` openness attribute (0 at land edges → 1 in open sea).
 * W15 invariants held: the plane keeps FLUID_TOP_LIFT and the material carries
 * **no polygonOffset** (see the W15 note in block-material.ts).
 */
import {
  BufferGeometry,
  DoubleSide,
  Float32BufferAttribute,
  Mesh,
  MeshBasicNodeMaterial,
  Vector3,
  Uint32BufferAttribute,
} from 'three/webgpu';
import type { Material } from 'three/webgpu';
import { attribute, dot, float, mix, normalWorld, positionWorld, uniform, vec3 } from 'three/tsl';
import { FLUID_TOP_LIFT } from '../world/mesher';
import { getRenderEye, registerRenderUpdatable, type DayNightState, type QualityParams } from './quality';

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

export interface SeaMeshData {
  positions: Float32Array;
  normals: Float32Array;
  /** Per-vertex shore openness: 0 on land-adjacent cells → 1 in open sea. */
  shore: Float32Array;
  indices: Uint32Array;
  quadCount: number;
}

/** Shore band width in cells: openness ramps 0 → 1 over this distance. */
export const SHORE_BAND_CELLS = 6;

/**
 * Per-cell openness to the nearest land cell (BFS over the mask). Land cells
 * stay 0 (they emit no quads); sea cells one step from land get 0, cells at
 * least SHORE_BAND_CELLS+1 steps out get 1. Pure, unit-tested.
 */
function shoreOpenness(spec: SeaSurfaceSpec): Float32Array {
  const { cellsX, cellsZ, mask } = spec;
  const count = cellsX * cellsZ;
  const dist = new Float32Array(count).fill(Infinity);
  const queue: number[] = [];
  for (let i = 0; i < count; i++) {
    if (mask[i] === 0) {
      dist[i] = 0;
      queue.push(i);
    }
  }
  for (let head = 0; head < queue.length; head++) {
    const i = queue[head];
    const x = i % cellsX;
    const z = (i / cellsX) | 0;
    const next = dist[i] + 1;
    for (let d = 0; d < 4; d++) {
      const nx = x + (d === 0 ? 1 : d === 1 ? -1 : 0);
      const nz = z + (d === 2 ? 1 : d === 3 ? -1 : 0);
      if (nx < 0 || nz < 0 || nx >= cellsX || nz >= cellsZ) continue;
      const j = nz * cellsX + nx;
      if (dist[j] > next) {
        dist[j] = next;
        queue.push(j);
      }
    }
  }
  const out = new Float32Array(count);
  for (let i = 0; i < count; i++) {
    if (mask[i] === 0) continue;
    out[i] = Math.min(1, Math.max(0, (dist[i] - 1) / SHORE_BAND_CELLS));
  }
  return out;
}

/**
 * Shared atmosphere uniforms for every sea material (one ocean, one clock).
 * Driven by render/quality.ts `updateRenderFrame` through the registered
 * updatable below — chunk-manager needs no wiring.
 */
const seaUniforms = {
  time: uniform(0),
  eye: uniform(new Vector3(0, 12, 8)),
  skyColor: uniform(new Vector3(0.62, 0.68, 0.8)),
  sunColor: uniform(new Vector3(1.05, 1.0, 0.92)),
  fresnel: uniform(0.55),
  sparkle: uniform(0.24),
  shoreMix: uniform(0.6),
};

let unregister: (() => void) | null = null;

function ensureRegistered(): void {
  if (unregister) return;
  unregister = registerRenderUpdatable({
    tick(dt, state: DayNightState, params: QualityParams) {
      seaUniforms.time.value += dt;
      const eye = getRenderEye();
      seaUniforms.eye.value.set(eye[0], eye[1], eye[2]);
      seaUniforms.skyColor.value.set(state.skyColor[0], state.skyColor[1], state.skyColor[2]);
      seaUniforms.sunColor.value.set(state.sunColor[0], state.sunColor[1], state.sunColor[2]);
      seaUniforms.fresnel.value = params.waterDetail >= 1 ? 0.55 : 0.3;
      seaUniforms.sparkle.value = 0.16 + params.waterDetail * 0.07;
      seaUniforms.shoreMix.value = params.waterDetail >= 2 ? 0.85 : params.waterDetail >= 1 ? 0.6 : 0.35;
    },
  });
}

/**
 * Procedural sea material: day-night water with animated ripple glints, a
 * Fresnel sky reflection and a shallow shoreline band. W15 note: a single
 * mesh + one material means no per-quad sorting and no atlas/uv seams.
 */
export function createSeaMaterial(): MeshBasicNodeMaterial {
  const material = new MeshBasicNodeMaterial({
    transparent: true,
    depthWrite: false,
    side: DoubleSide,
    opacity: 0.72,
    // W15: NO polygonOffset (kept identical to block-material's transparent
    // pass — a depth bias made idle water frames alternate between two
    // depth-test results; FLUID_TOP_LIFT already removes the coplanar case).
  });
  material.name = 'sea-surface';
  material.colorNode = seaShading();
  ensureRegistered();
  return material;
}

function seaShading() {
  // Deep-water base = the previous flat colour, so calm open sea keeps its
  // W17 identity; all Stage 4A terms layer on top of it.
  const deep = vec3(0.247, 0.498, 0.71);
  const shallow = vec3(0.45, 0.72, 0.84);
  const openness = attribute('shore', 'float');
  const band = float(1).sub(openness).max(0); // 1 at land edge → 0 open sea
  const shoreMix = band.mul(band).mul(seaUniforms.shoreMix);
  const water = mix(deep, shallow, shoreMix);

  // Two slow scrolling ripple trains → soft animated highlights.
  const t = seaUniforms.time;
  const w1 = positionWorld.x.mul(0.22).add(positionWorld.z.mul(0.17)).add(t.mul(0.85)).sin();
  const w2 = positionWorld.x.mul(0.13).sub(positionWorld.z.mul(0.19)).add(t.mul(0.55)).sin();
  const ripple = w1.add(w2).mul(0.5);
  const crest = ripple.max(0).pow(4).mul(seaUniforms.sparkle);
  // Shore foam: wave phase modulates a thin lighter band along the coast.
  const foam = band.mul(ripple.add(1).mul(0.5)).mul(0.16).mul(seaUniforms.shoreMix);

  // Fresnel sky reflection (grazing angles brighten toward the sky palette).
  const view = seaUniforms.eye.sub(positionWorld).normalize();
  const fresnel = float(1).sub(dot(normalWorld, view).clamp(0, 1)).pow(3);
  const sky = seaUniforms.skyColor.mul(fresnel.mul(seaUniforms.fresnel));

  return water.add(sky).add(seaUniforms.sunColor.mul(crest)).add(foam);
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
  const shore = new Float32Array(vertices);
  const indices = new Uint32Array(quadCount * 6);
  const openness = shoreOpenness(spec);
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
        shore[v + k] = openness[cz * spec.cellsX + cx];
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
  return { positions, normals, shore, indices, quadCount };
}

/** Render order just after ChunkManager's merged block-transparent surface. */
export const SEA_RENDER_ORDER = 1_000_000_001;

export function createSeaSurfaceMesh(spec: SeaSurfaceSpec, material: Material): Mesh {
  const data = buildSeaSurfaceMeshData(spec);
  const geometry = new BufferGeometry();
  geometry.setAttribute('position', new Float32BufferAttribute(data.positions, 3));
  geometry.setAttribute('normal', new Float32BufferAttribute(data.normals, 3));
  // Shore openness drives the shallow band / foam; no uv attribute (the water
  // is procedural, so there is no atlas sampling seam and no per-vertex AO).
  geometry.setAttribute('shore', new Float32BufferAttribute(data.shore, 1));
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
