import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import * as assets from '../src/assets/loaders/audio';
import { SoundSystem } from '../src/audio/system';

const cue = (rowId: number, cueName: string, table = 'SEAsset') =>
  ({table, rowId, cueName, file: cueName + '.opus'});
const music = cue(1, 'field', 'BGMAsset');
const melee = ['se_slash','se_blow','se_shovel','se_slash_hit_S','se_slash_hit_L','se_blow_hit_L',
  'se_blow_hit_S','se_hit_invincible','se_kaishin','se_charge_atk','se_charge_atk2','se_quake_S'];
const persistent = ['se_debuff_shine','se_debuff_fire','se_slime_dead','se_dead_mon','se_dead_boss','se_transf_dead'];
const entries = [
  ...[...melee, ...persistent].map((name,i) => cue(100+i,name)),
  {...cue(14,'menu','BGMAsset'),loop:true,loopStartMs:1909,loopEndMs:34777,volume:.44},
  {...cue(20,'overture','BGMAsset'),loop:false},
  music, cue(2,'confirm'), cue(3,'cave'), cue(13,'throne','BGMAsset'), cue(19,'tomb','BGMAsset'),
  {...cue(4, 'walk'), playMode:'select', variants:[{file:'walk.opus'},{file:'right.opus'}]},
  {...cue(5, 'walk','FootstepsAsset'), rowId:'2.FootstepsSe', variants:[{file:'walk.opus'},{file:'right.opus'}]},
  {...cue(6, 'land','FootstepsAsset'), rowId:'2.LandSe'},
  cue(7,'se_jump'), cue(8,'se_kettei'), cue(9,'se_cursor'), cue(10,'se_moji_man'),
];
const tables = {
  'cue_map.json': {
    entries, stageBgmBindings:[{rowId:1, bindings:{
      _FieldDaytimeBGM:{bgmId:1, cueName:'field',file:music.file},
    }}],
  },
  'index.json': {
    streams: Object.fromEntries([...entries.map(e=>e.file), 'right.opus'].map(file =>
      [file, {opus:file,aac:file.replace('.opus','.m4a')}])),
  },
  'chapter_bgm.json': {chapters:{}},
};

function fakeContext() {
  const sources: {start: ReturnType<typeof vi.fn>; stop: ReturnType<typeof vi.fn>}[] = [];
  const ctx = Object.assign(new EventTarget(), {
    sources, currentTime:1, state:'suspended', destination:{},
    createGain: () => ({
      gain: {value: 1, cancelScheduledValues() {}, setValueAtTime() {}, linearRampToValueAtTime() {}},
      connect: (dest: unknown) => dest, disconnect() {},
    }),
    createBufferSource: () => {
      const source = {start: vi.fn(), stop: vi.fn(), connect:(dest: unknown) => dest, disconnect() {}};
      sources.push(source);
      return source;
    },
    resume: vi.fn(async () => { ctx.state = 'running'; ctx.dispatchEvent(new Event('statechange')); }),
  });
  return ctx;
}

