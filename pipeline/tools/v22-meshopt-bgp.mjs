#!/usr/bin/env node
/**
 * v22-meshopt-bgp.mjs — v2.2 Stage 2-3：BGP 静态类 GLB 的 EXT_meshopt_compression
 * agg 变体正式落盘（≥32KB 阈值），产物写 pipeline/out/web-opt/real/bgp/<key>.glb.gz
 * 供 sync-real-assets.mjs 的 webOptOverride 采择。
 *
 * 范围（白名单，AGENTS.md §7.4）：仅 manifest `real/bgp/*.glb.gz` model 条目、
 * 无蒙皮无动画的 BGP 静态类；蒙皮角色/装备一律不动（安全策略保留）。
 * 变体 = v2-meshopt-poc.mjs 的 applyAgg（safe + quantizePosition 14-bit + meshopt
 * QUANTIZE 编码）；≥32KB 门槛按源 GLB 裸字节（<32KB 膨胀，见 v2.0 报告 §2）。
 *
 * 口径与校验（§2.9：仅容器/编码层变换，不动几何拓扑/UV/材质/外链纹理）：
 *   - 输入 = 当前 shipped 的 gunzip(real/bgp/<key>.glb.gz)（即 sync 最新 URI 改写态）；
 *   - 输出 = 保持 images[].uri 外链不变的 GLB（gltf+bin 重打包）+ gzip level 9；
 *   - decode 回读校验：mesh/primitive/vertex/triangle 计数一致、无皮肤、URI 集一致；
 *   - 产物 gzip 不小于原件则跳过（不落盘）。
 *
 * 证据等级：体积/结构校验 = A 实测；画质 = B 量化近似（渲染级由浏览器 QA 目检，
 * 见 artifacts/screenshots/v2.2-polish/；不得标「画质无损」）。
 *
 * 用法：node pipeline/tools/v22-meshopt-bgp.mjs [--out artifacts/qa/v2.2-meshopt/result.json]
 * 依赖 /tmp/dqb-meshopt（gltf-transform 4.5.1 + meshoptimizer 0.22.0，同 v2.0 PoC）。
 */
import { createRequire } from 'node:module';
import { readFileSync, writeFileSync, mkdirSync, existsSync, statSync, readdirSync } from 'node:fs';
import { gzipSync, gunzipSync } from 'node:zlib';
import { dirname, resolve, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const REPO = resolve(dirname(fileURLToPath(import.meta.url)), '../..');
const NODE_MODULES = '/tmp/dqb-meshopt/node_modules';
if (!existsSync(NODE_MODULES)) {
  console.error('missing /tmp/dqb-meshopt — run: npm install --prefix /tmp/dqb-meshopt @gltf-transform/{core,extensions,functions}@4.5.1 meshoptimizer@0.22.0');
  process.exit(2);
}

const core = await import(`${NODE_MODULES}/@gltf-transform/core/dist/index.js`);
const extensions = await import(`${NODE_MODULES}/@gltf-transform/extensions/dist/index.js`);
const functions = await import(`${NODE_MODULES}/@gltf-transform/functions/dist/index.js`);
const require2 = createRequire(`${NODE_MODULES}/`);
const { MeshoptEncoder, MeshoptDecoder } = require2('meshoptimizer');
const { NodeIO } = core;
const { EXTMeshoptCompression, KHRMeshQuantization, EXTTextureWebP } = extensions;
const { quantize } = functions;
await MeshoptEncoder.ready;
await MeshoptDecoder.ready;

const argv = process.argv.slice(2);
let outPath = join(REPO, 'artifacts/qa/v2.2-meshopt/result.json');
for (let i = 0; i < argv.length; i++) if (argv[i] === '--out') outPath = argv[++i];

const THRESHOLD = 32 * 1024;
const REAL = join(REPO, 'engine/public/assets/real');
const WEB_OPT_BGP = join(REPO, 'pipeline/out/web-opt/real/bgp');

function makeIO() {
  const io = new NodeIO();
  io.registerExtensions([KHRMeshQuantization, EXTMeshoptCompression, EXTTextureWebP]);
  io.registerDependencies({ 'meshopt.encoder': MeshoptEncoder, 'meshopt.decoder': MeshoptDecoder });
  return io;
}

/** 外链纹理 GLB 读取（与 v2-meshopt-poc readGLBFlexible 同法）。 */
async function readGLBFlexible(io, abs, bytes) {
  const jsonDoc = io._binaryToJSON(bytes);
  for (const img of jsonDoc.json.images || []) {
    if (img.uri && !jsonDoc.resources[img.uri]) {
      jsonDoc.resources[img.uri] = new Uint8Array(readFileSync(resolve(dirname(abs), img.uri)));
    }
  }
  return io.readJSON(jsonDoc);
}

/** doc 的外链 image URI 集（排序，用于回读对比）。 */
const imageUris = (doc) => doc.getRoot().listTextures().map((t) => t.getURI()).filter(Boolean).sort();

/** docStats（与 PoC 同构的轻量版）。 */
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
  return {
    meshes: root.listMeshes().length, prims, verts, tris,
    skins: root.listSkins().length, joints: root.listSkins().reduce((n, s) => n + s.listJoints().length, 0),
    anims: root.listAnimations().length,
  };
}

