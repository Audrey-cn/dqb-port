// ugui.js — shared uGUI->DOM core for the portable screen modules.
//
// Pure layout math + a thin DOM renderer for the trimmed RectTransform trees
// produced by ui-lab/scripts/ingest.py (assets/ui.json), plus sprite/chrome
// helpers and the scoped base styles. No fetches: the caller supplies layout
// trees, sprite tables and data objects (see contract/ui/ENGINE-INTEGRATION.md).
//
// Mapping (uGUI -> CSS):
//   anchorMin/Max + anchoredPosition + sizeDelta + pivot -> absolute box in
//     parent-rect space (y flipped for CSS)
//   localScale + rotation(quaternion) -> transform + transform-origin at pivot
//   Image Sliced + sprite.border -> CSS border-image; Simple -> background
//   Image.color -> opacity (alpha); rgb multiply via CSS mask tint
//   CanvasGroup.alpha -> opacity cascade; Canvas.overrideSorting -> z-index
//
// Scoping: every rule this file injects is scoped under the `.uilab-ugui`
// class (added to the host element by the screen modules). Screens never emit
// global selectors.

const CORE_STYLE_ID = "data-uilab-core";

// ---------------------------------------------------------------- pure math

export function layoutBox(node, parentW, parentH) {
  const r = node.rect;
  const [amnX, amnY] = r.anchorMin;
  const [amxX, amxY] = r.anchorMax;
  const [pvX, pvY] = r.pivot;
  const [sdX, sdY] = r.sizeDelta;
  const [apX, apY] = r.anchoredPosition;
  const xMin = amnX * parentW + apX - pvX * sdX;
  const xMax = amxX * parentW + apX + (1 - pvX) * sdX;
  const yMin = amnY * parentH + apY - pvY * sdY;
  const yMax = amxY * parentH + apY + (1 - pvY) * sdY;
  return { left: xMin, top: parentH - yMax, width: xMax - xMin, height: yMax - yMin };
}

// quaternion (x, y, z, w) -> z-rotation in degrees + axis flips (x/y 180°)
export function quatToCss(q) {
  if (!q) return { deg: 0, flipX: false, flipY: false };
  const [x, y, z, w] = q;
  const near = (a, b) => Math.abs(a - b) < 1e-3;
  if (Math.abs(w) < 1e-3 && Math.abs(z) < 1e-3 && near(Math.abs(x), 1) && near(Math.abs(y), 1)) {
    return { deg: 0, flipX: true, flipY: true };
  }
  if (Math.abs(w) < 1e-3 && Math.abs(z) < 1e-3 && near(Math.abs(y), 1)) {
    return { deg: 0, flipX: true, flipY: false };
  }
  if (Math.abs(w) < 1e-3 && Math.abs(z) < 1e-3 && near(Math.abs(x), 1)) {
    return { deg: 0, flipX: false, flipY: true };
  }
  return { deg: (2 * Math.atan2(z, w) * 180) / Math.PI, flipX: false, flipY: false };
}

