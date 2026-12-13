import { describe, expect, it } from 'vitest';
import {
  DEFAULT_CROSSFADE_MS,
  bgmGainAt,
  bgmPlay,
  bgmSettle,
  bgmStop,
  bgmTargetId,
  newBgmMix,
} from '../src/audio/bgm';
import {
  MIN_STEP_SPEED,
  STEP_LENGTH,
  advanceStep,
  createStepTracker,
  footstepVariant,
} from '../src/audio/footsteps';
import { perCueCap, planVoice, voiceCapFor, type VoiceSlot } from '../src/audio/voices';

describe('BGM crossfade state machine', () => {
  it('ramps the new cue 0 -> 1 over 600 ms and retires the old node', () => {
    const first = bgmPlay(newBgmMix(), 1, 0, 101);
    expect(first.startKey).toBe(101);
    expect(first.stopKeys).toEqual([]);
    expect(bgmGainAt(first.mix.channels[0], 0)).toBeCloseTo(0);
    expect(bgmGainAt(first.mix.channels[0], DEFAULT_CROSSFADE_MS / 2)).toBeCloseTo(0.5);
    expect(bgmGainAt(first.mix.channels[0], DEFAULT_CROSSFADE_MS)).toBeCloseTo(1);
    expect(bgmTargetId(first.mix, DEFAULT_CROSSFADE_MS)).toBe(1);

    const switched = bgmPlay(first.mix, 2, DEFAULT_CROSSFADE_MS, 102);
    expect(switched.startKey).toBe(102);
    const channels = switched.mix.channels;
    expect(channels.length).toBe(2);
    // 300 ms into the crossfade both cues sit at half gain.
    const old = channels.find((channel) => channel.id === 1)!;
    const next = channels.find((channel) => channel.id === 2)!;
    expect(bgmGainAt(old, DEFAULT_CROSSFADE_MS + 300)).toBeCloseTo(0.5);
    expect(bgmGainAt(next, DEFAULT_CROSSFADE_MS + 300)).toBeCloseTo(0.5);
    // After the fade only the new cue remains audible and settle drops the old.
    expect(bgmGainAt(old, DEFAULT_CROSSFADE_MS * 2)).toBeCloseTo(0);
    const settled = bgmSettle(switched.mix, DEFAULT_CROSSFADE_MS * 2 + 1);
    expect(settled.endedKeys).toEqual([101]);
    expect(settled.mix.channels.map((channel) => channel.id)).toEqual([2]);
  });

  it('is a no-op for the cue already playing', () => {
    const first = bgmPlay(newBgmMix(), 1, 0, 101);
    const again = bgmPlay(first.mix, 1, 300, 102);
    expect(again.startKey).toBeNull();
    expect(again.mix.channels.length).toBe(1);
  });

  it('re-targets a fade already in progress from its current gain, not from 1', () => {
    const first = bgmPlay(newBgmMix(), 1, 0, 101);
    const second = bgmPlay(first.mix, 2, 300, 102); // 1 is at 0.5 now
    const third = bgmPlay(second.mix, 3, 500, 103);
    const channel1 = third.mix.channels.find((channel) => channel.id === 1)!;
    // t=500: cue 1 has faded 0.5 -> 0 over 600 ms from t=300, so ~0.333.
    expect(channel1.from).toBeCloseTo(1 / 3, 4);
    expect(bgmGainAt(channel1, 500 + 600)).toBeCloseTo(0);
    expect(bgmTargetId(third.mix, 500 + 600)).toBe(3);
  });

  it('honours the explicit fade-out duration (default 10 s)', () => {
    const first = bgmPlay(newBgmMix(), 1, 0, 101);
    const stop = bgmStop(first.mix, 1000, 10000);
    const channel = stop.mix.channels[0];
    expect(bgmGainAt(channel, 1000)).toBeCloseTo(1);
    expect(bgmGainAt(channel, 6000)).toBeCloseTo(0.5);
    expect(bgmGainAt(channel, 11000)).toBeCloseTo(0);
    expect(bgmSettle(stop.mix, 11001).endedKeys).toEqual([101]);
    expect(bgmTargetId(stop.mix, 11000)).toBeNull();
  });

  it('stops instantly with fade 0 (profile 7)', () => {
    const first = bgmPlay(newBgmMix(), 1, 0, 101);
    // Stop after the crossfade has completed (gain is 1 at t=600).
    const stop = bgmStop(first.mix, 600, 1);
    expect(bgmGainAt(stop.mix.channels[0], 600)).toBeCloseTo(1);
    expect(bgmGainAt(stop.mix.channels[0], 601)).toBeCloseTo(0);
  });
});

