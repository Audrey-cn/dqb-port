/**
 * On-screen touch controls (v1.5):
 *   - left half: floating virtual stick (press anywhere to set the centre,
 *     release fades it out; an optional fixed mode keeps it anchored)
 *   - right thumb: one large primary ball (attack/dig) with the other actions
 *     on a 120° fan arc: 挖掘 / 放置 / 跳跃 / 交谈 / 步行-飞行
 *   - layout positions/scales/opacity come from `touch-layout.ts` and persist
 *     per orientation; the editor (`touch-editor.ts`) drags these elements.
 *
 * The class names (`stick`, `touch-btn.action.<id>`, `touch-btn.jump`) are kept
 * because the existing Playwright touch receipts target them.
 */
import { TOUCH_ACTIONS, drainTouchActions, type TouchActionCounters, type TouchActionSource } from './touch-actions';
import { inputMode, onInputModeChange, type InputMode } from './mode';
import { applyBall, BALL_IDS, loadLayout, type TouchBallId, type TouchLayout } from '../../ui/touch-layout';

const DEADZONE = 0.15;
const STICK_RADIUS = 56;

const LABEL: Record<TouchBallId, string> = {
  attack: '攻击', dig: '挖掘', place: '放置', jump: '跳跃', interact: '交谈', mode: '步行',
};
const ARIA: Record<TouchBallId, string> = {
  attack: 'Attack', dig: 'Dig', place: 'Place block', jump: 'Jump', interact: 'Interact', mode: 'Walk or fly',
};

export class TouchControls implements TouchActionSource {
  moveX = 0;
  moveY = 0;
  layout: TouchLayout;

  onCustomize: (() => void) | null = null;

  private readonly root: HTMLElement;
  private readonly zone: HTMLElement;
  private readonly stick: HTMLElement;
  private readonly knob: HTMLElement;
  private readonly buttons = {} as Record<TouchBallId, HTMLButtonElement>;
  private readonly extra: HTMLButtonElement[] = [];

  private editing = false;
  private activePointer: number | null = null;
  private centerX = 0;
  private centerY = 0;
  private hideTimer = 0;

  private jumpCount = 0;
  private toggleCount = 0;
  private activity = 0;
  private readonly actionCounts: TouchActionCounters = { dig: 0, place: 0, attack: 0, interact: 0 };

  private readonly onStickDown = (event: PointerEvent): void => {
    if (this.editing) return;
    event.preventDefault();
    this.activity = Math.min(this.activity + 1, 8);
    if (this.activePointer !== null) return;
    window.clearTimeout(this.hideTimer);
    this.activePointer = event.pointerId;
    if (this.layout.stickMode === 'floating') {
      this.centerX = event.clientX;
      this.centerY = event.clientY;
    } else {
      this.centerX = this.layout.stickCx * window.innerWidth;
      this.centerY = this.layout.stickCy * window.innerHeight;
    }
    this.showStickAt(this.centerX, this.centerY);
    this.zone.setPointerCapture(event.pointerId);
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
    if (this.zone.hasPointerCapture(event.pointerId)) this.zone.releasePointerCapture(event.pointerId);
    if (this.layout.stickMode === 'floating') {
      this.hideTimer = window.setTimeout(() => this.stick.classList.remove('active'), 220);
    }
  };

  private actionHandler(id: TouchBallId) {
    return (event: PointerEvent): void => {
      if (this.editing) return;
      event.preventDefault();
      event.stopPropagation();
      this.activity = Math.min(this.activity + 1, 8);
      if (document.pointerLockElement !== null) document.exitPointerLock?.();
      if (id === 'jump') this.jumpCount++;
      else if (id === 'mode') this.toggleCount++;
      else if (id === 'attack') this.actionCounts.attack++;
      else if (id === 'dig') this.actionCounts.dig++;
      else if (id === 'place') this.actionCounts.place++;
      else this.actionCounts.interact++;
    };
  }

  constructor(container: HTMLElement) {
    this.root = container;
    this.layout = loadLayout();

    this.zone = document.createElement('div');
    this.zone.className = 'stick-zone';
    this.stick = document.createElement('div');
    this.stick.className = 'stick';
    this.knob = document.createElement('div');
    this.knob.className = 'stick-knob';
    this.knob.style.transform = 'translate(-50%, -50%)';
    this.stick.appendChild(this.knob);

    for (const id of BALL_IDS) {
      const button = document.createElement('button');
      button.type = 'button';
      button.className = id === 'attack' ? 'touch-btn action attack primary'
        : id === 'jump' ? 'touch-btn jump'
          : id === 'mode' ? 'touch-btn mode'
            : `touch-btn action ${id}`;
      button.dataset.ball = id;
      button.textContent = LABEL[id];
      button.setAttribute('aria-label', ARIA[id]);
      button.addEventListener('pointerdown', this.actionHandler(id));
      this.buttons[id] = button;
    }

    const customize = document.createElement('button');
    customize.type = 'button';
    customize.className = 'touch-btn customize';
    customize.textContent = '键位';
    customize.setAttribute('aria-label', 'Customize touch layout');
    customize.addEventListener('click', (event) => {
      event.preventDefault();
      this.onCustomize?.();
    });
    this.extra.push(customize);

    if (document.fullscreenEnabled) {
      const expand = document.createElement('button');
      expand.className = 'touch-btn expand';
      expand.textContent = '全屏';
      expand.addEventListener('click', async () => {
        try {
          if (document.fullscreenElement) await document.exitFullscreen();
          else await document.documentElement.requestFullscreen({ navigationUI: 'hide' });
        } catch { /* The browser retains control of fullscreen availability. */ }
      });
      document.addEventListener('fullscreenchange', () => {
        expand.textContent = document.fullscreenElement ? '退出全屏' : '全屏';
      });
      this.extra.push(expand);
    }

    this.root.append(this.zone, this.stick, ...BALL_IDS.map((id) => this.buttons[id]), ...this.extra);

    this.zone.addEventListener('pointerdown', this.onStickDown);
    this.zone.addEventListener('pointermove', this.onStickMove);
    this.zone.addEventListener('pointerup', this.onStickUp);
    this.zone.addEventListener('pointercancel', this.onStickUp);
    window.addEventListener('touchstart', () => this.root.classList.add('active'), { once: true, passive: true });
    window.addEventListener('resize', () => this.applyLayout());

    const coarse = window.matchMedia('(pointer: coarse)').matches;
    if (coarse || navigator.maxTouchPoints > 0) this.root.classList.add('active');
    // v1.5: only the touch state shows the virtual pad. A real key or pad
    // hides it; tapping anywhere brings it back.
    onInputModeChange((mode) => this.followInputMode(mode));
    this.applyLayout();
  }

