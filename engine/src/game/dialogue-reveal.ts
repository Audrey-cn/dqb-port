// TextBox.Sounds in the supplied desktop build. 2 is "Unknown", not an age check.
export type DialogueSound = 0 | 1 | 2 | 127;

// Indexed by TextBox.Sounds (SE 3/2/4 and 596/595/597).
const normal = ['se_moji_man', 'se_moji_woman', 'se_moji_old'] as const;
const fast = ['se_moji_man_skip', 'se_moji_woman_skip', 'se_moji_old_skip'] as const;
export const DIALOGUE_CUES: readonly string[] = [...normal, ...fast];

// DioramaActor._Sex and TownNpc._SexType, keyed by the actual actor id.
const femaleActors = new Set([
  23, 24, 28, 32, 58, 64, 66, 68, 70, 82, 83, 87,
  91, 94, 97, 101, 106, 107, 110, 122, 123, 126, 127, 133,
  138, 139, 143, 144, 145, 146, 147, 148, 181, 197, 200, 205,
  217, 226, 227, 229, 232, 235, 241, 242, 243, 10005, 10009, 10010,
  10014, 10018, 10022, 10025, 10029, 10033, 10041, 10043, 10044, 10071, 10072, 10073,
  10074, 10075,
]);
const unknownActors = new Set([
  33, 34, 35, 36, 37, 38, 39, 40, 41, 42, 43, 44,
  45, 46, 47, 48, 49, 51, 52, 53, 54, 55, 56, 59,
  73, 74, 77, 78, 109, 112, 113, 114, 116, 117, 118, 119,
  120, 121, 132, 134, 135, 136, 149, 150, 151, 152, 153, 154,
  155, 156, 157, 158, 159, 160, 162, 163, 164, 166, 169, 170,
  171, 172, 173, 174, 175, 176, 177, 178, 179, 182, 183, 184,
  186, 187, 188, 189, 212, 213, 214, 215, 216, 218, 219, 233,
  244, 258, 259, 260, 261,
]);

export function dialogueSoundForActor(id: number): DialogueSound {
  return femaleActors.has(id) ? 1 : unknownActors.has(id) ? 2 : 0;
}

function voices(man: number[], woman: number[], nose: number[]): ReadonlyMap<number, DialogueSound> {
  const map = new Map<number, DialogueSound>();
  for (const id of man) map.set(id, 0);
  for (const id of woman) map.set(id, 1);
  for (const id of nose) map.set(id, 127);
  return map;
}

