/**
 * Stage-1..5 island generator (wave 5, terrain waves W12/W13).
 *
 * REAL (W12): surface/filler/water/bedrock blocks come from BiomeAsset
 * `_Blocks` -> BiomeBlockAsset rule sets and their `_BlockRates`; biomap cells
 * carry the real BiomeAsset id (low byte) and the real level area (high byte);
 * landmarks are exported dioramas. GetDioramaId (0x6552E0) enumerates
 * _Stage, not _Biome. A biome id alone cannot select a chapter.
 *
 * REAL (W13, `terrain-real.ts` / `spec/worldgen.md`):
 *  - heights from the game's 2-D Perlin noise and per-biome
 *    `_HeightMin/_HeightMax` formula (BlockGrid.Generate RVA 0x7478E0);
 *  - columns from BlockGrid.GetBlockList rule semantics (range/setting
 *    conditions, noise gates; RVA 0x74AD90);
 *  - caves from the BiomeCaveJob.shave ellipsoid carver (RVA 0x4766D0) with
 *    real cave width/height/Y noise (RVA 0x655150/0x654B80/0x654EC0).
 *
 * REAL (W16):
 *  - ErodeLevel != 0 height blending + cliff-flat smoothing (RVA 0x7478E0);
 *  - lake/sea propagation, _Coast / _LakeSurface / _LakeUnderground overrides
 *    and _CliffBlockUpper/Lower decoration (RVA 0x7478E0/0x74AD90);
 *  - ocean: un-generated level area 0 stays empty in the block grid; the engine
 *    paints the transcribed water surface y=2 (BiomeBlockAsset block 80 rule);
 *  - cave routes: BiomeMap.MakeCave/GetCaveEntrance dir graph with real
 *    BiomeCaveStruct parameters (RVA 0x657480/0x6579A0/0x6543B0).
 *
 * APPROXIMATE (documented in spec/worldgen.md §8):
 *  - At scale 1, cells are sampled at their centre and cave profiles reduce to
 *    one ellipsoid per route cell + one per connection midpoint. Higher scales
 *    sample the native 16-block border profiles, HeightData and cave sections.
 *  - The ocean uses a merged plane. seaLevel only guards spawn selection.
 *  - New stamps use stage and level-area gates, shift the footprint's columns
 *    and place BGParts. Random location and rotation, surrounding height
 *    falloff, biome scatter and the full landmark catalog remain approximate.
 *    Old saves retain the original non-air overlay and no stamp entities.
 */
import type { BlockTable } from './blocks';
import type { EngineConfig } from '../core/config';
import type { SpawnMarker, WorldSource } from './sources';
import type { SpawnRecord } from '../assets/world-format';
import type { BgPartTable } from '../game/bgparts';
import { bgPartFootprint } from '../game/bgpart-geometry';
import { supportError, type SupportCell } from '../game/harvest';
import type { BiomeTable, BiomemapStage, DioramaStampTable } from './biomes';
import { OCEAN_SURFACE_Y, RealTerrain, WORLD_HEIGHT } from './terrain-real';
import type { CaveRouteParams } from './terrain-real';
import { ScaledTerrain } from './terrain-scaled';
import { seaSurfaceHeight } from '../render/sea-surface';

export interface StampGrid {
  sizeX: number;
  sizeY: number;
  sizeZ: number;
  groundHeight: number;
  hasFluid: boolean;
  cells: readonly number[];
  bgParts?: readonly SpawnRecord[];
}

interface IslandStamps {
  areas: ReadonlyMap<number, number>;
  bgParts?: BgPartTable | null;
}

/** Kept for the legacy stage-1 table shape (wave-2 diagnostics). */
export interface BiomemapTable {
  width: number;
  height: number;
  seaCluster: number;
  seaFraction: number;
  clusters: number;
  cells: number[];
  high: number[];
}

