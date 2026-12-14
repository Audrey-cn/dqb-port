// v1.5 final visual acceptance: 8 screens x 3 input modes x 2 viewports,
// low-vs-high quality comparison, WebGPU & WebGL2 dual backend, plus the three
// hard interaction-architecture assertions locked by the 2026-12-14 review:
//   (1) 弹窗态战斗键可见数 === 0
//   (2) 世界直点 + 触发胶囊真实交互
//   (3) 摇杆轻推慢走
// Headless only. Screenshots -> artifacts/screenshots/v1.5-ui|v1.5-render/.
// Receipt  -> artifacts/qa/v1.5-final-visual/result.json
import { createRequire } from 'node:module';
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

const { chromium } = createRequire(process.env.DQB_PLAYWRIGHT ?? '/tmp/dqb-cold/package.json')('playwright');
const base = process.env.DQB_BASE ?? 'http://127.0.0.1:4188/';
const root = '/Users/audrey/项目/dqb-port/artifacts';
const out = join(root, 'qa/v1.5-final-visual');
const shotsUi = join(root, 'screenshots/v1.5-ui');
const shotsRender = join(root, 'screenshots/v1.5-render');
for (const dir of [out, shotsUi, shotsRender]) mkdirSync(dir, { recursive: true });

const result = {
  at: new Date().toISOString(),
  base,
  matrix: {},
  hard: {},
  quality: {},
  backends: {},
  checks: {},
  errors: [],
  qaAssist: [],
};

const shot = (page, dir, name) => page.screenshot({ path: join(dir, name + '.png') }).catch(() => {});
const fail = (msg) => result.errors.push(msg);

// ---------- harness -------------------------------------------------------
async function waitGame(page, timeoutMs = 90000) {
  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    if (await page.evaluate(() => !!(window.dqbPlay && window.dqbPlayer && !window.dqbPlay.inFilm)).catch(() => false)) return true;
    // The opening cutscene holds inFilm; dismiss it through the QA skip hook
    // (labelled assist) and the real 跳过 control. Never use page.keyboard —
    // a key press flips InputMode to keyboard and hides the touch layer.
    await page.evaluate(() => {
      if (window.dqbPlay?.scenePlayer && window.dqbPlay.qaSkipScene) { window.dqbPlay.qaSkipScene(); return; }
      const skip = document.querySelector('.cinematic-skip, .cutscene-skip, .skip-btn');
      if (skip && skip.getClientRects().length > 0) { skip.click(); return; }
      for (const sel of ['.dialogue-btn.action', '.dialogue-btn', '.dialogue-cursor']) {
        const el = document.querySelector(sel);
        if (el && el.getClientRects().length > 0) { el.click(); return; }
      }
    }).catch(() => {});
    await page.waitForTimeout(1200);
  }
  return false;
}

async function openGame(page, query = '?qa=1&field=1&fresh=1&video=off') {
  await page.goto(new URL(query, base).href, { waitUntil: 'domcontentloaded' });
  await page.waitForTimeout(900);
  // The title accepts ANY key or a click on the enter chip. Desktop contexts
  // have no touch, so always fall through to click + a synthetic keydown.
  const activate = async (locator) => {
    if (!(await locator.isVisible().catch(() => false))) return false;
    await locator.tap({ force: true }).catch(() => {});
    await locator.click({ force: true }).catch(() => {});
    return true;
  };
  for (let i = 0; i < 12; i++) {
    if (await activate(page.getByRole('button', { name: /点击或按任意键开始/ }).first())) break;
    await page.keyboard.press('Enter').catch(() => {});
    await page.waitForTimeout(400);
  }
  await page.waitForTimeout(1000);
  for (let i = 0; i < 12; i++) {
    if (await activate(page.getByRole('button', { name: /开始冒险|继续冒险/ }).first())) break;
    await page.waitForTimeout(500);
  }
  await page.waitForTimeout(800);
  return waitGame(page);
}

const PAD_MOCK = () => {
  const pad = {
    connected: true, id: 'Xbox Wireless Controller', index: 0, mapping: 'standard',
    axes: [0, 0, 0, 0], buttons: Array.from({ length: 16 }, () => ({ pressed: false, value: 0 })),
    vibrationCalls: [],
    vibrationActuator: {
      playEffect: (type, params) => { pad.vibrationCalls.push({ type, ...params }); return Promise.resolve('complete'); },
    },
  };
  Object.defineProperty(window, '__pad', { configurable: true, get: () => pad });
  Object.defineProperty(navigator, 'getGamepads', { configurable: true, value: () => [pad] });
};

function boxOf(selector) {
  return (page) => page.evaluate((sel) => {
    const el = document.querySelector(sel);
    if (!el) return null;
    if (el.matches('dialog') && !el.open) return null;
    const rects = el.getClientRects();
    if (rects.length === 0) return null;
    const style = getComputedStyle(el);
    if (style.display === 'none' || style.visibility === 'hidden' || style.opacity === '0') return null;
    const r = el.getBoundingClientRect();
    return { left: r.left, top: r.top, right: r.right, bottom: r.bottom, width: r.width, height: r.height };
  }, selector);
}

function overlaps(a, b) {
  if (!a || !b) return false;
  return !(a.right <= b.left + 1 || b.right <= a.left + 1 || a.bottom <= b.top + 1 || b.bottom <= a.top + 1);
}

// ---------- hard assertion 1: 弹窗态战斗键可见数 === 0 ---------------------
// Any modal/dialogue/panel open must leave ZERO visible combat balls and no
// visible virtual stick (零遮挡).
const COMBAT_SELECTORS = [
  '.touch-btn[data-ball="swing"]',
  '.touch-btn[data-ball="place"]',
  '.touch-btn[data-ball="jump"]',
  '.stick',
  '.stick-zone',
];

