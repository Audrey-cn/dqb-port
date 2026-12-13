import { GamepadInput } from './gamepad';
import { KeyboardInput } from './keyboard';
import { PointerLook } from './pointer';
import { TouchControls } from './touch-controls';
import type { TouchActionCounters } from './touch-actions';

export interface LookDelta {
  x: number;
  y: number;
}

/**
 * Unified input surface for keyboard, mouse (pointer lock), gamepad and touch.
 *
 * Movement axes: x = right/left, y = forward/back, both in [-1, 1].
 * Look deltas are accumulated CSS pixels and converted by the player with the
 * sensitivity from the config table.
 */
export class InputManager {
  readonly keyboard = new KeyboardInput();
  readonly pointer = new PointerLook();
  readonly gamepad = new GamepadInput();
  readonly touch: TouchControls;

  private jumpQueue = 0;
  private toggleQueue = 0;

  constructor(touchContainer: HTMLElement, allowFlight = false) {
    this.touch = new TouchControls(touchContainer, allowFlight);
  }

  attach(canvas: HTMLCanvasElement): void {
    this.keyboard.attach();
    this.pointer.attach(canvas);
  }

  detach(): void {
    this.keyboard.detach();
    this.pointer.detach();
    this.touch.dispose();
  }

  /** Poll edge-triggered devices; safe to call once per simulation tick. */
  update(dt: number, menuOpen = false): void {
    this.gamepad.update(dt);
    if (menuOpen) {
      this.jumpQueue = this.toggleQueue = 0;
      this.touch.consumeJump();
      this.touch.consumeToggle();
      return; // Space belongs to the active dialogue, never a delayed jump.
    }

    this.pointer.updateHold(dt);
    if (this.keyboard.takeEdge('Space') || this.gamepad.jumpEdge || this.touch.consumeJump()) {
      this.jumpQueue = Math.min(this.jumpQueue + 1, 2);
    }
    if (this.keyboard.takeEdge('KeyF') || this.gamepad.toggleEdge || this.touch.consumeToggle()) {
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
}

function clampAxis(value: number): number {
  // Clamp each axis; the player normalizes the 2D vector so combined
  // devices (stick + key) cannot exceed unit speed diagonally.
  return value < -1 ? -1 : value > 1 ? 1 : value;
}
