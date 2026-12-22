import assert from 'node:assert/strict';
import test from 'node:test';
import { createJiti } from 'jiti';

const { recentWork } = await createJiti(import.meta.url, { tsconfigPaths:true }).import('./recent-work.ts');
const session = (id, day, extra={}) => ({id, name:id, cwd:'/repo', firstMessage:'', messageCount:1,
  modified:`2026-01-0${day}T00:00:00Z`, ...extra});
const scope = {chatRoot:'/chat',projectRoot:'/repo',archived:new Set(['archived']),archivedProjects:new Set(),
  waiting:new Set(['ask']),running:new Set(['ask','live'])};

test('resume takes three visible roots in the current project across worktrees without mutating the catalogue',()=>{
  const rows=[session('old',1),session('ask',4),session('live',3,{cwd:'/wt',projectRoot:'/repo'}),
    session('fork',2,{relation:{kind:'fork'}}),session('other',9,{cwd:'/other'}),session('archived',8),
    session('draft',9,{transient:true}),session('partial',9,{detailsPending:true}),session('empty',9,{messageCount:0}),
    ...['subagent','side','scheduled'].map(kind=>session(kind,8,{relation:{kind}}))];
  assert.deepEqual(recentWork(rows,'/repo',false,scope).items.map(x=>[x.id,x.state]),
    [['ask','waiting'],['live','running'],['fork','idle']]);
  assert.equal(rows[0].id,'old');
  assert.deepEqual(recentWork(rows,'/repo',false,{...scope,archivedProjects:new Set(['/repo'])}).items,[]);
});

test('chat roots and server-classified chat folders stay separate from project suggestions',()=>{
  const rows=[session('private',4,{workspaceKind:'chat',cwd:'/chat/folder'}),session('legacy',3,{cwd:'/chat'}),session('project',5)];
  assert.deepEqual(recentWork(rows,'/chat',true,scope).items.map(x=>x.id),['private','legacy']);
  assert.deepEqual(recentWork(rows,'/repo',false,scope).items.map(x=>x.id),['project']);
});
