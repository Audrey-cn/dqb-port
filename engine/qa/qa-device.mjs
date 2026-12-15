import { createRequire } from 'node:module';
const { chromium } = createRequire(process.env.DQB_PLAYWRIGHT ?? import.meta.url)('playwright');
import os from "node:os";
import path from "node:path";
import fs from "node:fs";

// W16 cold-cache + touch harness. Requires `playwright` (npm i playwright) and
// a Chromium-family browser; defaults to the system Edge on macOS.
//   DQB_EDGE=/path/to/browser DQB_QA_OUT=/tmp/dqb-cold node qa/qa-device.mjs
const EDGE = process.env.DQB_EDGE ?? "/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge";
const OUT = process.env.DQB_QA_OUT ?? "/tmp/dqb-cold";
const URL = process.env.DQB_QA_URL ?? "http://127.0.0.1:4173/?chapter=1&qa=1&fresh=1";
fs.mkdirSync(OUT,{recursive:true});
const UA =
  "Mozilla/5.0 (Linux; Android 14; Pixel 7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/159.0.0.0 Mobile Safari/537.36";

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function launchProfile(tag) {
  const profile = path.join(os.tmpdir(), `dqb-edge-${tag}-${Date.now()}`);
  fs.mkdirSync(profile, { recursive: true });
  const ctx = await chromium.launchPersistentContext(profile, {
    executablePath: EDGE,
    headless: true,
    args: [
      "--use-angle=metal",
      "--no-first-run",
      "--disable-features=Translate",
    ],
    viewport: { width: 852, height: 393 },
    isMobile: true,
    hasTouch: true,
    deviceScaleFactor: 2,
    userAgent: UA,
  });
  return ctx;
}

async function measureCold(ctx, { throttle = null, label }) {
  const page = await ctx.newPage();
  const cdp = await ctx.newCDPSession(page);
  await cdp.send("Network.enable");
  // A fresh profile is the cold state: the disk cache starts empty, and repeated
  // instances of one GLB are served from the memory cache like a real first visit.
  if (throttle) {
    await cdp.send("Network.emulateNetworkConditions", {
      offline: false,
      latency: 562.5,
      downloadThroughput: 200000,
      uploadThroughput: 93750,
      connectionType: "cellular3g",
    });
  }
  const requests = new Map();
  const bytesBy = new Map();
  let bytes = 0;
  let finished = 0;
  cdp.on("Network.requestWillBeSent", (e) => {
    if (e.request.url.startsWith("http")) requests.set(e.requestId, e.request.url);
  });
  cdp.on("Network.loadingFinished", (e) => {
    if (requests.has(e.requestId)) {
      bytes += e.encodedDataLength ?? 0;
      const url = requests.get(e.requestId);
      bytesBy.set(url, (bytesBy.get(url) ?? 0) + (e.encodedDataLength ?? 0));
      finished += 1;
    }
  });
  const t0 = Date.now();
  await page.goto(URL, { waitUntil: "domcontentloaded", timeout: 120000 });
  let readyMs = null;
  let playMs = null;
  while (Date.now() - t0 < 300000) {
    const state = await page.evaluate(() => ({
      play: Boolean(window.dqbPlay?.chapterState),
      hidden: getComputedStyle(document.querySelector("#loading")).display === "none",
    }));
    if (state.play && playMs === null) playMs = Date.now() - t0;
    if (state.hidden && state.play) {
      readyMs = Date.now() - t0;
      break;
    }
    await page.waitForTimeout(150);
  }
  // Wait for lazy requests to settle (manifest + spawn chunks).
  await sleep(1200);
  const unique = new Set(requests.values()).size;
  const paint = await page.evaluate(() => {
    const nav = performance.getEntriesByType("navigation")[0];
    const paints = performance.getEntriesByType("paint").map((p) => ({ name: p.name, t: Math.round(p.startTime) }));
    return { domContentLoaded: nav ? Math.round(nav.domContentLoadedEventEnd) : null, paints };
  });
  const result = {
    label,
    readyMs,
    playMs,
    wireBytes: bytes,
    wireMiB: +(bytes / 1048576).toFixed(2),
    requestEntries: requests.size,
    bytesByUrl: [...bytesBy.entries()].sort((a, b) => b[1] - a[1]).slice(0, 10).map(([u, b]) => [u.replace(new globalThis.URL(URL).origin, ""), b]),
    completedRequests: finished,
    uniqueUrls: unique,
    paint,
    stats: await page.evaluate(() => document.querySelector("#stats")?.textContent?.slice(0, 200) ?? ""),
    errorVisible: await page.evaluate(() => !document.querySelector("#error")?.hidden),
    boot: await page.evaluate(() => ({
      ch: window.dqbPlay?.chapterState?.chapter,
      scene: window.dqbPlay?.qaSceneState,
      renderer: document.querySelector("#stats")?.textContent?.split("·")[0]?.trim() ?? "",
    })),
  };
  return { page, cdp, result };
}

