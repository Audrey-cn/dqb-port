// hud.js — portable HUD screen (real uGUI chrome + caller data).
//
// The extracted HUD prefab has no hotbar strip (see ui-lab/README.md) — the
// strip is synthesized at bottom-centre from the game's own chrome sprites
// plus the caller's item names/icons. Inputs are plain data; no fetches.

import {
  makeChrome, makeCtx, prepareHost, renderTree, ensureScopedStyles,
} from "../ugui.js";

const STYLES = `
.uilab-hud .lab-hotbar {
  position: absolute;
  display: flex;
  gap: 10px;
  z-index: 50;
}
.uilab-hud .lab-hotbar-slot {
  position: relative;
  display: flex;
  flex-direction: column;
  align-items: center;
}
.uilab-hud .lab-hotbar-frame {
  position: relative;
  background: rgba(12, 12, 18, 0.55);
}
.uilab-hud .lab-hotbar-icon {
  position: absolute;
  left: 50%;
  top: 50%;
  width: 48px;
  height: 48px;
  transform: translate(-50%, -50%);
  image-rendering: auto;
}
.uilab-hud .lab-hotbar-name {
  width: 106px;
  margin-top: 4px;
  font-size: 15px;
  line-height: 1.2;
  text-align: center;
  color: #fff;
  font-family: "Hiragino Kaku Gothic ProN", "Hiragino Sans", "Yu Gothic",
    "Noto Sans JP", "Meiryo", system-ui, sans-serif;
}
`;

/**
 * Create the HUD screen inside `host`.
 *
 * options:
 *   layout: screens.hud.root node tree (ui.json) — required
 *   hotbar: [{ itemId, iconUrl, name }] — the synthesized strip (icons fall
 *           back to the game's `ite_001` placeholder)
 *   sprites / spriteBase: chrome sprite table + URL prefix
 */
export function createHudScreen(host, options = {}) {
  ensureScopedStyles("hud", STYLES);
  prepareHost(host, "uilab-hud");

  const handle = {
    el: host,
    sheet: { width: 0, height: 0 },
    stats: { rendered: 0, inactiveSkipped: 0 },
    update: (next) => { Object.assign(options, next || {}); render(); },
    destroy: () => { host.replaceChildren(); },
  };
  render();
  return handle;

  function render() {
    host.replaceChildren();
    const ctx = makeCtx(options.sprites, options.spriteBase);
    handle.stats = ctx.stats;
    const { sheetW, sheetH } = renderTree(host, {
      root: options.layout,
      referenceResolution: [1920, 960],
      scaler: { kind: "expand" },
    }, ctx);
    handle.sheet = { width: sheetW, height: sheetH };
    populateHotbar(ctx, sheetW, sheetH);
  }

  function populateHotbar(ctx, rw, rh) {
    const chrome = makeChrome(ctx);
    const bar = document.createElement("div");
    bar.className = "lab-hotbar";
    const items = options.hotbar || [];
    const slotW = 100;
    const gap = 10;
    const barW = items.length * slotW + Math.max(0, items.length - 1) * gap;
    bar.style.left = `${(rw - barW) / 2}px`;
    bar.style.top = `${rh - 172}px`;
    bar.style.width = `${barW}px`;

    items.forEach((it) => {
      const slot = document.createElement("div");
      slot.className = "lab-hotbar-slot";
      slot.style.width = `${slotW}px`;
      const frame = chrome.sliceChrome("lab-hotbar-frame", "BS_Craft_Make_Window");
      frame.style.width = `${slotW}px`;
      frame.style.height = `${slotW}px`;
      frame.appendChild(it.iconUrl
        ? chrome.iconFromUrl(it.iconUrl, "lab-hotbar-icon")
        : chrome.iconPlaceholder("lab-hotbar-icon"));
      slot.appendChild(frame);
      const name = document.createElement("div");
      name.className = "lab-hotbar-name";
      name.textContent = it.name;
      slot.appendChild(name);
      bar.appendChild(slot);
    });
    host.appendChild(bar);
  }
}
