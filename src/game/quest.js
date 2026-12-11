// 任务系统
const QUEST_DEFS = {
  gather_wood: {
    name: '砍树',
    type: 'item',
    target: { type: 'item', id: 5, count: 20 },
    reward: { id: 6, count: 10 },
    deadline: 300,
  },
  gather_stone: {
    name: '采石',
    type: 'item',
    target: { type: 'item', id: 3, count: 20 },
    reward: { id: 8, count: 10 },
    deadline: 300,
  },
  build_house: {
    name: '建房子',
    type: 'build',
    target: { type: 'build', size: 5 },
    reward: { id: 1, count: 50 },
    deadline: 600,
  },
  explore_cave: {
    name: '探洞',
    type: 'explore',
    target: { type: 'explore', y: 10 },
    reward: { id: 9, count: 5 },
    deadline: 300,
  },
  kill_slime: {
    name: '杀史莱姆',
    type: 'kill',
    target: { type: 'kill', enemyType: 'slime', count: 5 },
    reward: { id: 1, count: 30 },
    deadline: 300,
  },
};

class Quest {
  constructor(def) {
    this.def = def;
    this.status = 'active';
    this.target = def.target;
    this.reward = def.reward;
    this.deadline = def.deadline;
    this.progress = 0;
  }

  update(playerStats) {
    if (this.target.type === 'item') {
      this.progress = playerStats.countItem(this.target.id);
    } else if (this.target.type === 'kill') {
      this.progress = playerStats.killCount(this.target.enemyType);
    }
    
    if (this.progress >= this.target.count) {
      this.status = 'completed';
    }
  }

  isOverdue() {
    return this.deadline <= 0;
  }
}

export class QuestManager {
  constructor() {
    this.activeQuests = [];
    this.completedQuests = [];
    this.nextQuestId = 1;
  }

  update(delta, playerStats) {
    for (const quest of this.activeQuests) {
      quest.update(playerStats);
      
      if (quest.status === 'completed') {
        this.completedQuests.push(quest);
        const idx = this.activeQuests.indexOf(quest);
        if (idx >= 0) {
          this.activeQuests.splice(idx, 1);
        }
      }
    }
  }

  getAvailableQuests(playerType) {
    return Object.entries(QUEST_DEFS)
      .filter(([id, _]) => {
        // 过滤已完成的任务
        return !this.completedQuests.some(q => q.def === id);
      })
      .map(([id, def]) => ({
        id,
        ...def,
      }));
  }

  acceptQuest(id) {
    const def = QUEST_DEFS[id];
    if (!def) return null;
    
    const quest = new Quest(def);
    this.activeQuests.push(quest);
    this.nextQuestId++;
    return quest;
  }

  checkCompletions() {
    const completed = [];
    
    for (const quest of this.activeQuests) {
      if (quest.status === 'completed') {
        completed.push(quest);
      }
    }
    
    return completed;
  }
}