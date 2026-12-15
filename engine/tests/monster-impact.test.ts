import { existsSync, readFileSync } from 'node:fs';
import { gunzipSync } from 'node:zlib';
import { describe, expect, it, vi } from 'vitest';
import { AnimationClip, Group, Mesh, MeshBasicMaterial, Scene, Sprite } from 'three/webgpu';
import { AssetRegistry } from '../src/assets/registry';
import { ActorTable } from '../src/game/actors';
import { Cast, NpcAnimation } from '../src/game/cast';
import { MONSTER_IFRAMES } from '../src/game/combat';
import { actionFor, attackVolume } from '../src/game/melee';
import { MonsterTable, type MonsterDefinition } from '../src/game/monsters';
import { BOSS_ROWS, DAMAGE, ZOMBIE } from '../src/game/battle-data';
import { MonsterImpacts, contactPoint, hitReaction, popupDamage, POPUP_RANGE } from '../src/render/monster-impact';
import { deathPlan } from '../src/render/monster-death';
import { knockbackSpeed, monsterLift, monsterStagger } from '../src/game/monster-knockback';
import { ChunkStore } from '../src/world/chunk-store';
import { realBlockTable } from './gameplay-helpers';

const marker = { kind:'monster' as const, id:1, x:2, y:1, z:3, dir:0 };
const clip = AnimationClip as unknown as { new (name:string, duration:number, tracks:unknown[]): AnimationClip };
const clips = [new clip('cbbm_id0',2,[]),new clip('cbbm_run',.4,[]),new clip('cbbm_atk0',1,[]),
  new clip('cbbm_dmg',2/3,[]),new clip('cbbm_ded',2,[])];
async function setup(id=1, event=false) {
  const store = new ChunkStore(8);
  store.ensureChunk(0,0,0).blocks.fill(2,0,64);
  const blocks = realBlockTable([{ id:2, name:{ja:'土'}, hp:6 }]);
  const monster:MonsterDefinition = {
    id, hp:100, attack:10, defence:2, radius:.25, height:.5, walkSpeed:1, runSpeed:3,
    senseRange:10, linkRange:3, cooldown:2, isDaytimeOnly:false, isNightOnly:false,
    name:{ja:null,en:null}, glb:null, drops:[],
    clips:{ idle:'cbbm_id0', walk:null, run:'cbbm_run', attack:'cbbm_atk0', damage:'cbbm_dmg', death:'cbbm_ded' },
  };
  const monsters = new MonsterTable([monster],[{
    id:1,quest:36,chapter:1,phase:0,bgm:0,rewardItem:0,rewardCount:0,diorama:0,
    cutscene:0,startDirection:0,endDirection:0,levelUp:0,
    phases:[{id:10,type:1,condition:1,args:[1,0],limitTime:0,popPosition:1,minDistance:4,maxDistance:5,
      monsters:[{id,count:1,group:0}]}],
  }]);
  const scene = new Scene();
  const cast = new Cast({store,blocks,scene,monsters,registry:new AssetRegistry(),actors:new ActorTable([])});
  if (event) await cast.spawnEvent({...marker,id},true);
  else await cast.spawnRegion([{...marker,id}]);
  const m = cast.monsters[0];
  const animation = new NpcAnimation(m.scene,clips);
  m.animation = animation;
  m.mixer = animation.mixer;
  const hit = vi.fn();
  const tick = (dt:number,x=3.3) => cast.update(dt,{x,y:1,z:3.5},'day',hit);
  return {cast,m,scene,animation,tick,hit,store};
}

