/**
 * On-screen touch controls for mobile browsers:
 *   - bottom-left virtual stick (move)
 *   - look by dragging anywhere else on the canvas (see pointer.ts)
 *   - jump + walk/fly toggle buttons
 *   - W10: dig / place / attack / interact action button cluster
 *
 * The DOM is created here so the input layer is self-contained; styling lives
 * in src/styles.css. Buttons are pointer-event based so they work even when
 * the browser emulates clicks badly. The action cluster sits above the HUD
 * hotbar's vertical band so it never steals hotbar taps.
 */
import { TOUCH_ACTIONS, drainTouchActions, type TouchActionCounters, type TouchActionSource } from './touch-actions';

const DEADZONE = 0.15;

export class TouchControls implements TouchActionSource {
  moveX = 0;
  moveY = 0;

  private readonly root: HTMLElement;
  private readonly stick: HTMLElement;
  private readonly knob: HTMLElement;
  private readonly modeButton: HTMLButtonElement;
  private readonly actionButtons: Partial<Record<(typeof TOUCH_ACTIONS)[number], HTMLButtonElement>> = {};

  private activePointer: number | null = null;
  private centerX = 0;
  private centerY = 0;
  private radius = 48;

  private jumpCount = 0;
  private toggleCount = 0;
  private activity = 0;
  private readonly actionCounts: TouchActionCounters = { dig: 0, place: 0, attack: 0, interact: 0 };

  private readonly onStickDown = (event: PointerEvent): void => {
    event.preventDefault();
    this.activity = Math.min(this.activity + 1, 8);
    if (this.activePointer !== null) return;
    this.activePointer = event.pointerId;
    const rect = this.stick.getBoundingClientRect();
    this.centerX = rect.left + rect.width / 2;
    this.centerY = rect.top + rect.height / 2;
    this.radius = rect.width / 2;
    this.stick.setPointerCapture(event.pointerId);
    this.updateVector(event.clientX, event.clientY);
  };

  private readonly onStickMove = (event: PointerEvent): void => {
    if (event.pointerId !== this.activePointer) return;
    event.preventDefault();
    this.updateVector(event.clientX, event.clientY);
  };

  private readonly onStickUp = (event: PointerEvent): void => {
    if (event.pointerId !== this.activePointer) return;
    this.activePointer = null;
    this.moveX = 0;
    this.moveY = 0;
    this.knob.style.transform = 'translate(-50%, -50%)';
    if (this.stick.hasPointerCapture(event.pointerId)) {
      this.stick.releasePointerCapture(event.pointerId);
    }
  };

  private readonly onJumpDown = (event: PointerEvent): void => {
    event.preventDefault();
    this.activity = Math.min(this.activity + 1, 8);
    this.jumpCount++;
  };

  private readonly onModeDown = (event: PointerEvent): void => {
    event.preventDefault();
    this.activity = Math.min(this.activity + 1, 8);
    this.toggleCount++;
  };

  /** One handler factory for the four action buttons. */
  private actionHandler(action: (typeof TOUCH_ACTIONS)[number]) {
    return (event: PointerEvent): void => {
      event.preventDefault();
      event.stopPropagation();
      this.activity = Math.min(this.activity + 1, 8);
      // A hybrid device may still hold the mouse pointer lock while the user
      // taps a HUD button; release it so the tap is not routed to look input.
      if (document.pointerLockElement !== null) document.exitPointerLock?.();
      this.actionCounts[action]++;
    };
  }

  private readonly onFirstTouch = (): void => {
    this.root.classList.add('active');
  };

