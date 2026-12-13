/** Holy-water terrain purification adapter.
 *
 * `BlockParamAsset._HolyWaters` is a 19-entry column (tier 0 unused, then
 * authored purified block ids). Runtime `blocks.json` does not yet export the
 * column, so this module takes the GOP row explicitly. Tier indexing is an
 * A− assumption; block 16 tier 1 -> 29 is the real GOP sample used in tests.
 */
export const HOLY_WATER_ACTION = 32;

export interface HolyWaterRow {
  holyWaters?: readonly number[];
  holyWaterTops?: readonly number[];
}

export function purifiedBlock(row: HolyWaterRow, tier = 1): number | undefined {
  const value = row.holyWaters?.[tier];
  return typeof value === 'number' && value > 0 ? value : undefined;
}

export function purifiedTop(row: HolyWaterRow, tier = 1): number | undefined {
  const value = row.holyWaterTops?.[tier];
  return typeof value === 'number' && value > 0 ? value : undefined;
}

export function isHolyWaterUse(itemUse: { action: number } | undefined): boolean {
  return itemUse?.action === HOLY_WATER_ACTION;
}