/** Absolute bounds of visible content (sprite/text nodes) in root-box CSS space. */
export function measureBounds(root, hidePaths = new Set()) {
  const out = { minX: Infinity, minY: Infinity, maxX: -Infinity, maxY: -Infinity };
  // The renderer places the root at its sizeDelta box, so measure children
  // relative to that box — not the root's own authored anchors.
  const rootW = (root.rect && root.rect.sizeDelta[0]) || 100;
  const rootH = (root.rect && root.rect.sizeDelta[1]) || 100;
  if (root.sprite || root.text) {
    out.minX = 0; out.minY = 0;
    out.maxX = rootW; out.maxY = rootH;
  }
  for (const child of root.children || []) {
    walk(child, rootW, rootH, (root.rect && root.rect.pivot) || [0.5, 0.5], 0, 0, 1);
  }
  if (!isFinite(out.minX)) {
    out.minX = 0; out.minY = 0;
    out.maxX = rootW; out.maxY = rootH;
  }
  return out;

  function walk(node, parentW, parentH, parentPivot, ox, oy, alpha) {
    if (node.active === false) return;
    if (node.path && hidePaths.has(node.path)) return;
    const ga = alpha * ((node.canvasGroup && node.canvasGroup.alpha) != null ? node.canvasGroup.alpha : 1);
    if (ga <= 0.001) return; // invisible (e.g. popups authored at CG 0)
    let box;
    if (node.transformOnly) {
      const px = parentPivot[0] * parentW;
      const py = (1 - parentPivot[1]) * parentH;
      box = { left: ox + px + node.localPosition[0], top: oy + py - node.localPosition[1], width: 0, height: 0 };
    } else if (node.rect) {
      const b = layoutBox(node, parentW, parentH);
      box = { left: ox + b.left, top: oy + b.top, width: b.width, height: b.height };
    } else {
      box = { left: ox, top: oy, width: 0, height: 0 };
    }
    if (node.sprite || node.text) {
      out.minX = Math.min(out.minX, box.left);
      out.minY = Math.min(out.minY, box.top);
      out.maxX = Math.max(out.maxX, box.left + box.width);
      out.maxY = Math.max(out.maxY, box.top + box.height);
    }
    const pivot = (node.rect && node.rect.pivot) || parentPivot;
    for (const child of node.children || []) {
      walk(child, box.width, box.height, pivot, box.left, box.top, ga);
    }
  }
}

/**
 * CanvasScaler emulation (pure): the scale factor for a reference sheet inside
 * a viewport. `expand` = min axis; `match` = Unity's log-base lerp; everything
 * else (worldspace / fit sheets) fits with min.
 */
export function sheetScale(spec, sheetW, sheetH, vw, vh) {
  const sx = vw / sheetW;
  const sy = vh / sheetH;
  if (spec && spec.kind === "match") {
    const m = spec.match ?? 0;
    return Math.exp(Math.log(sx) * (1 - m) + Math.log(sy) * m);
  }
  return Math.min(sx, sy);
}

/** Parse "HH:MM" -> { h, m, label } (defaults 06:00). */
export function parseClock(value) {
  const m = /^(\d{1,2}):(\d{2})$/.exec(String(value).trim());
  if (!m) return { h: 6, m: 0, label: "06:00" };
  const h = Math.max(0, Math.min(23, parseInt(m[1], 10)));
  const min = Math.max(0, Math.min(59, parseInt(m[2], 10)));
  return { h, m: min, label: `${String(h).padStart(2, "0")}:${String(min).padStart(2, "0")}` };
}

// TMP rich text is not reproduced: <br> becomes a line break, tags are stripped.
export function tmpPlain(s) {
  return String(s)
    .replace(/<br\s*\/?\s*>/gi, "\n")
    .replace(/<[^>]*>/g, "");
}

// ---------------------------------------------------------------- render ctx

/**
 * Build a render context. `sprites` is the ui.json sprite table
 * (file -> {name, border, w, h, ...}); `spriteBase` is the URL prefix the
 * caller serves those files from.
 */
export function makeCtx(sprites, spriteBase = "assets/sprites/") {
  const map = new Map();
  for (const [file, rec] of Object.entries(sprites || {})) {
    map.set(file, { ...rec, file });
  }
  return {
    nodes: new Map(), // node path -> div
    sprites: map, // sprite file -> record
    spriteBase: spriteBase.endsWith("/") ? spriteBase : `${spriteBase}/`,
    stats: { rendered: 0, inactiveSkipped: 0 },
  };
}

// ---------------------------------------------------------------- renderer

/**
 * Render a screen's node tree into `host` (which is sized to the returned
 * sheet). Overlay canvases are driven to the full sheet by the CanvasScaler;
 * world-space roots keep their authored rect at `scaler.pixelsPerUnit`;
 * `fit` screens place the root so the tree's visible bounds land on a
 * tightly-fitted sheet at unit scale.
 */
