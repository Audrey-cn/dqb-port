#!/usr/bin/env node
// v2-dist-audit.mjs — dist/ 与 public/assets/real/ 体积构成审计（只读）
//
// 目标：
//   1) Top15 目录/文件（engine/dist/ 与 engine/public/assets/real/ 两棵树各自统计）
//   2) 按资源类型聚合（glb / 纹理 / 音频 / json / 视频 / 其他）
//   3) manifest 章节/priority 懒加载口径统计
//   4) png 纹理候选（按尺寸排序，供 WebP/KTX2 评估）
//   5) UI 纯色/边框/9-slice 用法扫描（styles.css / console-skin.css / ui/*.css）
//
// 只读磁盘 + manifest；不改引擎代码、不动原件。
// 用法：
//   node pipeline/tools/v2-dist-audit.mjs            # 人读摘要
//   node pipeline/tools/v2-dist-audit.mjs --json     # 结构化 JSON（stdout）
//   node pipeline/tools/v2-dist-audit.mjs --json --out <path>   # 同时落盘
import { readdirSync, statSync, readFileSync, writeFileSync, existsSync } from 'node:fs';
import { join, relative, extname, dirname, basename } from 'node:path';
import { fileURLToPath } from 'node:url';

const REPO = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
const DIST = join(REPO, 'engine/dist');
const REAL = join(REPO, 'engine/public/assets/real');
const MANIFEST = join(REPO, 'engine/public/assets/real/manifest.json');

const args = process.argv.slice(2);
const wantJson = args.includes('--json');
const outIdx = args.indexOf('--out');
const outPath = outIdx >= 0 ? args[outIdx + 1] : null;

// ---------- 通用：递归收集文件 ----------
function walk(root) {
  const files = [];
  const stack = [root];
  while (stack.length) {
    const dir = stack.pop();
    let entries;
    try { entries = readdirSync(dir, { withFileTypes: true }); } catch { continue; }
    for (const e of entries) {
      const p = join(dir, e.name);
      if (e.isDirectory()) stack.push(p);
      else if (e.isFile()) {
        let st;
        try { st = statSync(p); } catch { continue; }
        files.push({ path: p, rel: relative(root, p), bytes: st.size, mtimeMs: st.mtimeMs });
      }
    }
  }
  return files;
}

// ---------- 类型聚合 ----------
function typeOf(rel) {
  const ext = extname(rel).toLowerCase().replace(/^\./, '');
  if (ext === 'glb' || rel.endsWith('.glb.gz')) return 'model_glb';
  if (['webp', 'png', 'ktx2', 'jpg', 'jpeg', 'basis'].includes(ext)) return 'texture';
  if (['opus', 'm4a', 'ogg', 'wav', 'mp3', 'aac', 'hca'].includes(ext)) return 'audio';
  if (ext === 'json' || rel.endsWith('.json.gz')) return 'json';
  if (['mp4', 'webm', 'mov', 'm4v'].includes(ext)) return 'video';
  return 'other';
}
const TYPE_LABEL = {
  model_glb: 'GLB 模型（含 .glb.gz）', texture: '纹理（webp/png/ktx2/jpg）',
  audio: '音频（opus/m4a/ogg/wav…）', json: 'JSON', video: '视频', other: '其他',
};

function aggregateByType(files) {
  const m = new Map();
  for (const f of files) {
    const t = typeOf(f.rel);
    const e = m.get(t) ?? { type: t, label: TYPE_LABEL[t], files: 0, bytes: 0 };
    e.files += 1; e.bytes += f.bytes;
    m.set(t, e);
  }
  return m;
}

// ---------- Top 目录 / 文件 ----------
function topDirs(root, files, n = 15) {
  const m = new Map();
  for (const f of files) {
    const dir = dirname(f.rel) === '.' ? '(root)' : dirname(f.rel);
    const e = m.get(dir) ?? { dir, files: 0, bytes: 0, top3: [] };
    e.files += 1; e.bytes += f.bytes; e.top3.push(f);
    m.set(dir, e);
  }
  const rows = [...m.values()].sort((a, b) => b.bytes - a.bytes).slice(0, n);
  for (const r of rows) {
    r.top3 = r.top3.sort((a, b) => b.bytes - a.bytes).slice(0, 3)
      .map((f) => ({ file: f.rel, bytes: f.bytes }));
  }
  return rows;
}
function topFiles(files, n = 15) {
  return [...files].sort((a, b) => b.bytes - a.bytes).slice(0, n)
    .map((f) => ({ file: f.rel, bytes: f.bytes, type: typeOf(f.rel) }));
}

