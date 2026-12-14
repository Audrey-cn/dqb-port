import { existsSync, readFileSync, statSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import {
  CONSOLE_SPRITE_VARS,
  consoleAssetBase,
  consoleSkinHref,
  consoleSpriteCssVars,
  consoleSpriteDir,
  consoleSpriteUrl,
  consoleThemeCssText,
  consoleThemeTokens,
  installConsoleTheme,
  normalizeAssetBase,
  type ConsoleSpriteVarName,
} from '../src/ui/console-theme';

// Resolve from this test file, not process.cwd(), so the suite is cwd-independent.
const ENGINE = dirname(dirname(fileURLToPath(import.meta.url)));
const CONSOLE_DIR = join(ENGINE, 'public', 'assets', 'real', 'ui', 'console');
const SPRITES_JSON = join(CONSOLE_DIR, 'console-sprites.json');
const SKIN_CSS = join(ENGINE, 'src', 'ui', 'console-skin.css');

const hasExport = existsSync(SPRITES_JSON);

interface UnityRect {
  x: number;
  y: number;
  w: number;
  h: number;
}

interface ConsoleSpriteEntry {
  name: string;
  category: string;
  categoryLabel: string;
  role: string;
  file: string;
  exportPath: string;
  urlPath: string;
  bytes: number;
  sha256: string;
  width: number;
  height: number;
  border: [number, number, number, number];
  borderOrder: string;
  cssSlice: [number, number, number, number];
  cssSliceOrder: string;
  pngRect: UnityRect;
  rect: UnityRect;
  pivot: [number, number] | null;
  offset: [number, number] | number[] | null;
  pixelsToUnits: number | null;
  pathId: number | string | null;
  bundleId: string | null;
  texture: {
    name: string;
    png: string;
    width: number;
    height: number;
    container: string | null;
  };
  avgColor: [number, number, number, number];
  usedByScreens: string[];
  sourceEvidence: string;
}

interface ConsoleSpritesDoc {
  schema: string;
  generatedBy: string;
  generatedAt: string;
  sourceIndex: string;
  sourceIndexSha256: string;
  coordinateNote: string;
  quality: { format: string; lossless: boolean; method: number; exact: boolean };
  categories: Record<string, string>;
  count: number;
  totalBytes: number;
  sprites: ConsoleSpriteEntry[];
  manifestSnippet: { path: string; bytes: number; sha256: string }[];
}

/**
 * Dependency-free WebP header reader.
 * Returns null when the buffer is not a readable RIFF/WEBP with a known
 * VP8X / VP8L / VP8 chunk. Used to prove the on-disk pixels match the
 * recorded width/height instead of trusting console-sprites.json alone.
 */
function webpSize(buf: Buffer): { width: number; height: number } | null {
  if (buf.length < 30) return null;
  if (buf.toString('ascii', 0, 4) !== 'RIFF') return null;
  if (buf.toString('ascii', 8, 12) !== 'WEBP') return null;
  let offset = 12;
  while (offset + 8 <= buf.length) {
    const fourcc = buf.toString('ascii', offset, offset + 4);
    const size = buf.readUInt32LE(offset + 4);
    const data = offset + 8;
    if (fourcc === 'VP8X') {
      if (data + 10 > buf.length) return null;
      return {
        width: buf.readUIntLE(data + 4, 3) + 1,
        height: buf.readUIntLE(data + 7, 3) + 1,
      };
    }
    if (fourcc === 'VP8L') {
      if (data + 5 > buf.length) return null;
      const bits = buf.readUInt32LE(data + 1);
      return {
        width: (bits & 0x3fff) + 1,
        height: ((bits >>> 14) & 0x3fff) + 1,
      };
    }
    if (fourcc === 'VP8 ') {
      if (data + 10 > buf.length) return null;
      return {
        width: buf.readUInt16LE(data + 6) & 0x3fff,
        height: buf.readUInt16LE(data + 8) & 0x3fff,
      };
    }
    offset = data + size + (size & 1);
  }
  return null;
}

function loadDoc(): ConsoleSpritesDoc {
  return JSON.parse(readFileSync(SPRITES_JSON, 'utf8')) as ConsoleSpritesDoc;
}

/** `--dq-img-xxx: url("…");` declarations from console-skin.css :root. */
function cssImageVars(css: string): Map<string, string> {
  const out = new Map<string, string>();
  const re = /(--dq-img-[a-z0-9-]+)\s*:\s*url\("([^"]+)"\)/gi;
  for (const m of css.matchAll(re)) out.set(m[1]!, m[2]!);
  return out;
}

