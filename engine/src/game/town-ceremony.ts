import type { SceneLine } from './scene.ts';
import type { SceneFadeColor } from './scene-fade.ts';
import type { CameraPose, Vec3Like } from '../render/cutscene-camera.ts';

const CAMERA_SECONDS = 7;
type FlagAnchor = Vec3Like & { dir: number };

/** TownGenerationEventCamera.GetTargetPos 0x3997C0. The camera uses the
 * integer BGPart anchor, whereas both VFX use the centre of the footprint.
 * PartsUnit.get_unityDirectionType (0x6377B0) exchanges directions 0 and 2. */
export function townCameraEye(anchor: FlagAnchor): Vec3Like {
  const unityDir = (2 - anchor.dir) & 3;
  // Rotate (-20,20,20) around Y in exact quarter turns.
  const dx = unityDir === 1 || unityDir === 2 ? 20 : -20;
  const dz = unityDir < 2 ? 20 : -20;
  return { x: anchor.x + dx, y: anchor.y + 20, z: anchor.z + dz };
}

/** PostUpdate (0x3999D0) blends target -> start by cos², keeping the
 * original look-at position and restoring the previous eye on collision.
 * Keep lastEye in fixed-step state. Render-ahead sampling never mutates it. */
export function sampleTownCamera(
  startEye: Vec3Like, lookAt: Vec3Like, anchor: FlagAnchor, seconds: number, startFov = 45,
  collision?: { lastEye: Vec3Like; blocked(eye: Vec3Like, targetEye: Vec3Like, radius: number): boolean },
): CameraPose & { fov: number } {
  const end = townCameraEye(anchor);
  const t = seconds > 0 ? Math.min(1, seconds / CAMERA_SECONDS) : 0;
  const progress = Math.sin(t * Math.PI / 2) ** 2;
  const eye = {
    x: startEye.x + (end.x - startEye.x) * progress,
    y: startEye.y + (end.y - startEye.y) * progress,
    z: startEye.z + (end.z - startEye.z) * progress,
  };
  const { x, y, z } = collision?.blocked(eye, end, 0.1) ? collision.lastEye : eye;
  const dx = lookAt.x - x, dy = lookAt.y - y, dz = lookAt.z - z;
  const horizontal = Math.hypot(dx, dz);
  return {
    x, y, z, yaw: horizontal > 0 ? Math.atan2(-dx, -dz) : 0,
    pitch: Math.atan2(dy, horizontal), fov: startFov + (45 - startFov) * progress,
  };
}

/** Stage 1 TownGenerationEvent (0x465240). The host has already accepted
 * the flag action. Only onFounded commits the town and changes the music.
 * onDone unlocks normal controls and the first resident's arrival. */
export interface TownCeremonyHooks {
  onCamera?(seconds: number): void;
  onEffect?(id: 52 | 53): void;
  onSe?(id: 141, cue: 'se_base2'): void;
  onFade?(out: boolean, ms: number, color: SceneFadeColor): void;
  onFounded?(): void;
  onLine?(line: SceneLine, index: number, total: number): void;
  onCameraEnd?(): void;
  onDone?(skipped: boolean): void;
}

export type TownCeremonyCheckpoint = 'pending' | 'founded' | 'done';
export type TownCeremonyPhase = 'idle' | 'light' | 'pillar' | 'white-out' | 'reveal'
  | 'dialogue' | 'black-out' | 'black-in' | 'done';

// ShowMessage (0x464F90) uses EventScene1Asset, not the NPC's subsequent
// conversation. Voice tags are resolved by sceneSoundForLine(id, false, 1).
const messages = [
  {
    id: 5000,
    zh: '温暖的光辉充满了四周。',
    en: 'A warm and soothing light spreads all around.',
    ja: 'あたたかい光《ひかり》が　あふれだした。',
  },
  {
    id: 5001,
    zh: '人类想必将受到光辉引导而聚集过来。\n看，马上就……',
    en: "People near and far will be attracted by the banner's beckoning light... Look, my child–here's one already...",
    ja: '光《ひかり》に導《みちび》かれ　人間《にんげん》たちが　あつまってくるはずです。\nほら　さっそく……。',
  },
];

