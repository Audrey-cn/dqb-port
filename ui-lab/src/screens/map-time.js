// map-time.js — portable map/time screen (real compass widget + caller data).
//
// The map_time layout has 0 text nodes: the day/time readout, region label and
// quest beacon legend are lab placeholders (dashed, data-placeholder="true").
// Sun/moon slide along their authored arcs by `time`; beacons are placed on the
// compass ring (authored all at 0,0 — runtime ring placement not exported).
// Inputs are plain data objects; the module never fetches.

import {
  absBox, makeCtx, parseClock, phBlock, phLegend, placeCenteredAt,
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
}
.uilab-map .lab-map-quest {
  font-family: inherit;
  font-size: calc(20px * var(--text-boost, 1));
  line-height: 1.3;
  color: #d8e6f2;
}
`;

// Beacon kinds authored under HUDMapTime/Base/Compass/Beacons and the subset
// placed on the compass ring (evenly — adapted; see README).
const ALL_BEACONS = ["LeadBall0", "LeadBall1", "LeadBall2", "Camp", "Npc", "Buddy", "Pillar",
  "Quest0", "Quest1", "Quest2", "Quest3", "Diorama0", "Diorama1", "Diorama2", "Diorama3",
  "Diorama4", "Diorama5", "House", "Castle", "Dragon", "Travel0", "Travel01", "Travel1",
  "Travel11", "Travel2", "Travel21", "Travel3", "Travel31", "Dead", "Boss"];
const RING_BEACONS = ["Quest0", "Quest1", "Quest2", "Quest3", "Npc", "Camp", "House", "Castle", "Boss"];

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
      hidePaths: new Set(["HUDMapTime/Base/Time/TimeStop"]), // animator-driven badge
      extraWidth: 380, // right-hand readout column
      minSheetHeight: 360,
    });
    handle.sheet = { width: sheetW, height: sheetH };
    populate(ctx, sheetW);
  }

  function populate(ctx, sheetW) {
    // TimeStop (the "clock frozen" badge) is animator-driven; hidden by default.
    const stop = ctx.nodes.get("HUDMapTime/Base/Time/TimeStop");
    if (stop) stop.style.display = "none";

    const data = options.mapTime || {};
    const clock = parseClock(data.time);
    const day = Math.max(1, data.day | 0 || 1);
    const hour = clock.h + clock.m / 60;

    // Sun/moon ride their authored arcs: endpoints at the bar centre, peak at
    // the marker's authored position (noon). t = fraction across the bar.
    const dayFrac = Math.max(0, Math.min(1, (hour - 6) / 12));
    const nightFrac = Math.max(0, Math.min(1, ((hour + 6) % 24) / 12));
    rideArc(ctx, "HUDMapTime/Base/Time/Daytime/Daytime_Sun",
      "HUDMapTime/Base/Time/DayTimeBar/Daytime_Line", dayFrac);
    rideArc(ctx, "HUDMapTime/Base/Time/Nighttime/Nighttime_Moon",
      "HUDMapTime/Base/Time/NightTimeBar/Nighttime_Line", nightFrac);

    // Beacons: the ring subset on the compass; the rest are hidden.
    const beaconsRoot = "HUDMapTime/Base/Compass/Beacons";
    const compass = absBox(ctx, "HUDMapTime/Base/Compass/CompassMap");
    const cx = compass ? compass.left + compass.w / 2 : 0;
    const cy = compass ? compass.top + compass.h / 2 : 0;
    ALL_BEACONS.forEach((kind) => {
      const path = `${beaconsRoot}/${kind}`;
      if (!ctx.nodes.has(path)) return;
      const idx = RING_BEACONS.indexOf(kind);
      if (idx < 0) {
        ctx.nodes.get(path).style.display = "none";
        return;
      }
      const angle = (90 - idx * 40) * Math.PI / 180;
      placeCenteredAt(ctx, path, cx + 88 * Math.cos(angle), cy - 88 * Math.sin(angle));
    });

    // Placeholder readout + legend in the right-hand column.
    const col = document.createElement("div");
    col.className = "lab-map-col";
    col.style.left = `${sheetW - 360}px`;
    col.style.top = "40px";
    col.style.width = "330px";
    col.appendChild(phBlock("div", "lab-map-clock", `day ${day} · ${clock.label}`));
    col.appendChild(phBlock("div", "lab-map-region", `region: ${data.regionName || "—"}`));

    const questList = document.createElement("div");
    questList.className = "lab-map-quests";
    (data.quests || []).forEach((q, i) => {
      questList.appendChild(phBlock("div", "lab-map-quest", `Quest${i}  ${q.name}`));
    });
    col.appendChild(questList);
    col.appendChild(phLegend());
    host.appendChild(col);
  }
}
