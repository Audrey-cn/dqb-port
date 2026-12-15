// dialog.js — portable dialog screen (real ActionWindow balloon + caller data).
//
// The tree is fully authored (frame, arrow, hamon glow); the ja line is the
// authored literal. Purely tree-driven; inputs are plain data; no fetches.

import { makeCtx, prepareHost, renderTree, ensureScopedStyles } from "../ugui.js";

// No screen-local styles: the dialog is entirely authored nodes + layers.

/**
 * Create the dialog screen inside `host`.
 *
 * options:
 *   layout: screens.dialog.root node tree (ui.json) — required
 *   sprites / spriteBase: sprite table + URL prefix
 */
export function createDialogScreen(host, options = {}) {
  ensureScopedStyles("dialog", "/* dialog: authored nodes only */");
  prepareHost(host, "uilab-dialog");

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
      scaler: options.layoutScaler || { kind: "worldspace", pixelsPerUnit: 2 },
    }, ctx);
    handle.sheet = { width: sheetW, height: sheetH };
  }
}
