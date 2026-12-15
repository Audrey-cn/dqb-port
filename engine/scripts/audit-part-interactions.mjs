/**
 * Offline field comparison for local original tables + current engine exports.
 * node scripts/audit-part-interactions.mjs --out /tmp/dqb-part-audit
 * Requires Node 22.18+ and the installed Vite dependencies. No sync or gameplay.
 */
import {existsSync, mkdirSync, readFileSync, statSync, writeFileSync} from 'node:fs';
import {registerHooks} from 'node:module';
import {tmpdir} from 'node:os';
import {dirname, join, resolve} from 'node:path';
import {fileURLToPath} from 'node:url';
import {gunzipSync} from 'node:zlib';
import {isDeepStrictEqual as same} from 'node:util';
import {transformSync} from 'rolldown/utils';

const args=process.argv.slice(2);
if(args.includes('--help')){
  console.log('node scripts/audit-part-interactions.mjs [--out DIRECTORY]   writes parts.csv, families.csv, summary.json');
  process.exit(0);
}
if(args[0]==='--out')args.shift();
if(args.length>1 || args[0]?.startsWith('-') || (process.argv.length>2 && !args[0]))throw Error('Expected --out DIRECTORY');
const output=resolve(args[0] ?? join(tmpdir(),'dqb-part-audit'));
const engine=join(dirname(fileURLToPath(import.meta.url)),'..');
const assets=join(engine,'public/assets'), pipeline=join(engine,'../pipeline/out');
const read=file=>JSON.parse(readFileSync(file,'utf8'));
const local=name=>read(join(assets,'real',name+'.json'));
const by=(rows,key='_key')=>new Map(rows.map(r=>[r[key],r]));
const manifest=local('manifest'), entries=by(manifest,'id');
const selectedTables={};
function table(name){
  const path=entries.get(name)?.path;
  if(!path)throw Error('Missing manifest entry for '+name);
  selectedTables[name]=path;
  const data=readFileSync(join(assets,path));
  return JSON.parse((path.endsWith('.gz')?gunzipSync(data):data).toString('utf8'));
}
const gop=name=>read(join(pipeline,'data/gop',name+'Asset.json')).assetList;
const unique=values=>[...new Set(values)];
const countBy=(rows,key)=>rows.reduce((a,r)=>{const k=r[key];a[k]=(a[k]??0)+1;return a;},{});
const sum=(rows,key)=>rows.reduce((n,r)=>n+r[key],0);
const ids=rows=>rows.map(r=>r.id).sort((a,b)=>a-b);
const csvValue=v=>'"'+(v==null?'':typeof v==='object'?JSON.stringify(v):String(v)).replaceAll('"','""')+'"';
function saveCSV(file,rows){
  const keys=Object.keys(rows[0]);
  const lines=[keys.join(','),...rows.map(row=>keys.map(k=>csvValue(row[k])).join(','))];
  writeFileSync(join(output,file),'\uFEFF'+lines.join('\r\n')+'\r\n');
}

// Use the engine's actual parsers and helpers. The renderer imported by the
// part table uses TypeScript parameter properties, beyond Node's strip mode.
registerHooks({resolve(name,context,next){
  if(name.startsWith('.')&&context.parentURL&&!name.endsWith('.ts')&&existsSync(new URL(name+'.ts',context.parentURL)))name+='.ts';
  return next(name,context);
},load(url,context,next){
  if(!url.startsWith('file:')||!url.endsWith('.ts'))return next(url,context);
  const path=fileURLToPath(url);
  const {code,errors}=transformSync(path,readFileSync(path,'utf8'));
  if(errors.length)throw Error(errors.map(e=>e.message).join('\n'));
  return {format:'module',shortCircuit:true,source:code};
}});
const {parseWorldFile,dioramaIndex}=await import('../src/assets/world-format.ts');
const {parseBlockTable}=await import('../src/world/blocks.ts');
const {partShape}=await import('../src/world/part-shapes.ts');
const {createPartCollider,isPassablePart}=await import('../src/world/part-collision.ts');
const {PartOccupancy}=await import('../src/game/part-occupancy.ts');
const {parseBgPartTable}=await import('../src/game/bgparts.ts');
const {parseRoomParts}=await import('../src/game/room-parts.ts');
const {parseItemTable}=await import('../src/game/items.ts');
const {supportError,replacementAfterBreak}=await import('../src/game/harvest.ts');
const {travelDoorForPart}=await import('../src/game/quests.ts');