// _SelfId for each explicit <man>, <woman>, <nose> in the source GOP tables.
// Localized plain text is already stripped of tags. Tests compare every raw row.
const lineVoices = [
  // CutSceneAsset
  voices([], [
    19, 20, 21, 22, 24, 104, 105, 106, 107, 338, 340, 342,
    345, 348, 928, 930, 932, 933, 1143, 1144, 1145, 1146, 1149, 1152,
    1153, 1350, 1352, 1353, 1355, 1357, 1359, 1420, 1421, 1422, 1423, 1424,
    1428, 1429, 1431, 1432, 1436, 1437, 1443, 1444, 1445, 1446, 1448, 1449,
    1453, 1454, 1456, 1457, 1458,
  ], [
    110, 111, 112, 206, 207, 228, 229, 318, 319, 362, 363, 507,
    508, 523, 524, 607, 608, 636, 637, 919, 920, 965, 966, 1126,
    1127, 1157, 1158,
  ]),
  // EventScene1Asset
  voices([], [
    5001, 5045, 5046, 5047, 5048, 11697, 11698, 11699, 11715, 11716, 11717, 11718,
    11719, 11734, 11735, 11736, 11936, 11937, 11938, 11939, 11941, 12420, 12421, 12422,
    12423, 12424, 12425, 13064, 13065, 13067, 13068, 13069, 13070, 13074, 13075, 13076,
    13078, 13079, 13081, 13082, 13084, 13085, 14022, 14024, 14026, 14027, 14028, 14030,
    14051, 14053, 14055, 14056, 14058, 14060, 14066, 14073, 14075, 14078, 14083, 14085,
    14086, 14088, 14096, 14098, 14100, 14102, 14107, 14108, 14109, 14113, 14118, 14119,
    14120, 14126, 14127, 14128, 14130, 14135, 14136, 14137, 14138, 14143, 14144, 14145,
    14146, 14148, 14149, 14151, 14154, 14156, 14161, 14162, 14165, 14171, 14172, 14173,
    14174, 14175, 14177, 14178, 14179, 14180, 14182, 14183, 14184, 14185, 14186, 14188,
    14189, 14190, 14201, 14202, 14203, 14205, 14206, 14208, 14221, 14222, 14223, 14224,
    16144, 16145, 16331, 16332, 16343, 16344, 16345, 16356, 16357, 16358,
  ], [
    5000, 5020, 5072, 5073, 5074, 5075, 5130, 5131, 5140, 5141, 5142, 5150,
    5151, 5170, 5171, 5180, 5181, 5182, 5190, 5191, 5192, 10180, 13630, 13632,
    13633, 13634, 13635, 13636, 13638, 13670, 13672, 13673, 13674, 13675, 13677, 13690,
    15820, 15821, 16120, 16122, 16123, 16124, 16125, 16127, 16282, 16288, 16291, 16310,
    16805, 16810, 16811, 17180, 17181, 17182, 17200, 17220, 17221, 17222, 17223, 17224,
    17225, 17226, 17227, 17320, 17321, 17323, 17324, 17325, 17326, 17327, 17328, 17329,
    17330, 17331, 17332, 17340, 17341, 17342, 17343, 17344, 17345, 17346, 17347, 17348,
    17349, 17350, 17351, 17352, 17353, 17354, 17370, 17372, 17373, 17374, 17375, 17377,
    17380, 17382, 17383, 17384, 17385, 17387, 20970, 20980, 30000, 30001, 30010, 30012,
    30020, 30022,
  ]),
  // EventScene2Asset
  voices([1356, 1357, 1358, 1359, 1381, 1383, 1385, 1386, 1416, 1418, 1419], [
    22, 23, 24, 25, 35, 36, 37, 38, 44, 45, 46, 48,
    49, 50, 1355, 1380, 1382, 1415, 1417, 1420, 1822, 1823, 1824, 1825,
    1852, 1853, 1854, 1855, 1856, 1857, 1924, 2017,
  ], [
    42, 891, 893, 894, 895, 897, 921, 923, 924, 925, 927, 1055,
    1056, 1058, 1059, 1060, 1346, 1350, 1499, 1500, 1529, 1812, 1831, 1832,
    1833, 1834, 1912, 1926, 1954, 1955, 1962, 3620, 3622, 3624, 3627, 3629,
    3631, 3633, 3635, 3636, 3637, 3639, 3641, 3642, 3643, 3644, 3645, 3646,
    3647, 3648, 3649, 3650, 3651, 3652, 3653, 3654, 3655, 4220, 4222, 4250,
    4361, 4362, 4363, 4650, 4651, 4652, 4653, 4660, 4670, 4671, 4672, 4680,
    4690, 4691, 4692, 4693, 4700, 4710, 4711, 4712, 4713, 4720, 4730, 4731,
    4732, 4740, 4741, 4742, 4750, 4751, 4752, 4908, 4909, 4910, 4911, 4912,
    4913, 4920, 4930, 4931, 4932, 4952, 4953, 4960, 4961, 4962, 4963, 4970,
    4971, 4972, 4973, 4974, 4975, 4976, 4977, 4978, 4983, 4984, 4985, 4986,
    4987, 4988, 4989, 4991, 30000, 30001, 30010, 30012, 30020, 30022,
  ]),
  // EventScene3Asset
  voices([], [
    22, 23, 24, 26, 34, 46, 47, 48, 50, 51, 52, 114,
    115, 117, 141, 142, 143, 145, 146, 147, 148, 865, 866, 867,
    868, 869, 870, 871, 2341, 2342,
  ], [
    44, 111, 123, 124, 125, 126, 127, 128, 280, 724, 725, 726,
    727, 729, 880, 897, 2112, 2117, 2124, 2239, 2253, 2260, 2261, 2262,
    2263, 2264, 2265, 2266, 2267, 2268, 2269, 2270, 2271, 2272, 2273, 2274,
    2275, 2276, 2464, 2474, 2488, 2489, 2490, 2491, 2492, 2494, 2500, 2501,
    2502, 2505, 2509, 2510, 2512, 2514, 2515, 2516, 2517, 2518, 2519, 2520,
    2521, 2522, 2523, 2524, 2525, 3258, 3259, 3260, 3261, 3262, 3263, 3264,
    3302, 3308, 3314, 3325, 3597, 3602, 3763, 3816, 3856, 3859, 30000, 30001,
    30010, 30012, 30020, 30022,
  ]),
  // EventScene4Asset
  voices([], [
    9, 10, 11, 12, 13, 14, 15, 17, 18, 19, 227, 229,
    1935, 1936, 1937, 2066, 2072, 2074, 2079, 2080, 2082, 2087, 2091, 2092,
    2093, 2098, 2099, 2101, 2102, 2103, 2105, 2106, 2107, 2109, 2110, 2111,
    2122, 2123, 2125, 2127, 2130, 2131, 2158, 2162, 2163, 2164, 2212, 3540,
    3541, 3560, 3561, 3562, 3580, 3581, 3583, 3584, 3585, 3587, 3588, 3589,
    4256, 4257, 5021, 5022, 5023, 5024,
  ], [
    7, 170, 196, 329, 477, 506, 567, 2030, 2064, 2120, 3600, 3601,
    3602, 3603, 3604, 3605, 3606, 3607, 3608, 3609, 3610, 3611, 3612, 3613,
    3630, 3633, 3634, 3635, 3636, 3639, 3640, 3641, 3642, 3643, 3644, 3645,
    3646, 3647, 3648, 3649, 3651, 3652, 3653, 3654, 3655, 3656, 3660, 3687,
    4440, 4441, 4442, 4444, 4526, 4528, 4529, 4530, 4531, 4532, 4534, 4535,
    4537, 4540, 4542, 4543, 4544, 4545, 4546, 4548, 4550, 4552, 4554, 4556,
    4560, 4562, 4563, 4564, 4565, 4566, 4568, 4575, 4580, 4590, 4780, 4848,
    4855, 4856, 4862, 4866, 4868, 4869, 4870, 4871, 4873, 4875, 4935, 5102,
    30000, 30001, 30010, 30012, 30020, 30022,
  ]),
  // EventSceneFreeAsset
  voices([], [
    50, 51, 52, 53, 55, 56, 57, 59, 60, 62, 63, 65,
    66, 69, 70, 71, 73, 74,
  ], [
    37, 41, 44, 46, 48, 77, 80, 81, 82, 83, 84, 85,
    86, 89, 91, 92, 93, 94, 95, 96, 97, 99, 101, 103,
    105, 107, 109, 111, 113, 427, 429, 431, 433, 440, 444, 447,
    30000, 30001, 30010, 30012, 30020, 30022,
  ]),
];

