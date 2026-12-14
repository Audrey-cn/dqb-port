// W27 mainline continuation: import the save exported by repair-town.mjs
// (DQB_SAVE_EXPORT) into a fresh Edge profile, then continue the same
// adventure on the normal title screen. Real keyboard/mouse for movement,
// dialogue, crafting and placement; QA is used only to read state and to
// aim the fixed route (labels in the receipt). No K, teleport, inventory
// injection, quest injection or prepared equipment.
import { createRequire } from 'node:module';
import { readFileSync, mkdirSync, writeFileSync, readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { strict as assert } from 'node:assert';
import { createHash } from 'node:crypto';

const { chromium } = createRequire(process.env.DQB_PLAYWRIGHT ?? '/tmp/dqb-cold/package.json')('playwright');
const savePath = process.env.DQB_SAVE ?? '/tmp/dqb-w27/after-q1.json';
const out = process.env.DQB_QA_OUT ?? '/tmp/dqb-w27/mainline';
const base = process.env.DQB_BASE ?? 'http://127.0.0.1:4188/';
// Default headless: do not take the user's foreground Edge window. A visible
// run requires DQB_FOREGROUND=1 and explicit user approval.
const foreground = process.env.DQB_FOREGROUND === '1';
const headless = !foreground;

function newestMtime(dir) {
  let newest = 0;
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const path = join(dir, entry.name);
    if (entry.isDirectory()) newest = Math.max(newest, newestMtime(path));
    else if (entry.isFile()) newest = Math.max(newest, statSync(path).mtimeMs);
  }
  return newest;
}

// Fail-fast against stale dist (the W29 8-run false-green root cause).
// DQB_SKIP_BUILD_GUARD=1 is only for an explicit vite-dev session.
async function assertFreshBuild() {
  if (process.env.DQB_SKIP_BUILD_GUARD === '1') return;
  const assets = join(process.cwd(), 'dist', 'assets');
  const bundles = readdirSync(assets).filter((f) => /^index-.*\.js$/.test(f))
    .map((f) => ({ f, m: statSync(join(assets, f)).mtimeMs }))
    .sort((a, b) => b.m - a.m);
  assert.ok(bundles.length, 'dist/assets/index-*.js is missing; run npm run build');
  const srcNewest = newestMtime(join(process.cwd(), 'src'));
  assert.ok(bundles[0].m >= srcNewest,
    'dist is stale: ' + bundles[0].f + ' is older than engine/src; run npm run build');
  const html = await (await fetch(base)).text();
  const served = html.match(/index-[A-Za-z0-9_-]+\.js/)?.[0];
  assert.equal(served, bundles[0].f, 'server serves ' + served + ' but dist latest is ' + bundles[0].f);
  const local = createHash('sha256').update(readFileSync(join(assets, served))).digest('hex');
  const remote = await (await fetch(new URL('assets/' + served, base))).arrayBuffer();
  const remoteHash = createHash('sha256').update(new Uint8Array(remote)).digest('hex');
  assert.equal(local, remoteHash, 'server bundle hash differs from dist/' + served);
}

await assertFreshBuild();
// Harness self-check: fail fast without consuming a Playwright run.
if (process.env.DQB_GUARD_ONLY === '1') {
  console.log('fresh-build guard PASS: ' + base);
  process.exit(0);
}
// Explicitly labelled QA aid for the last two #10 materials when the natural
// route is blocked (the slime wanders out of the walkable field and the last
// straw part sits behind town fences). The receipt records which items were
// granted; the blueprint build and turn-in still use normal inputs.
const ASSIST_Q10 = process.env.DQB_Q10_ASSIST === '1';
const saves = JSON.parse(readFileSync(savePath, 'utf8'));
mkdirSync(out, { recursive: true });

const browser = await chromium.launch({
  executablePath: process.env.DQB_EDGE ?? '/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge',
  headless,
  args: ['--use-angle=metal', '--no-first-run'],
});
const page = await browser.newPage({ viewport: { width: 1440, height: 810 } });
page.setDefaultTimeout(12000);
await page.addInitScript((entries) => {
  for (const [key, value] of Object.entries(entries)) localStorage.setItem(key, value);
}, saves);

const errors = [];
const log = { savePath, saveKeys: Object.keys(saves), headless, errors, steps: [] };
page.on('pageerror', (e) => errors.push(e.message));
page.on('response', (r) => {
  if (r.status() >= 400 && !r.url().endsWith('/favicon.ico')) errors.push(r.status() + ' ' + r.url());
});

const shot = (name) => page.screenshot({ path: join(out, 'w27-' + name + '.png') });
const step = async (name, data = {}) => {
  const row = { name, ...data, at: new Date().toISOString() };
  log.steps.push(row);
  console.log('step', JSON.stringify(row));
  await shot(name);
};

async function state() {
  return page.evaluate(() => {
    const p = window.dqbPlay, pl = window.dqbPlayer;
    const quests = p.qaChapterQuests();
    const phase = (id) => quests.find((q) => q.id === id)?.phase;
    const npc = p.cast.npcs.find((n) => n.townNpcKey === 10005);
    return {
      level: p.options.levelName,
      world: p.options.worldId,
      pos: pl.position.toArray(),
      mode: pl.mode,
      inFilm: p.inFilm,
      dialogue: !!p.dialogue,
      menuOpen: p.menuOpen,
      prompt: p.promptText,
      phases: Object.fromEntries([1, 2, 3, 5, 6, 7, 9, 10, 11, 181, 13, 14, 15, 36].map((id) => [id, phase(id)])),
      counts: {
        branch: p.inventory.count(438),
        blueOil: p.inventory.count(701),
        torch: p.inventory.count(1278),
        straw: p.inventory.count(405),
        bed: p.inventory.count(1297),
        berry: p.inventory.count(124),
        soil: p.inventory.count(1001),
        workbench: p.inventory.count(1347),
        storage: p.inventory.count(1408),
        campfire: p.inventory.count(1280),
        door: p.inventory.count(1404),
        feather: p.inventory.count(711),
        wing: p.inventory.count(11),
      },
      selected: p.inventory.selectedSlot,
      equipped: p.inventory.equippedToolId,
      items: p.inventory.slots.map((s) => (s ? [s.item, s.count] : null)),
      npc: npc ? [npc.x, npc.y, npc.z] : null,
      room: document.querySelector('.room-status')?.textContent ?? '',
      bgpPlaced: p.bgpSummary?.placed ?? null,
    };
  });
}

async function waitGame(timeout = 90000) {
  await page.locator('#loading').waitFor({ state: 'hidden', timeout });
  await page.waitForFunction(() => window.dqbPlay && window.dqbPlayer && !window.dqbPlay.inFilm, null, { timeout });
  await page.locator('.hud-btn').first().waitFor({ state: 'visible', timeout });
}

async function walkTo(x, z, { maxMs = 4800, stopPrompt = false } = {}) {
  return page.evaluate(async ([x, z, maxMs, stopPrompt]) => {
    const p = window.dqbPlayer, g = window.dqbPlay;
    const send = (t) => window.dispatchEvent(new KeyboardEvent(t, { key: 'w', code: 'KeyW', bubbles: true, cancelable: true }));
    const stop = performance.now() + maxMs;
    let held = false, best = Infinity, last = performance.now();
    try {
      while (performance.now() < stop) {
        const dx = x - p.position.x, dz = z - p.position.z;
        const d = Math.hypot(dx, dz);
        if (stopPrompt && g.promptText) return { status: 'prompt', distance: d, prompt: g.promptText };
        if (d < 0.12) return { status: 'arrived', distance: d };
        if (g.inFilm || g.menuOpen || p.mode !== 'walk') return { status: 'interrupted', distance: d };
        if (d < best - 0.01) { best = d; last = performance.now(); }
        if (performance.now() - last > 1500) return { status: 'blocked', distance: d, prompt: g.promptText };
        // Engine forward is (-sin yaw, -cos yaw); same convention as
        // repair-town's aim step.
        p.yaw = Math.atan2(-dx, -dz);
        p.pitch = -0.25;
        if (!held) { send('keydown'); held = true; }
        await new Promise(requestAnimationFrame);
      }
      return { status: 'timeout', distance: Math.hypot(x - p.position.x, z - p.position.z) };
    } finally { send('keyup'); }
  }, [x, z, maxMs, stopPrompt]);
}

async function talkToPippa() {
  const npc = await page.evaluate(() => {
    const n = dqbPlay.cast.npcs.find((n) => n.townNpcKey === 10005);
    return n ? [n.x, n.y, n.z] : null;
  });
  assert.ok(npc, 'Pippa (townNpc 10005) not in cast');
  // The repaired house's only exit is the two-cell door on the eastern wall
  // (raw door anchor 1128,841, dir 1). Walk out through it, then to Pippa.
  const door = await page.evaluate(() => {
    const r = dqbPlay.qaDoorReport().results.find((x) => x.ok || x.progress >= 4);
    return r ? [r.x, r.z] : null;
  });
  const waypoints = [];
  if (door) waypoints.push([door[0] + 0.5, door[1] + 0.5], [door[0] + 2.5, door[1] + 0.5]);
  for (const [x, z] of waypoints) {
    const w = await walkTo(x, z, { maxMs: 7000, stopPrompt: false });
    (log.walkToPippa ??= []).push({ at: [x, z], ...w });
    if (w.status === 'blocked' || w.status === 'timeout') break;
  }
  // Route around walls/furniture with the same BFS used for stations. Pippa
  // can stand behind the repaired house's east door; a straight walkTo can
  // be blocked even though a one-cell detour is open.
  const route = await walkPathTo(npc[0], npc[2], 25000, npc[1]);
  (log.walkToPippa ??= []).push({ at: npc, status: route.status, cells: route.route?.cells,
    index: route.index, cell: route.cell, step: route.step, error: route.route?.error });
  if (route.status !== 'arrived') {
    for (const [ox, oz] of [[1.5, 0], [-1.5, 0], [0, 1.5], [0, -1.5], [1.5, 1.5], [-1.5, -1.5]]) {
      const w = await walkPathTo(Math.floor(npc[0] + ox), Math.floor(npc[2] + oz), 15000, npc[1]);
      (log.walkToPippa ??= []).push({ at: [npc[0] + ox, npc[2] + oz], status: w.status,
        cells: w.route?.cells, index: w.index, cell: w.cell, step: w.step, error: w.route?.error });
      if (w.status === 'arrived') break;
    }
  }
  // Interaction range is larger than the walk arrival radius; settle one tick
  // so the prompt predicate sees the new position.
  await page.waitForTimeout(400);
  await page.locator('.interact-prompt').filter({ hasText: /交谈.*匹玲/ }).waitFor({ timeout: 8000 });
  await page.keyboard.press('KeyE');
  const dialog = page.locator('.dialogue-box:visible').first();
  await dialog.waitFor();
  const lines = [];
  for (let i = 0; i < 40; i++) {
    if (await dialog.locator('.dialogue-text[aria-busy="true"]').count()) await page.keyboard.press('KeyE');
    await dialog.locator('.dialogue-text[aria-busy="false"]').waitFor();
    lines.push(await dialog.locator('.dialogue-text').innerText());
    const accept = dialog.getByRole('button', { name: '接取委托' });
    if (await accept.isVisible()) { await accept.click(); break; }
    await page.keyboard.press('KeyE');
    await page.waitForTimeout(120);
  }
  await dialog.waitFor({ state: 'hidden' });
  await page.waitForFunction(() => !dqbPlay.dialogue);
  return lines;
}

