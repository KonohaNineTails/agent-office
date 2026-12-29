// Talks to a session by resuming it with the Claude CLI. This is the only part of the office that can cause changes.
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { randomUUID } from 'node:crypto';
import { clean, describeTool, newAgent } from './collector.mjs';
import { makeCopy } from './copy.mjs';
import { branches } from './project.mjs';

const UUID = /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/;
const NOTE = 'The user is speaking to you from the meeting room of Agent Office, a small chat window. Answer in plain words and keep it short.';
const BROWSER = " For anything in a browser, use the Claude in Chrome tools (load them with ToolSearch): they work in the user's own open browser, already signed in. Open your own tab and leave the user's tabs alone. Do not install Playwright, start another browser or use remote debugging for this, unless the user asks or the project's own tests need it. If the tools are missing or do not connect, say so and stop.";
export const MODES = {
  // Only these built-in tools exist and no MCP servers load, so it cannot run commands, edit files or reach outside services.
  talk: ['--tools', 'Read,Grep,Glob', '--strict-mcp-config', '--permission-mode', 'dontAsk', '--append-system-prompt', NOTE + ' You can read files but not change anything or run commands here. If work is needed, say what you would do.'],
  // Adds the web. Auto mode checks each page it wants to open.
  research: ['--tools', 'Read,Grep,Glob,WebSearch,WebFetch', '--strict-mcp-config', '--permission-mode', 'auto', '--permission-prompts', 'none', '--append-system-prompt', NOTE + ' You can read files and use the web, but not change anything or run commands.'],
  // Same tools as a normal session. Auto mode still checks each step, and anything that would ask for permission is refused.
  // Background sessions only get the browser tools with --chrome.
  work: ['--chrome', '--permission-mode', 'auto', '--permission-prompts', 'none', '--append-system-prompt', NOTE + BROWSER],
};
const STARTED = ' The user started you from the office and may be away. If you need a decision from them, stop and ask it in your last message. Finish with a short report of what you did and what is left.';
export const TYPES = { coding: 'coding', review: 'review', research: 'research', ops: 'ops', meeting: 'research' }; // task type -> room
const copyNote = c => c?.dir ? ` You work in your own copy of the project: ${c.dir}, on branch ${c.branch}. Do not change anything in the original folder, ${c.from}.${c.cloned.length ? ` These installed dependencies were cloned into it, so use them: ${c.cloned.join(', ')}.` : ''}${c.skipped.length ? ` These could not be cloned: ${c.skipped.join(', ')}.` : ''} The local .env files are deliberately left out; an empty .env stands in for the main one. If something needs one, say so; do not copy or read the original.` : '';
const modeArgs = (mode, extra) => [...MODES[mode].slice(0, -1), MODES[mode].at(-1) + extra]; // the last argument is the system note
const MODELS = ['', 'opus', 'sonnet', 'haiku'];
const CONTINUE = 'You were cut off by a usage limit. Continue where you left off. First check what you had already done, so nothing is done twice.';
// Why a turn failed, when the office can offer a way on.
export const failKind = t => /session was started with/i.test(t) ? 'account' : /\b(hit|reached) your [\w -]*limit|usage limit reached|limit\b.{0,20}\bresets\b|out of (extra )?usage/i.test(t) ? 'limit' : undefined;
export class ChatError extends Error {}

export function childEnv(env = process.env) {
  return Object.fromEntries(Object.entries(env).filter(([k]) => k !== 'CLAUDECODE' && !(k.startsWith('CLAUDE_CODE_') && !/OAUTH|_USE_|_SKIP_/.test(k))));
}

export class Chats {
  constructor(collector, onChange, { account = async () => '', bin = process.env.CLAUDE_BIN || 'claude', store = path.join(os.homedir(), '.agent-office', 'chats.json'), trustFile = path.join(os.homedir(), '.claude.json') } = {}) {
    Object.assign(this, { collector, onChange, account, bin, store, trustFile, chats: new Map(), running: new Map() });
    try { for (const [id, c] of Object.entries(JSON.parse(fs.readFileSync(store, 'utf8')))) this.chats.set(id, { ...c, messages: c.messages ?? [], forks: c.forks ?? [] }); } catch {}
    collector.isRunning = id => this.running.has(id);
    this.hide();
  }
  hide() {
    this.collector.hidden = new Set([...this.chats.values()].flatMap(c => c.forks));
    this.collector.assigned = new Map([...this.chats].filter(([, c]) => c.dept).map(([id, c]) => [id, c.dept]));
    this.collector.unread = new Set([...this.chats].filter(([, c]) => c.unread).map(([id]) => id));
  }
  done(id) { const c = this.chats.get(id); if (c?.unread) { c.unread = false; this.hide(); this.save(); this.changed(id); } }

