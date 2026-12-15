import { beforeEach, describe, expect, it } from 'vitest';
import { GamepadInput, PAD } from '../src/core/input/gamepad';

interface RumbleCall { type: string; params: Record<string, number> }

function fakePad(pressed: readonly number[], axes: readonly number[] = [0, 0, 0, 0], rumble?: RumbleCall[]) {
  const buttons = Array.from({ length: 16 }, (_, index) => ({ pressed: pressed.includes(index) }));
  return {
    connected: true,
    axes,
    buttons,
    ...(rumble === undefined ? {} : {
      vibrationActuator: {
        playEffect: (type: string, params: Record<string, number>) => {
          rumble.push({ type, params });
          return Promise.resolve('complete');
        },
      },
    }),
  } as unknown as Gamepad;
}

function withPads(pad: Gamepad | null): void {
  Object.defineProperty(globalThis, 'navigator', {
    configurable: true,
    value: { getGamepads: () => [pad] },
  });
}

beforeEach(() => withPads(null));

describe('standard Xbox/PC mapping', () => {
  it('uses the documented button indices', () => {
    expect(PAD).toMatchObject({ A: 0, B: 1, X: 2, Y: 3, LB: 4, RB: 5, LT: 6, RT: 7, VIEW: 8, START: 9 });
    expect(PAD.UP).toBe(12);
    expect(PAD.RIGHT).toBe(15);
  });

  it('exposes every face, shoulder, menu and D-Pad button as an edge', () => {
    const pad = new GamepadInput();
    const press = (indices: number[]) => {
      withPads(fakePad(indices));
      pad.update(1 / 60);
    };
    const cases: number[][] = [[PAD.A], [PAD.B], [PAD.X], [PAD.Y], [PAD.LB], [PAD.RB], [PAD.START], [PAD.VIEW]];
    for (const indices of cases) {
      press(indices);
      expect(pad.jumpEdge, `A/${indices}`).toBe(indices.includes(PAD.A));
      expect(pad.cancelEdge).toBe(indices.includes(PAD.B));
      expect(pad.interactEdge).toBe(indices.includes(PAD.X));
      expect(pad.weaponEdge).toBe(indices.includes(PAD.Y));
      expect(pad.lbEdge).toBe(indices.includes(PAD.LB));
      expect(pad.rbEdge).toBe(indices.includes(PAD.RB));
      expect(pad.startEdge).toBe(indices.includes(PAD.START));
      expect(pad.viewEdge).toBe(indices.includes(PAD.VIEW));
      withPads(null);
      pad.update(1 / 60);
    }
    withPads(fakePad([PAD.UP, PAD.DOWN, PAD.LEFT, PAD.RIGHT]));
    pad.update(1 / 60);
    expect([pad.dpadUpEdge, pad.dpadDownEdge, pad.dpadLeftEdge, pad.dpadRightEdge]).toEqual([true, true, true, true]);
  });

  it('holds RT for continuous attacks and reports press/release once', () => {
    const pad = new GamepadInput();
    withPads(fakePad([PAD.RT]));
    pad.update(1 / 60);
    expect(pad.attackHeld).toBe(true);
    expect(pad.attackPressEdge).toBe(true);
    expect(pad.attackReleaseEdge).toBe(false);
    pad.update(1 / 60);
    expect(pad.attackPressEdge).toBe(false);
    expect(pad.attackHeld).toBe(true);
    withPads(fakePad([]));
    pad.update(1 / 60);
    expect(pad.attackHeld).toBe(false);
    expect(pad.attackReleaseEdge).toBe(true);
    withPads(fakePad([]));
    pad.update(1 / 60);
    expect(pad.attackReleaseEdge).toBe(false);
  });

  it('maps LT to place and applies deadzone plus sensitivity to look', () => {
    const pad = new GamepadInput();
    withPads(fakePad([PAD.LT], [0.9, 0, 0.1, 0]));
    pad.update(0.5);
    expect(pad.placeEdge).toBe(true);
    expect(pad.axisX).toBeGreaterThan(0.8);
    expect(pad.lookX).toBe(0); // 0.1 is inside the 0.15 deadzone
    pad.lookSensitivity = 2;
    withPads(fakePad([], [0, 0, 0.8, 0]));
    pad.resetLook();
    pad.update(0.5);
    expect(pad.lookX).toBeGreaterThan(0);
    expect(pad.takeActivity()).toBe(true);
  });

  it('reports no activity for a connected but idle pad', () => {
    const pad = new GamepadInput();
    withPads(fakePad([]));
    pad.update(1 / 60);
    expect(pad.takeActivity()).toBe(false);
    expect(pad.connected).toBe(true);
  });
});

describe('rumble capability and mute', () => {
  it('plays a dual-rumble effect when the actuator exists', () => {
    const calls: RumbleCall[] = [];
    const pad = new GamepadInput();
    withPads(fakePad([], [0, 0, 0, 0], calls));
    pad.update(1 / 60);
    expect(pad.rumbleAvailable).toBe(true);
    pad.rumble('strong');
    expect(calls).toHaveLength(1);
    expect(calls[0].type).toBe('dual-rumble');
    expect(calls[0].params.strongMagnitude).toBeGreaterThan(0.8);
  });

  it('silently no-ops without an actuator or when muted', () => {
    const calls: RumbleCall[] = [];
    const pad = new GamepadInput();
    withPads(fakePad([], [0, 0, 0, 0], calls));
    pad.update(1 / 60);
    expect(pad.rumbleAvailable).toBe(true);
    pad.setRumbleMuted(true);
    pad.rumble('light');
    expect(calls).toHaveLength(0);
    pad.setRumbleMuted(false);
    expect(pad.rumbleMuted).toBe(false);

    const plain = new GamepadInput();
    withPads(fakePad([]));
    plain.update(1 / 60);
    expect(plain.rumbleAvailable).toBe(false);
    expect(() => plain.rumble()).not.toThrow();
  });
});
