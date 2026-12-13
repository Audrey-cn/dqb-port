import { BOSS_MUSIC, BOSS_ROWS, GOLEM, MAJIN, RULE } from './battle-data.ts';
import type { MonsterDefinition } from './monsters';
import { hint as H } from '../ui/hints';

export function battleStats(monsterId: number): MonsterDefinition | undefined {
  return BOSS_ROWS.find(r=>r.id===monsterId);
}

/** Final forms are the ids used by quest completion. Earlier phases never
 * set that flag. An assembled demon's head and hands are independent HP pools. */
export function bossStages(final:number): readonly (readonly number[])[] {
  switch (final) {
    case 80: return [[80]];
    case 90: return [[90]];
    case 102: return MAJIN.map(m=>[m.head,...m.hands]);
    case 120: return [[115],[120]];
    default: return [];
  }
}

export function bossKit(id:number):{item:number;count:number;help:string} | null {
  switch (id) {
    case 80: return {item:1397,count:3,help:'旋转时避开；摇晃时近身打三次，倒地后'+H('gadget')+'用魔法炸弹。'};
    case 90: return {item:1373,count:1,help:H('gadget')+'用大弓击落，落地后近身攻击。'};
    case 102: return {item:1364,count:1,help:H('gadget')+'用超撞击机，先破双手再撞头部。'};
    default: return null;
  }
}

export type BossState = 'wait'|'charge'|'spin'|'dizzy'|'down'|'break'|'flying'|'fight';
const golemTime = {wait:GOLEM[27],charge:GOLEM[7],spin:GOLEM[8],dizzy:GOLEM[10],
  down:GOLEM[13],break:GOLEM[12]} as const;
const golemNext = {wait:'charge',charge:'spin',spin:'dizzy',dizzy:'charge',down:'charge',break:'charge'} as const;

/** Subset of the original boss actions. Timers run in simulation seconds and
 * stop when a menu is open. Input adapters supply real DamageAsset ids. */
export class BossFight {
  readonly stages:readonly (readonly number[])[];
  index=0;
  state:BossState='fight';
  time=0;
  points=0;
  tier=0;
  readonly final:number;
  constructor(final:number) {
    this.final=final;
    this.stages=bossStages(final);
    if (!this.stages.length) throw new Error('Unknown boss '+final);
    if (final===80) this.golem('wait');
    if (final===90) this.state='flying';
  }
  get group():readonly number[] { return this.stages[this.index] ?? []; }
  get head():number { return this.group[0] ?? 0; }
  get bgm():number { return BOSS_MUSIC[String(this.final===120 ? this.head : this.final) as keyof typeof BOSS_MUSIC]; }
  get complete():boolean { return this.index===this.stages.length; }
  get downPoints():number { return [RULE[464],RULE[465],RULE[466]][this.tier]; }
  get pacified():boolean {
    return this.head===80 ? this.state!=='spin' : this.state==='down';
  }
  private golem(state:keyof typeof golemTime):void {
    this.state=state;
    this.time=golemTime[state]/100;
    this.points=0;
  }
  tick(dt:number):void {
    if (this.time<=0) return;
    this.time=Math.max(0,this.time-dt);
    if (this.time>1e-6) return;
    if (this.head===80) this.golem(golemNext[this.state as keyof typeof golemNext]);
    else { this.state=this.head===90?'flying':'fight'; this.points=0; this.time=0; }
  }
  /** Returns false for a hand, a stale callback or a head with live guards. */
  advance(id:number,handsAlive:boolean):boolean {
    if (this.complete || id!==this.head || handsAlive) return false;
    this.index++;
    this.time=this.points=this.tier=0;
    this.state='fight';
    return true;
  }

  damage(id:number,hp:number,damageId:number,amount:number,handsAlive=false):number {
    if (!this.group.includes(id)) return 0;
    if (id===80) {
      // OnAdjustDamage 0x953810: only explosion #5 while inverted
      // (action 9) damages the boss; action 7 is the stagger opportunity.
      if (this.state==='dizzy') {
        if (damageId===5 || ++this.points>=GOLEM[11]) this.golem('down');
        return 0;
      }
      if (damageId!==5 || this.state!=='down') return 0;
      this.golem('break');
      return GOLEM[28];
    }
    if (id===90) {
      if (this.state==='flying') {
        if (damageId!==224) return 0;
        this.points+=RULE[467];
        if (this.points>=this.downPoints) {
          this.state='down';
          this.time=RULE[463];
          this.points=0;
        }
      }
      const left=(hp-amount)*100/battleStats(id)!.hp;
      const next=left<=RULE[469]?2:left<=RULE[468]?1:0;
      if (next>this.tier) {
        this.tier=next;
        this.state='flying';
        this.time=this.points=0;
      }
    }
    if (this.final===102) {
      // Majin.OnAdjustDamage 0xA3D450 checks for supercar damage #47 and
      // shields the head while either hand is alive.
      if (damageId!==47) return 0;
      if (id===this.head) return handsAlive ? 0 : Math.floor(amount*MAJIN[this.index].rate);
    }
    if (id===120) {
      if (this.state==='down' && (damageId===35 || damageId===47)) {
        amount=Math.trunc(amount*RULE[damageId===35?513:514]/100);
      }
      // Phase HP thresholds and vulnerable time are real. On this compact
      // arena crossing a boundary stands in for the projectile repel event.
      const left=(hp-amount)*100/battleStats(id)!.hp;
      const next=left<=RULE[501]?2:left<=RULE[500]?1:0;
      if (next>this.tier) { this.tier=next; this.state='down'; this.time=RULE[506]/100; }
    }
    return amount;
  }

  get hint():string {
    const time='　'+Math.ceil(this.time)+' 秒';
    switch (this.state) {
      case 'wait': return '准备迎战　躲开旋转攻击'+time;
      case 'charge': return '即将旋转　拉开距离'+time;
      case 'spin': return '旋转攻击　快躲开'+time;
      case 'dizzy': return '摇晃　近身攻击 '+this.points+'/'+GOLEM[11]+time;
      case 'break': return '巨像兵正在重组'+time;
      case 'down': return (this.head===80?'倒地　'+H('gadget')+'使用魔法炸弹':'倒地　近身攻击或按住'+H('gadget')+'蓄力')+time;
      case 'flying': return '飞行　'+H('gadget')+'发射大弓 '+this.points+'/'+this.downPoints;
      default: return this.final===102 ? H('gadget')+'用超撞击机，先破手再撞头' : '近身攻击，或按住'+H('gadget')+'蓄力';
    }
  }
}
