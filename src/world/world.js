// 世界管理
import * as THREE from 'three';
import { Chunk } from './chunk.js';
import { createChunkGeometry } from './mesher.js';
import { BLOCKS, MATERIALS } from './blocks.js';

const CHUNK_SIZE = 16;
const CHUNK_HEIGHT = 64;
const RENDER_DISTANCE = 3;

export class World {
  constructor(scene, material) {
    this.scene = scene;
    this.material = material;
    this.chunks = new Map();
    this.meshes = new Map();
    this.dirtyChunks = new Set();
  }

  // 生成地形
  generateChunk(cx, cy, cz) {
    const chunk = new Chunk(cx, cy, cz);
    
    for (let lx = 0; lx < CHUNK_SIZE; lx++) {
      for (let lz = 0; lz < CHUNK_SIZE; lz++) {
        for (let ly = 0; ly < CHUNK_HEIGHT; ly++) {
          const wx = cx * CHUNK_SIZE + lx;
          const wz = cz * CHUNK_SIZE + lz;
          const wy = cy * CHUNK_HEIGHT + ly;
          
          // 地形生成
          const height = Math.floor(8 + 4 * Math.sin(wx * 0.1) + 4 * Math.cos(wz * 0.1) + 2 * Math.sin((wx + wz) * 0.05));
          
          let blockId = BLOCKS.AIR;
          if (ly === 0) {
            blockId = BLOCKS.STONE;
          } else if (ly < height - 1) {
            blockId = BLOCKS.DIRT;
          } else if (ly === height - 1) {
            blockId = BLOCKS.GRASS;
          }
          
          chunk.set(lx, ly, lz, blockId);
        }
      }
    }
    
    return chunk;
  }

  // 获取方块
  getBlock(wx, wy, wz) {
    const cx = Math.floor(wx / CHUNK_SIZE);
    const cy = Math.floor(wy / CHUNK_HEIGHT);
    const cz = Math.floor(wz / CHUNK_SIZE);
    
    const chunk = this.chunks.get(`${cx},${cy},${cz}`);
    if (!chunk) return 0;
    
    const lx = ((wx % CHUNK_SIZE) + CHUNK_SIZE) % CHUNK_SIZE;
    const ly = ((wy % CHUNK_HEIGHT) + CHUNK_HEIGHT) % CHUNK_HEIGHT;
    const lz = ((wz % CHUNK_SIZE) + CHUNK_SIZE) % CHUNK_SIZE;
    
    return chunk.get(lx, ly, lz);
  }

  // 设置方块
  setBlock(wx, wy, wz, blockId) {
    const cx = Math.floor(wx / CHUNK_SIZE);
    const cy = Math.floor(wy / CHUNK_HEIGHT);
    const cz = Math.floor(wz / CHUNK_SIZE);
    
    const key = `${cx},${cy},${cz}`;
    let chunk = this.chunks.get(key);
    
    if (!chunk) {
      chunk = this.generateChunk(cx, cy, cz);
      this.chunks.set(key, chunk);
    }
    
    const lx = ((wx % CHUNK_SIZE) + CHUNK_SIZE) % CHUNK_SIZE;
    const ly = ((wy % CHUNK_HEIGHT) + CHUNK_HEIGHT) % CHUNK_HEIGHT;
    const lz = ((wz % CHUNK_SIZE) + CHUNK_SIZE) % CHUNK_SIZE;
    
    chunk.set(lx, ly, lz, blockId);
    this.dirtyChunks.add(key);
  }

  // 更新区块
  updateChunk(cx, cy, cz) {
    const key = `${cx},${cy},${cz}`;
    const chunk = this.chunks.get(key);
    if (!chunk) return;
    
    const geometry = createChunkGeometry(chunk, this);
    const mesh = new THREE.Mesh(geometry, this.material);
    mesh.position.set(0, 0, 0);
    
    const existingMesh = this.meshes.get(key);
    if (existingMesh) {
      this.scene.remove(existingMesh);
      existingMesh.geometry.dispose();
    }
    
    this.scene.add(mesh);
    this.meshes.set(key, mesh);
    chunk.dirty = false;
  }

  // 更新脏区块
  updateDirtyChunks() {
    for (const key of this.dirtyChunks) {
      const [cx, cy, cz] = key.split(',').map(Number);
      this.updateChunk(cx, cy, cz);
    }
    this.dirtyChunks.clear();
  }

  // 更新区块加载
  updateChunks(centerX, centerZ) {
    const cx = Math.floor(centerX / CHUNK_SIZE);
    const cz = Math.floor(centerZ / CHUNK_SIZE);
    
    for (let dx = -RENDER_DISTANCE; dx <= RENDER_DISTANCE; dx++) {
      for (let dz = -RENDER_DISTANCE; dz <= RENDER_DISTANCE; dz++) {
        const key = `${cx + dx},${cy},${cz + dz}`;
        if (!this.chunks.has(key)) {
          const chunk = this.generateChunk(cx + dx, 0, cz + dz);
          this.chunks.set(key, chunk);
        }
      }
    }
    
    // 卸载远处区块
    for (const [key, chunk] of this.chunks) {
      const [cx, , cz] = key.split(',').map(Number);
      const dx = cx - centerX / CHUNK_SIZE;
      const dz = cz - centerZ / CHUNK_SIZE;
      if (Math.abs(dx) > RENDER_DISTANCE + 1 || Math.abs(dz) > RENDER_DISTANCE + 1) {
        this.chunks.delete(key);
        const mesh = this.meshes.get(key);
        if (mesh) {
          this.scene.remove(mesh);
          mesh.geometry.dispose();
          this.meshes.delete(key);
        }
      }
    }
  }

  // 获取材质
  getMaterial(blockId) {
    return MATERIALS[blockId] || { map: null, color: 0x888888 };
  }
}