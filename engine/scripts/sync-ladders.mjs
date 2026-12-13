// Add the three original ladder controllers to both player GLBs in a
// throwaway directory. Neither art/player nor the Chara bundle is written.
import assert from 'node:assert/strict';
import {execFileSync} from 'node:child_process';
import {mkdtemp,readFile,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join,resolve} from 'node:path';

const build=String.raw`
import os,sys
sys.path.insert(0,os.path.abspath("pipeline"))
from art import export_player as player

# Use the same skeleton matching, constant-track filtering and transform
# conversion as the player export. Only this isolated process sees the
# extra selection. Never invoke unity.Staging("player") on the source.
extra={"hum_flash_ladder_id":130,"hum_flash_ladder_up":131,"hum_flash_ladder_down":132}
player.PLAYER_KINDS=tuple(dict.fromkeys(player.PLAYER_KINDS+tuple(extra.values())))
ex=player.PlayerExporter(len(player.PLAYER_KINDS),0.90,True)
archive={row["file"]:row["kinds"] for row in player.player_timelines(ex.env).values()}
for name,kind in extra.items():
    if archive.get(name)!=[kind]:
        raise ValueError("Unexpected Chara/TimeArchive.asset entry: "+name)
ex.select_player_clips()
for body in ("c001","c002"):
    path=player.CONTAINER_ROOT+"gra/chara/human/"+body+"/e001/e001.prefab"
    root=next(o for p,o in player.game.assets(ex.env) if p==path)
    info,_=ex.export_prefab(path,root,sys.argv[1])
    if len(info["clips"])!=len(player.PLAYER_KINDS):
        raise ValueError("Missing player animations for "+body)
`;

function glb(bytes) {
  const length=bytes.readUInt32LE(12);
  return {doc:JSON.parse(bytes.toString('utf8',20,20+length)),bin:bytes.subarray(28+length)};
}

function verify(input,output) {
  const {doc:old,bin:before}=glb(input),{doc,bin}=glb(output);
  for(const field of ['nodes','meshes','materials','images']) assert.deepEqual(doc[field],old[field]);
  // The exporter writes the joint inverse bind matrices after the last
  // animation. Check their relocated bytes, and the entire preceding
  // geometry, skinning, textures and preexisting animation data.
  const oldBind=old.skins[0].inverseBindMatrices;
  const newBind=doc.skins[0].inverseBindMatrices;
  assert.deepEqual(doc.skins,[{...old.skins[0],inverseBindMatrices:newBind}]);
  const oldView=old.accessors[oldBind].bufferView;
  const newView=doc.accessors[newBind].bufferView;
  assert.deepEqual(doc.accessors.slice(0,oldBind),old.accessors.slice(0,oldBind));
  assert.deepEqual(doc.bufferViews.slice(0,oldView),old.bufferViews.slice(0,oldView));
  const oldOffset=old.bufferViews[oldView].byteOffset,newOffset=doc.bufferViews[newView].byteOffset;
  assert(before.subarray(0,oldOffset).equals(bin.subarray(0,oldOffset)),'Player data changed before ladder clips');
  assert(before.subarray(oldOffset).equals(bin.subarray(newOffset)),'Player bind pose changed');
  assert.deepEqual(doc.animations.slice(0,old.animations.length),old.animations);
  const names=doc.animations.map(a=>a.name);
  assert.deepEqual(new Set(names),new Set([...old.animations.map(a=>a.name),
    'cbnm_ladder_id','cbnm_ladder_up','cbnm_ladder_down']));
  assert.equal(names.length,new Set(names).size);
  for (const a of doc.animations.filter(a=>a.name.startsWith('cbnm_ladder_'))) {
    assert(a.extras.controller.endsWith('/c001/a001/bt_emp_sld/'+a.name+'.controller'));
    assert(a.extras.loopTime && a.extras.sampleRate===30 && a.channels.length>0);
  }
  return names;
}

export async function syncLadders({pipelineOut}) {
  const repo=resolve(pipelineOut,'../..');
  const dir=await mkdtemp(join(tmpdir(),'dqb-ladders-'));
  try {
    execFileSync(join(repo,'.venv/bin/python'),['-I','-B','-c',build,dir],{cwd:repo});
    const result=new Map();
    for(const body of ['c001','c002']) {
      const path=join('gra/chara/human',body,'e001/e001.glb');
      const original=await readFile(join(pipelineOut,'art/player',path));
      const bytes=await readFile(join(dir,path));
      const clips=verify(original,bytes);
      result.set('character:hero_'+body,{bytes,clips});
    }
    return result;
  } finally {
    await rm(dir,{recursive:true,force:true});
  }
}