async function tapButton(page, selector) {
  const box = await page.locator(selector).boundingBox();
  if (!box) throw new Error(`no box for ${selector}`);
  await page.touchscreen.tap(box.x + box.width / 2, box.y + box.height / 2);
  await sleep(350);
}

async function touchDrag(cdp, from, to, { steps = 12, holdMs = 0, id = 1 } = {}) {
  await cdp.send("Input.dispatchTouchEvent", {
    type: "touchStart",
    touchPoints: [{ x: from.x, y: from.y, id, radiusX: 8, radiusY: 8, force: 1 }],
  });
  for (let i = 1; i <= steps; i++) {
    const x = from.x + ((to.x - from.x) * i) / steps;
    const y = from.y + ((to.y - from.y) * i) / steps;
    await cdp.send("Input.dispatchTouchEvent", {
      type: "touchMove",
      touchPoints: [{ x, y, id, radiusX: 8, radiusY: 8, force: 1 }],
    });
    await sleep(16);
  }
  if (holdMs > 0) await sleep(holdMs);
  await cdp.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
  await sleep(250);
}

async function touchTwoFinger(cdp, cx, cy, { steps = 10 } = {}) {
  const ids = [1, 2];
  const points = (dx) => [
    { x: cx - 40 + dx, y: cy, id: ids[0], radiusX: 8, radiusY: 8, force: 1 },
    { x: cx + 40 + dx, y: cy, id: ids[1], radiusX: 8, radiusY: 8, force: 1 },
  ];
  await cdp.send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: points(0) });
  for (let i = 1; i <= steps; i++) {
    await cdp.send("Input.dispatchTouchEvent", { type: "touchMove", touchPoints: points(i * 8) });
    await sleep(16);
  }
  await cdp.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
  await sleep(300);
}

async function findGround(page) {
  return page.evaluate(() => {
    const p = window.dqbPlayer.position;
    const x = Math.floor(p.x);
    const z = Math.floor(p.z);
    let y = Math.floor(p.y);
    for (let dy = 0; dy < 8; dy++) {
      const b = window.dqbStore.getBlock(x, y - dy, z);
      if (b !== 0) return { x, z, y: y - dy, block: b };
    }
    return { x, z, y, block: 0 };
  });
}

async function block(page, x, y, z) {
  return page.evaluate(([a, b, c]) => window.dqbStore.getBlock(a, b, c), [x, y, z]);
}

async function setLook(page, { yaw, pitch, mode = "walk" }) {
  await page.evaluate(([y, p, m]) => {
    const pl = window.dqbPlayer;
    pl.yaw = y;
    pl.pitch = p;
    pl.mode = m;
  }, [yaw, pitch, mode]);
  await sleep(250);
}

async function selectedCount(page) {
  return page.evaluate(() => document.querySelector(".hotbar-slot.selected .slot-count")?.textContent ?? null);
}

