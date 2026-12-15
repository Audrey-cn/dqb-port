import { GamepadInput, type RumbleStrength } from './gamepad';
import { KeyboardInput } from './keyboard';
import { inputMode, modeForPointer, prefersTouch, setInputMode } from './mode';
import { PointerLook } from './pointer';
import { TouchControls } from './touch-controls';
import type { TouchActionCounters } from './touch-actions';

export interface LookDelta {
  x: number;
  y: number;
}

/** Semantic gamepad actions routed by PlaySession (v1.5). */
export type PadAction =
  | 'jump' | 'confirm' | 'cancel' | 'interact' | 'weapon' | 'place' | 'attack'
  | 'lb' | 'rb' | 'start' | 'view'
  | 'up' | 'down' | 'left' | 'right';

/**
 * Unified input surface for keyboard, mouse (pointer lock), gamepad and touch.
 *
 * Movement axes: x = right/left, y = forward/back, both in [-1, 1].
 * Look deltas are accumulated CSS pixels and converted by the player with the
 * sensitivity from the config table.
 *
 * v1.5: the last real device drives the global InputMode; gamepad buttons are
 * exposed as semantic edges so gameplay does not have to know about pads.
 */
export class InputManager {
  readonly keyboard = new KeyboardInput();
  readonly pointer = new PointerLook();
  readonly gamepad = new GamepadInput();
  readonly touch: TouchControls;

  private jumpQueue = 0;
  private toggleQueue = 0;
  private mouseAttackArmed = true;
  private touchAttackArmed = true;
  private padAttackArmed = true;
  private previousMouseHeld = false;
  private previousTouchHeld = false;

  private readonly onModePointer = (event: PointerEvent): void => {
    const mode = modeForPointer(event.pointerType);
    if (mode !== null) setInputMode(mode);
  };

  constructor(touchContainer: HTMLElement) {
    this.touch = new TouchControls(touchContainer);
  }

  attach(canvas: HTMLCanvasElement): void {
    this.keyboard.attach();
    this.pointer.attach(canvas);
    window.addEventListener('pointerdown', this.onModePointer, true);
  }

  detach(): void {
    this.keyboard.detach();
    this.pointer.detach();
    this.touch.dispose();
    window.removeEventListener('pointerdown', this.onModePointer, true);
  }

  /** Poll edge-triggered devices; safe to call once per simulation tick. */
  update(dt: number, menuOpen = false): void {
    this.gamepad.update(dt);
    // Consume every activity pulse in this tick; a losing pulse must not
    // reassert ownership later. Touch beats simultaneous pad stick noise.
    const pad = this.gamepad.takeActivity();
    const key = this.keyboard.takeActivity();
    const touchPointer = this.pointer.takeTouchActivity();
    const touchControl = this.touch.takeActivity();
    const mouse = this.pointer.takeMouseActivity();
    if (touchPointer || touchControl) setInputMode('touch');
    else if (key) setInputMode('keyboard');
    else if (pad) setInputMode('gamepad');
    else if (!prefersTouch() && mouse) setInputMode('keyboard');

    if (inputMode() !== 'keyboard') this.mouseAttackArmed = false;
    else if (!this.pointer.attacking || !this.previousMouseHeld) this.mouseAttackArmed = true;
    if (inputMode() !== 'touch') this.touchAttackArmed = false;
    else if (!this.touch.attackHeld || !this.previousTouchHeld) this.touchAttackArmed = true;
    if (inputMode() !== 'gamepad') this.padAttackArmed = false;
    else if (!this.gamepad.attackHeld || this.gamepad.attackPressEdge) this.padAttackArmed = true;
    this.previousMouseHeld = this.pointer.attacking;
    this.previousTouchHeld = this.touch.attackHeld;

    if (menuOpen) {
      this.jumpQueue = this.toggleQueue = 0;
      this.touch.consumeJump();
      this.touch.consumeToggle();
      return; // Space belongs to the active dialogue, never a delayed jump.
    }

    this.pointer.updateHold(dt);
    if (this.keyboard.takeEdge('Space') || this.takePad('jump') || this.touch.consumeJump()) {
      this.jumpQueue = Math.min(this.jumpQueue + 1, 2);
    }
    if (this.keyboard.takeEdge('KeyF') || this.touch.consumeToggle()) {
      this.toggleQueue++;
    }
  }

  get moveX(): number {
    const owner = inputMode();
    if (owner === 'touch') return clampAxis(this.touch.moveX);
    if (owner === 'gamepad') return clampAxis(this.gamepad.axisX);
    let x = 0;
    if (this.keyboard.isDown('KeyD') || this.keyboard.isDown('ArrowRight')) x += 1;
    if (this.keyboard.isDown('KeyA') || this.keyboard.isDown('ArrowLeft')) x -= 1;
    return clampAxis(x);
  }

  get moveY(): number {
    const owner = inputMode();
    if (owner === 'touch') return clampAxis(this.touch.moveY);
    if (owner === 'gamepad') return clampAxis(this.gamepad.axisY);
    let y = 0;
    if (this.keyboard.isDown('KeyW') || this.keyboard.isDown('ArrowUp')) y += 1;
    if (this.keyboard.isDown('KeyS') || this.keyboard.isDown('ArrowDown')) y -= 1;
    return clampAxis(y);
  }

