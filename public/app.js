// Website Maker Alpha — editor
const $ = (s) => document.querySelector(s);
const uid = () => Math.random().toString(36).slice(2, 9);
const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

// ---------- state ----------
const STORE = 'wma:v1';
const state = { clipboard: [], layers: [], zoom: 1 };
try { Object.assign(state, JSON.parse(localStorage.getItem(STORE)) || {}); } catch {}
let selected = null;
let saveWarned = false;
function persist() {
  try { localStorage.setItem(STORE, JSON.stringify(state)); }
  catch { if (!saveWarned) { toast('Browser storage full: use 💾 Save to keep this project as a file.'); saveWarned = true; } }
}
// Every save() is an undo step (when clipboard or layers actually changed).
const undoStack = { past: [], future: [], cur: null };
const snap = () => JSON.stringify({ clipboard: state.clipboard, layers: state.layers });
function record() {
  const s = snap();
  if (s === undoStack.cur) return;
  if (undoStack.cur !== null) undoStack.past.push(undoStack.cur);
  if (undoStack.past.length > 100) undoStack.past.shift();
  undoStack.cur = s;
  undoStack.future = [];
  updateUndoButtons();
}
function save() { record(); persist(); }
function updateUndoButtons() {
  const u = document.getElementById('btnUndo'), r = document.getElementById('btnRedo');
  if (u) u.disabled = !undoStack.past.length;
  if (r) r.disabled = !undoStack.future.length;
}
function restore(s) {
  Object.assign(state, JSON.parse(s));
  undoStack.cur = s;
  selected = null;
  persist(); renderClips(); renderCanvas(); renderLayers(); renderInspector(); updateUndoButtons();
}
function undo() { if (!undoStack.past.length) return; stopEditing(); undoStack.future.push(undoStack.cur); restore(undoStack.past.pop()); }
function redo() { if (!undoStack.future.length) return; stopEditing(); undoStack.past.push(undoStack.cur); restore(undoStack.future.pop()); }

function toast(msg) {
  const t = $('#toast');
  t.textContent = msg; t.classList.add('show');
  clearTimeout(toast.t); toast.t = setTimeout(() => t.classList.remove('show'), 2400);
}

// Strip anything executable from HTML we did not write.
function sanitize(html) {
  const tpl = document.createElement('template');
  tpl.innerHTML = html;
  tpl.content.querySelectorAll('script,iframe,object,embed,meta,link[rel=import]').forEach((n) => n.remove());
  tpl.content.querySelectorAll('*').forEach((el) => {
    for (const a of [...el.attributes]) {
      if (/^on/i.test(a.name) || /^\s*javascript:/i.test(a.value)) el.removeAttribute(a.name);
    }
  });
  return tpl.innerHTML;
}

// ---------- fonts ----------
// Each clip/layer carries the @font-face rules it needs (font files served by /fonts/...).
function cleanFonts(list) {
  return (Array.isArray(list) ? list : []).filter((css) => typeof css === 'string' && /^@font-face\{[^{}<]*\}$/.test(css));
}
function syncFonts() {
  let el = document.getElementById('wma-fonts');
  if (!el) { el = document.createElement('style'); el.id = 'wma-fonts'; document.head.appendChild(el); }
  const all = new Set([...state.clipboard, ...state.layers].flatMap((x) => x.fonts || []));
  const css = [...all].join('\n');
  if (el.textContent !== css) el.textContent = css;
}
const layerFonts = () => [...new Set(state.layers.filter((l) => !l.hidden).flatMap((l) => l.fonts || []))];

