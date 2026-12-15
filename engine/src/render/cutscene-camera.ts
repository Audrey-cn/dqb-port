/**
 * StageStartEvent shots (0x462BC0) and CutSceneCamera commands (0x4312E0).
 * The camera owns an eye and a target separate from the gameplay avatar.
 * The chapter camera uses local framing on standalone levels. CUT_START sets
 * use the exported diorama's local coordinate system for both geometry and
 * anchors, so the stage translation cancels.
 */

import type { CameraOp, CameraShot } from '../game/scene';

export interface CameraPose {
  x: number;
  y: number;
  z: number;
  yaw: number;
  pitch: number;
}

export interface Vec3Like {
  x: number;
  y: number;
  z: number;
}

export type ActorLookup = (actorId: number) => Vec3Like | null;

const DEG = Math.PI / 180;
const BLEND_SECONDS = 0.7;
/**
 * `BOSS3_COMBINE_INIT` (camera command 14) eye offset from the look-at point.
 * Decompiled from `CutCameraControlCommand$$ExecCutSceneCameraCommand`: the
 * look-at is GameConfig rows 523-525 (+0.5/+1.5/+0.5) and the eye adds
 * (27.66858, 8.300573, 27.66858).
 */
const BOSS3_EYE_OFFSET = { x: 27.66858, y: 8.300573, z: 27.66858 };

/** Unity `Quaternion.AngleAxis(angle, up) * Vector3(radius, 0, 0)`. */
function orbitOffset(angleDeg: number, radius: number): { x: number; y: number; z: number } {
  const a = angleDeg * DEG;
  return { x: radius * Math.cos(a), y: 0, z: -radius * Math.sin(a) };
}

function forward(yaw: number, pitch: number): Vec3Like {
  const cosPitch = Math.cos(pitch);
  return {
    x: -Math.sin(yaw) * cosPitch,
    y: Math.sin(pitch),
    z: -Math.cos(yaw) * cosPitch,
  };
}

function anglesTo(target: Vec3Like, from: Vec3Like): { yaw: number; pitch: number } {
  const dx = target.x - from.x;
  const dy = target.y - from.y;
  const dz = target.z - from.z;
  const length = Math.hypot(dx, dy, dz);
  if (length < 1e-6) return { yaw: 0, pitch: 0 };
  return {
    yaw: Math.atan2(-dx, -dz),
    pitch: Math.asin(Math.max(-1, Math.min(1, dy / length))),
  };
}

function wrapAngle(value: number): number {
  let angle = value;
  while (angle > Math.PI) angle -= Math.PI * 2;
  while (angle < -Math.PI) angle += Math.PI * 2;
  return angle;
}

function lerp(a: number, b: number, t: number): number {
  return a + (b - a) * t;
}

function smooth(t: number): number {
  if (!(t > 0)) return 0;
  if (t >= 1) return 1;
  return t * t * (3 - 2 * t);
}

/** CamParam.GetPosition 0x37F0E0, current easing mode. The one old-version
 * row in the exported camera blocks has duration zero (instant). */
export function cameraProgress(op: CameraOp, elapsed: number): number {
  const d = op.duration;
  if (!(d > 0) || elapsed + 1e-9 >= d) return 1;
  if (!(elapsed > 0)) return 0;
  const a = Math.max(0, op.arg1);
  const b = Math.max(0, op.arg2);
  if (a + b > d) return elapsed / d; // malformed external table
  const speed = 2 / (2 * d - a - b);
  if (elapsed < a) return speed * elapsed * elapsed / (2 * a);
  if (elapsed > d - b) return 1 - speed * (d - elapsed) ** 2 / (2 * b);
  return speed * (elapsed - 0.5 * a);
}

interface CameraFrame {
  eye: Vec3Like;
  at: Vec3Like;
}

export interface BossCameraAnchors {
  boss?: Vec3Like;
  combined?: Vec3Like;
  flag?: Vec3Like;
  player?: Vec3Like;
}

/** PostUpdate at 0x38B164 subtracts 180 degrees (float at RVA 0x2270C08)
 * before AngleAxis. Of the three Z operations only ZOOM negates Arg0
 * (ExecCutSceneCameraCommand case 5). PAN moves the target in blocks. */
function displace(frame: CameraFrame, op: CameraOp, amount: number, yaw: number): void {
  const axis = (op.command - 3) % 3;
  const x = axis === 0 ? amount : 0;
  const z = axis === 2 ? (op.command === 5 ? -amount : amount) : 0;
  function offset(p: Vec3Like): void {
    p.x += Math.cos(yaw) * x + Math.sin(yaw) * z;
    p.y += axis === 1 ? amount : 0;
    p.z += Math.cos(yaw) * z - Math.sin(yaw) * x;
  }
  if (op.command < 9) offset(frame.eye);
  if (op.command >= 6) offset(frame.at);
}