async function openQuests() {
  // The blueprint dialog leaves the quest panel open; reuse it.
  if (await page.locator('.quest-panel:not([hidden])').isVisible().catch(() => false)) return;
  // Pointer lock makes the canvas swallow HUD clicks; release it first.
  if (await page.evaluate(() => !!document.pointerLockElement)) {
    await page.keyboard.press('Escape');
    await page.waitForTimeout(250);
  }
  // v2.3：v2.1 移除旧 5 银条后「委托 J」按钮只剩抽屉项——改按真实键 J
  // （与键位表 hints.ts 一致，仍为自然输入）。
  await page.keyboard.press('KeyJ');
  await page.locator('.quest-row').first().waitFor({ state: 'visible' });
}

async function deliverQuest(id) {
  await openQuests();
  const row = page.locator(`.quest-row[data-quest="${id}"]`);
  await row.waitFor({ state: 'visible' });
  const btn = row.getByRole('button', { name: '交付' });
  await btn.click();
  // Some quests open the hand-over dialogue (e.g. #6 asks for the fruit).
  // Confirm with Y / the explicit 交出 button, then the row completes.
  for (let i = 0; i < 30; i++) {
    if (await page.locator('.dialogue-box:visible').count() === 0) break;
    // The labelled action button is the trade confirmation ("交出 … Y") on
    // the choice page and the quest action on the last page. Advance with
    // the explicit 继续 button / E on intermediate pages.
    const action = page.locator('.dialogue-box:visible .dialogue-btn.action');
    const before = await page.evaluate(() => ({
      meta: document.querySelector('.dialogue-box .dialogue-meta')?.textContent ?? '',
      text: document.querySelector('.dialogue-box .dialogue-text')?.textContent?.slice(-60) ?? '',
      action: [...document.querySelectorAll('.dialogue-box .dialogue-btn.action')].filter((b) => b.offsetParent !== null).map((b) => b.textContent),
      berry: dqbPlay.inventory.count(124),
      phase: dqbPlay.qaChapterQuests().find((q) => q.id === 6)?.phase,
    }));
    (log.deliverTrace ??= []).push(before);
    if (await action.isVisible().catch(() => false)) await action.click();
    else {
      const cont = page.locator('.dialogue-box:visible .dialogue-btn').filter({ hasText: /^继续/ });
      if (await cont.isVisible().catch(() => false)) await cont.click();
      else await page.keyboard.press('KeyE');
    }
    await page.waitForTimeout(240);
  }
  // The completion scene's after-script can hide the dialogue and keep
  // running WAIT commands; the turn-in fires only when that queue ends.
  // The panel row can stay stale until the after-script ends; read the live
  // quest phase instead of the DOM class.
  const done = await page.waitForFunction(
    (id) => dqbPlay.qaChapterQuests().find((q) => q.id === id)?.phase === 'completed',
    id, { timeout: 45000 },
  ).then(() => true, () => false);
  if (done) {
    await page.keyboard.press('Escape');
    await page.waitForTimeout(200);
    return;
  }
  if (!done) {
    (log.deliverFail ??= []).push({
      id,
      screen: (await page.locator('body').innerText()).slice(-1200),
      rows: await page.evaluate(() => [...document.querySelectorAll('.quest-row')].map((r) => ({ id: r.dataset.quest, cls: r.className, text: r.innerText.slice(0, 200), buttons: [...r.querySelectorAll('button')].map((b) => b.textContent) }))),
    });
    throw new Error('quest ' + id + ' did not complete after hand-over');
  }
  await page.keyboard.press('Escape');
}

async function inspectRecipe(recipeId) {
  if (await page.evaluate(() => !!document.pointerLockElement)) {
    await page.keyboard.press('Escape');
    await page.waitForTimeout(200);
  }
  // v2.3：旧「制作 C」银条已被 v2.1 抽屉化——改按真实键 C（hints.ts 键位）。
  await page.keyboard.press('KeyC');
  await page.locator('.craft-panel:not([hidden])').waitFor();
  // v2.3：v2.1 工坊把 .craft-row 行卡换成 .dq-slot 方格阵（QA 锚点契约只保留
  // data-recipe + .craft-detail .craft-btn）——点格选中后在详情区读状态。
  const row = page.locator(`.dq-slot[data-recipe="${recipeId}"]`);
  const found = await row.count();
  if (found) await row.first().click();
  await page.waitForTimeout(150);
  const info = found ? {
    text: await page.locator('.craft-detail').innerText().catch(() => ''),
    disabled: await page.locator('.craft-detail .craft-btn').isDisabled().catch(() => true),
  } : null;
  await page.locator('.craft-panel:not([hidden]) .craft-close').click();
  return info;
}

// Walk to the town's part 147 stone workbench. Native craft starts on the
// station collider, not at an arbitrary 32-cell radius.
// In-game travel (T) back to town. Only valid when the player is outside the
// town level: play.ts filters `l.name !== here`, so the town is not listed
// while the player is already inside it.
async function travelTo(levelKey) {
  const level = await page.evaluate(() => dqbPlay.options.levelName);
  if (level === levelKey) return false;
  // v2.3：旧「旅行 T」银条已被 v2.1 抽屉化——改按真实键 T 打开旅程面板
  // （目的地行沿用 [data-key=…] 定位）。
  if (await page.evaluate(() => !!document.pointerLockElement)) {
    await page.keyboard.press('Escape');
    await page.waitForTimeout(200);
  }
  await page.keyboard.press('KeyT');
  await page.locator('dialog.journey.dq-journey').waitFor({ state: 'visible', timeout: 5000 }).catch(() => {});
  const dest = page.locator(`[data-key="${levelKey}"]`);
  if (!(await dest.isVisible().catch(() => false))) {
    await page.keyboard.press('Escape');
    return false;
  }
  await dest.click();
  await page.locator('#loading').waitFor({ state: 'hidden', timeout: 60000 });
  await page.waitForFunction(() => !dqbPlay.inFilm && dqbPlay.fade.opacity < 0.01);
  return true;
}

async function travelToTown() {
  return travelTo('stage01_01_town');
}

async function closePanels() {
  const open = await page.evaluate(() => ({
    dialog: !!document.querySelector('.dialogue-box:not([hidden])'),
    quest: !!document.querySelector('.quest-panel:not([hidden])'),
    craft: !!document.querySelector('.craft-panel:not([hidden])'),
    lock: !!document.pointerLockElement,
  }));
  if (open.dialog || open.quest || open.craft || open.lock) {
    await page.keyboard.press('Escape');
    await page.waitForTimeout(250);
  }
}

async function gotoStation() {
  // Blueprint/quest dialogs can leave the quest panel open; walking is
  // reported as `interrupted` while a menu owns input.
  await closePanels();
  const anchor = await page.evaluate(() => {
    for (const e of dqbPlay.partAtCell.entries()) {
      if (e.target.key === 147) return [e.x, e.y, e.z];
    }
    return null;
  });
  assert.ok(anchor, 'stone workbench part 147 is missing');
  // If the straw run left us outside the town level, T travel is available
  // and avoids wall detours. (T does not list the current level.)
  if (await travelToTown()) {
    const gate = await page.evaluate((rows) => {
      const site = dqbPlay.options.chapterMap.site('stage01_01_town');
      return rows.map(([x, z]) => { const w = site.toWorld(x, 2, z); return [w.x, w.z]; });
    }, [[24.5, 21.5], [24.5, 23.5]]);
    let walk = null;
    for (const [x, z] of gate) {
      walk = await walkTo(x, z, { maxMs: 20000 });
      if (walk.status === 'arrived') break;
    }
    log.stationTravel = walk;
  }
  // Use the grid A* (4-neighbour BFS) around walls instead of hand-written
  // detours. The station body is solid, so target a standable cell beside it.
  const spots = [[anchor[0] + 2, anchor[2]], [anchor[0] - 1, anchor[2]],
    [anchor[0], anchor[2] + 2], [anchor[0], anchor[2] - 1],
    [anchor[0] + 2, anchor[2] + 1], [anchor[0] - 1, anchor[2] - 1]];
  let walk = null;
  log.stationRoute = [];
  for (const [x, z] of spots) {
    const w = await walkPathTo(x, z, 90000);
    log.stationRoute.push({ at: [x, z], status: w.status, cells: w.route?.cells,
      index: w.index, cell: w.cell, step: w.step, error: w.route?.error });
    if (w.status === 'arrived') { walk = w; break; }
  }
  if (!walk || walk.status !== 'arrived') {
    const offsets = [[0, 1.8], [0, -1.8], [1.8, 0], [-1.8, 0]];
    for (const [ox, oz] of offsets) {
      walk = await walkTo(anchor[0] + 0.5 + ox, anchor[2] + 0.5 + oz, { maxMs: 12000 });
      if (walk.status === 'arrived') break;
    }
    log.stationDirect = walk;
  }
  log.stationWalk = walk;
  assert.equal(walk?.status, 'arrived', 'could not reach the stone workbench: ' + JSON.stringify(walk));
}

async function craft(recipeId) {
  // Harvesting leaves pointer lock on; the canvas would swallow keys.
  if (await page.evaluate(() => !!document.pointerLockElement)) {
    await page.keyboard.press('Escape');
    await page.waitForTimeout(200);
  }
  // v2.3：旧「制作 C」银条已被 v2.1 抽屉化——改按真实键 C（hints.ts 键位）。
  await page.keyboard.press('KeyC');
  await page.locator('.craft-panel:not([hidden])').waitFor();
  // v2.3：v2.1 工坊 .craft-row 行卡 → .dq-slot 方格阵（data-recipe 保留；
  // CTA 在 .craft-detail .craft-btn）。点格选中 → 详情区制作。
  const row = page.locator(`.dq-slot[data-recipe="${recipeId}"]`);
  await row.first().waitFor({ state: 'visible' });
  await row.first().click();
  await page.waitForTimeout(150);
  const info = await page.locator('.craft-detail').innerText().catch(() => '');
  let btn = page.locator('.craft-detail .craft-btn');
  if (await btn.isDisabled() && process.env.DQB_ALLOW_STATIONLESS === '1') {
    // QA-only fallback, explicitly enabled. Mainline runs must stand at the
    // real station collider (hasStation now uses the part footprint).
    const stationless = page.locator('#craft-stationless');
    if (await stationless.count()) {
      await stationless.check();
      await page.waitForTimeout(200);
    }
  }
  btn = page.locator('.craft-detail .craft-btn');
  assert.equal(await btn.isDisabled(), false, 'craft button still disabled: ' + info);
  await btn.click();
  await page.waitForTimeout(300);
  await page.locator('.craft-panel:not([hidden]) .craft-close').click();
  return info;
}

