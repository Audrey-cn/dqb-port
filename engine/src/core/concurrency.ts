/**
 * Bounded-concurrency helpers for the boot asset loaders.
 *
 * The wave-8 boot path used to await one GLB fetch/decode at a time; with the
 * pack the cast is 8 files and a level can reference 50+ BGParts, so a small
 * in-flight window (6) is the difference between a serial stall and overlapping
 * network + decode. A single shared queue keeps the total in-flight count at the
 * configured value even when cast and BGPart loads run together.
 */

/** A FIFO task queue with a hard in-flight limit. */
export interface TaskQueue {
  /** Runs `task` when a slot is free; rejects with the task's error. */
  run<T>(task: () => Promise<T>): Promise<T>;
  /** Tasks currently executing. */
  readonly active: number;
  /** Tasks waiting for a slot. */
  readonly pending: number;
}

export function createTaskQueue(limit: number): TaskQueue {
  const max = Math.max(1, Math.floor(limit));
  const waiting: Array<() => void> = [];
  let active = 0;

  const release = (): void => {
    active--;
    const next = waiting.shift();
    if (next !== undefined) next();
  };

  return {
    get active() {
      return active;
    },
    get pending() {
      return waiting.length;
    },
    run<T>(task: () => Promise<T>): Promise<T> {
      return new Promise<T>((resolve, reject) => {
        const start = (): void => {
          active++;
          let result: Promise<T>;
          try {
            result = task();
          } catch (error) {
            release();
            reject(error);
            return;
          }
          result.then(
            (value) => {
              release();
              resolve(value);
            },
            (error: unknown) => {
              release();
              reject(error);
            },
          );
        };
        if (active < max) start();
        else waiting.push(start);
      });
    },
  };
}

/**
 * Runs `task` for every item through a bounded queue (FIFO completion order is
 * irrelevant; callers collect results by index). `onDone` is called once per
 * completed item (including rejected ones) for progress reporting.
 */
export async function mapConcurrent<T, R>(
  items: readonly T[],
  limit: number,
  task: (item: T, index: number) => Promise<R>,
  onDone?: (done: number) => void,
): Promise<R[]> {
  const queue = createTaskQueue(limit);
  let done = 0;
  const results = await Promise.all(items.map((item, index) => queue.run(async () => {
    try {
      return await task(item, index);
    } finally {
      done++;
      onDone?.(done);
    }
  })));
  return results;
}
