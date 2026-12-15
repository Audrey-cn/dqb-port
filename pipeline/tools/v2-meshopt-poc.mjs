#!/usr/bin/env node
/**
 * v2-meshopt-poc.mjs — EXT_meshopt_compression 量化压缩 PoC（只读原 GLB，不改 pipeline/out）。
 *
 * 目标：量化压缩游戏 GLB 的体积下限实测（保画质前提），输出可复现结构化数据。
 * 依据 AGENTS.md §1.1 Upstream-first：使用 @gltf-transform/{core,extensions,functions} 4.5.1 (MIT)
 * + meshoptimizer 0.22.0 (MIT)，安装在 /tmp/dqb-meshopt（仓库内不加依赖）。
 *
 * 变体（每个样本都跑）：
 *   safe : 仅量化 NORMAL/TEXCOORD/COLOR + EXT_meshopt_compression 无损编码
 *          （POSITION / WEIGHTS / JOINTS / IBM / 动画轨道一律不动，量化 pattern 显式排除）
 *   agg  : safe + quantizePosition 14-bit（POSITION 量化会按 gltf-transform 语义对 Skin
 *          IBM 做等价补偿 IBM' = IBM·T，逐元素误差会被记录——矩阵"语义"不变但字节会变，
 *          引擎 skinned-bind.ts 的 needsBindRepair 启发式对 IBM 字节敏感，风险单列）
 *   resample（仅带动画文件，评估用）：resample({tolerance}) 后再走 safe 编码，
 *          只给关键帧数/体积数据，容差无原版依据 → 结论标注「推测/近似 (unverified)」。
 *
 * 每文件结构校验（decode 回读对比，非浏览器静态检查）：
 *   - IBM accessor 字节 hash（safe 必须一致；agg 记录 max|Δ| 与语义补偿验证）
 *   - 动画 sampler（时间/值轨道）字节 hash、轨道数、关键帽数
 *   - 骨骼关节数、蒙皮数、primitive 数
 *   - 法线量化误差：max |‖n‖−1|（前后）+ max 夹角误差（度）
 *   - 顶点位置误差（agg）：max 欧氏距离（局部单位）
 *   - 解码耗时：NodeIO.parseBinary（含 meshopt 解码）3 次取中位数
 *
 * 用法：
 *   node pipeline/tools/v2-meshopt-poc.mjs --out artifacts/qa/v2.0-meshopt/result.json [glb...]
 *   不传 glb 时跑内置默认样本集（角色蒙皮 / 头 / 装备 / BGP 静态 / 带动画）。
 * 输出只写 --out 指定 JSON；GLB 中间产物写 /tmp（缓存，不入 artifacts）。
 */

import { createRequire } from 'node:module';
import { readFileSync, writeFileSync, mkdirSync, statSync } from 'node:fs';
import { gzipSync } from 'node:zlib';
import { dirname, resolve, basename } from 'node:path';
import { fileURLToPath } from 'node:url';
import { performance } from 'node:perf_hooks';

const REPO = resolve(dirname(fileURLToPath(import.meta.url)), '../..');
const NODE_MODULES = '/tmp/dqb-meshopt/node_modules';

const core = await import(`${NODE_MODULES}/@gltf-transform/core/dist/index.js`);
const extensions = await import(`${NODE_MODULES}/@gltf-transform/extensions/dist/index.js`);
const functions = await import(`${NODE_MODULES}/@gltf-transform/functions/dist/index.js`);
const require2 = createRequire(`${NODE_MODULES}/`);
const { MeshoptEncoder, MeshoptDecoder } = require2('meshoptimizer');

const { NodeIO } = core;
const { EXTMeshoptCompression, KHRMeshQuantization, EXTTextureWebP } = extensions;
const { quantize, resample } = functions;

await MeshoptEncoder.ready;
await MeshoptDecoder.ready;

// ---------- CLI ----------
const argv = process.argv.slice(2);
let outPath = null;
const files = [];
for (let i = 0; i < argv.length; i++) {
  if (argv[i] === '--out') outPath = argv[++i];
  else files.push(argv[i]);
}
if (!outPath) {
  console.error('usage: v2-meshopt-poc.mjs --out <result.json> [glb...]');
  process.exit(2);
}

