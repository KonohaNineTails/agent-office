import http from 'node:http';
import fsp from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { Collector } from './collector.mjs';
import { Chats, ChatError } from './chat.mjs';
import { Meeting } from './meeting.mjs';
import { Account } from './account.mjs';
import { branches, skills } from './project.mjs';

const ROOT = path.dirname(fileURLToPath(import.meta.url));
const PORT = +process.env.PORT || 4600;
const HOSTS = new Set([`localhost:${PORT}`, `127.0.0.1:${PORT}`]);
const STATIC = { '/': ['public/index.html', 'text/html'], '/office.js': ['public/office.js', 'text/javascript'], '/sound.js': ['public/sound.js', 'text/javascript'], '/style.css': ['public/style.css', 'text/css'],
  '/vendor/three.module.js': ['node_modules/three/build/three.module.js', 'text/javascript'], '/vendor/three.core.js': ['node_modules/three/build/three.core.js', 'text/javascript'] };

const c = new Collector(), clients = new Set();
const account = new Account(v => { for (const r of clients) r.write(`event: account\ndata: ${JSON.stringify(v)}\n\n`); }); account.refresh();
const chats = new Chats(c, (id, chat) => { if (!chat.busy || !chat.partial) push(); const m = `event: chat\ndata: ${JSON.stringify({ id, chat })}\n\n`; for (const r of clients) r.write(m); }, { account: () => account.key() });
const meeting = new Meeting(chats, m => { const e = `event: meeting\ndata: ${JSON.stringify(m)}\n\n`; for (const r of clients) r.write(e); });
for (const s of ['SIGINT', 'SIGTERM']) process.on(s, () => { chats.stopAll(); account.cancel(); process.exit(0); });
let last = '{"agents":[]}', ready = false;

