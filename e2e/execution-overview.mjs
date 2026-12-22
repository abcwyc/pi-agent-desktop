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
  ...(id === 'root' ? {branch:'refactor/login'} : {}),
  ...(id === 'child' ? {relation:{kind:'subagent', parentSessionId:'root', profile:'review', description:'检查会话管理逻辑', status:'completed'}} : {}),
}));
const messages = [{role:'user',content:'分析登录流程并验证变更。'},
  {role:'assistant',model:'fixture',provider:'test',content:[{type:'toolCall',toolCallId:'p',toolName:'update_plan',input:{plan:[{step:'分析登录流程',status:'completed'},{step:'运行测试',status:'in_progress'}]}}]},
  {role:'toolResult',toolCallId:'p',toolName:'update_plan',content:[{type:'text',text:'OK'}],durationMs:40},
  {role:'assistant',model:'fixture',provider:'test',content:[{type:'toolCall',toolCallId:'r',toolName:'read',input:{path:'auth.ts'}}]},
  {role:'toolResult',toolCallId:'r',toolName:'read',content:[{type:'text',text:'OK'}],durationMs:129},
  {role:'assistant',model:'fixture',provider:'test',content:[{type:'toolCall',toolCallId:'w',toolName:'edit',input:{path:'auth.ts',oldText:'false',newText:'true'}}]},
  {role:'toolResult',toolName:'edit',toolCallId:'w',content:[{type:'text',text:'OK'}]}];
