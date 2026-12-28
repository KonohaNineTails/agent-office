// Reads Claude Code's local transcripts and turns them into "agents". Read-only.
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import { execFile } from 'node:child_process';

const CLAUDE = process.env.CLAUDE_CONFIG_DIR || path.join(os.homedir(), '.claude');
const DROPIN = path.join(os.homedir(), '.agent-office', 'agents');
const DAY = 86400e3;
export const MAX_DAYS = 30;

const SECRET = [
  /\b(sk|pk|rk)[-_](?:ant-|live_|test_|proj-)?[A-Za-z0-9_-]{16,}/g,
  /\b(gh[pousr]_|github_pat_|xox[abprs]-|AKIA|ATATT)[A-Za-z0-9_=-]{10,}/g,
  /\beyJ[\w-]{10,}\.[\w-]{10,}\.[\w-]*/g,
  /(\bBearer\s+)[\w.~+/=-]{12,}/gi,
  /((?:password|passwd|secret|token|api[_-]?key)["']?\s*[:=]\s*["']?)[^\s"',;]{4,}/gi,
  /(:\/\/[^\s:/@]+:)[^\s@/]+(?=@)/g,
];
export function clean(s, max = 400) {
  s = String(s ?? '').replace(/\u001b\[[0-9;]*m/g, '');
  for (const r of SECRET) s = s.replace(r, (_, a) => (typeof a === 'string' && /[\s:=]/.test(a) ? a : '') + '[hidden]');
  s = s.trim();
  return s.length > max ? s.slice(0, max - 1) + '…' : s;
}
const line1 = (s, n = 110) => clean(String(s ?? '').split('\n').find(x => x.trim()) ?? '', n);
const base = p => path.basename(String(p ?? ''));
const PR_URL = /https:\/\/github\.com\/[\w.-]+\/[\w.-]+\/pull\/\d+/g;

export function describeTool(name, i = {}) {
  if (name === 'Bash') return line1(i.description || i.command || 'Running a command');
  if (name === 'Read') return `Reading ${base(i.file_path)}`;
  if (name === 'Edit' || name === 'NotebookEdit') return `Editing ${base(i.file_path || i.notebook_path)}`;
  if (name === 'Write') return `Writing ${base(i.file_path)}`;
  if (name === 'Grep' || name === 'Glob') return `Searching code for ${line1(i.pattern, 60)}`;
  if (name === 'Agent' || name === 'Task') return `Briefing a helper: ${line1(i.description, 80)}`;
  if (name === 'WebSearch') return `Searching the web: ${line1(i.query, 80)}`;
  if (name === 'WebFetch') return `Reading ${line1(i.url, 90)}`;
  if (name === 'Skill') return `Running /${line1(i.skill, 60)}`;
  if (name === 'AskUserQuestion') return `Asking you: ${line1(i.questions?.[0]?.question, 100)}`;
  if (name === 'ExitPlanMode') return 'Plan ready for your approval';
  if (name.startsWith('mcp__claude-in-chrome')) return 'Using the browser';
  if (name.startsWith('mcp__')) {
    const [, srv, tool] = name.split('__');
    const key = i.issueIdOrKey ? ` ${line1(i.issueIdOrKey, 30)}` : '';
    return `${srv.replace(/^claude_ai_/, '').replace(/_/g, ' ')}: ${tool ?? ''}${key}`;
  }
  return name;
}

const RX_REVIEW = /\b(code-?review|re-?review|self-?review|fixreview|security-review|review)\b/i;
const RX_RESEARCH = /\b(research|explore|investigate|web-fetch|guide|plan|look ?up|survey)\b/i;
const RX_TEST = /\b(test|qa|verify|playwright|e2e)\b/i;
export function department(a) {
  if (a.kind === 'subagent') {
    const s = `${a.agentType} ${a.name} ${a.title}`;
    if (RX_REVIEW.test(s)) return 'review';
    if (RX_RESEARCH.test(s)) return 'research';
    return RX_TEST.test(s) ? 'ops' : 'coding';
  }
  if (/^\/(codereview|code-review|rereview|selfreview|fixreview|review|security-review)\b/.test(a.prompts[0]?.text ?? '')
    || /\breview\b|\bPR #?\d+$/i.test(a.title ?? '') || /^\W*(please |can you |now )?(re-?)?review\b/i.test(a.prompts[0]?.text ?? '')) return 'review';
  const n = a.counts;
  if (a.files.size || [...a.prs.values()].some(p => p.linked)) return 'coding';
  if (n.web > 4 && n.web > n.tools * .3) return 'research';
  if (n.jira + n.browser > 15 && n.jira + n.browser > n.tools * .4) return 'ops';
  return 'coding';
}

export function newAgent(id, file, kind) {
  return { id, file, kind, offset: 0, carry: null, mtime: 0, title: null, prompts: [], log: [], files: new Set(), prs: new Map(),
    shots: [], counts: { web: 0, browser: 0, jira: 0, tools: 0 }, tokens: 0, msgIds: new Set(), pending: new Map(),
    added: 0, removed: 0, lastText: '', firstAt: 0, lastAt: 0, cwd: '', branch: '', model: '' };
}

export function ingest(a, line, at, len) {
  const head = line.slice(0, 40);
  if (/^\{"type":"(api-|attachment|data-flow|file-history-snap|call-started|atis|session-owner)/.test(head)) return;
  let o; try { o = JSON.parse(line); } catch { return; }
  const t = Date.parse(o.timestamp) || 0;
  if (t) { a.firstAt ||= t; a.lastAt = Math.max(a.lastAt, t); }
  if (o.cwd && !a.cwd) a.cwd = o.cwd;
  if (o.gitBranch) a.branch = o.gitBranch;
  const log = (kind, text) => { if (text) { a.log.push({ t: t || a.lastAt, kind, text }); if (a.log.length > 80) a.log.shift(); } };
  const addPr = (url, linked) => { const p = a.prs.get(url); a.prs.set(url, { url, number: +url.split('/').pop(), repo: url.split('/')[4], linked: linked || p?.linked || false }); };
  switch (o.type) {
    case 'agent-name': a.title = o.agentName; a.named = true; break;
    case 'ai-title': if (!a.named) a.title = o.aiTitle; break;
    case 'pr-link': if (/^https:\/\/github\.com\/[\w.-]+\/[\w.-]+\/pull\/\d+$/.test(o.prUrl)) addPr(o.prUrl, true); break;
    case 'cost-state': a.added = o.totalLinesAdded ?? a.added; a.removed = o.totalLinesRemoved ?? a.removed; break;
    case 'file-history-delta': if (o.trackingPath) a.files.add(o.trackingPath); break;
    case 'assistant': {
      const m = o.message ?? {};
      if (m.model && !m.model.startsWith('<')) a.model = m.model;
      if (m.id && !a.msgIds.has(m.id)) { a.msgIds.add(m.id); a.tokens += m.usage?.output_tokens ?? 0; }
      for (const b of m.content ?? []) {
        if (b.type === 'text' && b.text.trim()) { a.lastText = clean(b.text, 6000); log('say', line1(b.text, 200)); }
        if (b.type === 'tool_use') {
          const n = b.name, c = a.counts; c.tools++;
          if (/^Web/.test(n)) c.web++;
          if (n.startsWith('mcp__claude-in-chrome')) c.browser++;
          if (/Atlassian|Jira/i.test(n)) c.jira++;
          if (/^(Edit|Write|NotebookEdit)$/.test(n)) a.files.add(b.input?.file_path ?? b.input?.notebook_path ?? '');
          const text = describeTool(n, b.input);
          a.pending.set(b.id, { name: n, text }); log('do', text);
        }
      }
      break;
    }
    case 'user': {
      const c = o.message?.content;
      if (Array.isArray(c)) {
        for (const b of c) if (b.type === 'tool_result') { a.pending.delete(b.tool_use_id); if (b.is_error) log('err', 'That step failed'); }
        if (line.includes('"type":"image"')) { a.shots.push({ at, len, t }); if (a.shots.length > 6) a.shots.shift(); }
      }
      if (o.isMeta || (o.origin && o.origin.kind !== 'human') || (o.isSidechain && a.prompts.length)) break;
      let text = typeof c === 'string' ? c : (c ?? []).filter(b => b.type === 'text').map(b => b.text).join('\n');
      const cmd = /<command-name>(.*?)<\/command-name>/s.exec(text);
      if (cmd) text = `${cmd[1].trim()} ${/<command-args>(.*?)<\/command-args>/s.exec(text)?.[1] ?? ''}`.trim();
      if (/^\[Request interrupted/.test(text)) { a.pending.clear(); log('err', 'You interrupted this'); break; }
      if (!text.trim()) break;
      text = text.replace(/<system-reminder>[\s\S]*?<\/system-reminder>/g, '').trim();
      if (!text || text.startsWith('<')) break;
      for (const u of text.match(PR_URL) ?? []) addPr(u, false);
      a.pending.clear();
      a.prompts.push({ t, text: clean(text, 1500) }); if (a.prompts.length > 30) a.prompts.splice(1, 1);
      log('ask', line1(text, 200));
    }
  }
}

async function readNew(a, size) {
  if (size < a.offset) Object.assign(a, newAgent(a.id, a.file, a.kind), { meta: a.meta, parent: a.parent });
  if (size === a.offset) return false;
  const fh = await fsp.open(a.file);
  try {
    while (a.offset < size) {
      const buf = Buffer.allocUnsafe(Math.min(4 << 20, size - a.offset));
      const { bytesRead } = await fh.read(buf, 0, buf.length, a.offset);
      if (!bytesRead) break;
      const start = a.offset - (a.carry?.length ?? 0);
      const all = a.carry ? Buffer.concat([a.carry, buf.subarray(0, bytesRead)]) : buf.subarray(0, bytesRead);
      a.offset += bytesRead;
      let p = 0, nl;
      while ((nl = all.indexOf(10, p)) >= 0) { if (nl > p) ingest(a, all.toString('utf8', p, nl), start + p, nl - p); p = nl + 1; }
      a.carry = p < all.length ? Buffer.from(all.subarray(p)) : null;
    }
  } finally { await fh.close(); }
  return true;
}

const readJson = async f => { try { return JSON.parse(await fsp.readFile(f, 'utf8')); } catch { return null; } };
const ls = async d => { try { return await fsp.readdir(d, { withFileTypes: true }); } catch { return []; } };
const alive = pid => { try { process.kill(pid, 0); return true; } catch (e) { return e.code === 'EPERM'; } };

export class Collector {
  names = {}; hidden = new Set(); assigned = new Map(); unread = new Set(); starting = new Set(); isRunning = () => false; agents = new Map(); live = new Map(); dropins = []; prState = new Map(); prBusy = 0;

  async files() {
    const out = [], root = path.join(CLAUDE, 'projects');
    for (const p of await ls(root)) {
      if (!p.isDirectory()) continue;
      const dir = path.join(root, p.name);
      for (const e of await ls(dir)) {
        if (e.isFile() && e.name.endsWith('.jsonl')) out.push({ id: e.name.slice(0, -6), file: path.join(dir, e.name), kind: 'session' });
        else if (e.isDirectory()) {
          let subs = []; try { subs = await fsp.readdir(path.join(dir, e.name, 'subagents'), { recursive: true }); } catch {}
          for (const s of subs) if (/agent-[^/]*\.jsonl$/.test(s)) out.push({ id: base(s).slice(0, -6), file: path.join(dir, e.name, 'subagents', s), kind: 'subagent', parent: e.name });
        }
      }
    }
    return out;
  }

  async readLive() {
    const live = new Map();
    for (const e of await ls(path.join(CLAUDE, 'sessions'))) {
      if (!e.name.endsWith('.json')) continue;
      const s = await readJson(path.join(CLAUDE, 'sessions', e.name));
      if (s?.sessionId && alive(s.pid)) live.set(s.sessionId, s);
    }
    return live;
  }

  async tick() {
    this.names = (await readJson(path.join(DROPIN, '..', 'names.json'))) ?? {};
    const live = this.live = await this.readLive();
    const seen = new Set();
    for (const f of await this.files()) {
      let st; try { st = await fsp.stat(f.file); } catch { continue; }
      if (Date.now() - st.mtimeMs > MAX_DAYS * DAY && !live.has(f.id)) continue;
      seen.add(f.id);
      let a = this.agents.get(f.id);
      // An agent started from the office: swap the stand-in only once its transcript has been read.
      if (a && a.file !== f.file) {
        const real = newAgent(f.id, f.file, f.kind); real.mtime = st.mtimeMs;
        try { await readNew(real, st.size); } catch {}
        if (!real.prompts.length || !real.cwd) continue;
        a = real; this.agents.set(f.id, a); this.starting.delete(f.id);
      }
      if (!a) { a = newAgent(f.id, f.file, f.kind); a.parent = f.parent; this.agents.set(f.id, a); }
      a.mtime = st.mtimeMs;
      if (a.kind === 'subagent' && !a.meta?.finished) a.meta = (await readJson(f.file.replace(/\.jsonl$/, '.meta.json'))) ?? a.meta;
      try { await readNew(a, st.size); } catch (e) { console.error('Could not read', f.file, e.message); }
    }
    for (const id of this.agents.keys()) if (!seen.has(id) && !this.starting.has(id)) this.agents.delete(id);
    // Anything else (Codex, cron bots, scripts) can drop a JSON file here to get a desk.
    this.dropins = [];
    for (const e of await ls(DROPIN)) if (e.name.endsWith('.json')) {
      const d = await readJson(path.join(DROPIN, e.name)); if (!d) continue;
      let st; try { st = await fsp.stat(path.join(DROPIN, e.name)); } catch { continue; }
      this.dropins.push({ ...d, id: 'ext-' + e.name.slice(0, -5), mtime: st.mtimeMs });
    }
    this.refreshPrs();
  }

  status(a) {
    if (a.kind === 'subagent') return !a.meta?.finished && this.live.has(a.parent) && Date.now() - a.mtime < 10 * 60e3 ? 'working' : 'done';
    const s = this.live.get(a.id);
    if (!s) return this.isRunning(a.id) ? 'working' : this.unread.has(a.id) ? 'idle' : 'done';
    if ([...a.pending.values()].some(p => /^(AskUserQuestion|ExitPlanMode)$/.test(p.name))) return 'needs';
    if (s.status === 'busy') return 'working';
    return !s.status || s.status === 'idle' ? 'idle' : 'needs';
  }

  view(a) {
    const s = this.live.get(a.id), m = a.meta ?? {}, status = this.status(a);
    const par = a.parent && this.agents.get(a.parent);
    const v = { id: a.id, kind: a.kind, parent: a.parent ?? null, agentType: m.agentType ?? '', name: m.name ?? '',
      title: clean((s?.entrypoint !== 'sdk-cli' && s?.name) || a.title || m.description || line1(a.prompts[0]?.text, 60) || 'Untitled session', 90) };
    v.dept = this.assigned.get(a.id) ?? department({ ...a, ...v });
    v.office = this.assigned.has(a.id); v.open = !!s && s.entrypoint !== 'sdk-cli';
    const pend = [...a.pending.values()].at(-1);
    v.status = status;
    v.action = status === 'needs' ? (/^(Asking you|Plan ready)/.test(pend?.text ?? '') ? pend.text : /permission/.test(s?.waitingFor ?? 'permission') ? 'Waiting for your permission, in its terminal' : 'Has a question for you, in its terminal') : status === 'working' ? (pend?.text ?? 'Thinking') : line1(a.lastText.split('\n').find(l => l.trim() && !/^\s*(\||```)/.test(l)) ?? a.lastText, 160);
    v.project = base((a.cwd || par?.cwd || '').replace(/\/\.claude\/worktrees\/.*/, '')) || '?';
    if (Object.hasOwn(this.names, v.project)) v.project = clean(this.names[v.project], 40); v.branch = a.branch; v.model = a.model || m.model || '';
    v.firstAt = a.firstAt || a.mtime; v.lastAt = a.lastAt || a.mtime;
    v.prs = [...a.prs.values()].map(p => ({ ...p, ...this.prState.get(p.url)?.data }));
    v.fileCount = a.files.size; v.tools = a.counts.tools; v.tokens = a.tokens; v.added = a.added; v.removed = a.removed;
    v.recent = a.log.slice(-7).map(l => [l.kind, l.text.slice(0, 60)]);
    return v;
  }

  viewDropin(d) {
    const ok = (v, set, dflt) => set.includes(v) ? v : dflt;
    return { id: d.id, kind: 'external', parent: null, agentType: clean(d.type, 40), name: '', title: clean(d.title || d.id.slice(4), 90),
      dept: ok(d.dept, ['coding', 'review', 'research', 'ops'], 'coding'), status: ok(d.status, ['working', 'needs', 'idle', 'done'], 'done'),
      action: clean(d.action, 160), project: clean(d.project, 40), branch: '', model: clean(d.model, 40), firstAt: d.mtime, lastAt: d.mtime,
      prs: [], fileCount: 0, tools: 0, tokens: 0, added: 0, removed: 0, recent: [['do', clean(d.action, 60)]], report: clean(d.report, 6000) };
  }

  state() {
    return { agents: [...[...this.agents.values()].filter(a => !this.hidden.has(a.parent ?? a.id) && !this.hidden.has(a.id)).filter(a => a.prompts.length || a.log.length || this.starting.has(a.id) || this.live.has(a.id)).map(a => this.view(a)),
      ...this.dropins.map(d => this.viewDropin(d))].sort((x, y) => y.lastAt - x.lastAt) };
  }

  detail(id) {
    const d = this.dropins.find(x => x.id === id);
    if (d) { const v = this.viewDropin(d); return { ...v, prompts: [], log: [], files: [], shots: [], report: v.report || v.action, cwd: '' }; }
    const a = this.agents.get(id); if (!a) return null;
    return { ...this.view(a), cwd: a.cwd, prompts: a.prompts, log: a.log.slice(-60).reverse(), files: [...a.files].filter(Boolean), report: a.lastText,
      shots: a.shots.map(s => ({ at: s.at, t: s.t })).reverse() };
  }

  async shot(id, at) {
    const a = this.agents.get(id), s = a?.shots.find(x => x.at === at); if (!s) return null;
    const fh = await fsp.open(a.file);
    try {
      const buf = Buffer.alloc(s.len); await fh.read(buf, 0, s.len, s.at);
      const find = v => { if (v && typeof v === 'object') { if (v.type === 'image' && v.source?.data) return v.source; for (const x of Object.values(v)) { const r = find(x); if (r) return r; } } };
      const src = find(JSON.parse(buf.toString()).message);
      return src && /^image\/(png|jpeg|webp|gif)$/.test(src.media_type) ? { type: src.media_type, data: Buffer.from(src.data, 'base64') } : null;
    } finally { await fh.close(); }
  }

  // PR state comes from your own `gh` login. Merged/closed PRs are asked once, open ones every 5 minutes.
  refreshPrs() {
    if (process.env.OFFICE_NO_GH) return;
    for (const a of this.agents.values()) for (const p of a.prs.values()) {
      if (this.prBusy >= 2) return;
      const c = this.prState.get(p.url);
      if (c && (c.data?.state === 'MERGED' || Date.now() - c.t < 5 * 60e3)) continue;
      this.prState.set(p.url, { t: Date.now(), data: c?.data }); this.prBusy++;
      execFile('gh', ['pr', 'view', p.url, '--json', 'state,title,isDraft,reviewDecision'], { timeout: 20000 }, (err, out) => {
        this.prBusy--;
        if (!err) try { const j = JSON.parse(out); this.prState.set(p.url, { t: Date.now(), data: { state: j.state, prTitle: clean(j.title, 140), draft: j.isDraft, review: j.reviewDecision } }); } catch {}
      });
    }
  }
}
