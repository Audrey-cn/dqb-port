import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { capsuleIcon, MAX_CAPSULES, TouchCapsules, type TouchCapsuleItem } from '../src/ui/touch-capsules';
import {
  placeUseKindFor, SOFT_SKIN, SWING_CUE_MS, SWING_FULL_MS, TouchControls, stickVector,
  type PlaceItemFacts,
} from '../src/core/input/touch-controls';
import { currentPlaceUseKind, hint, hintLabel, setPlaceUseKind } from '../src/ui/hints';
import { BALL_IDS } from '../src/ui/touch-layout';

/* Minimal DOM stand-in (vitest runs node, no jsdom). Only what the touch
 * modules use: createElement, classList, style, dataset, append/remove. */
interface FakeStyle {
  setProperty(name: string, value: string): void;
  removeProperty(name: string): void;
  [key: string]: unknown;
}

function createStyle(): FakeStyle {
  const style: FakeStyle = {
    setProperty(name: string, value: string): void { style[name] = value; },
    removeProperty(name: string): void { delete style[name]; },
  };
  return style;
}

class FakeElement extends EventTarget {
  readonly tagName: string;
  ownerDocument: FakeDocument;
  textContent = '';
  type = '';
  hidden = false;
  disabled = false;
  dataset: Record<string, string> = {};
  readonly style: FakeStyle = createStyle();
  readonly children: FakeElement[] = [];
  private parent: FakeElement | null = null;
  private readonly classes = new Set<string>();
  private readonly attrs = new Map<string, string>();

  readonly classList = {
    add: (...names: string[]): void => { for (const n of names) this.classes.add(n); },
    remove: (...names: string[]): void => { for (const n of names) this.classes.delete(n); },
    toggle: (name: string, force?: boolean): boolean => {
      const on = force ?? !this.classes.has(name);
      if (on) this.classes.add(name); else this.classes.delete(name);
      return on;
    },
    contains: (name: string): boolean => this.classes.has(name),
  };

  constructor(tagName: string, ownerDocument: FakeDocument) {
    super();
    this.tagName = tagName;
    this.ownerDocument = ownerDocument;
  }

  get className(): string { return [...this.classes].join(' '); }
  set className(value: string) {
    this.classes.clear();
    for (const name of value.split(/\s+/)) if (name) this.classes.add(name);
  }

  append(...nodes: FakeElement[]): void {
    for (const node of nodes) {
      node.parent = this;
      this.children.push(node);
    }
  }

  appendChild(node: FakeElement): FakeElement {
    this.append(node);
    return node;
  }

  replaceChildren(...nodes: FakeElement[]): void {
    for (const child of this.children) child.parent = null;
    this.children.length = 0;
    this.append(...nodes);
  }

  remove(): void {
    if (this.parent === null) return;
    const index = this.parent.children.indexOf(this);
    if (index >= 0) this.parent.children.splice(index, 1);
    this.parent = null;
  }

  setAttribute(name: string, value: string): void { this.attrs.set(name, value); }
  getAttribute(name: string): string | null { return this.attrs.get(name) ?? null; }
  setPointerCapture(): void { /* no-op */ }
  hasPointerCapture(): boolean { return true; }
  releasePointerCapture(): void { /* no-op */ }
}

class FakeDocument extends EventTarget {
  pointerLockElement: FakeElement | null = null;
  readonly fullscreenEnabled = false;
  readonly documentElement = { requestFullscreen: async () => {} };
  createElement(tagName: string): FakeElement { return new FakeElement(tagName, this); }
  exitPointerLock(): void { /* no-op */ }
}

function setupDom(): FakeDocument {
  const doc = new FakeDocument();
  const win = Object.assign(new EventTarget(), {
    innerWidth: 852,
    innerHeight: 393,
    matchMedia: () => ({ matches: false }),
    setTimeout: (fn: () => void, ms: number) => globalThis.setTimeout(fn, ms),
    clearTimeout: (id: ReturnType<typeof setTimeout>) => globalThis.clearTimeout(id),
  });
  vi.stubGlobal('window', win);
  vi.stubGlobal('document', doc);
  vi.stubGlobal('navigator', { maxTouchPoints: 0 });
  return doc;
}

