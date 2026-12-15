/**
 * BGParts (furniture / doors / lamps / stations) from the curated art dump.
 *
 * Wave 6-E: the exported GLBs now carry real glTF materials
 * (`baseColorTexture` / `normalTexture` / `alphaMode` / `doubleSided`) and
 * reference shared external PNGs by *relative* URI (`textures/<sha16>.png`).
 * Every part is therefore loaded once with GLTFLoader using the GLB's own
 * directory as the resource base (so those relative URIs resolve) and cached
 * per part key; each marker/placed part is a static deep clone of that scene
 * (no skeleton/clone utilities are needed — BGParts are rigid meshes).
 *
 * Do NOT merge primitives into one flat material: a part has 1-3 glTF
 * primitives, each with its own material, and the texture is the whole point.
 *
 * The shared model loader selects the high-detail static assembly and
 * applies two-sided alpha cutouts to foliage. Remaining approximations:
 * no animated submodel switching or view-facing billboarding, additive
 * (`EffectAddBlend`) is BLEND, and `_MainTex2`/mask/flow maps are not
 * represented. A part without exported geometry gets a deterministic
 * per-key colour box plus one console warning (never a white mass).
 *
 * The anchor/footprint/rotation mapping lives in `bgpart-geometry.ts`; it is
 * derived from the exported record bytes (README-WAVE6 §D).
 */
import {
  BufferGeometry,
  Float32BufferAttribute,
  Mesh,
  MeshBasicMaterial,
  Uint32BufferAttribute,
} from 'three/webgpu';
import type { Material, Object3D, Scene } from 'three/webgpu';
import { Lamps } from '../render/lamps';
import {onTerrain} from '../render/field-visibility';
import { doorAngle, doorSpec } from './door-motion';
import { bgPartModelYaw, PartBatches } from '../render/part-batches';
import { decodeModel } from '../assets/loaders/model';
import type { AssetRegistry } from '../assets/registry';
import { createTaskQueue, type TaskQueue } from '../core/concurrency';
import { bgPartModelCentre, type BgPartCell, type BgPartCellCoord } from './bgpart-geometry';
import { readMining, type MiningProfile } from './mining';

export interface BgPartDefinition {
  key: number;
  footstep?: number;
  hp?: number;
  mining?: MiningProfile;
  drops?: readonly { item: number; count: number }[];
  name: string;
  cell: BgPartCell;
  roomObject: number;
  isRoom: number;
  isLight: boolean;
  lightRadius: number;
  glb: string;
  bytes: number;
  /** Part has ≥1 glTF material with a base-colour texture. */
  textured: boolean;
  /** glTF material / primitive counts from the art index (0 for old exports). */
  materials: number;
  primitives: number;
}

export class BgPartTable {
  private readonly byKey = new Map<number, BgPartDefinition>();

  constructor(parts: readonly BgPartDefinition[]) {
    for (const part of parts) this.byKey.set(part.key, part);
  }

  get(key: number): BgPartDefinition | undefined {
    return this.byKey.get(key);
  }

  get count(): number {
    return this.byKey.size;
  }

  all(): readonly BgPartDefinition[] {
    return [...this.byKey.values()];
  }
}

