# Use Blackhole Design from Claude Code and Codex: build plan

Status: BD-11 to BD-14 are built and approved by Codex GPT-6.3-Astra at high effort. Each is a local branch, and nothing is merged or pushed. A ticked box is built or checked on an Intel Mac. An open box says what is missing. BD-12 and BD-14 wait for your review of the interface.

After this work, people can use Blackhole Design in two ways:

1. **Inside the app.** The chat in the app runs their own Claude Code or Codex CLI. This works today and does not change.
2. **From another chat app.** They write in the Claude desktop app (Code tab) or in the Codex desktop app. That agent controls Blackhole Design through an MCP server. MCP is the standard way for a chat app to use tools from another program.

The work is four pull requests, in this order: BD-11, BD-12, BD-13, BD-14. Each one needs the one before it. **BD-12 and BD-14 wait for your review of the interface before they merge.**

## Decisions

You said go, and then: no Allow buttons, full permission. Number 2 changed because of that. For the others the recommended answers apply.

1. **What "entirely controlled" means.** I read it as both of these: the agent can reach every feature of the app, and you control what the agent may do. Tell me if you meant only one.
2. **How often the app asks.** Never, unless you switch on **Ask me first** for a chat app in Settings. Then it asks once for each project folder, and again before an agent uses another open design, replaces a file it did not make, or discards unsaved work. The plugin also approves its own tools in Claude Code and Codex, so these do not ask either. It approves nothing else there. Stop always works. Undo takes back design changes, but not a replaced file or discarded work.
3. **What stays closed.** Recommended: live collaboration and publishing to servers, because BD-1 removed them from the app. Third-party FigCraft plugins and widgets, because they run other people's code. The settings that decide what agents may do.
4. **The normal Chat tab of the Claude desktop app.** Recommended: not in this version. It uses another package type (`.mcpb`). You asked for Claude Code and Codex.

## What I tried

I made a throwaway copy of the app, a small helper and a trial plugin, and ran the installed Claude Code 2.1.329 and Codex 0.172.0 against them. Each time comes from one run, so treat it as a rough guide.

| Question | Result |
|---|---|
| Can Claude Code design in the app from its own chat? | Yes. It loaded the plugin from a ZIP, drew a phone screen, exported a PNG and saved the file in 30 s. |
| Can Codex do the same? | Yes, in 88 s. |
| Can Codex install the plugin from a folder? | Yes, with `codex plugin marketplace add` and `codex plugin add`. I used a separate Codex home, so your setup did not change. |
| Does it work when the app is closed? | Yes. The first tool call started the app and got its answer in 2.4 to 2.9 s. |
| Can an agent open, save, export, undo and change tabs? | Yes. Each call took 163 ms or less. |
| Can an agent lose unsaved work by closing a design? | Not by accident. The editor refuses unless the call says `force`. |
| Do the two ways disturb each other? | Not in the setup. Codex in the app already runs with plugins off, and the new server then disappears from its list. |

The trial also changed the design:

- **The app must not open with every chat.** Claude Code starts its servers in every session and first sends a message that is not a tool call. My first helper passed it on, and the app opened. The helper must answer everything except a tool call by itself.
- **The tool list must be fixed.** Codex 0.172 has its support for changing tool lists turned off.
- **File steps and design steps must share one state.** After the agent made a new design, the app thought that you had made it, and refused the next step. This happened with both agents.
- **Tools must say honestly what they do.** Codex wanted an approval for a call to a tool without labels. With labels, it ran the same call without asking. A tool that can replace or discard something must carry the label that makes the chat app ask.
- **Today's list is too short for "every feature".** The editor has 812 commands, and agents may use 368. Files, versions, tabs, undo and libraries are not among them.

## How it works

```
Claude desktop app (Code tab)          Codex desktop app
        │ starts                              │ starts
        └──────────► helper program ◄─────────┘
                     answers the tool list by itself
                     opens the app at the first tool call
                            │ 127.0.0.1, token from a private file
                            ▼
Blackhole Design ── tool server ── permission ── one agent at a time ── editor
                        ▲
                        └── chat inside the app (as today)
```

