/**
 * Incremental chunk-load budget (pure helper, unit-tested).
 * Returns at most `budget` candidates, further capped by the loaded-chunk cap.
 */
export function takeLoadBatch<T>(
  queue: T[],
  budget: number,
  loadedCount: number,
  maxLoaded: number,
): T[] {
  const allowed = Math.max(0, Math.min(budget, maxLoaded - loadedCount, queue.length));
  if (allowed === 0) return [];
  return queue.splice(0, allowed);
}

/**
 * Like `takeLoadBatch`, but drops queue entries whose key is in `unavailable`
 * without consuming the per-frame budget.
 *
 * Why this exists: the real-level provider returns `null` for chunks outside the
 * level bounds (negative/oversized coordinates). Those candidates sit at the
 * front of the distance-sorted queue every frame; with a 2-chunk budget they
 * consumed both slots forever after the first ring, so only 3 of 6 freecraft
 * chunks ever loaded (observed in the browser QA). Dropping them permanently
 * lets the valid candidates behind them load.
 */
export function takeServiceableBatch<T>(
  queue: T[],
  budget: number,
  loadedCount: number,
  maxLoaded: number,
  unavailable: ReadonlySet<string>,
  keyOf: (item: T) => string,
): T[] {
  const allowed = Math.max(0, Math.min(budget, maxLoaded - loadedCount));
  if (allowed === 0) return [];
  const taken: T[] = [];
  while (taken.length < allowed) {
    const item = queue.shift();
    if (item === undefined) break;
    if (unavailable.has(keyOf(item))) continue;
    taken.push(item);
  }
  return taken;
}
