// Regenerate the subset reachable by equipped items. IDs are foreign keys,
// never row offsets. Keep attack and terrain events independent and ordered.
import {readFileSync,writeFileSync} from 'node:fs';
import assert from 'node:assert/strict';
const data=name=>new Map(JSON.parse(readFileSync(new URL('../../pipeline/out/data/gop/'+name+'Asset.json',import.meta.url),'utf8')).assetList.map(r=>[r._key,r]));
const items=data('Item'),weapons=data('ItemWeapon'),combos=data('PlayerCombo'),actions=data('Action');
const effects=data('ActionEffect'),shapes=data('CollisionShape'),damages=data('Damage');
const f=n=>Number(n.toFixed(6));
const normal={},attack={},fx={},byItem={},bodies={};
for(const m of data('Monster').values()){
  if(m._ModelScale!==1 || m._FloatHeight)bodies[m._key]=[f(m._ModelScale),f(m._FloatHeight)];
}
for(const i of items.values()){
  const w=weapons.get(i._ItemWeapon);
  if(w?._Combo)byItem[i._key]=w._Combo;
}
for(const id of new Set([0,...Object.values(byItem)])){
  const row=combos.get(id),keys=row._Actions.filter(Boolean);
  normal[id]={normal:keys,jump:row._JumpAction,charge:row._SkillAction,repeat:!!row._IsAutoRepeat};
  for(const key of [...keys,row._JumpAction,row._SkillAction].filter(Boolean)){
    if(attack[key])continue;
    const a=actions.get(key),index=keys.indexOf(key);
    const events=[];
    a._Effects.forEach((e,i)=>{
      if(!e)return;
      const effect=effects.get(e);
      if(![12,13].includes(effect._Type))return;
      const target=effect._Type===12?'terrain':'actor';
      const damage=damages.get(effect._Params[0]),shape=shapes.get(effect._CollisionShape);
      const {x,y,z}=effect.Offset;
      assert.equal(x,0);
      assert.equal(effect._BaseScale,1);
      assert([1,2,5].includes(shape._ShapeType));
      assert(target==='terrain'?[6,18].includes(damage._Type):damage._Type===1);
      fx[e]={kind:target,damage:damage._key,priority:damage._Priority,percent:damage._Params[0],up:f(y),forward:f(z),
        shape:({1:'box',2:'sphere',5:'fan'})[shape._ShapeType],size:shape._Params.slice(0,3).map(f),life:effect._CollisionLife/100};
      events.push([f(a._EffectStartTimes[i]),e]);
    });
    events.sort(([a],[b])=>a-b);
    const armor=a._Effects.find(e=>effects.get(e)?._Type===16);
    const object=a._Effects.findIndex(e=>effects.get(e)?._Type===15);
    if(object>=0)assert.equal(effects.get(a._Effects[object])._Params[0],444);
    attack[key]={timeline:a._Timeline,lock:f(a._ActionBlockTime),move:f(a._MoveBlockTime),
      armor:armor?effects.get(armor)._Params[0]/100:0,fire:object<0?-1:f(a._EffectStartTimes[object]),
      buffer:index<0?0:f(row._StartComboReceptionTimes[index]),end:index<0?0:f(row._EndComboReceptionTimes[index]),events};
  }
}
const lines=['// Generated from local GOP by scripts/export-melee.mjs.'];
for(const [name,rows] of Object.entries({ITEM_COMBO:byItem,COMBOS:normal,ACTIONS:attack,EFFECTS:fx})){
  lines.push('export const '+name+' = {',...Object.entries(rows).map(([id,row])=>'  '+id+': '+JSON.stringify(row)+','),'} as const;');
}
lines.push('export const BODIES:Readonly<Record<number,readonly [scale:number,float:number]>> = {',
  ...Object.entries(bodies).map(([id,row])=>'  '+id+': '+JSON.stringify(row)+','),'};');
const objects=data('ActionObject'), orb=objects.get(444),burst=objects.get(445);
const fire={speed:data('ActionObjectStartSpeed').get(orb._StartSpeed)._Args[0]/100,
  radius:data('ActionObjectShape').get(orb._Shape)._Args[0]/100,time:orb._Lifespan/100,
  explosion:data('ActionObjectShape').get(burst._Shape)._Args[0]/100,duration:burst._Lifespan/100};
lines.push('export const FIRE = '+JSON.stringify(fire)+' as const;',
  'export const FIREPROOF = new Set('+JSON.stringify([...data('Monster').values()].filter(m=>!m._FireEfficacy).map(m=>m._key))+');');
const path=new URL('../src/game/melee-data.ts',import.meta.url);
const text=lines.join('\n')+'\n';
if(process.argv.includes('--check'))assert.equal(readFileSync(path,'utf8'),text);
else writeFileSync(path,text);
console.log('melee',Object.keys(byItem).length,'items',Object.keys(normal).length,'combos',Object.keys(attack).length,'actions',Object.keys(fx).length,'effects');