**The helper.** It is a small Rust program, `blackhole-design-mcp`. It passes messages between the chat app and the running app. A trial version was 347 KB, answered in about 15 ms and used 1 MB of memory. People need no Node or Python. FigCraft's own MCP server uses the same idea.

I decided against two simpler ways:

- **A fixed web address on this computer.** The tools would be missing when the app is closed at the start of a chat. The token would also be stored in the chat app's settings.
- **The app itself as the helper.** Each chat would start a second Electron. In my trial it gave no answer before I stopped it.

**The connection.** Outside agents get their own entry, apart from the one that the chat in the app uses. While at least one chat app is added, the app writes the address and one token for each chat app to `outside/connection.json` in its data folder. The tokens are new at each start. Only your user account can read this file. The helper reads it before each call, so the app can restart during a chat. When you remove a chat app, its token stops working. When none is left, the entry closes. The chat in the app keeps running.

**Who is calling.** The token says which chat app calls. The app makes it when you add the chat app, and cancels it when you remove the chat app. **Connect** and **ZIP for …** both use this one step. Each running helper is one session. The app stores a permission for the chat app and the project folder. It ignores the name that the chat app gives itself. Two Codex chats are two sessions, so the "busy" rule works between them too.

**What a permission covers.** This is the way with **Ask me first**. Without it, the agent reaches every open design. In both ways it reads and writes files only in its project folder, never hidden files, and never through a link that leads out. The first question names the chat app, its project folder and the design in front. The agent then reaches that design, the designs it makes, and the design files in the folder. For any other open design it learns only that there is one, and using it asks again. This also holds for untitled and recovered designs, but not for a blank one. Some steps touch more than one design: saving a branch also saves its main design, and closing a main design closes its branches. Such a step needs your permission for every design that it touches.

**The job.** Today's `EditTurn` belongs to one reply in the app's chat. An outside agent has no replies that the app can see. Its changes form a *job*, which ends after 60 s without a call. A job keeps the rules that protect your work, such as the check for changes that you made. It has no limit of 15 calls. It ends in the same result card, with before and after pictures and one Undo.

**What Undo covers.** Undo takes back design changes, while the design is open and nobody has changed it since. That is the rule of today's card. It cannot take back a saved or exported file or a closed design. Those steps have their own questions, and the card lists them. A job ends before a design closes, before an agent uses undo, redo or a saved version, and before the editor's limit of 1,000 undo steps. The next change starts a new job.

**One agent at a time.** While one agent works, a call from another one gets a clear "busy" answer. Reading stays possible. The chat in the app says who is working and offers Stop. An agent that made no call for 10 s gives way to the next one.

**Stop.** Stop cancels waiting calls and open questions, and refuses further calls from that session until you allow it again. A command that is already running in the editor cannot be interrupted. It finishes, and its change is on the card.

## The tools

Twelve tools, the same for both chat apps. Five exist already.

| Tool | What it does | Label |
|---|---|---|
| `app_status` | The designs that the agent may use, unsaved work, your selection, your marked area, allowed folders | reads |
| `editor_context`, `editor_look`, `editor_find_commands` | As today | reads |
| `editor_run` | As today, with more commands | changes |
| `editor_place_image` | As today, and also takes a file path. A picture that Codex created in its own chat goes in this way. | changes |
| `app_show` | Go to a page or layer, zoom, open or close panels | changes |
| `design_open` | New design, open a file, change tabs | changes |
| `design_history` | Undo, redo, list, save and restore versions | changes |
| `design_save` | Save, Save as | can replace |
| `design_export` | PNG, JPEG, SVG, PDF and the other export types | can replace |
| `design_close` | Close a design. Unsaved work needs `discard: true` and your yes in the app. | can discard |

Project files need no tool here. Claude Code and Codex already read the project themselves.

