import type { MesherPalette } from './mesher';
import type { BlockTable } from './blocks';

/**
 * Palette for real diorama levels.
 *
 * Value 255 in the exported cells is NOT a BlockAsset: the contract defines it
 * as "cell occupied by a bgPart". Wave 5.1 renders the curated BGParts models
 * at those cells, so 255 is hidden from the mesher (neither opaque nor
 * transparent). Its neighbours still expose their faces.
 */
export function buildRealPalette(blocks: BlockTable): MesherPalette {
  const palette = blocks.toMesherPalette().slice();
  // WaterManager supplies a separate surface in the Windows build. The
  // fallback top and bottom chip b001:809 (atlas 469) is grey lettering.
  // Use the same water block's blue ripple chip b001:841 instead. Match
  // the bad atlas pair explicitly so a newer atlas is left alone.
  const water=palette[80];
  if(water?.fluid&&water.transparent&&water.tiles[0]===470&&water.tiles.includes(469)){
    palette[80]={...water,tiles:water.tiles.map(t=>t===469?water.tiles[0]:t)};
  }
  if (palette.length < 256) palette.length = 256;
  palette[255] = {
    id: 255,
    opaque: false,
    transparent: false,
    tiles: [255, 255, 255, 255, 255, 255],
  };
  return palette;
}
