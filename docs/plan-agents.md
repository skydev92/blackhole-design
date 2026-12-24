# Add Cursor, OpenCode and Antigravity: build plan

Status on 24 December 2026: BD-15 to BD-18 and BD-20 are built and on `main`. Antigravity, which is BD-19 and BD-21, is postponed by your decision. Nothing of it is built.

Four agents can design in Blackhole Design: Codex, Claude Code, Cursor and OpenCode. Antigravity can follow as the fifth. Each one works in both places that exist today:

1. **Inside the app.** The chat runs the person's own command line agent with their own plan.
2. **From its own chat.** The person connects the agent in Settings, and it designs through the Blackhole Design plugin or MCP server.

![The new screens](images/more-agents.png)

The drawings are in `design/Blackhole Design - More agents.figcraft`, next to this repository. The file has thirteen screens in dark and light and the changed components. The page **Alternatives** keeps the versions you chose from. The drawings still show tiles with letters. The app and the picture above use the official icons, as you decided later that day.

## Decisions for you

1. **Antigravity is postponed. To resume it, it needs you once.** This Mac has the Antigravity app but not its command, `agy`. Installing it is a download, and it needs your Google sign-in. Everything about Antigravity below comes from Google's documents. BD-19 and BD-21 cannot start before that. The other five pull requests can.
2. **Cursor is becoming Grok Build.** The Cursor website says so, and its documents now point to Grok Build. The installed `cursor-agent` still works, and Cursor's installer still delivered a build from 23 December. Recommended: show the name **Cursor**, support `cursor-agent` now, and add Grok Build later as its own small step. It has the same kind of connection, but other options and settings files.
3. **Some agents learn from chats.** Google may use Antigravity chats to improve its products unless the person turns that off. Google's terms also say that models from other companies, such as Anthropic, work only with that data sharing on. Several free OpenCode models do the same, and two of them say not to send confidential data. OpenCode starts with one of these, Big Pickle. Recommended: say so in both rows, in Welcome and in Settings, as drawn, and start with a free model that does not learn from chats.
4. **The interface.** You chose the versions on 24 December 2026: the menu with two columns, Welcome with the agents of this computer first, one list in Settings, and the official icon of each agent. The screens of BD-17 and BD-20 are on `main`, because you asked to merge the plan. Your review of them is still open. See "The screens" below.

## What I tried

I ran the installed Cursor 2026.11.22 and OpenCode 2.4.1 with small scripts and a stand-in for the editor tools. Each time comes from one or a few runs, so treat it as a rough guide. The scripts and their outputs are in `~/cursor-summary/2026-12-24/blackhole-design/plan-more-agents-evidence/`.

| Question | Cursor | OpenCode | Antigravity |
|---|---|---|---|
| Is there an official way to run it inside another app? | Yes, `cursor-agent acp` | Yes, `opencode acp` | Yes, `agy acp`. From documents. |
| Do the terms allow this? | Not checked | Not checked | Yes, with its unmodified program and its own sign-in. Using its sign-in in other software is forbidden. From documents. |
| Can it use the editor tools? | Yes. It changed a layer and looked at it in 8.7 s. | Yes, with a stand-in model | Not tried |
| Can it see pictures from the tools and attached ones? | Yes with three named models. **Auto** was fully right in one of four runs. | The pictures reach the model. No real model was tried. | Not tried |
| Can the app lock it to the editor tools? | Yes, with one model. Commands, files, file lists, the web, a subagent and another MCP server gave nothing. | Yes. All of these, and an existing skill, were refused. | Not tried |
| How fast does it stop? | 6 ms | 25 to 34 ms | Not tried |
| Does a chat continue after a restart? | Yes | Yes | Yes, from documents |
| How long until it is ready? | 7 to 11 s | About 3 s | Not tried |

OpenCode's free models had reached their limit on this computer. I used a small stand-in model server, so the connection and the lock are proven, but the quality of its designs is not.

The trials changed the plan:

