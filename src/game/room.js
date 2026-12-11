// 房间检测系统
const ROOM_TYPES = {
  simple: {
    name: '简易棚',
    minBlocks: 10,
    minWalls: 4,
  },
  standard: {
    name: '标准房',
    minBlocks: 30,
    minWalls: 8,
  },
  luxury: {
    name: '豪华宅',
    minBlocks: 100,
    minWalls: 20,
  },
};

export class RoomDetector {
  constructor(world) {
    this.world = world;
    this.detectedRooms = [];
  }

  // 检测附近房间
  detectNearby(playerPos, radius = 10) {
    const rooms = [];
    
    // 扫描玩家周围
    for (let dx = -radius; dx <= radius; dx++) {
      for (let dz = -radius; dz <= radius; dz++) {
        for (let dy = -3; dy <= 3; dy++) {
          const x = Math.floor(playerPos.x + dx);
          const y = Math.floor(playerPos.y + dy);
          const z = Math.floor(playerPos.z + dz);
          
          const room = this._detectRoom(x, y, z);
          if (room) {
            rooms.push(room);
          }
        }
      }
    }
    
    // 去重
    const seen = new Set();
    return rooms.filter(room => {
      const key = `${room.x},${room.y},${room.z}`;
      if (seen.has(key)) return false;
      seen.add(key);
      return true;
    });
  }

  _detectRoom(x, y, z) {
    // 检查是否是封闭空间
    const type = this._getRoomType(x, y, z);
    if (!type) return null;
    
    return {
      x, y, z,
      type: type.name,
      ...type,
    };
  }

  _getRoomType(x, y, z) {
    // 扫描封闭空间
    const blocks = this._scanEnclosure(x, y, z);
    if (blocks < 10) return null;
    
    // 判断评级
    if (blocks >= 100) {
      return ROOM_TYPES.luxury;
    } else if (blocks >= 30) {
      return ROOM_TYPES.standard;
    } else {
      return ROOM_TYPES.simple;
    }
  }

  _scanEnclosure(x, y, z) {
    // 扫描以 (x,y,z) 为中心的 5x5x5 空间
    let count = 0;
    const visited = new Set();
    const queue = [[x, y, z]];
    
    while (queue.length > 0) {
      const [cx, cy, cz] = queue.shift();
      const key = `${cx},${cy},${cz}`;
      
      if (visited.has(key)) continue;
      visited.add(key);
      
      const block = this.world.getBlock(cx, cy, cz);
      if (block === 0) {
        count++;
        
        // 加入相邻空气
        queue.push([cx + 1, cy, cz]);
        queue.push([cx - 1, cy, cz]);
        queue.push([cx, cy + 1, cz]);
        queue.push([cx, cy - 1, cz]);
        queue.push([cx, cy, cz + 1]);
        queue.push([cx, cy, cz - 1]);
      }
    }
    
    return count;
  }
}