const parts=gop('BGParts').filter(r=>r._key);
const cells=by(gop('BGPartsCell')), shapes=by(gop('CollisionShape')), params=by(gop('BlockParam'));
const dependencies=by(gop('BlockDependency')), gimmicks=by(gop('BlockGimmick')), types=by(gop('GimmickType'));
const models=by(gop('BGPartsModelResource')), uses=by(gop('ItemUse'));
const placements=gop('Item').filter(i=>i._key && uses.get(i._ItemUse)?._BGParts);
const stations=gop('CraftStation').filter(r=>r._key), stationRows=table('stations').stations;
const itemRows=table('items'), items=parseItemTable(itemRows), roomRows=table('room_parts'), rooms=parseRoomParts(roomRows);
const art=by(read(join(pipeline,'art/bgp/index.json')).parts,'key');
const packed=table('bgp_index'), rawByKey=by(packed.parts,'key'), runtime=parseBgPartTable(packed);
const textures=by(local('bgp/textures/index').textures,'uri');
const blocks=parseBlockTable(table('blocks'));
const supportBlock=blocks.get(2);
if(!supportBlock?.mining?.support?.top || !supportBlock.mining.support.side)throw Error('Probe block 2 no longer supports both faces');
const worlds=manifest.filter(r=>r.kind==='world');
const records=new Map();
const coverage={registered:0,cells:0,nonAnchor:0,overlaps:0,missing:0,anchorsOutside:0,otherCellsOutside:0};
const occupied=[];
for(const w of worlds){
  const level=w.id.slice(6);
  const file=parseWorldFile(Uint8Array.from(readFileSync(join(assets,w.path))).buffer);
  if(file.format!=='real')throw Error('Unexpected level format '+level);
  const d=file.diorama;
  const owners=new PartOccupancy(), placed=[];
  for(const {id,x,y,z,dir} of d.bgParts){
    const inside=x>=0&&x<d.sizeX&&y>=0&&y<d.sizeY&&z>=0&&z<d.sizeZ;
    const raw=inside?d.cells[dioramaIndex(x,y,z,d.sizeX,d.sizeZ)]:null;
    if(!records.has(id))records.set(id,[]);
    records.get(id).push({level,x,y,z,dir,raw});
    const part=runtime.get(id);
    if(part)placed.push(owners.register(part,x,y,z,dir));
  }
  for(const p of placed){
    coverage.registered++;
    const extra=[];
    for(const {x,y,z} of p.cells){
      const anchor=p.x===x&&p.y===y&&p.z===z;
      coverage.cells++;
      if(!anchor){coverage.nonAnchor++;extra.push([x,y,z]);}
      const group=owners.allAt(x,y,z);
      if(!group.includes(p))coverage.missing++;
      if(group.length>1)coverage.overlaps++;
      if(x<0||x>=d.sizeX||y<0||y>=d.sizeY||z<0||z>=d.sizeZ){
        if(anchor)coverage.anchorsOutside++;else coverage.otherCellsOutside++;
      }
    }
    if(extra.length)occupied.push({level,id:p.target.key,anchor:p.key,dir:p.dir,additionalCells:extra});
  }
}