## The skill set and the ZIP

The app writes one folder that both chat apps can install:

```
blackhole-design/
├── .claude-plugin/plugin.json
├── .codex-plugin/plugin.json
├── .mcp.json, codex.mcp.json     where the helper is
├── README.md, LICENSE
└── skills/
    ├── blackhole-design/         start here: check, read, change, look, save
    │   └── references/commands.md    written from the editor's own command list
    ├── design-from-project/      a screen from the code in this folder: its colours, fonts, texts, logo
    ├── edit-selection/           "make this red": your selected layer or marked area, repaint with Codex
    └── export-design/            files for developers: sizes, formats, names
```

There are three ways to install it:

1. **Connect** in the app's settings. The app runs the official commands of the chat app, such as `claude plugin install`. This is the main way.
2. **ZIP for Claude Code** and **ZIP for Codex** in the app's settings. Each lets only that chat app in. The ZIP names the helper's place on this computer, so it works only here. Claude Code loads it with `--plugin-dir`. Neither documentation describes a ZIP upload for plugins in the desktop apps.
3. **Skills only**, one ZIP for each skill, for people who set up the server by hand. The ZIP buttons write these too, with a page that has the commands. Without the plugin, the chat app asks before it uses the tools.

The skills are part of each app version, so they always match its tools. **Connect** and the ZIP buttons copy them and fill in where the helper is. Connect also writes the small catalog file (`marketplace.json`) that each chat app needs to install from a folder.

## Pull requests

Your rules exclude test files. Each pull request is checked with the type check, lint, direct commands, and a Playwright run on the real app. Codex GPT-6.3-Astra reviews each one at high effort, as before. Measure the starting value first, then the change.

### BD-11. Connect and read

- [x] Depends on: `main`
- [x] Files: `helper/` (Rust), `src/main/tools/server.ts`, `src/main/tools/outside/`, `src/main/editor/bridge.ts`, `src/main/index.ts`, `src/main/settings.ts`, `engine/overlay/`, `scripts/`, `electron-builder.yml`, `release.yml`
- [x] Build: the helper, the separate entry with its own token, and sessions. Off by default. It turns on when a chat app is added.
- [x] Build: adding and removing a chat app, without a button until BD-14
- [x] Build: a list of the open designs with fixed keys from the editor's bridge, in `engine/overlay/`. It also works while Home is in front.
- [x] Build: the four tools that only read, which are `app_status`, `editor_context`, `editor_look` and `editor_find_commands`. They get a session of their own, because today they work only during a reply in the app.
- [x] Build: the permission question, as a plain system window for now. Nothing is readable before you allow it, not even the names of open designs.
- [x] Build: a start in the background. The window does not take the focus. A call waits until the editor is ready and any question about recovered work is answered.
- [x] Build: the app copies the helper to its data folder at each start and writes down where the app is, so an update does not break the connection. If you move the app while it is closed, the helper asks you to open it once. On Windows, a running helper is renamed first, because it cannot be replaced.
- [x] Rule: only a tool call may open the app
- [x] Rule: a request without the right token, or from a web page, is refused
- [x] Rule: the helper and the app compare their tool lists. After an update, an old helper says that the chat needs a restart.
- [x] Result: Claude Code and Codex can see the open design from their own chat
- [x] Live: start a chat with the app closed and confirm that it stays closed. Make two first calls at the same moment and confirm that one app opens. Restart the app during a chat. End the app during a call.
- [x] Live: remove the chat app while a helper runs with the old token. Its calls are refused, and a reply in the app's chat still finishes.
- [x] Live: with two designs open, confirm that the second one's name, content and picture stay hidden. Repeat it with Home in front.
- [x] Live: remove one chat app, and confirm that its helper is refused while the other chat app still works
- [ ] Live, with you: one reading call from the real Claude desktop app and one from the real Codex desktop app. This changes your setup, so I ask first and remove it afterwards. Open: the engines that both desktop apps ship passed, but their windows were not used. Press **Connect** and start a new chat there.
- [ ] Live: the packaged helper answers on each system that we build for. An Intel Mac is here. Apple silicon and Windows wait for BD-9. Open: only the Intel Mac is checked.
- [x] Performance: first call with the app closed, without the question. Fail line: 6 s. Trial value: 2.4 to 2.9 s. Time that the helper adds to a call. Fail line: 20 ms.

