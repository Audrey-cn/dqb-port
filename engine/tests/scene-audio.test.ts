import {existsSync, readFileSync} from 'node:fs';
import {describe, it, expect, vi} from 'vitest';
import {musicArea, SceneAudio} from '../src/audio/scene-audio';
import {parseCueMap} from '../src/audio/cues';
import {FootContacts, advanceStep, createStepTracker, footstepForBlock} from '../src/audio/footsteps';
import {gait} from '../src/player/gait';

const json = (path: string) => JSON.parse(readFileSync(path,'utf8'));
const real = 'public/assets/real/';
const gop = '../pipeline/out/data/gop/';
const audio = () => ({
  cueMap: null,
  requestBgm: vi.fn(), requestBgmCue: vi.fn(), stopBgm: vi.fn(),
  playSe: vi.fn(async () => null), stopAmbience: vi.fn(),
});

describe('scene and map music ownership', () => {
  it('keeps the throne quiet until its own BGM command and restores the correct music on exit', () => {
    const bus = audio();
    const music = new SceneAudio(bus, musicArea(1,'stage01_01_tutorial01',1,false));
    music.world(14011,'day',false);
    expect(bus.requestBgm).not.toHaveBeenCalled();
    expect(bus.requestBgmCue).not.toHaveBeenCalled();
    music.ambience();
    music.world(14051,'day',false);
    music.world(14168,'night',false);
    expect(bus.playSe).toHaveBeenCalledTimes(1);
    expect(bus.requestBgmCue.mock.calls).toEqual([[19],[19]]);
    music.exit();
    music.world(14168,'day',false);
    expect(bus.stopBgm).toHaveBeenCalledWith(1000);
    expect(bus.requestBgmCue).toHaveBeenCalledTimes(2);
    music.leave();
    music.world(14201,'day',false);
    expect(bus.stopAmbience).toHaveBeenCalledOnce();
    expect(bus.requestBgm).toHaveBeenCalledWith(1,'day',false,1);
  });

  it('keeps the field cue on the unclaimed plinth until TownGenerationEvent founds the town',()=>{
    const bus=audio();
    const music=new SceneAudio(bus,musicArea(1,'stage01_01_town',1,true,'stage01_01_town'));
    music.world(0,'day',true,0,false);
    music.world(0,'day',false,0,true);
    expect(bus.requestBgm.mock.calls).toEqual([[1,'day',false,1],[1,'day',true,1]]);
  });

  it('resumes a cave checkpoint and supports skipping directly to the daytime field', () => {
    const bus = audio();
    const music = new SceneAudio(bus, musicArea(1,'stage01_01_tutorial01',1,false));
    music.world(14082,'night',false);
    expect(bus.requestBgmCue).toHaveBeenCalledWith(19);
    expect(bus.playSe).toHaveBeenCalledOnce();
    music.leave();
    music.world(14201,'day',false);
    expect(bus.stopAmbience).toHaveBeenCalledOnce();
    expect(bus.requestBgm).toHaveBeenCalledWith(1,'day',false,1);
  });

  it.skipIf(!existsSync(real+'audio/cue_map.json'))('requests max-level town, defence battle, silent town night and Free Craft hunting rows', () => {
    const cueMap = parseCueMap(json(real+'audio/cue_map.json'));
    const bus = {...audio(), cueMap};
    const music = new SceneAudio(bus, musicArea(2,'stage02_01_town',2,false,'stage02_01_town'));
    music.world(0,'day',true);
    music.world(0,'day',true,11);
    expect(bus.requestBgmCue.mock.calls).toEqual([[27],[11]]);
    music.world(0,'night',true);
    expect(bus.requestBgm).toHaveBeenCalledWith(2,'night',true,2);
    expect(cueMap.bgmIntents(2,'night',true)[0].bgmId).toBe(26);
    for (const [i,id] of [4,5,6,17].entries()) {
      const area = musicArea(5,'freecraft_0'+(i+1)+'_travelgate',7,true);
      expect(cueMap.bgmIntents(area.row,'day',area.town)[0].bgmId).toBe(id);
    }
    expect(musicArea(5,'freecraft_town_center',7,true)).toMatchObject({town:true,row:7});
    const level = 'freecraft_02_house';
    expect(musicArea(5,level,7,true,null,[{level,label:'狩場2_強敵4'}])).toMatchObject({row:9,town:false});
  });
});

describe('player clip and floor contacts', () => {
  it('tracks contact frames and preserves half-cycle progress through a run to walk blend', () => {
    let tracker = createStepTracker();
    const frame = (speed:number, dt:number) => {
      const {step,contact} = gait(speed);
      const next = advanceStep(tracker,dt,speed,step,contact);
      tracker = next.tracker;
      return next.step;
    };
    expect(frame(4.41,1/60)).toBe(false);
    expect(frame(4.41,1/60)).toBe(true);
    expect(frame(4.41,0.25)).toBe(false);
    expect(frame(1.32,1/60)).toBe(false);
    expect(frame(1.32,2/60)).toBe(true);
    expect(frame(0,1/60)).toBe(false);
    expect(tracker.travelled).toBe(0);
  });

  it('ignores spawn, paused movement and flight, landing once after a real jump', () => {
    const events = new FootContacts();
    const tick = (grounded:boolean,vy:number|null,paused=false) => events.update(1/60,grounded,vy,paused);
    tick(false,-4);
    expect(tick(true,0).land).toBe(false);
    expect(tick(false,6).jump).toBe(true);
    expect(tick(false,5).jump).toBe(false);
    tick(false,-5);
    expect(tick(false,-5,true).land).toBe(false);
    expect(tick(true,0)).toEqual({land:true,jump:false,stride:false});
    expect(tick(true,0).land).toBe(false);
    for(let n=0;n<8;n++) tick(true,0);
    expect(tick(true,0).stride).toBe(true);
    tick(false,null);
    tick(false,-6);
    expect(tick(true,0).land).toBe(false);
  });

  it.skipIf(!existsSync(gop+'BlockParamAsset.json'))('matches the GOP footstep join for every real block', () => {
    const params = json(gop+'BlockParamAsset.json').assetList;
    for (const block of json(gop+'BlockAsset.json').assetList) {
      if (block._SelfId === 0) continue;
      const param = params.find((p:{_SelfId:number}) => p._SelfId === block._Param);
      expect(footstepForBlock(block._SelfId),block._jlabel).toBe(param._Footsteps);
    }
  });
});