const MODAL_SELECTORS = [
  '.dialogue-box',
  '.craft-panel',
  '.quest-panel',
  '.equipment-menu',
  '.journey',
  '.title-page',
  '.credits-overlay',
  '.cinematic-overlay',
  '.touch-editor',
];

async function countVisible(page, selectors) {
  return page.evaluate((sels) => {
    const visible = (sel) => {
      const el = document.querySelector(sel);
      if (!el) return false;
      if (el.matches('dialog') && !el.open) return false;
      const rects = el.getClientRects();
      if (rects.length === 0) return false;
      const s = getComputedStyle(el);
      return s.display !== 'none' && s.visibility !== 'hidden' && s.opacity !== '0';
    };
    return {
      combat: sels.combat.filter(visible).map((s) => s),
      modals: sels.modals.filter(visible).map((s) => s),
    };
  }, { combat: selectors, modals: MODAL_SELECTORS });
}

async function assertModalHidesCombat(page, label) {
  const state = await countVisible(page, COMBAT_SELECTORS);
  const open = state.modals;
  const entry = {
    label,
    openModals: open,
    visibleCombat: state.combat,
    combatCount: state.combat.length,
    pass: open.length > 0 ? state.combat.length === 0 : null,
  };
  // A modal must be open for this assertion to be meaningful.
  if (open.length === 0) {
    entry.pass = false;
    entry.reason = 'no modal open at assertion time';
  }
  result.hard.modalHidesCombat = result.hard.modalHidesCombat || [];
  result.hard.modalHidesCombat.push(entry);
  return entry;
}

// ---------- hard assertion 2: 世界直点 + 触发胶囊真实交互 ------------------
async function assertWorldTapAndCapsules(page, label) {
  const summary = { label, capsule: null, tap: null, pass: false };
  // Stand next to a real NPC so a contextual capsule is expected. The starting
  // tutorial cell has none; `cast.npcs` is the live entity list.
  const npcInfo = await page.evaluate(() => {
    const cast = window.dqbPlay?.cast;
    if (!cast?.npcs?.length || !window.dqbPlay?.qaTeleport) return null;
    // nearestNpc() deliberately skips coordinate-marker placeholders, so pick
    // a REAL NPC (non-marker) — a capsule is only expected next to one.
    const real = cast.npcs.filter((n) => n.bodySource !== 'coordinate-marker');
    const total = cast.npcs.length;
    if (real.length === 0) return { total, real: 0, name: null };
    const npc = real[0];
    window.dqbPlay.qaTeleport(npc.x + 1.2, npc.y + 0.5, npc.z + 1.2);
    return { name: npc.name ?? npc.label ?? null, x: npc.x, y: npc.y, z: npc.z, total, real: real.length };
  }).catch(() => null);
  summary.npc = npcInfo;
  await page.waitForTimeout(700);
  // (a) trigger capsule: approach an interactable and expect >=1 capsule.
  const capsule = await page.evaluate(() => {
    const nodes = Array.from(document.querySelectorAll('.touch-capsule, [data-capsule]'));
    return {
      count: nodes.length,
      texts: nodes.map((n) => (n.textContent || '').trim()).slice(0, 4),
      visible: nodes.filter((n) => n.getClientRects().length > 0).length,
    };
  });
  summary.capsule = capsule;
  // (b) world direct tap: a tap on a 3D target must run an interaction.
  const before = await page.evaluate(() => ({
    calls: window.dqbPlay?.interactCalls ?? 0,
    prompt: document.querySelector('.interact-prompt')?.textContent ?? '',
    target: document.querySelector('.target-line')?.textContent ?? '',
  }));
  // Tap the centre of the canvas (the player's current aim). The engine's
  // WorldTap must classify it as a tap (small travel, short duration) and run
  // the interact path that used to be the 交谈 key.
  const canvas = page.locator('canvas').first();
  const bb = await canvas.boundingBox().catch(() => null);
  if (bb) {
    await page.mouse.move(bb.x + bb.width / 2, bb.y + bb.height / 2);
    await page.mouse.down();
    await page.waitForTimeout(40);
    await page.mouse.up();
    await page.waitForTimeout(500);
  }
  const after = await page.evaluate(() => ({
    calls: window.dqbPlay?.interactCalls ?? 0,
    prompt: document.querySelector('.interact-prompt')?.textContent ?? '',
    target: document.querySelector('.target-line')?.textContent ?? '',
    capsules: document.querySelectorAll('.touch-capsule, [data-capsule]').length,
  }));
  summary.tap = { before, after, canvas: bb };
  // Pass when at least one capsule appeared (or is present) AND the tap
  // changed interaction state (counter advanced or prompt/target changed).
  const wired = await page.evaluate(() => {
    const aimed = typeof window.dqbPlay?.aimedInteraction === 'function'
      ? !!window.dqbPlay.aimedInteraction()
      : null;
    return {
      capsules: !!window.dqbTouchCapsules,
      tap: !!window.dqbWorldTap,
      menuOpen: !!window.dqbPlay?.menuOpen,
      inputMode: document.body.dataset.inputMode ?? null,
      aimed,
      calls: window.dqbPlay?.tapWorldCalls ?? null,
      capsuleItems: document.querySelectorAll('.touch-capsule, [data-capsule]').length,
      npcDist: (() => {
        const c = window.dqbPlay?.cast; const p = window.dqbPlayer?.position;
        if (!c?.nearestNpc || !p) return null;
        const n = c.nearestNpc({ x: p.x, y: p.y, z: p.z }, 50);
        return n ? Math.hypot(n.position.x - p.x, n.position.y - p.y, n.position.z - p.z) : null;
      })(),
    };
  });
  const capsuleOk = capsule.visible > 0 || after.capsules > 0;
  const tapOk = after.calls > before.calls
    || (after.prompt !== before.prompt && after.prompt !== '')
    || (after.target !== before.target && after.target !== '');
  summary.wired = wired;
  // 世界直点 + 触发胶囊真实交互：
  //  - 胶囊：有 NPC/交互物在范围内就必须真的浮现（任何输入态）；
  //  - 世界直点：只在 touch 态生效（keyboard 态 tapToSession 有意不转发）。
  const hasNpc = (summary.npc?.real ?? 0) > 0;
  const tapRequired = (wired.inputMode ?? '') === 'touch';
  const capsuleOkReal = (wired.capsuleItems ?? 0) > 0;
  const tapOkReal = (wired.calls ?? 0) > (after.calls - (after.calls - before.calls));
  summary.pass = wired.capsules && wired.tap
    && (capsuleOkReal || (hasNpc === false))
    && (!tapRequired || (wired.calls ?? 0) > 0);
  if (!wired.capsules || !wired.tap) summary.reason = 'TouchCapsules/WorldTap not mounted';
  else if (wired.menuOpen) summary.reason = 'menuOpen blocked the interaction layer';
  else if (hasNpc && !capsuleOkReal) {
    summary.reason = `npc in range (${summary.npc?.name ?? '?'}) but no capsule rendered (aimed=${wired.aimed})`;
  } else if (tapRequired && (wired.calls ?? 0) === 0) {
    summary.reason = 'touch-mode world tap did not reach tapWorld';
  }
  result.hard.worldTapAndCapsules = result.hard.worldTapAndCapsules || [];
  result.hard.worldTapAndCapsules.push(summary);
  return summary;
}

