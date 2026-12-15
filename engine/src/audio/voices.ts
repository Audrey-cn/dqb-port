/**
 * SE voice pool policy (contract/av/PLAYBACK.md §4):
 *
 *   - N = 32 simultaneous voices (24 on mobile), oldest stolen when exhausted;
 *   - each cue may hold at most 4 concurrent instances, footsteps at most 2,
 *     so one spammy trigger cannot starve the one-shots.
 *
 * Pure bookkeeping: the runtime owns the actual AudioBufferSourceNodes and
 * passes its active slot list in / applies the returned steal index.
 */

export type VoiceKind = 'footstep' | 'voice' | 'ambience' | 'other';

export interface VoiceSlot {
  cue: string;
  kind: VoiceKind;
  startedAt: number;
  /** Runtime-only identity (not used by the policy). */
  key?: number;
}

export function voiceCapFor(mobile: boolean): number {
  return mobile ? 24 : 32;
}

/** Per-cue concurrency cap: footsteps 2, voices 4, other SE 4. */
export function perCueCap(kind: VoiceKind): number {
  return kind === 'footstep' ? 2 : 4;
}

export interface VoiceDecision {
  allowed: boolean;
  /** Index in the active list whose node must be stopped first, or null. */
  steal: number | null;
  reason: 'ok' | 'cue-cap' | 'pool' | 'denied';
}

/**
 * Decides whether a new instance may start. A cue already at its per-cue cap
 * is denied (no stealing within the same cue); a full pool steals the oldest
 * instance of another cue.
 */
export function planVoice(
  active: readonly VoiceSlot[],
  cue: string,
  kind: VoiceKind,
  cap: number = voiceCapFor(false),
): VoiceDecision {
  let sameCue = 0;
  for (const slot of active) {
    if (slot.cue === cue) sameCue++;
  }
  if (sameCue >= perCueCap(kind)) return { allowed: false, steal: null, reason: 'cue-cap' };
  if (active.length < cap) return { allowed: true, steal: null, reason: 'ok' };

  let oldestIndex = -1;
  let oldestTime = Infinity;
  for (let index = 0; index < active.length; index++) {
    const slot = active[index];
    if (slot.cue === cue) continue;
    if (slot.startedAt < oldestTime) {
      oldestTime = slot.startedAt;
      oldestIndex = index;
    }
  }
  if (oldestIndex < 0) return { allowed: false, steal: null, reason: 'denied' };
  return { allowed: true, steal: oldestIndex, reason: 'pool' };
}

/** Mobile detection hint (engine choice, not game data). */
export function isMobileRuntime(): boolean {
  if (typeof navigator === 'undefined') return false;
  const coarse = typeof window !== 'undefined' &&
    typeof window.matchMedia === 'function' &&
    window.matchMedia('(pointer: coarse)').matches;
  const ua = navigator.userAgent ?? '';
  return coarse || /Android|iPhone|iPad|iPod/i.test(ua);
}
