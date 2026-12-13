// ItemAsset -> ItemArmor/ItemWeapon -> CharacterModel/WeaponModel.
// The default c001/c002 e001 actors already carry the shared animation library.
import {execFileSync} from 'node:child_process';
import {readFile, mkdtemp, rm} from 'node:fs/promises';
import {join, resolve} from 'node:path';
import {tmpdir} from 'node:os';
import {fileURLToPath} from 'node:url';
import {skinOnly} from './sync-heads.mjs';

const gop = async (out,name) => new Map(
  JSON.parse(await readFile(join(out,'data/gop',name+'Asset.json'),'utf8')).assetList.map(r=>[r._SelfId,r]),
);
const id = (role,n) => 'equipment:' + role + '_' + n;
const bodyId = n => n===60 ? 'character:hero_c001' : n===81 ? 'character:hero_c002' : id('body',n);

export async function equipmentRows(pipelineOut) {
  const [items,weapons,armor] = await Promise.all(['Item','ItemWeapon','ItemArmor'].map(n=>gop(pipelineOut,n)));
  const rows = new Map();
  for (const item of items.values()) {
    // Exclude missiles, buddy weapons and story NPC costumes. Shovel 395
    // retains ItemKind 10 in the source but has its own ItemWeapon row.
    const key = item._SelfId;
    if (item._ItemWeapon >= 48 || (key>=1601 && key<=1627)) continue;
    const slot = key===395 ? 5 : ({1:0,2:5,3:0,5:1,6:2,11:3})[item._Kind];
    if (slot===undefined) continue;
    const record = item._ItemWeapon ? weapons.get(item._ItemWeapon) : armor.get(item._ItemArmor);
    if (!record?._SelfId) continue;
    rows.set(key, {
      slot, attack:record._Attack, defence:record._Defence, hp:record._HP,
      weapon:record._WeaponModel || 0,
      male:record._MaleModel || 0, female:record._FemaleModel || 0,
      cursed:!!record._IsCursed, effect:record._StatusAliment,
    });
  }
  return rows;
}

export async function syncEquipment({pipelineOut, writeFileRecorded, manifestEntry, entries}) {
  const rows = await equipmentRows(pipelineOut);
  const [bodies, weapons] = await Promise.all(['CharacterModel','WeaponModel'].map(n=>gop(pipelineOut,n)));
  const known = new Set(entries.map(e=>e.id));
  const bodyIds = new Set([74,95]); // CharacterModelAsset default without an equipped outfit
  const handIds = new Set();
  for (const item of rows.values()) {
    if (item.male) bodyIds.add(item.male);
    if (item.female) bodyIds.add(item.female);
    if (item.weapon) handIds.add(item.weapon);
  }
  let total=0;
  async function add(key, source, model, role, asset) {
    if (known.has(key)) return;
    const gltf = JSON.parse(model.toString('utf8',20,20+model.readUInt32LE(12)));
    if (!gltf.meshes?.length || !gltf.images?.length) throw Error('No textured geometry: '+source);
    const path = 'real/equipment/'+key.slice('equipment:'.length)+'.glb';
    const bytes = await writeFileRecorded(path,model);
    const meta={format:'glb',role};
    // Keep both WeaponModelAsset attach transforms in their original Unity
    // space. CharacterAttach.AttachWeapon selects 0 in hand, 1 on the back.
    if (asset) {
      meta.attach=[0,1].map(i=>['TransXs','TransYs','TransZs','RotateXs','RotateYs','RotateZs','Scales']
        .map(field=>asset['_Attach'+field][i]));
      if (!meta.attach.flat().every(Number.isFinite)) throw Error('Missing attachment offsets: '+key);
    }
    manifestEntry({id:key, kind:'model', path, bytes, source, meta});
    known.add(key);
    total += bytes;
  }
  const pathOf = model => 'art/characters/'+model._Path+'.glb';
  for (const n of bodyIds) {
    if (known.has(bodyId(n))) continue;
    const source = pathOf(bodies.get(n));
    await add(bodyId(n),source,skinOnly(await readFile(join(pipelineOut,source))),'outfit');
  }
  const missing = [];
  for (const n of handIds) {
    const asset=weapons.get(n);
    const source=pathOf(asset);
    const data=await readFile(join(pipelineOut,source));
    const gltf=JSON.parse(data.toString('utf8',20,20+data.readUInt32LE(12)));
    if (gltf.meshes?.length) await add(id('hand',n),source,data,'attachment',asset);
    else missing.push(asset);
  }
  if (missing.length) {
    const directory = await mkdtemp(join(tmpdir(),'dqb-equipment-'));
    const root=resolve(pipelineOut,'../..');
    try {
      const script=fileURLToPath(new URL('./export-static-equipment.py',import.meta.url));
      execFileSync(join(root,'.venv/bin/python'),['-I',script,directory,...missing.map(m=>m._Path)],{cwd:root});
      for (const m of missing) {
        const data=await readFile(join(directory,m._Path+'.glb'));
        await add(id('hand',m._SelfId),'Chara/'+m._Path+'.prefab',data,'attachment',m);
      }
    } finally { await rm(directory,{recursive:true,force:true}); }
  }
  console.log('Equipment GLBs: '+(total/1048576).toFixed(2)+' MiB, '+missing.length+' static meshes recovered');
}
