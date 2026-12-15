/**
 * Voxel DDA raycast (Amanatides & Woo). Returns the first solid voxel along
 * the ray and the face normal that was crossed on entry, which is exactly what
 * the dig/place interaction needs. Negative world coordinates are supported.
 */
export interface Vec3Like {
  x: number;
  y: number;
  z: number;
}

export interface VoxelHit {
  x: number;
  y: number;
  z: number;
  /** Normal of the entered face (points back towards the ray origin). */
  nx: number;
  ny: number;
  nz: number;
  distance: number;
}

export function raycastVoxel(
  origin: Vec3Like,
  direction: Vec3Like,
  maxDistance: number,
  getBlock: (x: number, y: number, z: number) => number,
  isBlocking: (id: number) => boolean,
): VoxelHit | null {
  const length = Math.hypot(direction.x, direction.y, direction.z);
  if (length === 0 || maxDistance <= 0) return null;
  const dx = direction.x / length;
  const dy = direction.y / length;
  const dz = direction.z / length;

  let x = Math.floor(origin.x);
  let y = Math.floor(origin.y);
  let z = Math.floor(origin.z);

  const stepX = dx > 0 ? 1 : dx < 0 ? -1 : 0;
  const stepY = dy > 0 ? 1 : dy < 0 ? -1 : 0;
  const stepZ = dz > 0 ? 1 : dz < 0 ? -1 : 0;

  const tDeltaX = stepX === 0 ? Infinity : Math.abs(1 / dx);
  const tDeltaY = stepY === 0 ? Infinity : Math.abs(1 / dy);
  const tDeltaZ = stepZ === 0 ? Infinity : Math.abs(1 / dz);

  let tMaxX = stepX === 0 ? Infinity : ((stepX > 0 ? x + 1 : x) - origin.x) / dx;
  let tMaxY = stepY === 0 ? Infinity : ((stepY > 0 ? y + 1 : y) - origin.y) / dy;
  let tMaxZ = stepZ === 0 ? Infinity : ((stepZ > 0 ? z + 1 : z) - origin.z) / dz;

  let normalX = 0;
  let normalY = 0;
  let normalZ = 0;
  let t = 0;

  // Guard against degenerate loops from huge coordinates.
  for (let iterations = 0; iterations < 1024; iterations++) {
    if (isBlocking(getBlock(x, y, z))) {
      return { x, y, z, nx: normalX, ny: normalY, nz: normalZ, distance: t };
    }

    if (tMaxX < tMaxY && tMaxX < tMaxZ) {
      t = tMaxX;
      x += stepX;
      tMaxX += tDeltaX;
      normalX = -stepX;
      normalY = 0;
      normalZ = 0;
    } else if (tMaxY < tMaxZ) {
      t = tMaxY;
      y += stepY;
      tMaxY += tDeltaY;
      normalX = 0;
      normalY = -stepY;
      normalZ = 0;
    } else {
      t = tMaxZ;
      z += stepZ;
      tMaxZ += tDeltaZ;
      normalX = 0;
      normalY = 0;
      normalZ = -stepZ;
    }

    if (t > maxDistance) return null;
  }
  return null;
}
