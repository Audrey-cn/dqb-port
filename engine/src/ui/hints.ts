/**
 * Central action-hint table (v1.5). Every user-visible control hint goes
 * through here so the three input states stay in sync:
 *
 *   keyboard -> `交谈 E`       (keycap suffix)
 *   touch    -> `交谈`          (zero keyboard letters; direct tap panels)
 *   gamepad  -> `交谈 Ⓧ`        (Xbox/PS button badge — Stage 3 swaps in the
 *                               original `btn_x_*` / `btn_ps5_*` sprite icons)
 *
 * Callers must not concatenate key names themselves; `hint()` is the single
 * formatting surface and the static guard test scans for old literals.
 */
import { inputMode, onInputModeChange, type InputMode } from '../core/input/mode';

export type ActionId =
  | 'interact' | 'dig' | 'place' | 'attack' | 'jump'
  | 'charge' | 'digDown' | 'digUp' | 'precise' | 'rawDig'
  | 'quests' | 'inventory' | 'map' | 'craft' | 'equip' | 'weapon'
  | 'save' | 'room' | 'journey' | 'gadget' | 'heal' | 'retreat'
  | 'cancel' | 'confirm' | 'decline' | 'menu' | 'hotbar'
  | 'slowWalk' | 'sprint' | 'rideOff' | 'skip' | 'fullscreen'
  | 'customize' | 'fly' | 'wake' | 'advance' | 'viewmode'
  | 'navGrid' | 'categoryPrev' | 'categoryNext' | 'categorySwitch' | 'make';

interface HintRow {
  label: string;
  /** Keyboard keycap text; never letters-only on touch (touch ignores it). */
  key: string;
  /** Xbox-style face/shoulder badge; keyboard mode never shows it. */
  pad: string;
}

const ROWS: Record<ActionId, HintRow> = {
  interact: { label: '交谈', key: 'E', pad: 'Ⓧ' },
  dig: { label: '挖掘', key: '左键', pad: 'ⓇⓉ' },
  place: { label: '放置', key: '右键', pad: 'ⓁⓉ' },
  attack: { label: '攻击', key: '左键', pad: 'ⓇⓉ' },
  jump: { label: '跳跃', key: '空格', pad: 'Ⓐ' },
  charge: { label: '蓄力', key: '长按左键', pad: '长按ⓇⓉ' },
  digDown: { label: '下打', key: 'Q＋左键', pad: '下推ⓇⓉ' },
  digUp: { label: '上打', key: 'F＋左键', pad: '上推ⓇⓉ' },
  precise: { label: '精确采集', key: '中键 / N', pad: 'ⓁⓉ' },
  rawDig: { label: '挖掘', key: '左键', pad: 'ⓇⓉ' },
  quests: { label: '委托', key: 'J', pad: 'ⓁⒷ' },
  inventory: { label: '背包', key: 'I', pad: 'Menu' },
  map: { label: '地图', key: 'M', pad: 'View' },
  craft: { label: '制作', key: 'C', pad: 'Menu' },
  equip: { label: '装备', key: 'G', pad: 'Menu' },
  weapon: { label: '切换手持', key: 'X', pad: 'Ⓨ' },
  save: { label: '保存', key: 'B', pad: 'Menu' },
  room: { label: '检查房间', key: 'R', pad: 'Menu' },
  journey: { label: '旅行', key: 'T', pad: 'Start' },
  gadget: { label: '战技', key: 'Y', pad: 'Ⓨ' },
  heal: { label: '用药', key: 'H', pad: 'ⓁⓉ' },
  retreat: { label: '撤退', key: 'T', pad: 'Start' },
  cancel: { label: '关闭', key: 'Esc', pad: 'Ⓑ' },
  confirm: { label: '确认', key: 'Y', pad: 'Ⓐ' },
  decline: { label: '拒绝', key: 'N', pad: 'Ⓑ' },
  menu: { label: '菜单', key: 'Esc', pad: 'Start' },
  hotbar: { label: '快捷栏', key: '滚轮 / 1-9', pad: 'LB / RB' },
  slowWalk: { label: '慢走', key: 'Z', pad: '左摇杆轻推' },
  sprint: { label: '冲刺', key: 'Shift', pad: '左摇杆推满' },
  rideOff: { label: '下车', key: 'E / 空格', pad: 'Ⓧ / Ⓐ' },
  skip: { label: '跳过', key: 'Esc', pad: 'Ⓑ' },
  fullscreen: { label: '全屏', key: '', pad: '' },
  customize: { label: '自定义键位', key: '', pad: '' },
  fly: { label: '飞行', key: 'F', pad: 'Ⓐ 长按' },
  wake: { label: '起床', key: 'E', pad: 'Ⓧ' },
  advance: { label: '继续', key: 'E', pad: 'Ⓐ' },
  viewmode: { label: '切换视角', key: 'V', pad: 'Menu' },
  // v2.1 制作工坊网格/页签/制作动作（三态：WASD · 十字键 · 触屏直点）
  navGrid: { label: '选择配方', key: 'WASD', pad: '十字键' },
  categoryPrev: { label: '上一分类', key: 'Q', pad: 'LB' },
  categoryNext: { label: '下一分类', key: 'E', pad: 'RB' },
  /** 合并提示文案（定稿底栏「Q E 切换分类」）；键徽由 categoryPrev/Next 承担。 */
  categorySwitch: { label: '切换分类', key: '', pad: '' },
  make: { label: '制作', key: 'Enter', pad: 'Ⓐ' },
};

