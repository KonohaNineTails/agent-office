// Starts the office when you log in (macOS launchd).  npm run autostart  |  npm run autostart:off
import fs from 'node:fs'; import os from 'node:os'; import path from 'node:path'; import { execFileSync } from 'node:child_process'; import { fileURLToPath } from 'node:url';
const LABEL = 'local.agent-office', home = os.homedir(), root = path.dirname(fileURLToPath(import.meta.url));
const plist = path.join(home, 'Library/LaunchAgents', LABEL + '.plist'), log = path.join(home, 'Library/Logs/agent-office.log'), domain = `gui/${process.getuid()}`;
const ctl = (...a) => { try { execFileSync('launchctl', a, { stdio: 'pipe' }); return ''; } catch (e) { return String(e.stderr || e.message).trim(); } };
if (process.platform !== 'darwin') { console.error('This only works on macOS.'); process.exit(1); }
ctl('bootout', `${domain}/${LABEL}`);
if (process.argv[2] === 'off') { fs.rmSync(plist, { force: true }); console.log('The office is stopped and will no longer start at login.'); process.exit(0); }
const x = s => s.replace(/[<>&]/g, c => ({ '<': '&lt;', '>': '&gt;', '&': '&amp;' }[c]));
// launchd gives programs a bare PATH, so spell out where node, claude and gh live.
// ~/.local/bin comes first: that claude updates itself, while an npm copy next to node may be old.
const PATH = [...new Set([path.join(home, '.local/bin'), path.dirname(process.execPath), '/opt/homebrew/bin', '/usr/local/bin', '/usr/bin', '/bin', '/usr/sbin', '/sbin'])].join(':');
fs.mkdirSync(path.dirname(plist), { recursive: true });
fs.writeFileSync(plist, `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0"><dict>
  <key>Label</key><string>${LABEL}</string>
  <key>ProgramArguments</key><array><string>${x(process.execPath)}</string><string>${x(path.join(root, 'server.mjs'))}</string></array>
  <key>WorkingDirectory</key><string>${x(root)}</string>
  <key>EnvironmentVariables</key><dict><key>PATH</key><string>${x(PATH)}</string><key>LANG</key><string>en_US.UTF-8</string></dict>
  <key>RunAtLoad</key><true/>
  <key>KeepAlive</key><dict><key>SuccessfulExit</key><false/></dict>
  <key>ProcessType</key><string>Interactive</string>
  <key>StandardOutPath</key><string>${x(log)}</string><key>StandardErrorPath</key><string>${x(log)}</string>
</dict></plist>
`);
let err; for (let i = 0; i < 5; i++) { err = ctl('bootstrap', domain, plist); if (!err) break; execFileSync('sleep', ['1']); }
if (err) { console.error('Could not set it up:', err); process.exit(1); }
console.log(`The office is running and will start at login: http://localhost:4600\nLog: ${log}`);
