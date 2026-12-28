import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs'; import os from 'node:os'; import path from 'node:path';
import { Chats, childEnv } from './chat.mjs';
import { Meeting } from './meeting.mjs';
import { execFileSync } from 'node:child_process';

const ID = '11111111-1111-4111-8111-111111111111', FORK = '22222222-2222-4222-8222-222222222222';
function setup({ live = [], behave = 'ok' } = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'office-')), bin = path.join(dir, 'claude'), argsFile = path.join(dir, 'args');
  fs.writeFileSync(bin, `#!${process.execPath}
const fs=require('fs'),a=process.argv.slice(2);fs.appendFileSync(${JSON.stringify(argsFile)},JSON.stringify(a)+'\\n');
const say=o=>console.log(JSON.stringify(o)),sid=a.includes('--fork-session')?'${FORK}':a[(a.includes('--resume')?a.indexOf('--resume'):a.indexOf('--session-id'))+1];
if('${behave}'==='crash'){console.error('boom');process.exit(1)}
say({type:'system',subtype:'init',session_id:sid});if('${behave}'==='hang'){setInterval(()=>{},1e3)}else
say({type:'result',result:'echo '+fs.readFileSync(0,'utf8'),permission_denials:[]});`, { mode: 0o755 });
  const collector = { live: new Map(), starting: new Set(), agents: new Map([[ID, { id: ID, kind: 'session', cwd: dir }], ['agent-1', { kind: 'subagent', cwd: dir }]]), readLive: async () => new Map(live.map(i => [i, {}])) };
  fs.writeFileSync(path.join(dir, 'trust'), JSON.stringify({ projects: { [dir]: { hasTrustDialogAccepted: true }, [os.tmpdir()]: { hasTrustDialogAccepted: false } } }));
  const chats = new Chats(collector, () => {}, { bin, trustFile: path.join(dir, 'trust'), store: path.join(dir, 'chats.json') });
  return { chats, collector, dir, args: () => fs.readFileSync(argsFile, 'utf8').trim().split('\n').map(JSON.parse), idle: async () => { while (chats.running.size) await new Promise(r => setTimeout(r, 10)); } };
}
test('closed session is resumed in place, and text goes through stdin', async () => {
  const s = setup(); await s.chats.send(ID, '--dangerously hi', 'talk'); await s.idle();
  const a = s.args()[0]; assert.ok(!a.includes('--fork-session') && !a.some(x => x.includes('dangerously')));
  assert.equal(a[a.indexOf('--tools') + 1], 'Read,Grep,Glob'); assert.ok(a.includes('--strict-mcp-config'));
  assert.equal(s.chats.view(ID).messages.at(-1).text, 'echo --dangerously hi');
});
test('open session is copied, the copy is reused and hidden, and survives a restart', async () => {
  const s = setup({ live: [ID] }); await s.chats.send(ID, 'a', 'talk'); await s.idle(); await s.chats.send(ID, 'b', 'talk'); await s.idle();
  const [x, y] = s.args(); assert.ok(x.includes('--fork-session')); assert.ok(!y.includes('--fork-session')); assert.equal(y[y.indexOf('--resume') + 1], FORK);
  assert.ok(s.collector.hidden.has(FORK)); const again = new Chats(s.collector, () => {}, { store: path.join(s.dir, 'chats.json') }); assert.equal(again.view(ID).messages.length, 4);
});
test('refusals: work on an open session, helpers, bad mode, empty, double send', async () => {
  const o = setup({ live: [ID] }); await assert.rejects(o.chats.send(ID, 'x', 'work'), /open in a terminal/); assert.equal(o.chats.running.size, 0);
  const s = setup({ behave: 'hang' }); await assert.rejects(s.chats.send('agent-1', 'x', 'talk')); await assert.rejects(s.chats.send(ID, 'x', 'constructor')); await assert.rejects(s.chats.send(ID, ' ', 'talk'));
  const first = s.chats.send(ID, 'x', 'talk'); await assert.rejects(s.chats.send(ID, 'y', 'talk'), /still answering/); await first;
  s.chats.stop(ID); await s.idle(); assert.match(s.chats.view(ID).messages.at(-1).text, /stopped/);
});
test('a crash is shown, not swallowed', async () => { const s = setup({ behave: 'crash' }); await s.chats.send(ID, 'x', 'talk'); await s.idle(); assert.deepEqual([s.chats.view(ID).messages.at(-1).who, s.chats.view(ID).messages.at(-1).text], ['error', 'boom']); });
test('parent session variables are dropped, login ones kept', () => assert.deepEqual(childEnv({ CLAUDECODE: '1', CLAUDE_CODE_ENTRYPOINT: 'cli', CLAUDE_CODE_OAUTH_TOKEN: 't', PATH: 'p' }), { CLAUDE_CODE_OAUTH_TOKEN: 't', PATH: 'p' }));

