// Loaded only by tree-props.mjs via Vite. Use production decoding,
// batching, placement, GPU renderer and part collision registration.
import {
  Box3,BoxGeometry,CanvasTexture,Color,DirectionalLight,Float32BufferAttribute,HemisphereLight,Mesh,
  MeshBasicMaterial,OrthographicCamera,Scene,Vector3,
} from 'three/webgpu';
import {createRenderer} from '../src/render/renderer.ts';
import {BgPartRenderer,parseBgPartTable} from '../src/game/bgparts.ts';
import {bgPartFootprint} from '../src/game/bgpart-geometry.ts';
import {PartCollision} from '../src/world/part-collision.ts';
import {createBlockMaterials} from '../src/render/block-material.ts';
import {lampSources} from '../src/render/lamps.ts';

const ids=[42,221,253,22,23,27,28,29,31,30,32,33,34,35,249,36,37,38,39,40,1,2,9,12,13];
const width=300,height=222,pitch=height+60;
function sheet(overlay) {
  const canvas=document.createElement('canvas');
  canvas.width=5*width;
  canvas.height=5*pitch+54;
  const c=canvas.getContext('2d');
  c.fillStyle='#16303a'; c.fillRect(0,0,canvas.width,canvas.height);
  c.font='bold 23px sans-serif'; c.fillStyle='#ffffff';
  c.fillText(overlay?'树木与地表植物    /    青色为占地格    ·    橙色为角色碰撞体':'树木与地表植物    /    真实模型    ·    各图独立缩放    ·    朝向 0',16,35);
  return c;
}
function card(c,frame,index,part,boxes) {
  const x=index%5*width,y=Math.floor(index/5)*pitch+54;
  c.drawImage(frame,x+2,y,width-4,height-2);
  c.fillStyle='#ffffff'; c.font='bold 17px sans-serif';
  c.fillText('#'+part.key+'   '+part.name,x+12,y+height+21);
  c.fillStyle='#bcd4d7'; c.font='15px sans-serif';
  const high=boxes.length?Math.max(...boxes.map(b=>b.maxY)).toFixed(2):'';
  c.fillText('占地 '+part.cell.x+' × '+part.cell.z+' 格    '+(high?'碰撞高 '+high+' 格':'可穿过'),x+12,y+height+43);
}
function difference(a,b,index) {
  let count=0;
  const x0=(index%2)*200,y0=(index>>1)*200;
  for (let y=y0;y<y0+200;y++) for(let x=x0;x<x0+200;x++){
    const i=(y*400+x)*4;
    if(Math.max(...[0,1,2].map(j=>Math.abs(a[i+j]-b[i+j])))>4) count++;
  }
  return count;
}