// Exported file must work on its own: swap /fonts/... URLs for embedded data: URIs.
async function inlineFonts(css) {
  const urls = [...new Set([...css.matchAll(/url\("(\/fonts\/[^"]+)"\)/g)].map((m) => m[1]))];
  const map = {};
  await Promise.all(urls.map(async (u) => {
    try {
      const blob = await fetch(u).then((r) => { if (!r.ok) throw new Error(r.status); return r.blob(); });
      map[u] = await new Promise((res) => { const fr = new FileReader(); fr.onload = () => res(fr.result); fr.readAsDataURL(blob); });
    } catch { /* font unavailable: browser falls back to the next family */ }
  }));
  return css.replace(/url\("(\/fonts\/[^"]+)"\)/g, (all, u) => (map[u] ? `url("${map[u]}")` : all));
}

// ---------- tabs ----------
document.querySelectorAll('.tabs button').forEach((b) => b.addEventListener('click', () => showTab(b.dataset.tab)));
function showTab(name) {
  document.querySelectorAll('.tabs button').forEach((b) => b.classList.toggle('active', b.dataset.tab === name));
  document.querySelectorAll('.panel').forEach((p) => p.classList.toggle('hidden', p.id !== `tab-${name}`));
}

// ---------- templates ----------
async function loadTemplates() {
  const list = await fetch('/api/templates').then((r) => r.json()).catch(() => []);
  const box = $('#templateList');
  box.innerHTML = list.length ? '' : '<p class="hint">No templates yet. Paste a website URL above and press Download.</p>';
  for (const t of list) {
    const el = document.createElement('div');
    el.className = 'tpl';
    el.innerHTML = `
      <div class="thumb" ${t.hasThumb ? `style="background-image:url('/templates/${t.id}/thumb.png?v=${encodeURIComponent(t.createdAt)}')"` : ''}>${t.hasThumb ? '' : esc(t.host[0].toUpperCase())}</div>
      <div class="meta"><div>${esc(t.title)}</div><small>${esc(t.host)}${t.fonts === undefined ? ' · <b class="old">no fonts: ↻ refresh</b>' : ''}</small></div>
      <button class="ref" title="Download again (latest version + fonts)">↻</button>
      <button class="del" title="Delete template">✕</button>`;
    el.querySelector('.ref').addEventListener('click', async (e) => {
      e.stopPropagation();
      const btn = e.currentTarget;
      btn.disabled = true; btn.textContent = '…';
      const status = $('#addStatus');
      status.className = 'status'; status.textContent = `Downloading ${t.host} again…`;
      try {
        const r = await fetch(`/api/templates/${t.id}/refresh`, { method: 'POST' });
        const data = await r.json();
        if (!r.ok) throw new Error(data.error || 'Failed');
        status.textContent = `Refreshed “${data.title}” (${data.fonts} fonts)`;
        if ($('#viewerFrame').src.includes(`/templates/${t.id}/`)) openTemplate(data);
      } catch (err) {
        status.className = 'status err'; status.textContent = `Could not refresh: ${err.message}`;
      }
      loadTemplates();
    });
    el.addEventListener('click', () => openTemplate(t));
    el.querySelector('.del').addEventListener('click', async (e) => {
      e.stopPropagation();
      if (!confirm(`Delete template "${t.title}"?`)) return;
      await fetch(`/api/templates/${t.id}`, { method: 'DELETE' });
      loadTemplates();
    });
    box.appendChild(el);
  }
}

$('#addForm').addEventListener('submit', async (e) => {
  e.preventDefault();
  const url = $('#urlInput').value.trim();
  const btn = e.submitter || $('#addForm button');
  const status = $('#addStatus');
  btn.disabled = true; status.className = 'status'; status.textContent = `Downloading ${url}… (can take ~20s)`;
  try {
    const r = await fetch('/api/templates', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ url }) });
    const data = await r.json();
    if (!r.ok) throw new Error(data.error || 'Failed');
    status.textContent = `Saved “${data.title}”`;
    $('#urlInput').value = '';
    await loadTemplates();
    openTemplate(data);
  } catch (err) {
    status.className = 'status err'; status.textContent = `Could not download: ${err.message}`;
  } finally { btn.disabled = false; }
});

function openTemplate(t) {
  $('#viewer').classList.remove('hidden');
  $('#viewerTitle').textContent = t.host;
  $('#viewerFrame').src = `/templates/${t.id}/view`;
  fitZoom();
}
$('#viewerClose').addEventListener('click', () => { $('#viewer').classList.add('hidden'); $('#viewerFrame').src = 'about:blank'; fitZoom(); });

window.addEventListener('message', (e) => {
  if (e.origin !== location.origin || !e.data) return;
  if (e.data.type === 'wma:pick') {
    addClip(e.data.item);
    toast(`Copied “${e.data.item.name}” to clipboard`);
  }
  if (e.data.type === 'wma:dragging') document.body.classList.toggle('dragging-from-frame', e.data.on);
});

// ---------- clipboard ----------
function addClip(item) {
  state.clipboard.unshift({ id: uid(), name: item.name, html: sanitize(item.html), w: item.w, h: item.h, source: item.source || '', fonts: cleanFonts(item.fonts) });
  save(); renderClips();
}
function renderClips() {
  syncFonts();
  $('#clipCount').textContent = state.clipboard.length;
  const box = $('#clipList');
  box.innerHTML = state.clipboard.length ? '' : '<p class="hint">Empty.</p>';
  for (const c of state.clipboard) {
    const el = document.createElement('div');
    el.className = 'clip'; el.draggable = true;
    const scale = Math.min(1, 270 / c.w, 90 / c.h);
    el.innerHTML = `<div class="pv"><div style="width:${c.w}px;height:${c.h}px;transform:scale(${scale})">${c.html}</div></div>
      <div class="row"><span title="${esc(c.name)}">${esc(c.name)}</span><small>${esc(c.source)}</small><button class="x" title="Remove">✕</button></div>`;
    el.addEventListener('dragstart', (e) => { e.dataTransfer.setData('text/x-wma-clip', c.id); e.dataTransfer.effectAllowed = 'copy'; });
    el.addEventListener('dblclick', () => addLayer(c, 40, 40));
    el.querySelector('.x').addEventListener('click', () => { state.clipboard = state.clipboard.filter((x) => x.id !== c.id); save(); renderClips(); });
    box.appendChild(el);
  }
}

