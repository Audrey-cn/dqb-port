// inventory.js — portable inventory screen (real uGUI cell chrome + caller data).
//
// Two views over the same data:
//   view="grid"  (default) 4-column grid of item cells + description window —
//     the engine-ready composition (see contract/ui/ENGINE-INTEGRATION.md);
//   view="wheel" the faithful authored selection wheel (`Icon_00` + 14 L/R
//     pairs in the `Select_Icon` tree) — requires `layout`.
//
// Inputs are plain data objects; the module never fetches.

import {
  buildNode, findNodeBy, makeChrome, makeCtx, phLegend, prepareHost,
  renderTree, setText, setTextPh, tmpPlain, ensureScopedStyles,
} from "../ugui.js";

const STYLES = `
.uilab-inv .lab-inv-grid {
  position: absolute;
  display: grid;
  grid-template-columns: repeat(4, 270px);
  gap: 8px;
}
.uilab-inv .lab-inv-cell { display: flex; align-items: center; gap: 10px; }
.uilab-inv .lab-inv-grid.narrow .lab-inv-cell {
  flex-direction: column;
  align-items: flex-start;
  gap: 4px;
}
.uilab-inv .lab-inv-grid.narrow .lab-inv-name { width: 100%; -webkit-line-clamp: 2; }
.uilab-inv .lab-inv-frame {
  position: relative;
  flex: none;
  background-size: 100% 100%;
  background-repeat: no-repeat;
}
.uilab-inv .lab-inv-icon,
.uilab-inv .lab-inv-wheel-icon {
  position: absolute;
  left: 50%;
  top: calc(50% - 2px);
  width: 72%;
  height: 72%;
  transform: translate(-50%, -50%);
  image-rendering: auto;
  object-fit: contain;
}
.uilab-inv .lab-inv-wheel-icon { width: 132px; height: 132px; }
.uilab-inv .lab-inv-count {
  position: absolute;
  left: 50%;
  bottom: 4px;
  transform: translateX(-50%);
  /* v2.1：×N 角标必须浮在选中发光圈之上（z 序裁切修复） */
  z-index: 2;
  font-family: var(--dq-font-console, "Hiragino Sans", "Noto Sans JP", system-ui, sans-serif);
  font-weight: 700;
  font-size: calc(22px * var(--text-boost, 1));
  line-height: 1.1;
  color: var(--dq-color-gold-bright, #ffe08a);
  text-shadow: 0 1px 2px rgba(0, 0, 0, 0.9);
  white-space: nowrap;
}
.uilab-inv .lab-inv-selected {
  position: absolute;
  inset: -8%;
  background-size: 100% 100% !important;
  pointer-events: none;
  z-index: 1;
}
.uilab-inv .lab-inv-name {
  font-family: var(--dq-font-console, "Hiragino Sans", "Noto Sans JP", system-ui, sans-serif);
  font-size: calc(26px * min(var(--text-boost, 1), 1.35));
  line-height: 1.25;
  color: #f4ecd8;
  text-shadow: 0 1px 3px rgba(0, 0, 0, 0.85);
  overflow: hidden;
  display: -webkit-box;
  -webkit-line-clamp: 2;
  -webkit-box-orient: vertical;
}
.uilab-inv .lab-inv-desc { position: absolute; }
.uilab-inv .lab-inv-actions {
  position: absolute;
  left: 16px;
  bottom: 12px;
  display: flex;
  gap: 10px;
  align-items: center;
}
.uilab-inv .lab-inv-action {
  min-width: 132px;
  height: 52px;
  padding: 0 18px;
  border-radius: 8px;
  /* v2.1：矢量主机按钮（深蓝渐变 + 金边令牌，取代 SP_Button70 压扁胶囊） */
  background: var(--dq-navy-btn);
  border: 1.5px solid rgba(230, 200, 114, 0.72);
  box-shadow: inset 0 1px 0 rgba(255, 255, 255, 0.18), 0 2px 6px rgba(0, 0, 0, 0.4);
  color: #fff6dc;
  font-family: var(--dq-font-console, "Hiragino Sans", "Noto Sans JP", system-ui, sans-serif);
  font-weight: 700;
  font-size: calc(20px * min(var(--text-boost, 1), 1.3));
  letter-spacing: 0.06em;
  cursor: pointer;
  pointer-events: auto;
  touch-action: manipulation;
}
.uilab-inv .lab-inv-action:not(:disabled):hover,
.uilab-inv .lab-inv-action:not(:disabled):focus-visible { filter: brightness(1.12); outline: none; }
.uilab-inv .lab-inv-action:not(:disabled):active { filter: brightness(0.94); }
.uilab-inv .lab-inv-action:disabled,
.uilab-inv .lab-inv-action.disabled {
  opacity: 0.5;
  cursor: not-allowed;
}
.uilab-inv .lab-inv-action:not(:disabled):hover { filter: brightness(1.15); }
.uilab-inv .lab-inv-desc-icon {
  position: absolute;
  left: 14px;
  top: 6px;
  width: 132px;
  height: 132px;
  object-fit: contain;
  image-rendering: auto;
}
`;

