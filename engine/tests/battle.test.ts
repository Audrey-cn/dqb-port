import { describe, expect, it } from 'vitest';
import { existsSync, readFileSync } from 'node:fs';
import { BossFight, battleStats, bossKit } from '../src/game/boss';
import { BOSS_ROWS, RECOVERY } from '../src/game/battle-data';
import { Defence, battlePoint, defenceLevel } from '../src/game/defence';
import {actionFor} from '../src/game/melee';
import { CHARGE_SECONDS, MONSTER_IFRAMES, PLAYER_IFRAMES, fixedDamage, normalDamage } from '../src/game/combat';
import { parseMonsterTable } from '../src/game/monsters';

const median=()=>.5;
describe('DamageAsset / GameConfig',()=>{
  it('uses a 1.4s shared player recovery, .35s enemy recovery and 1.2s charge',()=>{
    expect([PLAYER_IFRAMES,MONSTER_IFRAMES,CHARGE_SECONDS]).toEqual([1.4,.35,1.2]);
    expect(RECOVERY).toEqual({1:[15,0,0],2:[30,0,0],13:[0,5,0]});
  });
  it('keeps strength, armour quarter-reduction, the weak miss and critical branches separate',()=>{
    expect(normalDamage(0,0,30,median)).toBe(0);
    expect(normalDamage(19,4,30,median)).toBe(8);
    expect(normalDamage(19,36,30,median)).toBe(1);
    expect(normalDamage(19,38,30,()=>.249)).toBe(0);
    expect(normalDamage(19,38,30,()=>.25)).toBe(1);
    expect(normalDamage(20,255,1,()=>0)).toBe(18);
    expect(normalDamage(20,4,14,median)).toBe(27);
    expect(normalDamage(20,4,16,median)).toBe(18);
    expect(normalDamage(55,0,35,median)).toBe(81);
    expect([...[307,0,395].map(i=>(actionFor(i,'charge')??actionFor(i,'normal'))!.effects[0].damage)]).toEqual([35,4,6]);
  });
  it('includes both bounds for the car, ballista and explosion',()=>{
    expect(([47,224,5] as const).map(i=>[fixedDamage(i,()=>0),fixedDamage(i,()=>.9999)]))
      .toEqual([[85,115],[10,15],[100,125]]);
  });
});

describe('original boss forms and transitions',()=>{
  it('requires three stagger hits and one consumable per inversion',()=>{
    const battle=new BossFight(80);
    let hp=battleStats(80)!.hp;
    expect(bossKit(80)).toMatchObject({item:1397,count:3});
    expect(battle.damage(80,hp,5,110)).toBe(0);
    battle.tick(5);
    for (let cycle=0;cycle<3;cycle++) {
      expect(battle.state).toBe('charge');
      battle.tick(4);
      expect(battle.pacified).toBe(false);
      battle.tick(6);
      for(let i=0;i<3;i++){
        expect(battle.state).toBe('dizzy');
        expect(battle.damage(80,hp,1,0)).toBe(0);
      }
      expect(battle.state).toBe('down');
      expect(battle.damage(80,hp,1,9)).toBe(0);
      hp-=battle.damage(80,hp,5,115);
      expect(hp).toBe(600-300*cycle);
      expect(battle.damage(80,hp,5,115)).toBe(0);
      battle.tick(3);
    }
    expect(battle.advance(80,false)).toBe(true);
    expect(battle.complete).toBe(true);
  });
  it('requires 3/5/7 ballista shots as condor HP crosses 70% and 40%',()=>{
    const battle=new BossFight(90);
    let hp=1000;
    for(const hits of [3,5,7]) {
      expect(battle.downPoints).toBe(hits);
      expect(battle.damage(90,hp,1,100)).toBe(0);
      for(let i=0;i<hits;i++){
        expect(battle.state).toBe('flying');
        hp-=battle.damage(90,hp,224,10);
      }
      expect(battle.state).toBe('down');
      expect(battle.time).toBe(20);
      hp-=battle.damage(90,hp,14,hits===7?hp:300-10*hits);
    }
    expect(hp).toBe(0);
  });
  it('keeps the guards independent from the three successive heads',()=>{
    const battle=new BossFight(102);
    for(const [head,...hands] of [[100,103],[101,104],[102,103,105]]){
      expect(battle.group).toEqual([head,...hands]);
      expect(battle.damage(head,400,47,100,true)).toBe(0);
      expect(battle.advance(head,true)).toBe(false);
      for (const hand of hands){
        expect(battle.damage(hand,50,47,85,true)).toBe(85);
        expect(battle.advance(hand,false)).toBe(false);
      }
      expect(battle.damage(head,400,1,100)).toBe(0);
      expect(battle.damage(head,400,47,100)).toBe(500);
      expect(battle.advance(head,false)).toBe(true);
      expect(battle.complete).toBe(head===102);
    }
    expect(battle.advance(102,false)).toBe(false);
  });
  it('uses two dragon forms and a distinct damage window for the king sword',()=>{
    const battle=new BossFight(120);
    expect(battle.bgm).toBe(25);
    expect(battle.advance(120,false)).toBe(false);
    expect(battle.advance(115,false)).toBe(true);
    expect(battle.complete).toBe(false);
    expect(battle.bgm).toBe(13);
    expect(battle.damage(120,1300,35,50)).toBe(50);
    expect(battle.state).toBe('down');
    expect(battle.damage(120,1250,35,50)).toBe(100);
    battle.tick(8);
    expect(battle.state).toBe('fight');
    battle.advance(120,false);
    expect(battle.complete).toBe(true);
  });
});