function facing(frame: CameraFrame): number {
  return Math.atan2(frame.at.x - frame.eye.x, frame.at.z - frame.eye.z) - Math.PI;
}

export class CinematicCamera {
  private pos: Vec3Like = { x: 0, y: 0, z: 0 };
  private anchor: Vec3Like = { x: 0, y: 0, z: 0 };
  private yaw = 0;
  private pitch = 0;
  private activeFlag = false;
  private mode: 'shots' | 'reveal' | 'ops' | 'rotate' | 'hold' = 'hold';
  private shots: readonly CameraShot[] = [];
  private shotIndex = 0;
  private shotElapsed = 0;
  private opFrame: CameraFrame | null = null;
  private timed: CameraOp[] = [];
  private opElapsed = 0;
  private held: CameraPose = { x: 0, y: 0, z: 0, yaw: 0, pitch: 0 };
  private entryFrom: CameraPose | null = null;
  private entryElapsed = 0;
  private rotateTarget: Vec3Like | null = null;
  private shakeLeft = 0;
  private shakeStrength = 0;
  private shakeElapsed = 0;

  get active(): boolean {
    return this.activeFlag;
  }

  /** True while a timed choreography still runs (waitCamera poll). */
  get busy(): boolean {
    if (!this.activeFlag) return false;
    if (this.mode === 'shots') return this.shotIndex < this.shots.length;
    if (this.mode === 'reveal') return true;
    if (this.mode === 'ops') return this.timed.some((op) => this.opElapsed + 1e-9 < op.duration);
    if (this.mode === 'rotate') return true;
    return false;
  }

  get pose(): CameraPose {
    return this.sample();
  }

  /** Render at the fixed-step accumulator's fractional time. Evaluate the
   * authored motion directly, never blend poses from opposite sides of a
   * cut or change the state observed by CUT_WAIT_SYNC_CAMERA. */
  sample(aheadSeconds = 0): CameraPose {
    const ahead = Number.isFinite(aheadSeconds) ? Math.max(0, aheadSeconds) : 0;
    const base = this.activeFlag
      ? this.currentPose(ahead)
      : { x: this.pos.x, y: this.pos.y, z: this.pos.z, yaw: this.yaw, pitch: this.pitch };
    if (this.shakeLeft <= ahead) return base;
    const strength = this.shakeStrength * Math.min(1, (this.shakeLeft - ahead) / 0.4);
    const s = Math.sin((this.shakeElapsed + ahead) * 47) * strength;
    const t = Math.cos((this.shakeElapsed + ahead) * 61) * strength;
    return {
      x: base.x + s * 0.12,
      y: base.y + t * 0.08,
      z: base.z + s * 0.06,
      yaw: base.yaw + t * 0.006,
      pitch: base.pitch + s * 0.006,
    };
  }

  /** Starts a transition from the current player pose (avoids a hard cut). */
  beginFrom(pose: CameraPose): void {
    this.opFrame = null;
    this.entryFrom = { ...pose };
    this.entryElapsed = 0;
    this.pos = { x: pose.x, y: pose.y, z: pose.z };
    this.yaw = pose.yaw;
    this.pitch = pose.pitch;
  }

  /** Holds the current view (screen shake without a choreography). */
  holdAt(pose: CameraPose): void {
    this.beginFrom(pose);
    this.activeFlag = true;
    this.mode = 'hold';
    this.held = { ...pose };
    this.entryElapsed = BLEND_SECONDS;
  }

  setAnchor(anchor: Vec3Like): void {
    this.anchor = { x: anchor.x, y: anchor.y, z: anchor.z };
  }

  /** StageStartEvent.Update state 6 compares a zero-based shot index to 2.
   * It plays rows 0, 1, 2 once. The scene VM supplies one covered cut at a time. */
  playShots(shots: readonly CameraShot[]): void {
    if (shots.length === 0) return;
    this.opFrame = null;
    this.activeFlag = true;
    this.mode = 'shots';
    this.shots = shots;
    this.shotIndex = 0;
    this.shotElapsed = 0;
    this.entryElapsed = shots[0].revealSeconds ? BLEND_SECONDS : 0;
  }

  /** StageStartEvent states 9..11. Preserve the local level's framing as
   * the destination when its absolute stage camera is unavailable. */
  playStageReveal(): void {
    this.held = this.currentView();
    this.opFrame = null;
    this.entryFrom = null;
    this.entryElapsed = 0;
    this.activeFlag = true;
    this.mode = 'reveal';
  }