export function parseBgPartTable(data: unknown): BgPartTable {
  const root = asObject(data, 'bgp');
  const rows = root.parts;
  if (!Array.isArray(rows)) throw new Error('BGParts: "parts" must be an array');
  const parts: BgPartDefinition[] = [];
  for (const raw of rows) {
    const record = asObject(raw, 'part');
    const cell = asObject(record.cell, 'part.cell');
    const key = record.key;
    if (typeof key !== 'number') continue;
    parts.push({
      key,
      footstep: typeof record.footstep === 'number' ? record.footstep : undefined,
      hp: typeof record.hp === 'number' ? record.hp : 255,
      mining: readMining(record.mining),
      drops: Array.isArray(record.drops) ? record.drops.flatMap(row =>
        Array.isArray(row) && Number.isInteger(row[0]) && row[0] > 0 && Number.isInteger(row[1]) && row[1] > 0
          ? [{ item: row[0], count: row[1] }] : []) : [],
      name: typeof record.name === 'string' ? record.name : `${key}`,
      cell: {
        x: typeof cell.x === 'number' ? cell.x : 1,
        y: typeof cell.y === 'number' ? cell.y : 1,
        z: typeof cell.z === 'number' ? cell.z : 1,
      },
      roomObject: typeof record.roomObject === 'number' ? record.roomObject : 0,
      isRoom: typeof record.isRoom === 'number' ? record.isRoom : 0,
      isLight: record.isLight === true,
      lightRadius: typeof record.lightRadius === 'number' ? record.lightRadius : 0,
      glb: typeof record.glb === 'string' ? record.glb : '',
      bytes: typeof record.bytes === 'number' ? record.bytes : 0,
      textured: record.textured === true,
      materials: typeof record.materials === 'number' ? record.materials : 0,
      primitives: typeof record.primitives === 'number' ? record.primitives : 0,
    });
  }
  return new BgPartTable(parts);
}

export interface PlacedBgPart {
  key: number;
  x: number;
  y: number;
  z: number;
  dir: number;
  scene: Object3D;
}

export interface BgPartRenderSummary {
  /** Records given to renderMarkers. */
  markerRecords: number;
  /** Records whose part has an exported GLB. */
  markerInstances: number;
  /** Distinct part keys drawn as clones (one cached scene each). */
  markerKeys: number;
  /** Records with no exported GLB (deterministic-colour marker box fallback). */
  missing: number;
  missingReasons: string[];
  placed: number;
  /** Distinct loaded part scenes that carry textured glTF materials. */
  texturedKeys: number;
}

interface PartScene {
  root: Object3D;
  cell: BgPartCell;
  name: string;
  textured: boolean;
}

const FALLBACK_SIZE = 0.24;
type Marker = { id: number; x: number; y: number; z: number; dir: number };
const anchorKey = (record: Marker) => [record.x, record.y, record.z].join(',');

/** Renders header m_bgParts records and player-placed parts. */
export class BgPartRenderer {
  private readonly scene: Scene;
  private readonly lamps:Lamps;
  private readonly batches:PartBatches;
  private readonly registry: AssetRegistry;
  private readonly table: BgPartTable;
  private readonly parts = new Map<number, Promise<PartScene>>();
  private readonly queue: TaskQueue;
  // Each pending request is owned by its record identity. Removal and
  // replacement invalidate even a load for the same id at the same anchor.
  private readonly pending = new Map<string, Marker>();
  private disposed = false;
  private readonly at = new Map<string, Object3D>();
  private flagRaised = true;
  private readonly flagRoots = new Set<Object3D>();
  private readonly fallbackMaterials = new Map<number, MeshBasicMaterial>();
  private readonly fallbackGeometry = unitBoxGeometry(FALLBACK_SIZE);
  readonly placed: PlacedBgPart[] = [];
  private stats: BgPartRenderSummary = {
    markerRecords: 0,
    markerInstances: 0,
    markerKeys: 0,
    missing: 0,
    missingReasons: [],
    placed: 0,
    texturedKeys: 0,
  };

  constructor(scene: Scene, registry: AssetRegistry, table: BgPartTable, queue?: TaskQueue) {
    this.scene = scene;
    this.lamps = new Lamps(scene, registry.baseUrl);
    this.batches = new PartBatches(scene);
    this.registry = registry;
    this.table = table;
    this.queue = queue ?? createTaskQueue(6);
  }

  get summary(): BgPartRenderSummary {
    return { ...this.stats, placed: this.placed.length };
  }

