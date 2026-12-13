import type { ChunkStore } from './chunk-store';

/**
 * Builds the padded (size+2)^3 snapshot the mesher needs, including neighbour
 * chunks on all six sides and diagonals (AO samples reach into the corners).
 *
 * Implementation copies per neighbour chunk instead of calling
 * store.getBlock() cell-by-cell, which avoids thousands of Map key allocations
 * per chunk build. Missing neighbours stay air.
 */
export function paddedLength(size: number): number {
  const p = size + 2;
  return p * p * p;
}

export function paddedIndex(x: number, y: number, z: number, size: number): number {
  const p = size + 2;
  return x + 1 + (z + 1) * p + (y + 1) * p * p;
}

export function snapshotChunk(
  store: ChunkStore,
  cx: number,
  cy: number,
  cz: number,
): Uint16Array | null {
  const target = store.getChunk(cx, cy, cz);
  if (target === undefined) return null;

  const size = store.size;
  const p = size + 2;
  const padded = new Uint16Array(p * p * p);

  for (let ncy = -1; ncy <= 1; ncy++) {
    for (let ncz = -1; ncz <= 1; ncz++) {
      for (let ncx = -1; ncx <= 1; ncx++) {
        const chunk = store.getChunk(cx + ncx, cy + ncy, cz + ncz);
        if (chunk === undefined) continue;

        // Padded coordinate range covered by this neighbour chunk:
        // px = ncx*size + lx + 1 must be in [0, size+1].
        const lxMin = Math.max(0, -1 - ncx * size);
        const lxMax = Math.min(size - 1, size - ncx * size);
        const lyMin = Math.max(0, -1 - ncy * size);
        const lyMax = Math.min(size - 1, size - ncy * size);
        const lzMin = Math.max(0, -1 - ncz * size);
        const lzMax = Math.min(size - 1, size - ncz * size);

        for (let ly = lyMin; ly <= lyMax; ly++) {
          for (let lz = lzMin; lz <= lzMax; lz++) {
            const py = ncy * size + ly + 1;
            const pz = ncz * size + lz + 1;
            const rowBase = pz * p + py * p * p;
            const sourceBase = (ly * size + lz) * size;
            for (let lx = lxMin; lx <= lxMax; lx++) {
              const px = ncx * size + lx + 1;
              padded[px + rowBase] = chunk.blocks[sourceBase + lx];
            }
          }
        }
      }
    }
  }

  return padded;
}
