// Keep drops attached to their exact BlockParam. A zero-item branch is
// meaningful (in particular when using a shovel), so never infer a drop
// from the placement item, the block id or the BGParts key.
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { replacementAfterBreak } from '../src/game/harvest.ts';

export async function loadHardness(out) {
  const [params, blocks, parts, weapons, growth, config] = await Promise.all(
    ['BlockParam', 'Block', 'BGParts', 'ItemWeapon', 'GrowupParam', 'GameConfig'].map(async name => {
      const { assetList } = JSON.parse(await readFile(join(out, 'data/gop', name + 'Asset.json'), 'utf8'));
      return new Map(assetList.map(r => [r._key, r]));
    }),
  );
  const multipliers = [180, 181, 182].map(key => config.get(key)._Value);
  function dataFor(param) {
    const p = params.get(param);
    if (!p) throw Error('Missing BlockParam ' + param);
    const crop = growth.get(p._GrowupParam);
    const mining = {
      param, level: p._DamageLevel, weakAttribute: p._WeekAttribute,
      support: { dependency:p._PutDependency, top:!!p._PutEnableTop, side:!!p._PutEnableSide },
      overwrite: false,
    };
    if (p._LevelConditionDropItem) {
      mining.levelDrop = [p._DropLevelCondition, p._LevelConditionDropItem, p._LevelConditionDropItemCount];
    }
    if (p._DropDamageCondition) {
      mining.hitDrop = [p._DropDamageCondition, p._DamageConditionDropItem, p._DamageConditionDropItemCount];
    }
    if (crop?._IsGrowupDrop) {
      mining.crop = { key: crop._key, stage: crop._InitGrow, multipliers };
    }
    const drops = p._DropItems.map((item, i) => ({ item, count: p._DropCounts[i] }))
      .filter(({ item, count }) => item > 0 && count > 0);
    return { hp: p._HP, mining, drops };
  }
  return {
    dataFor,
    block: id => dataFor(blocks.get(id)._Param),
    partFootstep: key => params.get(parts.get(key)._Param)._Footsteps,
    part: key => {
      const p = parts.get(key);
      const rule = dataFor(p._Param);
      rule.mining.overwrite = !!p._IsOverwrite;
      if (p._SubModelType === 2) rule.mining.support.desk = true;
      const replacement = replacementAfterBreak(key);
      if (replacement) {
        if (!parts.has(replacement)) throw Error('Missing replacement BGParts ' + replacement);
        rule.mining.replacementPart = replacement;
      }
      return rule;
    },
    attribute: weaponId => weapons.get(weaponId)._AttackAttribute,
  };
}
