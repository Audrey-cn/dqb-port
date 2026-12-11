// 区块：16×64×16 Uint8Array
export class Chunk {
  constructor(x, y, z) {
    this.x = x;
    this.y = y;
    this.z = z;
    this.data = new Uint8Array(16 * 64 * 16);
    this.dirty = true;
    this.mesh = null;
  }

  // 索引：x + z*16 + y*256
  index(lx, ly, lz) {
    if (lx < 0 || lx >= 16) return -1;
    if (ly < 0 || ly >= 64) return -1;
    if (lz < 0 || lz >= 16) return -1;
    return lx + lz * 16 + ly * 256;
  }

  get(lx, ly, lz) {
    const idx = this.index(lx, ly, lz);
    if (idx === -1) return 0;
    return this.data[idx];
  }

  set(lx, ly, lz, value) {
    const idx = this.index(lx, ly, lz);
    if (idx === -1) return;
    this.data[idx] = value;
    this.dirty = true;
  }

  // 世界坐标 → 局部坐标
  static worldToChunk(wx, wy, wz) {
    return {
      cx: Math.floor(wx / 16),
      cy: Math.floor(wy / 64),
      cz: Math.floor(wz / 16),
      lx: ((wx % 16) + 16) % 16,
      ly: ((wy % 64) + 64) % 64,
      lz: ((wz % 16) + 16) % 16,
    };
  }

  // 局部坐标 → 世界坐标
  static localToWorld(lx, ly, lz) {
    return {
      wx: this.x * 16 + lx,
      wy: this.y * 64 + ly,
      wz: this.z * 16 + lz,
    };
  }
}