// Independently rotate opposite corners per Utility.BlockRotateAABB
// (0x7A9160). A quarter-turn around the anchor centre maps x,z to z,1-x.
function boxMatch(box,source,dir){
  if(!box)return false;
  const [w,h,d,x,y,z]=source._Params;
  function rotate(u,v){
    v=1-v;
    for(let i=0;i<dir;i++) [u,v]=[v,1-u];
    return [u,v];
  }
  const [a,b]=rotate(x,z),[c,e]=rotate(x+w,z+d);
  const expected=[Math.min(a,c),y,Math.min(b,e),Math.max(a,c),y+h,Math.max(b,e)];
  return [box.minX,box.minY,box.minZ,box.maxX,box.maxY,box.maxZ]
    .every((v,i)=>Math.abs(v-expected[i])<1e-6) && box.slope===(source._ShapeType===6?dir:undefined);
}
function examineGLB(id,part,issues){
  const entry=entries.get('bgp:'+id);
  if(!part){if(entry)issues.push('manifest_without_index');return {state:'not_indexed'};}
  if(!entry || entry.kind!=='model' || entry.path!==part.glb || entry.bytes!==part.bytes)issues.push('manifest');
  const path=join(assets,part.glb);
  if(!part.glb||!existsSync(path)){issues.push('glb_missing');return {state:'missing'};}
  try{
    const raw=readFileSync(path);
    if(raw.length!==part.bytes)issues.push('glb_bytes');
    const data=path.endsWith('.gz')?gunzipSync(raw):raw;
    if(data.toString('ascii',0,4)!=='glTF' || data.readUInt32LE(8)!==data.length ||
      data.toString('ascii',16,20)!=='JSON')throw Error('Invalid GLB container');
    const doc=JSON.parse(data.toString('utf8',20,20+data.readUInt32LE(12)));
    if(!doc.meshes?.some(m=>m.primitives?.length))issues.push('empty_mesh');
    const refs=unique((doc.images??[]).map(r=>r.uri).filter(uri=>uri&&!uri.startsWith('data:')));
    const bad=refs.filter(uri=>{
      const image=join(dirname(path),uri);
      return !existsSync(image)||textures.get(uri)?.bytes!==statSync(image).size;
    });
    if(bad.length)issues.push('texture_path_or_size');
    return {state:'parsed',images:refs,bad};
  }catch(error){
    issues.push('glb_unreadable');
    return {state:'error',error:error.message};
  }
}