  // Every folder you have used with Claude Code, plus the git projects that sit next to them.
  // `trusted` means you accepted Claude Code's trust question there, or started an agent there from the office.
  projects() {
    if (this.found && Date.now() - this.found.t < 15e3) return this.found.list;
    let known = {}; try { known = JSON.parse(fs.readFileSync(this.trustFile, 'utf8')).projects ?? {}; } catch {}
    const isDir = p => { try { return fs.statSync(p).isDirectory(); } catch { return false; } }, isGit = p => fs.existsSync(path.join(p, '.git')), home = os.homedir();
    const all = new Set(Object.keys(known).filter(p => p !== home && !p.includes('/.claude/worktrees/') && isDir(p)));
    const scan = (dir, depth) => {
      let es = []; try { es = fs.readdirSync(dir, { withFileTypes: true }); } catch {}
      for (const e of es) { if (!e.isDirectory() || e.name.startsWith('.') || e.name === 'node_modules') continue; const p = path.join(dir, e.name); if (isGit(p)) all.add(p); else if (depth) scan(p, depth - 1); }
    };
    // never scan the home folder itself: that would touch Documents, Photos and so on
    const parents = new Set([...all].filter(isGit).map(p => path.dirname(p)).filter(p => p !== home && p !== '/'));
    const top = new Set([...parents].map(p => path.dirname(p)).filter(p => p !== home && p.startsWith(home + '/') && [...parents].filter(q => path.dirname(q) === p).length > 1));
    for (const p of [...top, ...parents]) scan(p, 2);
    const used = new Map(); for (const a of this.collector.agents.values()) { const p = a.cwd.replace(/\/\.claude\/worktrees\/.*/, ''); used.set(p, Math.max(used.get(p) ?? 0, a.lastAt)); }
    const open = [...this.collector.live.values()].map(s => s.cwd), mine = new Set([...this.chats.values()].map(c => c.project));
    const read = (...p) => { try { return fs.readFileSync(path.join(...p), 'utf8'); } catch { return ''; } };
    const list = [...all].map(p => {
      const git = isGit(p), repo = /url = \S*[/:]([^/\s]+?)(?:\.git)?\s/.exec(read(p, '.git', 'config'))?.[1] ?? '', name = path.basename(p);
      const nick = this.collector.names?.[name];
      return { path: p, name, nick: typeof nick === 'string' ? nick : '', repo: repo.toLowerCase() === name.toLowerCase() ? '' : repo, group: path.basename(path.dirname(p)), git, branch: git ? /ref: refs\/heads\/(.+)/.exec(read(p, '.git', 'HEAD'))?.[1] ?? 'a detached commit' : null,
        open: open.filter(c => c === p).length, used: used.get(p) ?? 0, trusted: !!known[p]?.hasTrustDialogAccepted || mine.has(p) };
    }).sort((a, b) => b.used - a.used || a.name.localeCompare(b.name));
    this.found = { t: Date.now(), list }; return list;
  }

  checkText(text) { if (typeof text !== 'string' || !text.trim() || text.length > 20000) throw new ChatError('Write a message first (20,000 characters at most).'); }
  checkRoom() { if (this.running.size >= 6) throw new ChatError('Six agents are already working for the office. Wait for one to finish, or stop one.'); }

