import { meshChunk } from './mesher';
import type { MeshResultMessage, MeshErrorMessage, WorkerRequest } from './mesher-protocol';

/**
 * Module Worker entry. One job = one chunk snapshot; arrays are transferred
 * back (not copied) so the main thread never blocks on meshing.
 *
 * The scope is typed ad hoc because tsconfig includes the DOM lib (for the
 * app) and pulling in the WebWorker lib as well would collide with DOM globals.
 */
interface WorkerScope {
  addEventListener(type: 'message', listener: (event: MessageEvent<WorkerRequest>) => void): void;
  postMessage(message: unknown, transfer?: Transferable[]): void;
}

const scope = self as unknown as WorkerScope;

scope.addEventListener('message', (event) => {
  const request = event.data;
  if (request.type !== 'mesh') return;

  const start = performance.now();
  try {
    const output = meshChunk(request.input);
    const result: MeshResultMessage = {
      type: 'mesh',
      jobId: request.jobId,
      opaque: output.opaque,
      transparent: output.transparent,
      durationMs: performance.now() - start,
    };

    const transfer: ArrayBuffer[] = [];
    for (const buffers of [output.opaque, output.transparent]) {
      if (buffers === null) continue;
      transfer.push(
        buffers.positions.buffer as ArrayBuffer,
        buffers.normals.buffer as ArrayBuffer,
        buffers.uvs.buffer as ArrayBuffer,
        buffers.ao.buffer as ArrayBuffer,
        buffers.indices.buffer as ArrayBuffer,
      );
    }
    scope.postMessage(result, transfer);
  } catch (error) {
    const message: MeshErrorMessage = {
      type: 'error',
      jobId: request.jobId,
      message: error instanceof Error ? error.message : String(error),
    };
    scope.postMessage(message);
  }
});