export async function run(forceWebGL) {
  const canvas=document.createElement('canvas');
  const handle=await createRenderer(canvas,forceWebGL);
  const {renderer,backend}=handle;
  renderer.setPixelRatio(1);
  renderer.setSize(width,height,false);
  const scene=new Scene();
  scene.background=new Color(0xc4dae1);
  const sun=new DirectionalLight(0xffefda,2.35);
  sun.position.set(-4,7,6);
  scene.add(sun,new HemisphereLight(0xfffaff,0xd9e8df,2.1));
  const table=parseBgPartTable(await(await fetch('/assets/real/bgp/index.json')).json());
  const parts=[],passes=[],batched=[];
  const props=new BgPartRenderer(scene,{baseUrl:new URL('/assets/',location).href},table);
  const collisions=new PartCollision();
  const clear=sheet(false),overlay=sheet(true);
  const cube=new BoxGeometry(1,1,1);
  const teal=new MeshBasicMaterial({color:0x22877e});
  const orange=new MeshBasicMaterial({color:0xff6c16,depthTest:false,transparent:true,opacity:0.52,depthWrite:false});
  for (const id of ids) {
    const part=table.get(id);
    const model=(await props.place(id,0,0,0,0)).scene;
    const bounds=new Box3().setFromObject(model,true);
    const size=bounds.getSize(new Vector3());
    const floor=bgPartFootprint({x:0,y:0,z:0},part.cell,0).cells.filter(c=>!c.y);
    collisions.register(id,0,0,0,0);
    const boxes=collisions.at(0,0,0)?.boxes??[];
    parts.push({id,name:part.name,size:size.toArray(),boxes});
    const marks=[];
    for (const {x,z} of floor) {
      const mesh=new Mesh(cube,teal);
      mesh.position.set(x+.5,-.015,z+.5); mesh.scale.set(.96,.025,.96);
      marks.push(mesh); bounds.expandByObject(mesh);
    }
    for (const b of boxes) {
      const mesh=new Mesh(cube,orange);
      mesh.position.set((b.minX+b.maxX)/2,(b.minY+b.maxY)/2,(b.minZ+b.maxZ)/2);
      mesh.scale.set(b.maxX-b.minX,b.maxY-b.minY,b.maxZ-b.minZ);
      mesh.renderOrder=10; marks.push(mesh); bounds.expandByObject(mesh);
    }
    const centre=bounds.getCenter(new Vector3());
    const s=bounds.getSize(new Vector3());
    const aspect=width/height;
    const side=id===221||id===253;
    const half=Math.max(s.y*.96+(.36*s.x+.94*s.z)*.34,(.94*s.x+.36*s.z)/aspect)*.55;
    const camera=new OrthographicCamera(-half*aspect,half*aspect,half,-half,.02,100);
    camera.position.copy(centre).add(side?new Vector3(24,9,9):new Vector3(9,9,24));
    camera.lookAt(centre);
    renderer.render(scene,camera);
    card(clear,canvas,parts.length-1,part,boxes);
    scene.add(...marks); renderer.render(scene,camera);
    card(overlay,canvas,parts.length-1,part,boxes);
    scene.remove(...marks);
    props.removeAt('0,0,0');
  }
  // Every prop gets all four orientations within one 16-cell draw bucket.
  // Compare removed quadrants to an actual empty framebuffer and occupied
  // quadrants to the pre-removal framebuffer, even after swap-delete.
  renderer.setSize(400,400,false);
  // Log #23 extends over six cells beyond its anchor (two past its
  // footprint). Keep a clear gap between quadrants in all four poses.
  const top=new OrthographicCamera(-14,14,14,-14,.1,100);
  top.position.set(8,26,8); top.up.set(0,0,-1); top.lookAt(8,0,8);
  const read=document.createElement('canvas');
  read.width=read.height=400;
  const ctx=read.getContext('2d',{willReadFrequently:true});
  function pixels(){
    renderer.render(scene,top);
    ctx.drawImage(canvas,0,0);
    return ctx.getImageData(0,0,400,400).data;
  }
  const blank=pixels();
  for(const id of ids) {
    const records=[0,1,2,3].map(dir=>({id,dir,x:dir%2?14:1,y:3,z:dir>=2?14:1}));
    await props.renderMarkers(records);
    if(scene.children.some(o=>o.isInstancedMesh&&o.visible)) batched.push(id);
    const full=pixels(),gone=new Set();
    for(const index of [1,0,2,3]) {
      const {x,y,z}=records[index];
      props.removeAt([x,y,z].join(','));
      gone.add(index);
      const after=pixels();
      const residue=records.reduce((n,_,i)=>n+(gone.has(i)?difference(after,blank,i):0),0);
      const lost=records.filter((_,i)=>!gone.has(i)).filter(r=>
        difference(after,blank,r.dir)!==difference(full,blank,r.dir)).length;
      passes.push({id,index,initial:difference(full,blank,index),residue,lost});
    }
  }
  const loading=props.renderMarkers([{id:42,x:2,y:3,z:2,dir:0}]);
  props.removeAt('2,3,2');
  await loading;
  const pendingRemoved=difference(blank,pixels(),0)===0;
  const {lights,lightSheet,switches,switchSheet}=await lighting(scene,renderer,canvas,props,table);
  props.dispose(); cube.dispose(); teal.dispose(); orange.dispose(); handle.dispose();
  const png=c=>c.canvas.toDataURL('image/png').split(',')[1];
  return {backend,parts,passes,batched,pendingRemoved,lights,switches,
    images:{'tree-assets':png(clear),'tree-collision':png(overlay),
      'light-assets':png(lightSheet),'light-switches':png(switchSheet)}};
}

