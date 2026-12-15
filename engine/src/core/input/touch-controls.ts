/**
 * On-screen touch controls (v1.5, 3-ball minimal core, 用户 2026-12-14 定稿):
 *   - left half: floating virtual stick (press anywhere to set the centre,
 *     release fades it out; an optional fixed mode keeps it anchored).
 *     The stick is analog: 轻推 = 慢走, 推满 = 奔跑 — `stickMagnitude` (0..1)
 *     exposes the deflection so the simulation can map it to speed.
 *     A zero-deflection, short press is forwarded as a world tap
 *     (`onWorldTap`) instead of swallowing the gesture.
 *   - right thumb: exactly three balls —
 *       挥击 (`swing`)  : merged 攻击+挖掘 primary. Short press / rapid taps
 *                         fire ONE swing that covers both the attack and dig
 *                         trigger paths (W26 同一次挥击同时打怪与拆方块):
 *                         both `attack` and `dig` counters bump once per press.
 *                         Hold = charge: 0.4s cue (`onChargeCue`, label 蓄力),
 *                         1.2s full (`onChargeFull`, label 蓄力完成), release
 *                         dispatches by tier (`swingReleaseTier`,
 *                         `takeAttackRelease`) — same semantics as HANDOFF
 *                         §5.2「持剑长按左键后松开」(回旋斩, 委托 #26).
 *       放置 / 使用 (`place`) : dynamic label driven by the held hotbar item
 *                         (`setHeldItem` + `placeUseKindFor`, 严格「放置优先」
 *                         判定, GOP 证据见 agent 日志 §2.9); pure weapon/tool
 *                         or empty slot = soft translucent disabled (不可点).
 *       跳跃 (`jump`).
 *     No interact ball (context capsules + world direct-tap), no mode ball
 *     (walk/fly is keyboard QA-only), no up/down place variant ball (Q/F and
 *     pad L1/R1 keep the direction variants).
 *   - layout positions/scales/opacity come from `touch-layout.ts` and persist
 *     per orientation; the editor (`touch-editor.ts`) drags these elements.
 *   - visual sizes are physical-size clamps (`ballVisualCss`:
 *     主键 clamp(58px, 14vmin, 72px) · 副键 clamp(44px, 10.5vmin, 56px) ·
 *     顶角图标 clamp(34px, 8vmin, 42px)); layout spacing keeps the 94/50 px
 *     footprints — the two are deliberately decoupled.
 *
 * The class names (`stick`, `touch-btn.action.*`, `touch-btn.jump`) are kept
 * because the existing Playwright touch receipts target them; the merged
 * swing ball keeps the legacy `touch-btn action attack` hook while its
 * `dataset.ball` is `swing`.
 */
import { TOUCH_ACTIONS, drainTouchActions, type TouchActionCounters, type TouchActionSource } from './touch-actions';
import { inputMode, onInputModeChange, type InputMode } from './mode';
import { shouldTreatAsTap } from './world-tap';
import { setPlaceUseKind, type PlaceUseKind } from '../../ui/hints';
import {
  applyBall, ballVisualCss, ballVisualSizePx, BALL_IDS, cornerVisualCss, loadLayout,
  type TouchBallId, type TouchLayout,
} from '../../ui/touch-layout';

const DEADZONE = 0.15;
const STICK_RADIUS = 56;
/** HANDOFF §5.2 / battle-data RULE[117]=40: charge cue at 0.4s. */
export const SWING_CUE_MS = 400;
/** HANDOFF §5.2 / battle-data RULE[118]=120: charge full at ~1.2s. */
export const SWING_FULL_MS = 1200;

/**
 * Diegetic soft-edge skin (终版 #2「去街机化柔边隐融质感」, console-to-touch-ux
 * §Principle 6 「Diegetic Soft-Edge Blending」): soft translucent fill +
 * feathered low-contrast hairline — no black/gold arcade rings; pressing
 * brightens gently (never a flash). Palette samples the `--dq-color-*` tokens
 * (console-skin.css, read-only): navy `#22262e` fill, gold `#a89544` hairline,
 * gold-bright `#e2c76a` press glow, text `#fdf6e3`.
 */