/** `--dq-slice-xxx: <number>;` declarations from console-skin.css :root. */
function cssSliceVars(css: string): Map<string, number> {
  const out = new Map<string, number>();
  const re = /(--dq-slice-[a-z0-9-]+)\s*:\s*(\d+)\s*;/gi;
  for (const m of css.matchAll(re)) out.set(m[1]!, Number(m[2]));
  return out;
}

describe('console UI sprite export (console-sprites.json)', () => {
  it('exists and carries a complete, typed manifest', () => {
    expect(hasExport, `missing ${SPRITES_JSON} - run pipeline/ui/export_console_ui.py`).toBe(true);
    const doc = loadDoc();
    expect(doc.schema).toBe('dqb/console-sprites/1');
    expect(doc.generatedBy).toBe('pipeline/ui/export_console_ui.py');
    expect(doc.count).toBeGreaterThan(0);
    expect(doc.count).toBe(doc.sprites.length);
    expect(doc.totalBytes).toBeGreaterThan(0);
    expect(doc.manifestSnippet).toHaveLength(doc.sprites.length);
    // the coordinate note is the load-bearing contract for png_rect / border
    expect(doc.coordinateNote).toContain('left, bottom, right, top');
    expect(doc.coordinateNote).toContain('top, right, bottom, left');
  });

  it('gives every sprite the full provenance record', () => {
    const doc = loadDoc();
    for (const s of doc.sprites) {
      const label = `${s.name} (${s.file})`;
      expect(s.name.length, label).toBeGreaterThan(0);
      expect(s.categoryLabel.length, label).toBeGreaterThan(0);
      expect(s.role.length, label).toBeGreaterThan(0);
      expect(s.exportPath, label).toBe(`assets/real/ui/console/${s.file}`);
      expect(s.urlPath, label).toBe(`/assets/real/ui/console/${s.file}`);
      expect(s.bytes, label).toBeGreaterThan(0);
      expect(s.sha256, label).toMatch(/^[a-f0-9]{64}$/);
      expect(s.width, label).toBeGreaterThan(0);
      expect(s.height, label).toBeGreaterThan(0);
      // rect / pngRect are the verbatim Unity + PNG-space rectangles
      expect(s.pngRect.w, label).toBe(s.width);
      expect(s.pngRect.h, label).toBe(s.height);
      expect(s.rect.w, label).toBe(s.width);
      expect(s.rect.h, label).toBe(s.height);
      expect(s.border, label).toHaveLength(4);
      expect(s.cssSlice, label).toHaveLength(4);
      expect(s.borderOrder, label).toBe('unity-left-bottom-right-top');
      expect(s.cssSliceOrder, label).toBe('top-right-bottom-left');
      expect(s.texture.name.length, label).toBeGreaterThan(0);
      expect(s.texture.png, label).toMatch(/^art\/textures\//);
      expect(s.texture.width, label).toBeGreaterThan(0);
      expect(s.texture.height, label).toBeGreaterThan(0);
      expect(s.sourceEvidence, label).toContain('pipeline/out/art/sprites/index.json');
      expect(s.avgColor, label).toHaveLength(4);
    }
  });

  it('keeps the Unity border verbatim and only reorders it for CSS', () => {
    const doc = loadDoc();
    for (const s of doc.sprites) {
      const [left, bottom, right, top] = s.border;
      // cssSlice must be exactly [top, right, bottom, left]
      expect(s.cssSlice, `${s.name} cssSlice reorder`).toEqual([top, right, bottom, left]);
    }
  });

  it('has legal 9-slice borders on every sprite (4 edges fit inside the art)', () => {
    const doc = loadDoc();
    for (const s of doc.sprites) {
      const label = `${s.name} (${s.file})`;
      const [left, bottom, right, top] = s.border;
      for (const [edge, v] of [
        ['left', left],
        ['bottom', bottom],
        ['right', right],
        ['top', top],
      ] as const) {
        expect(Number.isFinite(v), `${label} ${edge} is a number`).toBe(true);
        expect(v, `${label} ${edge} >= 0`).toBeGreaterThanOrEqual(0);
      }
      expect(left + right, `${label} left+right <= width`).toBeLessThanOrEqual(s.width);
      expect(bottom + top, `${label} bottom+top <= height`).toBeLessThanOrEqual(s.height);
    }
  });

  it('exports real WebP files whose on-disk pixels match the recorded size', () => {
    const doc = loadDoc();
    for (const s of doc.sprites) {
      const label = `${s.name} (${s.file})`;
      const abs = join(CONSOLE_DIR, s.file);
      expect(existsSync(abs), `${label} file exists`).toBe(true);
      const stat = statSync(abs);
      expect(stat.size, `${label} bytes match manifest`).toBe(s.bytes);

      const buf = readFileSync(abs);
      expect(buf.length, `${label} buffer length`).toBe(s.bytes);
      expect(buf.toString('ascii', 0, 4), `${label} RIFF`).toBe('RIFF');
      expect(buf.toString('ascii', 8, 12), `${label} WEBP`).toBe('WEBP');

      const size = webpSize(buf);
      expect(size, `${label} readable WebP header`).not.toBeNull();
      expect(size!.width, `${label} width`).toBe(s.width);
      expect(size!.height, `${label} height`).toBe(s.height);
    }
  });

  it('exports the 11 core console-UI categories the task calls for', () => {
    const doc = loadDoc();
    const required = [
      'window-base',
      'gold-edge',
      'parchment',
      'hp-heart',
      'hunger',
      'base-badge',
      'button-hl',
      'select-frame',
      'arrow-cursor',
      'scroll',
      'tab',
    ];
    for (const cat of required) {
      expect(Object.keys(doc.categories), `category ${cat} declared`).toContain(cat);
      const n = doc.sprites.filter((s) => s.category === cat).length;
      expect(n, `category ${cat} has exported sprites`).toBeGreaterThan(0);
    }
    // v2.2（D18 拍板）后在架 54 件（72 件废旧 9-slice 已排除，见下方排除回归）。
    expect(doc.sprites.length).toBeGreaterThanOrEqual(54);
  });

  it('has a manifest snippet with path + bytes + sha256 ready for real/manifest.json', () => {
    const doc = loadDoc();
    for (const row of doc.manifestSnippet) {
      expect(row.path).toMatch(/^ui\/console\/.+\.webp$/);
      expect(row.bytes).toBeGreaterThan(0);
      expect(row.sha256).toMatch(/^[a-f0-9]{64}$/);
    }
    // snippet must agree with the sprite records
    const byFile = new Map(doc.sprites.map((s) => [s.file, s]));
    for (const row of doc.manifestSnippet) {
      const file = row.path.replace(/^ui\/console\//, '');
      const s = byFile.get(file);
      expect(s, `snippet row ${row.path} has a sprite record`).toBeTruthy();
      expect(row.bytes).toBe(s!.bytes);
      expect(row.sha256).toBe(s!.sha256);
    }
  });

  it('traces every sprite back to a real atlas rectangle inside its texture', () => {
    const doc = loadDoc();
    for (const s of doc.sprites) {
      const label = `${s.name} (${s.file})`;
      const { x, y, w, h } = s.pngRect;
      expect(x, `${label} pngRect.x`).toBeGreaterThanOrEqual(0);
      expect(y, `${label} pngRect.y`).toBeGreaterThanOrEqual(0);
      expect(x + w, `${label} pngRect within texture width`).toBeLessThanOrEqual(s.texture.width);
      expect(y + h, `${label} pngRect within texture height`).toBeLessThanOrEqual(s.texture.height);
    }
  });
});

describe('console-skin.css 9-slice tokens stay in sync with the export', () => {
  const css = hasExport ? readFileSync(SKIN_CSS, 'utf8') : '';

  it('exists and declares border-image based chrome', () => {
    expect(existsSync(SKIN_CSS), `missing ${SKIN_CSS}`).toBe(true);
    expect(css).toContain('border-image-slice');
    expect(css).toContain('border-image-source');
    // anti-stretch guard: no whole-sprite 100% 100% stretching of bordered art
    expect(css).not.toContain('border-image-width: inherit');
    expect(css).not.toContain('background-repeat: stretch');
  });

  it('declares exactly the --dq-img-* variables the TS API knows about', () => {
    const declared = cssImageVars(css);
    const fromTs = new Set(Object.keys(CONSOLE_SPRITE_VARS));
    const fromCss = new Set(declared.keys());
    for (const name of fromTs) {
      expect(fromCss, `CSS declares ${name}`).toContain(name);
    }
    for (const name of fromCss) {
      expect(fromTs, `TS maps ${name}`).toContain(name);
    }
    expect(fromCss.size).toBe(fromTs.size);
  });

  it('points every --dq-img-* default at its exported WebP', () => {
    const doc = loadDoc();
    const exported = new Set(doc.sprites.map((s) => s.file));
    const declared = cssImageVars(css);
    for (const [name, url] of declared) {
      const file = CONSOLE_SPRITE_VARS[name as ConsoleSpriteVarName];
      expect(file, `${name} is a known sprite var`).toBeTruthy();
      expect(exported, `${name} -> ${file} is exported`).toContain(file);
      expect(url, `${name} default url`).toBe(`/assets/real/ui/console/${file}`);
    }
  });

  it('pins --dq-slice-* corner thicknesses to the exported cssSlice values', () => {
    const doc = loadDoc();
    const slices = cssSliceVars(css);
    const byFile = new Map(doc.sprites.map((s) => [s.file, s]));

    const expectSlice = (varName: string, file: string, edge: 0 | 1 | 2 | 3) => {
      const s = byFile.get(file);
      expect(s, `${file} is exported`).toBeTruthy();
      const want = s!.cssSlice[edge];
      expect(slices.has(varName), `CSS declares ${varName}`).toBe(true);
      expect(slices.get(varName), `${varName} == ${file} cssSlice[${edge}]`).toBe(want);
    };

    // window base / alias / select / buttons / tabs / parchment
    expectSlice('--dq-slice-window', 'BS_HUD_Window.webp', 0);
    expectSlice('--dq-slice-alias', 'BS_HUD_Window_Alias.webp', 0);
    expectSlice('--dq-slice-select', 'Select_Win.webp', 0);
    expectSlice('--dq-slice-select-eff', 'Select_Win_Eff.webp', 0);
    expectSlice('--dq-slice-btn', 'SP_Button70.webp', 1);
    expectSlice('--dq-slice-btn-make', 'BS_Craft_Make_Button.webp', 1);
    expectSlice('--dq-slice-tab-l', 'BS_TypeColumn_Now.webp', 3);
    expectSlice('--dq-slice-tab-r', 'BS_TypeColumn_Now.webp', 1);
    expectSlice('--dq-slice-title-l', 'BS_Craft_TitleWindow.webp', 1);
    expectSlice('--dq-slice-action-l', 'Hud_ActionWin.webp', 1);
    expectSlice('--dq-slice-parchment-l', 'Craft_Frame_item.webp', 3);
    expectSlice('--dq-slice-parchment-b', 'Craft_Frame_item.webp', 2);
    expectSlice('--dq-slice-parchment-r', 'Craft_Frame_item.webp', 1);
    expectSlice('--dq-slice-parchment-t', 'Craft_Frame_item.webp', 0);
    expectSlice('--dq-slice-fill', 'HUD_window_BK2.webp', 0);
    expectSlice('--dq-slice-scroll-track', 'ScrollBar_Under.webp', 0);
    expectSlice('--dq-slice-scroll-thumb', 'Scroll_Center_C.webp', 0);
  });
});

describe('console-theme.ts API', () => {
  it('normalizes asset bases', () => {
    expect(normalizeAssetBase()).toBe('/assets/');
    expect(normalizeAssetBase('')).toBe('/assets/');
    expect(normalizeAssetBase('assets')).toBe('/assets/');
    expect(normalizeAssetBase('/dqb/assets')).toBe('/dqb/assets/');
    expect(normalizeAssetBase('/dqb/assets/')).toBe('/dqb/assets/');
    expect(consoleAssetBase('x')).toBe('/x/');
  });

  it('builds sprite URLs under any base', () => {
    expect(consoleSpriteUrl('BS_HUD_Window.webp')).toBe(
      '/assets/real/ui/console/BS_HUD_Window.webp',
    );
    expect(consoleSpriteUrl('BS_HUD_Window.webp', '/dqb/assets/')).toBe(
      '/dqb/assets/real/ui/console/BS_HUD_Window.webp',
    );
    expect(consoleSpriteDir()).toBe('/assets/real/ui/console/');
    expect(consoleSkinHref()).toBe('/assets/real/ui/console/console-skin.css');
    expect(consoleSkinHref('/dqb/assets')).toBe('/dqb/assets/real/ui/console/console-skin.css');
  });

  it('emits url("…") values for every sprite var', () => {
    const vars = consoleSpriteCssVars();
    expect(Object.keys(vars)).toHaveLength(Object.keys(CONSOLE_SPRITE_VARS).length);
    for (const [name, value] of Object.entries(vars)) {
      expect(value, name).toMatch(/^url\("\/assets\/real\/ui\/console\/[A-Za-z0-9._-]+\.webp"\)$/);
      const file = CONSOLE_SPRITE_VARS[name as ConsoleSpriteVarName];
      expect(value, name).toContain(file);
    }
  });

  it('recomputes every sprite var when the base changes', () => {
    const vars = consoleSpriteCssVars('/dqb/assets');
    for (const value of Object.values(vars)) {
      expect(value).toContain('"/dqb/assets/real/ui/console/');
    }
  });

  it('lists typed theme tokens with evidence grades', () => {
    const tokens = consoleThemeTokens();
    expect(tokens.length).toBeGreaterThan(20);
    for (const t of tokens) {
      expect(t.name.startsWith('--dq-'), t.name).toBe(true);
      expect(t.value.length, t.name).toBeGreaterThan(0);
      expect(['A', 'B'], t.name).toContain(t.evidence);
    }
    // slice tokens are the A-grade originals
    const slice = tokens.filter((t) => t.group === 'slice');
    expect(slice.length).toBeGreaterThanOrEqual(10);
    expect(slice.every((t) => t.evidence === 'A')).toBe(true);
    // colour tokens are B-grade web adaptation
    const color = tokens.filter((t) => t.group === 'color');
    expect(color.length).toBeGreaterThanOrEqual(10);
    expect(color.every((t) => t.evidence === 'B')).toBe(true);
  });

  it('serialises :root text containing every sprite var and token', () => {
    const text = consoleThemeCssText();
    expect(text.startsWith(':root {')).toBe(true);
    for (const name of Object.keys(CONSOLE_SPRITE_VARS)) {
      expect(text, name).toContain(`${name}: url("`);
    }
    for (const t of consoleThemeTokens()) {
      expect(text, t.name).toContain(`${t.name}: ${t.value};`);
    }
  });

  it('installs a no-op handle outside a DOM and can dispose safely', () => {
    const handle = installConsoleTheme();
    expect(handle.link).toBeNull();
    expect(handle.style).toBeNull();
    expect(() => handle.dispose()).not.toThrow();
  });
});

/**
 * v2.2（D18 拍板，2026-12-14）：v2.1 矢量重制后失引用的 72 件废旧 9-slice
 * 光栅（9 断链 var + 63 未挂 var，460.7 KiB）已从导出目录排除。本组为永久
 * 防回潮回归：这些文件不得回架、不得回流 manifest；留档见
 * artifacts/qa/v2.2-ui-cleanup/console-sprites-126-backup.json。
 */
describe('v2.2 D18 废旧 9-slice 光栅保持排除', () => {
  const REMOVED = [
    'Action_WinBase1.webp',
    'BC_GoldFrame.webp',
    'BS_Action_WinArrow.webp',
    'BS_Bread_Percent.webp',
    'BS_Build_NameWinMark.webp',
    'BS_CM_NameFrame.webp',
    'BS_CM_Word_Frame.webp',
    'BS_ConfigSelect.webp',
    'BS_ConfigWin.webp',
    'BS_Config_ArrowDown.webp',
    'BS_Config_ArrowUp.webp',
    'BS_Count_Win.webp',
    'BS_Craft_ButtonMinus.webp',
    'BS_Craft_ButtonMinus_Push.webp',
    'BS_Craft_ButtonPlus.webp',
    'BS_Craft_ButtonPlus_Push.webp',
    'BS_Craft_IconFrame.webp',
    'BS_Craft_Make_Window.webp',
    'BS_Craft_Title_icom_00.webp',
    'BS_Craft_WindowUp.webp',
    'BS_Favorite_Mark.webp',
    'BS_Font_Menu.webp',
    'BS_Guide_Window.webp',
    'BS_HUD_Bread.webp',
    'BS_HUD_Btn_Ham.webp',
    'BS_HUD_Btn_Ham_Push.webp',
    'BS_HUD_Btn_Item.webp',
    'BS_HUD_Btn_Item_Push.webp',
    'BS_HUD_E.webp',
    'BS_HUD_HP.webp',
    'BS_HUD_MAX.webp',
    'BS_HUD_NEXT.webp',
    'BS_Item_Arrow.webp',
    'BS_PB_itemBtn.webp',
    'BS_PB_itemBtnPush.webp',
    'BS_Quantity_Win_Expo.webp',
    'BS_Save_Win.webp',
    'BS_Title_Place.webp',
    'BS_Tutorial_Win.webp',
    'BS_TypeChoice.webp',
    'BS_TypeChoice_Fream.webp',
    'BS_TypeChoice_Push.webp',
    'BS_Type_column_Now.webp',
    'BS_Type_column_around.webp',
    'BS_Unknown_Win.webp',
    'BS__Craft_Cursor.webp',
    'BS_window_BK2.webp',
    'Background.webp',
    'Blueprint_Window.webp',
    'Build_NameWin.webp',
    'Buildmode_CentarMark.webp',
    'Craft_Frame_material.webp',
    'Craft_Number_Frame.webp',
    'HUD_Btn_Jump.webp',
    'HUD_Craft_Button.webp',
    'HUD_Craft_Make_Cursor.webp',
    'HUD_Craft_Make_Cursor_Push.webp',
    'HUD_Craft__IconFrame.webp',
    'HUD_HP_Flame.webp',
    'HUD_HP_Flame_Under.webp',
    'HUD_HP_Gauge.webp',
    'Hud_ActionWin_Chooing2.webp',
    'Hud_ActionWin_Hamon.webp',
    'Icon_Bread.webp',
    'Icon_HP.webp',
    'Item_Have_Frame.webp',
    'Item_Number_Frame.webp',
    'Item_Selected.webp',
    'SP_Btn70_Hamon2.webp',
    'Save_Win_Select.webp',
    'Scroll_DownBtn.webp',
    'Scroll_UpBtn.webp',
  ];

  it('keeps exactly 72 known-dead sprites out of the export manifest', () => {
    expect(REMOVED).toHaveLength(72);
    const doc = loadDoc();
    const byFile = new Set(doc.sprites.map((s) => s.file));
    for (const file of REMOVED) {
      expect(byFile, `${file} must stay out of console-sprites.json`).not.toContain(file);
    }
    expect(doc.count).toBe(54);
    expect(doc.sprites.length).toBe(54);
  });

  it('keeps the removed raster files off disk', () => {
    for (const file of REMOVED) {
      expect(existsSync(join(CONSOLE_DIR, file)), `${file} must stay deleted`).toBe(false);
    }
  });

  it('keeps no --dq-img-* var pointing at a removed sprite', () => {
    const ts = readFileSync(join(ENGINE, 'src', 'ui', 'console-theme.ts'), 'utf8');
    const css = readFileSync(SKIN_CSS, 'utf8');
    const removed = new Set(REMOVED);
    for (const m of ts.matchAll(/'([A-Za-z0-9._-]+\.webp)'/g)) {
      expect(removed, `TS map keeps ${m[1]} out`).not.toContain(m[1]);
    }
    for (const m of css.matchAll(/\/ui\/console\/([A-Za-z0-9._-]+\.webp)/g)) {
      expect(removed, `CSS url keeps ${m[1]} out`).not.toContain(m[1]);
    }
  });
});
