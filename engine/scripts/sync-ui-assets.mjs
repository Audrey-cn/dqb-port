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

  const compactUi = JSON.stringify(ui);
  await writeFile(join(outUi, 'ui.json'), compactUi + '\n', 'utf8');

  const compressed = gzipSync(compactUi + '\n', {level:9});
  await writeFile(join(outUi, 'ui.json.gz'), compressed);

  const written = [];
  for (const file of [...needed.keys()].sort()) {
    const src = join(uiLab, 'sprites', file);
    const srcStat = await stat(src).catch(() => null);
    if (srcStat === null) throw new Error(`ui-lab sprite missing: ${file}`);
    await copyFile(src, join(outUi, 'sprites', file));
    written.push({ file, bytes: srcStat.size, name: needed.get(file).name, usedBy: [...needed.get(file).usedBy].sort() });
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