describe('monster hit reaction', () => {
  it('restarts one-shots, clamps the final pose and can restore even the same clip as a loop', () => {
    const anim = new NpcAnimation(new Group(),clips);
    expect(anim.once('unavailable')).toBe(0);
    expect(anim.activeClip).toBe('cbbm_id0');
    expect(anim.once('cbbm_dmg')).toBeCloseTo(2/3);
    const action = anim.mixer!.clipAction(clips[3]);
    anim.mixer!.update(.18);
    expect(action.time).toBeCloseTo(.18);
    anim.once('cbbm_dmg');
    expect(action.time).toBeCloseTo(0);
    anim.mixer!.update(2);
    expect(action.paused).toBe(true);
    expect(action.time).toBeCloseTo(2/3);
    anim.play('idle','cbbm_dmg');
    anim.mixer!.update(1);
    expect(action.paused).toBe(false);
    expect(action.time).toBeCloseTo(1/3);
  });

  it('interrupts the attack and holds locomotion for the actual stun, separate from iframes',async()=>{
    const {cast,m,tick,animation,hit} = await setup();
    m.swinging=.2;
    const start=m.x;
    cast.damageMonster(m,12,43);
    expect(m.swinging).toBe(0);
    expect(m.hitRecovery).toBe(0);
    expect(m.stagger).toBe(.35);
    tick(.15,6);
    expect(m.x).toBe(start);
    tick(.1);
    expect(hit).not.toHaveBeenCalled();
    expect(animation.activeClip).toBe('cbbm_dmg');
    cast.damageMonster(m,9,44);
    expect(m.hitRecovery).toBe(MONSTER_IFRAMES);
    expect(m.hp).toBe(79);
    expect(m.barFill.scale.x).toBeCloseTo(.9*.79);
    tick(.34);
    expect(hit).not.toHaveBeenCalled();
    tick(.015);
    expect(hit).toHaveBeenCalledTimes(1);
    expect(animation.activeClip).toBe('cbbm_atk0');
    cast.dispose();
  });

  it('keeps the second charged Falcon strike eligible; a blocked hit never subtracts HP',async()=>{
    const {cast,m,tick,animation,hit} = await setup();
    cast.damageMonster(m,3,45);
    expect(m.hitRecovery).toBe(0);
    cast.damageMonster(m,4,46);
    expect(m.hitRecovery).toBe(MONSTER_IFRAMES);
    tick(.4,6);
    cast.blockedMonster(m,1);
    expect(m.hp).toBe(93);
    expect(m.hitRecovery).toBe(0);
    expect(animation.activeClip).toBe('cbbm_dmg');
    tick(.25);
    expect(hit).not.toHaveBeenCalled();
    cast.dispose();
  });

  it('does not cancel a permanent super armor attack or loop the damage pose for iframes',async()=>{
    const {cast,m,tick,animation,hit} = await setup(4);
    cast.damageMonster(m,12,3);
    expect(m.stagger).toBe(0);
    expect(m.hitRecovery).toBe(MONSTER_IFRAMES);
    tick(.03);
    expect(hit).toHaveBeenCalledTimes(1);
    expect(animation.activeClip).toBe('cbbm_atk0');
    cast.blockedMonster(m,2);
    expect(animation.activeClip).toBe('cbbm_atk0');
    cast.dispose();
  });

  it('commits a field death exactly once and excludes a visible body from targeting',async()=>{
    const {cast,m,scene,tick,animation,hit} = await setup();
    tick(0,6);
    expect(cast.damageMonster(m,100,4)).toBe(true);
    expect(m.alive).toBe(false);
    expect(cast.damageMonster(m,100,4)).toBe(false);
    expect(m.barFill.visible || m.barBackground.visible).toBe(false);
    expect(cast.deadMonsterKeys()).toEqual([m.key]);
    const position={x:3.2,y:1,z:3.5};
    const volume=attackVolume(actionFor(301,'normal')!.effects[0],position,{x:-1,z:0},0);
    expect(cast.meleeTargets(position,volume,1.5)).toEqual([]);
    expect(cast.assist(position,volume.face)).toBeUndefined();
    tick(.3);
    expect(hit).not.toHaveBeenCalled();
    expect(animation.activeClip).toBe('cbbm_ded');
    expect(m.scene.visible).toBe(true);
    expect(m.mixer!.clipAction(clips[4]).time).toBeCloseTo(.3);
    cast.updateAnimations(1.72);
    expect(m.scene.visible).toBe(false);
    cast.unloadRegion([marker]);
    expect(m.scene.parent).toBeNull();
    expect(scene.getObjectByName('monster-bar-fill')).toBeUndefined();
    cast.dispose();
  });

  it('detaches defeated wave members immediately, then honors the authored hide frames before GLB end', async()=>{
    const {cast,m,scene,animation} = await setup(1,true);
    const body=m.scene as Mesh;
    const original=body.material;
    expect(cast.damageMonster(m,101,1,true)).toBe(true);
    cast.dismissEvent(m);
    cast.dismissEvent(m);
    expect(cast.deadMonsterKeys()).toEqual([]);
    expect(cast.monsters).toHaveLength(0);
    expect(m.scene.parent).toBe(scene);
    const disposal=vi.spyOn(m.barFill.material,'dispose');
    cast.updateAnimations(39/30);
    expect(m.scene.visible).toBe(true);
    expect(animation.activeClip).toBe('cbbm_ded');
    expect(body.material).toBe(original);
    cast.updateAnimations(3/30);
    expect(body.material).not.toBe(original);
    expect(body.material).toMatchObject({alphaHash:true,opacity:.5});
    cast.updateAnimations(2/30);
    expect(body.material).toBe(original);
    expect(m.scene.parent).toBeNull();
    expect(m.barBackground.parent).toBeNull();
    cast.dispose();
    expect(disposal).toHaveBeenCalledTimes(1);
  });

  it('joins distinct death timelines with their dither and effect frames',()=>{
    const slime=deathPlan(1,2);
    expect([slime.from,slime.end]).toEqual([40,44]);
    expect(slime.effects).toEqual([[40,500,0,0,0,80,80]]);
    const golem=deathPlan(80,6);
    expect([golem.from,golem.end]).toEqual([168,178]);
    expect(golem.effects.map(e=>e.slice(0,2))).toEqual([[50,664],[145,663]]);
    const dragon=deathPlan(120,6);
    expect([dragon.from,dragon.end]).toEqual([260,280]);
    expect(deathPlan(-1,1.2).end).toBe(36);
  });

  it('cleans a pending death on scene disposal, and a live cancellation has no death pose', async()=>{
    for (const killed of [true,false]) {
      const {cast,m,scene} = await setup(1,true);
      if (killed) cast.damageMonster(m,150);
      cast.dismissEvent(m);
      expect(m.scene.parent).toBe(killed?scene:null);
      cast.dispose();
      expect(m.scene.parent).toBeNull();
      expect(m.barFill.parent).toBeNull();
      expect(m.barBackground.parent).toBeNull();
      expect(cast.damageMonster(m,1)).toBe(false);
    }
  });
});

