// map-time.js — portable map/time screen (real compass widget + caller data).
//
// Authored sun and moon paths with live day, region and active quests.
// Inputs are plain data objects; the module never fetches.
//
// Stage 3B 屏幕 6：昼夜太阳月亮表盘（A 原数据语义：map_time.json 的
// HUDMapTime/Base/Time/Daytime_Sun + Nighttime_Moon 走 DayTimeBar/NightTimeBar
// 弧线；B 网页适配：表盘圆环把同一日/夜进度画成 24 小时刻度盘）。
// 布局缺失时（ui.json.gz 未载入）回退到「羊皮纸读数栏 + 表盘」，不再拒开。

import {
  makeCtx, parseClock,
  prepareHost, renderTree, rideArc, ensureScopedStyles,
} from "../ugui.js";

const STYLES = `
.uilab-map .lab-map-col {
  position: absolute;
  display: flex;
  flex-direction: column;
  gap: 10px;
  font-family: "Hiragino Sans", "Noto Sans JP", system-ui, sans-serif;
  box-sizing: border-box;
  padding: 12px 14px;
  border: 1px solid rgba(168, 149, 68, 0.55);
  border-radius: 6px;
  background: rgba(21, 24, 30, 0.72);
}
.uilab-map .lab-map-clock {
  font-family: inherit;
  font-weight: 700;
  font-size: calc(34px * var(--text-boost, 1));
  line-height: 1.2;
  color: #ffe08a;
}
.uilab-map .lab-map-region {
  font-family: inherit;
  font-size: calc(26px * var(--text-boost, 1));
  line-height: 1.3;
  color: #fff;
}
.uilab-map .lab-map-quests {
  display: flex;
  flex-direction: column;
  gap: 6px;
  max-height: 150px;
  overflow-y: auto;
}
.uilab-map .lab-map-quest {
  font-family: inherit;
  font-size: calc(20px * var(--text-boost, 1));
  line-height: 1.3;
  color: #d8e6f2;
}
/* 昼夜太阳月亮表盘（B 网页适配；A 语义 = Daytime_Sun/Nighttime_Moon 弧线进度） */
.uilab-map .lab-map-dial {
  position: relative;
  width: 92px;
  height: 92px;
  border-radius: 50%;
  border: 2px solid rgba(226, 199, 106, 0.75);
  background: conic-gradient(#1c2c52 0deg 90deg, #74b6df 90deg 270deg, #1c2c52 270deg 360deg);
  box-shadow: 0 0 12px rgba(226, 199, 106, 0.28), inset 0 0 10px rgba(0, 0, 0, 0.45);
  flex: 0 0 auto;
}
.uilab-map .lab-map-dial::after {
  content: "";
  position: absolute;
  inset: 26px;
  border-radius: 50%;
  background: rgba(12, 15, 22, 0.82);
}
.uilab-map .lab-map-orb {
  position: absolute;
  left: 50%;
  top: 50%;
  width: 18px;
  height: 18px;
  margin: -9px 0 0 -9px;
  border-radius: 50%;
  font-size: 12px;
  line-height: 18px;
  text-align: center;
}
.uilab-map .lab-map-orb.sun {
  background: radial-gradient(circle at 35% 35%, #fff3b0, #f2a93b);
  box-shadow: 0 0 10px rgba(242, 169, 59, 0.85);
  color: #6b3c00;
}
.uilab-map .lab-map-orb.moon {
  background: radial-gradient(circle at 35% 35%, #f2f6ff, #98a9d6);
  box-shadow: 0 0 10px rgba(152, 169, 214, 0.8);
  color: #2b3350;
}
.uilab-map .lab-map-dial-label {
  font-size: 13px;
  color: #ffe9b0;
  text-align: center;
  letter-spacing: 0.12em;
}
`;

function label(className, text) {
  const el = document.createElement("div");
  el.className = className;
  el.textContent = text;
  return el;
}

/** 昼夜表盘：太阳/月亮按 24 小时刻度绕盘（dayFrac 6–18 点为白昼弧）。 */
function buildDial(hour) {
  const wrap = document.createElement("div");
  wrap.className = "lab-map-dial";
  wrap.setAttribute("role", "img");
  const day = hour >= 6 && hour < 18;
  wrap.setAttribute("aria-label", (day ? "白昼" : "夜晚") + " " + Math.floor(hour) + " 点");
  // 太阳：06:00 在左（180°），12:00 在顶（0°），18:00 在右（180°）——即日弧。
  // 月亮：18:00 在左，00:00 在顶，06:00 在右——即夜弧（map_time.json 同语义）。
  const orb = document.createElement("div");
  orb.className = "lab-map-orb " + (day ? "sun" : "moon");
  orb.textContent = day ? "日" : "月";
  const frac = day ? Math.max(0, Math.min(1, (hour - 6) / 12))
                   : Math.max(0, Math.min(1, ((hour + 6) % 24) / 12));
  const deg = 180 - frac * 180;
  const radius = 33;
  orb.style.transform =
    "rotate(" + deg + "deg) translate(" + radius + "px) rotate(" + (-deg) + "deg)";
  wrap.appendChild(orb);
  return wrap;
}

