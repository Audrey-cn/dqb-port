# ui-lab — original uGUI screens in the browser

Renders the original game's **HUD / dialog / craft / inventory / map-time** screens from
the **real extracted uGUI layout trees + real sprite PNGs** (`pipeline/out/ui/layouts/*.json`,
`pipeline/out/ui/sprites/`), populated with **real ja item/recipe/quest data**
(`pipeline/out/data/joined/{item,craft_recipe}.jsonl`, `pipeline/out/data/runtime/{stages,quests_all}.json`,
`pipeline/out/art/icons/`). Plain HTML/CSS/ES-module, no build step, no network at runtime.

Everything under `ui-lab/` is generated or written by this workstream; nothing outside it
is touched. Engine's DOM HUD (`engine/src/ui/hud.ts`) is the fallback and is **not** involved.

## Run

```sh
cd /Users/audrey/项目/dqb-port
.venv/bin/python -I ui-lab/scripts/ingest.py     # rebuild assets/ (deterministic)
.venv/bin/python -I -m http.server 4180 --directory ui-lab   # serve (background/foreground)
```

## URLs + expected visuals

| URL | expect |
|---|---|
| [?screen=hud](http://127.0.0.1:4180/?screen=hud) | 1920×960 sheet, letterboxed. Crosshair (`BS_Aim`) at centre + touch-aim reticle; virtual joystick with rotated direction arrow bottom-left; 4 action buttons (hammer/attack/item/jump) with placeholder item icons and `設計図をしく`; `UNDO` button with meters; `MENU` button top-right; `ポインタモード：ＯＮ` notice pill; **9-slot hotbar strip at bottom-centre** with real item names (きずぐすり / やくそう / 特やくそう・未使用 / 特上やくそう・未使用 / 聖なるしずく / どくけしそう / ばんのう薬・未使用 / 鎮静剤・未使用 / せいすい) in `BS_Craft_Make_Window` chrome |
| [?screen=dialog](http://127.0.0.1:4180/?screen=dialog) | 1920×1080 sheet. The real interaction window: `Hud_ActionWin` pill with the ja line `しらべる`, quest `!` icon at the left, down arrow below, hamon glow behind |
| [?screen=craft](http://127.0.0.1:4180/?screen=craft) | 1920×1080 sheet. Title `いにしえの調合ツボのレシピ`; description window with product `いにしえのメダル` + its real ja description + `NEW!` badge + arrow; **8 stage-1 recipes in the list grid**, each with product name ×count and its materials (ja ×count); selection cursor on the first cell; materials panel `材料 / 必要数 / 所持数` with recipe-1's 4 materials (さびたメダル 1/1, オリハルコン 5/5, はがねインゴット 3/3, 石炭 1/1) in the real `BS_PB_itemBtn` rows; quantity drum, `Max`/`Min`/±, `つくる` button, scroll bar |
| `?screen=craft&mon=1` | additionally shows the drop-monster popup (see gaps below) |
| [?screen=inventory&slots=24](http://127.0.0.1:4180/?screen=inventory&slots=24) | **4×6 grid of 24 real items** (real `BS_Item_Nomal` cell chrome + real `art/icons` icons + real ja names), selected ring (`BS_Item_Selected`) on cell 1, and the real `Craft_Frame_item` description window with item 1 `きずぐすり` + its real ja description (stacked cells + boosted text on phones) |
| [?screen=inventory&slots=9](http://127.0.0.1:4180/?screen=inventory&slots=9) | same grid with 9 items (4×3) on a shorter sheet |
| [?screen=inventory&slots=24&view=wheel](http://127.0.0.1:4180/?screen=inventory&slots=24&view=wheel) | the **faithful authored wheel**: `Select_Icon` tree as exported — selection wheel (`Icon_00` + `Icon_01..14 x L/R`, clamped at ±480), `Item_Name` bubble, arrows, `固定モード` guide chip, category chip, description window. Filled slots carry real icons + stand-in counts; empty slots keep their chrome (authored `9999+` cleared) |
| [?screen=map_time&day=1&time=06:00](http://127.0.0.1:4180/?screen=map_time&day=1&time=06:00) | real compass widget (`hu_tim002`), day/night arcs with **sun at the dawn end / moon at the night end**, 9 real beacon sprites on the compass ring, and the placeholder readout column: `day 1 · 06:00`, `region: メルキド編`, `Quest0..3` with real ja quest names (all dashed = lab placeholder) |
| `?screen=map_time&day=3&time=22:30` | night state: moon mid-arc, sun parked at day end |

The small `ui-lab / hud dialog craft …` bar in the top-left corner is a dev bar, not game UI.

## File map

```
ui-lab/
  index.html            shell: #stage letterbox container + dev bar
  src/ui.js             thin entry: mountDemo()
  src/ui.css            demo shell only (letterbox + dev bar)
  src/ugui.js           portable core: uGUI math + tree renderer + scoped base styles
  src/screens/
    inventory.js        createInventoryScreen(host, {slots, detail, ...})  [portable]
    map-time.js         createMapTimeScreen(host, {mapTime, ...})          [portable]
    hud.js              createHudScreen(host, {...})                       [portable]
    dialog.js           createDialogScreen(host, {...})                    [portable]
    craft.js            createCraftScreen(host, {recipes, ...})            [portable]
    demo.js             mountDemo(): fetches payloads, letterbox, dev bar  [demo only]
  scripts/ingest.py     builds assets/ from pipeline/out (see below)
  scripts/peek.py       read-only layout/data diagnostic (tree dumps, rects, icon probe)
  scripts/check_env.py  one-line Pillow probe used during setup
  assets/ui.json        trimmed node trees (hud/dialog/craft/inventory/map_time) + sprite
                        table + hotbar names
  assets/recipes.json   8 stage-1 recipes (ja product + description + materials)
  assets/items.json     24 real items for the inventory (ja name + icon + stand-in count)
  assets/maptime.json   region + quest beacon names for map_time (real ja strings)
  assets/sprites/*.png  142 cropped sprites (one PNG per referenced sprite)
  assets/icons/*.png    21 real item icons (copied from pipeline/out/art/icons)
```

The `src/ugui.js` + `src/screens/*` modules are **fetch-free and engine-vendable**
(plain data objects in, DOM out, styles scoped under `.uilab-*`); the engine
integration contract is `contract/ui/ENGINE-INTEGRATION.md`.

`ingest.py` is deterministic (re-running yields byte-identical JSON + PNG bytes).
Trim rule: keep nodes with a sprite or a text, plus their ancestor chains (needed for the
anchor math) and the screen root; everything else is dropped and counted.

## Screens: per-screen counts (W6-F ingest)

| screen | raw nodes | kept (sprite/text + ancestors) | sprite refs (raw) | sheet |
|---|---|---|---|---|
| hud | 196 | 147 | 107 | 1920×960 expand (CanvasScaler) |
| dialog | 26 | 26 | 16 | 1920×1080 worldspace @2 px/unit |
| craft | 241 | 210 | 115 | 1920×1080 match(1.0) |
| inventory | 1117 | 1024 | 815 | bounds-fitted, unit scale |
| map_time | 146 | 145 | 71 | bounds-fitted + 380px legend column |

Totals: 1726 raw nodes → 1552 kept (1267 sprite/text + 285 containers), 174 dropped
(126 of them color-only `Image` fills); 1124 sprite refs → **142 distinct cropped PNGs,
1,578,490 B**. The two new screens attribute 54 sprite files (49 new this round,
306,240 B delta). Item icons: 24 items / 21 unique PNGs / 105,907 B. Payload totals:
ui.json 2,900,335 B + recipes 5,083 + items 6,819 + maptime 1,077 + sprites + icons =
**4,597,711 B (4.60 MB, cap 10 MB)**.

## Inventory screen — data vs placeholder

**Real:** item ja names + descriptions (`joined/item.jsonl`), item icons
(`art/icons/index.json` → `art/icons/<id>.png`, copied to `assets/icons/`), the cell
chrome (`BS_Item_Nomal` frame, `BS_Item_Selected` ring, `Craft_Frame_item` description
window, `BS_HUD_NEW_l` badge, `Quantity_Win_Expo` count box), the wheel geometry
(`Icon_00` + 14 L/R pairs; positions `Icon_05..14` clamp at ±480 exactly as authored),
the `Item_Name` bubble chrome and `固定モード` guide text (authored literal).

**Slot-count facts (from node names):** the authored wheel has **29 positions per row**
(`Icon_00`, `Icon_01L/R` … `Icon_14L/R`; only 11 distinct x positions because 05–14 clamp
to ±480) × **3 rows** (`Center`/`Up1`/`Down1`, the last two authored at `CanvasGroup 0`) =
**87 item cells**. The `?slots=9|24` flags fill the visible wheel / grid with that many of
the 24 real items — 24 is the brief's grid size, not the authored capacity.

**Placeholders (marked with dashed `data-placeholder` outlines where rendered):**
stack counts (`×N` stand-ins — no inventory state exists in the tables), the 4×N grid
**arrangement** in `view=grid` (the real screen is the wheel; the grid reuses the real cell
chrome so 24 items fit one legible view), the empty category chip text (the layout's slot
is authored empty and no category-name table is joined).

## Map/time screen — data vs placeholder

The `map_time` layout has **0 text nodes** — everything textual here is a lab placeholder,
marked with dashed outlines + a legend line ("dashed box = lab placeholder…"):

| placeholder | source (real data) |
|---|---|
| `day 3 · 22:30` | `?day=N&time=HH:MM` flags |
| `region: メルキド編` | `runtime/stages.json` stage 1 name.ja |
| `Quest0 ピリン：部屋の復元` ×4 | `runtime/quests_all.json` stage-1 quests (name.ja / editorLabel) |

**Real:** the whole compass widget (compass rose, day/night arcs, sun/moon sprites,
visibility wedge, player arrow, world-map button) and the 31 beacon sprite kinds.

**Adapted (documented):** sun/moon slide along their authored arcs by `?time` (a cosine
fitted to the authored marker height — motion is not exported); 9 beacons are placed
evenly on the compass ring (authored all at `0,0`; runtime ring placement not exported —
this placement is an adaptation); the `TimeStop` "clock frozen" badge is hidden (its
animator state is not exported); beacons not in the shown 9 are hidden.

## Engine-integration notes (for the coming wiring wave)

**Port first (inventory):** the `view=grid` composition is the engine-ready shape: a
scrollable list/grid of `lab-inv-cell` blocks (real `BS_Item_Nomal` frame + `<img>` icon +
ja name + count) above the `Craft_Frame_item` description window (already used by the
engine craft panel). DOM subtree to take: `.lab-inv-grid` → `.lab-inv-cell` (`.lab-inv-frame`
/ `.lab-inv-icon` / `.lab-inv-count` / `.lab-inv-name`) + `.lab-inv-desc` (the description
window children are the exact authored uGUI text rects). For a faithful wheel instead, the
subtree is `Select_Icon/AnimRoot/InventoryRoot/Center` + `Item_Name` + `CanvasDrag/ItemDescription`.

**Port first (map_time):** the compass subtree `HUDMapTime/Base/Compass` (compass + beacons)
and `HUDMapTime/Base/Time` (day/night arcs + sun/moon); the readout column is a placeholder
until the engine provides real day/region text.

**Behaviours still missing (all screens):** scroll views / inertia (inventory wheel
scrolling, craft list), drag & drop (inventory item dragging — `CanvasDrag`/`TouchRoot`
are touch hit-areas only in the export), selection & hover animation (Animator states not
exported: `InventorySlotAnim*`, `HUDButtonAnim`), runtime icon swaps beyond the static
assignment, category switching (the `Category` chip text is a runtime slot), and item-use
command popup (`ItemCommand`, authored `CanvasGroup 0`).

## QA flags

| flag | effect |
|---|---|
| `?screen=inventory&slots=9\|24` (max 24) | how many of the 24 real items populate (default 24) |
| `&view=grid\|wheel` | grid composition (default) vs the faithful authored wheel |
| `&store=1` | also show `InventoryIcons` (warehouse/baggage fly-in panels, authored 500u below the strip; hidden by default like the craft `&mon=1` popup) |
| `?screen=map_time&day=N&time=HH:MM` | clock readout + sun/moon arc position (defaults day 1, 06:00) |

## uGUI -> CSS mapping (what IS reproduced)

- `anchorMin/Max + anchoredPosition + sizeDelta + pivot` -> absolute box in parent-rect
  space (`xMin = anchorMin.x*parentW + anchoredPosition.x - pivot.x*sizeDelta.x`, y flipped).
- `localScale` + quaternion -> `transform: rotate() scale()` with `transform-origin` at the
  pivot; pure x/y 180° quaternions become flips.
- Image `Sliced` + sprite `border` -> CSS `border-image` (corners at natural px, `fill`
  honours `fillCenter`); `Simple` -> background stretch (`preserveAspect` -> `contain`);
  `Tiled` -> background repeat.
- Image color: alpha -> `opacity`; rgb multiply via CSS mask for Simple/Tiled (24 sprites);
  rgb multiply is skipped for the 1 Sliced tinted sprite (alpha still applied).
- `CanvasGroup.alpha` cascades over the subtree as `opacity`.
- Nested `Canvas` with `overrideSorting` -> `z-index = sortingOrder`.
- `CanvasScaler` -> letterboxed fixed reference sheet: hud 1920×960 ScreenMatchMode=Expand
  (`min` scale), craft 1920×1080 MatchWidthOrHeight(match=1.0) (Unity log-lerp), dialog
  world-space (see below). Inactive subtrees (`active:false`) are not rendered.
- Text: system font stack (Hiragino/Yu Gothic/Noto Sans JP fallback), TMP alignment ->
  flex + `text-align`, `wordWrapping` -> wrapping, `fontStyle` bits -> bold/italic/underline,
  `<br>` -> line break and other TMP tags stripped (values stay the authored ja literals).

## NOT reproduced (known gaps)

- **TMP rich text / SDF rendering** — glyph tables were never exported (`contract/ui/README`),
  so text uses system fonts with no outline/shadow and no `<color>`/`<size>` styling.
- **Scroll views** — `CraftWindowList` scroll, `BS_ScrollBar` drag, `HUDScrollBar` inertia:
  static authored rects only. The recipe grid is clipped to the frame interior.
- **Animator transitions** — all `Animator` nodes render their authored state (`Hamon`
  effects at scale 0 stay invisible, tutorial effects stay static). No hover/press states.
- **Layout groups / ContentSizeFitter** — authored rects only, no reflow.
- **9-slice edge cases** — border-image with `repeat:stretch`; sprites whose border sums
  exceed their box, and `meshType: Tight` UV trimming, are not handled.
- **Masks** — `Mask`/`RectMask2D` (e.g. `HUDCraftReel`) are not clipped (stencil masks are
  the known DOM divergence); the reel digit strips show in full.
- **Filled images / fillAmount, uvRect RawImage, layout-driven icon swaps** — `Filled` draws
  as `Simple`; `BOX.BUI.ItemIcon.*` runtime icon swaps are not modelled (see below).
- **Interaction** — buttons, drag & drop, pointer events are not wired (this is a still-frame
  lab); `button.onClick` targets are not dispatched.

## Population decisions (lab-synthesized content, all ja only — no invented translations)

- **Hotbar**: the extracted HUD prefab has **no hotbar strip** (its item affordances are the
  4 action buttons). Per the round's brief a 9-slot strip is synthesized bottom-centre from
  the game's own chrome sprite (`BS_Craft_Make_Window` 9-slice) + the first 9 `item.jsonl`
  rows with `name.ja` (rule recorded in `ui.json.hotbar`). Slot icons are the game's own
  authored placeholder `ite_001`.
- **Item icons: real where a verified table exists.** The inventory screen uses the real
  per-item icons from `pipeline/out/art/icons/index.json` (`item → icon id → png`, copied to
  `assets/icons/`). The HUD hotbar and craft cells still use the `ite_001` placeholder:
  `item._Icon` (range 1..1195) does not index the `ite_001..ite_416` sprite names in
  `art/sprites/index.json` (590/1074 items exceed 416) and that mapping is unverified, so
  no icon is guessed there.
- **Recipe grid cells** (8 stage-1 recipes = first `craft_recipe` rows by `_key` with
  `_StageLevels[0] < 99`, i.e. available in stage 1 = メルキド編, product + all materials
  having `name.ja`): the authored `IconList` is empty (runtime-populated), so cells are laid
  out in the frame interior with the real names/counts plus a subtle backing for legibility.
  The real grid is icon-only; the per-cell material lines are a lab addition so all 8
  recipes' materials are visible in one frame.
- **Material rows** are filled from recipe 1 (`BS_CraftMaterial0..5` templates; unused rows
  hidden). `所持数` (possessed) has no data source — shown equal to the required count.
  The description window's owned-count shows `0` for the same reason.
- **Description text** is the product's real `description.ja` from `item.jsonl` (TMP tags
  stripped) — beyond the brief's "names+counts", added because the window exists to show it.
- **Drop-monster popup (`MonController`)** is an animator-driven centred modal whose content
  is runtime-populated `PB_moicon_999` placeholders; it covers the recipe grid, so the lab
  hides it by default (`?screen=craft&mon=1` shows it).
- **Dialog world-space canvas**: `dialog.json` is `WorldSpace` with no CanvasScaler
  (authored `ActionWindowMain` is 200×80 world units and `HUDUIScale` scales it at runtime).
  The lab places it centred on a 1920×1080 sheet at a fixed 2 px/unit.

## Verify

```sh
curl -s -o /dev/null -w "%{http_code}\n" http://127.0.0.1:4180/assets/ui.json   # 200
```

Then open the URLs above and check the "expected visuals" column (screens render legibly
at 1280×720 and 393×852 — phones get boosted text and stacked inventory cells). Payload
sizes and node/sprite counts are printed by `ingest.py` and repeated in the workstream report.
