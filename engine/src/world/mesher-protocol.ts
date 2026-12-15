import type { MeshBuffers, MesherInput } from './mesher';

/** Messages between the main thread and the mesher Worker. */
export interface MeshJobMessage {
  type: 'mesh';
  jobId: number;
  input: MesherInput;
}

export interface MeshResultMessage {
  type: 'mesh';
  jobId: number;
  opaque: MeshBuffers | null;
  transparent: MeshBuffers | null;
  durationMs: number;
}

export interface MeshErrorMessage {
  type: 'error';
  jobId: number;
  message: string;
}

export type WorkerRequest = MeshJobMessage;
export type WorkerResponse = MeshResultMessage | MeshErrorMessage;