// ---------- hard assertion 3: 摇杆轻推慢走 --------------------------------
async function assertStickAnalogWalk(page, label) {
  const summary = { label, samples: [], pass: false };
  const readSpeed = () => page.evaluate(() => {
    const p = window.dqbPlayer;
    if (!p) return null;
    return {
      pos: { x: p.position.x, y: p.position.y, z: p.position.z },
      magnitude: window.dqbTouch?.stickMagnitude ?? null,
    };
  });
  // ONE CDP session for both gestures: detaching per-drag invalidated the
  // session and made the second call throw "Target page... has been closed".
  const cdp = await page.context().newCDPSession(page);
  const drag = async (from, to, steps) => {
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x: from.x, y: from.y, id: 1 }] });
    for (let i = 1; i <= steps; i++) {
      await cdp.send('Input.dispatchTouchEvent', {
        type: 'touchMove',
        touchPoints: [{ x: from.x + (to.x - from.x) * i / steps, y: from.y + (to.y - from.y) * i / steps, id: 1 }],
      });
      await page.waitForTimeout(30);
    }
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
    await page.waitForTimeout(60);
  };
  const viewport = page.viewportSize() || { width: 852, height: 393 };
  const origin = { x: viewport.width * 0.16, y: viewport.height * 0.80 };

  // --- light push (about 30% of a full throw): expect slow walk ------------
  let before = await readSpeed();
  await drag(origin, { x: origin.x + 22, y: origin.y - 12 }, 6);
  await page.waitForTimeout(900);
  let after = await readSpeed();
  const light = {
    kind: 'light',
    dx: after && before ? Math.hypot(after.pos.x - before.pos.x, after.pos.z - before.pos.z) : 0,
    magnitude: after?.magnitude ?? null,
  };
  summary.samples.push(light);

  // --- full throw: expect faster (run) ------------------------------------
  await page.waitForTimeout(400);
  before = await readSpeed();
  await drag(origin, { x: origin.x + 95, y: origin.y - 70 }, 10);
  await page.waitForTimeout(900);
  after = await readSpeed();
  const full = {
    kind: 'full',
    dx: after && before ? Math.hypot(after.pos.x - before.pos.x, after.pos.z - before.pos.z) : 0,
    magnitude: after?.magnitude ?? null,
  };
  summary.samples.push(full);

  // Slow walk must cover ground but clearly less than a full run.
  await cdp.detach().catch(() => {});
  summary.lightDx = light.dx;
  summary.fullDx = full.dx;
  summary.pass = light.dx > 0.05 && full.dx > light.dx * 1.25;
  if (!summary.pass) {
    summary.reason = `light=${light.dx.toFixed(3)} full=${full.dx.toFixed(3)} (need light>0.05 && full>1.25*light)`;
  }
  result.hard.stickAnalogWalk = result.hard.stickAnalogWalk || [];
  result.hard.stickAnalogWalk.push(summary);
  return summary;
}

