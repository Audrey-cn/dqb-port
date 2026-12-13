# contract/ui — engine integration for the portable ui-lab screens (W6-G)

The ui-lab screens are now fetch-free, engine-vendable ES modules. The engine
supplies data objects and asset URLs; the modules render DOM + scoped CSS.
Source of truth: `ui-lab/src/ugui.js` + `ui-lab/src/screens/*.js`.
Demo driver (fetch/letterbox/dev bar): `ui-lab/src/screens/demo.js` — do NOT vendor.

## 1. Vendor steps (engine agent)

1. Copy the module tree preserving imports:
   `ui-lab/src/ugui.js` -> `engine/src/ui/uilab/ugui.js`
   `ui-lab/src/screens/{inventory,map-time,hud,dialog,craft}.js` -> `engine/src/ui/uilab/screens/`
2. Refresh the sprite payload (W6-F grew it to 142 files / 1.58 MB):
   `cd engine && node scripts/sync-ui-assets.mjs` (copies `ui-lab/assets/ui.json` +
   `ui-lab/assets/sprites/` into `engine/public/assets/real/ui/`).
   Item icons are already in the engine (`real/icons`, `IconTable.url(itemId)`).
3. Import and call (no framework, no fetch inside the modules):

```js
import { createInventoryScreen } from './uilab/screens/inventory.js';
import { createMapTimeScreen } from './uilab/screens/map-time.js';

const host = document.createElement('div'); // engine positions/scales this
document.body.appendChild(host);
const inv = createInventoryScreen(host, {
  slots: inventoryRows,                 // SlotView[] (below)
  detail: { name, text, count, iconUrl }, // description window content
  layout: uiJson.screens.inventory.root, // from real/ui/ui.json (needed for detail
  sprites: uiJson.sprites, spriteBase: '/assets/real/ui/sprites/', // chrome + wheel)
});
// later: inv.update({ slots: nextRows, detail: nextDetail });  // re-renders
```

`createMapTimeScreen(host, { mapTime, layout: uiJson.screens.map_time.root,
sprites, spriteBase })` the same way; `update({ mapTime })` for clock changes.

## 2. Module signatures

| module | factory | returns |
|---|---|---|
| `screens/inventory.js` | `createInventoryScreen(host, options)` | `{ el, sheet, stats, update(next), destroy() }` |
| `screens/map-time.js` | `createMapTimeScreen(host, options)` | same |
| `screens/hud.js` | `createHudScreen(host, options)` | same (hotbar strip + hud tree) |
| `screens/dialog.js` | `createDialogScreen(host, options)` | same (authored balloon tree) |
| `screens/craft.js` | `createCraftScreen(host, options)` | same (recipe list + materials) |

`sheet: {width, height}` is the fixed layout sheet in px; the caller scales it
(e.g. `transform: scale(min(vw/sheet.w, vh/sheet.h))` — the demo's letterbox in
`demo.js` shows the exact math via `ugui.js:sheetScale`). `stats` =
`{rendered, inactiveSkipped}` node counts. `update()` re-renders from scratch.

Options shared by all: `layout` (ui.json screen root node), `sprites`
(ui.json `sprites` table: file -> `{name, border, w, h}`), `spriteBase` (URL
prefix the files are served from).

## 3. Data shapes (plain objects, no fetches)

```ts
SlotView    = { itemId: number, iconUrl: string, name: string, count: number }
DetailView  = { name: string, text: string, count: number, iconUrl: string }
              // text is a detail line (TMP tags ok; module strips them)
MapTimeView = { day: number, time: "HH:MM", regionName: string | null,
                quests: { id: number, name: string }[] }
// hud:      hotbar: { itemId, iconUrl, name }[]  (iconUrl null -> ite_001 placeholder)
// craft:    recipes: { product: { ja, count, description }, materials: { ja, count }[] }[]
//           (field names as in ui-lab/assets/recipes.json)
```

## 4. Assets the caller must provide

| asset | who provides | notes |
|---|---|---|
| item icons | `slots[].iconUrl` | engine: `IconTable.url(itemId)` -> `real/icons/<id>.png` |
| chrome sprites | `sprites` + `spriteBase` | inventory grid needs names `BS_Item_Nomal`, `BS_Item_Selected`, `Craft_Frame_item`; hud/craft add `BS_Craft_Make_Window`, `SP_Button70`-family, `ite_001`; wheel + all tree views need every file their layout tree references (copy `real/ui/sprites/` wholesale — 142 files, 1.58 MB) |
| layout trees | `layout` | `real/ui/ui.json` screens.<slug>.root (grid detail window + wheel + all tree screens need them; inventory grid alone can pass `layout: null` and gets a plain detail block) |

## 5. CSS scoping (no global leaks)

Each module injects `style[data-uilab-core|inventory|maptime|...]` once; **every
selector is prefixed** by `.uilab-ugui` (layers/markers) or `.uilab-<screen>`
(`.uilab-inv`, `.uilab-map`, `.uilab-hud`, `.uilab-craft`, `.uilab-dialog`).
The factory adds those classes to `host`. Nothing outside `host` is touched; the
only optional input is the custom property `--text-boost` (default 1, set it on
`host` for phone-size legibility; `<700px` -> 1.7 in the demo).

DOM root structure: `host.uilab-ugui.uilab-<screen>` (sized to `sheet`) >
`.ug-node` tree (authored nodes; `data-path` attributes preserved) +
synthesized overlays (`.lab-inv-*`, `.lab-map-*`, `.lab-hotbar*`, `.lab-cell*`).
Placeholder data is marked `data-placeholder="true"` + dashed `.lab-ph`.

## 6. Still missing for engine use (schedule in W9)

- **Scroll / list interaction**: inventory wheel + craft list are static; no
  scroll views, no inertia (authored `BS_ScrollBar` is decoration only).
- **Item drag & drop / use**: `CanvasDrag`/`TouchRoot` hit-areas and the
  `ItemCommand` use-popup are not wired; no onSlotClick/selection callbacks —
  `update()` re-renders but the caller must wire its own input.
- **Live updates**: `update()` exists (re-render), but quest/inventory state
  events, category switching and the runtime category-chip text are not driven.
- **Animator states**: hover/press, get-item effects, `InventorySlotAnim*`,
  sun/moon motion beyond `?time` positioning, beacon ring placement is adapted.
- **Resize re-layout**: narrow/staked cell layout is chosen at create time;
  re-create (or call `update()`) when crossing the 700px breakpoint.
- **TMP fidelity**: system fonts, rich-text tags stripped (same as ui-lab).
