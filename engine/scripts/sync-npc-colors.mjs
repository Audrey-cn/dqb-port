/** Rebuild just the compact head table in an existing local pack. */
import {readFile,writeFile,mkdir} from 'node:fs/promises';
import {fileURLToPath} from 'node:url';
import {dirname,join,resolve} from 'node:path';
import {npcColors,headSource} from './npc-colors.mjs';

const engine=fileURLToPath(new URL('../',import.meta.url));
const assets=join(engine,'public/assets');
const manifest=join(assets,'real/manifest.json');
const output=resolve(process.argv[2]??'/tmp/dqb-w25/npc-colors.json');
const entries=JSON.parse(await readFile(manifest,'utf8'));
const row=entries.find(r=>r.id==='npc_heads');
if(row?.path!=='real/tables/npc_heads.json'||output===manifest)throw Error('Expected an unpacked local npc_heads and a separate delta');
const target=join(assets,row.path);
const links=JSON.parse(await readFile(target,'utf8'));
const tints=await npcColors(resolve(engine,'../pipeline/out'),new Set(entries.map(r=>r.id)));
const data=JSON.stringify({...links,tints});
await writeFile(target,data);
await mkdir(dirname(output),{recursive:true});
await writeFile(output,JSON.stringify([{...row,bytes:Buffer.byteLength(data),source:headSource}],null,2)+'\n');
console.log(output,Buffer.byteLength(data),Object.fromEntries(Object.entries(tints).map(([k,v])=>[k,Object.keys(v).length])));