test('new agent: starts, waits for you, continues in place, is remembered', async () => {
  const s = setup(), id = s.chats.create({ type: 'review', project: s.dir, text: '--evil https://github.com/o/repo/pull/7\nmore', mode: 'work', copy: false, model: 'haiku' });
  assert.ok(s.collector.isRunning(id)); assert.equal(s.collector.assigned.get(id), 'review'); await s.idle(); assert.ok(s.collector.unread.has(id));
  const a = s.args()[0]; assert.ok(a.includes('--name=--evil repo PR 7')); assert.ok(!a.includes('--worktree')); assert.equal(a[a.indexOf('--session-id') + 1], id);
  await s.chats.send(id, 'next', 'talk'); assert.ok(!s.collector.unread.has(id)); await s.idle(); assert.equal(s.args()[1][s.args()[1].indexOf('--resume') + 1], id);
  s.chats.done(id); assert.ok(!s.collector.unread.has(id)); new Chats(s.collector, () => {}, { store: path.join(s.dir, 'chats.json') }); assert.equal(s.collector.assigned.get(id), 'review');
});
test('new agent refusals: untrusted folder, copy without git, bad options', () => {
  const s = setup(), ok = { type: 'coding', project: s.dir, text: 'x', mode: 'work' };
  for (const bad of [{ project: '/etc' }, { project: s.dir + '/..' }, { copy: true }, { type: 'constructor' }, { mode: 'bypass' }, { model: '--x' }, { text: '' }]) assert.throws(() => s.chats.create({ ...ok, ...bad }), undefined, JSON.stringify(bad));
  assert.equal(s.chats.running.size, 0);
});

test('projects: finds neighbours, shows the repo name, and asks for trust once', async () => {
  const s = setup(), root = path.join(s.dir, 'dev'); s.dir2 = root;
  const repo = (n, url) => { fs.mkdirSync(path.join(root, n, '.git'), { recursive: true }); fs.writeFileSync(path.join(root, n, '.git', 'HEAD'), 'ref: refs/heads/dev\n'); fs.writeFileSync(path.join(root, n, '.git', 'config'), `[remote "origin"]\n\turl = ${url}\n`); };
  repo('complianceai', 'git@github.com:org/anchor.git'); repo('other', 'https://github.com/org/other.git'); repo('personal/deep', 'x/deep');
  fs.writeFileSync(path.join(s.dir, 'trust'), JSON.stringify({ projects: { [path.join(root, 'complianceai')]: { hasTrustDialogAccepted: true } } }));
  const by = n => s.chats.projects().find(p => p.name === n); assert.equal(by('complianceai').repo, 'anchor'); assert.equal(by('other').repo, ''); assert.equal(by('other').branch, 'dev'); assert.ok(by('deep'));
  const o = { type: 'research', project: path.join(root, 'other'), text: 'x', mode: 'talk' }; assert.throws(() => s.chats.create(o), /trust/); s.chats.create({ ...o, trust: true }); await s.idle(); assert.ok(by('other').trusted);
});

