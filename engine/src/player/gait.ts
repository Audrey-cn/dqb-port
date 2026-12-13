/** Foot displacement measured from e_asi_c_l in the c001 clips.
 * Walk advances 0.44 cells over the planted half of a 0.8 s cycle.
 * Run has a shorter stance and an airborne phase (~1.47 cells per step).
 * Use actual travel after collisions for both the mixer and footsteps. */
// e_asi_c_l/r first touch the ground at frames 0/12 of walk and
// 1/11 of run (24/20 frames per cycle). The offsets are in half-cycles.
const WALK = {clip:'cbbm_walk', step:0.44, contact:0};
const RUN = {clip:'cbbm_run', step:1.47, contact:0.1};
export const IDLE_SPEED = 0.03;
export const LANDING_SECONDS = 0.13;
export function gait(speed: number,runThreshold=4.4*.6) {
  return speed >= runThreshold ? RUN : WALK;
}

export type HeroAction = 'attack' | 'place' | 'hurt';
export const ACTIONS = {
  attack: {clip:'cbbm_atk1', duration:0.48},
  place: {clip:'cbbm_put', duration:0.33},
  hurt: {clip:'cbbm_dmg', duration:0.42},
};

// Chara/TimeArchive.asset, m_Type=0. First strike / airborne strike:
// empty 57/58, sword 17/21 (falcon 677/683), hammer 19/22, axe
// 27/28, spade 26/21. EquipmentLook contains WeaponModel, not Item ID.
export function strikePose(model:number,airborne:boolean):string {
  if (!model) return airborne?'cbnm_jatk':'cbnm_atk1';
  if (model>=12 && model<=21) return airborne?'cbbm_jpick':'cbbm_pick1';
  if (model===35 && !airborne) return 'cbbm_shovel';
  return airborne?'cbbm_jatk':ACTIONS.attack.clip;
}

export function movingPose(name:string):boolean {
  return name==='cbbm_run' || name==='cbbm_walk' || name==='cbnm_run' || name==='cbnm_walk';
}

export function heroPose(grounded:boolean, vertical:number, speed:number,runThreshold?:number,unarmed=false,female=false) {
  if (!grounded) return vertical > 0 ? 'cbbm_jump_1' : 'cbbm_jump_2';
  if (speed <= IDLE_SPEED) return female?'cbbm_lid0':'cbbm_id0';
  const stride=gait(speed,runThreshold);
  return unarmed ? (stride===RUN?'cbnm_run':'cbnm_walk') : stride.clip;
}

// TimeArchive 30 Hz. Track 18 ends at frame 30 of a 35-frame source.
// Track 761 switches controllers on frame 10. Its first clip is 9 frames.
const attacks:Readonly<Record<number,readonly [string,number]>>={
  17:['cbbm_atk1',30],677:['cbbm_atk1',30],18:['cbbm_atk2',30],678:['cbbm_atk2',30],
  19:['cbbm_pick1',14],27:['cbbm_pick1',14],21:['cbbm_jatk',13],683:['cbbm_jatk',13],
  22:['cbbm_jpick',25],28:['cbbm_jpick',25],25:['cbbm_sht_carve2',47],29:['cbbm_sht_carve2',47],
  26:['cbbm_shovel',86],57:['cbnm_atk1',32],58:['cbnm_jatk',13],761:['cbbm_dokkan_1',55],
};
export function strikeTrack(timeline:number,elapsed=0){
  const track=attacks[timeline];
  if(!track)return;
  return {clip:timeline===761&&elapsed>=10/30?'cbbm_dokkan_2':track[0],duration:track[1]/30};
}
