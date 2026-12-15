import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { parseBgPartTable } from '../src/game/bgparts';
import { parseIconTable } from '../src/game/icons';
import { parseRoomParts } from '../src/game/room-parts';

const REAL = join(process.cwd(), 'public', 'assets', 'real');
const hasArt = existsSync(join(REAL, 'bgp', 'index.json')) && existsSync(join(REAL, 'icons', 'index.json'));

describe.skipIf(!hasArt)('art integration (wave 5.1)', () => {
  const bgp = parseBgPartTable(JSON.parse(readFileSync(join(REAL, 'bgp', 'index.json'), 'utf8')));
  const icons = parseIconTable(JSON.parse(readFileSync(join(REAL, 'icons', 'index.json'), 'utf8')));
  const roomParts = parseRoomParts(JSON.parse(readFileSync(join(REAL, 'tables', 'room_parts.json'), 'utf8')));

  it('curated BGParts cover doors, lights and furniture', () => {
    // W8-PACK: boot-level BGParts + door/light contract parts (54), not the
    // 146-part wave-6 catalogue; the rest streams later.
    expect(bgp.count).toBeGreaterThan(50);
    const door = bgp.get(69);
    expect(door?.name).toBe('木の扉');
    expect(door?.cell.x).toBe(2);
    expect(existsSync(join(process.cwd(), 'public', 'assets', door?.glb ?? ''))).toBe(true);
    const light = bgp.get(78);
    expect(light?.isLight).toBe(true);
    expect(light?.lightRadius).toBe(5);
    expect(existsSync(join(process.cwd(), 'public', 'assets', light?.glb ?? ''))).toBe(true);
  });

  it('room parts use the authoritative light flag and carry GLB paths', () => {
    expect(roomParts.door(69)).toBe(true);
    expect(roomParts.isLight(78)).toBe(true);
    expect(roomParts.isLight(69)).toBe(false);
    expect(roomParts.get(78)?.glb).toBe('real/bgp/78.glb.gz');
    expect(roomParts.get(1)?.glb).toBeTypeOf('string'); // furniture/grass part copied
  });

  it('item icon table maps items to same-origin PNGs', () => {
    expect(icons.count).toBeGreaterThan(1000);
    const url = icons.url(1001); // 土
    expect(url).not.toBeNull();
    expect(url?.startsWith('/assets/real/icons/')).toBe(true);
    expect(existsSync(join(process.cwd(), 'public', 'assets', (url ?? '').replace('/assets/', '')))).toBe(true);
  });

  it('missing items return null instead of a shared placeholder', () => {
    expect(icons.url(999999)).toBeNull();
  });
});
