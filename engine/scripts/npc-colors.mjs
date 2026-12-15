import {readFile} from 'node:fs/promises';
import {join} from 'node:path';

// The glTF material retains the Unity MaskTex reference but its image is
// outside the binary. Keep the native PNG bytes once for every mask used
// by a shipped human material, including use across face and lash meshes.
export async function npcColors(pipelineOut,ids){
  const read=path=>readFile(join(pipelineOut,path));
  const gop=async name=>JSON.parse(await read('data/gop/'+name+'Asset.json')).assetList;
  const masks=[],index=new Map(),materials={};
  const [models,actors,owners,colors]=await Promise.all(
    ['CharacterModel','DioramaActor','TownNpc','Color'].map(gop));
  for (const m of models){
    const match=/^gra\/chara\/human\/(c\d+)\/([hfe]\d+)\/\2$/.exec(m._Path);
    if(!match)continue;
    const type=match[2][0];
    const id=type==='e'?'character:npc_'+match[1]+'_'+match[2]:'head:'+m._key;
    if(!ids.has(id))continue;
    const data=await read('art/characters/'+m._Path+'.glb');
    const doc=JSON.parse(data.toString('utf8',20,20+data.readUInt32LE(12)));
    for(const {name,extras} of doc.materials??[]){
      if(extras?.unityShader!=='BOX/Chara/CharaShader'||extras.floats?.COLOR_CHANGE!==1)continue;
      const path=extras.textures?._MaskTex;
      if(!path?.startsWith('art/textures/')||path.includes('..'))throw Error('No mask for '+name);
      if(!index.has(path)){
        index.set(path,masks.length);
        masks.push((await read(path)).toString('base64'));
      }
      const slot=index.get(path);
      if(materials[name]&&(materials[name][0]!==type||materials[name][1]!==slot))throw Error('Ambiguous '+name);
      materials[name]=[type,slot];
    }
  }
  const palette={};
  const select=rows=>Object.fromEntries(rows.flatMap(r=>{
    if(r._ModelMonster||!ids.has('head:'+r._HairModel)||!ids.has('head:'+r._FaceModel))return [];
    const tints=[r._HairColor,r._SkinColor,r._EyeColor];
    if(!tints.some(Boolean))return [];
    for(const i of tints){
      if(!i||i in palette)continue;
      const c=colors.find(t=>t._key===i)?.Color?.rgba;
      if(!Number.isInteger(c))throw Error('Missing ColorAsset '+i);
      // ColorLDR stores RGBA in little-endian order. Export sRGB 0xRRGGBB.
      palette[i]=((c&255)<<16)|(c&0xff00)|((c>>>16)&255);
    }
    return [[r._key,tints]];
  }));
  return {actors:select(actors),owners:select(owners),palette,materials,masks};
}

export const headSource='CharacterModelAsset + DioramaActorAsset + TownNpcAsset + ColorAsset + BOX/Chara/CharaShader _MaskTex';
