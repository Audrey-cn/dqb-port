/**
 * Codec selection rule (contract/av/PLAYBACK.md §9).
 *
 * iOS Safari cannot decode Ogg Opus through `decodeAudioData`. The runtime
 * probes the 354 B se_148 cue once at boot with the same AudioContext it will
 * play through (`decodeAudioData` works while the context is suspended), then
 * picks the whole set. A per-decode failure retries the same cue as `.m4a`
 * once, so a probe regression can never silence a cue.
 */

import type { AudioCodec } from './cues';

export type ProbeOutcome = 'ok' | 'fail' | 'unknown';

/**
 * `ok` -> Opus, `fail` -> AAC, `unknown` (fetch/decoder unavailable before a
 * gesture) -> Opus with the per-decode AAC retry as the safety net.
 */
export function selectCodec(probe: ProbeOutcome): AudioCodec {
  return probe === 'fail' ? 'aac' : 'opus';
}

/** URL/path of the other codec for fallback. Returns null when no mirror. */
export function otherCodec(opus: string, aac: string, codec: AudioCodec): string | null {
  return codec === 'opus' ? (aac.length > 0 ? aac : null) : (opus.length > 0 ? opus : null);
}

/**
 * Probes Ogg Opus support by decoding real bytes through the game's context.
 * Callback and promise forms are both handled (older Safari has the callback
 * signature only).
 */
export function probeOpus(ctx: BaseAudioContext, bytes: ArrayBuffer): Promise<boolean> {
  return new Promise((resolve) => {
    const fail = (): void => resolve(false);
    try {
      const maybe = ctx.decodeAudioData(bytes.slice(0), () => resolve(true), fail);
      if (maybe !== undefined && typeof (maybe as Promise<AudioBuffer>).then === 'function') {
        (maybe as Promise<AudioBuffer>).then(() => resolve(true), fail);
      }
    } catch {
      resolve(false);
    }
  });
}
