// Follow the visible title flow in both cold and already activated profiles.
export async function enterTitle(page) {
  const nav=page.locator('.title-menu button').first();
  const start=page.locator('.title-enter');
  await page.locator('.title-enter, .title-menu button').first().waitFor();
  if(await start.isVisible()){
    // An already-running context can reveal the menu during the first paint.
    try {await start.click({timeout:2000});}
    catch(error){if (!await nav.isVisible())throw error;}
  }
  await nav.waitFor();
}