export const SOFT_SKIN = {
  /** Resting fill opacity — the 0.40–0.60 band from the skill. */
  restFillAlpha: 0.50,
  /** Pressed fill opacity — gentle brighten. */
  pressFillAlpha: 0.62,
  /** Feathered hairline opacity (low contrast edge, not a hard ring). */
  edgeAlpha: 0.28,
  /** Warm inner-glow opacity on press. */
  pressGlowAlpha: 0.38,
  /** Disabled fill opacity (plus element opacity ≤ 0.45 + grayscale). */
  disabledFillAlpha: 0.34,
} as const;

interface SoftSkinStyle {
  background: string;
  border: string;
  boxShadow: string;
  color: string;
  textShadow: string;
}

function softSkinStyle(pressed: boolean, disabled: boolean): SoftSkinStyle {
  const fillAlpha = disabled
    ? SOFT_SKIN.disabledFillAlpha
    : pressed ? SOFT_SKIN.pressFillAlpha : SOFT_SKIN.restFillAlpha;
  // 低对比羽化边：1px 发丝边 + 柔投影/内羽化（替代黑金硬环）。
  const shadow = disabled
    ? '0 0 8px rgba(21, 24, 30, 0.28), inset 0 0 8px rgba(168, 149, 68, 0.10)'
    : pressed
      ? `0 0 12px rgba(21, 24, 30, 0.30), inset 0 0 12px rgba(226, 199, 106, ${SOFT_SKIN.pressGlowAlpha})`
      : '0 0 10px rgba(21, 24, 30, 0.35), inset 0 0 10px rgba(168, 149, 68, 0.16)';
  return {
    background: `rgba(34, 38, 46, ${fillAlpha})`,
    border: `1px solid rgba(168, 149, 68, ${SOFT_SKIN.edgeAlpha})`,
    boxShadow: shadow,
    color: '#fdf6e3',
    textShadow: '0 1px 3px rgba(21, 24, 30, 0.85)',
  };
}

const LABEL: Record<TouchBallId, string> = {
  swing: '挥击', place: '放置', jump: '跳跃',
};
const ARIA: Record<TouchBallId, string> = {
  swing: '挥击（攻击与挖掘）', place: '放置方块', jump: '跳跃',
};

/**
 * Held-item facts for the dynamic 放置/使用 label, projected from the GOP
 * tables (`ItemAsset` / `ItemUseAsset`) via `ItemDefinition`:
 *   - `block`   = ItemUseAsset `_Block`
 *   - `bgPart`  = ItemUseAsset `_BGParts`
 *   - `action`  = the ItemUse action number — note the runtime feed currently
 *     passes `ItemDefinition.use`, which is the ItemUseAsset ROW INDEX
 *     (`_ItemUse`, e.g. 土 1001 → 301, こんぼう 301 → 1001), not `_Action`.
 *     `placeUseKindFor` tolerates both shapes (see its GOP kind-gate note).
 *   - `kind`    = ItemAsset `_Kind`     (14 = 設計図/壁画)
 *   - `category`= ItemAsset `_Category` (10 = アイテムカテゴリ：ブロック)
 */
export interface PlaceItemFacts {
  id: number;
  block: number;
  bgPart: number;
  action: number;
  kind: number;
  category: number;
}

export interface StickVector {
  /** Forward/right axes in [-1, 1] (screen Y grows downwards). */
  x: number;
  y: number;
  /** Analog deflection in [0, 1]: 0 inside the deadzone, 1 at/after full push. */
  magnitude: number;
}

/**
 * Pure stick maths (screen drag in px → axes + magnitude). `magnitude` is
 * monotonic in drag distance: 0 below the deadzone, then linear up to 1 at
 * STICK_RADIUS, clamped beyond. The simulation maps it to walk→run speed.
 */
export function stickVector(dxPx: number, dyPx: number, radius = STICK_RADIUS): StickVector {
  let x = dxPx / radius || 0;
  let y = -dyPx / radius || 0; // screen Y grows downwards; forward is positive (`|| 0` kills -0)
  const length = Math.hypot(x, y);
  if (length > 1) {
    x /= length;
    y /= length;
    return { x, y, magnitude: 1 };
  }
  if (length < DEADZONE) return { x: 0, y: 0, magnitude: 0 };
  return { x, y, magnitude: length };
}

/** GOP `_Kind` values that carry ItemUse actions (consumables/tools-to-use). */
const CONSUMABLE_KINDS: ReadonlySet<number> = new Set([9, 10, 13]);

