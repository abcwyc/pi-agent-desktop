import assert from 'node:assert/strict';
import {build} from 'esbuild';
import {mkdir,readFile,writeFile} from 'node:fs/promises';
import {createServer} from 'node:http';
import {chromium} from 'playwright';

const out='test-results/appearance';await mkdir(out,{recursive:true});
await build({entryPoints:['e2e/appearance.fixture.jsx'],bundle:true,platform:'browser',format:'iife',
  outfile:out+'/preview.js',define:{'process.env':'{"NODE_ENV":"production"}'},jsx:'automatic',logLevel:'warning'});
const js=await readFile(out+'/preview.js');
const css=(await Promise.all(['app/globals.css','app/settings.css','app/native-theme.css'].map(p=>readFile(p,'utf8'))))
  .map(s=>s.replace(/^@import[^;]*;/gm,'')).join('\n');
const serve=async(req,res)=>{
  if(req.url.startsWith('/api/')){
    res.setHeader('Content-Type','application/json');
    res.end(JSON.stringify(req.url.startsWith('/api/chat-settings')
      ?{model:null,thinkingLevel:null,instructions:'',allowedTools:[],confirmSave:false,instructionsMaxChars:8000}:{}));return;
  }
  res.setHeader('Content-Type',req.url==='/preview.js'?'text/javascript':req.url==='/style.css'?'text/css':'text/html; charset=utf-8');
  res.end(req.url==='/preview.js'?js:req.url==='/style.css'?css:
    '<!doctype html><html><head><meta name="viewport" content="width=device-width,initial-scale=1"><link rel="stylesheet" href="/style.css"><style>.sr-only{position:absolute;width:1px;height:1px;padding:0;margin:-1px;overflow:hidden;clip:rect(0,0,0,0);white-space:nowrap;border:0}</style></head><body><div id="root"></div><script src="/preview.js"></script></body></html>');
};
const server=createServer(serve);
await new Promise(r=>server.listen(0,'127.0.0.1',r));
const url='http://127.0.0.1:'+server.address().port;
const browser=await chromium.launch({channel:process.env.E2E_BROWSER_CHANNEL});
try{
  for(const theme of ['light','dark'])for(const width of [1464,1280,1024,800,640,390,320]){
    const page=await browser.newPage({viewport:{width,height:820},colorScheme:theme,reducedMotion:'reduce'});
    const errors=[];page.on('pageerror',e=>errors.push(e.message));
    await page.addInitScript(theme=>{localStorage.setItem('pi-theme',theme);localStorage.setItem('pi-locale','en');},theme);
    await page.goto(url);await page.locator('.settings-font-section').waitFor();
    // Chat backgrounds never change the shared window or settings canvas.
    const group=page.locator('.chat-bg-settings');
    const choose=mode=>group.locator('input[value="'+mode+'"]').locator('..').click();
    const preview=group.locator('.chat-bg-preview');
    assert.equal(await group.getByRole('radio').count(),4);
    await choose('solid');
    await group.locator('input[type=color]').fill('#ff5500');
    assert.match(await preview.evaluate(el=>getComputedStyle(el).backgroundImage),/255, 85, 0/);
    await choose('gradient');
    await group.locator('input[type=range]').first().press('ArrowRight');
    assert.match(await preview.evaluate(el=>getComputedStyle(el).backgroundImage),/136deg/);
    assert.equal(await group.evaluate(el=>el.scrollWidth<=el.clientWidth),true);
    if(width===1280||width===320) {
      await group.screenshot({path:`${out}/gradient-${theme}-${width}.png`});
      await page.reload();await preview.waitFor();
      assert.match(await preview.evaluate(el=>getComputedStyle(el).backgroundImage),/136deg/);
      const pick=page.waitForEvent('filechooser');
      await choose('image');
      await (await pick).setFiles(`${out}/gradient-${theme}-${width}.png`);
      await page.waitForFunction(()=>document.querySelector('.chat-bg-preview')?.style.background.includes('data:image/'));
      await page.reload();await preview.waitFor();
      assert.ok(await preview.evaluate(el=>el.style.background.includes('data:image/')));
      await group.getByRole('button',{name:'Reset'}).click();
    } else await choose('default');
    assert.equal(await preview.count(),0);
    assert.equal(await page.locator('html').getAttribute('data-background'),null,'No background attribute is set');
    const canvas=await page.locator('.settings-dialog-surface').evaluate(el=>{const cs=getComputedStyle(el);return {image:cs.backgroundImage,color:cs.backgroundColor};});
    assert.equal(canvas.image,'none','The canvas must be a flat colour, not a gradient');
    const [r,g,b]=canvas.color.match(/\d+(\.\d+)?/g).map(Number);
    assert.ok(Math.max(r,g,b)-Math.min(r,g,b)<=3,`The canvas must be neutral, got ${canvas.color}`);
    await page.getByRole('radio',{name:theme==='light'?'Dark':'Light',exact:true}).locator('..').click();
    await page.waitForFunction(t=>document.documentElement.dataset.theme===t,theme==='light'?'dark':'light');
    await page.getByRole('radio',{name:theme==='light'?'Light':'Dark',exact:true}).locator('..').click();
    await page.screenshot({path:`${out}/${theme}-${width}.png`});
    const palette = page.locator('.theme-palette');
    assert.ok(await palette.evaluate(el => el.scrollWidth <= el.clientWidth));
    if (theme === 'light' && (width === 1280 || width === 320)) {
      const color = palette.locator('input[type=color]');
      const sliders = palette.locator('input[type=range]');
      const selectMode = mode => page.locator('input[name=theme][value='+mode+']').locator('..').click();
      await color.fill('#008877');
      await sliders.first().fill('35');
      await sliders.last().fill('72');
      await selectMode('dark');
      assert.equal(await color.inputValue(), '#808080');
      await color.fill('#9955ee');
      await selectMode('auto');
      assert.equal(await color.inputValue(), '#008877');
      await page.emulateMedia({colorScheme:'dark'});
      await page.waitForFunction(() => document.documentElement.dataset.theme === 'dark');
      assert.equal(await color.inputValue(), '#9955ee');
      await palette.getByRole('button').click();
      assert.equal(await page.locator('html').getAttribute('data-tinted'), null);
      await page.emulateMedia({colorScheme:'light'});
      await page.waitForFunction(() => document.documentElement.dataset.theme === 'light');
      assert.equal(await sliders.first().inputValue(), '35');
      await page.reload();
      assert.equal(await sliders.last().inputValue(), '72');
      assert.match(await page.locator('.settings-dialog-main').evaluate(el=>getComputedStyle(el).backgroundImage), /linear-gradient/);
    }
    assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),true);
    assert.equal(await page.locator('.settings-theme-options').evaluate(el=>el.scrollWidth<=el.clientWidth),true,'Mode labels must fit without clipping');
    assert.deepEqual(errors,[]);await page.close();
  }
  await writeFile(out+'/results.json',JSON.stringify({themes:['light','dark'],widths:[1464,1280,1024,800,640,390,320]},null,2));
  console.log('PASS: chat backgrounds, image import, restore, neutral settings, light/dark, desktop and narrow widths');
}finally{await browser.close();await new Promise(r=>server.close(r));}
