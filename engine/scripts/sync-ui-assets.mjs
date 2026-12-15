// Copies the uGUI HUD payload produced by the UI-LAB workstream into the engine:
//
//   ui-lab/assets/ui.json       -> engine/public/assets/real/ui/ui.json   (compacted)
//   ui-lab/assets/sprites/*.png -> engine/public/assets/real/ui/sprites/ (referenced subset)
//
// The compressed layout and individual sprites are in the production manifest.
// The JSON sidecar is for offline tests and the parity audit.
// Provenance rules (same as sync-real-assets.mjs):
//   * ui-lab/ and pipeline/out/ are read-only inputs; this script only writes
//     under engine/public/assets/real/ui/ and engine/public/assets/real/manifest.json.
//   * Every copied file is real extracted art (sprite sub-rects cropped from the
//     original UI textures) — nothing is generated here.
//
// Run: cd engine && node scripts/sync-ui-assets.mjs
// Also imported by sync-real-assets.mjs on every full sync.
//
// No dependencies beyond Node built-ins.

import { copyFile, mkdir, readFile, stat, writeFile } from 'node:fs/promises';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

import { gzipSync } from 'node:zlib';

const here = dirname(fileURLToPath(import.meta.url));
const engine = resolve(here, '..');
const repo = resolve(engine, '..');
const uiLab = join(repo, 'ui-lab', 'assets');
const outRoot = join(engine, 'public', 'assets', 'real');
const outUi = join(outRoot, 'ui');

if (!outUi.startsWith(engine)) throw new Error(`refusing to write outside engine/: ${outUi}`);

const CAP_BYTES = 8 * 1024 * 1024; // brief: target <= 8 MB
// W9 adds the two portable screens vendored into src/ui/uilab (inventory grid
// + map/time compass); their authored trees drive the sprite closure.
const SCREENS = ['hud', 'dialog', 'craft', 'inventory', 'map_time'];

// ---------------------------------------------------------------------------
// Load + validate the ui-lab payload
// ---------------------------------------------------------------------------

