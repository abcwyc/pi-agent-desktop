import assert from 'node:assert/strict';
import {build} from 'esbuild';
import {mkdir, readFile, writeFile} from 'node:fs/promises';
import {createServer} from 'node:http';
import {chromium} from 'playwright';

const out = 'test-results/settings-controls';
await mkdir(out, {recursive:true});
await build({entryPoints:['e2e/settings-controls.fixture.jsx'], bundle:true, platform:'browser', format:'iife',
  outfile:out+'/fixture.js', define:{'process.env':'{"NODE_ENV":"production"}'}, jsx:'automatic', logLevel:'warning'});
const js = await readFile(out+'/fixture.js');
const css = (await Promise.all(['app/globals.css','app/settings.css','app/native-theme.css'].map(p=>readFile(p,'utf8'))))
  .map(s=>s.replace(/^@import[^;]*;/gm,'')).join('\n');
const names = ['Explore','General purpose','Plan'];
const profiles = names.map((displayName,i)=>({name:['explore','general-purpose','plan'][i], displayName,
  scope:'builtin', enabled:true, description:'Built-in assistant', systemPrompt:'Help with the task.', tools:['read'],
  loadSkills:false, loadExtensions:false, inheritContext:false, runInBackground:false, promptMode:'append'}));
const mcpServers = ['docs','search','issues'].map(name=>({name, scope:'global', sourcePath:'D:/fixture/mcp.json',
  configKey:name, enabled:true, validated:true, envNames:[], headerNames:[], usesOAuth:false, commandFields:[],
  variableReferences:[], masked:false, transport:'http', exposure:'codemode', url:'https://example.invalid/'+name}));