function room(opts) {
  const s = setup(opts), B = '33333333-3333-4333-8333-333333333333'; s.collector.agents.set(B, { id: B, kind: 'session', cwd: s.dir });
  s.collector.view = a => ({ title: a.id === ID ? 'Ann' : 'Bob' }); s.B = B; s.m = new Meeting(s.chats, () => {}); s.said = () => s.m.now.messages.filter(x => x.who === 'agent'); return s;
}
test('group meeting: in turn, the second agent hears the first, and nobody hears themselves or the same thing twice', async () => {
  const s = room(); s.m.join([ID]); s.m.join([s.B]); s.m.say({ text: 'Status?' }); assert.throws(() => s.m.say({ text: 'x' }), /finished answering/); await s.m.round;
  let [a, b] = s.said(); assert.equal(a.from, ID); assert.ok(!a.text.includes('"Bob" (another agent) said')); assert.match(b.text, /"Ann" \(another agent\) said:\n> /); assert.match(b.text, /The user said:\nStatus\?/);
  s.m.say({ discuss: true }); await s.m.round; [, , a] = s.said(); assert.match(a.text, /"Bob" \(another agent\) said/); assert.ok(!/^"Ann" \(another agent\) said/m.test(a.text)); assert.ok(!/^The user said:/m.test(a.text)); assert.match(a.text, /keep discussing/);
  assert.equal(s.chats.view(ID).messages[0].text, 'Status?'); assert.equal(new Meeting(s.chats, () => {}).view().messages.length, s.m.view().messages.length);
  s.m.end(); assert.equal(s.m.view(), null); assert.equal(fs.readdirSync(path.join(s.dir, 'meetings')).length, 1);
});
test('group meeting: all at once, private question, work needs one agent, limits', async () => {
  const s = room(); s.m.join([ID, s.B]); s.m.say({ text: 'Hi', order: 'once' }); await s.m.round; assert.equal(s.said().length, 2); assert.ok(s.said().every(x => !x.text.includes('(another agent) said')));
  s.m.say({ text: 'Only you', to: s.B }); await s.m.round; assert.equal(s.said().length, 3); assert.match(s.said()[2].text, /The user said to you:\nOnly you/);
  assert.throws(() => s.m.say({ text: 'x', mode: 'work' }), /one agent/); assert.throws(() => s.m.join(['agent-1']), /main/); assert.throws(() => s.m.say({ text: 'x', to: 'nobody' }));
  s.m.leave(ID); assert.deepEqual(s.m.view().members, [s.B]); s.m.leave(s.B); assert.equal(s.m.view(), null);
});
test('group meeting: stop ends the whole round, and a failure does not', async () => {
  const s = room({ behave: 'hang' }); s.m.join([ID, s.B]); s.m.say({ text: 'Hi' }); await new Promise(r => setTimeout(r, 150)); s.m.stop(); await s.m.round; assert.equal(s.m.busy, false); assert.equal(s.chats.view(s.B).messages.length, 0);
  const c = room({ behave: 'crash' }); c.m.join([ID, c.B]); c.m.say({ text: 'Hi' }); await c.m.round; assert.deepEqual(c.m.view().messages.filter(x => x.who === 'error').map(x => x.from), [ID, c.B]); assert.equal(c.m.now.seen[ID], 0);
});

test('own copy: clones packages on a new branch, keeps the original apart, leaves .env out', async () => {
  const s = setup(), root = fs.realpathSync(s.dir) + '/proj', git = (...a) => execFileSync('git', ['-C', root, '-c', 'user.name=t', '-c', 'user.email=t@t', ...a], { encoding: 'utf8' });
  const put = (f, t) => { fs.mkdirSync(path.dirname(path.join(root, f)), { recursive: true }); fs.writeFileSync(path.join(root, f), t); };
  put('packages/db/index.js', 'x'); put('.gitignore', 'node_modules\n.venv\n.env\n'); git('init', '-q'); git('add', '.'); git('commit', '-qm', 'a');
  put('.env', 'SECRET=1'); put('node_modules/a/i.js', '1'); put('packages/db/node_modules/b/i.js', '1'); fs.symlinkSync('../packages/db', path.join(root, 'node_modules/db')); put('.venv/bin/pytest', `#!${root}/.venv/bin/python\n`);
  fs.writeFileSync(path.join(s.dir, 'trust'), JSON.stringify({ projects: { [root]: { hasTrustDialogAccepted: true } } }));
  const id = s.chats.create({ type: 'coding', project: root, text: 'go', mode: 'work', copy: true }); await s.idle();
  const c = s.chats.chats.get(id).copy, at = f => path.join(c.dir, f); assert.deepEqual([...c.cloned].sort(), ['.venv', 'node_modules', 'packages/db/node_modules']); assert.equal(c.dir, `${root}/.claude/worktrees/office-${id.slice(0, 8)}`);
  assert.equal(fs.readFileSync(at('.env'), 'utf8'), ''); assert.equal(fs.realpathSync(at('node_modules/db')), at('packages/db')); assert.equal(fs.readFileSync(at('.venv/bin/pytest'), 'utf8'), `#!${c.dir}/.venv/bin/python\n`);
  fs.writeFileSync(at('node_modules/a/i.js'), '2'); assert.equal(fs.readFileSync(path.join(root, 'node_modules/a/i.js'), 'utf8'), '1'); assert.equal(git('status', '--short'), '');
  assert.match(s.args()[0].at(-1), /own copy of the project/); assert.ok(!s.args()[0].includes('--worktree'));
  const id2 = s.chats.create({ type: 'coding', project: root, text: 'go', mode: 'work', copy: true }); s.chats.stop(id2); await s.idle();
  assert.match(s.chats.view(id2).messages.at(-1).text, /stopped/); assert.ok(!git('worktree', 'list').includes(id2.slice(0, 8))); assert.equal(s.args().length, 1);
});
