/**
 * Inventory + hotbar model (pure data, unit-testable).
 *
 * Slot count: the hotbar is 9 slots (the `config.realGop.hotbar.slots` value
 * documents this as an engine UI convention — no GOP table defines a hotbar
 * size; the brief fixed 9).
 *
 * Stacking: the real item table has no max-stack column (all 400 GOP tables
 * were searched), so one slot holds one item kind with an uncapped count. A
 * pickup of an already-carried kind always increments its slot; a pickup of a
 * new kind takes a free slot, otherwise it goes to the overflow list (still
 * counted and craftable/consumable — nothing is silently lost).
 */
import {Equipment, readEquipment, type EquipmentSave} from './equipment.ts';
import type {ItemTable} from './items';

export interface InventorySlot {
  item: number;
  count: number;
}

export interface AddResult {
  /** Units stored in hotbar slots. */
  inSlots: number;
  /** Units parked in the overflow list. */
  overflow: number;
}

export function defaultHotbarSlots(): number {
  return 9;
}

export class Inventory {
  readonly size: number;
  private readonly slotArray: (InventorySlot | null)[];
  private readonly overflowArray: InventorySlot[] = [];
  private selectedIndex = 0;
  private savedGear?: EquipmentSave;
  equipment?: Equipment;

  loadEquipment(items:ItemTable):Equipment {
    if (this.equipment) return this.equipment;
    this.equipment = new Equipment(this,items,this.savedGear);
    this.savedGear = undefined;
    return this.equipment;
  }
  equippedId(slot:number):number { return this.equipment?.id(slot) ?? 0; }
  get equippedToolId():number { return this.equipment?.tool ?? 0; }
  get equipmentBonus() { return this.equipment?.bonus ?? {attack:0,defence:0,hp:0}; }

  constructor(size: number = defaultHotbarSlots()) {
    if (!Number.isInteger(size) || size <= 0) {
      throw new Error(`Inventory: slot count must be a positive integer, got ${size}`);
    }
    this.size = size;
    this.slotArray = new Array(size).fill(null);
  }

  get slots(): readonly (InventorySlot | null)[] {
    return this.slotArray;
  }

  get overflow(): readonly InventorySlot[] {
    return this.overflowArray;
  }

  get selected(): number {
    return this.selectedIndex;
  }

  get selectedSlot(): InventorySlot | null {
    return this.slotArray[this.selectedIndex] ?? null;
  }

  /** Selected slot index in [0, size). */
  select(index: number): boolean {
    if (!Number.isInteger(index) || index < 0 || index >= this.size) return false;
    this.selectedIndex = index;
    return true;
  }

  /** Move a bag item onto the selected hotbar slot without discarding its old stack. */
  equipFromBag(index: number): boolean {
    if (!Number.isInteger(index) || index < 0 || index >= this.overflowArray.length) return false;
    const [slot] = this.overflowArray.splice(index, 1);
    const previous = this.selectedSlot;
    this.slotArray[this.selectedIndex] = slot;
    if (previous) this.overflowArray.splice(index, 0, previous);
    return true;
  }

  /** Wheel/cycle selection, wrapping at both ends. */
  cycle(delta: number): void {
    if (!Number.isFinite(delta) || delta === 0) return;
    const step = delta > 0 ? 1 : -1;
    this.selectedIndex = (this.selectedIndex + step + this.size) % this.size;
  }

  /** Adds `count` units; returns where they landed. */
  add(item: number, count: number): AddResult {
    if (!Number.isInteger(item) || item <= 0) throw new Error(`Inventory: bad item id ${item}`);
    if (!Number.isInteger(count) || count <= 0) throw new Error(`Inventory: bad count ${count}`);

    const slot = this.slotArray.find((candidate) => candidate?.item === item) ?? null;
    if (slot !== null) {
      slot.count += count;
      return { inSlots: count, overflow: 0 };
    }

    const parked = this.overflowArray.find((candidate) => candidate.item === item);
    if (parked) {
      parked.count += count;
      return { inSlots: 0, overflow: count };
    }
    const free = this.slotArray.findIndex((candidate) => candidate === null);
    if (free >= 0) {
      this.slotArray[free] = { item, count };
      return { inSlots: count, overflow: 0 };
    }

    this.overflowArray.push({ item, count });
    return { inSlots: 0, overflow: count };
  }

  /** Adds several drops, aggregating the overflow report. */
  addDrops(drops: readonly { item: number; count: number }[]): AddResult {
    let inSlots = 0;
    let overflow = 0;
    for (const drop of drops) {
      const result = this.add(drop.item, drop.count);
      inSlots += result.inSlots;
      overflow += result.overflow;
    }
    return { inSlots, overflow };
  }

