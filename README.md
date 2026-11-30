# Website Maker Alpha

Build a website UI by collecting pieces from other websites:

1. **Templates**: paste a URL and press *Download*. The site is saved locally and shows up in the Templates section.
2. **Pick & drag**: open a template. Hover an element to highlight it, then:
   - **click** to copy it to the **Clipboard**, or
   - **drag** it straight onto the canvas.
   - `↑` / `↓` select the parent / child of the highlighted element (e.g. go from a heading up to the whole card).
3. **Canvas**: drag to move, use the corner handle to resize, double-click to edit text, `Delete` to remove, arrow keys to nudge, `Ctrl+D` to duplicate.
4. **Layers**: every element gets an automatic name (e.g. `Link: Get started`). Double-click to rename, drag to reorder, toggle visibility.
5. **Image → UI**: upload a screenshot, painting or rough sketch.
   - *Add image to canvas* works without any key.
   - *Generate UI (Gemini)* turns it into HTML/CSS using your free Google AI Studio API key (⚙ Settings). The key stays in your browser and is only sent to Google.
6. **Export index.html**: downloads the whole canvas as one HTML file.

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
- `picker.js` copies an element with its computed styles inlined, so it looks the same outside the original site.
- `public/app.js` is the editor (clipboard, canvas, layers, export, Gemini). The project is kept in the browser's localStorage.

## Known limits (v0.1)

- Copied elements keep fixed pixel sizes, so the exported page is not responsive yet.
- Custom web fonts and `::before` / `::after` decorations of the original site are not carried over.
- Interactive behaviour (menus, sliders) is not copied, only the look.
- The server downloads any URL you give it. It listens on 127.0.0.1 only; do not expose it to the internet.
- Respect the copyright of the sites you copy from: fine for inspiration and practice, not for copying someone's design or images into a commercial product.
