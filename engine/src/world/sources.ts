import type { AssetRegistry } from '../assets/registry';
import type { RealDiorama, SpawnRecord, WorldFile } from '../assets/world-format';
import type { EngineConfig } from '../core/config';
import type { ChunkProvider } from './chunk-manager';
import type { BlockTable } from './blocks';
import type { BgPartTable } from '../game/bgparts';
import { parseStageTable, type StageDiorama } from '../game/stages';
import { IslandGenerator } from './island';
import { createRealLevelSource, groundStamp } from './real-level';
import { createChapterSource } from './chapter-world';
import { createBiomapIslandSource } from './biomap-island';
import type { StampGrid } from './biomap-island';
import { parseBiomeTable, parseBiomemapSet, parseDioramaStamps } from './biomes';
import type { BiomemapStage } from './biomes';
import { parseCaveRoutes } from './terrain-real';
import type { SeaSurfaceSpec } from '../render/sea-surface';

export type WorldKind = 'fixture' | 'island' | 'real';
export type PlayerMode = 'fly' | 'walk';

/** URL parameter mapping for ?world= (default is the fixture world). */
export function parseWorldKind(value: string | null): WorldKind {
  if (value === null || value === '' || value === 'fixture') return 'fixture';
  if (value === 'island') return 'island';
  if (value === 'real') return 'real';
  throw new Error(`Unknown ?world=${value}; use fixture (default), island, or real&level=<name>`);
}

export interface SpawnMarker extends SpawnRecord {
  kind: 'npc' | 'monster' | 'bgpart';
  /** Present only when a local diorama has been placed into a chapter. */
  level?: string;
  turn?: number;
  dioramaId?: number;
}

export interface WorldSpawn {
  x: number;
  y: number;
  z: number;
  yaw: number;
  pitch: number;
  mode: PlayerMode;
}

/** Feet-space clamp for exported levels; blocks are 1 unit. */
export interface WorldBounds {
  minX: number;
  minY: number;
  minZ: number;
  maxX: number;
  maxY: number;
  maxZ: number;
}

type Region = RealDiorama['indestructible'];
type Point3 = {x: number; y: number; z: number};

export interface ChapterSite {
  id: number;
  level: string;
  levelArea: number;
  biome: number;
  /** Top-left of the square of reserved biomap cells, before local jitter. */
  cellX: number;
  cellZ: number;
  span: number;
  /** Fallbacks are recorded explicitly instead of claiming native placement. */
  fallback?: 'surface' | 'relocated';
  /** Quarter turns in DQBW coordinates. dir = (localDir - turn) & 3. */
  turn: number;
  origin: Point3;
  bounds: WorldBounds;
  spawn: WorldSpawn;
  surface: WorldSpawn;
  markers: readonly SpawnMarker[];
  indestructible?: Region;
  /** Transform continuous coordinates. Add .5 to X/Z for a cell centre. */
  toWorld(x: number, y: number, z: number): Point3;
}

export interface ChapterMap {
  seed: number;
  map: BiomemapStage;
  scale: number;
  sites: readonly ChapterSite[];
  site(level: string): ChapterSite | undefined;
  at(x: number, z: number): ChapterSite | undefined;
  wild?(cx:number,cz:number): readonly SpawnMarker[];
  biomeLabel?(id:number): string | undefined;
}

/**
 * The runtime's swappable world: either the wave-1 fixture gallery + island,
 * the biomap-derived island stand-in, or a real exported diorama level.
 */
export interface WorldSource {
  indestructible?: Region & {regions?: readonly Region[]};
  chapterMap?: ChapterMap;
  kind: WorldKind;
  /** Shown in the overlay (what data is actually loaded). */
  label: string;
  /** Extra overlay detail (dims, spawn record counts, approximation notes). */
  detail: string;
  provider: ChunkProvider;
  spawn: WorldSpawn;
  /** W10: optional level bounds; the player is clamped inside them. */
  bounds?: WorldBounds;
  loadRadius: number;
  verticalChunks: number;
  maxLoadedChunks: number;
  markers: readonly SpawnMarker[];
  /** True when the source is a stand-in, not original level data. */
  approximate: boolean;
  /** QA-only: island landmark positions (exposed via ?qa=1). */
  debugStamps?: readonly { x: number; y: number; z: number; label: string }[];
  /** W17: one merged sea surface for island level-area-0 cells. */
  seaSurface?: SeaSurfaceSpec;
}

export interface WorldSourceRequest {
  kind: WorldKind;
  rawStamps?:boolean;
  level: string | null;
  registry: AssetRegistry;
  config: EngineConfig;
  blockTable: BlockTable;
  /** Island biomap stage (1..5, default 1). */
  stage?: number;
  /** Set only for a persistent, native-scale chapter. Zero is a valid seed. */
  chapterSeed?: number;
  /** W17: blocks per biomap cell (1 = default; 16 = native sub-block scale). */
  scale?: number;
  /** Old island saves keep the terrain they were first generated on. */
  islandStamps?: boolean;
  /** Reuse the already loaded stage catalog when available. */
  islandDioramas?: readonly StageDiorama[];
  /** Curated BGPart table (footprints for safe spawn selection, W10). */
  bgParts?: BgPartTable | null;
}

export async function createWorldSource(request: WorldSourceRequest): Promise<WorldSource> {
  switch (request.kind) {
    case 'fixture':
      return createFixtureSource(request);
    case 'island':
      return createIslandSource(request);
    case 'real':
      if(request.chapterSeed!==undefined){
        const source=await createChapterSource(request);
        if(source)return source;
      }
      return createRealSource(request);
  }
}

