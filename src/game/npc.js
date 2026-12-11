// NPC 系统
const NPC_TYPES = {
  elder: {
    name: '村长',
    color: 0x8B4513,
    dialogue: [
      '欢迎来到勇者斗恶龙建造者！',
      '用你手中的方块建造伟大的建筑吧！',
      '村民需要你的帮助。',
    ],
    quests: ['gather_wood', 'build_house'],
  },
  merchant: {
    name: '商人',
    color: 0x4169E1,
    dialogue: [
      '买卖时间！',
      '我有好东西要给你看。',
      '下次再来啊。',
    ],
  },
  builder: {
    name: '建筑师',
    color: 0x228B22,
    dialogue: [
      '让我看看你的建筑技术。',
      '需要帮忙吗？',
      '这块地不错。',
    ],
    quests: ['build_house'],
  },
  kid: {
    name: '小孩',
    color: 0xFF6347,
    dialogue: [
      '好有趣！',
      '我也要玩！',
      '大号给出了！',
    ],
  },
};

class NPC {
  constructor(type, x, z) {
    this.type = type;
    this.position = new THREE.Vector3(x, 0, z);
    this.target = NPC_TYPES[type];
    this.state = 'idle';
    this.dialogueIndex = 0;
    this.mesh = null;
  }

  showText(text) {
    this.text = text;
  }

  update(delta, playerPos) {
    // 转向玩家
    const dx = playerPos.x - this.position.x;
    const dz = playerPos.z - this.position.z;
    const dist = Math.sqrt(dx * dx + dz * dz);
    
    if (dist < 8) {
      this.state = 'facing';
      this.mesh.rotation.y = Math.atan2(dx, dz);
    } else {
      this.state = 'idle';
    }

    if (this.mesh) {
      this.mesh.position.y = 0;
    }
  }
}

export class NPCManager {
  constructor(scene, world) {
    this.scene = scene;
    this.world = world;
    this.npcs = [];
    this.spawnTimer = 0;
    this.spawnInterval = 30;
    this.maxNPCs = 10;
  }

  init() {
    // 初始生成一些 NPC
    const types = Object.keys(NPC_TYPES);
    for (let i = 0; i < 3; i++) {
      const type = types[Math.floor(Math.random() * types.length)];
      const x = 8 + Math.random() * 20 - 10;
      const z = 8 + Math.random() * 20 - 10;
      
      const spawnPos = this._findGround(x, z);
      
      const npc = new NPC(type, spawnPos.x, spawnPos.z);
      this.scene.add(npc.mesh);
      this.npcs.push(npc);
    }
  }

  update(delta, playerPos) {
    // 生成 NPC
    this.spawnTimer += delta;
    if (this.spawnTimer >= this.spawnInterval && this.npcs.length < this.maxNPCs) {
      this.spawnTimer = 0;
      this._spawnNPC(playerPos);
    }
    
    // 更新 NPC
    for (const npc of this.npcs) {
      npc.update(delta, playerPos);
    }
    
    // 清理远处 NPC
    this.cleanup(playerPos);
  }

  _spawnNPC(playerPos) {
    const types = Object.keys(NPC_TYPES);
    const type = types[Math.floor(Math.random() * types.length)];
    
    const angle = Math.random() * Math.PI * 2;
    const dist = 10 + Math.random() * 20;
    const x = playerPos.x + Math.cos(angle) * dist;
    const z = playerPos.z + Math.sin(angle) * dist;
    
    const spawnPos = this._findGround(x, z);
    
    const npc = new NPC(type, spawnPos.x, spawnPos.z);
    this.scene.add(npc.mesh);
    this.npcs.push(npc);
  }

  _findGround(x, z) {
    const height = 8 + 4 * Math.sin(x * 0.1) + 4 * Math.cos(z * 0.1) + 2 * Math.sin((x + z) * 0.05);
    return { x, y: height, z };
  }

  interactNearest(playerPos) {
    let nearest = null;
    let minDist = 5;
    
    for (const npc of this.npcs) {
      const dx = playerPos.x - npc.position.x;
      const dz = playerPos.z - npc.position.z;
      const dist = Math.sqrt(dx * dx + dz * dz);
      
      if (dist < minDist) {
        minDist = dist;
        nearest = npc;
      }
    }
    
    if (nearest) {
      return {
        name: nearest.target.name,
        dialogue: nearest.target.dialogue[nearest.dialogueIndex],
        type: nearest.type,
      };
    }
    
    return null;
  }

  cleanup(playerPos) {
    this.npcs = this.npcs.filter(npc => {
      const dx = playerPos.x - npc.position.x;
      const dz = playerPos.z - npc.position.z;
      const dist = Math.sqrt(dx * dx + dz * dz);
      
      if (dist > 50) {
        this.scene.remove(npc.mesh);
        return false;
      }
      return true;
    });
  }
}