export function renderTree(host, cfg, ctx, opts = {}) {
  const root = cfg.root;
  const scaler = cfg.scaler || { kind: "expand" };
  const [refW, refH] = cfg.referenceResolution;
  let sheetW = refW;
  let sheetH = refH;
  const ropts = { isRoot: true };

  if (scaler.kind === "worldspace") {
    ropts.rootScale = scaler.pixelsPerUnit || 1;
  } else if (scaler.kind === "fit") {
    const hide = opts.hidePaths || new Set();
    const bounds = measureBounds(root, hide);
    const margin = opts.margin ?? 24;
    const extra = opts.extraWidth || 0;
    const minH = opts.minSheetHeight || 0;
    const rootW = (root.rect && root.rect.sizeDelta[0]) || 100;
    const rootH = (root.rect && root.rect.sizeDelta[1]) || 100;
    sheetW = Math.ceil(bounds.maxX - bounds.minX + margin * 2 + extra);
    sheetH = Math.ceil(Math.max(bounds.maxY - bounds.minY, minH) + margin * 2);
    ropts.boxOverride = {
      left: margin - bounds.minX,
      top: margin - bounds.minY,
      width: rootW,
      height: rootH,
    };
    ropts.rootScale = 1;
  } else {
    ropts.boxOverride = { left: 0, top: 0, width: sheetW, height: sheetH };
    ropts.rootScale = 1;
  }

  host.style.width = `${sheetW}px`;
  host.style.height = `${sheetH}px`;
  buildNode(root, host, { w: sheetW, h: sheetH, pivot: [0.5, 0.5] }, 1, ctx, ropts);
  return { sheetW, sheetH };
}

export function buildNode(node, parentEl, pctx, groupAlpha, ctx, opts = {}) {
  if (node.active === false) {
    ctx.stats.inactiveSkipped += countNodes(node);
    return null;
  }
  const div = document.createElement("div");
  div.className = "ug-node";
  div.dataset.name = node.name || "";
  if (node.path) {
    div.dataset.path = node.path;
    ctx.nodes.set(node.path, div);
  }

  let box;
  if (opts.boxOverride) {
    box = opts.boxOverride;
  } else if (node.transformOnly) {
    // plain Transform: zero-size parent rect at localPosition (see README)
    const px = pctx.pivot[0] * pctx.w;
    const py = (1 - pctx.pivot[1]) * pctx.h;
    box = {
      left: px + node.localPosition[0],
      top: py - node.localPosition[1],
      width: 0,
      height: 0,
    };
  } else if (node.rect) {
    box = layoutBox(node, pctx.w, pctx.h);
  } else {
    box = { left: 0, top: 0, width: 0, height: 0 };
  }

  div.style.left = `${box.left}px`;
  div.style.top = `${box.top}px`;
  div.style.width = `${box.width}px`;
  div.style.height = `${box.height}px`;

  // rotation / scale around pivot (root canvases are scaler-driven -> identity)
  const r = node.rect;
  let scale = opts.rootScale != null ? [opts.rootScale, opts.rootScale, 1] : (r && r.localScale) || [1, 1, 1];
  if (opts.isRoot) scale = [scale[0] || 1, scale[1] || 1, 1];
  const rot = quatToCss(r && r.rotation);
  const sx = (scale[0] == null ? 1 : scale[0]) * (rot.flipX ? -1 : 1);
  const sy = (scale[1] == null ? 1 : scale[1]) * (rot.flipY ? -1 : 1);
  if (rot.deg !== 0 || sx !== 1 || sy !== 1) {
    div.style.transform = `rotate(${rot.deg}deg) scale(${sx}, ${sy})`;
    if (r && r.pivot) {
      div.style.transformOrigin = `${r.pivot[0] * 100}% ${(1 - r.pivot[1]) * 100}%`;
    }
  }

  if (node.canvas && node.canvas.overrideSorting && node.canvas.sortingOrder != null) {
    div.style.zIndex = String(Math.trunc(node.canvas.sortingOrder));
  }

  const ga = groupAlpha * ((node.canvasGroup && node.canvasGroup.alpha) != null ? node.canvasGroup.alpha : 1);

  if (node.sprite) addSpriteLayer(div, node, ga, ctx);
  if (node.text) addTextLayer(div, node, ga);

  parentEl.appendChild(div);
  ctx.stats.rendered += 1;

  const kids = node.children || [];
  const cctx = { w: box.width, h: box.height, pivot: (r && r.pivot) || [0.5, 0.5] };
  for (const child of kids) buildNode(child, div, cctx, ga, ctx);
  return div;
}

