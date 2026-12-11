// 物品栏系统
import { BLOCKS } from '../world/blocks.js';

const MAX_STACK = 64;
const SLOTS = 9;

export class Inventory {
  constructor() {
    this.slots = new Array(SLOTS).fill(null);
    this._selectedSlot = 0;
  }

  get selectedSlot() {
    return this._selectedSlot;
  }

  set selectedSlot(index) {
    if (index >= 0 && index < SLOTS) {
      this._selectedSlot = index;
    }
  }

  // 添加物品
  addItem(blockId, count = 1) {
    // 先叠同 id 槽
    for (let i = 0; i < SLOTS; i++) {
      const slot = this.slots[i];
      if (slot && slot.id === blockId && slot.count < MAX_STACK) {
        const canAdd = Math.min(count, MAX_STACK - slot.count);
        slot.count += canAdd;
        count -= canAdd;
        if (count === 0) return true;
      }
    }
    
    // 占空槽
    for (let i = 0; i < SLOTS; i++) {
      if (!this.slots[i]) {
        const canAdd = Math.min(count, MAX_STACK);
        this.slots[i] = { id: blockId, count: canAdd };
        count -= canAdd;
        if (count === 0) return true;
      }
    }
    
    return count === 0;
  }

  // 移除物品（按槽位索引）
  removeItem(slotIndex, count = 1) {
    const slot = this.slots[slotIndex];
    if (!slot) return 0;
    
    const removed = Math.min(count, slot.count);
    slot.count -= removed;
    
    if (slot.count === 0) {
      this.slots[slotIndex] = null;
    }
    
    return removed;
  }

  // 移除物品（按 ID）
  removeItemById(blockId, count = 1) {
    let removed = 0;
    
    for (let i = 0; i < SLOTS; i++) {
      const slot = this.slots[i];
      if (slot && slot.id === blockId) {
        const canRemove = Math.min(count, slot.count);
        slot.count -= canRemove;
        removed += canRemove;
        count -= canRemove;
        
        if (slot.count === 0) {
          this.slots[i] = null;
        }
        
        if (count === 0) break;
      }
    }
    
    return removed;
  }

  // 计数物品
  countItem(blockId) {
    let count = 0;
    
    for (let i = 0; i < SLOTS; i++) {
      const slot = this.slots[i];
      if (slot && slot.id === blockId) {
        count += slot.count;
      }
    }
    
    return count;
  }

  // 掉落物品
  dropItem(blockId, count = 1) {
    return this.removeItemById(blockId, count);
  }

  // 获取选中槽位的物品
  getSelectedItem() {
    return this.slots[this._selectedSlot];
  }

  // 获取槽位
  getSlot(index) {
    return this.slots[index];
  }

  // 设置槽位
  setSlot(index, item) {
    if (index >= 0 && index < SLOTS) {
      this.slots[index] = item;
    }
  }

  // 清空槽位
  clearSlot(index) {
    if (index >= 0 && index < SLOTS) {
      this.slots[index] = null;
    }
  }

  // 清空物品栏
  clear() {
    this.slots.fill(null);
  }
}