const DEFAULT_SAMPLES = [
  // 角色蒙皮（头，绑英雄骨骼，无动画）
  'engine/public/assets/real/characters/c004_h302.glb',
  'engine/public/assets/real/characters/c003_h205.glb',
  // 角色蒙皮（装备 outfit）
  'engine/public/assets/real/equipment/body_72.glb',
  'engine/public/assets/real/equipment/body_93.glb',
  // 装备 attachment（手部）
  'engine/public/assets/real/equipment/hand_42.glb',
  // 带动画（玩家，28 clips）
  'engine/public/assets/real/characters/human_c001_e001_e001.glb',
  'engine/public/assets/real/characters/human_c002_e001_e001.glb',
  // 带动画（怪物）
  'engine/public/assets/real/characters/monster_m504_e001.glb',
  // BGParts 静态
  'engine/public/assets/real/bgp/189.glb',
  'engine/public/assets/real/bgp/191.glb',
  'engine/public/assets/real/bgp/1.glb',
];
const relFiles = files.length ? files : DEFAULT_SAMPLES;

// ---------- 工具 ----------
const sha256 = (arr) => require2('node:crypto').createHash('sha256')
  .update(Buffer.from(new Uint8Array(arr.buffer, arr.byteOffset, arr.byteLength))).digest('hex');
const gz = (buf) => gzipSync(Buffer.from(buf), { level: 6 }).byteLength;

function makeIO() {
  const io = new NodeIO();
  io.registerExtensions([KHRMeshQuantization, EXTMeshoptCompression, EXTTextureWebP]);
  io.registerDependencies({ 'meshopt.encoder': MeshoptEncoder, 'meshopt.decoder': MeshoptDecoder });
  return io;
}

/**
 * 写出压缩产物并返回 {bytes, mode, path}：
 * - 自包含 GLB → writeBinary（纹理内嵌不变）
 * - 带外部纹理的 GLB（bgp 走 textures/*.webp 外链）→ 写 .gltf+.bin 到 /tmp，
 *   用 gltf+bin 作为「几何载荷字节」对比（源 GLB 同样不含纹理字节，口径可比）。
 */
const TMP_DIR = '/tmp/dqb-meshopt-out';
async function writeOut(io, doc, tag) {
  // 外链纹理（URI 存在且数据不在 bufferView）无法走 writeBinary 自包含 GLB，
  // 统一改写 .gltf+.bin，用几何载荷字节对比（源 GLB 同样不含纹理字节，口径可比）。
  const hasExternalImage = doc.getRoot().listTextures().some((t) => t.getURI());
  try {
    if (hasExternalImage) throw new Error('external images');
    const bytes = await io.writeBinary(doc);
    return { bytes, mode: 'glb', path: null };
  } catch {
    mkdirSync(TMP_DIR, { recursive: true });
    const gp = `${TMP_DIR}/${tag}.gltf`;
    await io.write(gp, doc);
    const jsonBytes = readFileSync(gp);
    const binBytes = readFileSync(`${TMP_DIR}/${tag}.bin`);
    const merged = new Uint8Array(jsonBytes.byteLength + binBytes.byteLength);
    merged.set(jsonBytes, 0); merged.set(binBytes, jsonBytes.byteLength);
    return { bytes: merged, mode: 'gltf+bin', path: gp };
  }
}

async function readBack(io, out, tag) {
  if (out.mode === 'glb') return io.readBinary(out.bytes);
  return io.read(out.path ?? `${TMP_DIR}/${tag}.gltf`);
}

function readGLB(rel) {
  const abs = resolve(REPO, rel);
  return { abs, bytes: new Uint8Array(readFileSync(abs)) };
}

/**
 * 读带外部纹理的 GLB：core 的 binaryToJSON 对外链 image 直接抛错，
 * 这里用其内部 _binaryToJSON 得到 JSONDocument 后补上磁盘外链资源再 readJSON。
 * （bgp 类 GLB 的纹理以 textures/*.webp 外链随包发布，引擎 decodeModel 亦按 basePath 取。）
 */