  async create({ type, project, text, mode, copy, model = '', trust, branch = '' }) {
    this.checkText(text); this.checkRoom();
    if (!Object.hasOwn(TYPES, type) || !Object.hasOwn(MODES, mode) || !MODELS.includes(model)) throw new ChatError('Unknown option.');
    const p = this.projects().find(x => x.path === project); if (!p) throw new ChatError('Choose a project from the list.');
    if (!p.trusted && trust !== true) throw new ChatError('Tick the box to confirm you trust this folder.');
    if (copy && !p.git) throw new ChatError('That folder is not a git repository, so it cannot have its own copy.');
    if (branch && !copy) throw new ChatError('Another branch needs its own copy of the project.');
    const from = branch ? (await branches(p.path)).find(b => b.name === branch) : null; if (branch && !from) throw new ChatError('There is no branch with that name. Choose one from the list.');
    this.checkRoom(); const id = randomUUID(), first = clean(text.split('\n').find(l => l.trim()), 70).replace(/^\/?\S*https:\/\/github\.com\/[\w.-]+\/([\w.-]+)\/pull\/(\d+)\S*/, '$1 PR $2').replace(/https:\/\/github\.com\/[\w.-]+\/([\w.-]+)\/pull\/(\d+)\S*/, '$1 PR $2');
    const args = ['--session-id', id, `--name=${first}`, ...(model ? ['--model', model] : [])
    ];
    const a = newAgent(id, '', 'session'); Object.assign(a, { cwd: p.path, title: first, named: true, branch: p.branch ?? '', model, firstAt: Date.now(), lastAt: Date.now(), mtime: Date.now() });
    const run = { partial: '', step: 'Starting', stderr: '', stopped: false };
    this.running.set(id, run); this.collector.agents.set(id, a); this.collector.starting.add(id);
    this.chats.set(id, { messages: [{ who: 'you', text: clean(text, 20000), t: Date.now(), mode, copy: false }], forks: [], dept: TYPES[type], project: p.path, retry: { prompt: text, mode } }); this.found = null; this.hide();
    const go = (cwd, c) => this.launch(id, id, [...args, ...modeArgs(mode, STARTED + copyNote(c))], cwd, text, run);
    if (!copy) { go(p.path); return id; }
    this.save(); this.changed(id); run.job = {};
    makeCopy(p.path, 'office-' + id.slice(0, 8), run.job, s => { run.step = s; this.changed(id); }, from?.ref).then(c => {
      if (c.stale) this.chats.get(id).messages.push({ who: 'note', text: `Could not reach GitHub, so it starts from ${branch} as it was at your last fetch.`, t: Date.now() });
      this.chats.get(id).copy = { ...c, from: p.path }; a.cwd = c.dir; a.branch = c.branch; run.job = null; go(c.dir, this.chats.get(id).copy);
    }).catch(e => {
      clearTimeout(run.timer); this.running.delete(id); const chat = this.chats.get(id);
      chat.messages.push(run.stopped ? { who: 'note', text: 'You stopped it before it started.', t: Date.now() } : { who: 'error', text: clean('Could not make its copy: ' + e.message, 600), t: Date.now() });
      chat.unread = true; this.hide(); this.save(); this.changed(id);
    });
    return id;
  }
  save() {
    try {
      fs.mkdirSync(path.dirname(this.store), { recursive: true, mode: 0o700 });
      fs.writeFileSync(this.store + '.tmp', JSON.stringify(Object.fromEntries(this.chats)), { mode: 0o600 }); fs.renameSync(this.store + '.tmp', this.store);
    } catch (e) { console.error('Could not save chats:', e.message); }
  }
  view(id) {
    const c = this.chats.get(id), r = this.running.get(id);
    return { messages: c?.messages ?? [], busy: !!r, partial: r ? clean(r.partial, 20000) : '', step: r?.step ?? '' };
  }
  changed(id) {
    const r = this.running.get(id); if (!r) return this.onChange(id, this.view(id));
    r.timer ??= setTimeout(() => { r.timer = null; if (this.running.get(id) === r) this.onChange(id, this.view(id)); }, 120);
  }

  // Lets this one session go on under the account that is signed in now. You confirm it in the office, by name.
  async allow(id, account) {
    const c = this.chats.get(id), now = await this.account(); if (!c) throw new ChatError('There is no chat with that agent.');
    if (!now) throw new ChatError('Could not tell which account is signed in. Sign in first.');
    if (now !== account) throw new ChatError('The signed-in account has changed. Check it and confirm again.');
    c.account = now; this.save();
  }
  async resume(id, account) {
    const c = this.chats.get(id), kind = c?.messages.at(-1)?.kind; if (!kind || !c.retry) throw new ChatError('There is nothing to continue. Send a message instead.');
    if (kind === 'account') await this.allow(id, account);
    return this.send(id, 'Continue', c.retry.mode, { prompt: kind === 'limit' ? CONTINUE : c.retry.prompt });
  }

