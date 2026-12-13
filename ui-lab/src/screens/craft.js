// craft.js — portable craft screen (real craft-window chrome + caller data).
//
// The authored list/material/description slots are runtime-populated in the
// real game (empty placeholders) — this module fills them from the caller's
// recipe list. Inputs are plain data; no fetches.

import {
  makeChrome, makeCtx, prepareHost, renderTree, setText, tmpPlain,
  ensureScopedStyles,
} from "../ugui.js";

const STYLES = `
.uilab-craft .lab-cells {
  position: absolute;
  display: grid;
  grid-template-columns: repeat(4, 1fr);
  grid-template-rows: repeat(2, 1fr);
  gap: 6px;
  overflow: hidden;
  z-index: 3;
}
.uilab-craft .lab-cell {
  background: rgba(18, 18, 26, 0.55);
  border: 1px solid rgba(255, 255, 255, 0.18);
  border-radius: 6px;
  padding: 6px 8px;
  overflow: hidden;
  font-family: "Hiragino Kaku Gothic ProN", "Hiragino Sans", "Yu Gothic",
    "Noto Sans JP", "Meiryo", system-ui, sans-serif;
}
.uilab-craft .lab-cell-head { display: flex; align-items: center; gap: 8px; }
.uilab-craft .lab-cell-icon { width: 44px; height: 44px; flex: none; }
.uilab-craft .lab-cell-name {
  font-size: 25px;
  font-weight: 700;
  line-height: 1.15;
  color: #fff;
}
.uilab-craft .lab-cell-mats {
  margin-top: 4px;
  font-size: 17px;
  line-height: 1.3;
  color: rgba(255, 255, 255, 0.92);
}
.uilab-craft .lab-mat-icon {
  position: absolute;
  left: 5px;
  top: 5px;
  width: 50px;
  height: 50px;
}
`;

/**
 * Create the craft screen inside `host`.
 *
 * options:
 *   layout: screens.craft.root node tree (ui.json) — required
 *   recipes: [{ product: { ja, count, description }, materials: [{ ja, count }] }]
 *            — first recipe drives the description + material rows
 *   showMonsters: show the drop-monster popup (default false)
 *   sprites / spriteBase: chrome sprite table + URL prefix
 */
export function createCraftScreen(host, options = {}) {
  ensureScopedStyles("craft", STYLES);
  prepareHost(host, "uilab-craft");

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
      referenceResolution: [1920, 1080],
      scaler: { kind: "match", match: 1 },
    }, ctx);
    handle.sheet = { width: sheetW, height: sheetH };
    populate(ctx);
  }

  function populate(ctx) {
    const chrome = makeChrome(ctx);
    const recs = options.recipes || [];
    if (!recs.length) return;

    // --- recipe grid inside the craft list frame ----------------------------
    const listDiv = ctx.nodes.get("BS_Craft/Base/ListWindow/CraftWindowList");
    if (listDiv) {
      const cells = document.createElement("div");
      cells.className = "lab-cells";
      // frame interior of BS_Craft_Window (border 16,184,15,178 on a 1120x700 rect)
      cells.style.left = "16px";
      cells.style.top = "178px";
      cells.style.width = "1089px";
      cells.style.height = "338px";
      recs.forEach((r) => cells.appendChild(makeRecipeCell(chrome, r)));
      listDiv.appendChild(cells);

      // authored selection cursor is runtime-moved; park it on the first cell
      const cursor = ctx.nodes.get("BS_Craft/Base/ListWindow/CraftWindowList/IconListBase/IconList/Cursor");
      if (cursor) {
        cells.appendChild(cursor);
        cursor.style.left = "64px";
        cursor.style.top = "10px";
        cursor.style.zIndex = "5";
      }
    }

    // --- material rows (recipe 0) ------------------------------------------
    const mats = recs[0].materials || [];
    for (let i = 0; i < 6; i += 1) {
      const rowPath = `BS_Craft/Base/CreateWindow/Materials/BS_CraftMaterial${i}`;
      const row = ctx.nodes.get(rowPath);
      if (!row) continue;
      if (i < mats.length) {
        setText(ctx, `${rowPath}/Name`, mats[i].ja);
        setText(ctx, `${rowPath}/NumberRequire`, String(mats[i].count));
        setText(ctx, `${rowPath}/NumberCount`, String(mats[i].count)); // possessed stand-in
        const win = ctx.nodes.get(`${rowPath}/Window`);
        if (win) win.appendChild(chrome.iconPlaceholder("lab-mat-icon"));
      } else {
        row.style.display = "none";
      }
    }

    // --- description window (recipe 0) -------------------------------------
    const p = recs[0].product || {};
    const dPath = "BS_Craft/Base/DescriptionWindow/DescriptionAnchor/Description/Window";
    setText(ctx, `${dPath}/TextName`, p.ja || "");
    setText(ctx, `${dPath}/TextDescription`,
      p.description ? tmpPlain(p.description) : materialsSummary(recs[0]));
    setText(ctx, `${dPath}/TextNumber`, "0"); // owned-count stand-in (no inventory state)

    // --- craft quantity drum: stand-in value -------------------------------
    setText(ctx, "BS_Craft/Base/CreateWindow/CountDrum/NumberCount", String(p.count ?? 1));

    // --- drop-monster popup: animator-driven modal of runtime placeholders ---
    // It sits dead-centre over the recipe grid; hidden unless requested.
    if (!options.showMonsters) {
      const mon = ctx.nodes.get("BS_Craft/MonController");
      if (mon) mon.style.display = "none";
    }
  }

  function materialsSummary(r) {
    return (r.materials || []).map((m) => `${m.ja} ×${m.count}`).join("、");
  }

  function makeRecipeCell(chrome, r) {
    const cell = document.createElement("div");
    cell.className = "lab-cell";
    const head = document.createElement("div");
    head.className = "lab-cell-head";
    head.appendChild(chrome.iconPlaceholder("lab-cell-icon"));
    const name = document.createElement("div");
    name.className = "lab-cell-name";
    name.textContent = `${r.product.ja} ×${r.product.count}`;
    head.appendChild(name);
    cell.appendChild(head);
    const mats = document.createElement("div");
    mats.className = "lab-cell-mats";
    (r.materials || []).forEach((m) => {
      const line = document.createElement("div");
      line.textContent = `${m.ja} ×${m.count}`;
      mats.appendChild(line);
    });
    cell.appendChild(mats);
    return cell;
  }
}