/** Supply the text command's own id and EventScenePlayer.m_pTargetNpc.
 * SceneLine.speaker.key is an ActorName id and never selects a voice. Stage 5 is Free. */
export function sceneSoundForLine(
  id: number, cut: boolean, stage: number, actorId?: number | null, locale = 'en',
): DialogueSound {
  const fallback = actorId == null ? 0 : dialogueSoundForActor(actorId);
  if (!cut && !(stage >= 1 && stage <= 5)) return fallback;
  // Four localized source rows differ from the Japanese master.
  const lang = locale.toLowerCase().split(/[-_]/, 1)[0];
  if (!cut) {
    if (stage === 5 && id === 61 && lang === 'en') return 1;
    if (stage === 4 && id === 2230 && lang === 'it') return 127;
    if (stage === 1 && id === 11939 && (lang === 'es' || lang === 'le')) return fallback;
  }
  return lineVoices[cut ? 0 : stage]?.get(id) ?? fallback;
}

/** UIWinMes.SetMessageSpeed, UIConfig #33. UIOptions initializes speed to 3. */
export function dialogueSpan(speed = 3): number {
  const value = Number.isFinite(speed) ? Math.max(0, Math.min(7, Math.trunc(speed))) : 3;
  return 0.1 * (7 - value) / 7;
}

