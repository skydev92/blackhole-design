---
name: design-from-project
description: Draw a screen in Blackhole Design that matches the code in the current project folder, with its real colours, fonts, texts, spacing and logo. Use when the person asks for a design, mockup or new screen "for this app", "like our site" or "in our style", and Blackhole Design is where it should be drawn.
---

# Design from the project

Read the project first. A guess from its name is not enough.

1. Find the facts in the code with your own file tools:
   - Colours, corner radius and spacing: theme files, CSS variables, the Tailwind configuration, design tokens.
   - Fonts and text sizes: the same places, and the font imports.
   - Texts, navigation and data: the components and pages next to the one that you draw.
   - Logo and pictures: `public`, `assets` or `static`.
2. Tell the person in one sentence what you found, for example the main colour and the font. Say what you could not find.
3. Call `app_status`, then `design_open` with `new` and a name for the screen.
4. Draw the screen with one `editor_run`: one `node.create` with nested `children`, and auto layout on every container. Use the exact values from the code.
   - Size: 390 × 844 for a phone, 1440 × 900 for a desktop page, unless the project says otherwise.
   - Texts: use real ones from the project. Do not write filler text.
5. Place the logo and pictures with `editor_place_image`. It takes a path inside the project folder. Place an SVG logo with the command `file.import`.
6. Call `editor_look` once and compare the picture with the values you found. Correct it once. Then call `app_show` with `zoom: "fit"`, so that the person sees the whole screen.

Keep the project as it is. This skill draws a design and does not change code.