// ---------- manifest 懒加载口径 ----------
function manifestStats() {
  if (!existsSync(MANIFEST)) return { error: 'manifest not found' };
  const items = JSON.parse(readFileSync(MANIFEST, 'utf8'));
  const chapter = new Map(); const priority = new Map(); const loadedBy = new Map();
  const kindBytes = new Map();
  let total = 0;
  for (const it of items) {
    total += it.bytes || 0;
    const meta = it.meta ?? {};
    const add = (map, key) => {
      const e = map.get(key) ?? { key, items: 0, bytes: 0 };
      e.items += 1; e.bytes += it.bytes || 0; map.set(key, e);
    };
    if (meta.chapter !== undefined && meta.chapter !== null) add(chapter, String(meta.chapter));
    if (meta.priority !== undefined && meta.priority !== null) add(priority, String(meta.priority));
    if (meta.loadedBy !== undefined && meta.loadedBy !== null) add(loadedBy, String(meta.loadedBy));
    add(kindBytes, it.kind ?? 'unknown');
  }
  const sort = (m) => [...m.values()].sort((a, b) => b.bytes - a.bytes);
  return {
    manifest: relative(REPO, MANIFEST),
    items: items.length,
    total_bytes: total,
    by_chapter: sort(chapter),
    by_priority: sort(priority),
    by_loadedBy: sort(loadedBy),
    by_kind: sort(kindBytes),
  };
}

// ---------- png 纹理候选 ----------
function textureCandidates(files, n = 15) {
  return files.filter((f) => /\.png$/i.test(f.rel))
    .sort((a, b) => b.bytes - a.bytes).slice(0, n)
    .map((f) => ({ file: f.rel, bytes: f.bytes, type: 'png' }));
}

