import { gunzipSync, gzipSync } from 'node:zlib';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { DoubleSide, type Matrix4, type Mesh, type Object3D } from 'three/webgpu';
import { decodeModel } from '../src/assets/loaders/model';
import { isAffineMatrix } from '../src/assets/skinned-bind';
import { selectLegacyParts } from '../src/assets/model-layout';

const base = join(process.cwd(), 'public', 'assets');
const entries = JSON.parse(readFileSync(join(base, 'real/manifest.json'), 'utf8')) as
  { id: string; path: string }[];
function readModel(id: string) {
  let path = entries.find(row => row.id === id)!.path;
  let body = readFileSync(join(base,path));
  let bytes = path.endsWith('.gz') ? gunzipSync(body) : body;
  // v2.2（Meshopt 落地）：shipped BGP 带 EXT_meshopt_compression 时 bufferView
  // 为压缩流且 quantize 会压紧共享 accessor（顶点重排），裸 float 布局只存在于
  // pipeline 原件——裸字节保序对照改用原件（POSITION 未量化、字节恒等）。
  {
    const jsonLength0 = bytes.readUInt32LE(12);
    const doc0 = JSON.parse(bytes.toString('utf8', 20, 20 + jsonLength0));
    if ((doc0.extensionsUsed ?? []).includes('EXT_meshopt_compression')) {
      path = path.replace('real/bgp/', '../../../pipeline/out/art/bgp/').replace(/\.glb\.gz$/, '.glb');
      body = readFileSync(join(base, path));
      bytes = body;
    }
  }
  const jsonLength = bytes.readUInt32LE(12);
  const doc = JSON.parse(bytes.toString('utf8', 20, 20 + jsonLength));
  return { bytes, jsonLength, doc };
}

// Vitest has no image decoder. Drop texture references in a private GLB copy
// while retaining exact geometry, materials, animation and skeleton data.
async function loadGeometry(id: string) {
  const { bytes, doc, jsonLength } = readModel(id);
  delete doc.images;
  delete doc.textures;
  for (const m of doc.materials) {
    delete m.pbrMetallicRoughness.baseColorTexture;
    delete m.normalTexture;
  }
  bytes.fill(32, 20, 20 + jsonLength);
  bytes.write(JSON.stringify(doc), 20, jsonLength, 'utf8');
  const gltf = await decodeModel(id.startsWith('bgp:') ? gzipSync(bytes) : bytes, '');
  const meshes: Mesh[] = [];
  gltf.scene.traverse(n => { if ((n as Mesh).geometry) meshes.push(n as Mesh); });
  return { meshes, gltf };
}

describe('DQB static model layout', () => {
  it('retains one high-detail assembly for each of 378 shipped BGParts', () => {
    let parts = 0, primitives = 0, triangles = 0;
    for (const row of entries.filter(e => /^bgp:\d+$/.test(e.id))) {
      const { doc } = readModel(row.id);
      const source = doc.asset.generator;
      expect(selectLegacyParts(doc), row.id).toBe(source === 'dqb-port art pipeline / bgp');
      const mesh = doc.meshes[0];
      expect(mesh.primitives.length, row.id).toBeGreaterThan(0);
      parts++;
      for (const p of mesh.primitives) {
        primitives++;
        triangles += doc.accessors[p.indices].count / 3;
      }
    }
    expect({ parts, primitives, triangles }).toEqual({ parts: 378, primitives: 435, triangles: 139359 });
  });

  it('loads one correctly wound door, both halves of a double door, closed chest and one flag level', async () => {
    const door = await loadGeometry('bgp:69');
    expect(door.meshes).toHaveLength(1);
    const g = door.meshes[0].geometry;
    expect(g.getIndex()!.count).toBe(1128);
    const pos = g.getAttribute('position')!.array;
    let minZ = Infinity;
    for (let i = 2; i < pos.length; i += 3) minZ = Math.min(minZ, pos[i]);
    expect(minZ).toBeCloseTo(-0.382645, 5);
    for (const [key, counts] of [[72, [1284, 1284]], [113, [156]], [189, [732, 2514]]] as const) {
      const { meshes } = await loadGeometry('bgp:' + key);
      expect(meshes.map(m => m.geometry.getIndex()?.count), String(key)).toEqual(counts);
    }
  });

  it('mirrors shared flag vertices once even when each accessor has its own typed array', async () => {
    for (const key of [189, 190, 191, 192]) {
      const { meshes } = await loadGeometry('bgp:' + key);
      const { doc, bytes, jsonLength } = readModel('bgp:' + key);
      const legacy = selectLegacyParts(doc);
      for (const [index, mesh] of meshes.entries()) {
        const accessor = doc.accessors[doc.meshes[0].primitives[index].attributes.POSITION];
        const view = doc.bufferViews[accessor.bufferView];
        const offset = 28 + jsonLength + (view.byteOffset ?? 0) + (accessor.byteOffset ?? 0);
        const pos = mesh.geometry.getAttribute('position')!.array;
        let maxError = 0;
        for (let k = 2; k < pos.length; k += 3) {
          const z = bytes.readFloatLE(offset + k * 4);
          maxError = Math.max(maxError, Math.abs(pos[k] - (legacy ? -z : z)));
        }
        expect(maxError, 'bgp:' + key + ' primitive ' + index).toBe(0);
      }
    }
  });

  it('writes depth for cutout leaves and preserves the translucent pane over a solid frame', async () => {
    const grass = (await loadGeometry('bgp:1')).meshes[0].material;
    expect(grass).toMatchObject({ alphaTest: 0.5, depthWrite: true, transparent: false, side: DoubleSide });
    const window = await loadGeometry('bgp:66');
    expect(window.meshes.map(m => m.material)).toMatchObject([
      { depthWrite: true, transparent: false }, { depthWrite: false, transparent: true },
    ]);
  });

  it('does not touch v2 models, characters or third-party documents', () => {
    for (const generator of ['dqb-port art pipeline / bgp v2', 'dqb-port art pipeline', 'other']) {
      const doc = { asset: { generator }, meshes: [{ name: 'bgp:69', primitives: [1, 2, 3] }] };
      expect(selectLegacyParts(doc)).toBe(false);
      expect(doc.meshes[0].primitives).toEqual([1, 2, 3]);
    }
  });
});

type Skinned = Mesh & { isSkinnedMesh: boolean; skeleton: { bones: Object3D[]; boneInverses: Matrix4[] } };
it('repairs the original hero, head and monsters without culling individual animated parts', async () => {
  for (const id of ['character:hero_c001', 'head:35', 'character:monster_m001', 'character:monster_m012_e001']) {
    const { meshes } = await loadGeometry(id);
    expect(meshes.length).toBeGreaterThan(0);
    for (const mesh of meshes as Skinned[]) {
      expect(mesh.isSkinnedMesh, id).toBe(true);
      expect(mesh.frustumCulled, id).toBe(false);
      expect(mesh.skeleton.boneInverses.every(isAffineMatrix), id).toBe(true);
    }
    if (id === 'head:35') {
      const { bones, boneInverses } = (meshes[0] as Skinned).skeleton;
      const lid = bones.findIndex(b => b.name === 'n_face_umab');
      const world = (bones[lid] as Object3D & { matrixWorld: Matrix4 }).matrixWorld;
      // This authored offset vanished when W10 substituted the prefab rest pose.
      expect(world.clone().multiply(boneInverses[lid]).elements[13]).toBeCloseTo(-0.096, 5);
    }
  }
});
