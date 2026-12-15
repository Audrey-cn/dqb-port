/**
 * Chunk mesher (pure, no DOM, no Worker imports) so it can run in a Worker
 * AND be unit-tested in Node.
 *
 * Input is a padded snapshot of the chunk: (size+2)^3 block ids where the
 * outer shell holds neighbouring chunks (air when absent). Output is one
 * geometry per pass:
 *   - opaque: solid, non-transparent blocks, emitted when the neighbour does
 *     not occlude the face.
 *   - transparent: water/glass, emitted only against air; the material uses
 *     DoubleSide so underwater views do not show holes.
 *
 * Per-vertex AO: 0..3 where 3 is unoccluded. Samples are the two edge
 * neighbours plus the diagonal in the layer in front of the face. The classic
 * "both edges solid => 0" rule is applied so hard corners stay dark.
 *
 * Geometry data is in chunk-local coordinates (0..size) so each chunk mesh can
 * be positioned at its chunk origin.
 */

export interface MesherPaletteEntry {
  /** Block id this entry describes (indices in the palette array are ids). */
  id: number;
  /** Solid && !transparent: occludes faces and casts AO. */
  opaque: boolean;
  /** Rendered in the transparent pass. */
  transparent: boolean;
  /** Derived fluid flag (water); its exposed top face is lifted (see below). */
  fluid?: boolean;
  /** Atlas tile index per face, in FACE_TILE_ORDER. */
  tiles: readonly number[];
}

/** Face tile keys, in the same order as FACES below. */
export const FACE_TILE_ORDER = ['east', 'west', 'top', 'bottom', 'south', 'north'] as const;
export type FaceTileKey = (typeof FACE_TILE_ORDER)[number];

export type MesherPalette = readonly (MesherPaletteEntry | undefined)[];

export interface MesherInput {
  size: number;
  /** (size+2)^3 block ids, index = (x+1) + (z+1)*P + (y+1)*P*P. */
  padded: Uint16Array;
  /** Indexed by block id; id 0 (air) should be undefined. */
  palette: MesherPalette;
  atlasColumns: number;
  atlasRows: number;
  /** Normalized half-texel insets to avoid sampling neighbouring tiles. */
  atlasInsetU: number;
  atlasInsetV: number;
}

export interface MeshBuffers {
  positions: Float32Array;
  normals: Float32Array;
  uvs: Float32Array;
  ao: Float32Array;
  indices: Uint32Array;
  faceCount: number;
}

export interface MeshOutput {
  opaque: MeshBuffers | null;
  transparent: MeshBuffers | null;
}

/**
 * Exposed fluid (water) top faces are raised by this fraction of a block.
 * Island terrain puts water and land surfaces on the same integer plane at sea
 * level; a coplanar transparent-over-opaque overlap depth-fights into a
 * checker pattern. W15 raised the bias from 0.01 to 0.1: at 0.01 the
 * water/land depth comparison sat right at the depth-buffer quantum and the
 * transparent pass flipped between two test results on idle frames (the W13
 * water-sheet flicker). 0.1 block is still visually sub-block at the shipped
 * zoom and keeps the surface strictly in front of sea-level land.
 */
export const FLUID_TOP_LIFT = 0.1;

interface FaceDef {
  n: readonly [number, number, number];
  /** Tangent axes; quad order is (u,v) = (0,0),(1,0),(1,1),(0,1) with normal u×v. */
  ax: readonly [number, number, number];
  ay: readonly [number, number, number];
  /** Vertex (0,0) offset within the block cell. */
  base: readonly [number, number, number];
  tileSlot: number;
  /** Reverses winding for faces whose u×v points inward. */
  flip: boolean;
}

