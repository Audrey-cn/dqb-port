/**
 * Data-driven block editing rules (pure, unit-testable).
 *
 * DamageRuleBase.BlockDamage 0x3D8880 (normal, single-hit block attacks).
 * BlockParam._DamageLevel gates hits. _WeekAttribute is the source spelling.
 * Original timing, charges and attack areas are separate from this rule.
 *
 * Place model: an item's ItemUseAsset `_Block` selects the block. Idempotent
 * rejects: id 0 (air), 255 (bgPart marker), unknown ids. A live lookup
 * evaluates BlockParam support flags on the surrounding blocks/parts.
 */
import type { BlockDrop, BlockTable } from '../world/blocks';
import { miningDrops, miningTool, type MiningTarget, type MiningTool } from './mining';
import { replacementAfterBreak, supportError, type SupportLookup } from './harvest';

export interface BreakRules {
  /** Damage per click (GameConfigAsset row 95 = 2). */
  fistDamage: number;
  fistLevel?: number;
  weakPercent?: number;
  /** HP sentinel only for legacy data that has no _DamageLevel. */
  indestructibleHp: number;
}

export interface BreakStep {
  ok: boolean;
  reason: string;
  /** True when this hit destroyed the block. */
  broken: boolean;
  /** Existing part is replaced at the same anchor after a successful break.
   * Its drops belong to this hit. The replacement has full, separate HP. */
  replacementPart?: number;
  /** Accumulated damage before/after this hit (0..confidence). */
  damageBefore: number;
  damageAfter: number;
  /** Total HP, when the block table has one. */
  hp: number | null;
}

export function planBreakHit(
  blockTable: BlockTable,
  blockId: number,
  damageBefore: number,
  rules: BreakRules,
  tool = miningTool(rules),
  protectedCell = false,
): BreakStep {
  if (blockId === 0) {
    return { ok: false, reason: 'air is not a target', broken: false, damageBefore, damageAfter: damageBefore, hp: null };
  }
  if (blockId === 255) {
    return { ok: false, reason: 'bgPart marker (255) is not breakable', broken: false, damageBefore, damageAfter: damageBefore, hp: null };
  }
  const block = blockTable.get(blockId);
  if (block === undefined) {
    return { ok: false, reason: `unknown block ${blockId}`, broken: false, damageBefore, damageAfter: damageBefore, hp: null };
  }

  return planMiningHit(block, damageBefore, rules, tool, protectedCell);
}

export function planMiningHit(
  target: MiningTarget, damageBefore: number, rules: BreakRules,
  tool = miningTool(rules), protectedCell = false,
): BreakStep {
  const { hp, mining } = target;
  const deny = (reason: string): BreakStep =>
    ({ ok: false, reason, broken: false, damageBefore, damageAfter: damageBefore, hp: hp ?? null });
  if (protectedCell) return deny('保护区域，无法拆除');
  if (mining?.level === 255) return deny('无法破坏');
  if (mining && tool.level < mining.level) return deny('硬度 ' + mining.level + '，工具等级 ' + tool.level);
  if (hp === undefined) {
    // Fixture table: no HP data -> instant break.
    return { ok: true, reason: 'instant (no HP column)', broken: true, damageBefore, damageAfter: 0, hp: null };
  }
  if (!mining && hp >= rules.indestructibleHp) return deny('indestructible (HP ' + hp + ')');

  const weak = mining?.weakAttribute && mining.weakAttribute === tool.attribute;
  const power = Math.trunc(tool.power * (weak ? rules.weakPercent ?? 200 : 100) / 100);
  if (power <= 0) return deny('此工具无法破坏');
  const damage = Math.max(0, damageBefore) + power;
  const broken = damage >= hp;
  const replacement = broken
    ? mining?.replacementPart ?? (target.key !== undefined ? replacementAfterBreak(target.key) : undefined)
    : undefined;
  return {
    ok: true,
    reason: broken ? 'broken' : `hit (${damage}/${hp})`,
    broken,
    ...(replacement ? { replacementPart: replacement } : {}),
    damageBefore,
    damageAfter: broken ? 0 : damage,
    hp,
  };
}

export interface PlaceRules {
  /** Normal of the face that was hit (block face -> adjacent cell). */
  nx: number;
  ny: number;
  nz: number;
}

export interface PlaceDecision {
  ok: boolean;
  reason: string;
  /** Target cell (hit cell + normal). */
  x: number;
  y: number;
  z: number;
}

export function planPlace(
  blockTable: BlockTable,
  hit: { x: number; y: number; z: number; nx: number; ny: number; nz: number },
  blockId: number,
  read?: SupportLookup,
): PlaceDecision {
  const x = hit.x + hit.nx;
  const y = hit.y + hit.ny;
  const z = hit.z + hit.nz;

  if (blockId === 0) return { ok: false, reason: 'air is not placeable', x, y, z };
  if (blockId === 255) return { ok: false, reason: 'bgPart marker (255) is not placeable', x, y, z };
  const block = blockTable.get(blockId);
  if (block === undefined) return { ok: false, reason: `unknown block ${blockId}`, x, y, z };

  if (read) {
    const error = supportError(block,{x,y,z},0,read);
    return {ok:error===null, reason:error ?? 'ok', x,y,z};
  }
  // Legacy fixture/API without a world lookup.
  const onTop = hit.ny === 1;
  const flag = onTop ? block.putEnableTop : block.putEnableSide;
  if (flag === 0) {
    return {
      ok: false,
      reason: onTop ? 'BlockParam _PutEnableTop = 0' : 'BlockParam _PutEnableSide = 0',
      x,
      y,
      z,
    };
  }

  return { ok: true, reason: 'ok', x, y, z };
}

export function isTargetable(blockTable: BlockTable, blockId: number): boolean {
  if (blockId === 0 || blockId === 255) return false;
  const block = blockTable.get(blockId);
  return block !== undefined && block.solid;
}

/** Target cell may be air or a replaceable fluid. */
export function isPlaceableCell(blockTable: BlockTable, blockId: number): boolean {
  return blockId === 0 || blockTable.isFluid(blockId);
}

export function dropsForBlock(
  blockTable: BlockTable,
  blockId: number,
  hasItem: (itemId: number) => boolean,
  tool?: MiningTool,
): readonly BlockDrop[] {
  const block = blockTable.get(blockId);
  if (block?.mining && tool) return miningDrops(block, tool);
  return blockTable.dropsFor(blockId, hasItem);
}
