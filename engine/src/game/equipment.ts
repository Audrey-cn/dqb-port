import type {ItemTable} from './items';

// ItemStorage.EQUIP_SLOT_* (dump.cs 59531..59539). The second accessory
// accepts the same item kind as the first. The active hand is independent
// of the selected block/consumable slot.
export const EQUIP_NAMES = ['武器','盾牌','服装','饰品一','饰品二','工具'] as const;
export interface Gear {
  slot: number;
  attack: number;
  defence: number;
  hp: number;
  weapon: number;
  male: number;
  female: number;
  effect: number;
  cursed: boolean;
}
export interface EquipmentSave {slots:number[]; active:0 | 5}
export interface EquipmentLook {male:number; female:number; weapon:number; shield:number; preview?:boolean}
export interface EquipmentStats {attack:number; defence:number; hp:number}

export function readEquipment(raw:unknown):EquipmentSave | undefined {
  if (!raw || typeof raw!=='object') return undefined;
  const {slots,active} = raw as Partial<EquipmentSave>;
  if (!Array.isArray(slots)) return undefined;
  return {slots:EQUIP_NAMES.map((_,i)=>Number.isSafeInteger(slots[i]) && slots[i]>0 ? slots[i] : 0),
    active:active===5 ? 5 : 0};
}

export function readGear(raw:unknown):Gear | undefined {
  if (!raw || typeof raw!=='object') return undefined;
  const r = raw as Gear;
  if (![0,1,2,3,5].includes(r.slot)) return undefined;
  if (![r.attack,r.defence,r.hp,r.weapon,r.male,r.female,r.effect].every(Number.isSafeInteger)) return undefined;
  return {slot:r.slot,attack:r.attack,defence:r.defence,hp:r.hp,weapon:r.weapon,
    male:r.male,female:r.female,effect:r.effect,cursed:!!r.cursed};
}

export const accepts = (gear:Gear, slot:number) => gear.slot===slot || (gear.slot===3 && slot===4);

type Bag = {count(id:number):number; selectedSlot:{item:number}|null;
  slots:readonly ({item:number}|null)[]; overflow:readonly {item:number}[]};

export class Equipment {
  private readonly slots = EQUIP_NAMES.map(()=>0);
  private hand:0|5 = 0;
  private readonly bag:Bag;
  private readonly items:ItemTable;
  constructor(bag:Bag, items:ItemTable, saved?:EquipmentSave) {
    this.bag=bag;
    this.items=items;
    if (saved) {
      saved.slots.forEach((id,slot)=>{ if (id) this.equip(id,slot); });
      this.hand = saved.active;
      this.ensureHand();
      return;
    }
    // Fresh stage items and pre-W20 saves had no explicit gear state.
    // Prefer the selected item. One reference per slot, never add a stack.
    for (const entry of [bag.selectedSlot,...bag.slots,...bag.overflow]) {
      if (!entry) continue;
      const gear = this.gear(entry.item);
      if (!gear || this.slots.includes(entry.item)) continue;
      const free = this.slots.findIndex((v,i)=>!v && accepts(gear,i));
      if (free>=0) this.equip(entry.item,free);
    }
    this.hand = this.slots[5] && (!this.slots[0] || bag.selectedSlot?.item===this.slots[5]) ? 5 : 0;
  }
  gear(id:number) { return this.items.get(id)?.equipment; }
  id(slot:number) { return this.slots[slot] ?? 0; }
  get active() { return this.hand; }
  get tool() { return this.id(this.hand); }

  equip(id:number, slot = this.gear(id)?.slot ?? -1):boolean {
    const gear = this.gear(id);
    if (!gear || !accepts(gear,slot) || !this.bag.count(id)) return false;
    const previous = this.slots.indexOf(id);
    if (previous>=0 && previous!==slot) {
      // Move an already worn accessory between slots without duplicating it.
      this.slots[previous] = this.slots[slot];
    }
    this.slots[slot] = id;
    if (slot===0 || slot===5) this.hand=slot;
    return true;
  }
  remove(slot:number):boolean {
    if (!this.id(slot)) return false;
    this.slots[slot]=0;
    this.ensureHand();
    return true;
  }
  switchHand():boolean {
    const other = this.hand===0 ? 5 : 0;
    if (!this.slots[other]) return false;
    this.hand=other;
    return true;
  }
  private ensureHand() {
    if (!this.tool) this.hand = this.slots[0] || !this.slots[5] ? 0 : 5;
  }
  get bonus():EquipmentStats {
    const sum = {attack:0,defence:0,hp:0};
    this.slots.forEach((id,slot)=>{
      const hand = slot===0 || slot===5;
      if (!id || (hand && slot!==this.hand)) return;
      const g=this.gear(id);
      if (!g) return;
      // Active weapon attack is read directly by the combat code.
      if (!hand) sum.attack+=g.attack;
      sum.defence+=g.defence;
      sum.hp+=g.hp;
    });
    return sum;
  }
  get look():EquipmentLook {
    const body=this.gear(this.id(2));
    return {male:body?.male || 74,female:body?.female || 95,
      weapon:this.gear(this.tool)?.weapon ?? 0,shield:this.gear(this.id(1))?.weapon ?? 0};
  }
  toJSON():EquipmentSave {return {slots:[...this.slots],active:this.hand};}
}
