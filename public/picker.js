// Injected into every downloaded template. Hover highlights an element;
// click copies it to the clipboard; drag drops it straight onto the canvas.
// ↑ / ↓ select the parent / child of the highlighted element.
(() => {
  if (window.__wmaPicker) return;
  window.__wmaPicker = true;

  const box = document.createElement('div');
  const tag = document.createElement('div');
  box.style.cssText = 'position:fixed;pointer-events:none;z-index:2147483647;border:2px solid #6d5dfc;background:rgba(109,93,252,.12);border-radius:3px;transition:all .06s;display:none';
  tag.style.cssText = 'position:fixed;pointer-events:none;z-index:2147483647;background:#6d5dfc;color:#fff;font:600 11px/1.6 system-ui,sans-serif;padding:0 6px;border-radius:3px;display:none;white-space:nowrap';
  document.documentElement.append(box, tag);

  let target = null;
  const stack = []; // children walked up from, for ↓

  // ---- naming ----
  const KIND = { nav: 'Navbar', header: 'Header', footer: 'Footer', button: 'Button', a: 'Link', img: 'Image', picture: 'Image',
    h1: 'Heading', h2: 'Heading', h3: 'Heading', h4: 'Heading', h5: 'Heading', h6: 'Heading', p: 'Text', span: 'Text',
    ul: 'List', ol: 'List', li: 'List item', form: 'Form', input: 'Input', textarea: 'Input', section: 'Section',
    svg: 'Icon', video: 'Video', table: 'Table', aside: 'Sidebar', main: 'Main', article: 'Article', label: 'Label' };
  function nameOf(el) {
    const t = el.tagName.toLowerCase();
    const cls = (el.getAttribute('class') || '').toLowerCase();
    let kind = KIND[t] ||
      (/card/.test(cls) ? 'Card' : /btn|button/.test(cls) ? 'Button' : /hero/.test(cls) ? 'Hero' :
       /nav|menu/.test(cls) ? 'Navbar' : /grid/.test(cls) ? 'Grid' : 'Block');
    const head = el.querySelector && el.querySelector('h1,h2,h3,h4');
    const txt = (el.getAttribute('aria-label') || el.getAttribute('alt') || (head && head.textContent) || el.textContent || '')
      .replace(/\s+/g, ' ').trim().slice(0, 28);
    return txt ? `${kind}: ${txt}` : kind;
  }

  // ---- fonts ----
  // @font-face list the server extracted from this site (font files proxied via /fonts).
  let FACES = [];
  const tplId = (location.pathname.match(/^\/templates\/([^/]+)\//) || [])[1];
  if (tplId) fetch(`${location.origin}/templates/${tplId}/fonts.json`).then((r) => r.json()).then((f) => { FACES = f; }).catch(() => {});

  const norm = (f) => f.trim().replace(/^['"]|['"]$/g, '').trim().toLowerCase();
  function parseRange(r) {
    return r.split(',').map((part) => {
      const t = part.trim().replace(/^u\+/i, '');
      if (!t) return null;
      if (t.includes('?')) return [parseInt(t.replace(/\?/g, '0'), 16), parseInt(t.replace(/\?/g, 'F'), 16)];
      const [a, b] = t.split('-');
      return [parseInt(a, 16), parseInt(b || a, 16)];
    }).filter((x) => x && !isNaN(x[0]));
  }
  const weightRange = (w) => {
    const map = { normal: 400, bold: 700 };
    const nums = w.split(/\s+/).map((x) => map[x] || parseInt(x, 10)).filter((x) => !isNaN(x));
    return nums.length ? [nums[0], nums[nums.length - 1]] : [400, 400];
  };

  // Faces needed to render `root`: per family/weight/style actually used, and only
  // the unicode-range subsets that cover characters present in the text.
  function fontsFor(root) {
    if (!FACES.length) return [];
    const families = new Set(FACES.map((f) => f.family.toLowerCase()));
    const uses = new Map(); // "family|weight|style" -> Set(codepoints)
    const els = [root, ...root.querySelectorAll('*')];
    const use = (cs, text) => {
      if (!text.trim()) return;
      const fam = cs.fontFamily.split(',').map(norm).find((f) => families.has(f));
      if (!fam) return;
      const key = `${fam}|${parseInt(cs.fontWeight, 10) || 400}|${cs.fontStyle === 'normal' ? 'normal' : 'italic'}`;
      if (!uses.has(key)) uses.set(key, new Set());
      for (const ch of text) uses.get(key).add(ch.codePointAt(0));
    };
    for (const el of els) {
      const text = [...el.childNodes].filter((n) => n.nodeType === 3).map((n) => n.textContent).join('')
        + (el.matches('input,textarea,button') ? (el.value || el.placeholder || '') : '');
      use(getComputedStyle(el), text);
      // Icon fonts usually draw through ::before / ::after content.
      for (const which of ['::before', '::after']) {
        const pcs = getComputedStyle(el, which);
        const m = /^"(.*)"$/.exec(pcs.content || '');
        if (m) use(pcs, m[1]);
      }
    }
    const picked = new Set();
    for (const [key, chars] of uses) {
      const [fam, w, style] = key.split('|');
      const weight = Number(w);
      let faces = FACES.filter((f) => f.family.toLowerCase() === fam && (style === 'normal' ? f.style === 'normal' : f.style !== 'normal'));
      if (!faces.length) faces = FACES.filter((f) => f.family.toLowerCase() === fam);
      // Exact weight (or a variable-font range containing it), else the closest one.
      let match = faces.filter((f) => { const [a, b] = weightRange(f.weight); return weight >= a && weight <= b; });
      if (!match.length && faces.length) {
        const dist = (f) => Math.min(...weightRange(f.weight).map((x) => Math.abs(x - weight)));
        const best = Math.min(...faces.map(dist));
        match = faces.filter((f) => dist(f) === best);
      }
      for (const f of match) {
        if (!f.unicodeRange) { picked.add(f.css); continue; }
        const ranges = parseRange(f.unicodeRange);
        for (const cp of chars) if (ranges.some(([a, b]) => cp >= a && cp <= b)) { picked.add(f.css); break; }
      }
    }
    return [...picked];
  }

  // ---- style snapshot ----
  const SKIP = /^(-webkit-(?!text-fill|background-clip|line-clamp|box-orient)|transition|animation|will-change|inset-|margin-(block|inline)|padding-(block|inline)|border-(block|inline)|(min-|max-)?(inline|block)-size|scroll-|overscroll|cursor$|caret|outline)/;
  const ALWAYS = /^border-(top|right|bottom|left)-(width|style)$/;
  let defDoc = null;
  const defCache = {};
  function defaults(tagName) {
    if (defCache[tagName]) return defCache[tagName];
    if (!defDoc) {
      const f = document.createElement('iframe');
      f.style.cssText = 'position:absolute;width:0;height:0;border:0;visibility:hidden';
      document.documentElement.appendChild(f);
      defDoc = f.contentDocument;
      defDoc.open(); defDoc.write('<!doctype html><html><body></body></html>'); defDoc.close();
    }
    const el = defDoc.createElement(tagName);
    defDoc.body.appendChild(el);
    const cs = defDoc.defaultView.getComputedStyle(el);
    const out = {};
    for (let i = 0; i < cs.length; i++) out[cs[i]] = cs.getPropertyValue(cs[i]);
    el.remove();
    return (defCache[tagName] = out);
  }
  // Build the defaults frame now: creating it inside dragstart wipes the drag data.
  try { defaults('div'); } catch {}

  // ::before / ::after can't be inline styles, so each one becomes a rule in a
  // small <style> next to the copy, keyed by a per-copy unique data attribute.
  let pseudo = null; // { prefix, n, rules[] } while a snapshot is running
  function copyPseudo(src, dst) {
    for (const which of ['::before', '::after']) {
      const pcs = getComputedStyle(src, which);
      const content = pcs.getPropertyValue('content');
      if (!content || content === 'none' || content === 'normal') continue;
      const def = defaults('span');
      let s = `content:${content};`;
      for (let i = 0; i < pcs.length; i++) {
        const p = pcs[i];
        if (p === 'content' || SKIP.test(p)) continue;
        const v = pcs.getPropertyValue(p);
        if (v !== def[p] || ALWAYS.test(p)) s += `${p}:${v};`;
      }
      let key = dst.getAttribute('data-wma-p');
      if (!key) { key = `${pseudo.prefix}-${pseudo.n++}`; dst.setAttribute('data-wma-p', key); }
      pseudo.rules.push(`[data-wma-p="${key}"]${which}{${s}}`);
    }
  }

  function inlineStyles(src, dst) {
    if (src.nodeType !== 1) return;
    if (pseudo && src.tagName !== 'svg' && !(src instanceof SVGElement)) copyPseudo(src, dst);
    const cs = getComputedStyle(src);
    const def = defaults(src.tagName.toLowerCase());
    let s = '';
    for (let i = 0; i < cs.length; i++) {
      const p = cs[i];
      if (SKIP.test(p)) continue;
      const v = cs.getPropertyValue(p);
      // Border widths/styles always travel together, else "solid + 0px" loses its 0px.
      if (v !== def[p] || ALWAYS.test(p)) s += `${p}:${v};`;
    }
    dst.setAttribute('style', s);
    dst.removeAttribute('class');
    dst.removeAttribute('id');
    if (src.tagName === 'svg') return; // keep svg internals as authored
    for (let i = 0; i < src.children.length; i++) inlineStyles(src.children[i], dst.children[i]);
  }
  function absolutize(root) {
    root.querySelectorAll('picture source').forEach((s) => s.remove());
    const imgs = root.tagName === 'IMG' ? [root] : root.querySelectorAll('img');
    imgs.forEach((img) => { img.removeAttribute('srcset'); img.removeAttribute('sizes'); img.removeAttribute('loading'); });
    root.querySelectorAll('[href]').forEach((a) => { try { a.setAttribute('href', new URL(a.getAttribute('href'), document.baseURI).href); } catch {} });
  }
  function snapshot(el) {
    const clone = el.cloneNode(true);
    clone.removeAttribute('draggable');
    pseudo = { prefix: 'p' + Math.random().toString(36).slice(2, 8), n: 0, rules: [] };
    try { inlineStyles(el, clone); } finally { var pseudoCss = pseudo.rules.join(''); pseudo = null; }
    // real image sources (cloneNode copies attributes, currentSrc is the resolved one)
    const srcImgs = el.tagName === 'IMG' ? [el] : [...el.querySelectorAll('img')];
    const dstImgs = clone.tagName === 'IMG' ? [clone] : [...clone.querySelectorAll('img')];
    srcImgs.forEach((img, i) => { if (dstImgs[i]) dstImgs[i].setAttribute('src', img.currentSrc || img.src); });
    absolutize(clone);
    const r = el.getBoundingClientRect();
    clone.style.position = 'relative';
    clone.style.left = clone.style.top = clone.style.right = clone.style.bottom = 'auto';
    clone.style.margin = '0';
    clone.style.width = '100%';
    clone.style.height = '100%';
    clone.style.boxSizing = 'border-box';
    return {
      name: nameOf(el),
      html: clone.outerHTML + (pseudoCss ? `<style>${pseudoCss.replace(/<\//g, '<\\/')}</style>` : ''),
      w: Math.max(20, Math.round(r.width)),
      h: Math.max(10, Math.round(r.height)),
      source: (() => { try { return new URL(document.baseURI).hostname; } catch { return ''; } })(),
      fonts: fontsFor(el),
    };
  }

  // ---- highlight ----
  function show(el) {
    if (target && target !== el) target.removeAttribute('draggable');
    target = el;
    if (!el) { box.style.display = tag.style.display = 'none'; return; }
    el.setAttribute('draggable', 'true');
    const r = el.getBoundingClientRect();
    Object.assign(box.style, { display: 'block', left: r.left + 'px', top: r.top + 'px', width: r.width + 'px', height: r.height + 'px' });
    tag.textContent = `${nameOf(el)} · ${Math.round(r.width)}×${Math.round(r.height)}`;
    Object.assign(tag.style, { display: 'block', left: Math.max(0, r.left) + 'px', top: Math.max(0, r.top - 20) + 'px' });
  }

  const valid = (el) => el && el.nodeType === 1 && el !== box && el !== tag && el !== document.documentElement && el !== document.body;
  document.addEventListener('mouseover', (e) => {
    let el = e.target;
    if (el.closest && el.closest('svg') && el.tagName !== 'svg') el = el.closest('svg');
    if (valid(el)) { stack.length = 0; show(el); }
  }, true);
  document.addEventListener('scroll', () => target && show(target), true);
  document.addEventListener('keydown', (e) => {
    if (!target) return;
    if (e.key === 'ArrowUp' && valid(target.parentElement)) { e.preventDefault(); stack.push(target); show(target.parentElement); }
    if (e.key === 'ArrowDown' && stack.length) { e.preventDefault(); show(stack.pop()); }
  }, true);

  // Click → clipboard. Block navigation and form submits.
  document.addEventListener('click', (e) => {
    e.preventDefault(); e.stopPropagation();
    if (!target) return;
    parent.postMessage({ type: 'wma:pick', item: snapshot(target) }, '*');
    box.style.background = 'rgba(34,197,94,.25)';
    setTimeout(() => (box.style.background = 'rgba(109,93,252,.12)'), 300);
  }, true);
  document.addEventListener('submit', (e) => e.preventDefault(), true);

  // Drag → canvas (same origin as the editor, so the parent reads the data).
  document.addEventListener('dragstart', (e) => {
    if (!target) return;
    let item;
    try { item = snapshot(target); } catch (err) { console.error('WMA snapshot failed', err); return; }
    e.dataTransfer.setData('text/x-wma', JSON.stringify(item));
    e.dataTransfer.effectAllowed = 'copy';
    parent.postMessage({ type: 'wma:dragging', on: true }, '*');
  }, true);
  document.addEventListener('dragend', () => parent.postMessage({ type: 'wma:dragging', on: false }, '*'), true);
})();