const counts = {extensions:0, skills:0, prompts:0, themes:0};
const data = {
  '/api/terminal/settings':{shell:'auto',defaultShell:'PowerShell 7',options:[{value:'C:/PowerShell/pwsh.exe',label:'PowerShell 7'}],unavailable:false},
  '/api/chat-settings':{model:null,thinkingLevel:null,instructions:'',allowedTools:[],confirmSave:false,instructionsMaxChars:8000},
  '/api/agent-behavior':{autoCompaction:true,autoRetry:true,steeringMode:'one-at-a-time',followUpMode:'all'},
  '/api/updates':{components:[],updates:[]},
  '/api/subagents/profiles':{profiles}, '/api/subagents/settings':{enabled:true,maxConcurrent:4},
  '/api/models':{models:{}, modelList:[], defaultModel:null, thinkingLevels:{}, thinkingLevelMaps:{}, thinkingLevelPins:{}},
  '/api/auth/providers':{oauthProviders:[],apiKeyProviders:[]},
  '/api/models-config':{providers:{Example:{api:'openai-completions',baseUrl:'https://example.invalid',models:[{id:'first-model'},{id:'second-model'}]}}},
  '/api/models/enabled':{error:'No model calls in UI tests'},
  '/api/skills':{skills:['Review','Design','Test'].map(name=>({name,description:'Test skill',filePath:'D:/fixture/'+name+'/SKILL.md',
    baseDir:'D:/fixture/'+name,disableModelInvocation:false,sourceInfo:{source:'user',scope:'user'}})),diagnostics:[],projectResourcesLoaded:true},
  '/api/skills/content':{content:'Read the brief before reviewing the design.'},
  '/api/plugins/search':{packages:[],nextOffset:null},
  '/api/plugins':{packages:[],standaloneExtensions:['First extension','Second extension','Third extension'].map(name=>({
    name,kind:'extension',scope:'global',path:'D:/fixture/'+name+'.ts',relativePath:name+'.ts',enabled:true})),
    totals:counts,diagnostics:[],projectResourcesLoaded:true},
  '/api/mcp':{mcp:{available:true},codemode:{sandbox:{state:'available'},builtinDisabled:false,preference:'automatic'},
    files:[{scope:'global',path:'D:/fixture/mcp.json',exists:true,problems:[]}],servers:mcpServers},
};
const server = createServer((req,res)=>{
  const path = new URL(req.url,'http://localhost').pathname;
  if(path.startsWith('/api/')) {
    res.setHeader('Content-Type','application/json');
    res.end(JSON.stringify(path.startsWith('/api/files/')
      ? {content:'# Preview\n\nTest document.',size:26,nextOffset:26,truncated:false}
      : data[path] ?? {})); return;
  }
  res.setHeader('Content-Type',path==='/fixture.js'?'text/javascript':path==='/style.css'?'text/css':'text/html; charset=utf-8');
  res.end(path==='/fixture.js'?js:path==='/style.css'?css:
    '<!doctype html><html><head><meta name="viewport" content="width=device-width,initial-scale=1"><link rel="stylesheet" href="/style.css"><style>.sr-only{position:absolute;width:1px;height:1px;padding:0;margin:-1px;overflow:hidden;clip:rect(0,0,0,0);white-space:nowrap;border:0}*,*::before,*::after{transition:none!important}</style></head><body><div id="root"></div><script src="/fixture.js"></script></body></html>');
});
await new Promise(r=>server.listen(0,'127.0.0.1',r));
const base = 'http://127.0.0.1:'+server.address().port;
const browser = await chromium.launch({channel:process.env.E2E_BROWSER_CHANNEL});
const results = [];
const near = (actual,expected,label)=>assert.ok(Math.abs(actual-expected)<0.6,`${label}: ${actual}, expected ${expected}`);
async function segments(page, group) {
  await group.scrollIntoViewIfNeeded();
  const metrics = await group.evaluate(el=>{
    const outer=el.getBoundingClientRect(), style=getComputedStyle(el);
    return {radius:parseFloat(style.borderRadius),inset:parseFloat(style.paddingTop),
      rows:[...el.children].map(child=>{const box=child.getBoundingClientRect(),s=getComputedStyle(child);return {
        x:box.x,y:box.y,right:box.right,bottom:box.bottom,topInset:box.top-outer.top,bottomInset:outer.bottom-box.bottom,
        leftInset:box.left-outer.left,rightInset:outer.right-box.right,radius:parseFloat(s.borderRadius),border:parseFloat(s.borderRightWidth)};})};
  });
  near(metrics.rows[0].leftInset,4,'segment leading inset'); near(metrics.rows.at(-1).rightInset,4,'segment trailing inset');
  for(const row of metrics.rows){near(row.topInset,4,'segment top inset');near(row.bottomInset,4,'segment bottom inset');near(metrics.radius-row.radius,4,'concentric segment radius');near(row.border,0,'no inner divider');}
  for(let i=1;i<metrics.rows.length;i++)near(metrics.rows[i].x-metrics.rows[i-1].right,4,'segment gap matches the outer inset and settings row gap');
  const selected = group.locator(':scope > [aria-checked="true"], :scope > [aria-pressed="true"], :scope > label:has(input:checked)');
  assert.equal(await selected.count(),1,'one selected segment');
  const fill = await selected.evaluate(el=>getComputedStyle(el).backgroundColor);
  await selected.hover(); assert.equal(await selected.evaluate(el=>getComputedStyle(el).backgroundColor),fill,'selected fill must survive hover');
  const next = group.locator(':scope > button:not([aria-checked="true"]):not([aria-pressed="true"]):not(:disabled), :scope > label:not(:has(input:checked))').first();
  if(await next.count()){
    await next.hover(); assert.equal(await selected.evaluate(el=>getComputedStyle(el).backgroundColor),fill,'neighbor hover must preserve selection');
    const target = await next.evaluate(el=>el.tagName==='LABEL');
    // A group of radio buttons is one Tab stop, its checked one; arrows reach the others.
    const radio = await next.getAttribute('role')==='radio';
    const ring = radio ? selected : next;
    const focus = target ? next.locator('input') : ring;
    await focus.focus(); await page.keyboard.press('Tab'); await page.keyboard.press('Shift+Tab');
    assert.ok(await ring.evaluate(el=>parseFloat(getComputedStyle(el).outlineWidth)>=2),'segment keyboard focus must be visible');
  }
  return metrics;
}
try {
  for(const theme of ['light','dark']) for(const width of [1280,390,320]) {
    const page = await browser.newPage({viewport:{width,height:900},colorScheme:theme});
    const errors=[];page.on('pageerror',e=>errors.push(e.message));
    await page.route('**/*',route=>route.request().url().startsWith(base)?route.continue():route.abort());
    const locale = process.env.E2E_WORKSPACE_VISUAL === '1' ? 'zh-CN' : 'en';
    await page.addInitScript(({theme,locale})=>{localStorage.setItem('pi-theme',theme);localStorage.setItem('pi-locale',locale);},{theme,locale});
    for(const section of ['general','appearance','agents','models','skills','plugins','mcp']) {
      await page.goto(base+'/?section='+section);
      const host = page.locator('.settings-section-host:not([hidden])');
      await host.waitFor().catch(async error=>{await page.screenshot({path:out+'/failure.png'});throw new Error(`${theme}/${width}/${section}: ${errors.join('; ')}; ${error.message}`);});
      if(width<=640) {
        const header = await page.locator('.settings-dialog-header').evaluate(el=>{
          const back = el.querySelector('.settings-phone-back');
          const text = back.querySelector('span');
          const title = el.querySelector('.settings-dialog-title').getBoundingClientRect();
          const close = el.querySelector('.settings-dialog-close');
          return {fits:text.scrollWidth<=text.clientWidth, center:title.left+title.width/2,
            sizes:[back,close].map(button=>Math.min(button.offsetWidth,button.offsetHeight))};
        });
        assert.ok(header.fits, `${section}: Settings back label must fit at ${width}px`);
        near(header.center,width/2, 'phone heading stays centered');
        assert.ok(header.sizes.every(size=>size>=44),`phone back/close targets: ${header.sizes}`);
        if(section==='appearance') {
          const close=page.locator('.settings-dialog-close');
          await close.hover();
          const chip=await close.evaluate(el=>{
            const style=getComputedStyle(el);
            return [style.backgroundClip,el.clientWidth-2*parseFloat(style.paddingLeft),el.clientHeight-2*parseFloat(style.paddingTop)];
          });
          assert.deepEqual(chip,['content-box',28,28]);
          await close.focus();await page.keyboard.press('Tab');await page.keyboard.press('Shift+Tab');
          assert.ok(await close.evaluate(el=>el.matches(':focus-visible') && parseFloat(getComputedStyle(el).outlineWidth)>=2));
        }
      }
      const surfaces=await host.evaluate(el=>{
        const main=el.closest('.settings-dialog-main');
        const effective=(node)=>{
          while(node){const color=getComputedStyle(node).backgroundColor;if(color!=='rgba(0, 0, 0, 0)')return color;node=node.parentElement;}
        };
        return {expected:getComputedStyle(main).backgroundColor,actual:[...el.querySelectorAll('.settings-general,.config-panel-surface,.config-sidebar,.config-detail,.config-footer')].map(effective)};
      });
      assert.ok(surfaces.actual.length>0);
      for(const color of surfaces.actual)assert.equal(color,surfaces.expected,`${section} content, sidebar and footer must share General/Appearance's surface`);
      if(theme==='light')assert.equal(surfaces.expected,'rgb(255, 255, 255)');
      if(section==='general'||section==='appearance') {
        // Server-backed choices have no selection until their values arrive.
        if(section==='general')await host.getByRole('radiogroup',{name:locale==='en'?'Deliver steering messages':'引导消息投递方式'}).locator('[aria-checked="true"]').waitFor();
        const groups = host.locator('.settings-language-options,.settings-theme-options,.settings-send-mode-options,.settings-choice-group');
        assert.ok(await groups.count()>0);
        for(const group of await groups.all()) await segments(page,group);
        // Language choice must keep geometry after label lengths change.
        if(section==='general'){
          await host.getByRole('radio',{name:'简体中文',exact:true}).click();
          for(const group of await groups.all())await segments(page,group);
          await page.screenshot({path:`${out}/${theme}-${width}-general.png`});
        } else {
          const previews = host.locator('.settings-theme-preview');
          assert.deepEqual(await previews.evaluateAll(nodes=>nodes.map(node=>node.dataset.mode)), ['auto','light','dark']);
          const [system,light,dark] = await previews.evaluateAll(nodes=>nodes.map(node=>getComputedStyle(node).backgroundColor));
          assert.notEqual(light,dark);
          assert.equal(system,theme==='light'?light:dark);
          await page.mouse.move(0,0);
          await page.screenshot({path:`${out}/${theme}-${width}-appearance.png`});
        }
      } else {
        const list = host.locator('.config-sidebar-list'); const rows=list.locator('.config-sidebar-item');
        await rows.nth(2).waitFor();
        const intro = host.locator('.settings-resource-intro');
        assert.equal(await intro.isVisible(), width>640);
        assert.doesNotMatch(await intro.innerText(),/settingsResource\./);
        const add = host.locator('.config-list-action-button');
        assert.ok((await add.boundingBox()).y < (await list.boundingBox()).y, `${section}: add precedes rows`);
        assert.ok(await list.locator('.config-resource-summary').count()>0,section);
        assert.equal(await host.locator('.config-detail').isVisible(),false);
        if (process.env.E2E_WORKSPACE_VISUAL==='1') {
          await page.mouse.move(0,0);
          await page.screenshot({path:`${out}/${theme}-${width}-${section}-list.png`,animations:'disabled'});
        }
        const selectedName = await rows.nth(1).locator('.config-sidebar-text').innerText();
        await rows.nth(1).click();
        const detail = host.locator('.config-detail');
        await detail.locator('.config-detail-header').first().waitFor();
        assert.ok(await detail.evaluate(el=>el.scrollWidth<=el.clientWidth+1),`${section}: ${width}px detail must fit`);
        await page.mouse.move(0,0);
        await page.screenshot({path:`${out}/${theme}-${width}-${section}-detail.png`,animations:'disabled'});
        // A phone opens the row's detail as its own level (P1); Back returns to the list, selection kept.
        if(width<=640){
          await host.locator('.config-split-view[data-pane="detail"]').waitFor();
          assert.equal(await page.locator('.settings-dialog-title').innerText(),selectedName,'phone title excludes summary');
          const targets = await detail.locator('.config-detail-actions .config-button, .config-detail-actions .config-switch').evaluateAll(nodes=>nodes.map(el=>{
            const hit=getComputedStyle(el,'::before');
            return Math.max(el.offsetHeight,parseFloat(hit.height)||0);
          }));
          assert.ok(targets.every(size=>size>=44),`${section}: detail touch targets ${targets}`);
          await page.locator('.settings-phone-back').click();
        } else {
          await host.locator('.settings-detail-back').click();
          assert.ok(await rows.nth(1).evaluate(el=>document.activeElement===el));
        }
        await host.locator('.config-split-view[data-pane="list"]').waitFor();
        await page.mouse.move(0,0);
        const selectedFill=await rows.nth(1).evaluate(el=>getComputedStyle(el).backgroundColor);
        await rows.nth(1).hover();
        assert.equal(await rows.nth(1).evaluate(el=>getComputedStyle(el).backgroundColor),selectedFill,'list selection must survive hover');
        await rows.nth(2).hover();
        const geometry=await rows.evaluateAll(rows=>rows.map(el=>{const b=el.getBoundingClientRect(),p=el.closest('.config-sidebar-list').getBoundingClientRect(),s=getComputedStyle(el);return {
          x:b.x,y:b.y,bottom:b.bottom,leftInset:b.left-p.left,rightInset:p.right-b.right,fill:s.backgroundColor,
          adjacent:el.previousElementSibling?.matches('.config-sidebar-item'),
          // Models' "+ Model" shares its row with the A–Z sort button (M5): the footer, not the item, reaches the trailing inset.
          footerRightInset:el.closest('.models-sidebar-model-footer')?(p.right-el.closest('.models-sidebar-model-footer').getBoundingClientRect().right):null,
          selected:el.getAttribute('aria-current')==='page',hovered:el.matches(':hover'),pill:getComputedStyle(el,'::before').width};}));
        for(const row of geometry){near(row.leftInset,8,section+' leading inset');near(row.footerRightInset??row.rightInset,8,section+' trailing inset');}
        for(let i=1;i<geometry.length;i++)if(geometry[i].adjacent)near(geometry[i].y-geometry[i-1].bottom,4,section+' adjacent rows');
        assert.ok(geometry[1].selected&&geometry[2].hovered);
        assert.ok(geometry.slice(1,3).every(row=>row.fill!=='rgba(0, 0, 0, 0)'));
        near(parseFloat(geometry[1].pill),3,'selected row pill');
        if(width===1280||section==='agents')await page.screenshot({path:`${out}/${theme}-${width}-${section}.png`});
        await rows.nth(2).focus();await page.keyboard.press('Tab');await page.keyboard.press('Shift+Tab');
        assert.ok(await rows.nth(2).evaluate(el=>parseFloat(getComputedStyle(el).outlineWidth)>=2));
        if(section==='agents'){
          if(width<=390)assert.ok(await host.locator('.agents-feature-copy').evaluate(el=>el.clientWidth>innerWidth*0.8),'sub-agent description needs its own line');
          await host.locator('.config-list-action-button').click();
          await segments(page,host.locator('.config-scope-switch'));
        }
      }
      assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),true,'document must not overflow');
      results.push({theme,width,section});
    }
    await page.goto(base+'/?panel=file');
    const modes=page.locator('.file-viewer-mode-switch');await modes.waitFor();
    await segments(page,modes);
    await modes.locator('button[aria-pressed="false"]').first().click();await segments(page,modes);
    await page.goto(base+'/?panel=tools');
    const toolRows=page.locator('.tool-definitions-item');await toolRows.nth(2).waitFor();
    await toolRows.nth(1).click();await toolRows.nth(2).hover();
    const toolGeometry=await toolRows.evaluateAll(rows=>rows.map(el=>{
      const b=el.getBoundingClientRect(),p=el.parentElement.getBoundingClientRect();
      return {top:b.top,bottom:b.bottom,left:b.left-p.left,right:p.right-b.right};
    }));
    for(const row of toolGeometry){near(row.left,8,'tool list leading inset');near(row.right,8,'tool list trailing inset');}
    for(let i=1;i<toolGeometry.length;i++)near(toolGeometry[i].top-toolGeometry[i-1].bottom,4,'tool rows');
    const toolFill=await toolRows.nth(1).evaluate(el=>getComputedStyle(el).backgroundColor);
    await toolRows.nth(1).hover();assert.equal(await toolRows.nth(1).evaluate(el=>getComputedStyle(el).backgroundColor),toolFill);
    assert.deepEqual(errors,[]);await page.close();
  }
  for (const [width, theme, locale, term] of [[1280, 'light', 'zh-CN', '主题'], [760, 'dark', 'en', 'theme'], [320, 'dark', 'zh-TW', '主題']]) {
    const page = await browser.newPage({viewport:{width, height:780},colorScheme:theme,hasTouch:width===320});
    page.setDefaultTimeout(5000);
    const errors = [];
    page.on('pageerror', error => errors.push(error.message));
    await page.addInitScript(locale => localStorage.setItem('pi-locale', locale), locale);
    await page.goto(base+'/?section=general');
    const back = page.locator('.settings-phone-back');
    if (width === 320) await back.click();
    const input = page.locator('.settings-search input');
    await input.fill('not-a-setting-331');
    await page.locator('.settings-search [role=status]').waitFor();
    await input.press('Escape');
    assert.equal(await input.inputValue(), '');
    await input.fill(term);
    await input.dispatchEvent('keydown', { key: 'Enter', isComposing: true });
    assert.equal(await input.inputValue(), term, 'IME confirmation must not navigate');
    await input.press('ArrowDown');
    const option = page.locator('.app-combobox-menu [role=option][aria-selected=true]');
    await option.waitFor();
    const box = await option.boundingBox();
    assert.ok(box.x >= 0 && box.x + box.width <= width);
    await page.screenshot({path:`${out}/search-${width}.png`, animations:'disabled'});
    await input.press('Enter');
    await page.locator('.settings-appearance-controls:focus').waitFor();
    if (width === 320) await back.click();
    await input.fill('proxy');
    await page.locator('.app-combobox-menu [role=option]').first().click();
    await page.locator('.network-proxy-section:focus').waitFor();
    await page.screenshot({path:`${out}/proxy-${width}.png`,animations:'disabled'});
    if (width === 320) await back.click();
    await input.fill('font size');
    await input.press('Enter');
    await page.locator('.settings-chat-option:focus #settings-chat-content-font-size').waitFor();
    for (const [query,selector] of [
      [locale==='en'?'notifications':'通知','[data-topic=sound]:focus'],
      [locale==='en'?'permissions':locale==='zh-CN'?'权限':'權限','.settings-chat-option:focus #settings-chats-tools'],
      [locale==='en'?'model services':locale==='zh-CN'?'模型服务':'模型服務',width===320?'.settings-section-host:focus .models-service-filter':'.settings-resource-intro:focus'],
    ]) {
      if (width === 320) await back.click();
      // Let the preceding destination's scrollIntoView dispatch its scroll event
      // before opening the next popover (AppCombobox dismisses on outside scroll).
      await page.evaluate(()=>new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(()=>resolve()))));
      await input.fill(query);
      await input.press('ArrowDown');
      await option.waitFor();
      await input.press('Enter');
      await page.locator(selector).waitFor();
    }
    assert.deepEqual(errors, []);
    await page.close();
  }
  // Local filters must not query the catalog, select a different detail, or offer
  // whole-group writes on a subset. Use private-field sentinels as negative matches.
  for (const [width,theme,locale] of [[1280,'light','zh-CN'],[390,'dark','en'],[320,'dark','zh-TW']]) {
    const page = await browser.newPage({viewport:{width,height:860},colorScheme:theme,hasTouch:width<640});
    page.setDefaultTimeout(6000);
    const errors = [], writes = [];
    page.on('pageerror',e=>errors.push(e.message));
    await page.addInitScript(locale=>localStorage.setItem('pi-locale',locale),locale);
    const installed = {...data['/api/plugins'],packages:['npm:@demo/reader@1.2.0','/private/local-only'].map(source=>({
      source,scope:'global',status:'missing',disabled:false,filtered:false,counts,resources:[],canCheckForUpdates:false,
    }))};
    const local = {...data['/api/skills'],skills:data['/api/skills'].skills.map(s=>({...s,disableModelInvocation:s.name==='Design'}))};
    const writable = {...profiles[0],name:'helper',displayName:'Helper',scope:'project',filePath:'D:/fixture/helper.md'};
    let catalogRequests = 0, skillRequests = 0;
    await page.route('**/*',route=>{
      const req=route.request(),path=new URL(req.url()).pathname;
      if(!req.url().startsWith(base))return route.abort();
      if(path==='/api/plugins/search')catalogRequests++;
      if(path==='/api/skills' && ++skillRequests===1)return route.fulfill({status:503,json:{error:'Fixture unavailable'}});
      if(path==='/api/skills')return route.fulfill({json:local});
      if(path==='/api/plugins')return route.fulfill({json:installed});
      if(path==='/api/subagents/profiles')return route.fulfill({json:{profiles:[writable,...profiles]}});
      if(path==='/api/skills/content')return route.fulfill({json:{content:'Review changes.'}});
      return route.continue();
    });
    page.on('request',req=>{if(req.method()!=='GET' && ['/api/skills','/api/plugins','/api/mcp','/api/subagents/profiles'].includes(new URL(req.url()).pathname))writes.push(req.method());});
    for(const [section,term,negative] of [['skills','DESIGN','fixture'],['plugins','reader','local-only'],['agents','general-purpose','Help with'],['mcp','issues','example.invalid']]) {
      await page.goto(base+'/?section='+section);
      const sidebar=page.locator('.config-sidebar'), input=sidebar.locator('.config-list-filter input');
      const rows=sidebar.locator('.config-sidebar-item'), switches=sidebar.locator('.config-sidebar-group-switch');
      if(section==='skills')await sidebar.locator('.config-sidebar-message.is-error button').click();
      await rows.nth(2).waitFor();
      if(section!=='agents')await switches.first().waitFor();
      if(section==='agents' && width===1280){
        await rows.first().click();
        await page.locator('.agents-system-prompt').fill('Unsaved draft');
        await page.keyboard.press('Escape');
        await input.waitFor();
      }
      await input.fill(negative);
      await sidebar.locator('.config-filter-status').waitFor();
      assert.equal(await sidebar.locator('.config-sidebar-group-count').count(),0,section);
      await input.fill(' '+term+' ');
      await sidebar.locator('.config-sidebar-group-count').waitFor();
      assert.deepEqual(await sidebar.locator('.config-sidebar-group-count').allTextContents(),['1']);
      assert.equal(await switches.count(),0,section+' cannot change a filtered group');
      const outside=page.locator('.config-detail .config-detail-stack.is-fill > .config-notice');
      if(width===1280 && (section==='skills'||section==='agents'))await outside.waitFor({state:'attached'});
      if(section==='plugins')await sidebar.locator('.plugin-marketplace-entry').waitFor();
      if(section==='skills'||section==='plugins')await sidebar.locator('.config-row-badge').waitFor();
      await input.dispatchEvent('keydown',{key:'Escape',isComposing:true});
      assert.equal(await input.inputValue(),' '+term+' ');
      assert.ok(await sidebar.evaluate(el=>el.scrollWidth<=el.clientWidth),section+' sidebar fits');
      await page.screenshot({path:`${out}/filter-${section}-${width}.png`,animations:'disabled'});
      if(section==='agents' && width===1280){
        const prompt=page.locator('.agents-system-prompt');
        assert.equal(await prompt.inputValue(),'Unsaved draft');
        await input.fill('helper');
        await rows.last().click();
        assert.equal(await prompt.inputValue(),'Unsaved draft');
        await page.locator('.settings-detail-back').click();
        await input.fill(' '+term+' ');
      }
      await rows.last().click();
      assert.equal(await outside.count(),0);
      await page.locator('.config-split-view[data-pane="detail"]').waitFor();
      await page.locator(width<=640?'.settings-phone-back':'.settings-detail-back').click();
      await input.waitFor();
      assert.equal(await input.inputValue(),' '+term+' ');
      await input.press('Escape');
      assert.equal(await input.inputValue(),'');
      if(section!=='agents')await switches.first().waitFor();
      await input.fill(section==='plugins'?'Second extension':'zzz');
      if(section==='plugins')assert.equal(await rows.count(),2,'market and matching extension');
      await sidebar.locator('.config-list-filter button').click();
      assert.ok(await input.evaluate(el=>document.activeElement===el));
    }
    assert.deepEqual(errors,[]);assert.deepEqual(writes,[]);assert.ok(catalogRequests<=1);
    await page.close();
  }
  // Single-row switches never navigate, toggle another entry or submit the detail form.
  for (const section of ['skills','agents','mcp','plugins']) {
    const page=await browser.newPage({viewport:{width:1024,height:800}});
    const changes=[];
    const pkg={source:'npm:fixture',scope:'global',status:'loaded',disabled:false,filtered:false,counts,resources:[],version:'1.0'};
    await page.route('**/api/**',async route=>{
      const req=route.request(), path=new URL(req.url()).pathname;
      if(req.method()==='GET'){
        if(path==='/api/plugins')return route.fulfill({json:{...data[path],packages:[pkg]}});
        return route.continue();
      }
      const body=req.postDataJSON();
      changes.push(body);
      const json=section==='agents'?{profile:{...profiles[0],enabled:false}}
        :section==='plugins'?{...data[path],packages:[{...pkg,disabled:true}]}
        :section==='mcp'?{...data[path],servers:mcpServers.map((s,i)=>i?s:{...s,enabled:false})}
        :{success:true};
      await route.fulfill({json});
    });
    await page.goto(base+'/?section='+section);
    const rows=page.locator('.config-resource-row');
    const name=await rows.first().locator('.config-sidebar-text').innerText();
    const row=rows.filter({has:page.getByText(name,{exact:true})});
    const toggle=row.getByRole('switch');
    await toggle.click();
    await row.locator('[role=switch][aria-checked=false]').waitFor();
    assert.ok(await row.isVisible());
    assert.equal(changes.length,1);
    assert.equal(await page.locator('.config-detail').isVisible(),false);
    if(section==='agents')assert.equal(changes[0].enabled,false);
    if(section==='skills')assert.equal(changes[0].disableModelInvocation,true);
    if(section==='plugins'||section==='mcp')assert.equal(changes[0].action,'disable');
    await page.close();
  }
  // Exercise the real model editor with local responses only. A filtered model must
  // still point at its original draft slot, and an old probe must not certify an edit.
  for (const [width, theme] of [[1280, 'light'], [390, 'dark'], [320, 'light']]) {
    const page = await browser.newPage({viewport:{width,height:860}, colorScheme:theme});
    page.setDefaultTimeout(6000);
    const errors = [];
    page.on('pageerror', error => errors.push(error.message));
    await page.addInitScript(() => localStorage.setItem('pi-locale', 'zh-CN'));
    await page.route('**/*', route => route.request().url().startsWith(base) ? route.continue() : route.abort());
    let authRequests = 0;
    await page.route('**/api/auth/providers', route => ++authRequests === 1
      ? route.fulfill({status:503,json:{error:'unavailable'}})
      : route.fulfill({json:{oauthProviders:[{id:'example-oauth',name:'Example Cloud',loggedIn:true}],
        apiKeyProviders:[{id:'example-api',displayName:'Example API',configured:true,modelCount:2}]}}));
    await page.route('**/api/models-config', route => route.fulfill({json:{providers:{Example:{
      api:'openai-completions',baseUrl:'https://private-host.invalid',models:[{id:'first-model'},
        {id:'second-model',name:'Vision Pro',reasoning:true,input:['text','image']}]}}}}));
    let release;
    const gate = new Promise(resolve => { release = resolve; });
    let probes = 0;
    await page.route('**/api/models-config/test', async route => {
      const request = ++probes;
      if (request === 1) await gate;
      await route.fulfill({json:request === 2
        ? {ok:false,status:401,latencyMs:184,error:'Invalid credentials: '+ 'x'.repeat(120)}
        : {ok:true,status:200,latencyMs:240,responseText:'OK'}});
    });
    await page.goto(base+'/?section=models');
    await page.locator('.models-auth-warning button').click();
    await page.getByText('Example Cloud',{exact:true}).waitFor();
    const search = page.locator('.models-service-filter input');
    await search.fill('private-host');
    await page.locator('.models-filter-empty').waitFor();
    await search.press('Escape');
    assert.equal(await search.inputValue(),'');
    await search.fill('VISION pro');
    const row = page.locator('.models-sidebar-indented-item');
    assert.equal(await row.count(),1);
    assert.equal(await row.locator('.model-capability').count(),2);
    assert.equal(await row.getAttribute('draggable'),'false');
    await row.click();
    const id = page.getByPlaceholder('model-id',{exact:true});
    assert.equal(await id.inputValue(),'second-model');
    const test = page.locator('button[title="测试模型连接"]');
    const feedback = page.locator('.model-test-feedback');
    assert.equal(probes,0);
    await test.click();
    await page.locator('[data-phase="testing"]').waitFor();
    await id.fill('updated-model');
    await feedback.waitFor({state:'detached'});
    await test.click();
    await feedback.getByText('HTTP 401').waitFor();
    const stale = page.waitForResponse('**/api/models-config/test');
    release();
    await (await stale).finished();
    await feedback.locator('summary').click();
    assert.match(await feedback.innerText(), /184 ms/);
    assert.match(await feedback.innerText(), /Invalid credentials/);
    assert.equal(await feedback.getAttribute('data-phase'),'error');
    assert.ok(await feedback.evaluate(el=>el.scrollWidth<=el.clientWidth+1));
    await page.screenshot({path:`${out}/model-test-${width}.png`,animations:'disabled'});
    await test.click();
    await feedback.getByText('HTTP 200').waitFor();
    assert.equal(await feedback.getAttribute('data-phase'),'success');
    await page.locator('.model-advanced-toggle').click();
    await page.locator('#model-advanced-settings').waitFor();
    await page.locator(width<=640?'.settings-phone-back':'.settings-detail-back').click();
    assert.equal(await search.inputValue(),'');
    await page.locator('.config-sidebar-item').filter({hasText:'first-model'}).click();
    assert.equal(await id.inputValue(),'first-model');
    assert.deepEqual(errors,[]);
    await page.close();
  }
  const touch = await browser.newPage({viewport:{width:390,height:900},hasTouch:true,isMobile:true});
  await touch.goto(base+'/?section=general');
  await touch.locator('.settings-language-option').first().waitFor();
  await touch.locator('.settings-dialog-surface').evaluate(el=>Promise.all(el.getAnimations({subtree:true}).map(animation=>animation.finished)));
  const heights=await touch.locator('.settings-language-option,.settings-send-mode-option,.settings-choice-option').evaluateAll(rows=>rows.map(el=>el.getBoundingClientRect().height));
  assert.ok(heights.length>0&&heights.every(h=>h>=44),'touch segments must retain 44px targets: '+heights.join(','));await touch.close();
  await writeFile(out+'/results.json',JSON.stringify(results,null,2));
  console.log('PASS: seven Settings sections, file preview/source and tool definitions, light/dark × 1280/390/320; list gaps, segment insets/radii, hover, focus and touch targets');
} finally {await browser.close();await new Promise(r=>server.close(r));}
