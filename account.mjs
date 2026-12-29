// Which Claude account is signed in, and switching it. Signing in happens on Claude's own page in the browser;
// the office only starts `claude auth login` and never sees a password or code.
import { execFile, spawn } from 'node:child_process';
import { ChatError, childEnv } from './chat.mjs';
import { clean } from './collector.mjs';

export class Account {
  constructor(onChange = () => {}, { bin = process.env.CLAUDE_BIN || 'claude', wait = 5 * 60e3 } = {}) { Object.assign(this, { onChange, bin, wait, now: null, child: null, error: '' }); }
  view() { return { version: this.version ?? '', ...(this.now ?? { loggedIn: false, email: '', org: '', plan: '' }), known: !!this.now, signing: !!this.child, error: this.error }; }
  // Asks Claude itself every time, because you can also switch in a terminal.
  refresh() {
    execFile(this.bin, ['--version'], { env: childEnv(), timeout: 15e3 }, (e, out) => { const v = /^[\d.]+/.exec(out ?? '')?.[0] ?? ''; if (v && v !== this.version) { this.version = v; this.onChange(this.view()); } });
    return this.asking ??= new Promise(done => execFile(this.bin, ['auth', 'status'], { env: childEnv(), timeout: 15e3 }, (e, out) => {
      this.asking = null; const was = JSON.stringify(this.now);
      try { const s = JSON.parse(out); this.now = { loggedIn: !!s.loggedIn, email: clean(s.email ?? '', 120), org: clean(s.orgName ?? '', 80), plan: clean(s.subscriptionType ?? '', 20) }; } catch { this.now = null; }
      if (JSON.stringify(this.now) !== was) this.onChange(this.view()); done(this.view());
    }));
  }
  // One text per account and organisation: the same e-mail can have a personal and a Team plan.
  async key() { const v = await this.refresh(); return v.loggedIn && v.email ? `${v.email} / ${v.org}` : ''; }
  login(busy) {
    if (this.child) throw new ChatError('Sign-in is already open in your browser.');
    if (busy) throw new ChatError('Agents are still working. Wait for them or stop them, then switch.');
    this.error = ''; const child = this.child = spawn(this.bin, ['auth', 'login', '--claudeai'], { env: childEnv(), stdio: ['pipe', 'ignore', 'ignore'] }); let late = false;
    child.stdin.on('error', () => {}); // left open: Claude waits there for a code, but the browser normally answers by itself
    const t = setTimeout(() => { late = true; child.kill(); }, this.wait);
    const end = async code => {
      if (this.child !== child) return; clearTimeout(t); this.child = null;
      this.error = code === 0 || child.cancelled ? '' : late ? 'Sign-in took too long. Your account has not changed.' : 'Sign-in did not finish. You can try again, or run claude and then /login in a terminal.';
      await this.refresh(); this.onChange(this.view());
    };
    child.on('error', () => end(1)); child.on('close', end); this.onChange(this.view());
  }
  cancel() { if (this.child) { this.child.cancelled = true; this.child.kill(); } }
}