  /** Works while the map's GLBs are still loading, and on an already
   * mounted map. Never mutate the prefab shared by subsequent placements. */
  setFlagRaised(raised: boolean): void {
    this.flagRaised = raised;
    for (const root of this.flagRoots) this.applyFlagLevel(root);
  }

  private applyFlagLevel(root: Object3D): void {
    // Legacy 189 slots 0 and 1+2 each include the stone platform. Drawing
    // both would put the same surfaces at the same depth.
    const meshes: Mesh[] = [];
    root.traverse(node => { if (node instanceof Mesh) meshes.push(node); });
    if (meshes.length !== 3) return;
    meshes[0].visible = !this.flagRaised;
    meshes[1].visible = meshes[2].visible = this.flagRaised;
  }

  /** Rigid GLB leaves are authored together at their closed positions.
   * Rotate each leaf about its jamb, without translating the whole doorway. */
  setDoorAngle(key:string,id:number,angle:number):void {
    const root = this.at.get(key), spec = doorSpec(id);
    if (!root || !spec || root instanceof Mesh && root.geometry===this.fallbackGeometry) return;
    let leaf = 0;
    root.traverse(node => {
      if (!(node instanceof Mesh)) return;
      const yaw = doorAngle(angle,leaf);
      const x = leaf===0 ? spec.hingeX : -spec.hingeX, z = spec.hingeZ;
      const c=Math.cos(yaw), s=Math.sin(yaw);
      node.rotation.y=yaw;
      node.position.set(x*(1-c)-z*s,0,z*(1-c)+x*s);
      leaf++;
    });
  }

  get offLights(): string[] { return this.lamps.offLights; }

  setLight(key: string, on: boolean): boolean {
    return this.lamps.setLight(key, on);
  }

  toggleBySwitch(anchor: BgPartCellCoord, id: number): string[] {
    const key = [anchor.x,anchor.y,anchor.z].join(',');
    return this.lamps.press(anchor, id, this.at.get(key));
  }

  /** Warm the shared prefab cache without reserving a cell or drawing. */
  async prepare(key: number): Promise<boolean> {
    const part = this.table.get(key);
    if (this.disposed || !part?.glb) return false;
    try {
      await this.partScene(key, part);
      return !this.disposed;
    } catch {
      return false;
    }
  }

  /** Commit only the latest request and release any previous occupant. */
  private claim(record: Marker): boolean {
    const key = anchorKey(record);
    if (this.pending.get(key) !== record) return false;
    this.removeAt(key);
    return true;
  }

