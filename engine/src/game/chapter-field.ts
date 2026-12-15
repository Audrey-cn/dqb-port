import type {ChapterMap,ChapterSite} from '../world/sources';
import type {ChapterDefinition} from './chapters';
import {areaKey,fieldKey} from './journey';
import {groupEditsByChunk,type SaveData,type SaveStore,type JourneyState} from './save';

export function chooseSeed(saved:SaveData|null,requested:string|null):number {
  const existing=saved?.journey?.field?.seed;
  if(existing!==undefined)return existing;
  if(requested!==null && /^\d+$/.test(requested) && Number(requested)<=0xffffffff)return Number(requested);
  return crypto.getRandomValues(new Uint32Array(1))[0]!;
}

export function siteDistance({bounds:b}:ChapterSite,x:number,z:number):number {
  return Math.hypot(Math.max(0,b.minX-x,x-b.maxX),Math.max(0,b.minZ-z,z-b.maxZ));
}

function rotateCell(site:ChapterSite,x:number,y:number,z:number):[number,number,number] {
  const p=site.toWorld(x+.5,y,z+.5);
  return [Math.floor(p.x),Math.floor(p.y),Math.floor(p.z)];
}

function rotateKeys(site:ChapterSite,keys:readonly string[]=[]):string[] {
  return keys.flatMap(key=>{
    const m=/^(-?\d+),(-?\d+),(-?\d+)(:\d+)?$/.exec(key);
    return m?[rotateCell(site,Number(m[1]),Number(m[2]),Number(m[3])).join(',')+(m[4]??'')]:[];
  });
}

/** Legacy saves cannot distinguish copies of the same diorama. Import once
 * at the canonical site, never clone treasure/edits to every instance. */
export function migrateAreas(ch:ChapterDefinition,map:ChapterMap,store:Pick<SaveStore,'load'>):SaveData|null {
  const areas=new Map<string,{site:ChapterSite;save:SaveData}>();
  for(const {level} of map.sites){
    if(areas.has(level))continue;
    const site=map.site(level);
    const save=store.load(areaKey(ch,level));
    if(site && save?.chapter===ch.id)areas.set(level,{site,save});
  }
  const ordered=[...areas.values()].sort((a,b)=>a.save.savedAt-b.save.savedAt);
  const last=ordered.at(-1);
  if(!last)return null;
  const {site,save}=last;
  const {player:p,journey:j}=save;
  const edits:SaveData['edits']=[],parts:SaveData['parts']=[];
  const harvested:string[]=[],deadMonsters:string[]=[],offLights:string[]=[];
  const storage:NonNullable<JourneyState['storage']>={};
  for(const {site,save} of ordered){
    for(const [key,contents] of Object.entries(save.journey?.storage??{})){
      const dest=key==='town'?'town':rotateKeys(site,[key])[0];
      if(dest)(storage[dest]??=[]).push(...contents);
    }
    for(const [x,y,z,id] of save.edits)edits.push([...rotateCell(site,x,y,z),id]);
    for(const [id,x,y,z,d] of save.parts)parts.push([id,...rotateCell(site,x,y,z),(d-site.turn)&3]);
    harvested.push(...rotateKeys(site,save.journey?.harvested));
    offLights.push(...rotateKeys(site,save.journey?.offLights));
    deadMonsters.push(...rotateKeys(site,save.deadMonsters));
  }
  return {...save,world:fieldKey(ch.id),player:{...p,...site.toWorld(p.x,p.y,p.z),yaw:p.yaw-site.turn*Math.PI/2},
    edits,pages:groupEditsByChunk(edits),parts,deadMonsters,
    journey:{seenItems:j?.seenItems??[],gates:j?.gates??[],claimed:j?.claimed??[],townScore:j?.townScore??0,
      harvested,offLights,survival:j?.survival,storage,
      field:{seed:map.seed,level:site.level,visited:[...areas.keys()],discovered:ordered.map(a=>a.site.id),safeSite:site.id}}};
}
