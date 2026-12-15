import { strict as assert } from 'node:assert';

const town = 'stage01_01_town';
export async function blockDevReload(page,url) {
  if (new URL(url).port === '5196') await page.routeWebSocket(/127\.0\.0\.1:5196/,()=>{});
}
const hud = (page,name) => page.getByRole('button', {name}).first();
const townReady = async page => {
  await page.waitForURL(/level=stage01_01_town/);
  await page.locator('#loading').waitFor({state:'hidden', timeout:55000});
  await page.locator('.hud-btn').first().waitFor({state:'visible'});
};

/** Fresh, isolated QA tutorial. Skip only the cutscenes and training, never
 * set inventory/quest state or use a town deep link to simulate a grant. */
export async function reachTown(page) {
  await page.locator('#loading').waitFor({state:'hidden',timeout:55000});
  for (const text of ['龙王','你醒来了吗','这里是过去被称作麦尔基德的地方']) {
    if (text.startsWith('这里')) {
      await page.locator('.interact-prompt').filter({hasText:'WASD'}).waitFor();
      await page.keyboard.press('KeyK');
    }
    await page.locator('.dialogue-text:visible').filter({hasText:text}).first().waitFor({timeout:30000});
    await page.keyboard.press('Escape');
  }
  await page.waitForFunction(() => !window.dqbPlay.inFilm && window.dqbPlay.inventory.count(1403) === 1);
  await hud(page,'旅行 T').click();
  await page.locator('[data-key="'+town+'"]').click();
  await townReady(page);
}

/** Start at the town with the tutorial banner. With position=false there
 * is no QA dependency. Movement, interaction, skip and dialogue are input. */
export async function plantBanner(page, {mobile=false, position=true} = {}) {
  await townReady(page);
  const prompt = page.locator('.interact-prompt').filter({hasText:/^E\s*插下希望旗帜/}).first();
  if (position) {
    await page.waitForFunction(() => !!window.dqbPlay && !window.dqbPlay.menuOpen);
    const before = await page.evaluate(() => {
      const play = window.dqbPlay;
      window.dqbPlayer.teleport(17.5,3,15.5);
      return [play.inventory.count(1403), play.qaChapterQuests().find(q=>q.id===1)?.phase];
    });
    assert.deepEqual(before,[1,'locked']);
    await prompt.waitFor();
  } else {
    await page.keyboard.down('KeyW');
    try {
      await prompt.waitFor({timeout:6500});
      await page.waitForTimeout(200);
    }
    finally { await page.keyboard.up('KeyW'); }
  }
  const interaction = await prompt.innerText();
  if (mobile) await page.locator('.touch-btn.action.interact').tap();
  else await page.keyboard.press('KeyE');
  await prompt.waitFor({state:'hidden'});
  await page.keyboard.press('Escape');
  const line = page.locator('.dialogue-text:visible').first();
  await line.filter({hasText:'这究竟是什么旗子'}).waitFor({timeout:30000});
  const intro = [];
  for (const fragment of ['这究竟是什么旗子','不只是旗子','我是匹玲']) {
    await page.locator('.dialogue-text:visible[aria-busy="false"]').filter({hasText:fragment}).first().waitFor();
    intro.push(await line.innerText());
    if (mobile) await page.locator('.dialogue-btn:visible').first().tap();
    else await page.keyboard.press('KeyE');
  }
  await line.waitFor({state:'hidden'});
  if (position) {
    const after = await page.evaluate(() => {
      const play=window.dqbPlay;
      return [play.inventory.count(1403),play.qaChapterQuests().find(q=>q.id===1)?.phase,
        play.cast.npcs.filter(n=>n.townNpcKey===10005).length];
    });
    assert.deepEqual(after,[0,'available',1]);
  }
  return {interaction,intro};
}