function capsule(id: string, text: string, seen: string[]): TouchCapsuleItem {
  return { id, text, run: () => { seen.push(id); } };
}

describe('TouchCapsules (triggered context pills)', () => {
  let doc: FakeDocument;
  let host: FakeElement;
  let capsules: TouchCapsules;

  beforeEach(() => {
    vi.useFakeTimers();
    doc = setupDom();
    host = doc.createElement('div');
    capsules = new TouchCapsules();
    capsules.mount(host as unknown as HTMLElement);
  });

  afterEach(() => {
    capsules.destroy();
    vi.unstubAllGlobals();
    vi.useRealTimers();
  });

  function layer(): FakeElement {
    return host.children.find((child) => child.classList.contains('touch-capsules'))!;
  }

  function pills(): FakeElement[] {
    return layer().children.filter((child) => child.classList.contains('touch-capsule'));
  }

  it('update([]) removes every capsule (走开自动消失)', () => {
    capsules.update([capsule('a', '开门', []), capsule('b', '交谈', [])]);
    expect(pills()).toHaveLength(2);
    capsules.update([]);
    expect(pills()).toHaveLength(0);
    expect(layer().style.display).toBe('none');
  });

  it('renders at most two capsules even when fed more', () => {
    capsules.update([capsule('a', '开门', []), capsule('b', '交谈', []), capsule('c', '制作', [])]);
    expect(MAX_CAPSULES).toBe(2);
    expect(pills()).toHaveLength(2);
    expect(pills().map((pill) => pill.dataset.capsule)).toEqual(['a', 'b']);
  });

  it('tapping a capsule runs its action', () => {
    const seen: string[] = [];
    capsules.update([capsule('talk', '与毕芭交谈', seen)]);
    pills()[0].dispatchEvent(new Event('click'));
    expect(seen).toEqual(['talk']);
  });

  it('shows icon + text and infers the glyph from the prompt text', () => {
    capsules.update([{ id: 'door', text: '开门', run: () => {} }]);
    const [pill] = pills();
    const [icon, label] = pill.children;
    expect(icon.textContent).toBe('🚪');
    expect(label.textContent).toBe('开门');
    capsules.update([{ id: 'talk', text: '与毕芭交谈', icon: '💬', run: () => {} }]);
    expect(pills()[0].children[0].textContent).toBe('💬');
  });

  it('capsuleIcon sniffs the interaction kind', () => {
    expect(capsuleIcon('开门')).toBe('🚪');
    expect(capsuleIcon('使用石切台')).toBe('🔨');
    expect(capsuleIcon('与毕芭交谈')).toBe('💬');
    expect(capsuleIcon('打开宝箱')).toBe('📦');
    expect(capsuleIcon('穿过旅行之门')).toBe('🌀');
    expect(capsuleIcon('未知道具')).toBe('💬');
  });
});

