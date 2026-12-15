import { deathTimeline } from '../audio/combat-sounds';

// Local Chara/TimeArchive.asset, in 30 Hz frames. Keyed by TimelineList.
// Only clip types 17 (dither out) and 1 (character VFX) are used here.
// All selected tracks have zero local VFX rotation and scaleZ == scaleX.
export type ExitEffect = readonly [frame:number, vfx:number, x:number, y:number, z:number, sx:number, sy:number];
type ExitTrack = readonly [fadeFrom:number, fadeTo:number, effects:readonly ExitEffect[]];
const tracks: Readonly<Record<number, ExitTrack>> = {
  151: [0,0,[[60,500,0,0,0,70,70]]], // mon_common_ded
  163: [40,44,[[40,500,0,0,0,80,80]]], // mon_slime_ded
  172: [74,78,[[70,500,40,0,-10,80,80]]], // mon_rabbit_ded
  182: [40,45,[[40,501,0,30,-50,76,76]]], // mon_drakee_ded
  192: [60,64,[[56,501,0,70,-80,78,78]]], // mon_ghost_ded
  203: [68,72,[[64,500,0,0,20,130,130]]], // mon_wizard_ded
  213: [68,74,[[64,500,0,0,0,170,170]]], // mon_scorpion_ded
  220: [69,73,[[65,500,0,0,0,100,100]]], // mon_skeleton_ded
  229: [54,60,[[50,501,0,40,0,80,80]]], // mon_meder_ded
  239: [64,68,[[60,500,0,0,0,170,170]]], // mon_rikanto_ded
  253: [62,66,[[58,501,0,45,-10,76,76]]], // mon_chimera_ded
  264: [64,68,[[60,500,0,0,-15,120,120]]], // mon_droll_ded
  272: [70,74,[[66,500,-10,0,70,150,150]]], // mon_yoroinokishi_ded
  288: [70,75,[[64,503,0,0,0,80,80]]], // mon_dragon_ded
  300: [72,76,[[68,500,0,0,-60,175,175]]], // mon_bakudaniwa_ded
  312: [78,82,[[74,500,0,0,0,209,209]]], // mon_killermachine_ded
  321: [72,76,[[68,500,0,0,-30,100,100]]], // mon_guntaigani_ded
  328: [80,84,[[76,500,0,0,-20,100,100]]], // mon_ookiduti_ded
  336: [72,76,[[68,500,0,0,-40,230,230]]], // mon_jinmenjyu_ded
  343: [84,88,[[80,500,0,0,-80,120,120]]], // mon_hitokuibako_ded
  350: [74,78,[[70,500,0,0,-50,170,170]]], // mon_yeti_ded
  357: [76,80,[[72,500,10,0,-60,120,140]]], // mon_boxslime_ded
  363: [88,92,[[84,500,0,0,0,60,60]]], // mon_flame_ded
  373: [86,92,[[74,503,0,0,-100,100,100]]], // mon_troll_ded
  383: [78,82,[[74,500,0,0,-10,70,70]]], // mon_madhand_ded
  389: [70,74,[[66,500,0,0,20,70,70]]], // mon_riripat_ded
  398: [56,60,[[50,501,0,40,0,100,100]]], // mon_hawkeman_ded
  411: [74,78,[[70,500,0,0,40,90,90]]], // mon_corpse_ded
  422: [74,78,[[70,500,10,0,0,130,130]]], // mon_caterpillar_ded
  431: [130,136,[[118,503,0,0,0,90,90]]], // mon_gigantes_ded
  442: [80,84,[[76,500,0,0,0,220,220]]], // mon_kingslime_ded
  455: [80,86,[[74,503,0,0,200,80,80]]], // mon_golem_ded
  463: [70,76,[[60,123,0,0,0,100,100]]], // mon_zombienpc_ded
  491: [168,178,[[50,664,0,0,150,100,100],[145,663,0,0,170,100,100]]], // bos_golem_ded
  514: [85,93,[[15,678,0,0,0,100,100],[85,677,0,0,0,100,100]]], // bos_hellcondor_ded
  531: [208,210,[[40,724,0,0,0,100,100]]], // bos_yoganhead_ded
  549: [0,0,[[0,733,0,0,0,100,100]]], // bos_yoganhead_normal_ded
  551: [35,39,[[0,726,0,0,0,100,100]]], // bos_yoganhandr_ded
  574: [35,40,[[0,726,0,0,0,100,100]]], // bos_yoganhandl_ded
  591: [52,58,[[48,756,0,0,0,130,130]]], // bos_ryuou_ded
  610: [260,280,[[114,175,0,0,110,100,100],[120,156,0,0,0,100,100]]], // bos_ryuou_transf_ded
};

export function deathPlan(id: number, clipLength: number) {
  const key = deathTimeline(id);
  const [from, to, effects] = key ? tracks[key] ?? [0,0,[]] : [0,0,[]];
  // Never truncate an explicit fade based on m_Time, which for several
  // tracks is only 10 frames and shorter than the last authored event.
  const end = to || Math.max(clipLength * 30, effects.at(-1)?.[0] ?? 0) || 10.5;
  return { from, end, effects, frame: 0, next: 0 };
}
export type DeathPlan = ReturnType<typeof deathPlan>;
