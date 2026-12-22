import assert from 'node:assert/strict';
import test from 'node:test';
import { createJiti } from 'jiti';
import { executionDetails } from './execution.ts';

const call = (id, toolName = 'read', input = {}) => ({ role: 'assistant', content: [{ type: 'toolCall', toolName, toolCallId: id, input }] });
const result = (id, isError = false) => ({ role: 'toolResult', toolCallId: id, isError, durationMs: 45 });
const phase = { kind: 'running_tools', tools: [{ id: 'a', name: 'read' }, { id: 'd', name: 'find' }] };

test('latest turn combines live calls and finished results once, without counting unexecuted proposals', () => {
  const messages = [call('old'), result('old'), {role:'user'}, call('a'), result('a'), call('b'), result('b', true), call('c')];
  const details = executionDetails(messages, messages.map(m => m.role === 'user'), phase);
  assert.equal(details.executed, 3);
  assert.deepEqual(details.operations.map(op => [op.id, op.state]), [['d','running'],['c','unknown'],['b','failed'],['a','completed']]);
  assert.equal(details.operations.at(-1).durationMs, 45);
  assert.equal(executionDetails([{...result('x'), toolName:'edit'}], [false], null).partial, true);
});

test('only confirmed, well-formed plans are shown and never carried into the next turn', () => {
  const plan = [{step:'Read',status:'completed'}, {step:'Review',status:'in_progress'}];
  const messages = [call('p','update_plan',{plan})];
  assert.equal(executionDetails(messages,[true], null).plan, null);
  assert.equal(executionDetails([...messages,result('p', true)],[true,false], null).plan, null);
  messages.push(result('p'));
  assert.deepEqual(executionDetails(messages,[true,false], null).plan, plan);
  assert.equal(executionDetails([...messages,{role:'user'}],[true,false,true], null).plan, null);
  for (const invalid of [null, [], [null], [{step:'hidden',status:'guess'}], [{step:'',status:'pending'}]]) {
    assert.equal(executionDetails([call('p','update_plan',{plan:invalid}),result('p')],[true,false], null).plan, null);
  }
});

test('overview prioritizes dialogs, excludes unrelated sessions and side chats, and ignores stale tools at idle', async () => {
  const jiti = createJiti(import.meta.url, { jsx: { runtime:'automatic' }, tsconfigPaths:true });
  const { createElement } = await jiti.import('react');
  const { renderToStaticMarkup } = await jiti.import('react-dom/server');
  const { I18nProvider } = await jiti.import('@/hooks/useI18n');
  const { ExecutionOverview } = await jiti.import('./ExecutionOverview.tsx');
  const members = ['subagent','side','subagent'].map((kind,i) => ({ id:String(i),relation:{kind,profile:`agent-${i}`,parentSessionId:i===2?'other':'root',status:'completed'} }));
  const render = props => renderToStaticMarkup(createElement(I18nProvider,null,createElement(ExecutionOverview, {
    session:{id:'root',name:'Task'}, members, runningIds:new Set(['0']), messages:[], anchors:[], phase, ...props,
  })));
  const waiting = render({busy:true,waiting:true});
  assert.match(waiting,/Waiting for your answer/);
  assert.match(waiting,/agent-0/);
  assert.match(waiting,/execution-child" data-state="running"/);
  assert.doesNotMatch(waiting,/agent-[12]/);
  assert.doesNotMatch(render({busy:false}),/<code>find/);
  assert.doesNotMatch(render({session:{id:'different'}}),/agent-0/);
});