const usage = { input: 100, output: 50, cacheRead: 0, cacheWrite: 0, cost: { total: 0.02 } };
const startedAt = Date.now()-10000;
const reviewHistory = [
  { role: 'user', content: '更新登录模块和测试。', timestamp: startedAt },
  { role: 'assistant', model: 'fixture', provider: 'test', usage, content: ['auth.ts', 'auth.test.ts'].map(path =>
    ({ type: 'toolCall', toolName: 'write', toolCallId: path, input: { path, content: 'export const ok = true;' } })) },
  ...['auth.ts', 'auth.test.ts'].map(path => ({ role: 'toolResult', toolName: 'write', toolCallId: path, content: [{ type: 'text', text: 'OK' }] })),
  { role: 'assistant', model: 'fixture', provider: 'test', usage: {...usage,cost:{total:0.01}}, content:[
    { type:'toolCall', toolName:'bash', toolCallId:'verify', input:{command:'node --test'} },
  ] },
  { role:'toolResult',toolName:'bash',toolCallId:'verify',content:[{type:'text',text:'# tests 24\n# suites 2\n# pass 23\n# fail 0\n# cancelled 0\n# skipped 1\n# todo 0\n# duration_ms 504.1'}] },
  { role: 'assistant', model: 'fixture', provider: 'test', usage, timestamp: startedAt+7000, durationMs: 1000, stopReason: 'stop',
    content: [{ type: 'text', text: '已更新登录模块和测试文件。' }] },
];
const browser = await chromium.launch({channel:process.env.E2E_BROWSER_CHANNEL});
try {
  const visual = process.env.E2E_WORKSPACE_VISUAL === '1';
  const cases = visual ? [1280,390].flatMap(width=>['light','dark'].map(theme=>[width,theme])) : [[1360,'light'],[390,'dark']];
  for (const [width,theme] of cases) {
    const page = await browser.newPage({viewport:{width,height:visual?900:820},locale:'zh-CN',colorScheme:theme});
    const capture = async scene => {
      if (!visual) return;
      await page.mouse.move(0,0);
      await page.screenshot({path:`${out}/${scene}-${width}-${theme}.png`,animations:'disabled'});
    };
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
          if (url.startsWith('/api/terminal/')) {
            queueMicrotask(()=>{
              this.onopen?.();
              this.onmessage?.(new MessageEvent('message',{data:JSON.stringify({type:'output',offset:100,
                data:'orbit-web % git status --short\r\n M auth.ts\r\n M auth.test.ts\r\norbit-web % '})}));
            });
            return;
          }
          if (!url.includes('/agent/root/events')) return;
          window.emitAgent = event => this.onmessage?.(new MessageEvent('message',{data:JSON.stringify(event)}));
          queueMicrotask(()=>window.emitAgent({type:'connected',sessionId:'root',running:false}));
        }
      };
    });
    let review = false;
    const followUp = [
      {role:'user', content:'继续修改登录模块。',timestamp:startedAt+9000},
      {...reviewHistory[1],content:[{...reviewHistory[1].content[0],input:{path:'auth.ts',content:'export const ok = 2;'}}]},
      reviewHistory[2],
      {...reviewHistory.at(-1),timestamp:startedAt+9500,content:[{type:'text',text:'已完成第二轮修改。'}]},
    ];
    let includeFollowUp = false;
    let approvalPending = false;
    const responses = [];
    await page.route('**/api/**', route => {
      const path = new URL(route.request().url()).pathname;
      if (path === '/api/agent/root' && route.request().method() === 'POST') {
        const command = route.request().postDataJSON();
        if (command.type === 'extension_ui_response') responses.push(command);
      }
      if (path === '/api/agent/tasks') return route.fulfill({json:{tasks:approvalPending ? [{
        sessionId:'root',running:true,waiting:[{method:'confirm',prompt:'确认更新登录模块'}],
      }] : []}});
      const info = sessions.find(s=>path === '/api/sessions/'+s.id);
      const rootHistory = includeFollowUp ? [...reviewHistory, ...followUp] : review ? reviewHistory : messages;
      const history = info?.id === 'root' ? rootHistory : [{role:'user',content:'另一条会话'}];
      if (path.startsWith('/api/files/')) return route.fulfill({json:{content:'export const ok = true;',size:23,truncated:false}});
      if (path === '/api/git/diff') {
        const file = new URL(route.request().url()).searchParams.get('path');
        if (includeFollowUp && file === `${cwd}/auth.test.ts`) {
          return route.fulfill({json:{supported:true,status:'deleted',
            patch:'--- a/auth.test.ts\n+++ /dev/null\n@@ -1 +0,0 @@\n-assert.ok(ok);\n'}});
        }
        return route.fulfill({json: file === `${cwd}/auth.ts` ? {supported:true,status:'modified',
          patch:'--- a/auth.ts\n+++ b/auth.ts\n@@ -1 +1 @@\n-export const ok = false;\n+export const ok = true;\n'} : {supported:false}});
      }
      const json = path === '/api/sessions' ? {sessions,sessionListVersion:1,runningSessionIds:[],waitingTaskSessionIds:['other']}
        : path === '/api/sessions/ui-state' ? {state:{version:1,revision:0,sessions:{},projects:{}}}
        : info ? {info,sessionId:info.id,filePath:info.path,tree:[],leafId:null,context:{messages:history,entryIds:history.map((_,i)=>String(i)),oldestEntryId:'0',hasMore:false,thinkingLevel:'off',model:null}}
        : path === '/api/models' ? {models:{},modelList:[]}
        : path === '/api/worktrees' ? {worktrees:[]}
        : path === '/api/scheduled-tasks' ? {tasks:[]}
        : path === '/api/chat-workspace' ? {cwd:'/fixture/chat'} : {running:false};
      return route.fulfill({json});
    });
    await page.goto(base+'/?session=root');
    const more = page.locator('.app-topbar-more-trigger');
    const shortcut = page.locator('.workbench-overview-toggle');
    const separator = page.locator('[data-resize-handle="right-panel"]');
    if (width > 640) {
      await page.locator('.workbench-branch').getByText('refactor/login').waitFor();
      await page.locator('.app-topbar-title small').getByText('Orbit Web').waitFor();
      await shortcut.click();
      await page.locator('.execution-overview').waitFor();
      assert.equal(await shortcut.getAttribute('aria-pressed'),'true');
      assert.equal(await separator.getAttribute('aria-valuenow'),'360');
      await separator.press('ArrowLeft');
      assert.equal(await separator.getAttribute('aria-valuenow'),'372');
      assert.equal(await page.evaluate(()=>localStorage.getItem('pi-right-panel-width')),null);
      await shortcut.click();
      await page.locator('.execution-overview').waitFor({state:'detached'});
      assert.equal(await shortcut.getAttribute('aria-pressed'),'false');
    }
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
    const historyToggle = panel.locator('.execution-history summary');
    await panel.locator('.execution-activity').getByText(/bash/).waitFor();
    await historyToggle.getByText(/bash × 1/).waitFor();
    assert.equal(await panel.locator('code:visible').count(),0);
    await historyToggle.press('Enter');
    await panel.locator('code').filter({hasText:'bash'}).waitFor();
    assert.equal(await panel.locator('code:visible').count(),4);
    await historyToggle.press('Enter');
    assert.equal(await panel.locator('.execution-plan-meter [data-state=completed]').count(),1);
    assert.equal(await panel.locator('.execution-plan-meter [data-state=in_progress]').count(),1);
    const label = panel.locator('.execution-file-path').filter({hasText:'auth.ts'});
    await label.waitFor();
    assert.ok(await label.evaluate(el => {
      const icon = el.previousElementSibling.getBoundingClientRect();
      const gap = el.getBoundingClientRect().left - icon.right;
      return icon.width <= 18 && gap >= 0 && gap <= 8;
    }), 'file icon keeps its intrinsic size beside the path');
    if (width > 640) {
      assert.equal(await separator.getAttribute('aria-valuenow'),'372');
      await separator.press('Enter');
      await page.waitForFunction(()=>Math.abs(document.getElementById('file-panel').offsetWidth-360)<=1);
    }
    if (width>640) await capture(2);
    await page.screenshot({path:`${out}/workspace-${theme}.png`,animations:'disabled'});
    assert.ok(await panel.evaluate(el=>el.scrollWidth<=el.clientWidth+1));
    await panel.screenshot({path:`${out}/${theme}-${width}.png`,animations:'disabled'});
    if (visual && width<=640) {
      await page.locator('.right-panel-close-button').click();
      await capture(2);
      await more.click();
      await menu.getByRole('menuitem',{name:/执行概览/}).click();
    }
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
    review = true;
    await page.goto(base+'/?session=root');
    const summary = page.locator('.turn-summary');
    await summary.getByText('$0.05').waitFor();
    await summary.getByText('23 / 24').waitFor();
    await summary.getByRole('button',{name:/测试报告/}).click();
    await summary.getByText(/23 通过 · 0 失败 · 1 跳过/).waitFor();
    await summary.getByText('8s').waitFor();
    const metrics = await summary.locator('dl').evaluate(el => ({
      width: el.clientWidth, columns: getComputedStyle(el).gridTemplateColumns.split(' ').length,
    }));
    assert.equal(metrics.columns,metrics.width <= 500 ? 2 : 4,'summary metrics use balanced rows');
    const answer = page.locator('.message-assistant[data-answer]').last();
    assert.equal(await answer.locator('.message-author').innerText(),'Pi Agent');
    const checkAnswerEdges = async () => {
      const bounds = await answer.evaluate(el => {
        const frame = el.getBoundingClientRect();
        const body = el.querySelector('.message-assistant-content').getBoundingClientRect();
        const files = document.querySelector('.turn-summary').getBoundingClientRect();
        return { right: files.right - frame.right, left: files.left - body.left, overflow: el.scrollWidth - el.clientWidth };
      });
      assert.ok(Math.abs(bounds.right) <= 1 && Math.abs(bounds.left) <= 1 && bounds.overflow <= 1, JSON.stringify(bounds));
    };
    await checkAnswerEdges();
    assert.equal(await answer.locator('.message-assistant-model .message-meta').count(),1);
    assert.equal(await answer.locator('.message-assistant-footer .message-meta').count(),0);
    assert.ok(await page.locator('.app-topbar').evaluate(el=>el.scrollWidth<=el.clientWidth+1));
    await more.click();
    await menu.getByRole('menuitem',{name:/执行概览/}).click();
    const result=panel.locator('.execution-result');
    assert.equal(await result.getByText('已更新登录模块和测试文件。',{exact:true}).count(),0);
    await result.getByText(/23 通过 · 0 失败 · 1 跳过/).waitFor();
    await historyToggle.getByText(/write × 2/).waitFor();
    assert.equal(await panel.locator('code:visible').count(),0);
    await panel.screenshot({path:`${out}/result-${width}-${theme}.png`,animations:'disabled'});
    if (width>640) await capture(3);
    await result.getByRole('button').click();
    await panel.waitFor({state:'detached'});
    await answer.waitFor();
    if (width<=640) await capture(3);
    await page.screenshot({path:`${out}/conversation-${theme}.png`,animations:'disabled'});
    await summary.screenshot({path:`${out}/summary-${theme}.png`});
    if(width>640){
      await more.click();
      await menu.getByRole('menuitem',{name:/执行概览/}).click();
      await panel.locator('.execution-files-section').getByText('auth.ts',{exact:true}).click();
    } else await summary.getByRole('button',{name:'审查文件'}).click();
    const bar = page.locator('.turn-review-bar');
    await bar.getByText('auth.ts',{exact:true}).waitFor();
    const recorded = bar.locator('.review-recorded pre');
    const workspaceDiff = bar.getByRole('button',{name:'工作区差异',exact:true});
    await recorded.first().waitFor();
    assert.deepEqual(await recorded.allTextContents(),['export const ok = true;', 'export const ok = true;']);
    assert.equal(await bar.locator('.file-diff-view').count(),0);
    if (width > 640) {
      assert.equal(await separator.getAttribute('aria-valuenow'),String(Math.round(width * .42)));
      await page.screenshot({path:`${out}/split-review-${theme}.png`,animations:'disabled'});
      await checkAnswerEdges();
    }
    await capture(4);
    await bar.locator('article').first().getByText('标为已查看').click();
    await bar.getByText('已查看 1 / 2 个文件').waitFor();
    await page.locator('.right-panel-body').screenshot({path:`${out}/review-${theme}.png`,animations:'disabled'});
    await bar.getByText('下一处未查看').click();
    const testFile = bar.getByRole('article',{name:'auth.test.ts'});
    assert.equal(await bar.locator('article').count(),2);
    assert.ok(await testFile.evaluate(el=>el===document.activeElement));
    await workspaceDiff.click();
    await bar.locator('.file-diff-view').waitFor();
    await testFile.getByText('暂无可显示的 Git 差异。').waitFor();
    await testFile.getByText('auth.test.ts',{exact:true}).click();
    await page.locator('.file-viewer-shell').getByText('auth.test.ts',{exact:true}).waitFor();
    await page.locator('.file-diff-view').waitFor({state:'detached'});
    await page.locator('[data-tab-id="execution:review"]').click();
    await testFile.getByText('标为已查看').click();
    await bar.getByText('已查看 2 / 2 个文件').waitFor();
    assert.equal(await bar.getByText('下一处未查看').count(),0);
    await testFile.getByText('标为未查看').click();
    await bar.getByText('已查看 1 / 2 个文件').waitFor();
    assert.ok(await bar.evaluate(el=>el.scrollWidth<=el.clientWidth+1));
    await testFile.getByText('标为已查看').click();
    await bar.getByText('完成审查').click();
    await panel.waitFor();
    await panel.locator('.execution-files-section').getByText('auth.test.ts',{exact:true}).click();
    await bar.getByText('已查看 2 / 2 个文件').waitFor();
    assert.ok(await testFile.evaluate(el=>el===document.activeElement));
    await bar.getByText('返回概览').click();
    await panel.waitFor();
    if(visual || width>640){
      await page.locator('.right-panel-close-button').click();
      if(width<=640)await page.getByRole('button',{name:'显示侧边栏',exact:true}).click();
      await page.locator('.sidebar-new-row').click();
      const recent=page.locator('.new-session-recent');
      await recent.getByText('项目说明',{exact:true}).waitFor();
      assert.equal(await recent.locator('button').count(),2,'nested agents are not resume targets');
      await capture(1);
      await page.screenshot({path:`${out}/home-${theme}.png`,animations:'disabled'});
      await recent.getByText('项目说明',{exact:true}).click();
      await page.getByText('另一条会话',{exact:true}).first().waitFor();
    }
    await page.goto(base+'/?session=root');
    await page.waitForFunction(()=>typeof window.emitAgent==='function');
    await page.evaluate(()=>window.emitAgent({type:'extension_ui_request',id:'approval',method:'confirm',
      title:'确认更新登录模块',message:'是否将这次修改应用到项目？'}));
    const dialog=page.getByRole('dialog',{name:'确认更新登录模块'});
    await dialog.waitFor();
    assert.ok(await dialog.evaluate(el=>el.scrollWidth<=el.clientWidth+1));
    if(width<=640) assert.ok(await dialog.locator('button').evaluateAll(buttons=>buttons.every(b=>b.offsetHeight>=44 && b.offsetWidth>=44)));
    await dialog.getByText('登录模块重构',{exact:true}).waitFor();
    await dialog.getByText('Orbit Web',{exact:true}).waitFor();
    await capture(15);
    approvalPending = true;
    await dialog.getByRole('button',{name:'返回任务'}).click();
    await page.waitForURL('**/?view=tasks');
    const waiting = page.locator('.tasks-card--attention');
    await waiting.getByText('待确认').waitFor();
    if (width>640) {
      await page.locator('.sidebar-tasks-row[aria-current=page]').waitFor();
      assert.equal(await page.locator('.session-item.is-selected').count(),0);
    }
    await waiting.click();
    await page.waitForURL('**/?session=root');
    await dialog.getByRole('button',{name:'取消'}).and(page.locator(':focus')).waitFor();
    assert.deepEqual(responses,[],'returning to the task list leaves the request pending');
    approvalPending = false;
    await page.evaluate(()=>window.emitAgent({type:'extension_ui_closed',id:'approval'}));
    await dialog.waitFor({state:'detached'});
    await page.getByRole('button',{name:'返回任务',exact:true}).click();
    await page.locator('.tasks-card--idle').first().waitFor();
    assert.equal(await waiting.count(),0);
    await page.locator('.workspace-return').click();
    await page.waitForURL('**/?session=root');
    if (visual) {
      if (width>640) await page.locator('.terminal-toggle').click();
      else {
        await page.getByRole('button',{name:'显示工作区',exact:true}).first().click();
        await page.locator('#file-panel').getByRole('button',{name:'新建终端',exact:true}).click();
      }
      await page.locator('.terminal-status-dot.is-ready').waitFor();
      await page.locator('.xterm-screen').waitFor();
      await page.evaluate(()=>document.fonts.ready);
      await capture(11);
      const terminal = page.locator('#file-panel .file-tab-bar [data-tab-id][aria-selected=true]');
      const terminalId = await terminal.getAttribute('data-tab-id');
      await page.locator('.panel-overview-shortcut').click();
      await panel.waitFor();
      await page.locator('.panel-review-shortcut button').click();
      await bar.waitFor();
      await page.locator(`#file-panel .file-tab-bar [data-tab-id="${terminalId}"]`).click();
      await page.locator('.xterm-screen').waitFor();
      assert.equal(await page.locator('.xterm-screen').count(),1);
      if (width<=640) await page.locator('.right-panel-close-button').click();
    }
    // A new prompt leaves the previous result under its reply, even during streaming.
    await page.goto(base+'/?session=root');
    await summary.getByText('$0.05').waitFor();
    await page.waitForFunction(()=>typeof window.emitAgent==='function');
    await page.evaluate(message=>{
      window.emitAgent({type:'agent_start'});
      window.emitAgent({type:'message_end',message});
    },followUp[0]);
    await page.getByText('继续修改登录模块。',{exact:true}).first().waitFor();
    await summary.getByText('23 / 24').waitFor();
    assert.equal(await summary.count(),1);
    includeFollowUp = true;
    await page.reload();
    const firstCard=summary.first(), secondCard=summary.nth(1);
    await secondCard.getByText('$0.04').waitFor();
    await firstCard.getByText('$0.05').waitFor();
    assert.equal(await summary.count(),2);
    assert.equal(await secondCard.locator('.turn-test-reports').count(),0);
    assert.ok(await firstCard.evaluate(el=>Boolean(el.compareDocumentPosition(document.querySelector('[data-conversation-turn="1"]')) & Node.DOCUMENT_POSITION_FOLLOWING)));
    await page.screenshot({path:`${out}/history-${width}-${theme}.png`,animations:'disabled'});
    // Both turns wrote auth.ts. Switching review must not duplicate the bar or checks.
    await firstCard.getByRole('button',{name:'审查文件'}).click();
    await recorded.first().waitFor();
    assert.equal(await recorded.first().textContent(),'export const ok = true;');
    await workspaceDiff.click();
    await testFile.getByText('已不存在').waitFor();
    await testFile.locator('.file-diff-view').waitFor();
    assert.equal(await bar.locator('.file-diff-view').count(),2);
    await bar.getByText('已查看 0 / 2 个文件').waitFor();
    await bar.locator('article').first().getByText('标为已查看').click();
    await bar.getByText('已查看 1 / 2 个文件').waitFor();
    await page.locator('.right-panel-close-button').click();
    await secondCard.getByRole('button',{name:'审查文件'}).click();
    await bar.getByText('已查看 0 / 1 个文件').waitFor();
    assert.equal(await recorded.textContent(),'export const ok = 2;');
    assert.equal(await bar.count(),1);
    await page.locator('.right-panel-close-button').click();
    await firstCard.getByText('已查看 1 / 2 个文件').waitFor();
    await page.goto(base+'/?session=other');
    await page.getByText('另一条会话',{exact:true}).first().waitFor();
    assert.equal(await summary.count(),0);
    await page.goto(base+'/?session=root');
    await secondCard.getByText('$0.04').waitFor();
    await firstCard.getByText('23 / 24').waitFor();
    await page.route('**/api/project-trust**', route => route.fulfill({json:{requiresTrust:true,trusted:false,decision:null,inherited:false}}));
    await page.reload();
    const restricted = page.getByRole('button',{name:'受限模式',exact:true});
    await restricted.first().waitFor();
    assert.equal(await restricted.count(),1);
    assert.deepEqual(errors,[]);
    console.log('PASS',width,theme);
    await page.close();
  }
} finally { await browser.close(); }