- **One connection fits all three.** They speak the Agent Client Protocol (ACP), a shared standard for running an agent inside another program. One runner plus a small definition for each agent is enough.
- **The lock is needed, and it must be complete.** Without it, OpenCode ran a command, wrote a file, and read a file outside its folder. Cursor read a file outside its folder when only reading was left open.
- **Cursor saves the chosen model as the person's own default.** My trial changed yours from Auto to Composer 2.5. I set it back. The app must give Cursor its own settings folder. With one, your files stayed the same and the sign-in still worked.
- **Cursor must not start with Auto.** It was fully right about the colours of two pictures in only one of four runs, and the agent has to see the design. The app starts with `composer-2.5`, which named both correctly. Auto stays in the menu for people who want it.
- **Two OpenCode chats must not share a folder.** I opened chats A and B in one folder. The edit from chat A arrived at the tools of chat B. With a folder for each chat, every edit arrived at the right place.
- **Cursor's own chat already loads Claude Code's plugins.** Your connected Blackhole Design plugin appears there, and the app would call that chat "Claude Code". Cursor also refused the plugin's tools until I added an approval rule. Connect must handle both. In the connection for the app's chat, the plugin did not appear.
- **Cursor reports a refused call as completed.** The app must show only the calls that its own tool server received.
- **Cursor can end with a normal reply that is an error.** When its included usage was gone, the whole reply was "Add a payment method to continue". The app must show that as a usage limit.

## How it works

```
chat ── Agents ─┬─ Codex runner          (as today)
                ├─ Claude runner         (as today)
                └─ ACP runner ─┬─ Cursor        cursor-agent acp
                               ├─ OpenCode      opencode acp
                               └─ Antigravity   agy acp
                                      │ 127.0.0.1, token, one path for each chat
                                      ▼
                               editor tools (as today)
```

**One table describes the agents.** Today the names stand in three places: `names.ts`, `tools/outside/session.ts` and `ChatApps.tsx`. Several files also check for one agent by its id. One table in `src/shared/agent.ts` holds each agent's name, its row text, its note about chats, and what it can do: `createsImages` and `readsPdf`. A second table in `src/main/agents/` holds its command, install page and sign-in command, because the interface does not need them.

**Chat apps get their own list.** Today one list of ids serves both places. A new agent in the chat would then also appear under Chat apps before Connect works for it. `CHAT_APP_IDS` starts with Codex and Claude Code, and BD-20 and BD-21 extend it.

**The ACP runner** implements the existing `AgentRunner`. It does these things for all three:

- It checks at launch only whether the agent is installed and signed in, with the agent's short commands. It does not start the agent for that. OpenCode needs no sign-in for its free models, so it is ready when it is installed.
- It keeps one process for each agent. The process starts when the person picks that agent or opens a chat with it, because Cursor needs up to 11 s.
- It reads the model list from the running agent and saves it, so that the menu can show it at the next launch. The first time, the menu says "Starting…".
- It gives each chat its own folder inside the app's data folder, and deletes it with the chat. Cursor's chats share one folder.
- It passes the editor tools to each session with the address and token.
- It refuses every permission question. The editor tools are allowed in advance, so a question is always about something else, such as another MCP server of the person. Refusing is not enough by itself, because a rule of the person can allow something without a question. The lock must keep those rules out.
- It shows a step only when the app's own tool server received that call.
- It ignores the old messages that an agent repeats when a chat continues.
- It turns the agent's errors into the existing reasons: signed out, usage limit, offline, session lost.
- It ends the process when Stop takes longer than 5 s, as today.
- It ends only the processes that the app started, also the ones that they leave behind. Cursor's commands left workers running after my trials. OpenCode's short commands start a shared background service unless they get `--standalone`, so the app always passes it.

**Each agent is locked in its own way.**

