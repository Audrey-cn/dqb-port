/** Holy-water terrain purification adapter.
 *
 * Evidence (Ghidra, this build):
 * - `ItemUseAsset` row 9 (せいすい) `_Action` 32, `_Params` [0, 0, 0].
 * - `Player.DoUseAction` 0x664F10 builds `m_args = [itemId, ItemUse._Params[0],
 *   _Params[1], _Params[2]]`; `HolyWaterEffect.OnCollisionResult` 0x5C4620
 *   passes `m_args[1]` as `nConvertIndex`.
 * - `HolyWaterEffect.ConvertObject` 0x5C3FA0 rejects indexes > 0x12 (19 tiers,
 *   matching the authored `_HolyWaters` length), reads the block's
 *   `BlockParamAsset._HolyWaters[nConvertIndex]`, and uses the parallel
 *   `_HolyWaterTops[nConvertIndex]` when the cell above is not a normal block
 *   (< 249) — i.e. the exposed top gets the grass/top variant.
 * - Effect volume: `ActionEffectAsset` 74 → `CollisionShapeAsset` 245
 *   (`_ShapeType` 5, params 8 / 360 / 3.55). The exact shape-type decoding is
 *   A−; the runtime uses a bounded cylinder (radius 3.55, ±2 y) instead.
 *
 * `purifiedBlock` / `purifiedTop` keep the earlier tier-based helper for the
 * existing audit tests; the playable path uses `holyWaterTarget`.
 */
export const HOLY_WATER_ACTION = 32;

/** `ItemUseAsset` 9 `_Params[0]` → ConvertObject's nConvertIndex. */
export const HOLY_WATER_CONVERT_INDEX = 0;

export interface HolyWaterRow {
  holyWaters?: readonly number[];
  holyWaterTops?: readonly number[];
}

const tierValue = (column: readonly number[] | undefined, index: number): number | undefined => {
  const value = column?.[index];
  return typeof value === 'number' && value > 0 ? value : undefined;
};

export function purifiedBlock(row: HolyWaterRow, tier = 1): number | undefined {
  return tierValue(row.holyWaters, tier);
}

export function purifiedTop(row: HolyWaterRow, tier = 1): number | undefined {
  return tierValue(row.holyWaterTops, tier);
}

/**
 * Authored conversion target for one cell. `topExposed` mirrors ConvertObject's
 * branch: the top column applies when the cell above is air/part/out-of-range
 * (block id 0 or >= 249), otherwise the body column applies.
 */
export function holyWaterTarget(
  row: HolyWaterRow,
  index = HOLY_WATER_CONVERT_INDEX,
  topExposed = false,
): number | undefined {
  if (topExposed) {
    const top = tierValue(row.holyWaterTops, index);
    if (top !== undefined) return top;
  }
  return tierValue(row.holyWaters, index);
}

/** Same branch as ConvertObject: a normal block above (1..248) protects the
 * body; air, part masks (>=249) and unloaded air expose the top. */
export function holyWaterTopExposed(aboveBlock: number): boolean {
  return !(aboveBlock > 0 && aboveBlock < 249);
}

export function isHolyWaterUse(itemUse: { action: number } | undefined): boolean {
  return itemUse?.action === HOLY_WATER_ACTION;
}