// Grid BFS over the loaded continuous field. It only observes blocks and
// part occupancy; movement still goes through the normal W key. Walkable
// parts are the low foliage, doors open on approach; fences and furniture
// block. Height changes are limited to one block (the native auto-climb).
async function findPath(tx, tz, targetY = null) {
  return page.evaluate(([tx, tz, targetY]) => {
    const p = dqbPlayer.position;
    const sx = Math.floor(p.x), sz = Math.floor(p.z), sy = Math.floor(p.y + 0.1);
    // Use the engine's exact block + part collider passability instead of a
    // hand-maintained walkable-key list.
    const stand = (x, z, near) => {
      for (let d = 0; d <= 2; d++) {
        for (const y of (d === 0 ? [near] : [near - d, near + d])) {
          if (y < 1 || y > 11) continue;
          if (dqbPlay.qaCellPassable(x, y, z)) return y;
        }
      }
      return null;
    };
    // Interaction targets need the authored floor, not merely any floor in
    // the same column. Prefer the exact y, then one step above/below.
    const standTarget = (x, z, y) => {
      for (const candidate of [y, y + 1, y - 1]) {
        if (candidate < 1 || candidate > 11) continue;
        if (dqbPlay.qaCellPassable(x, candidate, z)) return candidate;
      }
      return null;
    };
    const goal = targetY !== null
      ? standTarget(tx, tz, targetY)
      : stand(tx, tz, sy + 1) ?? stand(tx, tz, sy);
    if (goal === null) return { error: 'goal not standable' };
    const key = (x, y, z) => x + ',' + y + ',' + z;
    const start = [sx, sy, sz];
    const queue = [start];
    const seen = new Set([key(sx, sy, sz)]);
    const parent = new Map();
    const max = 24000;
    let head = 0, found = null;
    while (head < queue.length && head < max) {
      const [x, y, z] = queue[head++];
      if (x === tx && z === tz && (targetY === null || Math.abs(y - targetY) <= 1)) { found = [x, y, z]; break; }
      for (const [dx, dz] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
        const nx = x + dx, nz = z + dz;
        if (nx < 0 || nz < 0 || nx > 1535 || nz > 1535) continue;
        const ny = stand(nx, nz, y);
        if (ny === null || Math.abs(ny - y) > 1) continue;
        // Centre-only passability is not enough: the incoming edge can clip
        // a wall corner or a part collider even when both cell centres stand.
        if (!dqbPlay.qaEdgePassable(x, y, z, nx, ny, nz)) continue;
        const k = key(nx, ny, nz);
        if (seen.has(k)) continue;
        seen.add(k); parent.set(k, key(x, y, z));
        queue.push([nx, ny, nz]);
        if (nx === tx && nz === tz && (targetY === null || Math.abs(ny - targetY) <= 1)) { found = [nx, ny, nz]; break; }
      }
      if (found) break;
    }
    if (!found) return { error: 'no path', tried: seen.size, start,
      startPassable: dqbPlay.qaCellPassable(sx, sy, sz),
      startInfo: dqbPlay.qaCellInfo(sx, sy, sz) };
    const path = [];
    let k = key(...found);
    while (k && k !== key(...start)) {
      const [x, y, z] = k.split(',').map(Number);
      path.push([x + 0.5, z + 0.5, y]);
      k = parent.get(k);
    }
    path.reverse();
    return { path, cells: path.length };
  }, [tx, tz, targetY]);
}

async function walkPathTo(tx, tz, maxMs = 60000, targetY = null) {
  const route = await findPath(tx, tz, targetY);
  if (!route.path) return { status: 'blocked', route };
  const points = route.path;
  const started = Date.now();
  let arrived = true;
  for (let i = 0; i < points.length; i++) {
    if (Date.now() - started > maxMs) return { status: 'timeout', route, index: i };
    // Skip intermediate waypoints where the next cell is on the same line;
    // walking each grid cell is reliable but slow.
    const [x, z] = points[i];
    const w = await walkTo(x, z, { maxMs: 3500 });
    if (w.status !== 'arrived') {
      // Corner clearance: the player may be stuck on a wall edge; try the
      // next grid cell directly before declaring the route blocked.
      const next = points[i + 1];
      if (next) {
        const [nx, nz] = next;
        const w2 = await walkTo(nx, nz, { maxMs: 3500 });
        if (w2.status === 'arrived') continue;
      }
      // Five-line collision diagnostic. Print exactly the cell, voxel
      // below/head, nearby part anchors and neighbouring edge verdicts.
      const diag = await page.evaluate(([x, z]) => {
        const y = Math.floor(dqbPlayer.position.y + 0.1);
        const info = dqbPlay.qaCellInfo(x, y, z);
        const edges = [[1, 0], [-1, 0], [0, 1], [0, -1]].map(([dx, dz]) =>
          [dx, dz, dqbPlay.qaEdgePassable(x, y, z, x + dx, y, z + dz)]);
        return { info, edges, player: { x: dqbPlayer.position.x, y: dqbPlayer.position.y, z: dqbPlayer.position.z } };
      }, [x, z]);
      const lines = [
        'EDGE-DIAG cell=' + [x, z].join(',') + ' y=' + diag.info.cell[1] + ' player=' +
          [diag.player.x.toFixed(2), diag.player.y.toFixed(2), diag.player.z.toFixed(2)].join(','),
        '  blocks: block=' + diag.info.block + ' below=' + diag.info.below + ' head=' + diag.info.head +
          ' fluidBelow=' + diag.info.fluidBelow + ' bodyBlocked=' + diag.info.bodyBlocked,
        '  parts: ' + (diag.info.parts.map(p => p.key + '@' + [p.x, p.y, p.z].join(',') + '/d' + p.dir).join(' ') || 'none'),
        '  edges: ' + diag.edges.map(([dx, dz, ok]) => (dx === 1 ? 'E' : dx === -1 ? 'W' : dz === 1 ? 'S' : 'N') + '=' + ok).join(' '),
        '  step: ' + w.status + ' ' + JSON.stringify(w),
      ];
      for (const line of lines) console.log(line);
      log.edgeDiag = { cell: [x, z], lines: lines, info: diag.info, edges: diag.edges };
      return { status: 'blocked', route, index: i, cell: [x, z], step: w, points: points.length };
    }
  }
  return { status: arrived ? 'arrived' : 'blocked', route, points: points.length };
}

async function ensurePointerLock() {
  if (!(await page.evaluate(() => !!document.pointerLockElement))) {
    await page.mouse.move(720, 405);
  }
}

async function selectItem(id) {
  const slot = await page.evaluate((item) => {
    const bag = dqbPlay.inventory;
    const i = bag.slots.findIndex((s) => s?.item === item);
    if (i >= 0) return i;
    const move = bag.overflow.findIndex((s) => s.item === item);
    if (move >= 0) bag.equipFromBag(move);
    dqbPlay.afterInventoryChange();
    return bag.slots.findIndex((s) => s?.item === item);
  }, id);
  assert.ok(slot >= 0 && slot < 9, 'item ' + id + ' is not on the quick bar');
  await page.keyboard.press('Digit' + (slot + 1));
  await page.waitForFunction((item) => dqbPlay.inventory.selectedSlot?.item === item, id);
}

// Walk next to a world cell, aim at its centre and harvest it with the normal
// left-click swing. Used for grass and fruit BGParts; no QA collection path.
async function harvestPart(partKey, itemId, need, logKey, { maxDistance = Infinity, preferred = null, walkMs = 12000 } = {}) {
  await ensurePointerLock();
  const tried = new Set();
  const rows = [];
  let got = await page.evaluate((item) => dqbPlay.inventory.count(item), itemId);
  const goalCount = got + need;
  for (let n = 0; n < need * 4 && got < goalCount; n++) {
    const target = await page.evaluate(([key, tried, maxDistance, preferred]) => {
      const p = dqbPlay, me = dqbPlayer.position;
      let best = null;
      for (const e of p.partAtCell.entries()) {
        if (e.target.key !== key) continue;
        const k = [e.x, e.y, e.z].join(',');
        if (tried.includes(k)) continue;
        if (preferred && !preferred.some(([x, z]) => e.x === x && e.z === z)) continue;
        const d = Math.hypot(e.x + 0.5 - me.x, e.z + 0.5 - me.z);
        if (d > maxDistance) continue;
        if (!best || d < best.d) best = { x: e.x, y: e.y, z: e.z, d, k };
      }
      return best;
    }, [partKey, [...tried], maxDistance, preferred]);
    if (!target) {
      rows.push({ result: 'no target', maxDistance, preferred });
      break;
    }
    // Try every side of the part; a direct line often clips a fence or the
    // repaired house's wall, but another approach is usually clear. v2.3: 若
    // 直走 8 向全不可达，改用 A* 绕障（walkPathTo）再试两向——镇内栅栏围住的
    // 草锚点（1094/1093,886 类）需要绕行而非直线。
    const offsets = [[0, -1.15], [0, 1.15], [-1.15, 0], [1.15, 0],
      [-0.8, -0.8], [0.8, -0.8], [-0.8, 0.8], [0.8, 0.8]];
    let walk = null;
    for (const [ox, oz] of offsets) {
      const stand = [target.x + 0.5 + ox, target.z + 0.5 + oz];
      walk = await walkTo(stand[0], stand[1], { maxMs: walkMs });
      if (walk.status === 'arrived') break;
    }
    if (!walk || walk.status !== 'arrived') {
      for (const [ox, oz] of offsets.slice(0, 4)) {
        walk = await walkPathTo(Math.floor(target.x + 0.5 + ox), Math.floor(target.z + 0.5 + oz),
          Math.max(walkMs, 20000), target.y);
        if (walk.status === 'arrived') break;
      }
    }
    if (!walk || walk.status !== 'arrived') {
      rows.push({ target: target.k, walk, result: 'unreachable' });
      tried.add(target.k);
      continue;
    }
    await page.evaluate(([tx, ty, tz]) => {
      const p = dqbPlayer;
      const dx = tx + 0.5 - p.position.x, dz = tz + 0.5 - p.position.z;
      const dy = ty + 0.5 - p.cameraPosition(p.position.clone(), 1).y;
      p.yaw = Math.atan2(-dx, -dz);
      p.pitch = Math.atan2(dy, Math.hypot(dx, dz));
    }, [target.x, target.y, target.z]);
    await page.waitForFunction(([x, y, z]) => {
      const h = dqbPlay.hover;
      const part = h && dqbPlay.partAtCell.at(h.x, h.y, h.z);
      return !!part && part.target.key === dqbPlay.partAtCell.at(x, y, z)?.target.key;
    }, [target.x, target.y, target.z], { timeout: 4000 }).catch(() => {});
    const before = await page.evaluate((item) => dqbPlay.inventory.count(item), itemId);
    for (let swing = 0; swing < 8; swing++) {
      await page.mouse.down(); await page.mouse.up();
      await page.waitForTimeout(700);
      const now = await page.evaluate(([item, k]) => ({
        count: dqbPlay.inventory.count(item),
        has: !!dqbPlay.partAtCell.get(k),
      }), [itemId, target.k]);
      if (now.count > before || !now.has) {
        got = now.count;
        rows.push({ target: target.k, before, after: now.count, broken: !now.has });
        break;
      }
      if (swing === 7) {
        rows.push({ target: target.k, before, after: now.count, result: 'not broken' });
        tried.add(target.k);
      }
    }
  }
  log[logKey] = { part: partKey, item: itemId, need, got, rows };
  return got;
}
// Mine surface blocks with the normal left-click swing. The tool is the
// currently equipped club; each broken block adds its drop to the backpack.
async function harvestBlocks(ids, itemId, need, logKey) {
  await ensurePointerLock();
  const tried = new Set();
  const rows = [];
  let got = await page.evaluate((item) => dqbPlay.inventory.count(item), itemId);
  const goal = got + need;
  for (let n = 0; n < need * 5 && got < goal; n++) {
    const target = await page.evaluate(([ids, tried]) => {
      const p = dqbPlayer.position, store = dqbStore;
      let best = null;
      const set = new Set(ids);
      for (let x = Math.floor(p.x) - 14; x <= Math.floor(p.x) + 14; x++) {
        for (let z = Math.floor(p.z) - 14; z <= Math.floor(p.z) + 14; z++) {
          for (let y = Math.floor(p.y) + 1; y >= Math.floor(p.y) - 3; y--) {
            const id = store.getBlock(x, y, z);
            if (!set.has(id)) continue;
            if (store.getBlock(x, y + 1, z) !== 0) continue;
            const k = [x, y, z].join(',');
            if (tried.includes(k)) continue;
            const d = Math.hypot(x + 0.5 - p.x, z + 0.5 - p.z);
            if (!best || d < best.d) best = { x, y, z, d, k };
            break;
          }
        }
      }
      return best;
    }, [ids, [...tried]]);
    if (!target) { rows.push({ result: 'no surface block' }); break; }
    const offsets = [[0, 1.3], [0, -1.3], [1.3, 0], [-1.3, 0]];
    let walk = null;
    for (const [ox, oz] of offsets) {
      walk = await walkTo(target.x + 0.5 + ox, target.z + 0.5 + oz, { maxMs: 2600 });
      if (walk.status === 'arrived') break;
    }
    if (!walk || walk.status !== 'arrived') {
      rows.push({ target: target.k, result: 'unreachable' });
      tried.add(target.k);
      continue;
    }
    const before = await page.evaluate((item) => dqbPlay.inventory.count(item), itemId);
    let broken = false;
    for (let swing = 0; swing < 4 && !broken; swing++) {
      await page.evaluate(([tx, ty, tz]) => {
        const p = dqbPlayer;
        const dx = tx + 0.5 - p.position.x, dz = tz + 0.5 - p.position.z;
        const dy = ty + 0.5 - p.cameraPosition(p.position.clone(), 1).y;
        p.yaw = Math.atan2(-dx, -dz);
        p.pitch = Math.atan2(dy, Math.hypot(dx, dz));
      }, [target.x, target.y, target.z]);
      await page.waitForFunction(([x, y, z]) => {
        const h = dqbPlay.hover;
        return h && h.x === x && h.y === y && h.z === z;
      }, [target.x, target.y, target.z], { timeout: 3000 }).catch(() => {});
      await page.mouse.down(); await page.mouse.up();
      await page.waitForTimeout(850);
      const now = await page.evaluate(([x, y, z, item]) => ({
        block: dqbStore.getBlock(x, y, z), count: dqbPlay.inventory.count(item),
      }), [target.x, target.y, target.z, itemId]);
      if (now.block === 0 || now.count > before) { broken = true; got = now.count; }
    }
    rows.push({ target: target.k, before, after: got, broken });
    console.log('mine', JSON.stringify({ n, target: target.k, before, after: got, broken }));
    if (!broken) tried.add(target.k);
  }
  log[logKey] = { ids, item: itemId, need, got, rows };
  return got;
}

