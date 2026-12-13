import { describe, expect, it } from 'vitest';
import {
  chooseSpawnCell,
  columnSpawnY,
  overlapsOccupancy,
  type SpawnOccupancy,
} from '../src/world/spawn-chooser';

/** Flat floor at y=0 over sizeX×sizeZ; optional extra solid cells. */
function floor(sizeX: number, sizeY: number, sizeZ: number, extra: number[][] = []) {
  const solid = new Set(extra.map(([x, y, z]) => `${x},${y},${z}`));
  return {
    sizeX,
    sizeY,
    sizeZ,
    isSolid: (x: number, y: number, z: number): boolean =>
      y >= 0 && y < sizeY && x >= 0 && x < sizeX && z >= 0 && z < sizeZ &&
      (y === 0 || solid.has(`${x},${y},${z}`)),
  };
}

describe('spawn column rule (W10)', () => {
  it('places feet one cell above the highest solid block', () => {
    const world = floor(4, 6, 4, [[1, 2, 1]]);
    // floor at y0, extra block y2: highest solid y2 -> feet 3, two air cells (3,4)
    expect(columnSpawnY({ ...world, playerHeight: 2 }, 1, 1)).toBe(3);
    expect(columnSpawnY({ ...world, playerHeight: 2 }, 2, 2)).toBe(1);
  });

  it('rejects a column without enough air cells', () => {
    // 2-cell floor leaves no 2 air cells above the highest solid
    expect(columnSpawnY({ sizeY: 2, isSolid: () => true, playerHeight: 2 }, 0, 0)).toBeNull();
  });

  it('uses the fallback Y when the column has no solid block', () => {
    expect(columnSpawnY({ sizeY: 6, isSolid: () => false, playerHeight: 2, fallbackY: 3 }, 0, 0))
      .toBe(3);
  });

  it('requires a genuine floor when requested, rejecting void or unsupported anchor blocks', () => {
    const base = { sizeY: 8, isSolid: () => false, supportsFeet: () => true };
    expect(columnSpawnY(base, 0, 0)).toBeNull();
    expect(columnSpawnY({ ...floor(1, 6, 1), supportsFeet: () => false }, 0, 0)).toBeNull();
  });
});

describe('occupancy overlap', () => {
  const monster: SpawnOccupancy = { x: 2, y: 1, z: 2, radiusX: 1, radiusZ: 1, height: 3 };

  it('rejects a cell inside the 3×3 footprint', () => {
    expect(overlapsOccupancy([monster], 1, 1, 2, 2)).toBe(true);
    expect(overlapsOccupancy([monster], 3, 1, 2, 2)).toBe(true);
  });

  it('accepts a cell outside the footprint and outside the vertical interval', () => {
    expect(overlapsOccupancy([monster], 4, 1, 4, 2)).toBe(false);
    expect(overlapsOccupancy([monster], 2, 4, 2, 2)).toBe(false);
  });

  it('treats a radius-0 footprint as the anchor cell only', () => {
    expect(overlapsOccupancy([{ x: 2, y: 1, z: 2, radiusX: 0, radiusZ: 0, height: 1 }], 3, 1, 2, 2)).toBe(false);
    expect(overlapsOccupancy([{ x: 2, y: 1, z: 2, radiusX: 0, radiusZ: 0, height: 1 }], 2, 1, 2, 2)).toBe(true);
  });
});

describe('chooseSpawnCell', () => {
  it('uses the preferred column when it is clear', () => {
    const world = floor(8, 6, 8);
    expect(chooseSpawnCell({ ...world, preferredX: 4, preferredZ: 4 }))
      .toEqual({ x: 4, y: 1, z: 4, distance: 0, safe: true });
  });

  it('offsets to the nearest clear cell when the preferred column is occupied', () => {
    const world = floor(8, 6, 8);
    const occupancy: SpawnOccupancy[] = [{ x: 4, y: 1, z: 4, radiusX: 0, radiusZ: 0, height: 2 }];
    const cell = chooseSpawnCell({ ...world, preferredX: 4, preferredZ: 4, occupancy });
    expect(cell.safe).toBe(true);
    expect(cell.distance).toBe(1);
    // Ring order: dx=-1 first, so the left neighbour wins.
    expect([cell.x, cell.z]).toEqual([3, 4]);
  });

  it('never spawns inside a bgPart footprint', () => {
    const world = floor(6, 5, 6);
    const occupancy: SpawnOccupancy[] = [
      { x: 3, y: 1, z: 3, radiusX: 1, radiusZ: 1, height: 1 }, // 3×3 table
    ];
    const cell = chooseSpawnCell({ ...world, preferredX: 3, preferredZ: 3, occupancy });
    expect(cell.safe).toBe(true);
    expect(overlapsOccupancy(occupancy, cell.x, cell.y, cell.z, 2)).toBe(false);
  });

  it('keeps the offset inside the level bounds', () => {
    const world = floor(5, 5, 5);
    const occupancy: SpawnOccupancy[] = [{ x: 0, y: 1, z: 0, radiusX: 1, radiusZ: 1, height: 2 }];
    // Preferred corner is occupied; the only in-bounds neighbours are (1,1),(2,1),...
    const cell = chooseSpawnCell({ ...world, preferredX: 0, preferredZ: 0, occupancy });
    expect(cell.safe).toBe(true);
    expect(cell.x).toBeGreaterThanOrEqual(0);
    expect(cell.z).toBeGreaterThanOrEqual(0);
    expect(cell.x).toBeLessThan(world.sizeX);
    expect(cell.z).toBeLessThan(world.sizeZ);
    expect(overlapsOccupancy(occupancy, cell.x, cell.y, cell.z, 2)).toBe(false);
  });

  it('reaches the opposite corner when the map centre and nearby columns have no floor', () => {
    const input = { ...floor(5, 6, 5), preferredX: 0, preferredZ: 0,
      supportsFeet: (x: number, _y: number, z: number) => x === 4 && z === 4 };
    expect(chooseSpawnCell(input)).toEqual({ x: 4, y: 1, z: 4, distance: 8, safe: true });
    expect(chooseSpawnCell({ ...input, maxRadius: 7 }).safe).toBe(false);
  });

  it('reports safe=false and raises the camera above a fully occupied floor', () => {
    const world = floor(3, 6, 3);
    const occupancy: SpawnOccupancy[] = [];
    for (let z = 0; z < 3; z++) {
      for (let x = 0; x < 3; x++) occupancy.push({ x, y: 1, z, radiusX: 0, radiusZ: 0, height: 2 });
    }
    const cell = chooseSpawnCell({ ...world, preferredX: 1, preferredZ: 1, occupancy });
    expect(cell.safe).toBe(false);
    expect([cell.x, cell.y, cell.z]).toEqual([1, 3, 1]);
  });
});
