/**
 * SoundSystem: the WebAudio runtime for cue_map.json (contract/av/PLAYBACK.md).
 *
 * Responsibilities:
 *  - boot codec probe (Opus vs AAC mirror), per-decode AAC retry;
 *  - one BGM channel with a 600 ms crossfade, loop regions, fade-out profiles;
 *  - SE voice pool (32 desktop / 24 mobile) with per-cue caps;
 *  - footsteps from the block under the player's feet (13 material rows);
 *  - ME jingles that duck BGM + SE instead of overlapping the loop.
 *
 * The actual AudioContext state determines whether playback is possible.
 * Listen before fetching tables, and retry after blocked or interrupted
 * playback. The most recent music/ambience request survives a locked context.
 */
import { DIALOGUE_CUES } from '../game/dialogue-reveal';
import { decodeAudio, getAudioContext } from '../assets/loaders/audio';
import type { AudioCodec, AudioIndex, AudioStream, CueEntry, CueMap, DayPhase } from './cues';
import { parseAudioIndex, parseCueMap, resolveAudioUrl, streamFile } from './cues';
import {
  type ChapterBgmMap,
  type ChapterBgmSelection,
  chapterBgmChannelId,
  parseChapterBgm,
  resolveChapterBgm,
} from './chapter-bgm';
import {
  DEFAULT_CROSSFADE_MS,
  DEFAULT_FADEOUT_MS,
  TIMEZONE_FADE_MS,
  bgmAudible,
  bgmGainAt,
  bgmPlay,
  bgmSettle,
  bgmStop,
  newBgmMix,
  type BgmMix,
} from './bgm';
import { otherCodec, probeOpus, selectCodec } from './codec';
import { combatCues } from './combat-data';
import {
  FOOTSTEP_LAND_ROLE,
  FOOTSTEP_WALK_ROLE,
  FootContacts,
  advanceStep,
  createStepTracker,
  footstepVariant,
  type StepTracker,
} from './footsteps';
import { isMobileRuntime, planVoice, voiceCapFor, type VoiceKind, type VoiceSlot } from './voices';

export interface SoundSystemOptions {
  /** Asset root, default `/assets/`. */
  assetBase?: string;
  /** Directory inside the asset root holding cue_map/index/audio. */
  audioDir?: string;
  mobile?: boolean;
  crossfadeMs?: number;
  fadeoutMs?: number;
}

export interface SoundStatus {
  ready: boolean;
  codec: AudioCodec;
  probed: 'ok' | 'fail' | 'unknown';
  unlocked: boolean;
  contextState: AudioContextState;
  bgmCue: string | null;
  bgmBindingRole: string | null;
  /** True when the last chapter/role request was NO_BGM (silence). */
  bgmSilent: boolean;
  /** Chapter rows loaded from chapter_bgm.json (0 when the table is absent). */
  chapterBgmChapters: number;
  voices: number;
  voiceCap: number;
  stepTravelled: number;
  stepsTriggered: number;
  missingStreams: string[];
}

interface BgmSource {
  source: AudioBufferSourceNode;
  gain: GainNode;
  volume: number;
  cacheKey: string;
}

interface VoiceInstance {
  slot: VoiceSlot;
  source: AudioBufferSourceNode;
  gain: GainNode;
  cacheKey: string;
}

/** ME ids whose SE ducking is skipped (spec §4: 1, 11, 12). */
const ME_KEEPS_SE = new Set([1, 11, 12]);

const SE_CACHE_BYTES = 64 * 1024 * 1024;
const BGM_CACHE_ENTRIES = 3;

// Short player motion / impact cues only. The combat table also contains
// spell effects and long death sequences, which must survive cold decodes.
const MELEE_BEATS = new Set([
  14, 15, 17, 18, 19, 142, 295, 41, // swings, hit sizes, critical, guard
  233, 181, 182, 220,                // shovel, charged slashes, hammer impact
].map(id => combatCues[id]));

type BusName = 'master' | 'bgm' | 'se' | 'me';

export class SoundSystem {
  cueMap: CueMap | null = null;
  index: AudioIndex | null = null;
  /** W11-PACK3 chapter 2-4 role map (null when the table is absent). */
  chapterBgm: ChapterBgmMap | null = null;

  private readonly assetBase: string;
  private readonly audioDir: string;
  private readonly mobile: boolean;
  private readonly crossfadeMs: number;
  private readonly fadeoutMs: number;
  private readonly ctx: AudioContext;
  private readonly master: GainNode;
  private readonly bgmBus: GainNode;
  private readonly seBus: GainNode;
  private readonly meBus: GainNode;
  private readonly baseVolumes: Record<BusName, number> = {
    master: 0.85, bgm: 0.75, se: 0.85, me: 0.8,
  };

  private codec: AudioCodec = 'opus';
  private codecProbe: 'ok' | 'fail' | 'unknown' = 'unknown';
  private ready = false;
  private disposed = false;
  private playingTitle = false;
  private movieActive = false;
  private resuming: Promise<void> | null = null;

  private bgmMix: BgmMix = newBgmMix();
  private readonly bgmSources = new Map<number, BgmSource>();
  private bgmCue: string | null = null;
  private bgmRole: string | null = null;
  private bgmSilent = false;
  private nextKey = 1;
  private bgmSerial = 0;
  private lastBgmKey = '';
  private pendingBgm: (() => Promise<void>) | null = null;
  private pendingAmbience: (() => void) | null = null;
  private ambienceSerial = 0;
  private messageSerial = 0;