/**
 * Dynamic button classification (严格「放置优先」判定, 终版 #2 修正;
 * 判定口径见 agent 日志 §2.9, GOP 全量 1074 行扫描 A 证据):
 *
 *   1. 放置 — anything that places a target: ItemUseAsset `_Block`/`_BGParts`
 *      > 0, or `_Kind`=14 設計図/壁画 (蓝图, 用户 2026-12-14 口径), or
 *      `_Category`=10 アイテムカテゴリ：ブロック. An item with BOTH a
 *      placement target and an action (土 1001: block 2 + action 301) is
 *      放置 — the action branch can never win first.
 *   2. 使用 — a real consumable action (`ItemUseAsset._Action > 0`) on a
 *      consumable kind (药草/食物/圣水/奇美拉之羽/炸弹/水桶/耙子等).
 *   3. none — 纯武器/工具/防具/素材/贵重品/空格子: softly muted, not tappable.
 *
 * The kind gate (`CONSUMABLE_KINDS`) is GOP-verified, not a guess: across all
 * 1074 `ItemAsset` rows the items whose use row carries `_Action > 0` are
 * exactly `_Kind` 9/10/13, while weapon kinds 1/2/3/5, armor kinds 6/11 and
 * key-item kind 0 never carry one. It also makes the classifier robust to the
 * runtime feed shape: `ItemDefinition.use` is the ItemUseAsset row index
 * (`_ItemUse`, e.g. こんぼう 301 → 1001), NOT the `_Action` value — so a naive
 * `action > 0` test misread every pure weapon as 「使用」 (64 rows).
 */
export function placeUseKindFor(facts: PlaceItemFacts | null | undefined): PlaceUseKind {
  if (facts === null || facts === undefined) return 'none';
  // 1. 放置优先 (place wins over any action).
  if (facts.block > 0 || facts.bgPart > 0) return 'place';
  if (facts.kind === 14) return 'place';
  if (facts.category === 10) return 'place';
  // 2. 使用 only on consumable kinds with a real action (see note above).
  if (facts.action > 0 && CONSUMABLE_KINDS.has(facts.kind)) return 'use';
  // 3. 纯武器/工具/空槽 → disabled.
  return 'none';
}

export class TouchControls implements TouchActionSource {
  moveX = 0;
  moveY = 0;
  /** Analog stick deflection 0..1 (轻推慢走 → 推满奔跑); 0 when released. */
  stickMagnitude = 0;
  layout: TouchLayout;

  onCustomize: (() => void) | null = null;
  /** Zero-deflection stick presses are world taps (left-half direct-tap). */
  onWorldTap: ((x: number, y: number) => void) | null = null;
  /** Fires at SWING_CUE_MS while the swing ball is held (0.4s 蓄力提示). */
  onChargeCue: (() => void) | null = null;
  /** Fires at SWING_FULL_MS while the swing ball is held (1.2s 蓄满). */
  onChargeFull: (() => void) | null = null;

  private readonly root: HTMLElement;
  private readonly zone: HTMLElement;
  private readonly stick: HTMLElement;
  private readonly knob: HTMLElement;
  private readonly buttons = {} as Record<TouchBallId, HTMLButtonElement>;
  private readonly extra: HTMLButtonElement[] = [];

  private editing = false;
  private combatLayerVisible = true;
  private activePointer: number | null = null;
  private centerX = 0;
  private centerY = 0;
  private downX = 0;
  private downY = 0;
  private downTime = 0;
  private hideTimer = 0;

  private jumpCount = 0;
  private toggleCount = 0;
  private activity = 0;
  private readonly actionCounts: TouchActionCounters = { dig: 0, place: 0, attack: 0, interact: 0 };

  // Swing charge state machine (timers drive the tiers — no wall clock).
  private swingHeld = false;
  private swingPointerId: number | null = null;
  private swingTier: 0 | 1 | 2 = 0;
  private swingTierAtRelease: 0 | 1 | 2 = 0;
  private swingReleaseQueued = false;
  private swingCueTimer = 0;
  private swingFullTimer = 0;

  /** Held-state mirror for the continuous attack/charge path (InputManager). */
  private swingHeldFlag = false;

  private heldFacts: PlaceItemFacts | null = null;
  private placeKind: PlaceUseKind = 'place';
  /** Buttons currently pressed (soft-skin brighten state). */
  private readonly pressedButtons = new Set<HTMLButtonElement>();

