import {MEALS} from '../../game/field-rules';
import {pressHint} from '../hints';
/**
 * Pure data adapters between the engine state and the vendored ui-lab screens
 * (`src/ui/uilab/screens/*.js`). No DOM, no three.js: unit-testable.
 *
 * Data shapes follow contract/ui/ENGINE-INTEGRATION.md §3 exactly:
 *   SlotView    = { itemId, iconUrl, name, count }
 *   DetailView  = { name, text, count, iconUrl }
 *   MapTimeView = { day, time: "HH:MM", regionName, quests: [{ id, name }] }
 */
import type { InventorySlot } from '../../game/inventory';
import type { ItemDefinition } from '../../game/items';

export interface SlotView {
  itemId: number;
  iconUrl: string | null;
  name: string;
  count: number;
  equipped?: boolean;
}

export interface DetailView {
  name: string;
  text: string;
  count: number;
  iconUrl: string | null;
}

export interface MapTimeView {
  day: number;
  time: string;
  regionName: string | null;
  yaw?: number;
  quests: { id: number; name: string }[];
}

export interface InventoryActionState {
  enabled: boolean;
  label?: string;
  /** Why the action is disabled (shown as the button title) or a short hint. */
  hint: string;
}

export interface InventoryActionsState {
  use: InventoryActionState;
  place: InventoryActionState;
}

export interface InventoryScreenData {
  slots: SlotView[];
  detail: DetailView;
  selected: number;
  /** Hotbar overflow kinds (shown as the detail line footer). */
  overflow: number;
  /** W10b action row: USE / PLACE availability for the selected item. */
  actions: InventoryActionsState;
}

export interface InventoryLike {
  slots: readonly (InventorySlot | null)[];
  overflow: readonly InventorySlot[];
  selected: number;
  equippedId?(slot:number):number;
}

export interface ItemNameSource {
  get(id: number): ItemDefinition | undefined;
  name(id: number): string;
  locale?: string;
}

export interface IconUrlSource {
  url(itemId: number): string | null;
}

/**
 * One data-derived detail line for an item. The exported ItemAsset tables
 * carry **no description field** (checked: id/name/category/kind/sort/use/
 * block/bgPart/weapon only), so the detail window shows what the data proves:
 * category/kind and the placement target (block id / BGParts id) or the
 * weapon stats. This is marked as a data-derived line, not invented prose.
 */
export function itemDescription(item: ItemDefinition): string {
  if (item.equipment) {
    const g=item.equipment;
    return [g.attack?'攻击 +'+g.attack:'',g.defence?'防御 +'+g.defence:'',g.hp?'体力 +'+g.hp:'',
      pressHint('equip')+'查看装备'].filter(Boolean).join('　');
  }
  // 数据派生行（ItemAsset 无描述字段，见文件头）；文案形状被
  // tests/ui-screens-data.test.ts 钉住（"without inventing prose"），不得改写。
  const bits: string[] = [`category ${item.category}`, `kind ${item.kind}`];
  if (item.block > 0) bits.push(`places block ${item.block}`);
  if (item.bgPart > 0) bits.push(`places bgPart ${item.bgPart}`);
  if (item.weapon !== null) {
    bits.push(`weapon attack ${item.weapon.attack} (vs blocks ${item.weapon.attackToBlock})`);
  }
  if (item.block === 0 && item.bgPart === 0 && item.weapon === null && item.use > 0) {
    bits.push(`use type ${item.use}`);
  }
  bits.push('item #' + item.id);
  return bits.join(' · ');
}

/** Use and placement share the gameplay handlers, including consumables. */
export function inventoryActionsFor(
  item: ItemDefinition | undefined,
  context: { canPlace?: boolean } = {},
): InventoryActionsState {
  if (item === undefined) {
    const hint = 'no item selected — pick a hotbar slot first';
    return { use: { enabled: false, hint }, place: { enabled: false, hint } };
  }
  if(MEALS.has(item.id)||[1,2,13,29,31,32,37].includes(item.id))return {
    use:{label:item.id===29?'犁田':MEALS.has(item.id)?'食用':'使用',enabled:true,hint:'使用选中的物品'},
    place:{enabled:false,hint:'请直接使用'},
  };
  const placeable = item.block > 0 || item.bgPart > 0;
  if (item.equipment) return {
    use:{label:'装备',enabled:true,hint:'打开装备界面'},
    place:{enabled:false,hint:'请在装备界面穿戴'},
  };
  const target = item.block > 0 ? 'block' : item.bgPart > 0 ? 'bgPart' : null;
  let place: InventoryActionState;
  if (!placeable) {
    place = { enabled: false, hint: 'not placeable: ItemUseAsset has no _Block / _BGParts row' };
  } else if (context.canPlace === false) {
    place = { enabled: false, hint: 'no target in reach — aim at the world before placing' };
  } else {
    place = { enabled: true, hint: `place ${target} ${item.block > 0 ? item.block : item.bgPart} (same path as RMB)` };
  }

  const useHint = item.use > 0
    ? `ItemUse type ${item.use}: no direct use available`
    : 'not consumable: ItemUseAsset type is 0';
  return { use: { enabled: false, hint: useHint }, place };
}

