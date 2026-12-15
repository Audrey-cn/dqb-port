import {
  BufferGeometry,
  Float32BufferAttribute,
  Mesh,
  Uint32BufferAttribute,
} from 'three/webgpu';
import type { Material, Scene } from 'three/webgpu';
import type { ChunkStore } from './chunk-store';
import { chunkKey, chunkCoord } from './chunk-store';
import type { MesherPalette } from './mesher';
import type { MeshBuffers, MeshOutput } from './mesher';
import { MesherClient } from './mesher-client';
import { takeServiceableBatch } from './load-batch';
import { snapshotChunk } from './snapshot';
import {
  createSeaMaterial,
  createSeaSurfaceMesh,
  type SeaSurfaceSpec,
} from '../render/sea-surface';

/** Supplies chunk block data on demand (fixture island or binary world). */
export type ChunkProvider = (cx: number, cy: number, cz: number) => Uint16Array | null;

export interface ChunkManagerOptions {
  store: ChunkStore;
  scene: Scene;
  provider: ChunkProvider;
  palette: MesherPalette;
  atlasColumns: number;
  atlasRows: number;
  atlasInsetU: number;
  atlasInsetV: number;
  loadRadius: number;
  verticalChunks: number;
  maxLoadedChunks: number;
  jobsPerFrame: number;
  workerCount: number;
  /** Chunk data loads per frame (wave-5 incremental streaming, default 2). */
  loadsPerFrame?: number;
  materials: { opaque: Material; transparent: Material };
  /** W17: one merged sea surface for level-area-0 cells (island only). */
  seaSurface?: SeaSurfaceSpec | null;
}

interface ChunkView {
  key: string;
  cx: number;
  cy: number;
  cz: number;
  /** Bumped whenever the chunk or its neighbours change; stale jobs are dropped. */
  revision: number;
  /** Includes empty slices. Keep it true while a replacement is in flight. */
  drawn: boolean;
  dirty: boolean;
  queued: boolean;
  pending: boolean;
  opaqueMesh: Mesh | null;
  /** Worker output kept for the merged transparent surface (W15). */
  transparentBuffers: MeshBuffers | null;
}

const NEIGHBOURS = [
  [1, 0, 0],
  [-1, 0, 0],
  [0, 1, 0],
  [0, -1, 0],
  [0, 0, 1],
  [0, 0, -1],
] as const;

/**
 * Transparent chunks render after everything else. W15 uses a very high
 * renderOrder (not 1): with the previous value the renderer's transparent sort
 * could flip the water mesh relative to opaque chunks between idle frames,
 * producing the W13 0.33-1.74% water-sheet flicker. A large fixed value pins
 * the merged transparent surface to the end of the pass deterministically.
 */
const TRANSPARENT_RENDER_ORDER = 1_000_000_000;

/**
 * Stable per-chunk sort key for the transparent pass (8 bits per axis, biased
 * so negative chunk coordinates stay unique). Rendering order is then a pure
 * function of the chunk grid, not of the camera distance.
 */
function stableChunkOrder(cx: number, cy: number, cz: number): number {
  const x = (cx + 128) & 0xff;
  const y = (cy + 128) & 0xff;
  const z = (cz + 128) & 0xff;
  return x * 65536 + y * 256 + z;
}

/**
 * Streams chunks around the player: loads block data within a radius budget,
 * queues worker meshing (nearest first, N jobs/frame), swaps geometry in when
 * the worker answers, and unloads chunks that fall out of range.
 */
export class ChunkManager {
  private readonly store: ChunkStore;
  private readonly scene: Scene;
  private readonly provider: ChunkProvider;
  private readonly palette: MesherPalette;
  private readonly atlasColumns: number;
  private readonly atlasRows: number;
  private readonly atlasInsetU: number;
  private readonly atlasInsetV: number;
  private readonly loadRadius: number;
  private readonly verticalChunks: number;
  private readonly maxLoadedChunks: number;
  private readonly jobsPerFrame: number;
  private readonly loadsPerFrame: number;
  private readonly materials: ChunkManagerOptions['materials'];

  private readonly views = new Map<string, ChunkView>();
  private readonly pending: ChunkView[] = [];
  private readonly desiredKeys = new Set<string>();
  private readonly loadQueue: { cx: number; cy: number; cz: number; d2: number }[] = [];
  /** Chunks the provider returned null for (outside the level bounds). */
  private readonly unavailableKeys = new Set<string>();
  private readonly mesher: MesherClient;

