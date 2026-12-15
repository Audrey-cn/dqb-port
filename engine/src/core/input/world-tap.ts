/**
 * World direct-tap (v1.5 Stage 3F, 追加需求 2026-12-14 07:50).
 *
 * Touching the 3D world should interact with the entity under the finger (NPC,
 * speech bubble, workbench, door, chest …), while dragging must keep steering
 * the camera. The classifier is a pure function so the thresholds are unit
 * tested; `WorldTap` is the thin pointer-event wrapper around it.
 *
 * Semantics: press → release with a small displacement and short duration is a
 * tap (fire the callback with the release point). Anything else is a drag and
 * belongs to the look controller (`PointerLook`), which already consumes touch
 * drags on the canvas and never enqueues clicks for them.
 */

/** Displacement (px) above which the gesture is a camera drag, not a tap. */
export const TAP_MAX_MOVE_PX = 12;

/** Duration (ms) above which the gesture is a drag/long-press, not a tap. */
export const TAP_MAX_DURATION_MS = 350;

/** Pure tap classifier: small displacement + short duration = tap. */
export function shouldTreatAsTap(dx: number, dy: number, dtMs: number): boolean {
  if (!Number.isFinite(dx) || !Number.isFinite(dy) || !Number.isFinite(dtMs)) return false;
  return dtMs >= 0 && dtMs <= TAP_MAX_DURATION_MS && Math.hypot(dx, dy) <= TAP_MAX_MOVE_PX;
}

/**
 * Unit world-space ray direction for a screen point under the same camera
 * convention the engine aims with (play.ts hover ray): yaw/pitch YXZ basis
 *   forward = (-sin yaw·cos pitch, sin pitch, -cos yaw·cos pitch)
 *   right   = ( cos yaw, 0, -sin yaw)
 *   up      = right × forward
 * and a pinhole spread from `fovDeg` (vertical FOV, EngineConfig.camera.fov).
 * Screen centre maps to `forward`, so a centre tap matches `this.hover`.
 */
export function tapRayDirection(
  yaw: number,
  pitch: number,
  screenX: number,
  screenY: number,
  width: number,
  height: number,
  fovDeg: number,
): { x: number; y: number; z: number } {
  const w = Math.max(1, width);
  const h = Math.max(1, height);
  const ndcX = (screenX / w) * 2 - 1;
  const ndcY = -((screenY / h) * 2 - 1);
  const tanHalf = Math.tan(((Number.isFinite(fovDeg) ? fovDeg : 60) * Math.PI) / 360);
  const sinY = Math.sin(yaw);
  const cosY = Math.cos(yaw);
  const sinP = Math.sin(pitch);
  const cosP = Math.cos(pitch);
  const fx = -sinY * cosP;
  const fy = sinP;
  const fz = -cosY * cosP;
  const rx = cosY;
  const ry = 0;
  const rz = -sinY;
  const ux = sinY * sinP;
  const uy = cosP;
  const uz = cosY * sinP;
  const px = ndcX * tanHalf * (w / h);
  const py = ndcY * tanHalf;
  const x = fx + rx * px + ux * py;
  const y = fy + ry * px + uy * py;
  const z = fz + rz * px + uz * py;
  const length = Math.hypot(x, y, z) || 1;
  return { x: x / length, y: y / length, z: z / length };
}

/**
 * Pointer-event wrapper: `attach(el)` watches one element, `on(cb)` receives
 * tap coordinates (clientX/clientY of the release point), `detach()` removes
 * every listener. One active pointer at a time; extra fingers and cancelled
 * gestures never fire the callback.
 */
export class WorldTap {
  private el: HTMLElement | null = null;
  private cb: ((x: number, y: number) => void) | null = null;
  private down: { id: number; x: number; y: number; t: number } | null = null;

  attach(el: HTMLElement): void {
    if (this.el === el) return;
    this.detach();
    this.el = el;
    el.addEventListener('pointerdown', this.onDown);
    el.addEventListener('pointerup', this.onUp);
    el.addEventListener('pointercancel', this.onCancel);
    el.addEventListener('pointerleave', this.onCancel);
  }

  on(cb: (x: number, y: number) => void): void {
    this.cb = cb;
  }

  detach(): void {
    if (this.el === null) return;
    this.el.removeEventListener('pointerdown', this.onDown);
    this.el.removeEventListener('pointerup', this.onUp);
    this.el.removeEventListener('pointercancel', this.onCancel);
    this.el.removeEventListener('pointerleave', this.onCancel);
    this.el = null;
    this.down = null;
  }

  private readonly onDown = (event: Event): void => {
    const pointer = event as PointerEvent;
    if (this.down !== null) return; // one gesture at a time
    this.down = { id: pointer.pointerId, x: pointer.clientX, y: pointer.clientY, t: Date.now() };
  };

  private readonly onUp = (event: Event): void => {
    const pointer = event as PointerEvent;
    const down = this.down;
    // Only the tracked pointer resolves the gesture; other fingers' releases
    // must not cancel it (multi-touch safe).
    if (down === null || down.id !== pointer.pointerId) return;
    this.down = null;
    const dt = Date.now() - down.t;
    if (!shouldTreatAsTap(pointer.clientX - down.x, pointer.clientY - down.y, dt)) return;
    this.cb?.(pointer.clientX, pointer.clientY);
  };

  private readonly onCancel = (event: Event): void => {
    const pointer = event as PointerEvent;
    if (this.down !== null && Number.isFinite(pointer.pointerId) && this.down.id !== pointer.pointerId) return;
    this.down = null;
  };
}