/**
 * Maps the engine Inventory + item/icon tables into the 9-cell inventory
 * screen (grid view). Empty slots keep their chrome with an "(empty)" label so
 * the grid always reads as the 9-slot hotbar; the selected slot's item fills
 * the description window.
 */
export function inventoryScreenData(
  inventory: InventoryLike,
  items: ItemNameSource,
  icons: IconUrlSource,
  selectedIndex?: number,
  context: { canPlace?: boolean } = {},
): InventoryScreenData {
  const selected = clampSelected(selectedIndex ?? inventory.selected, inventory.slots.length);
  const chinese=items.locale==='zh';
  const worn=new Set([0,1,2,3,4,5].map(i=>inventory.equippedId?.(i)));
  const slots: SlotView[] = inventory.slots.map((slot, index) => {
    if (slot === null) {
      return { itemId: 0, iconUrl: null, name: chinese?'空位':`(${index + 1}) empty`, count: 0 };
    }
    return {
      itemId: slot.item,
      ...(worn.has(slot.item)?{equipped:true}:{}),
      iconUrl: icons.url(slot.item),
      name: items.name(slot.item),
      count: slot.count,
    };
  });
  const selectedSlot = inventory.slots[selected] ?? null;
  const item = selectedSlot === null ? undefined : items.get(selectedSlot.item);
  const detail: DetailView = selectedSlot === null || item === undefined
    ? {
      name: chinese?'空位':'no item selected',
      text: chinese?pressHint('hotbar')+'更换快捷栏选中位置':'9-slot hotbar + overflow bag (overflow kinds are still craftable)',
      count: 0,
      iconUrl: null,
    }
    : {
      name: items.name(item.id),
      text: !chinese || item.equipment ? itemDescription(item)
        : MEALS.has(item.id)?'饱食度 +'+MEALS.get(item.id)![0]/100+'%'+(MEALS.get(item.id)![1]?'　生命 +'+MEALS.get(item.id)![1]:'')+
          (MEALS.get(item.id)![2]?(MEALS.get(item.id)![2]<103?'　暂时提升攻击力':'　暂时提升防御力'):'')
        : item.id===32?('面向水面抛竿。听到咬钩声后'+pressHint('interact')+'收竿')
        : item.id===31?('走近水边，面向水面'+pressHint('interact')+'取水')
        : [1,2,13].includes(item.id)?(pressHint('place')+'使用')
        : item.block ? ('对准可放置的位置，'+pressHint('place')+'放置方块')
        : item.bgPart ? ('对准可放置的位置，'+pressHint('place')+'放置物品')
        : (pressHint('equip')+'管理装备，'+pressHint('journey')+'查看旅行与行囊'),
      count: selectedSlot.count,
      iconUrl: icons.url(item.id),
    };
  if (inventory.overflow.length > 0) {
    detail.text += chinese ? '　另有 '+inventory.overflow.length+' 种物品在行囊中' : ` · overflow: ${inventory.overflow.length} kind(s)`;
  }
  return {
    slots,
    detail,
    selected,
    overflow: inventory.overflow.length,
    actions: inventoryActionsFor(item, context),
  };
}

/** `HH:MM` from a day fraction in [0, 1); minutes are floored like the clock. */
export function clockTimeLabel(dayFraction: number): string {
  const fraction = Number.isFinite(dayFraction) ? Math.min(1, Math.max(0, dayFraction)) : 0;
  const totalMinutes = Math.floor(fraction * 24 * 60);
  const hh = Math.floor(totalMinutes / 60);
  const mm = totalMinutes % 60;
  return `${hh < 10 ? '0' : ''}${hh}:${mm < 10 ? '0' : ''}${mm}`;
}

/**
 * Map/time screen data: day (1-based, like the clock's `format()`), wall-clock
 * style time, the chapter label as the region and the chapter's quest rows.
 */
export function mapTimeScreenData(
  clock: { day: number; dayFraction: number },
  regionName: string | null,
  quests: readonly { id: number; name: string }[],
): MapTimeView {
  const day = Number.isFinite(clock.day) ? Math.max(0, Math.floor(clock.day)) : 0;
  return {
    day: day + 1,
    time: clockTimeLabel(clock.dayFraction),
    regionName: regionName !== null && regionName.length > 0 ? regionName : null,
    quests: quests.map((quest) => ({ id: quest.id, name: quest.name })),
  };
}

function clampSelected(index: number, length: number): number {
  if (length === 0) return 0;
  if (!Number.isInteger(index) || index < 0) return 0;
  return Math.min(index, length - 1);
}
