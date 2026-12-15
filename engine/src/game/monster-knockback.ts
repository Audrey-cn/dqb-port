import type { BlockTable } from '../world/blocks';
import { chunkCoord, type ChunkStore } from '../world/chunk-store';
import { overlapsBodyXZ, surfaceAt } from '../world/part-collision';
import { DAMAGE } from './battle-data';
import { BODIES } from './melee-data';
import type { MonsterEntity } from './cast';
import type { MonsterMotion, Point } from './monster-motion';

// CharacterBase.OnReceiveDamage tests m_superArmorFlags before cancelling
// movement. Monster.InitializeParameterFromExcel copies _IsSuperArmor here.
// This is the permanent bit only; temporary states need the action timeline.
const armored = new Set([
  4,36,37,38,39,63,64,65,69,70,71,72,73,74,75,77,78,80,81,88,
  89,90,91,93,95,100,101,102,103,104,105,110,111,113,114,115,117,120,121,122,
  125,138,141,142,143,163,172,174,175,181,182,185,187,190,192,193,195,199,202,205,
  206,208,214,217,238,239,240,243,274,275,283,292,294,299,306,310,312,315,325,326,
  339,349,351,353,355,356,374,375,376,384,385,388,394,407,413,419,422,424,426,428,
  445,457,458,469,484,485,491,492,493,495,496,503,516,517,523,526,534,535,540,552,
  558,561,580,588,591,605,609,611,618,624,627,628,631,639,640,641,642,647,657,658,
  662,664,665,669,673,695,696,697,698,699,701,702,703,705,706,707,755,756,757,763,
  765,766,769,781,785,786,789,790,795,797,798,799,802,806,807,811,815,819,820,821,
  823,827,831,832,835,837,844,845,857,861,864,890,896,
]);
export const monsterStagger = (id: number): number => armored.has(id) ? 0 : 35 / 100; // GameConfig 86

/** GetFloatHeight includes model scale. Boss flight remains a scripted
 * position override shared with the melee target pillar. */
export function monsterLift(id: number, flying = false): number {
  const body = BODIES[id];
  return flying ? 2 : body ? body[0] * body[1] : 0;
}

/** DamageRuleBase.Knockback (0x3DD1D0). Only two non-armored monster
 * rows have nonzero _RegisterKnockback. A zero impulse keeps prior velocity. */
export function knockbackSpeed(monster: number, action: number): number {
  if (armored.has(monster)) return 0;
  const resist = monster === 452 ? 50 : monster === 494 ? 255 : 0;
  const power = DAMAGE[String(action) as keyof typeof DAMAGE]?.[2] ?? 0;
  return Math.max(0, power - resist) / 10;
}

type Velocity = { x: number; z: number; speed: number };
const EPS = .001;
export class MonsterKnockback {
  private readonly velocities = new WeakMap<MonsterEntity, Velocity>();

  constructor(private readonly motion: MonsterMotion, private readonly store: ChunkStore, private readonly blocks: BlockTable) {}

  begin(m: MonsterEntity, action: number, from?: Point): void {
    if (!from) return;
    const speed = knockbackSpeed(m.monsterId, action);
    if (!speed) return;
    const dx = m.x - from.x, dz = m.z - from.z;
    const length = Math.hypot(dx, dz);
    // The native coincident fallback is Unity +Z; the field mirrors Z.
    this.velocities.set(m, { x: length ? dx / length : 0, z: length ? dz / length : -1, speed });
  }

  /** Return true while an impulse, not pathfinding, controls the body. */
  advance(m: MonsterEntity, dt: number): boolean {
    const v = this.velocities.get(m);
    if (!v || !(dt > 0)) return false;
    // MoveResolver.UpdateVelocity (0x610E00) applies 20/s before translation.
    const loss = dt * 20;
    if (v.speed ** 2 - loss ** 2 <= .010000001) {
      this.velocities.delete(m);
      return false;
    }
    v.speed -= loss;
    const distance = dt * v.speed;
    const steps = Math.ceil(distance / .06);
    const stride = distance / steps;
    for (let i = 0; i < steps; i++) {
      const x = m.x + v.x * stride, z = m.z + v.z * stride;
      const y = this.motion.floor(m,x,m.y,z,.5);
      // The chase solver can step up one full block. A horizontal impulse
      // may climb a tread, but cannot turn a solid wall into a jump.
      if (y === undefined || y - m.y > .5 + EPS || !this.safe(m,x,y,z)) {
        this.velocities.delete(m);
        break;
      }
      m.x = x;
      m.z = z;
      m.y = y;
    }
    return true;
  }

  private safe(m: MonsterEntity, x: number, floor: number, z: number): boolean {
    const store = this.store, size = store.size;
    const cx = Math.floor(x), cz = Math.floor(z);
    // The AI floor probe has side samples. Ensure the centre itself still
    // has support, including streamed boundaries and partial stair treads.
    let supported = false;
    for (let j = Math.floor(floor - EPS); j >= Math.floor(floor - .5 - EPS); j--) {
      if (store.collisionIntervalsAt(cx,j,cz,this.blocks,x,z).some(f=>f.maxY >= floor-.5-EPS && f.maxY <= floor+EPS)) {
        supported = true;
        break;
      }
    }
    if (!supported) return false;

    const r = m.definition.radius * m.scene.scale.x;
    const feet = floor + monsterLift(m.monsterId, m.flying);
    const head = feet + m.definition.height * m.scene.scale.y;
    for (let u = Math.floor(x-r); u < x+r; u++) for (let w = Math.floor(z-r); w < z+r; w++) {
      const dx = Math.max(u-x,0,x-u-1), dz = Math.max(w-z,0,z-w-1);
      if (dx*dx + dz*dz >= r*r) continue;
      for (let j = Math.floor(feet+EPS); j < head-EPS; j++) {
        if (!store.getChunk(chunkCoord(u,size),chunkCoord(j,size),chunkCoord(w,size))) return false;
        const faces = store.collisionFacesAt(u,j,w,this.blocks);
        if (!faces) continue;
        if (faces === true) {
          // Allow the contiguous high edge of a ramp under the toes.
          if (j+1 - feet <= .5 + EPS && store.slopeAt(cx,j,cz) !== undefined) continue;
          return false;
        }
        if (faces.some(f => f.minY < head-EPS && surfaceAt(f,x,z) > feet+EPS && overlapsBodyXZ(f,x,z,r))) return false;
      }
    }
    return true;
  }
}
