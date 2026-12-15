import type { Texture } from 'three/webgpu';
import type { ModelAsset, AssetProgress, ManifestEntry, AssetKind } from './types';
import { ASSET_KINDS } from './types';
import type { WorldFile } from './world-format';
import { parseWorldFile } from './world-format';
import { fetchBytes } from './loaders/fetch';
import { decodeTable } from './loaders/table';
import { decodeTexture } from './loaders/texture';
import { decodeModel } from './loaders/model';
import { decodeAudio } from './loaders/audio';
import { decodeVideo } from './loaders/video';

/**
 * AssetRegistry: loads /assets/manifest.json, then lazily loads typed assets by
 * kind with caching, deduplication, byte progress and real cancellation
 * (fetch + AbortController; text/GLB/image/audio/video all share one path).
 *
 * No SharedArrayBuffer and no cross-origin-isolation requirement: everything
 * here works on a plain HTTPS (or localhost) page.
 */
export class AssetRegistry {
  readonly baseUrl: string;

  private manifestById: Map<string, ManifestEntry> | null = null;
  private manifestEntries: readonly ManifestEntry[] = [];

  private readonly cache = new Map<string, Promise<unknown>>();
  private readonly aborters = new Map<string, AbortController>();
  /** Bytes received so far per in-flight asset. */
  private readonly received = new Map<string, number>();
  private readonly listeners = new Set<(progress: AssetProgress) => void>();

  private totalBytes = 0;
  private completedBytes = 0;
  private completedCount = 0;

  constructor(baseUrl = '/assets/') {
    this.baseUrl = baseUrl.endsWith('/') ? baseUrl : `${baseUrl}/`;
  }

  async loadManifest(file = 'manifest.json'): Promise<void> {
    const url = this.baseUrl + file;
    const response = await fetch(url);
    if (!response.ok) {
      throw new Error(`Manifest request failed: ${response.status} ${response.statusText} (${url})`);
    }
    const data = await decodeTable(new Uint8Array(await response.arrayBuffer()),url);
    const entries = parseManifest(data, url);

    this.manifestEntries = entries;
    this.manifestById = new Map(entries.map((entry) => [entry.id, entry]));
    this.totalBytes = entries.reduce((sum, entry) => sum + entry.bytes, 0);
    this.completedBytes = 0;
    this.completedCount = 0;
    this.emit();
  }

  get entries(): readonly ManifestEntry[] {
    return this.manifestEntries;
  }

  entry(id: string): ManifestEntry {
    if (this.manifestById === null) throw new Error('AssetRegistry: manifest not loaded');
    const entry = this.manifestById.get(id);
    if (entry === undefined) throw new Error(`AssetRegistry: unknown asset id "${id}"`);
    return entry;
  }

  get progress(): AssetProgress {
    let inflightBytes = 0;
    for (const [id, bytes] of this.received) {
      const declared = this.manifestById?.get(id)?.bytes ?? bytes;
      inflightBytes += Math.min(bytes, declared);
    }
    const totalBytes = this.totalBytes;
    const loadedBytes = Math.min(this.completedBytes + inflightBytes, totalBytes);
    return {
      loadedBytes,
      totalBytes,
      loadedCount: this.completedCount,
      totalCount: this.manifestEntries.length,
      fraction: totalBytes > 0 ? loadedBytes / totalBytes : 0,
    };
  }

  onProgress(listener: (progress: AssetProgress) => void): () => void {
    this.listeners.add(listener);
    listener(this.progress);
    return () => this.listeners.delete(listener);
  }

  /** Loads (or returns the cached) asset. Rejections are not cached. */
  load<T>(id: string): Promise<T> {
    const cached = this.cache.get(id);
    if (cached !== undefined) return cached as Promise<T>;

    const entry = this.entry(id);
    const controller = new AbortController();
    this.aborters.set(id, controller);
    this.received.set(id, 0);

    const promise = this.loadEntry(entry, controller.signal)
      .then((result) => {
        this.completedBytes += entry.bytes;
        this.completedCount++;
        this.received.delete(id);
        this.aborters.delete(id);
        this.emit();
        return result;
      })
      .catch((error: unknown) => {
        this.cache.delete(id);
        this.aborters.delete(id);
        this.received.delete(id);
        this.emit();
        throw error;
      });

    this.cache.set(id, promise);
    return promise as Promise<T>;
  }

  table<T = unknown>(id: string): Promise<T> {
    return this.loadTyped<T>(id, 'table');
  }