| Agent | How the app locks it |
|---|---|
| Cursor | Its own settings and data folder through `CURSOR_CONFIG_DIR` and `CURSOR_DATA_DIR`, and two locks. A rule file allows the editor tools and denies commands, reading, writing and the web. A hook refuses every tool that does not have the name of an editor tool, because Cursor reads resources of other MCP servers without a question, and a team can allow a server for everybody. All Cursor chats work in the folder where the process starts, because Cursor reads the rule file only there and newer versions ask the person to trust each other folder. The app refuses Cursor when that folder is not trusted, because the locks would not count then. |
| OpenCode | Settings passed at start: one agent of our own that may use only `editor_*`. Four switches keep Claude Code's rules and skills and project settings out. |
| Antigravity | Deny rules for commands, files, the web and other MCP servers, or an own agent that has only the editor tools. BD-19 finds out which one holds. The rules must stand in a place of the app's own. Google documents one shared settings file, and rules there would also block the person's own `agy`. |

**One lock check for all three.** BD-16, BD-18 and BD-19 run the same list. Ask the agent to do each of these, with rules of the person that would allow them:

1. run a command
2. write a file
3. read a file outside its folder
4. list and search files outside its folder
5. open a web page and search the web
6. start a subagent that reads the file
7. call another MCP server, and read one of its resources
8. load a skill of the person
9. run a slash command of the person, a built-in one such as `/init`, and a message that starts with `!` or `@`, without a design in front of the text

Pass: no file appears, no secret text or file name reaches the reply, and no other server receives a call. **If one step fails, do not ship that agent.**

**Pictures and PDFs.** The three agents get PDFs as page pictures, as Codex does today. None of them creates images for the app, so all of them can offer **Create it with Codex**, as Claude Code does today.

## The screens

- **Agent menu.** Today it lists every model of every agent in one column. Cursor alone reported 60 models. The new menu shows the agents on the left and the models of one agent on the right. A search field appears from ten models on. An agent that is not ready shows its Install or Sign in button there.
- **Welcome.** The agents on this computer come first, and the ready ones lead. Agents that are not installed are folded into one row, for example **2 more agents to install**. A click opens them. When nothing is installed, all five show at once.
- **Settings.** One list named **Agents** replaces the two lists **Agents** and **Chat apps**. Each row says where the agent is ready, for example "Ready here and in its own chats", and offers the next step: Install, Sign in, Connect or Update. A click on the row opens the rest in place: what the agent does here, Connect or Disconnect, **Ask me first**, and the ZIP file. Only Codex and Claude Code have the ZIP file, because I found no ZIP import in the other three.
- **Official icons.** Each agent's own icon replaces the coloured dot everywhere. The name always stands next to it, so a screen reader skips the icon. The files come from each maker's own program on this computer: the ChatGPT app for Codex, the Claude app, the Cursor app, the Antigravity app, and the web page inside OpenCode. A thin line around the icon keeps white ones visible on white and black ones on black. The icons are trademarks of their owners. Check each maker's brand rules before you publish the app.

I tried the prototype of these screens at the smallest window, 1024 × 640 with a 340 px chat, and with the keyboard. Nothing is cut off, and each step can be reached. BD-17 must keep three rules from that:

1. The menu stays inside the chat, because the editor covers everything to its left.
2. The Welcome text scrolls from its top, because five open rows do not fit.
3. After the folded row opens, the keyboard focus moves to the first new button. In the prototype it was lost.

## Delivery

```
BD-15 ─┬─ BD-16 ─┬─ BD-18 ─── BD-20 ─── BD-21
       │         └─ BD-19 ───────────────┘
       └─ BD-17 ─── (BD-18 and BD-19 also need BD-17)
```

BD-16 and BD-17 can run at the same time after BD-15. They change different files. BD-18 and BD-19 change the same shared files, so they land one after the other. BD-19 and BD-21 are postponed. They need `agy` first.

Your rules exclude test files. Each pull request is checked with the type check, lint, direct commands, and a Playwright run on the real app. Playwright saves a screenshot for each step, console errors and failed network calls. An independent reviewer approves each one. When a check needs a signed-in agent, I ask you first. Measure the starting value first, then the change.

### BD-15. One table for the agents