describe('desktop SoundSystem lifecycle', () => {
  let ctx: ReturnType<typeof fakeContext>;
  let sound: SoundSystem;
  let requested: string[];
  const sample = {length:480,numberOfChannels:1} as AudioBuffer;
  beforeEach(async () => {
    requested = [];
    ctx = fakeContext();
    vi.spyOn(assets, 'getAudioContext').mockReturnValue(ctx as unknown as AudioContext);
    vi.spyOn(assets, 'decodeAudio').mockResolvedValue(sample);
    vi.stubGlobal('fetch', async (url:string) => {
      const file = url.split('/').pop()!;
      if (file in tables) return Response.json(tables[file as keyof typeof tables]);
      requested.push(file);
      return new Response(new Uint8Array([0]));
    });
    vi.stubGlobal('window',new EventTarget());
    vi.stubGlobal('document',{querySelector: () => null});
    sound = (await SoundSystem.create({mobile:false}))!;
  });
  afterEach(() => {
    sound?.dispose();
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });
  const gesture = () => window.dispatchEvent(new Event('pointerdown'));
  const flush = () => new Promise(resolve => setTimeout(resolve, 0));

  it('retries rejected resume and starts queued music only once, including after interruption', async () => {
    vi.spyOn(console,'warn').mockImplementation(() => undefined);
    ctx.resume.mockRejectedValueOnce(new Error('no activation'));
    sound.requestBgm(1,'day',false);
    gesture();
    await flush();
    expect(sound.status.unlocked).toBe(false);
    expect(requested).toEqual([]);
    gesture();
    await flush();
    expect(sound.status.bgmCue).toBe('field');
    ctx.state = 'suspended';
    expect(sound.status.unlocked).toBe(false);
    gesture();
    expect(ctx.resume).toHaveBeenCalledTimes(3);
    expect(sound.status.unlocked).toBe(true);
    expect(ctx.sources).toHaveLength(1);
  });

  it('prepares the looping title menu while blocked and starts it exactly once on entry', async () => {
    sound.playTitle();
    await flush();
    expect(requested).toContain('menu.opus');
    expect(ctx.sources.length).toBe(0);
    gesture();
    await flush();
    expect(ctx.sources).toHaveLength(1);
    expect(ctx.sources[0]).toMatchObject({loop:true,loopStart:1.909,loopEnd:34.777});
    expect(sound.status.bgmCue).toBe('menu');
    expect(requested).not.toContain('overture.opus');
    sound.playTitle();
    gesture();
    await flush();
    expect(ctx.sources).toHaveLength(1);
  });

  it('warms title confirmation once and reuses it immediately on click', async () => {
    sound.playTitle();
    expect(requested).toContain('menu.opus');
    gesture();
    gesture();
    await flush();
    const cache = [...requested];
    expect(cache.filter(f=>f==='se_kettei.opus')).toHaveLength(1);
    expect(cache.filter(f=>f==='se_cursor.opus')).toHaveLength(1);
    expect(await sound.playSe('se_kettei')).not.toBeNull();
    expect(requested).toEqual(cache);
  });

  it('does not launch a codec fallback after page disposal during decode', async () => {
    ctx.state = 'running';
    const warn = vi.spyOn(console,'warn').mockImplementation(() => undefined);
    vi.mocked(assets.decodeAudio).mockRejectedValueOnce(new Error('navigation cancelled'));
    const voice = sound.playSe('se_kettei');
    sound.dispose();
    expect(await voice).toBeNull();
    expect(requested).toEqual(['se_kettei.opus']);
    expect(warn).not.toHaveBeenCalled();
  });

  it('can start on an already running context, stop during decode and replay the same binding', async () => {
    ctx.state = 'running';
    sound.requestBgm(1,'day',false);
    sound.stopBgm();
    await flush();
    expect(requested).toEqual(['field.opus']);
    expect(ctx.sources).toHaveLength(0);
    sound.requestBgm(1,'day',false);
    await flush();
    expect(sound.status.bgmCue).toBe('field');
    expect(ctx.sources).toHaveLength(1);
  });

  it('a skipped throne cannot take the channel back from the tomb or overworld', async () => {
    sound.requestBgmCue(13);
    sound.stopBgm(600);
    sound.requestBgmCue(19);
    gesture();
    await flush();
    expect(sound.status.bgmCue).toBe('tomb');
    expect(requested).toEqual(['tomb.opus']);
    sound.requestBgmCue(13);
    sound.requestBgm(1,'day',false);
    await flush();
    expect(sound.status.bgmCue).toBe('field');
    expect(ctx.sources).toHaveLength(2);
    expect(sound.cueMap!.stageBindings).toHaveLength(1);
  });

  it('skipping a scene cancels pending, decoding and looping cave audio', async () => {
    const start = () => sound.playSe('cave',{kind:'ambience',loop:true});
    await start();
    sound.stopAmbience();
    gesture();
    await flush();
    expect(requested).toEqual([]);
    const first = start();
    sound.stopAmbience();
    await first;
    expect(ctx.sources).toHaveLength(0);
    await start();
    await sound.playSe('confirm');
    sound.stopAmbience();
    expect(ctx.sources[0].stop).toHaveBeenCalledOnce();
    expect(ctx.sources[1].stop).not.toHaveBeenCalled();
    expect(sound.status.voices).toBe(1);
  });

  it('plays alternating feet at the supplied stride and distinguishes jumping from flying', async () => {
    gesture();
    const tick = (grounded:boolean, vy:number|null) => sound.updateWalking(.1,grounded,4,2,.8,vy);
    tick(true,0);
    expect(sound.status.stepsTriggered).toBe(0);
    tick(true,0);
    tick(true,0);
    tick(true,0);
    expect(sound.status.stepsTriggered).toBe(2);
    tick(false,6);
    tick(false,-4);
    tick(true,0);
    tick(false,null);
    tick(true,0);
    await flush();
    expect(requested).toEqual(['right.opus','walk.opus','se_jump.opus','land.opus']);
  });

  it('prepares both feet and dialogue confirmation on unlock without playing them and shares each in-flight request', async () => {
    sound.prepareMovement();
    expect(requested).toEqual([]);
    gesture();
    sound.prepareMovement();
    await sound.playFootstep(2,1);
    await flush();
    const movement=['land.opus','right.opus','se_jump.opus','se_kettei.opus','se_moji_man.opus','walk.opus'];
    expect([...requested].sort()).toEqual([...movement,...melee.map(cue=>cue+'.opus')].sort());
    expect(ctx.sources).toHaveLength(1);
  });

  it('drops stale melee beats, reuses their decoded audio, and preserves spell and defeat tails', async () => {
    gesture();
    const early = melee.map(cue=>sound.playSe(cue));
    const tails = persistent.map(cue=>sound.playSe(cue));
    ctx.currentTime += .121;
    expect(await Promise.all(early)).toEqual(melee.map(()=>null));
    expect((await Promise.all(tails)).every(key=>key!==null)).toBe(true);
    expect(ctx.sources).toHaveLength(persistent.length);
    const retry = melee.map(cue=>sound.playSe(cue));
    ctx.currentTime += .119;
    expect((await Promise.all(retry)).every(key=>key!==null)).toBe(true);
    expect(ctx.sources).toHaveLength(melee.length+persistent.length);
    expect(requested).toHaveLength(melee.length+persistent.length);
  });

  it('drops decoded syllables after changing pages or missing the beat and reuses the cache',async()=>{
    gesture();
    sound.playMessage('se_moji_man');
    sound.playMessage(null);
    await flush();
    expect(ctx.sources).toHaveLength(0);
    sound.playMessage('se_moji_man');
    ctx.currentTime+=.15;
    await flush();
    expect(ctx.sources).toHaveLength(0);
    sound.playMessage('se_moji_man');
    await flush();
    expect(ctx.sources).toHaveLength(1);
    expect(requested).toEqual(['se_moji_man.opus']);
  });

  it('keeps a late footstep in cache without playing it on top of the next one', async () => {
    gesture();
    const step = sound.playFootstep(2,0);
    ctx.currentTime += 0.22;
    expect(await step).toBeNull();
    await sound.playFootstep(2,0);
    expect(requested).toHaveLength(1);
    expect(ctx.sources).toHaveLength(1);
  });

  it('two simultaneous cues retry a shared failed Opus decode once and cache the AAC mirror', async () => {
    vi.spyOn(console,'warn').mockImplementation(() => undefined);
    gesture();
    vi.mocked(assets.decodeAudio).mockRejectedValueOnce(new Error('bad opus'));
    const pair = await Promise.all([sound.playSe('confirm'),sound.playSe('confirm')]);
    expect(pair).toEqual([1,2]);
    await sound.playSe('confirm');
    expect(sound.status.codec).toBe('aac');
    expect(requested).toEqual(['confirm.opus','confirm.m4a']);
  });
});
