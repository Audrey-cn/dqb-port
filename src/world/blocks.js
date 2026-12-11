// 方块定义表
export const BLOCKS = {
  AIR: 0,
  DIRT: 1,
  GRASS: 2,
  STONE: 3,
  SAND: 4,
  WOOD: 5,
  PLANK: 6,
  BRICK: 7,
  STONEBRICK: 8,
  GLASS: 9,
  WATER: 10,
  LAVA: 11,
  TORCH: 12,
  DOOR: 13,
  WINDOW: 14,
  ROOF: 15,
  FLOOR: 16,
  TABLE: 17,
  CHEST: 18,
  FURNACE: 19,
  CRAFTING: 20,
};

export const BLOCK_BY_ID = {};
BLOCK_BY_ID[BLOCKS.AIR] = { id: BLOCKS.AIR, name: 'AIR', color: 0x000000, solid: false };
BLOCK_BY_ID[BLOCKS.DIRT] = { id: BLOCKS.DIRT, name: 'DIRT', color: 0x8B4513, solid: true };
BLOCK_BY_ID[BLOCKS.GRASS] = { id: BLOCKS.GRASS, name: 'GRASS', color: 0x228B22, solid: true };
BLOCK_BY_ID[BLOCKS.STONE] = { id: BLOCKS.STONE, name: 'STONE', color: 0x808080, solid: true };
BLOCK_BY_ID[BLOCKS.SAND] = { id: BLOCKS.SAND, name: 'SAND', color: 0xF4A460, solid: true };
BLOCK_BY_ID[BLOCKS.WOOD] = { id: BLOCKS.WOOD, name: 'WOOD', color: 0xDEB887, solid: true };
BLOCK_BY_ID[BLOCKS.PLANK] = { id: BLOCKS.PLANK, name: 'PLANK', color: 0xD2691E, solid: true };
BLOCK_BY_ID[BLOCKS.BRICK] = { id: BLOCKS.BRICK, name: 'BRICK', color: 0xB22222, solid: true };
BLOCK_BY_ID[BLOCKS.STONEBRICK] = { id: BLOCKS.STONEBRICK, name: 'STONEBRICK', color: 0x696969, solid: true };
BLOCK_BY_ID[BLOCKS.GLASS] = { id: BLOCKS.GLASS, name: 'GLASS', color: 0xE0FFFF, solid: true, transparent: true };
BLOCK_BY_ID[BLOCKS.WATER] = { id: BLOCKS.WATER, name: 'WATER', color: 0x4169E1, solid: false, liquid: true };
BLOCK_BY_ID[BLOCKS.LAVA] = { id: BLOCKS.LAVA, name: 'LAVA', color: 0xFF4500, solid: false, liquid: true };
BLOCK_BY_ID[BLOCKS.TORCH] = { id: BLOCKS.TORCH, name: 'TORCH', color: 0xFFD700, solid: false, light: true };
BLOCK_BY_ID[BLOCKS.DOOR] = { id: BLOCKS.DOOR, name: 'DOOR', color: 0x8B4513, solid: true };
BLOCK_BY_ID[BLOCKS.WINDOW] = { id: BLOCKS.WINDOW, name: 'WINDOW', color: 0x87CEEB, solid: true, transparent: true };
BLOCK_BY_ID[BLOCKS.ROOF] = { id: BLOCKS.ROOF, name: 'ROOF', color: 0xB22222, solid: true };
BLOCK_BY_ID[BLOCKS.FLOOR] = { id: BLOCKS.FLOOR, name: 'FLOOR', color: 0xD2691E, solid: true };
BLOCK_BY_ID[BLOCKS.TABLE] = { id: BLOCKS.TABLE, name: 'TABLE', color: 0xDEB887, solid: true };
BLOCK_BY_ID[BLOCKS.CHEST] = { id: BLOCKS.CHEST, name: 'CHEST', color: 0x8B4513, solid: true };
BLOCK_BY_ID[BLOCKS.FURNACE] = { id: BLOCKS.FURNACE, name: 'FURNACE', color: 0x696969, solid: true };
BLOCK_BY_ID[BLOCKS.CRAFTING] = { id: BLOCKS.CRAFTING, name: 'CRAFTING', color: 0x808080, solid: true };

export const MATERIALS = {
  [BLOCKS.AIR]: { map: null, color: 0x000000 },
  [BLOCKS.DIRT]: { map: null, color: 0x8B4513 },
  [BLOCKS.GRASS]: { map: null, color: 0x228B22 },
  [BLOCKS.STONE]: { map: null, color: 0x808080 },
  [BLOCKS.SAND]: { map: null, color: 0xF4A460 },
  [BLOCKS.WOOD]: { map: null, color: 0xDEB887 },
  [BLOCKS.PLANK]: { map: null, color: 0xD2691E },
  [BLOCKS.BRICK]: { map: null, color: 0xB22222 },
  [BLOCKS.STONEBRICK]: { map: null, color: 0x696969 },
  [BLOCKS.GLASS]: { map: null, color: 0xE0FFFF, transparent: true, opacity: 0.5 },
  [BLOCKS.WATER]: { map: null, color: 0x4169E1, transparent: true, opacity: 0.7 },
  [BLOCKS.LAVA]: { map: null, color: 0xFF4500, emissive: 0xFF4500, emissiveIntensity: 0.5 },
  [BLOCKS.TORCH]: { map: null, color: 0xFFD700, emissive: 0xFFD700, emissiveIntensity: 1.0 },
  [BLOCKS.DOOR]: { map: null, color: 0x8B4513 },
  [BLOCKS.WINDOW]: { map: null, color: 0x87CEEB, transparent: true, opacity: 0.3 },
  [BLOCKS.ROOF]: { map: null, color: 0xB22222 },
  [BLOCKS.FLOOR]: { map: null, color: 0xD2691E },
  [BLOCKS.TABLE]: { map: null, color: 0xDEB887 },
  [BLOCKS.CHEST]: { map: null, color: 0x8B4513 },
  [BLOCKS.FURNACE]: { map: null, color: 0x696969 },
  [BLOCKS.CRAFTING]: { map: null, color: 0x808080 },
};