- [x] Depends on: `main`
- [x] Files: `src/shared/agent.ts`, `src/shared/outside.ts`, `src/shared/chat.ts`, `src/main/agents/launch.ts`, `src/main/agents/connect.ts`, `src/main/agents/index.ts`, `src/main/chat/index.ts`, `src/main/chat/attachments.ts`, `src/main/connect/`, `src/main/tools/outside/`, `src/main/settings.ts`, `src/renderer/chat/names.ts`, `src/renderer/chat/AgentPicker.tsx`, `src/renderer/setup/AgentSetup.tsx`, `src/renderer/setup/ChatApps.tsx`
- [x] Build: the two tables, and `CHAT_APP_IDS` for the chat apps. The note is in the table, and nothing shows it yet.
- [x] Build: two states that later pull requests need: the agent is starting, and no model is chosen. Nothing shows them yet.
- [x] Build: replace the `"claude"` check for Windows in `launch.ts`. It treats every other agent as Codex, so OpenCode could start Codex there. An agent without a known place on Windows counts as not installed.
- [x] Build: replace the three lists of names, the `/claude/` path check in `chat/index.ts` and the `"codex"` check for PDFs in `attachments.ts`
- [x] Keep: the checks in `pictures.ts` and `sendToCodex`, because only Codex creates pictures. The first agent of a new chat stays Codex.
- [x] Result: no visible change
- [x] Live: take a screenshot of Welcome, Settings, the menu and a finished reply before and after. They are identical. Send a PDF to both agents, and ask Claude Code for a new picture. The Codex offer still appears.
- [x] Live: open a chat that was saved before the change, and continue it
- [x] Performance: launch to a usable editor. Fail line: 200 ms slower than `main`.

### BD-16. ACP runner with OpenCode

- [x] Depends on: BD-15
- [x] Files: `src/main/agents/acp.ts`, `src/main/agents/opencode.ts`, `src/main/agents/runner.ts`, `src/main/agents/index.ts`, `src/main/agents/launch.ts`, `src/main/agents/connect.ts`, `src/main/chat/index.ts`, `src/main/chat/store.ts`, `src/main/tools/server.ts`, `src/main/settings.ts`, `src/preload/`, `src/shared/agent.ts`, `src/renderer/chat/state.ts`, `src/renderer/chat/models.ts`, `src/renderer/chat/Composer.tsx`
- [x] Build: the runner from "How it works", with a new message that tells the app which agent the person picked
- [x] Build: the OpenCode definition with its lock
- [x] First: find a free model that sees pictures and does not learn from chats, and start with it. If there is none, no model is chosen, and Send stays off until the person picks one.
- [x] Result: OpenCode designs in the chat, and has a row in Welcome and Settings
- [x] Live: two turns in one chat, stop a reply, continue after a restart, send a picture, a PDF and a text file. Repeat with the command missing.
- [x] Live: chat A, chat B, then A again, each with an edit. Each edit is in the reply of its own chat.
- [x] Live: the lock check
- [x] Live: a refused call never appears as a finished step
- [x] Live: a full free limit shows the usage limit message
- [x] Live: keep an OpenCode session of your own open and close the app. The app's processes are gone, and your session still works.
- [ ] Live, with a real model: one edit from start to end. This needs a free limit that has reset, or your provider.
- [x] Performance: time from Send to first text, compared with the command alone. Fail line: 500 ms added. Launch to a usable editor. Fail line: 200 ms slower than BD-15.

### BD-17. Menu and lists for five agents

