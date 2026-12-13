import type { RealDiorama } from '../assets/world-format';
import { dioramaIndex } from '../assets/world-format';
import type { BgPartTable } from '../game/bgparts';
import { bgPartFootprint } from '../game/bgpart-geometry';
import type { BlockTable } from './blocks';
import { chooseSpawnCell, type SpawnOccupancy } from './spawn-chooser';
import type { WorldSource, SpawnMarker } from './sources';

/**
 * Real diorama playback: exposes the exported level as a chunk grid of
 * chunkSize³ u16 chunks so the existing ChunkManager can stream/mesh it.
 *
 * The diorama coordinates are level-local and non-negative; world coordinates
 * are the same (origin at the level corner), which keeps spawn records and
 * markers directly comparable to the chunk coordinates.
 *
 * Spawn on clear walking ground near the first NPC or the level centre.
 * Some standalone set pieces have no floor, so those start in fly mode.
 * Out-of-range chunks return null and are skipped by the manager.
 */
export function createRealLevelSource(
  diorama: RealDiorama,
  levelName: string,
  chunkSize: number,
  bgParts?: BgPartTable | null,
  blockTable?: BlockTable,
): WorldSource {
  const chunksX = Math.ceil(diorama.sizeX / chunkSize);
  // A few flat maps end at ground height. Reserve headroom for walking
  // and building while retaining the exported dimensions in level metadata.
  const ceiling = Math.max(diorama.sizeY + 4, 16);
  const chunksY = Math.ceil(ceiling / chunkSize);
  const chunksZ = Math.ceil(diorama.sizeZ / chunkSize);

  const cellAt = (x: number, y: number, z: number): number => {
    if (x < 0 || y < 0 || z < 0 || x >= diorama.sizeX || y >= diorama.sizeY || z >= diorama.sizeZ) {
      return 0;
    }
    return diorama.cells[dioramaIndex(x, y, z, diorama.sizeX, diorama.sizeZ)];
  };

  const isSolid = (id: number) => blockTable?.isSolid(id) ?? id !== 0;
  // Mirror cast.snapFeetToTopSolid before chunks have been streamed.
  const actorFeet = ({ x, y, z }: { x: number; y: number; z: number }) => {
    for (let h = Math.min(y, diorama.sizeY - 1); h >= 0; h--) {
      if (isSolid(cellAt(x, h, z))) return h + 1;
    }
    return y;
  };

  const provider = (cx: number, cy: number, cz: number): Uint16Array | null => {
    if (cx < 0 || cy < 0 || cz < 0 || cx >= chunksX || cy >= chunksY || cz >= chunksZ) return null;
    const blocks = new Uint16Array(chunkSize * chunkSize * chunkSize);
    const index = (x: number, y: number, z: number): number => x + z * chunkSize + y * chunkSize * chunkSize;
    const baseX = cx * chunkSize;
    const baseY = cy * chunkSize;
    const baseZ = cz * chunkSize;
    for (let ly = 0; ly < chunkSize; ly++) {
      for (let lz = 0; lz < chunkSize; lz++) {
        for (let lx = 0; lx < chunkSize; lx++) {
          const value = cellAt(baseX + lx, baseY + ly, baseZ + lz);
          if (value !== 0) blocks[index(lx, ly, lz)] = value;
        }
      }
    }
    return blocks;
  };

  // Spawn (W10): first NPC column if the header lists one, else the level
  // centre. The chooser finds the highest solid block in the preferred column
  // (+playerHeight air cells) and rejects cells inside a monster/bgPart
  // footprint, offsetting to the nearest safe cell. `pub03_1` had no NPC and
  // the centre was a knight's chase path, which produced the "red screen".
  const wake = levelName === 'stage01_01_tutorial01' ? diorama.npcs.find(n=>n.id === 9) : undefined;
  const npc = wake ?? diorama.npcs[0];
  // Standalone town entrance. The first header "NPC" is actually repair
  // marker 4 on a broken wall. Approach marker 6 along the open northern path.
  const square=levelName==='stage01_01_town' ? diorama.npcs.find(n=>n.id===6) : undefined;
  const preferredX = square ? square.x : npc?.x ?? diorama.sizeX / 2;
  const preferredZ = square ? square.z-9 : npc?.z ?? diorama.sizeZ / 2;

  const occupancy: SpawnOccupancy[] = [];
  for (const record of diorama.npcs) {
    // As in cast.spawnNpc, coordinate markers 1..20 and dummies 33..49 have
    // no body in a playable world. One such marker is the entire camera set.
    if ((record.id >= 1 && record.id <= 20) || (record.id >= 33 && record.id <= 49)) continue;
    occupancy.push({ x: record.x, y: actorFeet(record), z: record.z, radiusX: 0, radiusZ: 0, height: 2 });
  }
  for (const record of diorama.monsters) {
    // A monster body is centred on the anchor cell and is ~1 cell wide/3 tall
    // (knight mesh 2.86); a 3×3 footprint keeps the camera clear of limbs.
    occupancy.push({ x: record.x, y: actorFeet(record), z: record.z, radiusX: 1, radiusZ: 1, height: 3 });
  }
  for (const record of diorama.bgParts) {
    const part = bgParts?.get(record.id);
    if (part === undefined) {
      // Uncurated part (fallback box): conservative 1-cell footprint.
      occupancy.push({ x: record.x, y: record.y, z: record.z, radiusX: 1, radiusZ: 1, height: 2 });
      continue;
    }
    for (const cell of bgPartFootprint(record, part.cell, record.dir).cells) {
      occupancy.push({ x: cell.x, y: cell.y, z: cell.z, radiusX: 0, radiusZ: 0, height: 1 });
    }
  }

  const spawnCell = chooseSpawnCell({
    sizeX: diorama.sizeX,
    sizeY: ceiling,
    sizeZ: diorama.sizeZ,
    preferredX,
    preferredZ,
    preferredY: npc ? actorFeet(npc) : diorama.groundHeight + 1,
    // Liquids and BGParts anchors obstruct spawning without providing a floor.
    isSolid: (x, y, z) => cellAt(x, y, z) !== 0,
    supportsFeet: (x, y, z) => {
      const id = cellAt(x, y, z);
      return id !== 255 && isSolid(id) && !blockTable?.isFluid(id);
    },
    occupancy,
    playerHeight: 2,
    fallbackY: diorama.groundHeight + 1,
  });
  // The wake-up marker is in a tomb below the terrain, not on its roof.
  if (wake && isSolid(cellAt(wake.x,wake.y-1,wake.z)) &&
      !cellAt(wake.x,wake.y,wake.z) && !cellAt(wake.x,wake.y+1,wake.z)) {
    Object.assign(spawnCell,{x:wake.x,y:wake.y,z:wake.z,safe:true});
  }
  const spawnX = spawnCell.x + 0.5;
  const spawnZ = spawnCell.z + 0.5;
  const spawnY = spawnCell.y;

  const centerX = diorama.sizeX / 2;
  const centerZ = diorama.sizeZ / 2;
  const yaw = wake ? 0.62 : square ? Math.atan2(spawnX-square.x-.5,spawnZ-square.z-.5) : Math.atan2(-(centerX - spawnX), -(centerZ - spawnZ));

  const markers: SpawnMarker[] = [];
  for (const record of diorama.npcs) markers.push({ ...record, kind: 'npc' });
  for (const record of diorama.monsters) markers.push({ ...record, kind: 'monster' });
  for (const record of diorama.bgParts) markers.push({ ...record, kind: 'bgpart' });

  const detail =
    `${diorama.sizeX}x${diorama.sizeY}x${diorama.sizeZ}` +
    ` · npc ${diorama.npcs.length} · mon ${diorama.monsters.length} · bg ${diorama.bgParts.length}` +
    ` · ground ${diorama.groundHeight} · fluid ${diorama.hasFluid ? 'yes' : 'no'}`;

  return {
    kind: 'real',
    indestructible: diorama.indestructible,
    label: `real level ${levelName}`,
    detail,
    provider,
    spawn: { x: spawnX, y: spawnY, z: spawnZ, yaw, pitch: -0.36, mode: spawnCell.safe ? 'walk' : 'fly' },
    // W10: keep flying players inside the level; outside the grid the manager
    // streams no chunks and the camera sees an empty void.
    bounds: { minX: 0, minY: 0, minZ: 0, maxX: diorama.sizeX, maxY: ceiling, maxZ: diorama.sizeZ },
    // A radius equal to the grid's larger side covers every in-level chunk
    // from any centre; providers outside the level return null. This loads the
    // whole diorama once ("single chunk grid") instead of streaming a subset.
    loadRadius: Math.max(1, Math.max(chunksX, chunksZ)),
    verticalChunks: Math.max(1, chunksY),
    maxLoadedChunks: chunksX * chunksY * chunksZ,
    markers,
    approximate: false,
  };
}

