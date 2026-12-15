// Validate receipts before summarizing. Pass the QA root and built folder.
// No saves, actor dumps, audio content or machine-local paths are published.
import {readFileSync,writeFileSync} from 'node:fs';
import {join} from 'node:path';
import {createHash} from 'node:crypto';
import assert from 'node:assert/strict';
const [, ,dir,build='dist']=process.argv;
assert(dir,'node scripts/report-melee.mjs QA_ROOT [BUILD]');
const read=name=>JSON.parse(readFileSync(join(dir,name+'.json'),'utf8'));
const hash=file=>createHash('sha256').update(readFileSync(join(build,file))).digest('hex');
const bundle=readFileSync(join(build,'index.html'),'utf8').match(/index-[\w-]+\.js/)[0];
const attack=read('verified/overlap/attack'),mine=read('verified/hardness/hardness'),materials=read('verified/impacts/impacts');
const cave=read('verified/repair-town/cave-route'),town=read('verified/repair-town/repair-town');
const waves=read('final/waves-release/encounters'),bosses=read('final/bosses-release/encounters');
for(const entry of [attack,mine,materials,cave,town]){
  assert(entry.ok);assert.deepEqual(entry.errors,[]);
}
for(const entry of [attack,materials,cave,town])assert.equal(entry.bundle,bundle);
for(const [batch,fast,count] of [[waves,true,30],[bosses,false,4]]){
  assert(batch.primed&&batch.field);assert.equal(batch.fast,fast);
  assert.equal(batch.receipts.length,count);assert.deepEqual(batch.errors,[]);
  assert.equal(new Set(batch.receipts.map(r=>r.quest)).size,count);
  for(const r of batch.receipts){
    assert.equal(r.last.phase,'ready');assert(!r.last.active&&!r.last.foes.length);
  }
}
assert(town.onFoot&&town.cavePlayed&&cave.town.ok);
assert.equal(town.actions.length,5);assert.equal(cave.edits.length,7);
const sample=name=>attack.samples.find(row=>row.label===name);
const first=sample('ready');
for(const name of ['outside','side','after repeated presses','after fire']){
  const row=sample(name);
  assert.deepEqual(row.damage,[]);assert.deepEqual(row.floor,first.floor);
}
const sounds=attack.samples.at(-1).sounds;
assert(sounds.every(s=>s.state==='running'&&s.peak>1e-5));
const audio=JSON.parse(readFileSync(join(dir,'audio-final.log'),'utf8'));
assert(audio.native&&audio.decoded===audio.files);
const checks=readFileSync(join(dir,'verified/tests.log'),'utf8').match(/Tests\s+(\d+) passed \((\d+)\)/);
assert(checks&&checks[1]===checks[2]);
const summary={
  build:{bundle,sha256:hash('assets/'+bundle),manifestSha256:hash('assets/real/manifest.json'),
    entries:JSON.parse(readFileSync(join(build,'assets/real/manifest.json'),'utf8')).length},
  tests:+checks[1],edge:attack.version,
  isolated:{preset:'Gear, quest 26, static monster positions and HP. Real mouse and keyboard.',
    samples:attack.samples.map((row,i)=>({label:row.label,tool:row.tool,clip:row.clip,hp:row.foes.map(m=>m[0]),
      damage:row.damage,changedFloorCells:row.floor.filter((cell,j)=>cell!==first.floor[j]).length,
      started:row.sounds.slice(attack.samples[i-1]?.sounds.length??0).map(s=>s.cue)})),
    audioStarts:sounds.length,nonSilent:sounds.filter(s=>s.peak>1e-5).length},
  nativeAudio:audio,materialChecks:materials.checks.length,materialAudioStarts:materials.starts,miningChecks:mine.checks.length,
  firstQuest:{onFoot:true,preset:'Fixed seed and camera aim. Skips opening video and advances dialogue.',
    edits:cave.edits.length,repairs:town.actions.length,reloaded:town.ok,walk:cave.town.walkPerf},
  combat:{preset:'Isolated chapter checkpoints with prepared equipment, healing and active quest.',
    acceleratedWaveQuests:waves.receipts.map(r=>r.quest),
    realTimeBosses:bosses.receipts.map(r=>({quest:r.quest,ids:r.ids,states:r.states,seconds:r.seconds,phase:r.last.phase}))}
};
writeFileSync(new URL('../qa/w26-desktop.json',import.meta.url),JSON.stringify(summary,null,2)+'\n');
console.log(bundle,summary.tests,'tests,',sounds.length,'audio starts,',waves.receipts.length,'waves,',bosses.receipts.length,'bosses');