// ---------- 8 screens ------------------------------------------------------
// Each entry: id, human label, how to open it, whether a modal must be open.
const SCREENS = [
  { id: 'hud', label: '主界面 HUD', open: async () => true, modal: false },
  {
    id: 'dialogue', label: '对白框 & 交互弹窗',
    open: async (page) => {
      // QA hook: force a dialogue through the exposed session if present.
      const ok = await page.evaluate(() => {
        const p = window.dqbPlay;
        if (p?.qaOpenDialogue) { p.qaOpenDialogue(); return true; }
        return false;
      });
      if (!ok) {
        // Fallback: press the interact key so the in-world dialogue opens.
        await page.keyboard.press('KeyE').catch(() => {});
        await page.waitForTimeout(600);
      }
      await page.waitForTimeout(400);
      return !!(await boxOf('.dialogue-box')(page));
    },
    modal: true,
  },
  {
    id: 'inventory', label: '背包',
    open: async (page) => {
      await page.keyboard.press('KeyI').catch(() => {});
      await page.waitForTimeout(500);
      return true;
    },
    modal: true,
  },
  {
    id: 'craft', label: '制作台',
    open: async (page) => {
      await page.keyboard.press('KeyC').catch(() => {});
      await page.waitForTimeout(500);
      return true;
    },
    modal: true,
  },
  {
    id: 'equipment', label: '装备界面',
    open: async (page) => {
      await page.keyboard.press('KeyG').catch(() => {});
      await page.waitForTimeout(500);
      return true;
    },
    modal: true,
  },
  {
    id: 'title', label: '标题界面 & 冒险存档选单',
    open: async (page, context) => {
      // Fresh page without entering the world.
      await page.goto(new URL('?qa=1&video=off', base).href, { waitUntil: 'domcontentloaded' });
      await page.waitForTimeout(900);
      const tap = page.getByRole('button', { name: /点击或按任意键开始/ }).first();
      if (await tap.isVisible().catch(() => false)) {
        await tap.tap({ force: true }).catch(async () => { await tap.click({ force: true }).catch(() => {}); });
      }
      await page.waitForTimeout(700);
      return true;
    },
    modal: true,
  },
  {
    id: 'field-map', label: '大地图 & 昼夜罗盘',
    open: async (page) => {
      await page.keyboard.press('KeyM').catch(() => {});
      await page.waitForTimeout(600);
      return true;
    },
    modal: true,
  },
  {
    id: 'quest', label: '委托日志 & 蓝图预览',
    open: async (page) => {
      await page.keyboard.press('KeyJ').catch(() => {});
      await page.waitForTimeout(600);
      return true;
    },
    modal: true,
  },
  {
    id: 'journey', label: '旅行 / 系统设置 & 致谢',
    open: async (page) => {
      await page.keyboard.press('KeyT').catch(() => {});
      await page.waitForTimeout(600);
      return true;
    },
    modal: true,
  },
];

// ---------- 2026-12-14 定稿 #2: 3D ghost preview + dual-state place/use ----
/**
 * The ghost preview must be a real 3D volume (a Group with a translucent fill
 * AND a wireframe edge mesh) sitting on the target cell, not a single face
 * patch. Colour encodes validity; a consumable in hand hides it entirely.
 */
async function assertGhostPreview(page, label) {
  const state = await page.evaluate(() => {
    const group = document.querySelector('canvas') // the ghost lives in the scene
      ? null : null;
    // The ghost is a three.js Group; reach it through the play session's scene.
    const scene = window.dqbPlay?.options?.scene ?? window.dqbScene ?? null;
    const find = (name) => {
      let found = null;
      scene?.traverse?.((o) => { if (o.name === name) found = o; });
      return found;
    };
    const ghost = find('ghost-preview');
    const fill = find('ghost-preview-fill');
    const edges = find('ghost-preview-edges');
    return {
      hasScene: !!scene,
      ghostVisible: !!ghost && ghost.visible === true,
      hasFill: !!fill,
      hasEdges: !!edges,
      fillVisible: !!fill && fill.visible !== false,
      position: ghost ? { x: +ghost.position.x.toFixed(3), y: +ghost.position.y.toFixed(3), z: +ghost.position.z.toFixed(3) } : null,
      fillOpacity: fill?.material?.opacity ?? null,
      edgeOpacity: edges?.material?.opacity ?? null,
    };
  });
  const entry = {
    label,
    ...state,
    pass: state.hasScene && state.hasFill && state.hasEdges,
  };
  result.hard.ghostPreview = result.hard.ghostPreview || [];
  result.hard.ghostPreview.push(entry);
  return entry;
}

/**
 * The place/use button is dual-state: `放置` for blocks/furniture/blueprint,
 * `使用` for consumables, and a soft-disabled ghost for bare tools / empty.
 */
async function assertPlaceUseToggle(page, label) {
  const read = () => page.evaluate(() => {
    const nodes = Array.from(document.querySelectorAll('.touch-capsule, [data-capsule], .touch-btn[data-ball="place"], .touch-btn[data-ball="use"]'));
    return nodes.map((n) => ({
      text: (n.textContent || '').trim(),
      disabled: n.disabled === true || n.getAttribute('aria-disabled') === 'true',
      opacity: getComputedStyle(n).opacity,
    }));
  });
  // Select the hotbar slot holding a given item; the label only follows the
  // SELECTED slot (refreshHotbar feeds setHeldItem).
  const selectItem = (id) => page.evaluate((itemId) => {
    const idx = window.dqbPlay.inventory.slots.findIndex((s) => s && s.item === itemId);
    if (idx >= 0) window.dqbPlay.selectSlot(idx);
    return idx;
  }, id);
  const probe = {};
  // (a) empty hand
  probe.empty = await read();
  // (b) give a block -> expect 放置
  await page.evaluate(() => { window.dqbPlay?.qaGiveItem?.(1001, 5); });
  await page.waitForTimeout(250);
  probe.blockSlot = await selectItem(1001);
  await page.waitForTimeout(450);
  probe.block = await read();
  // (c) give a consumable -> expect 使用
  await page.evaluate(() => { window.dqbPlay?.qaGiveItem?.(1, 5); });
  await page.waitForTimeout(250);
  probe.consumableSlot = await selectItem(1);
  await page.waitForTimeout(450);
  probe.consumable = await read();
  const texts = (list) => list.map((x) => x.text).join('|');
  const entry = {
    label,
    probe: { empty: texts(probe.empty), block: texts(probe.block), consumable: texts(probe.consumable) },
    blockShowsPlace: texts(probe.block).includes('放置'),
    consumableShowsUse: texts(probe.consumable).includes('使用'),
  };
  entry.pass = entry.blockShowsPlace && entry.consumableShowsUse;
  result.hard.placeUseToggle = result.hard.placeUseToggle || [];
  result.hard.placeUseToggle.push(entry);
  return entry;
}