  constructor(container: HTMLElement, allowFlight = false) {
    this.root = container;

    this.stick = document.createElement('div');
    this.stick.className = 'stick';
    this.knob = document.createElement('div');
    this.knob.className = 'stick-knob';
    this.knob.style.transform = 'translate(-50%, -50%)';
    this.stick.appendChild(this.knob);

    const jump = document.createElement('button');
    jump.className = 'touch-btn jump';
    jump.textContent = '▲';
    jump.setAttribute('aria-label', 'Jump');

    this.modeButton = document.createElement('button');
    this.modeButton.className = 'touch-btn mode';
    this.modeButton.textContent = '步行';

    this.root.append(this.stick, jump);
    if (allowFlight) this.root.append(this.modeButton);
    if (document.fullscreenEnabled) {
      const expand = document.createElement('button');
      expand.className = 'touch-btn expand';
      expand.textContent = '全屏';
      expand.addEventListener('click', async () => {
        try {
          if (document.fullscreenElement) await document.exitFullscreen();
          else await document.documentElement.requestFullscreen({navigationUI:'hide'});
        } catch { /* The browser retains control of fullscreen availability. */ }
      });
      document.addEventListener('fullscreenchange', () => {
        expand.textContent = document.fullscreenElement ? '退出全屏' : '全屏';
      });
      this.root.append(expand);
    }

    for (const [action, label, aria] of [
      ['attack', '攻击', 'Attack'],
      ['dig', '挖掘', 'Dig'],
      ['place', '放置', 'Place block'],
      ['interact', '交谈', 'Interact'],
    ] as const) {
      const button = document.createElement('button');
      button.className = `touch-btn action ${action}`;
      button.textContent = label;
      button.setAttribute('aria-label', aria);
      button.addEventListener('pointerdown', this.actionHandler(action));
      this.actionButtons[action] = button;
      this.root.append(button);
    }

    this.stick.addEventListener('pointerdown', this.onStickDown);
    this.stick.addEventListener('pointermove', this.onStickMove);
    this.stick.addEventListener('pointerup', this.onStickUp);
    this.stick.addEventListener('pointercancel', this.onStickUp);
    jump.addEventListener('pointerdown', this.onJumpDown);
    this.modeButton.addEventListener('pointerdown', this.onModeDown);
    window.addEventListener('touchstart', this.onFirstTouch, { once: true, passive: true });

    const coarse = window.matchMedia('(pointer: coarse)').matches;
    if (coarse || navigator.maxTouchPoints > 0) this.root.classList.add('active');
  }

  setModeLabel(mode: 'walk' | 'fly'): void {
    this.modeButton.textContent = mode === 'fly' ? '飞行' : '步行';
  }

  consumeJump(): boolean {
    if (this.jumpCount === 0) return false;
    this.jumpCount--;
    return true;
  }

  /** Consumes accumulated touch activity (input-mode switching). */
  takeActivity(): boolean {
    if (this.activity === 0) return false;
    this.activity = 0;
    return true;
  }

  consumeToggle(): boolean {
    if (this.toggleCount === 0) return false;
    this.toggleCount--;
    return true;
  }

  consumeDig(): boolean {
    if (this.actionCounts.dig === 0) return false;
    this.actionCounts.dig--;
    return true;
  }

  consumePlace(): boolean {
    if (this.actionCounts.place === 0) return false;
    this.actionCounts.place--;
    return true;
  }

  consumeAttack(): boolean {
    if (this.actionCounts.attack === 0) return false;
    this.actionCounts.attack--;
    return true;
  }

  consumeInteract(): boolean {
    if (this.actionCounts.interact === 0) return false;
    this.actionCounts.interact--;
    return true;
  }

  /** Drains all four action counters once (see touch-actions.ts). */
  drain(): TouchActionCounters {
    return drainTouchActions(this);
  }

  reset(): void {
    this.activePointer = null;
    this.moveX = this.moveY = this.jumpCount = this.toggleCount = 0;
    this.knob.style.transform = 'translate(-50%, -50%)';
    this.drain();
  }

  dispose(): void {
    this.stick.removeEventListener('pointerdown', this.onStickDown);
    this.stick.removeEventListener('pointermove', this.onStickMove);
    this.stick.removeEventListener('pointerup', this.onStickUp);
    this.stick.removeEventListener('pointercancel', this.onStickUp);
    window.removeEventListener('touchstart', this.onFirstTouch);
    this.root.replaceChildren();
  }

  private updateVector(clientX: number, clientY: number): void {
    let dx = (clientX - this.centerX) / this.radius;
    let dy = (clientY - this.centerY) / this.radius;
    const length = Math.hypot(dx, dy);
    if (length > 1) {
      dx /= length;
      dy /= length;
    } else if (length < DEADZONE) {
      dx = 0;
      dy = 0;
    }

    this.moveX = dx;
    this.moveY = -dy; // screen Y grows downwards; forward is positive

    const px = dx * this.radius * 0.62;
    const py = dy * this.radius * 0.62;
    this.knob.style.transform = `translate(calc(-50% + ${px}px), calc(-50% + ${py}px))`;
  }
}