async function readGLBFlexible(io, abs, bytes) {
  const jsonDoc = io._binaryToJSON(bytes);
  for (const img of jsonDoc.json.images || []) {
    if (img.uri && !jsonDoc.resources[img.uri]) {
      jsonDoc.resources[img.uri] = new Uint8Array(readFileSync(resolve(dirname(abs), img.uri)));
    }
  }
  return io.readJSON(jsonDoc);
}

function docStats(doc) {
  const root = doc.getRoot();
  let tris = 0, verts = 0, prims = 0;
  for (const mesh of root.listMeshes()) {
    for (const prim of mesh.listPrimitives()) {
      prims++;
      const pos = prim.getAttribute('POSITION');
      const v = pos ? pos.getCount() : 0;
      verts += v;
      const idx = prim.getIndices();
      tris += idx ? Math.floor(idx.getCount() / 3) : Math.floor(v / 3);
    }
  }
  const anims = root.listAnimations();
  let channels = 0, keyframes = 0;
  const clips = [];
  for (const a of anims) {
    let ch = 0, kf = 0;
    for (const c of a.listChannels()) {
      ch++;
      const s = c.getSampler();
      if (s && s.getInput()) kf += s.getInput().getCount();
    }
    channels += ch; keyframes += kf;
    clips.push({ name: a.getName() || '(unnamed)', channels: ch, keyframes: kf });
  }
  let joints = 0, skins = 0;
  for (const s of root.listSkins()) { skins++; joints += s.listJoints().length; }
  return { tris, verts, prims, skins, joints, animClips: anims.length, animChannels: channels, animKeyframes: keyframes, clips };
}

/** 关键字节语义 hash：IBM + 动画 sampler 输入/输出。 */
function semanticHashes(doc) {
  const root = doc.getRoot();
  const ibms = [];
  for (const s of root.listSkins()) {
    const a = s.getInverseBindMatrices();
    ibms.push(a ? sha256(a.getArray()) : null);
  }
  const anims = [];
  for (const a of root.listAnimations()) {
    for (const c of a.listChannels()) {
      const s = c.getSampler();
      const i = s?.getInput(), o = s?.getOutput();
      anims.push({
        target: c.getTargetNode()?.getName() || '?',
        path: c.getTargetPath(),
        inputHash: i ? sha256(new Uint8Array(i.getArray().buffer, i.getArray().byteOffset, i.getArray().byteLength)) : null,
        outputHash: o ? sha256(new Uint8Array(o.getArray().buffer, o.getArray().byteOffset, o.getArray().byteLength)) : null,
        inputCount: i ? i.getCount() : 0,
      });
    }
  }
  return { ibms, anims };
}

function ibmMaxDelta(docA, docB) {
  const A = docA.getRoot().listSkins(), B = docB.getRoot().listSkins();
  if (A.length !== B.length) return null;
  let maxAbs = 0;
  for (let s = 0; s < A.length; s++) {
    const a = A[s].getInverseBindMatrices(), b = B[s].getInverseBindMatrices();
    if (!a || !b || a.getCount() !== b.getCount()) return null;
    const x = a.getArray(), y = b.getArray();
    for (let i = 0; i < x.length; i++) maxAbs = Math.max(maxAbs, Math.abs(x[i] - y[i]));
  }
  return maxAbs;
}