const raw='../pipeline/out/data/gop/MonsterAsset.json';
const path='public/assets/real/tables/monsters.json';
describe.skipIf(!existsSync(raw)||!existsSync(path))('unscaled battle source parity',()=>{
  it('reads HP, attack, defence, movements, body and cooldown directly from all 113 source rows',()=>{
    const table=JSON.parse(readFileSync(path,'utf8'));
    const source=new Map<number,Record<string,number>>(JSON.parse(readFileSync(raw,'utf8')).assetList
      .map((row:Record<string,number>)=>[row._key,row]));
    const monsters=parseMonsterTable(table);
    const ids=new Set<number>();
    for(const row of table.waves) for(const p of monsters.wave(row.id)!.phases)for(const m of p.monsters)ids.add(m.id);
    const stats=[...BOSS_ROWS,...[...ids].map(id=>monsters.waveStats(id)!)];
    expect(new Set(stats.map(s=>s.id)).size).toBe(113);
    for(const s of stats){
      const row=source.get(s.id)!;
      expect(s,'id '+s.id).toMatchObject({hp:row._HP,attack:row._Attack,defence:row._Defence,
        runSpeed:row._RunSpeed,walkSpeed:row._WalkSpeed,height:row._Height,radius:row._Radius,
        cooldown:row._BattleCooldownTime,senseRange:row._SenseRange,linkRange:row._LinkRange});
    }
  });
  it('retains the 5+10+15 second opening sequence between subphases after an immediate kill',()=>{
    const wave=parseMonsterTable(JSON.parse(readFileSync(path,'utf8'))).wave(4)!;
    const defence=new Defence(wave);
    for(const [id,wait] of [[10,5],[11,10],[12,15]]) {
      expect(defence.tick(wait-.01,false)).toBeNull();
      expect(defence.countdown).toBe(1);
      const group=defence.tick(.02,false)!;
      expect(group.id).toBe(id);
      defence.loading=false;
      for(const m of group.monsters)for(let i=0;i<m.count;i++)defence.defeated(m.id);
    }
    expect(defence.complete).toBe(true);
    expect(new Defence(wave).countdown).toBe(5);
  });
  it('uses the first island for wave 26 before the yellow door can be obtained',()=>{
    const waves=JSON.parse(readFileSync(path,'utf8')).waves;
    const stages=JSON.parse(readFileSync('public/assets/real/tables/stages_all.json','utf8')).stages;
    for(const w of waves){
      expect(defenceLevel(w,'town')).toBe('town');
      expect(defenceLevel(w,'town',stages.find((r:{id:number})=>r.id===w.chapter))).toBe(w.quest===112 ? 'stage04_01_town' : 'town');
    }
  });
  it('starts at the authored radius and contracts only for a short standalone map',()=>{
    expect(battlePoint({x:0,z:0},0,20,40,()=>5,median)).toEqual({x:0,z:30,y:5});
    expect(battlePoint({x:0,z:0},0,20,40,(x,z)=>!x&&z===7?2:undefined,median)).toEqual({x:0,z:7,y:2});
  });
});