async function createFixtureSource(request: WorldSourceRequest): Promise<WorldSource> {
  const { registry, config, blockTable } = request;
  const file = await registry.world('chunk_0_0');
  if (file.format !== 'fixture') {
    throw new Error('Fixture world expected a DQBW fixture container, got a real diorama');
  }
  const world = file.world;
  if (
    world.sizeX !== config.chunkSize ||
    world.sizeY !== config.chunkSize ||
    world.sizeZ !== config.chunkSize
  ) {
    throw new Error(
      `Fixture world is ${world.sizeX}x${world.sizeY}x${world.sizeZ}, ` +
        `expected ${config.chunkSize}³ to match the config chunkSize`,
    );
  }

  const island = new IslandGenerator(config.world, blockTable, config.chunkSize);
  const gallery = world.blocks;
  const provider: ChunkProvider = (cx, cy, cz) => {
    if (cx === 0 && cy === 1 && cz === 0) return gallery;
    return island.generateChunk(cx, cy, cz);
  };

  const spawnHeight = island.heightAt(Math.floor(config.world.spawnX), Math.floor(config.world.spawnZ));
  return {
    kind: 'fixture',
    label: 'fixture gallery + island',
    detail: 'wave-1 placeholder data (not original game content)',
    provider,
    spawn: {
      x: config.world.spawnX,
      y: spawnHeight + 1,
      z: config.world.spawnZ,
      yaw: Math.PI * 0.25,
      pitch: 0.1,
      mode: 'walk',
    },
    loadRadius: config.chunkLoadRadius,
    verticalChunks: config.verticalChunks,
    maxLoadedChunks: config.maxLoadedChunks,
    markers: [],
    approximate: true,
  };
}

async function createIslandSource(request: WorldSourceRequest): Promise<WorldSource> {
  const { registry, config, blockTable, stage = 1, scale = 1 } = request;
  const [mapsRaw, biomesRaw, dioramasRaw] = await Promise.all([
    registry.table('biomemaps'),
    registry.table('biomes'),
    registry.table('dioramas'),
  ]);
  const maps = parseBiomemapSet(mapsRaw);
  const map = maps.get(stage) ?? maps.get(1);
  if (map === undefined) throw new Error(`island: biomap stage ${stage} is not in biomemaps.json`);
  const biomes = parseBiomeTable(biomesRaw);
  const dioramaTable = parseDioramaStamps(dioramasRaw);
  // W16: real BiomeCaveStruct route parameters (entrance/route/branch/reward).
  let caveRoutes = null;
  try {
    caveRoutes = parseCaveRoutes(await registry.table('cave_routes'), stage);
  } catch {
    // Older asset sets without the table fall back to the BiomeDefine cave band.
    caveRoutes = null;
  }

  // GetDioramaId (0x6552E0) enumerates rows by _Stage. The original
  // island table only contains _Biome, which several stages reuse.
  let rows = request.islandDioramas;
  if (request.islandStamps !== false && !rows) {
    try {
      rows = parseStageTable(await registry.table('stages_all')).get(stage)?.dioramas;
    } catch {
      // Early test and data packs lack the stage catalog.
    }
  }
  const areas = request.islandStamps !== false && rows?.length
    ? new Map(rows.map(row => [row.id, row.levelArea])) : null;
  const stampGrids = new Map<string, StampGrid>();
  const levels = new Set(dioramaTable.placements.filter(p => !areas || areas.has(p.dioramaId)).map(p => p.level));
  for (const level of levels) {
    try {
      const file = await registry.world(`world:${level}`);
      if (file.format !== 'real') continue;
      const diorama = file.diorama;
      stampGrids.set(level, {
        sizeX: diorama.sizeX,
        sizeY: diorama.sizeY,
        sizeZ: diorama.sizeZ,
        groundHeight: diorama.groundHeight,
        hasFluid: diorama.hasFluid !== 0,
        cells: Array.from(diorama.cells),
        bgParts: diorama.bgParts,
      });
    } catch {
      // A missing landmark level is skipped; the island still generates.
    }
  }

  return createBiomapIslandSource(
    map, biomes, blockTable, config, config.chunkSize, stage, dioramaTable, stampGrids, caveRoutes, scale,
    areas && { areas, bgParts: request.bgParts },
  );
}

async function createRealSource(request: WorldSourceRequest): Promise<WorldSource> {
  const { registry, config, level } = request;
  if (level === null || level.length === 0) {
    const ids = registry.entries.filter((entry) => entry.id.startsWith('world:')).map((entry) => entry.id.slice(6));
    throw new Error(`?world=real needs &level=<name>. Available: ${ids.join(', ')}`);
  }
  const id = `world:${level}`;
  let file: WorldFile;
  try {
    file = await registry.world(id);
  } catch {
    const ids = registry.entries.filter((entry) => entry.id.startsWith('world:')).map((entry) => entry.id.slice(6));
    throw new Error(`Unknown real level "${level}". Available: ${ids.join(', ')}`);
  }
  if (file.format !== 'real') {
    throw new Error(`Asset "${id}" is not a real diorama container`);
  }
  const source = createRealLevelSource(file.diorama, level, config.chunkSize, request.bgParts, request.blockTable);
  if (request.rawStamps || source.spawn.mode === 'walk') return source;
  const surface = level === 'stage03_04_ice' ? 20 : level.includes('cave') ? 7 : 3;
  const stamp = groundStamp(file.diorama,surface);
  return {...createRealLevelSource(stamp,level,config.chunkSize,request.bgParts,request.blockTable), approximate:true};
}
