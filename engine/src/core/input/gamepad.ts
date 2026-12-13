/**
 * Gamepad (Gamepad API) polling. Right stick contributes look "pixels" so it
 * flows through the same sensitivity conversion as mouse/touch.
 */
const DEADZONE = 0.15;
const LOOK_PX_PER_SECOND = 900;

function applyDeadzone(value: number): number {
  if (Math.abs(value) < DEADZONE) return 0;
  // Preserve analog magnitude outside the deadzone.
  return (value - Math.sign(value) * DEADZONE) / (1 - DEADZONE);
}

export class GamepadInput {
  axisX = 0;
  axisY = 0;
  lookX = 0;
  lookY = 0;
  sprint = false;
  jumpEdge = false;
  toggleEdge = false;

  private prevJump = false;
  private prevToggle = false;

  update(dt: number): void {
    this.jumpEdge = false;
    this.toggleEdge = false;

    const pads = typeof navigator.getGamepads === 'function' ? navigator.getGamepads() : [];
    let pad: Gamepad | null = null;
    for (let i = 0; i < pads.length; i++) {
      const candidate = pads[i];
      if (candidate && candidate.connected) {
        pad = candidate;
        break;
      }
    }

    if (pad === null) {
      this.axisX = 0;
      this.axisY = 0;
      this.sprint = false;
      this.prevJump = false;
      this.prevToggle = false;
      return;
    }

    // Movement uses a radial deadzone from GameConfig. Only the look axes
    // need the camera-specific deadzone and scaling here.
    this.axisX = pad.axes[0] ?? 0;
    // Gamepad Y axis is positive downwards.
    this.axisY = -(pad.axes[1] ?? 0);
    this.lookX += applyDeadzone(pad.axes[2] ?? 0) * LOOK_PX_PER_SECOND * dt;
    this.lookY += applyDeadzone(pad.axes[3] ?? 0) * LOOK_PX_PER_SECOND * dt;

    const buttons = pad.buttons;
    const jump = (buttons[0]?.pressed ?? false) === true;
    const toggle = (buttons[3]?.pressed ?? false) === true;
    const sprint = (buttons[4]?.pressed ?? false) === true;

    this.jumpEdge = jump && !this.prevJump;
    this.toggleEdge = toggle && !this.prevToggle;
    this.sprint = sprint;
    this.prevJump = jump;
    this.prevToggle = toggle;
  }

  resetLook(): void {
    this.lookX = 0;
    this.lookY = 0;
  }
}
