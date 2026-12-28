// Gives an agent its own working copy: a git worktree plus clones of the installed dependencies.
import { execFile } from 'node:child_process';
import fs from 'node:fs'; import fsp from 'node:fs/promises'; import path from 'node:path';

const DEPS = new Set(['node_modules', '.venv', 'venv']);
// Resolves with stdout. `job.child` is the running command, so a Stop can end it.
const sh = (job, cmd, ...args) => new Promise((ok, no) => {
  if (job.stopped) return no(new Error('Stopped'));
  job.child = execFile(cmd, args, { maxBuffer: 16 << 20, env: { ...process.env, GIT_TERMINAL_PROMPT: '0' } }, (e, out, err) => { job.child = null; e ? no(new Error(job.stopped ? 'Stopped' : (err || e.message).trim().slice(-500))) : ok(out); });
});

export async function findDeps(root, depth = 3, rel = '') {
  const out = []; let es = []; try { es = await fsp.readdir(path.join(root, rel), { withFileTypes: true }); } catch {}
  for (const e of es) {
    if (!e.isDirectory()) continue; const r = path.join(rel, e.name);
    if (DEPS.has(e.name)) out.push(r); else if (depth && !e.name.startsWith('.')) out.push(...await findDeps(root, depth - 1, r));
  }
  return out;
}

// Scripts in a virtual environment name its folder on their first line. Point them at the clone, or pip would install into the original.
async function retargetVenv(from, to) {
  const bin = path.join(to, 'bin'); let es = []; try { es = await fsp.readdir(bin, { withFileTypes: true }); } catch { return; }
  for (const e of es) {
    const f = path.join(bin, e.name); if (!e.isFile() || (await fsp.stat(f)).size > 256e3) continue;
    const s = await fsp.readFile(f, 'latin1'); if (!s.includes('\0') && s.includes(from)) await fsp.writeFile(f, s.replaceAll(from, to), 'latin1');
  }
}

// Some tools (python-dotenv) look for .env in parent folders too, and the copy sits inside the original.
// An empty one here ends that search, so the copy never picks up the real settings.
export async function blockEnv(root, dir, job = {}) {
  const f = path.join(dir, '.env'); if (!fs.existsSync(path.join(root, '.env')) || fs.existsSync(f)) return;
  if (!(await sh(job, 'git', '-C', dir, 'check-ignore', '.env').catch(() => '')).trim()) return;
  await fsp.writeFile(f, '');
}

export async function makeCopy(root, name, job = {}, step = () => {}, ref = 'HEAD') {
  const dir = path.join(root, '.claude', 'worktrees', name), branch = 'worktree-' + name; let made = false;
  try {
    step('Making its own copy of the project');
    await sh(job, 'git', '-C', root, 'check-ignore', '-q', '.claude/worktrees/x').catch(async e => {
      if (job.stopped) throw e; // keep copies out of `git status` in the main folder
      const ex = (await sh(job, 'git', '-C', root, 'rev-parse', '--path-format=absolute', '--git-path', 'info/exclude')).trim();
      await fsp.mkdir(path.dirname(ex), { recursive: true }); await fsp.appendFile(ex, '\n.claude/worktrees/\n');
    });
    const remote = /^refs\/remotes\/origin\/(.+)$/.exec(ref)?.[1]; let stale = false;
    if (remote) { step(`Getting the latest ${remote}`); await sh(job, 'git', '-c', 'core.sshCommand=ssh -o BatchMode=yes -o ConnectTimeout=15', '-C', root, 'fetch', '-q', 'origin', `+refs/heads/${remote}:${ref}`).catch(e => { if (job.stopped) throw e; stale = true; }); step('Making its own copy of the project'); }
    // --no-track: otherwise a later push from the copy could aim at the branch it started from
    made = true; await sh(job, 'git', '-C', root, 'worktree', 'add', '-q', '--no-track', '-b', branch, dir, ref);
    await blockEnv(root, dir, job);
    const cloned = [], skipped = [];
    for (const d of await findDeps(root)) {
      const from = path.join(root, d), to = path.join(dir, d);
      if (fs.existsSync(to) || !fs.existsSync(path.dirname(to)) || (await sh(job, 'git', '-C', root, 'ls-files', '--', d)).trim()) continue;
      step(`Cloning ${d}`);
      // -c makes an instant copy-on-write clone (APFS). Clones, not links: linked workspaces would load code from the main folder.
      try { await sh(job, '/bin/cp', '-cRp', from, to); if (!d.endsWith('node_modules')) await retargetVenv(from, to); cloned.push(d); }
      catch (e) { if (job.stopped) throw e; skipped.push(d); await fsp.rm(to, { recursive: true, force: true }); }
    }
    return { dir, branch, cloned, skipped, stale };
  } catch (e) {
    // Nothing has worked in the copy yet, so it is safe to take away again.
    if (made) { const q = {}; await sh(q, 'git', '-C', root, 'worktree', 'remove', '--force', dir).catch(() => {}); await sh(q, 'git', '-C', root, 'branch', '-D', branch).catch(() => {}); }
    throw e;
  }
}
