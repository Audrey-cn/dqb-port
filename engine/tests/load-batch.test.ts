import { describe, expect, it } from 'vitest';
import { takeLoadBatch, takeServiceableBatch } from '../src/world/load-batch';

interface Candidate {
  cx: number;
  cy: number;
  cz: number;
}

const keyOf = (candidate: Candidate): string => `${candidate.cx},${candidate.cy},${candidate.cz}`;

describe('per-frame chunk load budget (wave 5) + unserviceable skip (wave 6-A)', () => {
  it('takeLoadBatch stays within budget and the loaded-chunk cap', () => {
    expect(takeLoadBatch([1, 2, 3], 2, 0, 100)).toEqual([1, 2]);
    expect(takeLoadBatch([1, 2, 3], 5, 4, 5)).toEqual([1]);
    expect(takeLoadBatch([1, 2], 5, 5, 5)).toEqual([]);
  });

  it('drops provider-null candidates without consuming budget', () => {
    // The freecraft/bounds case: negative chunks sort first in the queue and the
    // provider returns null for them; they must not starve valid chunks.
    const queue: Candidate[] = [
      { cx: -1, cy: 0, cz: 0 },
      { cx: 0, cy: 0, cz: -1 },
      { cx: 1, cy: 0, cz: 0 },
      { cx: 0, cy: 0, cz: 1 },
      { cx: 1, cy: 0, cz: 1 },
    ];
    const unavailable = new Set<string>(['-1,0,0', '0,0,-1']);
    const batch = takeServiceableBatch(queue, 2, 0, 6, unavailable, keyOf);
    expect(batch.map(keyOf)).toEqual(['1,0,0', '0,0,1']);
    expect(queue.map(keyOf)).toEqual(['1,0,1']);
  });

  it('returns fewer than budget when the queue empties', () => {
    const queue: Candidate[] = [{ cx: 5, cy: 0, cz: 5 }];
    expect(takeServiceableBatch(queue, 4, 0, 10, new Set<string>(), keyOf)).toHaveLength(1);
    expect(takeServiceableBatch([], 4, 0, 10, new Set<string>(), keyOf)).toHaveLength(0);
  });

  it('respects the loaded-chunk cap', () => {
    const queue: Candidate[] = [{ cx: 1, cy: 0, cz: 0 }, { cx: 2, cy: 0, cz: 0 }];
    const batch = takeServiceableBatch(queue, 2, 5, 6, new Set<string>(), keyOf);
    expect(batch.map(keyOf)).toEqual(['1,0,0']);
    expect(queue.map(keyOf)).toEqual(['2,0,0']);
  });
});
