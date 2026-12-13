/** Chapter 3 cannon projectile adapter.
 *
 * The cannon item is 1369 (recipe 267). The original projectile prefab is not
 * exported; this is a deterministic ballistic adapter using the shared
 * DamageAsset id 5 explosion range (fixed 100..125). Radius/tick are A− and
 * must be rechecked against the native projectile/decompiled gimmick.
 */
import { fixedDamage } from './combat';

export interface Vec3 { x: number; y: number; z: number }
export interface CannonBall extends Vec3 { vx: number; vy: number; vz: number }
export interface ExplosionResult {
  broken: Vec3[];
  damage: number;
}

export const CANNON_GRAVITY = 9.8;
export const CANNON_BLAST_RADIUS = 2.5;

export function cannonBall(origin: Vec3, yaw: number, pitch: number, speed: number): CannonBall {
  return {
    ...origin,
    vx: -Math.sin(yaw) * Math.cos(pitch) * speed,
    vy: Math.sin(pitch) * speed,
    vz: -Math.cos(yaw) * Math.cos(pitch) * speed,
  };
}

export function stepCannonBall(ball: CannonBall, dt: number, gravity = CANNON_GRAVITY): CannonBall {
  return {
    x: ball.x + ball.vx * dt,
    y: ball.y + ball.vy * dt,
    z: ball.z + ball.vz * dt,
    vx: ball.vx,
    vy: ball.vy - gravity * dt,
    vz: ball.vz,
  };
}

/** Collects solid cells within the authored radius and returns one explosion
 * damage roll. `solid` is the engine block/part predicate at integer cells. */
export function cannonExplode(
  center: Vec3, radius: number, solid: (x: number, y: number, z: number) => boolean,
  random: () => number = Math.random,
): ExplosionResult {
  const broken: Vec3[] = [];
  const r = Math.max(0, radius);
  for (let x = Math.floor(center.x - r); x <= Math.floor(center.x + r); x++) {
    for (let y = Math.floor(center.y - r); y <= Math.floor(center.y + r); y++) {
      for (let z = Math.floor(center.z - r); z <= Math.floor(center.z + r); z++) {
        if ((x - center.x) ** 2 + (y - center.y) ** 2 + (z - center.z) ** 2 > r * r) continue;
        if (solid(x, y, z)) broken.push({ x, y, z });
      }
    }
  }
  return { broken, damage: fixedDamage(5, random) };
}
