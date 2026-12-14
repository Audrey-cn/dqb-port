/**
 * Touch layout editor (v1.5).
 *
 * Opens from the journey/settings panel or the "键位" corner button. While
 * open the world pauses (PlaySession menuOpen includes `isOpen`), every ball
 * is draggable, and a side panel edits scale (75–140%) and opacity (30–100%)
 * plus presets and reset. Changes persist per orientation in localStorage.
 */
import type { TouchControls } from '../core/input/touch-controls';
import {
  clearLayout, currentOrientation, expandFanRadius, loadLayout, presetLayout, saveLayout,
  type TouchBallId, type TouchLayout, type TouchPreset,
} from './touch-layout';

export class TouchEditor {
  private readonly controls: TouchControls;
  private readonly overlay: HTMLElement;
  private readonly scaleInput: HTMLInputElement;
  private readonly opacityInput: HTMLInputElement;
  private readonly scaleLabel: HTMLElement;
  private readonly opacityLabel: HTMLElement;
  private readonly stickButton: HTMLButtonElement;
  private readonly ghost: HTMLElement;
  private readonly container: HTMLElement;

  private openFlag = false;
  private selected: TouchBallId = 'swing';
  private dragging: { kind: 'ball'; id: TouchBallId } | { kind: 'stick' } | null = null;

  constructor(controls: TouchControls, container: HTMLElement) {
    this.controls = controls;
    this.container = container;

    this.overlay = document.createElement('div');
    this.overlay.className = 'touch-editor';
    this.overlay.hidden = true;
    // 弹窗 max-width 上限防大屏拉伸（用户 2026-12-14 定稿）。
    this.overlay.innerHTML = `
      <div class="te-panel" role="dialog" aria-label="自定义触控键位" style="max-width:min(92vw, 420px)">
        <h2>自定义触控键位</h2>
        <div class="te-presets">
          <button data-preset="fan">扇形默认</button>
          <button data-preset="compact">紧凑</button>
          <button data-preset="large">大手</button>
        </div>
        <label class="te-row">缩放 <input data-te="scale" type="range" min="75" max="140" step="1"><output data-te="scale-out"></output></label>
        <label class="te-row">透明度 <input data-te="opacity" type="range" min="30" max="100" step="1"><output data-te="opacity-out"></output></label>
        <div class="te-row"><span>摇杆</span><button data-te="stick" type="button">浮动</button></div>
        <p class="te-hint">拖动圆键调整位置；点选圆键后用滑杆调大小/透明度。完成后自动保存到本方向。</p>
        <div class="te-actions">
          <button data-te="reset" type="button">一键重置</button>
          <button data-te="done" type="button" class="primary">完成</button>
        </div>
      </div>`;
    document.body.append(this.overlay);

    this.scaleInput = this.overlay.querySelector<HTMLInputElement>('[data-te="scale"]')!;
    this.opacityInput = this.overlay.querySelector<HTMLInputElement>('[data-te="opacity"]')!;
    this.scaleLabel = this.overlay.querySelector<HTMLElement>('[data-te="scale-out"]')!;
    this.opacityLabel = this.overlay.querySelector<HTMLElement>('[data-te="opacity-out"]')!;
    this.stickButton = this.overlay.querySelector<HTMLButtonElement>('[data-te="stick"]')!;

    this.ghost = document.createElement('div');
    this.ghost.className = 'stick-ghost';
    this.ghost.hidden = true;
    this.ghost.setAttribute('aria-hidden', 'true');
    this.container.append(this.ghost);

    for (const button of Array.from(this.overlay.querySelectorAll<HTMLButtonElement>('[data-preset]'))) {
      button.addEventListener('click', () => this.applyPreset(button.dataset.preset as TouchPreset));
    }
    this.overlay.querySelector('[data-te="done"]')!.addEventListener('click', () => this.close());
    this.overlay.querySelector('[data-te="reset"]')!.addEventListener('click', () => this.reset());
    this.stickButton.addEventListener('click', () => {
      const layout = this.controls.layout;
      layout.stickMode = layout.stickMode === 'fixed' ? 'floating' : 'fixed';
      this.syncStickButton();
      this.placeGhost();
      this.commit();
    });

    this.scaleInput.addEventListener('input', () => this.editSelected({ scale: Number(this.scaleInput.value) / 100 }));
    this.opacityInput.addEventListener('input', () => this.editSelected({ opacity: Number(this.opacityInput.value) / 100 }));

    this.container.addEventListener('pointerdown', this.onPointerDown, true);
    this.container.addEventListener('pointermove', this.onPointerMove, true);
    this.container.addEventListener('pointerup', this.onPointerUp, true);
    this.container.addEventListener('pointercancel', this.onPointerUp, true);

    controls.onCustomize = () => this.open();
  }

  get isOpen(): boolean {
    return this.openFlag;
  }

