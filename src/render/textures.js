// 程序化纹理图集
import * as THREE from 'three';

const TILE = 16;
const ATLAS_COLS = 8;
const ATLAS_ROWS = 8;
const ATLAS_WIDTH = TILE * ATLAS_COLS;  // 128
const ATLAS_HEIGHT = TILE * ATLAS_ROWS; // 128

// 伪随机数生成器
function mulberry32(a) {
  return function() {
    a |= 0;
    a = a + 0x6D2B79F5 | 0;
    var t = Math.imul(a ^ a >>> 15, 1 | a);
    t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t;
    return ((t ^ t >>> 14) >>> 0) / 4294967296;
  };
}

// 纹理规则
const TEXTURE_RULES = {
  DIRT: {
    base: '#8B4513',
    noise: 0.3,
    detail: 'speckles',
  },
  GRASS: {
    base: '#228B22',
    noise: 0.2,
    detail: 'blades',
  },
  STONE: {
    base: '#808080',
    noise: 0.4,
    detail: 'cracks',
  },
  SAND: {
    base: '#F4A460',
    noise: 0.2,
    detail: 'grains',
  },
  WOOD: {
    base: '#DEB887',
    noise: 0.3,
    detail: 'grain',
  },
  PLANK: {
    base: '#D2691E',
    noise: 0.25,
    detail: 'lines',
  },
  BRICK: {
    base: '#B22222',
    noise: 0.2,
    detail: 'bricks',
  },
  STONEBRICK: {
    base: '#696969',
    noise: 0.3,
    detail: 'bricks',
  },
  GLASS: {
    base: '#E0FFFF',
    noise: 0.1,
    detail: 'smooth',
  },
  WATER: {
    base: '#4169E1',
    noise: 0.15,
    detail: 'waves',
  },
  LAVA: {
    base: '#FF4500',
    noise: 0.25,
    detail: 'bubbles',
  },
};