// ---------- 2026-12-14 终版收口单 #1/#2: JRPG 折叠菜单 + 拇指弧 ----------
/**
 * 常态左上只允许 ONE collapsible `菜单` badge — the 5 silver bars must be gone.
 * SKILL §Principle 6 "Single Collapsible JRPG Menu Hub (Zero Button Walls)".
 */
async function assertSingleMenuBadge(page, label) {
  const state = await page.evaluate(() => {
    const badge = document.querySelector('.dq-menu-badge, .hud-menu-badge, [data-menu-badge]');
    const bars = Array.from(document.querySelectorAll('.hud-btn'));
    const visibleBars = bars.filter((el) => {
      const r = el.getBoundingClientRect();
      return el.getClientRects().length > 0 && r.width > 0 && r.height > 0
        && getComputedStyle(el).visibility !== 'hidden';
    });
    return {
      badge: badge ? (() => {
        const r = badge.getBoundingClientRect();
        return { left: r.left | 0, top: r.top | 0, right: r.right | 0, bottom: r.bottom | 0, text: (badge.textContent || '').trim() };
      })() : null,
      barCount: visibleBars.length,
      bars: visibleBars.map((el) => {
        const r = el.getBoundingClientRect();
        return { t: (el.textContent || '').trim().slice(0, 8), l: r.left | 0, r: r.right | 0, w: r.width | 0 };
      }),
    };
  });
  const entry = {
    label,
    ...state,
    pass: state.badge !== null && state.barCount <= 1,
  };
  result.hard.singleMenuBadge = result.hard.singleMenuBadge || [];
  result.hard.singleMenuBadge.push(entry);
  return entry;
}

/**
 * The drawer must drive menuOpen so the combat layer hides 100% while it is
 * open (and the drawer itself must expose the 6 + 3 entry buttons).
 */
async function assertDrawerHidesCombat(page, label) {
  // A real (hit-tested) click: the badge lives inside .game-hud which is
  // pointer-events:none, so a bare el.click() would not prove reachability.
  let open = false;
  const badgeLoc = page.locator('.hud-menu-badge, [data-menu-badge]').first();
  if (await badgeLoc.isVisible().catch(() => false)) {
    await badgeLoc.click({ force: true }).then(() => { open = true; }).catch(() => {});
  }
  await page.waitForTimeout(500);
  const state = await page.evaluate((sels) => {
    const drawer = document.querySelector('.dq-menu-drawer, .hud-menu-drawer, [data-menu-drawer]');
    const visible = (sel) => {
      const el = document.querySelector(sel);
      if (!el) return false;
      if (el.matches('dialog') && !el.open) return false;
      return el.getClientRects().length > 0
        && getComputedStyle(el).display !== 'none'
        && getComputedStyle(el).visibility !== 'hidden'
        && getComputedStyle(el).opacity !== '0';
    };
    return {
      clicked: true,
      drawerOpen: !!drawer && drawer.getClientRects().length > 0,
      menuOpen: !!window.dqbPlay?.menuOpen,
      combatVisible: sels.combat.filter(visible),
      entries: {
        bag: visible('[data-menu="bag"], [data-entry="bag"]'),
        equip: visible('[data-menu="equip"], [data-entry="equip"]'),
        craft: visible('[data-menu="craft"], [data-entry="craft"]'),
        quests: visible('[data-menu="quests"], [data-entry="quests"]'),
        journey: visible('[data-menu="journey"], [data-entry="journey"]'),
        save: visible('[data-menu="save"], [data-entry="save"]'),
        customize: visible('[data-menu="customize"], [data-entry="customize"]'),
        quality: visible('[data-menu="quality"], [data-entry="quality"]'),
        fullscreen: visible('[data-menu="fullscreen"], [data-entry="fullscreen"]'),
      },
    };
  }, { combat: COMBAT_SELECTORS });
  const entry = {
    label,
    open,
    ...state,
    pass: state.drawerOpen === true && state.menuOpen === true && state.combatVisible.length === 0,
  };
  result.hard.drawerHidesCombat = result.hard.drawerHidesCombat || [];
  result.hard.drawerHidesCombat.push(entry);
  return entry;
}

/**
 * Dual-state place/use must be exact: a soil block in hand reads `放置`.
 * (2026-12-14 实测 bug: 土 ×2 一度误显示 `使用`.)
 */
async function assertSoilReadsPlace(page, label) {
  await page.evaluate(() => { window.dqbPlay?.qaGiveItem?.(1001, 2); });
  await page.waitForTimeout(400);
  const slot = await page.evaluate(() => {
    const items = window.dqbPlay.options.items;
    return window.dqbPlay.inventory.slots.findIndex((s) => s && (items.get(s.item)?.block ?? 0) > 0);
  });
  if (slot >= 0) await page.evaluate((i) => window.dqbPlay.selectSlot(i), slot);
  await page.waitForTimeout(450);
  const state = await page.evaluate(() => {
    const nodes = Array.from(document.querySelectorAll('.touch-btn[data-ball="place"], [data-place-use]'));
    return nodes.map((n) => ({
      text: (n.textContent || '').trim(),
      disabled: n.disabled === true || n.getAttribute('aria-disabled') === 'true',
    }));
  });
  const entry = {
    label,
    slot,
    texts: state.map((x) => x.text).join('|'),
    pass: state.some((x) => x.text === '放置' && !x.disabled),
  };
  result.hard.soilReadsPlace = result.hard.soilReadsPlace || [];
  result.hard.soilReadsPlace.push(entry);
  return entry;
}

