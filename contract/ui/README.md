# contract/ui — original uGUI layout for the web port

Extracted from the READ-ONLY original build (`DRAGON QUEST BUILDERS/`) by
`pipeline/ui/*` (UnityPy typetrees, no asset modification). This contract is what the
web runtime uses to rebuild the game's HUD and menus with the **real sprites and real
layout**; presentation may adapt to the web, the content/layout stays original.

All paths below are relative to `pipeline/out/` unless stated.

## Screens (6 layouts)

| slug | file | nodes | sprite refs | texts | animators | canvases | loc hooks | distinct textures |
|---|---|---|---|---|---|---|---|---|
| hud | `ui/layouts/hud.json` | 196 | 107 | 3 | 17 | 21 | 0 | 12 |
| dialog | `ui/layouts/dialog.json` | 26 | 16 | 2 | 3 | 6 | 0 | 4 |
| inventory | `ui/layouts/inventory.json` | 1117 | 815 | 101 | 8 | 3 | 1 | 12 |
| craft | `ui/layouts/craft.json` | 241 | 115 | 37 | 25 | 12 | 7 | 17 |
| map_time | `ui/layouts/map_time.json` | 146 | 71 | 0 | 32 | 1 | 0 | 3 |
| main_menu | `ui/layouts/main_menu.json` | 174 | 77 | 21 | 18 | 2 | 13 | 7 |

Source roots (from bundle `cc0fabb36d56e07e5c6ed348e8dab1ea.bundle`):

| slug | source root | kind | why this one |
|---|---|---|---|
| hud | `Assets/Game/Bundles/UI/HUD/HUD.prefab` | addressable prefab | always-on gameplay HUD (HP/status, joystick, notices, fade layers, popup parent canvases) — on screen every second of chapter 1 |
| dialog | template root `ActionWindowMain` | non-addressable template graph | hosts `BOX.BUI.ActionWindowController` + `ActionWindowControllerBalloon`; the interaction window (NormalType/IconType buttons, popups). Siblings NOT included: `TextBox*.prefab` (dialogue box, per-language variants), `UIBalloon`/`UIBalloonCure` (speech balloons), `SelectBox*.prefab`, `MessageBox*.prefab` |
| inventory | template root `Select_Icon` | template graph | richest screen (1103 nodes, 809 sprite refs) hosting `BOX.BUI.InventoryController` + `InventoryItemList` |
| craft | template root `BS_Craft` | template graph | the core DQB loop; full craft window (CreateWindow, Materials, MonController, ListWindow, DescriptionWindow, Title, buttons) |
| map_time | `Assets/Game/Bundles/UI/HUD/Map_Time/HUDMapTime.prefab` | addressable prefab | `BOX.BUI.MapTime.MapTimeController`; companion `BirdViewIcons.prefab` not included |
| main_menu | template root `BS_HUDMainMenu` | template graph | `MainMenuTopController` in-game hub (1920x1080 scaler). Close second: title/chapter-select `BS_ChapterTitle` (~135 nodes, `TitleMenuController`) — listed as next task |

Choosing rationale (child counts + chapter-1 centrality): the full inventory of 579
canvases is in `ui/inventory.json` / `ui/inventory.txt`; the tables above are sorted by
size and every chosen root hosts the BOX.BUI controller named in the brief. Screens are
the **base language layout**; `*Han` twins (e.g. `Select_IconHan`) are layout variants
with per-language sprite swaps and are noted but not exported.

## Layout JSON schema (`ui/layouts/<slug>.json`)