// ---------------------------------------------------------------------------
// Cold local run + touch suite
// ---------------------------------------------------------------------------
const ctx = await launchProfile("qa");
const runLocal = await measureCold(ctx, { label: "cold-local" });
const page = runLocal.page;
const cdp = runLocal.cdp;
const touch = {};

await page.evaluate(() => window.dqbPlay?.qaSkipScene?.());
await sleep(400);

// T1 compact stats + touch layout active
touch.t1 = await page.evaluate(() => {
  const s = document.querySelector("#stats");
  const text = s?.textContent ?? "";
  return {
    statsClass: s?.className ?? "",
    singleLine: !text.includes("\n"),
    touchActive: document.querySelector("#touch-ui")?.classList.contains("active") ?? false,
    actionButtons: Array.from(document.querySelectorAll(".touch-btn.action")).map((b) => b.getAttribute("aria-label")),
    audioBeforeTap: window.dqbAudio?.status ?? null,
  };
});

// T5 TALK (do it early; finds a placed NPC from dqbWorld.markers)
touch.t5 = await page.evaluate(() => {
  const npc = window.dqbWorld.markers.find((m) => m.kind === "npc");
  return npc ? { x: npc.x, y: npc.y, z: npc.z, id: npc.id } : null;
});
if (touch.t5) {
  await page.evaluate(([x, y, z]) => {
    window.dqbPlay.qaTeleport(x + 0.5, y + 0.5, z);
    window.dqbPlayer.mode = "walk";
  }, [touch.t5.x, touch.t5.y, touch.t5.z]);
  await sleep(500);
  touch.t5.nearestBefore = await page.evaluate(() => window.dqbPlay?.qaNearestNpc?.(3) ?? null);
  await tapButton(page, ".touch-btn.action.interact");
  await sleep(500);
  touch.t5.dialogue = await page.evaluate(() => {
    const box = document.querySelector(".dialogue-box");
    return {
      visible: Boolean(box) && !box.hidden && getComputedStyle(box).display !== "none",
      text: box ? box.textContent.replace(/\s+/g, " ").slice(0, 160) : null,
      state: window.dqbPlay?.qaDialogueState?.() ?? null,
    };
  });
  // close the dialogue for later tests
  await page.evaluate(() => {
    const box = document.querySelector(".dialogue-box .dialogue-close");
    if (box) box.click();
  });
  await page.keyboard.press("Escape");
  await sleep(300);
}

// T2 ATK on a block
const g1 = await findGround(page);
await page.evaluate(([x, y, z]) => window.dqbPlay.qaTeleport(x + 0.5, y + 1, z + 0.5), [g1.x, g1.y, g1.z]);
await setLook(page, { yaw: 0, pitch: -1.52 });
touch.t2 = { ground: g1, before: await block(page, g1.x, g1.y, g1.z) };
for (let i = 0; i < 4; i++) await tapButton(page, ".touch-btn.action.attack");
await sleep(400);
touch.t2.after = await block(page, g1.x, g1.y, g1.z);
touch.t2.toasts = await page.evaluate(() => Array.from(document.querySelectorAll(".toast")).map((t) => t.textContent).slice(-4).join(" || "));
touch.t2.digRef = await page.evaluate(() => window.dqbStore.getBlock(
  Math.floor(window.dqbPlayer.position.x), Math.floor(window.dqbPlayer.position.y) - 1, Math.floor(window.dqbPlayer.position.z)));

// T3 DIG on a fresh column
const g2 = await findGround(page);
await page.evaluate(([x, y, z]) => window.dqbPlay.qaTeleport(x + 0.5, y + 1, z + 0.5), [g2.x, g2.y, g2.z]);
await setLook(page, { yaw: 0, pitch: -1.52 });
touch.t3 = { ground: g2, before: await block(page, g2.x, g2.y, g2.z), countBefore: await selectedCount(page) };
for (let i = 0; i < 10; i++) await tapButton(page, ".touch-btn.action.dig");
await sleep(400);
touch.t3.after = await block(page, g2.x, g2.y, g2.z);
touch.t3.toasts = await page.evaluate(() => Array.from(document.querySelectorAll(".toast")).map((t) => t.textContent).slice(-4).join(" || "));
touch.t3.countAfter = await selectedCount(page);

