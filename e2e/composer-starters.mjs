// Standalone browser check: real welcome and composer, no model or session requests.
import assert from "node:assert/strict";
import { build } from "esbuild";
import { mkdir, readFile } from "node:fs/promises";
import { chromium } from "playwright";
import { checkComposerGeometry } from "./composer-geometry.mjs";

const out = "test-results/composer-starters";
await mkdir(out, { recursive: true });
const css = (await Promise.all(["globals", "settings", "native-theme"].map(name =>
  readFile(`app/${name}.css`, "utf8")))).map(text => text.replace(/^@import[^;]*;/gm, "")).join("\n");
const { outputFiles } = await build({
  bundle: true, write: false, jsx: "automatic", define: { "process.env.NODE_ENV": '"production"' },
  stdin: { resolveDir: process.cwd(), loader: "jsx", contents: `
    import { createRoot } from 'react-dom/client';
    import { I18nProvider } from './hooks/useI18n';
    import { NewSessionWelcome, RecentSessions } from './components/NewSessionWelcome';
    import { ChatInput } from './components/ChatInput';
    import { THEME_INIT_SCRIPT } from './lib/theme';
    window.eval(THEME_INIT_SCRIPT);
    window.sent = [];
    const root = createRoot(document.getElementById('root'));
    window.show = (mode) => {
      const chat = mode === 'chat';
      const cwd = chat ? undefined : '/work/Orbit Web';
      root.render(<I18nProvider>
        <NewSessionWelcome cwd={cwd} isChat={chat}/>
        <ChatInput ref={api => window.composer=api} slashCommands={[{name:'skill:review',source:'skill',description:'Review draft'}]}
          modelSettingsSlot={document.getElementById('settings-model-slot')}
          draftKey={mode} showStarters={mode !== 'history'} isStreaming={false}
          toolPreset={mode === 'none' ? 'none' : 'configured'} chatOnly={chat} cwd={cwd} projectPath={cwd}
          onSend={text => window.sent.push(text)} onAbort={()=>{}} onToolPresetChange={chat?undefined:()=>{}}
          onThinkingLevelChange={()=>{}} thinkingLevel="medium" onModelChange={()=>{}}
          model={{provider:'test',modelId:'model'}} modelList={[{provider:'test',id:'model',name:'Example model'},
            ...Array.from({length:32},(_,i)=>({provider:'test',id:'other-'+i,name:'Alternate model '+i}))]} />
        {mode==='project' && <RecentSessions items={['running','waiting','idle'].map((state,i)=>({
          id:String(i),state,title:['登录模块重构','订单接口迁移','项目架构分析'][i],modified:new Date(Date.now()-86400000).toISOString(),
        }))} onOpen={id=>window.resumed=id} />}
      </I18nProvider>);
    };
    window.show('project');` },
});
const browser = await chromium.launch({ channel: process.env.E2E_BROWSER_CHANNEL });
try {
  for (const [width, theme, locale] of [[1280,'light','zh-CN'], [900,'dark','en'], [390,'dark','zh-TW'], [320,'light','en']]) {
    const page = await browser.newPage({viewport:{width,height:760}, hasTouch:width<640, colorScheme:theme});
    page.setDefaultTimeout(5000);
    const errors = [];
    page.on('pageerror', error => errors.push(error.message));
    await page.route('**/*', route => new URL(route.request().url()).pathname === '/'
      ? route.fulfill({contentType:'text/html; charset=utf-8',body:`<!doctype html><style>${css}</style>
          <main id="root" style="display:flex; flex-direction:column; justify-content:center; height:100dvh"></main>`})
      : route.fulfill({json:{}}));
    await page.goto('http://localhost/');
    await page.evaluate(locale => localStorage.setItem('pi-locale',locale),locale);
    await page.addScriptTag({content:outputFiles[0].text});
    const editor = page.locator('.chat-input-textarea');
    const starters = page.locator('.composer-starters button');
    await page.waitForFunction(locale=>document.documentElement.lang===locale,locale);
    await starters.first().waitFor();
    await editor.focus();
    assert.equal(await starters.count(),3);
    assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth), true);
    await page.mouse.move(0,0);
    await page.screenshot({path:`${out}/${theme}-${width}.png`,animations:'disabled'});
    const recent=page.locator('.new-session-recent');
    assert.equal(await recent.locator('button').count(),3);
    assert.ok((await recent.boundingBox()).y>(await starters.first().boundingBox()).y);
    await recent.locator('button[data-state=waiting]').click();
    assert.equal(await page.evaluate(()=>window.resumed),'1');
    assert.deepEqual(await page.evaluate(()=>window.sent),[]);
    const card = page.locator('.chat-composer');
    const box = await card.boundingBox();
    assert.ok(Math.abs(box.width - (await recent.boundingBox()).width) < 1, 'recent work and fresh composer share a column');
    assert.ok(await card.evaluate(el => {
      const send = el.querySelector('.composer-send-button').getBoundingClientRect();
      const controls = el.querySelector('.chat-composer-controls');
      const last = controls.lastElementChild.getBoundingClientRect();
      return last.right <= send.left && Math.abs(last.y + last.height/2 - send.y - send.height/2) < 1;
    }), 'context controls and Send share a row without overlapping');
    const startY = (await editor.boundingBox()).y;
    await editor.fill('a');
    assert.ok(Math.abs((await editor.boundingBox()).y - startY) < 1, 'first keystroke keeps the card in place');
    await editor.fill('');
    const initial = await starters.first().getAttribute('title');
    assert.ok(initial.length > 30 && !initial.includes('welcome.'));
    await starters.first().click();
    assert.equal(await editor.inputValue(),initial);
    assert.equal(await editor.evaluate(el => document.activeElement === el && el.selectionStart === el.value.length),true);
    assert.equal(await starters.count(),0);
    assert.deepEqual(await page.evaluate(()=>window.sent),[]);
    await editor.fill('');
    await editor.fill('my draft');
    await page.evaluate(()=>window.composer.openSkills());
    const skill = page.locator('.app-suggestion-menu button').filter({hasText:'skill:review'});
    await skill.waitFor();
    await editor.press('Escape');
    assert.equal(await editor.inputValue(),'my draft');
    await page.evaluate(()=>window.composer.openSkills());
    await skill.click();
    assert.equal(await editor.inputValue(),'/skill:review my draft');
    assert.deepEqual(await page.evaluate(()=>window.sent),[]);
    await editor.fill('my draft');
    await page.evaluate(()=>window.show('chat'));
    await starters.first().waitFor();
    const generic = await starters.first().getAttribute('title');
    assert.notEqual(generic,initial);
    await editor.evaluate(el => el.dispatchEvent(new CompositionEvent('compositionstart', { bubbles: true })));
    await starters.first().click();
    assert.equal(await editor.inputValue(), '');
    await editor.evaluate(el => el.dispatchEvent(new CompositionEvent('compositionend', { bubbles: true })));
    await page.evaluate(()=>window.show('none'));
    await page.waitForSelector('.chat-project-context');
    assert.equal(await starters.first().getAttribute('title'),generic);
    await page.evaluate(()=>window.show('history'));
    await starters.first().waitFor({state:'detached'});
    await page.evaluate(()=>window.show('project'));
    await page.waitForFunction(()=>document.querySelector('textarea').value==='my draft');
    assert.equal(await starters.count(),0);
    await editor.fill('');
    await starters.last().press('Enter');
    const message = await editor.inputValue();
    assert.ok(message.length > 30);
    await page.locator('[data-action="send"]').click();
    await page.waitForFunction(()=>window.sent.length);
    assert.deepEqual(await page.evaluate(()=>window.sent),[message]);
    if(width===1280) await checkComposerGeometry(page);
    if(width<640){
      await page.locator('.model-selector > button').click();
      const filter=page.locator('.model-selector [role=listbox] input');
      await filter.focus();
      await page.evaluate(()=>document.documentElement.setAttribute('data-keyboard-open','true'));
      assert.ok(await filter.isVisible(),'model filter remains visible with the keyboard');
      await filter.press('Escape');
      await page.locator('.chat-composer-controls').waitFor({state:'hidden'});
      assert.ok(await card.locator('.composer-send-button').isVisible());
      assert.equal(await page.locator('.welcome-wave').isVisible(),false);
      assert.equal(await recent.isVisible(),false);
      assert.equal(await page.locator('.composer-starter-slot').isVisible(),false);
    }
    // Fixed menus must use viewport coordinates even after the dialog's entrance animation.
    await page.evaluate(()=>{
      document.documentElement.removeAttribute('data-keyboard-open');
      document.body.insertAdjacentHTML('beforeend', '<div class="settings-dialog-backdrop"><div class="settings-dialog-surface"><div class="settings-dialog-main" style="grid-column:-2;grid-row:2"><div class="settings-section-host" id="settings-model-slot"></div></div></div></div>');
      window.show('project');
    });
    const selector = page.locator('.settings-session-model .model-selector');
    const button = selector.locator('button').first();
    await button.click();
    const menu = selector.getByRole('listbox');
    await menu.waitFor();
    await page.evaluate(()=>Promise.all(document.getAnimations().filter(a=>a.effect.target.closest('.settings-dialog-backdrop')).map(a=>a.finished)));
    const anchor = await button.boundingBox();
    const popup = await menu.boundingBox();
    assert.ok(Math.abs(popup.y - anchor.y - anchor.height - 6) < 1, 'model menu sits below the trigger');
    assert.ok(Math.abs(popup.x - (width<640 ? 8 : anchor.x)) < 1 && popup.x + popup.width <= width, 'model menu fits the viewport');
    assert.deepEqual(errors,[]);
    console.log(`PASS: composer starters ${width}px, ${theme}, ${locale}`);
    await page.close();
  }
} finally { await browser.close(); }
