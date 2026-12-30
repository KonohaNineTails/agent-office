# CLAUDE.md

Guidance for coding agents working in this repository. `README.md` is the guide for people; read it for what each feature does.

## What this is
Agent Office: a 3D office in the browser that shows the Claude Code agents on this computer, and can message, start and stop them.
A small Node server reads Claude Code's local files and runs the `claude` CLI. The page is plain JavaScript with three.js.
There is no build step, no framework and no database. `three` is the only dependency.

## Setting it up for someone
1. Check `node -v` (22 or newer), `claude --version`, and that `claude` is signed in. Signing in is for the person to do.
2. `npm install`, then `npm test`. All tests should pass. They use a pretend `claude`, so they cost nothing and touch no real sessions.
3. `npm start` in the background, then check that http://localhost:4600 answers. If the port is taken, see whether the office is already running before choosing `PORT=4601`.
4. Tell them about the warning at the top of the README: **Can do work** agents act without asking.
5. Ask before running `npm run autostart`. It adds a login item to their Mac.

## Commands
    npm start                             # http://localhost:4600, PORT=... to change it
    npm test                              # all tests
    node --test --test-name-pattern=copy  # some of them
    node --check public/office.js         # the page has no tests, so at least check that it parses
    npm run restart                       # only if autostart is on

- Changes in `public/` need a page refresh. Changes in `*.mjs` need a server restart.
- **A restart stops every agent the office started.** If you were started from the office, that includes you: finish and report, and let the person restart it.

## Files
| File | Does |
|---|---|
| `server.mjs` | HTTP routes, live updates (`/api/events`), request checks |
| `collector.mjs` | Reads transcripts and open sessions, works out each agent's status and room, hides common secrets. Read-only |
| `chat.mjs` | Runs `claude -p` to message or start agents; `MODES` says what each mode may do; limits and account checks |
| `meeting.mjs` | Group meetings: who speaks next, and what each agent has not heard yet |
| `copy.mjs` | An agent's own git worktree, with cloned dependencies |
| `project.mjs` | Branches and skills of a project |
| `account.mjs` | Shows and switches the signed-in Claude account |
| `autostart.mjs` | Start at login (macOS launchd, label `local.agent-office`) |
| `public/office.js` | The whole page: room, characters, walking, panels, chat |
| `public/sound.js` | Effects and music, made with WebAudio |

## How it works
- **Reading:** transcripts in `~/.claude/projects/**/*.jsonl`, open sessions in `~/.claude/sessions` (`CLAUDE_CONFIG_DIR` is respected). These formats are Claude Code's own and undocumented, so expect missing or new fields and never crash on one.
- **Messaging:** each message starts a new `claude -p --resume <id>`, with the text sent through stdin. A session still open in a terminal is answered by a hidden copy (`--fork-session`), which can only talk.
- **The office's own data** is in `~/.agent-office`: `chats.json`, `meetings/`, `names.json`, `agents/`.
- **New files for the page** must be added to `STATIC` in `server.mjs`, or they return 404.
- `CLAUDE_BIN` chooses another `claude`, `OFFICE_NO_GH=1` turns off pull request checks.

## Rules that keep it safe
Do not weaken these. If a change seems to need it, ask the person first.
- The server listens on `127.0.0.1` only, checks the `Host` header, and accepts POST only from its own page. Transcripts are private, and a message can make an agent act.
- Messages go to `claude` through stdin, and nothing goes through a shell. The one exception is a new agent's short title, passed as a single `--name=...` argument so it cannot be read as an option.
- `talk` and `research` have no shell, no editing, no MCP servers and no browser. Only `work` gets `--chrome`. `chat.test.mjs` checks this.
- `work` keeps `--permission-prompts none`: what would need the person's permission is refused.
- `--allow-account-switch` is passed only after the person confirms the account by name.
- An agent's own copy never gets the real `.env`; an empty one stands in.
- Text from transcripts and agents is untrusted: put it on the page as text, not HTML.
- The office never sees passwords. Signing in happens on Claude's page.

## Working here
- Never test on the person's real sessions. Use the pretend `claude` in `chat.test.mjs`, or start your own agent in a scratch folder and remove only that one. Real agents use their Claude allowance.
- Add or extend a test for every server change. For a page change, open the office and look at it.
- Keep it free of new dependencies and build steps. Match the compact style of the file you are in.
- Original art and sound only: no copyrighted characters, music or recordings.
- Never commit transcripts, chats, screenshots of real work, or names of real clients and projects. Use made-up names in tests and docs.
- Words on screen are plain and short. Update `README.md` when a feature changes, and this file when the structure does.
- Commit subjects look like `feat: ...`, `fix: ...` or `docs: ...`. Commit or push only when asked.
