// 战斗系统
const ENEMY_TYPES = {
  slime: {
    name: '史莱姆',
    color: 0x00ff00,
    hp: 10,
    speed: 2,
    damage: 2,
    drop: { id: 1, count: 5 }, // DIRT
    xp: 10,
  },
  skeleton: {
    name: '骷髅',
    color: 0xffffff,
    hp: 20,
    speed: 3,
    damage: 3,
    drop: { id: 3, count: 5 }, // STONE
    xp: 25,
  },
  treant: {
    name: '树人',
    color: 0x225500,
    hp: 35,
    speed: 1,
    damage: 5,
    drop: { id: 5, count: 8 }, // WOOD
    xp: 40,
  },
};

class Enemy {
  constructor(type, x, z) {
    this.type = type;
    this.position = new THREE.Vector3(x, 0, z);
    this.target = ENEMY_TYPES[type];
    this.hp = this.target.hp;
    this.mesh = null;
  }

  update(delta, playerPos) {
    // 追踪玩家
    const dx = playerPos.x - this.position.x;
    const dz = playerPos.z - this.position.z;
    const dist = Math.sqrt(dx * dx + dz * dz);
    
    if (dist < 16) {
      // 追踪
      const speed = this.target.speed;
      this.position.x += (dx / dist) * speed * delta;
      this.position.z += (dz / dist) * speed * delta;
    }
    
    if (this.mesh) {
      this.mesh.position.copy(this.position);
      this.mesh.position.y += Math.sin(Date.now() * 0.003) * 0.1;
    }
  }
}

export class CombatSystem {
  constructor(scene, world) {
    this.scene = scene;
    this.world = world;
    this.enemies = [];
    this.spawnTimer = 0;
    this.spawnInterval = 30;
    this.maxEnemies = 8;
    this._killCounts = {};
  }

  update(delta, playerPos) {
    // 生成敌人
    this.spawnTimer += delta;
    if (this.spawnTimer >= this.spawnInterval && this.enemies.length < this.maxEnemies) {
      this.spawnTimer = 0;
      this._spawnEnemy(playerPos);
    }
    
    // 更新敌人
    for (const enemy of this.enemies) {
      enemy.update(delta, playerPos);
    }
  }

  _spawnEnemy(playerPos) {
    const types = Object.keys(ENEMY_TYPES);
    const type = types[Math.floor(Math.random() * types.length)];
    
    const angle = Math.random() * Math.PI * 2;
    const dist = 10 + Math.random() * 20;
    const x = playerPos.x + Math.cos(angle) * dist;
    const z = playerPos.z + Math.sin(angle) * dist;
    
    const spawnPos = this._getGround(x, z);
    
    const enemy = new Enemy(type, spawnPos.x, spawnPos.z);
    this.scene.add(enemy.mesh);
    this.enemies.push(enemy);
  }

  _getGround(x, z) {
    const height = 8 + 4 * Math.sin(x * 0.1) + 4 * Math.cos(z * 0.1) + 2 * Math.sin((x + z) * 0.05);
    return { x, y: height, z };
  }

  _playerAttack(damage, range, playerPos) {
    // 找最近敌人
    let nearest = null;
    let minDist = range;
    
    for (const enemy of this.enemies) {
      const dx = playerPos.x - enemy.position.x;
      const dz = playerPos.z - enemy.position.z;
      const dist = Math.sqrt(dx * dx + dz * dz);
      
      if (dist < minDist) {
        minDist = dist;
        nearest = enemy;
      }
    }
    
    if (nearest) {
      nearest.hp -= damage;
      
      if (nearest.hp <= 0) {
        this._onEnemyKilled(nearest);
      }
      
      return { hit: true, target: nearest };
    }
    
    return { hit: false };
  }

  _onEnemyKilled(enemy) {
    // 记录击杀
    this._killCounts[enemy.type] = (this._killCounts[enemy.type] || 0) + 1;
    
    // 掉落物品
    const drop = enemy.target.drop;
    if (drop) {
      this.world.setBlock(enemy.position.x, Math.floor(enemy.position.y), enemy.position.z, drop.id);
    }
    
    // 移除敌人
    const idx = this.enemies.indexOf(enemy);
    if (idx >= 0) {
      this.enemies.splice(idx, 1);
    }
  }

  killCount(type) {
    return this._killCounts[type] || 0;
  }
}