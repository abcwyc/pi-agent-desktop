import assert from 'node:assert/strict';
import {build} from 'esbuild';
import {mkdir,readFile,writeFile} from 'node:fs/promises';
import {createServer} from 'node:http';
import {chromium} from 'playwright';
import {contrast} from './themes.mjs';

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

// Measure the rendered control states, not just the root tokens: a literal
// white label once overrode the dark theme's foreground on a white hover fill.
async function checkWorkbenchControls(page, theme, width) {
  await page.setContent(`<!doctype html><html class="${theme}" data-theme="${theme}">
    <head><link rel="stylesheet" href="${url}/style.css"></head><body>
    <button class="native-button native-button-primary">Update</button>
    <button class="chat-shell-prompt-button">Allow</button>
    <div class="task-seg"><button aria-pressed="true">Tasks</button><button>Calendar</button></div>
    <div class="task-seg is-small"><button aria-pressed="true">Week</button><button>Month</button></div>
    </body></html>`);
  for (const selector of ['.native-button-primary', '.chat-shell-prompt-button']) {
    const button = page.locator(selector);
    await button.hover();
    await button.evaluate(el => Promise.all(el.getAnimations().map(animation => animation.finished)));
    const [text, fill] = await button.evaluate(el => [getComputedStyle(el).color, getComputedStyle(el).backgroundColor]);
    assert.ok(contrast(text, fill, fill) >= 4.5, `${theme}: ${selector} hover ${text} on ${fill}`);
  }
  const switches = await page.locator('.task-seg').evaluateAll(groups => groups.map(group => {
    const style = getComputedStyle(group);
    const row = getComputedStyle(group.firstElementChild);
    return [style.paddingTop, style.columnGap, style.borderRadius, row.borderRadius, row.minHeight];
  }));
  assert.equal(switches.length, 2);
  for (const [i, metrics] of switches.entries()) {
    assert.deepEqual(metrics, ['4px', '4px', '9px', '5px', width === 320 ? '44px' : i ? '24px' : '32px']);
  }
}
try{
  for(const theme of ['light','dark'])for(const width of [1464,1280,1024,800,640,390,320]){
    const page=await browser.newPage({viewport:{width,height:820},colorScheme:theme,reducedMotion:'reduce'});
    const errors=[];page.on('pageerror',e=>errors.push(e.message));
    await page.addInitScript(theme=>{localStorage.setItem('pi-theme',theme);localStorage.setItem('pi-locale','en');},theme);
    await page.goto(url);
    const compact = page.locator('[data-topic=compact] [role=switch]');
    await compact.click();
    await page.reload();
    await page.locator('html[data-compact-chat]').waitFor();
    await compact.click();
    assert.equal(await page.locator('html').getAttribute('data-compact-chat'),null);
    assert.equal(await page.locator('.settings-font-section').isVisible(),false);
    // Appearance uses a flat canvas: no background washes, one flat neutral canvas.
    assert.equal(await page.locator('input[name="background"]').count(),0,'Background choices were removed');
    assert.equal(await page.locator('html').getAttribute('data-background'),null,'No background attribute is set');
    const canvas=await page.locator('.settings-dialog-surface').evaluate(el=>{const cs=getComputedStyle(el);return {image:cs.backgroundImage,color:cs.backgroundColor};});
    assert.equal(canvas.image,'none','The canvas must be a flat colour, not a gradient');
    assert.equal(canvas.color,theme==='light'?'rgb(246, 247, 249)':'rgb(21, 23, 27)');
    await page.getByRole('radio',{name:theme==='light'?'Dark':'Light',exact:true}).locator('..').click();
    await page.waitForFunction(t=>document.documentElement.dataset.theme===t,theme==='light'?'dark':'light');
    await page.getByRole('radio',{name:theme==='light'?'Light':'Dark',exact:true}).locator('..').click();
    await page.waitForFunction(t=>document.documentElement.dataset.theme===t,theme);
    await page.mouse.move(0, 0);
    await page.screenshot({path:`${out}/${theme}-${width}.png`,animations:'disabled'});
    assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),true);
    assert.equal(await page.locator('.settings-theme-options').evaluate(el=>el.scrollWidth<=el.clientWidth),true,'Mode labels must fit without clipping');
    assert.deepEqual(errors,[]);await page.close();
    if (width === 1280 || width === 320) {
      const controls = await browser.newPage({viewport:{width,height:820},hasTouch:width===320});
      await checkWorkbenchControls(controls, theme, width);
      await controls.close();
    }
  }
  // WKWebView reports the forced native appearance until set_ui_theme clears
  // it. Emulate that feedback loop, including a reload with a stale override.
  for (const system of ['dark','light']) {
    const forced = system==='dark'?'light':'dark';
    const page=await browser.newPage({colorScheme:forced,reducedMotion:'reduce'});
    const calls=[];
    await page.exposeFunction('applyNativeTheme',async preference=>{
      calls.push(preference);
      await page.emulateMedia({colorScheme:preference==='auto'?system:preference});
    });
    await page.addInitScript(forced=>{
      localStorage.setItem('pi-locale','en');
      if(!localStorage.getItem('pi-theme'))localStorage.setItem('pi-theme',forced);
      window.__TAURI_INTERNALS__={invoke:async (command, args)=>{
        if(command==='set_ui_theme')await window.applyNativeTheme(args.theme);
      }};
    },forced);
    const check=async expected=>page.waitForFunction(t=>document.documentElement.dataset.theme===t && document.documentElement.classList.contains('dark')===(t==='dark'),expected,{timeout:5000});
    await page.goto(url);
    await check(forced);
    await page.locator('input[name=theme][value=auto]').locator('..').click();
    await check(system);
    assert.equal(calls.at(-1),'auto');
    assert.equal(await page.evaluate(()=>localStorage.getItem('pi-theme')),'auto');
    // Let the media-query change event for the first transition finish before
    // flipping it again. Chromium coalesces changes in the same frame.
    await page.evaluate(()=>new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(()=>resolve()))));
    await page.emulateMedia({colorScheme:forced});
    await check(forced);
    assert.equal(calls.at(-1),'auto','system changes must not pin the window');
    await page.reload();
    await check(system);
    assert.equal(calls.at(-1),'auto');
    await page.close();
  }
  await writeFile(out+'/results.json',JSON.stringify({themes:['light','dark'],widths:[1464,1280,1024,800,640,390,320]},null,2));
  console.log('PASS: compact spacing, colour mode, flat neutral canvas, light/dark, desktop and narrow widths');
}finally{await browser.close();await new Promise(r=>server.close(r));}
