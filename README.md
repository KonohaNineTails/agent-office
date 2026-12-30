# Agent Office

A 3D office you walk around to see what your Claude Code agents are doing and what they have done.

Walk with **WASD**, hold **Shift** to run, and tap **Shift** twice for a smoke-puff dash. It stops at walls and desks.

It runs on your own computer, under your own Claude login, and shows only your own agents.

> **Before you start an agent:** one set to **Can do work** can change files, run commands and use sites you are signed in to in your browser,
> without asking you first. Auto mode checks each step, but it can get things wrong. Begin with **Just talk**, use **Its own copy** for code changes,
> and say clearly what it may change.

## Set up for the first time
You need:
- **A Mac.** Windows and Linux are untested, and starting at login and copying installed packages are Mac only.
- **Node.js 22** or newer (`node -v`).
- **Claude Code**, up to date and signed in: run `claude update`, then `claude` once. The office was built and tested with 2.1.358.
- **A project you have opened with Claude Code.** The project list and the agents come from your Claude Code history, so both start empty without one.

Then:

    git clone https://github.com/KonohaNineTails/agent-office.git
    cd agent-office
    npm install
    npm start        # then open http://localhost:4600

Optional:
- **Pull request status:** install the GitHub CLI and run `gh auth login`.
- **Browser work:** install the Claude in Chrome extension, sign in to it, and keep that browser open.

Or open this folder in Claude Code and say "set up the office for me"; `CLAUDE.md` tells it how.

### If something is wrong
| You see | Try |
|---|---|
| No agents | Choose a longer period at the top. Sessions older than 30 days are not shown |
| "Port 4600 is in use" | The office may already be running: open the address. Or use `PORT=4601 npm start` |
| A blank page, or an error about WebGL | Run `npm install` again, or turn on hardware acceleration in the browser |
| Agents fail to start | Run `claude` in a terminal: it must be signed in. Then `claude update` |
| An agent says it has no browser | Choose **Can do work**, and check that the browser with the extension is open |

## Everyday commands
    npm start               # run it in this terminal
    npm run autostart       # start at login, and restart after a crash (macOS)
    npm run restart         # after changing server files; this stops agents started from the office
    npm run autostart:off   # stop it, and stop starting at login

Log: `~/Library/Logs/agent-office.log`

## How it reads
| In the office | Means |
|---|---|
| At a desk, typing (green ring) | Working right now; the monitor shows its real steps |
| Standing, waving (orange ring) | Needs you: a question, a plan or a permission |
| At a desk, still (blue ring) | Session is open and finished; your turn |
| In the lounge (grey ring) | Session is closed; its last report is still there |
| Smaller person | A helper (subagent) started by another session |

Rooms are guessed from what a session does. Change an agent's room in its panel.

## Talking to an agent
Open an agent, choose **Call to meeting room to talk**, and type. Enter sends, Shift+Enter adds a line.

- **Just talk** (default): it can read files in its folder, but has no tools to run commands, edit files or reach other services.
- **Can do work**: its normal tools, in auto mode, plus your open browser through the Claude in Chrome extension, so it can act on sites you are signed in to. Anything that would stop to ask your permission is refused, because nobody is there to approve it.
- **Session closed:** your messages are added to that session, so you see them if you resume it in a terminal.
- **Session still open in a terminal:** a copy answers, so the open one is undisturbed and does not see the chat. Copies can only talk while it is open.
- Helpers (subagents) cannot be messaged. Talk to the session that started them.

It runs `claude --resume` under your login, so it counts toward your Claude usage; long sessions use more per message.
Chats are kept in `~/.agent-office/chats.json`. Stopping the office stops any reply in progress.

## Group meetings
Call one agent to the meeting room, then use **Add another agent**, or open anyone and choose **Bring into this meeting** (five at most).

- **In turn** (default): each agent hears the ones before it. **All at once** is quicker, but they only hear each other next time.
- **Let them discuss** runs one more round in which they respond to each other.
- Pick a name instead of *Everyone* to ask one agent. The others still hear the answer.
- **Can do work** needs one named agent, so two never change files because of the same message.
- Every agent asked is a separate message for your usage: three agents, three messages.
- The meeting survives a page reload. Ending it saves notes to `~/.agent-office/meetings/`.

## Starting a new agent
Press **N** or **New agent**, pick the kind of work, a project, and type the task. The agent walks in, takes a desk and starts.
When it finishes it waits at its desk ("your turn") until you reply or choose **Mark as done**.

- The project list has every folder you have used with Claude Code, plus git projects in the same parent folders.
  The first time you use a folder Claude Code has not been trusted in, you are asked to confirm.
- Nicknames: put `{"shop-api": "Storefront"}` in `~/.agent-office/names.json` (folder name, then the name to show).
- **Its own copy** makes a git worktree in `<project>/.claude/worktrees/office-…` on its own branch, from your last commit,
  and clones `node_modules`, `.venv` and `venv` into it. The clones share disk space with the originals until something changes,
  and installing a package in a copy does not touch your main folder. Local `.env` files are left out on purpose, and an
  empty `.env` stops tools from finding the one in your main folder, so agents do not get your database logins that way.
  A copy stays until you remove it: `git worktree list`, then `git worktree remove --force <path>`.
- **Start from branch** (with its own copy): any branch on your Mac or on GitHub. `origin/…` branches are fetched first.
- **Skills**: type `/` in a task or chat, or use the list. They come from the branch the agent works on, so another branch may have others.
  Most need "Can do work". In a group meeting, choose one agent first.
- Up to six agents can run from the office at once. Stopping the office stops them; their work so far is kept.

## Where the data comes from
- `~/.claude/projects` (transcripts) and `~/.claude/sessions` (what is open). The office itself only reads them; `claude` adds your chats.
- Pull request state comes from your `gh` login. `OFFICE_NO_GH=1 npm start` turns that off.
- The server listens on 127.0.0.1 only. Common secret formats are hidden in text, but **screenshots are shown as they are**,
  and no filter catches everything, so be careful when streaming or sharing your screen.
- Only this computer's sessions appear, not cloud sessions.

## Adding other agents (Codex, cron bots, scripts)
Write a JSON file to `~/.agent-office/agents/<name>.json` and update it as the agent works:

    {"title":"Nightly research","type":"Codex","dept":"research","status":"working","action":"Reading papers","project":"foo","report":"..."}

`dept`: coding, review, research, ops. `status`: working, needs, idle, done. Delete the file to remove the agent.

## Sound

Music, footsteps, the dash and the alerts are all made in the browser (`public/sound.js`): no recordings, and the music is composed as it plays.
**Sound** has a volume for music and one for effects; **K** turns everything off or on. Browsers allow sound only after your first click or key press.

## Accounts and limits

**Account** (or `/login` in any chat) shows who is signed in and opens Claude's own sign-in page in your browser. The office never sees a password.
Your terminal uses the same login, so it changes there too. Switching has to wait until no office agent is working.

When an agent hits a usage limit, its chat offers **Switch account** and **Continue**. A session that began on another account goes on only after you
confirm it, by name, because the whole conversation then goes through that account.

## Licence

MIT, see `LICENSE`.
