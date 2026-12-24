---
name: edit-selection
description: Change exactly the layer that is selected, or the area that is marked, in the person's open design in Blackhole Design. Use when they say "this", "the selected layer", "here" or "this area" about a design there, such as "make this red", "replace this photo" or "repaint this part".
---

# Edit the selection

1. Call `app_status`. `selected` lists the selected layers, and `markedArea` is the area that the person marked, as `[x, y, width, height]`.
   - An area is there, and the request is about it: go to "A marked area", also when a layer is selected.
   - Neither is there: ask the person to select a layer or mark an area. Do not guess.
2. Call `editor_context` with the `id` of the selected layer in `layer` to read its properties.
3. Change only that layer with `editor_run`. Give the layer's id in every command. Leave other layers as they are.
4. Call `editor_look` with the same `layer` to check the result.

## A marked area

The tools take an area as `{"x": …, "y": …, "width": …, "height": …}`, so write the four numbers of `markedArea` that way.

1. Call `editor_look` with the area to see what is there.
2. Change only what lies in the area, with `editor_run` or `editor_place_image`. Leave the rest as it is.
3. Call `editor_look` with the same area to check the result.

## Pictures

- To replace a picture, call `editor_place_image` with `layer`. The layer keeps its crop.
- To fill a marked area, call `editor_place_image` with the marked area as `area`.
- To repaint a picture, first look at it with `editor_look`, the layer and `original: true`. Then create the new picture, and place it.
- Codex can create pictures. Give `editor_place_image` the path of the picture that you created in this chat.
- Claude Code, Cursor and OpenCode cannot create pictures for a design. Say so, and offer to place a picture from the project folder. The person can also ask Codex, or use the chat inside Blackhole Design.