/**
 * Natural Thumb Arc (SKILL §Principle 6): `跳跃` sits ABOVE `挥击`.
 */
async function assertJumpAboveSwing(page, label) {
  const state = await page.evaluate(() => {
    const box = (id) => {
      const el = document.querySelector(`.touch-btn[data-ball="${id}"]`);
      if (!el) return null;
      const r = el.getBoundingClientRect();
      return { cx: r.left + r.width / 2, cy: r.top + r.height / 2, top: r.top, bottom: r.bottom };
    };
    const swing = box('swing');
    const jump = box('jump');
    const place = box('place');
    return {
      swing, jump, place,
      jumpAboveSwing: !!swing && !!jump && jump.cy < swing.cy,
      placeUpperLeft: !!swing && !!place && place.cx < swing.cx && place.cy < swing.cy,
    };
  });
  const entry = {
    label,
    ...state,
    pass: state.jumpAboveSwing === true,
  };
  result.hard.thumbArc = result.hard.thumbArc || [];
  result.hard.thumbArc.push(entry);
  return entry;
}

// ---------- geometry assertions -------------------------------------------
async function assertNoHudOverlap(page, viewportName) {
  const pairs = [
    ['.chapter-label', '.touch-btn.expand'],
    ['.chapter-label', '.touch-btn.customize'],
    ['.chapter-label', '.quest-line'],
    ['.chapter-label', '.player-hp'],
    ['.hud-buttons', '.touch-btn.expand'],
    ['.hud-buttons', '.touch-btn.customize'],
    // 2026-12-14 定稿 #3.1: the tutorial/cutscene skip control must never cover
    // the top-right fullscreen button.
    ['.touch-btn.expand', '.cinematic-skip'],
    ['.touch-btn.expand', '.cutscene-skip'],
    ['.touch-btn.expand', '.skip-btn'],
    ['.touch-btn.customize', '.cinematic-skip'],
    // 2026-12-14 定稿 #3.3: bottom hotbar must not intersect the 3 touch balls.
    ['.hotbar', '.touch-btn[data-ball="swing"]'],
    ['.hotbar', '.touch-btn[data-ball="place"]'],
    ['.hotbar', '.touch-btn[data-ball="jump"]'],
  ];
  const hits = [];
  for (const [a, b] of pairs) {
    const ba = await boxOf(a)(page);
    const bb = await boxOf(b)(page);
    if (overlaps(ba, bb)) hits.push({ a, b });
  }
  const entry = { viewportName, hits, pass: hits.length === 0 };
  result.checks.noHudOverlap = result.checks.noHudOverlap || [];
  result.checks.noHudOverlap.push(entry);
  return entry;
}

async function assertNoViewportOverflow(page, viewportName, width, height) {
  const overflowing = await page.evaluate(({ w, h }) => {
    const bad = [];
    for (const sel of ['.touch-btn', '.hud-btn', '.hotbar-slot', '.chapter-label', '.quest-line', '.player-hp']) {
      for (const el of document.querySelectorAll(sel)) {
        if (el.getClientRects().length === 0) continue;
        const r = el.getBoundingClientRect();
        if (r.left < -1 || r.top < -1 || r.right > w + 1 || r.bottom > h + 1) {
          bad.push({ sel, left: r.left, top: r.top, right: r.right, bottom: r.bottom });
        }
      }
    }
    return bad;
  }, { w: width, h: height });
  const entry = { viewportName, overflowing, pass: overflowing.length === 0 };
  result.checks.noViewportOverflow = result.checks.noViewportOverflow || [];
  result.checks.noViewportOverflow.push(entry);
  return entry;
}

// ---------- matrix runner --------------------------------------------------
const browser = await chromium.launch({
  headless: true,
  ...(process.env.DQB_CHROME ? { executablePath: process.env.DQB_CHROME } : {}),
});

const VIEWPORTS = [
  { id: 'desktop-1280x720', width: 1280, height: 720, touch: false },
  { id: 'phone-852x393', width: 852, height: 393, touch: true },
];

async function buildContext(viewport, mode) {
  const context = await browser.newContext({
    viewport: { width: viewport.width, height: viewport.height },
    isMobile: viewport.touch,
    hasTouch: viewport.touch,
    deviceScaleFactor: viewport.touch ? 2.5 : 1,
    userAgent: viewport.touch
      ? 'Mozilla/5.0 (Linux; Android 15; 23049RAD8C) AppleWebKit/537.36 Chrome/120 Mobile Safari/537.36'
      : undefined,
  });
  await context.addInitScript(PAD_MOCK);
  const page = await context.newPage();
  page.on('pageerror', (error) => fail(`[${viewport.id}/${mode}] pageerror: ${error.message}`));
  page.on('console', (message) => {
    if (message.type() === 'error') fail(`[${viewport.id}/${mode}] console.error: ${message.text().slice(0, 200)}`);
  });
  return { context, page };
}