describe('TouchControls minimal core (Stage 3F)', () => {
  let doc: FakeDocument;
  let root: FakeElement;
  let controls: TouchControls;

  beforeEach(() => {
    vi.useFakeTimers();
    doc = setupDom();
    root = doc.createElement('div');
    controls = new TouchControls(root as unknown as HTMLElement);
  });

  afterEach(() => {
    controls.dispose();
    vi.unstubAllGlobals();
    vi.useRealTimers();
  });

  function zone(): FakeElement {
    return root.children.find((child) => child.classList.contains('stick-zone'))!;
  }

  function ball(id: string): FakeElement | undefined {
    return root.children.find((child) => child.dataset.ball === id);
  }

  function fire(target: FakeElement, type: string, pointerId: number, x: number, y: number): void {
    target.dispatchEvent(Object.assign(new Event(type), { pointerId, clientX: x, clientY: y }));
  }

  it('keeps only the three resident balls (挥击 / 放置·使用 / 跳跃, 零多余按钮)', () => {
    const ids = root.children.map((child) => child.dataset.ball).filter(Boolean);
    expect(ids).toEqual([...BALL_IDS]);
    expect(BALL_IDS).toHaveLength(3);
    expect(ball('interact')).toBeUndefined();
    expect(ball('mode')).toBeUndefined();
    expect(ball('attack')).toBeUndefined(); // merged into swing
    expect(ball('dig')).toBeUndefined();    // merged into swing
    expect(ball('swing')!.textContent).toBe('挥击');
    expect(ball('place')!.textContent).toBe('放置');
    expect(ball('jump')!.textContent).toBe('跳跃');
    // The merged swing keeps the legacy QA class hook.
    expect(ball('swing')!.className).toContain('action attack');
    expect(ball('swing')!.dataset.ball).toBe('swing');
  });

  it('stickMagnitude grows monotonically with drag distance and resets on release', () => {
    const magnitudes: number[] = [];
    fire(zone(), 'pointerdown', 7, 100, 300);
    for (const dx of [4, 10, 22, 40, 56, 80]) {
      fire(zone(), 'pointermove', 7, 100 + dx, 300);
      magnitudes.push(controls.stickMagnitude);
    }
    for (let i = 1; i < magnitudes.length; i++) {
      expect(magnitudes[i], `step ${i}`).toBeGreaterThanOrEqual(magnitudes[i - 1]);
    }
    expect(magnitudes[0]).toBe(0); // 4px stays inside the deadzone
    expect(magnitudes[magnitudes.length - 1]).toBe(1); // clamped at full push
    expect(controls.moveX).toBeCloseTo(1, 5);
    fire(zone(), 'pointerup', 7, 180, 300);
    expect(controls.stickMagnitude).toBe(0);
    expect(controls.moveX).toBe(0);
    expect(controls.moveY).toBe(0);
  });

  it('stickVector is pure and deadzoned', () => {
    expect(stickVector(0, 0)).toEqual({ x: 0, y: 0, magnitude: 0 });
    expect(stickVector(56, 0)).toEqual({ x: 1, y: 0, magnitude: 1 });
    expect(stickVector(0, -28).magnitude).toBeCloseTo(0.5, 5); // screen up = forward
    expect(stickVector(560, 0).x).toBe(1);
  });

  it('forwards zero-deflection presses as world taps, not drags', () => {
    const taps: number[][] = [];
    controls.onWorldTap = (x, y) => taps.push([x, y]);
    fire(zone(), 'pointerdown', 3, 220, 300);
    fire(zone(), 'pointerup', 3, 221, 301);
    expect(taps).toEqual([[221, 301]]);
    fire(zone(), 'pointerdown', 3, 220, 300);
    fire(zone(), 'pointermove', 3, 320, 300);
    fire(zone(), 'pointerup', 3, 320, 300);
    expect(taps).toHaveLength(1); // drag belongs to the camera
  });

  it('setCombatLayerVisible hides the whole layer and stops movement', () => {
    fire(zone(), 'pointerdown', 9, 100, 300);
    fire(zone(), 'pointermove', 9, 140, 300);
    expect(controls.stickMagnitude).toBeGreaterThan(0);
    controls.setCombatLayerVisible(false);
    expect(root.style.display).toBe('none');
    expect(controls.stickMagnitude).toBe(0);
    expect(controls.moveX).toBe(0);
    expect(root.children.map((child) => child.dataset.ball).filter(Boolean)).toHaveLength(3); // still mounted, just hidden
    controls.setCombatLayerVisible(true);
    expect(root.style.display).toBeUndefined();
  });
});

/* GOP 投影的假物品表样本（值取自 pipeline/out/data/gop/ItemAsset.json +
 * ItemUseAsset.json 真实行，见 agent 日志 §2.9）。 */
const GOP_SAMPLES: Record<string, PlaceItemFacts> = {
  dirt: { id: 1001, block: 2, bgPart: 0, action: 2, kind: 7, category: 10 },       // 土：_Block 2
  flowerSeed: { id: 703, block: 0, bgPart: 6, action: 9, kind: 0, category: 0 },   // 花の種：_BGParts 6
  blueprint: { id: 1521, block: 0, bgPart: 0, action: 0, kind: 14, category: 23 }, // 設計図1-1：_Kind 14
  infiniteDirt: { id: 1934, block: 0, bgPart: 0, action: 0, kind: 0, category: 10 }, // 無限・土：_Category 10
  herb: { id: 1, block: 0, bgPart: 0, action: 61, kind: 9, category: 1 },          // やくそう：_Action 61
  acorn: { id: 101, block: 0, bgPart: 0, action: 48, kind: 9, category: 23 },      // どんぐり（MEALS）：_Action 48
  holyWater: { id: 9, block: 0, bgPart: 0, action: 32, kind: 9, category: 1 },     // せいすい：_Action 32
  chimeraWing: { id: 11, block: 0, bgPart: 0, action: 3, kind: 9, category: 1 },   // キメラのつばさ：_Action 3
  stoneShot: { id: 20, block: 0, bgPart: 0, action: 16, kind: 9, category: 1 },    // 石つぶて（投掷/炸弹类）：_Action 16
  club: { id: 301, block: 0, bgPart: 0, action: 0, kind: 1, category: 4 },         // こんぼう：纯武器
  stone: { id: 404, block: 0, bgPart: 0, action: 0, kind: 0, category: 18 },       // 石材：素材
};

