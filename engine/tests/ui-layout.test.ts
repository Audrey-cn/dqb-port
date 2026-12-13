import { decodeTable } from '../src/assets/loaders/table';
import { gunzipSync } from 'node:zlib';
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  absoluteBox,
  accumulateAlpha,
  findNode,
  hotbarLayout,
  layoutBox,
  parseUiFile,
  quatToCss,
  scalerScale,
  sliceCss,
  tmpPlain,
  transformBox,
  type UguiNode,
} from '../src/ui/layout';

// ---------------------------------------------------------------------------
// uGUI driven-rect math (anchorMin/Max + anchoredPosition + sizeDelta + pivot)
// ---------------------------------------------------------------------------

function node(rect: Partial<NonNullable<UguiNode['rect']>>, extra: Partial<UguiNode> = {}): UguiNode {
  return {
    name: extra.name ?? 'n',
    rect: {
      anchorMin: [0, 0],
      anchorMax: [0, 0],
      pivot: [0.5, 0.5],
      sizeDelta: [0, 0],
      anchoredPosition: [0, 0],
      ...rect,
    },
    ...extra,
  };
}

describe('layoutBox (anchor/pivot -> CSS numbers)', () => {
  it('places a point-anchored rect from anchoredPosition and pivot', () => {
    // Parent 1000x500 (CSS y-down); child 128x128 centred at (560, 200 y-up).
    const child = node({
      anchorMin: [0.5, 0.5],
      anchorMax: [0.5, 0.5],
      pivot: [0.5, 0.5],
      sizeDelta: [128, 128],
      anchoredPosition: [60, -50],
    });
    const box = layoutBox(child, 1000, 500);
    // x: anchor 500 + 60 - 64 = 496 .. 624
    expect(box.left).toBeCloseTo(496);
    expect(box.width).toBeCloseTo(128);
    // y (y-up): anchor 250 - 50 - 64 = 136 .. 264 -> CSS top = 500 - 264 = 236
    expect(box.top).toBeCloseTo(236);
    expect(box.height).toBeCloseTo(128);
  });

  it('stretches across the parent when anchors span 0..1', () => {
    const child = node({
      anchorMin: [0, 0],
      anchorMax: [1, 1],
      pivot: [0.5, 0.5],
      sizeDelta: [0, 0],
      anchoredPosition: [0, 0],
    });
    const box = layoutBox(child, 1000, 500);
    expect(box).toEqual({ left: 0, top: 0, width: 1000, height: 500 });
  });

  it('adds sizeDelta to the anchor span and offsets by pivot', () => {
    const child = node({
      anchorMin: [0, 0.5],
      anchorMax: [0, 0.5],
      pivot: [0, 0.5],
      sizeDelta: [200, 100],
      anchoredPosition: [20, 0],
    });
    const box = layoutBox(child, 1000, 500);
    expect(box.left).toBeCloseTo(20); // 0 + 20 - 0*200
    expect(box.width).toBeCloseTo(200);
    expect(box.top).toBeCloseTo(200); // 250 - 50 -> CSS 500 - 300
    expect(box.height).toBeCloseTo(100);
  });

  it('anchors plain-Transform wrappers to a zero-size rect at the parent pivot', () => {
    const wrapper: UguiNode = {
      name: 't',
      transformOnly: true,
      localPosition: [10, -20, 0],
    };
    const box = transformBox(wrapper, 400, 200, [0.5, 0.5]);
    expect(box).toEqual({ left: 200 + 10, top: 100 + 20, width: 0, height: 0 });
  });
});

// ---------------------------------------------------------------------------
// Quaternion -> CSS rotation / flips
// ---------------------------------------------------------------------------

describe('quatToCss', () => {
  it('maps identity and z-rotations', () => {
    expect(quatToCss([0, 0, 0, 1])).toEqual({ deg: 0, flipX: false, flipY: false });
    const quarter = quatToCss([0, 0, -Math.SQRT1_2, Math.SQRT1_2]);
    expect(quarter.deg).toBeCloseTo(-90);
    expect(quatToCss([0, 0, 1, 0]).deg).toBeCloseTo(180);
  });

  it('maps pure x/y 180-degree quaternions to flips', () => {
    expect(quatToCss([0, 1, 0, 0])).toEqual({ deg: 0, flipX: true, flipY: false });
    expect(quatToCss([1, 0, 0, 0])).toEqual({ deg: 0, flipX: false, flipY: true });
    expect(quatToCss([1, 1, 0, 0])).toEqual({ deg: 0, flipX: true, flipY: true });
  });
});

// ---------------------------------------------------------------------------
// CanvasScaler emulation
// ---------------------------------------------------------------------------