  private readonly voices: VoiceInstance[] = [];
  private readonly voiceCap: number;
  private readonly missingStreams = new Set<string>();
  private readonly warned = new Set<string>();

  private readonly buffers = new Map<string, Promise<AudioBuffer>>();
  private readonly decodedBytes = new Map<string, number>();
  private decodedTotal = 0;
  private readonly pinned = new Map<string, number>();

  private step: StepTracker = createStepTracker();
  private readonly contacts = new FootContacts();
  private stepsTriggered = 0;
  private readonly variantCounters = new Map<string, number>();
  private preloadRequested = false;
  private preloaded = false;
  private titlePrepared = false;

  private resumeButton: HTMLButtonElement | null = null;
  private readonly onGesture = (): void => this.unlock();
  private readonly onContextChange = (): void => {
    if (this.resumeButton) this.resumeButton.hidden = this.unlocked || this.disposed;
    if (!this.unlocked) return;
    const music = this.pendingBgm;
    const ambience = this.pendingAmbience;
    this.pendingBgm = null;
    this.pendingAmbience = null;
    if (music) void music();
    ambience?.();
    if (this.playingTitle) this.prepareTitle();
    if (this.preloadRequested && !this.preloaded) void this.warmMovement();
  };
  private readonly onTitleInput = (event: Event): void => {
    const target = event.target;
    if (!(target instanceof Element) || !target.closest('.title-menu button')) return;
    if (event instanceof KeyboardEvent) {
      if (event.key === 'ArrowUp' || event.key === 'ArrowDown') void this.playSe('se_cursor', {volume: 0.55});
    } else {
      void this.playSe('se_kettei', {volume: 0.6});
    }
  };
  private readonly onTitleHide = (event: PageTransitionEvent): void => {
    if (!event.persisted) this.dispose();
  };
  private readonly onMovieChange = (): void => {
    const active = document.querySelector('.opening-video') !== null;
    if (this.movieActive === active) return;
    this.movieActive = active;
    this.rampParam(this.master.gain, active ? 0 : this.baseVolumes.master, active ? 0.05 : 0.25);
  };

  constructor(options: SoundSystemOptions = {}) {
    this.assetBase = options.assetBase ?? '/assets/';
    this.audioDir = options.audioDir ?? 'real/audio/';
    this.mobile = options.mobile ?? isMobileRuntime();
    this.crossfadeMs = options.crossfadeMs ?? DEFAULT_CROSSFADE_MS;
    this.fadeoutMs = options.fadeoutMs ?? DEFAULT_FADEOUT_MS;
    this.voiceCap = voiceCapFor(this.mobile);
    this.ctx = getAudioContext();
    this.master = this.ctx.createGain();
    this.bgmBus = this.ctx.createGain();
    this.seBus = this.ctx.createGain();
    this.meBus = this.ctx.createGain();
    this.master.gain.value = this.baseVolumes.master;
    this.bgmBus.gain.value = this.baseVolumes.bgm;
    this.seBus.gain.value = this.baseVolumes.se;
    this.meBus.gain.value = this.baseVolumes.me;
    this.master.connect(this.ctx.destination);
    this.bgmBus.connect(this.master);
    this.seBus.connect(this.master);
    this.meBus.connect(this.master);
    this.installGestures();
  }

  /**
   * Loads the two tables, probes the codec and installs the gesture unlock.
   * A missing table is not fatal — the system reports `ready: false` and the
   * render loop keeps running (no audio).
   */
  static async create(options: SoundSystemOptions = {}): Promise<SoundSystem | null> {
    let system: SoundSystem | undefined;
    try {
      system = new SoundSystem(options);
      await system.init();
      return system;
    } catch (error) {
      system?.dispose();
      console.warn('[audio] real/audio tables unavailable; running silent', error);
      return null;
    }
  }

  private async init(): Promise<void> {
    const dir = this.audioBase();
    const [cueData, indexData] = await Promise.all([
      fetchJson(`${dir}cue_map.json`),
      fetchJson(`${dir}index.json`),
    ]);
    this.cueMap = parseCueMap(cueData);
    this.index = parseAudioIndex(indexData);
    // W11-PACK3 chapter role map: optional so a pre-W11 payload still boots
    // (chapters 2-4 then fall back to the cue_map bindings and stay silent
    // until their streams exist).
    try {
      this.chapterBgm = parseChapterBgm(await fetchJson(`${dir}chapter_bgm.json`));
    } catch {
      this.chapterBgm = null;
    }
    await this.probeCodec();
    this.ready = true;
  }

  showResumePrompt():void {
    if (!this.resumeButton && !this.disposed) {
      // Starting a new page from the title can lose user activation. Give
      // blocked playback a visible recovery path without advancing dialogue.
      const prompt = document.createElement('button');
      prompt.type = 'button';
      prompt.className = 'audio-resume';
      prompt.textContent = '开启声音';
      prompt.hidden = this.unlocked;
      prompt.onclick = () => this.unlock();
      document.body.append(prompt);
      this.resumeButton = prompt;
    }
  }

