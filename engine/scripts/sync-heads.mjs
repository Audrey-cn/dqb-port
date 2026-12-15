// CharacterModelAsset supplies the part names, while DioramaActorAsset and
// TownNpcAsset select the face/hair combination. All geometry and inverse
// bind matrices come from the supplied Unity exports.
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import {npcColors,headSource} from './npc-colors.mjs';

const align4 = (size) => (size + 3) & ~3;

// These GLBs contain an entire duplicate animation library for each head.
// Keep the meshes, skins, textures and bind pose. The live body's mixer drives
// the skin, so no animation channels or associated binary data are needed.
export function skinOnly(input) {
  const end = 20 + input.readUInt32LE(12);
  if (input.toString('ascii', 0, 4) !== 'glTF' || input.readUInt32LE(end + 4) !== 0x004e4942) {
    throw new Error('Expected a self-contained character GLB');
  }
  const gltf = JSON.parse(input.toString('utf8', 20, end));
  delete gltf.animations;
  const bin = input.subarray(end + 8);
  const views = new Map();
  const packed = [];
  let length = 0;
  function view(index) {
    if (views.has(index)) return views.get(index);
    const record = gltf.bufferViews[index];
    if (record.buffer !== 0) throw new Error('Unsupported external character buffer');
    const begin = record.byteOffset ?? 0;
    const block = bin.subarray(begin, begin + record.byteLength);
    if (block.byteLength !== record.byteLength) throw new Error('Truncated character buffer');
    packed.push(block, Buffer.alloc(align4(block.length) - block.length));
    record.byteOffset = length;
    length += align4(block.length);
    views.set(index, views.size);
    return views.get(index);
  }
  const accessors = new Map();
  function accessor(index) {
    if (accessors.has(index)) return accessors.get(index);
    const record = gltf.accessors[index];
    if (record.sparse) throw new Error('Unexpected sparse character accessor');
    record.bufferView = view(record.bufferView);
    accessors.set(index, accessors.size);
    return accessors.get(index);
  }
  for (const image of gltf.images ?? []) image.bufferView = view(image.bufferView);
  for (const skin of gltf.skins) skin.inverseBindMatrices = accessor(skin.inverseBindMatrices);
  for (const mesh of gltf.meshes) {
    for (const prim of mesh.primitives) {
      if (prim.indices !== undefined) prim.indices = accessor(prim.indices);
      for (const group of [prim.attributes, ...(prim.targets ?? [])]) {
        for (const key of Object.keys(group)) group[key] = accessor(group[key]);
      }
    }
  }
  gltf.accessors = [...accessors.keys()].map((index) => gltf.accessors[index]);
  gltf.bufferViews = [...views.keys()].map((index) => gltf.bufferViews[index]);
  gltf.buffers[0].byteLength = length;
  const json = Buffer.from(JSON.stringify(gltf));
  const padding = Buffer.alloc(align4(json.length) - json.length, 32);
  const header = Buffer.from(input.subarray(0, 20));
  header.writeUInt32LE(28 + align4(json.length) + length, 8);
  header.writeUInt32LE(align4(json.length), 12);
  const binary = Buffer.from(input.subarray(end, end + 8));
  binary.writeUInt32LE(length, 0);
  return Buffer.concat([header, json, padding, binary, ...packed]);
}

export async function syncHeads({ pipelineOut, copySource, writeFileRecorded, manifestEntry, entries }) {
  const read = async (p) => JSON.parse(await readFile(join(pipelineOut, p), 'utf8'));
  const gop = async (name) => (await read('data/gop/' + name + 'Asset.json')).assetList;
  const known = new Set(entries.map((entry) => entry.id));
  const { scenes, cameraDioramas } = await read('spec/scenes/cutscene-scenes.json');
  const stages = new Set(scenes.flatMap((s) => s.commands.filter((c) => c.command === 55).map((c) => c.args[0])));
  for (const d of cameraDioramas.filter((d) => stages.has(d.id))) {
    for (const { model: id } of d.actors) {
      // The protagonist is already in the pack under its hero id.
      if (!id || known.has(id) || id === 'character:npc_c001_e001') continue;
      const match = /^character:(npc|monster)_([cm]\d+)_(e\d+)$/.exec(id);
      if (!match) throw new Error('Unexpected stage actor id ' + id);
      const [, kind, model, variant] = match;
      const family = kind === 'npc' ? 'human' : 'monster';
      const source = 'art/characters/gra/chara/' + [family, model, variant, variant + '.glb'].join('/');
      const path = 'real/characters/' + id.slice('character:'.length) + '.glb';
      const bytes = await copySource(join(pipelineOut, source), path);
      manifestEntry({ id, kind: 'model', path, bytes, source, meta: { format: 'glb', role: 'cutscene' } });
      known.add(id);
    }
  }

  const parts = new Map();
  for (const model of await gop('CharacterModel')) {
    const match = /^gra\/chara\/human\/(c00[1-4])\/([hf]\d+)\/\2$/.exec(model._Path);
    if (!match || /[hf]99[89]$/.test(match[2])) continue; // coordinate markers
    const id = 'head:' + model._key;
    if (!known.has(id)) {
      const source = 'art/characters/' + model._Path + '.glb';
      const path = 'real/characters/' + match[1] + '_' + match[2] + '.glb';
      const skin = skinOnly(await readFile(join(pipelineOut, source)));
      const bytes = await writeFileRecorded(path, skin);
      manifestEntry({ id, kind: 'model', path, bytes, source, meta: { format: 'glb', role: 'head' } });
      known.add(id);
    }
    parts.set(model._key, id);
  }
  const links = (rows) => Object.fromEntries(rows.flatMap((a) => {
    const face = parts.get(a._FaceModel);
    const hair = parts.get(a._HairModel);
    return face && hair ? [[a._key, [face, hair]]] : [];
  }));
  const actors = links(await gop('DioramaActor'));
  const owners = links(await gop('TownNpc'));
  const heroes = { 'character:hero_c001': [parts.get(35), parts.get(1)], 'character:hero_c002': [parts.get(36), parts.get(2)] };
  const path = 'real/tables/npc_heads.json';
  const tints = await npcColors(pipelineOut,known);
  const bytes = await writeFileRecorded(path, JSON.stringify({ actors, owners, heroes, tints }));
  manifestEntry({ id: 'npc_heads', kind: 'table', path, bytes, source: headSource });
}
