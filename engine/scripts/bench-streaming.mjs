// Streaming-policy benchmark: old refresh (generate every missing chunk in one
// frame) vs wave-5 incremental load budget (2 chunks/frame).
//
// The provider cost is synthetic but shaped like the island generator (16^3
// chunk with per-column noise work). It is NOT the real generator (that runs in
// the browser); it isolates the loading *policy* cost that caused the boundary
// hitch. A heavier-than-real per-column loop is used so the policy difference
// is visible on a fast machine.
//
// Run: cd engine && node scripts/bench-streaming.mjs

const SIZE = 16;
const MAP_CHUNKS = 6;    // 96x96 blocks
const LOAD_RADIUS = 2;   // streamed window
const VERTICAL = 1;
const BUDGET = 2;
const COLUMN_WORK = 64;  // synthetic hash ops per column

function hash(x, z) {
  let h = (x * 374761393 + z * 668265263) >>> 0;
  h = Math.imul(h ^ (h >>> 13), 1274126177) >>> 0;
  return (h ^ (h >>> 16)) >>> 0;
}

function provider(cx, cy, cz) {
  if (cx < 0 || cy < 0 || cz < 0 || cx >= MAP_CHUNKS || cy >= VERTICAL || cz >= MAP_CHUNKS) return null;
  const blocks = new Uint16Array(SIZE * SIZE * SIZE);
  for (let z = 0; z < SIZE; z++) {
    for (let x = 0; x < SIZE; x++) {
      let n = 0;
      for (let w = 0; w < COLUMN_WORK; w++) n ^= hash(cx * SIZE + x + w, cz * SIZE + z);
      n = n % 8;
      for (let y = 0; y < n; y++) blocks[x + z * SIZE + y * SIZE * SIZE] = 2 + (y % 3);
    }
  }
  return blocks;
}

function key(cx, cz) { return `${cx},${cz}`; }

function candidates(cx, cz) {
  const out = [];
  for (let dz = -LOAD_RADIUS; dz <= LOAD_RADIUS; dz++) {
    for (let dx = -LOAD_RADIUS; dx <= LOAD_RADIUS; dx++) {
      if (dx * dx + dz * dz > LOAD_RADIUS * LOAD_RADIUS) continue;
      for (let cy = 0; cy < VERTICAL; cy++) out.push({ x: cx + dx, y: cy, z: cz + dz, d2: dx * dx + dz * dz });
    }
  }
  return out.sort((a, b) => a.d2 - b.d2);
}

function inMap(candidate) {
  return candidate.x >= 0 && candidate.z >= 0 && candidate.x < MAP_CHUNKS && candidate.z < MAP_CHUNKS;
}

function run(oldPolicy) {
  const loaded = new Set();
  const queue = [];
  const frames = [];
  const centers = [];
  for (let z = 0; z < MAP_CHUNKS; z++) for (let x = 0; x < MAP_CHUNKS; x++) centers.push({ x, z });
  for (const center of centers) {
    for (const candidate of candidates(center.x, center.z)) {
      if (!inMap(candidate)) continue;
      if (loaded.has(key(candidate.x, candidate.z))) continue;
      if (oldPolicy) {
        const start = performance.now();
        provider(candidate.x, candidate.y, candidate.z);
        loaded.add(key(candidate.x, candidate.z));
        frames.push(performance.now() - start);
      } else {
        queue.push(candidate);
      }
    }
    if (!oldPolicy) {
      while (queue.length > 0) {
        const budget = Math.min(BUDGET, MAP_CHUNKS * MAP_CHUNKS - loaded.size);
        const start = performance.now();
        let n = 0;
        while (queue.length > 0 && n < budget) {
          const candidate = queue.shift();
          provider(candidate.x, candidate.y, candidate.z);
          loaded.add(key(candidate.x, candidate.z));
          n++;
        }
        frames.push(performance.now() - start);
      }
    }
    if (oldPolicy && frames.length > 1) {
      // Old refresh still runs the same frame loop; keep collected frame times.
    }
  }
  const total = frames.reduce((sum, ms) => sum + ms, 0);
  return {
    frames: frames.length,
    total,
    max: Math.max(...frames),
    maxChunks: oldPolicy ? oldPolicyMaxChunks : BUDGET,
    loaded: loaded.size,
  };
}

let oldPolicyMaxChunks = 0;
function runOld() {
  const loaded = new Set();
  const frames = [];
  for (let z = 0; z < MAP_CHUNKS; z++) {
    for (let x = 0; x < MAP_CHUNKS; x++) {
      const missing = candidates(x, z).filter((candidate) => inMap(candidate) && !loaded.has(key(candidate.x, candidate.z)));
      if (missing.length === 0) continue;
      const start = performance.now();
      for (const candidate of missing) {
        provider(candidate.x, candidate.y, candidate.z);
        loaded.add(key(candidate.x, candidate.z));
      }
      frames.push(performance.now() - start);
      oldPolicyMaxChunks = Math.max(oldPolicyMaxChunks, missing.length);
    }
  }
  const total = frames.reduce((sum, ms) => sum + ms, 0);
  return { frames: frames.length, total, max: Math.max(...frames), maxChunks: oldPolicyMaxChunks, loaded: loaded.size };
}

const oldRun = runOld();
const newRun = run(false);
console.log('synthetic provider (16^3 chunk, 256 columns × 64 hash ops), 6×6 chunk map, load radius 2\n');
console.log(`${'policy'.padEnd(28)} ${'frames'.padStart(7)} ${'total ms'.padStart(10)} ${'max frame ms'.padStart(13)} ${'max chunks/frame'.padStart(16)} chunks`);
console.log(`${'old: all missing in refresh'.padEnd(28)} ${String(oldRun.frames).padStart(7)} ${oldRun.total.toFixed(2).padStart(10)} ${oldRun.max.toFixed(2).padStart(13)} ${String(oldRun.maxChunks).padStart(16)} ${oldRun.loaded}`);
console.log(`${'new: 2 chunks/frame budget'.padEnd(28)} ${String(newRun.frames).padStart(7)} ${newRun.total.toFixed(2).padStart(10)} ${newRun.max.toFixed(2).padStart(13)} ${String(BUDGET).padStart(16)} ${newRun.loaded}`);
console.log(`\nmax-frame improvement: ${(oldRun.max / newRun.max).toFixed(1)}x (${oldRun.max.toFixed(2)} ms -> ${newRun.max.toFixed(2)} ms)`);
console.log(`max chunks generated in one frame: ${oldRun.maxChunks} -> ${BUDGET}`);
console.log('note: synthetic cost; the real island provider also runs biome rules, caves and stamps.');