const server = http.createServer(async (req, res) => {
  const send = (code, type, body) => { res.writeHead(code, { 'content-type': type, 'cache-control': 'no-store', 'x-content-type-options': 'nosniff' }); res.end(body); };
  // Transcripts are private: refuse other hosts (DNS rebinding) and other sites.
  if (!HOSTS.has(req.headers.host)) return send(403, 'text/plain', 'Forbidden');
  if (req.method === 'POST') return post(req, send);
  if (req.method !== 'GET' || /^(cross-site|same-site)$/.test(req.headers['sec-fetch-site'] ?? '') && req.headers['sec-fetch-mode'] !== 'navigate') return send(403, 'text/plain', 'Forbidden');
  try {
    const u = new URL(req.url, 'http://localhost'), s = Object.hasOwn(STATIC, u.pathname) && STATIC[u.pathname];
    if (s) return send(200, s[1] + '; charset=utf-8', await fsp.readFile(path.join(ROOT, s[0])));
    if (u.pathname === '/api/state') return send(200, 'application/json', last);
    if (u.pathname === '/api/projects') return send(200, 'application/json', JSON.stringify(chats.projects()));
    if (u.pathname === '/api/account') return send(200, 'application/json', JSON.stringify(await account.refresh()));
    if (u.pathname === '/api/branches' || u.pathname === '/api/skills') {
      // Only folders the office already knows: a listed project, or the folder an agent works in.
      const q = u.searchParams, root = q.has('agent') ? c.agents.get(q.get('agent'))?.cwd : chats.projects().find(p => p.path === q.get('project'))?.path; if (!root) return send(404, 'text/plain', 'Not found');
      if (u.pathname === '/api/branches') return send(200, 'application/json', JSON.stringify((await branches(root)).slice(0, 500).map(({ name, when }) => ({ name, when }))));
      const b = q.get('branch'), ref = b ? (await branches(root)).find(x => x.name === b)?.ref : ''; return ref === undefined ? send(404, 'text/plain', 'Not found') : send(200, 'application/json', JSON.stringify(await skills(root, ref)));
    }
    if (u.pathname === '/api/events') {
      res.writeHead(200, { 'content-type': 'text/event-stream', 'cache-control': 'no-store' });
      if (ready) res.write(`data: ${last}\n\n`);
      res.write(`event: meeting\ndata: ${JSON.stringify(meeting.view())}\n\n`);
      clients.add(res); req.on('close', () => clients.delete(res)); return;
    }
    const m = /^\/api\/agent\/([\w-]+)(?:\/shot\/(\d+))?$/.exec(u.pathname);
    if (m?.[2]) { const i = await c.shot(m[1], +m[2]); return i ? send(200, i.type, i.data) : send(404, 'text/plain', 'Not found'); }
    if (/^\/api\/chat\/[\w-]+$/.test(u.pathname)) return send(200, 'application/json', JSON.stringify(chats.view(u.pathname.slice(10))));
    if (m) { const d = c.detail(m[1]); const e = chats.view(m[1]).messages.at(-1); return d ? send(200, 'application/json', JSON.stringify({ ...d, problem: e?.who === 'error' ? e.text : '' })) : send(404, 'text/plain', 'Not found'); }
    send(404, 'text/plain', 'Not found');
  } catch (e) { console.error(e); if (!res.headersSent) send(500, 'text/plain', 'Error'); }
});
// Messages can make an agent act, so they are accepted only from the office page itself.
async function post(req, send) {
  const fail = (code, error) => send(code, 'application/json', JSON.stringify({ error })), h = req.headers;
  if (h.origin !== `http://${h.host}` || (h['sec-fetch-site'] ?? 'same-origin') !== 'same-origin' || h['x-agent-office'] !== '1' || !/^application\/json\b/.test(h['content-type'] ?? '')) return fail(403, 'Forbidden');
  const m = /^\/api\/chat\/([\w-]+)\/(send|stop|done|continue|allow)$/.exec(req.url), isNew = req.url === '/api/new', mt = /^\/api\/meeting\/(join|leave|end|say|stop)$/.exec(req.url)?.[1], ac = /^\/api\/account\/(login|cancel)$/.exec(req.url)?.[1]; if (!m && !isNew && !mt && !ac) return fail(404, 'Not found');
  try {
    const parts = []; let n = 0; for await (const p of req) { n += p.length; if (n > 200000) return fail(413, 'That message is too long.'); parts.push(p); }
    const b = JSON.parse(Buffer.concat(parts).toString() || '{}');
    if (isNew) { const id = await chats.create(b); push(); return send(200, 'application/json', JSON.stringify({ id })); }
    if (mt) { if (mt === 'join') meeting.join(b.ids); else if (mt === 'leave') meeting.leave(b.id); else if (mt === 'say') meeting.say(b); else meeting[mt](); return send(200, 'application/json', '{"ok":true}'); }
    if (ac) { if (ac === 'login') account.login(chats.running.size); else account.cancel(); return send(200, 'application/json', '{"ok":true}'); }
    if (m[2] === 'continue') await chats.resume(m[1], b.account); else if (m[2] === 'allow') await chats.allow(m[1], b.account); else if (m[2] === 'done') chats.done(m[1]); else if (m[2] === 'stop') chats.stop(m[1]); else await chats.send(m[1], b.text, b.mode);
    send(200, 'application/json', '{"ok":true}');
  } catch (e) { if (e instanceof ChatError) return fail(409, e.message); if (e instanceof SyntaxError) return fail(400, 'Bad request'); console.error(e); fail(500, 'The office server hit an error.'); }
}
// Tell every open office page about the current state, if it changed.
function push() {
  const s = JSON.stringify(c.state()); if (s === last && ready) return;
  last = s; ready = true; for (const r of clients) r.write(`data: ${s}\n\n`);
}
server.on('error', e => { console.error(e.code === 'EADDRINUSE' ? `Port ${PORT} is in use. The office may already be running: http://localhost:${PORT}` : e); process.exit(1); });
server.listen(PORT, '127.0.0.1', () => console.log(`Agent Office: http://localhost:${PORT}`));

(async function loop() {
  try {
    await c.tick();
    push();
  } catch (e) { console.error(e); }
  setTimeout(loop, 1500);
})();
