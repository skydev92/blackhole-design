---
name: export-design
description: Write designs from Blackhole Design to files, such as PNG, JPEG, SVG, PDF, web page, animation, design tokens or app icons in several sizes. Use when the person wants an export, assets for developers, a picture of a screen, or colours as CSS or JSON from a design there.
---

# Export a design

1. Call `app_status`, and `editor_context` when you need the ids of layers.
2. Choose the format:

   | For                                | `format`                                                                      |
   | ---------------------------------- | ----------------------------------------------------------------------------- |
   | A screen as a picture              | `png`, with `options: {"scale": 2}` for sharp screens                         |
   | A photo with a small file          | `jpg`, with `options: {"quality": 80}`                                        |
   | A picture without loss for the web | `webp`. It has no quality setting                                             |
   | An icon or logo                    | `svg`                                                                         |
   | A document or print                | `pdf`, or `frames-pdf` for one page for each frame                            |
   | A clickable prototype              | `prototype-html`                                                              |
   | Colours and sizes for code         | `variables-css`, `variables-tailwind`, `variables-tokens` or `variables-json` |
   | An animation                       | `motion-gif`, `motion-svg` or `motion-css`                                    |
   | The original picture of a layer    | `original-image`                                                              |
   | Every asset of some layers         | `assets-folder`                                                               |

3. Call `design_export` with the `layers` that the person asked for:
   - Pictures, `svg`, `pdf`, `assets-folder` and `layers-folder` take one or more layers. Without `layers` they take the selection, or else the page.
   - `motion-…`, `markdown`, `original-image` and `uno-folder` take one layer. Call the tool once for each layer.
   - `frames-pdf`, `prototype-html`, `variables-…`, `fig`, `figjam`, `shortcuts` and `code-connect` always take the whole page or design. Leave `layers` out.
4. Choose the path:
   - Use the folder that the person named, or the one where the project keeps such files. Otherwise use the project folder.
   - Name the file after the layer, in lower case with hyphens, and put the scale at the end: `sign-in@2x.png`.
   - For several sizes, call `design_export` once for each size.
5. Do not replace a file unless the person asked for that. Choose another name instead.
6. Tell the person each path and its size in pixels.