function countNodes(node) {
  let n = 1;
  for (const c of node.children || []) n += countNodes(c);
  return n;
}

function addSpriteLayer(div, node, ga, ctx) {
  const sp = ctx.sprites.get(node.sprite.file) || {};
  const img = node.image || {};
  const col = img.color || [1, 1, 1, 1];
  const layer = document.createElement("div");
  layer.className = "ug-sprite";
  const url = `${ctx.spriteBase}${node.sprite.file}`;
  const border = (node.sprite.border || [0, 0, 0, 0]).map((v) => v || 0);
  const [bl, bb, br, bt] = border;
  const sliced = img.typeName === "Sliced" && bl + bb + br + bt > 0;

  if (sliced) {
    layer.classList.add("sliced");
    layer.style.borderStyle = "solid";
    layer.style.borderWidth = `${bt}px ${br}px ${bb}px ${bl}px`;
    layer.style.borderImageSource = `url("${url}")`;
    layer.style.borderImageSlice = `${bt} ${br} ${bb} ${bl}${img.fillCenter === false ? "" : " fill"}`;
    layer.style.borderImageWidth = `${bt}px ${br}px ${bb}px ${bl}px`;
    layer.style.borderImageRepeat = "stretch";
    // rgb tint on 9-slice is not reproduced (alpha is) — see README
  } else if (img.typeName === "Tiled") {
    const w = sp.w || 0;
    const h = sp.h || 0;
    layer.style.backgroundImage = `url("${url}")`;
    layer.style.backgroundSize = `${w}px ${h}px`;
    layer.style.backgroundRepeat = "repeat";
    applyTintIfAny(layer, url, col, `${w}px ${h}px`);
  } else {
    const size = img.preserveAspect ? "contain" : "100% 100%";
    layer.style.backgroundImage = `url("${url}")`;
    layer.style.backgroundSize = size;
    layer.style.backgroundPosition = "center";
    layer.style.backgroundRepeat = "no-repeat";
    applyTintIfAny(layer, url, col, size);
  }
  layer.style.opacity = String(Math.max(0, ga * (col[3] == null ? 1 : col[3])));
  div.appendChild(layer);
}

function applyTintIfAny(layer, url, col, size) {
  const rgb = [col[0] == null ? 1 : col[0], col[1] == null ? 1 : col[1], col[2] == null ? 1 : col[2]];
  if (Math.abs(rgb[0] - 1) < 1e-3 && Math.abs(rgb[1] - 1) < 1e-3 && Math.abs(rgb[2] - 1) < 1e-3) return;
  layer.style.backgroundImage = "none";
  layer.style.backgroundColor = `rgba(${Math.round(rgb[0] * 255)}, ${Math.round(rgb[1] * 255)}, ${Math.round(rgb[2] * 255)}, 1)`;
  const mask = `url("${url}")`;
  layer.style.webkitMaskImage = mask;
  layer.style.maskImage = mask;
  layer.style.webkitMaskSize = size;
  layer.style.maskSize = size;
  layer.style.webkitMaskRepeat = "no-repeat";
  layer.style.maskRepeat = "no-repeat";
  layer.style.webkitMaskPosition = "center";
  layer.style.maskPosition = "center";
}

function addTextLayer(div, node, ga) {
  const t = node.text;
  const tc = t.color || [1, 1, 1, 1];
  const layer = document.createElement("div");
  layer.className = "ug-text";
  // --text-boost keeps text legible when the sheet scales down on phones.
  layer.style.fontSize = `calc(${t.fontSize || 24}px * var(--text-boost, 1))`;
  layer.style.color = `rgba(${Math.round((tc[0] == null ? 1 : tc[0]) * 255)}, ${Math.round(
    (tc[1] == null ? 1 : tc[1]) * 255
  )}, ${Math.round((tc[2] == null ? 1 : tc[2]) * 255)}, 1)`;
  const h = (t.alignment && t.alignment.horizontalName) || "Left";
  const v = (t.alignment && t.alignment.verticalName) || "Top";
  layer.style.justifyContent = h === "Center" ? "center" : h === "Right" ? "flex-end" : "flex-start";
  layer.style.alignItems = v === "Middle" ? "center" : v === "Bottom" ? "flex-end" : "flex-start";
  layer.style.textAlign = h.toLowerCase();
  layer.style.whiteSpace = t.wordWrapping ? "pre-line" : "pre";
  const styleBits = t.fontStyle || 0;
  if ((styleBits & 1) !== 0) layer.style.fontWeight = "700";
  if ((styleBits & 2) !== 0) layer.style.fontStyle = "italic";
  if ((styleBits & 4) !== 0) layer.style.textDecoration = "underline";
  layer.textContent = tmpPlain(t.str || "");
  layer.style.opacity = String(Math.max(0, ga * (tc[3] == null ? 1 : tc[3])));
  div.appendChild(layer);
}