/** A handful of DQBW files only place entities: the host island supplies
 * their floor. Fit those stamps onto a shallow apron for standalone travel.
 * Keep the unmodified source for catalog QA and cinematic camera coordinates. */
export function groundStamp(d:RealDiorama, surface:number):RealDiorama {
  const rim = 5, base = 2;
  const sizeX = d.sizeX+rim*2, sizeZ = d.sizeZ+rim*2, sizeY = d.sizeY+base;
  const cells = new Uint8Array(sizeX*sizeZ*sizeY);
  cells.fill(1,0,sizeX*sizeZ); // Bedrock under the host surface
  cells.fill(surface,sizeX*sizeZ,sizeX*sizeZ*2);
  for (let y=0;y<d.sizeY;y++) for(let z=0;z<d.sizeZ;z++) {
    const start = dioramaIndex(0,y,z,d.sizeX,d.sizeZ);
    cells.set(d.cells.subarray(start,start+d.sizeX),dioramaIndex(rim,y+base,z+rim,sizeX,sizeZ));
  }
  const move = ({x,y,z,...other}:RealDiorama['npcs'][number]) =>
    ({...other,x:x+rim,y:y+base,z:z+rim});
  const offset = ([x,y,z]:readonly number[]) => [x+rim,y+base,z+rim] as const;
  return {...d,sizeX,sizeY,sizeZ,cells,nCells:cells.length,groundHeight:d.groundHeight+base,
    indestructible:d.indestructible.max.some(x => x !== 0)
      ? {min:offset(d.indestructible.min),max:offset(d.indestructible.max)} : d.indestructible,
    npcs:d.npcs.map(move),monsters:d.monsters.map(move),bgParts:d.bgParts.map(move)};
}