const manifestPath = join(outRoot, 'manifest.json');
export async function syncUiAssets(manifest) {
  const uiRaw = await readFile(join(uiLab, 'ui.json'), 'utf8');
  const ui = JSON.parse(uiRaw);
  if (ui.schema !== 'ui-lab/ui/1') throw new Error(`unexpected ui.json schema: ${ui.schema}`);

  /** sprite file -> { name, usedBy: Set<screen> } */
  const needed = new Map();
  const screenRefs = {};

  function walk(node, slug) {
    const sprite = node.sprite;
    if (sprite && typeof sprite.file === 'string') {
      let rec = needed.get(sprite.file);
      if (rec === undefined) {
        rec = { name: sprite.name ?? sprite.file, usedBy: new Set() };
        needed.set(sprite.file, rec);
      }
      rec.usedBy.add(slug);
      screenRefs[slug] = (screenRefs[slug] ?? 0) + 1;
    }
    for (const child of node.children ?? []) walk(child, slug);
  }

  for (const slug of SCREENS) {
    const screen = ui.screens?.[slug];
    if (!screen?.root) throw new Error(`ui.json missing screen ${slug}`);
    walk(screen.root, slug);
  }

  // Sprite-table entries carry the crop metadata (border/pivot/pngRect); keep them
  // in the compacted copy so the renderer can resolve 9-slice borders by name.
  const spritesTable = ui.sprites ?? {};
  for (const file of Object.keys(spritesTable)) {
    if (!needed.has(file)) needed.set(file, { name: spritesTable[file].name ?? file, usedBy: new Set() });
  }

  // Name collisions matter because the renderer looks sprites up by name.
  const byName = new Map();
  for (const [file, rec] of needed) {
    const list = byName.get(rec.name) ?? [];
    list.push(file);
    byName.set(rec.name, list);
  }
  const collisions = [...byName.entries()].filter(([, files]) => files.length > 1);

  // ---------------------------------------------------------------------------
  // Write engine/public/assets/real/ui/
  // ---------------------------------------------------------------------------

  await mkdir(join(outUi, 'sprites'), { recursive: true });

  // v2.2（Stage2-2，2026-12-14）：ui/sprites 大图 PNG→WebP 正式落盘（27 张清单
  // 之 21 张；standalone-png-report alpha_exact 全真）。凡 pipeline/out/web-opt/
  // real/ui/sprites/<stem>.webp 产物存在者，落盘改名为 <stem>.webp 并把 ui.json
  // 内所有 <stem>.png 字符串（sprites 表 key 与 screens 树 sprite.file 引用）改写。
  // 无产物的小图保持 png 原样。
  const webpDir = join(repo, 'pipeline', 'out', 'web-opt', 'real', 'ui', 'sprites');
  const rename = new Map(); // original file -> webp file
  for (const file of needed.keys()) {
    if (!file.endsWith('.png')) continue;
    const product = join(webpDir, file.slice(0, -4) + '.webp');
    const st = await stat(product).catch(() => null);
    if (st !== null) rename.set(file, file.slice(0, -4) + '.webp');
  }

  let compactUi = JSON.stringify(ui);
  for (const [from, to] of rename) compactUi = compactUi.replaceAll(from, to);
  await writeFile(join(outUi, 'ui.json'), compactUi + '\n', 'utf8');

  const compressed = gzipSync(compactUi + '\n', {level:9});
  await writeFile(join(outUi, 'ui.json.gz'), compressed);

  const written = [];
  for (const file of [...needed.keys()].sort()) {
    const outName = rename.get(file) ?? file;
    let bytes;
    if (rename.has(file)) {
      // web-opt 产物按改名落盘；断言 RIFF/WEBP，禁止 PNG 字节冒充。
      const product = await readFile(join(webpDir, outName));
      if (product.length < 12 || product.toString('ascii', 0, 4) !== 'RIFF' || product.toString('ascii', 8, 12) !== 'WEBP') {
        throw new Error(`web-opt product ${outName} is not RIFF/WEBP`);
      }
      await writeFile(join(outUi, 'sprites', outName), product);
      bytes = product.byteLength;
    } else {
      const src = join(uiLab, 'sprites', file);
      const srcStat = await stat(src).catch(() => null);
      if (srcStat === null) throw new Error(`ui-lab sprite missing: ${file}`);
      await copyFile(src, join(outUi, 'sprites', outName));
      bytes = srcStat.size;
    }
    written.push({ file: outName, bytes, name: needed.get(file).name, usedBy: [...needed.get(file).usedBy].sort() });
  }

  const uiManifest = {
    schema: 'engine/real-ui-manifest/1',
    generatedBy: 'engine/scripts/sync-ui-assets.mjs',
    source: 'ui-lab/assets/{ui.json,sprites/*} (built by ui-lab/scripts/ingest.py from pipeline/out/ui)',
    screens: SCREENS,
    spriteRefs: screenRefs,
    entries: written.map((item) => ({
      path: `sprites/${item.file}`,
      name: item.name,
      bytes: item.bytes,
      usedBy: item.usedBy,
    })),
  };
  await writeFile(join(outUi, 'manifest.json'), JSON.stringify(uiManifest, null, 2) + '\n', 'utf8');

  // ---------------------------------------------------------------------------
  // Merge entries into real/manifest.json (idempotent)
  // ---------------------------------------------------------------------------

  if (!Array.isArray(manifest)) throw new Error('real/manifest.json: expected an array');

  const spriteBytes = written.reduce((sum, item) => sum + item.bytes, 0);
  const uiJsonBytes = compressed.byteLength;
  const isSprite = entry => entry.path.startsWith('real/ui/sprites/');
  const oldIds = new Map(manifest.filter(isSprite).map(e=>[e.path,e.id]));
  const kept = manifest.filter(e => !isSprite(e) && !['ui_layout','ui_sprites','ui_manifest'].includes(e.id));
  for (const item of written) {
    const path = `real/ui/sprites/${item.file}`;
    kept.push({
      id: oldIds.get(path) ?? `ui:sprites:${item.file}`,
      kind: 'texture',
      path,
      bytes: item.bytes,
      source: 'ui-lab/assets/sprites (W9 inventory/map-time sprite closure)',
      meta: { format: 'png', uiSprite: true, usedBy: item.usedBy },
    });
  }
  kept.push({
    id: 'ui_layout',
    kind: 'table',
    path: 'real/ui/ui.json.gz',
    bytes: uiJsonBytes,
    source: `ui-lab/assets/ui.json (RectTransform trees: ${SCREENS.join('/')})`,
    meta: { format: 'json.gz', real: true, screens: SCREENS, spriteRefs: screenRefs },
  });
  const total = spriteBytes + uiJsonBytes;
  if (total > CAP_BYTES) throw new Error(`ui payload ${total} bytes exceeds the 8 MiB cap`);
  console.log(`UI: ${SCREENS.join('/')} · ${written.length} sprites · ${total} B`);
  if (collisions.length) console.warn('UI duplicate sprite names:', collisions.map(([name])=>name));
  return kept;
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const merged = await syncUiAssets(JSON.parse(await readFile(manifestPath,'utf8')));
  await writeFile(manifestPath,JSON.stringify(merged)+'\n');
}