// The real inventory screen is a selection wheel: Icon_00 + Icon_01..14 x L/R
// (29 authored positions per row; 05..14 clamp at ±480 -> 11 distinct visible),
// in 3 rows (Center/Up1/Down1) = 87 cells. The grid view composes the same real
// cell chrome into a 4-column grid so ~24 items stay legible (adapted).

/**
 * Create the inventory screen inside `host`.
 *
 * options:
 *   slots:    [{ itemId, iconUrl, name, count }]  — required, rendered as-is
 *   detail:   { name, text, count, iconUrl }      — description window content
 *             (defaults to the selected slot's name/count/icon, empty text)
 *   selected: number (slot index, default 0)
 *   view:     "grid" | "wheel" (default "grid"; wheel needs `layout`)
 *   layout:   screens.inventory.root node tree (ui.json) — required for view="wheel"
 *   sprites:  ui.json sprite table (file -> record) — chrome 9-slice lookup
 *   spriteBase: URL prefix for those files (default "assets/sprites/")
 *   storePanels: show the warehouse/baggage fly-in panels (wheel view only)
 */
export function createInventoryScreen(host, options = {}) {
  ensureScopedStyles("inventory", STYLES);
  prepareHost(host, "uilab-inv");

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
    const view = options.view === "wheel" && options.layout ? "wheel" : "grid";
    let sheetW;
    let sheetH;
    if (view === "wheel") {
      const hide = new Set(options.storePanels ? [] : ["Select_Icon/AnimRoot/InventoryIcons"]);
      ({ sheetW, sheetH } = renderTree(host, {
        root: options.layout,
        referenceResolution: [1920, 1080],
        scaler: { kind: "fit" },
      }, ctx, { hidePaths: hide }));
      populateWheel(ctx);
    } else {
      ({ sheetW, sheetH } = renderGrid(ctx));
    }
    handle.sheet = { width: sheetW, height: sheetH };
    handle.view = view;
  }

  // ---- shared bits ----------------------------------------------------------

  function slots() {
    return options.slots || [];
  }

  function detailOf(sel) {
    const d = options.detail || {};
    return {
      name: d.name ?? (sel ? sel.name : ""),
      text: d.text ?? "",
      count: d.count ?? (sel ? sel.count : 0),
      iconUrl: d.iconUrl ?? (sel ? sel.iconUrl : ""),
    };
  }

  function fillDetail(ctx, sel, detail) {
    setText(ctx, "Select_Icon/CanvasDrag/ItemDescription/Window/TextName", detail.name);
    setText(ctx, "Select_Icon/CanvasDrag/ItemDescription/Window/TextDescription",
      detail.text ? tmpPlain(detail.text) : "");
    setTextPh(ctx, "Select_Icon/CanvasDrag/ItemDescription/Window/TextNumber", String(detail.count));
    return sel;
  }

  // ---- grid view -----------------------------------------------------------

  function renderGrid(ctx) {
    const chrome = makeChrome(ctx);
    const shown = slots();
    const selected = Math.max(0, Math.min(shown.length - 1, options.selected | 0));
    const sel = shown[selected] || null;
    const detail = detailOf(sel);
    const rows = Math.max(1, Math.ceil(shown.length / 4));
    // On narrow viewports the cell stacks (icon above, full-width name) so the
    // real ja names stay legible at 393px; wide viewports use icon+name side by side.
    const narrow = window.innerWidth < 700;
    const cellW = 270;
    const cellH = narrow ? 185 : 110;
    const gapX = 8;
    const gapY = 8;
    const gridW = 4 * cellW + 3 * gapX;
    const descH = 233;
    const sheetW = gridW + 40;
    const sheetH = 20 + rows * (cellH + gapY) + 12 + descH + 20;
    host.style.width = `${sheetW}px`;
    host.style.height = `${sheetH}px`;

    const grid = document.createElement("div");
    grid.className = `lab-inv-grid${narrow ? " narrow" : ""}`;
    grid.style.left = "20px";
    grid.style.top = "20px";
    grid.style.width = `${gridW}px`;
    shown.forEach((item, i) => grid.appendChild(
      makeCell(ctx, chrome, item, i === selected, cellW, cellH, narrow ? 100 : 110),
    ));
    host.appendChild(grid);

    // Selected item's description window: real Craft_Frame_item chrome + the
    // window's authored child rects (text placement is exact uGUI math).
    const desc = document.createElement("div");
    desc.className = "lab-inv-desc";
    desc.style.left = "20px";
    desc.style.top = `${20 + rows * (cellH + gapY) + 12}px`;
    desc.style.width = "1120px";
    desc.style.height = `${descH}px`;
    const frame = chrome.sliceChrome("lab-inv-desc-frame", "Craft_Frame_item");
    frame.style.position = "absolute";
    frame.style.inset = "0";
    desc.appendChild(frame);

    const winNode = options.layout && findNodeBy(options.layout, (n) => n.name === "Window" &&
      n.path === "Select_Icon/CanvasDrag/ItemDescription/Window");
    if (winNode) {
      for (const child of winNode.children || []) {
        buildNode(child, desc, { w: 1120, h: descH, pivot: [0.5, 0.5] }, 1, ctx);
      }
    }
    if (sel) {
      fillDetail(ctx, sel, detail);
      const iconSlot = chrome.iconFromUrl(detail.iconUrl, "lab-inv-desc-icon");
      desc.appendChild(iconSlot);
    }
    appendActions(ctx, chrome, desc);
    host.appendChild(desc);
    const legend = phLegend();
    legend.style.position = "absolute";
    legend.style.right = "24px";
    legend.style.bottom = "10px";
    host.appendChild(legend);
    return { sheetW, sheetH };
  }

  // W10b: minimal action row. Each entry is
  // { label, enabled, hint, onClick }; a missing entry hides that button.
  // Disabled buttons keep the real chrome, expose aria-disabled and carry the
  // explanation in their `title`.
  function appendActions(ctx, chrome, parent) {
    const actions = options.actions;
    if (!actions) return;
    const row = document.createElement("div");
    row.className = "lab-inv-actions";
    for (const [kind, spec] of Object.entries(actions)) {
      if (!spec) continue;
      const button = document.createElement("button");
      button.className = "lab-inv-action";
      button.type = "button";
      button.dataset.invAction = kind;
      // v2.1：SP_Button70 边图胶囊废除 → 同套矢量主机按钮（.lab-inv-action CSS）。
      const enabled = spec.enabled !== false;
      button.disabled = !enabled;
      if (!enabled) button.classList.add("disabled");
      button.title = spec.hint || "";
      button.setAttribute("aria-label", spec.hint ? `${spec.label}: ${spec.hint}` : spec.label);
      button.append(document.createTextNode(spec.label));
      if (enabled && typeof spec.onClick === "function") {
        button.addEventListener("click", () => spec.onClick());
      }
      row.appendChild(button);
    }
    parent.appendChild(row);
  }

  function makeCell(ctx, chrome, item, selected, cellW, cellH, frameSize) {    const cell = document.createElement("div");
    cell.className = "lab-inv-cell";
    cell.style.width = `${cellW}px`;
    cell.style.height = `${cellH}px`;

    const frame = document.createElement("div");
    frame.className = "lab-inv-frame";
    frame.style.width = `${frameSize}px`;
    frame.style.height = `${frameSize}px`;
    const frameRec = chrome.byName("BS_Item_Nomal");
    if (frameRec) {
      frame.style.backgroundImage = `url("${ctx.spriteBase}${frameRec.file}")`;
    }
    frame.appendChild(chrome.iconFromUrl(item.iconUrl, "lab-inv-icon"));
    const count = document.createElement("div");
    count.className = "lab-ph lab-inv-count";
    count.dataset.placeholder = "true";
    count.textContent = `×${item.count}`;
    frame.appendChild(count);
    if (selected) frame.appendChild(chrome.spriteImage("lab-inv-selected", "BS_Item_Selected"));
    cell.appendChild(frame);
    const name = document.createElement("div");
    name.className = "lab-inv-name";
    name.textContent = item.name;
    cell.appendChild(name);
    return cell;
  }

  // ---- wheel view ----------------------------------------------------------

  function populateWheel(ctx) {
    const chrome = makeChrome(ctx);
    const shown = slots().slice(0, 29);
    const order = ["Icon_00"];
    for (let i = 1; i <= 14; i += 1) {
      const n = String(i).padStart(2, "0");
      order.push(`Icon_${n}L`, `Icon_${n}R`);
    }
    const rowPath = "Select_Icon/AnimRoot/InventoryRoot/Center";
    order.forEach((slotName, i) => {
      const cellPath = `${rowPath}/${slotName}`;
      const item = shown[i];
      if (!item) {
        // empty wheel slots keep their chrome but not the authored '9999+' text
        setText(ctx, `${cellPath}/NumberCount`, "");
        return;
      }
      const bg = ctx.nodes.get(`${cellPath}/BG`);
      if (bg) bg.appendChild(chrome.iconFromUrl(item.iconUrl, "lab-inv-wheel-icon"));
      setText(ctx, `${cellPath}/NumberCount`, `×${item.count}`);
      const count = ctx.nodes.get(`${cellPath}/NumberCount`);
      if (count) count.classList.add("lab-ph");
    });

    const selected = Math.max(0, Math.min(shown.length - 1, options.selected | 0));
    const sel = shown[selected] || null;
    if (sel) {
      const detail = detailOf(sel);
      setText(ctx, "Select_Icon/AnimRoot/InventoryRoot/Item_Name/Text", detail.name);
      fillDetail(ctx, sel, detail);
      const win = ctx.nodes.get("Select_Icon/CanvasDrag/ItemDescription/Window");
      if (win) {
        const img = chrome.iconFromUrl(detail.iconUrl, "lab-inv-desc-icon");
        img.style.left = "14px";
        img.style.top = "6px";
        img.style.width = "132px";
        img.style.height = "132px";
        win.appendChild(img);
      }
    }
    const legend = phLegend();
    legend.style.position = "absolute";
    legend.style.right = "24px";
    legend.style.top = "24px";
    host.appendChild(legend);
  }
}