  get vertical(): number {
    // Fly mode only: Space ascends, Q descends. E is reserved for interaction
    // (NPC dialogue) in wave 4; walking still uses Space for jump.
    if (inputMode() !== 'keyboard') return 0;
    let y = 0;
    if (this.keyboard.isDown('Space')) y += 1;
    if (this.keyboard.isDown('KeyQ')) y -= 1;
    return clampAxis(y);
  }

  get slowWalk(): boolean {
    // Ctrl is the original modifier. Z avoids browser shortcuts such as Ctrl+W.
    if (inputMode() !== 'keyboard') return false;
    return this.keyboard.isDown('KeyZ') || this.keyboard.isDown('ControlLeft') || this.keyboard.isDown('ControlRight');
  }

  get sprint(): boolean {
    const owner = inputMode();
    if (owner === 'gamepad') return this.gamepad.sprint;
    return owner === 'keyboard' &&
      (this.keyboard.isDown('ShiftLeft') || this.keyboard.isDown('ShiftRight'));
  }

  get pointerLocked(): boolean {
    return this.pointer.locked;
  }

  /** RT held feeds the same continuous attack/charge path as the mouse button. */
  get attackHeld(): boolean {
    const owner = inputMode();
    if (owner === 'gamepad') return this.padAttackArmed && this.gamepad.attackHeld;
    if (owner === 'touch') return this.touchAttackArmed && this.touch.attackHeld;
    return this.mouseAttackArmed && this.pointer.attacking;
  }

  /** True on the tick RT is pressed (parallel to a fresh left click). */
  get attackPressed(): boolean {
    return inputMode() === 'gamepad' && this.gamepad.attackPressEdge;
  }

  /** Consumes a left-button or RT release (charge shot dispatch). */
  takeAttackRelease(): boolean {
    const mouse = this.pointer.takeRelease();
    const pad = this.gamepad.attackReleaseEdge;
    const touch = this.touch.takeAttackRelease();
    const owner = inputMode();
    return owner === 'keyboard' ? mouse : owner === 'gamepad' ? pad : touch;
  }

  /** Moves accumulated look into `out` and resets the accumulators. */
  takeLook(out: LookDelta): void {
    const owner = inputMode();
    out.x = owner === 'gamepad' ? this.gamepad.lookX
      : owner === 'touch' ? this.pointer.touchDx : this.pointer.dx - this.pointer.touchDx;
    out.y = owner === 'gamepad' ? this.gamepad.lookY
      : owner === 'touch' ? this.pointer.touchDy : this.pointer.dy - this.pointer.touchDy;
    this.pointer.reset();
    this.gamepad.resetLook();
  }

  consumeJump(): boolean {
    if (this.jumpQueue <= 0) return false;
    this.jumpQueue--;
    return true;
  }

  consumeModeToggle(): boolean {
    if (this.toggleQueue <= 0) return false;
    this.toggleQueue--;
    return true;
  }

  /** Drains on-screen action presses (dig/place/attack/interact). */
  consumeTouchActions(): TouchActionCounters {
    return this.touch.drain();
  }

  /** Consumes one semantic gamepad edge (never leaks across ticks). */
  takePad(action: PadAction): boolean {
    if (inputMode() !== 'gamepad') return false;
    const pad = this.gamepad;
    switch (action) {
      case 'jump': case 'confirm': return pop(pad, 'jumpEdge');
      case 'cancel': return pop(pad, 'cancelEdge');
      case 'interact': return pop(pad, 'interactEdge');
      case 'weapon': return pop(pad, 'weaponEdge');
      case 'place': return pop(pad, 'placeEdge');
      case 'attack': return pop(pad, 'attackPressEdge');
      case 'lb': return pop(pad, 'lbEdge');
      case 'rb': return pop(pad, 'rbEdge');
      case 'start': return pop(pad, 'startEdge');
      case 'view': return pop(pad, 'viewEdge');
      case 'up': return pop(pad, 'dpadUpEdge');
      case 'down': return pop(pad, 'dpadDownEdge');
      case 'left': return pop(pad, 'dpadLeftEdge');
      case 'right': return pop(pad, 'dpadRightEdge');
    }
  }

  /**
   * Keyboard edge OR gamepad action. Evaluates both so a simultaneous pad and
   * key press cannot strand a queued pad edge.
   */
  takeAny(code: string, action: PadAction): boolean {
    const key = this.keyboard.takeEdge(code);
    const pad = this.takePad(action);
    return key || pad;
  }

  /** True on the tick the gamepad D-Pad moved (any direction). */
  takePadDirection(): 'up' | 'down' | 'left' | 'right' | null {
    for (const direction of ['up', 'down', 'left', 'right'] as const) {
      if (this.takePad(direction)) return direction;
    }
    return null;
  }

  /** Vibration feedback (capability checked in GamepadInput). */
  rumble(strength: RumbleStrength = 'light'): void {
    this.gamepad.rumble(strength);
  }
}

type BooleanEdge =
  | 'jumpEdge' | 'cancelEdge' | 'interactEdge' | 'weaponEdge' | 'placeEdge' | 'attackPressEdge'
  | 'lbEdge' | 'rbEdge' | 'startEdge' | 'viewEdge'
  | 'dpadUpEdge' | 'dpadDownEdge' | 'dpadLeftEdge' | 'dpadRightEdge';

/** Reads and clears one edge field. */
function pop(pad: GamepadInput, edge: BooleanEdge): boolean {
  if (!pad[edge]) return false;
  pad[edge] = false;
  return true;
}

function clampAxis(value: number): number {
  // Clamp each axis; the player normalizes diagonal motion.
  return value < -1 ? -1 : value > 1 ? 1 : value;
}