describe('scalerScale (letterbox scale for the reference sheet)', () => {
  it('expand picks the smaller axis scale', () => {
    expect(scalerScale({ kind: 'expand' }, [1920, 960], 1280, 720)).toBeCloseTo(1280 / 1920);
    expect(scalerScale({ kind: 'expand' }, [1920, 960], 1920, 480)).toBeCloseTo(0.5);
  });

  it('match lerps on the log scale like Unity', () => {
    const ref: [number, number] = [1920, 1080];
    const w = 1600;
    const h = 1200;
    const sx = w / ref[0];
    const sy = h / ref[1];
    expect(scalerScale({ kind: 'match', match: 0 }, ref, w, h)).toBeCloseTo(sx);
    expect(scalerScale({ kind: 'match', match: 1 }, ref, w, h)).toBeCloseTo(sy);
    expect(scalerScale({ kind: 'match', match: 0.5 }, ref, w, h)).toBeCloseTo(Math.sqrt(sx * sy));
  });

  it('worldspace fits like expand', () => {
    expect(scalerScale({ kind: 'worldspace', pixelsPerUnit: 2 }, [1920, 1080], 960, 540)).toBeCloseTo(0.5);
  });
});

// ---------------------------------------------------------------------------
// 9-slice border math
// ---------------------------------------------------------------------------

describe('sliceCss (sprite border -> CSS border-image)', () => {
  it('converts Unity left,bottom,right,top to CSS top,right,bottom,left', () => {
    const slice = sliceCss([16, 184, 15, 178], true);
    expect(slice).toEqual({ top: 178, right: 15, bottom: 184, left: 16, fill: true });
  });

  it('treats missing/zero borders as a whole-image stretch', () => {
    expect(sliceCss(null, true)).toEqual({ top: 0, right: 0, bottom: 0, left: 0, fill: true });
    expect(sliceCss([0, 0, 0, 0], false).fill).toBe(false);
    expect(sliceCss([5, undefined as unknown as number, 7, 9], true)).toEqual({
      top: 9,
      right: 7,
      bottom: 0,
      left: 5,
      fill: true,
    });
  });
});

// ---------------------------------------------------------------------------
// Alpha cascade, TMP stripping, hotbar breakpoints
// ---------------------------------------------------------------------------

describe('accumulateAlpha / tmpPlain / hotbarLayout', () => {
  it('cascades CanvasGroup alpha over the subtree', () => {
    expect(accumulateAlpha(1, { name: 'a' })).toBe(1);
    expect(accumulateAlpha(0.5, { name: 'a', canvasGroup: { alpha: 0.5 } })).toBeCloseTo(0.25);
  });

  it('strips TMP tags and keeps authored ja literals', () => {
    expect(tmpPlain('<color(0xFF00EEFF)>[回復アイテム]</color> HP<br>15 かいふく')).toBe(
      '[回復アイテム] HP\n15 かいふく',
    );
  });

  it('keeps the hotbar legible from desktop down to phone widths', () => {
    const desktop = hotbarLayout(9, 1600);
    expect(desktop.slot).toBe(84);
    expect(desktop.showNames).toBe(true);
    const phone = hotbarLayout(9, 393);
    expect(phone.showNames).toBe(false);
    expect(phone.slot).toBeGreaterThanOrEqual(34);
    expect(9 * phone.slot + 8 * phone.gap).toBeLessThanOrEqual(393 - 20);
  });
});

// ---------------------------------------------------------------------------
// Tree walking + parser
// ---------------------------------------------------------------------------

const TREE: UguiNode = {
  name: 'Root',
  path: 'Root',
  rect: {
    anchorMin: [0, 0], anchorMax: [0, 0], pivot: [0, 0], sizeDelta: [0, 0], anchoredPosition: [0, 0],
  },
  children: [
    node({
      anchorMin: [0, 0],
      anchorMax: [1, 1],
      pivot: [0.5, 0.5],
      sizeDelta: [0, 0],
      anchoredPosition: [0, 0],
    }, {
      name: 'Fill',
      path: 'Root/Fill',
      children: [
        node({
          anchorMin: [0.5, 0.5],
          anchorMax: [0.5, 0.5],
          pivot: [0.5, 0.5],
          sizeDelta: [128, 128],
          anchoredPosition: [60, -50],
        }, { name: 'Aim', path: 'Root/Fill/Aim' }),
      ],
    }),
  ],
};

describe('findNode / absoluteBox', () => {
  it('resolves nodes by exported path', () => {
    expect(findNode(TREE, 'Root/Fill/Aim')?.name).toBe('Aim');
    expect(findNode(TREE, 'Root/Nope')).toBeNull();
  });

  it('computes the absolute box through the anchor chain', () => {
    const hit = absoluteBox(TREE, 'Root/Fill/Aim', 1000, 500);
    expect(hit).not.toBeNull();
    expect(hit!.box).toEqual({ left: 496, top: 236, width: 128, height: 128 });
    expect(hit!.parentSize).toEqual([1000, 500]);
    expect(hit!.parentPivot).toEqual([0.5, 0.5]);
  });
});