describe('monster impulse and scale',()=>{
  it('applies GOP scaling and lift once to the root and overhead health bar',async()=>{
    const {m,cast,tick}=await setup(7);
    expect(m.scene.scale.x).toBeCloseTo(1.2);
    expect(m.scene.position.y).toBeCloseTo(m.y+.72);
    expect(monsterLift(90)).toBeCloseTo(.25);
    expect(monsterLift(90,true)).toBe(2);
    tick(0,1);
    cast.damageMonster(m,2,43);
    tick(.04,1);
    expect(m.scene.position.y).toBeCloseTo(m.y+.72);
    expect(m.barBackground.position.y).toBeCloseTo(m.scene.position.y+m.barHeight);
    expect(m.barHeight).toBeGreaterThan(m.definition.height*1.2);
    cast.dispose();
  });

  it('uses post-deceleration speed, stops at rest and resumes pursuit',async()=>{
    const {m,cast,tick}=await setup();
    tick(0,5);
    const start=m.x;
    cast.damageMonster(m,5,1);
    tick(1/60,5);
    expect(m.x).toBeCloseTo(start-(4.5-20/60)/60,6);
    for(let i=1;i<20;i++)tick(1/60,5);
    expect(m.x).toBeCloseTo(start-.46944444,6);
    const after=m.x;
    for(let i=0;i<4;i++)tick(1/60,5);
    expect(m.x).toBeGreaterThan(after);
    cast.dispose();
  });

  it('repels away from the projectile contact even with its caster on the opposite side',async()=>{
    const {m,cast,tick}=await setup();
    tick(0,5);
    const start=m.x;
    cast.damageMonster(m,12,373,false,{x:2,y:1.75,z:m.z});
    tick(1/60,5);
    expect(m.x).toBeCloseTo(start+(7-20/60)/60,6);
    cast.dispose();
  });

  it('keeps knockback off the first Falcon hit, guarded bodies and super armor',async()=>{
    for(const [id,action,blocked] of [[1,43,false],[1,45,false],[1,1,true],[4,1,false]] as const) {
      const {m,cast,tick}=await setup(id);
      tick(0,3.6);
      const start=m.x;
      if(blocked)cast.blockedMonster(m,action);
      else cast.damageMonster(m,4,action);
      for(let i=0;i<8;i++)tick(1/60,3.6);
      expect(m.x).toBe(start);
      cast.dispose();
    }
    expect(knockbackSpeed(452,1)).toBe(0);
    expect(knockbackSpeed(452,14)).toBe(2);
    expect(knockbackSpeed(494,14)).toBe(0);
  });

  it('follows a stair but will not jump a full block, walk off a ledge, or enter an unloaded chunk',async()=>{
    for(const kind of ['slope','wall','void','unloaded']) {
      const {m,cast,tick,store}=await setup();
      if(kind==='slope') {
        store.setBlock(3,1,3,255);
        store.parts.register(61,3,1,3,3);
      } else if(kind==='wall') store.setBlock(3,1,3,2);
      else if(kind==='void') store.setBlock(3,0,3,0);
      else m.x=7.4;
      tick(0,1);
      cast.damageMonster(m,3,14);
      for(let i=0;i<20;i++)tick(1/60,1);
      expect(m.scene.position.x).toBe(m.x);
      if(kind==='slope') {
        expect(m.x).toBeGreaterThan(3.4);
        expect(m.y).toBeGreaterThan(1.4);
      } else {
        expect(m.y).toBe(1);
        if(kind==='wall') expect(m.x).toBeLessThanOrEqual(2.7);
        else if(kind==='void') expect(m.x).toBeLessThan(3);
        else expect(m.x).toBeLessThanOrEqual(7.7);
      }
      cast.dispose();
    }
  });

  it('sweeps high-speed impacts and advances a detached death pose without rearming its AI',async()=>{
    const {m,cast,tick,hit,store}=await setup(1,true);
    store.setBlock(4,1,3,2);
    tick(0,.5);
    const start=m.x;
    cast.damageMonster(m,150,47);
    cast.dismissEvent(m);
    tick(.1,.5);
    expect(m.alive).toBe(false);
    expect(m.x).toBeGreaterThan(start);
    expect(m.x).toBeLessThanOrEqual(3.7);
    expect(m.scene.position.x).toBe(m.x);
    expect(hit).not.toHaveBeenCalled();
    expect(cast.monsters).toHaveLength(0);
    cast.dispose();
  });
});