  /**
   * W15: ONE merged transparent mesh for all loaded chunks (water/glass).
   * Per-chunk transparent meshes were sorted every frame and their relative
   * order could flip between idle frames; a single geometry draws every
   * transparent face in a fixed, deterministic order (one draw call too).
   */
  private transparentMesh: Mesh | null = null;
  private transparentDirty = false;
  /** W17: fixed merged sea plane (drawn after all chunk transparency). */
  private seaMesh: Mesh | null = null;

  private centerCx = Number.NaN;
  private centerCz = Number.NaN;
  /** Desired chunks still waiting for data (W15: avoids a per-frame refresh). */
  private missingDesired = 0;
  private lastMeshMs = 0;
  private lastError: string | null = null;
  private lastLoadMs = 0;
  private lastLoadCount = 0;
  private lastLoadQueueLength = 0;

  constructor(options: ChunkManagerOptions) {
    this.store = options.store;
    this.scene = options.scene;
    this.provider = options.provider;
    this.palette = options.palette;
    this.atlasColumns = options.atlasColumns;
    this.atlasRows = options.atlasRows;
    this.atlasInsetU = options.atlasInsetU;
    this.atlasInsetV = options.atlasInsetV;
    this.loadRadius = options.loadRadius;
    this.verticalChunks = options.verticalChunks;
    this.maxLoadedChunks = options.maxLoadedChunks;
    this.jobsPerFrame = options.jobsPerFrame;
    this.loadsPerFrame = options.loadsPerFrame ?? 2;
    this.materials = options.materials;

    this.mesher = new MesherClient(
      options.workerCount,
      (key, revision, output, durationMs) => this.onMesh(key, revision, output, durationMs),
      (key, revision, message) => this.onMeshError(key, revision, message),
    );
    if (options.seaSurface !== undefined && options.seaSurface !== null) {
      this.seaMesh = createSeaSurfaceMesh(options.seaSurface, createSeaMaterial());
      this.scene.add(this.seaMesh);
    }
  }

  /** Call once per rendered frame with the player's world position. */
  update(playerX: number, playerZ: number): void {
    const cx = chunkCoord(playerX, this.store.size);
    const cz = chunkCoord(playerZ, this.store.size);
    const moved = cx !== this.centerCx || cz !== this.centerCz;
    // Refill the queue when it drains (wave 6-A): the distance-sorted queue is
    // built with the room left under maxLoadedChunks, so a level smaller than
    // the radius leaves chunks unqueued; without a refill they never load while
    // the player stands still (freecraft loaded 3 of 6 chunks). W15 only
    // refreshes when some desired chunk is still missing (no idle churn).
    const drained = this.loadQueue.length === 0 && this.views.size < this.maxLoadedChunks &&
      this.missingDesired > 0;
    if (moved || drained) {
      this.centerCx = cx;
      this.centerCz = cz;
      this.refresh();
    }
    this.pump();
    this.flushTransparent();
  }

  /**
   * Synchronous warm-up used once at boot: refreshes the desired set and loads
   * up to `budget` chunks immediately so the spawn column exists on tick 1.
   */
  warmup(playerX: number, playerZ: number, budget = 9): void {
    this.centerCx = chunkCoord(playerX, this.store.size);
    this.centerCz = chunkCoord(playerZ, this.store.size);
    this.refresh();
    this.pumpLoads(budget);
    this.pump();
  }

  get lastLoadDurationMs(): number {
    return this.lastLoadMs;
  }

  get lastLoadChunkCount(): number {
    return this.lastLoadCount;
  }

  get pendingLoadChunks(): number {
    return this.loadQueue.length;
  }

  get streamLine(): string {
    return `load ${this.lastLoadCount} chunk${this.lastLoadCount === 1 ? '' : 's'} ${this.lastLoadMs.toFixed(1)} ms · queued ${this.lastLoadQueueLength}`;
  }

  get loadedChunks(): number {
    return this.views.size;
  }

  columnReady(cx:number,cz:number):boolean {
    for(let cy=0;cy<this.verticalChunks;cy++){
      if(!this.views.get(chunkKey(cx,cy,cz))?.drawn)return false;
    }
    return true;
  }

  get meshedChunks(): number {
    let count = 0;
    for (const view of this.views.values()) {
      if (view.opaqueMesh !== null || view.transparentBuffers !== null) count++;
    }
    return count;
  }

  get queuedJobs(): number {
    return this.pending.length;
  }

  get activeJobs(): number {
    return this.mesher.inFlight;
  }

  get lastMeshDurationMs(): number {
    return this.lastMeshMs;
  }

