// Read-only GLB inspector for the pipeline character exports.
// Usage: node scripts/inspect-glb.mjs <file.glb> [<file2.glb> ...]
// Prints scene roots, mesh/skin counts, skinned mesh bind info, node transforms,
// POSITION accessor bounds, and animation channel target paths / output ranges.

import { readFile } from 'node:fs/promises';
import { basename } from 'node:path';

const COMPONENT = {
  5120: ['Int8', 1],
  5121: ['Uint8', 1],
  5122: ['Int16', 2],
  5123: ['Uint16', 2],
  5125: ['Uint32', 4],
  5126: ['Float32', 4],
};
const TYPE_COUNT = { SCALAR: 1, VEC2: 2, VEC3: 3, VEC4: 4, MAT4: 16 };

function parseGlb(buffer) {
  const magic = buffer.readUInt32LE(0);
  if (magic !== 0x46546c67) throw new Error('not a GLB');
  let offset = 12;
  let json = null;
  let bin = null;
  while (offset < buffer.length) {
    const length = buffer.readUInt32LE(offset);
    const type = buffer.readUInt32LE(offset + 4);
    const data = buffer.subarray(offset + 8, offset + 8 + length);
    if (type === 0x4e4f534a) json = JSON.parse(data.toString('utf8'));
    else if (type === 0x004e4942) bin = data;
    offset += 8 + length;
  }
  if (json === null || bin === null) throw new Error('missing JSON or BIN chunk');
  return { json, bin };
}

function readAccessor(gltf, bin, index) {
  const accessor = gltf.accessors[index];
  const view = gltf.bufferViews[accessor.bufferView];
  const [name, bytes] = COMPONENT[accessor.componentType];
  const count = TYPE_COUNT[accessor.type];
  const stride = view.byteStride ?? bytes * count;
  const start = (view.byteOffset ?? 0) + (accessor.byteOffset ?? 0);
  const values = [];
  let nan = 0;
  for (let i = 0; i < accessor.count; i++) {
    const row = [];
    for (let c = 0; c < count; c++) {
      const at = start + i * stride + c * bytes;
      let value;
      if (name === 'Float32') value = bin.readFloatLE(at);
      else if (name === 'Uint16') value = bin.readUInt16LE(at);
      else if (name === 'Uint8') value = bin.readUInt8(at);
      else if (name === 'Uint32') value = bin.readUInt32LE(at);
      else if (name === 'Int16') value = bin.readInt16LE(at);
      else value = bin.readInt8(at);
      if (Number.isNaN(value)) nan++;
      row.push(value);
    }
    values.push(row);
  }
  return { rows: values, nan };
}

function rangeOf(rows) {
  if (rows.length === 0) return null;
  const dims = rows[0].length;
  const min = new Array(dims).fill(Infinity);
  const max = new Array(dims).fill(-Infinity);
  for (const row of rows) {
    for (let d = 0; d < dims; d++) {
      min[d] = Math.min(min[d], row[d]);
      max[d] = Math.max(max[d], row[d]);
    }
  }
  return { min: min.map((v) => Number(v.toFixed(3))), max: max.map((v) => Number(v.toFixed(3))) };
}