  private readonly onStickDown = (event: PointerEvent): void => {
    if (this.editing) return;
    event.preventDefault();
    this.activity = Math.min(this.activity + 1, 8);
    if (this.activePointer !== null) return;
    window.clearTimeout(this.hideTimer);
    this.activePointer = event.pointerId;
    this.downX = event.clientX;
    this.downY = event.clientY;
    this.downTime = Date.now();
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
    // Stage 3F: a zero-deflection quick press is a world tap, not movement.
    const tap = shouldTreatAsTap(event.clientX - this.downX, event.clientY - this.downY, Date.now() - this.downTime);
    this.endStick(event);
    if (tap) this.onWorldTap?.(event.clientX, event.clientY);
  };

  private readonly onStickCancel = (event: PointerEvent): void => {
    if (event.pointerId !== this.activePointer) return;
    this.endStick(event);
  };

  private endStick(event: PointerEvent): void {
    this.activePointer = null;
    this.moveX = 0;
    this.moveY = 0;
    this.stickMagnitude = 0;
    this.knob.style.transform = 'translate(-50%, -50%)';
    if (this.zone.hasPointerCapture(event.pointerId)) this.zone.releasePointerCapture(event.pointerId);
    if (this.layout.stickMode === 'floating') {
      this.hideTimer = window.setTimeout(() => this.stick.classList.remove('active'), 220);
    }
  }

  private actionHandler(id: TouchBallId) {
    return (event: PointerEvent): void => {
      if (this.editing) return;
      event.preventDefault();
      event.stopPropagation();
      if (id === 'swing') return this.swingDown(event);
      if (id === 'place' && this.placeKind === 'none') return; // 置灰不可点
      this.activity = Math.min(this.activity + 1, 8);
      if (document.pointerLockElement !== null) document.exitPointerLock?.();
      if (id === 'jump') this.jumpCount++;
      else this.actionCounts.place++;
    };
  }

  /** 挥击 press: one swing covers attack + dig (W26), then hold starts charging. */
  private swingDown(event: PointerEvent): void {
    if (this.swingHeld) return;
    this.activity = Math.min(this.activity + 1, 8);
    if (document.pointerLockElement !== null) document.exitPointerLock?.();
    // 短按/连敲 = 挥击：attack 与 dig 的触发路径各走一次。长按也同样先挥
    // （与鼠标左键按下即挥、按住蓄力、松开发动一致，HANDOFF §5.2）。
    this.actionCounts.attack++;
    this.actionCounts.dig++;
    this.swingHeld = true;
    this.swingHeldFlag = true;
    this.swingTier = 0;
    this.swingPointerId = event.pointerId;
    this.buttons.swing.setPointerCapture?.(event.pointerId);
    window.clearTimeout(this.swingCueTimer);
    window.clearTimeout(this.swingFullTimer);
    this.swingCueTimer = window.setTimeout(() => {
      if (!this.swingHeld) return;
      this.swingTier = 1;
      this.setSwingLabel('蓄力');
      this.onChargeCue?.();
    }, SWING_CUE_MS);
    this.swingFullTimer = window.setTimeout(() => {
      if (!this.swingHeld) return;
      this.swingTier = 2;
      this.setSwingLabel('蓄力完成');
      this.onChargeFull?.();
    }, SWING_FULL_MS);
  }

  private swingUp(dispatch: boolean): void {
    if (!this.swingHeld) return;
    window.clearTimeout(this.swingCueTimer);
    window.clearTimeout(this.swingFullTimer);
    this.swingHeld = false;
    this.swingHeldFlag = false;
    this.swingTierAtRelease = this.swingTier;
    this.swingTier = 0;
    if (dispatch) this.swingReleaseQueued = true;
    this.setSwingLabel(LABEL.swing);
    const pointer = this.swingPointerId;
    this.swingPointerId = null;
    if (pointer !== null && this.buttons.swing.hasPointerCapture?.(pointer) === true) {
      this.buttons.swing.releasePointerCapture?.(pointer);
    }
  }

  private setSwingLabel(text: string): void {
    const button = this.buttons.swing;
    if (button.textContent !== text) button.textContent = text;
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
      // The merged swing keeps the legacy `action attack` hook for QA
      // selectors; `dataset.ball` carries the real id.
      button.className = id === 'swing'
        ? 'touch-btn action attack primary'
        : id === 'jump' ? 'touch-btn jump' : `touch-btn action ${id}`;
      button.dataset.ball = id;
      button.textContent = LABEL[id];
      button.setAttribute('aria-label', ARIA[id]);
      this.buttons[id] = button;
      // 终版 #2 柔边隐融质感：行内软皮肤覆盖 styles.css 的黑金硬环（styles.css 不动）。
      this.applySkin(button);
      this.wirePressSkin(button);
      button.addEventListener('pointerdown', this.actionHandler(id));
      if (id === 'swing') {
        button.addEventListener('pointerup', () => this.swingUp(true));
        button.addEventListener('pointercancel', () => this.swingUp(false));
      }
    }

