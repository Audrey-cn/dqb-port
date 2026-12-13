import {
  BackSide, CanvasTexture, Mesh, MeshBasicMaterial, PlaneGeometry, SphereGeometry,
  SRGBColorSpace, type Scene, type Vector3,
} from 'three/webgpu';

/** Standalone exported dioramas have no surrounding landscape. This Web
 * horizon is visual only. No generated ocean cells reach collision or saves. */
function painted(width:number,height:number,draw:(g:CanvasRenderingContext2D)=>void):CanvasTexture {
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  draw(canvas.getContext('2d')!);
  const texture = new CanvasTexture(canvas);
  texture.colorSpace = SRGBColorSpace;
  return texture;
}

export function createHorizon(scene:Scene, coast:boolean) {
  let seed = 1405;
  const random = () => (seed = Math.imul(1664525,seed) + 1013904223 >>> 0) / 4294967296;
  const sky = painted(2048,1024,g => {
    const base = g.createLinearGradient(0,40,0,528);
    base.addColorStop(0,'#145ec3');
    base.addColorStop(.62,'#469fe3');
    base.addColorStop(.91,'#86d7fb');
    base.addColorStop(1,'#dbf2ed');
    g.fillStyle = base;
    g.fillRect(0,0,2048,1024);
    for(let i=0;i<64;i++){
      const x = random()*2048, y = 200+random()*284;
      const scale = (520-y)*.19+7;
      for(let j=0;j<24;j++) {
        const dx = (random()-.5)*scale*5;
        const r = scale*(random()*.45+.1)*(1-Math.abs(dx)/scale*.3);
        g.fillStyle = 'rgba(255,255,252,.24)';
        for(const start of [0,-2048,2048]){
          g.beginPath();
          g.ellipse(x+dx+start,y-r,r*1.8,r,0,0,Math.PI*2);
          g.fill();
        }
      }
    }
    // Distant stepped shorelines end at the haze band.
    for (let i=0;i<2;i++) {
      g.fillStyle = i ? '#a1cdd2' : '#b6dce3';
      for(let x=0;x<2048;x+=4) {
        const angle = x*Math.PI/1024;
        const h = Math.max(0,Math.floor((Math.sin(angle*8+i*3)*.8+Math.cos(angle*17)*.27+Math.sin(angle*46)*.1)*9)*3);
        g.fillRect(x,514-h,4,h+2);
      }
    }
  });
  const dome = new Mesh(new SphereGeometry(310,64,32), new MeshBasicMaterial({
    map:sky, side:BackSide, depthWrite:false, fog:false, toneMapped:false,
  }));
  dome.renderOrder = -100;
  scene.add(dome);
  const water = coast ? painted(1024,1024,g=>{
    g.fillStyle='#429dc7';
    g.fillRect(0,0,1024,1024);
    for (let i=0;i<22000;i++) {
      g.fillStyle=random()<.5 ? 'rgba(202,255,250,.3)' : 'rgba(22,93,171,.16)';
      g.fillRect(random()*1024,random()*1024,random()*10+1,1.2);
    }
  }) : null;
  const sea = water ? new Mesh(new PlaneGeometry(420,420),new MeshBasicMaterial({map:water,toneMapped:false})) : null;
  if (sea) {
    sea.rotation.x = -Math.PI/2;
    scene.add(sea);
  }
  return {
    update(position:Vector3,day:number,inWeather:boolean) {
      dome.position.copy(position);
      dome.visible = !inWeather;
      const dusk = Math.min(1,Math.max(0,(day-.6)*10));
      const night = dusk * Math.min(1,(1-day)*16);
      (dome.material as MeshBasicMaterial).color.setRGB(1-night*.93,1-night*.85,1-night*.7);
      if (sea) {
        sea.position.set(Math.floor(position.x/100)*100,-.22,Math.floor(position.z/100)*100);
        (sea.material as MeshBasicMaterial).color.setRGB(1-night*.87,1-night*.76,1-night*.65);
      }
    },
    dispose(){
      sky.dispose();
      water?.dispose();
      for(const item of [sea,dome]) if(item) {
        item.geometry.dispose();
        (item.material as MeshBasicMaterial).dispose();
      }
    },
  };
}