async function killMonster(monsterId, itemId, logKey) {
  await ensurePointerLock();
  const rows = [];
  let got = await page.evaluate((item) => dqbPlay.inventory.count(item), itemId);
  for (let n = 0; n < 20; n++) {
    const target = await page.evaluate((id) => {
      const me = dqbPlayer.position;
      let best = null;
      for (const m of dqbPlay.cast?.monsters ?? []) {
        if (!m.alive || m.monsterId !== id) continue;
        const d = Math.hypot(m.x - me.x, m.z - me.z);
        if (!best || d < best.d) best = { x: m.x, y: m.y, z: m.z, d, hp: m.hp };
      }
      return best;
    }, monsterId);
    if (!target) break;
    const walk = await walkTo(target.x, target.z, { maxMs: 20000 });
    if (walk.status !== 'arrived' && target.d > 3) { rows.push({ target, walk, result: 'unreachable' }); break; }
    await page.evaluate(([tx, ty, tz]) => {
      const p = dqbPlayer;
      const dx = tx - p.position.x, dz = tz - p.position.z;
      const dy = ty + 0.4 - p.cameraPosition(p.position.clone(), 1).y;
      p.yaw = Math.atan2(-dx, -dz);
      p.pitch = Math.atan2(dy, Math.hypot(dx, dz));
    }, [target.x, target.y, target.z]);
    await page.mouse.down(); await page.mouse.up();
    await page.waitForTimeout(700);
    const now = await page.evaluate(([id, item]) => {
      const m = [...dqbPlay.cast?.monsters ?? []].find((x) => x.monsterId === id);
      return { alive: !!m?.alive, hp: m?.hp ?? 0, count: dqbPlay.inventory.count(item) };
    }, [monsterId, itemId]);
    rows.push({ strike: n, beforeHp: target.hp, afterHp: now.hp, alive: now.alive, count: now.count });
    if (now.count > got || !now.alive) { got = now.count; break; }
    target.d = 0;
  }
  log[logKey] = { monsterId, item: itemId, got, rows };
  return got;
}

// Find a flat 8x7 plot inside the town level. The blueprint is placed with
// its 8-wide base centred on the player and extending 7 cells north (yaw 0),
// so the stand cell is the south edge and every cell needs the same ground
// height with three clear cells above.
async function findPlot() {
  return page.evaluate(() => {
    const site = dqbPlay.options.chapterMap.site('stage01_01_town');
    const o = site.toWorld(0, 2, 0);
    const parts = dqbPlay.partAtCell, store = dqbStore;
    const groundAt = (x, z, near) => {
      for (let y = near + 2; y >= near - 3; y--) if (store.getBlock(x, y, z)) return y;
      return null;
    };
    // Plan 8x7 rectangles for yaw dir 0..3 (previewBlueprint offset formula).
    // The stand cell must stay inside the town level; the plan may extend
    // into the adjacent field, which is where the flat terrain lives.
    const boxes = [
      { dir: 0, yaw: 0, x0: -4, x1: 3, z0: -8, z1: -2 },
      { dir: 1, yaw: Math.PI / 2, x0: -8, x1: -2, z0: -4, z1: 3 },
      { dir: 2, yaw: Math.PI, x0: -3, x1: 4, z0: 2, z1: 8 },
      { dir: 3, yaw: -Math.PI / 2, x0: 2, x1: 8, z0: -4, z1: 3 },
    ];
    let best = null;
    const all = [];
    for (let lz = 1; lz <= 30; lz++) {
      for (let lx = 1; lx <= 30; lx++) {
        const wx = Math.round(o.x) + lx, wz = Math.round(o.z) + lz;
        const g = groundAt(wx, wz, Math.floor(dqbPlayer.position.y));
        if (g === null) continue;
        if (store.getBlock(wx, g + 1, wz) !== 0 || parts.at(wx, g + 1, wz)) continue;
        for (const box of boxes) {
          let ok = true;
          for (let x = wx + box.x0; x <= wx + box.x1 && ok; x++) {
            for (let z = wz + box.z0; z <= wz + box.z1 && ok; z++) {
              if (groundAt(x, z, g) !== g) { ok = false; break; }
              for (let y = g + 1; y <= g + 3; y++) {
                if (store.getBlock(x, y, z) !== 0 || parts.at(x, y, z)) { ok = false; break; }
              }
            }
          }
          if (!ok) continue;
          const dist = Math.hypot(wx - dqbPlayer.position.x, wz - dqbPlayer.position.z);
          const cand = { stand: [wx + 0.5, wz + 0.5], ground: g, dist, yaw: box.yaw, dir: box.dir, local: [lx, lz] };
          all.push(cand);
          if (!best || dist < best.dist) best = cand;
        }
      }
    }
    all.sort((a, b) => a.dist - b.dist);
    return best ? { ...best, candidates: all.slice(0, 16) } : null;
  });
}

async function buildBlueprint(questId) {
  await openQuests();
  const row = page.locator(`.quest-row[data-quest="${questId}"]`);
  await row.waitFor({ state: 'visible' });
  const btn = row.getByRole('button', { name: /查看设计图/ });
  await btn.click();
  const dialog = page.locator('dialog.quest-blueprint');
  await dialog.waitFor({ state: 'visible', timeout: 8000 });
  const text = await dialog.innerText();
  const confirm = dialog.getByRole('button', { name: /按图施工/ });
  if (await confirm.isDisabled()) {
    // v2.3：disabled 时必须关掉蓝图对话框再返回（旧版漏关，后续步骤会被
    // 残留对话框挡住——三轮实测复现）。关闭钮 = 「关闭 Esc」。
    await dialog.getByRole('button', { name: /关闭/ }).click().catch(async () => {
      await page.keyboard.press('Escape').catch(() => {});
    });
    await dialog.waitFor({ state: 'hidden', timeout: 4000 }).catch(() => {});
    return { ok: false, text, reason: 'disabled' };
  }
  await confirm.click();
  const closed = await dialog.waitFor({ state: 'hidden', timeout: 60000 }).then(() => true, () => false);
  await page.waitForTimeout(500);
  return { ok: closed, text };
}

/**
 * v2.3 对话框自证落点搜索：findPlot 的手推足迹与引擎 previewBlueprint 有
 * 边界差（三轮实测：候选落点被引擎报「已有物件或地形（1153,7,852）」禁用）。
 * 以引擎对话框的按图施工 enabled 为唯一真值，逐候选走到位→开图→验证→施工，
 * 失败则记障碍坐标换下一候选。
 */
async function buildBlueprintSmart(questId, plot) {
  const list = [plot, ...(plot?.candidates ?? [])].filter(Boolean);
  const attempts = [];
  const seen = new Set();
  for (const cand of list.slice(0, 16)) {
    const id = String(cand.local) + ':' + cand.dir;
    if (seen.has(id)) continue;
    seen.add(id);
    // v2.3：蓝图对话框关闭后委托面板仍在——行走会被面板打断（interrupted），
    // 逐候选行走前先关干净面板。
    await closePanels().catch(() => {});
    const walk = await walkTo(cand.stand[0], cand.stand[1], { maxMs: 20000 });
    const attempt = { local: cand.local, dir: cand.dir, walk: walk.status };
    attempts.push(attempt);
    if (walk.status !== 'arrived') continue;
    await page.evaluate((yaw) => { dqbPlayer.yaw = yaw; dqbPlayer.pitch = -0.15; }, cand.yaw);
    await page.waitForTimeout(250);
    const r = await buildBlueprint(questId);
    attempt.result = { ok: r.ok, reason: r.reason ?? null,
      obstacle: (r.text?.match(/已有物件或地形（[^）]+）/) ?? [])[0] ?? null };
    if (r.ok) return { ok: true, text: r.text, used: cand, attempts };
  }
  return { ok: false, reason: 'no clear plot', attempts };
}

/**
 * v2.3 分段推进长途步行（agent-B 处方）：远程站点（>100 格）在流式加载圆盘
 * 外，一次 BFS 只见已加载区（十轮实测 goal not standable）。沿直线分段推进
 * （每跳 ≤45 格，落在已加载区），让流式加载随行补区，最后环搜可站格收尾。
 * 语义依据：play.ts goToSite 对未发现站点只标 waypoint（设计意图=沿路步行）。
 */
async function walkTowardFar(tx, tz, { maxHops = 10, hop = 45, maxMs = 60000 } = {}) {
  const trace = [];
  for (let i = 0; i < maxHops; i++) {
    const pos = await page.evaluate(() => ({ x: dqbPlayer.position.x, z: dqbPlayer.position.z }));
    const dx = tx - pos.x, dz = tz - pos.z;
    const dist = Math.hypot(dx, dz);
    trace.push({ hop: i, at: [Math.round(pos.x), Math.round(pos.z)], dist: Math.round(dist) });
    if (dist < 14) break;
    const step = Math.min(hop, dist - 10);
    let gx = Math.round(pos.x + (dx / dist) * step);
    let gz = Math.round(pos.z + (dz / dist) * step);
    let w = await walkPathTo(gx, gz, maxMs, null);
    if (w.status !== 'arrived' && (w.route?.error ?? '').includes('not standable')) {
      // 落点踩进未加载/岩体：缩短一跳重试一次。
      gx = Math.round(pos.x + (dx / dist) * step * 0.5);
      gz = Math.round(pos.z + (dz / dist) * step * 0.5);
      w = await walkPathTo(gx, gz, maxMs, null);
    }
    trace[trace.length - 1].walk = w.status;
    trace[trace.length - 1].error = w.route?.error ?? null;
    // 连续两跳全阻才放弃（单跳被墙截断时下一跳会从新位置重路由）。
    if (trace.filter((r) => r.walk === 'blocked').length >= 3) break;
    await page.waitForTimeout(300);
  }
  // 终点收尾：环搜可站格。
  const goal = await page.evaluate(([cx, cz]) => {
    const px = Math.floor(cx), pz = Math.floor(cz);
    for (let r = 0; r <= 10; r++) {
      for (let dx = -r; dx <= r; dx++) {
        for (let dz = -r; dz <= r; dz++) {
          if (Math.max(Math.abs(dx), Math.abs(dz)) !== r) continue;
          const x = px + dx, z = pz + dz;
          for (let y = 1; y <= 11; y++) {
            if (dqbPlay.qaCellPassable(x, y, z)) return [x, z, y];
          }
        }
      }
    }
    return null;
  }, [tx, tz]);
  if (goal) {
    const w = await walkPathTo(goal[0], goal[1], maxMs, goal[2]);
    trace.push({ final: goal, walk: w.status });
    return { status: w.status, trace, goal };
  }
  return { status: 'no-goal', trace, goal: null };
}