function inspect(path, buffer) {
  const { json, bin } = parseGlb(buffer);
  console.log(`\n=== ${basename(path)} (${buffer.length} bytes) ===`);
  console.log(`nodes ${json.nodes.length} meshes ${json.meshes?.length ?? 0} skins ${json.skins?.length ?? 0} animations ${json.animations?.length ?? 0}`);
  const sceneNodes = json.scenes[json.scene ?? 0].nodes;
  for (const nodeIndex of sceneNodes) {
    const node = json.nodes[nodeIndex];
    console.log(
      `root node ${nodeIndex} "${node.name ?? ''}" t=${JSON.stringify(node.translation ?? null)} ` +
        `r=${JSON.stringify(node.rotation ?? null)} s=${JSON.stringify(node.scale ?? null)} ` +
        `children=${(node.children ?? []).length} mesh=${node.mesh ?? '-'} skin=${node.skin ?? '-'}`,
    );
  }
  for (let s = 0; s < (json.skins?.length ?? 0); s++) {
    const skin = json.skins[s];
    console.log(`skin ${s}: joints=${skin.joints.length} skeleton=${skin.skeleton ?? '-'} name="${skin.name ?? ''}"`);
    if (skin.inverseBindMatrices !== undefined) {
      const accessor = json.accessors[skin.inverseBindMatrices];
      const view = json.bufferViews[accessor.bufferView];
      const mats = readAccessor(json, bin, skin.inverseBindMatrices);
      console.log(
        `  inverseBindMatrices: count=${accessor.count} type=${accessor.type} ` +
          `view=${accessor.bufferView} byteStride=${view.byteStride ?? '-'} byteLength=${view.byteLength} nan=${mats.nan}`,
      );
      const translations = mats.rows.map((row) => [row[12], row[13], row[14]]);
      const nonIdentity = mats.rows.filter(
        (row, i) => Math.hypot(...translations[i]) > 1e-6,
      ).length;
      const scaleOk = mats.rows.every((row) => {
        const s = [Math.hypot(row[0], row[1], row[2]), Math.hypot(row[4], row[5], row[6]), Math.hypot(row[8], row[9], row[10])];
        return s.every((value) => Math.abs(value - 1) < 1e-3);
      });
      console.log(`  ibm: ${nonIdentity}/${mats.rows.length} have non-zero translation, unitScale=${scaleOk}`);
      for (let m = 0; m < Math.min(6, mats.rows.length); m++) {
        const row = mats.rows[m];
        console.log(`    ibm ${m}: t=${JSON.stringify(translations[m].map((v) => Number(v.toFixed(3))))} raw=${JSON.stringify(row.map((v) => Number(v.toFixed(3))))}`);
      }
    }
    for (const jointIndex of skin.joints.slice(0, 6)) {
      const node = json.nodes[jointIndex];
      console.log(
        `  joint ${jointIndex} "${node.name ?? ''}" t=${JSON.stringify(node.translation ?? null)} ` +
          `r=${JSON.stringify(node.rotation ?? null)} s=${JSON.stringify(node.scale ?? null)}`,
      );
    }
  }
  const meshNodes = [];
  for (let n = 0; n < json.nodes.length; n++) if (json.nodes[n].mesh !== undefined) meshNodes.push(n);
  for (const nodeIndex of meshNodes) {
    const node = json.nodes[nodeIndex];
    const mesh = json.meshes[node.mesh];
    console.log(`mesh node ${nodeIndex} "${node.name ?? ''}" mesh "${mesh.name ?? ''}" skin=${node.skin ?? '-'} primitives=${mesh.primitives.length}`);
    for (let p = 0; p < mesh.primitives.length; p++) {
      const primitive = mesh.primitives[p];
      const posIndex = primitive.attributes.POSITION;
      const accessor = json.accessors[posIndex];
      console.log(
        `  prim ${p}: count ${accessor.count} POSITION min=${JSON.stringify(accessor.min)} max=${JSON.stringify(accessor.max)} ` +
          `attrs=${Object.keys(primitive.attributes).join(',')} material=${primitive.material ?? '-'}`,
      );
      if (primitive.attributes.JOINTS_0 !== undefined) {
        const joints = readAccessor(json, bin, primitive.attributes.JOINTS_0);
        const jr = rangeOf(joints.rows);
        console.log(`    JOINTS_0 range ${JSON.stringify(jr)} (joints=${json.skins[node.skin]?.joints.length})`);
      }
    }
  }
  for (let a = 0; a < (json.animations?.length ?? 0); a++) {
    const animation = json.animations[a];
    console.log(`animation ${a} "${animation.name ?? ''}" channels=${animation.channels.length} samplers=${animation.samplers.length}`);
    for (let c = 0; c < Math.min(animation.channels.length, 8); c++) {
      const channel = animation.channels[c];
      const target = channel.target;
      const nodeName = target.node !== undefined ? json.nodes[target.node].name ?? `node${target.node}` : '?';
      const sampler = animation.samplers[channel.sampler];
      const input = json.accessors[sampler.input];
      const output = json.accessors[sampler.output];
      const outRows = readAccessor(json, bin, sampler.output);
      console.log(
        `  ch ${c} node "${nodeName}" path ${target.path} interp=${sampler.interpolation ?? 'LINEAR'} ` +
        `times=${input.count} out=${output.count} range=${JSON.stringify(rangeOf(outRows.rows))} nan=${outRows.nan}`,
      );
    }
    // Check every output sampler for NaN and absurd scales.
    let totalNan = 0;
    let maxAbs = 0;
    for (const sampler of animation.samplers) {
      const rows = readAccessor(json, bin, sampler.output).rows;
      for (const row of rows) for (const value of row) {
        if (Number.isNaN(value)) totalNan++;
        maxAbs = Math.max(maxAbs, Math.abs(value));
      }
    }
    console.log(`  ALL outputs: nan=${totalNan} maxAbs=${Number(maxAbs.toFixed(3))}`);
  }
}

const files = process.argv.slice(2);
if (files.length === 0) {
  console.error('usage: node scripts/inspect-glb.mjs <file.glb> ...');
  process.exit(1);
}
for (const file of files) inspect(file, await readFile(file));