// ---------- UI 纯色/边框/9-slice 扫描 ----------
function scanUiCss() {
  const roots = [
    join(REPO, 'engine/src/styles.css'),
    join(REPO, 'engine/src/ui/console-skin.css'),
    join(REPO, 'engine/src/ui/cutscene.css'),
    join(REPO, 'engine/src/ui/equipment.css'),
    join(REPO, 'engine/src/ui/field-map.css'),
  ];
  const solidBorder = /^(\s*)border[a-z-]*\s*:\s*[^;]*solid[^;]*;/;
  const solidBg = /^(\s*)background(-color)?\s*:\s*(#[0-9a-fA-F]{3,8}|rgba?\([^)]*\))\s*;/;
  const nineSlice = /border-image-(source|slice|width|repeat)/;
  const gradient = /(linear|radial)-gradient\(/;
  const rows = [];
  for (const p of roots) {
    if (!existsSync(p)) continue;
    const lines = readFileSync(p, 'utf8').split('\n');
    lines.forEach((ln, i) => {
      const loc = `${relative(REPO, p)}:${i + 1}`;
      if (nineSlice.test(ln)) {
        rows.push({ loc, kind: '9-slice', text: ln.trim().slice(0, 160) });
      } else if (solidBorder.test(ln)) {
        rows.push({ loc, kind: 'solid-border', text: ln.trim().slice(0, 160) });
      } else if (solidBg.test(ln)) {
        rows.push({ loc, kind: 'solid-bg', text: ln.trim().slice(0, 160) });
      } else if (gradient.test(ln)) {
        rows.push({ loc, kind: 'gradient(self-drawn)', text: ln.trim().slice(0, 160) });
      }
    });
  }
  const count = {};
  for (const r of rows) count[r.kind] = (count[r.kind] ?? 0) + 1;
  return { count, rows };
}

// ---------- 跑两棵树 ----------
function treeReport(root, label) {
  const files = walk(root);
  const byType = aggregateByType(files);
  const total = files.reduce((s, f) => s + f.bytes, 0);
  return {
    root: relative(REPO, root),
    label,
    files: files.length,
    total_bytes: total,
    top15_dirs: topDirs(root, files, 15),
    top15_files: topFiles(files, 15),
    by_type: [...byType.values()].sort((a, b) => b.bytes - a.bytes)
      .map((e) => ({ ...e, pct: total ? +(e.bytes / total * 100).toFixed(2) : 0 })),
    texture_png_candidates: textureCandidates(files, 15),
  };
}

const distReport = treeReport(DIST, 'engine/dist（构建产物）');
const realReport = treeReport(REAL, 'engine/public/assets/real（运行时真实资产）');

// 重叠检测：dist/assets/real 是否与 public/assets/real 同名同尺寸
function overlapCheck() {
  const a = walk(REAL);
  const b = walk(DIST).filter((f) => f.rel.startsWith('assets/real/'));
  const bmap = new Map(b.map((f) => [f.rel.slice('assets/'.length), f.bytes]));
  let same = 0, sameBytes = 0;
  for (const f of a) {
    const other = bmap.get(f.rel);
    if (other === f.bytes) { same += 1; sameBytes += f.bytes; }
  }
  return {
    real_files: a.length,
    dist_real_files: b.length,
    same_name_same_bytes: same,
    same_name_bytes: sameBytes,
  };
}

const result = {
  run: new Date().toISOString(),
  tool: 'pipeline/tools/v2-dist-audit.mjs',
  repo: REPO,
  trees: { dist: distReport, real: realReport },
  dist_vs_real_overlap: overlapCheck(),
  manifest: manifestStats(),
  ui_css_scan: scanUiCss(),
  notes: [
    '只读审计；未改任何引擎/资产文件。',
    '类型聚合口径：.glb/.glb.gz→GLB；webp/png/ktx2/jpg→纹理；opus/m4a/ogg/wav→音频；json(/json.gz)→JSON；mp4/webm→视频；其余→其他。',
    'Top15 目录按目录直接子文件聚合（不含递归子目录），便于逐目录定位大头。',
  ],
};

if (wantJson) {
  const s = JSON.stringify(result, null, 2);
  process.stdout.write(s + '\n');
  if (outPath) writeFileSync(outPath, s + '\n');
} else {
  const fmt = (b) => (b >= 1048576 ? (b / 1048576).toFixed(2) + ' MiB' : b >= 1024 ? (b / 1024).toFixed(1) + ' KiB' : b + ' B');
  for (const t of [distReport, realReport]) {
    console.log(`\n==== ${t.label} (${t.root}) ====`);
    console.log(`文件数 ${t.files} · 总计 ${fmt(t.total_bytes)}`);
    console.log('-- Top15 目录 --');
    for (const d of t.top15_dirs) {
      console.log(`  ${fmt(d.bytes).padStart(11)}  ${d.files} 文件  ${d.dir}`);
      for (const f of d.top3) console.log(`      · ${fmt(f.bytes).padStart(10)}  ${f.file}`);
    }
    console.log('-- Top15 文件 --');
    for (const f of t.top15_files) console.log(`  ${fmt(f.bytes).padStart(11)}  [${f.type}] ${f.file}`);
    console.log('-- 类型聚合 --');
    for (const e of t.by_type) console.log(`  ${fmt(e.bytes).padStart(11)}  ${String(e.pct).padStart(6)}%  ${String(e.files).padStart(5)} 文件  ${e.label}`);
    console.log('-- png 纹理候选 Top15 --');
    for (const c of t.texture_png_candidates) console.log(`  ${fmt(c.bytes).padStart(11)}  ${c.file}`);
  }
  console.log('\n==== dist vs real 重叠 ====', JSON.stringify(result.dist_vs_real_overlap));
  const m = result.manifest;
  if (!m.error) {
    console.log(`\n==== manifest (${m.items} 项 / ${fmt(m.total_bytes)}) ====`);
    console.log('-- by chapter --');
    for (const e of m.by_chapter) console.log(`  ch${e.key}: ${e.items} 项 ${fmt(e.bytes)}`);
    console.log('-- by priority --');
    for (const e of m.by_priority) console.log(`  ${e.key}: ${e.items} 项 ${fmt(e.bytes)}`);
    console.log('-- by kind --');
    for (const e of m.by_kind) console.log(`  ${e.key}: ${e.items} 项 ${fmt(e.bytes)}`);
    console.log('-- by loadedBy --');
    for (const e of m.by_loadedBy) console.log(`  ${e.key}: ${e.items} 项 ${fmt(e.bytes)}`);
  }
  console.log('\n==== UI CSS 扫描 ====', JSON.stringify(result.ui_css_scan.count));
}
