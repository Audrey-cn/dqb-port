import { Vector3 } from 'three/webgpu';
import type { EngineConfig } from '../core/config';
import type { InputManager, LookDelta } from '../core/input';
import type { ChunkStore } from '../world/chunk-store';
import type { BlockTable } from '../world/blocks';
import type { WorldBounds } from '../world/sources';
import { TerrainMotion } from './terrain-motion';
import { LadderMotion } from './ladder-motion';

export type PlayerMode = 'fly' | 'walk';

const HALF_PI = Math.PI / 2;
/** Look smoothing (engine convention): exponential time constant + spike clamp. */
const LOOK_SMOOTH_TAU = 0.014;
const LOOK_MAX_DELTA = 60;

/** MyPlayerStateBase.CalcMoveMagnitude 0x613130. Walk halves the normalized
 * stick before the response curve. Dash scales the resulting travel only. */
export function movementRate(length:number, curve:EngineConfig['moveInput']):number {
  if(!curve)return Math.min(1,length);
  const t=Math.max(0,Math.min(1,(length-curve.min)/(curve.max-curve.min)));
  switch(curve.curve){
    case 1:return t*t;
    case 2:return 1-(1-t)**2;
    case 3:return t<=.5 ? 2*t*t : 1-2*(1-t)**2;
    default:return t;
  }
}

/**
 * First-person player: fly mode (WASD + Q/E) and walk mode (gravity, jump,
 * round terrain contacts, directed stair slopes and ledge steps).
 *
 * All tuning numbers come from the config table. The camera interpolates
 * between the previous and current simulation positions; look input is applied
 * once per rendered frame (mouse/touch motion is not a simulation quantity).
 */
export class Player {
  readonly position = new Vector3();
  readonly previousPosition = new Vector3();
  readonly velocity = new Vector3();

  yaw = 0;
  pitch = 0;
  mode: PlayerMode = 'walk';
  grounded = false;
  groundSpeed = 0;
  get runThreshold():number {return this.config.playerSpeed*(this.config.moveInput?.run ?? .6);}

  private readonly config: EngineConfig;
  private readonly motion: TerrainMotion;
  private readonly ladder: LadderMotion;
  /** Tips #65 enables full-block walking in the original. A manual jump
   * preference leaves real stairs, partial steps and ladders available. */
  autoClimb = true;
  get ladderActive(): boolean { return this.ladder.direction!==undefined; }
  get ladderDirection(): number | undefined { return this.ladder.direction; }
  private bounds: WorldBounds | null = null;
  private readonly lookScratch: LookDelta = { x: 0, y: 0 };
  private readonly lookSmoothed: LookDelta = { x: 0, y: 0 };

  constructor(config: EngineConfig, store: ChunkStore, blocks: BlockTable, readonly allowFlight = false) {
    this.config = config;
    this.motion = new TerrainMotion(config, store, blocks);
    this.ladder = new LadderMotion(config, store, blocks);
  }

  /**
   * W10: clamp the player to exported level bounds. Flying past the edge
   * otherwise shows an empty void (the chunk manager has no provider there).
   */
  setBounds(bounds: WorldBounds | null): void {
    this.bounds = bounds;
    this.motion.bounds = bounds;
    this.clampToBounds();
  }

  /** Place the player at a world position (feet). */
  teleport(x: number, y: number, z: number): void {
    this.motion.reset();
    this.ladder.reset();
    this.position.set(x, y, z);
    this.previousPosition.copy(this.position);
    this.velocity.set(0, 0, 0);
    this.grounded = false;
    this.groundSpeed = 0;
    this.clampToBounds();
  }

  applyLook(input: InputManager, sensitivity: number, dtSeconds = 0): void {
    input.takeLook(this.lookScratch);

    // Pointer-lock deltas can arrive as single-frame spikes (especially in
    // embedded/automation browsers); clamp the raw delta and route it through
    // a short exponential filter. The residual keeps smoothing after the
    // input stops, so a fast sweep stays continuous instead of snapping. The
    // constants are an engine convention, not gameplay data (sensitivity is
    // still the config value).
    const dx = Math.max(-LOOK_MAX_DELTA, Math.min(LOOK_MAX_DELTA, this.lookScratch.x));
    const dy = Math.max(-LOOK_MAX_DELTA, Math.min(LOOK_MAX_DELTA, this.lookScratch.y));
    const blend = dtSeconds > 0
      ? 1 - Math.exp(-dtSeconds / LOOK_SMOOTH_TAU)
      : 0.5;
    this.lookSmoothed.x += (dx - this.lookSmoothed.x) * blend;
    this.lookSmoothed.y += (dy - this.lookSmoothed.y) * blend;
    if (Math.abs(this.lookSmoothed.x) < 1e-4) this.lookSmoothed.x = 0;
    if (Math.abs(this.lookSmoothed.y) < 1e-4) this.lookSmoothed.y = 0;
    if (this.lookSmoothed.x === 0 && this.lookSmoothed.y === 0) return;

    this.yaw -= this.lookSmoothed.x * sensitivity;
    this.pitch -= this.lookSmoothed.y * sensitivity;
    const limit = HALF_PI - 0.01;
    if (this.pitch > limit) this.pitch = limit;
    else if (this.pitch < -limit) this.pitch = -limit;
  }