// ---------- canvas ----------
const canvas = $('#canvas');

function addLayer(src, x, y) {
  const layer = { id: uid(), name: src.name || 'Block', html: src.html, x: Math.round(x), y: Math.round(y), w: src.w || 300, h: src.h || 150, hidden: false, fonts: cleanFonts(src.fonts), z: src.z || 0, rx: src.rx || 0, ry: src.ry || 0, tilt: !!src.tilt };
  state.layers.push(layer);
  save(); renderCanvas(); select(layer.id); renderLayers();
  return layer;
}

function renderCanvas() {
  syncFonts();
  canvas.querySelectorAll('.item').forEach((n) => n.remove());
  $('#emptyHint').classList.toggle('hidden', state.layers.length > 0);
  let bottom = 900;
  state.layers.forEach((l, i) => {
    if (l.hidden) return;
    const el = document.createElement('div');
    el.className = 'item' + (l.id === selected ? ' sel' : '');
    el.dataset.id = l.id;
    el.dataset.index = i;
    Object.assign(el.style, { left: l.x + 'px', top: l.y + 'px', width: l.w + 'px', height: l.h + 'px', zIndex: i + 1 });
    el.innerHTML = `<div class="content">${l.html}</div><div class="label">${esc(l.name)}</div><div class="handle"></div>`;
    applyTransform(el, l);
    canvas.appendChild(el);
    bottom = Math.max(bottom, l.y + l.h + 200);
  });
  canvas.style.height = bottom + 'px';
  $('#layerCount').textContent = state.layers.length;
}

function select(id) {
  selected = id;
  canvas.querySelectorAll('.item').forEach((n) => n.classList.toggle('sel', n.dataset.id === id));
  document.querySelectorAll('#layerList li').forEach((n) => n.classList.toggle('sel', n.dataset.id === id));
  renderInspector();
}

// ---------- 3D ----------
const PERSPECTIVE = 1200;
const view = { on: false, rx: 55, rz: -30, spread: 60, k: 1 };
const has3d = (l) => !!(l.z || l.rx || l.ry || l.tilt);

function applyTransform(el, l) {
  const z = l.z || 0, rx = l.rx || 0, ry = l.ry || 0;
  if (view.on) {
    const lift = Number(el.dataset.index) * view.spread + z;
    el.style.transform = `translateZ(${lift}px) rotateX(${rx}deg) rotateY(${ry}deg)`;
  } else {
    // 2D editing shows rotation only, so the layout stays exactly as placed;
    // depth shows in the 3D view and in the exported page.
    el.style.transform = rx || ry ? `perspective(${PERSPECTIVE}px) rotateX(${rx}deg) rotateY(${ry}deg)` : '';
  }
}
function applyView() {
  document.body.classList.toggle('view3d', view.on);
  $('#btn3d').classList.toggle('active', view.on);
  $('#spreadWrap').classList.toggle('hidden', !view.on);
  // Fit the whole tilted board in the stage; mouse wheel changes view.k.
  const stage = $('#stage');
  const fit = Math.min(stage.clientWidth * 0.75 / (1280 * state.zoom), stage.clientHeight * 1.1 / (canvas.offsetHeight * state.zoom));
  canvas.style.transform = view.on ? `scale(${(fit * view.k).toFixed(3)}) rotateX(${view.rx}deg) rotateZ(${view.rz}deg)` : '';
  canvas.querySelectorAll('.item').forEach((el) => applyTransform(el, layerById(el.dataset.id)));
}
$('#btn3d').addEventListener('click', () => { stopEditing(); view.on = !view.on; applyView(); });
$('#stage').addEventListener('wheel', (e) => {
  if (!view.on) return;
  e.preventDefault();
  view.k = Math.max(0.3, Math.min(3, view.k * (e.deltaY < 0 ? 1.1 : 0.9)));
  applyView();
}, { passive: false });
$('#spread').addEventListener('input', (e) => { view.spread = Number(e.target.value); applyView(); });

// Orbit the 3D view by dragging empty space.
$('#stage').addEventListener('pointerdown', (e) => {
  if (!view.on || e.target.closest('.item')) return;
  const start = { x: e.clientX, y: e.clientY, rx: view.rx, rz: view.rz };
  const stage = $('#stage');
  stage.setPointerCapture(e.pointerId);
  const move = (ev) => {
    view.rz = start.rz + (ev.clientX - start.x) * 0.3;
    view.rx = Math.max(0, Math.min(80, start.rx - (ev.clientY - start.y) * 0.3));
    applyView();
  };
  const up = () => { stage.removeEventListener('pointermove', move); stage.removeEventListener('pointerup', up); };
  stage.addEventListener('pointermove', move);
  stage.addEventListener('pointerup', up);
});