  async send(id, text, mode, { prompt } = {}) {
    const a = this.collector.agents.get(id);
    if (!a || a.kind !== 'session' || !UUID.test(id)) throw new ChatError('Only main Claude Code sessions can be messaged.');
    this.checkText(text);
    if (!Object.hasOwn(MODES, mode)) throw new ChatError('Unknown mode.');
    if (this.running.has(id)) throw new ChatError('It is still answering your last message.');
    this.checkRoom();
    const run = { partial: '', step: 'Thinking', stderr: '', stopped: false }; this.running.set(id, run); // reserve before awaiting
    let target, fork, other;
    try {
      if (!a.cwd || !fs.existsSync(a.cwd)) throw new ChatError(`Its folder no longer exists: ${a.cwd || 'unknown'}`);
      const live = await this.collector.readLive(), chat = this.chats.get(id) ?? { messages: [], forks: [] };
      other = chat.account && chat.account === await this.account(); target = chat.forks.at(-1) ?? id; fork = live.has(target);
      if (mode === 'work' && live.has(id)) throw new ChatError('This session is open in a terminal. Give it work there, or close it first.');
      this.chats.set(id, chat); chat.messages.push({ who: 'you', text: clean(text, 20000), t: Date.now(), mode, copy: fork || target !== id }); chat.unread = false; chat.retry = { prompt: prompt ?? text, mode }; this.hide();
    } catch (e) { this.running.delete(id); throw e; }
    this.launch(id, target, ['--resume', target, ...(fork ? ['--fork-session'] : []), ...(other ? ['--allow-account-switch'] : []), ...modeArgs(mode, copyNote(this.chats.get(id).copy))], a.cwd, prompt ?? text, run);
    return { done: run.done };
  }

  // Runs one turn. The message goes through stdin, never the command line.
  launch(id, target, args, cwd, text, run) {
    const child = run.child = spawn(this.bin, ['-p', '--output-format', 'stream-json', '--verbose', '--include-partial-messages', ...args], { cwd, env: childEnv(), stdio: ['pipe', 'pipe', 'pipe'] });
    const chat = this.chats.get(id); this.save(); this.changed(id);

    let settle; run.done = new Promise(r => { settle = r; });
    let buf = '', result = null, done = false;
    const finish = err => {
      if (done) return; done = true; clearTimeout(run.timer); clearTimeout(run.kill); this.running.delete(id);
      const text = clean(result?.result || run.partial, 20000), blocked = [...new Set((result?.permission_denials ?? []).map(d => d.tool_name))];
      if (text && !(result?.is_error)) chat.messages.push({ who: 'agent', text, t: Date.now() });
      if (blocked.length) chat.messages.push({ who: 'note', text: `Not allowed here: ${clean(blocked.join(', '))}`, t: Date.now() });
      if (run.stopped) chat.messages.push({ who: 'note', text: 'You stopped this reply.', t: Date.now() });
      else if (err || result?.is_error || !result) { const why = clean(err || result?.result || run.stderr || 'Claude stopped without a reply.', 600), kind = failKind(why); chat.messages.push({ who: 'error', text: why, t: Date.now(), ...(kind ? { kind } : {}) }); }
      if (chat.messages.length > 200) chat.messages.splice(0, chat.messages.length - 200);
      if (chat.dept) { chat.unread = true; this.hide(); }
      this.save(); this.changed(id);
      const last = chat.messages.at(-1); settle({ text: text && !result?.is_error ? text : '', stopped: run.stopped, error: last?.who === 'error' ? last.text : '', kind: last?.kind });
    };
    child.stdout.setEncoding('utf8'); child.stderr.setEncoding('utf8');
    child.stdout.on('data', d => {
      buf += d; let nl;
      while ((nl = buf.indexOf('\n')) >= 0) {
        const line = buf.slice(0, nl); buf = buf.slice(nl + 1); let o; try { o = JSON.parse(line); } catch { continue; }
        if (o.type === 'system' && o.subtype === 'init' && UUID.test(o.session_id) && o.session_id !== target && !chat.forks.includes(o.session_id)) { chat.forks.push(o.session_id); this.hide(); this.save(); }
        if (o.parent_tool_use_id) continue;
        if (o.type === 'stream_event') { const e = o.event; if (e.type === 'message_start') run.partial = ''; if (e.delta?.type === 'text_delta') { run.partial += e.delta.text; run.step = 'Replying'; } }
        if (o.type === 'assistant') for (const b of o.message?.content ?? []) if (b.type === 'tool_use') run.step = describeTool(b.name, b.input);
        if (o.type === 'result') result = o;
        this.changed(id);
      }
    });
    child.stderr.on('data', d => { run.stderr = (run.stderr + d).slice(-4000); });
    child.stdin.on('error', () => {}); child.stdin.end(text);
    child.on('error', e => finish(e.code === 'ENOENT' ? 'Could not find the claude command. Start the office from a normal terminal.' : e.message));
    child.on('close', () => finish());
  }

  stop(id) {
    const r = this.running.get(id); if (!r) return;
    if (r.job) { r.stopped = r.job.stopped = true; r.job.child?.kill(); return; }
    if (!r.child) return; r.stopped = true; r.child.kill('SIGINT'); r.kill = setTimeout(() => r.child.kill('SIGTERM'), 4000);
  }
  stopAll() { for (const r of this.running.values()) r.child?.kill('SIGTERM'); }
}
