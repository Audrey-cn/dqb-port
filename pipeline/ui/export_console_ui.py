#!/usr/bin/env python3
"""Stage 3A - export DQB1 console-UI core sprites to WebP + console-sprites.json.

Read-only inputs (never written):
  pipeline/out/art/sprites/index.json        6,771 Unity Sprite records (png_rect + border)
  pipeline/out/art/textures/**/*.png         atlas texture PNGs referenced by that index
  pipeline/out/ui/layouts/{hud,craft,dialog,inventory,main_menu,map_time}.json
  pipeline/out/ui/manifest.json              screen -> sprite usage counts

Outputs (regenerated on every run, idempotent):
  engine/public/assets/real/ui/console/*.webp
  engine/public/assets/real/ui/console/console-sprites.json

The JSON keeps the original Unity 9-slice `border` verbatim ([left, bottom, right,
top], pixels) and adds the CSS ordering `cssSlice` ([top, right, bottom, left]) that
`border-image-slice` expects, plus png_rect / texture provenance / sha256 so the
WebP can be traced back to the exact atlas rectangle.

usage (repo root):
  .venv/bin/python -I -B pipeline/ui/export_console_ui.py
"""
from __future__ import annotations

import hashlib
import json
import os
import re
import shutil
import sys
from datetime import datetime, timezone

# ---------------------------------------------------------------- paths

REPO = os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
OUT_INDEX = os.path.join(REPO, "pipeline", "out", "art", "sprites", "index.json")
OUT_TEXTURES = os.path.join(REPO, "pipeline", "out", "art", "textures")
OUT_LAYOUTS = os.path.join(REPO, "pipeline", "out", "ui", "layouts")
OUT_UI_MANIFEST = os.path.join(REPO, "pipeline", "out", "ui", "manifest.json")
DEST_DIR = os.path.join(REPO, "engine", "public", "assets", "real", "ui", "console")
DEST_JSON = os.path.join(DEST_DIR, "console-sprites.json")

# ------------------------------------------------------------ categories

CATEGORIES: dict[str, str] = {
    "window-base": "窗口底框",
    "gold-edge": "金边",
    "parchment": "羊皮纸",
    "hp-heart": "心形 HP",
    "hunger": "饱腹度",
    "base-badge": "据点徽章",
    "button-hl": "按钮高亮",
    "select-frame": "选中框",
    "arrow-cursor": "箭头光标",
    "scroll": "卷轴边框",
    "tab": "分页标签",
}