    const customize = document.createElement('button');
    customize.type = 'button';
    customize.className = 'touch-btn customize';
    customize.textContent = '键位';
    customize.setAttribute('aria-label', 'Customize touch layout');
    this.applySkin(customize);
    this.wirePressSkin(customize);
    customize.addEventListener('click', (event) => {
      event.preventDefault();
      this.onCustomize?.();
    });
    this.extra.push(customize);

    if (document.fullscreenEnabled) {
      const expand = document.createElement('button');
      expand.className = 'touch-btn expand';
      expand.textContent = '全屏';
      this.applySkin(expand);
      this.wirePressSkin(expand);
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
    this.zone.addEventListener('pointercancel', this.onStickCancel);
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

  /**
   * Stage 3F 需求 3：弹窗/对白/背包/制作/装备/地图/委托/蓝图/设置/标题等
   * 非战斗态 100% 隐藏触控战斗层（摇杆 + 右侧球，零遮挡）。菜单的
   * `menuOpen` 聚合源每帧喂进来；编辑器打开时必须保持可见（可拖球）。
   * 用行内 display 覆盖 `.touch-ui` 的类选择器，styles.css 不动。
   */
  setCombatLayerVisible(visible: boolean): void {
    if (this.combatLayerVisible === visible) return;
    this.combatLayerVisible = visible;
    if (!visible) {
      this.root.style.display = 'none';
      this.activePointer = null;
      this.moveX = this.moveY = 0;
      this.stickMagnitude = 0;
      this.knob.style.transform = 'translate(-50%, -50%)';
      this.stick.classList.remove('active');
    } else {
      this.root.style.removeProperty('display');
    }
  }

  get isCombatLayerVisible(): boolean {
    return this.combatLayerVisible;
  }

  /** Held hotbar item → dynamic 放置/使用 label (null = empty slot = disabled). */
  setHeldItem(facts: PlaceItemFacts | null): void {
    this.heldFacts = facts;
    this.placeKind = placeUseKindFor(facts);
    const button = this.buttons.place;
    const enabled = this.placeKind !== 'none';
    const label = this.placeKind === 'use' ? '使用' : '放置';
    if (button.textContent !== label) button.textContent = label;
    button.setAttribute('aria-label', this.placeKind === 'use' ? '使用道具' : '放置方块');
    // 柔和半透明置灰不可点（fake DOM 也同步 disabled 标志）。
    button.disabled = !enabled;
    button.setAttribute('aria-disabled', String(!enabled));
    setPlaceUseKind(this.placeKind);
    this.applyLayout();
  }

  /** Current dynamic label kind (place / use / none). */
  get placeUse(): PlaceUseKind {
    return this.placeKind;
  }

  /** Held-item snapshot (tests/diagnostics). */
  get heldItem(): PlaceItemFacts | null {
    return this.heldFacts;
  }

  /**
   * Soft-edge skin (终版 #2): translucent fill 0.40–0.60 + feathered hairline,
   * gentle brighten on press. Inline over styles.css (no stylesheet edits).
   */
  private applySkin(button: HTMLButtonElement): void {
    const disabled = button === this.buttons.place && this.placeKind === 'none';
    const skin = softSkinStyle(this.pressedButtons.has(button), disabled);
    button.style.background = skin.background;
    button.style.border = skin.border;
    button.style.boxShadow = skin.boxShadow;
    button.style.color = skin.color;
    button.style.textShadow = skin.textShadow;
  }

  /** Press-state wiring shared by the balls and the corner icons. */
  private wirePressSkin(button: HTMLButtonElement): void {
    const on = (): void => {
      if (button === this.buttons.place && this.placeKind === 'none') return; // 置灰不可点
      this.pressedButtons.add(button);
      this.applySkin(button);
    };
    const off = (): void => {
      this.pressedButtons.delete(button);
      this.applySkin(button);
    };
    button.addEventListener('pointerdown', on);
    button.addEventListener('pointerup', off);
    button.addEventListener('pointercancel', off);
    button.addEventListener('pointerleave', off);
  }

  /** Applies persisted positions to the live elements. */
  applyLayout(layout: TouchLayout = this.layout): void {
    this.layout = layout;
    const w = window.innerWidth;
    const h = window.innerHeight;
    const vmin = Math.min(w, h);
    for (const id of BALL_IDS) {
      const ball = applyBall(layout.balls[id]);
      const element = this.buttons[id];
      // 视觉尺寸 = 物理 clamp（与 94/50 占位解耦）：主键 clamp(58px,14vmin,72px)，
      // 副键 clamp(44px,10.5vmin,56px)；scale 只缩放首选项，上下限绝对。
      const css = ballVisualCss(id, ball.scale);
      element.style.left = `${(ball.cx * w).toFixed(1)}px`;
      element.style.top = `${(ball.cy * h).toFixed(1)}px`;
      element.style.width = css;
      element.style.height = css;
      const visual = ballVisualSizePx(id, ball.scale, vmin);
      element.style.fontSize = `${Math.max(10, visual * 0.19).toFixed(1)}px`;
      if (id === 'place' && this.placeKind === 'none') {
        element.style.opacity = Math.min(0.45, ball.opacity).toFixed(2);
        element.style.filter = 'grayscale(0.7)';
      } else {
        element.style.opacity = ball.opacity.toFixed(2);
        element.style.filter = '';
      }
      element.style.setProperty('--ball-scale', ball.scale.toFixed(3));
      this.applySkin(element);
    }
    // 顶角图标 clamp(34px, 8vmin, 42px) 同柔边质感。
    const corner = cornerVisualCss();
    for (const button of this.extra) {
      button.style.width = corner;
      button.style.height = corner;
      this.applySkin(button);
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
      this.stickMagnitude = 0;
      this.stick.classList.remove('active');
    } else {
      this.followInputMode(inputMode());
    }
  }

  /** Kept for main.ts compatibility; the mode ball left the resident arc. */
  setModeLabel(_mode: 'walk' | 'fly'): void {
    // no-op (Stage 3F): walk/fly toggle stays on keyboard F / QA helpers only.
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

  /** Kept for InputManager compatibility; no resident mode ball taps it. */
  consumeToggle(): boolean {
    if (this.toggleCount === 0) return false;
    this.toggleCount--;
    return true;
  }

  /**
   * True while the swing ball is held — feeds the continuous attack/charge
   * path (`InputManager.attackHeld`, 网关补丁见 agent 日志).
   */
  get attackHeld(): boolean {
    return this.swingHeldFlag;
  }

  /** Consumes one swing release (charge dispatch edge, mouse-parity). */
  takeAttackRelease(): boolean {
    if (!this.swingReleaseQueued) return false;
    this.swingReleaseQueued = false;
    return true;
  }

  /**
   * Charge tier of the most recent swing release: 0 = tap (<0.4s),
   * 1 = cue shown (0.4–1.2s), 2 = full (≥1.2s). 松开按蓄力档位触发.
   */
  get swingReleaseTier(): 0 | 1 | 2 {
    return this.swingTierAtRelease;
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
    this.stickMagnitude = 0;
    this.knob.style.transform = 'translate(-50%, -50%)';
    this.stick.classList.remove('active');
    this.swingUp(false);
    this.swingTierAtRelease = 0;
    this.swingReleaseQueued = false;
    this.drain();
  }

  dispose(): void {
    this.zone.removeEventListener('pointerdown', this.onStickDown);
    this.zone.removeEventListener('pointermove', this.onStickMove);
    this.zone.removeEventListener('pointerup', this.onStickUp);
    this.zone.removeEventListener('pointercancel', this.onStickCancel);
    window.clearTimeout(this.swingCueTimer);
    window.clearTimeout(this.swingFullTimer);
    this.root.replaceChildren();
  }

  private showStickAt(x: number, y: number): void {
    this.stick.style.left = `${x.toFixed(1)}px`;
    this.stick.style.top = `${y.toFixed(1)}px`;
    this.stick.classList.add('active');
  }

  private updateVector(clientX: number, clientY: number): void {
    const vector = stickVector(clientX - this.centerX, clientY - this.centerY);
    this.moveX = vector.x;
    this.moveY = vector.y;
    this.stickMagnitude = vector.magnitude;

    const px = vector.x * STICK_RADIUS * 0.62;
    const py = -vector.y * STICK_RADIUS * 0.62;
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
