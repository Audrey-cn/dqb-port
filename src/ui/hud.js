// HUD 系统
export class HUD {
  constructor(game) {
    this.game = game;
    this.infoEl = document.getElementById('info');
    this.debugEl = document.getElementById('debug');
    this.hotbarEl = document.getElementById('hotbar');
    
    this._bindHotbarClicks();
  }

  _bindHotbarClicks() {
    const slots = this.hotbarEl.querySelectorAll('.slot');
    slots.forEach((slot, idx) => {
      slot.addEventListener('click', () => {
        this.game.player.inventory.selectedSlot = idx;
      });
    });
  }

  // 更新
  update() {
    this._updateInfo();
    this._updateHotbar();
  }

  _updateInfo() {
    const pos = this.game.player.position;
    const dir = ['南', '西南', '西', '西北', '北', '东北', '东', '东南'];
    const yaw = this.game.player.yaw;
    const dirIndex = Math.round(yaw / (Math.PI / 4)) % 8;
    const currentDir = dir[(dirIndex + 8) % 8];
    
    this.infoEl.innerHTML = `
      <div style="font-size:16px; color:#fff; text-shadow: 0 0 4px #000; font-weight:bold;">
        坐标: ${pos.x.toFixed(1)}, ${pos.y.toFixed(1)}, ${pos.z.toFixed(1)}
      </div>
      <div style="font-size:14px; color:#888;">
        ${currentDir} (${(((yaw * 180 / Math.PI) % 360 + 360) % 360).toFixed(0)}°)
      </div>
      <div style="font-size:12px; color:#888; margin-top:4px;">
        ${this.game.timeSystem.getTimeString()}
      </div>
      <div style="font-size:12px; color:#888;">
        物品: ${this.game.inventory.countItem(1)} 泥土 / ${this.game.inventory.countItem(3)} 石头 / ${this.game.inventory.countItem(5)} 木头 / ${this.game.inventory.countItem(6)} 木板 / ${this.game.inventory.countItem(7)} 砖 / ${this.game.inventory.countItem(8)} 石砖 / ${this.game.inventory.countItem(9)} 玻璃 / ${this.game.inventory.countItem(10)} 水 / ${this.game.inventory.countItem(11)} 岩浆 / ${this.game.inventory.countItem(12)} 火把
      </div>
      <div style="font-size:12px; color:#888;">
        W A S D 移动 · 空格 跳跃 · 鼠标 视角 · 左键 挖掘 · 右键 放置
      </div>
    `;
  }

  _updateHotbar() {
    const slots = this.hotbarEl.querySelectorAll('.slot');
    const inventory = this.game.inventory;
    
    for (let i = 0; i < 9; i++) {
      const slotEl = slots[i];
      const item = inventory.getSlot(i);
      
      if (item) {
        slotEl.innerHTML = `<span style="font-size:12px; color:#fff; text-shadow: 0 0 2px #000;">${item.id}:${item.count}</span>`;
        slotEl.classList.add('selected');
      } else {
        slotEl.innerHTML = '';
        slotEl.classList.remove('selected');
      }
    }
  }
}