// 生成纹理
function generateTileTexture(blockId, textureRules) {
  const canvas = document.createElement('canvas');
  canvas.width = TILE;
  canvas.height = TILE;
  const ctx = canvas.getContext('2d');
  
  const rule = textureRules[blockId] || { base: '#888', noise: 0.2, detail: 'smooth' };
  const rng = mulberry32(blockId * 12345);
  
  // 基础色
  ctx.fillStyle = rule.base;
  ctx.fillRect(0, 0, TILE, TILE);
  
  // 噪点
  const noiseAmount = rule.noise * 255;
  for (let y = 0; y < TILE; y++) {
    for (let x = 0; x < TILE; x++) {
      const noise = (rng() - 0.5) * noiseAmount;
      const alpha = Math.abs(noise) / 255;
      ctx.fillStyle = `rgba(${noise > 0 ? 255 : 0}, ${noise > 0 ? 255 : 0}, ${noise > 0 ? 255 : 0}, ${alpha})`;
      ctx.fillRect(x, y, 1, 1);
    }
  }
  
  // 细节
  switch (rule.detail) {
    case 'speckles':
      for (let i = 0; i < 10; i++) {
        const x = Math.floor(rng() * TILE);
        const y = Math.floor(rng() * TILE);
        ctx.fillStyle = `rgba(0, 0, 0, 0.3)`;
        ctx.fillRect(x, y, 1, 1);
      }
      break;
    case 'blades':
      for (let x = 0; x < TILE; x += 2) {
        ctx.strokeStyle = `rgba(0, 100, 0, 0.3)`;
        ctx.beginPath();
        ctx.moveTo(x, 0);
        ctx.lineTo(x, TILE);
        ctx.stroke();
      }
      break;
    case 'cracks':
      for (let i = 0; i < 5; i++) {
        const x1 = Math.floor(rng() * TILE);
        const y1 = Math.floor(rng() * TILE);
        const x2 = Math.floor(rng() * TILE);
        const y2 = Math.floor(rng() * TILE);
        ctx.strokeStyle = `rgba(0, 0, 0, 0.4)`;
        ctx.beginPath();
        ctx.moveTo(x1, y1);
        ctx.lineTo(x2, y2);
        ctx.stroke();
      }
      break;
    case 'grains':
      for (let y = 0; y < TILE; y += 2) {
        ctx.strokeStyle = `rgba(200, 150, 100, 0.2)`;
        ctx.beginPath();
        ctx.moveTo(0, y);
        ctx.lineTo(TILE, y);
        ctx.stroke();
      }
      break;
    case 'grain':
      for (let x = 0; x < TILE; x += 3) {
        ctx.strokeStyle = `rgba(139, 90, 43, 0.3)`;
        ctx.beginPath();
        ctx.moveTo(x, 0);
        ctx.lineTo(x, TILE);
        ctx.stroke();
      }
      break;
    case 'lines':
      for (let y = 0; y < TILE; y += 4) {
        ctx.strokeStyle = `rgba(139, 69, 19, 0.3)`;
        ctx.beginPath();
        ctx.moveTo(0, y);
        ctx.lineTo(TILE, y);
        ctx.stroke();
      }
      break;
    case 'bricks':
      ctx.strokeStyle = `rgba(0, 0, 0, 0.4)`;
      ctx.lineWidth = 1;
      for (let y = 0; y < TILE; y += 4) {
        ctx.beginPath();
        ctx.moveTo(0, y);
        ctx.lineTo(TILE, y);
        ctx.stroke();
      }
      for (let x = 0; x < TILE; x += 8) {
        ctx.beginPath();
        ctx.moveTo(x, 0);
        ctx.lineTo(x, TILE);
        ctx.stroke();
      }
      break;
    case 'smooth':
      // 无细节
      break;
    case 'waves':
      for (let y = 0; y < TILE; y += 3) {
        ctx.strokeStyle = `rgba(255, 255, 255, 0.2)`;
        ctx.beginPath();
        ctx.moveTo(0, y);
        ctx.bezierCurveTo(TILE / 2, y + 2, TILE / 2, y - 2, TILE, y);
        ctx.stroke();
      }
      break;
    case 'bubbles':
      for (let i = 0; i < 8; i++) {
        const x = Math.floor(rng() * TILE);
        const y = Math.floor(rng() * TILE);
        const radius = 1 + rng() * 2;
        ctx.fillStyle = `rgba(255, 200, 0, 0.5)`;
        ctx.beginPath();
        ctx.arc(x, y, radius, 0, Math.PI * 2);
        ctx.fill();
      }
      break;
  }
  
  return canvas;
}

// 生成纹理图集
export function buildAtlas() {
  const canvas = document.createElement('canvas');
  canvas.width = ATLAS_WIDTH;
  canvas.height = ATLAS_HEIGHT;
  const ctx = canvas.getContext('2d');
  
  // 填充每个 tile
  for (let row = 0; row < ATLAS_ROWS; row++) {
    for (let col = 0; col < ATLAS_COLS; col++) {
      const blockId = row * ATLAS_COLS + col;
      const tileCanvas = generateTileTexture(blockId, TEXTURE_RULES);
      ctx.drawImage(tileCanvas, col * TILE, row * TILE);
    }
  }
  
  const texture = new THREE.CanvasTexture(canvas);
  texture.magFilter = THREE.NearestFilter;
  texture.minFilter = THREE.NearestFilter;
  texture.colorSpace = THREE.SRGBColorSpace;
  
  return texture;
}

// 获取 tile UV
export function getTileUV(blockId, faceIndex) {
  const row = Math.floor(blockId / ATLAS_COLS);
  const col = blockId % ATLAS_COLS;
  
  const u0 = col * TILE / ATLAS_WIDTH;
  const v0 = 1 - (row + 1) * TILE / ATLAS_HEIGHT;
  const u1 = (col + 1) * TILE / ATLAS_WIDTH;
  const v1 = 1 - row * TILE / ATLAS_HEIGHT;
  
  return { u0, v0, u1, v1 };
}