export function parseBiomemap(data: unknown): BiomemapTable {
  if (typeof data !== 'object' || data === null) throw new Error('biomemap: expected an object');
  const record = data as Record<string, unknown>;
  const width = record.width;
  const height = record.height;
  const cells = record.cells;
  const high = record.high;
  const seaCluster = record.seaCluster;
  if (typeof width !== 'number' || !Number.isInteger(width) || width <= 0) throw new Error('biomemap: bad width');
  if (typeof height !== 'number' || !Number.isInteger(height) || height <= 0) throw new Error('biomemap: bad height');
  if (!Array.isArray(cells) || cells.length !== width * height) throw new Error('biomemap: cells length != width*height');
  if (!Array.isArray(high) || high.length !== width * height) throw new Error('biomemap: high length != width*height');
  if (typeof seaCluster !== 'number' || !Number.isInteger(seaCluster)) throw new Error('biomemap: bad seaCluster');
  return {
    width,
    height,
    seaCluster,
    seaFraction: typeof record.seaFraction === 'number' ? record.seaFraction : 0,
    clusters: Array.isArray(record.clusters) ? record.clusters.length : 0,
    cells: cells as number[],
    high: high as number[],
  };
}

function hash3(x: number, y: number, z: number, seed: number): number {
  let h = Math.imul(x, 374761393) + Math.imul(y, 1103515245) + Math.imul(z, 668265263) + Math.imul(seed, 2246822519);
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  h ^= h >>> 16;
  return (h >>> 0) / 4294967296;
}

function smoothstep(t: number): number {
  return t * t * (3 - 2 * t);
}

/** Legacy 3-D value noise kept for the wave-5 diagnostics tests. */
export function valueNoise3(x: number, y: number, z: number, seed: number): number {
  const ix = Math.floor(x);
  const iy = Math.floor(y);
  const iz = Math.floor(z);
  const fx = smoothstep(x - ix);
  const fy = smoothstep(y - iy);
  const fz = smoothstep(z - iz);
  const lerp = (a: number, b: number, t: number): number => a + (b - a) * t;
  const c000 = hash3(ix, iy, iz, seed);
  const c100 = hash3(ix + 1, iy, iz, seed);
  const c010 = hash3(ix, iy + 1, iz, seed);
  const c110 = hash3(ix + 1, iy + 1, iz, seed);
  const c001 = hash3(ix, iy, iz + 1, seed);
  const c101 = hash3(ix + 1, iy, iz + 1, seed);
  const c011 = hash3(ix, iy + 1, iz + 1, seed);
  const c111 = hash3(ix + 1, iy + 1, iz + 1, seed);
  const x00 = lerp(lerp(c000, c100, fx), lerp(c010, c110, fx), fy);
  const x01 = lerp(lerp(c001, c101, fx), lerp(c011, c111, fx), fy);
  return lerp(x00, x01, fz);
}

const SEA_BIOME = 7;

interface PlacedStamp {
  grid: StampGrid;
  ox: number;
  oy: number;
  oz: number;
  label: string;
  minX: number; maxX: number;
  minY: number; maxY: number;
  minZ: number; maxZ: number;
  fill: number;
}

/** The only fixed turn in the 41-row pack is DioramaAsset 897 (_FixedDir
 * 2). Rotate the block grid and its anchors together. ConvertPosition
 * 0x3F8690 also subtracts the turn from each part's local direction. */
function orientStamp(grid: StampGrid, id: number): StampGrid {
  if (id !== 897) return grid;
  const area = grid.sizeX * grid.sizeZ;
  const cells = grid.cells.map((_, i) => grid.cells[i + area - 1 - 2 * (i % area)]);
  const bgParts = grid.bgParts?.map(p => ({
    id: p.id, y: p.y, x: grid.sizeX - 1 - p.x, z: grid.sizeZ - 1 - p.z, dir: (p.dir + 2) & 3,
  }));
  return { ...grid, cells, bgParts };
}

/** DioramaBlockJob.generate (0x47B810), inside a surface stamp. The target
 * height is the first free y. Preserve the bedrock, shift the column, and
 * ignore only *leading* air. 249..255 reserve space, including BGPart origins.
 * All 41 shipped stamp rows have _Underground=0 and _Cave=0. */
function stampSurface(column: Uint16Array, stamp: PlacedStamp, offset: number): void {
  const { grid, oy, fill } = stamp;
  const level = oy + grid.groundHeight;
  let top = column.length;
  while (top > 0 && (!column[top - 1] || column[top - 1] > 248)) top--;
  if (top === 0) return;
  const shift = level - top;
  if (shift > 0) {
    column.copyWithin(1 + shift, 1, top);
    column.fill(fill, 1, 1 + shift);
  } else if (shift < 0) {
    column.copyWithin(1, 1 - shift, top);
    column.fill(0, level, top);
  }
  const stride = grid.sizeX * grid.sizeZ;
  let started = false;
  for (let y = 0; y < grid.sizeY && oy + y < column.length; y++) {
    const id = grid.cells[offset + y * stride];
    if (!started && !id) continue;
    started = true;
    if (oy + y > 0) column[oy + y] = id <= 248 ? id : 0;
  }
}