### BD-12. Change, watch, stop and undo

- [x] Depends on: BD-11
- [x] Files: `src/main/tools/outside/`, `src/main/tools/edit-turn.ts`, `src/main/chat/index.ts`, `src/renderer/chat/`
- [x] Build: `editor_run` with today's commands, except those that look at files on their own, such as `variable.suggest`. Those come in BD-13, together with the file rules.
- [x] Build: `editor_place_image` with pictures from the project folder, and jobs
- [x] Build: the permission question in the app's own design, and a strip at the top of the chat that shows who is working and has **Stop**
- [x] Build: a result card for each job, with before and after pictures, **Show** and **Undo**
- [x] Rule: a question that you have not answered after 45 s returns "waiting for the person" to the agent, because Codex gives up on a call after 60 s. The question stays open in the app. A late yes counts for the next call and never runs the old one.
- [x] Rule: no tool can change permissions
- [x] Result: an outside agent changes only what you allowed, and you can stop it and undo its design changes
- [x] Live: allow, refuse, and leave the question open. Stop during a job, and confirm that a retry is refused. Change the design yourself during a job. Send in the app's chat during a job, and the other way round. Undo a job across two pages.
- [x] Live: every BD-4, BD-5, BD-6 and BD-7 check still passes for the chat in the app
- [x] Performance: from Stop until no waiting call can change the design. Fail line: 500 ms. A small command from outside. Fail line: 70 ms median. The present value inside the app is 21 ms.

### BD-13. Every feature

- [x] Depends on: BD-12
- [x] Files: `src/main/tools/outside/`, `src/main/files/`, `src/main/editor/bridge.ts`, `src/preload/editor.ts`, `engine/overlay/`, `engine/patches/`
- [x] Build: `app_show`, `design_open`, `design_history`, `design_save`, `design_export` and `design_close`
- [x] Build: steps between designs in the bridge. They name a design by its fixed key and not by its tab position, and they work when no design is open. The agent's own steps then never count as yours.
- [x] Build: libraries from local files, in `engine/patches/`. The web build of the editor refuses to read them today. The app's own Libraries menu gains this too.
- [x] Build: a command list for outside agents, apart from the list of the chat in the app. Each of the 819 commands is in one group: used by a tool, allowed in `editor_run`, or closed with a reason. The build stops when an editor update brings a command that is in no group.
- [x] Rule: commands that go around a question are closed in `editor_run`. Examples are `file.markSaved`, `file.revert` and a batch inside a batch.
- [x] Rule: the editor sends the job with every file request. The app then checks each real read, write and file lookup against the job's own folders, also for linked libraries. Files that you opened yourself give an agent no access.
- [x] Rule: links that lead out, hidden files and Windows network paths are refused. Only design, picture and font files can be read. An export must have the ending of its format, and a design is saved only as `.figcraft`.
- [x] Rule: an agent replaces a file without a question only if it made that file and nobody changed it since. The app checks this again just before it writes.
- [x] Rule: your yes to discard or replace counts only for the state that you saw. If the design, its saved versions or the file changed since, the app asks again.
- [x] Result: everything in the app's menus works from a chat, except the closed groups in decision 3 and the lists below
- [x] Not open to chats, each with its reason in `commands.json`: Home's lists of recent files and projects, because they name files that the chat may not know. Commands that open a window and wait for you. Commands that go to another open design, that replace a missing font (this changes other open designs too), or that move tabs. Full screen and the keys for the app's own window. Penpot export, because the web build of the editor cannot write it.
- [x] Live: a script calls each tool and each of its actions once on the real app, including every export format. All must work. It also calls each closed command, and all must be refused.
- [x] Live: close with unsaved work, replace your file, replace a file that changed meanwhile, open a file outside the folders, follow a link out, save a branch without permission for its main design, and change the design while the discard question is open. Each one asks or is refused.
- [x] Live: load a linked library inside the allowed folder first, and confirm that it works. Then try the same library outside the folder, and confirm that it is refused. Today the editor cannot read local libraries at all, so the second check alone would prove nothing.
- [x] Live, for each agent: ten fixed requests that cover the whole path from new to export. Pass when at least nine are correct. This measures the agent's quality. The two checks above measure the app.
- [x] Performance: opening, saving and exporting from outside compared with the same step in the app. Fail line: 100 ms more.

