// Stage-1 quest condition/args receipt.
// Run: cd engine && node scripts/inspect-stage1-quests.mjs

import { readFile } from 'node:fs/promises';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const repo = resolve(here, '..', '..');
const joined = join(repo, 'pipeline', 'out', 'data', 'joined');
const gop = join(repo, 'pipeline', 'out', 'data', 'gop');

const quests = (await readFile(join(joined, 'quest.jsonl'), 'utf8')).split('\n').filter((l) => l.trim()).map((l) => JSON.parse(l));
const items = (await readFile(join(joined, 'item.jsonl'), 'utf8')).split('\n').filter((l) => l.trim()).map((l) => JSON.parse(l));
const itemBy = new Map(items.map((i) => [i._key, i]));
const rooms = (await readFile(join(joined, 'room.jsonl'), 'utf8')).split('\n').filter((l) => l.trim()).map((l) => JSON.parse(l));
const roomBy = new Map(rooms.map((r) => [r._key, r]));

for (const q of quests.filter((x) => x._key > 0 && x._Stage === 1)) {
  console.log(`q${q._key} type ${q._QuestType} owner ${q._Owner} prereq ${JSON.stringify(q._ConditionQuests)} condItems ${JSON.stringify(q._ConditionItems)} args ${JSON.stringify(q._CompleteArgs)} reward ${q._RewardItem}×${q._RewardItemCount} (${itemBy.get(q._RewardItem)?.name?.en ?? itemBy.get(q._RewardItem)?.name?.ja ?? '?'}) balloon ${q._PlayingBalloon}`);
}