  /**
   * Renders every header bgPart record whose id is in the curated table.
   * Records without a model get a small deterministic-colour box plus a logged
   * reason, so a missing part stays visible (its 255 cell is hidden by
   * `buildRealPalette`) and can never read as a white mass.
   */
  async renderMarkers(
    markers: readonly Marker[],
    onProgress?: (done: number, total: number) => void,
  ): Promise<BgPartRenderSummary> {
    if (this.disposed) return this.summary;
    this.stats.markerRecords = markers.length;
    const groups = new Map<number, Marker[]>();
    const missing: Marker[] = [];
    const reasons = new Set<string>();
    for (const source of markers) {
      const marker = { ...source };
      this.pending.set(anchorKey(marker), marker);
      const part = this.table.get(marker.id);
      if (part === undefined || part.glb.length === 0) {
        missing.push(marker);
        reasons.add(part === undefined
          ? `bgPart ${marker.id}: not in the curated real/bgp/index.json (${this.table.count} parts exported)`
          : `bgPart ${marker.id} ${part.name}: index entry has no glb path`);
        continue;
      }
      let list = groups.get(marker.id);
      if (list === undefined) {
        list = [];
        groups.set(marker.id, list);
      }
      list.push(marker);
    }

    let done = 0;
    const keys = [...groups.keys()];
    // Wave 8: bounded concurrent queue (shared with the cast spawn) instead of
    // an unbounded Promise.all over every part key.
    await Promise.all(keys.map((key) => this.queue.run(async () => {
      const part = this.table.get(key);
      if (this.disposed || part === undefined) return;
      let entry: PartScene;
      try {
        entry = await this.partScene(key, part);
      } catch (error) {
        const list = groups.get(key) ?? [];
        for (const record of list) missing.push(record);
        reasons.add(`bgPart ${key} ${part.name}: GLB load failed (${errorMessage(error)})`);
        return;
      }
      const list = (groups.get(key) ?? []).filter(record => this.claim(record));
      if (list.length === 0) return;
      if (part.isLight || part.lightRadius || key === 171 || key === 172 || key === 189 || doorSpec(key) ||
          !this.batches.add(entry.root,entry.cell,list)) {
        for (const record of list) this.addInstance(entry, record,part);
      }
      this.stats.markerInstances += list.length;
      if (entry.textured) this.stats.texturedKeys++;
      done += list.length;
      onProgress?.(Math.min(done, markers.length), markers.length);
    })));
    if (this.disposed) return this.summary;
    const fallback = missing.filter(record => this.claim(record));
    if (fallback.length > 0) this.addFallback(fallback);
    this.stats.markerKeys = keys.length;
    this.stats.missingReasons = [...reasons];
    if (fallback.length > 0) {
      console.warn(
        `[bgparts] ${fallback.length} record(s) have no exported model; using deterministic-colour boxes`,
        this.stats.missingReasons.slice(0, 6),
      );
    }
    onProgress?.(markers.length, markers.length);
    return this.summary;
  }

  /**
   * Places one part at `anchor` (the record cell). Returns null when the part
   * or its GLB is unavailable. The rotated footprint is honoured and the model
   * is centred on it.
   */
  async place(
    key: number,
    x: number,
    y: number,
    z: number,
    dir: number,
    fallback = false,
  ): Promise<PlacedBgPart | null> {
    if (this.disposed) return null;
    const part = this.table.get(key);
    const record = { id: key, x, y, z, dir };
    const cell = anchorKey(record);
    this.pending.set(cell, record);
    const entry = part?.glb ? await this.partScene(key, part).catch(() => null) : null;
    if (!entry || !part) {
      if (fallback && this.claim(record)) this.addFallback([record]);
      else if (this.pending.get(cell) === record) this.pending.delete(cell);
      return null;
    }
    if (!this.claim(record)) return null;
    const instance = this.addInstance(entry, record, part);
    const placed = { key, x, y, z, dir: dir & 3, scene: instance };
    this.placed.push(placed);
    return placed;
  }

