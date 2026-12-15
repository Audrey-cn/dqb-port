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

export type ShotState = 'flying' | 'exploded' | 'expired';

/**
 * Runtime state machine shared by the play loop and tests. `blocked` is the
 * engine's solid-cell predicate at an integer cell; a shot explodes on the
 * first blocked cell or when its lifetime expires. Collision sampling between
 * frames is A− (no swept-sphere native check was exported).
 */
export class CannonShot {
  ball: CannonBall;
  age = 0;
  exploded = false;
  point: Vec3;
  constructor(ball: CannonBall, readonly maxAge = 8) {
    this.ball = ball;
    this.point = { x: ball.x, y: ball.y, z: ball.z };
  }
  tick(dt: number, blocked: (x: number, y: number, z: number) => boolean): ShotState {
    if (this.exploded) return 'exploded';
    const prev = this.ball;
    const next = stepCannonBall(prev, dt);
    // Sweep the segment at ≤0.2 m steps so a fast ball cannot tunnel through a
    // one-cell floor between two frame samples (native uses a physics probe).
    const distance = Math.hypot(next.x - prev.x, next.y - prev.y, next.z - prev.z);
    const steps = Math.max(1, Math.ceil(distance / 0.2));
    for (let i = 1; i <= steps; i++) {
      const t = i / steps;
      const x = prev.x + (next.x - prev.x) * t;
      const y = prev.y + (next.y - prev.y) * t;
      const z = prev.z + (next.z - prev.z) * t;
      if (blocked(Math.floor(x), Math.floor(y), Math.floor(z))) {
        this.point = { x, y, z };
        this.ball = { ...next, x, y, z };
        this.exploded = true;
        return 'exploded';
      }
    }
    this.ball = next;
    this.point = { x: next.x, y: next.y, z: next.z };
    this.age += dt;
    if (this.age >= this.maxAge) {
      this.exploded = true;
      return 'expired';
    }
    return 'flying';
  }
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
