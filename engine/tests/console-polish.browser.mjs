// Offline DOM acceptance. DQB_CHROMIUM is a headless browser executable;
// DQB_PLAYWRIGHT is either a QA-compatible package.json resolution anchor
// or the installed Playwright / Playwright Core module entry.
import assert from 'node:assert/strict';
import { pathToFileURL } from 'node:url';
import { createRequire } from 'node:module';
import { createServer } from 'vite';
const anchor = process.env.DQB_PLAYWRIGHT;
function browserModulePath(path) {
  if (!path.endsWith('/package.json')) return path;
  const require = createRequire(path);
  try { return require.resolve('playwright'); }
  catch { return require.resolve('playwright-core'); }
}
const playwright = await import(pathToFileURL(browserModulePath(anchor)).href);
const chromium = playwright.chromium ?? playwright.default?.chromium;
assert.ok(chromium, 'DQB_PLAYWRIGHT must resolve Playwright or Playwright Core');
const vite = await createServer({
  configFile:false, server:{host:'127.0.0.1',port:0,hmr:false,ws:false},
  plugins:[{name:'offline-dom-fixture',configureServer(server){
    server.middlewares.use('/__console_fixture', (_req,res)=>{
      res.setHeader('Content-Type','text/html');
      res.end('<!doctype html><html lang="zh"><head><meta charset="utf-8"></head><body></body></html>');
    });
  }}],
});
try {
  await vite.listen();
  const base = vite.resolvedUrls.local[0], origin = new URL(base).origin;
  const browser = await chromium.launch({
    executablePath:process.env.DQB_CHROMIUM,args:['--no-sandbox','--disable-dev-shm-usage'],
  });
  try {
    for(const [width,height] of [[844,390],[852,393],[1280,720]]) {
      const page=await browser.newPage({viewport:{width,height},hasTouch:true});
      const errors=[],external=[];
      page.on('pageerror',error=>errors.push(error.message));
      await page.route('**/*',route=>{
        const url=route.request().url();
        if(new URL(url).origin===origin)return route.continue();
        external.push(url); return route.abort();
      });
      await page.goto(base+'__console_fixture');
      await page.evaluate(async()=>{
        await import('/src/styles.css');
        const {buildConsoleCraftPanel,buildMenuHub,renderConsoleCraftList,renderCraftTabs,installHudConsoleSkin}=await import('/src/ui/hud.ts');
        const {setInputMode}=await import('/src/core/input/mode.ts');
        const {focusStep,activateFocused}=await import('/src/ui/focus-nav.ts');
        installHudConsoleSkin();
        setInputMode('touch');
        // Reproduce boot before the input singleton has stamped a dataset.
        delete document.body.dataset.inputMode;
        const no=()=>{}, calls=[];
        const names=['bag','equip','craft','quests','journey','save','customize','quality','fullscreen'];
        const actions=Object.fromEntries(names.map(id=>['on'+id[0].toUpperCase()+id.slice(1),()=>calls.push(id)]));
        const craft=buildConsoleCraftPanel({onClose:no,onSearch:no,onStationless:no,onSelect:no,onCraft:no});
        const entries=[{
          recipeId:1, productName:'工坊测试',productCount:1,productStock:1,category:'测试',
          stations:[], statusText:'', canCraft:true, materials:[],
        }];
        renderCraftTabs(craft.tabs,entries,'',no);
        renderConsoleCraftList(craft.list,craft.count,entries,{query:'',category:'',selectedRecipe:1},{onCraft:no,onSelect:no},craft.detail);
        const hud=document.createElement('div'), cluster=document.createElement('div');
        hud.className='game-hud';cluster.className='player-hp';
        cluster.style.setProperty('--dq-ui-scale','1');
        cluster.style.width='165px';cluster.style.height='48px';
        hud.append(cluster);
        const menu=buildMenuHub(actions,cluster);
        document.body.append(hud,craft.panel);
        craft.panel.hidden=false;
        window.fixture={menu,craft,calls,names,focusStep,activateFocused,switchMode(mode){
          setInputMode(mode); menu.refresh();
        }};
      });
      const caps=()=>page.evaluate(()=>{
        const {craft}=window.fixture;
        const hints=craft.foot.querySelector('.dq-foot-hints');
        return {footer:hints.hidden,footerDisplay:getComputedStyle(hints).display,status:craft.foot.querySelector('.dq-foot-status').textContent,mode:craft.panel.dataset.inputMode,
          visible:[...craft.panel.querySelectorAll('.dq-keycap')].filter(e=>e.getClientRects().length).map(e=>e.textContent)};
      });
      const touch=await caps();
      assert.equal(touch.footer,true); assert.equal(touch.footerDisplay,'none');
      assert.match(touch.status,/放置工作台/); assert.equal(touch.mode,'touch'); assert.deepEqual(touch.visible,[]);
      await page.evaluate(()=>window.fixture.switchMode('keyboard'));
      const keyboard=await caps();
      assert.equal(keyboard.footer,false);
      for(const key of ['Esc','Q','E','Enter'])assert.ok(keyboard.visible.includes(key),JSON.stringify(keyboard));
      if(width===1280)assert.ok(keyboard.visible.includes('WASD'));
      await page.evaluate(()=>window.fixture.switchMode('gamepad'));
      const pad=await caps();
      assert.ok(pad.visible.includes('LB')&&pad.visible.includes('RB')&&pad.visible.includes('Ⓐ'),JSON.stringify(pad));
      assert.ok(!pad.visible.some(key=>['Esc','Q','E','Enter','WASD'].includes(key)));
      await page.evaluate(()=>{window.fixture.craft.panel.hidden=true;window.fixture.switchMode('touch');});
      await page.locator('[data-menu-badge]').click();
      const geometry=await page.evaluate(()=>{
        const {menu,names}=window.fixture;
        const rect=e=>e.getBoundingClientRect().toJSON(), style=e=>getComputedStyle(e);
        const button=[...menu.drawer.querySelectorAll('[data-menu]')].map(e=>({name:e.dataset.menu,rect:rect(e),label:e.textContent,stroke:!!e.querySelector('svg path'),bg:style(e).backgroundColor,border:style(e).borderTopWidth}));
        return {crest:rect(menu.drawer.querySelector('.dq-crest')),corner:rect(menu.drawer.querySelector('.dq-corner-orn.tl')),
          crestTitle:menu.drawer.querySelector('.dq-crest').textContent,drawer:rect(menu.drawer),badge:rect(menu.badge),button,names,
          badgeKey:style(menu.badge.querySelector('.dq-menu-badge__key')).display,
          badgeIcon:!!menu.badge.querySelector('svg path'),
          columns:style(menu.drawer.querySelector('.dq-menu-grid')).gridTemplateColumns,
        };
      });
      const intersects=(a,b)=>a.left<b.right&&a.right>b.left&&a.top<b.bottom&&a.bottom>b.top;
      assert.equal(geometry.crestTitle,'菜单');
      assert.ok(geometry.crest.width>0 && geometry.corner.width>0 && !intersects(geometry.crest,geometry.corner));
      assert.ok(geometry.drawer.width<=290 && geometry.drawer.left>=0 && geometry.drawer.right<=width && geometry.drawer.bottom<height);
      assert.equal(geometry.badgeKey,'none'); assert.ok(geometry.badgeIcon);
      assert.deepEqual(geometry.button.map(e=>e.name),geometry.names);
      assert.ok(geometry.button.every(e=>e.stroke&&e.rect.width>0&&e.rect.height>=32&&e.bg==='rgba(0, 0, 0, 0)'&&e.border==='0px'));
      assert.equal(geometry.columns.split(' ').length,2);
      // Focus illumination is scoped to the current item; stable hooks dispatch all commands.
      const entry=page.locator('[data-menu=bag]');
      await entry.focus();
      await page.keyboard.press('Shift');
      assert.equal(await entry.evaluate(e=>getComputedStyle(e,'::before').visibility),'visible');
      for(const mode of ['touch','keyboard','gamepad']){
        await page.evaluate(m=>window.fixture.switchMode(m),mode);
        for(const name of geometry.names){
          if(!(await page.locator('[data-menu-drawer]').isVisible()))await page.locator('[data-menu-badge]').click();
          const target=page.locator('[data-menu="'+name+'"]');
          if(mode==='touch')await target.click();
          else if(mode==='keyboard'){
            for(let i=0;i<geometry.names.length && !(await target.evaluate(e=>e===document.activeElement));i++) await page.keyboard.press('Tab');
            assert.ok(await target.evaluate(e=>e===document.activeElement));
            await page.keyboard.press('Enter');
          } else {
            const activated = await target.evaluate(e=>{
              for(let i=0;i<9&&document.activeElement!==e;i++)window.fixture.focusStep('down');
              return document.activeElement===e && window.fixture.activateFocused();
            });
            assert.ok(activated,name);
          }
        }
      }
      assert.deepEqual(await page.evaluate(()=>window.fixture.calls),[...geometry.names,...geometry.names,...geometry.names]);
      assert.deepEqual(errors,[]);assert.deepEqual(external,[]);
      console.log(width+'x'+height+' touch/keyboard/gamepad checks passed');
      await page.close();
    }
  } finally { await browser.close(); }
} finally { await vite.close(); }