export function createBiomapIslandSource(
  map: BiomemapStage,
  biomes: BiomeTable,
  blockTable: BlockTable,
  config: EngineConfig,
  chunkSize: number,
  stage: number,
  stampTable: DioramaStampTable | null,
  stampGrids: ReadonlyMap<string, StampGrid>,
  caveRoutes: Map<number, CaveRouteParams> | null = null,
  scale: number = 1,
  islandStamps: IslandStamps | null = null,
): WorldSource {
  const seaLevel = Math.max(2, config.world.seaLevel);
  const seed = config.world.seed;
  const cellsPerBlock = scale > 1 ? Math.round(scale) : 1;

  // W13/W16: cell-resolution generator. W17: `scale > 1` switches to the
  // block-resolution ScaledTerrain (native 16-block cells), while the
  // cell-resolution instance supplies the route graph.
  const scaled = cellsPerBlock > 1
    ? new ScaledTerrain(map, biomes, { seed, seaLevel, caveRoutes, scale: cellsPerBlock, chunkSize })
    : null;
  const terrain = scaled ?? new RealTerrain(map, biomes, { seed, seaLevel, caveRoutes });
  /** Block centre of a cell (scale 1 keeps the historical cell coordinate). */
  const cellCenterBlock = (cx: number): number =>
    cellsPerBlock === 1 ? cx : cx * cellsPerBlock + cellsPerBlock / 2;
  const surfaceAtCell = (cx: number, cz: number): number =>
    terrain.heightAt(cellCenterBlock(cx), cellCenterBlock(cz));

  const worldWidth = map.width * cellsPerBlock;
  const worldHeightZ = map.height * cellsPerBlock;
  const maxHeight = Math.min(WORLD_HEIGHT - 1, terrain.maxLandHeight());
  const chunksX = Math.ceil(worldWidth / chunkSize);
  const chunksZ = Math.ceil(worldHeightZ / chunkSize);
  // Scale 1 keeps the historical "load everything in radius" budget; the
  // 16× scaled island streams a bounded window so a 96×96-cell island (96×96
  // chunks) is not allocated at boot.
  const loadRadius = cellsPerBlock === 1
    ? Math.max(1, Math.max(chunksX, chunksZ))
    : Math.max(2, config.chunkLoadRadius);
  // The old per-biome counter is retained only for pre-W22 saves.
  const cellsByBiome = new Map<number, { x: number; z: number }[]>();
  const distinctBiomes = new Set<number>();
  for (let z = 0; z < map.height; z++) {
    for (let x = 0; x < map.width; x++) {
      const biome = map.biome[z * map.width + x] ?? 0;
      if (biome === 0) continue;
      distinctBiomes.add(biome);
      if (biome === SEA_BIOME) continue;
      if (!cellsByBiome.has(biome)) cellsByBiome.set(biome, []);
      cellsByBiome.get(biome)!.push({ x, z });
    }
  }
  const placedStamps: PlacedStamp[] = [];
  if (stampTable !== null) {
    const counters = new Map<number, number>();
    for (const placement of stampTable.placements) {
      const raw = stampGrids.get(placement.level);
      if (!raw) continue;
      const area = islandStamps?.areas.get(placement.dioramaId);
      if (islandStamps && area === undefined) continue;
      const grid = islandStamps ? orientStamp(raw, placement.dioramaId) : raw;
      const cells = cellsByBiome.get(placement.biome);
      if (cells === undefined) continue;
      const k = counters.get(placement.biome) ?? 0;
      counters.set(placement.biome, k + 1);
      let cell = cells[k];
      if (islandStamps) {
        // MakeDiorama (0x6582A0) rejects a used or disabled cell, requires
        // _LevelArea when nonzero and prefers neighbours in the same biome.
        // Approximate the priority on the reduced map with a free footprint.
        if (!biomes.get(placement.biome)?.erodeLevel) continue;
        let best = -1;
        for (const c of cells) {
          const a = map.flags[c.x + c.z * map.width];
          if (!a || a >= 20 || (area && area !== a)) continue;
          const x = cellCenterBlock(c.x) - Math.floor(grid.sizeX / 2);
          const z = cellCenterBlock(c.z) - Math.floor(grid.sizeZ / 2);
          if (x < 0 || z < 0 || x + grid.sizeX > worldWidth || z + grid.sizeZ > worldHeightZ) continue;
          if (placedStamps.some(s => x <= s.maxX && x + grid.sizeX > s.minX &&
            z <= s.maxZ && z + grid.sizeZ > s.minZ)) continue;
          let score = 0;
          for (let j = -1; j <= 1; j++) for (let i = -1; i <= 1; i++) {
            if (c.x+i >= 0 && c.x+i < map.width && map.biome[(c.z+j)*map.width+c.x+i] === placement.biome) score++;
          }
          if (score > best) { best = score; cell = c; }
        }
        if (best < 0) continue;
      }
      if (cell === undefined) continue;
      const surface = surfaceAtCell(cell.x, cell.z);
      if (surface < 0) continue;
      const ox = cellCenterBlock(cell.x) - Math.floor(grid.sizeX / 2);
      const oz = cellCenterBlock(cell.z) - Math.floor(grid.sizeZ / 2);
      const oy = surface - grid.groundHeight;
      if (islandStamps && (surface < 1 || oy < 0 || oy + grid.sizeY > WORLD_HEIGHT)) continue;
      const minX = Math.max(0, ox);
      const maxX = Math.min(worldWidth - 1, ox + grid.sizeX - 1);
      const minZ = Math.max(0, oz);
      const maxZ = Math.min(worldHeightZ - 1, oz + grid.sizeZ - 1);
      if (minX > maxX || minZ > maxZ) continue;
      placedStamps.push({
        grid, ox, oy, oz, fill: biomes.get(placement.biome)?.dioramaBlock ?? 0,
        label: placement.label ?? placement.level,
        minX, maxX, minZ, maxZ,
        minY: Math.max(0, oy),
        maxY: oy + grid.sizeY - 1,
      });
    }
  }

  const heightLimit = islandStamps ? placedStamps.reduce((h, s) => Math.max(h, s.maxY), maxHeight) : maxHeight;
  const chunksY = Math.max(1, Math.ceil((heightLimit + 1) / chunkSize));
  const maxLoadedChunks = cellsPerBlock === 1
    ? chunksX * chunksZ * chunksY
    : Math.min(config.maxLoadedChunks, chunksX * chunksZ * chunksY);
  const generated = (x: number, z: number): boolean => {
    if (x < 0 || z < 0 || x >= worldWidth || z >= worldHeightZ) return false;
    const area = map.flags[Math.floor(x / cellsPerBlock) + map.width * Math.floor(z / cellsPerBlock)];
    return area > 0 && area < 20;
  };

  // Spawn and streaming must see the same cliff caps, excavations and stamps.
  // columnAt returns an owned 32-cell list. Only the requested vertical band
  // needs carving and overlay work when loading one chunk.
  const finishedColumn = (wx: number, wz: number, lo: number, hi: number, stamps: PlacedStamp[]) => {
    const column = terrain.columnAt(wx, wz);
    hi = Math.min(column.length, hi);
    // A column shift can move a carved voxel across a vertical chunk seam.
    const shift = islandStamps && stamps.some(s => s.minX <= wx && wx <= s.maxX && s.minZ <= wz && wz <= s.maxZ);
    for (let y = shift ? 0 : lo; y < (shift ? column.length : hi); y++) {
      if (column[y] && terrain.isCaveAir(wx, y, wz)) column[y] = 0;
    }
    for (const stamp of stamps) {
      if (wx < stamp.minX || wx > stamp.maxX || wz < stamp.minZ || wz > stamp.maxZ) continue;
      const { grid } = stamp;
      const offset = wx - stamp.ox + (wz - stamp.oz) * grid.sizeX;
      if (islandStamps) {
        if (generated(wx, wz)) stampSurface(column, stamp, offset);
        continue;
      }
      for (let y = Math.max(lo, stamp.minY); y < hi && y <= stamp.maxY; y++) {
        const id = grid.cells[offset + (y - stamp.oy) * grid.sizeX * grid.sizeZ];
        if (id && id !== 255) column[y] = id;
      }
    }
    return column;
  };

  const provider = (cx: number, cy: number, cz: number): Uint16Array | null => {
    if (cx < 0 || cy < 0 || cz < 0 || cx >= chunksX || cy >= chunksY || cz >= chunksZ) return null;
    const blocks = new Uint16Array(chunkSize * chunkSize * chunkSize);
    const index = (x: number, y: number, z: number): number => x + z * chunkSize + y * chunkSize * chunkSize;
    const baseX = cx * chunkSize;
    const baseY = cy * chunkSize;
    const baseZ = cz * chunkSize;
    const stampsHere = placedStamps.filter((stamp) =>
      stamp.maxX >= baseX && stamp.minX <= baseX + chunkSize - 1 &&
      stamp.maxZ >= baseZ && stamp.minZ <= baseZ + chunkSize - 1 &&
      (islandStamps || (stamp.maxY >= baseY && stamp.minY <= baseY + chunkSize - 1)),
    );
    let any = false;

    for (let lz = 0; lz < chunkSize; lz++) {
      const wz = baseZ + lz;
      if (wz >= worldHeightZ) continue;
      for (let lx = 0; lx < chunkSize; lx++) {
        const wx = baseX + lx;
        if (wx >= worldWidth) continue;
        const hi = Math.min(baseY + chunkSize, WORLD_HEIGHT);
        const column = finishedColumn(wx, wz, baseY, hi, stampsHere);
        for (let y = baseY; y < hi; y++) {
          const id = column[y];
          if (id !== 0) {
            blocks[index(lx, y - baseY, lz)] = id;
            any = true;
          }
        }
      }
    }
    return any ? blocks : null;
  };

  // DioramaPartsJob.generate (0x47C5E0) reads BGParts, not NPC or monster
  // records. World.CanAddParts (0x7AE9B0) rejects sea and nonempty cells
  // anywhere in the rotated volume. Keep 255 out of the voxel provider:
  // harvested anchors are filtered separately by PlaySession on restore.
  const markers: SpawnMarker[] = [];
  const occupied = new Map<number, SupportCell>();
  const key = (x: number, y: number, z: number) => x + worldWidth * (z + worldHeightZ * y);
  const bgParts = islandStamps?.bgParts;
  if (bgParts) {
    const cache = new Map<number, Uint16Array>();
    const blockAt = (x: number, y: number, z: number) => {
      const i = x + z * worldWidth;
      let column = cache.get(i);
      if (!column) {
        column = finishedColumn(x, z, 0, WORLD_HEIGHT, placedStamps);
        cache.set(i, column);
      }
      return column[y];
    };
    const read = (x: number, y: number, z: number): SupportCell | null => {
      if (!generated(x, z) || y < 0 || y >= WORLD_HEIGHT) return null;
      const existing = occupied.get(key(x, y, z));
      if (existing) return existing;
      const id = blockAt(x, y, z);
      const target = id && !blockTable.isFluid(id) ? blockTable.get(id) : undefined;
      return target ? { x, y, z, dir: 0, target } : null;
    };
    for (const { grid, ox, oy, oz } of placedStamps) {
      for (const p of grid.bgParts ?? []) {
        const target = bgParts.get(p.id);
        if (!target || p.x >= grid.sizeX || p.z >= grid.sizeZ || p.y >= grid.sizeY) continue;
        const marker: SpawnMarker = { kind: 'bgpart', id: p.id, dir: p.dir & 3, x: ox+p.x, y: oy+p.y, z: oz+p.z };
        const cells = bgPartFootprint(marker, target.cell, marker.dir).cells;
        if (cells.some(({ x, y, z }) => !generated(x, z) || y < 1 || y >= chunksY * chunkSize ||
          y >= WORLD_HEIGHT || occupied.has(key(x, y, z)) || blockAt(x, y, z))) continue;
        // Extra guard on compressed terrain: a clipped prop must not hover.
        if (supportError(target, marker, marker.dir, read)) continue;
        const cell = { ...marker, target };
        for (const c of cells) occupied.set(key(c.x, c.y, c.z), cell);
        markers.push(marker);
      }
    }
  }

  let spawnX = worldWidth / 2;
  let spawnZ = worldHeightZ / 2;
  let spawnY = seaLevel + 1;
  let supported = false;
  // Rank cells without generating every 24×24 window. Use the same header
  // as the chunk provider even when a cell centre differs from the map preview.
  const candidates: { x: number; z: number; distance: number }[] = [];
  for (let z = 2; z < map.height - 2; z++) {
    for (let x = 2; x < map.width - 2; x++) {
      if (!map.flags[z * map.width + x]) continue;
      const dx = x - map.width / 2;
      const dz = z - map.height / 2;
      candidates.push({ x, z, distance: dx * dx + dz * dz });
    }
  }
  candidates.sort((a, b) => a.distance - b.distance);
  for (const { x, z } of candidates) {
    const wx = cellCenterBlock(x), wz = cellCenterBlock(z);
    const hi = Math.min(chunksY * chunkSize, WORLD_HEIGHT);
    const column = finishedColumn(wx, wz, 0, hi, placedStamps);
    let feet = hi;
    while (feet > 0 && !column[feet - 1]) feet--;
    const floor = column[feet - 1];
    if (feet <= OCEAN_SURFACE_Y || floor === 255 || !blockTable.isSolid(floor) || blockTable.isFluid(floor)) continue;
    if (occupied.has(key(wx, feet, wz)) || occupied.has(key(wx, feet + 1, wz))) continue;
    // Config seaLevel is a preferred start elevation. A low-lying map may
    // have dry ground above the actual ocean without reaching that target.
    if (supported && feet <= spawnY) continue;
    // Integer player positions straddle four columns and can start embedded
    // in a taller neighbouring block (stage 2, scale 16).
    spawnX = wx + 0.5;
    spawnZ = wz + 0.5;
    spawnY = feet;
    supported = true;
    if (feet > seaLevel) break;
  }
  const yaw = Math.atan2(-(worldWidth / 2 - spawnX), -(worldHeightZ / 2 - spawnZ));
  const biomeCount = distinctBiomes.size;
  const landBiomeCount = cellsByBiome.size;
  const seaMask = new Uint8Array(map.width * map.height);
  for (let i = 0; i < seaMask.length; i++) seaMask[i] = map.flags[i] === 0 ? 1 : 0;
  const seaSurface = {
    cellsX: map.width,
    cellsZ: map.height,
    cellSize: cellsPerBlock,
    surfaceY: seaSurfaceHeight(OCEAN_SURFACE_Y),
    mask: seaMask,
  };

  return {
    kind: 'island',
    label: `island (stage${stage} biomap ${map.width}x${map.height}${cellsPerBlock > 1 ? ` scale ${cellsPerBlock}` : ''})`,
    detail:
      `sea ${(map.seaFraction * 100).toFixed(1)}% · ${biomeCount} real biome ids (${landBiomeCount} land)` +
      ` · real BiomeAsset id + BiomeBlockAsset rule sets · level area high byte` +
      ` · ${placedStamps.length} diorama stamp${placedStamps.length === 1 ? '' : 's'}` +
      (islandStamps ? ` · ${markers.length} BGParts` : '') +
      ` · real Perlin heights · erode blend · GetBlockList strata · lake/coast/cliff` +
      ` · MakeCave routes · BiomeCave shave · ` +
      (cellsPerBlock === 1
        ? '1 cell = 1 block'
        : `${cellsPerBlock} blocks/cell (${worldWidth}x${worldHeightZ} blocks, native sub-block height/caves)`) +
      ` · single sea plane (${map.width}x${map.height} cells)`,
    provider,
    seaSurface,
    spawn: { x: spawnX, y: spawnY, z: spawnZ, yaw, pitch: -0.12, mode: supported ? 'walk' : 'fly' },
    loadRadius,
    verticalChunks: chunksY,
    maxLoadedChunks,
    markers,
    approximate: true,
    debugStamps: placedStamps.map((stamp) => ({
      x: stamp.ox + Math.floor(stamp.grid.sizeX / 2),
      y: stamp.oy + stamp.grid.groundHeight + 1,
      z: stamp.oz + Math.floor(stamp.grid.sizeZ / 2),
      label: stamp.label,
    })),
  };
}
