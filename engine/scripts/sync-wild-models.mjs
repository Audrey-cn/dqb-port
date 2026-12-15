/** Incremental local pack update. Leave the actual manifest to the pack owner. */
import {copyFile,mkdir,readFile,stat,writeFile} from 'node:fs/promises';
import {dirname,join,resolve} from 'node:path';
import {fileURLToPath} from 'node:url';
import {syncWaves} from './sync-waves.mjs';

const engine=fileURLToPath(new URL('../',import.meta.url));
const root=join(engine,'public/assets');
const destination=resolve(process.argv[2]??'/tmp/dqb-w25/wild-models.json');
const manifest=join(root,'real/manifest.json');
if(destination===manifest)throw Error('Choose a separate delta output');
const entries=JSON.parse(await readFile(manifest,'utf8')).filter(e=>e.id!=='monsters');
const delta=[];
await syncWaves({
  pipelineOut:resolve(engine,'../pipeline/out'),entries,
  async copySource(src,path){
    if(!/^real\/characters\/monster_m\d+_e\d+\.glb$/.test(path))throw Error(path);
    const target=join(root,path);
    await mkdir(dirname(target),{recursive:true});
    await copyFile(src,target);
    return (await stat(target)).size;
  },
  async writeFileRecorded(path,contents){
    if(path!=='real/tables/monsters.json')throw Error(path);
    const target=join(root,path);
    const old=JSON.parse(await readFile(target,'utf8'));
    const next=JSON.parse(contents);
    if(JSON.stringify(old.waves)!==JSON.stringify(next.waves))throw Error('Unexpected change to waves');
    for(const row of old.monsters){
      if(JSON.stringify(row)!==JSON.stringify(next.monsters.find(t=>t.id===row.id)))throw Error('Unexpected change to monster '+row.id);
    }
    await writeFile(target,contents);
    return Buffer.byteLength(contents);
  },
  manifestEntry(entry){delta.push(entry);},
});
await mkdir(dirname(destination),{recursive:true});
await writeFile(destination,JSON.stringify(delta,null,2)+'\n');
console.log(destination,delta.length,'entries');