  get status(): SoundStatus {
    return {
      ready: this.ready,
      codec: this.codec,
      probed: this.codecProbe,
      unlocked: this.unlocked,
      contextState: this.ctx.state,
      bgmCue: this.bgmCue,
      bgmBindingRole: this.bgmRole,
      bgmSilent: this.bgmSilent,
      chapterBgmChapters: this.chapterBgm?.chapters.size ?? 0,
      voices: this.voices.length,
      voiceCap: this.voiceCap,
      stepTravelled: this.step.travelled,
      stepsTriggered: this.stepsTriggered,
      missingStreams: [...this.missingStreams],
    };
  }

  get isReady(): boolean {
    return this.ready;
  }

  private get unlocked(): boolean {
    return !this.disposed && this.ctx.state === 'running';
  }

  /** UIAgentTitle.InitializeTitleMenu (0x6EC5C0) -> UISoundManager.PlayBGM(14).
   * The intro overture (20) ends once. The menu has its own repeating cue. */
  playTitle(): void {
    if (!this.ready || this.disposed || this.playingTitle) return;
    this.playingTitle = true;
    this.prepareTitle();
    window.addEventListener('click', this.onTitleInput, true);
    window.addEventListener('keydown', this.onTitleInput, true);
    window.addEventListener('pagehide', this.onTitleHide);
    const cue = this.cueMap?.bgm(14);
    const stream = cue?.file ? this.index?.streams.get(cue.file) : undefined;
    if (cue && stream) {
      // decodeAudioData is available even when the context cannot play yet.
      if (!this.unlocked) void this.loadEntryBuffer(cue, stream);
      this.queueBgm('title', serial => this.startBgm(cue, stream, 'title', 14, serial));
    } else {
      this.warnMessage('title-missing','[audio] title menu cue 14 missing from local pack');
    }
  }

  /**
   * BGM for the loaded world. `rowId` is the StageBGMAsset row derived from the
   * level; `chapter` (when known) selects the W11 chapter_bgm role map, which
   * takes precedence over the cue_map bindings for chapters 2-4.
   * Re-requests are cheap: the last (row, phase, town, chapter) wins.
   */
  requestBgm(rowId: number, phase: DayPhase, town: boolean, chapter: number | null = null): void {
    const key = `${rowId}|${phase}|${town}|${chapter ?? '-'}`;
    this.queueBgm(key, serial => this.applyBgm({ rowId, phase, town, chapter, serial }));
  }

  /** Direct BGMAsset id, e.g. a CUT_PLAY_BGM or PlayEventBGM command.
   * Share the world channel's pending gesture and decoder generation. */
  requestBgmCue(id: number): void {
    if (id === 0 || id === 26) { this.stopBgm(this.crossfadeMs); return; }
    const cue = this.cueMap?.bgm(id);
    if (!cue || !cue.file || !this.index) return;
    const stream = this.index.streams.get(cue.file)
      ?? Array.from(this.index.streams.values()).find(entry => cue.cueName && entry.cueName === cue.cueName);
    if (!stream) { this.missingStreams.add(cue.file); return; }
    this.queueBgm(`cue|${id}`, serial => this.startBgm(cue, stream, 'event', id, serial));
  }

  private queueBgm(key: string, start: (serial: number) => Promise<void>): void {
    if (!this.ready || this.disposed || key === this.lastBgmKey) return;
    this.lastBgmKey = key;
    const serial = ++this.bgmSerial;
    this.pendingBgm = () => start(serial);
    this.onContextChange();
  }

  stopBgm(fadeMs: number = this.fadeoutMs): void {
    this.bgmSerial++;
    this.lastBgmKey = '';
    this.pendingBgm = null;
    const plan = bgmStop(this.bgmMix, this.nowMs(), fadeMs);
    this.bgmMix = plan.mix;
    for (const key of plan.stopKeys) this.stopBgmSource(key);
    this.applyBgmGains();
    this.bgmCue = null;
    this.bgmRole = null;
    this.bgmSilent = false;
  }

  /**
   * Plays an SE/voice cue by ACB name. Returns a voice key or null when denied
   * (locked context, unshipped cue, per-cue cap, no free voice).
   */
  async playSe(cue: string, opts: {
    volume?: number;
    kind?: VoiceKind;
    variantIndex?: number;
    loop?: boolean;
  } = {}): Promise<number | null> {
    if (this.disposed || this.cueMap === null) return null;
    if (!this.unlocked && opts.kind === 'ambience') {
      this.pendingAmbience = () => { void this.playSe(cue, opts); };
      return null;
    }
    // A menu confirmation may arrive in the same input event as resume().
    if (!this.unlocked && this.resuming) await this.resuming;
    if (!this.unlocked) return null;
    const entry = this.cueMap.entry(cue);
    if (entry === undefined) return null;
    const kind: VoiceKind = opts.kind
      ?? (entry.kind === 'footstep' ? 'footstep' : entry.kind === 'voice' ? 'voice' : 'other');
    return this.playEntry(entry, {
      volume: opts.volume ?? 1,
      kind,
      variantIndex: opts.variantIndex ?? this.nextVariant(entry),
      loop: opts.loop === true,
    });
  }

  /** Cancel late decodes when a page changes. Let the short release tail of
   * already audible syllables decay, avoiding a hard click. */
  playMessage(cue:string|null):void {
    this.messageSerial++;
    if (cue) void this.playSe(cue,{volume:.65});
  }

  /** Cancel pending loads as well as the scene's already audible sources. */
  stopAmbience(): void {
    this.ambienceSerial++;
    this.pendingAmbience = null;
    for (let i = this.voices.length - 1; i >= 0; i--) {
      if (this.voices[i].slot.kind === 'ambience') this.stopVoice(i);
    }
  }

