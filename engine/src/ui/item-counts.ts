import type { CraftCheck } from '../game/recipes';
import type { CraftEntry, CraftMaterialView } from './hud';

/** Keep quantities in their own units. The held stock may include one
 * protected quest item, which is excluded from the spendable batch count. */
export function craftStatus(check: CraftCheck, name: (id:number) => string): string {
  if (check.status === 'ok') return '可制作 ' + check.batches + ' 次';
  if (check.status === 'missing-station') return '需要工作台';
  if (check.status !== 'missing-materials') return check.reason;
  const blocked = check.quantities.find(q => q.reservedFor && q.shortage && q.have >= q.need);
  if (blocked) return '请先交付委托 #' + blocked.reservedFor;
  return '还缺 ' + check.missingMaterials.map(m => name(m.item) + ' ×' + m.count).join('、');
}

export function materialText(m: CraftMaterialView): string {
  return m.name + '　持有 ' + m.have + ' / 需 ' + m.need +
    (m.reservedFor ? '（委托 #' + m.reservedFor + ' 保留 1）' : '');
}

/** Shared by both HUD skins. Keep the product title an exact per-batch
 * name × yield and put current stock and production capacity on other lines. */
export function craftSummary(entry: CraftEntry): HTMLElement {
  const details = document.createElement('div');
  details.className = 'craft-stock';
  details.textContent = '成品持有 ' + entry.productStock + '　' + entry.statusText;
  return details;
}

export function targetStock(
  label:string, drops:readonly {item:number; count:number}[], name:(id:number)=>string,
  held:(id:number)=>number, damage:number, hp:number|null, empty:string,
  requirement?:(id:number)=>number|undefined,
): string {
  const wear = hp !== null && damage > 0 ? '　耐久 ' + (hp - damage) + '/' + hp : '';
  if (!drops.length) return label + wear + '\n' + empty;
  const lines = drops.map(d => {
    const item = name(d.item);
    const what = item === label && drops.length === 1 ? '' : item;
    const need = requirement?.(d.item);
    return '可得 ' + what + '×' + d.count + '　持有 ' + held(d.item) + (need ? ' / 需 ' + need : '');
  });
  return [label + wear, ...lines].join('\n');
}
