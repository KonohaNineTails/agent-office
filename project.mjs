// Reads the branches and skills of a project. Nothing here changes a project.
import { execFile } from 'node:child_process';
import fsp from 'node:fs/promises'; import path from 'node:path'; import os from 'node:os';
import { clean } from './collector.mjs';

const git = (root, ...a) => new Promise(ok => execFile('git', ['-C', root, ...a], { maxBuffer: 16 << 20, timeout: 15e3 }, (e, out) => ok(e ? '' : out)));

// Newest first. `ref` is the full name, so a branch name can never be read as an option.
export async function branches(root) {
  const out = await git(root, 'for-each-ref', '--sort=-committerdate', '--format=%(refname)%09%(committerdate:relative)', 'refs/heads', 'refs/remotes/origin');
  return out.split('\n').filter(Boolean).map(l => { const [ref, when] = l.split('\t'); return { ref, name: ref.replace(/^refs\/(heads|remotes)\//, ''), when }; }).filter(b => b.name !== 'origin/HEAD' && !b.name.startsWith('worktree-office-'));
}

const PATHS = /^\.claude\/(?:skills\/([^/]+)\/SKILL|commands\/(?:.+\/)?([^/]+))\.md$/;
function parse(file, text, from) {
  const name = PATHS.exec(file)?.slice(1).find(Boolean); if (!name || !/^[\w:.-]+$/.test(name)) return null;
  const head = /^---\r?\n([\s\S]*?)\r?\n---/.exec(text)?.[1] ?? ''; if (/^user-invocable:\s*false/m.test(head)) return null;
  const d = /^description:[ \t]*(?:[>|][+-]?[ \t]*\r?\n[ \t]+)?(.+)/m.exec(head)?.[1] ?? '';
  return { name, about: clean(d.replace(/^(["'])(.*)\1$/, '$2'), 160), from };
}
async function inFolder(root, from) {
  const out = [], read = async f => { try { out.push(parse(f, await fsp.readFile(path.join(root, f), 'utf8'), from)); } catch {} };
  const ls = async d => { try { return await fsp.readdir(path.join(root, d)); } catch { return []; } };
  for (const n of await ls('.claude/skills')) await read(`.claude/skills/${n}/SKILL.md`);
  for (const n of await ls('.claude/commands')) if (n.endsWith('.md')) await read(`.claude/commands/${n}`); else for (const m of await ls(`.claude/commands/${n}`)) if (m.endsWith('.md')) await read(`.claude/commands/${n}/${m}`);
  return out.filter(Boolean);
}
const filesOn = async (root, ref) => (await git(root, 'ls-tree', '-r', '--name-only', ref, '--', '.claude/skills', '.claude/commands')).split('\n').filter(f => PATHS.test(f));

// Skills of the checked-out files, or of a branch, plus your own. `elsewhere` names other main branches that have some when this one has none.
export async function skills(root, ref = '', home = os.homedir()) {
  const project = ref ? (await Promise.all((await filesOn(root, ref)).map(async f => parse(f, await git(root, 'show', `${ref}:${f}`), 'project')))).filter(Boolean) : await inFolder(root, 'project');
  const seen = new Set(project.map(s => s.name)), mine = (await inFolder(home, 'you')).filter(s => !seen.has(s.name)); let elsewhere = [];
  if (!project.length) elsewhere = (await Promise.all(['origin/dev', 'origin/main', 'origin/master'].map(async b => (await filesOn(root, 'refs/remotes/' + b)).length ? b : ''))).filter(Boolean);
  return { list: [...project.sort((a, b) => a.name.localeCompare(b.name)), ...mine], elsewhere };
}