```jsonc
{
 "schema": "ui/layout/1",
 "slug": "craft",
 "title": "Craft window",
 "why": "...",
 "source": {
   "bundle": "cc0fabb36d56e07e5c6ed348e8dab1ea.bundle",
   "bundleId": "cc0fabb3",
   "selector": {"rootName": "BS_Craft"},   // or {"container": "Assets/.../HUD.prefab"}
   "rootName": "BS_Craft",
   "rootPathId": 123456789,
   "externals": ["CAB-...", "CAB-...", "unity default resources"]  // m_FileID -> file
 },
 "canvasSettings": {        // settings of the shallowest canvas in the tree
   "renderMode": 0, "renderModeName": "ScreenSpaceOverlay",
   "sortingOrder": 200, "overrideSorting": true,
   "referenceResolution": [1920.0, 1080.0],   // from CanvasScaler
   "matchWidthOrHeight": 1.0, "screenMatchMode": 0, "uiScaleMode": 1,
   "referencePixelsPerUnit": 100.0, "scaleFactor": 1.0,
   "primaryCanvasPath": "BS_Craft"
 },
 "canvases": [ {"depth", "name", "path", "settings", "scaler"} , ...],  // every Canvas node
 "counts": {"nodes", "sprites", "distinctSpriteIndexes", "images", "texts",
            "animators", "locHooks", "distinctTextures"},
 "notes": [...],            // known limitations, see also "not captured" below
 "root": { /* node */ }
}
```

### Node

```jsonc
{
 "name": "TitleWindow",
 "path": "BS_Craft/Title/TitleWindow",   // path from the screen root
 "pathId": -922...,                      // Unity PathID (traceability)
 "type": ["RectTransform", "Image"],     // RectTransform/Transform first; CanvasRenderer omitted
 "rect": {
   "anchorMin": [0.5, 0.5], "anchorMax": [0.5, 0.5],
   "pivot": [0.5, 0.5], "sizeDelta": [610.0, 70.0],
   "anchoredPosition": [0.0, 0.0],
   "localPosition": [0.0, 0.0, 0.0],     // authoritative for plain Transform nodes
   "localScale": [1.0, 1.0, 1.0],
   "rotation": [0.0, 0.0, 0.0, 1.0]      // quaternion x,y,z,w
 },
 "active": true,                          // GameObject.m_IsActive (local)
 "sprite": {                              // null when the Image has no sprite
   "index": 1234,                         // into art/sprites/index.json "sprites" array
   "pathId": ..., "bundleId": "cc0fabb3", "name": "BS_Craft_TitleWindow",
   "container": "Assets/Game/Bundles/UI/Textures/....png",  // asset container path
   "texture": "art/textures/UI/Textures/....png",           // fetchable PNG
   "textureContainer": "...", "textureName": "...", "textureSize": [w, h],
   "rect": {"x","y","w","h"},             // Unity rect, origin bottom-left
   "pngRect": {"x","y","w","h"},          // same rect in the top-row-first PNG
   "pivot": [0.5, 0.5], "border": [l, b, r, t],   // 9-slice
   "pixelsToUnits": 100.0, "meshType": "Tight"
 },
 "image": {                               // null when no Image/RawImage
   "class": "UnityEngine.UI.Image",
   "color": [r, g, b, a],
   "type": 1, "typeName": "Sliced",       // 0 Simple 1 Sliced 2 Tiled 3 Filled
   "fillCenter": true, "preserveAspect": false,
   "fillMethod": 4, "fillAmount": 1.0, "fillClockwise": true, "fillOrigin": 0,
   "raycastTarget": true, "pixelsPerUnitMultiplier": 1.0,
   "uvRect": null, "texture": null        // RawImage only: uvRect [x,y,w,h], texture {png,...}
 },
 "text": {                                // null when no TMP/Text component
   "str": "かまど",                        // authored literal (usually Japanese)
   "fontSize": 40.0, "fontSizeBase": 40.0,
   "autoSizing": false, "fontSizeMin": 18.0, "fontSizeMax": 72.0,
   "fontStyle": 0, "fontWeight": 400,
   "alignment": {"horizontal": 2, "horizontalName": "Center",
                 "vertical": 512, "verticalName": "Middle", "raw": 65535},
   "color": [1, 1, 1, 1],
   "wordWrapping": true, "overflowMode": 0, "overflowName": "Overflow",
   "characterSpacing": 0.0, "lineSpacing": 0.0, "margin": null,
   "font": {"fileId": 1, "pathId": 9171922999523344252}   // -> manifest.fonts.usedByScreens
 },
 "textSource": "literal",                 // or the loc hook object below
 "locImage": {"kind": "LanguageImageSelector", "attachHUDButtonSwitcher": false},
 "button": {"interactable": true, "transition": 0, "targetGraphicPathId": ...,
            "colors": {...}, "colorMultiplier": 1.0,
            "onClick": [{"targetPathId", "targetName", "method"}]},
 "canvasGroup": {"alpha": 1.0, "interactable": true, "blocksRaycasts": true},
 "canvas": {"renderMode", "renderModeName", "sortingOrder", ...},   // Canvas nodes
 "canvasScaler": {...},                   // when the CanvasScaler sits on this node
 "animator": {"controllerPathId", "controller": "Assets/.../X.controller",
              "statesExported": false},
 "components": [{"class": "BOX.BUI.HUDButtonBase", "enabled": true}, ...],
 "children": [ ... ]
}
```

