// Export: turns the canvas (absolute layers on a 1280px board) into an index.html.
//  - buildFixedHtml: pixel-exact copy of the canvas, 1280px wide.
//  - buildResponsiveHtml: layers grouped into rows that wrap on small screens;
//    fixed px widths/fonts/spacing inside each layer become fluid.
(() => {
  const BOARD = 1280;
  const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const comment = (s) => String(s).replace(/--/g, '—');
  const r2 = (n) => Math.round(n * 100) / 100;

  // ---------- 3D ----------
  // Depth = parallax: with the mouse, a layer moves depth/10 px (forward layers
  // more, negative depths the other way), so the page looks layered while the
  // designed layout stays exactly in place. Rotation and tilt are real 3D.
  const is3d = (l) => !!(l.depth || l.rx || l.ry || l.tilt);
  function fx(l, parentDepth = 0) {
    const d = (l.depth || 0) - parentDepth;
    if (!d && !l.rx && !l.ry && !l.tilt) return { cls: '', style: '', attr: '' };
    return {
      cls: ' wma-3d',
      style: `;--d:${r2(d / 10)}px;--rx:${l.rx || 0}deg;--ry:${l.ry || 0}deg`,
      attr: l.tilt ? ' data-tilt' : '',
    };
  }
  const CSS_3D = `
  .wma-3d { transform: perspective(1200px) translate3d(calc(var(--mx, 0) * var(--d)), calc(var(--my, 0) * var(--d)), 0) rotateX(calc(var(--rx) + var(--tx, 0deg))) rotateY(calc(var(--ry) + var(--ty, 0deg))); transition: transform .3s ease-out; }`;
  const JS_3D = `<script>
(() => {
  if (matchMedia('(prefers-reduced-motion: reduce)').matches) return;
  const root = document.documentElement.style;
  let tx = 0, ty = 0, cx = 0, cy = 0;
  addEventListener('pointermove', (e) => { if (e.pointerType === 'mouse') { tx = (e.clientX / innerWidth - 0.5) * 2; ty = (e.clientY / innerHeight - 0.5) * 2; } });
  document.addEventListener('pointerleave', () => { tx = ty = 0; });
  (function frame() {
    cx += (tx - cx) * 0.08; cy += (ty - cy) * 0.08;
    root.setProperty('--mx', cx.toFixed(4)); root.setProperty('--my', cy.toFixed(4));
    requestAnimationFrame(frame);
  })();
  document.querySelectorAll('[data-tilt]').forEach((el) => {
    el.addEventListener('pointermove', (e) => {
      const r = el.getBoundingClientRect();
      el.style.setProperty('--tx', (-((e.clientY - r.top) / r.height - 0.5) * 18).toFixed(2) + 'deg');
      el.style.setProperty('--ty', (((e.clientX - r.left) / r.width - 0.5) * 18).toFixed(2) + 'deg');
    });
    el.addEventListener('pointerleave', () => { el.style.setProperty('--tx', '0deg'); el.style.setProperty('--ty', '0deg'); });
  });
})();
</script>`;

  function page(title, css, body, fontCss, threeD) {
    if (threeD) { css += CSS_3D; body += `\n${JS_3D}`; }
    return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${esc(title)}</title>${fontCss ? `\n<style>\n${fontCss}\n</style>` : ''}
<style>
${css}
</style>
</head>
<body>
${body}
</body>
</html>
`;
  }

  // ---------- fixed ----------
  function buildFixedHtml(layers, fontCss = '') {
    const vis = layers.map((l, i) => ({ ...l, depth: l.z || 0, z: i + 1 })).filter((l) => !l.hidden);
    const height = Math.max(...vis.map((l) => l.y + l.h)) + 40;
    const body = vis.map((l) => {
      const f = fx(l);
      return `  <!-- ${comment(l.name)} -->\n  <div class="wma-layer${f.cls}"${f.attr} style="left:${l.x}px;top:${l.y}px;width:${l.w}px;height:${l.h}px;z-index:${l.z}${f.style}">${l.html}</div>`;
    }).join('\n');
    return page('My Website', `  body { margin: 0; background: #fff; }
  .wma-page { position: relative; width: ${BOARD}px; height: ${height}px; margin: 0 auto; }
  .wma-layer { position: absolute; }`, `<div class="wma-page">\n${body}\n</div>`, fontCss, vis.some(is3d));
  }

  // ---------- fluid CSS inside a layer ----------
  const pxOf = (v) => { const m = /^(-?\d*\.?\d+)px$/.exec((v || '').trim()); return m ? parseFloat(m[1]) : null; };
  const fluid = (v, min) => (v <= min ? `${v}px` : `clamp(${min}px, ${r2((v / BOARD) * 100)}vw, ${v}px)`);
  const REPLACED = /^(img|video|svg|canvas|picture|iframe)$/i;
  const isDecorative = (el) => !el.textContent.trim() && !el.querySelector('img,svg,video,canvas,picture,input,button');
  const content = (tpl) => [...tpl.content.children].filter((el) => el.tagName !== 'STYLE'); // skip copied ::before/::after rules

  function fluidify(el, isRoot) {
    const s = el.style;
    const tag = el.tagName.toLowerCase();

    if (isRoot) {
      s.width = '100%';
      s.height = isDecorative(el) || REPLACED.test(tag) ? '100%' : 'auto';
    } else {
      const w = pxOf(s.width);
      if (w != null && w > 0) s.width = `min(${w}px, 100%)`;
      const minW = pxOf(s.minWidth);
      if (minW) s.minWidth = `min(${minW}px, 100%)`;
      const h = pxOf(s.height);
      if (h != null) {
        if (tag === 'img' || tag === 'video') s.height = 'auto';
        else if (!REPLACED.test(tag) && !isDecorative(el)) s.removeProperty('height'); // text grows when it wraps
      }
    }

    const f = pxOf(s.fontSize);
    if (f && f > 18) {
      const lh = pxOf(s.lineHeight);
      s.fontSize = `clamp(${Math.max(16, Math.round(f * 0.55))}px, ${r2((f / BOARD) * 100)}vw, ${f}px)`;
      if (lh) s.lineHeight = String(r2(lh / f)); // keep the ratio as the font shrinks
    }

    for (const p of ['padding-left', 'padding-right', 'margin-left', 'margin-right', 'column-gap']) {
      const v = pxOf(s.getPropertyValue(p));
      if (v && v > 16) s.setProperty(p, fluid(v, 12));
    }
    for (const p of ['padding-top', 'padding-bottom', 'margin-top', 'margin-bottom', 'row-gap']) {
      const v = pxOf(s.getPropertyValue(p));
      if (v && v > 32) s.setProperty(p, fluid(v, 16));
    }

    const cols = (s.gridTemplateColumns || '').trim();
    if (cols && /^(\d*\.?\d+px\s*)+$/.test(cols)) {
      const nums = cols.split(/\s+/).map(parseFloat);
      const equal = nums.every((n) => Math.abs(n - nums[0]) < 2);
      s.gridTemplateColumns = equal
        ? `repeat(auto-fit, minmax(min(${Math.round(nums[0])}px, 100%), 1fr))`
        : nums.map((n) => `minmax(0, ${Math.round(n)}fr)`).join(' ');
    }

    if (s.whiteSpace === 'nowrap' && el.textContent.trim().length > 40) s.whiteSpace = 'normal';
    if (tag === 'img') s.maxWidth = '100%';
  }

  function fluidHtml(html) {
    const tpl = document.createElement('template');
    tpl.innerHTML = html;
    content(tpl).forEach((root) => {
      fluidify(root, true);
      root.querySelectorAll('*').forEach((el) => { if (!el.closest('svg') || el.tagName.toLowerCase() === 'svg') fluidify(el, false); });
    });
    return tpl.innerHTML;
  }

  // ---------- layout: rows → clusters ----------
  const overlaps = (a, b) => a.x < b.x + b.w - 4 && b.x < a.x + a.w - 4 && a.y < b.y + b.h - 4 && b.y < a.y + a.h - 4;

  function toRows(layers) {
    const rows = [];
    for (const l of layers) {
      const row = rows[rows.length - 1];
      if (row && l.y < row.bottom - 8) { row.items.push(l); row.bottom = Math.max(row.bottom, l.y + l.h); }
      else rows.push({ top: l.y, bottom: l.y + l.h, items: [l] });
    }
    for (const row of rows) {
      // Layers that sit on top of each other stay together as one scaled "stack".
      const clusters = row.items.map((l) => [l]);
      let merged = true;
      while (merged) {
        merged = false;
        outer: for (let i = 0; i < clusters.length; i++) {
          for (let j = i + 1; j < clusters.length; j++) {
            if (clusters[i].some((a) => clusters[j].some((b) => overlaps(a, b)))) {
              clusters[i].push(...clusters.splice(j, 1)[0]); merged = true; break outer;
            }
          }
        }
      }
      row.clusters = clusters.map((ls) => {
        const x = Math.min(...ls.map((l) => l.x)), y = Math.min(...ls.map((l) => l.y));
        const w = Math.max(...ls.map((l) => l.x + l.w)) - x, h = Math.max(...ls.map((l) => l.y + l.h)) - y;
        return { x, y, w, h, layers: ls.sort((a, b) => a.z - b.z) };
      }).sort((a, b) => a.x - b.x);
    }
    return rows;
  }

  const vSpace = (px) => (px <= 0 ? '0' : px > 24 ? `clamp(12px, ${r2((px / BOARD) * 100)}vw, ${px}px)` : `${px}px`);
  const contains = (a, b) => b.x >= a.x - 4 && b.y >= a.y - 4 && b.x + b.w <= a.x + a.w + 4 && b.y + b.h <= a.y + a.h + 4;
  const pad = (n) => ' '.repeat(n);

  function single(l, style, ind, col, parentDepth) {
    const f = fx(l, parentDepth);
    const tpl = document.createElement('template'); tpl.innerHTML = l.html;
    const fixedShape = content(tpl).every((el) => isDecorative(el) || REPLACED.test(el.tagName));
    return `${pad(ind)}<!-- ${comment(l.name)} -->\n${pad(ind)}<div class="wma-item${col ? ' wma-col' : ''}${f.cls}"${f.attr} style="${style};z-index:${l.z}${fixedShape ? `;aspect-ratio:${l.w}/${l.h}` : ''}${f.style}">${fluidHtml(l.html)}</div>`;
  }

  // Lays out layers (coordinates relative to a box `boardW` wide) as wrapping rows.
  function layout(layers, boardW, ind, parentDepth = 0) {
    const sorted = [...layers].sort((a, b) => a.y - b.y || a.x - b.x);
    let prevBottom = 0;
    const html = toRows(sorted).map((row) => {
      let prevRight = 0;
      const cells = row.clusters.map((c) => {
        const ml = r2((Math.max(0, c.x - prevRight) / boardW) * 100);
        prevRight = c.x + c.w;
        // Columns of a multi-column row (cards…) may grow to fill the line once they wrap.
        const col = row.clusters.length > 1 && c.w >= 240;
        const common = `flex:0 1 ${c.w}px;margin-left:${ml}%;margin-top:${vSpace(c.y - row.top)}${col ? `;--wma-basis:min(${c.w}px, 300px)` : ''}`;
        if (c.layers.length === 1) return single(c.layers[0], common, ind + 2, col, parentDepth);

        // One layer wraps all the others (a card, a banner…): it becomes the
        // background and the rest flows inside it, so the box can grow on mobile.
        const base = [...c.layers].sort((a, b) => b.w * b.h - a.w * a.h)[0];
        const rest = c.layers.filter((l) => l !== base);
        if (rest.every((l) => contains(base, l))) {
          const inner = rest.map((l) => ({ ...l, x: l.x - base.x, y: l.y - base.y }));
          const innerBottom = Math.max(...inner.map((l) => l.y + l.h));
          const f = fx(base, parentDepth);
          return `${pad(ind + 2)}<!-- ${comment(base.name)} -->
${pad(ind + 2)}<div class="wma-box${col ? ' wma-col' : ''}${f.cls}"${f.attr} style="${common};padding-bottom:${vSpace(base.h - innerBottom)}${f.style}">
${pad(ind + 4)}<div class="wma-bg" style="z-index:${base.z}">${fluidHtml(base.html)}</div>
${pad(ind + 4)}<div class="wma-inner" style="z-index:${base.z}">
${layout(inner, base.w, ind + 4, base.depth || 0)}
${pad(ind + 4)}</div>
${pad(ind + 2)}</div>`;
        }

        // Overlapping layers with no clear container: scale them together.
        const kids = c.layers.map((l) => {
          const f = fx(l, parentDepth);
          return `${pad(ind + 4)}<!-- ${comment(l.name)} -->\n${pad(ind + 4)}<div class="wma-layer${f.cls}"${f.attr} style="left:${r2(((l.x - c.x) / c.w) * 100)}%;top:${r2(((l.y - c.y) / c.h) * 100)}%;width:${r2((l.w / c.w) * 100)}%;height:${r2((l.h / c.h) * 100)}%;z-index:${l.z}${f.style}">${fluidHtml(l.html)}</div>`;
        }).join('\n');
        return `${pad(ind + 2)}<div class="wma-stack" style="${common};aspect-ratio:${c.w}/${c.h}">\n${kids}\n${pad(ind + 2)}</div>`;
      }).join('\n');
      const out = `${pad(ind)}<div class="wma-row" style="margin-top:${vSpace(row.top - prevBottom)}">\n${cells}\n${pad(ind)}</div>`;
      prevBottom = row.bottom;
      return out;
    }).join('\n');
    return html;
  }

  function buildResponsiveHtml(layers, fontCss = '') {
    const vis = layers.map((l, i) => ({ ...l, depth: l.z || 0, z: i + 1 })).filter((l) => !l.hidden);
    const out = layout(vis, BOARD, 2);
    return page('My Website', `  *, *::before, *::after { box-sizing: border-box; }
  body { margin: 0; background: #fff; overflow-x: hidden; }
  img, video, svg { max-width: 100%; }
  .wma-page { width: 100%; max-width: ${BOARD}px; margin: 0 auto; padding-bottom: 40px; }
  .wma-row { display: flex; flex-wrap: wrap; align-items: flex-start; row-gap: 16px; }
  .wma-item { position: relative; min-width: 0; max-width: 100%; }
  .wma-stack, .wma-box { position: relative; min-width: 0; max-width: 100%; }
  .wma-box > .wma-bg { position: absolute; inset: 0; }
  .wma-box > .wma-bg > * { width: 100% !important; height: 100% !important; }
  .wma-box > .wma-inner { position: relative; }
  .wma-stack > .wma-layer { position: absolute; }
  @media (max-width: 1024px) {
    .wma-page { padding-right: 16px; }
    .wma-row > .wma-col { flex: 1 1 var(--wma-basis) !important; }
    .wma-row > .wma-col { margin-left: 16px !important; }
  }
  @media (max-width: 700px) {
    .wma-page { padding: 0 12px 32px; }
    .wma-row > *, .wma-row > .wma-col { margin-left: 0 !important; }
    .wma-box > .wma-inner { padding: 0 20px; }
  }`, `<div class="wma-page">\n${out}\n</div>`, fontCss, vis.some(is3d));
  }

  window.WMAExport = { buildFixedHtml, buildResponsiveHtml };
})();