  /** Total units of `item` across hotbar and overflow. */
  count(item: number): number {
    let total = 0;
    for (const slot of this.slotArray) if (slot?.item === item) total += slot.count;
    for (const slot of this.overflowArray) if (slot.item === item) total += slot.count;
    return total;
  }

  /** True when at least `count` units of every listed item are carried. */
  hasAll(drops: readonly { item: number; count: number }[]): boolean {
    const needed = new Map<number, number>();
    for (const drop of drops) needed.set(drop.item, (needed.get(drop.item) ?? 0) + drop.count);
    return [...needed].every(([item, count]) => count > 0 && this.count(item) >= count);
  }

  /**
   * Removes `count` units of `item` (hotbar first, then overflow). All-or-
   * nothing: returns false when the inventory lacks the units.
   */
  remove(item: number, count: number): boolean {
    if (count <= 0) return true;
    if (this.count(item) < count) return false;

    let remaining = count;
    for (let index = 0; index < this.slotArray.length && remaining > 0; index++) {
      const slot = this.slotArray[index];
      if (slot?.item !== item) continue;
      const take = Math.min(slot.count, remaining);
      slot.count -= take;
      remaining -= take;
      if (slot.count === 0) this.slotArray[index] = null;
    }
    for (let index = 0; index < this.overflowArray.length && remaining > 0; index++) {
      const slot = this.overflowArray[index];
      if (slot.item !== item) continue;
      const take = Math.min(slot.count, remaining);
      slot.count -= take;
      remaining -= take;
      if (slot.count === 0) this.overflowArray.splice(index--, 1);
    }
    if (!this.count(item) && this.equipment) {
      for (let slot=0;slot<6;slot++) if (this.equippedId(slot)===item) this.equipment.remove(slot);
    }
    return true;
  }

  /** Removes all listed materials (all-or-nothing). */
  removeAll(drops: readonly { item: number; count: number }[]): boolean {
    if (!this.hasAll(drops)) return false;
    for (const drop of drops) this.remove(drop.item, drop.count);
    return true;
  }

  /** Serialized form used by the save file (plain JSON). */
  toJSON(): { slots: (InventorySlot | null)[]; overflow: InventorySlot[]; selected: number; equipment?: EquipmentSave } {
    return {
      slots: this.slotArray.map((slot) => (slot === null ? null : { ...slot })),
      overflow: this.overflowArray.map((slot) => ({ ...slot })),
      selected: this.selectedIndex,
      equipment: this.equipment?.toJSON() ?? this.savedGear,
    };
  }

  static fromJSON(
    data: { slots?: unknown; overflow?: unknown; selected?: unknown; equipment?: unknown },
    size: number = defaultHotbarSlots(),
  ): Inventory {
    const inventory = new Inventory(size);
    inventory.savedGear = readEquipment(data.equipment);
    if (Array.isArray(data.slots)) {
      for (let index = 0; index < Math.min(size, data.slots.length); index++) {
        const raw = data.slots[index];
        if (typeof raw !== 'object' || raw === null) continue;
        const record = raw as Record<string, unknown>;
        const item = record.item;
        const count = record.count;
        if (typeof item === 'number' && item > 0 && typeof count === 'number' && count > 0) {
          inventory.slotArray[index] = { item, count };
        }
      }
    }
    if (Array.isArray(data.overflow)) {
      for (const raw of data.overflow) {
        if (typeof raw !== 'object' || raw === null) continue;
        const record = raw as Record<string, unknown>;
        const item = record.item;
        const count = record.count;
        if (typeof item === 'number' && item > 0 && typeof count === 'number' && count > 0) {
          inventory.overflowArray.push({ item, count });
        }
      }
    }
    if (typeof data.selected === 'number' && Number.isInteger(data.selected)) {
      inventory.select(data.selected);
    }
    // A legacy save may split an item between the selected slot, another
    // slot and the overflow bag. Restore our one-stack-per-item invariant
    // without moving distinct stacks or losing the selected reference.
    const stocks = new Map<number, InventorySlot>();
    const accept = (slot: InventorySlot) => {
      if (!Number.isSafeInteger(slot.count) || !Number.isSafeInteger(slot.item)) return false;
      const previous = stocks.get(slot.item);
      if (previous) {
        previous.count += slot.count;
        return false;
      }
      stocks.set(slot.item,slot);
      return true;
    };
    const selected = inventory.selectedSlot;
    if (selected && !accept(selected)) inventory.slotArray[inventory.selected] = null;
    inventory.slotArray.forEach((slot,i) => {
      if (slot && i !== inventory.selected && !accept(slot)) inventory.slotArray[i] = null;
    });
    for (let i=0; i<inventory.overflowArray.length; i++) {
      if (!accept(inventory.overflowArray[i])) inventory.overflowArray.splice(i--,1);
    }
    return inventory;
  }
}
