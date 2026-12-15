import type { DayPhase } from './cues';
import type { SoundSystem } from './system';

export interface MusicArea {
  row: number;
  town: boolean;
  chapter: number | null;
}

type Diorama = {level: string | null; label: string | null};

/** StageBGMAsset 7 is the Free Craft hub, 8..11 the hunting grounds.
 * Several treasure rooms reuse the same level, so only trust unambiguous
 * DioramaAsset labels or the destination end of a numbered travel gate. */
export function musicArea(
  chapter: number, level: string | null, row: number, town: boolean,
  townLevel?: string | null, dioramas: readonly Diorama[] = [],
): MusicArea {
  if (chapter === 5 && level !== null) {
    const labels = new Set(dioramas.filter(d => d.level === level)
      .map(d => /^狩場([1-4])_/.exec(d.label ?? '')?.[1]));
    const gate = /^freecraft_0([1-4])_travelgate$/.exec(level);
    const hunt = gate?.[1] ?? (labels.size === 1 ? [...labels][0] : null);
    const home = level === (townLevel ?? 'freecraft_town_center');
    return { row: hunt ? 7 + Number(hunt) : 7, town: home, chapter: null };
  }
  const story = chapter >= 1 && chapter <= 4;
  return { row, town: story && townLevel && level ? level === townLevel : town, chapter: story ? chapter : null };
}

type Channel = Pick<SoundSystem, 'requestBgm' | 'requestBgmCue' | 'stopBgm' | 'stopAmbience' | 'playSe' | 'cueMap'>;

/** The tutorial's event music survives dialogue boxes and clock changes.
 * 0x514DE0 case 4 starts cue 0x13. Case 0x3f stops it when event 14168
 * begins. The cave environment is started separately, by scene row 14013. */
export class SceneAudio {
  private cave = false;
  private exiting = false;
  constructor(private readonly audio: Channel | null, private readonly area: MusicArea) {}

  setArea(next:MusicArea):void {Object.assign(this.area,next);}

  ambience(): void {
    if (this.cave) return;
    this.cave = true;
    void this.audio?.playSe('se_evbg_cave', {volume: 0.4, kind: 'ambience', loop: true});
  }

  exit(): void {
    if (this.exiting) return;
    this.exiting = true;
    this.audio?.stopBgm(1000);
  }

  leave(): void {
    if (this.cave) this.audio?.stopAmbience();
    this.cave = this.exiting = false;
  }

  world(tutorial: number, phase: DayPhase, maxTown: boolean, waveBgm = 0, founded = true): void {
    const audio = this.audio;
    if (!audio || this.exiting || tutorial === 14011) return;
    if (tutorial >= 14051 && tutorial <= 14168) {
      this.ambience();
      audio.requestBgmCue(19);
      return;
    }
    if (waveBgm > 0) {
      audio.requestBgmCue(waveBgm);
      return;
    }
    const {row, chapter} = this.area;
    const town = this.area.town && founded;
    if (maxTown && town && chapter) {
      const role = phase === 'night' ? '_TownLvMaxNightBGM' : '_TownLvMaxDaytimeBGM';
      const cue = audio.cueMap?.binding(row)?.bindings[role]?.bgmId;
      if (cue && cue !== 26) {
        audio.requestBgmCue(cue);
        return;
      }
    }
    audio.requestBgm(row, phase, town, chapter);
  }
}
