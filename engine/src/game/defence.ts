import type { StageDefinition } from './stages';
import type { WaveDefinition, WavePhase } from './monsters';

/** WaveAsset 26 is the sole chapter row with _WaveDiorama=1.
 * StageAsset 4 selects DioramaAsset 601, before the real town (600)
 * can be reached. Single-level saves keep their old town checkpoint. */
export function defenceLevel(
  wave:Pick<WaveDefinition,'chapter'|'diorama'>|undefined,town:string,field?:StageDefinition|null,
):string {
  if (!field?.waveDiorama || wave?.chapter!==field.chapter || wave?.diorama!==1) return town;
  return field.dioramas.find(d=>d.id===field.waveDiorama)?.level ?? town;
}

/** Consecutive spawns belong to one objective until the type-2 row.
 * Ticks use local encounter seconds. Empty groups never count as a win. */
export interface Objective {
  spawns: WavePhase[];
  count: number;
  target: number;
}
export function defenceGroups(wave: WaveDefinition): Objective[] {
  const groups: Objective[] = [];
  let spawns: WavePhase[] = [];
  for (const row of wave.phases) {
    if (row.type !== 2) { spawns.push(row); continue; }
    const [count,target] = row.args;
    const possible = spawns.flatMap(p => p.monsters).reduce((n,m) => n + (target && m.id !== target ? 0 : m.count),0);
    if (row.condition !== 2 || count <= 0 || possible < count) throw new Error('Invalid wave objective ' + row.id);
    groups.push({spawns,count,target});
    spawns = [];
  }
  if (!groups.length || spawns.length) throw new Error('Incomplete wave ' + wave.id);
  return groups;
}

export class Defence {
  readonly wave: WaveDefinition;
  readonly groups: readonly Objective[];
  index = 0;
  next = 0;
  elapsed = 0;
  kills = 0;
  loading = false;
  constructor(wave: WaveDefinition) {
    this.wave = wave;
    this.groups = defenceGroups(wave);
  }
  get group(): Objective { return this.groups[this.index]; }
  get complete(): boolean { return this.index >= this.groups.length; }
  tick(dt: number, _alive?: boolean): WavePhase | null {
    if (this.loading || this.complete) return null;
    this.elapsed += dt;
    const spawn = this.group.spawns[this.next];
    if (!spawn) return null;
    // WaveManager.StartSubPhaseCondition (0x5848C0) resets the clock for
    // each row. SubPhaseCondition (0x584DE0) checks Arg0 even on an empty field.
    if (spawn.condition === 1 && this.elapsed < spawn.args[0]) return null;
    this.elapsed = 0;
    this.next++;
    this.loading = true;
    return spawn;
  }
  get countdown():number {
    const row=this.group?.spawns[this.next];
    return row?.condition===1 ? Math.max(0,Math.ceil(row.args[0]-this.elapsed)) : 0;
  }
  get status():string {
    if (this.complete) return '据点防卫成功';
    const target = this.group.target ? '指定目标' : '击败';
    return '防御战 '+(this.index+1)+'/'+this.groups.length+'　'+target+' '+this.kills+'/'+this.group.count+
      (this.loading ? '　敌人接近中' : this.countdown ? '　下一批 '+this.countdown+' 秒' : '');
  }
  defeated(monsterId:number): boolean {
    if (this.complete || (this.group.target && this.group.target !== monsterId)) return false;
    if (++this.kills < this.group.count) return false;
    this.index++;
    this.elapsed = this.next = this.kills = 0;
    return true;
  }
}

/** WaveManager.SubPhaseMonsterPop uses town-centred distance and eight-way
 * position rows. Standalone scenes may be smaller than the requested ring.
 * Probe the original ring first and only contract it if no tile is usable. */
export function battlePoint(
  centre:{x:number;z:number}, angle:number, min:number, max:number,
  ground:(x:number,z:number)=>number|undefined, random:()=>number=Math.random,
):{x:number;y:number;z:number}|undefined {
  const radius=min+Math.floor(random()*(Math.max(0,max-min)+1));
  for (let r=radius;r>=2;r--) {
    for (let i=0;i<16;i++) {
      const a=angle+(i%2?-1:1)*Math.ceil(i/2)*Math.PI/8;
      const x=Math.floor(centre.x+Math.sin(a)*r),z=Math.floor(centre.z+Math.cos(a)*r);
      const y=ground(x,z);
      if (y!==undefined) return {x,y,z};
    }
  }
  return undefined;
}
