/**
 * One-channel BGM mixer state machine (contract/av/PLAYBACK.md §4).
 *
 * The original stops the old BGM and pauses the lower layer over 600 ms; the
 * port keeps a single new + old channel and crossfades. This module is pure
 * (linear gain envelopes over `now` in milliseconds) so the crossfade, a
 * re-target mid-fade and the longer `_FadeoutDuration` stop are all testable
 * without WebAudio. `system.ts` turns the plan into GainNode ramps.
 */

export const DEFAULT_CROSSFADE_MS = 600;
/** BGMAsset._FadeoutDuration default (10 s) for an explicit stop. */
export const DEFAULT_FADEOUT_MS = 10000;
/** Time-zone change profile 2 (SoundFadeoutTimeAsset). */
export const TIMEZONE_FADE_MS = 6000;

export interface BgmChannel {
  /** Playback instance key (unique per source node). */
  key: number;
  /** BGMAsset id. */
  id: number;
  from: number;
  to: number;
  start: number;
  duration: number;
}

export interface BgmMix {
  channels: BgmChannel[];
}

export interface PlayPlan {
  mix: BgmMix;
  /** Instance key the runtime must start, or null when the cue is already current. */
  startKey: number | null;
  /** Instance keys the runtime must stop after the fade (0-gain channels). */
  stopKeys: number[];
}

export function newBgmMix(): BgmMix {
  return { channels: [] };
}

export function bgmGainAt(channel: BgmChannel, now: number): number {
  if (channel.duration <= 0) return channel.to;
  const t = Math.max(0, Math.min(1, (now - channel.start) / channel.duration));
  return channel.from + (channel.to - channel.from) * t;
}

/** Channel the mixer is currently aiming at (to 1), highest gain wins. */
export function bgmTargetId(mix: BgmMix, now: number): number | null {
  let best: BgmChannel | null = null;
  let bestGain = 0;
  for (const channel of mix.channels) {
    if (channel.to !== 1) continue;
    const gain = bgmGainAt(channel, now);
    if (gain > bestGain) {
      best = channel;
      bestGain = gain;
    }
  }
  return best === null ? null : best.id;
}

/** True while any channel still has audible gain. */
export function bgmAudible(mix: BgmMix, now: number): boolean {
  return mix.channels.some((channel) => bgmGainAt(channel, now) > 0);
}

/**
 * Starts a new cue. The currently audible channels are re-targeted to 0 from
 * their *current* gain (so a re-target mid-fade does not jump); the new channel
 * ramps 0 -> 1 over `fadeMs`.
 */
export function bgmPlay(
  mix: BgmMix,
  id: number,
  now: number,
  key: number,
  fadeMs: number = DEFAULT_CROSSFADE_MS,
): PlayPlan {
  const target = bgmTargetId(mix, now);
  if (target === id && mix.channels.some((channel) => channel.id === id && channel.to === 1 && bgmGainAt(channel, now) > 0)) {
    return { mix, startKey: null, stopKeys: [] };
  }

  const channels: BgmChannel[] = [];
  const stopKeys: number[] = [];
  for (const channel of mix.channels) {
    const gain = bgmGainAt(channel, now);
    if (gain <= 0) {
      stopKeys.push(channel.key);
      continue;
    }
    if (channel.id === id && channel.to === 1) {
      // Restart the same cue under a fresh instance: stop the old node.
      stopKeys.push(channel.key);
      continue;
    }
    channels.push({
      key: channel.key,
      id: channel.id,
      from: gain,
      to: 0,
      start: now,
      duration: Math.max(1, fadeMs),
    });
  }
  channels.push({ key, id, from: 0, to: 1, start: now, duration: Math.max(1, fadeMs) });
  return { mix: { channels }, startKey: key, stopKeys };
}

/** Explicit stop for the whole BGM channel (does not start anything). */
export function bgmStop(
  mix: BgmMix,
  now: number,
  fadeMs: number = DEFAULT_FADEOUT_MS,
): PlayPlan {
  const channels: BgmChannel[] = [];
  const stopKeys: number[] = [];
  for (const channel of mix.channels) {
    const gain = bgmGainAt(channel, now);
    if (gain <= 0) {
      stopKeys.push(channel.key);
      continue;
    }
    channels.push({
      key: channel.key,
      id: channel.id,
      from: gain,
      to: 0,
      start: now,
      duration: Math.max(1, fadeMs),
    });
  }
  return { mix: { channels }, startKey: null, stopKeys };
}

export interface SettleResult {
  mix: BgmMix;
  /** Channels that reached 0 gain and whose nodes can be stopped now. */
  endedKeys: number[];
}

/** Drops channels whose fade to 0 has completed. */
export function bgmSettle(mix: BgmMix, now: number): SettleResult {
  const channels: BgmChannel[] = [];
  const endedKeys: number[] = [];
  for (const channel of mix.channels) {
    if (channel.to === 0 && now >= channel.start + channel.duration) {
      endedKeys.push(channel.key);
      continue;
    }
    channels.push(channel);
  }
  return { mix: { channels }, endedKeys };
}