  get lastMeshError(): string | null {
    return this.lastError;
  }

  /**
   * Marks the chunk containing (x, y, z) and its six neighbours dirty so an
   * edited cell is remeshed. Returns false when that chunk is not loaded (callers
   * must not edit unloaded chunks anyway).
   */
  invalidateBlock(x: number, y: number, z: number): boolean {
    const size = this.store.size;
    const cx = chunkCoord(x, size);
    const cy = chunkCoord(y, size);
    const cz = chunkCoord(z, size);
    const view = this.views.get(chunkKey(cx, cy, cz));
    if (view === undefined) return false;
    view.revision++;
    view.dirty = true;
    this.enqueue(view);
    this.markNeighboursDirty(cx, cy, cz);
    return true;
  }

  dispose(): void {
    for (const view of this.views.values()) this.disposeMeshes(view);
    this.views.clear();
    this.disposeTransparentMesh();
    if (this.seaMesh !== null) {
      this.scene.remove(this.seaMesh);
      this.seaMesh.geometry.dispose();
      this.seaMesh = null;
    }
    this.pending.length = 0;
    this.mesher.dispose();
  }

  private refresh(): void {
    this.desiredKeys.clear();
    this.loadQueue.length = 0;
    this.missingDesired = 0;
    // Mesh jobs already submitted/queued are preserved across refills; only
    // the load queue is rebuilt here.

    const radius = this.loadRadius;
    const candidates: { cx: number; cy: number; cz: number; d2: number }[] = [];

    for (let dz = -radius; dz <= radius; dz++) {
      for (let dx = -radius; dx <= radius; dx++) {
        const horizontal = dx * dx + dz * dz;
        if (horizontal > radius * radius) continue;
        for (let cy = 0; cy < this.verticalChunks; cy++) {
          candidates.push({
            cx: this.centerCx + dx,
            cy,
            cz: this.centerCz + dz,
            d2: horizontal,
          });
        }
      }
    }
    candidates.sort((a, b) => a.d2 - b.d2);

    for (const candidate of candidates) {
      const key = chunkKey(candidate.cx, candidate.cy, candidate.cz);
      this.desiredKeys.add(key);
      if (this.views.has(key)) continue;
      if (this.unavailableKeys.has(key)) continue;
      if (this.store.getChunk(candidate.cx, candidate.cy, candidate.cz) !== undefined) {
        // Data already present (e.g. a provider preloaded into the store).
        const view = this.makeView(candidate);
        this.views.set(key, view);
        this.markNeighboursDirty(candidate.cx, candidate.cy, candidate.cz);
        this.enqueue(view);
        continue;
      }
      if (this.views.size + this.loadQueue.length < this.maxLoadedChunks) {
        this.loadQueue.push(candidate);
        this.missingDesired++;
      }
    }

    // Unload chunks that fell out of range immediately (cheap vs generation).
    for (const [key, view] of this.views) {
      if (!this.desiredKeys.has(key)) {
        this.disposeMeshes(view);
        view.pending = false;
        this.views.delete(key);
        this.store.deleteChunk(view.cx, view.cy, view.cz);
      }
    }
    this.lastLoadQueueLength = this.loadQueue.length;
  }

  private makeView(candidate: { cx: number; cy: number; cz: number }): ChunkView {
    return {
      key: chunkKey(candidate.cx, candidate.cy, candidate.cz),
      cx: candidate.cx,
      cy: candidate.cy,
      cz: candidate.cz,
      revision: 0,
      drawn: false,
      dirty: true,
      queued: false,
      pending: false,
      opaqueMesh: null,
      transparentBuffers: null,
    };
  }

  /**
   * Loads at most `budget` queued chunks (incremental: the old implementation
   * generated every missing chunk inside refresh(), which caused the island
   * boundary hitch). Returns the number loaded.
   */
  private pumpLoads(budget = this.loadsPerFrame): number {
    const start = performance.now();
    let loaded = 0;
    const batch = takeServiceableBatch(
      this.loadQueue,
      budget,
      this.views.size,
      this.maxLoadedChunks,
      this.unavailableKeys,
      (candidate) => chunkKey(candidate.cx, candidate.cy, candidate.cz),
    );
    for (const candidate of batch) {
      const key = chunkKey(candidate.cx, candidate.cy, candidate.cz);
      if (!this.desiredKeys.has(key) || this.views.has(key)) continue;

      const data = this.provider(candidate.cx, candidate.cy, candidate.cz);
      if (data === null) {
        // Outside the level bounds: remember it so it never eats load budget.
        this.unavailableKeys.add(key);
        continue;
      }
      const chunk = this.store.ensureChunk(candidate.cx, candidate.cy, candidate.cz);
      if (data.length !== chunk.blocks.length) {
        throw new Error(
          `Chunk provider returned ${data.length} blocks for ${key}, expected ${chunk.blocks.length}`,
        );
      }
      chunk.blocks.set(data);

      const view = this.makeView(candidate);
      this.views.set(key, view);
      this.markNeighboursDirty(candidate.cx, candidate.cy, candidate.cz);
      this.enqueue(view);
      loaded++;
    }
    this.lastLoadCount = loaded;
    this.lastLoadMs = performance.now() - start;
    this.lastLoadQueueLength = this.loadQueue.length;
    return loaded;
  }

