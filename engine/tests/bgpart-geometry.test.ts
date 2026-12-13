import { describe, expect, it } from 'vitest';
import {
  BGPART_DIRS,
  bgPartDirForYaw,
  bgPartFootprint,
  bgPartModelCentre,
  bgPartRotationY,
} from '../src/game/bgpart-geometry';

const DOOR = { x: 2, y: 2, z: 1 }; // 木の扉 69: SizeX 2 (width), SizeY 2, SizeZ 1

describe('BGParts anchor/footprint mapping (wave 6-A)', () => {
  it('uses the spec dir/perp table', () => {
    expect(BGPART_DIRS.map((dir) => [dir.dx, dir.dz, dir.px, dir.pz])).toEqual([
      [1, 0, 0, 1],
      [0, -1, 1, 0],
      [-1, 0, 0, -1],
      [0, 1, -1, 0],
    ]);
  });

  it('places the rotated 2x2x1 door footprint on the anchor cell', () => {
    // dir 0 (+x width): the real south door at (13,1,22).
    const dir0 = bgPartFootprint({ x: 13, y: 1, z: 22 }, DOOR, 0);
    expect(dir0.cells).toEqual([
      { x: 13, y: 1, z: 22 }, { x: 14, y: 1, z: 22 },
      { x: 13, y: 2, z: 22 }, { x: 14, y: 2, z: 22 },
    ]);
    // dir 3 (+z width): the ground-floor east door at (19,1,19).
    const dir3 = bgPartFootprint({ x: 19, y: 1, z: 19 }, DOOR, 3);
    expect(dir3.cells).toEqual([
      { x: 19, y: 1, z: 19 }, { x: 19, y: 1, z: 20 },
      { x: 19, y: 2, z: 19 }, { x: 19, y: 2, z: 20 },
    ]);
    // dir 1 (-z width): the west door at (11,1,20).
    const dir1 = bgPartFootprint({ x: 11, y: 1, z: 20 }, DOOR, 1);
    expect(dir1.cells).toEqual([
      { x: 11, y: 1, z: 20 }, { x: 11, y: 1, z: 19 },
      { x: 11, y: 2, z: 20 }, { x: 11, y: 2, z: 19 },
    ]);
  });

  it('centres the centred GLB prefab on the footprint', () => {
    expect(bgPartModelCentre({ x: 13, y: 1, z: 22 }, DOOR, 0)).toEqual({ x: 14, y: 1, z: 22.5 });
    expect(bgPartModelCentre({ x: 19, y: 6, z: 19 }, DOOR, 3)).toEqual({ x: 19.5, y: 6, z: 20 });
    expect(bgPartModelCentre({ x: 11, y: 1, z: 20 }, DOOR, 1)).toEqual({ x: 11.5, y: 1, z: 20 });
    // 3-wide camp (cell 3x1x1, model spans x -1.42..1.45 => centred on x+1.5).
    expect(bgPartModelCentre({ x: 7, y: 0, z: 3 }, { x: 3, y: 1, z: 1 }, 0)).toEqual({ x: 8.5, y: 0, z: 3.5 });
    // 1x1x1 parts sit on the cell centre.
    expect(bgPartModelCentre({ x: 4, y: 2, z: 5 }, { x: 1, y: 1, z: 1 }, 0)).toEqual({ x: 4.5, y: 2, z: 5.5 });
  });

  it('rotation.y = dir·90° maps local +X onto dir and local +Z onto perp', () => {
    for (let dir = 0; dir < 4; dir++) {
      const rotation = bgPartRotationY(dir);
      const cos = Math.cos(rotation);
      const sin = Math.sin(rotation);
      // R_y(θ) applied to (1,0,0) = (cos, 0, -sin) and to (0,0,1) = (sin, 0, cos).
      const localX = [cos, -sin];
      const localZ = [sin, cos];
      const axis = BGPART_DIRS[dir];
      expect(localX[0]).toBeCloseTo(axis.dx);
      expect(localX[1]).toBeCloseTo(axis.dz);
      expect(localZ[0]).toBeCloseTo(axis.px);
      expect(localZ[1]).toBeCloseTo(axis.pz);
    }
  });

  it('derives the 4-way placement dir from the player yaw', () => {
    expect(bgPartDirForYaw(0)).toBe(0); // facing -z -> width +x
    expect(bgPartDirForYaw(-Math.PI / 2)).toBe(3); // facing +x -> depth +x
    expect(bgPartDirForYaw(Math.PI)).toBe(2); // facing +z -> width -x
    expect(bgPartDirForYaw(Math.PI / 2)).toBe(1); // facing -x -> depth -x
    expect(bgPartDirForYaw(Math.PI * 2)).toBe(0);
  });
});
