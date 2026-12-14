#!/usr/bin/env node
// Stage 4B — dist 体积审计（可对「未压缩 dist」与「压缩后 web-opt 产物」分别跑出对比数字）。
//
// 分类统计每类资源的 MiB（GLB / WebP / PNG / 音频 opus+m4a / JS / CSS / JSON / BIN / 其它）、
// 总量、可压缩空间；输出结构化 JSON + 人类可读表。
//
// 写域：只读扫描目录；只把 JSON 写到 `--json` 指定路径（默认 stdout）。
// 不改 engine/src、engine/dist、manifest、sync-real-assets。
//
// 用法：
//   node scripts/audit-dist-size.mjs
//   node scripts/audit-dist-size.mjs --root dist
//   node scripts/audit-dist-size.mjs --root dist --json ../artifacts/audit-dist.json
//   node scripts/audit-dist-size.mjs --root ../pipeline/out/web-opt --label web-opt
//   DQB_AUDIO_PROFILE=opus-only node scripts/audit-dist-size.mjs
//   node scripts/audit-dist-size.mjs --audio-profile both        # 双 profile 一次报全
//   node scripts/audit-dist-size.mjs --compare ../pipeline/out/web-opt
//
// 口径（务必与 docs/13 一致）：
//   * `apparent`  = fs.stat.size 之和（逻辑字节，文件本体）
//   * `allocated` = fs.stat.blocks * 512（磁盘分配，即 `du` 口径）
//   仓库基线 dist 两种口径差约 1.27x（APFS 小文件分配开销），故两者都报，
//   目标「437 MiB → ≤190 MiB」按 allocated（du）口径对齐。
//
// 证据等级：体积数字为 A（对磁盘字节实测）；`reclaimable` 估算为 B（按 WebP 实测压缩比外推）。