describe('dynamic 放置/使用 label (held-item driven)', () => {
  let doc: FakeDocument;
  let root: FakeElement;
  let controls: TouchControls;

  beforeEach(() => {
    vi.useFakeTimers();
    doc = setupDom();
    root = doc.createElement('div');
    controls = new TouchControls(root as unknown as HTMLElement);
    setPlaceUseKind('place');
  });

  afterEach(() => {
    controls.dispose();
    setPlaceUseKind('place');
    vi.unstubAllGlobals();
    vi.useRealTimers();
  });

  function ball(id: string): FakeElement {
    return root.children.find((child) => child.dataset.ball === id)!;
  }

  function fire(target: FakeElement, type: string, pointerId: number, x = 10, y = 10): void {
    target.dispatchEvent(Object.assign(new Event(type), { pointerId, clientX: x, clientY: y }));
  }

  it('placeUseKindFor classifies GOP sample items (A 原数据证据)', () => {
    expect(placeUseKindFor(GOP_SAMPLES.dirt)).toBe('place');
    expect(placeUseKindFor(GOP_SAMPLES.flowerSeed)).toBe('place');
    expect(placeUseKindFor(GOP_SAMPLES.blueprint)).toBe('place');
    expect(placeUseKindFor(GOP_SAMPLES.infiniteDirt)).toBe('place');
    expect(placeUseKindFor(GOP_SAMPLES.herb)).toBe('use');
    expect(placeUseKindFor(GOP_SAMPLES.acorn)).toBe('use');
    expect(placeUseKindFor(GOP_SAMPLES.holyWater)).toBe('use');
    expect(placeUseKindFor(GOP_SAMPLES.chimeraWing)).toBe('use');
    expect(placeUseKindFor(GOP_SAMPLES.stoneShot)).toBe('use');
    expect(placeUseKindFor(GOP_SAMPLES.club)).toBe('none');   // 纯武器
    expect(placeUseKindFor(GOP_SAMPLES.stone)).toBe('none');  // 素材
    expect(placeUseKindFor(null)).toBe('none');               // 空格子
  });

  it('严格「放置优先」判定（终版 #2 用户点名样本，含 runtime 行号喂入形态）', () => {
    // 用户 2026-12-14 任务书样本口径：
    // 土 1001 (block:2, action:301) → 放置（有放置目标时绝不能被 action>0 抢先判 使用）
    expect(placeUseKindFor({
      id: 1001, block: 2, bgPart: 0, action: 301, kind: 7, category: 10,
    })).toBe('place');
    // やくそう 1 (action:61) → 使用；聖水 9 (action:32) → 使用
    expect(placeUseKindFor({
      id: 1, block: 0, bgPart: 0, action: 61, kind: 9, category: 1,
    })).toBe('use');
    expect(placeUseKindFor({
      id: 9, block: 0, bgPart: 0, action: 32, kind: 9, category: 1,
    })).toBe('use');
    // こんぼう 301 (纯武器) → disabled；两种喂入形态都要成立：
    // (a) 真 _Action=0；(b) runtime `ItemDefinition.use`=ItemUse 行号 1001（>0）。
    expect(placeUseKindFor({
      id: 301, block: 0, bgPart: 0, action: 0, kind: 1, category: 4,
    })).toBe('none');
    expect(placeUseKindFor({
      id: 301, block: 0, bgPart: 0, action: 1001, kind: 1, category: 4,
    })).toBe('none');
    // null → disabled（空槽）
    expect(placeUseKindFor(null)).toBe('none');
    // 行号残留防御：无 _Action 的关键道具（ウェーブカプセル 100，kind 0）也不得显示 使用。
    expect(placeUseKindFor({
      id: 100, block: 0, bgPart: 0, action: 100, kind: 0, category: 18,
    })).toBe('none');
  });

  it('runtime 行号喂入（ItemDefinition.use=_ItemUse 行号）不误判武器为 使用', () => {
    // play.ts refreshHotbar 喂的是 `action: def.use`（ItemUse 行号）：剑/斧/杖
    // 的行号都是 1001。旧 `action > 0` 逻辑会把全部纯武器显示成「使用」。
    const runtimeFeed: PlaceItemFacts[] = [
      { id: 301, block: 0, bgPart: 0, action: 1001, kind: 1, category: 4 },  // こんぼう
      { id: 302, block: 0, bgPart: 0, action: 1001, kind: 1, category: 4 },  // どうのつるぎ
      { id: 316, block: 0, bgPart: 0, action: 1001, kind: 2, category: 5 },  // おおきづち（工具）
      { id: 1601, block: 0, bgPart: 0, action: 1001, kind: 6, category: 6 }, // ロロンドの服（防具）
    ];
    for (const facts of runtimeFeed) {
      expect(placeUseKindFor(facts), `item ${facts.id}`).toBe('none');
    }
    // 真消耗品的行号喂入仍判 使用（行号 1/9 所在物品 kind 9 ∈ 消耗品 kinds）。
    expect(placeUseKindFor({
      id: 1, block: 0, bgPart: 0, action: 1, kind: 9, category: 1,
    })).toBe('use');
    expect(placeUseKindFor({
      id: 9, block: 0, bgPart: 0, action: 9, kind: 9, category: 1,
    })).toBe('use');
    // 土（block 2 + 行号 301）→ 放置优先。
    expect(placeUseKindFor({
      id: 1001, block: 2, bgPart: 0, action: 301, kind: 7, category: 10,
    })).toBe('place');
  });

  it('block → 放置 enabled; consumable → 使用 enabled; weapon/empty → disabled', () => {
    const place = ball('place');

    controls.setHeldItem(GOP_SAMPLES.dirt);
    expect(place.textContent).toBe('放置');
    expect(place.disabled).toBe(false);
    expect(controls.placeUse).toBe('place');

    controls.setHeldItem(GOP_SAMPLES.herb);
    expect(place.textContent).toBe('使用');
    expect(place.disabled).toBe(false);
    expect(controls.placeUse).toBe('use');

    // 纯武器 / 空格子：柔和半透明置灰不可点。
    controls.setHeldItem(GOP_SAMPLES.club);
    expect(place.textContent).toBe('放置');
    expect(place.disabled).toBe(true);
    expect(place.getAttribute('aria-disabled')).toBe('true');
    expect(Number(place.style.opacity)).toBeLessThanOrEqual(0.45);
    expect(controls.placeUse).toBe('none');

    controls.setHeldItem(null);
    expect(place.disabled).toBe(true);

    // Disabled place presses do not queue an action.
    fire(place, 'pointerdown', 1);
    expect(controls.drain().place).toBe(0);

    // Re-enabled with a block: press counts once.
    controls.setHeldItem(GOP_SAMPLES.dirt);
    expect(place.disabled).toBe(false);
    fire(place, 'pointerdown', 2);
    expect(controls.drain().place).toBe(1);
  });

  it('keyboard/gamepad hints share the dynamic wording; touch stays letter-free', () => {
    controls.setHeldItem(GOP_SAMPLES.holyWater);
    expect(hintLabel('place')).toBe('使用');
    expect(hint('place', 'keyboard')).toBe('使用 右键');
    expect(hint('place', 'gamepad')).toBe('使用 ⓁⓉ');
    expect(hint('place', 'touch')).toBe('使用');
    expect(hint('place', 'touch')).not.toMatch(/[A-Za-z0-9]/);
    expect(currentPlaceUseKind()).toBe('use');

    controls.setHeldItem(GOP_SAMPLES.dirt);
    expect(hintLabel('place')).toBe('放置');
    expect(hint('place', 'keyboard')).toBe('放置 右键');
    expect(currentPlaceUseKind()).toBe('place');
  });
});