  /**
   * Executes a CutSceneCameraAsset block. Actor positions are resolved at
   * execution time (null = the level does not place that DioramaActor).
   */
  playOps(ops: readonly CameraOp[], lookup: ActorLookup, anchors: BossCameraAnchors = {}): void {
    if (ops.length === 0) return;
    const start = this.currentView();
    this.entryFrom = start;
    this.activeFlag = true;
    this.mode = 'ops';
    const dir = forward(start.yaw, start.pitch);
    // A continuation such as block 257 only moves the eye. Preserve the
    // actual target set by 253, including any motion already applied to it.
    const frame = this.opFrame ? this.atTime(this.opFrame, this.opElapsed) : {
      eye: { x: start.x, y: start.y, z: start.z },
      at: { x: start.x + dir.x, y: start.y + dir.y, z: start.z + dir.z },
    };
    this.timed = [];
    for (const op of ops) {
      if (op.command === 1 || op.command === 2) {
        const actor = lookup(op.actor);
        if (!actor) continue;
        // Both SetLookEye and SetLookAt go through setPosition (0x38C040):
        // +0.5 on every block axis. Lookup already returns the cell centre.
        if (op.command === 1) frame.eye = { ...actor };
        else frame.at = { ...actor };
      } else if (op.command >= 3 && op.command <= 11) {
        if (op.duration > 0) this.timed.push(op);
        else displace(frame, op, op.arg0, facing(frame));
      } else if (op.command === 12) {
        this.addShake(op.duration, Math.abs(op.arg0) || 1);
      } else if (op.command >= 13 && op.command <= 16) {
        // No boss initialisers occur in the exported CUT_START blocks. Use
        // explicit runtime anchors where available, with a level fallback.
        const boss = anchors.boss ?? (op.actor > 0 ? lookup(op.actor) : null);
        const at = op.command === 13 ? boss ?? this.anchor
          : op.command === 14 ? anchors.combined ?? this.anchor
          : op.command === 15 ? anchors.flag ?? this.anchor
          : anchors.player ?? frame.eye;
        const offset = op.command === 14 ? BOSS3_EYE_OFFSET : orbitOffset(op.command === 15 ? 10 : 20, 5);
        frame.at = { ...at };
        frame.eye = {
          x: at.x + offset.x, z: at.z + offset.z,
          y: at.y + (op.command === 14 ? offset.y : op.command === 16 ? 0.6 : 1.6),
        };
      }
    }
    this.opFrame = frame;
    this.opElapsed = 0;
    // Authored camera cuts are instantaneous. Never show a fly-through from
    // another set or an unrelated gameplay location.
    this.entryElapsed = BLEND_SECONDS;
    this.update(0);
  }

  private currentView(): CameraPose {
    return this.activeFlag ? this.currentPose()
      : { x: this.pos.x, y: this.pos.y, z: this.pos.z, yaw: this.yaw, pitch: this.pitch };
  }

  /** CAMERA_AT_TO (29): rotate the eye to a target while keeping its position. */
  rotateAt(target: Vec3Like | null): void {
    if (target === null) return;
    const view = this.currentView();
    this.opFrame = null;
    this.entryFrom = view;
    this.pos = { x: view.x, y: view.y, z: view.z };
    const wanted = anglesTo(target, this.pos);
    this.yaw = wanted.yaw;
    this.pitch = wanted.pitch;
    this.activeFlag = true;
    this.mode = 'rotate';
    this.rotateTarget = { x: target.x, y: target.y, z: target.z };
    this.entryElapsed = 0;
  }

  /** CAMERA_AT_FROM (30) / EndRotateAt: the player camera takes over again. */
  rotateEnd(): void {
    if (this.mode === 'rotate' || (this.mode === 'hold' && this.rotateTarget !== null)) {
      this.activeFlag = false;
      this.mode = 'hold';
      this.rotateTarget = null;
    }
  }

  addShake(seconds: number, strength = 1): void {
    if (!(seconds > 0)) return;
    this.shakeLeft = Math.max(this.shakeLeft, seconds);
    this.shakeStrength = Math.max(this.shakeStrength, strength);
  }

