import { GamepadInput, type RumbleStrength } from './gamepad';
import { KeyboardInput } from './keyboard';
import { modeForPointer, prefersTouch, setInputMode } from './mode';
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
    // Last real device wins. Gamepad beats touch/mouse in the same tick because
    // its stick motion is unambiguous.
    if (this.gamepad.takeActivity()) setInputMode('gamepad');
    else if (this.keyboard.takeActivity()) setInputMode('keyboard');
    else if (this.pointer.takeTouchActivity() || this.touch.takeActivity()) setInputMode('touch');
    else if (!prefersTouch() && this.pointer.takeMouseActivity()) setInputMode('keyboard');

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
    let x = this.touch.moveX + this.gamepad.axisX;
    if (this.keyboard.isDown('KeyD') || this.keyboard.isDown('ArrowRight')) x += 1;
    if (this.keyboard.isDown('KeyA') || this.keyboard.isDown('ArrowLeft')) x -= 1;
    return clampAxis(x);
  }

  get moveY(): number {
    let y = this.touch.moveY + this.gamepad.axisY;
    if (this.keyboard.isDown('KeyW') || this.keyboard.isDown('ArrowUp')) y += 1;
    if (this.keyboard.isDown('KeyS') || this.keyboard.isDown('ArrowDown')) y -= 1;
    return clampAxis(y);
  }

  get vertical(): number {
    // Fly mode only: Space ascends, Q descends. E is reserved for interaction
    // (NPC dialogue) in wave 4; walking still uses Space for jump.
    let y = 0;
    if (this.keyboard.isDown('Space')) y += 1;
    if (this.keyboard.isDown('KeyQ')) y -= 1;
    return clampAxis(y);
  }

  get slowWalk(): boolean {
    // Ctrl is the original modifier. Z avoids browser shortcuts such as Ctrl+W.
    return this.keyboard.isDown('KeyZ') || this.keyboard.isDown('ControlLeft') || this.keyboard.isDown('ControlRight');
  }

  get sprint(): boolean {
    return (
      this.keyboard.isDown('ShiftLeft') ||
      this.keyboard.isDown('ShiftRight') ||
      this.gamepad.sprint
    );
  }

  get pointerLocked(): boolean {
    return this.pointer.locked;
  }

  /** RT held feeds the same continuous attack/charge path as the mouse button. */
  get attackHeld(): boolean {
    return this.pointer.attacking || this.gamepad.attackHeld || this.touch.attackHeld;
  }

  /** True on the tick RT is pressed (parallel to a fresh left click). */
  get attackPressed(): boolean {
    return this.gamepad.attackPressEdge;
  }

  /** Consumes a left-button or RT release (charge shot dispatch). */
  takeAttackRelease(): boolean {
    const mouse = this.pointer.takeRelease();
    const pad = this.gamepad.attackReleaseEdge;
    return mouse || pad || this.touch.takeAttackRelease();
  }

  /** Moves accumulated look into `out` and resets the accumulators. */
  takeLook(out: LookDelta): void {
    out.x = this.pointer.dx + this.gamepad.lookX;
    out.y = this.pointer.dy + this.gamepad.lookY;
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
  // Clamp each axis; the player normalizes the 2D vector so combined
  // devices (stick + key) cannot exceed unit speed diagonally.
  return value < -1 ? -1 : value > 1 ? 1 : value;
}