const FACES: readonly FaceDef[] = [
  // +X east: ax=+Z, ay=+Y gives normal -X, so winding is flipped.
  { n: [1, 0, 0], ax: [0, 0, 1], ay: [0, 1, 0], base: [1, 0, 0], tileSlot: 0, flip: true },
  // -X west
  { n: [-1, 0, 0], ax: [0, 0, 1], ay: [0, 1, 0], base: [0, 0, 0], tileSlot: 1, flip: false },
  // +Y top
  { n: [0, 1, 0], ax: [0, 0, 1], ay: [1, 0, 0], base: [0, 1, 0], tileSlot: 2, flip: false },
  // -Y bottom
  { n: [0, -1, 0], ax: [1, 0, 0], ay: [0, 0, 1], base: [0, 0, 0], tileSlot: 3, flip: false },
  // +Z south
  { n: [0, 0, 1], ax: [1, 0, 0], ay: [0, 1, 0], base: [0, 0, 1], tileSlot: 4, flip: false },
  // -Z north: ax=+X, ay=+Y gives normal +Z, so winding is flipped.
  { n: [0, 0, -1], ax: [1, 0, 0], ay: [0, 1, 0], base: [0, 0, 0], tileSlot: 5, flip: true },
];

const QUAD_UV = [
  [0, 0],
  [1, 0],
  [1, 1],
  [0, 1],
] as const;

const QUAD_UV_FLIPPED = [
  [0, 0],
  [0, 1],
  [1, 1],
  [1, 0],
] as const;

class QuadBuilder {
  private positions: Float32Array;
  private normals: Float32Array;
  private uvs: Float32Array;
  private aos: Float32Array;
  private indices: Uint32Array;

  private vertexCount = 0;
  private indexCount = 0;
  private faceCount = 0;

  constructor(initialVertices = 1024) {
    this.positions = new Float32Array(initialVertices * 3);
    this.normals = new Float32Array(initialVertices * 3);
    this.uvs = new Float32Array(initialVertices * 2);
    this.aos = new Float32Array(initialVertices);
    this.indices = new Uint32Array(initialVertices * 2);
  }

  addVertex(
    x: number,
    y: number,
    z: number,
    nx: number,
    ny: number,
    nz: number,
    u: number,
    v: number,
    ao: number,
  ): void {
    if (this.vertexCount === this.positions.length / 3) this.growVertices();
    const i3 = this.vertexCount * 3;
    const i2 = this.vertexCount * 2;

    this.positions[i3] = x;
    this.positions[i3 + 1] = y;
    this.positions[i3 + 2] = z;
    this.normals[i3] = nx;
    this.normals[i3 + 1] = ny;
    this.normals[i3 + 2] = nz;
    this.uvs[i2] = u;
    this.uvs[i2 + 1] = v;
    this.aos[this.vertexCount] = ao;
    this.vertexCount++;
  }

  addQuadIndices(): void {
    if (this.indexCount + 6 > this.indices.length) this.growIndices();
    const base = this.vertexCount - 4;
    const idx = this.indices;
    const at = this.indexCount;
    idx[at] = base;
    idx[at + 1] = base + 1;
    idx[at + 2] = base + 2;
    idx[at + 3] = base;
    idx[at + 4] = base + 2;
    idx[at + 5] = base + 3;
    this.indexCount += 6;
    this.faceCount++;
  }

  finish(): MeshBuffers | null {
    if (this.faceCount === 0) return null;
    return {
      positions: this.positions.slice(0, this.vertexCount * 3),
      normals: this.normals.slice(0, this.vertexCount * 3),
      uvs: this.uvs.slice(0, this.vertexCount * 2),
      ao: this.aos.slice(0, this.vertexCount),
      indices: this.indices.slice(0, this.indexCount),
      faceCount: this.faceCount,
    };
  }

  private growVertices(): void {
    const vertices = this.positions.length / 3;
    const next = vertices * 2;
    this.positions = grow(this.positions, next * 3);
    this.normals = grow(this.normals, next * 3);
    this.uvs = grow(this.uvs, next * 2);
    this.aos = grow(this.aos, next);
  }

  private growIndices(): void {
    const next = this.indices.length * 2;
    const indices = new Uint32Array(next);
    indices.set(this.indices);
    this.indices = indices;
  }
}

function grow(source: Float32Array, length: number): Float32Array {
  const target = new Float32Array(length);
  target.set(source.subarray(0, Math.min(source.length, length)));
  return target;
}

