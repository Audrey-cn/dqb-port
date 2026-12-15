import type { RealDiorama } from '../assets/world-format';
import type { BlockDrop } from '../world/blocks';
import type { ItemWeaponData } from './items';
import { legacySupport, type SupportRules } from './harvest.ts';

type ConditionalDrop = readonly [condition: number, item: number, count: number];

/** BlockParam metadata shared by blocks and BGParts. */
export interface MiningProfile {
  param: number;
  level: number;
  weakAttribute: number;
  support?: SupportRules;
  overwrite?: boolean;
  /** BGParts key of a surviving stump. Missing on W20 and W21 packs. */
  replacementPart?: number;
  levelDrop?: ConditionalDrop;
  hitDrop?: ConditionalDrop;
  crop?: { key: number; stage: number; multipliers: readonly number[] };
}

export function readMining(raw: unknown): MiningProfile | undefined {
  if (raw == null) return undefined; // fixture / W19 data
  const value = raw as MiningProfile;
  const valid = (n: number) => Number.isInteger(n) && n >= 0;
  const triple = (v: unknown) => Array.isArray(v) && v.length === 3 && v.every(valid);
  const s = value.support;
  if (![value.level, value.param, value.weakAttribute].every(valid) ||
      (s !== undefined && (!valid(s?.dependency) || s.dependency>6 || typeof s.top!=='boolean' ||
        typeof s.side!=='boolean' || (s.desk!==undefined && typeof s.desk!=='boolean'))) ||
      (value.overwrite !== undefined && typeof value.overwrite!=='boolean') ||
      (value.replacementPart !== undefined && (!valid(value.replacementPart) || !value.replacementPart)) ||
      (value.hitDrop !== undefined && !triple(value.hitDrop)) ||
      (value.levelDrop !== undefined && !triple(value.levelDrop)) ||
      (value.crop !== undefined && (!triple(value.crop?.multipliers) ||
        !valid(value.crop.key) || !valid(value.crop.stage)))) {
    throw new Error('Invalid BlockParam mining profile');
  }
  return s ? value : {...legacySupport(value.param), ...value};
}

export interface MiningTool {
  level: number;
  power: number;
  attribute: number;
  damageId: number;
}

export function miningTool(
  rules: { fistLevel?: number; fistDamage: number },
  weapon?: ItemWeaponData | null,
): MiningTool {
  if (!weapon || weapon.level <= 0 || weapon.attackToBlock <= 0) {
    return { level: rules.fistLevel ?? 20, power: rules.fistDamage, attribute: 0, damageId: 11 };
  }
  // DamageToBlockInternal 0x3DB060 selects ItemWeapon 0x23 for Damage type 18.
  return { level: weapon.level, power: weapon.attackToBlock, attribute: weapon.attribute ?? 0,
    damageId: weapon.id === 35 ? 387 : 11 };
}

export function isProtectedCell(
  region: (RealDiorama['indestructible'] & {regions?:readonly RealDiorama['indestructible'][]}) | undefined, { x, y, z }: { x: number; y: number; z: number },
): boolean {
  if (!region) return false;
  if(region.regions)return region.regions.some(box=>isProtectedCell(box,{x,y,z}));
  const { min, max } = region;
  return x >= min[0] && x < max[0] && y >= min[1] && y < max[1] && z >= min[2] && z < max[2];
}

export interface MiningTarget {
  /** Only BGParts have a key. Voxels use id, which has a different domain. */
  key?: number;
  hp?: number;
  mining?: MiningProfile;
  drops?: readonly BlockDrop[];
}

/** DropItemManager.GetBreakBlockDropItemData 0x405960. The selected branch
 * replaces the whole output even when the damage-specific item is zero. */
export function miningDrops(target: MiningTarget, tool: MiningTool, growthStage?: number): readonly BlockDrop[] {
  const base = target.drops ?? [];
  if (!target.mining) return base;
  const { crop, hitDrop, levelDrop } = target.mining;
  if (crop) {
    const stage = Math.min(2, Math.max(0, Math.trunc(growthStage ?? crop.stage)));
    if (stage === 0 && crop.key === 4) return [{ item: 510, count: 1 }];
    const multiplier = crop.multipliers[stage];
    if (!multiplier) return [];
    return base.map(({ item, count }) => ({ item, count: count * multiplier }));
  }
  const branch = hitDrop && hitDrop[0] === tool.damageId ? hitDrop :
    levelDrop && tool.level >= levelDrop[0] && levelDrop[1] > 0 ? levelDrop : null;
  if (!branch) return base;
  const [, item, count] = branch;
  return item && count ? [{ item, count }] : [];
}

// BombGimmick.Initialize → GimmickAction 6 → ActionEffect 68 → Damage 12.
// Travel's ore-group action consumes one item. It is a Web abstraction of
// a successful harvest, without simulating a timed area effect.
export const MAGIC_BALL = 1397;
export const MAGIC_BALL_HIT: MiningTool = { damageId:12, attribute:0, level:240, power:255 };

/** Travel compresses many hits into one action. Keep the same eligibility,
 * replacement drops and ore group size as physical harvesting. */
export function surveyHarvest(
  grant: {item:number; count:number; source:string}, target: MiningTarget,
  tool: MiningTool,
): {item:number; count:number} | null {
  const profile = target.mining;
  if (!profile || profile.level === 255 || tool.level < profile.level) return null;
  const index = Number(grant.source.split('/')[3]);
  const base = target.drops?.[index];
  const reward = miningDrops(target, tool)[index];
  if (!base || !reward || base.item !== grant.item) return null;
  return { item:reward.item, count:reward.count * Math.max(1, Math.trunc(grant.count / base.count)) };
}
