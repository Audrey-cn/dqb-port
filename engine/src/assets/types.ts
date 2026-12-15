import type { Object3D } from 'three/webgpu';

/** Asset kinds understood by the registry; mirrors manifest.json. */
export const ASSET_KINDS = ['table', 'world', 'model', 'texture', 'audio', 'video'] as const;
export type AssetKind = (typeof ASSET_KINDS)[number];

export interface ManifestEntry {
  id: string;
  kind: AssetKind;
  /** Path relative to the assets base URL (e.g. "fixtures/tables/blocks.json"). */
  path: string;
  /** Expected byte size, used for load progress weighting. */
  bytes: number;
  /** Provenance, e.g. "fixture" or the pipeline stage that produced it. */
  source: string;
  meta?: Record<string, unknown>;
}

export interface AssetProgress {
  loadedBytes: number;
  totalBytes: number;
  loadedCount: number;
  totalCount: number;
  /** [0, 1] byte-weighted completion. */
  fraction: number;
}

export interface ModelAsset {
  scene: Object3D;
  animations: unknown[];
}
