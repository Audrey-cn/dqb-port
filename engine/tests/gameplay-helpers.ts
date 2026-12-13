/** Shared builders for wave-3 pure-logic tests. */
import { BlockTable, parseBlockTable } from '../src/world/blocks';
import type { BlockDefinition } from '../src/world/blocks';
import { parseItemTable } from '../src/game/items';
import { parseRecipeBook } from '../src/game/recipes';
import type { RoomLimits, RoomDefinition } from '../src/game/rooms';
import type { VoxelSource } from '../src/game/room-detector';

export function realBlockTable(blocks: Partial<Record<string, unknown>>[]): BlockTable {
  const rows = blocks.map((block) => ({
    id: 1,
    name: { ja: 'block', zh: null, en: 'block' },
    solid: true,
    transparent: false,
    tile: 1,
    ...block,
  }));
  return parseBlockTable({ blocks: rows });
}

export function itemTable(items: { id: number; name?: string; block?: number; bgPart?: number }[]) {
  return parseItemTable({
    items: items.map((item) => ({
      id: item.id,
      name: { ja: item.name ?? null, zh: null, en: item.name ?? null },
      category: 1,
      kind: 1,
      sort: 0,
      use: 0,
      block: item.block ?? 0,
      bgPart: item.bgPart ?? 0,
    })),
  });
}

export interface SyntheticRecipe {
  id: number;
  item: number;
  count: number;
  category?: number;
  stages?: number[];
  materials?: [number, number][];
  stations?: number[];
}

export function recipeBook(
  items: ReturnType<typeof itemTable>,
  recipes: SyntheticRecipe[],
  stations: { id: number; item: number; recipes: number[]; name?: string }[] = [],
) {
  return parseRecipeBook(
    {
      categories: [{ id: 1, ja: '道具' }],
      recipes: recipes.map((recipe) => ({
        id: recipe.id,
        item: recipe.item,
        count: recipe.count,
        category: recipe.category ?? 1,
        craftEvent: 0,
        sort: 0,
        stages: recipe.stages ?? [0, 99, 99, 99],
        freeCraft: 0,
        materials: recipe.materials ?? [],
        stations: recipe.stations ?? [],
      })),
    },
    {
      stations: stations.map((station) => ({
        id: station.id,
        name: { ja: station.name ?? 'station', zh: null, en: station.name ?? 'station' },
        item: station.item,
        recipe: 0,
        recipes: station.recipes,
        recipesEx: [],
      })),
    },
    items,
  );
}

export const ROOM_LIMITS: RoomLimits = {
  minWidth: 1,
  maxWidth: 32,
  minArea: 4,
  maxArea: 100,
  source: 'test',
};

export function room(
  id: number,
  score: number,
  objects: { id: number; count: number; blocks?: number[] }[] = [],
): RoomDefinition {
  return {
    id,
    type: 1,
    score,
    name: { ja: `room ${id}`, zh: null, en: `room ${id}` },
    kind: { ja: `room ${id}`, zh: null, en: `room ${id}` },
    objects: objects.map((object) => ({
      id: object.id,
      count: object.count,
      name: `object ${object.id}`,
      blocks: object.blocks ?? [],
      bgParts: [],
    })),
  };
}

/**
 * Builds a voxel source from a solidity predicate. Cells outside the loaded
 * box report `isLoaded=false` (matching the runtime: unloaded chunks leak).
 */
export function voxelSource(
  isSolid: (x: number, y: number, z: number) => boolean,
  loadedBox: { minX: number; maxX: number; minY: number; maxY: number; minZ: number; maxZ: number },
  blocksByPosition?: (x: number, y: number, z: number) => number,
): VoxelSource {
  return {
    getBlock: (x, y, z) => {
      if (!inside(loadedBox, x, y, z)) return 0;
      if (blocksByPosition !== undefined) {
        const id = blocksByPosition(x, y, z);
        if (id !== 0) return id;
      }
      return isSolid(x, y, z) ? 1 : 0;
    },
    isLoaded: (x, y, z) => inside(loadedBox, x, y, z),
  };
}

function inside(
  box: { minX: number; maxX: number; minY: number; maxY: number; minZ: number; maxZ: number },
  x: number,
  y: number,
  z: number,
): boolean {
  return x >= box.minX && x <= box.maxX && y >= box.minY && y <= box.maxY && z >= box.minZ && z <= box.maxZ;
}

export function blockDefinitions(blocks: BlockDefinition[]): BlockTable {
  return new BlockTable(blocks);
}