/**
 * gltf+bin（gltf-transform io.write 产物）→ 无 fallback 的 meshopt GLB。
 *
 * gltf-transform 的 EXT_meshopt_compression 输出带 fallback 形态：
 *   buffer0 = 压缩流（写盘 .bin），buffer1 = 解压后虚拟布局（不写盘，fallback:true），
 *   每个 bufferView 指向 buffer1（虚拟坐标）+ 扩展块指向 buffer0（压缩坐标）。
 * 落盘按 EXT_meshopt_compression README 的无 fallback canonical 形态（同 gltfpack -cc）：
 *   buffers=[{byteLength=虚拟解压总长}]，bufferView.buffer=0 且虚拟坐标原样保留，
 *   扩展块原样保留；BIN chunk = 压缩流字节。three.js GLTFMeshoptCompression
 *   只读扩展块坐标并解压到 bufferView.byteLength，不触 fallback。
 */
function packGlb(gltfJson, binBytes, srcAsset) {
  const json = JSON.parse(gltfJson.toString('utf8'));
  // 关键：gltf-transform 会把 asset.generator 改写为 'glTF-Transform vX'，
  // 而引擎 selectLegacyParts（model-layout.ts）按 generator === 'dqb-port art
  // pipeline / bgp' 门控 BGP 槽位筛选/材质修复/Z 镜像补偿——generator 丢失 =
  // 整条 v1 布局管线旁路、部件内翻不可见（v2.2 实测 199 噴水消失）。
  // 这里整体回填源 asset 元数据。
  json.asset = { ...json.asset, ...srcAsset };
  const bufs = json.buffers ?? [];
  if (bufs.length !== 2) throw new Error(`expected fallback pair (2 buffers), got ${bufs.length}`);
  const fallback = bufs[1]?.extensions?.EXT_meshopt_compression?.fallback;
  if (!fallback) throw new Error('buffer 1 is not the meshopt fallback declaration');
  for (const bv of json.bufferViews ?? []) {
    if (!bv.extensions?.EXT_meshopt_compression) throw new Error('bufferView without meshopt extension');
    if (bv.buffer !== 1) throw new Error(`bufferView.buffer=${bv.buffer}, expected 1 (virtual)`);
  }
  // wasm 解码自检：每个 bufferView 的压缩流可解且 count*stride == 虚拟 byteLength
  // （与 three GLTFMeshoptCompression 的 legacy decodeGltfBuffer 同参同量）。
  for (const [i, bv] of (json.bufferViews ?? []).entries()) {
    const ext = bv.extensions.EXT_meshopt_compression;
    const src = new Uint8Array(binBytes.buffer, binBytes.byteOffset + (ext.byteOffset || 0), ext.byteLength);
    const dst = new Uint8Array(ext.count * ext.byteStride);
    MeshoptDecoder.decodeGltfBuffer(dst, ext.count, ext.byteStride, src, ext.mode, ext.filter);
    if (dst.byteLength !== bv.byteLength) {
      throw new Error(`bv${i}: decoded ${dst.byteLength} != virtual ${bv.byteLength}`);
    }
  }
  json.buffers = [{ byteLength: bufs[1].byteLength }];
  for (const bv of json.bufferViews) bv.buffer = 0;
  let jsonChunk = Buffer.from(JSON.stringify(json), 'utf8');
  const jsonPad = (4 - (jsonChunk.length % 4)) % 4;
  if (jsonPad) jsonChunk = Buffer.concat([jsonChunk, Buffer.alloc(jsonPad, 0x20)]);
  let binChunk = Buffer.from(binBytes);
  const binPad = (4 - (binChunk.length % 4)) % 4;
  if (binPad) binChunk = Buffer.concat([binChunk, Buffer.alloc(binPad, 0)]);
  const total = 12 + 8 + jsonChunk.length + 8 + binChunk.length;
  const out = Buffer.alloc(total);
  out.write('glTF', 0, 'ascii');
  out.writeUInt32LE(2, 4);
  out.writeUInt32LE(total, 8);
  out.writeUInt32LE(jsonChunk.length, 12);
  out.writeUInt32LE(0x4E4F534A, 16); // 'JSON'
  jsonChunk.copy(out, 20);
  const binOff = 20 + jsonChunk.length;
  out.writeUInt32LE(binChunk.length, binOff);
  out.writeUInt32LE(0x004E4942, binOff + 4); // 'BIN\0'
  binChunk.copy(out, binOff + 8);
  return out;
}