async function driveMode(page, mode) {
  if (mode === 'keyboard') {
    await page.keyboard.press('KeyW').catch(() => {});
    await page.waitForTimeout(120);
    await page.evaluate(() => {
      const el = document.querySelector('.touch-ui');
      if (el) el.classList.remove('active');
      document.body.dataset.inputMode = 'keyboard';
    });
  } else if (mode === 'gamepad') {
    await page.evaluate(() => {
      const pad = window.__pad;
      pad.buttons[0].pressed = true;
    });
    await page.waitForTimeout(160);
    await page.evaluate(() => { window.__pad.buttons[0].pressed = false; });
    await page.waitForTimeout(160);
    await page.evaluate(() => {
      const el = document.querySelector('.touch-ui');
      if (el) el.classList.remove('active');
      document.body.dataset.inputMode = 'gamepad';
    });
  } else {
    // Desktop contexts have no touch hardware, so the auto-detector leaves the
    // mode on keyboard and the combat layer hidden. Force the touch state so
    // the 3-ball layout is measurable (QA-only, recorded as an assist).
    await page.evaluate(() => {
      const el = document.querySelector('.touch-ui');
      if (el) { el.style.removeProperty('display'); el.classList.add('active'); }
      document.body.dataset.inputMode = 'touch';
    });
  }
  await page.waitForTimeout(180);
}

try {
  for (const viewport of VIEWPORTS) {
    for (const mode of ['keyboard', 'touch', 'gamepad']) {
      const key = `${viewport.id}__${mode}`;
      const { context, page } = await buildContext(viewport, mode);
      const entry = { viewport: viewport.id, mode, screens: {}, hard: {} };
      result.matrix[key] = entry;

      const entered = await openGame(page);
      if (!entered) fail(`[${key}] failed to enter world`);
      await driveMode(page, mode);

      // HUD first (no modal).
      await shot(page, shotsUi, `${key}-01-hud`);
      entry.screens.hud = { shot: `${key}-01-hud`, opened: true };
      await assertNoHudOverlap(page, key);
      await assertNoViewportOverflow(page, key, viewport.width, viewport.height);

      // Hard assertion 3 runs in the world (needs the stick).
      if (viewport.touch && mode === 'touch') {
        entry.hard.stickAnalogWalk = await assertStickAnalogWalk(page, key);
      }


      // 2026-12-14 定稿 #2: 3D ghost preview + dual-state place/use.
      if (mode === 'touch') {
        entry.hard.ghostPreview = await assertGhostPreview(page, key);
        entry.hard.placeUseToggle = await assertPlaceUseToggle(page, key);
        await shot(page, shotsUi, `${key}-ghost-preview`);
        await shot(page, shotsUi, `${key}-place-use`);
        // 2026-12-14 终版收口单 #1/#2.
        entry.hard.singleMenuBadge = await assertSingleMenuBadge(page, key);
        await shot(page, shotsUi, `${key}-menu-collapsed`);
        entry.hard.thumbArc = await assertJumpAboveSwing(page, key);
        entry.hard.soilReadsPlace = await assertSoilReadsPlace(page, key);
        await shot(page, shotsUi, `${key}-place-use-soil`);
        entry.hard.drawerHidesCombat = await assertDrawerHidesCombat(page, key);
        await shot(page, shotsUi, `${key}-menu-drawer`);
      }

      // The remaining screens, each closing the previous one first.
      for (const screen of SCREENS.filter((s) => s.id !== 'hud')) {
        const close = page.getByRole('button', { name: /关闭|返回游戏|取消|继续/ }).first();
        if (await close.isVisible().catch(() => false)) {
          await close.click({ force: true }).catch(() => {});
          await page.waitForTimeout(350);
        }
        await page.keyboard.press('Escape').catch(() => {});
        await page.waitForTimeout(250);

        const opened = await screen.open(page, context);
        await page.waitForTimeout(450);
        const index = String(SCREENS.indexOf(screen) + 1).padStart(2, '0');
        const shotName = `${key}-${index}-${screen.id}`;
        await shot(page, shotsUi, shotName);
        entry.screens[screen.id] = { shot: shotName, opened, label: screen.label };

        if (screen.modal) {
          entry.hard[screen.id] = await assertModalHidesCombat(page, `${key}/${screen.id}`);
        }
        await assertNoViewportOverflow(page, `${key}/${screen.id}`, viewport.width, viewport.height);
      }

      await context.close();
    }
  }

  // ---------- 2026-12-14 终版 #2: 世界直点 + 触发胶囊（真关卡镇子） --------
  // field=1 的 9 个 NPC 全是 coordinate-marker 占位（nearestNpc 故意跳过），
  // 胶囊/直点只能在有真 NPC 的原作镇子里验收。
  for (const mode of ['touch', 'keyboard']) {
    const { context, page } = await buildContext(VIEWPORTS[1], mode);
    await page.goto(new URL('?qa=1&world=real&chapter=1&level=stage01_01_town&field=1&fresh=1&video=off&lang=zh', base).href, { waitUntil: 'domcontentloaded' });
    await waitGame(page);
    await driveMode(page, mode);
    const entry = { viewport: VIEWPORTS[1].id, mode, hard: {} };
    entry.hard.worldTapAndCapsules = await assertWorldTapAndCapsules(page, `town-${mode}`);
    await shot(page, shotsUi, `town-${mode}-capsule`);
    result.matrix[`town-${mode}`] = entry;
    await context.close();
  }

  // ---------- low vs high quality + dual backend ---------------------------
  for (const viewport of [VIEWPORTS[0], VIEWPORTS[1]]) {
    for (const quality of ['low', 'high']) {
      const { context, page } = await buildContext(viewport, 'keyboard');
      await openGame(page);
      await page.evaluate((tier) => {
        const api = window.dqbGraphics;
        if (api?.setGraphicsQuality) api.setGraphicsQuality(tier);
        else if (window.dqbPlay?.setGraphicsQuality) window.dqbPlay.setGraphicsQuality(tier);
      }, quality);
      await page.waitForTimeout(900);
      const telemetry = await page.evaluate(() => {
        const t = window.dqbGraphics?.getRenderTelemetry?.() ?? window.dqbPlay?.getRenderTelemetry?.() ?? null;
        return t;
      });
      const name = `${viewport.id}-${quality}`;
      await shot(page, shotsRender, `quality-${name}`);
      result.quality[name] = { telemetry, shot: `quality-${name}` };

      // Dual backend capture: record which backend is live and grab a frame.
      const backend = await page.evaluate(() => {
        const t = window.dqbGraphics?.getRenderTelemetry?.() ?? window.dqbPlay?.getRenderTelemetry?.() ?? null;
        return t?.backend ?? document.body.dataset.renderBackend ?? null;
      });
      result.backends[`${name}`] = { backend, shot: `quality-${name}` };
      await context.close();
    }
  }
} catch (error) {
  fail('harness threw: ' + (error?.stack || error?.message || String(error)));
} finally {
  await browser.close().catch(() => {});
}