# (sprite name, texture name, category, role)
# sprite name / texture name are exact records from pipeline/out/art/sprites/index.json.
# The pair (name, textureName) is unique in the index for every row below.
SELECT: list[tuple[str, str, str, str]] = [
    # ---------------------------------------------------------- window-base
    ("BS_HUD_Window", "BS_HUD_Menu", "window-base", "主窗口 9-slice 底框（背包/主菜单/通用弹窗）"),
    ("BS_HUD_Window", "BS_SYS_Win", "window-base", "主窗口底框（主菜单 layout 同名变体）"),
    ("BS_HUD_Window_Alias", "BS_HUD_Menu", "window-base", "主窗口底框高光/别名层（叠在 BS_HUD_Window 上）"),
    ("HUD_window_BK2", "HUD_window", "window-base", "深色窗口内衬（32x32 平铺底）"),
    ("Action_WinBase1", "HUD_window", "window-base", "动作气泡窗底（对白/交互气泡）"),
    ("Hud_ActionWin", "Hud_Win_Parts", "window-base", "动作窗体 9-slice"),
    ("Hud_ActionWin_Frame", "Hud_Win_Parts", "window-base", "动作窗外框 9-slice"),
    ("Hud_ActionWin_Chooing2", "Hud_Win_Parts", "window-base", "动作窗选中态"),
    ("Hud_ActionWin_Hamon", "Hud_Win_Parts", "window-base", "动作窗辉光"),
    ("BS_Craft_Window", "BS_Craft_parts", "window-base", "制作窗竖长 9-slice 底框"),
    ("BS_Craft_WindowUp", "BS_Craft_parts", "window-base", "制作窗上缘 9-slice"),
    ("BS_Craft_Make_Window", "BS_Craft_parts", "window-base", "制作确认弹窗 9-slice 底框"),
    ("BS_Craft_TitleWindow", "BS_Craft_parts", "window-base", "制作窗标题栏 9-slice"),
    ("Craft_Frame_item", "Craft_Frame_item", "window-base", "制作窗整幅外框（物品栏侧）"),
    ("Craft_Frame_material", "Craft_Frame_material", "window-base", "制作窗整幅外框（材料侧）"),
    ("BS_Tutorial_Win", "BS_SYS_Win", "window-base", "教学提示窗 9-slice"),
    ("BS_Unknown_Win", "BS_SYS_Win", "window-base", "未知/锁定窗 9-slice"),
    ("BS_ConfigWin", "BS_SYS_Win", "window-base", "设置窗 9-slice"),
    ("BS_Save_Win", "BS_Save", "window-base", "存档窗 9-slice"),
    ("BS_Guide_Window", "BS_SYS_Win", "window-base", "引导条 9-slice"),
    ("BS_Count_Win", "BS_Craft_parts", "window-base", "数量窗 9-slice"),
    ("BS_Quantity_Win_Expo", "BS_Craft_parts", "window-base", "数量窗气泡尖角 9-slice"),
    ("Blueprint_Window", "Blueprint_Parts", "window-base", "蓝图窗 9-slice"),
    ("Blueprint_PopUp_window", "Blueprint_Parts", "window-base", "蓝图弹窗 9-slice"),
    ("BS_window_BK2", "BS_SYS_Win", "window-base", "系统窗内衬 9-slice"),
    # ------------------------------------------------------------ gold-edge
    ("HUD_window_Line", "HUD_window_Line", "gold-edge", "窗口金线分隔条"),
    ("Select_Win_Eff", "BS_SYS_Win", "gold-edge", "金边辉光框（选中浮层）"),
    ("BC_GoldFrame", "BuildCard_Parts0", "gold-edge", "竖长金边框（建筑卡/长面板）"),
    ("BS_RoomName_Plate", "BS_HUD_Menu", "gold-edge", "铭牌金边底板（房间/据点名）"),
    ("Item_Have_Frame", "ItemCommand", "gold-edge", "持有数金边框"),
    ("Craft_Number_Frame", "Craft_Number", "gold-edge", "制作数量金边框"),
    ("Item_Number_Frame", "ItemCommand", "gold-edge", "物品数量框"),
    ("BS_Favorite_Mark", "BS_SYS_Win", "gold-edge", "收藏金星标记"),
    # ----------------------------------------------------------- parchment
    ("BC_BGFrame", "BuildCard_Parts1", "parchment", "羊皮纸卷轴外框 9-slice"),
    ("BC_BGTile", "BuildCard_Parts1", "parchment", "羊皮纸平铺底 32x32"),
    ("BC_PrayerFrame", "BuildCard_Parts1", "parchment", "羊皮纸内框 9-slice"),
    ("Background", "Background", "parchment", "通用浅色面板底 32x32（羊皮纸/纯色体）"),
    # ------------------------------------------------------------- hp-heart
    ("BS_Icon_HP", "BS_HUD_Menu", "hp-heart", "心形 HP 图标"),
    ("Icon_HP", "HUD_Menu00", "hp-heart", "心形 HP 图标（HUD_Menu00 变体）"),
    ("BS_Gauge_HP", "BS_HUD_Menu", "hp-heart", "HP 槽填充条"),
    ("BS_BG_HP", "BS_HUD_Menu", "hp-heart", "HP 槽底"),
    ("BS_HUD_HP", "BS_HUD_icon", "hp-heart", "HUD HP 组合件（心形+槽）"),
    ("HUD_HP_Gauge", "Hud_Win_Parts", "hp-heart", "动作窗 HP 条"),
    ("HUD_HP_Flame", "Hud_Win_Parts", "hp-heart", "HP 火焰端头 9-slice"),
    ("HUD_HP_Flame_Under", "Hud_Win_Parts", "hp-heart", "HP 火焰底层 9-slice"),
    # -------------------------------------------------------------- hunger
    ("BS_Icon_Bread", "BS_HUD_Menu", "hunger", "饱腹度（面包）图标"),
    ("Icon_Bread", "HUD_Menu00", "hunger", "饱腹度图标（HUD_Menu00 变体）"),
    ("BS_Gauge_Bread", "BS_HUD_Menu", "hunger", "饱腹度槽填充条"),
    ("BS_BG_Bread", "BS_HUD_Menu", "hunger", "饱腹度槽底"),
    ("BS_HUD_Bread", "BS_HUD_icon", "hunger", "HUD 饱腹度组合件"),
    ("BS_Bread_Percent", "BS_HUD_Menu", "hunger", "饱腹度百分比点"),
    # ---------------------------------------------------------- base-badge
    ("BS_HUD_CAMP", "BS_HUD_icon", "base-badge", "据点 CAMP 徽章"),
    ("BS_Build_NameWinMark", "BS_HUD_Menu", "base-badge", "据点名牌标记"),
    ("Build_NameWin", "HUD_Menu00", "base-badge", "据点名牌底板 9-slice"),
    ("BS_HUD_Star", "BS_HUD_icon", "base-badge", "星级徽章"),
    ("BS_HUD_pts", "BS_HUD_icon", "base-badge", "据点点数徽章"),
    ("BS_HUD_LV", "BS_HUD_icon", "base-badge", "等级徽章"),
    ("BS_HUD_NEW_l", "BS_HUD_icon", "base-badge", "NEW 徽章（大）"),
    ("BS_HUD_NEW_s", "BS_HUD_icon", "base-badge", "NEW 徽章（小）"),
    ("BS_HUD_check", "BS_HUD_icon", "base-badge", "完成勾选徽章"),
    ("BS_HUD_E", "BS_HUD_icon", "base-badge", "E 交互提示徽章"),
    ("BS_HUD_NEXT", "BS_HUD_icon", "base-badge", "NEXT 徽章"),
    ("BS_HUD_MAX", "BS_HUD_icon", "base-badge", "MAX 徽章"),
    ("BS_Title_Place", "BS_HUD_Menu", "base-badge", "地名铭牌 9-slice"),
    ("Buildmode_CentarMark", "Buildmode_Parts2", "base-badge", "建造模式据点中心标记"),
    # ----------------------------------------------------------- button-hl
    ("BS_HUD_Btn", "BS_HUD_Button", "button-hl", "HUD 圆钮常态"),
    ("BS_HUD_Btn_Push", "BS_HUD_Button", "button-hl", "HUD 圆钮按下"),
    ("BS_HUD_Btn_Ham", "BS_HUD_Button", "button-hl", "HUD 锤钮常态"),
    ("BS_HUD_Btn_Ham_Push", "BS_HUD_Button", "button-hl", "HUD 锤钮按下"),
    ("BS_HUD_Btn_Item", "BS_HUD_Button", "button-hl", "HUD 物品钮常态"),
    ("BS_HUD_Btn_Item_Push", "BS_HUD_Button", "button-hl", "HUD 物品钮按下"),
    ("HUD_Btn_Jump", "BS_HUD_Button", "button-hl", "HUD 跳跃钮"),
    ("BS_Craft_Make_Button", "BS_Craft_parts", "button-hl", "制作执行钮常态 9-slice"),
    ("BS_Craft_Make_ButtonPush", "BS_Craft_parts", "button-hl", "制作执行钮按下 9-slice"),
    ("SP_Button70", "BS_SYS_Win", "button-hl", "系统按钮 70 高 9-slice"),
    ("SP_Btn70_Hamon", "BS_SYS_Win_Hamon", "button-hl", "系统按钮辉光 9-slice"),
    ("SP_Btn70_Hamon2", "BS_SYS_Win_Hamon", "button-hl", "系统按钮辉光（大）9-slice"),
    ("HUD_Craft_Button", "HUD_Craft_Button", "button-hl", "制作按钮特效面板"),
    ("BS_Btn_Menu", "BS_HUD_FontButton", "button-hl", "MENU 按钮常态"),
    ("BS_Btn_Menu_Push", "BS_HUD_FontButton", "button-hl", "MENU 按钮按下"),
    ("BS_Craft_ButtonPlus", "BS_Craft_parts", "button-hl", "加号按钮常态"),
    ("BS_Craft_ButtonPlus_Push", "BS_Craft_parts", "button-hl", "加号按钮按下"),
    ("BS_Craft_ButtonMinus", "BS_Craft_parts", "button-hl", "减号按钮常态"),
    ("BS_Craft_ButtonMinus_Push", "BS_Craft_parts", "button-hl", "减号按钮按下"),
    ("BS_PB_itemBtn", "BS_PictureBookParts", "button-hl", "图鉴物品按钮常态 9-slice"),
    ("BS_PB_itemBtnPush", "BS_PictureBookParts", "button-hl", "图鉴物品按钮按下 9-slice"),
    ("BS_Return_Btn", "BS_Return_Btn", "button-hl", "返回按钮"),
    ("BS_Return_Btn_Eff", "BS_Return_Btn_Eff", "button-hl", "返回按钮辉光"),
    # --------------------------------------------------------- select-frame
    ("BS_Item_Selected", "BS_HUD_Menu", "select-frame", "物品选中框 9-slice"),
    ("Select_Win", "BS_SYS_Win", "select-frame", "通用选中框 9-slice"),
    ("Select_Win_Push", "BS_SYS_Win", "select-frame", "选中框按下态 9-slice"),
    ("Select_Win_Gray", "BS_SYS_Win", "select-frame", "选中框置灰 9-slice"),
    ("BS__Craft_Cursor", "BS_Craft_parts", "select-frame", "制作列表光标框 9-slice"),
    ("HUD_Craft_Make_Cursor", "HUD_Craft_parts", "select-frame", "制作按钮光标框 9-slice"),
    ("HUD_Craft_Make_Cursor_Push", "HUD_Craft_parts2", "select-frame", "制作按钮光标框按下 9-slice"),
    ("BS_ConfigSelect", "BS_SYS_Win", "select-frame", "设置项选中框 9-slice"),
    ("BS_TypeChoice", "BS_Charamake_Parts", "select-frame", "分类选择块 9-slice"),
    ("BS_TypeChoice_Fream", "BS_Charamake_Parts", "select-frame", "分类选择外框 9-slice"),
    ("BS_TypeChoice_Push", "BS_Charamake_Parts", "select-frame", "分类选择按下 9-slice"),
    ("BS_CM_NameFrame", "BS_Charamake_Parts", "select-frame", "名字输入框 9-slice"),
    ("BS_CM_Word_Frame", "BS_Charamake_Parts", "select-frame", "字块框 9-slice"),
    ("Item_Selected", "HUD_Menu00", "select-frame", "物品选中特效"),
    ("Save_Win_Select", "HUD_window", "select-frame", "存档槽选中 9-slice"),
    # --------------------------------------------------------- arrow-cursor
    ("Select_Arrow", "BS_SYS_Win", "arrow-cursor", "选择箭头光标"),
    ("BS_Action_WinArrow", "Hud_Win_Parts", "arrow-cursor", "动作窗指向箭头"),
    ("HUD_NextArrow", "HUD_window", "arrow-cursor", "下一页箭头"),
    ("HUD_LRArrow", "HUD_window", "arrow-cursor", "左右翻页箭头"),
    ("BS_Config_ArrowL", "BS_Config_icon", "arrow-cursor", "设置左箭头"),
    ("BS_Config_ArrowR", "BS_Config_icon", "arrow-cursor", "设置右箭头"),
    ("BS_Config_ArrowUp", "BS_Config_icon", "arrow-cursor", "设置上箭头"),
    ("BS_Config_ArrowDown", "BS_Config_icon", "arrow-cursor", "设置下箭头"),
    ("BS_Item_Arrow", "BS_HUD_Menu", "arrow-cursor", "物品翻页箭头"),
    # --------------------------------------------------------------- scroll
    ("Scroll_Center_C", "BS_SYS_Win", "scroll", "卷轴中段 9-slice"),
    ("Scroll_Center_Up", "BS_SYS_Win", "scroll", "卷轴上端"),
    ("Scroll_Center_Down", "BS_SYS_Win", "scroll", "卷轴下端"),
    ("ScrollBar_Under", "BS_SYS_Win", "scroll", "滚动条底槽 9-slice"),
    ("Scroll_UpBtn", "BS_SYS_Win", "scroll", "上滚按钮"),
    ("Scroll_DownBtn", "BS_SYS_Win", "scroll", "下滚按钮"),
    # ------------------------------------------------------------------ tab
    ("BS_TypeColumn_Now", "BS_HUD_Menu", "tab", "当前分类标签 9-slice"),
    ("BS_TypeColumn_around", "BS_HUD_Menu", "tab", "相邻分类标签 9-slice"),
    ("BS_Type column_Now", "BS_HUD_Menu", "tab", "大分类当前标签 9-slice"),
    ("BS_Type column_around", "BS_HUD_Menu", "tab", "大分类相邻标签 9-slice"),
    ("BS_Font_Menu", "BS_HUD_Menu", "tab", "菜单标题字牌"),
    ("BS_Craft_IconFrame", "BS_Craft_parts", "tab", "制作分类图标框"),
    ("HUD_Craft_ IconFrame", "HUD_Craft_parts", "tab", "制作分类图标框（HUD 变体）"),
    ("BS_Craft_Title_icom_00", "BS_Craft_parts", "tab", "制作标题图标 00"),
]


