// Deterministic receipt for the character animation clips, independent of the
// browser's requestAnimationFrame throttling.
//
// Builds a three.js Object3D hierarchy from a real GLB, converts each glTF
// animation channel into an AnimationClip track, and steps AnimationMixer for
// several seconds. Prints clip duration, action.time progression, loop wraps,
// and whether a bone quaternion actually changes.
//
// Usage: node scripts/verify-character-clips.mjs [clip...]

import { readFile } from 'node:fs/promises';
import { basename } from 'node:path';
import {
  AnimationClip,
  AnimationMixer,
  Object3D,
  PropertyBinding,
  QuaternionKeyframeTrack,
  VectorKeyframeTrack,
} from 'three';

const COMPONENT = { 5120: 1, 5121: 1, 5122: 2, 5123: 2, 5125: 4, 5126: 4 };
const TYPE_COUNT = { SCALAR: 1, VEC2: 2, VEC3: 3, VEC4: 4, MAT4: 16 };

function parseGlb(buffer) {
  if (buffer.readUInt32LE(0) !== 0x46546c67) throw new Error('not a GLB');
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
  const size = COMPONENT[accessor.componentType];
  const components = TYPE_COUNT[accessor.type];
  const stride = view.byteStride ?? size * components;
  const start = (view.byteOffset ?? 0) + (accessor.byteOffset ?? 0);
  const flat = [];
  for (let i = 0; i < accessor.count; i++) {
    for (let c = 0; c < components; c++) {
      const at = start + i * stride + c * size;
      if (accessor.componentType === 5126) flat.push(bin.readFloatLE(at));
      else if (accessor.componentType === 5123) flat.push(bin.readUInt16LE(at));
      else if (accessor.componentType === 5125) flat.push(bin.readUInt32LE(at));
      else if (accessor.componentType === 5121) flat.push(bin.readUInt8(at));
      else if (accessor.componentType === 5122) flat.push(bin.readInt16LE(at));
      else if (accessor.componentType === 5120) flat.push(bin.readInt8(at));
      else throw new Error(`unsupported componentType ${accessor.componentType}`);
    }
  }
  return flat;
}

function buildHierarchy(gltf) {
  const nodes = gltf.nodes.map((node) => {
    const object = new Object3D();
    object.name = PropertyBinding.sanitizeNodeName(node.name ?? '');
    return object;
  });
  for (let i = 0; i < gltf.nodes.length; i++) {
    for (const child of gltf.nodes[i].children ?? []) nodes[i].add(nodes[child]);
  }
  const root = new Object3D();
  root.name = 'glb-root';
  for (const sceneNode of gltf.scenes[gltf.scene ?? 0].nodes) root.add(nodes[sceneNode]);
  return { root, nodes };
}

function clipFromGltf(gltf, bin, animation, nodes) {
  const tracks = [];
  let duration = 0;
  for (const channel of animation.channels) {
    const sampler = animation.samplers[channel.sampler];
    const target = channel.target;
    const node = nodes[target.node];
    if (node === undefined) throw new Error(`channel target node ${target.node} missing`);
    const times = readAccessor(gltf, bin, sampler.input);
    const values = readAccessor(gltf, bin, sampler.output);
    duration = Math.max(duration, times[times.length - 1]);
    const prop =
      target.path === 'rotation' ? 'quaternion' : target.path === 'translation' ? 'position' : 'scale';
    const name = `${node.name}.${prop}`;
    if (prop === 'quaternion') tracks.push(new QuaternionKeyframeTrack(name, times, values));
    else tracks.push(new VectorKeyframeTrack(name, times, values));
  }
  return new AnimationClip(animation.name ?? 'clip', duration, tracks);
}

const CLIP_ORDER = ['cbbm_id0', 'cbbm_walk', 'cbbm_run'];
const FILES = [
  'public/assets/real/characters/human_c001_e001_e001.glb',
  'public/assets/real/characters/monster_m001_e001_e001.glb',
];
const requested = process.argv.slice(2);
const wanted = requested.length > 0 ? requested : CLIP_ORDER;

for (const file of FILES) {
  const buffer = await readFile(file);
  const { json, bin } = parseGlb(buffer);
  const { root, nodes } = buildHierarchy(json);
  console.log(`\n=== ${basename(file)} ===`);
  const bone = nodes.find((node) => /j_kosi|j_sebo/i.test(node.name));
  for (const animation of json.animations ?? []) {
    if (!wanted.includes(animation.name)) continue;
    const clip = clipFromGltf(json, bin, animation, nodes);
    const mixer = new AnimationMixer(root);
    const action = mixer.clipAction(clip);
    action.setLoop(2201, Infinity); // THREE.LoopRepeat
    action.play();

    const samples = [];
    let wraps = 0;
    let lastTime = 0;
    const dt = 1 / 60;
    const steps = Math.ceil((clip.duration * 2 + 0.5) / dt);
    for (let step = 0; step < steps; step++) {
      mixer.update(dt);
      if (action.time < lastTime) wraps++;
      lastTime = action.time;
      if (step % Math.max(1, Math.round(steps / 6)) === 0) samples.push(Number(action.time.toFixed(3)));
    }
    const boneQ = bone !== undefined
      ? [bone.quaternion.x, bone.quaternion.y, bone.quaternion.z, bone.quaternion.w].map((v) => Number(v.toFixed(4)))
      : null;
    console.log(
      `clip ${animation.name}: duration ${clip.duration.toFixed(3)}s tracks ${clip.tracks.length} ` +
        `steps ${steps} samples [${samples.join(', ')}] wraps ${wraps} bone ${bone?.name ?? '-'}=${JSON.stringify(boneQ)}`,
    );
  }
}
