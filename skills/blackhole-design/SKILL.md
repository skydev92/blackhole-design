---
name: blackhole-design
description: Create, change and check designs in the Blackhole Design app on this computer. Use when the person wants a screen, card, icon, poster, board or layout drawn in Blackhole Design, or wants their open design read, changed, saved or versioned there. Not for writing app code, and not for other design apps.
---

# Blackhole Design

The tools of the `blackhole-design` server control the app. The first call opens it when it is closed.

## Work in this order

1. Call `app_status`. It names the open designs, the one in front, the selected layers, the marked area and the folder you may use.
2. Choose the design.
   - The request is about the open design: call `editor_context`.
   - The request is about something new, and the design in front has other content: call `design_open` with `new`.
3. Make the change with `editor_run`. Build a screen with one `node.create` whose `children` hold the layers, and use auto layout on the frames. Put steps that belong together into one call, so that they become one undo step.
4. Call `editor_look` once. Correct what is wrong, then stop.
   After you draw something new, call `app_show` with `zoom: "fit"`, so that the person sees all of it.
5. Tell the person what you made. Save or export only when they ask.

## Find a command

`references/commands.md` lists every command that `editor_run` and `app_show` take, with its parameters. Search it for a word, such as `gradient` or `component.`. It is long, so do not read it from start to end. `editor_find_commands` answers the same question from the running app.

## Rules

- When a tool says that the design changed, call `editor_context` and continue from the new state.
- Keep unsaved work. Close a design with `discard: true` only when the person asked you to throw that work away.
- Replace a file only when the person asked for that file.
- `design_history` undoes your own steps. It also keeps versions inside the design with `save_version`. A version is not a file.
- When a tool says that it waits for the person, or that they stopped you, tell them and end your turn.