// Inspector: 3D settings of the selected layer.
function renderInspector() {
  const l = selected && layerById(selected);
  $('#inspector').classList.toggle('hidden', !l);
  if (!l) return;
  $('#inspName').textContent = l.name;
  for (const k of ['z', 'rx', 'ry']) { $(`#insp-${k}`).value = l[k] || 0; $(`#insp-${k}-v`).textContent = l[k] || 0; }
  $('#insp-tilt').checked = !!l.tilt;
}
for (const k of ['z', 'rx', 'ry']) {
  $(`#insp-${k}`).addEventListener('input', (e) => {
    const l = layerById(selected);
    if (!l) return;
    l[k] = Number(e.target.value);
    $(`#insp-${k}-v`).textContent = l[k];
    const el = canvas.querySelector(`.item[data-id="${l.id}"]`);
    if (el) applyTransform(el, l);
    saveSoon();
    refreshTag(l);
  });
}
$('#insp-tilt').addEventListener('change', (e) => { const l = layerById(selected); if (l) { l.tilt = e.target.checked; save(); refreshTag(l); } });
$('#insp-reset').addEventListener('click', () => {
  const l = layerById(selected);
  if (!l) return;
  l.z = l.rx = l.ry = 0; l.tilt = false;
  save(); renderCanvas(); renderLayers(); renderInspector();
});
function refreshTag(l) {
  const li = document.querySelector(`#layerList li[data-id="${l.id}"]`);
  if (!li) return;
  const tag = li.querySelector('.tag3d');
  if (has3d(l) && !tag) li.querySelector('.del').insertAdjacentHTML('beforebegin', '<span class="tag3d" title="Has 3D settings">3D</span>');
  if (!has3d(l) && tag) tag.remove();
}
let saveTimer;
function saveSoon() { clearTimeout(saveTimer); saveTimer = setTimeout(save, 300); }
const layerById = (id) => state.layers.find((l) => l.id === id);

// Pointer coordinates → canvas coordinates (CSS zoom scales the rect).
function toCanvas(clientX, clientY) {
  const r = canvas.getBoundingClientRect();
  return { x: (clientX - r.left) / state.zoom, y: (clientY - r.top) / state.zoom };
}

// Move / resize with pointer events.
canvas.addEventListener('pointerdown', (e) => {
  const item = e.target.closest('.item');
  if (!item) { if (!view.on) select(null); stopEditing(); return; }
  if (item.classList.contains('editing')) return;
  stopEditing();
  const l = layerById(item.dataset.id);
  select(l.id);
  if (view.on) return; // 3D view is for looking and picking, not moving
  const resizing = e.target.classList.contains('handle');
  const start = { x: e.clientX, y: e.clientY, lx: l.x, ly: l.y, w: l.w, h: l.h };
  item.setPointerCapture(e.pointerId);
  const move = (ev) => {
    const dx = (ev.clientX - start.x) / state.zoom, dy = (ev.clientY - start.y) / state.zoom;
    if (resizing) {
      l.w = Math.max(20, Math.round(start.w + dx)); l.h = Math.max(10, Math.round(start.h + dy));
      item.style.width = l.w + 'px'; item.style.height = l.h + 'px';
    } else {
      l.x = Math.round(start.lx + dx); l.y = Math.round(start.ly + dy);
      if (!ev.shiftKey) { l.x = Math.round(l.x / 4) * 4; l.y = Math.round(l.y / 4) * 4; }
      item.style.left = l.x + 'px'; item.style.top = l.y + 'px';
    }
  };
  const up = () => { item.removeEventListener('pointermove', move); item.removeEventListener('pointerup', up); save(); renderCanvas(); };
  item.addEventListener('pointermove', move);
  item.addEventListener('pointerup', up);
});

// Double-click → edit text in place.
canvas.addEventListener('dblclick', (e) => {
  const item = e.target.closest('.item');
  if (!item || view.on) return;
  item.classList.add('editing');
  const c = item.querySelector('.content');
  c.contentEditable = 'true'; c.focus();
});
function stopEditing() {
  const item = canvas.querySelector('.item.editing');
  if (!item) return;
  const c = item.querySelector('.content');
  c.contentEditable = 'false'; item.classList.remove('editing');
  const l = layerById(item.dataset.id);
  if (l) { l.html = sanitize(c.innerHTML); save(); }
}