export class TownCeremony {
  private readonly hooks: TownCeremonyHooks;
  private readonly chinese: boolean;
  private state: TownCeremonyPhase = 'idle';
  private remaining = 0;
  private committed = false;
  private cameraActive = false;
  private finishing = false;
  private line: SceneLine | null = null;
  private lineIndex = -1;

  constructor(hooks: TownCeremonyHooks = {}, chinese = true) {
    this.hooks = hooks;
    this.chinese = chinese;
  }

  get phase(): TownCeremonyPhase { return this.state; }
  get done(): boolean { return this.state === 'done'; }
  get running(): boolean { return this.state !== 'idle' && !this.done; }
  get founded(): boolean { return this.committed; }
  get currentLine(): SceneLine | null { return this.line; }
  get checkpoint(): TownCeremonyCheckpoint { return this.done ? 'done' : this.committed ? 'founded' : 'pending'; }

  /** One instance per ceremony. A saved founding is irreversible, even if
   * the game was closed while the dialogue or the final fade was visible. */
  start(checkpoint: TownCeremonyCheckpoint = 'pending'): boolean {
    if (this.state !== 'idle') return false;
    this.committed = checkpoint !== 'pending';
    if (checkpoint === 'done') {
      this.state = 'done';
    } else if (checkpoint === 'founded') {
      this.showLine(0);
    } else {
      this.wait('light', 0.3);
      this.cameraActive = true;
      this.hooks.onCamera?.(CAMERA_SECONDS);
      if (this.running) this.hooks.onEffect?.(52);
      if (this.running) this.hooks.onSe?.(141, 'se_base2');
    }
    return true;
  }

  tick(dtSeconds: number): void {
    if (!Number.isFinite(dtSeconds) || this.finishing) return;
    // Carry over fractional time across timed phases, but never across a key.
    while (dtSeconds > 0 && this.remaining > 0) {
      const step = Math.min(this.remaining, dtSeconds);
      this.remaining -= step;
      dtSeconds -= step;
      if (this.remaining > 1e-9) return;
      this.remaining = 0;
      this.next();
    }
  }

  advance(): boolean {
    if (this.state !== 'dialogue' || this.finishing) return false;
    if (this.lineIndex + 1 < messages.length) {
      this.showLine(this.lineIndex + 1);
    } else {
      this.line = null;
      this.wait('black-out', 1);
      this.hooks.onFade?.(true, 1000, 'black');
    }
    return true;
  }

  skip(): boolean {
    if (!this.running || this.finishing) return false;
    this.finishing = true;
    this.remaining = 0;
    this.line = null;
    this.found();
    this.endCamera();
    this.hooks.onFade?.(false, 0, 'black');
    this.finish(true);
    return true;
  }

  private next(): void {
    switch (this.state) {
      case 'light':
        this.wait('pillar', 4);
        this.hooks.onEffect?.(53);
        break;
      case 'pillar':
        this.wait('white-out', 1);
        this.hooks.onFade?.(true, 1000, 'white');
        break;
      case 'white-out':
        this.found();
        if (!this.running) return;
        // The native 3 s wait includes the 1 s white fade-in.
        this.wait('reveal', 3);
        this.hooks.onFade?.(false, 1000, 'white');
        break;
      case 'reveal':
        this.showLine(0);
        break;
      case 'black-out':
        this.endCamera();
        if (!this.running) return;
        this.wait('black-in', 1);
        this.hooks.onFade?.(false, 1000, 'black');
        break;
      case 'black-in':
        this.finish(false);
        break;
    }
  }

  private wait(phase: TownCeremonyPhase, seconds: number): void {
    this.state = phase;
    this.remaining = seconds;
  }

  private showLine(index: number): void {
    const { id, zh, en, ja } = messages[index];
    this.state = 'dialogue';
    this.lineIndex = index;
    this.line = {
      id, command: 2, commandName: 'TALK', advance: 'key', speaker: null,
      text: this.chinese ? zh : en, textEn: en, textJa: ja,
    };
    this.hooks.onLine?.(this.line, index, messages.length);
  }

  private found(): void {
    if (this.committed) return;
    this.committed = true;
    this.hooks.onFounded?.();
  }

  private endCamera(): void {
    if (!this.cameraActive) return;
    this.cameraActive = false;
    this.hooks.onCameraEnd?.();
  }

  private finish(skipped: boolean): void {
    this.state = 'done';
    this.hooks.onDone?.(skipped);
  }
}