### Localization hook (no invented translations)

- `BOX.LanguageTextSelector` on a node → `textSource: {"kind": "LanguageTextSelector",
  "textId": "BLD_TEXT_UI_SHOW", "preText", "postText"}`. Resolve `textId` through the
  game's string tables (see `contract/data`) at runtime; do not translate in the layout.
- Otherwise for a text node: `textSource: "literal"` (the authored `text.str`, usually
  Japanese). Non-text nodes have `textSource: null`.
- `BOX.LanguageImageSelector` → `locImage`; the sprite is swapped per language at
  runtime (the `_CH/_TW/_KR/...` texture twins).

## Sprite payload (`ui/sprites/`)

`ui/manifest.json` → `sprites` lists exactly the PNGs the 6 layouts reference:
deterministic names `<sha1(source-rel-path)[:8]>_<basename>.png` copied from
`art/textures/...`. Current payload: **39 PNGs, 7,236,700 bytes (6.90 MB)** — under the
~15 MB budget. Each entry carries `source` (original art path), `bytes`, `width`,
`height`, `usedBy` (slugs).

## Fonts (`ui/manifest.json` → `fonts`)

Bundle `5a74043f562b50fe2deeaaa414b77474.bundle`, exported atlases under
`art/textures/Font/`. Faces (TMP FontAssets) and language hints (inferred from font
foundry names **[unverified]**):

| face | atlas | lang |
|---|---|---|
| FOT-AbolonSDF | `art/textures/Font/FOT-AbolonSDF.png` | ja |
| FOT-Alido | `FOT-Alido.png` | ja |
| FOTC-aryuanb5M | `FOTC-aryuanb5M.png` | ja |
| FOTK-YDMincho120 | `FOTK-YDMincho120.png` | ja |
| IW4RD3 | `IW4RD3.png` | ja |
| SE-MLSEW_SDF | `SE-MLSEW_SDF.png` | ja |
| arudjingxiheig30_bd SDF | `arudjingxiheig30_bd SDF.png` | zh (simplified) |
| DFYuanMXBold | `DFYuanMXBold.png` | zh |
| KoreanSGRP | `KoreanSGRP.png` | kr |

Defaults referenced by the exported text nodes: `IW4RD3` (hud, dialog, inventory, craft,
main_menu) and `FOT-AbolonSDF` (main_menu) — both ja. Runtime language swapping goes
through `BOX.Fonts.FontRegister` (`m_fontMaterial` enum) + the `FontMaterialManager{,CH,
TW,...}` registries in the same bundle. **For ja ship the six ja faces; for zh ship
`arudjingxiheig30_bd SDF` + `DFYuanMXBold` (TW via FontMaterialManagerTW).**

**Not exported:** TMP glyph tables (`m_CharacterTable`), kerning and font metrics —
SDF atlases alone cannot render faithful TMP text. Extracting the character tables from
the font bundle is the top follow-up for text rendering.

## Consuming it in the web runtime

**Recommendation: DOM overlay (HTML/CSS) on top of the three.js world canvas — not a
three.js in-scene overlay.**

1. **Layout model match.** uGUI anchors/pivot/sizeDelta/anchoredPosition map 1:1 onto
   absolutely-positioned elements with CSS `left/top/width/height` + `transform`:
   child rect in parent space = `anchor*parentSize + anchoredPosition`, element size =
   `sizeDelta`, origin at `pivot`. This is a pure function of the exported rects.
