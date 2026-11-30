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
function save() {
  try { localStorage.setItem(STORE, JSON.stringify(state)); }
  catch { if (!saveWarned) { toast('Browser storage full: project will not survive a reload. Export it!'); saveWarned = true; } }
}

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
      <div class="thumb" ${t.hasThumb ? `style="background-image:url('/templates/${t.id}/thumb.png')"` : ''}>${t.hasThumb ? '' : esc(t.host[0].toUpperCase())}</div>
      <div class="meta"><div>${esc(t.title)}</div><small>${esc(t.host)}</small></div>
      <button class="del" title="Delete template">✕</button>`;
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
  const layer = { id: uid(), name: src.name || 'Block', html: src.html, x: Math.round(x), y: Math.round(y), w: src.w || 300, h: src.h || 150, hidden: false, fonts: cleanFonts(src.fonts) };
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
    Object.assign(el.style, { left: l.x + 'px', top: l.y + 'px', width: l.w + 'px', height: l.h + 'px', zIndex: i + 1 });
    el.innerHTML = `<div class="content">${l.html}</div><div class="label">${esc(l.name)}</div><div class="handle"></div>`;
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
}
const layerById = (id) => state.layers.find((l) => l.id === id);

// Pointer coordinates → canvas coordinates (CSS zoom scales the rect).
function toCanvas(clientX, clientY) {
  const r = canvas.getBoundingClientRect();
  return { x: (clientX - r.left) / state.zoom, y: (clientY - r.top) / state.zoom };
}

// Move / resize with pointer events.
canvas.addEventListener('pointerdown', (e) => {
  const item = e.target.closest('.item');
  if (!item) { select(null); stopEditing(); return; }
  if (item.classList.contains('editing')) return;
  stopEditing();
  const l = layerById(item.dataset.id);
  select(l.id);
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
  if (!item) return;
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
    li.innerHTML = `<button class="x eye" title="Show / hide">${l.hidden ? '◌' : '●'}</button><span class="nm" title="${esc(l.name)}">${esc(l.name)}</span><button class="x del" title="Delete">✕</button>`;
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

// ---------- boot ----------
loadTemplates();
renderClips();
renderCanvas();
renderLayers();
canvas.style.zoom = state.zoom;
$('#zoomLabel').textContent = Math.round(state.zoom * 100) + '%';
if (state.zoom === 1) fitZoom();
