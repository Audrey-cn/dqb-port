import type { BufferGeometry, Object3D } from 'three/webgpu';
import type { GLTF, GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';

/**
 * v1 BGParts were flattened before writing the GLB, losing renderer names.
 * Exact primitive slots recovered from the Unity hierarchy + BGPartsAsset.
 * Reproduce with .venv/bin/python -I pipeline/art/export_bgp_parts.py --legacy-layout
 * Omitted keys have a single selected slot, [0]. Keep both door leaves, panes,
 * water and multi-material draws. Drop alternative states and lower LODs.
 */
const legacySlots: Record<number, number[]> = {
  16: [0, 1], 17: [0, 1], 18: [0, 1], 24: [0, 1], 25: [0, 1], 27: [0, 1], 28: [0, 1],
  29: [0, 1], 31: [0, 1], 32: [0, 1], 33: [0, 1], 34: [0, 1], 36: [0, 1], 37: [0, 1],
  38: [0, 1], 40: [0, 1], 49: [0, 1], 51: [0, 1], 66: [0, 1], 67: [0, 1], 68: [0, 1],
  72: [0, 1], 73: [0, 1], 86: [0, 1], 104: [0, 1], 108: [0, 1], 109: [0, 1],
  113: [2], 115: [0, 1], 116: [0, 1], 137: [0, 1], 138: [0, 1], 139: [2], 140: [3, 4],
  141: [2], 146: [0, 1], 151: [0, 1], 154: [0, 1], 155: [0, 1], 166: [2], 170: [2],
  // Switches keep the independent housing and button. Slot 2 bakes
  // both into an immovable mesh with the same triangle count.
  171: [0, 1], 172: [0, 1], 176: [0, 1], 179: [3, 4], 181: [2], 189: [1, 2], 190: [1, 2],
  191: [1, 2], 192: [1, 2], 197: [2], 210: [2], 211: [0, 1], 212: [4, 5], 213: [3],
  216: [0, 1], 221: [0, 1], 249: [0, 1], 252: [0, 1], 253: [0, 1], 314: [0, 1],
  315: [0, 1, 2], 318: [0, 1], 319: [0, 1, 2],
};

interface SourceMaterial {
  extras?: { unityShader?: string };
  doubleSided?: boolean;
  alphaMode?: string;
  alphaCutoff?: number;
}
interface ModelDoc {
  asset: { generator?: string };
  meshes?: { name?: string; primitives: unknown[] }[];
  materials?: SourceMaterial[];
}

export interface ModelLayoutOptions {
  /** Retain the empty chapter-one pedestal alongside the first raised flag.
   * Static consumers still get exactly the raised level-one assembly. */
  includeEmptyPedestal?: boolean;
}

/** Edits the GLTFLoader parser's private copy, before texture requests. */
export function selectLegacyParts(doc: ModelDoc, options?: ModelLayoutOptions): boolean {
  if (doc.asset.generator !== 'dqb-port art pipeline / bgp') return false;
  if (doc.meshes?.length !== 1) return false;
  const mesh = doc.meshes[0];
  const match = /^bgp:(\d+)$/.exec(mesh.name ?? '');
  if (!match) return false;
  const id = Number(match[1]);
  const slots = id === 189 && options?.includeEmptyPedestal ? [0, 1, 2] : legacySlots[id] ?? [0];
  const keep = slots.map(index => mesh.primitives[index]);
  if (keep.some(p => !p)) throw new Error('Unexpected legacy layout for ' + mesh.name);
  mesh.primitives = keep;
  for (const mat of doc.materials ?? []) {
    const shader = mat.extras?.unityShader;
    if (shader === 'BOX/Parts/CullOffBase' || shader === 'BOX/Parts/CullOffBill2') {
      // The Grass main textures carry binary alpha even with Unity queue -1.
      mat.doubleSided = true;
      mat.alphaMode = 'MASK';
      mat.alphaCutoff = 0.5;
    } else if (shader === 'BOX/Parts/Transparency') {
      // The original glass is below 50% opacity, so MASK erases every pixel.
      mat.alphaMode = 'BLEND';
      delete mat.alphaCutoff;
    }
  }
  return true;
}

/** v1 mirrored normals and winding but missed the position Z axis. */
export function mirrorLegacyGeometry(root: Object3D): void {
  // A shared bufferView can produce distinct Float32Array instances. A second
  // reflection would turn the platform of flags 189–192 inside out, exposing
  // its underside at exactly the same depth as the terrain.
  const seen: Float32Array[] = [];
  root.traverse(node => {
    const g = (node as Object3D & { geometry?: BufferGeometry }).geometry;
    if (!g) return;
    const pos = g.getAttribute('position');
    if (!pos || pos.itemSize !== 3 || !(pos.array instanceof Float32Array)) return;
    const data = pos.array;
    if (!seen.some(a => a.buffer === data.buffer && a.byteOffset === data.byteOffset && a.length === data.length)) {
      seen.push(data);
      for (let i = 2; i < data.length; i += 3) data[i] = -data[i];
    }
    pos.needsUpdate = true;
    g.computeBoundingBox();
    g.computeBoundingSphere();
  });
}

// The project's narrow three declarations don't expose GLTFLoaderPlugin.
type LoaderWithPlugins = GLTFLoader & {
  register(factory: (parser: { json: ModelDoc }) => {
    name: string;
    beforeRoot(): void;
    afterRoot(model: GLTF): void;
  }): void;
};

export function installModelLayout(loader: GLTFLoader, options?: ModelLayoutOptions): void {
  (loader as LoaderWithPlugins).register(parser => {
    let legacy = false;
    return {
      name: 'DQB_model_layout',
      beforeRoot() { legacy = selectLegacyParts(parser.json, options); },
      afterRoot(model) { if (legacy) mirrorLegacyGeometry(model.scene); },
    };
  });
}
