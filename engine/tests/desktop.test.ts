import {expect,it} from 'vitest';
import {adventures} from '../src/game/adventures';
import {ACTIONS,gait,heroPose} from '../src/player/gait';
import {movementRate,Player} from '../src/player/player';
import {ChunkStore} from '../src/world/chunk-store';
import {parseConfig} from '../src/core/config';
import {parseBlockTable} from '../src/world/blocks';
import {readFileSync} from 'node:fs';
const table = (name:string) => JSON.parse(readFileSync('public/assets/real/tables/'+name+'.json','utf8'));

it('keeps new adventure, old saves and QA separate, including last-area and tutorial',()=>{
  const map = new Map<string,string>();
  const db = {getItem:(key:string)=>map.get(key)??null,setItem:(k:string,v:string)=>map.set(k,v),removeItem:(k:string)=>map.delete(k)};
  const root = adventures(db,new URLSearchParams());
  const world='real:stage01_01_tutorial01';
  const original=root.store.save(world,{
    chapter:1,inventory:{slots:[null],overflow:[],selected:0},tutorial:14072,
    player:{x:3,y:1,z:4,yaw:1,pitch:0,mode:'walk'},
  })!;
  root.store.rememberArea(original);
  const id = root.create();
  const current=adventures(db,new URLSearchParams());
  expect(current.active).toBe(id);
  expect(current.store.lastArea(1)).toBeNull();
  expect(current.store.load(world)).toBeNull();
  const two = current.store.save(world,{...original,tutorial:0})!;
  current.store.rememberArea(two);
  const qa = adventures(db,new URLSearchParams('qa=1'));
  expect(qa.store.lastArea(1)).toBeNull();
  qa.store.clear(world);
  expect(current.store.lastArea(1)?.tutorial).toBe(0);
  expect(adventures(db,new URLSearchParams('slot=base')).store.lastArea(1)?.tutorial).toBe(14072);
});

it('ignores flight requests in normal play, including after a stale mode restore',()=>{
  const config=parseConfig(table('config'));
  const blocks=parseBlockTable(table('blocks'));
  const store=new ChunkStore(16);
  const input={consumeModeToggle:()=>true,consumeJump:()=>false,moveX:0,moveY:0,vertical:1,sprint:false} as Parameters<Player['update']>[0];
  const player = new Player(config,store,blocks);
  player.mode='fly';
  player.update(input,1/60);
  expect(player.mode).toBe('walk');
  player.update(input,1/60);
  expect(player.mode).toBe('walk');
  const inspector = new Player(config,store,blocks,true);
  inspector.update(input,1/60);
  expect(inspector.mode).toBe('fly');
});

it('resolves walking, actual sprint speed, airborne and interaction clips in both local player GLBs',()=>{
  const cfg = parseConfig(table('config'));
  const speed = cfg.playerSpeed * movementRate(.5, cfg.moveInput);
  const sprint = cfg.playerSpeed * cfg.sprintMultiplier;
  expect(heroPose(true,0,cfg.playerSpeed)).toBe('cbbm_run');
  const poses = [heroPose(true,0,0),heroPose(true,0,speed),heroPose(true,0,sprint),heroPose(false,6,sprint),heroPose(false,-1,0)];
  expect(poses).toEqual(['cbbm_id0','cbbm_walk','cbbm_run','cbbm_jump_1','cbbm_jump_2']);
  expect(gait(sprint).step).toBeGreaterThan(gait(speed).step);
  for(const body of ['c001','c002']) {
    const file=readFileSync('public/assets/real/characters/human_'+body+'_e001_e001.glb');
    const doc=JSON.parse(file.toString('utf8',20,20+file.readUInt32LE(12)));
    const names = doc.animations.map((clip:{name:string})=>clip.name);
    for(const name of [...poses,'cbbm_jump_a_3',...Object.values(ACTIONS).map(a=>a.clip)]) expect(names).toContain(name);
  }
});
