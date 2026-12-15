import {execFileSync} from 'node:child_process';
import {join} from 'node:path';
import {fileURLToPath} from 'node:url';
import {statSync} from 'node:fs';
const root=fileURLToPath(new URL('../../',import.meta.url));
export function compressFieldCast(entries){
  const subset=entries.filter(e=>/^character:(monster|npc)_/.test(e.id)&&e.path.endsWith('.glb'));
  const files=subset.map(e=>join(root,'engine/public/assets',e.path));
  const sizes=JSON.parse(execFileSync(join(root,'.venv/bin/python'),['-I',join(root,'pipeline/pack/field_cast.py')],{input:JSON.stringify(files)}));
  for(const [i,e] of subset.entries()){
    if(!sizes[i] || sizes[i]!==statSync(files[i]+'.gz').size)throw Error(e.path);
    if(sizes[i]>=e.bytes)continue;
    e.path+='.gz';e.bytes=sizes[i];e.meta={...e.meta,format:'glb.gz',textures:'lossless WebP'};
    if(e.meta.enginePath)e.meta.enginePath=e.path;
  }
}
