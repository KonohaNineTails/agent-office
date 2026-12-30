import test from 'node:test';
import assert from 'node:assert/strict';
import { Collector, newAgent, ingest, clean, department, describeTool } from './collector.mjs';

const T = '2026-12-28T10:00:00.000Z';
const user = (content, extra = {}) => JSON.stringify({ type: 'user', timestamp: T, origin: { kind: 'human' }, message: { content }, ...extra });
const tool = (id, name, input) => JSON.stringify({ type: 'assistant', timestamp: T, message: { id: 'm' + id, model: 'claude-opus-5-6', usage: { output_tokens: 5 }, content: [{ type: 'tool_use', id, name, input }] } });
const result = id => JSON.stringify({ type: 'user', timestamp: T, message: { content: [{ type: 'tool_result', tool_use_id: id }] } });
const make = (...lines) => { const a = newAgent('s1', '/x', 'session'); for (const l of lines) ingest(a, l, 0, l.length); return a; };

test('secrets are hidden, ordinary text is not', () => {
  for (const s of ['sk-ant-abcdefghijklmnop1234', 'ghp_abcdefghijklmnop1234', 'password=hunter22', 'mysql://root:hunter22@db'])
    assert.ok(!/hunter22|abcdefghijklmnop/.test(clean(s)), clean(s));
  assert.equal(clean('Fix token refresh on login'), 'Fix token refresh on login');
});
test('current step follows tool calls and clears when they finish', () => {
  const a = make(user('Fix it'), tool('t1', 'Edit', { file_path: '/p/a.py' }));
  assert.equal([...a.pending.values()][0].text, 'Editing a.py'); assert.ok(a.files.has('/p/a.py'));
  ingest(a, result('t1'), 0, 1); assert.equal(a.pending.size, 0);
});
test('status: working, needs, idle, done', () => {
  const c = new Collector(), a = make(user('Hi')); assert.equal(c.status(a), 'done');
  c.live.set('s1', { status: 'busy' }); assert.equal(c.status(a), 'working');
  ingest(a, tool('q', 'AskUserQuestion', { questions: [{ question: 'Which?' }] }), 0, 1); assert.equal(c.status(a), 'needs'); assert.equal(c.view(a).action, 'Asking you: Which?');
  a.pending.clear(); c.live.set('s1', { status: 'waiting', waitingFor: 'permission prompt' }); assert.equal(c.status(a), 'needs'); assert.match(c.view(a).action, /permission/);
  c.live.set('s1', { status: 'waiting', waitingFor: 'input needed' }); assert.equal(c.status(a), 'needs'); assert.match(c.view(a).action, /question/);
  c.live.set('s1', { status: 'idle' }); assert.equal(c.status(a), 'idle');
});
test('departments', () => {
  assert.equal(department({ ...make(user('/codereview https://github.com/o/r/pull/9')), title: 'x' }), 'review');
  assert.equal(department({ ...make(user('do')), title: 'Acme PR 15058' }), 'review');
  assert.equal(department({ ...make(user('do')), title: 'Storefront PR 33 conflicts' }), 'coding');
  assert.equal(department({ kind: 'subagent', agentType: 'Explore', name: '', title: 'Map code' }), 'research');
});
test('injected messages are not treated as things you asked', () => {
  assert.equal(make(user('noise', { isMeta: true }), user('x', { origin: { kind: 'task-notification' } }), user('real')).prompts.length, 1);
  assert.equal(describeTool('mcp__claude_ai_Atlassian__getJiraIssue', { issueIdOrKey: 'R-1' }), 'Atlassian: getJiraIssue R-1');
});
