// demo.js — standalone driver for the ui-lab pages (index.html).
//
// This is the ONLY part of the screen stack that fetches: it loads the ingest
// payloads, maps them onto the plain data objects the screen modules accept,
// and owns the letterbox shell + dev bar. The screen modules themselves are
// fetch-free and engine-vendable (contract/ui/ENGINE-INTEGRATION.md).

import { parseClock, sheetScale } from "../ugui.js";
import { createCraftScreen } from "./craft.js";
import { createDialogScreen } from "./dialog.js";
import { createHudScreen } from "./hud.js";
import { createInventoryScreen } from "./inventory.js";
import { createMapTimeScreen } from "./map-time.js";

const SCREENS = ["hud", "dialog", "craft", "inventory", "map_time"];

// Per-screen CanvasScaler emulation (mirrors ui.json's scaler kinds).
const SCALERS = {
  hud: { kind: "expand" },
  dialog: { kind: "worldspace" },
  craft: { kind: "match", match: 1 },
  inventory: { kind: "fit" },
  map_time: { kind: "fit" },
};

export function mountDemo() {
  const params = new URLSearchParams(location.search);
  const screenName = SCREENS.includes(params.get("screen")) ? params.get("screen") : "hud";

  // QA flags (see README): inventory slot count + view, map_time clock, popups.
  const invSlots = Math.max(1, Math.min(24, parseInt(params.get("slots") || "24", 10) || 24));
  const invView = params.get("view") === "wheel" ? "wheel" : "grid";
  const mapDay = Math.max(1, parseInt(params.get("day") || "1", 10) || 1);
  const mapTime = parseClock(params.get("time") || "06:00");
  const showStore = params.get("store") === "1";
  const showMonsters = Boolean(params.get("mon"));

  const stage = document.getElementById("stage");
  const devStats = document.getElementById("dev-stats");
  let sheet = [0, 0];
  let scalerSpec = SCALERS[screenName] || { kind: "expand" };

  boot();

  async function boot() {
    let ui;
    let recipes;
    let items;
    let maptime;
    try {
      [ui, recipes, items, maptime] = await Promise.all([
        fetch("assets/ui.json").then((r) => r.json()),
        fetch("assets/recipes.json").then((r) => r.json()),
        fetch("assets/items.json").then((r) => r.json()),
        fetch("assets/maptime.json").then((r) => r.json()),
      ]);
    } catch (err) {
      devStats.textContent = `failed to load payloads: ${err}`;
      return;
    }

    const assets = { sprites: ui.sprites, spriteBase: "assets/sprites/" };
    let handle = null;
    let suffix = "";

    if (screenName === "hud") {
      handle = createHudScreen(stage, {
        ...assets,
        layout: ui.screens.hud.root,
        hotbar: (ui.hotbar?.items || []).map((it) => ({ itemId: it.id, iconUrl: null, name: it.ja })),
      });
    } else if (screenName === "dialog") {
      handle = createDialogScreen(stage, { ...assets, layout: ui.screens.dialog.root });
    } else if (screenName === "craft") {
      handle = createCraftScreen(stage, {
        ...assets,
        layout: ui.screens.craft.root,
        recipes: recipes.recipes || [],
        showMonsters,
      });
    } else if (screenName === "inventory") {
      const all = (items.items || []).map((it) => ({
        itemId: it.id,
        iconUrl: `assets/${it.icon}`,
        name: it.ja,
        count: it.count,
        description: it.description,
      }));
      const shown = all.slice(0, invSlots);
      const sel = shown[0] || null;
      handle = createInventoryScreen(stage, {
        ...assets,
        layout: ui.screens.inventory.root,
        slots: shown.map(({ description, ...slot }) => slot),
        detail: sel
          ? { name: sel.name, text: sel.description || "", count: sel.count, iconUrl: sel.iconUrl }
          : null,
        selected: 0,
        view: invView,
        storePanels: showStore,
      });
      suffix = ` · ${invView} ${invSlots} slots`;
    } else if (screenName === "map_time") {
      handle = createMapTimeScreen(stage, {
        ...assets,
        layout: ui.screens.map_time.root,
        mapTime: {
          day: mapDay,
          time: mapTime.label,
          regionName: maptime.region ? maptime.region.ja : null,
          quests: (maptime.quests || []).map((q) => ({ id: q.id, name: q.ja })),
        },
      });
      suffix = ` · day ${mapDay} ${mapTime.label}`;
    }

    if (!handle) return;
    sheet = [handle.sheet.width, handle.sheet.height];
    stage.dataset.screen = screenName;
    fitStage();
    devStats.textContent =
      `${screenName}: nodes ${handle.stats.rendered} rendered, ` +
      `${handle.stats.inactiveSkipped} inactive skipped · sheet ${sheet[0]}×${sheet[1]}${suffix}`;
    window.addEventListener("resize", fitStage);
  }

  function fitStage() {
    const [rw, rh] = sheet[0] > 0 ? sheet : [1, 1];
    const scale = sheetScale(scalerSpec, rw, rh, window.innerWidth, window.innerHeight);
    // Legibility floor for text: authored/synthesized sizes track the sheet
    // scale, so boost both on narrow viewports (documented adaptation).
    stage.style.setProperty("--text-boost", window.innerWidth < 700 ? "1.7" : "1");
    stage.style.transform = `translate(-50%, -50%) scale(${scale})`;
    stage.style.setProperty("--fit-scale", String(scale));
  }
}