  // Confirmation navigates immediately. Fetching on click races pagehide.
  private prepareTitle(): void {
    if (!this.cueMap || this.titlePrepared) return;
    this.titlePrepared = true;
    for (const name of ['se_kettei', 'se_cursor']) {
      const cue = this.cueMap.entry(name);
      if (cue) void this.loadEntryBuffer(cue);
    }
  }

  /** Prepare movement and melee sounds on entry into gameplay. Defer
   * network requests until audio is unlocked, never issue them at title. */
  prepareMovement(): void {
    this.preloadRequested = true;
    if (this.unlocked && !this.preloaded) void this.warmMovement();
  }

  private async warmMovement(): Promise<void> {
    if (!this.index || !this.cueMap || this.disposed) return;
    this.preloaded = true;
    const cues = [...DIALOGUE_CUES,'se_kettei','se_jump','se_item_pickup','se_Item']
      .map(cue=>this.cueMap!.entry(cue));
    for (const material of [2,1,5,7]) {
      cues.push(this.cueMap.footstep(material, FOOTSTEP_WALK_ROLE), this.cueMap.footstep(material, FOOTSTEP_LAND_ROLE));
    }
    for (const cue of MELEE_BEATS) cues.push(this.cueMap.entry(cue));
    const pending = new Map<string,CueEntry>();
    for (const cue of cues) {
      if (!cue) continue;
      if (cue.file) pending.set(cue.file, cue);
      for (const variant of cue.variants) pending.set(variant.file, cue);
    }
    // Share the regular promise cache so an input during warmup cannot
    // cause a duplicate fetch. Limit background decoding to two at once.
    const files = [...pending.entries()];
    while (files.length && !this.disposed) {
      await Promise.all(files.splice(0,2).map(([file,cue]) => {
        const stream = this.index?.streams.get(file);
        return stream ? this.loadEntryBuffer(cue, stream) : null;
      }));
    }
  }

  /** Footstep from a `FootstepsAsset` material row + left/right parity. */
  playFootstep(material: number, parity: 0 | 1, volume = 0.7): Promise<number | null> {
    if (this.cueMap === null) return Promise.resolve(null);
    const entry = this.cueMap.footstep(material, FOOTSTEP_WALK_ROLE);
    if (entry === undefined || entry.cueName === null) return Promise.resolve(null);
    return this.playSe(entry.cueName, {
      kind: 'footstep',
      variantIndex: footstepVariant(parity, entry.variants.length),
      volume,
    });
  }

  /**
   * Step pacing: call once per simulation tick with the horizontal speed and
   * the `FootstepsAsset` material derived from the block under the feet.
   */
  updateWalking(
    dtSeconds: number, walking: boolean, speed: number, material: number,
    stepLength?: number, vertical: number | null = null,
    contact?: number, paused = false,
  ): void {
    const event = this.contacts.update(dtSeconds, walking, vertical, paused);
    if (event.jump) void this.playSe('se_jump', {volume: 0.75});
    if (event.land) {
      const cue = this.cueMap?.footstep(material, FOOTSTEP_LAND_ROLE)?.cueName;
      if (cue) void this.playSe(cue, {kind: 'footstep', volume: 0.8});
    }
    if (!event.stride) {
      this.step = createStepTracker();
      return;
    }
    const advance = advanceStep(this.step, dtSeconds, speed, stepLength, contact);
    this.step = advance.tracker;
    if (advance.step) {
      this.stepsTriggered++;
      void this.playFootstep(material, advance.tracker.parity);
    }
  }

  /** ME jingle: ducks BGM and (for non-special ids) SE, then restores. */
  async playMe(id: number, volume = 0.9): Promise<boolean> {
    if (!this.unlocked || this.cueMap === null) return false;
    const entry = this.cueMap.me(id);
    if (entry === undefined) return false;
    const loaded = await this.loadEntryBuffer(entry);
    if (loaded === null) return false;
    const now = this.nowSeconds();
    const bgmTarget = this.baseVolumes.bgm;
    const seTarget = this.baseVolumes.se;
    this.rampParam(this.bgmBus.gain, 0, 0.5, now);
    if (!ME_KEEPS_SE.has(id)) this.rampParam(this.seBus.gain, seTarget * 0.3, 0.5, now);
    const source = this.ctx.createBufferSource();
    source.buffer = loaded.buffer;
    const gain = this.ctx.createGain();
    gain.gain.value = Math.max(0, Math.min(1, volume));
    source.connect(gain).connect(this.meBus);
    source.start(now);
    source.onended = () => {
      const end = this.nowSeconds();
      this.rampParam(this.bgmBus.gain, bgmTarget, 0.5, end);
      this.rampParam(this.seBus.gain, seTarget, 0.5, end);
      gain.disconnect();
    };
    return true;
  }

  setVolume(bus: BusName, value: number, fadeMs = 200): void {
    const clamped = Math.max(0, Math.min(1, value));
    this.baseVolumes[bus] = clamped;
    if (bus === 'master' && this.movieActive) return;
    const node = bus === 'master' ? this.master : bus === 'bgm' ? this.bgmBus : bus === 'se' ? this.seBus : this.meBus;
    this.rampParam(node.gain, clamped, fadeMs / 1000, this.nowSeconds());
  }