describe('impact visuals',()=>{
  it('keeps shared geometry and original material slots unchanged; restores on timeout and early unload',()=>{
    const scene = new Scene(), effects = new MonsterImpacts(scene);
    const shared = new MeshBasicMaterial({color:0x1986e2});
    const slots = [shared,shared];
    const body = new Mesh(undefined,slots), untouched = new Mesh(body.geometry,shared);
    const target = {scene:body,definition:{height:1,radius:.25},barHeight:1.3};
    const dispose = vi.spyOn(shared,'dispose');
    const red = shared.color.r;
    effects.play(target,2,15);
    const [tinted,second] = body.material as MeshBasicMaterial[];
    const release = vi.spyOn(tinted,'dispose');
    expect(tinted).not.toBe(shared);
    expect(tinted).toBe(second);
    expect(untouched.material).toBe(shared);
    expect(shared.color.r).toBe(red);
    effects.update(.05);
    effects.play(target,2,10);
    effects.update(.06);
    expect(body.material).not.toBe(slots);
    effects.update(.05);
    expect(body.material).toBe(slots);
    expect(release).toHaveBeenCalledTimes(1);
    effects.play(target,1,5);
    effects.remove(body);
    expect(body.material).toBe(slots);
    expect(dispose).not.toHaveBeenCalled();
    effects.dispose();
  });

  it('places the burst at the near side of a body and bounds damage digits independently of HP',()=>{
    const body = new Group();
    body.position.set(3,2,4);
    const target = {scene:body,definition:{radius:.5,height:1.2},barHeight:1.55};
    expect(contactPoint(target,{x:0,y:0,z:0})).toEqual({x:2.7,y:2.6,z:3.6});
    target.definition.height=3;
    expect(contactPoint(target,{x:3,y:1,z:4})).toEqual({x:3,y:1.75,z:4});
    expect([-1,0,13,599,1000].map(popupDamage)).toEqual([0,0,13,599,999]);
    expect(POPUP_RANGE).toBe(25);
  });

  it('keeps digits readable on a second hit; disposes per-hit maps and reuses only the burst texture',()=>{
    // Simulate the canvas paint API only. Sprite, material and texture lifetimes
    // are the actual Three implementations used by both renderers.
    const noop=()=>{};
    const ctx={translate:noop,rotate:noop,createRadialGradient:()=>({addColorStop:noop}),fillRect:noop,
      beginPath:noop,arc:noop,stroke:noop,moveTo:noop,lineTo:noop,fill:noop,strokeText:noop,fillText:noop};
    vi.stubGlobal('document',{createElement:()=>({getContext:()=>ctx})});
    const scene = new Scene(), effects = new MonsterImpacts(scene);
    const target = {scene:new Group(),definition:{height:.5,radius:.25},barHeight:.8};
    try {
      effects.play(target,43,5);
      effects.play(target,44,7);
      const find=(name:string)=>scene.getObjectByName('monster-'+name) as Sprite;
      const first=find('damage-5'),second=find('damage-7');
      expect(second.position.y - first.position.y).toBeCloseTo(.5);
      expect(first.material.depthWrite).toBe(false);
      const digits=vi.spyOn(first.material.map!,'dispose');
      const burst=vi.spyOn(find('hit-2').material.map!,'dispose');
      effects.update(.24);
      expect(find('hit-2')).toBeUndefined();
      expect(first.parent).toBe(scene);
      effects.update(.43);
      expect(first.parent).toBeNull();
      expect(digits).toHaveBeenCalledTimes(1);
      expect(burst).not.toHaveBeenCalled();
      effects.play(target,1,0);
      expect(find('hit-305')).toBeInstanceOf(Sprite);
      effects.remove(target.scene);
      expect(find('damage-0')).toBeUndefined();
      const plan=deathPlan(1,2);
      effects.advanceDeath(target,plan,38/30);
      expect(find('lost-500')).toBeUndefined();
      effects.advanceDeath(target,plan,4/30);
      expect(find('lost-500')).toBeInstanceOf(Sprite);
      expect(plan.next).toBe(1);
      effects.advanceDeath(target,plan,3/30);
      effects.remove(target.scene,true);
      expect(find('lost-500')).toBeInstanceOf(Sprite);
      effects.update(.5);
      expect(find('lost-500')).toBeUndefined();
      effects.player={x:30,y:0,z:0};
      effects.play(target,1,3);
      expect(find('damage-3')).toBeUndefined();
      effects.dispose();
      expect(burst).toHaveBeenCalledTimes(1);
    } finally {
      effects.dispose();
      vi.unstubAllGlobals();
    }
  });
});