  update(input: InputManager, dt: number, moveBlocked=false): void {
    if (input.consumeModeToggle() && this.allowFlight) {
      this.motion.reset();
      this.ladder.reset();
      this.mode = this.mode === 'walk' ? 'fly' : 'walk';
      this.velocity.set(0, 0, 0);
      this.grounded = false;
    }

    if (!this.allowFlight) this.mode = 'walk';
    this.previousPosition.copy(this.position);

    // Normalize combined device input so diagonal movement is not faster.
    const locked=moveBlocked&&this.mode==='walk'&&!this.ladderActive;
    let moveX = locked?0:input.moveX;
    let moveY = locked?0:input.moveY;
    const magnitude = Math.hypot(moveX, moveY);
    if (magnitude > 1) {
      moveX /= magnitude;
      moveY /= magnitude;
    }

    const sin = Math.sin(this.yaw);
    const cos = Math.cos(this.yaw);
    // At yaw 0 the camera looks towards -Z.
    const forwardX = -sin;
    const forwardZ = -cos;
    const rightX = cos;
    const rightZ = -sin;
    const wishX = rightX * moveX + forwardX * moveY;
    const wishZ = rightZ * moveX + forwardZ * moveY;

    const sprint = input.sprint ? this.config.sprintMultiplier : 1;

    if (this.mode === 'fly') {
      const speed = this.config.flySpeed * sprint;
      this.position.x += wishX * speed * dt;
      this.position.z += wishZ * speed * dt;
      this.position.y += input.vertical * speed * dt;
      this.clampToBounds();
      return;
    }

    const length=Math.min(1,magnitude);
    const strength=movementRate(length*(input.slowWalk ? .5 : 1),this.config.moveInput);
    const speed=this.config.playerSpeed*sprint*strength;
    const scale=length>0 ? speed/length : 0;
    this.velocity.x = wishX * scale;
    this.velocity.z = wishZ * scale;

    const jump=input.consumeJump()&&!locked;
    const grip=this.ladder.move(this.position,this.velocity,wishX,wishZ,moveY,jump,dt,this.bounds);
    if(grip!==undefined){
      this.motion.reset();
      this.grounded=grip;
      this.groundSpeed=0;
      this.clampToBounds();
      return;
    }
    if (jump && this.grounded && this.motion.canJump(this.position)) {
      this.velocity.y = this.config.jumpVelocity;
      this.grounded = false;
    }

    this.grounded = this.motion.move(this.position, this.velocity, this.grounded, dt, strength, input.sprint, this.autoClimb);
    this.clampToBounds();
    this.groundSpeed = dt > 0 ? Math.hypot(
      this.position.x - this.previousPosition.x, this.position.z - this.previousPosition.z,
    ) / dt : 0;
    // A climbing foot can be stationary in XZ while the body is rising.
    // Keep the stride and heading in phase until the foot clears the lip.
    if (this.grounded && this.position.y>this.previousPosition.y && this.motion.lifted) {
      this.groundSpeed = speed;
      this.velocity.x=wishX*scale;
      this.velocity.z=wishZ*scale;
    }
  }

  /** Interpolated eye position for the camera (feet + eye height). */
  cameraPosition(out: Vector3, alpha: number): Vector3 {
    out.copy(this.previousPosition);
    out.lerp(this.position, alpha);
    out.y += this.config.eyeHeight;
    return out;
  }

  shadowHeight(x:number,y:number,z:number):number {
    return this.motion.shadowHeight(x,y,z);
  }

  /**
   * Keeps feet + AABB inside the level. X/Z use half-width; Y uses body height.
   * Velocity along a clamped axis is zeroed so input does not keep pushing.
   */
  private clampToBounds(): void {
    const bounds = this.bounds;
    if (bounds === null) return;
    const half = this.config.playerWidth / 2;
    const height = this.config.playerHeight;
    const minX = bounds.minX + half;
    const maxX = bounds.maxX - half;
    const minZ = bounds.minZ + half;
    const maxZ = bounds.maxZ - half;
    const minY = bounds.minY;
    const maxY = bounds.maxY - height;
    const p = this.position;

    if (p.x < minX) {
      p.x = minX;
      this.velocity.x = 0;
    } else if (p.x > maxX) {
      p.x = maxX;
      this.velocity.x = 0;
    }
    if (p.z < minZ) {
      p.z = minZ;
      this.velocity.z = 0;
    } else if (p.z > maxZ) {
      p.z = maxZ;
      this.velocity.z = 0;
    }
    if (p.y < minY) {
      p.y = minY;
      this.velocity.y = 0;
      // Standalone DQBW maps can end in a layer of liquid (e.g. the
      // stage02 start swamp). Their lower bound doubles as the floor.
      // Without a landing here the walker can never jump back to shore.
      this.grounded = this.mode === 'walk';
    } else if (p.y > maxY) {
      p.y = maxY;
      this.velocity.y = 0;
    }
    // Interpolated camera reads previousPosition; clamp it with the same
    // limits so an edge clamp cannot show one frame outside the level (the
    // current position is left untouched to preserve interpolation).
    const prev = this.previousPosition;
    prev.x = Math.min(maxX, Math.max(minX, prev.x));
    prev.y = Math.min(maxY, Math.max(minY, prev.y));
    prev.z = Math.min(maxZ, Math.max(minZ, prev.z));
  }
}
