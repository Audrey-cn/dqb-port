import { ZOMBIE_SCENES } from './battle-data.ts';
import type { WaveDefinition } from './monsters';

/** ZombieEventModule 0x540180. The handoff to the battle controller is
 * internal: there is no WaveAsset for this story sequence. */
export const ZOMBIE_EVENT=-77;
export const ZOMBIE_SCENES_ORDER=[1922,2042,2012,1354,1380,1415,2072] as const;
const solved=['zombie:ken','zombie:eddie','zombie:irma'];
const scenes=['zombie:wake','zombie:elle','zombie:gerontius',...solved];

export function zombiesDefeated(claimed:ReadonlySet<string>):number {
  return solved.filter(key=>claimed.has(key)).length;
}

export function zombieEpisode(claimed:ReadonlySet<string>){
  const pending=scenes.findIndex(key=>!claimed.has(key));
  const index=pending<0?6:pending;
  const start=ZOMBIE_SCENES_ORDER[index];
  const lines:string[]=[...ZOMBIE_SCENES[start]];
  if(start===1922)lines.push(...ZOMBIE_SCENES[1952]);
  if(start===2072)lines.push(...ZOMBIE_SCENES[4360]);
  const speaker=['据点','艾儿','肯洛瓦','肯','艾迪','伊尔玛','艾儿'][index];
  const label=['寻找艾儿','去找肯洛瓦','探视病人','迎战','迎战','迎战','迎接天亮'][index];
  return {start,lines,label,speaker,claim:scenes[index],fight:index>=3&&index<6,final:index===6};
}

export function zombieBattle():WaveDefinition {
  return {id:ZOMBIE_EVENT,quest:77,chapter:2,phase:0,bgm:11,rewardItem:0,rewardCount:0,diorama:0,
    cutscene:0,startDirection:0,endDirection:0,levelUp:0,
    phases:[
      {id:0,type:1,condition:1,args:[0,0],limitTime:0,popPosition:1,minDistance:4,maxDistance:6,
       monsters:[{id:88,count:1,group:0}]},
      {id:1,type:2,condition:2,args:[1,88],limitTime:0,popPosition:0,minDistance:0,maxDistance:0,monsters:[]},
    ]};
}
