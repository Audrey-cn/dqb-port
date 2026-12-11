// 区块网格生成器
import * as THREE from 'three';
import { BLOCK_BY_ID } from './blocks.js';

const FACES = [
  { // 前面 (z+)
    dir: [0, 0, 1],
    corners: [
      [0, 0, 1], [1, 0, 1], [1, 1, 1], [0, 1, 1],
    ],
  },
  { // 后面 (z-)
    dir: [0, 0, -1],
    corners: [
      [1, 0, 0], [0, 0, 0], [0, 1, 0], [1, 1, 0],
    ],
  },
  { // 右面 (x+)
    dir: [1, 0, 0],
    corners: [
      [1, 0, 1], [1, 0, 0], [1, 1, 0], [1, 1, 1],
    ],
  },
  { // 左面 (x-)
    dir: [-1, 0, 0],
    corners: [
      [0, 0, 0], [0, 0, 1], [0, 1, 1], [0, 1, 0],
    ],
  },
  { // 上面 (y+)
    dir: [0, 1, 0],
    corners: [
      [0, 1, 1], [1, 1, 1], [1, 1, 0], [0, 1, 0],
    ],
  },
  { // 下面 (y-)
    dir: [0, -1, 0],
    corners: [
      [0, 0, 0], [1, 0, 0], [1, 0, 1], [0, 0, 1],
    ],
  },
];

function isOpaque(id) {
  if (id === 0) return false;
  const block = BLOCK_BY_ID[id];
  return block && !block.transparent;
}

function createChunkGeometry(chunk, world) {
  const positions = [];
  const uvs = [];
  const indices = [];
  
  const data = chunk.data;
  const wx = chunk.x * 16;
  const wy = chunk.y * 64;
  const wz = chunk.z * 16;
  
  function getBlock(x, y, z) {
    return world.getBlock(x, y, z);
  }
  
  function addFace(direction, normal, a, b, c, d) {
    // 顶点索引：0, 1, 2, 3
    const baseIndex = positions.length / 3;
    
    // 顶点
    for (let i = 0; i < 4; i++) {
      const corner = direction.corners[i];
      positions.push(
        chunk.x * 16 + corner[0],
        chunk.y * 64 + corner[1],
        chunk.z * 16 + corner[2]
      );
      uvs.push(corner[0], corner[1]);
    }
    
    // 索引：两个三角形
    indices.push(
      baseIndex, baseIndex + 1, baseIndex + 2,
      baseIndex, baseIndex + 2, baseIndex + 3
    );
  }
  
  // 遍历区块内所有方块
  for (let y = 0; y < 64; y++) {
    for (let z = 0; z < 16; z++) {
      for (let x = 0; x < 16; x++) {
        const blockId = data[x + z * 16 + y * 256];
        if (blockId === 0) continue;
        
        const block = BLOCK_BY_ID[blockId];
        if (!block) continue;
        
        // 检查 6 个方向
        for (const face of FACES) {
          const nx = x + face.dir[0];
          const ny = y + face.dir[1];
          const nz = z + face.dir[2];
          
          // 如果相邻方块是空气或透明，则渲染该面
          const neighborId = getBlock(nx, ny, nz);
          if (!isOpaque(neighborId)) {
            addFace(face, face.dir, x, y, z);
          }
        }
      }
    }
  }
  
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geometry.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  geometry.setIndex(indices);
  geometry.computeVertexNormals();
  
  return geometry;
}

export { createChunkGeometry, isOpaque };