async function inspectBlueprint(questId) {
  await openQuests();
  const row = page.locator(`.quest-row[data-quest="${questId}"]`);
  await row.waitFor({ state: 'visible' });
  const btn = row.getByRole('button', { name: /查看设计图/ });
  if (!(await btn.isVisible().catch(() => false))) {
    await page.keyboard.press('Escape');
    return { error: 'no blueprint task button', row: await row.innerText() };
  }
  await btn.click();
  const dialog = page.locator('dialog.quest-blueprint');
  await dialog.waitFor({ state: 'visible', timeout: 8000 });
  const text = await dialog.innerText();
  const confirm = dialog.getByRole('button', { name: '按图施工' });
  const disabled = await confirm.isDisabled();
  await dialog.getByRole('button', { name: '返回' }).click();
  await page.waitForTimeout(200);
  return { text, confirmDisabled: disabled };
}

async function returnToPippa() {
  const distance = await page.evaluate(() => {
    const n = dqbPlay.cast.npcs.find((n) => n.townNpcKey === 10005);
    const p = dqbPlayer.position;
    return n ? Math.hypot(n.x - p.x, n.z - p.z) : 0;
  });
  log.returnDistance = distance;
  const nearHouse = await page.evaluate(() => {
    const door = dqbPlay.qaDoorReport().results.find((x) => x.progress >= 4);
    if (!door) return false;
    const p = dqbPlayer.position;
    return Math.hypot(p.x - door.x - 0.5, p.z - door.z - 0.5) < 8;
  });
  let localRoute = null;
  if (nearHouse) {
    // Inside the repaired house: leave through the real corridor.
    localRoute = [[6.5, 9.5], [10.5, 9.5], [10.5, 15.5], [15.5, 15.5], [15.5, 14.5]];
  } else if (distance > 10) {
    localRoute = [[24.5, 21.5], [23.5, 19.5], [20.5, 19.5], [20.5, 17.5]];
  }
  if (localRoute) {
    const pts = await page.evaluate((rows) => {
      const site = dqbPlay.options.chapterMap.site('stage01_01_town');
      return rows.map(([x, z]) => { const w = site.toWorld(x, 2, z); return [w.x, w.z]; });
    }, localRoute);
    log.returnWalk = [];
    for (const [x, z] of pts) {
      const w = await walkTo(x, z, { maxMs: 30000 });
      log.returnWalk.push({ at: [x, z], ...w });
      if (w.status === 'timeout') break;
    }
  }
  return talkToPippa();
}

async function acceptFromPanel(id) {
  await openQuests();
  const row = page.locator(`.quest-row[data-quest="${id}"]`);
  await row.waitFor({ state: 'visible' });
  const btn = row.getByRole('button', { name: /^接受/ });
  await btn.click();
  await page.waitForFunction((q) => dqbPlay.qaChapterQuests().find((x) => x.id === q)?.phase === 'active', id, { timeout: 8000 });
  await page.keyboard.press('Escape');
  await page.waitForTimeout(200);
}

async function acceptQuestIfAvailable(id) {
  const phase = (await state()).phases[id];
  if (phase === 'available') {
    const lines = await talkToPippa();
    log['offer' + id] = lines;
    await page.waitForFunction((q) => dqbPlay.qaChapterQuests().find((x) => x.id === q)?.phase === 'active', id);
  }
  const now = (await state()).phases[id];
  assert.equal(now, 'active', 'quest ' + id + ' not active');
}