/**
 * Create the map/time screen inside `host`.
 *
 * options:
 *   mapTime: { day, time: "HH:MM", regionName, quests: [{ id, name }] } — required
 *   layout:  screens.map_time.root node tree (ui.json) — optional（缺失时回退表盘版）
 *   sprites: ui.json sprite table (file -> record)
 *   spriteBase: URL prefix for those files (default "assets/sprites/")
 */
export function createMapTimeScreen(host, options = {}) {
  ensureScopedStyles("maptime", STYLES);
  prepareHost(host, "uilab-map");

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
    if (options.layout) {
      const { sheetW, sheetH } = renderTree(host, {
        root: options.layout,
        referenceResolution: [1920, 1080],
        scaler: { kind: "fit" },
      }, ctx, {
        // Hide authoring defaults until a world-space target is known.
        hidePaths: new Set(["HUDMapTime/Base/Time/TimeStop", "HUDMapTime/Base/Compass/Beacons"]),
        extraWidth: 380, // right-hand readout column
        minSheetHeight: 360,
      });
      handle.sheet = { width: sheetW, height: sheetH };
      populate(ctx, sheetW);
    } else {
      // 布局缺失兜底：羊皮纸读数栏 + 昼夜表盘（B 网页适配，不拒开地图/时钟）。
      handle.sheet = { width: 820, height: 380 };
      populate(ctx, 820, true);
    }
  }

  function populate(ctx, sheetW, fallback) {
    const data = options.mapTime || {};
    // hidePaths above affects measurement only. The prefab contains every
    // possible beacon stacked at the origin until the game supplies targets.
    const hide = path => {
      const el = ctx.nodes && ctx.nodes.get("HUDMapTime/Base/" + path);
      if (el) el.style.display = "none";
    };
    hide("Time/TimeStop");
    hide("Compass/Beacons");
    hide("Compass/MapButton");
    const view = ctx.nodes && ctx.nodes.get("HUDMapTime/Base/Compass/Visibility");
    if (view && Number.isFinite(data.yaw)) view.style.rotate = `${-data.yaw}rad`;
    const clock = parseClock(data.time);
    const day = Math.max(1, data.day | 0 || 1);
    const hour = clock.h + clock.m / 60;

    const dayTime = hour >= 6 && hour < 18;
    hide(dayTime ? "Time/Nighttime" : "Time/Daytime");
    hide(dayTime ? "Time/NightTimeBar" : "Time/DayTimeBar");
    // Sun/moon ride their authored arcs: endpoints at the bar centre, peak at
    // the marker's authored position (noon). t = fraction across the bar.
    const dayFrac = Math.max(0, Math.min(1, (hour - 6) / 12));
    const nightFrac = Math.max(0, Math.min(1, ((hour + 6) % 24) / 12));
    if (!fallback) {
      rideArc(ctx, "HUDMapTime/Base/Time/Daytime/Daytime_Sun",
        "HUDMapTime/Base/Time/DayTimeBar/Daytime_Line", dayFrac);
      rideArc(ctx, "HUDMapTime/Base/Time/Nighttime/Nighttime_Moon",
        "HUDMapTime/Base/Time/NightTimeBar/Nighttime_Line", nightFrac);
    }

    const col = document.createElement("div");
    col.className = "lab-map-col";
    col.style.left = `${Math.max(8, sheetW - 360)}px`;
    col.style.top = "40px";
    col.style.width = "330px";
    col.appendChild(label("lab-map-clock", `第 ${day} 天　${clock.label}`));
    if (data.regionName) col.appendChild(label("lab-map-region", data.regionName));

    // 昼夜太阳月亮表盘（always visible; 原版 Day/Night 弧线的网页表盘化）
    col.appendChild(buildDial(hour));
    col.appendChild(label("lab-map-dial-label", dayTime ? "白昼" : "夜晚"));

    const questList = document.createElement("div");
    questList.className = "lab-map-quests";
    if (Number.isFinite(data.yaw)) {
      const bearing = (Math.round(-data.yaw*4/Math.PI)%8 + 8)%8;
      col.appendChild(label("lab-map-quest","朝向　"+["北","东北","东","东南","南","西南","西","西北"][bearing]));
    }
    questList.appendChild(label("lab-map-quest",data.quests?.length ? "进行中的委托" : "暂无进行中的委托"));
    for (const q of data.quests || []) {
      questList.appendChild(label("lab-map-quest", q.name));
    }
    col.appendChild(questList);
    host.appendChild(col);
  }
}
