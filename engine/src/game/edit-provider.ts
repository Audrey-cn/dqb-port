/**
 * Wraps a chunk provider so recorded player edits are applied the moment a
 * chunk is generated/loaded (including after chunk unload/reload and after a
 * save is restored). Provider outputs are the base world; edits are the delta.
 */
import { blockIndex, chunkCoord, localCoord } from '../world/chunk-store';
import type { ChunkProvider } from '../world/chunk-manager';
import type { EditJournal } from './save';

export function providerWithEdits(base: ChunkProvider, journal: EditJournal, chunkSize: number): ChunkProvider {
  return (cx, cy, cz) => {
    const data = base(cx, cy, cz);
    if (data === null) return null;
    for (const edit of journal.all()) {
      if (chunkCoord(edit.x, chunkSize) !== cx) continue;
      if (chunkCoord(edit.y, chunkSize) !== cy) continue;
      if (chunkCoord(edit.z, chunkSize) !== cz) continue;
      const lx = localCoord(edit.x, chunkSize);
      const ly = localCoord(edit.y, chunkSize);
      const lz = localCoord(edit.z, chunkSize);
      data[blockIndex(lx, ly, lz, chunkSize)] = edit.id;
    }
    return data;
  };
}
