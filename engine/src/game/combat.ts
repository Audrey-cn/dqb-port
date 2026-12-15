/** Physical damage uses GOP Damage and GameConfig. Player strikes are in melee.ts. */
import { DAMAGE, RULE } from './battle-data.ts';
import type { MonsterDefinition, MonsterDrop } from './monsters';

export const FIST_DAMAGE = 1;
export const MONSTER_ATTACK_RANGE = 1.5;

export interface DamageResult {
  hp: number;
  dead: boolean;
  damage: number;
}

export function weaponDamage(item: { weapon: { attack: number } | null } | undefined): number {
  if (item === undefined || item.weapon === null) return FIST_DAMAGE;
  return item.weapon.attack > 0 ? item.weapon.attack : FIST_DAMAGE;
}

export const PLAYER_IFRAMES = RULE[83]/100;
export const MONSTER_IFRAMES = RULE[87]/100;
export const CHARGE_SECONDS = RULE[118]/100;

/** Defence reduction for an already computed physical damage amount. */
export function damageAfterDefence(damage:number,defence:number):number {
  return damage<=0 ? 0 : Math.max(1,damage-(defence>>2));
}

function roll(maxExclusive:number,random:()=>number):number {
  return Math.min(maxExclusive-1,Math.floor(random()*maxExclusive));
}

export type PhysicalDamage = 1|2|3|4|6|7|8|14|15|16|30|34|35|36|37|38|39|43|44|45|46|186|187|188|287|288|290;
export type FixedDamage = 5|47|221|224|226|373;
/** DamageRuleBase.NormalDamage 0x3DD330. Attack includes the chapter
 * strength and the equipped weapon. Critical checks only apply to player
 * actions whose second Damage parameter is nonzero. */
export function normalDamage(attack:number,defence:number,id:PhysicalDamage=30,random:()=>number=Math.random):number {
  return physicalRoll(attack,defence,id,random).damage;
}

export function physicalRoll(attack:number,defence:number,id:PhysicalDamage,random:()=>number=Math.random) {
  if (attack<=0) return {damage:0,critical:false};
  const [percent,rate] = DAMAGE[id];
  const critical=!!rate && roll(255,random)<rate;
  const jitter=(n:number)=>roll(2*n+1,random)-n;
  let base:number;
  if (critical) {
    base=attack+jitter(Math.floor(attack/20)+1);
  } else if ((defence>>1)>=attack) {
    base=Number(roll(100,random)>=RULE[187]);
  } else if (Math.fround(Math.fround(4/7)*defence)>=attack) {
    base=Math.max(1,roll((attack>>4)+2,random));
  } else {
    const points=(attack>>1)-(defence>>2);
    base=Math.max(1,points+jitter((points>>4)+1));
  }
  return {damage:Math.max(0,Math.trunc(base*percent/100)),critical};
}

/** DamageRuleBase.FixedDamage (0x3DCB70) draws an inclusive integer. */
export function fixedDamage(id:FixedDamage,random:()=>number=Math.random):number {
  const [min,max]=DAMAGE[id];
  return min+roll(max-min+1,random);
}

export function applyDamage(hp: number, damage: number): DamageResult {
  const applied = Math.max(0, damage);
  const next = Math.max(0, hp - applied);
  return { hp: next, dead: next === 0, damage: Math.min(applied, Math.max(0, hp)) };
}

export interface RolledDrop {
  item: number;
  count: number;
}

/**
 * Resolves drops. Rate 255 is the value used for every guaranteed drop in the
 * synced monsters; other rates are treated as a 0..255 probability. Counts are
 * an integer in [min,max].
 */
export function rollDrops(
  drops: readonly MonsterDrop[],
  random: () => number = Math.random,
): RolledDrop[] {
  const out: RolledDrop[] = [];
  for (const drop of drops) {
    if (drop.rate < 255 && random() * 255 >= drop.rate) continue;
    const min = Math.max(1, Math.round(drop.min));
    const max = Math.max(min, Math.round(drop.max));
    const count = min + Math.floor(random() * (max - min + 1));
    out.push({ item: drop.item, count });
  }
  return out;
}

export type DayPhase = 'day' | 'evening' | 'night';

/** Monster active flags `_IsDaytimeOnly` / `_IsNightOnly` applied to the clock. */
export function monsterActive(monster: Pick<MonsterDefinition, 'isDaytimeOnly' | 'isNightOnly'>, phase: DayPhase): boolean {
  if (monster.isDaytimeOnly) return phase === 'day' || phase === 'evening';
  if (monster.isNightOnly) return phase === 'night';
  return true;
}

export interface ChaseStep {
  dx: number;
  dz: number;
  /** True when inside attack range (caller applies the cooldown). */
  inRange: boolean;
}

/** Horizontal chase toward the player at `runSpeed` units/s. */
export function chaseStep(
  monster: { x: number; z: number; runSpeed: number },
  player: { x: number; z: number },
  dt: number,
  attackRange: number = MONSTER_ATTACK_RANGE,
): ChaseStep {
  const dx = player.x - monster.x;
  const dz = player.z - monster.z;
  const distance = Math.hypot(dx, dz);
  if (distance <= attackRange) return { dx: 0, dz: 0, inRange: true };
  if (distance === 0) return { dx: 0, dz: 0, inRange: false };
  const step = monster.runSpeed * dt;
  const scale = Math.min(1, step / distance);
  return { dx: dx * scale, dz: dz * scale, inRange: false };
}

/** Maps the clock fraction to the config's 360/60/180 s day/evening/night split. */
export function dayPhase(
  fraction: number,
  daySeconds: number,
  eveningSeconds: number,
  nightSeconds: number,
): DayPhase {
  const total = daySeconds + eveningSeconds + nightSeconds;
  if (total <= 0) return 'day';
  const t = ((fraction % 1) + 1) % 1 * total;
  if (t < daySeconds) return 'day';
  if (t < daySeconds + eveningSeconds) return 'evening';
  return 'night';
}
