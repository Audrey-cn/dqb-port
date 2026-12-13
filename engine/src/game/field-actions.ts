import {AREAS,CHEST_MARKER,FISH,FISHING,MEALS,MEAL_EFFECTS,SURVIVAL as S} from './field-rules';
import type {Inventory} from './inventory';

// RakeEffect.OnExecute 0x67FC50, RuntimeHelpers.InitializeArray at
// 0x67FE84. SHA256 of 7 bytes in global-metadata.dat is
// 94B88167949B108CFB1178F2422CA4E3352627252EDFF54DDDB9BED7F15AD8C3.
const tillable=new Set([2,3,4,6,7,81,82]);
export const canTill=(id:number,town:boolean)=>town&&tillable.has(id);
export const chestMarker=(source:string)=>CHEST_MARKER.get(source.slice(0,source.lastIndexOf('/')+1));
export function fishingRule(chapter:number,area:number,water:1|2){
  const id=AREAS.get(area)?.[chapter];
  return id && FISHING.get(id*10+water) || undefined;
}
export function chooseCatch(pool:number,roll:number):number{
  let value=Math.floor(roll*10000);
  for(const [item,weight] of FISH.get(pool)??[]){
    if(value<weight)return item;
    value-=weight;
  }
  return 0;
}
export function moveStack(from:Inventory,to:Inventory,item:number,count:number){
  if(!Number.isSafeInteger(count)||count<1||!from.remove(item,count))return false;
  to.add(item,count);
  return true;
}

type Stat='attack'|'defence';
export interface SurvivalData {fullness:number;elapsed?:number;empty?:number;effects?:[number,number][]}
export function readSurvival(raw:unknown):SurvivalData|undefined{
  if(!raw||typeof raw!=='object')return;
  const {fullness,elapsed,empty,effects}=raw as SurvivalData;
  if(!Number.isInteger(fullness)||fullness<0||fullness>S[19])return;
  const valid=(n:unknown,limit:number)=>typeof n==='number'&&n>=0&&n<limit?n:0;
  return {fullness,elapsed:valid(elapsed,S[20]),empty:valid(empty,S[24]),
    effects:Array.isArray(effects)?effects.filter(e=>Array.isArray(e)&&e.length===2&&MEAL_EFFECTS.has(e[0])&&
      valid(e[1],MEAL_EFFECTS.get(e[0])![1]+1)>0).slice(0,2):[]};
}

export class Survival {
  fullness:number;
  private elapsed:number;
  private empty:number;
  private effects:Map<number,number>;
  constructor(data?:SurvivalData){
    this.fullness=data?.fullness??S[19];
    this.elapsed=data?.elapsed??0;
    this.empty=data?.empty??0;
    this.effects=new Map(data?.effects);
  }
  snapshot():SurvivalData{return {fullness:this.fullness,elapsed:this.elapsed,empty:this.empty,effects:[...this.effects]};}
  private stat(id:number):Stat{return id<103?'attack':'defence';}
  bonus(stat:Stat,base:number){
    for(const id of this.effects.keys())if(this.stat(id)===stat)return Math.floor(base*MEAL_EFFECTS.get(id)![0]/100);
    return 0;
  }
  consume(item:number){
    const food=MEALS.get(item);
    if(!food)return 0;
    this.fullness=Math.min(S[19],this.fullness+food[0]);this.empty=0;
    const effect=MEAL_EFFECTS.get(food[2]);
    if(effect){
      for(const id of this.effects.keys())if(this.stat(id)===this.stat(food[2]))this.effects.delete(id);
      this.effects.set(food[2],effect[1]);
    }
    return food[1];
  }
  /** Only advance while playing. Return damage so the host owns HP and HUD. */
  tick(dt:number,maxHp:number,moving=true){
    for(const [id,left] of this.effects){
      if(left<=dt+1e-8)this.effects.delete(id);
      else this.effects.set(id,left-dt);
    }
    if(!moving)return 0;
    const untilEmpty=Math.max(0,Math.ceil(this.fullness/S[21])*S[20]-this.elapsed);
    this.elapsed+=dt;
    const n=Math.floor((this.elapsed+1e-8)/S[20]);
    this.elapsed=Math.max(0,this.elapsed-n*S[20]);
    this.fullness=Math.max(0,this.fullness-n*S[21]);
    if(this.fullness)return 0;
    this.empty+=Math.max(0,dt-untilEmpty);
    const hits=Math.floor((this.empty+1e-8)/S[24]);
    this.empty=Math.max(0,this.empty-hits*S[24]);
    return hits*(S[23]+Math.floor(maxHp*S[22]/1000));
  }
}