# ---------------------------------------------------------------- helpers

def sha256_file(path: str) -> str:
    h = hashlib.sha256()
    with open(path, "rb") as f:
        for chunk in iter(lambda: f.read(1 << 20), b""):
            h.update(chunk)
    return h.hexdigest()


def safe_name(name: str) -> str:
    """Filesystem-safe but still 1:1 traceable to the original Unity sprite name.

    Only characters that are unsafe on FAT/APFS (`/`, space, `:` …) are mapped to
    `_`; existing underscores are preserved verbatim so `BS__Craft_Cursor` stays
    distinguishable from a hypothetical `BS_Craft_Cursor`.
    """
    out = re.sub(r"[^A-Za-z0-9._-]", "_", name.strip())
    return out or "sprite"


def load_json(path: str):
    with open(path, encoding="utf-8") as f:
        return json.load(f)


# ------------------------------------------------------------- usage map

def layout_usage() -> dict[str, set[str]]:
    """sprite name -> layout slugs that reference it (from pipeline/out/ui/layouts)."""
    usage: dict[str, set[str]] = {}
    for fn in sorted(os.listdir(OUT_LAYOUTS)):
        if not fn.endswith(".json"):
            continue
        slug = fn[:-5]
        doc = load_json(os.path.join(OUT_LAYOUTS, fn))

        def walk(node) -> None:
            if isinstance(node, dict):
                spr = node.get("sprite")
                if isinstance(spr, dict) and spr.get("name"):
                    usage.setdefault(spr["name"], set()).add(slug)
                for v in node.values():
                    if isinstance(v, (dict, list)):
                        walk(v)
            elif isinstance(node, list):
                for x in node:
                    walk(x)

        walk(doc.get("root"))
    return usage


