// map-time.js — portable map/time screen (real compass widget + caller data).
//
// Authored sun and moon paths with live day, region and active quests.
// Inputs are plain data objects; the module never fetches.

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
`;

function label(className, text) {
  const el = document.createElement("div");
  el.className = className;
  el.textContent = text;
  return el;
}

/**
 * Create the map/time screen inside `host`.
 *
 * options:
 *   mapTime: { day, time: "HH:MM", regionName, quests: [{ id, name }] } — required
 *   layout:  screens.map_time.root node tree (ui.json) — required (the compass)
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
  }

  function populate(ctx, sheetW) {
    const data = options.mapTime || {};
    // hidePaths above affects measurement only. The prefab contains every
    // possible beacon stacked at the origin until the game supplies targets.
    const hide = path => {
      const el = ctx.nodes.get("HUDMapTime/Base/" + path);
      if (el) el.style.display = "none";
    };
    hide("Time/TimeStop");
    hide("Compass/Beacons");
    hide("Compass/MapButton");
    const view = ctx.nodes.get("HUDMapTime/Base/Compass/Visibility");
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
    rideArc(ctx, "HUDMapTime/Base/Time/Daytime/Daytime_Sun",
      "HUDMapTime/Base/Time/DayTimeBar/Daytime_Line", dayFrac);
    rideArc(ctx, "HUDMapTime/Base/Time/Nighttime/Nighttime_Moon",
      "HUDMapTime/Base/Time/NightTimeBar/Nighttime_Line", nightFrac);

    const col = document.createElement("div");
    col.className = "lab-map-col";
    col.style.left = `${sheetW - 360}px`;
    col.style.top = "40px";
    col.style.width = "330px";
    col.appendChild(label("lab-map-clock", `第 ${day} 天　${clock.label}`));
    if (data.regionName) col.appendChild(label("lab-map-region", data.regionName));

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
