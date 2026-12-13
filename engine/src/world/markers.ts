import {
  BufferGeometry,
  Float32BufferAttribute,
  Group,
  Mesh,
  MeshBasicMaterial,
  Uint32BufferAttribute,
} from 'three/webgpu';
import type { SpawnMarker } from './sources';

/**
 * Debug markers for the 8-byte spawn records exported with a real level.
 * Rendering these proves the record section round-trips: NPC (yellow), monster
 * (red), bgPart (cyan). One merged geometry per kind keeps it to three draw
 * calls even for levels with hundreds of bgParts. No AI/behaviour is attached.
 */

const KIND_COLORS: Record<SpawnMarker['kind'], number> = {
  npc: 0xffc83d,
  monster: 0xff4b4b,
  bgpart: 0x58cfe6,
};

const KIND_SIZES: Record<SpawnMarker['kind'], number> = {
  npc: 0.38,
  monster: 0.44,
  bgpart: 0.2,
};

interface FaceDef {
  n: readonly [number, number, number];
  ax: readonly [number, number, number];
  ay: readonly [number, number, number];
  base: readonly [number, number, number];
  flip: boolean;
}

const FACES: readonly FaceDef[] = [
  { n: [1, 0, 0], ax: [0, 0, 1], ay: [0, 1, 0], base: [1, 0, 0], flip: true },
  { n: [-1, 0, 0], ax: [0, 0, 1], ay: [0, 1, 0], base: [0, 0, 0], flip: false },
  { n: [0, 1, 0], ax: [0, 0, 1], ay: [1, 0, 0], base: [0, 1, 0], flip: false },
  { n: [0, -1, 0], ax: [1, 0, 0], ay: [0, 0, 1], base: [0, 0, 0], flip: false },
  { n: [0, 0, 1], ax: [1, 0, 0], ay: [0, 1, 0], base: [0, 0, 1], flip: false },
  { n: [0, 0, -1], ax: [1, 0, 0], ay: [0, 1, 0], base: [0, 0, 0], flip: true },
];

const QUAD_UV = [
  [0, 0],
  [1, 0],
  [1, 1],
  [0, 1],
] as const;
const QUAD_UV_FLIPPED = [
  [0, 0],
  [0, 1],
  [1, 1],
  [1, 0],
] as const;

export function createMarkerGroup(markers: readonly SpawnMarker[]): Group | null {
  if (markers.length === 0) return null;
  const group = new Group();
  group.name = 'spawn-markers';

  for (const kind of ['npc', 'monster', 'bgpart'] as const) {
    const subset = markers.filter((marker) => marker.kind === kind);
    if (subset.length === 0) continue;
    const size = KIND_SIZES[kind];
    const geometry = buildBoxes(subset, size);
    const material = new MeshBasicMaterial({ color: KIND_COLORS[kind] });
    material.name = `markers-${kind}`;
    const mesh = new Mesh(geometry, material);
    mesh.name = `markers-${kind}`;
    group.add(mesh);
  }

  group.userData.counts = {
    npc: markers.filter((marker) => marker.kind === 'npc').length,
    monster: markers.filter((marker) => marker.kind === 'monster').length,
    bgpart: markers.filter((marker) => marker.kind === 'bgpart').length,
  };
  return group;
}

function buildBoxes(markers: readonly SpawnMarker[], size: number): BufferGeometry {
  const half = size / 2;
  const positions: number[] = [];
  const normals: number[] = [];
  const indices: number[] = [];
  let vertex = 0;

  for (const marker of markers) {
    // Records are cell coordinates; centre the box in the cell, bottom at y+0.1.
    const cx = marker.x + 0.5;
    const cy = marker.y + half + 0.1;
    const cz = marker.z + 0.5;

    for (const face of FACES) {
      const uvOrder = face.flip ? QUAD_UV_FLIPPED : QUAD_UV;
      for (const [u, v] of uvOrder) {
        const px = cx - half + face.base[0] * size + face.ax[0] * u * size + face.ay[0] * v * size;
        const py = cy - half + face.base[1] * size + face.ax[1] * u * size + face.ay[1] * v * size;
        const pz = cz - half + face.base[2] * size + face.ax[2] * u * size + face.ay[2] * v * size;
        positions.push(px, py, pz);
        normals.push(face.n[0], face.n[1], face.n[2]);
      }
      indices.push(vertex, vertex + 1, vertex + 2, vertex, vertex + 2, vertex + 3);
      vertex += 4;
    }
  }

  const geometry = new BufferGeometry();
  geometry.setAttribute('position', new Float32BufferAttribute(positions, 3));
  geometry.setAttribute('normal', new Float32BufferAttribute(normals, 3));
  geometry.setIndex(new Uint32BufferAttribute(indices, 1));
  geometry.computeBoundingSphere();
  return geometry;
}
