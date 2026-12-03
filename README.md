# Website Maker Alpha

Build a website UI by collecting pieces from other websites:

1. **Templates**: paste a URL and press *Download*. The site is saved locally and shows up in the Templates section. **↻** on a template downloads it again (latest version, fonts included).
2. **Pick & drag**: open a template. Hover an element to highlight it, then:
   - **click** to copy it to the **Clipboard**, or
   - **drag** it straight onto the canvas.
   - `↑` / `↓` select the parent / child of the highlighted element (e.g. go from a heading up to the whole card).
3. **Canvas**: drag to move, use the corner handle to resize, double-click to edit text, `Delete` to remove, arrow keys to nudge, `Ctrl+D` to duplicate, `Ctrl+Z` / `Ctrl+Shift+Z` (or ↶ ↷) to undo / redo.
   - **💾 Save** (`Ctrl+S`) downloads the project as a `.wma.json` file; **📂 Open** loads it back. The browser also keeps the current project between reloads.
4. **Layers**: every element gets an automatic name (e.g. `Link: Get started`) and a mini preview. Hover a row to highlight that element on the canvas. Double-click to rename, drag to reorder, toggle visibility.
5. **3D**: select a layer and set its **Depth** (towards / away from the viewer), **Rotate X / Y**, and **Tilt on hover** in the panel under the layer list.
   - **🧊 3D view** (above the canvas) tilts the board and lifts every layer to its own height with its name, so you can see what sits where. Drag empty space to orbit, scroll to zoom, *Spread* sets the gap between layers, click a layer to select it.
   - In the exported page, layers move with the mouse by their depth (parallax), rotations are real 3D, and tilt layers lean towards the cursor. Touch screens and "reduce motion" users get the static layout.
6. **Image → UI**: upload a screenshot, painting or rough sketch.
   - *Add image to canvas* works without any key.
   - *Generate UI (Gemini)* turns it into HTML/CSS using your free Google AI Studio API key (⚙ Settings). The key stays in your browser and is only sent to Google.
7. **Export index.html**: opens a preview where you can switch between Desktop / Tablet / Mobile, then downloads one HTML file.
   - **Responsive** (default): elements are grouped into rows that wrap on smaller screens; widths, fonts, spacing and grids inside each element become fluid. A big element that holds others (a banner, a card) becomes their background box, so it grows when its text wraps.
   - **Fixed 1280px**: pixel-exact copy of the canvas.
   - **Fonts**: the original site's web fonts travel with each copied element and are embedded in the exported file, so it looks right even offline. Only the faces actually used (family, weight, style and the character subsets in the text) are included.

## Run

```bash
npm install
npx playwright install chromium
npm start
```

Then open http://127.0.0.1:3000.

Playwright is optional. With it, pages are fully rendered (JavaScript-heavy sites work) and get thumbnails. Without it, the server falls back to a plain download, which works only for server-rendered sites.

## How it works

- `server.js` downloads the page, strips its scripts and serves it from this app's own origin with `public/picker.js` injected, so the editor can read and copy its elements.
- `picker.js` copies an element with its computed styles inlined, so it looks the same outside the original site, plus the `@font-face` rules it needs.
- On download the server collects the site's `@font-face` rules (linked CSS, `@import`, inline styles) into `fonts.json`. Font files are fetched through `/fonts/<template>/<n>` on first use and cached, which avoids the CORS block most sites put on their fonts.
- `public/export.js` builds the exported HTML (fixed and responsive).
- `public/app.js` is the editor (clipboard, canvas, layers, export, Gemini). The project is kept in the browser's localStorage.

## Known limits (v0.1)

- The responsive export is automatic: it works best when elements in the same row are placed side by side and roughly top-aligned. Elements that overlap without one containing the others are scaled together instead of reflowing.
- Templates downloaded before font support was added are marked *no fonts*: press ↻ on them to download again with fonts.
- A project file keeps the copied HTML, but its fonts are still served by this app from the saved templates: keep the templates it used, or the fonts fall back to defaults.
- Embedded fonts make the exported file bigger (typically 30–150 KB per font file).
- Fonts are licensed. Many commercial fonts (e.g. a brand's custom typeface) may not be reused on your own site; check the license or swap in a free font before publishing.
- Interactive behaviour (menus, sliders) is not copied, only the look.
- The server downloads the URLs you give it. It refuses localhost and private-network addresses and listens on 127.0.0.1 only; still, do not expose it to the internet.
- Respect the copyright of the sites you copy from: fine for inspiration and practice, not for copying someone's design or images into a commercial product.
