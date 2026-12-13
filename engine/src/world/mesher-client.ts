import type { MeshOutput, MesherInput } from './mesher';
import type { WorkerResponse } from './mesher-protocol';

export interface MesherJob {
  key: string;
  revision: number;
  input: MesherInput;
}

export type MeshResultHandler = (
  key: string,
  revision: number,
  output: MeshOutput,
  durationMs: number,
) => void;

export type MeshErrorHandler = (key: string, revision: number, message: string) => void;

interface JobMeta {
  worker: Worker;
  key: string;
  revision: number;
}

/**
 * Small worker pool for chunk meshing. `submit` is non-blocking and returns
 * false when all workers are busy, so the caller can keep its own queue.
 */
export class MesherClient {
  private readonly workers: Worker[] = [];
  private readonly idle: Worker[] = [];
  private readonly jobs = new Map<number, JobMeta>();
  private readonly workerJob = new Map<Worker, number>();
  private nextJobId = 1;
  private disposed = false;

  private readonly onResult: MeshResultHandler;
  private readonly onError: MeshErrorHandler;

  constructor(workerCount: number, onResult: MeshResultHandler, onError: MeshErrorHandler) {
    this.onResult = onResult;
    this.onError = onError;

    const count = Math.max(1, Math.min(8, Math.floor(workerCount)));
    for (let i = 0; i < count; i++) {
      const worker = new Worker(new URL('./mesher.worker.ts', import.meta.url), {
        type: 'module',
      });
      worker.addEventListener('message', (event: MessageEvent<WorkerResponse>) => {
        this.handleMessage(worker, event.data);
      });
      worker.addEventListener('error', (event: ErrorEvent) => {
        this.handleWorkerError(worker, event.message || 'Worker error');
      });
      this.workers.push(worker);
      this.idle.push(worker);
    }
  }

  get workerCount(): number {
    return this.workers.length;
  }

  get inFlight(): number {
    return this.jobs.size;
  }

  get capacity(): number {
    return this.idle.length;
  }

  /**
   * Sends a job if a worker is idle. The padded snapshot buffer is transferred
   * (the caller must not reuse it afterwards).
   */
  submit(job: MesherJob): boolean {
    if (this.disposed) return false;
    const worker = this.idle.pop();
    if (worker === undefined) return false;

    const jobId = this.nextJobId++;
    this.jobs.set(jobId, { worker, key: job.key, revision: job.revision });
    this.workerJob.set(worker, jobId);

    worker.postMessage(
      { type: 'mesh', jobId, input: job.input },
      [job.input.padded.buffer as ArrayBuffer],
    );
    return true;
  }

  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    for (const worker of this.workers) worker.terminate();
    this.workers.length = 0;
    this.idle.length = 0;
    this.jobs.clear();
    this.workerJob.clear();
  }

  private handleMessage(worker: Worker, response: WorkerResponse): void {
    const meta = this.jobs.get(response.jobId);
    if (meta === undefined) return;

    this.jobs.delete(response.jobId);
    if (this.workerJob.get(worker) === response.jobId) this.workerJob.delete(worker);
    this.idle.push(worker);

    if (response.type === 'error') {
      this.onError(meta.key, meta.revision, response.message);
      return;
    }

    this.onResult(
      meta.key,
      meta.revision,
      { opaque: response.opaque, transparent: response.transparent },
      response.durationMs,
    );
  }

  private handleWorkerError(worker: Worker, message: string): void {
    const jobId = this.workerJob.get(worker);
    if (jobId === undefined) return;
    const meta = this.jobs.get(jobId);
    this.jobs.delete(jobId);
    this.workerJob.delete(worker);

    // A worker that errored outside our try/catch (e.g. its module failed to
    // load) is not reusable; retire it instead of retry-looping forever.
    const idleIndex = this.idle.indexOf(worker);
    if (idleIndex >= 0) this.idle.splice(idleIndex, 1);
    const workerIndex = this.workers.indexOf(worker);
    if (workerIndex >= 0) this.workers.splice(workerIndex, 1);
    worker.terminate();

    if (meta !== undefined) this.onError(meta.key, meta.revision, message);
  }
}