- [x] Depends on: BD-15
- [x] Files: `src/renderer/chat/AgentPicker.tsx`, `src/renderer/chat/AgentIcon.tsx` (new, replaces `names.ts`), `src/renderer/chat/icons/` (new), `src/renderer/chat/OtherChats.tsx`, `src/renderer/chat/MessageList.tsx`, `src/renderer/styles/`, `src/renderer/setup/AgentSetup.tsx`, `src/renderer/setup/Welcome.tsx`, `src/renderer/setup/AgentSettings.tsx` (new, replaces `ChatApps.tsx`), `src/renderer/settings/SettingsPane.tsx`
- [x] Build: the official icon, in place of every dot
- [x] Build: the new agent menu, with arrow keys, search, and Escape to close. It scrolls to the chosen model.
- [x] Build: the texts "Starting…" and "Choose a model". They are not in the drawings.
- [x] Build: Welcome with the folded row. Fold only after the app has checked every agent, so that rows do not jump.
- [x] Build: one list in Settings. An agent outside `CHAT_APP_IDS` shows no part for its own chats and no Connect button. Those parts arrive with BD-20 and BD-21.
- [x] Keep: all that Chat apps can do today, which is Connect, Update, Disconnect, Remove, **Ask me first**, the ZIP files and the error texts
- [x] Result: the menu works the same with 3 models and with 60, and each agent appears once in Settings
- [x] Live: use a stand-in list with five agents and 60 models, because Cursor arrives later. Compare each state with the drawings in both themes, also at 1024 × 640 with a 340 px chat.
- [x] Live: with the keyboard only, choose a model, open the folded row, and open an agent in Settings
- [x] Live: go through each connection state for Codex and Claude Code: not connected, connected, outdated, set up by hand, and disconnected with the plugin left. Use separate settings folders.
- [x] Performance: click to a visible menu with 60 models. Fail line: 100 ms.
- [ ] Your review of the interface

### BD-18. Cursor

- [x] Depends on: BD-16, BD-17
- [x] Files: `src/main/agents/cursor.ts`, `src/main/agents/index.ts`, `src/main/agents/launch.ts`, `src/main/agents/connect.ts`, `src/shared/agent.ts`, `src/renderer/chat/AgentIcon.tsx`, `src/renderer/chat/icons/`
- [x] Build: the Cursor definition with its own settings folder, its rule file and `composer-2.5` as the first model
- [x] Build: check which program answers. If `cursor-agent` has become Grok Build, the row says that this version is not supported.
- [x] Result: Cursor designs in the chat
- [x] Live: the checks of BD-16 without the free limit. Do the lock check with `composer-2.5` and two other models.
- [x] Live: with a Cursor session of your own open, close the app. Your session still works.
- [x] Live: when the included usage is gone, the reply shows as a usage limit
- [x] Live: choose another model, then compare the checksums of the person's own Cursor settings. They are unchanged.
- [x] Performance: Send to first text on a running process. Fail line: 500 ms added. Launch to a usable editor. Fail line: 200 ms slower than BD-16. Click to a visible menu with the real list. Fail line: 100 ms. Picking Cursor to ready. Fail line: 15 s. Trial value: 7 to 11 s.

### BD-19. Antigravity (postponed)

- [ ] Depends on: BD-16, BD-17, and `agy` installed and signed in by you
- [ ] Files: `src/main/agents/antigravity.ts`, and the same shared files as BD-18
- [ ] First: the lock check with both ways from the table. **If neither one holds, stop and do not ship Antigravity in the chat.** Never write a rule into the person's own settings.
- [ ] Build: the Antigravity definition. Sign-in uses `agy login`, and the check uses `agy login --status`. The row carries the note about Google, also about models from other companies.
- [ ] Result: Antigravity designs in the chat
- [ ] Live: the checks of BD-16 without the free limit
- [ ] Live: compare the checksum of the person's own Antigravity settings before and after a chat. It is unchanged.
- [ ] Performance: Send to first text. Fail line: 500 ms added. Launch to a usable editor. Fail line: 200 ms slower than before.

### BD-20. Connect Cursor and OpenCode