// T4 PLACE on undisturbed ground ahead (not under the player)
await page.evaluate(() => window.dqbPlay.qaTeleport(24.5, 24, 10.5));
await sleep(500);
const g5 = await findGround(page);
await page.evaluate(([x, y, z]) => window.dqbPlay.qaTeleport(x + 0.5, y + 1, z + 0.5), [g5.x, g5.y, g5.z]);
await sleep(400);
await setLook(page, { yaw: 0, pitch: -0.9 });
touch.t4 = { ground: g5, countBefore: await selectedCount(page) };
await tapButton(page, ".touch-btn.action.place");
await sleep(500);
touch.t4.countAfter = await selectedCount(page);
touch.t4.toasts = await page.evaluate(() => Array.from(document.querySelectorAll(".toast")).map((t) => t.textContent).slice(-4).join(" || "));
touch.t4.countAfter = await selectedCount(page);

// T6 joystick movement (walk, on solid ground)
const g3 = await findGround(page);
await page.evaluate(([x, y, z]) => {
  window.dqbPlay.qaTeleport(x + 0.5, y + 1, z + 0.5);
  window.dqbPlayer.mode = "walk";
}, [g3.x, g3.y, g3.z]);
await sleep(400);
const stickBox = await page.locator(".stick").boundingBox();
touch.t6 = { start: await page.evaluate(() => ({ ...window.dqbPlayer.position })) };
if (stickBox) {
  const cx = stickBox.x + stickBox.width / 2;
  const cy = stickBox.y + stickBox.height / 2;
  await touchDrag(cdp, { x: cx, y: cy }, { x: cx, y: cy - 42 }, { holdMs: 700 });
  touch.t6.end = await page.evaluate(() => ({ ...window.dqbPlayer.position }));
  touch.t6.moved = Math.hypot(touch.t6.end.x - touch.t6.start.x, touch.t6.end.z - touch.t6.start.z);
}
// T6c mode toggle + jump button
await tapButton(page, ".touch-btn.mode");
touch.t6.mode = await page.evaluate(() => ({ mode: window.dqbPlayer.mode, label: document.querySelector(".touch-btn.mode")?.textContent }));
await tapButton(page, ".touch-btn.jump");
await sleep(600);
touch.t6.jump = await page.evaluate(() => ({ y: window.dqbPlayer.position.y, grounded: window.dqbPlayer.grounded, mode: window.dqbPlayer.mode }));

// T6b touch-drag look on the canvas
const canvasBox = await page.locator("#viewport").boundingBox();
touch.t6b = { yawBefore: await page.evaluate(() => window.dqbPlayer.yaw) };
if (canvasBox) {
  const cx = canvasBox.x + canvasBox.width * 0.55;
  const cy = canvasBox.y + canvasBox.height * 0.35;
  await touchDrag(cdp, { x: cx, y: cy }, { x: cx + 90, y: cy + 10 });
  touch.t6b.yawAfter = await page.evaluate(() => window.dqbPlayer.yaw);
}

// T7 two-finger gesture on canvas: no dig/place side effects
const g4 = await findGround(page);
await page.evaluate(([x, y, z]) => window.dqbPlay.qaTeleport(x + 0.5, y + 1, z + 0.5), [g4.x, g4.y, g4.z]);
await setLook(page, { yaw: 0, pitch: 0 });
touch.t7 = { blockBefore: await block(page, g4.x, g4.y, g4.z), countBefore: await selectedCount(page) };
if (canvasBox) {
  await touchTwoFinger(cdp, canvasBox.x + canvasBox.width / 2, canvasBox.y + canvasBox.height / 2);
}
touch.t7.blockAfter = await block(page, g4.x, g4.y, g4.z);
touch.t7.countAfter = await selectedCount(page);
touch.t7.holeBelow = await page.evaluate(() => {
  const p = window.dqbPlayer.position;
  return window.dqbStore.getBlock(Math.floor(p.x), Math.floor(p.y) - 1, Math.floor(p.z));
});