describe('swing 挥击 (attack+dig merged, charge tiers)', () => {
  let doc: FakeDocument;
  let root: FakeElement;
  let controls: TouchControls;

  beforeEach(() => {
    vi.useFakeTimers();
    doc = setupDom();
    root = doc.createElement('div');
    controls = new TouchControls(root as unknown as HTMLElement);
  });

  afterEach(() => {
    controls.dispose();
    vi.unstubAllGlobals();
    vi.useRealTimers();
  });

  function ball(id: string): FakeElement {
    return root.children.find((child) => child.dataset.ball === id)!;
  }

  function fire(target: FakeElement, type: string, pointerId: number): void {
    target.dispatchEvent(Object.assign(new Event(type), { pointerId, clientX: 10, clientY: 10 }));
  }

  it('keeps the HANDOFF §5.2 charge timing (0.4s cue / 1.2s full)', () => {
    expect(SWING_CUE_MS).toBe(400);
    expect(SWING_FULL_MS).toBe(1200);
  });

  it('short press swings once on BOTH attack and dig paths', () => {
    fire(ball('swing'), 'pointerdown', 1);
    fire(ball('swing'), 'pointerup', 1);
    const counts = controls.drain();
    expect(counts.attack).toBe(1);
    expect(counts.dig).toBe(1);
    expect(counts.place).toBe(0);
    expect(counts.interact).toBe(0);
    expect(controls.swingReleaseTier).toBe(0); // tap tier
    expect(controls.takeAttackRelease()).toBe(true);
    expect(controls.takeAttackRelease()).toBe(false); // one-shot edge

    // 连敲 = 每次按压一挥。
    fire(ball('swing'), 'pointerdown', 2);
    fire(ball('swing'), 'pointerup', 2);
    fire(ball('swing'), 'pointerdown', 3);
    fire(ball('swing'), 'pointerup', 3);
    const again = controls.drain();
    expect(again.attack).toBe(2);
    expect(again.dig).toBe(2);
  });

  it('hold cues at 0.4s, fills at 1.2s, and releases by tier (2 = full)', () => {
    const cues: string[] = [];
    controls.onChargeCue = () => cues.push('cue');
    controls.onChargeFull = () => cues.push('full');

    fire(ball('swing'), 'pointerdown', 4);
    expect(controls.attackHeld).toBe(true); // feeds the charge path
    expect(ball('swing').textContent).toBe('挥击');

    vi.advanceTimersByTime(SWING_CUE_MS - 100);
    expect(cues).toEqual([]);
    vi.advanceTimersByTime(100);
    expect(cues).toEqual(['cue']);
    expect(ball('swing').textContent).toBe('蓄力'); // 0.4s 出提示

    vi.advanceTimersByTime(SWING_FULL_MS - SWING_CUE_MS - 100);
    expect(cues).toEqual(['cue']);
    vi.advanceTimersByTime(100);
    expect(cues).toEqual(['cue', 'full']);
    expect(ball('swing').textContent).toBe('蓄力完成'); // 1.2s 蓄满

    fire(ball('swing'), 'pointerup', 4);
    expect(controls.attackHeld).toBe(false);
    expect(controls.swingReleaseTier).toBe(2); // 松开按档触发
    expect(ball('swing').textContent).toBe('挥击');
    expect(controls.takeAttackRelease()).toBe(true);
  });

  it('release between cue and full is tier 1 (0.4–1.2s partial)', () => {
    fire(ball('swing'), 'pointerdown', 5);
    vi.advanceTimersByTime(500);
    expect(ball('swing').textContent).toBe('蓄力');
    fire(ball('swing'), 'pointerup', 5);
    expect(controls.swingReleaseTier).toBe(1);
    expect(controls.takeAttackRelease()).toBe(true);
  });

  it('pointercancel keeps the swing but drops the release edge', () => {
    fire(ball('swing'), 'pointerdown', 6);
    vi.advanceTimersByTime(SWING_FULL_MS + 100);
    fire(ball('swing'), 'pointercancel', 6);
    expect(controls.attackHeld).toBe(false);
    expect(controls.takeAttackRelease()).toBe(false); // cancelled = no dispatch
    const counts = controls.drain();
    expect(counts.attack).toBe(1);
    expect(counts.dig).toBe(1); // the press still swung (attack + dig paths)
    expect(ball('swing').textContent).toBe('挥击');
  });
});