  world(id: string): Promise<WorldFile> {
    return this.loadTyped<WorldFile>(id, 'world');
  }

  model(id: string): Promise<ModelAsset> {
    return this.loadTyped<ModelAsset>(id, 'model');
  }

  texture(id: string): Promise<Texture> {
    return this.loadTyped<Texture>(id, 'texture');
  }

  audio(id: string): Promise<AudioBuffer> {
    return this.loadTyped<AudioBuffer>(id, 'audio');
  }

  video(id: string): Promise<HTMLVideoElement> {
    return this.loadTyped<HTMLVideoElement>(id, 'video');
  }

  /** Aborts an in-flight load; waiters see an AbortError. */
  cancel(id: string): void {
    this.aborters.get(id)?.abort();
    this.aborters.delete(id);
    this.cache.delete(id);
    this.received.delete(id);
    this.emit();
  }

  dispose(): void {
    for (const controller of this.aborters.values()) controller.abort();
    this.aborters.clear();
    this.cache.clear();
    this.received.clear();
    this.listeners.clear();
  }

  private loadTyped<T>(id: string, expected: AssetKind): Promise<T> {
    const entry = this.entry(id);
    if (entry.kind !== expected) {
      return Promise.reject(
        new Error(`Asset "${id}" is kind "${entry.kind}", requested as "${expected}"`),
      );
    }
    return this.load<T>(id);
  }

  private async loadEntry(entry: ManifestEntry, signal: AbortSignal): Promise<unknown> {
    const url = this.baseUrl + entry.path;
    const bytes = await fetchBytes(url, signal, (count) => this.addReceived(entry.id, count));

    switch (entry.kind) {
      case 'table':
        return decodeTable(bytes, url);
      case 'world':
        return parseWorldFile(bytes.buffer as ArrayBuffer);
      case 'texture':
        return decodeTexture(bytes, url);
      case 'model': {
        const directory = url.slice(0, url.lastIndexOf('/') + 1);
        const gltf = await decodeModel(bytes, directory);
        const model: ModelAsset = { scene: gltf.scene, animations: gltf.animations };
        return model;
      }
      case 'audio':
        return decodeAudio(bytes, url);
      case 'video':
        return decodeVideo(bytes, url);
    }
  }

  private addReceived(id: string, count: number): void {
    this.received.set(id, (this.received.get(id) ?? 0) + count);
    this.emit();
  }

  private emit(): void {
    if (this.listeners.size === 0) return;
    const progress = this.progress;
    for (const listener of this.listeners) listener(progress);
  }
}

function parseManifest(data: unknown, url: string): ManifestEntry[] {
  if (!Array.isArray(data)) {
    throw new Error(`Manifest "${url}" must be a JSON array of asset entries`);
  }

  const entries: ManifestEntry[] = [];
  const ids = new Set<string>();
  for (const raw of data) {
    if (typeof raw !== 'object' || raw === null) {
      throw new Error(`Manifest "${url}": entry is not an object`);
    }
    const record = raw as Record<string, unknown>;
    const id = record.id;
    const kind = record.kind;
    const path = record.path;
    const bytes = record.bytes;
    const source = record.source;

    if (typeof id !== 'string' || id.length === 0) {
      throw new Error(`Manifest "${url}": entry has no string id`);
    }
    if (ids.has(id)) throw new Error(`Manifest "${url}": duplicate id "${id}"`);
    ids.add(id);
    if (typeof kind !== 'string' || !ASSET_KINDS.includes(kind as AssetKind)) {
      throw new Error(`Manifest "${url}": asset "${id}" has unsupported kind "${String(kind)}"`);
    }
    if (typeof path !== 'string' || path.length === 0) {
      throw new Error(`Manifest "${url}": asset "${id}" has no path`);
    }
    if (typeof bytes !== 'number' || !Number.isFinite(bytes) || bytes < 0) {
      throw new Error(`Manifest "${url}": asset "${id}" has invalid bytes`);
    }
    if (typeof source !== 'string') {
      throw new Error(`Manifest "${url}": asset "${id}" has no source`);
    }

    const meta =
      typeof record.meta === 'object' && record.meta !== null
        ? (record.meta as Record<string, unknown>)
        : undefined;

    entries.push({
      id,
      kind: kind as AssetKind,
      path,
      bytes,
      source,
      ...(meta !== undefined ? { meta } : {}),
    });
  }

  return entries;
}