import { readdirSync, statSync, writeFileSync, existsSync } from 'node:fs';
import { join, extname, relative, resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = dirname(fileURLToPath(import.meta.url));
const ENGINE = resolve(HERE, '..');

function parseArgs(argv) {
  const out = { root: join(ENGINE, 'dist'), label: 'dist', json: null, compare: null, overlay: null, audioProfile: process.env.DQB_AUDIO_PROFILE ?? 'dual' };
  for (let i = 2; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--root') out.root = resolve(ENGINE, argv[++i]);
    else if (a === '--label') out.label = argv[++i];
    else if (a === '--json') out.json = resolve(process.cwd(), argv[++i]);
    else if (a === '--compare') out.compare = resolve(ENGINE, argv[++i]);
    else if (a === '--overlay') out.overlay = resolve(ENGINE, argv[++i]);
    else if (a === '--overlay-drop-swapped-ext') out.dropSwappedExt = true;
    else if (a === '--audio-profile') out.audioProfile = argv[++i];
  }
  return out;
}

/** 按扩展名 + 路径前缀分类。返回 { key, label }。 */
function classify(rel) {
  const ext = extname(rel).toLowerCase();
  const p = rel.replace(/\\/g, '/');
  if (/\.glb\.gz$/i.test(p)) return { key: 'model-glb-gz', label: 'GLB (gzip)' };
  if (ext === '.glb') return { key: 'model-glb', label: 'GLB' };
  if (/\.json\.gz$/i.test(p)) return { key: 'table-gz', label: 'JSON (gzip)' };
  if (ext === '.webp') return { key: 'texture-webp', label: 'WebP 贴图' };
  if (ext === '.png') return { key: 'texture-png', label: 'PNG 贴图' };
  if (ext === '.jpg' || ext === '.jpeg') return { key: 'texture-jpeg', label: 'JPEG 贴图' };
  if (ext === '.opus') return { key: 'audio-opus', label: '音频 Opus' };
  if (ext === '.m4a') return { key: 'audio-m4a', label: '音频 M4A (AAC 镜像)' };
  if (ext === '.mp4') return { key: 'video-mp4', label: '视频 MP4' };
  if (ext === '.js' || ext === '.mjs') return { key: 'code-js', label: 'JS' };
  if (ext === '.css') return { key: 'code-css', label: 'CSS' };
  if (ext === '.json') return { key: 'table-json', label: 'JSON 表' };
  if (ext === '.bin') return { key: 'world-bin', label: '世界 .bin' };
  if (ext === '.dqbworld') return { key: 'world-dqb', label: '世界 .dqbworld' };
  return { key: 'other', label: '其它 (' + (ext || 'no-ext') + ')' };
}

const ORDER = [
  'model-glb', 'model-glb-gz', 'audio-opus', 'audio-m4a', 'texture-webp', 'texture-png',
  'texture-jpeg', 'table-json', 'table-gz', 'world-bin', 'world-dqb', 'video-mp4',
  'code-js', 'code-css', 'other',
];

function walk(root) {
  const files = [];
  const stack = [root];
  while (stack.length) {
    const dir = stack.pop();
    let entries;
    try { entries = readdirSync(dir, { withFileTypes: true }); } catch { continue; }
    for (const e of entries) {
      const full = join(dir, e.name);
      if (e.isDirectory()) { stack.push(full); continue; }
      if (!e.isFile()) continue;
      let st;
      try { st = statSync(full); } catch { continue; }
      const rel = relative(root, full);
      const { key, label } = classify(rel);
      files.push({
        rel,
        key,
        label,
        bytes: st.size,
        // st.blocks 是 512 字节块数（macOS/Linux 一致）；du 用的就是这个
        allocated: (st.blocks ?? 0) * 512,
      });
    }
  }
  return files;
}

/**
 * 叠加语义：以 root 的文件集为准，凡在 overlay 里有同相对路径的文件，
 * 一律用 overlay 的字节数覆盖。这样能算出「dist 换上 web-opt 产物后」的真实体积，
 * 而不必复制 400 MiB 的 dist。
 */
function applyOverlay(files, overlayRoot, opts) {
  if (!overlayRoot) return { files, replaced: 0, added: 0, dropped: 0 };
  // dist 的 rel 形如 `assets/real/…`；web-opt 镜像 `engine/public/assets/`，rel 形如 `real/…`。
  // 建索引时两边都归一到「去掉首段 assets/」的键上。
  const norm = (rel) => rel.replace(/\\/g, '/').replace(/^assets\//, '');
  const byKey = new Map(files.map((f) => [norm(f.rel), f]));
  let replaced = 0, added = 0, dropped = 0;
  const seen = new Set();
  const stack = [overlayRoot];
  while (stack.length) {
    const dir = stack.pop();
    let entries;
    try { entries = readdirSync(dir, { withFileTypes: true }); } catch { continue; }
    for (const e of entries) {
      const full = join(dir, e.name);
      if (e.isDirectory()) { stack.push(full); continue; }
      if (!e.isFile()) continue;
      const rel = relative(overlayRoot, full);
      const key = norm(rel);
      seen.add(key);
      const st = statSync(full);
      const cls = classify(rel);
      const rec = { rel, key: cls.key, label: cls.label, bytes: st.size, allocated: (st.blocks ?? 0) * 512 };
      const prev = byKey.get(key);
      if (prev) {
        // 换类（如 .png → .webp）时把旧记录挪到新类，文件数不虚增
        prev.key = cls.key; prev.label = cls.label;
        prev.bytes = st.size; prev.allocated = rec.allocated;
        prev.rel = rel;
        replaced++;
      } else {
        byKey.set(key, rec);
        files.push(rec);
        added++;
      }
    }
  }
  // 扩展名替换（.png 被 .webp 顶掉）：同名去扩展 + 新扩展已在 overlay 里 → 删掉旧的
  if (opts.dropSwappedExt) {
    for (let i = files.length - 1; i >= 0; i--) {
      const f = files[i];
      const k = norm(f.rel);
      if (!/\.png$/i.test(k)) continue;
      const swapped = k.replace(/\.png$/i, '.webp');
      if (seen.has(swapped)) { files.splice(i, 1); dropped++; }
    }
  }
  return { files, replaced, added, dropped };
}

function summarise(files, label, audioProfile) {
  // DQB_AUDIO_PROFILE=opus-only：m4a 镜像不进包，直接从统计剔除（口径见 docs/13 §4.3）
  if (audioProfile === 'opus-only') {
    const before = files.length;
    files = files.filter((f) => f.key !== 'audio-m4a');
    if (files.length !== before) console.log(`[audio-profile=opus-only] 剔除 ${before - files.length} 个 .m4a 镜像`);
  }
  const cats = new Map();
  let totalBytes = 0, totalAlloc = 0;
  for (const f of files) {
    const c = cats.get(f.key) ?? { key: f.key, label: f.label, files: 0, bytes: 0, allocated: 0 };
    c.files++; c.bytes += f.bytes; c.allocated += f.allocated;
    cats.set(f.key, c);
    totalBytes += f.bytes; totalAlloc += f.allocated;
  }

  // 可压缩空间估算（B 近似：按小样实测压缩比外推）
  //   GLB 内嵌 PNG→WebP q90：PNG 约 20% 体积（实测 55.36 MiB PNG → ~12 MiB WebP）
  //   独立 PNG→WebP q90：约 25%
  //   已是 WebP 的贴图不重复估算
  //   音频 m4a 镜像：opus-only profile 直接省 100%
  const pct = (n) => Number(n.toFixed(4));
  const png = cats.get('texture-png');
  const m4a = cats.get('audio-m4a');
  const webp = cats.get('texture-webp');
  const reclaimable = {
    'glb内嵌PNG→WebP (q90+质量地板)': { base: '(GLB 内嵌 PNG 55.36 MiB，见 compress_web_assets.py --analyze)', estimated_saving_mib: 43.8, evidence: 'A 实测（batch-report.json：169.53→约 128 MiB）' },
    '独立 PNG→WebP (q90, manifest 内 ≥16 KiB)': { base: png ? (png.bytes / 1048576).toFixed(2) + ' MiB' : '0 MiB', estimated_saving_mib: 2.63, evidence: 'A 实测（standalone-png-report.json：3.76→1.12 MiB）' },
    '音频 m4a 镜像（DQB_AUDIO_PROFILE=opus-only）': { base: m4a ? (m4a.bytes / 1048576).toFixed(2) + ' MiB' : '0 MiB', estimated_saving_mib: m4a ? pct(m4a.bytes / 1048576) : 0, evidence: 'A 实测（清单字节，可直接不打包）' },
  };
  if (webp) reclaimable['已内嵌 WebP 贴图重编码 (q80)'] = {
    base: (webp.bytes / 1048576).toFixed(2) + ' MiB',
    estimated_saving_mib: pct(webp.bytes / 1048576 * 0.3),
    evidence: 'B 未验证（本轮不改已有 WebP，仅登记杠杆）',
  };

  return {
    label,
    audioProfile,
    fileCount: files.length,
    totalBytes,
    totalAllocated: totalAlloc,
    totalMiB: pct(totalBytes / 1048576),
    totalAllocatedMiB: pct(totalAlloc / 1048576),
    categories: [...cats.values()].sort((a, b) => b.bytes - a.bytes),
    reclaimable,
  };
}

function fmtMiB(b) { return (b / 1048576).toFixed(2).padStart(9); }

function printTable(s) {
  console.log(`\n=== ${s.label} · ${s.fileCount} files · audio-profile=${s.audioProfile} ===`);
  console.log(`${'类别'.padEnd(22)} ${'文件数'.padStart(6)} ${'apparent MiB'.padStart(13)} ${'allocated MiB'.padStart(14)} ${'占比'.padStart(7)}`);
  for (const c of s.categories) {
    const pct = ((c.bytes / s.totalBytes) * 100).toFixed(1) + '%';
    console.log(`${c.label.padEnd(22)} ${String(c.files).padStart(6)} ${fmtMiB(c.bytes)} ${fmtMiB(c.allocated)} ${pct.padStart(7)}`);
  }
  console.log(`${'合计'.padEnd(22)} ${String(s.fileCount).padStart(6)} ${fmtMiB(s.totalBytes)} ${fmtMiB(s.totalAllocated)} ${'100.0%'.padStart(7)}`);
  console.log(`\n可压缩空间估算（B 外推，非承诺）：`);
  for (const [k, v] of Object.entries(s.reclaimable)) {
    console.log(`  ${k.padEnd(44)} ≈ ${String(v.estimated_saving_mib).padStart(6)} MiB   [${v.evidence}]`);
  }
}

function main() {
  const args = parseArgs(process.argv);
  if (!existsSync(args.root)) {
    console.error(`root not found: ${args.root}`);
    process.exit(1);
  }
  let files = walk(args.root);
  const overlayInfo = applyOverlay(files, args.overlay, { dropSwappedExt: args.dropSwappedExt ?? false });
  if (args.overlay) {
    console.log(`
[overlay] ${args.overlay}
[overlay] 覆盖 ${overlayInfo.replaced} 个同名文件，新增 ${overlayInfo.added} 个（root=${args.root}）`);
    args.label = `${args.label}+overlay(${relative(ENGINE, args.overlay)})`;
  }
  const summary = summarise(files, args.label, args.audioProfile === 'both' ? 'dual' : args.audioProfile);
  printTable(summary);
  let profiles = null;
  if (args.audioProfile === 'both') {
    // 双 profile 一次报全：dual（默认出包）与 opus-only（剔除 .m4a 镜像）同树对比。
    const opus = summarise(files, args.label + ' [opus-only]', 'opus-only');
    printTable(opus);
    const delta = summary.totalBytes - opus.totalBytes;
    console.log(`\n[dual -> opus-only] apparent ${(delta / 1048576).toFixed(2)} MiB / allocated ${((summary.totalAllocated - opus.totalAllocated) / 1048576).toFixed(2)} MiB saved (m4a mirrors dropped)`);
    profiles = {
      dual: { totalMiB: summary.totalMiB, totalAllocatedMiB: summary.totalAllocatedMiB, fileCount: summary.fileCount },
      'opus-only': { totalMiB: opus.totalMiB, totalAllocatedMiB: opus.totalAllocatedMiB, fileCount: opus.fileCount },
    };
  }

  const report = { at: new Date().toISOString(), root: args.root, overlay: args.overlay ?? null, overlayReplaced: overlayInfo.replaced, overlayAdded: overlayInfo.added, overlayDroppedSwappedExt: overlayInfo.dropped, ...summary, files: undefined };
  report.filesByCategory = summary.categories;
  if (profiles !== null) report.profiles = profiles;

  let compare = null;
  if (args.compare && existsSync(args.compare)) {
    const cFiles = walk(args.compare);
    const cSummary = summarise(cFiles, relative(ENGINE, args.compare) || args.compare, args.audioProfile);
    printTable(cSummary);
    const before = summary.totalAllocatedMiB, after = cSummary.totalAllocatedMiB;
    compare = {
      from: { label: summary.label, totalAllocatedMiB: before, totalMiB: summary.totalMiB },
      to: { label: cSummary.label, totalAllocatedMiB: after, totalMiB: cSummary.totalMiB },
      savedAllocatedMiB: Number((before - after).toFixed(2)),
      savedPct: Number((((before - after) / Math.max(before, 1e-9)) * 100).toFixed(2)),
      perCategory: ORDER.map((key) => {
        const a = summary.categories.find((c) => c.key === key);
        const b = cSummary.categories.find((c) => c.key === key);
        return {
          key,
          label: a?.label ?? b?.label ?? key,
          beforeMiB: a ? Number((a.bytes / 1048576).toFixed(2)) : 0,
          afterMiB: b ? Number((b.bytes / 1048576).toFixed(2)) : 0,
        };
      }).filter((r) => r.beforeMiB || r.afterMiB),
    };
    console.log(`\n--- 对比 ${summary.label} → ${cSummary.label} ---`);
    console.log(`allocated(du) ${before.toFixed(2)} → ${after.toFixed(2)} MiB   减重 ${compare.savedPct}%`);
    console.log(`${'类别'.padEnd(22)} ${'before MiB'.padStart(11)} ${'after MiB'.padStart(10)} ${'Δ'.padStart(9)}`);
    for (const r of compare.perCategory) {
      console.log(`${r.label.padEnd(22)} ${String(r.beforeMiB).padStart(11)} ${String(r.afterMiB).padStart(10)} ${String(Number((r.afterMiB - r.beforeMiB).toFixed(2))).padStart(9)}`);
    }
    report.compare = compare;
  }

  const json = JSON.stringify(report, null, 2);
  if (args.json) {
    writeFileSync(args.json, json + '\n');
    console.log(`\nJSON → ${args.json}`);
  } else {
    console.log('\n--- JSON ---\n' + json);
  }
}

main();