describe('diegetic soft-edge skin (柔边隐融质感, 终版 #2)', () => {
  let doc: FakeDocument;
  let root: FakeElement;
  let controls: TouchControls;

  beforeEach(() => {
    vi.useFakeTimers();
    doc = setupDom();
    root = doc.createElement('div');
    controls = new TouchControls(root as unknown as HTMLElement);
    setPlaceUseKind('place');
  });

  afterEach(() => {
    controls.dispose();
    setPlaceUseKind('place');
    vi.unstubAllGlobals();
    vi.useRealTimers();
  });

  function ball(id: string): FakeElement {
    return root.children.find((child) => child.dataset.ball === id)!;
  }

  function fire(target: FakeElement, type: string, pointerId: number): void {
    target.dispatchEvent(Object.assign(new Event(type), { pointerId, clientX: 10, clientY: 10 }));
  }

  it('keeps the resting fill inside the 0.40–0.60 band (console-to-touch-ux §Principle 6)', () => {
    expect(SOFT_SKIN.restFillAlpha).toBeGreaterThanOrEqual(0.40);
    expect(SOFT_SKIN.restFillAlpha).toBeLessThanOrEqual(0.60);
    // 按下温柔提亮（不刺眼）：亮于常态但不闪光。
    expect(SOFT_SKIN.pressFillAlpha).toBeGreaterThan(SOFT_SKIN.restFillAlpha);
    expect(SOFT_SKIN.pressFillAlpha).toBeLessThanOrEqual(0.70);
    // 低对比羽化边（≤0.30 alpha），绝非黑/金硬环。
    expect(SOFT_SKIN.edgeAlpha).toBeLessThanOrEqual(0.30);
  });

  it('renders the balls with a translucent fill and feathered hairline (no arcade ring)', () => {
    for (const id of ['swing', 'place', 'jump'] as const) {
      const el = ball(id);
      expect(String(el.style.background), id).toBe('rgba(34, 38, 46, 0.5)');
      expect(String(el.style.border), id).toBe('1px solid rgba(168, 149, 68, 0.28)');
      // 羽化投影：不得再出现旧硬环（0 0 0 Npx 金色描边）。
      expect(String(el.style.boxShadow), id).not.toMatch(/0 0 0 \d/);
      expect(String(el.style.boxShadow), id).toContain('inset 0 0 10px');
    }
  });

  it('press brightens gently and releases back to rest', () => {
    const swing = ball('swing');
    expect(String(swing.style.background)).toBe('rgba(34, 38, 46, 0.5)');
    fire(swing, 'pointerdown', 1);
    expect(String(swing.style.background)).toBe(`rgba(34, 38, 46, ${SOFT_SKIN.pressFillAlpha})`);
    expect(String(swing.style.boxShadow)).toContain(`rgba(226, 199, 106, ${SOFT_SKIN.pressGlowAlpha})`);
    fire(swing, 'pointerup', 1);
    expect(String(swing.style.background)).toBe('rgba(34, 38, 46, 0.5)');
  });

  it('corner icons share the soft skin and disabled place is the muted variant', () => {
    const corners = controls.splitButtons();
    expect(corners.length).toBeGreaterThan(0);
    for (const corner of corners) {
      expect(String(corner.style.background)).toBe('rgba(34, 38, 46, 0.5)');
      expect(String(corner.style.border)).toContain('rgba(168, 149, 68');
    }
    // 置灰态：更淡的底 + 置灰滤镜（不可点）。
    controls.setHeldItem(null);
    const place = ball('place');
    expect(String(place.style.background)).toBe(`rgba(34, 38, 46, ${SOFT_SKIN.disabledFillAlpha})`);
    expect(String(place.style.filter)).toBe('grayscale(0.7)');
    fire(place, 'pointerdown', 2); // 置灰不进按压提亮
    expect(String(place.style.background)).toBe(`rgba(34, 38, 46, ${SOFT_SKIN.disabledFillAlpha})`);
  });
});
