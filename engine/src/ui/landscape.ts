/**
 * Landscape guidance (v1.5) — non-blocking.
 *
 * Boot used to `await` a portrait media query. That froze asset/shader loading
 * on narrow windows, split screen and foldables, so a desktop with a narrow
 * column could never start. Now:
 *
 *   - desktop / fine-pointer / non-touch  -> never shows anything;
 *   - wide touch devices (tablet landscape, split view) -> pass through;
 *   - only a genuinely small touch screen in portrait gets a dismissible strip
 *     with a one-tap fullscreen + `screen.orientation.lock('landscape')` button.
 *
 * The banner is a plain element with `hidden`, never a modal dialog: rotation
 * and the game loop stay live underneath ("继续游玩" always works).
 */
import { prefersTouch } from '../core/input/mode';

export interface LandscapeGuard {
  readonly orientation: MediaQueryList;
  /** True while the guidance strip is visible. */
  readonly blocking: boolean;
  dispose(): void;
}

/** Small-screen threshold: phones portrait (393x852, 412x915) qualify; a
 * 820px-wide tablet does not. */
const SMALL_TOUCH_MAX = 620;

export function landscapeOnly(): LandscapeGuard {
  const orientation = matchMedia('(orientation: landscape)');
  const notice = document.createElement('div');
  notice.className = 'rotate-notice';
  notice.hidden = true;
  notice.setAttribute('role', 'status');

  const icon = document.createElement('span');
  icon.setAttribute('aria-hidden', 'true');
  icon.textContent = '↻';
  const title = document.createElement('strong');
  title.textContent = '建议横屏游玩';
  const detail = document.createElement('p');
  detail.textContent = '旋转设备或点下方按钮全屏横屏；也可以直接继续。';
  const actions = document.createElement('div');
  actions.className = 'rotate-actions';

  const rotate = document.createElement('button');
  rotate.type = 'button';
  rotate.textContent = '全屏横屏';
  rotate.addEventListener('click', () => {
    void (async () => {
      try {
        if (!document.fullscreenElement) await document.documentElement.requestFullscreen({ navigationUI: 'hide' });
        // Screen Orientation API is optional; it can reject outside fullscreen.
        const lock = (screen.orientation as ScreenOrientation & { lock?: (o: string) => Promise<void> }).lock;
        if (typeof lock === 'function') await lock.call(screen.orientation, 'landscape');
      } catch { /* browser retains control; the banner already explains */ }
    })();
  });

  const dismiss = document.createElement('button');
  dismiss.type = 'button';
  dismiss.className = 'secondary';
  dismiss.textContent = '继续游玩';
  dismiss.addEventListener('click', () => { dismissed = true; update(); });

  actions.append(rotate, dismiss);
  notice.append(icon, title, detail, actions);
  document.body.append(notice);

  let dismissed = false;
  let visible = false;
  const update = (): void => {
    const shouldShow = !dismissed && !orientation.matches && prefersTouch() &&
      Math.min(window.innerWidth || 0, window.innerHeight || 0) <= SMALL_TOUCH_MAX;
    if (shouldShow === visible) return;
    visible = shouldShow;
    notice.hidden = !shouldShow;
    // A visible strip may not steal pointer lock or keyboard focus.
    if (shouldShow && document.pointerLockElement) document.exitPointerLock();
  };

  orientation.addEventListener('change', update);
  window.addEventListener('resize', update);
  update();

  return {
    orientation,
    get blocking() { return visible; },
    dispose(): void {
      orientation.removeEventListener('change', update);
      window.removeEventListener('resize', update);
      notice.remove();
    },
  };
}
