import {combatCues,combatTracks,deathGroups,impactGroups} from './combat-data';

const deaths=new Map<number,number>();
for(const [timeline,ids] of deathGroups)for(const id of ids)deaths.set(id,timeline);
const impacts=new Map<number,readonly [number,number,number]>();
for(const [sounds,ids] of impactGroups)for(const id of ids)impacts.set(id,sounds);

/** NormalDamage selects the ordinary / critical reaction. ResultAttackDamage
 * uses reaction 41 for a blocked blow with no status effect (0x3E0A80).
 * The argument is a DamageAsset id, not the invoking ActionAsset id. */
export function impactSound(damageId:number,damage:number,critical=false):string|undefined {
  const group=impacts.get(damageId);
  if(!group)return;
  return combatCues[group[damage<=0?2:critical?1:0]];
}

/** EnemyStateDead.Setup (0x429C40) normally selects Monster._DeadTimeline.
 * The final dragon instead plays a separate timeline on its event actor in
 * Dragonlord2DeadEvent.Update (0x437690, state 2). No generic boss sound. */
export function deathTimeline(monsterId:number):number|undefined {
  if(monsterId===120)return 610;
  return deaths.get(monsterId);
}

interface CombatAudio {playSe(cue:string):unknown}
interface Trigger {at:number;cue:string;attack:boolean}

/** Drive the tracks on the simulation clock. A newly started player attack
 * and monster deaths can overlap. A level change cancels all future clips.
 * The game can remove the defeated entity immediately without losing its SE. */
export class CombatSounds {
  private readonly audio?:CombatAudio|null;
  private frame=0;
  private pending:Trigger[]=[];
  private readonly played=new Set<string>();
  constructor(audio?:CombatAudio|null){this.audio=audio;}

  private emit(cue:string|undefined):void {
    if(!cue||!this.audio||this.played.has(cue))return;
    // Several targets of one area attack can produce exactly the same PCM
    // at the same instant. Emit once per tick to avoid coherent clipping.
    this.played.add(cue);
    void this.audio.playSe(cue);
  }

  private start(id:number,attack:boolean):void {
    if(!this.audio)return;
    for(const [frame,se] of combatTracks[id]??[]){
      const cue=combatCues[se];
      if(frame===0)this.emit(cue);
      else if(cue)this.pending.push({at:this.frame+frame,cue,attack});
    }
    if(this.pending.length>1)this.pending.sort((a,b)=>a.at-b.at);
  }

  /** Begin with ActionAsset._Timeline at animation start, including whiffs.
   * Damage and block impacts are delivered by the actual contact callbacks. */
  timeline(id:number):void {this.start(id,true);}

  /** Action 103 creates object 444; its end event creates the blast 445.
   * Both play on creation (ActionObjectEvent 1097/1103), even on a miss.
   * Damage 373 independently uses hit reaction 44 on every actual target. */
  fireball(objectId:444|445):void {
    this.emit(objectId===444?'se_mera1':combatCues[129]);
  }

  /** ChargeAttackModule.Update (0x3B8250) plays SE 179/180 on the two
   * GameConfig 117/118 crossings. ResetCharge stops the loop VFX only. */
  charge(stage:'start'|'ready'|'cancel'):void {
    if(stage!=='cancel')this.emit(stage==='start'?'se_charge':'se_charge_ok');
  }

  hit(damageId:number,damage:number,deadMonsterId=0,critical=false):void {
    this.emit(impactSound(damageId,damage,critical));
    if(!(damage>0)||!deadMonsterId)return;
    const timeline=deathTimeline(deadMonsterId);
    if(timeline)this.start(timeline,false);
  }

  update(dt:number):void {
    if(!Number.isFinite(dt)||dt<=0)return;
    this.played.clear();
    if(!this.pending.length){this.frame=0;return;}
    this.frame+=dt*30;
    while(this.pending.length&&this.pending[0].at<=this.frame+1e-7){
      this.emit(this.pending.shift()!.cue);
    }
  }

  /** Only when the action itself is interrupted before the trigger frame. */
  cancelAttack():void {
    if(this.pending.length)this.pending=this.pending.filter(event=>!event.attack);
  }
  clear():void {
    this.pending.length=0;
    this.played.clear();
    this.frame=0;
  }
}