document.addEventListener('keydown', (e) => {
  if (e.target.closest('input,textarea,[contenteditable=true]')) { if (e.key === 'Escape') stopEditing(); return; }
  if (document.querySelector('dialog[open]')) return;
  const mod = e.ctrlKey || e.metaKey;
  if (mod && e.key.toLowerCase() === 'z') { e.preventDefault(); e.shiftKey ? redo() : undo(); return; }
  if (mod && e.key.toLowerCase() === 'y') { e.preventDefault(); redo(); return; }
  if (mod && e.key.toLowerCase() === 's') { e.preventDefault(); saveProject(); return; }
  const l = selected && layerById(selected);
  if (!l) return;
  if (e.key === 'Delete' || e.key === 'Backspace') { removeLayer(l.id); e.preventDefault(); }
  const step = e.shiftKey ? 10 : 1;
  const d = { ArrowLeft: [-step, 0], ArrowRight: [step, 0], ArrowUp: [0, -step], ArrowDown: [0, step] }[e.key];
  if (d) { l.x += d[0]; l.y += d[1]; e.preventDefault(); save(); renderCanvas(); }
  if ((e.ctrlKey || e.metaKey) && e.key === 'd') { e.preventDefault(); addLayer({ ...l }, l.x + 20, l.y + 20); }
});

function removeLayer(id) {
  state.layers = state.layers.filter((x) => x.id !== id);
  if (selected === id) selected = null;
  save(); renderCanvas(); renderLayers();
}

// Drop: from template iframe, from clipboard, or an image file.
canvas.addEventListener('dragover', (e) => { e.preventDefault(); e.dataTransfer.dropEffect = 'copy'; canvas.classList.add('dragover'); });
canvas.addEventListener('dragleave', () => canvas.classList.remove('dragover'));
canvas.addEventListener('drop', async (e) => {
  e.preventDefault();
  canvas.classList.remove('dragover');
  document.body.classList.remove('dragging-from-frame');
  const p = toCanvas(e.clientX, e.clientY);
  const fromFrame = e.dataTransfer.getData('text/x-wma');
  const clipId = e.dataTransfer.getData('text/x-wma-clip');
  if (fromFrame) {
    const item = JSON.parse(fromFrame);
    item.html = sanitize(item.html);
    addClip(item);
    addLayer(item, p.x - 20, p.y - 20);
  } else if (clipId) {
    const c = state.clipboard.find((x) => x.id === clipId);
    if (c) addLayer(c, p.x - 20, p.y - 20);
  } else if (e.dataTransfer.files[0] && e.dataTransfer.files[0].type.startsWith('image/')) {
    const { dataUrl, w, h } = await readImage(e.dataTransfer.files[0]);
    addLayer(imageLayer(dataUrl, w, h), p.x, p.y);
  }
});

// ---------- zoom ----------
function setZoom(z) {
  state.zoom = Math.min(2, Math.max(0.2, Math.round(z * 100) / 100));
  canvas.style.zoom = state.zoom;
  $('#zoomLabel').textContent = Math.round(state.zoom * 100) + '%';
  save();
}
function fitZoom() { requestAnimationFrame(() => setZoom(($('#stage').clientWidth - 48) / 1280)); }
$('#zoomIn').addEventListener('click', () => setZoom(state.zoom + 0.1));
$('#zoomOut').addEventListener('click', () => setZoom(state.zoom - 0.1));
$('#zoomFit').addEventListener('click', fitZoom);

// ---------- layers panel ----------
function renderLayers() {
  const ul = $('#layerList');
  ul.innerHTML = state.layers.length ? '' : '<p class="hint">No layers yet.</p>';
  [...state.layers].reverse().forEach((l) => {
    const li = document.createElement('li');
    li.dataset.id = l.id; li.draggable = true;
    li.className = (l.id === selected ? 'sel ' : '') + (l.hidden ? 'off' : '');
    const sc = Math.min(44 / l.w, 30 / l.h);
    li.innerHTML = `<button class="x eye" title="Show / hide">${l.hidden ? '◌' : '●'}</button><span class="mini"><span style="width:${l.w}px;height:${l.h}px;transform:scale(${sc})">${l.html}</span></span><span class="nm" title="${esc(l.name)}">${esc(l.name)}</span>${has3d(l) ? '<span class="tag3d" title="Has 3D settings">3D</span>' : ''}<button class="x del" title="Delete">✕</button>`;
    // Hover a row → highlight its element on the canvas (answers "which one is this?").
    li.addEventListener('mouseenter', () => canvas.querySelector(`.item[data-id="${l.id}"]`)?.classList.add('hl'));
    li.addEventListener('mouseleave', () => canvas.querySelector(`.item[data-id="${l.id}"]`)?.classList.remove('hl'));
    li.addEventListener('click', () => select(l.id));
    li.querySelector('.eye').addEventListener('click', (e) => { e.stopPropagation(); l.hidden = !l.hidden; save(); renderCanvas(); renderLayers(); });
    li.querySelector('.del').addEventListener('click', (e) => { e.stopPropagation(); removeLayer(l.id); });
    li.querySelector('.nm').addEventListener('dblclick', () => {
      const input = document.createElement('input');
      input.value = l.name;
      li.querySelector('.nm').replaceWith(input);
      input.focus(); input.select();
      const done = () => { l.name = input.value.trim() || l.name; save(); renderLayers(); renderCanvas(); };
      input.addEventListener('blur', done);
      input.addEventListener('keydown', (e) => { if (e.key === 'Enter') input.blur(); if (e.key === 'Escape') { input.value = l.name; input.blur(); } });
    });
    li.addEventListener('dragstart', (e) => e.dataTransfer.setData('text/x-wma-layer', l.id));
    li.addEventListener('dragover', (e) => { e.preventDefault(); li.classList.add('over'); });
    li.addEventListener('dragleave', () => li.classList.remove('over'));
    li.addEventListener('drop', (e) => {
      e.preventDefault(); li.classList.remove('over');
      const id = e.dataTransfer.getData('text/x-wma-layer');
      if (!id || id === l.id) return;
      const moving = layerById(id);
      state.layers = state.layers.filter((x) => x.id !== id);
      // Dropped "above" this row in the list = in front of it.
      state.layers.splice(state.layers.indexOf(l) + 1, 0, moving);
      save(); renderCanvas(); renderLayers();
    });
    ul.appendChild(li);
  });
}

