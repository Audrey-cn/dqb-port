import { describe, expect, it } from 'vitest';
import {
  parseV2FxParam,
  v2fxActive,
  v2fxDofActive,
} from '../src/render/v2fx';

describe('v2.0 v2fx toggle (pure)', () => {
  it('parses URL flags as on/off/unspecified', () => {
    expect(parseV2FxParam('1')).toBe('on');
    expect(parseV2FxParam('on')).toBe('on');
    expect(parseV2FxParam('TRUE')).toBe('on');
    expect(parseV2FxParam('0')).toBe('off');
    expect(parseV2FxParam('off')).toBe('off');
    expect(parseV2FxParam('false')).toBe('off');
    expect(parseV2FxParam(null)).toBe('unspecified');
    expect(parseV2FxParam('')).toBe('unspecified');
    expect(parseV2FxParam('maybe')).toBe('unspecified');
  });

  it('only activates on the high tier — low/medium stay zero-cost', () => {
    expect(v2fxActive('low', 'on', null)).toBe(false);
    expect(v2fxActive('medium', 'on', null)).toBe(false);
    expect(v2fxActive('high', 'unspecified', null)).toBe(true);
  });

  it('URL parameter outranks the stored preference', () => {
    expect(v2fxActive('high', 'off', null)).toBe(false);
    expect(v2fxActive('high', 'on', 'off')).toBe(true);
    expect(v2fxActive('high', 'unspecified', 'off')).toBe(false);
    expect(v2fxActive('high', 'unspecified', 'on')).toBe(true);
    expect(v2fxActive('high', 'unspecified', 'corrupt')).toBe(true);
  });

  it('DoF defaults on when v2fx runs, with its own override', () => {
    expect(v2fxDofActive('unspecified', null)).toBe(true);
    expect(v2fxDofActive('unspecified', 'off')).toBe(false);
    expect(v2fxDofActive('on', 'off')).toBe(true);
    expect(v2fxDofActive('off', 'on')).toBe(false);
  });
});
