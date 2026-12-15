import type { BreakStep } from './edit-rules';
import type { MiningTarget, MiningTool } from './mining';
import { BY_PARAM, DAMAGE_FLAGS, DENIED_SE, PUT_OVERRIDES, REACTIONS, SE_NAMES } from './impact-audio-data';

// DamageRuleBase.PlayHitReactionByPosition (0x3DEC60) skips SE 0.
function cue(id: number): string | null {
  return SE_NAMES[id] ?? null;
}

function reaction(target: MiningTarget) {
  return REACTIONS[BY_PARAM[target.mining?.param ?? 0]] ?? REACTIONS[0];
}

/** DamageRuleBase.BlockDamage (0x3D8880) and BreakBlock (0x3D93C0).
 * A finishing blow emits just the break reaction. Weak hits depend on the
 * attack attribute, independently of how many HP were taken off. */
export function impactCue(
  target: MiningTarget,
  tool: MiningTool,
  step: Pick<BreakStep, 'ok' | 'broken'>,
): string | null {
  const flags = DAMAGE_FLAGS[tool.damageId];
  if (!step.ok) {
    // HitReaction 14 (protected) and 41 (insufficient level) share SE 41.
    const level = target.mining?.level ?? 255;
    const index = level !== 255 && tool.level < level ? 1 : 0;
    return flags & 4 ? cue(DENIED_SE[index]) : null;
  }
  if (!(flags & (step.broken ? 2 : 1))) return null;
  const weak = !!target.mining?.weakAttribute && target.mining.weakAttribute === tool.attribute;
  return cue(reaction(target)[(step.broken ? 2 : 0) + Number(weak)]);
}

/** Both support-loss branches of BreakBlock use the child's ordinary _Break. */
export function dependentBreakCue(target: MiningTarget, tool?: MiningTool): string | null {
  return DAMAGE_FLAGS[tool?.damageId ?? 11] & 2 ? cue(reaction(target)[2]) : null;
}

interface PlacementContext {
  previousBlock?: number;
  resultBlock?: number;
  y?: number;
  /** Success reported by the gimmick or diorama callback, not ordinary placement. */
  correct?: boolean;
}

/** PutItemEffect.putActionCore (0x675320). Sound selection alone does not
 * authorize placement in liquids or convert the block in the world. */
export function placementCue(
  target: (MiningTarget & { id?: number }) | undefined,
  { previousBlock, resultBlock, y, correct }: PlacementContext = {},
): string | null {
  if (!target) return null;
  if ((resultBlock ?? target.id) === 251 &&
      (previousBlock === 16 || previousBlock === 24 || previousBlock === 61 || previousBlock === 80)) {
    return null;
  }
  const [solved, poison, lava] = PUT_OVERRIDES;
  if (y !== undefined && y < 3) {
    if (previousBlock === 16 && target.id === 2) return cue(poison);
    if (previousBlock === 24 && (target.id === 19 || target.id === 20)) return cue(lava);
  }
  return cue(correct ? solved : reaction(target)[4]);
}

// ActionEntity.AlertLog(World.AddResult) vs. PutItemEffect's planting restrictions.
export const placementErrorCue = SE_NAMES[35];
export const itemUseErrorCue = SE_NAMES[112];

/** UIGetItem.InitFly (0x73D9B0) and Fly (0x73D060), ordinary inventory pickup.
 * At 60 Hz, v starts at 0.3 and rises by 5*dt before w += v*dt. The first
 * w > 1 frame is 35. No craft or auto-equip delay applies to a normal drop. */
export const pickupSounds = {
  start: SE_NAMES[130],
  finish: SE_NAMES[30],
  delayMs: 35 * 1000 / 60,
} as const;
