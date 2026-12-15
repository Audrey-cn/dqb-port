// v2.2 Stage 2-1 — 废旧 UI 9-slice 光栅审计（只读）：
// 复现 v2.1 评估的「9 断链 var + 63 未挂 var = 72 文件 / 460.7 KiB」分类，
// 并核实 dist 0 引用。输出结构化 JSON 清单（apply 删除由人工/后续步骤执行）。
// 用法: node engine/qa/v22-ui-cleanup-audit.mjs [--out artifacts/qa/v2.2-ui-cleanup/audit.json]
import { readFileSync, readdirSync, statSync, writeFileSync, mkdirSync, existsSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { createRequire } from 'node:module';

const ENGINE = '/Users/audrey/项目/dqb-port/engine';
const ROOT = '/Users/audrey/项目/dqb-port';
const CONSOLE_DIR = join(ENGINE, 'public', 'assets', 'real', 'ui', 'console');
const SPRITES_JSON = join(CONSOLE_DIR, 'console-sprites.json');
const SKIN_CSS = join(ENGINE, 'src', 'ui', 'console-skin.css');
const THEME_TS = join(ENGINE, 'src', 'ui', 'console-theme.ts');
const DIST = join(ENGINE, 'dist');

const outIdx = process.argv.indexOf('--out');
const outPath = outIdx > -1 ? process.argv[outIdx + 1] : join(ROOT, 'artifacts/qa/v2.2-ui-cleanup/audit.json');

const doc = JSON.parse(readFileSync(SPRITES_JSON, 'utf8'));
const css = readFileSync(SKIN_CSS, 'utf8');
const ts = readFileSync(THEME_TS, 'utf8');

// --- referenced sets ---
// 1. TS API var → file map
const tsFiles = new Set([...ts.matchAll(/'([A-Za-z0-9._-]+\.webp)'/g)].map((m) => m[1]));
// 2. CSS --dq-img-* url() targets
const cssFiles = new Set([...css.matchAll(/url\("\/assets\/real\/ui\/console\/([A-Za-z0-9._-]+\.webp)"\)/g)].map((m) => m[1]));
// 3. usedByScreens from the manifest
const screenUsed = new Set(doc.sprites.filter((s) => (s.usedByScreens ?? []).length > 0).map((s) => s.file));

// 4. any other source reference (ts/js/css/html/mjs under engine/, excluding the
//    manifest json itself and this audit script) — belt & braces
const otherRefs = new Set();
const exts = new Set(['.ts', '.js', '.mjs', '.css', '.html']);
const walk = (dir) => {
  for (const name of readdirSync(dir)) {
    const p = join(dir, name);
    const st = statSync(p);
    if (st.isDirectory()) {
      if (['node_modules', 'dist', 'public', 'qa'].includes(name)) continue;
      walk(p);
    } else if (exts.has(name.slice(name.lastIndexOf('.')))) {
      const text = readFileSync(p, 'utf8');
      for (const s of doc.sprites) {
        if (text.includes(s.file) && p !== THEME_TS && p !== SKIN_CSS) otherRefs.add(s.file);
      }
    }
  }
};
walk(join(ENGINE, 'src'));

const cssVarFiles = cssFiles;
const brokenVar = []; // 断链 var：CSS/TS 仍挂 var，但 v2.1 后已无任何屏幕引用（usedByScreens 空）
const unhooked = []; // 未挂 var：不在任何 --dq-img var 上
const live = [];
for (const s of doc.sprites) {
  const onVar = tsFiles.has(s.file) || cssVarFiles.has(s.file);
  const used = screenUsed.has(s.file) || otherRefs.has(s.file);
  if (!onVar && !used) unhooked.push(s);
  else if (onVar && !used) brokenVar.push(s);
  else live.push(s);
}

// --- dist reference check (0 引用验证) ---
let distRefs = 0;
const distChecked = [];
if (existsSync(DIST)) {
  const distWalk = (dir) => {
    for (const name of readdirSync(dir)) {
      const p = join(dir, name);
      const st = statSync(p);
      if (st.isDirectory()) { distWalk(p); continue; }
      if (!/\.(js|css|html|json)$/.test(name)) continue;
      const text = readFileSync(p, 'utf8');
      for (const s of [...brokenVar, ...unhooked]) {
        if (text.includes(s.file)) { distRefs++; distChecked.push({ file: s.file, in: p.replace(ROOT + '/', '') }); }
      }
    }
  };
  distWalk(DIST);
}

const sum = (arr) => arr.reduce((n, s) => n + s.bytes, 0);
const report = {
  at: new Date().toISOString(),
  total: doc.sprites.length,
  live: { count: live.length, bytes: sum(live) },
  brokenVar: { count: brokenVar.length, bytes: sum(brokenVar), files: brokenVar.map((s) => ({ file: s.file, bytes: s.bytes })) },
  unhooked: { count: unhooked.length, bytes: sum(unhooked), files: unhooked.map((s) => ({ file: s.file, bytes: s.bytes })) },
  removalTotal: { count: brokenVar.length + unhooked.length, bytes: sum(brokenVar) + sum(unhooked) },
  distRefs,
  distChecked,
  tsVarCount: tsFiles.size,
  cssVarCount: cssVarFiles.size,
  screenUsedCount: screenUsed.size,
  otherRefs: [...otherRefs],
};
mkdirSync(dirname(outPath), { recursive: true });
writeFileSync(outPath, JSON.stringify(report, null, 2));
console.log(JSON.stringify({
  total: report.total,
  live: report.live,
  brokenVar: { count: report.brokenVar.count, bytes: report.brokenVar.bytes },
  unhooked: { count: report.unhooked.count, bytes: report.unhooked.bytes },
  removalTotal: report.removalTotal,
  distRefs,
  out: outPath,
}, null, 2));