# ----------------------------------------------------------------- main

def main() -> int:
    t0 = datetime.now(timezone.utc)
    for p in (OUT_INDEX, OUT_UI_MANIFEST):
        if not os.path.isfile(p):
            print(f"FATAL missing evidence input: {p}", file=sys.stderr)
            return 2

    index = load_json(OUT_INDEX)
    sprites = index.get("sprites") or []
    usage = layout_usage()

    # (name, textureName) -> [records]  (index allows duplicate names, e.g. 'UISprite')
    lookup: dict[tuple[str, str], list[dict]] = {}
    for rec in sprites:
        tex = (rec.get("texture") or {}).get("name")
        lookup.setdefault((rec.get("name"), tex), []).append(rec)

    # ---- validate every selection up-front (fail fast, §7.4)
    selected_keys = {(row[0], row[1]) for row in SELECT}
    missing = [row for row in SELECT if row[:2] not in lookup]
    if missing:
        for name, tex, cat, _role in missing:
            print(f"FATAL selection not in sprite index: ({name!r}, {tex!r}) [{cat}]", file=sys.stderr)
        return 2
    for key in sorted(selected_keys):
        if len(lookup[key]) != 1:
            print(f"FATAL selection is ambiguous, {len(lookup[key])} index rows: {key}", file=sys.stderr)
            return 2

    # ---- clear our output dir (idempotent re-run)
    if os.path.isdir(DEST_DIR):
        for fn in sorted(os.listdir(DEST_DIR)):
            if fn.endswith(".webp") or fn == "console-sprites.json":
                os.remove(os.path.join(DEST_DIR, fn))
    else:
        os.makedirs(DEST_DIR)

    try:
        from PIL import Image
    except ImportError:
        print("FATAL Pillow not importable; run with .venv/bin/python", file=sys.stderr)
        return 2

    # ---- export
    used_files: dict[str, int] = {}
    entries: list[dict] = []
    for name, tex_name, cat, role in SELECT:
        rec = lookup[(name, tex_name)][0]
        tex = rec["texture"]
        png_rel = tex["png"]  # relative to pipeline/out/
        png_abs = os.path.join(REPO, "pipeline", "out", png_rel)
        if not os.path.isfile(png_abs):
            print(f"FATAL texture png missing: {png_abs}", file=sys.stderr)
            return 2

        pr = rec["png_rect"]
        x, y, w, h = (int(pr["x"]), int(pr["y"]), int(pr["w"]), int(pr["h"]))
        border = [float(v) for v in rec["border"]]  # Unity [left, bottom, right, top]
        tex_w, tex_h = int(tex["width"]), int(tex["height"])

        # png_rect is top-row-first inside the exported PNG (see index coordinate_note)
        if x < 0 or y < 0 or x + w > tex_w or y + h > tex_h:
            print(f"FATAL png_rect out of bounds for {name}: {pr} in {tex_w}x{tex_h}", file=sys.stderr)
            return 2

        with Image.open(png_abs) as src:
            if src.mode != "RGBA":
                src = src.convert("RGBA")
            crop = src.crop((x, y, x + w, y + h))
            # average colour -> helps the CSS layer pick parchment vs navy bodies
            tiny = crop.resize((1, 1), Image.Resampling.BOX)
            avg = list(tiny.getpixel((0, 0)))
            # WebP writer is invoked outside the source context manager
            pixels = crop.copy()

        base = safe_name(name)
        fname = base + ".webp"
        if fname in used_files:
            used_files[fname] += 1
            fname = f"{base}-{used_files[fname]}.webp"
        else:
            used_files[fname] = 1
        dest = os.path.join(DEST_DIR, fname)

        # high quality: lossless keeps DQ gold edges / flat panels crisp (UI chrome)
        pixels.save(dest, "WEBP", lossless=True, method=6, exact=True)
        out_w, out_h = pixels.size
        digest = sha256_file(dest)
        nbytes = os.path.getsize(dest)

        # CSS border-image-slice order is top right bottom left
        css_slice = [border[3], border[2], border[1], border[0]]
        entry = {
            "name": name,
            "category": cat,
            "categoryLabel": CATEGORIES[cat],
            "role": role,
            "file": fname,
            "exportPath": f"assets/real/ui/console/{fname}",
            "urlPath": f"/assets/real/ui/console/{fname}",
            "bytes": nbytes,
            "sha256": digest,
            "width": out_w,
            "height": out_h,
            "border": border,
            "borderOrder": "unity-left-bottom-right-top",
            "cssSlice": css_slice,
            "cssSliceOrder": "top-right-bottom-left",
            "pngRect": {"x": x, "y": y, "w": w, "h": h},
            "rect": rec["rect"],
            "pivot": rec.get("pivot"),
            "offset": rec.get("offset"),
            "pixelsToUnits": rec.get("pixels_to_units"),
            "pathId": rec.get("path_id"),
            "bundleId": rec.get("bundle_id"),
            "texture": {
                "name": tex_name,
                "png": png_rel,
                "width": tex_w,
                "height": tex_h,
                "container": tex.get("container"),
            },
            "avgColor": avg,
            "usedByScreens": sorted(usage.get(name, set())),
            "sourceEvidence": (
                "pipeline/out/art/sprites/index.json#sprites[path_id=%s] "
                ".png_rect + .border (coordinate_note: png_rect is top-row-first; "
                "border = Unity [left,bottom,right,top] px)"
            ) % rec.get("path_id"),
        }
        entries.append(entry)

    total_bytes = sum(e["bytes"] for e in entries)
    manifest_snippet = [
        {"path": f"ui/console/{e['file']}", "bytes": e["bytes"], "sha256": e["sha256"]}
        for e in entries
    ]

    doc = {
        "schema": "dqb/console-sprites/1",
        "generatedBy": "pipeline/ui/export_console_ui.py",
        "generatedAt": t0.isoformat(timespec="seconds"),
        "sourceIndex": "pipeline/out/art/sprites/index.json",
        "sourceIndexSha256": sha256_file(OUT_INDEX),
        "sourceLayouts": "pipeline/out/ui/layouts/{hud,craft,dialog,inventory,main_menu,map_time}.json",
        "coordinateNote": (
            "png_rect is in the exported atlas PNG coordinate space (top row first, "
            "y = texture.height - rect.y - rect.h). border is the raw Unity Sprite.border "
            "[left, bottom, right, top] in pixels. cssSlice is the same border reordered to "
            "[top, right, bottom, left] for CSS border-image-slice. Both are kept verbatim; "
            "no slicing rule is inferred beyond that reorder."
        ),
        "quality": {"format": "webp", "lossless": True, "method": 6, "exact": True},
        "categories": CATEGORIES,
        "count": len(entries),
        "totalBytes": total_bytes,
        "sprites": entries,
        "manifestSnippet": manifest_snippet,
    }
    with open(DEST_JSON, "w", encoding="utf-8") as f:
        json.dump(doc, f, ensure_ascii=False, indent=2)
        f.write("\n")

    print(f"exported {len(entries)} sprites -> {DEST_DIR}")
    print(f"webp total {total_bytes / 1024 / 1024:.2f} MiB")
    print(f"index -> {DEST_JSON}")
    print("--- manifestSnippet (engine/public/assets/real/manifest.json) ---")
    print(json.dumps(manifest_snippet, ensure_ascii=False, indent=2))
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
