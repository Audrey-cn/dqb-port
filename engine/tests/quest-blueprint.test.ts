import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { centeringOffsetBlock, commitBlueprint, findBlueprint, previewBlueprint } from '../src/game/quest-blueprint';
import { bgPartDirForYaw } from '../src/game/bgpart-geometry';
import { parseQuestBook } from '../src/game/quests';
import { parseItemTable } from '../src/game/items';
import { parseBgPartTable } from '../src/game/bgparts';
import { parseBlockTable } from '../src/world/blocks';

const REAL = join(process.cwd(), 'public', 'assets', 'real');
const hasData = existsSync(join(REAL, 'tables', 'quests_all.json'));

describe('blueprint centering (Utility.CenteringOffsetBlock 0x7a93b0)', () => {
  it('matches the native formula for an 8x7 plan at the cursor origin', () => {
    expect(centeringOffsetBlock(0, 0, 0, 8, 7)).toEqual({ x: -3, z: -6 });
    expect(centeringOffsetBlock(1, 0, 0, 8, 7)).toEqual({ x: 0, z: -3 });
    expect(centeringOffsetBlock(2, 0, 0, 8, 7)).toEqual({ x: -4, z: 0 });
    expect(centeringOffsetBlock(3, 0, 0, 8, 7)).toEqual({ x: -6, z: -4 });
  });
});

describe.skipIf(!hasData)('blueprint 4-direction preview', () => {
  const data = (path: string) => JSON.parse(readFileSync(join(REAL, path + '.json'), 'utf8'));
  const items = parseItemTable(data('tables/items'));
  const blocks = parseBlockTable(data('tables/blocks'));
  const parts = parseBgPartTable(data('bgp/index'));
  const book = parseQuestBook(data('tables/quests_all'));
  const plan = book.get(10)!.blueprint!;
  const player = { x: 10, y: 5, z: 10 };
  const world = {
    items, blocks, parts,
    // Ground at y<5, empty plan cells above.
    read: (x: number, y: number, z: number) => y < player.y
      ? { x, y, z, dir: 0, target: blocks.get(2)! }
      : null,
    count: (_id: number) => 999,
    blocked: () => undefined,
    blueprintExists: () => false,
  };

  it.each([0, Math.PI / 2, Math.PI, 3 * Math.PI / 2])('places an 8x7 plan ahead without overlapping the player (yaw %s)', (yaw) => {
    const view = previewBlueprint(plan, player, yaw, world);
    expect(view.reason).toBeUndefined();
    const cells = view.objects.flatMap((o) => o.cells);
    const fx = -Math.sin(yaw), fz = -Math.cos(yaw);
    const centerX = cells.reduce((n, c) => n + c.x + 0.5, 0) / cells.length;
    const centerZ = cells.reduce((n, c) => n + c.z + 0.5, 0) / cells.length;
    expect((centerX - player.x) * fx + (centerZ - player.z) * fz).toBeGreaterThan(0);
    // The player's own cell is not part of the base layer.
    expect(cells.some((c) => c.x === Math.floor(player.x) && c.z === Math.floor(player.z))).toBe(false);
    // Every base cell is at the player's feet height or above.
    expect(cells.every((c) => c.y >= view.origin.y)).toBe(true);
    // Exact AABB frame: the unrotated plan is 8 (X) x 7 (Z). Dir 1/3
    // transposes it, and CenteringOffsetBlock returns the same corner.
    const partDir = bgPartDirForYaw(yaw);
    const dir = [0, 3, 2, 1][partDir];
    const forward = [[0, -1], [1, 0], [0, 1], [-1, 0]][dir];
    const cx = Math.floor(player.x) + forward[0] * 2;
    const cz = Math.floor(player.z) + forward[1] * 2;
    const offset = centeringOffsetBlock(dir, cx, cz, 8, 7);
    const width = (dir & 1) ? 7 : 8;
    const depth = (dir & 1) ? 8 : 7;
    const base = view.objects.filter((o) => o.local.y === 0);
    expect(Math.min(...base.map((o) => o.x))).toBe(offset.x);
    expect(Math.max(...base.map((o) => o.x))).toBe(offset.x + width - 1);
    expect(Math.min(...base.map((o) => o.z))).toBe(offset.z);
    expect(Math.max(...base.map((o) => o.z))).toBe(offset.z + depth - 1);
    // Commit and match back from the placed parts.
    const writes = new Set<string>();
    expect(commitBlueprint(view, (p, id) => {
      const k = [p.x, p.y, p.z].join(',');
      if (id) writes.add(k); else writes.delete(k);
      return true;
    }, (cost) => cost.every((c) => world.count(c.item) >= c.count))).toBe(true);
    const anchors = view.objects.filter((o) => 'key' in o.target && !o.existing)
      .map((o) => ({ x: o.x, y: o.y, z: o.z, dir: o.dir, target: o.target }));
    const placed = new Map(view.objects.flatMap((o) => o.cells.map((c) => [c.x + ',' + c.y + ',' + c.z, o])));
    const post = {
      ...world,
      read: (x: number, y: number, z: number) => placed.get(x + ',' + y + ',' + z)
        ?? (y < player.y ? { x, y, z, dir: 0, target: blocks.get(2)! } : null),
    };
    expect(findBlueprint(plan, anchors as never, post)).toBe(true);
  });
});