function slots(count: number, cuePrefix = 'c', kind: 'other' | 'footstep' = 'other'): VoiceSlot[] {
  return Array.from({ length: count }, (_, index) => ({
    cue: `${cuePrefix}${index}`,
    kind,
    startedAt: index,
  }));
}

function sameSlots(count: number, cue: string, kind: 'other' | 'footstep' = 'other'): VoiceSlot[] {
  return Array.from({ length: count }, (_, index) => ({ cue, kind, startedAt: index }));
}

describe('SE voice pool caps', () => {
  it('uses 32 desktop / 24 mobile voices', () => {
    expect(voiceCapFor(false)).toBe(32);
    expect(voiceCapFor(true)).toBe(24);
  });

  it('caps per-cue instances at 4 (2 for footsteps)', () => {
    expect(perCueCap('other')).toBe(4);
    expect(perCueCap('voice')).toBe(4);
    expect(perCueCap('footstep')).toBe(2);
    const four = sameSlots(4, 'se_x');
    expect(planVoice(four, 'se_x', 'other', 32)).toMatchObject({ allowed: false, reason: 'cue-cap' });
    expect(planVoice(four.slice(0, 3), 'se_x', 'other', 32)).toMatchObject({ allowed: true, reason: 'ok' });
    const twoSteps = sameSlots(2, 'se_fs_sol', 'footstep');
    expect(planVoice(twoSteps, 'se_fs_sol', 'footstep', 32)).toMatchObject({ allowed: false, reason: 'cue-cap' });
    expect(planVoice(sameSlots(1, 'se_fs_sol', 'footstep'), 'se_fs_sol', 'footstep', 32).allowed).toBe(true);
  });

  it('steals the oldest other cue when the pool is full', () => {
    const active = slots(32);
    const decision = planVoice(active, 'se_new', 'other', 32);
    expect(decision.allowed).toBe(true);
    expect(decision.reason).toBe('pool');
    expect(decision.steal).toBe(0);
    // The oldest slot is the requested cue itself: skip it and steal the next.
    const self = slots(32);
    self[0] = { cue: 'se_new', kind: 'other', startedAt: 0 };
    expect(planVoice(self, 'se_new', 'other', 32).steal).toBe(1);
  });

  it('denies when the pool is full and every slot is the same cue', () => {
    const active: VoiceSlot[] = Array.from({ length: 32 }, (_, i) => ({
      cue: 'se_loop', kind: 'other', startedAt: i,
    }));
    // Cue-cap fires first (4) — never reaches the pool steal.
    expect(planVoice(active, 'se_loop', 'other', 32).allowed).toBe(false);
  });
});

describe('footstep pacing', () => {
  it('emits one step per STEP_LENGTH metres and alternates variants', () => {
    let tracker = createStepTracker();
    let steps = 0;
    let lastParity: 0 | 1 = 0;
    for (let tick = 0; tick < 200; tick++) {
      const advance = advanceStep(tracker, 1 / 60, 2.0);
      tracker = advance.tracker;
      if (advance.step) {
        steps++;
        expect(advance.tracker.parity).not.toBe(lastParity);
        lastParity = advance.tracker.parity;
      }
    }
    // 200 ticks at 2 m/s = 6.67 m -> 4 steps at 1.65 m spacing.
    expect(steps).toBe(4);
    expect(tracker.travelled).toBeLessThan(STEP_LENGTH);
    expect(footstepVariant(0, 2)).toBe(0);
    expect(footstepVariant(1, 2)).toBe(1);
    expect(footstepVariant(1, 1)).toBe(0);
  });

  it('resets the accumulator when standing still', () => {
    let tracker = advanceStep(createStepTracker(), 0.1, 2.0).tracker;
    expect(tracker.travelled).toBeGreaterThan(0);
    tracker = advanceStep(tracker, 0.1, MIN_STEP_SPEED - 0.01).tracker;
    expect(tracker.travelled).toBe(0);
  });

  it('ignores non-positive dt', () => {
    const advance = advanceStep(createStepTracker(), 0, 99);
    expect(advance.step).toBe(false);
    expect(advance.tracker.travelled).toBe(0);
  });
});