const gop='../pipeline/out/data/gop/';
const json=(file:string)=>JSON.parse(readFileSync(file,'utf8'));
it.skipIf(!existsSync(gop+'MonsterAsset.json'))('agrees with every permanent armor bit and the action-specific raw GOP joins',()=>{
  const rows=(name:string)=>json(gop+name+'Asset.json').assetList as Record<string,number>[];
  const value=(id:number)=>rows('GameConfig').find(r=>r._key===id)!._Value/100;
  expect(value(86)).toBe(monsterStagger(1));
  expect(value(87)).toBe(MONSTER_IFRAMES);
  expect(value(140)).toBe(POPUP_RANGE);
  const stagger=monsterStagger(1);
  for (const m of rows('Monster')) {
    expect(monsterStagger(m._key),String(m._key)).toBe(m._IsSuperArmor?0:stagger);
    expect(monsterLift(m._key),String(m._key)).toBeCloseTo(m._FloatHeight*m._ModelScale,4);
    for (const action of [1,14,47] as const) {
      const expected=m._IsSuperArmor?0:Math.max(0,DAMAGE[action][2]-m._RegisterKnockback)/10;
      expect(knockbackSpeed(m._key,action),String(m._key)).toBe(expected);
    }
  }
  const hits=rows('HitReaction');
  const damage=rows('Damage');
  for (const action of Object.keys(DAMAGE).map(Number)) {
    const d=damage.find(d=>d._key===action)!;
    for (const critical of [true,false]) {
      const id=critical && d._CriticalHitReaction || d._HitReaction;
      const h=hits.find(r=>r._key===id)!;
      expect(hitReaction(action,false,critical)).toEqual({id,vfx:h._Vfx,se:h._SE});
    }
    expect(d._Priority===128).toBe(action===43 || action===45);
    expect(hitReaction(action,true,true)).toEqual({id:41,vfx:305,se:41});
  }
});

