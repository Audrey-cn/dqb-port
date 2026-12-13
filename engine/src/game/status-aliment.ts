/** Status ailment state used by chapter 2 poison swamps.
 *
 * Data source: `StatusAlimentAsset._Type=1` rows (poison) and
 * `BlockGimmickAsset` 33 (毒沼, params [1,650]). The exact native tick cadence
 * is not decompiled yet, so the web adapter uses one `_Value` hit per second
 * for the authored `_Time`. This is an A− adapter, not a claim about the
 * original frame timing.
 */
export interface StatusAlimentRow {
  id: number;
  type: number;
  value: number;
  time: number;
  disabling?: number;
}

export const POISON_TYPE = 1;
export const DEFAULT_POISON_ROW: StatusAlimentRow = { id: 1, type: POISON_TYPE, value: 2, time: 60 };
export const POISON_BLOCKS = new Set([15, 16, 121]);

export function poisonRow(rows: readonly StatusAlimentRow[]): StatusAlimentRow | undefined {
  return rows.find(r => r.type === POISON_TYPE && r.time > 0);
}

export function isPoisonBlock(id: number): boolean {
  return POISON_BLOCKS.has(id);
}

/** ItemUseAsset `_Action=42` params[0]=status type; 6/7 cure poison. */
export function antidoteCuresPoison(itemUse: { action: number; params: readonly number[] } | undefined): boolean {
  return !!itemUse && itemUse.action === 42 && (itemUse.params[0] ?? 0) === POISON_TYPE;
}

export class PoisonStatus {
  remaining = 0;
  private accumulator = 0;
  constructor(readonly row: StatusAlimentRow) {}

  get active(): boolean {
    return this.remaining > 0;
  }

  enter(): void {
    this.remaining = this.row.time;
    this.accumulator = 0;
  }

  cure(): void {
    this.remaining = 0;
    this.accumulator = 0;
  }

  /** Returns the HP after the poison tick. One authored `_Value` per second. */
  tick(seconds: number, hp: number): { hp: number; damage: number } {
    if (!this.active || seconds <= 0) return { hp, damage: 0 };
    this.remaining = Math.max(0, this.remaining - seconds);
    this.accumulator += seconds;
    let damage = 0;
    while (this.accumulator >= 1 && hp > 0) {
      this.accumulator -= 1;
      damage += Math.max(1, this.row.value);
      hp = Math.max(0, hp - Math.max(1, this.row.value));
    }
    if (!this.remaining) this.accumulator = 0;
    return { hp, damage };
  }
}
