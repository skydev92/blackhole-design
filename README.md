# Blackhole Design

A design editor for the Mac with an AI agent beside it. Select a layer or mark an area, ask for a change, and the agent edits the open design. Each edit comes back with a before and after picture, and you can undo it.

![Blackhole Design after Cursor changed the colour of a selected layer](docs/images/app.png)

The chat runs the agent that is already installed on your computer, with your own plan: Codex, Claude Code, Cursor or OpenCode.

**Status: early.** Version 0.1.0 is tested on an Intel Mac only. There is no Windows version yet.

## Install

You need macOS 13 or later, on an Intel or Apple silicon Mac.

1. Download the DMG from the [latest release](https://github.com/skydev92/blackhole-design/releases/latest).
2. Open it and drag Blackhole Design to Applications.
3. Open the app. It is not notarized by Apple. If macOS refuses to open it, go to **System Settings → Privacy & Security** and select **Open Anyway**.

For the chat, you also need at least one agent. The app shows which ones it found, and helps you install one or sign in.

| Agent                                                | What it does here                                                                |
| ---------------------------------------------------- | -------------------------------------------------------------------------------- |
| [Codex](https://developers.openai.com/codex/cli)     | Edits your design and creates new images                                         |
| [Claude Code](https://code.claude.com/docs/en/setup) | Edits your design with the editor's tools                                        |
| [Cursor](https://cursor.com/cli)                     | Edits with any model in your Cursor plan                                         |
| [OpenCode](https://opencode.ai/docs/) 2              | Edits with free models or your provider. Some free models learn from your chats. |

## What you can do

- **Ask about a layer.** Select it and press Cmd+L.
- **Ask about an area.** Press the area button under the message box, then drag on the canvas.
- **Design for a project.** Choose a project folder in the chat. The agent can read its colours, fonts, texts and pictures, and cannot change its files.
- **Attach files.** Images, PDF and text files.
- **Open and save.** The app saves `.figcraft` files. It also opens `.fig`, SVG and image files, and exports PNG, SVG and PDF.
- **Design from another chat.** Connect an agent in **Settings › Agents**. It can then use Blackhole Design from its own chats. [Read more](skills/README.md).

The agent in the app's chat works only with the open design and the project folder you choose. It cannot run commands. Your messages, and pictures of what you selected, go to the company behind your agent, the same as in its own app.

## Build it yourself

You need a Mac with:

- Node 24 and pnpm 10
- The Xcode command line tools
- Rust 1.95 or later, installed with rustup

```bash
rustup target add wasm32-unknown-unknown x86_64-apple-darwin aarch64-apple-darwin
```

```bash
pnpm install
```

```bash
pnpm engine
```

```bash
pnpm helper
```

```bash
pnpm dev
```

`pnpm engine` downloads and builds the editor. It takes 20 to 30 minutes the first time. You need it again only after a change in `engine/`. `pnpm helper` builds the small program that lets other chat apps reach the editor.

| Command          | What it does                                                     |
| ---------------- | ---------------------------------------------------------------- |
| `pnpm lint`      | Checks style and common mistakes. `pnpm format` fixes the style. |
| `pnpm typecheck` | Checks the types                                                 |
| `pnpm build`     | Checks the types and builds the app into `out/`                  |

To make a DMG and a ZIP without an Apple certificate, run this. The files go to `release/`.

```bash
pnpm run package --mac --publish never -c.mac.identity=- -c.mac.hardenedRuntime=false
```

## Where things are

| Folder         | What is in it                                                                                               |
| -------------- | ----------------------------------------------------------------------------------------------------------- |
| `src/main`     | The app itself: agents, tools, files, and the connection to other chat apps                                 |
| `src/renderer` | The chat, the first screen and the settings                                                                 |
| `engine`       | The build of the editor, with our changes to it                                                             |
| `helper`       | The program that other chat apps start                                                                      |
| `skills`       | What an agent reads when it designs from its own chat                                                       |
| `docs`         | The plans: [the app](docs/plan.md), [other chat apps](docs/plan-mcp.md), [more agents](docs/plan-agents.md) |

## Licence

Blackhole Design is under the [MIT licence](LICENSE). The editor is based on [FigCraft](https://github.com/storytold/figcraft) by the ArtCraft team, which is under MIT or Apache 2.0. The app shows all licences in **Settings › About**.