// ---------------------------------------------------------------- node ops

export function setText(ctx, path, str) {
  const div = ctx.nodes.get(path);
  if (!div) return;
  const layer = div.querySelector(".ug-text");
  if (layer) layer.textContent = str;
}

/** setText + explicit placeholder marking (stand-in data). */
export function setTextPh(ctx, path, str) {
  setText(ctx, path, str);
  const div = ctx.nodes.get(path);
  if (div) div.classList.add("lab-ph");
}

export function findNodeBy(node, pred) {
  if (pred(node)) return node;
  for (const child of node.children || []) {
    const hit = findNodeBy(child, pred);
    if (hit) return hit;
  }
  return null;
}

/** Node box in root-rect CSS space (sums the layout-box chain from the divs). */
export function absBox(ctx, path) {
  const parts = path.split("/");
  let left = 0;
  let top = 0;
  for (let i = 1; i < parts.length; i += 1) {
    const el = ctx.nodes.get(parts.slice(0, i + 1).join("/"));
    if (!el) return null;
    const w = parseFloat(el.style.width) || 0;
    const h = parseFloat(el.style.height) || 0;
    const l = parseFloat(el.style.left) || 0;
    const t = parseFloat(el.style.top) || 0;
    if (i === parts.length - 1) {
      return { left: left + l, top: top + t, w, h, parentLeft: left, parentTop: top };
    }
    left += l;
    top += t;
  }
  return null;
}

/** Move a node (by path) so its centre lands at (x, y) in root-rect space. */
export function placeCenteredAt(ctx, path, x, y) {
  const box = absBox(ctx, path);
  const el = ctx.nodes.get(path);
  if (!box || !el) return;
  el.style.left = `${x - box.parentLeft - box.w / 2}px`;
  el.style.top = `${y - box.parentTop - box.h / 2}px`;
}

/**
 * Slide a marker along a bar node: x spans the bar, y lifts from the bar centre
 * to the marker's authored peak height at the middle of the span (a cosine arc
 * fitted to the authored geometry — motion itself is an adaptation).
 */
export function rideArc(ctx, markerPath, barPath, t) {
  const marker = absBox(ctx, markerPath);
  const bar = absBox(ctx, barPath);
  if (!marker || !bar) return;
  const peakY = marker.top + marker.h / 2;
  const baseY = bar.top + bar.h / 2;
  const x = bar.left + bar.w * t;
  const y = baseY + (peakY - baseY) * Math.cos((t - 0.5) * Math.PI);
  placeCenteredAt(ctx, markerPath, x, y);
}

// ---------------------------------------------------------------- chrome