### BD-14. Skill set and Connect

- [x] Depends on: BD-13
- [x] Files: `skills/`, `src/main/connect/`, `helper/`, `src/renderer/settings/`, `src/renderer/setup/`
- [x] Build: the four skills, both plugin files, and the code that writes the folder and the ZIPs
- [x] Build: a **Chat apps** part in Settings. It has a row for Claude Code and one for Codex, with the state, **Connect**, **Disconnect** and **Ask me first**. **ZIP for Claude Code** and **ZIP for Codex** are below them.
- [x] Rule: the app changes a chat app's setup only when you press Connect or Disconnect. Disconnect removes everything that Connect added, and its token stops working. If the chat app keeps something, the row says so and offers **Remove**.
- [x] Rule: when the app is newer than the installed skills, the row says so and offers **Update**. A failed update leaves the permission as it was.
- [x] Rule: the plugin approves only its own tools in the chat apps
- [x] Rule: a chat app saves a design only into its project folder, also when the design came from another place
- [x] Result: one click, then a new chat, and the agent can design
- [ ] Live: connect, use, update and disconnect in the real Claude desktop app and in the real Codex desktop app. Compare the settings files before Connect and after Disconnect. You do the sign-in if one is needed. Open: this passed with both command line versions in separate setups. Press **Connect** yourself, because it changes your own Claude Code and Codex.
- [x] Live: three requests for each skill, and three unrelated requests that must not open the app
- [x] Live: `claude plugin validate --strict` passes
- [x] Performance: Connect to a ready row. Fail line: 10 s.

## Not proven yet

- **The real desktop apps.** The Claude Code and Codex programs inside both apps ran the tools without an approval. Nobody has used the app windows yet.
- **Windows.** The helper and the rename step are not tried there.
- **People who have only a desktop app and no command line version.** Connect needs the official commands. If they are missing, the app shows the steps by hand.
- **A signed helper.** macOS needs it signed together with the app. This waits for the certificates of BD-9.

## Limits to accept

- Any program that runs under your user account can read the connection file, as it can read your other files. Such a program could pose as a chat app that you allowed. Without **Ask me first** nothing stops it. The row in Settings says what a chat app may do.
- What the agent sees goes to Anthropic or OpenAI, the same as in their own apps.
- Claude cannot create pictures. In the app you can hand such a request to Codex. In another chat app you use Codex for it.
- Work from another chat app counts toward your usage there.

## Not in this version

- The normal Chat tab of the Claude desktop app
- Control from another computer
- Two agents that work on one design at the same time
- Agents other than Claude Code and Codex. The server follows the standard, so others may work, but nobody checks them.

## Sources

- [Claude Code: MCP](https://code.claude.com/docs/en/mcp), [plugins](https://code.claude.com/docs/en/plugins-reference), [desktop app](https://code.claude.com/docs/en/desktop)
- [Codex: MCP](https://learn.chatgpt.com/docs/extend/mcp?surface=cli), [build plugins](https://developers.openai.com/codex/plugins/build), [skills](https://learn.chatgpt.com/docs/build-skills)
- FigCraft 0.21.0, `docs/mcp.md`
