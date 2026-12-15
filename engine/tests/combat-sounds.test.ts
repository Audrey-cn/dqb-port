import {describe,expect,it} from 'vitest';
import {readFileSync} from 'node:fs';
import {CombatSounds,deathTimeline,impactSound} from '../src/audio/combat-sounds';
import {combatCues,combatTracks,deathGroups,impactGroups} from '../src/audio/combat-data';

function recorder(){
  const calls:string[]=[];
  const audio=new CombatSounds({playSe:(cue:string)=>calls.push(cue)});
  const frames=(n:number)=>audio.update(n/30);
  return {audio,calls,frames};
}

describe('action timeline and hit reaction use independent clocks',()=>{
  it('plays only the swing on a miss, at the authored 30 Hz tick, including a second strike',()=>{
    const {audio,calls}=recorder();
    audio.timeline(17);
    for(let i=0;i<3;i++)audio.update(1/60);
    expect(calls).toEqual([]);
    audio.update(1/60);
    expect(calls).toEqual(['se_slash']);
    audio.timeline(18);
    for(let i=0;i<15;i++)audio.update(1/120);
    expect(calls).toHaveLength(1);
    audio.update(1/120);
    expect(calls).toEqual(['se_slash','se_slash']);
    audio.update(30);
    expect(calls).toHaveLength(2);
  });

  it('honours instant, jumping, alternate, charged and bare-hand triggers',()=>{
    for(const [id,frame,cue] of [
      [19,0,'se_blow'],[27,0,'se_blow'],[26,0,'se_shovel'],
      [21,3,'se_slash'],[22,3,'se_blow'],[28,3,'se_blow'],
      [57,3,'se_slash'],[58,2,'se_slash'],
      [677,2,'se_slash'],[678,4,'se_slash'],[683,3,'se_slash'],
      [25,10,'se_charge_atk'],[29,10,'se_charge_atk2'],[761,15,'se_quake_S'],
    ] as const){
      const {audio,calls,frames}=recorder();
      audio.timeline(id);
      if(frame>0) {
        frames(frame-.5);
        expect(calls).toEqual([]);
        frames(.5);
      }
      expect(calls).toEqual([cue]);
      frames(600);
      expect(calls).toHaveLength(1);
    }
  });

  it('selects the Damage row, preserving critical, blocked and status-only reactions',()=>{
    expect([1,2,3,4,5,6].map(id=>impactSound(id,12))).toEqual([
      'se_slash_hit_S','se_slash_hit_L','se_blow_hit_L','se_blow_hit_S','se_debuff_shine','se_slash_hit_S',
    ]);
    for(const id of [1,2,3,6,14,15,16,34,35])expect(impactSound(id,1,true)).toBe('se_kaishin');
    expect(impactSound(4,1,true)).toBe('se_blow_hit_S');
    expect(impactSound(1,0,true)).toBe('se_hit_invincible');
    expect(impactSound(69,0)).toBe('se_debuff_stan');
    expect(impactSound(85,0)).toBe('se_debuff_poison');
    for(const id of [0,9,10,11,12,13,40,98765])expect(impactSound(id,3)).toBeUndefined();
  });
});