/** Chrome helpers resolved from the ui.json sprite table (by sprite name). */
export function makeChrome(ctx) {
  function byName(name) {
    for (const rec of ctx.sprites.values()) {
      if (rec.name === name) return rec;
    }
    return null;
  }

  /** 9-slice chrome div from a sprite name (border in Unity l,b,r,t order). */
  function sliceChrome(className, spriteName) {
    const rec = byName(spriteName);
    const div = document.createElement("div");
    div.className = className;
    if (!rec) return div;
    const [bl, bb, br, bt] = (rec.border || [0, 0, 0, 0]).map((v) => v || 0);
    div.style.borderStyle = "solid";
    div.style.borderWidth = `${bt}px ${br}px ${bb}px ${bl}px`;
    div.style.borderImageSource = `url("${ctx.spriteBase}${rec.file}")`;
    div.style.borderImageSlice = `${bt} ${br} ${bb} ${bl} fill`;
    div.style.borderImageWidth = `${bt}px ${br}px ${bb}px ${bl}px`;
    div.style.borderImageRepeat = "stretch";
    return div;
  }

  /** Plain stretched sprite background div. */
  function spriteImage(className, spriteName, fit = "100% 100%") {
    const rec = byName(spriteName);
    const div = document.createElement("div");
    div.className = className;
    if (rec) {
      div.style.backgroundImage = `url("${ctx.spriteBase}${rec.file}")`;
      div.style.backgroundSize = fit;
      div.style.backgroundRepeat = "no-repeat";
      div.style.backgroundPosition = "center";
    }
    return div;
  }

  /** The game's authored `ite_001` placeholder icon (fallback item icon). */
  function iconPlaceholder(className) {
    const rec = byName("ite_001");
    const img = document.createElement("img");
    img.className = className;
    img.alt = "";
    img.draggable = false;
    img.src = `${ctx.spriteBase}${rec ? rec.file : ""}`;
    return img;
  }

  /** Item icon <img> from a caller-supplied URL (hide-on-error). */
  function iconFromUrl(iconUrl, className) {
    const img = document.createElement("img");
    img.className = className;
    img.alt = "";
    img.draggable = false;
    img.src = iconUrl || "";
    img.addEventListener("error", () => { img.hidden = true; });
    return img;
  }

  return { byName, sliceChrome, spriteImage, iconPlaceholder, iconFromUrl };
}

// ---------------------------------------------------------------- lab marks

/** Placeholder marker block (lab-added content — dashed, data-placeholder). */
export function phBlock(tag, className, text) {
  const div = document.createElement(tag);
  div.className = `lab-ph ${className}`;
  div.dataset.placeholder = "true";
  div.textContent = text;
  return div;
}

export function phLegend() {
  return phBlock("div", "lab-ph-legend",
    "dashed box = lab placeholder (data stand-in; the real layout has no text node here)");
}

// ---------------------------------------------------------------- styles

const CORE_CSS = `
.uilab-ugui, .uilab-ugui * { box-sizing: border-box; }
.uilab-ugui .ug-node { position: absolute; box-sizing: border-box; }
.uilab-ugui .ug-sprite {
  position: absolute;
  inset: 0;
  box-sizing: border-box;
  background-repeat: no-repeat;
}
.uilab-ugui .ug-text {
  position: absolute;
  inset: 0;
  display: flex;
  overflow: visible;
  line-height: 1.25;
  font-family: "Hiragino Kaku Gothic ProN", "Hiragino Sans", "Yu Gothic",
    "YuGothic", "Noto Sans JP", "Meiryo", system-ui, sans-serif;
  font-weight: 400;
}
.uilab-ugui .lab-ph {
  outline: 1px dashed rgba(255, 179, 107, 0.95);
  outline-offset: 3px;
  border-radius: 3px;
}
.uilab-ugui .lab-ph-legend {
  font-family: system-ui, sans-serif;
  font-size: calc(14px * var(--text-boost, 1));
  line-height: 1.35;
  color: #ffb36b;
  padding: 4px 8px;
  background: rgba(8, 12, 18, 0.72);
}
`;

/** Inject the scoped base styles once (idempotent across modules). */
export function ensureCoreStyles() {
  if (document.head.querySelector(`style[${CORE_STYLE_ID}]`)) return;
  const style = document.createElement("style");
  style.setAttribute(CORE_STYLE_ID, "");
  style.textContent = CORE_CSS;
  document.head.appendChild(style);
}

/** Inject a screen's scoped CSS once (keyed by module id). */
export function ensureScopedStyles(id, css) {
  const attr = `data-uilab-${id}`;
  if (document.head.querySelector(`style[${attr}]`)) return;
  const style = document.createElement("style");
  style.setAttribute(attr, "");
  style.textContent = css;
  document.head.appendChild(style);
}

/** Prepare a host element for a screen: core styles + scoping classes. */
export function prepareHost(host, screenClass) {
  ensureCoreStyles();
  host.classList.add("uilab-ugui", screenClass);
  return host;
}