// T10 audio after user gesture
touch.t10 = await page.evaluate(() => window.dqbAudio?.status ?? null);

// T8: check landscape layout, then ensure rotation pauses and resumes the game.
await page.setViewportSize({ width: 852, height: 393 });
await sleep(700);
touch.t8 = await page.evaluate(() => {
  const rect = (sel) => {
    const el = document.querySelector(sel);
    if (!el) return null;
    const r = el.getBoundingClientRect();
    return { x: Math.round(r.x), y: Math.round(r.y), w: Math.round(r.width), h: Math.round(r.height) };
  };
  const overlap = (a, b) => a && b && a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h;
  const attack = rect(".touch-btn.action.attack");
  const dig = rect(".touch-btn.action.dig");
  const hotbar = rect(".hotbar");
  const stick = rect(".stick");
  return {
    viewport: { w: innerWidth, h: innerHeight },
    attack, dig, hotbar, stick,
    actionVsHotbarOverlap: overlap(attack, hotbar) || overlap(dig, hotbar),
    actionVsStickOverlap: overlap(attack, stick) || overlap(dig, stick),
  };
});
await page.screenshot({ path: `${OUT}/device-landscape.png` });
await page.setViewportSize({ width: 393, height: 852 });
await sleep(500);
touch.rotation = {guard:await page.locator('.rotate-notice').isVisible()};
const tick = () => page.evaluate(() => window.dqbLoop.ticks);
const start = await tick();
await sleep(350);
touch.rotation.paused = (await tick()) === start;
await page.setViewportSize({width:852,height:393});
await sleep(500);
touch.rotation.resumed = (await tick()) > start;

// ---------------------------------------------------------------------------
// Cold Fast 3G run
// ---------------------------------------------------------------------------
const ctxFast = await launchProfile("fast");
const runFast = await measureCold(ctxFast, {
  label: "cold-fast3g",
  throttle: { download: 200000, upload: 93750, latency: 562.5 },
});
await runFast.page.screenshot({ path: `${OUT}/device-fast3g.png` });
await runFast.page.close();
await ctxFast.close();

const report = {
  when: new Date().toISOString(),
  engine: (await cdp.send("Browser.getVersion")).product + " headless, touch 852x393, Metal requested, fresh profile with normal cache",
  physicalDevice: false,
  coldLocal: runLocal.result,
  coldFast3g: runFast.result,
  touch,
  url: URL,
};
fs.writeFileSync(`${OUT}/device-qa.json`, JSON.stringify(report, null, 2));
console.log(JSON.stringify(report, null, 2));
await ctx.close();
const failures = [];
for(const run of [runLocal.result,runFast.result]){
 if(!run.readyMs || run.errorVisible || run.wireBytes>6*1048576 || run.requestEntries>120) failures.push(run.label);
}
if(!touch.t1.touchActive || !touch.t5?.dialogue?.visible || !touch.t10.unlocked) failures.push('controls / talk / audio');
if(!touch.t6.moved || touch.t6b.yawBefore===touch.t6b.yawAfter) failures.push('stick / drag');
if(touch.t2.before===touch.t2.after || touch.t3.before===touch.t3.after || touch.t4.countBefore===touch.t4.countAfter) failures.push('attack / dig / place');
if(touch.t7.blockBefore!==touch.t7.blockAfter || touch.t7.countBefore!==touch.t7.countAfter) failures.push('two fingers');
if(touch.t8.actionVsHotbarOverlap || touch.t8.actionVsStickOverlap || !Object.values(touch.rotation).every(Boolean)) failures.push('landscape / rotation');
if(failures.length) throw Error('QA failed: '+failures.join(', '));