interface DialogueRevealOptions {
  sound?: DialogueSound;
  locale?: string;
  /** Seconds per visible character. Zero is the instant setting. */
  span?: number;
}

function selectVoice(text: string, fallback: DialogueSound): DialogueSound {
  if (text.includes('<nose>')) return 127;
  if (text.includes('<man>')) return 0;
  if (text.includes('<woman>')) return 1;
  return fallback;
}

function glyphEnds(text: string, locale?: string): number[] {
  const ends: number[] = [];
  // Keep the HUD from momentarily rendering half of an accented letter or emoji.
  if (typeof Intl.Segmenter === 'function') {
    for (const item of new Intl.Segmenter(locale, { granularity: 'grapheme' }).segment(text)) {
      ends.push(item.index + item.segment.length);
    }
  } else {
    let end = 0;
    for (const ch of text) ends.push(end += ch.length);
  }
  return ends;
}

/** One already localized page. The scene/quest layer owns page breaks and substitutions.
 * No timers or audio side effects. Call update once per active simulation frame. */
export class DialogueReveal {
  readonly text: string;
  readonly skipCue: string | null;
  private readonly cue: string | null;
  private readonly span: number;
  private readonly ends: number[];
  private leftSound: number;
  private leftShow = 0;
  private index = 0;
  private waiting: boolean;

  constructor(text: string, options: DialogueRevealOptions = {}) {
    const sound = selectVoice(text, options.sound ?? 0);
    this.text = text.replace(/<(?:man|woman|nose|off|on|key)>/g, '').replace(/<br>/g, '\n');
    this.ends = glyphEnds(this.text, options.locale);
    this.waiting = this.ends.length === 0;
    this.skipCue = sound === 127 ? null : fast[sound];
    this.span = options.span !== undefined && Number.isFinite(options.span)
      ? Math.max(0, options.span) : dialogueSpan();
    this.leftSound = this.span * 1.33;
    this.cue = sound === 127 || this.span < 0.01 ? this.skipCue : normal[sound];
  }

  get visible(): string { return this.index === 0 ? '' : this.text.slice(0, this.ends[this.index - 1]); }
  get done(): boolean { return this.waiting; }

  /** Returns at most one cue per frame. Fast feed consumes the current page only. */
  update(dt: number, fastFeed = false): string | null {
    if (this.waiting) return null;
    if (fastFeed) return this.finish() ? this.skipCue : null;
    if (!Number.isFinite(dt) || dt <= 0) return null;
    let play: string | null = null;
    this.leftSound -= dt;
    if (this.leftSound < 0) {
      this.leftSound += this.span * 1.33;
      play = this.cue;
    }
    this.leftShow -= dt;
    while (this.leftShow < 0) {
      // At the next tick after the last glyph, getNextChar consumes the trailing <key>.
      if (this.index === this.ends.length) {
        this.waiting = true;
        break;
      }
      this.index++;
      this.leftShow += this.span;
    }
    return play;
  }

  /** True consumes the input. The HUD can play skipCue once on this transition. */
  finish(): boolean {
    if (this.waiting) return false;
    this.index = this.ends.length;
    this.waiting = true;
    return true;
  }
}