// ---------- export ----------
const exportDlg = $('#exportDlg');
let previewWidth = 1280;
function currentExport(fontCss = layerFonts().join('\n')) {
  return $('#exportFixed').checked ? WMAExport.buildFixedHtml(state.layers, fontCss) : WMAExport.buildResponsiveHtml(state.layers, fontCss);
}
function refreshPreview() {
  const frame = $('#exportFrame');
  const wrap = frame.parentElement;
  // Wider than the dialog: render at true width and scale down so media queries see the real size.
  const avail = wrap.clientWidth - 24;
  const scale = Math.min(1, avail / previewWidth);
  frame.style.width = previewWidth + 'px';
  frame.style.height = (wrap.clientHeight - 24) / scale + 'px';
  frame.style.transform = `scale(${scale})`;
  frame.style.transformOrigin = 'top center';
  frame.srcdoc = currentExport();
}
function openExport() {
  if (!state.layers.some((l) => !l.hidden)) return toast('Canvas is empty');
  exportDlg.showModal();
  refreshPreview();
}
document.querySelectorAll('#deviceSeg button').forEach((b) => b.addEventListener('click', () => {
  document.querySelectorAll('#deviceSeg button').forEach((x) => x.classList.toggle('active', x === b));
  previewWidth = Number(b.dataset.w);
  refreshPreview();
}));
$('#exportFixed').addEventListener('change', refreshPreview);
$('#exportClose').addEventListener('click', () => exportDlg.close());
$('#exportDownload').addEventListener('click', async () => {
  const btn = $('#exportDownload');
  btn.disabled = true;
  const fonts = layerFonts();
  if (fonts.length) toast(`Embedding ${fonts.length} font file${fonts.length > 1 ? 's' : ''}…`);
  const html = currentExport(await inlineFonts(fonts.join('\n')));
  btn.disabled = false;
  const a = document.createElement('a');
  a.href = URL.createObjectURL(new Blob([html], { type: 'text/html' }));
  a.download = 'index.html';
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 1000);
  toast('index.html downloaded');
});
$('#btnExport').addEventListener('click', openExport);
$('#btnClear').addEventListener('click', () => {
  if (!state.layers.length || !confirm('Remove every layer from the canvas?')) return;
  state.layers = []; selected = null; save(); renderCanvas(); renderLayers();
});

// ---------- image → UI ----------
function readImage(file) {
  return new Promise((resolve, reject) => {
    const fr = new FileReader();
    fr.onload = () => {
      const img = new Image();
      img.onload = () => resolve({ dataUrl: fr.result, w: img.naturalWidth, h: img.naturalHeight, mime: file.type });
      img.onerror = reject;
      img.src = fr.result;
    };
    fr.onerror = reject;
    fr.readAsDataURL(file);
  });
}
function imageLayer(dataUrl, w, h) {
  const scale = Math.min(1, 1200 / w);
  return { name: 'Image: reference', html: `<img src="${dataUrl}" alt="" style="width:100%;height:100%;object-fit:contain;display:block">`, w: Math.round(w * scale), h: Math.round(h * scale) };
}