const rows=parts.map(src=>{
  const id=src._key, issues=[];
  const p=params.get(src._Param), cell=cells.get(src._Cell)?.Size, dep=dependencies.get(p?._PutDependency);
  const gimmick=gimmicks.get(p?._Gimmick), family=types.get(gimmick?._Type);
  const primary=shapes.get(src._CollisionShape), sub=src._SubCollisionShape?shapes.get(src._SubCollisionShape):undefined;
  if(!p||!cell||!dep||!gimmick||!family||!primary||(src._SubCollisionShape&&!sub))throw Error('Missing source reference for '+id);
  const raw=rawByKey.get(id), part=runtime.get(id), room=rooms.get(id), shape=partShape(id);
  const modelIds=src._SubModels.filter(Boolean), original=art.get(id);
  const compare=(name,a,b)=>{if(!same(a,b))issues.push(name);};
  const open=createPartCollider(id,0,0,0,0);
  const body=createPartCollider(id,0,0,0,0,true);
  const physics=open?(open.slope===undefined?'aabb':'slope'):!isPassablePart(id)?'voxel_fallback':
    body?'auto_door':'no_body';
  const roomDoorType=[6,10].includes(family._key);
  const expected=roomDoorType?'auto_door':!primary._key?'no_body':primary._ShapeType===2?'voxel_fallback':
    primary._ShapeType===6?'slope':'aabb';
  compare('body_kind',physics,expected);
  const bodySources=sub?[primary,sub]:[primary];
  const checkedDirs=body?[0,1,2,3].filter(dir=>{
    const rotated=createPartCollider(id,0,0,0,dir,true);
    if(roomDoorType && createPartCollider(id,0,0,0,dir))return false;
    return rotated?.boxes.length===bodySources.length && bodySources.every((s,i)=>boxMatch(rotated.boxes[i],s,dir));
  }):[];
  if(body && checkedDirs.length!==4)issues.push('rotated_box');
  compare('shape_key',shape?.key,primary._key);
  compare('shape_type',shape?.type,primary._ShapeType);
  compare('shape_params',shape?.params.map(Math.fround),primary._Params);
  compare('subshape_key',shape?.secondary?.key,sub?._key);
  compare('subshape_params',shape?.secondary?.params.map(Math.fround),sub?._Params);
  compare('room_door_vs_type',room?.door,roomDoorType);
  compare('room_kind',room?.kind,family._key);
  compare('room_gimmick',room?.gimmick,gimmick._key);
  compare('room_glb_lookup',room?.glb??null,part?.glb??null);
  compare('room_cell',room?.size,cell);
  compare('room_object',room?.roomObject,src._RoomObject);
  compare('room_light',room?.light,!!src._IsLightSwitch||src._PointLightRadius>0);
  if(!original||!existsSync(join(pipeline,original.glb)))issues.push('source_glb');
  compare('source_submodels',original?.subModels,modelIds);
  if(modelIds.some(k=>!models.has(k)))issues.push('model_reference');
  const glb=examineGLB(id,part,issues);
  const input=placements.filter(i=>uses.get(i._ItemUse)._BGParts===id);
  const sourceItems=input.map(i=>i._key).sort((a,b)=>a-b);
  const linked=ids(itemRows.items.filter(r=>items.get(r.id)?.bgPart===id));
  compare('placement_items',linked,sourceItems);
  if(input.some(i=>items.get(i._key)?.use!==i._ItemUse))issues.push('item_use');
  const stationKeys=stations.filter(r=>sourceItems.includes(r._ItemId)).map(r=>r._key).sort((a,b)=>a-b);
  const linkedStations=ids(stationRows.filter(r=>linked.includes(r.item)));
  compare('stations_by_item',linkedStations,stationKeys);
  const markers=records.get(id)??[];
  if(!part)issues.push(linked.length||markers.length?'referenced_not_indexed':'unreferenced_not_indexed');
  const support={dependency:p._PutDependency,top:!!p._PutEnableTop,side:!!p._PutEnableSide,desk:src._SubModelType===2};
  const drops=p._DropItems.map((v,i)=>[v,p._DropCounts[i]]).filter(([v,n])=>v&&n>0);
  const hit=p._DropDamageCondition?[p._DropDamageCondition,p._DamageConditionDropItem,p._DamageConditionDropItemCount]:undefined;
  const level=p._LevelConditionDropItem?[p._DropLevelCondition,p._LevelConditionDropItem,p._LevelConditionDropItemCount]:undefined;
  const mining=part?.mining, supportRaw=raw?.mining?.support;
  if(part){
    compare('cell',part.cell,cell);
    compare('param',mining?.param,p._key);
    compare('hp',part.hp,p._HP);
    compare('level',mining?.level,p._DamageLevel);
    compare('weak_attribute',mining?.weakAttribute,p._WeekAttribute);
    compare('support',supportRaw&&{...supportRaw,desk:!!supportRaw.desk},support);
    compare('overwrite',raw?.mining?.overwrite,!!src._IsOverwrite);
    compare('drops',part.drops?.map(d=>[d.item,d.count]),drops);
    compare('hit_drop',mining?.hitDrop,hit);
    compare('level_drop',mining?.levelDrop,level);
    compare('footstep',part.footstep,p._Footsteps);
    compare('replacement',raw?.mining?.replacementPart,replacementAfterBreak(id));
    compare('art_room_object',part.roomObject,src._RoomObject);
  }
  // Invoke the isolated support predicate on empty space, a continuous
  // floor and a full back wall. This omits inventory, editing, and rendering.
  const probe=predicate=>part?[0,1,2,3].map(dir=>Number(!supportError(part,{x:0,y:0,z:0},dir,(x,y,z)=>
    predicate(x,y,z,dir)?{x,y,z,dir:0,target:supportBlock}:null))):null;
  const empty=probe(()=>false), floor=probe((x,y)=>y===-1);
  const wall=probe((x,y,z,dir)=>[-z,-x,z,x][dir]===cell.z);
  if(part){
    compare('empty_support',empty,Array(4).fill(Number(dep._key===6)));
    compare('floor_support',floor,Array(4).fill(Number(![3,4].includes(dep._key))));
    compare('wall_support',wall,Array(4).fill(Number(![1,2,5].includes(dep._key))));
  }
  const rays=[0,1].map(i=>[src['RayCollision'+i+'Min'],src['RayCollision'+i+'Max']])
    .filter(pair=>pair.some(v=>Object.values(v).some(Boolean)));
  return {
    id,name:src._jlabel,type:family._key,typeLabel:family._jlabel,gimmick:gimmick._key,
    gimmickName:gimmick._jlabel,gimmickArg:p._GimmickArg,gimmickParams:gimmick._Params,
    param:p._key,item:p._Item,itemUses:unique(input.map(i=>i._ItemUse)),sourceItems,linkedItems:linked,
    stationKeys,linkedStations,roomKind:room?.kind,roomGimmick:room?.gimmick,
    roomDoorType,roomDoorFlag:room?.door,travelDoor:travelDoorForPart(id),
    roomObject:src._RoomObject,roomLight:room?.light,lightRadius:src._PointLightRadius,
    cellKey:src._Cell,cell,shape:primary._key,shapeType:primary._ShapeType,shapeParams:primary._Params,
    secondary:sub?._key,secondaryParams:sub?._Params,physics,boxesDir0:body?.boxes,checkedDirs,rayFields:rays,
    dependency:dep._key,dependencyLabel:dep._jlabel,top:support.top,side:support.side,desk:support.desk,
    overwrite:!!src._IsOverwrite,packedSupport:supportRaw,probeEmpty:empty,probeFloor:floor,probeWall:wall,
    hp:p._HP,damageLevel:p._DamageLevel,weak:p._WeekAttribute,drops,hitDrop:hit,levelDrop:level,
    growup:p._GrowupParam,replacement:raw?.mining?.replacementPart,
    markers:markers.length,levels:unique(markers.map(r=>r.level)).length,firstMarker:markers[0],
    fluidMarkers:markers.filter(r=>blocks.isFluid(r.raw)).length,
    outside:markers.filter(r=>r.raw===null).length,rawIds:countBy(markers,'raw'),
    modelIds,sourceGlb:original?.glb,packedGlb:part?.glb,roomGlb:room?.glb,state:glb.state,
    externalTextures:glb.images?.length,badTextures:glb.bad,error:glb.error,
    differences:issues,
  };
});

