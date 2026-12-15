import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { BufferGeometry, Float32BufferAttribute, Mesh, Uint32BufferAttribute } from 'three/webgpu';
import type { Object3D } from 'three/webgpu';
import { describe, expect, it } from 'vitest';
import { bgPartMatrixElements, mergeMeshes, parseBgPartTable } from '../src/game/bgparts';
import { buildRealPalette } from '../src/world/real-palette';

function triangle(x: number): BufferGeometry {
  const geometry = new BufferGeometry();
  geometry.setAttribute('position', new Float32BufferAttribute([x, 0, 0, x + 1, 0, 0, x, 1, 0], 3));
  geometry.setAttribute('normal', new Float32BufferAttribute([0, 0, 1, 0, 0, 1, 0, 0, 1], 3));
  geometry.setAttribute('uv', new Float32BufferAttribute([0, 0, 1, 0, 0, 1], 2));
  geometry.setIndex(new Uint32BufferAttribute([0, 1, 2], 1));
  return geometry;
}

describe('BGParts merge + table (wave 6-A)', () => {
  it('merges all mesh primitives into one geometry (door 69 has 3)', () => {
    const group = new Mesh(triangle(0)) as unknown as Mesh;
    const second = new Mesh(triangle(2)) as unknown as Mesh;
    (group as unknown as Object3D).add(second as unknown as Object3D);
    const merged = mergeMeshes(group as unknown as Object3D);
    expect(merged.getAttribute('position')?.count).toBe(6);
    expect(merged.getIndex()?.count).toBe(6);
    expect(merged.getAttribute('uv')?.count).toBe(6);
    // Second triangle's indices are offset by the first vertex count.
    expect(merged.getIndex()?.array[3]).toBe(3);
  });

  it('hides 255 cells from the block mesher (models replace the cubes)', () => {
    const palette = buildRealPalette({
      toMesherPalette: () => new Array(256).fill(undefined),
    } as unknown as import('../src/world/blocks').BlockTable);
    expect(palette[255]).toEqual({
      id: 255,
      opaque: false,
      transparent: false,
      tiles: [255, 255, 255, 255, 255, 255],
    });
  });

  it('builds the loaded glTF transform about the rotated footprint centre', () => {
    // dir 0 door at the real south door: half turn, centre (14, 1, 22.5).
    const flat = bgPartMatrixElements({ x: 13, y: 1, z: 22, dir: 0 }, { x: 2, y: 2, z: 1 });
    const expected = [
      -1, 0, 0, 0,
      0, 1, 0, 0,
      0, 0, -1, 0,
      14, 1, 22.5, 1,
    ];
    expected.forEach((value, index) => expect(flat[index]).toBeCloseTo(value));
    // dir 1 (-z width): glTF yaw 270° about +Y.
    const rotated = bgPartMatrixElements({ x: 11, y: 1, z: 20, dir: 1 }, { x: 2, y: 2, z: 1 });
    expect(rotated[0]).toBeCloseTo(0);
    expect(rotated[2]).toBeCloseTo(1);
    expect(rotated[8]).toBeCloseTo(-1);
    expect(rotated[10]).toBeCloseTo(0);
    expect(rotated.slice(12, 15)).toEqual([11.5, 1, 20]);
    // 1x1 lamp stays on the cell centre at every rotation.
    expect(bgPartMatrixElements({ x: 4, y: 2, z: 5, dir: 3 }, { x: 1, y: 1, z: 1 }).slice(12, 15))
      .toEqual([4.5, 2, 5.5]);
  });
});

const REAL = join(process.cwd(), 'public', 'assets', 'real');
const hasBgp = existsSync(join(REAL, 'bgp', 'index.json'));

describe.skipIf(!hasBgp)('real BGParts table', () => {
  const table = hasBgp
    ? parseBgPartTable(JSON.parse(readFileSync(join(REAL, 'bgp', 'index.json'), 'utf8')))
    : null;

  it('carries footprint, room object and light metadata', () => {
    const door = table!.get(69);
    expect(door?.name).toBe('木の扉');
    expect(door?.cell).toEqual({ x: 2, y: 2, z: 1 });
    expect(door?.isLight).toBe(false);
    const torch = table!.get(78);
    expect(torch?.isLight).toBe(true);
    expect(torch?.lightRadius).toBe(5);
    expect(torch?.glb).toBe('real/bgp/78.glb.gz');
    // W8-PACK: shipped BGParts are the boot-level set + door/light contract
    // parts (54); unplaced furniture streams later (README-WAVE8).
    expect(table!.count).toBeGreaterThan(50);
  });

  it('every exported part has an existing GLB and a manifest entry', () => {
    const manifest = JSON.parse(readFileSync(join(REAL, 'manifest.json'), 'utf8')) as {
      id: string; path: string;
    }[];
    const ids = new Set(manifest.map((entry) => entry.id));
    for (const part of table!.all()) {
      expect(existsSync(join(process.cwd(), 'public', 'assets', part.glb)), part.glb).toBe(true);
      expect(ids.has(`bgp:${part.key}`), `manifest entry bgp:${part.key}`).toBe(true);
    }
  });
});