/** 逐 primitive 对比法线误差与位置误差（decode 后 accessor 已还原为可用值）。 */
function geomErrors(beforeDoc, afterDoc) {
  let maxNormalLenBefore = 0, maxNormalLenAfter = 0, maxNormalAngleDeg = 0;
  let maxPosDelta = 0, maxWeightDelta = 0;
  const B = beforeDoc.getRoot().listMeshes(), A = afterDoc.getRoot().listMeshes();
  if (B.length !== A.length) return { error: 'mesh count mismatch' };
  for (let m = 0; m < B.length; m++) {
    const bp = B[m].listPrimitives(), ap = A[m].listPrimitives();
    if (bp.length !== ap.length) return { error: 'prim count mismatch' };
    for (let p = 0; p < bp.length; p++) {
      const n0 = bp[p].getAttribute('NORMAL'), n1 = ap[p].getAttribute('NORMAL');
      if (n0 && n1 && n0.getCount() === n1.getCount()) {
        const v0 = [0, 0, 0], v1 = [0, 0, 0];
        for (let i = 0; i < n0.getCount(); i++) {
          n0.getElement(i, v0); n1.getElement(i, v1);
          const l0 = Math.hypot(v0[0], v0[1], v0[2]) || 1, l1 = Math.hypot(v1[0], v1[1], v1[2]) || 1;
          maxNormalLenBefore = Math.max(maxNormalLenBefore, Math.abs(l0 - 1));
          maxNormalLenAfter = Math.max(maxNormalLenAfter, Math.abs(l1 - 1));
          const dot = (v0[0] * v1[0] + v0[1] * v1[1] + v0[2] * v1[2]) / (l0 * l1);
          const ang = Math.acos(Math.min(1, Math.max(-1, dot))) * 180 / Math.PI;
          if (ang > maxNormalAngleDeg) maxNormalAngleDeg = ang;
        }
      }
      const p0 = bp[p].getAttribute('POSITION'), p1 = ap[p].getAttribute('POSITION');
      if (p0 && p1 && p0.getCount() === p1.getCount()) {
        const w0 = [0, 0, 0], w1 = [0, 0, 0];
        for (let i = 0; i < p0.getCount(); i++) {
          p0.getElement(i, w0); p1.getElement(i, w1);
          const d = Math.hypot(w0[0] - w1[0], w0[1] - w1[1], w0[2] - w1[2]);
          if (d > maxPosDelta) maxPosDelta = d;
        }
      }
      for (const sem of ['WEIGHTS_0', 'WEIGHTS_1']) {
        const w0 = bp[p].getAttribute(sem), w1 = ap[p].getAttribute(sem);
        if (w0 && w1 && w0.getCount() === w1.getCount()) {
          const a0 = [0, 0, 0, 0], a1 = [0, 0, 0, 0];
          for (let i = 0; i < w0.getCount(); i++) {
            w0.getElement(i, a0); w1.getElement(i, a1);
            for (let k = 0; k < 4; k++) maxWeightDelta = Math.max(maxWeightDelta, Math.abs(a0[k] - a1[k]));
          }
        }
      }
    }
  }
  return {
    normal_max_len_err_before: +maxNormalLenBefore.toFixed(6),
    normal_max_len_err_after: +maxNormalLenAfter.toFixed(6),
    normal_max_angle_err_deg: +maxNormalAngleDeg.toFixed(4),
    position_max_err: +maxPosDelta.toFixed(6),
    weights_max_err: +maxWeightDelta.toFixed(6),
  };
}

/** safe 变体：只量化 NORMAL/TEXCOORD/COLOR + meshopt 无损编码（QUANTIZE 方法）。 */
async function applySafe(doc) {
  await doc.transform(quantize({
    pattern: /^(NORMAL|TEXCOORD_\d+|COLOR_\d+)$/,
    quantizeNormal: 10,
    quantizeTexcoord: 12,
    quantizeColor: 8,
    cleanup: true,
  }));
  doc.createExtension(EXTMeshoptCompression)
    .setRequired(true)
    .setEncoderOptions({ method: EXTMeshoptCompression.EncoderMethod.QUANTIZE });
  return doc;
}

/** agg 变体：safe + POSITION 14-bit（IBM 等价补偿、节点层级可能插入子节点）。 */
async function applyAgg(doc) {
  await doc.transform(quantize({
    pattern: /^(POSITION|NORMAL|TEXCOORD_\d+|COLOR_\d+)$/,
    quantizePosition: 14,
    quantizeNormal: 10,
    quantizeTexcoord: 12,
    quantizeColor: 8,
    cleanup: true,
  }));
  doc.createExtension(EXTMeshoptCompression)
    .setRequired(true)
    .setEncoderOptions({ method: EXTMeshoptCompression.EncoderMethod.QUANTIZE });
  return doc;
}