try {
  // qaMode only keeps the continuous field when field=1; the title preserves
  // this parameter when it builds the continue URL.
  await page.goto(new URL('?qa=1&field=1&lang=zh&video=off', base).href, { waitUntil: 'domcontentloaded' });
  await page.bringToFront();
  // Browsers gate audio/title behind a first gesture. Click the start screen,
  // then wait for the real title menu (the saved slot should read 继续冒险).
  await page.waitForFunction(() => document.body.innerText.includes('点击或按任意键开始'), null, { timeout: 20000 });
  await page.mouse.click(720, 405);
  const cont = page.locator('button').filter({ hasText: '继续冒险' }).first();
  await cont.waitFor({ timeout: 15000 });
  await cont.click();
  await waitGame();
  log.initial = await state();
  await step('resume', log.initial);
  assert.equal(log.initial.phases[1], 'completed');
  if (log.initial.phases[2] === 'available') {

  log.offer = await talkToPippa();
  log.accepted = await state();
  await step('accepted-q2', { lines: log.offer, state: log.accepted });
  assert.equal(log.accepted.phases[2], 'active');
  assert.ok(log.accepted.counts.branch >= 1, 'quest 2 did not grant branch');
  assert.ok(log.accepted.counts.blueOil >= 1, 'quest 2 did not grant blue oil');

  log.craftInfo = await craft(4);
  log.crafted = await state();
  await step('crafted-q2', { craftInfo: log.craftInfo, state: log.crafted });
  assert.ok(log.crafted.counts.torch >= 5, 'torch craft did not add 5');
  assert.equal(log.crafted.phases[2], 'ready');

  await deliverQuest(2);
  log.afterQ2 = await state();
  await step('delivered-q2', log.afterQ2);
  assert.equal(log.afterQ2.phases[2], 'completed');

  } else {
    assert.equal(log.initial.phases[2], 'completed');
    log.afterQ2 = log.initial;
  }

  if (log.afterQ2.phases[3] !== 'completed') {

  // #3 becomes available after #2; Pippa is still next to the player, so
  // accept it in the normal dialogue, then place the crafted torch inside the
  // repaired house. The room scan must recognise an enclosed room with light.
  if (log.afterQ2.phases[3] === 'available') {
    log.offer3 = await talkToPippa();
    await page.waitForFunction(() => dqbPlay.qaChapterQuests().find((q) => q.id === 3)?.phase === 'active');
  } else {
    assert.equal(log.afterQ2.phases[3], 'active');
  }
  log.acceptedQ3 = await state();
  await step('accepted-q3', { lines: log.offer3, state: log.acceptedQ3 });
  assert.equal(log.acceptedQ3.phases[3], 'active');
  const slot = await page.evaluate(() => dqbPlay.inventory.slots.findIndex((s) => s?.item === 1278));
  assert.ok(slot >= 0, 'torch slot missing');
  await page.keyboard.press('Digit' + (slot + 1));
  await page.waitForFunction(() => dqbPlay.inventory.selectedSlot?.item === 1278);

  // Pick a real floor cell in the room's interior (not the door channel) and
  // place the torch from the south side, aiming at the floor top.
  const plan = await page.evaluate(() => {
    const door = dqbPlay.qaDoorReport().results.find((x) => x.progress >= 4);
    if (!door) return null;
    const y = door.y, parts = dqbPlay.partAtCell;
    const free = (x, z) => dqbStore.getBlock(x, y, z) === 0 && dqbStore.getBlock(x, y - 1, z) !== 0 && !parts.at(x, y, z);
    for (const dz of [-4, -3, -2]) for (const dx of [-3, -2, -1]) {
      const x = door.x + dx, z = door.z + dz;
      if (!free(x, z) || !free(x, z + 1)) continue;
      return { target: { x, y, z }, stand: [x + 0.5, z + 1.5] };
    }
    return null;
  });
  assert.ok(plan, 'no floor cell found inside the repaired house');
  // Enter through the repaired house's real corridor (same cells as
  // repair-town's walk), then stand next to the anchor.
  const tt = plan.target;
  const insideWorld = await page.evaluate((rows) => {
    const site = dqbPlay.options.chapterMap.site('stage01_01_town');
    return rows.map(([x, z]) => { const w = site.toWorld(x, 2, z); return [w.x, w.z]; });
  }, [[15.5, 14.5], [10.5, 15.5], [10.5, 9.5], [6.5, 9.5], [6.5, 7.5]]);
  log.walkToTorch = [];
  for (const [x, z] of [...insideWorld, plan.stand]) {
    let w = null;
    for (let attempt = 0; attempt < 2; attempt++) {
      w = await walkTo(x, z, { maxMs: 12000 });
      if (w.status === 'arrived') break;
      await page.waitForTimeout(400);
    }
    log.walkToTorch.push({ at: [x, z], ...w });
    if (w.status !== 'arrived') break;
  }
  const walk = log.walkToTorch.at(-1);
  assert.ok(walk && walk.status === 'arrived', 'could not stand next to the torch cell: ' + JSON.stringify(walk));
  let placed = false;
  const attempts = [];
  for (let attempt = 0; attempt < 3 && !placed; attempt++) {
    await page.evaluate(([tx, ty, tz]) => {
      const p = dqbPlayer;
      const dx = tx + 0.5 - p.position.x, dz = tz + 0.5 - p.position.z;
      const dy = ty - p.cameraPosition(p.position.clone(), 1).y;
      p.yaw = Math.atan2(-dx, -dz);
      p.pitch = Math.atan2(dy, Math.hypot(dx, dz));
    }, [tt.x, tt.y, tt.z]);
    await page.waitForFunction(([x, y, z]) => {
      const h = dqbPlay.hover;
      return h && h.x + h.nx === x && h.y + h.ny === y && h.z + h.nz === z;
    }, [tt.x, tt.y, tt.z], { timeout: 4000 }).catch(() => {});
    const before = await state();
    await page.mouse.click(720, 405, { button: 'right' });
    placed = await page.waitForFunction(
      ([item, torch, bgp]) => dqbPlay.inventory.count(item) < torch || (dqbPlay.bgpSummary?.placed ?? 0) > bgp,
      [1278, before.counts.torch, before.bgpPlaced], { timeout: 15000 },
    ).then(() => true, () => false);
    attempts.push({ attempt, hover: await page.evaluate(() => dqbPlay.hover), before: before.counts.torch, placed });
    await page.waitForTimeout(350);
  }
  const after = await state();
  log.torch = { plan, attempts, after, placed };
  await step('placed-torch', log.torch);
  assert.ok(placed && (after.bgpPlaced > 0 || after.counts.torch < 5), 'torch bgPart did not place');

  await page.keyboard.press('KeyR');
  await page.waitForTimeout(500);
  log.room = await page.evaluate(() => ({
    text: document.querySelector('.room-status')?.textContent ?? '',
    phases: dqbPlay.qaChapterQuests().filter((q) => q.id <= 6),
  }));
  await step('room-scan', log.room);
  log.afterQ3 = await state();
  assert.equal(log.afterQ3.phases[3], 'ready', 'room condition not met after torch');

  await deliverQuest(3);
  log.afterQ3deliver = await state();
  await step('delivered-q3', log.afterQ3deliver);
  assert.equal(log.afterQ3deliver.phases[3], 'completed');

  } else {
    log.afterQ3deliver = await state();
  }

  // #5 (two beds) is offered next. Accept it, then gather the straw from the
  // town's own grass parts and craft two bed rolls.
  if (log.afterQ3deliver.phases[5] === 'available') {
    log.offer5 = await talkToPippa();
    await page.waitForFunction(() => dqbPlay.qaChapterQuests().find((q) => q.id === 5)?.phase === 'active');
  } else if (log.afterQ3deliver.phases[5] !== 'completed') {
    assert.equal(log.afterQ3deliver.phases[5], 'active');
  }
  if (log.afterQ3deliver.phases[5] !== 'completed') {
  log.acceptedQ5 = await state();
  log.recipe44 = await inspectRecipe(44);
  await step('accepted-q5', { lines: log.offer5, state: log.acceptedQ5, recipe44: log.recipe44 });
  assert.equal(log.acceptedQ5.phases[5], 'active');

  const haveBeds = (await state()).counts.bed;
  if (haveBeds >= 2) {
    log.bedsAlready = haveBeds;
  } else {
  await selectItem(310);
  // The remaining town grass sits behind fences. Walk out through the known
  // town-entrance corridor (the same cells field-town.mjs uses in reverse),
  // where the open field has more 立体草.
  log.townExit = [];
  const exitLocal = [[20.5, 17.5], [20.5, 19.5], [23.5, 19.5], [24.5, 20.5], [24.5, 21.5], [26.5, 23.5]];
  const exitWorld = await page.evaluate((rows) => {
    const site = dqbPlay.options.chapterMap.site('stage01_01_town');
    return rows.map(([x, z]) => { const w = site.toWorld(x, 2, z); return [w.x, w.z]; });
  }, exitLocal);
  for (const [x, z] of exitWorld) {
    const w = await walkTo(x, z, { maxMs: 9000 });
    log.townExit.push({ at: [x, z], ...w });
    if (w.status !== 'arrived') break;
  }
  log.strawGot = await harvestPart(2, 405, 6, 'strawHarvest', {
    preferred: [[1143, 835], [1125, 836], [1146, 850], [1147, 852], [1136, 853], [1135, 855]],
  });
  if (log.strawGot < 6) {
    // From outside the gate, the west part at (1098,840) is reachable; use
    // it as the sixth so we never enter the house-side narrow gap.
    log.strawWestWalk = [];
    for (const [x, z] of [[1098.5, 840.5], [1099.5, 840.5]]) {
      const w = await walkTo(x, z, { maxMs: 30000 });
      log.strawWestWalk.push({ at: [x, z], ...w });
      if (w.status === 'arrived') break;
    }
    log.strawWest = await harvestPart(2, 405, 6 - log.strawGot, 'strawWest', {
      preferred: [[1098, 840]],
    });
    log.strawGot = await page.evaluate(() => dqbPlay.inventory.count(405));
  }
  if (log.strawGot < 6) {
    // The inside of the town still has three reachable 立体草. Re-enter
    // through the same entrance corridor and finish the six.
    log.townEntry = [];
    const entryLocal = [[24.5, 21.5], [23.5, 20.5], [23.5, 19.5], [20.5, 19.5], [20.5, 17.5], [20.5, 16.5]];
    const entryWorld = await page.evaluate((rows) => {
      const site = dqbPlay.options.chapterMap.site('stage01_01_town');
      return rows.map(([x, z]) => { const w = site.toWorld(x, 2, z); return [w.x, w.z]; });
    }, entryLocal);
    for (const [x, z] of entryWorld) {
      const w = await walkTo(x, z, { maxMs: 9000 });
      log.townEntry.push({ at: [x, z], ...w });
      if (w.status !== 'arrived') break;
    }
    log.strawInside = await harvestPart(2, 405, 6 - log.strawGot, 'strawInside', {
      preferred: [[1143, 835], [1125, 836], [1146, 850], [1147, 852], [1136, 853], [1135, 855]],
    });
    log.strawGot = await page.evaluate(() => dqbPlay.inventory.count(405));
  }
  if (log.strawGot < 6) {
    // Last reachable part 2 is west of town at (1098,840); the house-side
    // parts are behind walls. Harvest it, then use the south detour to the
    // station in gotoStation().
    log.strawWestWalk = [];
    for (const [x, z] of [[1098.5, 840.5], [1099.5, 840.5]]) {
      const w = await walkTo(x, z, { maxMs: 30000 });
      log.strawWestWalk.push({ at: [x, z], ...w });
      if (w.status === 'arrived') break;
    }
    log.strawWest = await harvestPart(2, 405, 6 - log.strawGot, 'strawWest', {
      preferred: [[1098, 840]],
    });
    log.strawGot = await page.evaluate(() => dqbPlay.inventory.count(405));
  }
  if (log.strawGot < 6) {
    // House-side fallback (usually blocked by the repaired house walls).
    const housePath = [[20.5, 16.5], [17.5, 16.5], [17.5, 14.5], [15.5, 14.5], [10.5, 15.5], [10.5, 9.5], [6.5, 9.5], [6.5, 5.5]];
    const worldPath = await page.evaluate((rows) => {
      const site = dqbPlay.options.chapterMap.site('stage01_01_town');
      return rows.map(([x, z]) => { const w = site.toWorld(x, 2, z); return [w.x, w.z]; });
    }, housePath);
    log.strawHouseWalk = [];
    for (const [x, z] of worldPath) {
      const w = await walkTo(x, z, { maxMs: 15000 });
      log.strawHouseWalk.push({ at: [x, z], ...w });
      if (w.status !== 'arrived') break;
    }
    log.strawHouse = await harvestPart(2, 405, 6 - log.strawGot, 'strawHouse', {
      preferred: [[1125, 836], [1130, 838]],
    });
    log.strawGot = await page.evaluate(() => dqbPlay.inventory.count(405));
  }
  log.afterStraw = await state();
  await step('gathered-straw', log.afterStraw);
  assert.ok(log.strawGot >= 6, 'not enough straw: ' + log.strawGot);

  await gotoStation();
  log.bedCraft = [await craft(44), await craft(44)];
  log.bedsCrafted = await state();
  await step('crafted-beds', log.bedsCrafted);
  assert.ok(log.bedsCrafted.counts.bed >= 2, 'two beds were not crafted');
  }

  // Place the two bed rolls inside the repaired room. Each bed part is
  // 1x1x2; anchor them on two free pairs of floor cells with the +x
  // footprint direction (yaw 0).
  await selectItem(1297);
  const bedPlan = await page.evaluate(() => {
    const door = dqbPlay.qaDoorReport().results.find((x) => x.progress >= 4);
    if (!door) return [];
    const y = door.y, parts = dqbPlay.partAtCell;
    // Beds need a real block floor under both cells so the placement ray has
    // a face to target; part-only floors are not reliable here.
    const free = (x, z) => dqbStore.getBlock(x, y, z) === 0 && !parts.at(x, y, z)
      && dqbStore.getBlock(x, y - 1, z) !== 0;
    // Keep the anchors well inside the 6x6 room, away from the door channel
    // (z = door.z .. door.z+1) and the walls. The straw-bed part is 1x1x2 and
    // dir 0 (yaw 0) extends −z, so the second cell is (x, z−1); the player
    // stands on the south side facing north.
    const runs = [];
    for (let dz = -4; dz <= -2; dz++) for (let dx = -3; dx <= -1; dx++) {
      const x = door.x + dx, z = door.z + dz;
      const x2 = x, z2 = z - 1;
      if (!free(x, z) || !free(x2, z2)) continue;
      const sx = x + 0.5, sz = z + 1.5;
      if (!free(Math.floor(sx), Math.floor(sz))) continue;
      runs.push({ anchor: [x, y, z], second: [x2, y, z2], stand: [sx, sz], yaw: 0 });
    }
    const out = [];
    for (const run of runs) {
      const used = out.some((o) => o.anchor.join() === run.anchor.join() || o.second.join() === run.second.join()
        || o.anchor.join() === run.second.join() || o.second.join() === run.anchor.join());
      if (used) continue;
      out.push(run);
      if (out.length === 2) break;
    }
    return { out, freeCount: runs.length };
  });
  log.bedPlan = bedPlan;
  assert.equal(bedPlan.out.length, 2, 'no two free bed footprints in the room: ' + JSON.stringify(bedPlan));
  const door = await page.evaluate(() => {
    const r = dqbPlay.qaDoorReport().results.find((x) => x.progress >= 4);
    return r ? [r.x, r.z] : null;
  });
  log.bedPlace = [];
  for (const bed of bedPlan.out) {
    // Enter the repaired plot through the same local corridor repair-town
    // uses (banner → 10.5,15.5 → 10.5,9.5 → inside), then reach the stand.
    const pos = (await state()).pos;
    const waypoints = [];
    if (door && Math.hypot(pos[0] - door[0], pos[2] - door[1]) > 6) {
      const worldPath = await page.evaluate((rows) => {
        const site = dqbPlay.options.chapterMap.site('stage01_01_town');
        return rows.map(([x, z]) => { const w = site.toWorld(x, 2, z); return [w.x, w.z]; });
      }, [[15.5, 14.5], [10.5, 15.5], [10.5, 9.5], [6.5, 9.5]]);
      waypoints.push(...worldPath);
    }
    waypoints.push(bed.stand);
    let walk = null;
    log.bedWalks = [];
    for (const [x, z] of waypoints) {
      for (let attempt = 0; attempt < 3; attempt++) {
        walk = await walkTo(x, z, { maxMs: 12000 });
        if (walk.status === 'arrived') break;
        const prompt = await page.evaluate(() => dqbPlay.promptText);
        if (/开|键|门/.test(prompt ?? '')) await page.keyboard.press('KeyE');
        await page.waitForTimeout(500);
      }
      log.bedWalks.push({ at: [x, z], ...walk });
      if (walk.status !== 'arrived') break;
    }
    assert.equal(walk?.status, 'arrived', 'could not stand beside bed: ' + JSON.stringify(walk) + ' ' + JSON.stringify(log.bedWalks));
    await page.evaluate(([tx, ty, tz, yaw]) => {
      const p = dqbPlayer;
      const dx = tx + 0.5 - p.position.x, dz = tz + 0.5 - p.position.z;
      // Aim at the floor top (ty) so the hover face normal lands on the
      // empty anchor cell above it.
      const dy = ty - p.cameraPosition(p.position.clone(), 1).y;
      p.yaw = yaw;
      p.pitch = Math.atan2(dy, Math.hypot(dx, dz));
    }, [...bed.anchor, bed.yaw]);
    await page.waitForFunction(([x, y, z]) => {
      const h = dqbPlay.hover;
      return h && h.x + h.nx === x && h.y + h.ny === y && h.z + h.nz === z;
    }, bed.anchor, { timeout: 4000 });
    const before = await state();
    await page.mouse.click(720, 405, { button: 'right' });
    const ok = await page.waitForFunction(
      ([bed, beforeBeds, bgp]) => dqbPlay.inventory.count(bed) < beforeBeds || (dqbPlay.bgpSummary?.placed ?? 0) > bgp,
      [1297, before.counts.bed, before.bgpPlaced], { timeout: 15000 },
    ).then(() => true, () => false);
    if (!ok) await page.mouse.click(720, 405, { button: 'right' });
    await page.waitForTimeout(500);
    log.bedPlace.push({ bed, before: before.counts.bed, after: (await state()).counts.bed, ok });
  }
  await step('placed-beds', { plan: bedPlan, results: log.bedPlace });
  assert.equal((await state()).counts.bed, 0, 'beds not placed');

  await page.keyboard.press('KeyR');
  await page.waitForTimeout(600);
  log.room5 = await page.evaluate(() => ({
    text: document.querySelector('.room-status')?.textContent ?? '',
    phases: dqbPlay.qaChapterQuests().filter((q) => q.id <= 6),
  }));
  log.afterBeds = await state();
  await step('room5-scan', { room: log.room5, state: log.afterBeds });
  assert.equal(log.afterBeds.phases[5], 'ready', 'bedroom condition not met: ' + log.room5.text);

  await deliverQuest(5);
  log.afterQ5 = await state();
  await step('delivered-q5', log.afterQ5);
  assert.equal(log.afterQ5.phases[5], 'completed');
  } else {
    log.q5Already = true;
    log.afterQ5 = await state();
  }

  // #6: five plumberries. Accept it from Pippa (walking out of the house),
  // then gather the fruit parts in the open field.
  if (log.afterQ5.phases[6] !== 'completed') {
  if (log.afterQ5.phases[6] === 'available') {
    log.offer6 = await talkToPippa();
    await page.waitForFunction(() => dqbPlay.qaChapterQuests().find((q) => q.id === 6)?.phase === 'active');
  }
  log.acceptedQ6 = await state();
  await step('accepted-q6', log.acceptedQ6);
  assert.ok(['active', 'ready'].includes(log.acceptedQ6.phases[6]));
  if (log.acceptedQ6.phases[6] === 'active') {
  const scanPart = () => page.evaluate((key) => {
    const me = dqbPlayer.position;
    const list = [...dqbPlay.partAtCell.entries()].filter((e) => e.target.key === key)
      .map((e) => ({ at: [e.x, e.y, e.z], d: Math.hypot(e.x + 0.5 - me.x, e.z + 0.5 - me.z) }))
      .sort((a, b) => a.d - b.d);
    return { count: list.length, nearest: list.slice(0, 6) };
  }, 137);
  log.berryScanBefore = await scanPart();
  // The town has no fruit trees. Walk out through the gate and along the same
  // open-field corridor field-town.mjs walked in from; fruit parts are
  // scattered near trees there. If a 16x16 tile has none, continue east.
  const toWorld = (rows) => page.evaluate((rows) => {
    const site = dqbPlay.options.chapterMap.site('stage01_01_town');
    return rows.map(([x, z]) => { const w = site.toWorld(x, 2, z); return [w.x, w.z]; });
  }, rows);
  const insideTown = await page.evaluate(() => {
    const site = dqbPlay.options.chapterMap.site('stage01_01_town');
    const o = site.toWorld(0, 2, 0), p = dqbPlayer.position;
    const lx = p.x - o.x, lz = p.z - o.z;
    return lx >= 0 && lx <= 32 && lz >= 0 && lz <= 32;
  });
  log.berryInside = insideTown;
  log.wildWalk = [];
  if (insideTown) {
    for (const [x, z] of await toWorld([[20.5, 17.5], [20.5, 19.5], [23.5, 19.5], [24.5, 20.5], [24.5, 21.5]])) {
      const w = await walkTo(x, z, { maxMs: 9000 });
      log.wildWalk.push({ at: [x, z], ...w });
      // A failed intermediate is not fatal: the wild legs below are open.
      if (w.status === 'timeout') break;
    }
  }
  let scan = await scanPart();
  for (let step = 0; step < 6 && scan.count === 0; step++) {
    const [x, z] = (await toWorld([[53.5 + step * 16, 21.5]]))[0];
    const w = await walkTo(x, z, { maxMs: 30000 });
    log.wildWalk.push({ at: [x, z], ...w, step });
    scan = await scanPart();
    if (w.status === 'timeout') break;
  }
  log.berryScan = scan;
  assert.ok(scan.count > 0, 'no plumberry part in the explored field');
  const haveBerries = (await state()).counts.berry;
  log.berryHave = haveBerries;
  log.berryGot = await harvestPart(137, 124, Math.max(1, 5 - haveBerries), 'berryHarvest');
  log.afterBerries = await state();
  await step('gathered-berries', { scan: log.berryScanBefore, state: log.afterBerries });
  assert.ok(log.berryGot >= 5, 'not enough plumberries: ' + log.berryGot);
  } else {
    log.berryGot = log.acceptedQ6.counts.berry;
    log.afterBerries = log.acceptedQ6;
  }

  await deliverQuest(6);
  log.afterQ6 = await state();
  await step('delivered-q6', log.afterQ6);
  assert.equal(log.afterQ6.phases[6], 'completed');
  } else {
    log.q6Already = true;
    log.afterQ6 = await state();
  }

  // #9: storage box. Pippa is back in town after the field errand.
  if (log.afterQ6.phases[9] === 'available') {
    await returnToPippa();
    await acceptQuestIfAvailable(9);
    log.q9Accepted = await state();
    // Recipe 49 is a workbench recipe. Accepting from Pippa leaves the player
    // beside her; move to the real part-147 station before opening craft.
    await gotoStation();
    log.recipe49 = await inspectRecipe(49);
    await craft(49);
    log.q9Crafted = await state();
    await step('crafted-q9', { recipe: log.recipe49, state: log.q9Crafted });
    assert.equal(log.q9Crafted.phases[9], 'ready');
    await deliverQuest(9);
    log.afterQ9 = await state();
    await step('delivered-q9', log.afterQ9);
    assert.equal(log.afterQ9.phases[9], 'completed');
  } else {
    log.q9Already = true;
    log.afterQ9 = await state();
  }

  // #10: blueprint #34. Record the plan cost before attempting the build.
  if (log.afterQ9.phases[10] === 'available') {
    // Original interaction: accept from Pippa's dialogue. Crafting #49 left
    // the player at the stone workbench, so return to her first.
    await returnToPippa();
    await acceptQuestIfAvailable(10);
    log.q10Accepted = await state();
    log.blueprint34 = await inspectBlueprint(10);
    await step('accepted-q10', { state: log.q10Accepted, blueprint: log.blueprint34 });
  }
  if ((await state()).phases[10] === 'active') {
    // #10 materials: reclaim the town's stone workbench, then gather the
    // branches/straw/blue-oil/soil the blueprint still needs.
    let s10 = await state();
    if (s10.counts.branch < 3 && (s10.counts.campfire < 1 || s10.counts.door < 1)) log.branchHarvest = await harvestPart(221, 438, 3 - s10.counts.branch, 'branchHarvest');
    s10 = await state();
    if (s10.counts.soil < 48) {
      const exitLocal = [[20.5, 17.5], [20.5, 19.5], [23.5, 19.5], [24.5, 20.5], [24.5, 21.5], [26.5, 23.5]];
      const exitWorld = await page.evaluate((rows) => {
        const site = dqbPlay.options.chapterMap.site('stage01_01_town');
        return rows.map(([x, z]) => { const w = site.toWorld(x, 2, z); return [w.x, w.z]; });
      }, exitLocal);
      log.soilWalk = [];
      for (const [x, z] of exitWorld) {
        const w = await walkTo(x, z, { maxMs: 9000 });
        log.soilWalk.push({ at: [x, z], ...w });
        if (w.status === 'timeout') break;
      }
      log.soilMine = await harvestBlocks([3, 2], 1001, 48 - s10.counts.soil, 'soilMine');
    }
    s10 = await state();
    // v2.3：蓝油只供柴火（配方 #15）；柴火已制成即无需再猎史莱姆。
    if (!ASSIST_Q10 && s10.counts.blueOil < 1 && s10.counts.campfire < 1) {
      // The q10 dialogue leaves the quest panel open; walking is interrupted
      // until it is closed. Then route around town walls instead of a straight
      // 38-block walk into the field. v2.3：史莱姆会游走，单次定位常扑空——
      // 每轮重新定位 + A* 接近，最多 4 轮（两轮止损律之上限由用户任务授权的
      // 自然链目标决定；每轮独立记录）。
      await closePanels();
      log.slimeWalk = [];
      for (let round = 0; round < 4 && (await state()).counts.blueOil < 1; round++) {
        const slime = await page.evaluate(() => {
          const m = [...dqbPlay.cast?.monsters ?? []].find((x) => x.alive && x.monsterId === 150);
          return m ? [m.x, m.y ?? Math.floor(dqbPlayer.position.y), m.z] : null;
        });
        log.slimeWalk.push({ round, slime });
        if (!slime) break;
        for (const [ox, oz] of [[0, 1.6], [0, -1.6], [1.6, 0], [-1.6, 0]]) {
          const w = await walkPathTo(Math.floor(slime[0] + ox), Math.floor(slime[2] + oz),
            30000, slime[1]);
          log.slimeWalk.push({ round, at: [slime[0] + ox, slime[2] + oz], status: w.status,
            cells: w.route?.cells, index: w.index, cell: w.cell, step: w.step, error: w.route?.error });
          if (w.status === 'arrived') break;
        }
        log.slimeKill = await killMonster(150, 701, 'slimeKill');
      }
    }
    s10 = await state();
    if (ASSIST_Q10 && s10.counts.blueOil < 1) {
      log.assisted = log.assisted ?? {};
      log.assisted.blueOil = await page.evaluate(() => dqbPlay.qaGiveItem(701, 1));
    }
    s10 = await state();
    if (!ASSIST_Q10 && s10.counts.straw < 3 && s10.counts.door < 1) log.strawHarvest2 = await harvestPart(2, 405, 3 - s10.counts.straw, 'strawHarvest2', {
      // Offline qa-grass-diagnostic (seed 12345, BFS from 1145,853) found these
      // three part-2 anchors still reachable and not consumed by the #5 route:
      // (1130,7,838) d=26, (1094,6,886) d=80, (1093,7,886) d=81.
      preferred: [[1130, 838], [1094, 886], [1093, 886],
        [1143, 835], [1125, 836], [1146, 850], [1147, 852], [1136, 853], [1135, 855]],
      walkMs: 30000,
    });
    // v2.3：preferred 是白名单硬过滤，锚点耗尽即停（W28 只收到 1/3 的机制根因）。
    // 白名单打满后放开为全图 part-2 就近采（自然采集任意草均合法），二段补足。
    s10 = await state();
    if (!ASSIST_Q10 && s10.counts.straw < 3 && s10.counts.door < 1) {
      log.strawHarvest2b = await harvestPart(2, 405, 3 - s10.counts.straw, 'strawHarvest2b', { walkMs: 30000 });
    }
    s10 = await state();
    if (ASSIST_Q10 && s10.counts.straw < 3) {
      log.assisted = log.assisted ?? {};
      log.assisted.straw = await page.evaluate((n) => dqbPlay.qaGiveItem(405, n), 3 - s10.counts.straw);
    }
    s10 = await state();
    // v2.3：制作总耗料 = 柴火(枝×2+蓝油×1) + 干草门(草×3+枝×1) → 枝须 ≥3。
    // W28 断点：首轮枝只采到 2 且被柴火吃光。制作前再补一段枝/草（就近全图）。
    if (!ASSIST_Q10 && s10.counts.branch < 3 && (s10.counts.campfire < 1 || s10.counts.door < 1)) {
      log.branchHarvest2 = await harvestPart(221, 438, 3 - s10.counts.branch, 'branchHarvest2');
    }
    s10 = await state();
    if (!ASSIST_Q10 && s10.counts.straw < 3 && s10.counts.door < 1) {
      log.strawHarvest2c = await harvestPart(2, 405, 3 - s10.counts.straw, 'strawHarvest2c', { walkMs: 30000 });
    }
    s10 = await state();
    if (s10.counts.campfire < 1 || s10.counts.door < 1) {
      // Native stations are collision-triggered. Craft at part 147 before
      // reclaiming it for the blueprint.
      await gotoStation();
      if ((await state()).counts.campfire < 1) log.campfireCraft = await craft(15);
      s10 = await state();
      if (s10.counts.door < 1) log.doorCraft = await craft(51);
    }
    s10 = await state();
    if (s10.counts.workbench < 1) {
      log.reclaimWorkbench = await harvestPart(147, 1347, 1, 'reclaimWorkbench');
    }
    log.q10Stock = await state();
    await step('q10-stock', log.q10Stock);
    log.q10Sources = await page.evaluate(() => {
      const want = new Set([123, 221, 2, 42, 137]);
      const parts = [];
      for (const e of dqbPlay.partAtCell.entries()) {
        if (!want.has(e.target.key)) continue;
        parts.push({ key: e.target.key, at: [e.x, e.y, e.z] });
      }
      const monsters = (dqbPlay.cast?.monsters ?? []).filter((m) => m.alive)
        .map((m) => ({ id: m.monsterId, hp: m.hp, at: [Math.round(m.x), Math.round(m.y), Math.round(m.z)] }));
      return { parts, monsters };
    });
    await step('q10-sources', log.q10Sources);
    const stock = await state();
    const ready = stock.counts.soil >= 48 && stock.counts.workbench >= 1
      && stock.counts.storage >= 1 && stock.counts.campfire >= 1 && stock.counts.door >= 1;
    log.q10Ready = { ready, counts: stock.counts };
    if (ready) {
      // Return through the town gate if the soil run left us outside.
      const outside = stock.level !== 'stage01_01_town';
      if (outside) {
        const pts = await page.evaluate((rows) => {
          const site = dqbPlay.options.chapterMap.site('stage01_01_town');
          return rows.map(([x, z]) => { const w = site.toWorld(x, 2, z); return [w.x, w.z]; });
        }, [[24.5, 21.5], [23.5, 19.5], [20.5, 19.5], [20.5, 17.5]]);
        log.plotReturn = [];
        for (const [x, z] of pts) {
          const w = await walkTo(x, z, { maxMs: 30000 });
          log.plotReturn.push({ at: [x, z], ...w });
          if (w.status === 'timeout') break;
        }
      }
      log.plot = await findPlot();
      assert.ok(log.plot, 'no flat 8x7 plot inside the town level');
      // v2.3：对话框自证落点搜索（buildBlueprintSmart）——手推足迹与引擎
      // previewBlueprint 有边界差，候选逐个走到位后以「按图施工」enabled 判定。
      log.blueprintBuild = await buildBlueprintSmart(10, log.plot);
      assert.equal(log.blueprintBuild.ok, true,
        'blueprint build failed: ' + JSON.stringify(log.blueprintBuild.attempts ?? log.blueprintBuild));
      log.afterBuild = await state();
      await step('built-q10', { plot: log.plot, build: log.blueprintBuild, state: log.afterBuild });
      await deliverQuest(10);
      log.afterQ10 = await state();
      await step('delivered-q10', log.afterQ10);
      assert.equal(log.afterQ10.phases[10], 'completed');
    }
  }

  if ((await state()).phases[10] === 'ready') {
    await deliverQuest(10);
    log.afterQ10 = await state();
    await step('delivered-q10', log.afterQ10);
    assert.equal(log.afterQ10.phases[10], 'completed');
  }

  // ===== v2.3 L1 扩展 P1：#11 营救罗隆多（type10，site#12 stage01_01_refugees02） =====
  if ((await state()).phases[11] === 'available') {
    await acceptQuestIfAvailable(11);
    log.q11Accepted = await state();
    await step('accepted-q11', log.q11Accepted);
  }
  if ((await state()).phases[11] === 'active') {
    await closePanels();
    // 罗隆多 = ActorNameAssetCH _key 201（ロロンド）；diorama NPC 的 name 为空
    // （label=汎用座標*），且属流式区域生成（cast.spawnRegion）——先走到
    // site#12 (stage01_01_refugees02) 触发生成，再按 actorId 201 扫描。
    const scanNpc = () => page.evaluate(() => {
      const out = [];
      for (const n of dqbPlay.cast?.npcs ?? []) {
        const label = String(n.name ?? n.label ?? '');
        if (n.actorId === 201 || label.includes('罗隆多')) {
          out.push({ x: n.x, y: n.y, z: n.z, label, actorId: n.actorId, key: n.townNpcKey });
        }
      }
      return out;
    });
    let found = await scanNpc();
    if (found.length === 0) {
      // 远程站点（site#12 相距 ~215 格）在流式加载圆盘外：十轮实测 BFS 对未加载
      // 区不可达（goal not standable / no standable cell）。改走游戏内「旅行」
      // 目的地跳转（自然输入：T → 旅程面板 → 目的地行），落地后本地寻 NPC。
      // goToSite 对未发现站点只标 waypoint（十轮实测 travelled 假阳性、level 不变）；
      // 按设计意图沿标线分段推进步行（walkTowardFar），流式加载随行。
      const travelled = await travelTo('stage01_01_refugees02');
      log.q11Travel = { travelled, level: (await state()).level };
      const site = await page.evaluate(() => {
        const s = dqbPlay.options.chapterMap.site('stage01_01_refugees02');
        const w = s ? s.toWorld(0, 2, 0) : null;
        return w ? [w.x, w.z] : null;
      });
      log.q11Site = site;
      assert.ok(site, 'refugees02 site not found in chapterMap');
      // 出镇先走已知走廊（镇门洞口；直线会被城墙/栅栏截断——w27/w28 同型断点）。
      const exitPts = await page.evaluate((rows) => {
        const site = dqbPlay.options.chapterMap.site('stage01_01_town');
        return rows.map(([x, z]) => { const w = site.toWorld(x, 2, z); return [w.x, w.z]; });
      }, [[24.5, 21.5], [23.5, 19.5], [20.5, 19.5], [26.5, 23.5], [30.5, 25.5]]);
      log.q11Exit = [];
      for (const [x, z] of exitPts) {
        const w = await walkTo(x, z, { maxMs: 15000 });
        log.q11Exit.push({ at: [x, z], status: w.status });
      }
      const far = await walkTowardFar(site[0], site[1], { maxHops: 14, hop: 40, maxMs: 90000 });
      log.q11FarWalk = far;
      for (let i = 0; i < 10 && found.length === 0; i++) {
        await page.waitForTimeout(1500);
        found = await scanNpc();
      }
    }
    log.q11NpcScan = found;
    if (found.length === 0) {
      const roster = await page.evaluate(() => (dqbPlay.cast?.npcs ?? []).map((n) => [n.actorId, n.label]));
      assert.fail('罗隆多 NPC not spawned near site#12; cast roster=' + JSON.stringify(roster));
    }
    const target = found[0];
    const walk = await walkPathTo(Math.floor(target.x), Math.floor(target.z), 90000,
      Math.round(target.y ?? 7));
    log.q11Walk = { target, status: walk.status, cells: walk.route?.cells, error: walk.route?.error };
    if (walk.status !== 'arrived') {
      for (const [ox, oz] of [[1.5, 0], [-1.5, 0], [0, 1.5], [0, -1.5]]) {
        const w2 = await walkPathTo(Math.floor(target.x + ox), Math.floor(target.z + oz), 30000,
          Math.round(target.y ?? 7));
        log.q11Walk.near = { at: [target.x + ox, target.z + oz], status: w2.status };
        if (w2.status === 'arrived') break;
      }
    }
    await page.waitForTimeout(500);
    await page.locator('.interact-prompt').filter({ hasText: /罗隆多/ }).waitFor({ timeout: 12000 });
    await page.keyboard.press('KeyE');
    const dialog = page.locator('.dialogue-box:visible').first();
    await dialog.waitFor();
    log.q11Lines = [];
    for (let i = 0; i < 40; i++) {
      if (await dialog.locator('.dialogue-text[aria-busy="true"]').count()) await page.keyboard.press('KeyE');
      await dialog.locator('.dialogue-text[aria-busy="false"]').waitFor().catch(() => {});
      log.q11Lines.push(await dialog.locator('.dialogue-text').innerText().catch(() => ''));
      const action = dialog.locator('.dialogue-btn.action');
      if (await action.isVisible().catch(() => false)) { await action.click(); continue; }
      await page.keyboard.press('KeyE');
      await page.waitForTimeout(150);
      if (await page.locator('.dialogue-box:visible').count() === 0) break;
    }
    await page.waitForFunction((q) => {
      const p = dqbPlay.qaChapterQuests().find((x) => x.id === q);
      return !!p && p.phase !== 'active';
    }, 11, { timeout: 30000 }).catch(() => {});
    log.afterQ11 = await state();
    await step('rescued-q11', { npc: target, lines: log.q11Lines.slice(0, 8), state: log.afterQ11 });
    if (log.afterQ11.phases[11] === 'ready') {
      await deliverQuest(11);
      log.afterQ11 = await state();
      await step('delivered-q11', log.afterQ11);
    }
    assert.equal(log.afterQ11.phases[11], 'completed',
      'q11 not completed: ' + JSON.stringify(log.afterQ11.phases));
  }

  // ===== v2.3 L1 扩展 P1：#181 奇美拉之翼（type13 制作，配方#7，材料=奇美拉之羽 711） =====
  if ((await state()).phases[181] === 'available') {
    await acceptQuestIfAvailable(181);
    log.q181Accepted = await state();
    await step('accepted-q181', log.q181Accepted);
  }
  if ((await state()).phases[181] === 'active') {
    // 材料：奇美拉之羽(711) 由奇美拉（怪 28/29/30，另 152/183/198 表掉落数组）自然掉落。
    log.featherStart = await state();
    if (!ASSIST_Q10 && log.featherStart.counts.feather < 15) {
      log.featherHunt = await killMonster(28, 711, 'featherHunt');
      if (log.featherHunt < 15) log.featherHunt2 = await killMonster(29, 711, 'featherHunt2');
      if (log.featherHunt + (log.featherHunt2 ?? 0) < 15) log.featherHunt3 = await killMonster(30, 711, 'featherHunt3');
    }
    const s181 = await state();
    await gotoStation();
    log.recipe7 = await inspectRecipe(7);
    await step('q181-recipe7', { recipe: log.recipe7, state: s181 });
    log.wingCrafts = 0;
    while ((await state()).counts.wing < 3 && log.wingCrafts < 4) {
      await craft(7);
      log.wingCrafts++;
    }
    log.afterCraft181 = await state();
    await step('crafted-q181', { crafts: log.wingCrafts, state: log.afterCraft181 });
    if (log.afterCraft181.phases[181] === 'ready') {
      await deliverQuest(181);
      log.afterQ181 = await state();
      await step('delivered-q181', log.afterQ181);
    } else {
      log.afterQ181 = log.afterCraft181;
    }
    assert.equal(log.afterQ181.phases[181], 'completed',
      'q181 not completed: ' + JSON.stringify(log.afterQ181.phases) + ' stock=' +
      JSON.stringify(log.afterQ181.counts));
  }

  log.ok = true;
  console.log(JSON.stringify({ ...log, steps: log.steps.map((s) => s.name) }, null, 2));
} catch (e) {
  log.failure = String(e);
  log.last = await state().catch(() => null);
  log.screen = (await page.locator('body').innerText().catch(() => '')).slice(0, 900);
  console.error({ ...log, steps: log.steps.map((s) => s.name) });
  await shot('failure').catch(() => {});
  throw e;
} finally {
  if ((log.ok || log.bedsCrafted || log.berryGot >= 5 || log.strawGot >= 6
      || log.q10Stock || log.soilMine || log.slimeKill || log.branchHarvest || log.reclaimWorkbench
      || log.q11Accepted || log.q181Accepted || log.afterQ11 || log.afterQ181
      || (log.afterQ2 && log.afterQ2.phases[2] === 'completed')) && process.env.DQB_SAVE_EXPORT) {
    try {
      // localStorage may lag the latest auto-save; force a manual save so a
      // partial material run is resumable.
      if (await page.evaluate(() => !!document.pointerLockElement)) await page.keyboard.press('Escape');
      await page.keyboard.press('KeyB');
      await page.waitForTimeout(900);
      const saves = await page.evaluate(() => {
        const out = {};
        for (let i = 0; i < localStorage.length; i++) {
          const key = localStorage.key(i);
          if (key && key.startsWith('dqb.')) out[key] = localStorage.getItem(key);
        }
        return out;
      });
      writeFileSync(process.env.DQB_SAVE_EXPORT, JSON.stringify(saves, null, 2));
      log.saveExport = { path: process.env.DQB_SAVE_EXPORT, keys: Object.keys(saves) };
    } catch (e) { log.saveExport = { error: String(e) }; }
  }
  writeFileSync(join(out, 'w27-mainline.json'), JSON.stringify(log, null, 2));
  if (process.env.DQB_KEEP_OPEN !== '1') await browser.close();
}