  open(): void {
    if (this.openFlag) return;
    this.openFlag = true;
    this.container.classList.add('active');
    this.overlay.hidden = false;
    this.controls.setEditing(true);
    this.select('swing');
    this.ghost.hidden = this.controls.layout.stickMode !== 'fixed';
    this.placeGhost();
    this.syncStickButton();
    this.commit();
  }

  close(): void {
    if (!this.openFlag) return;
    this.openFlag = false;
    this.overlay.hidden = true;
    this.dragging = null;
    this.ghost.hidden = true;
    this.controls.setEditing(false);
    this.commit();
  }

  private applyPreset(preset: TouchPreset): void {
    const layout = presetLayout(preset, window.innerWidth, window.innerHeight);
    this.controls.applyLayout(layout);
    this.placeGhost();
    this.syncStickButton();
    this.commit();
  }

  private reset(): void {
    clearLayout(currentOrientation());
    const layout = presetLayout('fan', window.innerWidth, window.innerHeight);
    this.controls.applyLayout(layout);
    this.placeGhost();
    this.syncStickButton();
    this.select('swing');
    this.commit();
  }

  private select(id: TouchBallId): void {
    this.selected = id;
    for (const { id: ballId, element } of this.controls.ballElements()) {
      element.classList.toggle('editor-selected', ballId === id);
    }
    const ball = this.controls.layout.balls[id];
    this.scaleInput.value = String(Math.round(ball.scale * 100));
    this.opacityInput.value = String(Math.round(ball.opacity * 100));
    this.scaleLabel.textContent = `${Math.round(ball.scale * 100)}%`;
    this.opacityLabel.textContent = `${Math.round(ball.opacity * 100)}%`;
  }

  private editSelected(patch: Partial<{ scale: number; opacity: number }>): void {
    const layout: TouchLayout = this.controls.layout;
    const ball = layout.balls[this.selected];
    if (patch.scale !== undefined) ball.scale = patch.scale;
    if (patch.opacity !== undefined) ball.opacity = patch.opacity;
    layout.preset = 'custom';
    // Scale is per-ball: growing the primary to 120%+ would otherwise close the
    // edge gap against `place`. Open the fan arc before applying the layout.
    const resolved = patch.scale !== undefined
      ? expandFanRadius(layout, window.innerWidth, window.innerHeight)
      : layout;
    if (resolved !== layout) {
      layout.balls = resolved.balls;
      layout.preset = 'custom';
    }
    this.controls.applyLayout(layout);
    this.select(this.selected);
    this.commit();
  }

  private placeGhost(): void {
    if (this.controls.layout.stickMode !== 'fixed') { this.ghost.hidden = true; return; }
    this.ghost.hidden = this.overlay.hidden;
    this.ghost.style.left = `${this.controls.layout.stickCx * window.innerWidth}px`;
    this.ghost.style.top = `${this.controls.layout.stickCy * window.innerHeight}px`;
  }

  private syncStickButton(): void {
    this.stickButton.textContent = this.controls.layout.stickMode === 'fixed' ? '固定' : '浮动';
  }

  private commit(): void {
    saveLayout(this.controls.layout);
  }

  private readonly onPointerDown = (event: PointerEvent): void => {
    if (!this.openFlag) return;
    const target = event.target instanceof Element ? event.target.closest('.touch-btn[data-ball]') : null;
    if (target instanceof HTMLElement) {
      event.preventDefault();
      event.stopPropagation();
      this.dragging = { kind: 'ball', id: target.dataset.ball as TouchBallId };
      this.select(target.dataset.ball as TouchBallId);
      target.setPointerCapture?.(event.pointerId);
      return;
    }
    if (event.target === this.ghost) {
      event.preventDefault();
      event.stopPropagation();
      this.dragging = { kind: 'stick' };
      this.ghost.setPointerCapture?.(event.pointerId);
    }
  };

  private readonly onPointerMove = (event: PointerEvent): void => {
    if (!this.openFlag || this.dragging === null) return;
    event.preventDefault();
    const cx = Math.min(0.98, Math.max(0.02, event.clientX / window.innerWidth));
    const cy = Math.min(0.98, Math.max(0.02, event.clientY / window.innerHeight));
    if (this.dragging.kind === 'ball') {
      const ball = this.controls.layout.balls[this.dragging.id];
      ball.cx = cx;
      ball.cy = cy;
      this.controls.layout.preset = 'custom';
      this.controls.applyLayout();
    } else {
      this.controls.layout.stickCx = cx;
      this.controls.layout.stickCy = cy;
      this.placeGhost();
      this.controls.applyLayout();
    }
    this.commit();
  };

  private readonly onPointerUp = (event: PointerEvent): void => {
    if (this.dragging === null) return;
    event.preventDefault();
    this.dragging = null;
    this.commit();
  };
}

/** Browsers restored from a layout saved under a different orientation keep
 * editing usable; expose the loader for tests and diagnostics. */
export function currentTouchLayout(): TouchLayout {
  return loadLayout();
}