  private markNeighboursDirty(cx: number, cy: number, cz: number): void {
    for (const [dx, dy, dz] of NEIGHBOURS) {
      const view = this.views.get(chunkKey(cx + dx, cy + dy, cz + dz));
      if (view === undefined) continue;
      view.revision++;
      view.dirty = true;
      this.enqueue(view);
    }
  }

  private enqueue(view: ChunkView): void {
    if (view.pending || view.queued || !view.dirty) return;
    if (!this.views.has(view.key)) return;
    view.pending = true;
    this.pending.push(view);
  }

  private pump(): void {
    this.pumpLoads();
    let submitted = 0;
    while (this.pending.length > 0) {
      if (submitted >= this.jobsPerFrame || this.mesher.capacity === 0) return;

      const view = this.pending.shift();
      if (view === undefined) return;
      view.pending = false;

      if (!this.views.has(view.key) || view.queued || !view.dirty) continue;

      const padded = snapshotChunk(this.store, view.cx, view.cy, view.cz);
      if (padded === null) {
        view.dirty = false;
        continue;
      }

      view.revision++;
      view.dirty = false;
      view.queued = true;

      const accepted = this.mesher.submit({
        key: view.key,
        revision: view.revision,
        input: {
          size: this.store.size,
          padded,
          palette: this.palette,
          atlasColumns: this.atlasColumns,
          atlasRows: this.atlasRows,
          atlasInsetU: this.atlasInsetU,
          atlasInsetV: this.atlasInsetV,
        },
      });

      if (!accepted) {
        view.queued = false;
        view.dirty = true;
        view.pending = true;
        this.pending.unshift(view);
        return;
      }
      submitted++;
    }
  }

  private onMesh(key: string, revision: number, output: MeshOutput, durationMs: number): void {
    this.lastMeshMs = durationMs;
    const view = this.views.get(key);
    if (view === undefined) return; // chunk was unloaded while the job ran
    view.queued = false;

    if (revision !== view.revision) {
      // A neighbour changed while this job was in flight; mesh again.
      view.dirty = true;
      this.enqueue(view);
      return;
    }

    this.disposeMeshes(view);
    this.assignOpaque(view, output.opaque);
    view.drawn = true;
    // Transparent faces are not their own mesh: they feed the single merged
    // surface, rebuilt once per frame when any chunk changed.
    view.transparentBuffers = output.transparent;
    if (output.transparent !== null) this.transparentDirty = true;
    view.dirty = false;
  }

  private onMeshError(key: string, _revision: number, message: string): void {
    this.lastError = message;
    const view = this.views.get(key);
    if (view === undefined) return;
    view.queued = false;
    view.dirty = true;
    this.enqueue(view);
  }

  private assignOpaque(view: ChunkView, buffers: MeshOutput['opaque']): void {
    if (buffers === null || buffers.faceCount === 0) return;

    const geometry = new BufferGeometry();
    geometry.setAttribute('position', new Float32BufferAttribute(buffers.positions, 3));
    geometry.setAttribute('normal', new Float32BufferAttribute(buffers.normals, 3));
    geometry.setAttribute('uv', new Float32BufferAttribute(buffers.uvs, 2));
    geometry.setAttribute('ao', new Float32BufferAttribute(buffers.ao, 1));
    geometry.setIndex(new Uint32BufferAttribute(buffers.indices, 1));
    geometry.computeBoundingSphere();

    const mesh = new Mesh(geometry, this.materials.opaque);
    mesh.name = `chunk ${view.key} opaque`;
    mesh.renderOrder = 0;
    mesh.position.set(
      view.cx * this.store.size,
      view.cy * this.store.size,
      view.cz * this.store.size,
    );
    // Static world mesh: bake the local matrix once and skip per-frame updates
    // (W15 state-churn guard).
    mesh.updateMatrixWorld(true);
    mesh.matrixAutoUpdate = false;

    this.scene.add(mesh);
    view.opaqueMesh = mesh;
  }