export function meshChunk(input: MesherInput): MeshOutput {
  const { size, padded, palette, atlasColumns, atlasRows, atlasInsetU, atlasInsetV } = input;
  if (size <= 0) throw new Error('mesher: size must be > 0');
  if (atlasColumns <= 0 || atlasRows <= 0) throw new Error('mesher: invalid atlas grid');

  const p = size + 2;
  if (padded.length !== p * p * p) {
    throw new Error(`mesher: padded length ${padded.length} != ${p * p * p}`);
  }

  const targetOpaque = new QuadBuilder();
  const targetTransparent = new QuadBuilder();

  const tileU = 1 / atlasColumns;
  const tileV = 1 / atlasRows;
  const uSize = tileU - 2 * atlasInsetU;
  const vSize = tileV - 2 * atlasInsetV;

  const paddedIndex = (x: number, y: number, z: number): number =>
    x + 1 + (z + 1) * p + (y + 1) * p * p;

  for (let y = 0; y < size; y++) {
    for (let z = 0; z < size; z++) {
      for (let x = 0; x < size; x++) {
        const id = padded[paddedIndex(x, y, z)];
        if (id === 0) continue;
        const block = palette[id];
        if (block === undefined) continue;

        const builder = block.transparent ? targetTransparent : block.opaque ? targetOpaque : null;
        if (builder === null) continue;

        for (let f = 0; f < FACES.length; f++) {
          const face = FACES[f];
          const nx = face.n[0];
          const ny = face.n[1];
          const nz = face.n[2];

          const neighbourId = padded[paddedIndex(x + nx, y + ny, z + nz)];
          if (block.opaque) {
            // Occluded by another opaque block; transparent neighbours (glass,
            // water) do not hide faces.
            if (palette[neighbourId]?.opaque === true) continue;
          } else if (neighbourId !== 0) {
            // Transparent pass only shows the boundary against air.
            continue;
          }

          const tile = block.tiles[face.tileSlot] ?? 0;
          const col = tile % atlasColumns;
          const row = Math.floor(tile / atlasColumns);
          const u0 = col * tileU + atlasInsetU;
          const v0 = 1 - (row + 1) * tileV + atlasInsetV;

          const uvOrder = face.flip ? QUAD_UV_FLIPPED : QUAD_UV;
          const ax = face.ax;
          const ay = face.ay;
          const base = face.base;
          const front = paddedIndex(x + nx, y + ny, z + nz);
          const du = ax[0] + p * (ax[2] + p * ax[1]);
          const dv = ay[0] + p * (ay[2] + p * ay[1]);

          for (let c = 0; c < 4; c++) {
            const [u, v] = uvOrder[c];

            const px = x + base[0] + ax[0] * u + ay[0] * v;
            // Only the exposed top face of a fluid is biased upward; side/bottom
            // faces keep their cell plane so the water volume stays aligned.
            const lift = block.fluid === true && face.tileSlot === 2 ? FLUID_TOP_LIFT : 0;
            const py = y + base[1] + ax[1] * u + ay[1] * v + lift;
            const pz = z + base[2] + ax[2] * u + ay[2] * v;

            // AO: from the open cell in front of the face, step outwards
            // along each tangent, then both. Never sample the open cell.
            const su = u ? du : -du;
            const sv = v ? dv : -dv;
            const o1 = isOpaque(palette, padded[front + su]);
            const o2 = isOpaque(palette, padded[front + sv]);
            const corner = isOpaque(palette, padded[front + su + sv]);
            const ao = o1 && o2 ? 0 : 3 - (o1 + o2 + corner);

            builder.addVertex(
              px,
              py,
              pz,
              nx,
              ny,
              nz,
              u0 + u * uSize,
              v0 + v * vSize,
              ao,
            );
          }
          builder.addQuadIndices();
        }
      }
    }
  }

  return { opaque: targetOpaque.finish(), transparent: targetTransparent.finish() };
}

/** Occluders are opaque blocks; glass/water/air do not cast AO. */
function isOpaque(palette: MesherPalette, id: number): number {
  return palette[id]?.opaque === true ? 1 : 0;
}
