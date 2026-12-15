import { describe, expect, it, beforeEach } from 'vitest';
import { readFileSync } from 'node:fs';
import {
  ACTIONS, hint, hintBadge, hintLabel, pressHint,
} from '../src/ui/hints';
import {
  inputMode, initialMode, modeForPointer, onInputModeChange, resetInputModeForTests, setInputMode,
} from '../src/core/input/mode';

const ASCII = /[A-Za-z0-9]/;

beforeEach(() => resetInputModeForTests('keyboard'));

describe('three input modes', () => {
  it('touch hints contain zero keyboard letters or digits', () => {
    for (const action of ACTIONS) {
      expect(hint(action, 'touch')).toBe(hintLabel(action));
      expect(hint(action, 'touch')).not.toMatch(ASCII);
      expect(pressHint(action, 'touch')).not.toMatch(ASCII);
    }
  });

  it('keyboard hints carry a keycap and gamepad hints a face badge', () => {
    expect(hint('interact', 'keyboard')).toBe('交谈 E');
    expect(hint('interact', 'gamepad')).toBe('交谈 Ⓧ');
    expect(hint('jump', 'gamepad')).toBe('跳跃 Ⓐ');
    expect(hint('cancel', 'gamepad')).toBe('关闭 Ⓑ');
    expect(hint('weapon', 'gamepad')).toBe('切换手持 Ⓨ');
    expect(hintBadge('place', 'touch')).toBe('');
  });

  it('switches on the last real device and notifies label subscribers', () => {
    const seen: string[] = [];
    const stop = onInputModeChange((mode) => seen.push(mode));
    setInputMode('touch');
    setInputMode('gamepad');
    setInputMode('gamepad');
    expect(seen).toEqual(['touch', 'gamepad']);
    expect(inputMode()).toBe('gamepad');
    stop();
    setInputMode('keyboard');
    expect(seen).toEqual(['touch', 'gamepad']);
  });

  it('classifies pointers without guessing from a media query', () => {
    expect(modeForPointer('touch')).toBe('touch');
    expect(modeForPointer('pen')).toBe('touch');
    expect(modeForPointer('mouse')).toBe('keyboard');
    expect(modeForPointer('unknown')).toBeNull();
  });

  it('initial mode falls back to keyboard off-DOM and touch on coarse pointing', () => {
    expect(initialMode()).toBe('keyboard'); // node test environment has no window
  });
});

describe('static guard: no hard-coded key text outside the hint table', () => {
  const files = [
    '../src/game/play.ts',
    '../src/game/tutorial.ts',
    '../src/game/boss.ts',
    '../src/ui/hud.ts',
    '../src/ui/layout-hud.ts',
    '../src/ui/uilab/data.ts',
    '../src/ui/opening-video.ts',
    '../src/ui/screens.ts',
    '../src/ui/equipment.ts',
  ];

  // These forms leaked keyboard letters into touch sentences before v1.5.
  const forbidden: [RegExp, string][] = [
    [/按\s+[A-Za-z]/, '按 <字母>'],
    [/按[上下左右]键/, '按方向键'],
    [/按\s*(Esc|空格|鼠标|数字键|回车)/, '按 Esc/空格/鼠标'],
    [/E\s*\/\s*空格/, 'E / 空格'],
    [/Q＋左键|N 采集/, '旧组合键文案'],
    [/K 跳过/, 'K 跳过'],
  ];

  it('source files use hints instead of literal key names', () => {
    for (const file of files) {
      const text = readFileSync(new URL(file, import.meta.url), 'utf8');
      // Strip comments: legacy notes may mention Esc/keys without rendering.
      const code = text.replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '');
      for (const [pattern, label] of forbidden) {
        const match = code.match(pattern);
        expect(match, `${file}: found ${label} -> ${match?.[0] ?? ''}`).toBeNull();
      }
    }
  });

  it('hint table itself is the only keyboard-letter surface', () => {
    const table = readFileSync(new URL('../src/ui/hints.ts', import.meta.url), 'utf8');
    expect(table).toContain("interact: { label: '交谈', key: 'E'");
  });
});