  /**
   * W15 transparent pass: concatenate every loaded chunk's transparent faces
   * into ONE geometry, ordered by chunk coordinate. A single mesh removes the
   * per-frame transparent object sort (the source of the W13 0.33-1.74%
   * water-sheet flicker) and keeps `depthWrite:false` + a fixed renderOrder.
   * One draw call replaces up to ~N transparent chunk draw calls.
   */
  private flushTransparent(): void {
    if (!this.transparentDirty) return;
    this.transparentDirty = false;
    this.rebuildTransparentMesh();
  }

  private rebuildTransparentMesh(): void {
    const views = [...this.views.values()]
      .filter((view) => view.transparentBuffers !== null && view.transparentBuffers.faceCount > 0)
      .sort((a, b) =>
        stableChunkOrder(a.cx, a.cy, a.cz) - stableChunkOrder(b.cx, b.cy, b.cz) ||
        a.key.localeCompare(b.key),
      );
    if (views.length === 0) {
      this.disposeTransparentMesh();
      return;
    }

    let vertexCount = 0;
    let indexCount = 0;
    for (const view of views) {
      const buffers = view.transparentBuffers;
      if (buffers === null) continue;
      vertexCount += buffers.positions.length / 3;
      indexCount += buffers.indices.length;
    }
    const positions = new Float32Array(vertexCount * 3);
    const normals = new Float32Array(vertexCount * 3);
    const uvs = new Float32Array(vertexCount * 2);
    const ao = new Float32Array(vertexCount);
    const indices = new Uint32Array(indexCount);
    let vertexOffset = 0;
    let indexOffset = 0;
    for (const view of views) {
      const buffers = view.transparentBuffers;
      if (buffers === null) continue;
      // Worker positions are chunk-local; translate to world space once here.
      const ox = view.cx * this.store.size;
      const oy = view.cy * this.store.size;
      const oz = view.cz * this.store.size;
      let p = vertexOffset * 3;
      for (let i = 0; i < buffers.positions.length; i += 3) {
        positions[p] = buffers.positions[i] + ox;
        positions[p + 1] = buffers.positions[i + 1] + oy;
        positions[p + 2] = buffers.positions[i + 2] + oz;
        p += 3;
      }
      normals.set(buffers.normals, vertexOffset * 3);
      uvs.set(buffers.uvs, vertexOffset * 2);
      ao.set(buffers.ao, vertexOffset);
      for (let i = 0; i < buffers.indices.length; i++) {
        indices[indexOffset + i] = buffers.indices[i] + vertexOffset;
      }
      vertexOffset += buffers.positions.length / 3;
      indexOffset += buffers.indices.length;
    }

    const geometry = new BufferGeometry();
    geometry.setAttribute('position', new Float32BufferAttribute(positions, 3));
    geometry.setAttribute('normal', new Float32BufferAttribute(normals, 3));
    geometry.setAttribute('uv', new Float32BufferAttribute(uvs, 2));
    geometry.setAttribute('ao', new Float32BufferAttribute(ao, 1));
    geometry.setIndex(new Uint32BufferAttribute(indices, 1));
    geometry.computeBoundingSphere();

    if (this.transparentMesh === null) {
      const mesh = new Mesh(geometry, this.materials.transparent);
      mesh.name = 'world transparent';
      // Fixed pass order after all opaque chunks; no distance term.
      mesh.renderOrder = TRANSPARENT_RENDER_ORDER;
      mesh.frustumCulled = false;
      mesh.matrixAutoUpdate = false;
      mesh.updateMatrixWorld(true);
      this.scene.add(mesh);
      this.transparentMesh = mesh;
    } else {
      this.transparentMesh.geometry.dispose();
      this.transparentMesh.geometry = geometry;
    }
  }

  private disposeTransparentMesh(): void {
    if (this.transparentMesh === null) return;
    this.scene.remove(this.transparentMesh);
    this.transparentMesh.geometry.dispose();
    this.transparentMesh = null;
  }

  private disposeMeshes(view: ChunkView): void {
    if (view.opaqueMesh !== null) {
      this.scene.remove(view.opaqueMesh);
      view.opaqueMesh.geometry.dispose();
      view.opaqueMesh = null;
    }
    if (view.transparentBuffers !== null) {
      view.transparentBuffers = null;
      this.transparentDirty = true;
    }
  }
}