  /** Per-frame housekeeping: settle the BGM mixer and prune finished voices. */
  update(): void {
    if (!this.ready) return;
    const now = this.nowMs();
    const settled = bgmSettle(this.bgmMix, now);
    this.bgmMix = settled.mix;
    for (const key of settled.endedKeys) this.stopBgmSource(key);
    if (this.bgmCue !== null && !bgmAudible(this.bgmMix, now) && !this.bgmMix.channels.some((channel) => channel.to === 1)) {
      this.bgmCue = null;
    }
  }

  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    this.ready = false;
    this.bgmSerial++;
    this.pendingBgm = null;
    this.pendingAmbience = null;
    this.removeGestures();
    this.resumeButton?.remove();
    this.resumeButton = null;
    for (const key of [...this.bgmSources.keys()]) this.stopBgmSource(key);
    for (const voice of this.voices) {
      try { voice.source.stop(); } catch { /* already stopped */ }
      voice.source.disconnect();
      voice.gain.disconnect();
    }
    this.voices.length = 0;
    this.buffers.clear();
    this.decodedBytes.clear();
    this.decodedTotal = 0;
    this.master.disconnect();
    this.bgmBus.disconnect();
    this.seBus.disconnect();
    this.meBus.disconnect();
  }

  // -------------------------------------------------------------------------
  // construction / probes
  // -------------------------------------------------------------------------

  private audioBase(): string {
    const base = this.assetBase.endsWith('/') ? this.assetBase : `${this.assetBase}/`;
    const dir = this.audioDir.endsWith('/') ? this.audioDir : `${this.audioDir}/`;
    return base + dir;
  }

  private async probeCodec(): Promise<void> {
    const probe = this.index?.probe;
    if (probe === null || probe === undefined || this.index === null) {
      this.codec = 'opus';
      this.codecProbe = 'unknown';
      return;
    }
    try {
      const bytes = await this.fetchBytes(resolveAudioUrl(this.assetBase, this.index.base, probe.opus));
      const ok = await probeOpus(this.ctx, bytes.slice().buffer as ArrayBuffer);
      this.codec = selectCodec(ok ? 'ok' : 'fail');
      this.codecProbe = ok ? 'ok' : 'fail';
    } catch {
      // No probe bytes: keep Opus and rely on the per-decode AAC retry.
      this.codec = 'opus';
      this.codecProbe = 'unknown';
    }
  }

  private installGestures(): void {
    this.ctx.addEventListener('statechange', this.onContextChange);
    if (typeof window === 'undefined') return;
    window.addEventListener('pointerdown', this.onGesture, { capture: true });
    window.addEventListener('keydown', this.onGesture, { capture: true });
    window.addEventListener('click', this.onGesture, { capture: true });
    window.addEventListener('dqb-opening-change', this.onMovieChange);
    this.onMovieChange();
    if (navigator.userActivation?.hasBeenActive) this.unlock();
  }

  private removeGestures(): void {
    this.ctx.removeEventListener('statechange', this.onContextChange);
    if (typeof window === 'undefined') return;
    window.removeEventListener('pointerdown', this.onGesture, { capture: true });
    window.removeEventListener('keydown', this.onGesture, { capture: true });
    window.removeEventListener('click', this.onGesture, { capture: true });
    window.removeEventListener('dqb-opening-change', this.onMovieChange);
    window.removeEventListener('click', this.onTitleInput, true);
    window.removeEventListener('keydown', this.onTitleInput, true);
    window.removeEventListener('pagehide', this.onTitleHide);
  }

  /** Retry on every gesture until the browser actually reports running. */
  unlock(): void {
    if (this.disposed || this.ctx.state === 'closed') return;
    if (this.unlocked) {
      this.onContextChange();
      return;
    }
    const attempt = this.ctx.resume().then(this.onContextChange, () => {
      this.warnMessage('resume', '[audio] playback blocked, retrying on the next gesture');
    });
    this.resuming = attempt;
    void attempt.then(() => {
      if (this.resuming === attempt) this.resuming = null;
    });
  }

  // -------------------------------------------------------------------------
  // BGM
  // -------------------------------------------------------------------------

  private async applyBgm(
    intent: { rowId: number; phase: DayPhase; town: boolean; chapter: number | null; serial: number },
  ): Promise<void> {
    if (this.cueMap === null || this.index === null) return;
    if (intent.serial !== this.bgmSerial) return; // superseded while decoding

    // W11 chapter role map first: an explicit `NO_BGM` role means silence
    // (contract/av/README §11), never a cue_map fallback.
    if (intent.chapter !== null && this.chapterBgm !== null) {
      const selection = resolveChapterBgm(this.chapterBgm, intent.chapter, intent.phase, intent.town);
      if (selection !== null) {
        await this.applyChapterBgm(selection, intent.serial);
        return;
      }
    }

    const intents = this.cueMap.bgmIntents(intent.rowId, intent.phase, intent.town);
    if (intents.length === 0) {
      this.warnMessage(`bgm-binding-${intent.rowId}`, `[audio] no StageBGMAsset binding row ${intent.rowId}`);
      return;
    }
    let chosen: { cue: CueEntry; stream: AudioStream; role: string } | null = null;
    let silence = false;
    let silenceRole: string | null = null;
    for (const candidate of intents) {
      if (candidate.file === null) { silence = true; silenceRole = candidate.role; break; }
      const stream = this.index.streams.get(candidate.file);
      if (stream === undefined) {
        this.missingStreams.add(candidate.file);
        continue;
      }
      const cue = this.cueMap.bgm(candidate.bgmId);
      if (cue === undefined) continue;
      chosen = { cue, stream, role: candidate.role };
      break;
    }
    if (chosen === null) {
      if (silence) this.fadeToSilence(silenceRole);
      else this.warnMessage(`bgm-missing-${intent.rowId}`, `[audio] no shipped BGM stream for binding row ${intent.rowId}; staying silent`);
      return;
    }
    await this.startBgm(chosen.cue, chosen.stream, chosen.role, chosen.cue.rowId as number, intent.serial);
  }

  /** Starts a resolved chapter_bgm role (silence fades the current cue out). */
  private async applyChapterBgm(selection: ChapterBgmSelection, serial: number): Promise<void> {
    if (serial !== this.bgmSerial) return;
    if (selection.silence) {
      this.bgmRole = selection.role;
      this.fadeToSilence(selection.role);
      return;
    }
    if (selection.file === null) {
      this.bgmRole = selection.role;
      this.fadeToSilence(selection.role);
      return;
    }
    const stream = this.chapterStream(selection);
    if (stream === undefined) {
      this.missingStreams.add(selection.file);
      this.warnMessage(
        `bgm-chapter-missing-${selection.chapter}-${selection.role}`,
        `[audio] chapter ${selection.chapter} ${selection.role}: stream ${selection.file} is not shipped; staying silent`,
      );
      this.bgmRole = selection.role;
      this.fadeToSilence(selection.role);
      return;
    }
    const id = chapterBgmChannelId(selection.chapter, selection.role);
   
    // Reuse the cue_map row when present so loop points/name stay authoritative.
    const cue = (selection.cueName === null ? undefined : this.cueMap?.entry(selection.cueName)) ?? {
      table: 'BGMAsset',
      rowId: id,
      name: null,
      kind: 'bgm' as const,
      cueName: selection.cueName,
      cueId: 0,
      streamIndex: null,
      file: selection.file,
      durationMs: selection.durationMs,
      loop: selection.loop,
      loopStartMs: null,
      loopEndMs: null,
      playMode: 'single' as const,
      variants: [],
      role: selection.role,
    };
    await this.startBgm(cue, stream, selection.role, id, serial);
  }

  private async startBgm(cue: CueEntry, stream: AudioStream, role: string, id: number, serial: number): Promise<void> {
    if (this.bgmCue === cue.cueName && this.bgmMix.channels.some((channel) => channel.to === 1)) {
      this.bgmRole = role;
      return;
    }
    const loaded = await this.loadEntryBuffer(cue, stream);
    if (loaded === null) return;
    if (serial !== this.bgmSerial) return;

    const now = this.nowMs();
    const key = this.nextKey++;
    const plan = bgmPlay(this.bgmMix, id, now, key, this.crossfadeMs);
    this.bgmMix = plan.mix;
    for (const stopKey of plan.stopKeys) this.stopBgmSource(stopKey);
    if (plan.startKey === null) return;

    const ctxNow = this.nowSeconds();
    const source = this.ctx.createBufferSource();
    source.buffer = loaded.buffer;
    this.applyLoop(source, cue);
    const gain = this.ctx.createGain();
    gain.gain.value = 0;
    source.connect(gain).connect(this.bgmBus);
    source.start(ctxNow);
    source.onended = () => {
      this.stopBgmSource(key, false);
      const current = this.bgmMix.channels.some(channel => channel.key === key && channel.to === 1);
      this.bgmMix = { channels: this.bgmMix.channels.filter(channel => channel.key !== key) };
      if (current) this.bgmCue = null;
    };
    this.bgmSources.set(key, { source, gain, volume:cue.volume ?? 1, cacheKey: loaded.cacheKey });
    this.pin(loaded.cacheKey);
    this.bgmCue = cue.cueName;
    this.bgmRole = role;
    this.bgmSilent = false;
    this.applyBgmGains();
  }

  /** Resolves a chapter_bgm file against the shipped audio index. */
  private chapterStream(selection: ChapterBgmSelection): AudioStream | undefined {
    if (this.index === null || selection.file === null) return undefined;
    const direct = this.index.streams.get(selection.file);
    if (direct !== undefined) return direct;
    const name = selection.file.split('/').pop() ?? '';
    const av = `av/audio/${name}`;
    const byAv = this.index.streams.get(av);
    if (byAv !== undefined) return byAv;
    if (selection.cueName === null) return undefined;
    for (const stream of this.index.streams.values()) {
      if (stream.cueName === selection.cueName) return stream;
    }
    return undefined;
  }

  private applyBgmGains(atMs: number = this.nowMs()): void {
    const ctxNow = this.nowSeconds();
    for (const channel of this.bgmMix.channels) {
      const entry = this.bgmSources.get(channel.key);
      if (entry === undefined) continue;
      const param = entry.gain.gain;
      param.cancelScheduledValues(ctxNow);
      param.setValueAtTime(entry.volume*bgmGainAt(channel, atMs), ctxNow);
      param.linearRampToValueAtTime(entry.volume*channel.to, ctxNow + Math.max(0, (channel.start + channel.duration - atMs) / 1000));
      if (channel.to === 0) {
        try {
          entry.source.stop(ctxNow + Math.max(0, (channel.start + channel.duration - atMs) / 1000) + 0.05);
        } catch { /* not started */ }
      }
    }
  }

  private fadeToSilence(role: string | null = null): void {
    const profile = this.cueMap?.fadeProfile(2);
    const fadeMs = profile !== undefined && profile.fadeDuration > 0
      ? profile.fadeDuration * 1000
      : TIMEZONE_FADE_MS;
    const plan = bgmStop(this.bgmMix, this.nowMs(), fadeMs);
    this.bgmMix = plan.mix;
    for (const key of plan.stopKeys) this.stopBgmSource(key);
    this.applyBgmGains();
    this.bgmCue = null;
    this.bgmRole = role;
    this.bgmSilent = true;
  }

  private applyLoop(source: AudioBufferSourceNode, cue: CueEntry): void {
    if (cue.loop !== true) return;
    source.loop = true;
    if (cue.loopStartMs !== null) source.loopStart = Math.max(0, cue.loopStartMs / 1000);
    if (cue.loopEndMs !== null) source.loopEnd = cue.loopEndMs / 1000;
  }

  private stopBgmSource(key: number, stop: boolean = true): void {
    const entry = this.bgmSources.get(key);
    if (entry === undefined) return;
    if (stop) {
      try { entry.source.stop(); } catch { /* already stopped */ }
    }
    entry.source.disconnect();
    entry.gain.disconnect();
    this.bgmSources.delete(key);
    this.unpin(entry.cacheKey);
  }

  // -------------------------------------------------------------------------
  // SE voices
  // -------------------------------------------------------------------------

  private async playEntry(entry: CueEntry, opts: {
    volume: number;
    kind: VoiceKind;
    variantIndex: number;
    loop: boolean;
  }): Promise<number | null> {
    if (this.index === null) return null;
    const variant = entry.playMode === 'select' && entry.variants.length > 0
      ? entry.variants[opts.variantIndex % entry.variants.length]
      : null;
    const sourceFile = variant?.file ?? entry.file;
    if (sourceFile === null || sourceFile.length === 0) return null;
    // Some older local subsets only shipped the first left/right variant.
    const stream = this.index.streams.get(sourceFile)
      ?? (entry.file && entry.playMode === 'select' ? this.index.streams.get(entry.file) : undefined);
    if (stream === undefined) {
      this.missingStreams.add(sourceFile);
      return null;
    }

    const cueName = entry.cueName ?? '';
    if (!planVoice(this.voices.map((voice) => voice.slot), cueName, opts.kind, this.voiceCap).allowed) {
      return null;
    }

    const ambienceSerial = this.ambienceSerial;
    const messageSerial=this.messageSerial;
    const requestedAt = this.nowMs();
    const loaded = await this.loadEntryBuffer(entry, stream);
    if (loaded === null || !this.unlocked) return null;
    // A delayed step or melee impact must not play on the next beat.
    // The decoded buffer is still cached for subsequent events.
    const transient = opts.kind === 'footstep' || cueName === 'se_jump' || MELEE_BEATS.has(cueName);
    if (transient && this.nowMs() - requestedAt > 120) return null;
    if (opts.kind === 'ambience' && ambienceSerial !== this.ambienceSerial) return null;
    if (cueName.startsWith('se_moji_') &&
      (messageSerial!==this.messageSerial || this.nowMs()-requestedAt>110)) return null;

    const decision = planVoice(this.voices.map((voice) => voice.slot), cueName, opts.kind, this.voiceCap);
    if (!decision.allowed) return null;
    if (decision.steal !== null) this.stopVoice(decision.steal);

    const now = this.nowSeconds();
    const source = this.ctx.createBufferSource();
    source.buffer = loaded.buffer;
    if (opts.loop) {
      source.loop = true;
      const points = variant ?? entry;
      if (points.loopStartMs !== null) source.loopStart = points.loopStartMs / 1000;
      if (points.loopEndMs !== null) source.loopEnd = points.loopEndMs / 1000;
    }
    const gain = this.ctx.createGain();
    gain.gain.value = Math.max(0, Math.min(1, opts.volume));
    source.connect(gain).connect(this.seBus);
    source.start(now);

    const key = this.nextKey++;
    const slot: VoiceSlot = { cue: cueName, kind: opts.kind, startedAt: this.nowMs(), key };
    const instance: VoiceInstance = { slot, source, gain, cacheKey: loaded.cacheKey };
    source.onended = () => this.releaseVoice(instance);
    this.voices.push(instance);
    this.pin(loaded.cacheKey);
    return key;
  }

  private stopVoice(index: number): void {
    const voice = this.voices[index];
    if (voice === undefined) return;
    this.releaseVoice(voice);
    try { voice.source.stop(); } catch { /* already ended */ }
  }

  private releaseVoice(instance: VoiceInstance): void {
    const index = this.voices.indexOf(instance);
    if (index < 0) return;
    this.voices.splice(index, 1);
    instance.source.disconnect();
    instance.gain.disconnect();
    this.unpin(instance.cacheKey);
  }

  private nextVariant(entry: CueEntry): number {
    if (entry.playMode !== 'select' || entry.variants.length === 0) return 0;
    const name = entry.cueName ?? '';
    const count = this.variantCounters.get(name) ?? 0;
    this.variantCounters.set(name, (count + 1) % entry.variants.length);
    return count % entry.variants.length;
  }

  // -------------------------------------------------------------------------
  // decode + caches
  // -------------------------------------------------------------------------

  private async loadEntryBuffer(
    entry: CueEntry,
    stream?: AudioStream,
  ): Promise<{ buffer: AudioBuffer; cacheKey: string } | null> {
    if (this.index === null) return null;
    const sourceFile = stream?.source ?? entry.file;
    if (sourceFile === null || sourceFile.length === 0) return null;
    const resolved = stream ?? this.index.streams.get(sourceFile);
    if (resolved === undefined) {
      this.missingStreams.add(sourceFile);
      return null;
    }
    const codec = this.codec;
    const cacheKey = `${codec}|${resolved.source}`;
    try {
      const buffer = await this.decodeFile(streamFile(resolved, codec), cacheKey);
      return { buffer, cacheKey };
    } catch (primaryError) {
      if (this.disposed || (primaryError instanceof Error && primaryError.name === 'AbortError')) return null;
      const mirror = otherCodec(resolved.opus, resolved.aac, codec);
      if (!mirror) {
        console.warn(`[audio] decode failed for ${resolved.source}`, primaryError);
        return null;
      }
      const fallback = codec === 'opus' ? 'aac' : 'opus';
      const mirrorKey = `${fallback}|${resolved.source}`;
      this.warnMessage(cacheKey, `[audio] ${codec} failed for ${resolved.source}; retrying ${fallback}`);
      try {
        const buffer = await this.decodeFile(mirror, mirrorKey);
        if (this.codec === codec) this.codec = fallback;
        return {buffer, cacheKey: mirrorKey};
      } catch (error) {
        if (this.disposed) return null;
        console.warn(`[audio] decode failed for both codecs of ${resolved.source}`, error);
        return null;
      }
    }
  }

  private async decodeFile(file: string, cacheKey: string): Promise<AudioBuffer> {
    const cached = this.buffers.get(cacheKey);
    if (cached) return cached;
    const url = resolveAudioUrl(this.assetBase, this.index?.base ?? 'real/audio/', file);
    const promise = (async () => {
      const bytes = await this.fetchBytes(url);
      const buffer = await decodeAudio(bytes, url);
      if (!this.disposed) this.noteDecoded(cacheKey, buffer);
      return buffer;
    })();
    this.buffers.set(cacheKey, promise);
    try {
      return await promise;
    } catch (error) {
      this.buffers.delete(cacheKey);
      throw error;
    }
  }

  private noteDecoded(cacheKey: string, buffer: AudioBuffer): void {
    if (this.decodedBytes.has(cacheKey)) return;
    const bytes = buffer.length * buffer.numberOfChannels * 4;
    this.decodedBytes.set(cacheKey, bytes);
    // Long tracks can each exceed the entire effects cache. Count music
    // separately so crossfades never evict the player's next footstep.
    if (!cacheKey.includes('|av/audio/bgm_')) this.decodedTotal += bytes;
    this.evict(cacheKey);
  }

  private evict(protect: string): void {
    if (this.decodedTotal > SE_CACHE_BYTES) {
      for (const [key, bytes] of this.decodedBytes) {
        if (this.decodedTotal <= SE_CACHE_BYTES * 0.75) break;
        if (key.includes('|av/audio/bgm_') || key === protect || this.pinned.has(key)) continue;
        this.buffers.delete(key);
        this.decodedBytes.delete(key);
        this.decodedTotal -= bytes;
      }
    }
    // Keep only the most recent BGM buffers beyond the pinned/active ones.
    let bgmKeys = 0;
    for (const key of [...this.decodedBytes.keys()].reverse()) {
      if (!key.includes('|av/audio/bgm_')) continue;
      bgmKeys++;
      if (bgmKeys <= BGM_CACHE_ENTRIES || this.pinned.has(key) || key === protect) continue;
      this.buffers.delete(key);
      this.decodedBytes.delete(key);
    }
  }

  private pin(cacheKey: string): void {
    this.pinned.set(cacheKey, (this.pinned.get(cacheKey) ?? 0) + 1);
  }

  private unpin(cacheKey: string): void {
    const count = this.pinned.get(cacheKey) ?? 0;
    if (count > 1) this.pinned.set(cacheKey, count - 1);
    else this.pinned.delete(cacheKey);
  }

  private async fetchBytes(url: string): Promise<Uint8Array> {
    const response = await fetch(url, {cache:'no-cache'});
    if (!response.ok) throw new Error(`audio fetch ${url}: HTTP ${response.status}`);
    return new Uint8Array(await response.arrayBuffer());
  }

  // -------------------------------------------------------------------------
  // misc
  // -------------------------------------------------------------------------

  private rampParam(param: AudioParam, target: number, seconds: number, atSeconds = this.nowSeconds()): void {
    param.cancelScheduledValues(atSeconds);
    param.setValueAtTime(param.value, atSeconds);
    param.linearRampToValueAtTime(target, atSeconds + Math.max(0.01, seconds));
  }

  private warnMessage(key: string, message: string): void {
    if (this.warned.has(key)) return;
    this.warned.add(key);
    console.warn(message);
  }

  private nowMs(): number {
    return this.ctx.currentTime * 1000;
  }

  private nowSeconds(): number {
    return this.ctx.currentTime;
  }
}

async function fetchJson(url: string): Promise<unknown> {
  const response = await fetch(url);
  if (!response.ok) throw new Error(`JSON fetch ${url}: HTTP ${response.status}`);
  return response.json();
}