const families=[...types.values()].map(t=>{
  const group=rows.filter(r=>r.type===t._key);
  return {type:t._key,label:t._jlabel,parts:group.length,ids:ids(group),
    markers:sum(group,'markers'),levels:unique(group.flatMap(r=>(records.get(r.id)??[]).map(m=>m.level))).length,
    linkedItems:group.flatMap(r=>r.linkedItems).length,stations:unique(group.flatMap(r=>r.linkedStations)).sort((a,b)=>a-b),
    parsedGlb:group.filter(r=>r.state==='parsed').length,physics:countBy(group,'physics'),
    differences:ids(group.filter(r=>r.differences.length))};
});
const missing=ids(rows.filter(r=>r.state!=='parsed'));
const partIds=new Set(rows.map(r=>r.id));
const summary={
  scope:[
    'Local data comparison only. No game scenes, controls, rewards or persistence were exercised.',
    'Type names follow BGParts._Param -> BlockParam._Gimmick -> BlockGimmick._Type -> GimmickType. Type 0 means no linked gimmick.',
    'Item._ItemUse -> ItemUse._BGParts provides sourceItems. A link does not establish availability or permitted placement.',
    'Station keys join CraftStation._ItemId through that item mapping. They do not test station menus or recipes.',
    'Physics includes closed door boxes and passable open doors. checkedDirs compares each generated box to rotated GOP corners. Type 2 retains a conservative voxel fallback.',
    'probe* runs supportError in dirs 0,1,2,3 with empty space or continuous block 2 support only. 1 means accepted. Desk derives from _SubModelType 2.',
    'roomDoorType uses gimmick type 6/10. roomDoorFlag is the parsed room_parts table. A travel-door mapping is listed separately.',
    'room_glb_lookup compares the secondary room_parts GLB hint to bgp_index. A stale hint does not imply a missing model.',
    'Parsed GLB verifies header, JSON and mesh presence. External texture references check file existence and byte count, not rendering.',
    'outside counts out-of-bounds DQBW anchors. These are excluded from raw voxel reads. Missing unreferenced art is listed separately.',
  ],
  selectedTables,roomDoorNote:roomRows.doorInference,parts:rows.length,partParams:unique(rows.map(r=>r.param)).length,
  families:families.filter(r=>r.parts&&r.type).length,withGimmick:rows.filter(r=>r.type!==0).length,
  withoutGimmick:rows.filter(r=>!r.type).length,unusedFamilies:families.filter(r=>!r.parts).map(r=>r.type),
  coverage, worlds:worlds.length,markers:sum(rows,'markers'),distinctWorldParts:records.size,
  unknownWorldParts:[...records.keys()].filter(k=>!partIds.has(k)),
  unknownIndexParts:packed.parts.filter(r=>!partIds.has(r.key)).map(r=>r.key),
  unknownItemParts:unique(itemRows.items.map(i=>i.bgPart).filter(k=>k&&!partIds.has(k))),
  outside:sum(rows,'outside'),fluidMarkers:sum(rows,'fluidMarkers'),
  fluidBodies:sum(rows.filter(r=>r.physics==='aabb'),'fluidMarkers'),
  itemUses:[...uses.values()].filter(r=>r._BGParts).length,linkedItems:placements.length,
  distinctItemParts:rows.filter(r=>r.linkedItems.length).length,
  multiItemParts:ids(rows.filter(r=>r.linkedItems.length>1)),
  stationPartIds:ids(rows.filter(r=>r.linkedStations.length)),
  bodyKinds:countBy(rows,'physics'),checkedBodyDirections:rows.flatMap(r=>r.checkedDirs).length,
  supportProbes:rows.filter(r=>r.probeEmpty).length*12,
  secondary:ids(rows.filter(r=>r.secondary)),rayFieldIds:ids(rows.filter(r=>r.rayFields.length)),
  dependency:countBy(rows,'dependency'),top:rows.filter(r=>r.top).length,side:rows.filter(r=>r.side).length,
  desk:rows.filter(r=>r.desk).length,overwrite:rows.filter(r=>r.overwrite).length,
  roomDoorTypes:ids(rows.filter(r=>r.roomDoorType)),roomDoorFlags:ids(rows.filter(r=>r.roomDoorFlag)),
  travelMappings:ids(rows.filter(r=>r.travelDoor)),replacements:rows.filter(r=>r.replacement).map(r=>[r.id,r.replacement]),
  sourceArt:art.size,indexed:runtime.count,roomGlbHints:rows.filter(r=>r.roomGlb).length,states:countBy(rows,'state'),missing,
  issues:Object.fromEntries(unique(rows.flatMap(r=>r.differences)).map(k=>[k,ids(rows.filter(r=>r.differences.includes(k)))])),
};
mkdirSync(output,{recursive:true});
saveCSV('parts.csv',rows);
saveCSV('families.csv',families);
saveCSV('multi-cell.csv',occupied);
// The last column is a review note, not an assertion of gameplay parity.
const interaction={
  0:'无专属机关。检查通用占格、支撑和采集。',1:'据点中心有防覆盖保护，任务流程需另验。',2:'E 按章节打开制作台。C 保留区域制作入口。',
  3:'柜子取放待还原。',4:'仓库独立取放待还原。',5:'引导效果待验。',
  6:'单扇门支持 E 和迎面开门，离开后关闭。',7:'地刺触发和伤害待还原。',
  8:'单焰与灯光可切换。',9:'三焰与灯光可切换。',10:'双扇门开合共用一次碰撞切换。',
  11:'带灯材质与开关已接入。',12:'寝室识别与睡眠分开验收，睡眠流程待还原。',
  13:'大型旅门专属流程待还原。',14:'喷泉效果待验。',15:'活塞联动待还原。',
  16:'机关动作待验。',17:'喷火周期和范围待还原。',18:'已接入灯具联动，其他机关待还原。',
  19:'特殊爆破待验。',21:'按门型匹配钥匙，开锁扣一把并保存。原作开锁演出仍有差异。',
  22:'E 打开旅行界面，原地图间直接通行待还原。',23:'独立容器内容待核对，现有奖励由场景调查发放。',
  24:'入座与起身动作待还原。',25:'泡澡待还原。',26:'生成条件待验。',27:'流体变化待验。',
  29:'看板内容与文字交互待还原。',30:'攀爬、停住、跳离与上下梯动作已接入，攀爬中续放待还原。',
  31:'净化流程待验。',32:'屏障效果待验。',34:'建筑区规则待验。',35:'建筑区规则待验。',
  36:'演奏待验。',37:'战斗事件联动待验。',38:'石像剧情交互待验。',39:'私人房间归属待验。',
  41:'动态球体未还原。',42:'动态球体未还原。',
};
const physicsNames={aabb:'实体盒',slope:'坡面',no_body:'不挡角色',auto_door:'随门开合',voxel_fallback:'暂用整格'};
const label=id=>items.name(id,'zh') || String(id);
saveCSV('interaction-zh.csv',rows.map(r=>({
  物件编号:r.id,对应物品:unique(r.linkedItems.map(label)).join('、')||r.name,原表名称:r.name,
  地图出现次数:r.markers,涉及地图:r.levels,占格宽高深:[r.cell.x,r.cell.y,r.cell.z].join(' × '),
  行走碰撞:physicsNames[r.physics],实体盒数:r.boxesDir0?.length??0,
  碰撞底至顶:r.boxesDir0?.map(b=>[b.minY,b.maxY].map(n=>+n.toFixed(4)).join(' 至 ')).join('／'),
  支撑规则:({0:'邻接面',1:'底面',3:'背墙',5:'底面或桌面',6:'免通用检查'})[r.dependency],
  允许覆盖标记:r.overwrite?'是':'否',硬度:r.damageLevel,耐久:r.hp,
  常规掉落:r.drops.map(([id,n])=>label(id)+' ×'+n).join('、'),残留编号:r.replacement,
  机关类型:r.type,所查字段差异:r.differences.join('、')||'无',
  本轮说明:r.replacement?'砍倒后保留同朝向树桩。':r.id===221||r.id===253?'两格均可选取，无行走阻挡。':
    r.id===23?'树根挡人，横木下留空，支撑和头顶碰撞独立。':interaction[r.type]??'待核对',
})));
writeFileSync(join(output,'summary.json'),JSON.stringify(summary,null,2)+'\n');
const {scope,issues,...counts}=summary;
console.log(scope[0]);
console.log(JSON.stringify({...counts,differenceCounts:Object.fromEntries(Object.entries(issues).map(([k,v])=>[k,v.length]))}));
console.log('Wrote '+join(output,'parts.csv')+', families.csv, multi-cell.csv, interaction-zh.csv and summary.json');

if(coverage.missing || missing.length || Object.keys(issues).length ||
   summary.unknownWorldParts.length || summary.unknownIndexParts.length || summary.unknownItemParts.length)process.exitCode=1;