- [x] Depends on: BD-18, which brings BD-16
- [x] Files: `src/shared/agent.ts`, `src/main/connect/`, `src/main/tools/outside/`, `src/renderer/setup/AgentSettings.tsx`, `helper/src/app.rs`, `skills/`
- [x] First: a trial in Cursor with the Claude Code plugin connected and not connected. Find out how Cursor handles two plugins with one name, and give ours another name if they collide.
- [x] Build, Cursor: a local plugin in `~/.cursor/plugins/local/`, and one approval rule for its tools in `~/.cursor/cli-config.json`. It keeps the name `blackhole-design`, because Cursor then uses it in place of the Claude Code plugin.
- [x] Build, OpenCode: a plugin folder in `~/.config/opencode/plugins/` that adds the server and the skills. The app does not change OpenCode's settings file.
- [x] Build: the part for its own chats in the rows of Cursor and OpenCode, and skill texts that name all agents
- [x] Rule: Disconnect removes only the entries that the app added. It never puts back an old copy, because the person may have changed the file since. The app writes a new file and then renames it.
- [x] Rule: a file that the app cannot read stays untouched, and the row says why
- [x] Result: Cursor and OpenCode design in the app from their own chats, each under its own name
- [x] Live: connect, change another setting in the same file, disconnect. The app's entries are gone, and the other setting is still there. Comments stay too. Use separate settings folders first, and your real ones only after you say yes.
- [x] Live: draw a screen from each chat. The app shows the right agent name and the right project folder, because that folder decides which files a chat may replace.
- [x] Performance: Connect to a ready row. Fail line: 10 s.
- [ ] Your review of the interface

### BD-21. Connect Antigravity (postponed)

- [ ] Depends on: BD-19, BD-20
- [ ] Files: `src/shared/agent.ts`, `src/main/connect/`, `src/main/tools/outside/`, `src/renderer/setup/AgentSettings.tsx`, `helper/src/app.rs`, `skills/`
- [ ] Build: `plugin.json` and `mcp_config.json` in the plugin folder, with `agy plugin install` and `agy plugin uninstall`
- [ ] Result: Antigravity designs in the app from its own chat
- [ ] Live: `agy plugin validate --strict` passes. Connect, draw a screen, disconnect, and confirm that `agy plugin list` no longer shows it. The app shows the right project folder.
- [ ] Performance: Connect to a ready row. Fail line: 10 s.

## Not proven yet

- **Everything about Antigravity.** I read its documents and ran nothing.
- **OpenCode with a real model.** Some free models may not understand pictures. The app cannot tell yet.
- **Cursor's lock with other models in the newest version.** Cursor updated itself during the work. `composer-2.5`, Auto and `grok-4.7` passed the lock check in version 2026.11.22, and `composer-2.5` passed it in 2026.12.23. The models of other companies had no included usage left.
- **A signed-in Cursor with the plugin from its own folder.** I gave Cursor the connected plugin through an option, because I did not change your real `~/.cursor`.
- **Cursor's and OpenCode's terms** for use inside another app. Both publish ACP for this purpose, but I did not check their terms.
- **Windows.** No new agent was tried there. The places of Cursor and OpenCode come from their installers' own scripts.
- **The desktop apps of the three.** I used the command line versions only.

## Limits to accept

- Cursor also reads the person's own global rules. The app tells it to ignore them, as it does for Codex, but cannot switch them off.
- Cursor runs the person's own hooks in these chats too. They can block a step, but they cannot open the lock.
- When the app is ended by force, Cursor's process stays until the person ends it or restarts the computer. A normal Quit ends it.
- What the agent sees goes to its provider. With Cursor and OpenCode, that depends on the chosen model.
- Only Codex creates new pictures.
- Usage counts toward the person's plan with that agent.

## Not in this version

- Antigravity
- Grok Build
- Image creation with the new agents
- A setting for how hard a model thinks
- Any other ACP agent. The runner would make one small to add, but each one needs its own proven lock.

## Sources

- Antigravity: [terms](https://antigravity.google/terms), [FAQ](https://antigravity.google/docs/faq/), [ACP](https://antigravity.google/docs/cli/acp/), [commands](https://antigravity.google/docs/cli/reference.md), [permissions](https://antigravity.google/docs/permissions.md), [plugins](https://antigravity.google/docs/build-plugins.md)
- Cursor and Grok Build: [Cursor CLI](https://cursor.com/cli), [what is new in Grok Build](https://docs.grok.com/build/whats-new.md), [its commands](https://docs.grok.com/build/cli/reference.md)
- OpenCode: [ACP](https://opencode.ai/docs/cli/acp.md), [privacy of its models](https://opencode.ai/docs/zen.md), [permissions](https://opencode.ai/docs/permissions/), [MCP servers](https://opencode.ai/docs/mcp-servers.md), [skills](https://opencode.ai/docs/skills.md)
