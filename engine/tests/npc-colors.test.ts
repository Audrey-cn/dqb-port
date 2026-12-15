import {readFileSync} from 'node:fs';
import {gunzipSync} from 'node:zlib';
import {it,expect} from 'vitest';
import {characterColors,colorSlots,type HeadColors} from '../src/render/npc-colors';

const root='public/assets/';
const json=(path:string)=>JSON.parse(readFileSync(path,'utf8'));
const table=json(root+'real/tables/npc_heads.json');
const t=table.tints as HeadColors;
const gop=(name:string)=>json('../pipeline/out/data/gop/'+name+'Asset.json').assetList;

it('matches every linked palette to the original actor, owner and little-endian ColorAsset',()=>{
  const colors=gop('Color');
  const referenced=new Set<number>();
  for(const [name,links,rows] of [['DioramaActor',table.actors,t.actors],['TownNpc',table.owners,t.owners]] as const){
    for(const r of gop(name)){
      const slots=[r._HairColor,r._SkinColor,r._EyeColor];
      if(!links[r._key]||r._ModelMonster||!slots.some(Boolean)){
        expect(rows[r._key]).toBeUndefined();continue;
      }
      expect(rows[r._key]).toEqual(slots);
      for(const i of slots)if(i){
        referenced.add(i);
        const rgba=colors.find((c:{_key:number})=>c._key===i).Color.rgba;
        const b=Buffer.alloc(4);b.writeUInt32LE(rgba);
        expect(t.palette[i]).toBe(b.readUIntBE(0,3));
      }
    }
  }
  expect(Object.keys(t.actors)).toHaveLength(108);
  expect(Object.keys(t.owners)).toHaveLength(44);
  expect(referenced.size).toBe(88);
});

it('assigns Pippa from actor 28 and resident 10005 to native material slots',()=>{
  const p=characterColors(t,28)!;
  expect(p).toEqual([87,133,129]);
  expect(characterColors(t,undefined,10005)).toEqual(p);
  expect(characterColors(t,1)).toBeUndefined();
  expect(colorSlots('h',p,t.palette)).toEqual([0x594f48,0xffffff,0xffffff]);
  expect(colorSlots('f',p,t.palette)).toEqual([0x594f48,0xfffefc,0x7575aa]);
  expect(colorSlots('e',p,t.palette)).toEqual([0xfffefc,0xffffff,0xffffff]);
});

it('maps all shipped active human color-change slots to byte-identical native PNG masks',()=>{
  const matched=new Set<number>(),names=new Set<string>();
  for(const row of json(root+'real/manifest.json')){
    if(!/^(head:|character:npc_c)/.test(row.id))continue;
    const input=readFileSync(root+row.path);
    const glb=input[0]===31?gunzipSync(input):input;
    const data=JSON.parse(glb.toString('utf8',20,20+glb.readUInt32LE(12)));
    for(const {name,extras} of data.materials){
      if(extras?.floats?.COLOR_CHANGE!==1){
        expect(t.materials[name]).toBeUndefined();continue;
      }
      const [role,index]=t.materials[name];
      expect(role).toBe(/_([hfe])\d+\.glb/.exec(row.path)?.[1]);
      const original=readFileSync('../pipeline/out/'+extras.textures._MaskTex);
      expect(t.masks[index]===original.toString('base64'),name).toBe(true);
      matched.add(index);names.add(name);
    }
  }
  expect(names.size).toBe(Object.keys(t.materials).length);
  expect(matched.size).toBe(t.masks.length);
  expect(matched.size).toBe(82);
});