let pickedImage = null;
const imgDlg = $('#imageDlg');
$('#btnImage').addEventListener('click', () => { $('#imgStatus').textContent = ''; imgDlg.showModal(); });
async function setPicked(file) {
  if (!file || !file.type.startsWith('image/')) return;
  pickedImage = await readImage(file);
  $('#imgPreview').src = pickedImage.dataUrl;
  $('#imgPreview').hidden = false; $('#imgDropText').hidden = true;
}
$('#imgFile').addEventListener('change', (e) => setPicked(e.target.files[0]));
const drop = $('#imgDrop');
drop.addEventListener('dragover', (e) => { e.preventDefault(); drop.classList.add('over'); });
drop.addEventListener('dragleave', () => drop.classList.remove('over'));
drop.addEventListener('drop', (e) => { e.preventDefault(); drop.classList.remove('over'); setPicked(e.dataTransfer.files[0]); });

$('#imgAsIs').addEventListener('click', () => {
  if (!pickedImage) return toast('Choose an image first');
  addLayer(imageLayer(pickedImage.dataUrl, pickedImage.w, pickedImage.h), 40, 40);
  imgDlg.close();
});

$('#imgGen').addEventListener('click', async () => {
  if (!pickedImage) return toast('Choose an image first');
  const key = localStorage.getItem('wma:gemini-key');
  if (!key) { imgDlg.close(); $('#settingsDlg').showModal(); return toast('Add a Gemini API key first (or use “Add image to canvas”)'); }
  const model = localStorage.getItem('wma:gemini-model') || 'gemini-2.5-flash';
  const scope = 'wma-g' + uid();
  const prompt = `You convert UI images (screenshots, paintings or rough hand-drawn sketches) into clean, modern, production-quality HTML + CSS for a website.
Rules:
- Return ONLY code. No markdown fences, no explanations.
- Output exactly one <style> element followed by one root <div class="${scope}">…</div>.
- EVERY CSS selector must start with ".${scope}" so the styles cannot leak.
- No <script>, no external CSS frameworks. Google Fonts via @import inside the <style> is allowed.
- Layout width is 1200px. Use real-looking text instead of scribbles; use https://placehold.co images for pictures.
- Recreate the layout, hierarchy and colors from the image; improve spacing and polish where the sketch is rough.
${$('#imgPrompt').value.trim() ? 'Extra instructions from the user: ' + $('#imgPrompt').value.trim() : ''}`;
  const btn = $('#imgGen'), status = $('#imgStatus');
  btn.disabled = true; status.className = 'status'; status.textContent = `Asking ${model}…`;
  try {
    const r = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-goog-api-key': key },
      body: JSON.stringify({
        contents: [{ parts: [{ inline_data: { mime_type: pickedImage.mime, data: pickedImage.dataUrl.split(',')[1] } }, { text: prompt }] }],
        generationConfig: { temperature: 0.4 },
      }),
    });
    const data = await r.json();
    if (!r.ok) throw new Error(data.error?.message || `HTTP ${r.status}`);
    let html = (data.candidates?.[0]?.content?.parts || []).map((p) => p.text || '').join('');
    html = html.replace(/^\s*```[a-z]*\s*/i, '').replace(/```\s*$/, '').trim();
    if (!html) throw new Error('Empty answer from Gemini');
    html = sanitize(html);
    const h = measure(html, 1200);
    const item = { name: 'AI UI: ' + ($('#imgPrompt').value.trim().slice(0, 20) || 'from image'), html, w: 1200, h, source: 'gemini' };
    addClip(item);
    addLayer(item, 40, 40);
    imgDlg.close();
    toast('UI generated and added to canvas + clipboard');
  } catch (err) {
    status.className = 'status err'; status.textContent = 'Gemini error: ' + err.message;
  } finally { btn.disabled = false; }
});
function measure(html, width) {
  const probe = document.createElement('div');
  probe.style.cssText = `position:absolute;left:-99999px;top:0;width:${width}px`;
  probe.innerHTML = html;
  document.body.appendChild(probe);
  const h = probe.scrollHeight;
  probe.remove();
  return Math.max(100, h);
}

// ---------- settings ----------
$('#btnSettings').addEventListener('click', () => {
  $('#apiKey').value = localStorage.getItem('wma:gemini-key') || '';
  $('#apiModel').value = localStorage.getItem('wma:gemini-model') || '';
  $('#settingsDlg').showModal();
});
$('#saveSettings').addEventListener('click', () => {
  try {
    const k = $('#apiKey').value.trim(), m = $('#apiModel').value.trim();
    k ? localStorage.setItem('wma:gemini-key', k) : localStorage.removeItem('wma:gemini-key');
    m ? localStorage.setItem('wma:gemini-model', m) : localStorage.removeItem('wma:gemini-model');
    toast('Settings saved');
  } catch { toast('Could not save settings (browser storage blocked)'); }
});