describe('parseUiFile', () => {
  it('rejects foreign shapes with a readable error', () => {
    expect(() => parseUiFile({ schema: 'other' })).toThrow(/schema/);
    expect(() => parseUiFile({ schema: 'ui-lab/ui/1', screens: {}, sprites: {} })).toThrow(/screens/);
    expect(() => parseUiFile({
      schema: 'ui-lab/ui/1',
      screens: {
        hud: { referenceResolution: [1920, 960], scaler: { kind: 'expand' }, root: { name: 'H' } },
      },
      sprites: {},
    })).toThrow(/dialog/);
  });

  it('accepts a minimal valid payload', () => {
    const file = parseUiFile({
      schema: 'ui-lab/ui/1',
      screens: Object.fromEntries(['hud', 'dialog', 'craft'].map((slug) => [slug, {
        referenceResolution: [1920, 960],
        scaler: { kind: 'expand' },
        root: { name: slug },
      }])),
      sprites: { 'a.png': { name: 'A', border: [1, 2, 3, 4] } },
    });
    expect(file.sprites['a.png'].border).toEqual([1, 2, 3, 4]);
  });
});

// ---------------------------------------------------------------------------
// Contract against the synced real payload (skipped when not synced)
// ---------------------------------------------------------------------------

const REAL_UI = join(process.cwd(), 'public', 'assets', 'real', 'ui', 'ui.json');

describe('real/ui/ui.json contract (wave 6-C sync)', () => {
  const present = existsSync(REAL_UI);
  it.skipIf(!present)('reads compressed bytes and transparently decompressed responses identically', async () => {
    const bytes=readFileSync(REAL_UI+'.gz');
    const zipped=await decodeTable(bytes,REAL_UI+'.gz');
    const plain=await decodeTable(gunzipSync(bytes),REAL_UI+'.gz');
    expect(JSON.stringify(zipped)===JSON.stringify(plain)).toBe(true);
  });
  it.skipIf(!present)('publishes the complete five-screen layout in the production gzip', () => {
    const body = gunzipSync(readFileSync(REAL_UI+'.gz')).toString();
    expect(body === readFileSync(REAL_UI, 'utf8')).toBe(true);
    const file = JSON.parse(body);
    for (const key of ['hud','craft','dialog','inventory','map_time']) {
      expect(file.screens[key]?.root?.name).toBeTruthy();
    }
  });
  it.skipIf(!present)('resolves the hud crosshair near the sheet centre', () => {
    const ui = parseUiFile(JSON.parse(readFileSync(REAL_UI, 'utf8')));
    const [refW, refH] = ui.screens.hud.referenceResolution;
    expect([refW, refH]).toEqual([1920, 960]);
    expect(ui.screens.hud.scaler.kind).toBe('expand');
    const aim = absoluteBox(ui.screens.hud.root, 'HUD/HUD_IdleCanvas/Aim', refW, refH);
    expect(aim).not.toBeNull();
    expect(aim!.box.width).toBeCloseTo(128);
    expect(aim!.box.height).toBeCloseTo(128);
    // The build-aim sits within a few tens of px of the sheet centre.
    expect(Math.abs(aim!.box.left + aim!.box.width / 2 - refW / 2)).toBeLessThan(60);
    expect(Math.abs(aim!.box.top + aim!.box.height / 2 - refH / 2)).toBeLessThan(80);
  });

  it.skipIf(!present)('keeps the authored ja notice text on the banner node', () => {
    const ui = parseUiFile(JSON.parse(readFileSync(REAL_UI, 'utf8')));
    const notice = findNode(
      ui.screens.hud.root,
      'HUD/HUD_IdleCanvas/Ups/HUD_Notice/NoticeBody/NoticeText',
    );
    expect(notice?.text?.str).toBe('ポインタモード：ＯＮ');
  });

  it.skipIf(!present)('exposes the chrome sprites the layout HUD looks up by name', () => {
    const ui = parseUiFile(JSON.parse(readFileSync(REAL_UI, 'utf8')));
    for (const name of [
      'SP_Button70', 'BS_Craft_Make_Window', 'BS__Craft_Cursor', 'Craft_Frame_material',
      'BS_Craft_TitleWindow', 'BS_PB_itemBtn', 'Action_WinBase1', 'BS_Action_WinArrow',
      'BS_Build_NameWin', 'BS_Aim',
    ]) {
      const hit = Object.values(ui.sprites).some((record) => record.name === name);
      expect(hit, `sprite ${name} missing from real/ui/ui.json`).toBe(true);
    }
  });
});
