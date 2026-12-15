/**
 * Full standard Xbox/PC gamepad mapping (v1.5).
 *
 *   left stick  move            right stick look (deadzone + sensitivity)
 *   RT          dig / attack    (hold = continuous swings)
 *   LT          place / use
 *   A           jump / confirm  B  cancel / close
 *   X           talk / interact Y  switch held weapon/tool
 *   LB / RB     hotbar prev/next
 *   D-Pad       menu focus navigation (up/down/left/right)
 *   Start       system menu      View/Back  map and quests pages
 *
 * Rumble goes through `vibrationActuator` when the browser exposes it, with a
 * capability probe and a persisted mute toggle (settings → 便捷辅助).
 */
export type RumbleStrength = 'light' | 'medium' | 'strong';

const DEADZONE = 0.15;
const LOOK_PX_PER_SECOND = 900;
const ACTIVITY_THRESHOLD = 0.35;

/** Standard mapping button indices. */
export const PAD = {
  A: 0, B: 1, X: 2, Y: 3, LB: 4, RB: 5, LT: 6, RT: 7,
  VIEW: 8, START: 9, L3: 10, R3: 11,
  UP: 12, DOWN: 13, LEFT: 14, RIGHT: 15,
} as const;

const RUMBLE_SETTING_KEY = 'dqb.input.rumble';

function applyDeadzone(value: number): number {
  if (Math.abs(value) < DEADZONE) return 0;
  return (value - Math.sign(value) * DEADZONE) / (1 - DEADZONE);
}

export class GamepadInput {
  axisX = 0;
  axisY = 0;
  lookX = 0;
  lookY = 0;
  lookSensitivity = 1;
  sprint = false;

  jumpEdge = false;
  cancelEdge = false;
  interactEdge = false;
  weaponEdge = false;
  placeEdge = false;
  lbEdge = false;
  rbEdge = false;
  startEdge = false;
  viewEdge = false;
  dpadUpEdge = false;
  dpadDownEdge = false;
  dpadLeftEdge = false;
  dpadRightEdge = false;

  /** RT held — feeds the same `attacking` path as the mouse left button. */
  attackHeld = false;
  attackPressEdge = false;
  attackReleaseEdge = false;

  private prev: boolean[] = [];
  private prevStickActive = false;
  private activity = false;
  private pad: Gamepad | null = null;
  private muted = readMuted();

  update(dt: number): void {
    this.clearEdges();
    const pads = typeof navigator.getGamepads === 'function' ? navigator.getGamepads() : [];
    let pad: Gamepad | null = null;
    for (let i = 0; i < pads.length; i++) {
      const candidate = pads[i];
      if (candidate && candidate.connected) { pad = candidate; break; }
    }
    this.pad = pad;

    if (pad === null) {
      this.axisX = 0;
      this.axisY = 0;
      this.sprint = false;
      this.attackHeld = false;
      this.prev = [];
      this.prevStickActive = false;
      return;
    }

    const pressed = (index: number): boolean => (pad!.buttons[index]?.pressed ?? false) === true;
    // Radial deadzone for movement; the player normalises the result.
    this.axisX = applyDeadzone(pad.axes[0] ?? 0);
    // Gamepad Y axis is positive downwards.
    this.axisY = -applyDeadzone(pad.axes[1] ?? 0);
    this.lookX += applyDeadzone(pad.axes[2] ?? 0) * LOOK_PX_PER_SECOND * this.lookSensitivity * dt;
    this.lookY += applyDeadzone(pad.axes[3] ?? 0) * LOOK_PX_PER_SECOND * this.lookSensitivity * dt;

    const edge = (index: number): boolean => {
      const now = pressed(index);
      const before = this.prev[index] ?? false;
      return now && !before;
    };

    const stickActive = Math.abs(this.axisX) > ACTIVITY_THRESHOLD || Math.abs(this.axisY) > ACTIVITY_THRESHOLD ||
      Math.abs(applyDeadzone(pad.axes[2] ?? 0)) > ACTIVITY_THRESHOLD || Math.abs(applyDeadzone(pad.axes[3] ?? 0)) > ACTIVITY_THRESHOLD;
    if (stickActive && !this.prevStickActive) this.activity = true;
    this.prevStickActive = stickActive;

    for (let index = 0; index < pad.buttons.length && index < 16; index++) {
      if (edge(index)) this.activity = true;
    }

    this.jumpEdge = edge(PAD.A);
    this.cancelEdge = edge(PAD.B);
    this.interactEdge = edge(PAD.X);
    this.weaponEdge = edge(PAD.Y);
    this.placeEdge = edge(PAD.LT);
    this.lbEdge = edge(PAD.LB);
    this.rbEdge = edge(PAD.RB);
    this.startEdge = edge(PAD.START);
    this.viewEdge = edge(PAD.VIEW);
    this.dpadUpEdge = edge(PAD.UP);
    this.dpadDownEdge = edge(PAD.DOWN);
    this.dpadLeftEdge = edge(PAD.LEFT);
    this.dpadRightEdge = edge(PAD.RIGHT);

    this.attackPressEdge = edge(PAD.RT);
    this.attackReleaseEdge = !pressed(PAD.RT) && (this.prev[PAD.RT] ?? false);
    this.attackHeld = pressed(PAD.RT);
    this.sprint = pressed(PAD.L3) || pressed(PAD.R3);

    const next: boolean[] = [];
    for (let index = 0; index < 16; index++) next[index] = pressed(index);
    this.prev = next;
  }