  /** Advances timers. Returns true when a pose is available this frame. */
  update(dt: number): boolean {
    if (!this.activeFlag) return false;
    if (!Number.isFinite(dt) || dt < 0) return false;
    this.shakeElapsed += dt;
    if (this.shakeLeft > 0) this.shakeLeft -= dt;
    this.entryElapsed += dt;
    if (this.mode === 'reveal') {
      if (this.entryElapsed + 1e-9 >= 2) this.mode = 'hold';
      return true;
    }
    if (this.mode === 'shots') {
      this.shotElapsed += dt;
      while (this.shotIndex < this.shots.length) {
        const shot = this.shots[this.shotIndex];
        const duration = (shot.revealSeconds ?? 0) + Math.max(0.2, shot.seconds);
        if (this.shotElapsed + 1e-9 < duration) break;
        if (this.shotIndex + 1 === this.shots.length) {
          this.shotElapsed = duration;
          this.held = this.currentPose();
          this.mode = 'hold';
          break;
        }
        this.shotElapsed = Math.max(0, this.shotElapsed - duration);
        this.shotIndex++;
      }
      return true;
    }
    if (this.mode === 'ops' && this.opFrame !== null) {
      this.opElapsed += dt;
      if (!this.busy) {
        this.held = this.currentPose();
        this.mode = 'hold';
      }
      return true;
    }
    if (this.mode === 'rotate' && this.rotateTarget !== null) {
      if (this.entryElapsed >= BLEND_SECONDS) {
        this.mode = 'hold';
        this.held = { x: this.pos.x, y: this.pos.y, z: this.pos.z, yaw: this.yaw, pitch: this.pitch };
      }
      return true;
    }
    return true;
  }

  /** Clears all overrides (scene end). */
  reset(): void {
    this.activeFlag = false;
    this.mode = 'hold';
    this.shots = [];
    this.opFrame = null;
    this.timed = [];
    this.shotIndex = 0;
    this.entryFrom = null;
    this.rotateTarget = null;
    this.shakeLeft = 0;
    this.shakeStrength = 0;
  }

  // -- internals -----------------------------------------------------------

  private atTime(origin: CameraFrame, seconds: number): CameraFrame {
    // All axes in a block use the same initial frame and orientation.
    const frame = { eye: { ...origin.eye }, at: { ...origin.at } };
    const yaw = facing(frame);
    for (const op of this.timed) {
      displace(frame, op, op.arg0 * cameraProgress(op, seconds), yaw);
    }
    return frame;
  }

  private currentPose(ahead = 0): CameraPose {
    let raw: CameraPose;
    const elapsed = this.entryElapsed + ahead;
    if (this.mode === 'shots') {
      const shot = this.shots[this.shotIndex];
      // StageStartEvent.<Update>b__2_0 (0x467780) receives seconds.
      // A 40-unit sweep therefore covers 3.6 units in the three-second cut.
      const seconds = Math.max(0, this.shotElapsed + ahead - (shot.revealSeconds ?? 0));
      const t = (Math.min(seconds, Math.max(0.2, shot.seconds)) * 0.1) ** 2;
      // Native Euler is (-X, Y-180, 0) with +Z forward and positive X
      // looking down. Three cameras use -Z forward and positive pitch up.
      const pitch = wrapAngle(shot.angle.x * DEG);
      const yaw = wrapAngle(shot.angle.y * DEG);
      const dir = forward(yaw, pitch);
      const distance = Math.max(0.5, shot.distance);
      raw = {
        x: this.anchor.x - dir.x * distance + shot.move.x * t,
        y: this.anchor.y - dir.y * distance + shot.move.y * t,
        z: this.anchor.z - dir.z * distance + shot.move.z * t,
        yaw,
        pitch,
      };
    } else if (this.mode === 'reveal') {
      // <Update>b__2_1 (0x467790) = 1 - cos²(clamp(t/2) * pi/2).
      const remaining = elapsed >= 2 ? 0 : Math.cos(elapsed * Math.PI / 4) ** 2;
      raw = { ...this.held, y: this.held.y + 3 * remaining };
    } else if (this.mode === 'ops' && this.opFrame !== null) {
      const frame = this.atTime(this.opFrame, this.opElapsed + ahead);
      raw = { ...frame.eye, ...anglesTo(frame.at, frame.eye) };
    } else if (this.mode === 'rotate') {
      raw = { x: this.pos.x, y: this.pos.y, z: this.pos.z, yaw: this.yaw, pitch: this.pitch };
    } else {
      raw = this.held;
    }
    const from = this.entryFrom;
    if (from !== null && elapsed < BLEND_SECONDS) {
      const t = smooth(elapsed / BLEND_SECONDS);
      return {
        x: lerp(from.x, raw.x, t),
        y: lerp(from.y, raw.y, t),
        z: lerp(from.z, raw.z, t),
        yaw: from.yaw + wrapAngle(raw.yaw - from.yaw) * t,
        pitch: lerp(from.pitch, raw.pitch, t),
      };
    }
    return raw;
  }
}

/** Builds a CameraPose from the player's feet-space state (host helper). */
export function playerCameraPose(x: number, y: number, z: number, yaw: number, pitch: number): CameraPose {
  return { x, y, z, yaw, pitch };
}