async function decodeTiming(load, runs = 3) {
  const times = [];
  for (let i = 0; i < runs; i++) {
    const t0 = performance.now();
    const d = await load();
    if (!d) throw new Error('parse failed');
    times.push(performance.now() - t0);
  }
  times.sort((a, b) => a - b);
  return +times[Math.floor(times.length / 2)].toFixed(2);
}

// ---------- 主流程 ----------
const result = {
  tool: {
    name: 'gltf-transform + meshoptimizer',
    versions: {
      '@gltf-transform/core': '4.5.1',
      '@gltf-transform/extensions': '4.5.1',
      '@gltf-transform/functions': '4.5.1',
      meshoptimizer: '0.22.0',
    },
    license: 'MIT (all)',
    install: 'npm install --prefix /tmp/dqb-meshopt (仓库内不加依赖)',
    node: process.version,
  },
  method: {
    safe: 'quantize(pattern=NORMAL|TEXCOORD_*|COLOR_*, n=10/tc=12/c=8) + EXT_meshopt_compression(QUANTIZE)',
    agg: 'safe + quantizePosition=14（POSITION 量化，Skin IBM 做等价补偿）',
    decode_ms: 'NodeIO.parseBinary 中位数(3 次)，含 meshopt 解码（Node 环境，非浏览器）',
    normal_err: 'decode 回读 accessor 逐顶点对比：|‖n‖−1| 与夹角误差（度）',
  },
  rows: [],
  errors: [],
  unverified: [
    '渲染级 0 裂纹/0 抖动未验证（本 PoC 只做 decode 回读静态对比；需浏览器 QA）',
    'iOS Safari meshopt wasm 解码兼容性未验证',
    '解码耗时为 Node 环境数据，浏览器/移动端需另测',
    'resample 容差无原版依据，数据仅供参考（推测/近似 unverified）',
    'agg 变体 IBM 行列/字节序语义补偿仅做数值等价校验，引擎 repairBindPose 启发式对 IBM 字节敏感，需引擎侧联测',
  ],
  inventory: null,
};

// 目录级盘点（Top 体积表素材）
try {
  const manifest = JSON.parse(readFileSync(resolve(REPO, 'engine/public/assets/real/manifest.json'), 'utf8'));
  const glbs = manifest.filter((e) => String(e.path).endsWith('.glb'));
  const gzg = manifest.filter((e) => String(e.path).endsWith('.glb.gz'));
  const byDir = {};
  for (const e of [...glbs, ...gzg]) {
    const d = e.path.split('/').slice(0, 2).join('/');
    byDir[d] = byDir[d] || { files: 0, bytes: 0 };
    byDir[d].files++; byDir[d].bytes += e.bytes || 0;
  }
  result.inventory = {
    manifest_model_entries: manifest.filter((e) => e.kind === 'model').length,
    glb_entries: glbs.length,
    glb_bytes: glbs.reduce((s, e) => s + (e.bytes || 0), 0),
    glb_gz_entries: gzg.length,
    glb_gz_bytes: gzg.reduce((s, e) => s + (e.bytes || 0), 0),
    by_dir: Object.entries(byDir).sort((a, b) => b[1].bytes - a[1].bytes)
      .map(([dir, v]) => ({ dir, files: v.files, bytes: v.bytes })),
    top10: [...glbs].sort((a, b) => (b.bytes || 0) - (a.bytes || 0)).slice(0, 10)
      .map((e) => ({ path: e.path, bytes: e.bytes, id: e.id })),
  };
} catch (e) {
  result.errors.push({ stage: 'inventory', message: String(e) });
}