  removeAt(key: string): void {
    this.pending.delete(key);
    if (this.batches.remove(key)) {
      this.stats.markerInstances--;
      return;
    }
    const instance = this.at.get(key);
    if (!instance) return;
    this.at.delete(key);
    this.flagRoots.delete(instance);
    this.lamps.remove(key, instance);
    this.scene.remove(instance);
    const index = this.placed.findIndex((p) => p.scene === instance);
    if (index >= 0) this.placed.splice(index, 1);
    else if (instance instanceof Mesh && instance.geometry === this.fallbackGeometry) this.stats.missing--;
    else this.stats.markerInstances--;
  }

  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    this.pending.clear();
    this.batches.dispose();
    for (const instance of this.at.values()) this.scene.remove(instance);
    this.at.clear();
    this.flagRoots.clear();
    this.lamps.dispose();
    this.placed.length = 0;
    for (const material of this.fallbackMaterials.values()) material.dispose();
    this.fallbackMaterials.clear();
    this.fallbackGeometry.dispose();
    // Dispose the cached source scenes' GPU resources once.
    const geometries = new Set<BufferGeometry>();
    const materials = new Set<Material>();
    for (const promise of this.parts.values()) {
      void promise.then((entry) => {
        entry.root.traverse((object) => {
          const mesh = object as unknown as { geometry?: BufferGeometry; material?: Material | Material[] };
          if (mesh.geometry && !geometries.has(mesh.geometry)) {
            geometries.add(mesh.geometry);
            mesh.geometry.dispose();
          }
          const list = Array.isArray(mesh.material) ? mesh.material : mesh.material === undefined ? [] : [mesh.material];
          for (const material of list) if (!materials.has(material)) {
            materials.add(material);
            material.dispose();
          }
        });
      }).catch(() => { /* a failed load has nothing to dispose */ });
    }
    this.parts.clear();
    this.stats.markerInstances = 0;
    this.stats.missing = 0;
    this.stats.markerKeys = 0;
    this.stats.texturedKeys = 0;
  }

  private addInstance(
    entry: PartScene,
    record: Marker,
    part: BgPartDefinition,
  ): Object3D {
    const instance = entry.root.clone(true) as Object3D;
    const centre = bgPartModelCentre(record, entry.cell, record.dir);
    instance.position.set(centre.x, centre.y, centre.z);
    instance.rotation.y = bgPartModelYaw(record.dir);
    if (part.key === 189) {
      this.flagRoots.add(instance);
      this.applyFlagLevel(instance);
    }
    instance.name = `bgpart ${part.key} ${part.name}`;
    onTerrain(instance,record);
    this.scene.add(instance);
    this.lamps.add(instance,part,record);
    this.at.set(anchorKey(record), instance);
    return instance;
  }

  private addFallback(
    records: readonly Marker[],
  ): void {
    for (const record of records) {
      let material = this.fallbackMaterials.get(record.id);
      if (material === undefined) {
        material = new MeshBasicMaterial({ color: partFallbackColour(record.id) });
        this.fallbackMaterials.set(record.id, material);
      }
      const mesh = new Mesh(this.fallbackGeometry, material);
      const centre = bgPartModelCentre(
        { x: record.x, y: record.y, z: record.z },
        { x: 1, y: 1, z: 1 },
        0,
      );
      mesh.position.set(centre.x, centre.y + 0.5, centre.z);
      mesh.name = `bgpart-fallback ${record.id}`;
      onTerrain(mesh,record);
      this.scene.add(mesh);
      this.stats.missing++;
      this.at.set(anchorKey(record), mesh);
    }
  }

  private partScene(key: number, part: BgPartDefinition): Promise<PartScene> {
    const cached = this.parts.get(key);
    if (cached !== undefined) return cached;
    const promise = this.loadPart(part);
    this.parts.set(key, promise);
    void promise.catch(() => {
      if (this.parts.get(key) === promise) this.parts.delete(key);
    });
    return promise;
  }

  private async loadPart(part: BgPartDefinition): Promise<PartScene> {
    const response = await fetch(this.registry.baseUrl + part.glb);
    if (!response.ok) throw new Error(`bgPart GLB ${part.glb}: HTTP ${response.status}`);
    const buffer = await response.arrayBuffer();
    const basePath = bgPartResourceBase(this.registry.baseUrl, part.glb);
    const gltf = await decodeModel(new Uint8Array(buffer), basePath, { includeEmptyPedestal: part.key === 189 });
    const root = gltf.scene as Object3D;
    prepareScene(root);
    return {
      root,
      cell: part.cell,
      name: part.name,
      textured: part.textured || sceneHasTexturedMaterial(root),
    };
  }
}

// ---------------------------------------------------------------------------
// resource URLs (pure, tested)
// ---------------------------------------------------------------------------

/**
 * Resource base path for a GLB: `/assets/` + `real/bgp/` for
 * `real/bgp/69.glb`. GLTFLoader resolves `textures/x.png` against this, which
 * is exactly the glTF relative-URI rule the art export relies on.
 */