export const ACTIONS = Object.keys(ROWS) as ActionId[];

/**
 * Dynamic 放置/使用 wording for the place/use action (3-ball touch core,
 * 用户 2026-12-14 定稿). The label follows the held hotbar item: 方块/家具/蓝图
 * → 放置, 消耗品 → 使用; keyboard/gamepad hints share the same wording
 * (`hint()`/`hintLabel()`/`pressHint()`), badges stay per-mode. Touch mode is
 * still zero-keyboard-letter (guard test scans every action).
 */
export type PlaceUseKind = 'place' | 'use' | 'none';

let placeUse: PlaceUseKind = 'place';
const placeUseListeners = new Set<() => void>();

/** Sets the dynamic place/use wording (fed by TouchControls.setHeldItem). */
export function setPlaceUseKind(kind: PlaceUseKind): void {
  if (placeUse === kind) return;
  placeUse = kind;
  for (const listener of placeUseListeners) listener();
}

export function currentPlaceUseKind(): PlaceUseKind {
  return placeUse;
}

/** Re-render hook for hint consumers when the wording flips. */
export function onPlaceUseKindChange(listener: () => void): () => void {
  placeUseListeners.add(listener);
  return () => placeUseListeners.delete(listener);
}

/** Badge text only (keyboard key or pad glyph), empty for touch. */
export function hintBadge(action: ActionId, mode: InputMode = inputMode()): string {
  if (mode === 'touch') return '';
  return mode === 'gamepad' ? ROWS[action].pad : ROWS[action].key;
}

/** Action label only, always Chinese (safe in every mode). */
export function hintLabel(action: ActionId): string {
  // 动态放置/使用文案：随当前热键栏选中物切换（其余动作保持静态表）。
  if (action === 'place') return placeUse === 'use' ? '使用' : '放置';
  return ROWS[action].label;
}

/**
 * Full hint for the current input mode. Touch mode is guaranteed to contain
 * zero Latin/digit characters (guard test enforces it).
 */
export function hint(action: ActionId, mode: InputMode = inputMode()): string {
  const label = hintLabel(action);
  const badge = hintBadge(action, mode);
  return badge.length === 0 ? label : `${label} ${badge}`;
}

/** Re-render hook for buttons that store hint labels once at construction. */
export function onHintModeChange(listener: () => void): () => void {
  return onInputModeChange(() => listener());
}

/**
 * Verb form of a hint: `按 T` / `按 Ⓐ` / `点旅行`. Used inside sentences where
 * the action name alone would not read naturally; touch gets "点<label>".
 */
export function pressHint(action: ActionId, mode: InputMode = inputMode()): string {
  const badge = hintBadge(action, mode);
  return badge.length > 0 ? `按 ${badge}` : `点${hintLabel(action)}`;
}