  private clearEdges(): void {
    this.jumpEdge = this.cancelEdge = this.interactEdge = this.weaponEdge = false;
    this.placeEdge = this.lbEdge = this.rbEdge = this.startEdge = this.viewEdge = false;
    this.dpadUpEdge = this.dpadDownEdge = this.dpadLeftEdge = this.dpadRightEdge = false;
    this.attackPressEdge = this.attackReleaseEdge = false;
  }

  /** True once per real stick/button activity (drives input-mode switching). */
  takeActivity(): boolean {
    const value = this.activity;
    this.activity = false;
    return value;
  }

  get connected(): boolean {
    return this.pad !== null;
  }

  get rumbleAvailable(): boolean {
    const actuator: unknown = this.pad?.vibrationActuator;
    return actuator !== null && actuator !== undefined;
  }

  get rumbleMuted(): boolean {
    return this.muted;
  }

  setRumbleMuted(muted: boolean): void {
    this.muted = muted;
    try { localStorage.setItem(RUMBLE_SETTING_KEY, muted ? '0' : '1'); } catch { /* storage may be denied */ }
  }

  /** Fire-and-forget feedback; silently no-ops without an actuator or when muted. */
  rumble(strength: RumbleStrength = 'light'): void {
    if (this.muted) return;
    const actuator = this.pad?.vibrationActuator as
      { playEffect?: (type: string, params: Record<string, number>) => Promise<unknown> } | undefined;
    if (!actuator || typeof actuator.playEffect !== 'function') return;
    const profile = strength === 'strong'
      ? { duration: 130, strongMagnitude: 0.85, weakMagnitude: 0.6 }
      : strength === 'medium'
        ? { duration: 80, strongMagnitude: 0.5, weakMagnitude: 0.35 }
        : { duration: 45, strongMagnitude: 0.28, weakMagnitude: 0.18 };
    try {
      const result = actuator.playEffect('dual-rumble', { startDelay: 0, ...profile });
      if (result && typeof result.catch === 'function') result.catch(() => { /* unsupported effect */ });
    } catch { /* capability probe only; never throw into the game loop */ }
  }

  resetLook(): void {
    this.lookX = 0;
    this.lookY = 0;
  }
}

function readMuted(): boolean {
  try {
    return localStorage.getItem(RUMBLE_SETTING_KEY) === '0';
  } catch {
    return false;
  }
}