  private followInputMode(mode: InputMode): void {
    if (this.editing) return;
    this.root.classList.toggle('active', mode === 'touch');
  }

  /** Applies persisted positions to the live elements. */
  applyLayout(layout: TouchLayout = this.layout): void {
    this.layout = layout;
    const w = window.innerWidth;
    const h = window.innerHeight;
    for (const id of BALL_IDS) {
      const ball = applyBall(layout.balls[id]);
      const element = this.buttons[id];
      const size = (id === 'attack' ? 94 : 50) * ball.scale;
      element.style.left = `${(ball.cx * w).toFixed(1)}px`;
      element.style.top = `${(ball.cy * h).toFixed(1)}px`;
      element.style.width = `${size.toFixed(0)}px`;
      element.style.height = `${size.toFixed(0)}px`;
      element.style.fontSize = `${Math.max(10, size * 0.19).toFixed(1)}px`;
      element.style.opacity = ball.opacity.toFixed(2);
      element.style.setProperty('--ball-scale', ball.scale.toFixed(3));
    }
    this.stickPlacement();
  }

  /** Fixed-mode stick anchor from the saved layout. */
  private stickPlacement(): void {
    if (this.layout.stickMode === 'fixed') {
      const x = this.layout.stickCx * window.innerWidth;
      const y = this.layout.stickCy * window.innerHeight;
      this.showStickAt(x, y);
      this.stick.classList.add('fixed', 'active');
    } else {
      this.stick.classList.remove('fixed');
      if (this.activePointer === null) this.stick.classList.remove('active');
    }
  }

  /** Editor support: element and id lookups for drag handles. */
  ballElements(): { id: TouchBallId; element: HTMLButtonElement }[] {
    return BALL_IDS.map((id) => ({ id, element: this.buttons[id] }));
  }

  splitButtons(): HTMLButtonElement[] { return this.extra; }

  setEditing(editing: boolean): void {
    this.editing = editing;
    this.root.classList.toggle('editing', editing);
    this.zone.classList.toggle('disabled', editing);
    if (editing) {
      this.activePointer = null;
      this.moveX = this.moveY = 0;
      this.stick.classList.remove('active');
    } else {
      this.followInputMode(inputMode());
    }
  }

  setModeLabel(mode: 'walk' | 'fly'): void {
    this.buttons.mode.textContent = mode === 'fly' ? '飞行' : '步行';
  }

  consumeJump(): boolean {
    if (this.jumpCount === 0) return false;
    this.jumpCount--;
    return true;
  }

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

  consumeDig(): boolean { return pop(this.actionCounts, 'dig'); }
  consumePlace(): boolean { return pop(this.actionCounts, 'place'); }
  consumeAttack(): boolean { return pop(this.actionCounts, 'attack'); }
  consumeInteract(): boolean { return pop(this.actionCounts, 'interact'); }

  drain(): TouchActionCounters {
    return drainTouchActions(this);
  }

  reset(): void {
    this.activePointer = null;
    this.moveX = this.moveY = this.jumpCount = this.toggleCount = 0;
    this.knob.style.transform = 'translate(-50%, -50%)';
    this.stick.classList.remove('active');
    this.drain();
  }

  dispose(): void {
    this.zone.removeEventListener('pointerdown', this.onStickDown);
    this.zone.removeEventListener('pointermove', this.onStickMove);
    this.zone.removeEventListener('pointerup', this.onStickUp);
    this.zone.removeEventListener('pointercancel', this.onStickUp);
    this.root.replaceChildren();
  }

  private showStickAt(x: number, y: number): void {
    this.stick.style.left = `${x.toFixed(1)}px`;
    this.stick.style.top = `${y.toFixed(1)}px`;
    this.stick.classList.add('active');
  }

  private updateVector(clientX: number, clientY: number): void {
    let dx = (clientX - this.centerX) / STICK_RADIUS;
    let dy = (clientY - this.centerY) / STICK_RADIUS;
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

    const px = dx * STICK_RADIUS * 0.62;
    const py = dy * STICK_RADIUS * 0.62;
    this.knob.style.transform = `translate(calc(-50% + ${px}px), calc(-50% + ${py}px))`;
  }
}

function pop(counts: TouchActionCounters, key: keyof TouchActionCounters): boolean {
  if (counts[key] === 0) return false;
  counts[key]--;
  return true;
}

// Kept for API parity with the previous module surface.
export { TOUCH_ACTIONS };