async function lighting(scene,renderer,frame,props,table){
  const view=document.createElement('canvas');
  view.width=5*width; view.height=3*pitch+54;
  const c=view.getContext('2d');
  c.fillStyle='#16303a'; c.fillRect(0,0,view.width,view.height);
  c.font='bold 23px sans-serif'; c.fillStyle='#ffffff';
  c.fillText('光源与焰点    /    原始贴图    ·    各图独立缩放    ·    朝向 0',16,35);
  renderer.setSize(width,height,false);
  scene.background=new Color(0x263348);
  const tile=document.createElement('canvas');
  tile.width=tile.height=64;
  const ctx=tile.getContext('2d');
  ctx.fillStyle='#545456'; ctx.fillRect(0,0,64,64);
  const atlas=new CanvasTexture(tile),shader=createBlockMaterials(atlas,{columns:1,rows:1});
  const floor=new Mesh(new BoxGeometry(14,.1,14),shader.opaque);
  floor.geometry.setAttribute('ao',new Float32BufferAttribute(Array(24).fill(2),1));
  floor.position.y=-.051; scene.add(floor);
  const lights=[];
  const previous=document.createElement('canvas');
  previous.width=width; previous.height=height;
  const snapshot=previous.getContext('2d',{willReadFrequently:true});
  for (const part of table.all().filter(row=>row.lightRadius>0)) {
    const id=part.key;
    const model=(await props.place(id,0,0,0,0)).scene;
    const centre=model.position.clone();
    centre.y+=part.cell.y*.5;
    const h=Math.max(part.cell.x*.61,part.cell.z*.55,part.cell.y*.79,id===85?2.1:1.18);
    if (id===85) centre.y=1.4;
    if ([78,79,83,84].includes(id)) centre.y=.8;
    const camera=new OrthographicCamera(-h*width/height,h*width/height,h,-h,.01,100);
    camera.position.copy(centre).add(new Vector3(2,2.6,7.7)); camera.lookAt(centre);
    const [lamp]=lampSources(scene,camera.position,0);
    for (const fire of lamp.flames) {
      const tex=fire.material.map;
      for (let i=0;!tex.image&&i<300;i++)await new Promise(r=>setTimeout(r,10));
      if (!tex.image) throw Error('Missing flame texture #'+id);
    }
    function capture() {
      renderer.render(scene,camera);
      snapshot.drawImage(frame,0,0);
      return snapshot.getImageData(0,0,width,height).data;
    }
    // Hold floor shading constant between frames so differences can
    // only come from the fire atlas advancing, not from light strength.
    shader.updateLighting(scene,camera.position,.03);
    lampSources(scene,camera.position,.03);
    // Prime the per-object pipeline before comparing two consecutive
    // texture transforms on the shared sprite material.
    capture();
    lampSources(scene,camera.position,.16);
    const previous=capture();
    await new Promise(resolve=>requestAnimationFrame(resolve));
    const sample=.45+lights.length/32;
    lampSources(scene,camera.position,sample);
    const current=capture();
    const x=lights.length%5*width,y=Math.floor(lights.length/5)*pitch+54;
    c.drawImage(frame,x+2,y,width-4,height-2);
    c.fillStyle='#ffffff'; c.font='bold 17px sans-serif';
    c.fillText('#'+id+'   '+part.name,x+12,y+height+21);
    c.fillStyle='#bcd4d7'; c.font='15px sans-serif';
    c.fillText('半径 '+part.lightRadius+' 格    焰点 '+lamp.flames.length+' 处',x+12,y+height+43);
    const delta=(arr)=>arr.reduce((n,v,i)=>n+(Math.abs(v-current[i])>8),0);
    const switchable=props.setLight('0,0,0',false);
    shader.updateLighting(scene,camera.position,0);
    lampSources(scene,camera.position,sample);
    const off=capture();
    props.removeAt('0,0,0');
    lights.push({id,switchable,flames:lamp.flames.length,animation:delta(previous),off:delta(off),
      leaked:props.offLights.length+lampSources(scene,camera.position,0).length});
  }
  const switches=[];
  const panel=document.createElement('canvas');
  panel.width=4*width; panel.height=2*(height+38);
  const s=panel.getContext('2d');
  s.fillStyle='#16303a'; s.fillRect(0,0,panel.width,panel.height);
  s.font='bold 17px sans-serif'; s.fillStyle='#ffffff';
  for (const id of [171,172]) {
    const plate=id===171;
    const model=(await props.place(id,0,0,0,0)).scene;
    const cap=[];
    model.traverse(n=>{if(n.isMesh)cap.push(n);});
    const y=plate?1:0;
    await props.place(83,1,y,0,0);
    const h=1.55;
    const cam=new OrthographicCamera(-h*width/height,h*width/height,h,-h,.01,100);
    cam.position.set(3,5,7); cam.lookAt(1,plate?1:.6,.5);
    const states=[];
    for (const [i,elapsed] of [.01,.09,3.2,.09].entries()) {
      if (i===1||i===3) props.toggleBySwitch({x:0,y:0,z:0},id);
      shader.updateLighting(scene,cam.position,elapsed);
      renderer.render(scene,cam);
      const top=plate?0:height+38;
      s.drawImage(frame,i*width+1,top,width-2,height);
      s.fillText('#'+id+'   '+['初始','按下','复位','再次按下'][i],i*width+12,top+height+24);
      states.push({off:props.offLights.length,travel:Math.abs(cap[1].position[plate?'y':'z'])});
    }
    switches.push({id,states});
    props.removeAt('0,0,0'); props.removeAt('1,'+y+',0');
  }
  floor.geometry.dispose(); shader.opaque.dispose(); shader.transparent.dispose(); atlas.dispose();
  return {lights,lightSheet:c,switches,switchSheet:s};
}