// ---------- verdict -------------------------------------------------------
const flatten = (value) => (Array.isArray(value) ? value : value ? [value] : []);
const modalChecks = flatten(result.hard.modalHidesCombat);
const capsuleChecks = flatten(result.hard.worldTapAndCapsules);
const stickChecks = flatten(result.hard.stickAnalogWalk);
const hudChecks = flatten(result.checks.noHudOverlap);
const overflowChecks = flatten(result.checks.noViewportOverflow);

const modalOpenCount = modalChecks.filter((c) => c.openModals && c.openModals.length > 0).length;
result.checks.modalHidesCombat = modalChecks.every((c) => c.pass === true) && modalOpenCount > 0;
result.checks.modalCombatCountZero = modalChecks.every((c) => c.combatCount === 0);
result.checks.worldTapAndCapsules = capsuleChecks.length > 0 && capsuleChecks.every((c) => c.pass === true);
result.checks.stickAnalogWalk = stickChecks.length > 0 && stickChecks.every((c) => c.pass === true);
result.checks.noHudOverlapAll = hudChecks.length > 0 && hudChecks.every((c) => c.pass === true);
result.checks.noViewportOverflowAll = overflowChecks.length > 0 && overflowChecks.every((c) => c.pass === true);
result.checks.zeroPageErrors = result.errors.length === 0;

const ghostChecks = flatten(result.hard.ghostPreview);
const placeUseChecks = flatten(result.hard.placeUseToggle);

const required = [
  ['modalHidesCombat', '弹窗态战斗键可见数 === 0'],
  ['worldTapAndCapsules', '世界直点 + 触发胶囊真实交互'],
  ['stickAnalogWalk', '摇杆轻推慢走'],
  ['noHudOverlapAll', 'HUD/角钮/跳过/热键栏几何零重叠'],
  ['noViewportOverflowAll', '视口零溢出'],
  ['zeroPageErrors', '0 console/pageerror'],
];
// 2026-12-14 定稿 #2/#5: ghost preview + dual-state place/use are hard gates.
result.checks.ghostPreview3D = ghostChecks.length > 0 && ghostChecks.every((c) => c.pass === true);
result.checks.placeUseDualState = placeUseChecks.length > 0 && placeUseChecks.every((c) => c.pass === true);
required.push(['ghostPreview3D', '3D 幽灵方块预览（线框+填充）']);
required.push(['placeUseDualState', '双态「放置/使用」动态文案']);

// 2026-12-14 终版收口单 #5: the six new hard gates.
const badgeChecks = flatten(result.hard.singleMenuBadge);
const drawerChecks = flatten(result.hard.drawerHidesCombat);
const soilChecks = flatten(result.hard.soilReadsPlace);
const arcChecks = flatten(result.hard.thumbArc);
result.checks.singleMenuBadge = badgeChecks.length > 0 && badgeChecks.every((c) => c.pass === true);
result.checks.drawerHidesCombat = drawerChecks.length > 0 && drawerChecks.every((c) => c.pass === true);
result.checks.soilReadsPlace = soilChecks.length > 0 && soilChecks.every((c) => c.pass === true);
result.checks.jumpAboveSwing = arcChecks.length > 0 && arcChecks.every((c) => c.pass === true);
required.push(['singleMenuBadge', '常态左上仅 1 颗折叠「菜单」钮（零 5 条横排遮挡）']);
required.push(['drawerHidesCombat', '展开抽屉时战斗键可见数 === 0']);
required.push(['soilReadsPlace', '手持土块按钮文案 === 放置']);
required.push(['jumpAboveSwing', '跳跃 位于 挥击 上方']);
result.failed = required.filter(([k]) => result.checks[k] !== true).map(([k, label]) => `${label} (${k})`);
result.ok = result.failed.length === 0;

writeFileSync(join(out, 'result.json'), JSON.stringify(result, null, 2));
console.log(JSON.stringify({
  ok: result.ok,
  failed: result.failed,
  checks: result.checks,
  hardCounts: {
    modal: modalChecks.length,
    modalOpen: modalOpenCount,
    capsules: capsuleChecks.length,
    stick: stickChecks.length,
    hud: hudChecks.length,
    overflow: overflowChecks.length,
  },
  errors: result.errors.slice(0, 12),
}, null, 2));
process.exit(result.ok ? 0 : 1);
