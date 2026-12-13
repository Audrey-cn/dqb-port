/** Biome scatter and leaders available in the first (normal-weather) daytime slot.
 * A group's _LeadMonster is a MonsterPopData key, NOT a MonsterAsset id. */
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';

export async function wildData(pipelineOut){
  const load=async name=>{
    const file=join(pipelineOut,'data/gop',name+'Asset.json');
    const {assetList}=JSON.parse(await readFile(file,'utf8'));
    return new Map(assetList.map(r=>[r._key,r]));
  };
  const [biomes,plants,areas,stageAreas,stages,grounds,tables,groups,data,monsters]=await Promise.all(
    ['Biome','BiomeBGParts','LevelArea','StageLevelArea','StagePopTable','GroundPopTable','MonsterPopTable',
      'MonsterGroup','MonsterPopData','Monster'].map(load));
  const weights={},color={},flora={};
  for(const b of biomes.values()){
    if(b._BGPartsRates[0]!==100)weights[b._key]=b._BGPartsRates;
    if(b.Color)color[b._key]=b.Color.rgba;
    for(const id of b._BGPartss){
      if(!id||flora[id])continue;
      const entries=[];
      for(let key=id;plants.has(key);key++){
        const t=plants.get(key);
        if(t._JLabel&&key!==id)break;
        if(!t._BGParts)break;
        if(t._Condition!==0&&t._Condition!==1)continue;
        entries.push([key,t._BGParts,t._Rotation,t._Space,t._SpaceSameBlock,t._GroupPlacementRate,t._GroupMin,
          t._GroupMax,t._GroupShape,t._GroupRange,t._NumMin,t._NumMax,t._Condition,t._BlockConditions.filter(Boolean)]);
      }
      flora[id]=entries;
    }
  }
  const ids=new Set(),day={};
  for(let stage=1;stage<=5;stage++){
    const map=JSON.parse(await readFile(join(pipelineOut,'world','biomap_stage'+stage+'.json'),'utf8'));
    const visited=new Set();
    for(let i=0;i<map.flags.length;i++){
      const area=map.flags[i],b=biomes.get(map.biome[i]);
      if(!area||!b||b._key===7||!b._Type)continue;
      const key=[stage,area,b._Type].join(',');
      if(visited.has(key))continue;
      visited.add(key);
      const sl=stageAreas.get(areas.get(area)?._StageLevelAreas[stage]);
      const pop=stages.get(sl?._MonsterPop);
      const g=grounds.get(pop?._DaytimeWeathers[0]);
      if(!g)continue;
      const kinds=[0,g._Plain,g._Desert,g._Swamp,g._Forest,g._SatMountain,g._RockyMountain,
        g._DesertRock,g._OpZone,...g._Specials];
      const dist=tables.get(kinds[b._Type]);
      if(!dist)continue;
      const pairs=[];
      for(let slot=0;slot<dist._Groups.length;slot++){
        const weight=dist._PopRates[slot],group=groups.get(dist._Groups[slot]);
        if(!weight||!group?._LeadMonster)continue;
        const record=data.get(group._LeadMonster);
        const id=record?._MonsterID;
        if(!id||!monsters.has(id)||monsters.get(id)._IsNightOnly)continue;
        ids.add(id);
        pairs.push([id,weight,record._SearchType]);
      }
      if(pairs.length)day[key]=pairs;
    }
  }
  return {ids,outdoor:{flora,weights,color,day}};
}
