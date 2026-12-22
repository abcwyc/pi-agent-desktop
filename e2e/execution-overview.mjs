// Against the existing dev server. All session data and agent events are local fixtures.
import assert from 'node:assert/strict';
import { mkdir } from 'node:fs/promises';
import { chromium } from 'playwright';

const base = process.env.E2E_BASE_URL || 'http://127.0.0.1:30141';
const out = 'test-results/execution-overview';
await mkdir(out, {recursive:true});
const cwd = '/fixture/Orbit Web';
const modified = new Date().toISOString();
const sessions = ['root', 'other', 'child'].map((id, i) => ({
  id, name: ['登录模块重构', '项目说明', '验证登录流程'][i], cwd, modified, created: modified,
  path:`${cwd}/${id}.jsonl`, firstMessage:'Example', messageCount:2, workspaceKind:'project',
  ...(id === 'child' ? {relation:{kind:'subagent', parentSessionId:'root', profile:'review', description:'检查会话管理逻辑', status:'completed'}} : {}),
}));
const messages = [{role:'user',content:'分析登录流程并验证变更。'},
  {role:'assistant',model:'fixture',provider:'test',content:[{type:'toolCall',toolCallId:'p',toolName:'update_plan',input:{plan:[{step:'分析登录流程',status:'completed'},{step:'运行测试',status:'in_progress'}]}}]},
  {role:'toolResult',toolCallId:'p',toolName:'update_plan',content:[{type:'text',text:'OK'}],durationMs:40},
  {role:'assistant',model:'fixture',provider:'test',content:[{type:'toolCall',toolCallId:'r',toolName:'read',input:{path:'auth.ts'}}]},
  {role:'toolResult',toolCallId:'r',toolName:'read',content:[{type:'text',text:'OK'}],durationMs:129}];
const browser = await chromium.launch({channel:process.env.E2E_BROWSER_CHANNEL});
try {
  for (const [width,theme] of [[1360,'light'],[390,'dark']]) {
    const page = await browser.newPage({viewport:{width,height:820},locale:'zh-CN',colorScheme:theme});
    page.setDefaultTimeout(10000);
    const errors=[];
    page.on('pageerror', e=>errors.push(e.message));
    await page.addInitScript(() => {
      localStorage.setItem('pi-locale','zh-CN');
      window.EventSource = class extends EventTarget {
        readyState=1;
        close(){this.readyState=2;}
        constructor(url){
          super();
          if (!url.includes('/agent/root/events')) return;
          window.emitAgent = event => this.onmessage?.(new MessageEvent('message',{data:JSON.stringify(event)}));
          queueMicrotask(()=>window.emitAgent({type:'connected',sessionId:'root',running:false}));
        }
      };
    });
    await page.route('**/api/**', route => {
      const path = new URL(route.request().url()).pathname;
      const info = sessions.find(s=>path === '/api/sessions/'+s.id);
      const history = info?.id === 'root' ? messages : [{role:'user',content:'另一条会话'}];
      const json = path === '/api/sessions' ? {sessions,sessionListVersion:1,runningSessionIds:[]}
        : info ? {info,sessionId:info.id,filePath:info.path,tree:[],leafId:null,context:{messages:history,entryIds:history.map((_,i)=>String(i)),oldestEntryId:'0',hasMore:false,thinkingLevel:'off',model:null}}
        : path === '/api/models' ? {models:{},modelList:[]}
        : path === '/api/worktrees' ? {worktrees:[]}
        : path === '/api/scheduled-tasks' ? {tasks:[]}
        : path === '/api/chat-workspace' ? {cwd:'/fixture/chat'} : {running:false};
      return route.fulfill({json});
    });
    await page.goto(base+'/?session=root');
    const more = page.locator('.app-topbar-more-trigger');
    await more.click();
    const menu = page.locator('.app-topbar-more-menu');
    await menu.getByRole('menuitem',{name:/执行概览/}).hover();
    await menu.screenshot({path:`${out}/menu-${theme}.png`});
    await menu.getByRole('menuitem',{name:/执行概览/}).click();
    const panel=page.locator('.execution-overview');
    await panel.getByText('分析登录流程',{exact:true}).waitFor();
    await page.evaluate(()=>{
      window.emitAgent({type:'agent_start'});
      window.emitAgent({type:'tool_execution_start',toolName:'bash',toolCallId:'b'});
    });
    await panel.locator('code').filter({hasText:'bash'}).waitFor();
    assert.equal(await panel.locator('code').count(),3);
    assert.ok(await panel.evaluate(el=>el.scrollWidth<=el.clientWidth+1));
    await panel.screenshot({path:`${out}/${theme}-${width}.png`,animations:'disabled'});
    await panel.locator('.execution-child').click();
    await panel.waitFor({state:'detached'});
    await page.getByText('另一条会话',{exact:true}).first().waitFor();
    await more.click();
    await menu.getByRole('menuitem',{name:/执行概览/}).click();
    await panel.getByText('尚无工具调用记录。').waitFor();
    assert.equal(await panel.locator('code, .execution-child').count(),0);
    assert.equal(await page.locator('[data-tab-id="execution:overview"]').count(),1);
    await page.locator('[data-tab-id="execution:overview"] .file-tab-close').click();
    await panel.waitFor({state:'detached'});
    assert.deepEqual(errors,[]);
    console.log('PASS',width,theme);
    await page.close();
  }
} finally { await browser.close(); }