2. **CanvasScaler.** Wrap each screen in a container sized to `referenceResolution` and
   scale it by the match rule (`matchWidthOrHeight` blend of width/height scale;
   `screenMatchMode` 0 = MatchWidthOrHeight). One small scaler emulator reproduces the
   authored layout at any viewport — the same math uGUI does.
3. **Draw order.** `canvases[].settings.sortingOrder` (+ `overrideSorting`) becomes CSS
   stacking (`z-index`) across screen layers; sibling order in the JSON is Unity's
   sibling order (draw order inside a canvas).
4. **Sprites.** `sprite.png` (or the hashed `ui/sprites/<hash>_<name>.png` copy) as
   `<img>`/`background`; 9-slice via CSS `border-image` from `sprite.border` (values in
   pixels of the source texture). `image.typeName == "Sliced"` selects that path;
   `preserveAspect` maps to `object-fit`.
5. **Text.** DOM text is the practical renderer: the TMP glyph tables are not exported
   (see Fonts). Use the ja faces as web fonts where licensing allows, or system fonts as
   a stand-in until `m_CharacterTable` extraction lands. Alignment maps to
   `text-align`/`justify-content` from `text.alignment`.
6. **Interaction.** `button.onClick` gives target + method names for wiring; DOM pointer
   events cover mouse/touch. `raycastTarget`/`blocksRaycasts` map to `pointer-events`.
7. **Masks.** `Mask`/`RectMask2D` → CSS `overflow: hidden` + `clip-path`; stencil-rounded
   masks are the one place DOM can diverge visually **[unverified impact]**.

When to reconsider: if pixel-perfect TMP SDF rendering or stencil mask fidelity becomes
mandatory, a Canvas2D/WebGL overlay that consumes the same JSON is the fallback — but
start with DOM: resolution independence, real text, and free input handling win for a
port.

The three.js world (existing `engine/` stack) renders underneath; the overlay sits in a
`position: fixed` layer. No three.js UI components are needed.

## What is NOT captured

- **Animator states/clips** — only the controller reference per Animator node
  (`animator.controller`, `statesExported: false`). Expect runtime-driven position,
  alpha and sprite swaps (`HUDButtonAnim`, `HUDButtonSwitcher`, `TitleMenuItem`,
  `ItemIconBase`).
- **9-slice semantics** — the raw `border` (l,b,r,t) from the sprite index is exported;
  no per-sprite slicing rules are inferred. 699 of the 6,771 game sprites have borders.
- **Runtime-populated content** — inventory item icons (815 sprite refs over only 27
  distinct sprites are authored placeholders; `BOX.BUI.ItemIcon.*` sets the real icon
  sprites at runtime), and any text driven by `LanguageTextSelector` at runtime.
- **Layout-group reflow** — `HorizontalLayoutGroup`, `ContentSizeFitter` etc. are listed
  in `components`; exported rects are the *authored* rects, not post-layout.
- **Behaviours** — hover/press transitions, cursor animations, drag & drop
  (`HUDDragTarget`), scroll inertia; `components[]` names them, no logic is exported.
- **TMP glyph tables** (see Fonts).
- **The other ~570 canvases** — widget prefabs and language/Han variants outside the 6
  screens; inventory them with `inspect_ui.py` and extend `SCREENS` in
  `export_layout.py`.

## Re-run (deterministic; safe to diff)

```sh
cd /Users/audrey/项目/dqb-port
.venv/bin/python -I pipeline/ui/inspect_ui.py        # inventory tables -> ui/inventory.{json,txt}
.venv/bin/python -I pipeline/ui/export_layout.py    # 6 layouts -> ui/layouts/*.json
.venv/bin/python -I pipeline/ui/export_layout.py --peek dialog   # 3-level tree spot-check
.venv/bin/python -I pipeline/ui/build_bundle.py      # ui/manifest.json + ui/sprites/
```

Optional probes: `pipeline/ui/probe_shapes.py` (serialized shapes),
`pipeline/ui/debug_canvas.py <name>` (ancestor chain / template-root diagnosis).

Supporting outputs: `ui/inventory.json` (all 579 canvases with per-canvas node/sprite/
text/animator counts and screen candidates), `ui/inventory.txt` (human-readable tables),
`ui/probe_shapes.txt` (field-level shape transcript).