/**
 * agg 变体（与 v2-meshopt-poc applyAgg 同参）——但 POSITION 量化按源存储类型
 * 分流（v2.2 实测教训）：
 *
 * 引擎 model-layout.ts `mirrorLegacyGeometry` 只对 Float32Array 的 POSITION 做
 * Z 取反（v1 导出法线/绕序镜像的补偿），Int16Array（量化后）会被跳过。源件
 * POSITION 为 float 的（如 189 旗帜平台）量化后镜像丢失 → 平面内翻与地形同深
 * z-fight；源件已是 normalized int 的（如 199 噴水）本来就不过镜像，量化无碍。
 * 故：float 源 → 不量化 POSITION（保 Float32Array 语义，仅 safe + meshopt 编码）；
 * int 源 → 全量 agg。NORMAL/TEXCOORD/COLOR 量化与镜像无关，两者一致执行。
 */
async function applyAgg(doc, quantizePosition) {
  await doc.transform(quantize({
    pattern: quantizePosition ? /^(POSITION|NORMAL|TEXCOORD_\d+|COLOR_\d+)$/ : /^(NORMAL|TEXCOORD_\d+|COLOR_\d+)$/,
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

/**
 * 源 POSITION 是否全部为整型 normalized（→ 可安全走 POSITION 量化）。
 *
 * 必须读源 GLB 的原始 JSON：gltf-transform readJSON 会把 normalized int
 * accessor 反量化为 Float32Array（doc 层永远显示 float，误判源头，v2.2 实测
 * 199 被错分）。源件为 float 的（如 189）量化会改变 mirrorLegacyGeometry
 * 的 Float32Array 判定 → 镜像语义漂移，故 float 源保持 float。
 */
function positionQuantizable(srcJson) {
  for (const mesh of srcJson.meshes ?? []) {
    for (const prim of mesh.primitives ?? []) {
      const acc = srcJson.accessors?.[prim.attributes?.POSITION];
      if (acc && acc.componentType === 5126) return false; // FLOAT → 保持 float
    }
  }
  return true;
}

/**
 * 量化误差界（理论，A 数学）：14-bit POSITION 量化步长 = span/2^14，半步误差
 * = span/2^15；10-bit NORMAL 夹角界 ≈ PoC 实测 0.09°。
 * 注：PoC 报告的「位置 max 误差 3.67 局部单位」系 KHR_mesh_quantization 归一化
 * 后 accessor 值与原局部值跨空间比较的失真度量（v2.2 复核：BGP 局部 span 仅 0.2–3.0，
 * 真实步长 ~1e-4 远低于可见阈值）；此处改用 span 口径给出可复算的误差界。
 */
function quantErrBound(doc) {
  let maxSpan = 0, count = 0;
  for (const mesh of doc.getRoot().listMeshes()) {
    for (const prim of mesh.listPrimitives()) {
      const pos = prim.getAttribute('POSITION');
      if (!pos) continue;
      count++;
      const mn = pos.getMin([]), mx = pos.getMax([]);
      for (let k = 0; k < 3; k++) maxSpan = Math.max(maxSpan, (mx[k] ?? 0) - (mn[k] ?? 0));
    }
  }
  return {
    prims: count,
    position_max_span: +maxSpan.toFixed(4),
    position_max_err_bound: +(maxSpan / 2 ** 15).toFixed(6),
    normal_angle_err_bound_deg: 0.09,
  };
}

// ---------- 主流程 ----------
const manifest = JSON.parse(readFileSync(join(REAL, 'manifest.json'), 'utf8'));
const rows = (Array.isArray(manifest) ? manifest : manifest.entries)
  .filter((e) => e.kind === 'model' && /^real\/bgp\/.+\.glb\.gz$/.test(e.path));

const result = {
  at: new Date().toISOString(),
  tool: 'pipeline/tools/v22-meshopt-bgp.mjs',
  variant: 'agg (safe + quantizePosition 14-bit + EXT_meshopt_compression QUANTIZE)',
  thresholdBytes: THRESHOLD,
  rows: [], errors: [],
  totals: { considered: rows.length, compressed: 0, skippedSmall: 0, skippedNotSmaller: 0, gzBefore: 0, gzAfter: 0 },
};

for (const row of rows) {
  const key = row.path.match(/bgp\/(.+)\.glb\.gz$/)[1];
  const shippedGz = readFileSync(join(REAL, row.path.replace(/^real\//, '')));
  const raw = gunzipSync(shippedGz);
  const entry = { key, path: row.path, rawBefore: raw.length, gzBefore: shippedGz.length };
  try {
    if (raw.length < THRESHOLD) {
      entry.status = 'skipped-small';
      result.totals.skippedSmall++;
      result.rows.push(entry);
      continue;
    }
    const io = makeIO();
    const srcDoc = await readGLBFlexible(io, join(REAL, 'bgp', `${key}.glb`), new Uint8Array(raw));
    const srcStats = docStats(srcDoc);
    const srcUris = imageUris(srcDoc);
    if (srcStats.skins > 0 || srcStats.anims > 0) {
      throw new Error(`not static (skins=${srcStats.skins} anims=${srcStats.anims}) — 白名单外，拒绝压缩`);
    }
    // 源 asset 元数据（generator 等）须原样保留——见 packGlb 注释。
    // 注意：源 JSON 必须手工解析 GLB JSON chunk——gltf-transform 的
    // _binaryToJSON 会把 normalized int accessor 反量化改写（componentType
    // 变 5126），用它判断 POSITION 存储类型会把全部文件误判为 float（v2.2 实测）。
    const srcJsonLen = raw.readUInt32LE(12);
    const srcJson = JSON.parse(raw.subarray(20, 20 + srcJsonLen).toString('utf8'));
    const srcAsset = srcJson.asset ?? {};
    const doc = await readGLBFlexible(makeIO(), join(REAL, 'bgp', `${key}.glb`), new Uint8Array(raw));
    const quantizePos = positionQuantizable(srcJson);
    entry.positionQuantized = quantizePos;
    await applyAgg(doc, quantizePos);

    // 写 gltf+bin 后重打包为外链 GLB
    const tmp = `/tmp/dqb-meshopt-bgp/${key}`;
    mkdirSync(tmp, { recursive: true });
    const io2 = makeIO();
    await io2.write(`${tmp}/${key}.gltf`, doc);
    const glbPacked = packGlb(readFileSync(`${tmp}/${key}.gltf`), readFileSync(`${tmp}/${key}.bin`), srcAsset);

    // 回读校验：mesh/prim/tri/皮肤/动画计数一致（verts 允许缩水：quantize 会把
    // 共享 accessor 按 primitive 拆分并压紧未引用顶点，索引重映射、渲染等价——
    // v2.2 实测 146: prim1 990→77 verts 但 186 idx/62 tris 不变）；URI 集一致。
    const backDoc = await readGLBFlexible(makeIO(), `${tmp}/${key}.glb`, new Uint8Array(glbPacked));
    const backStats = docStats(backDoc);
    const backUris = imageUris(backDoc);
    for (const k of ['meshes', 'prims', 'tris', 'skins', 'joints', 'anims']) {
      if (backStats[k] !== srcStats[k]) throw new Error(`readback mismatch ${k}: ${srcStats[k]} -> ${backStats[k]}`);
    }
    if (backStats.verts > srcStats.verts) throw new Error(`verts grew: ${srcStats.verts} -> ${backStats.verts}`);
    if (JSON.stringify(backUris) !== JSON.stringify(srcUris)) throw new Error(`image URI set changed: ${srcUris} -> ${backUris}`);
    // generator 校验必须看打包文件里的原始 JSON（gltf-transform 回读会把文档
    // asset.generator 归一化为自身版本号，不能用 doc 值断言）。
    const packedJsonLen = glbPacked.readUInt32LE(12);
    const packedJson = JSON.parse(glbPacked.subarray(20, 20 + packedJsonLen).toString('utf8'));
    const packedAsset = packedJson.asset ?? {};
    if ((packedAsset.generator ?? '') !== (srcAsset.generator ?? '')) {
      throw new Error(`asset.generator changed: ${srcAsset.generator} -> ${packedAsset.generator}`);
    }
    // 镜像语义等价：产物 POSITION 存储类必须与源同为 float 或同为 int
    // （mirrorLegacyGeometry 只对 Float32Array 做 Z 取反，见 applyAgg 注释）。
    let packedFloatPos = false;
    for (const m of packedJson.meshes ?? []) {
      for (const p of m.primitives ?? []) {
        if (packedJson.accessors?.[p.attributes?.POSITION]?.componentType === 5126) packedFloatPos = true;
      }
    }
    const srcFloatPos = !quantizePos;
    if (packedFloatPos !== srcFloatPos) {
      throw new Error(`position storage class changed: source ${srcFloatPos ? 'float' : 'int'} -> product ${packedFloatPos ? 'float' : 'int'}`);
    }
    entry.geom = { ...quantErrBound(srcDoc), srcVerts: srcStats.verts, backVerts: backStats.verts };

    const gz = gzipSync(glbPacked, { level: 9 });
    entry.rawAfter = glbPacked.length;
    entry.gzAfter = gz.length;
    entry.stats = srcStats;
    entry.uris = srcUris.length;
    if (gz.length >= shippedGz.length) {
      entry.status = 'skipped-not-smaller';
      result.totals.skippedNotSmaller++;
      result.rows.push(entry);
      continue;
    }
    mkdirSync(WEB_OPT_BGP, { recursive: true });
    writeFileSync(join(WEB_OPT_BGP, `${key}.glb.gz`), gz);
    entry.status = 'written';
    result.totals.compressed++;
    result.totals.gzBefore += shippedGz.length;
    result.totals.gzAfter += gz.length;
    result.rows.push(entry);
  } catch (e) {
    entry.status = 'error';
    entry.error = String(e.message ?? e);
    result.errors.push(`${key}: ${entry.error}`);
    result.rows.push(entry);
  }
}

result.totals.gzSavedBytes = result.totals.gzBefore - result.totals.gzAfter;
mkdirSync(dirname(outPath), { recursive: true });
writeFileSync(outPath, JSON.stringify(result, null, 2));
console.log(JSON.stringify({
  considered: result.totals.considered,
  compressed: result.totals.compressed,
  skippedSmall: result.totals.skippedSmall,
  skippedNotSmaller: result.totals.skippedNotSmaller,
  gzSaved: result.totals.gzSavedBytes,
  errors: result.errors.slice(0, 5),
  out: outPath,
}, null, 2));
if (result.errors.length > 0) process.exitCode = 1;
