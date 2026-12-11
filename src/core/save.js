// 存档系统
const SAVE_KEY = 'dqb_save';
const SAVE_VERSION = 1;
const AUTO_SAVE_INTERVAL = 60; // 秒

export class SaveSystem {
  constructor(game) {
    this.game = game;
    this.autoSaveTimer = 0;
  }

  // 保存
  save() {
    const data = {
      version: SAVE_VERSION,
      timestamp: Date.now(),
      player: {
        position: this.game.player.position.toArray(),
        health: this.game.player.health || 100,
        hunger: this.game.player.hunger || 100,
      },
      inventory: this.game.inventory.slots.map(slot => slot ? { id: slot.id, count: slot.count } : null),
      world: {
        seeds: this.game.world.seeds || {},
        blocks: this._serializeWorld(),
      },
      time: this.game.timeSystem.time,
    };
    
    try {
      localStorage.setItem(SAVE_KEY, JSON.stringify(data));
      return true;
    } catch (e) {
      console.error('Save failed:', e);
      return false;
    }
  }

  // 加载
  load() {
    try {
      const json = localStorage.getItem(SAVE_KEY);
      if (!json) return false;
      
      const data = JSON.parse(json);
      if (data.version !== SAVE_VERSION) {
        console.warn('Save version mismatch:', data.version, '!==', SAVE_VERSION);
      }
      
      this.game.player.position.fromArray(data.player.position);
      this.game.player.health = data.player.health || 100;
      this.game.player.hunger = data.player.hunger || 100;
      
      // 恢复物品栏
      this.game.inventory.slots.fill(null);
      if (data.inventory) {
        for (let i = 0; i < data.inventory.length; i++) {
          const item = data.inventory[i];
          if (item) {
            this.game.inventory.setSlot(i, { id: item.id, count: item.count });
          }
        }
      }
      
      // 恢复时间
      this.game.timeSystem.time = data.time || 0.25;
      
      return true;
    } catch (e) {
      console.error('Load failed:', e);
      return false;
    }
  }

  // 自动保存
  update(delta) {
    this.autoSaveTimer += delta;
    if (this.autoSaveTimer >= AUTO_SAVE_INTERVAL) {
      this.autoSaveTimer = 0;
      this.save();
    }
  }

  // 序列化世界
  _serializeWorld() {
    const blocks = {};
    
    for (const [key, chunk] of this.game.world.chunks) {
      if (chunk.dirty) {
        this.game.world.updateChunk(...key.split(',').map(Number));
      }
      
      blocks[key] = Array.from(chunk.data);
    }
    
    return blocks;
  }

  // 删除存档
  delete() {
    localStorage.removeItem(SAVE_KEY);
  }

  // 获取存档信息
  getInfo() {
    const json = localStorage.getItem(SAVE_KEY);
    if (!json) return null;
    
    const data = JSON.parse(json);
    return {
      version: data.version,
      timestamp: data.timestamp,
      player: data.player,
    };
  }
}