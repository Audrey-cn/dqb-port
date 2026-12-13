// Read-only. Compare exact controller paths, not ambiguous animation names.
import {readFileSync} from 'node:fs';
import assert from 'node:assert/strict';
import {execFileSync} from 'node:child_process';
import {fileURLToPath} from 'node:url';

const read=path=>readFileSync(new URL('../'+path,import.meta.url));
const json=path=>JSON.parse(read(path).toString());
const gop=name=>json('../pipeline/out/data/gop/'+name+'Asset.json').assetList;
const table=name=>new Map(gop(name).map(r=>[r._SelfId,r]));
const root='Assets/Game/Bundles/Chara/gra/';
const prefix='chara/human/c001/a001/';
const kinds=gop('AnimationKind');
const pc=kinds.filter(r=>r._jlabel.startsWith('PC'));
const paths=new Map();
for (const r of pc.filter(r=>r._Path)) {
  assert(r._Path.startsWith(prefix));
  const controller=root+r._Path.replace(/\.dae$/,'')+'.controller';
  if(!paths.has(controller)) paths.set(controller,[]);
  paths.get(controller).push(r._SelfId);
}
const controllers=json('../pipeline/out/art/animators/_controllers.json').controllers;
const originals=new Map(controllers.filter(r=>r.container?.startsWith(root+prefix)).map(r=>[r.container,r]));
const assets='public/assets/';
const manifest=json(assets+'real/manifest.json');
const players=['c001','c002'].map(hero=>{
  const bytes=read(assets+manifest.find(r=>r.id==='character:hero_'+hero).path);
  const animations=JSON.parse(bytes.toString('utf8',20,20+bytes.readUInt32LE(12))).animations;
  return animations.map(a=>a.extras.controller).sort();
});
assert.deepEqual(players[0],players[1]);
const shipped=new Set(players[0]);
assert.equal(players[0].length,shipped.size);
for(const path of shipped) assert(paths.has(path),'Unknown exported controller '+path);
const runtime=['gait','chase-camera'].map(file=>read('src/player/'+file+'.ts').toString()).join('\n');
const groups={}, clips=[];
for(const [path,ids] of paths){
  const origin=originals.get(path);
  assert(origin,'Missing controller '+path);
  const data=json('../pipeline/out/'+origin.path);
  assert.equal(data.clips.length,1,path);
  const clip=data.clips[0].name;
  const [group,file]=path.slice((root+prefix).length).split('/');
  const name=file.replace(/\.controller$/,'');
  groups[group]??={rows:0,unique:0,exported:0,missing:0};
  const g=groups[group];
  g.rows+=ids.length;
  g.unique++;
  g[shipped.has(path)?'exported':'missing']++;
  clips.push({group,ids,name,clip,exported:shipped.has(path),
    literal:shipped.has(path)&&runtime.includes("'"+clip+"'")});
}
const timeline=table('TimelineList'),actions=table('Action');
const timelineName=id=>id ? id+' '+timeline.get(id)._File : '';
const route=id=>id?timelineName(actions.get(id)._Timeline):'';
const movement=gop('HumanTimeline').map(r=>({id:r._SelfId,label:r._jlabel,
  idle:timelineName(r._Idle),walk:timelineName(r._Walk),run:timelineName(r._Run)}));
const combos=gop('PlayerCombo').map(r=>({id:r._SelfId,label:r._jlabel,
  ground:r._Actions.filter(Boolean).map(route).join(', '),jump:route(r._JumpAction),skill:route(r._SkillAction)}));
const weapons=table('ItemWeapon');
const equipment=gop('Item').filter(i=>i._ItemWeapon && i._ItemWeapon<48 && ([1,2,3].includes(i._Kind)||i._SelfId===395))
  .map(r=>({item:r._SelfId,weapon:r._ItemWeapon,combo:weapons.get(r._ItemWeapon)._Combo}));
const summary={pcRows:pc.length,blank:pc.filter(r=>!r._Path).map(r=>r._SelfId),paths:paths.size,
  exported:shipped.size,absent:paths.size-shipped.size,literal:clips.filter(r=>r.literal).length};
const extras=[...originals.keys()].filter(p=>!paths.has(p)).map(p=>p.slice((root+prefix).length));
if(process.argv.includes('--native')){
  const cwd=fileURLToPath(new URL('../../',import.meta.url));
  const archive=JSON.parse(execFileSync('.venv/bin/python',['-I','pipeline/art/export_player.py','--timelines'],{cwd}));
  const {strikePose,heroPose}=await import('../src/player/gait.ts');
  const clipAt=id=>{
    const row=archive[id];
    assert.equal(row.file,timeline.get(id)._File);
    const clip=clips.find(c=>c.ids.includes(row.kinds[0]));
    assert(clip?.exported,'Unshipped timeline '+id);
    return clip.clip;
  };
  const combosById=table('PlayerCombo');
  for(const entry of [{weapon:0,combo:0},...equipment]){
    const combo=combosById.get(entry.combo);
    const model=weapons.get(entry.weapon)._WeaponModel;
    const onGround=actions.get(combo._Actions[0])._Timeline, inAir=actions.get(combo._JumpAction)._Timeline;
    assert.equal(strikePose(model,false),clipAt(onGround));
    assert.equal(strikePose(model,true),clipAt(inAir));
    Object.assign(entry,{model,onGround,inAir});
  }
  for(const h of gop('HumanTimeline').filter(r=>[0,1,2,5,6,7,10,11].includes(r._SelfId))){
    const female=[5,6,7,11].includes(h._SelfId),bare=[0,5].includes(h._SelfId);
    for (const [speed,id] of [[0,h._Idle],[1,h._Walk],[4.4,h._Run]])
      assert.equal(heroPose(true,0,speed,undefined,bare,female),clipAt(id));
  }
  summary.nativeTimelines=Object.keys(archive).length;
  summary.checkedStrikes=(equipment.length+1)*2;
}
if(process.argv.includes('--json')){
  console.log(JSON.stringify({summary,groups,clips,movement,combos,equipment,extras},null,2));
}else{
  console.log(summary);
  console.table(groups);
  console.log('Controller/clip aliases');
  console.table(clips.filter(r=>r.name!==r.clip));
  console.log('Exported without a literal in player gait or chase camera');
  console.table(clips.filter(r=>r.exported&&!r.literal));
  console.table(movement);
  console.table(combos);
  console.table(equipment);
}