const root='public/assets/real/';
it.skipIf(!existsSync(root+'manifest.json'))('resolves damage and death to nonempty shipped GLB tracks, including wave and boss variants',()=>{
  const entries=json(root+'manifest.json') as {id:string;path:string}[];
  const byModel = new Map<string, Map<string,number>>();
  const monsters = json(root+'tables/monsters.json').monsters as MonsterDefinition[];
  for (const m of [...monsters,...BOSS_ROWS,ZOMBIE]) {
    const model = m.glb!;
    if (!byModel.has(model)) {
      const b = readFileSync('public/assets/'+entries.find(e=>e.id===model)!.path);
      const glb=b[0]===31 ? gunzipSync(b) : b;
      const doc = JSON.parse(glb.subarray(20,20+glb.readUInt32LE(12)).toString());
      const times = new Map<string,number>();
      for (const a of doc.animations) {
        const duration = Math.max(...a.samplers.map((s:{input:number})=>doc.accessors[s.input].max[0]));
        if (a.channels.length) times.set(a.name,duration);
      }
      byModel.set(model,times);
    }
    const times=byModel.get(model)!;
    expect(times.get(m.clips.death!),String(m.id)).toBeGreaterThan(0);
    if (m.clips.damage) expect(times.get(m.clips.damage),String(m.id)).toBeGreaterThan(0);
    else expect(monsterStagger(m.id)).toBe(0);
    if (m.id===1) {
      expect(times.get('cbbm_dmg')).toBeCloseTo(2/3);
      expect(times.get('cbbm_ded')).toBeCloseTo(2);
    }
  }
});