for (const rel of relFiles) {
  const row = { path: rel, variants: {} };
  try {
    const { abs, bytes } = readGLB(rel);
    const io0 = makeIO();
    const t0 = performance.now();
    const src = await readGLBFlexible(io0, abs, bytes);
    const srcDecodeMs = +(performance.now() - t0).toFixed(2);
    const stats0 = docStats(src);
    const sem0 = semanticHashes(src);
    row.bytes_before = bytes.byteLength;
    row.gzip_before = gz(bytes);
    row.stats_before = stats0;
    row.decode_ms_before = srcDecodeMs;
    row.anim_clips = stats0.animClips;
    row.tris = stats0.tris;
    row.verts = stats0.verts;

    for (const variant of ['safe', 'agg']) {
      const io = makeIO();
      const doc = await readGLBFlexible(io, abs, bytes);
      if (variant === 'safe') await applySafe(doc);
      else await applyAgg(doc);
      const tag = `${basename(rel).replace(/\.glb$/, '')}-${variant}`;
      const out = await writeOut(io, doc, tag);
      const v = {
        bytes_after: out.bytes.byteLength,
        gzip_after: gz(out.bytes),
        write_mode: out.mode,
        ratio: +(out.bytes.byteLength / bytes.byteLength).toFixed(4),
        gzip_ratio: +(gz(out.bytes) / gz(bytes)).toFixed(4),
        decode_ms: await decodeTiming(() => readBack(makeIO(), out, tag)),
      };
      // decode 回读做语义/几何对比
      const io2 = makeIO();
      const back = await readBack(io2, out, tag);
      const sem1 = semanticHashes(back);
      const stats1 = docStats(back);
      v.stats_after = stats1;
      v.struct = {
        skins_unchanged: stats1.skins === stats0.skins,
        joints_unchanged: stats1.joints === stats0.joints,
        anim_clips_unchanged: stats1.animClips === stats0.animClips,
        anim_channels_unchanged: stats1.animChannels === stats0.animChannels,
        anim_keyframes_unchanged: stats1.animKeyframes === stats0.animKeyframes,
        ibm_hash_equal: JSON.stringify(sem0.ibms) === JSON.stringify(sem1.ibms),
        ibm_max_delta: ibmMaxDelta(src, back),
        anim_sampler_hash_equal: JSON.stringify(sem0.anims) === JSON.stringify(sem1.anims),
      };
      v.geom = geomErrors(src, back);
      row.variants[variant] = v;
    }

    // resample 评估（仅带动画文件）
    if (stats0.animClips > 0) {
      for (const tol of [0.001, 0.01]) {
        const io = makeIO();
        const doc = await readGLBFlexible(io, abs, bytes);
        try {
          await doc.transform(resample({ tolerance: tol, cleanup: true }));
          await applySafe(doc);
          const tag = `${basename(rel).replace(/\.glb$/, '')}-resample${tol}`;
          const out = await writeOut(io, doc, tag);
          const statsR = docStats(await readBack(io, out, tag));
          row.variants[`resample_${tol}`] = {
            tolerance_s: tol,
            bytes_after: out.bytes.byteLength,
            gzip_after: gz(out.bytes),
            write_mode: out.mode,
            ratio: +(out.bytes.byteLength / bytes.byteLength).toFixed(4),
            keyframes_before: stats0.animKeyframes,
            keyframes_after: statsR.animKeyframes,
            note: '推测/近似 (unverified)：容差无原版依据',
          };
        } catch (e) {
          row.variants[`resample_${tol}`] = { error: String(e) };
        }
      }
    }
  } catch (e) {
    result.errors.push({ file: rel, message: String(e), stack: (e.stack || '').split('\n').slice(0, 3).join(' | ') });
    row.error = String(e);
  }
  result.rows.push(row);
  const s = row.variants.safe, a = row.variants.agg;
  console.log(`[done] ${rel} ${row.bytes_before ?? '?'}B safe=${s ? s.bytes_after : 'ERR'}(${s ? s.ratio : '-'}) agg=${a ? a.bytes_after : 'ERR'}(${a ? a.ratio : '-'})`);
}

mkdirSync(dirname(resolve(REPO, outPath)), { recursive: true });
writeFileSync(resolve(REPO, outPath), JSON.stringify(result, null, 2));
console.log(`[out] ${outPath}`);
