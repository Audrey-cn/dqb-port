import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { parseBgPartTable } from '../src/game/bgparts';
import { stationInReach } from '../src/game/craft-station';

const REAL = join(process.cwd(), 'public', 'assets', 'real');
const hasBgp = existsSync(join(REAL, 'bgp', 'index.json'));
const table = hasBgp
  ? parseBgPartTable(JSON.parse(readFileSync(join(REAL, 'bgp', 'index.json'), 'utf8')))
  : null;
const station = table?.get(147);

describe.skipIf(!hasBgp || station === undefined)('craft station proximity (native collider)', () => {
  it('accepts the player standing beside a 2x1x2 station', () => {
    const anchor = { x: 10, y: 5, z: 10, dir: 0, target: station! };
    expect(stationInReach(anchor, { x: 10.5, y: 5, z: 11.2 }, 0.6, 1.8)).toBe(true);
    expect(stationInReach(anchor, { x: 11.2, y: 5, z: 9.8 }, 0.6, 1.8)).toBe(true);
    // Solid body blocks overlap; the interaction margin still allows a
    // player standing one cell away to use the bench.
    expect(stationInReach(anchor, { x: 10.5, y: 5, z: 12.2 }, 0.6, 1.8)).toBe(true);
  });

  it('rejects the old 32-cell radius and distant plots', () => {
    const anchor = { x: 10, y: 5, z: 10, dir: 0, target: station! };
    expect(stationInReach(anchor, { x: 10.5, y: 5, z: 15 }, 0.6, 1.8)).toBe(false);
    expect(stationInReach(anchor, { x: 30.5, y: 5, z: 10.5 }, 0.6, 1.8)).toBe(false);
  });

  it('rejects a player far below or above the station', () => {
    const anchor = { x: 10, y: 5, z: 10, dir: 0, target: station! };
    expect(stationInReach(anchor, { x: 10.5, y: 12, z: 10.5 }, 0.6, 1.8)).toBe(false);
    expect(stationInReach(anchor, { x: 10.5, y: 0, z: 10.5 }, 0.6, 1.8)).toBe(false);
  });
});
