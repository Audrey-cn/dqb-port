import type { BlockTable } from './blocks';
import { PartCollision, surfaceAt, type PartBox, type PartCollider } from './part-collision';

export type CollisionFaces = boolean | readonly PartBox[];
export type CollisionInterval = { minY: number; maxY: number };

/**
 * Voxel chunk storage. Pure data structure (no three.js, no DOM) so the index
 * math is unit-testable.
 *
 * Chunks are cubic (size³ u16 block ids, 0 = air) and addressed by integer
 * chunk coordinates. World coordinates may be negative; conversion uses
 * floor-based division so -1 maps to chunk -1, local size-1.
 */
export interface Chunk {
  cx: number;
  cy: number;
  cz: number;
  blocks: Uint16Array;
}

export function chunkCoord(worldCoord: number, size: number): number {
  return Math.floor(worldCoord / size);
}

export function localCoord(worldCoord: number, size: number): number {
  return worldCoord - chunkCoord(worldCoord, size) * size;
}

export function chunkKey(cx: number, cy: number, cz: number): string {
  return `${cx},${cy},${cz}`;
}

/** Chunk-local index: x fastest, then z, then y. */
export function blockIndex(x: number, y: number, z: number, size: number): number {
  return x + z * size + y * size * size;
}

export class ChunkStore {
  readonly size: number;
  readonly parts = new PartCollision();
  private readonly chunks = new Map<string, Chunk>();

  constructor(size: number) {
    if (!Number.isInteger(size) || size <= 0) {
      throw new Error(`ChunkStore: size must be a positive integer, got ${size}`);
    }
    this.size = size;
  }

  get chunkCount(): number {
    return this.chunks.size;
  }

  getChunk(cx: number, cy: number, cz: number): Chunk | undefined {
    return this.chunks.get(chunkKey(cx, cy, cz));
  }

  ensureChunk(cx: number, cy: number, cz: number): Chunk {
    const key = chunkKey(cx, cy, cz);
    let chunk = this.chunks.get(key);
    if (chunk === undefined) {
      chunk = { cx, cy, cz, blocks: new Uint16Array(this.size * this.size * this.size) };
      this.chunks.set(key, chunk);
    }
    return chunk;
  }

  deleteChunk(cx: number, cy: number, cz: number): boolean {
    return this.chunks.delete(chunkKey(cx, cy, cz));
  }

  /** Returns 0 (air) for unloaded chunks. Callers pass integer coordinates. */
  getBlock(x: number, y: number, z: number): number {
    const cx = chunkCoord(x, this.size);
    const cy = chunkCoord(y, this.size);
    const cz = chunkCoord(z, this.size);
    const chunk = this.chunks.get(chunkKey(cx, cy, cz));
    if (chunk === undefined) return 0;

    const lx = x - cx * this.size;
    const ly = y - cy * this.size;
    const lz = z - cz * this.size;
    return chunk.blocks[blockIndex(lx, ly, lz, this.size)];
  }

  /** Some DQBW records (notably the swamp trees) retain water or poison
   * in the anchor voxel. Loading a part does not displace that liquid.
   * Air from an unloaded chunk and embedded solid terrain stay authoritative. */
  isPartActive(part: PartCollider, blocks: BlockTable): boolean {
    const id = this.getBlock(part.x,part.y,part.z);
    return id === 255 || (id !== 0 && part.slope === undefined && blocks.isFluid(id));
  }

  /** Broad phase shared by walking and the camera. Booleans are the common
   * empty / full cube cases. Otherwise return the original world-space
   * boxes, including their lower bounds, without filling gaps below them. */
  collisionFacesAt(x: number, y: number, z: number, blocks: BlockTable): CollisionFaces {
    const id = this.getBlock(x,y,z);
    if (id === 255) {
      if (!this.parts.anchorAt(x,y,z) && !this.parts.passableAt(x,y,z)) return blocks.isSolid(id);
    } else if (id && blocks.isSolid(id)) return true;
    const owners = this.parts.allAt(x,y,z);
    if (!owners.length) return false;
    if (owners.length === 1) return this.isPartActive(owners[0],blocks) && owners[0].boxes;
    const faces: PartBox[] = [];
    for (const part of owners) if (this.isPartActive(part,blocks)) faces.push(...part.boxes);
    return faces.length ? faces : false;
  }

  /** Actual occupied Y intervals, clipped to the voxel. Project an external
   * sample onto the cell edge for leading-foot and stair probes. */
  collisionIntervalsAt(x: number, y: number, z: number, blocks: BlockTable,
    sampleX = x+0.5, sampleZ = z+0.5): CollisionInterval[] {
    const faces = this.collisionFacesAt(x,y,z,blocks);
    if (!faces) return [];
    if (faces === true) return [{minY:y,maxY:y+1}];
    const px = Math.min(x+1,Math.max(x,sampleX)), pz = Math.min(z+1,Math.max(z,sampleZ));
    const intervals: CollisionInterval[] = [];
    for (const box of faces) {
      if (px < box.minX || px > box.maxX || pz < box.minZ || pz > box.maxZ ||
          box.minX >= x+1 || box.maxX <= x || box.minZ >= z+1 || box.maxZ <= z) continue;
      const minY = Math.max(y,box.minY), maxY = Math.min(y+1,surfaceAt(box,px,pz));
      if (maxY > minY) intervals.push({minY,maxY});
    }
    if (intervals.length <= 1) return intervals;
    intervals.sort((a,b)=>a.minY-b.minY);
    let last = 0;
    for (let i=1; i<intervals.length; i++) {
      const prev = intervals[last], next = intervals[i];
      if (next.minY <= prev.maxY) prev.maxY = Math.max(prev.maxY,next.maxY);
      else intervals[++last] = next;
    }
    intervals.length = last+1;
    return intervals;
  }

  isSolidPoint(x: number, y: number, z: number, blocks: BlockTable): boolean {
    return this.collisionIntervalsAt(Math.floor(x),Math.floor(y),Math.floor(z),blocks,x,z)
      .some(i => y >= i.minY && y < i.maxY);
  }

  /** Highest occupied surface relative to this cell, not its thickness. */
  collisionHeightAt(x: number, y: number, z: number, blocks: BlockTable,
    sampleX = x+0.5, sampleZ = z+0.5): number {
    const intervals = this.collisionIntervalsAt(x,y,z,blocks,sampleX,sampleZ);
    return intervals.length ? intervals[intervals.length-1].maxY-y : 0;
  }

  /** Only an active, loaded DQBW marker can supply a slope. Direction zero is valid. */
  slopeAt(x: number, y: number, z: number): number | undefined {
    return this.getBlock(x,y,z) === 255 ? this.parts.anchorAt(x,y,z)?.slope : undefined;
  }

  isSolidAt(x: number, y: number, z: number, blocks: BlockTable): boolean {
    return this.collisionHeightAt(x, y, z, blocks) > 0;
  }

  /** Returns false when the chunk is not loaded or the block is unchanged. */
  setBlock(x: number, y: number, z: number, id: number): boolean {
    const cx = chunkCoord(x, this.size);
    const cy = chunkCoord(y, this.size);
    const cz = chunkCoord(z, this.size);
    const chunk = this.chunks.get(chunkKey(cx, cy, cz));
    if (chunk === undefined) return false;

    const lx = x - cx * this.size;
    const ly = y - cy * this.size;
    const lz = z - cz * this.size;
    const index = blockIndex(lx, ly, lz, this.size);
    if (chunk.blocks[index] === id) return false;
    if (chunk.blocks[index] !== 0) this.parts.remove(x,y,z);
    chunk.blocks[index] = id;
    return true;
  }
}