describe('monster contact and defeat',()=>{
  it('keeps a surviving target alive and a blocked hit silent beyond its own reaction',()=>{
    const {audio,calls,frames}=recorder();
    audio.hit(2,8);
    audio.hit(3,0,1);
    frames(200);
    expect(calls).toEqual(['se_slash_hit_L','se_hit_invincible']);
  });

  it('retains the late defeat trigger across another attack and merges identical same-tick cues',()=>{
    const {audio,calls,frames}=recorder();
    audio.hit(1,10,1);
    audio.hit(1,6,2);
    expect(calls).toEqual(['se_slash_hit_S','se_slime_dead']);
    frames(25);
    audio.timeline(19);
    frames(5);
    audio.hit(3,19);
    frames(9.5);
    expect(calls).toEqual(['se_slash_hit_S','se_slime_dead','se_blow','se_blow_hit_L']);
    frames(.5);
    expect(calls.at(-1)).toBe('se_dead_mon');
    frames(220);
    expect(calls).toHaveLength(5);
  });

  it('can cancel a swing without canceling a delayed creature cry, and clears both on travel',()=>{
    const {audio,calls,frames}=recorder();
    audio.hit(1,90,71,true);
    audio.timeline(25);
    frames(1);
    audio.cancelAttack();
    for(const dt of [0,-1,NaN,Infinity])audio.update(dt);
    frames(16);
    expect(calls).toEqual(['se_kaishin']);
    frames(1);
    expect(calls.at(-1)).toBe('se_troll_dead');
    frames(55);
    expect(calls).toHaveLength(2);
    frames(1);
    expect(calls.at(-1)).toBe('se_dead_mon');
    audio.hit(1,4,71);
    audio.timeline(761);
    audio.clear();
    frames(500);
    expect(calls).toHaveLength(4);
  });

  it('does not add a generic boss collapse on multipart or transitional deaths',()=>{
    for(const id of [84,100,101,115,99999]){
      const {audio,calls,frames}=recorder();
      audio.hit(1,80,id);
      frames(300);
      expect(calls).toEqual(['se_slash_hit_S']);
    }
    for(const id of [103,104,105]){
      const {audio,calls,frames}=recorder();
      audio.hit(2,80,id);
      frames(300);
      expect(calls).toEqual(['se_slash_hit_L','se_yougan_sink']);
    }
  });

  it('schedules the original chapter-boss delays and the dedicated final form track',()=>{
    for(const [id,cry,first,last] of [
      [80,'se_golem_dead',9,145],[90,'se_hellcondor_dead',0,85],
      [102,'se_yougan_dead',0,190],[120,'se_transf_dead',0,87],
    ] as const){
      const {audio,calls,frames}=recorder();
      audio.hit(3,60,id);
      if(first>0){
        frames(first-1);
        expect(calls).toEqual(['se_blow_hit_L']);
        frames(1);
      }
      expect(calls.at(-1)).toBe(cry);
      frames(last-first-1);
      expect(calls).toHaveLength(2);
      frames(1);
      expect(calls.at(-1)).toBe(id===120?'se_transf_fs':'se_dead_boss');
    }
    expect(deathTimeline(120)).toBe(610);
  });
});

it('plays charge crossings and fireball object cues separately from real fire damage',()=>{
  const {audio,calls,frames}=recorder();
  audio.charge('start');
  audio.charge('cancel');
  expect(calls).toEqual(['se_charge']);
  frames(12);
  audio.charge('start');
  frames(24);
  audio.charge('ready');
  audio.timeline(25);
  frames(10);
  expect(calls).toEqual(['se_charge','se_charge','se_charge_ok','se_charge_atk']);
  frames(2);
  audio.fireball(444);
  frames(30);
  audio.fireball(445);
  expect(calls.slice(4)).toEqual(['se_mera1','se_mera2']);
  audio.hit(373,20);
  expect(calls.at(-1)).toBe('se_debuff_fire');
});

it('covers every published binding and both codec files without a runtime table fetch',()=>{
  const rows=JSON.parse(readFileSync('public/assets/real/audio/cue_map.json','utf8')).entries as
    {table:string;rowId:number;cueName:string;file:string}[];
  const se=new Map(rows.filter(r=>r.table==='SEAsset').map(r=>[r.rowId,r]));
  const manifest=JSON.parse(readFileSync('public/assets/real/manifest.json','utf8')) as {path:string}[];
  const paths=new Set(manifest.map(r=>r.path));
  const deaths=deathGroups.flatMap(([track,ids])=>ids.map(id=>{
    expect(deathTimeline(id)).toBe(id===120?610:track);
    expect(combatTracks[track]).toBeDefined();
    return id;
  }));
  expect(new Set(deaths).size).toBe(845);
  const damage=impactGroups.flatMap(([group,ids])=>ids.map(id=>{
    expect(impactSound(id,1)).toBe(combatCues[group[0]]);
    expect(impactSound(id,1,true)).toBe(combatCues[group[1]]);
    expect(impactSound(id,0)).toBe(combatCues[group[2]]);
    return id;
  }));
  expect(new Set(damage).size).toBe(247);
  expect(Object.keys(combatTracks)).toHaveLength(60);
  expect(Object.values(combatTracks).flat()).toHaveLength(92);
  expect(Object.keys(combatCues)).toHaveLength(75);
  // Three additional cues come from ActionObjectEvent and ChargeAttackModule.
  // v2.3：默认发布档 opus-only（manifest 无 m4a 行）；dual 档保持双编码强契约。
  const dual = [...paths].some((p) => p.endsWith('.m4a'));
  for(const [key,name] of Object.entries({...combatCues,128:'se_mera1',179:'se_charge',180:'se_charge_ok'})){
    const row=se.get(Number(key))!;
    expect(row.cueName).toBe(name);
    const path='real/audio/'+row.file.split('/').at(-1);
    expect(paths.has(path)).toBe(true);
    expect(paths.has(path.replace(/\.opus$/,'.m4a'))).toBe(dual);
  }
});