export function bgPartResourceBase(registryBaseUrl: string, glbPath: string): string {
  const path = glbPath.replace(/\\/g, '/');
  const slash = path.lastIndexOf('/');
  const directory = slash >= 0 ? path.slice(0, slash + 1) : path;
  const base = registryBaseUrl.endsWith('/') ? registryBaseUrl : `${registryBaseUrl}/`;
  return base + directory;
}

/** Mirrors three's `LoaderUtils.resolveURL` for the URI forms glTF allows. */
export function resolveBgPartTextureUri(basePath: string, uri: string): string {
  if (/^(data:|blob:|https?:|\/\/)/i.test(uri)) return uri;
  const base = basePath.endsWith('/') ? basePath : `${basePath}/`;
  return base + uri;
}

/**
 * Deterministic fallback colour for a part without exported geometry:
 * golden-angle hue from the part key, fixed saturation/lightness. Never white.
 */
export function partFallbackColour(key: number): number {
  const hue = ((key * 137.508) % 360 + 360) % 360;
  const [r, g, b] = hslToRgb(hue / 360, 0.55, 0.52);
  return (r << 16) | (g << 8) | b;
}

function hslToRgb(h: number, s: number, l: number): [number, number, number] {
  if (s === 0) {
    const v = Math.round(l * 255);
    return [v, v, v];
  }
  const q = l < 0.5 ? l * (1 + s) : l + s - l * s;
  const p = 2 * l - q;
  const channel = (t: number): number => {
    const tt = t < 0 ? t + 1 : t > 1 ? t - 1 : t;
    if (tt < 1 / 6) return p + (q - p) * 6 * tt;
    if (tt < 1 / 2) return q;
    if (tt < 2 / 3) return p + (q - p) * (2 / 3 - tt) * 6;
    return p;
  };
  return [
    Math.round(channel(h + 1 / 3) * 255),
    Math.round(channel(h) * 255),
    Math.round(channel(h - 1 / 3) * 255),
  ];
}

// ---------------------------------------------------------------------------
// scene preparation
// ---------------------------------------------------------------------------

/**
 * Applies the render order the transparent pass needs: BLEND glTF materials
 * (water surfaces, glass, additive approximations) draw after opaque geometry.
 * Geometry/material ownership stays shared between clones.
 */
function prepareScene(root: Object3D): void {
  root.traverse((object) => {
    const mesh = object as unknown as { material?: Material | Material[] };
    if (mesh.material === undefined) return;
    const list = Array.isArray(mesh.material) ? mesh.material : [mesh.material];
    if (list.some((material) => material.transparent === true)) {
      object.renderOrder = 2;
    }
  });
}

function sceneHasTexturedMaterial(root: Object3D): boolean {
  let textured = false;
  root.traverse((object) => {
    if (textured) return;
    const mesh = object as unknown as { material?: Material | Material[] };
    const list = Array.isArray(mesh.material) ? mesh.material : mesh.material === undefined ? [] : [mesh.material];
    textured = list.some((material) => (material as { map?: unknown }).map != null);
  });
  return textured;
}

// ---------------------------------------------------------------------------
// helpers
// ---------------------------------------------------------------------------

/**
 * Column-major 3×3 rotation about +Y plus translation, ready for
 * `Matrix4.elements` / `InstancedMesh.setMatrixAt` (three r187 layout:
 * te[0]=cos, te[2]=−sin, te[8]=sin, te[10]=cos, te[12..14]=translation).
 * Kept for the pure geometry tests and any future instanced path.
 */
export function bgPartMatrixElements(
  record: { x: number; y: number; z: number; dir: number },
  cell: BgPartCell,
): number[] {
  const centre = bgPartModelCentre({ x: record.x, y: record.y, z: record.z }, cell, record.dir);
  const rotation = bgPartModelYaw(record.dir);
  const cos = Math.cos(rotation);
  const sin = Math.sin(rotation);
  return [
    cos, 0, -sin, 0,
    0, 1, 0, 0,
    sin, 0, cos, 0,
    centre.x, centre.y, centre.z, 1,
  ];
}