// ---------- project file ----------
// Templates and font files stay on this computer's server; the project file keeps
// the canvas, clipboard and layer settings (copied HTML is self-contained).
function saveProject() {
  const data = { app: 'website-maker-alpha', version: 1, savedAt: new Date().toISOString(), layers: state.layers, clipboard: state.clipboard };
  const a = document.createElement('a');
  a.href = URL.createObjectURL(new Blob([JSON.stringify(data)], { type: 'application/json' }));
  a.download = `project-${new Date().toISOString().slice(0, 10)}.wma.json`;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 1000);
  toast('Project saved as a file');
}
const num = (v) => (Number.isFinite(Number(v)) ? Number(v) : 0);
function cleanItem(x) {
  return {
    id: typeof x.id === 'string' ? x.id : uid(),
    name: String(x.name || 'Block').slice(0, 120),
    html: sanitize(String(x.html || '')),
    w: Math.max(10, num(x.w) || 300), h: Math.max(10, num(x.h) || 150),
    source: String(x.source || ''),
    fonts: cleanFonts(x.fonts),
  };
}
async function openProject(file) {
  try {
    const data = JSON.parse(await file.text());
    if (data.app !== 'website-maker-alpha' || !Array.isArray(data.layers)) throw new Error('not a Website Maker Alpha project');
    if (state.layers.length && !confirm('Replace the current canvas with this project? (Ctrl+Z undoes it)')) return;
    state.layers = data.layers.map((l) => ({ ...cleanItem(l), x: num(l.x), y: num(l.y), hidden: !!l.hidden, z: num(l.z), rx: num(l.rx), ry: num(l.ry), tilt: !!l.tilt }));
    state.clipboard = (Array.isArray(data.clipboard) ? data.clipboard : []).map(cleanItem);
    selected = null;
    save(); renderClips(); renderCanvas(); renderLayers(); renderInspector();
    toast(`Opened project (${state.layers.length} layers)`);
  } catch (err) {
    toast('Could not open: ' + err.message);
  }
}
$('#btnSave').addEventListener('click', saveProject);
$('#btnOpen').addEventListener('click', () => $('#projectFile').click());
$('#projectFile').addEventListener('change', (e) => { if (e.target.files[0]) openProject(e.target.files[0]); e.target.value = ''; });
$('#btnUndo').addEventListener('click', undo);
$('#btnRedo').addEventListener('click', redo);

// ---------- login (online version) ----------
// The online server answers 401 until the password cookie is set; any such
// answer opens the login dialog, and a successful login reloads the templates.
const loginDlg = $('#loginDlg');
const nativeFetch = window.fetch.bind(window);
window.fetch = async (...args) => {
  const r = await nativeFetch(...args);
  const u = String(args[0] && args[0].url || args[0]);
  if (r.status === 401 && !/\/api\/login$/.test(u) && (u.startsWith('/') || u.startsWith(location.origin))) showLogin();
  return r;
};
function showLogin(msg) {
  $('#loginHint').textContent = msg || 'Enter the password to open your workspace.';
  if (!loginDlg.open) loginDlg.showModal();
  $('#loginPw').focus();
}
loginDlg.addEventListener('cancel', (e) => e.preventDefault()); // Esc can't skip it
$('#loginForm').addEventListener('submit', async (e) => {
  e.preventDefault();
  const st = $('#loginStatus');
  st.className = 'status'; st.textContent = 'Checking…';
  const r = await nativeFetch('/api/login', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ password: $('#loginPw').value }) });
  const j = await r.json().catch(() => ({}));
  if (!r.ok) { st.className = 'status err'; st.textContent = j.error || 'Login failed'; return; }
  st.textContent = '';
  $('#loginPw').value = '';
  loginDlg.close();
  $('#btnLogout').classList.remove('hidden');
  if (!$('#viewer').classList.contains('hidden')) $('#viewerFrame').src = $('#viewerFrame').src; // reload an open template
  loadTemplates();
});
$('#btnLogout').addEventListener('click', async () => {
  await nativeFetch('/api/logout', { method: 'POST' });
  $('#settingsDlg').close();
  $('#templateList').innerHTML = '';
  showLogin('Logged out.');
});
async function checkLogin() {
  const me = await nativeFetch('/api/me').then((r) => r.json()).catch(() => ({ auth: 'open' }));
  if (me.auth === 'ok') $('#btnLogout').classList.remove('hidden');
  if (me.auth === 'login') return showLogin();
  if (me.auth === 'misconfigured') {
    showLogin('This server has no password yet. Set APP_PASSWORD in the Vercel project settings (Environment Variables), then redeploy.');
    return;
  }
  loadTemplates();
}

// ---------- boot ----------
undoStack.cur = snap();
updateUndoButtons();
checkLogin();
renderInspector();
renderClips();
renderCanvas();
renderLayers();
canvas.style.zoom = state.zoom;
$('#zoomLabel').textContent = Math.round(state.zoom * 100) + '%';
if (state.zoom === 1) fitZoom();