/**
 * Merges every mesh under `root` into one geometry. No longer used by the
 * renderer (textured parts must keep their per-primitive materials); kept as a
 * pure helper for tests and loader-independent tooling.
 */
export function mergeMeshes(root: Object3D): BufferGeometry {
  const positions: number[] = [];
  const normals: number[] = [];
  const uvs: number[] = [];
  const indices: number[] = [];
  let vertexBase = 0;

  root.updateMatrixWorld(true);
  root.traverse((object) => {
    const mesh = object as unknown as { geometry?: BufferGeometry };
    const geometry = mesh.geometry;
    if (geometry === undefined) return;
    const position = geometry.getAttribute('position');
    if (position === undefined) return;
    const normal = geometry.getAttribute('normal');
    const uv = geometry.getAttribute('uv');
    const count = position.count;
    const posArray = position.array;
    for (let i = 0; i < count; i++) {
      positions.push(posArray[i * 3], posArray[i * 3 + 1], posArray[i * 3 + 2]);
      if (normal !== undefined) {
        normals.push(normal.array[i * 3], normal.array[i * 3 + 1], normal.array[i * 3 + 2]);
      } else {
        normals.push(0, 1, 0);
      }
      if (uv !== undefined) {
        uvs.push(uv.array[i * 2], uv.array[i * 2 + 1]);
      } else {
        uvs.push(0, 0);
      }
    }
    const index = geometry.getIndex();
    if (index !== undefined && index !== null) {
      for (let i = 0; i < index.count; i++) indices.push(index.array[i] + vertexBase);
    } else {
      for (let i = 0; i < count; i++) indices.push(i + vertexBase);
    }
    vertexBase += count;
  });

  const geometry = new BufferGeometry();
  geometry.setAttribute('position', new Float32BufferAttribute(positions, 3));
  geometry.setAttribute('normal', new Float32BufferAttribute(normals, 3));
  geometry.setAttribute('uv', new Float32BufferAttribute(uvs, 2));
  geometry.setIndex(new Uint32BufferAttribute(indices, 1));
  geometry.computeBoundingSphere();
  return geometry;
}

function unitBoxGeometry(size: number): BufferGeometry {
  const h = size / 2;
  const corners = [
    [-h, -h, -h], [h, -h, -h], [h, h, -h], [-h, h, -h],
    [-h, -h, h], [h, -h, h], [h, h, h], [-h, h, h],
  ];
  const faces = [
    [0, 1, 2, 3, -1], [5, 4, 7, 6, 1], [4, 0, 3, 7, -2],
    [1, 5, 6, 2, 2], [3, 2, 6, 7, 3], [4, 5, 1, 0, -3],
  ];
  const positions: number[] = [];
  const normals: number[] = [];
  const uvs: number[] = [];
  for (const [a, b, c, d, axis] of faces) {
    const normal = [0, 0, 0];
    normal[Math.abs(axis) - 1] = Math.sign(axis);
    for (const triangle of [[a, b, c], [a, c, d]] as const) {
      for (const corner of triangle) {
        positions.push(corners[corner][0], corners[corner][1], corners[corner][2]);
        normals.push(normal[0], normal[1], normal[2]);
        uvs.push(0, 0);
      }
    }
  }
  const geometry = new BufferGeometry();
  geometry.setAttribute('position', new Float32BufferAttribute(positions, 3));
  geometry.setAttribute('normal', new Float32BufferAttribute(normals, 3));
  geometry.setAttribute('uv', new Float32BufferAttribute(uvs, 2));
  geometry.computeBoundingSphere();
  return geometry;
}

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

function asObject(value: unknown, where: string): Record<string, unknown> {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    throw new Error(`BGParts: "${where}" must be an object`);
  }
  return value as Record<string, unknown>;
}
