// Website Maker Alpha — local server.
// Downloads websites into the "Templates" section and serves them back
// (scripts stripped, picker injected) so their elements can be copied.
const http = require('http');
const fs = require('fs');
const path = require('path');

const PORT = Number(process.env.PORT) || 3000;
const HOST = process.env.HOST || '127.0.0.1';
const ROOT = __dirname;
const PUBLIC = path.join(ROOT, 'public');
const DATA = path.join(ROOT, 'data', 'templates');
fs.mkdirSync(DATA, { recursive: true });

let playwright = null;
try { playwright = require('playwright'); } catch { /* optional: falls back to plain fetch */ }

const MIME = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8', '.png': 'image/png', '.json': 'application/json',
  '.svg': 'image/svg+xml', '.ico': 'image/x-icon',
};

function send(res, status, body, type = 'application/json') {
  res.writeHead(status, { 'Content-Type': type, 'Cache-Control': 'no-store' });
  res.end(typeof body === 'string' || Buffer.isBuffer(body) ? body : JSON.stringify(body));
}

function readBody(req) {
  return new Promise((resolve, reject) => {
    let data = '';
    req.on('data', (c) => { data += c; if (data.length > 1e6) req.destroy(); });
    req.on('end', () => { try { resolve(data ? JSON.parse(data) : {}); } catch (e) { reject(e); } });
    req.on('error', reject);
  });
}

// ---------- capture ----------
async function capture(url) {
  if (playwright) {
    const browser = await playwright.chromium.launch();
    try {
      const page = await browser.newPage({ viewport: { width: 1280, height: 800 } });
      try {
        await page.goto(url, { waitUntil: 'networkidle', timeout: 30000 });
      } catch {
        await page.goto(url, { waitUntil: 'load', timeout: 30000 });
      }
      // Scroll down so lazy-loaded images get their real src.
      await page.evaluate(async () => {
        for (let y = 0; y < document.body.scrollHeight && y < 20000; y += 700) {
          window.scrollTo(0, y);
          await new Promise((r) => setTimeout(r, 120));
        }
        window.scrollTo(0, 0);
      });
      await page.waitForTimeout(500);
      const thumb = await page.screenshot({ type: 'png' });
      return { html: await page.content(), finalUrl: page.url(), title: await page.title(), thumb };
    } finally {
      await browser.close();
    }
  }
  const res = await fetch(url, {
    redirect: 'follow',
    headers: { 'User-Agent': 'Mozilla/5.0 (WebsiteMakerAlpha)', Accept: 'text/html' },
  });
  if (!res.ok) throw new Error(`Site answered ${res.status}`);
  const html = await res.text();
  const title = (html.match(/<title[^>]*>([^<]*)<\/title>/i) || [])[1] || '';
  return { html, finalUrl: res.url, title: title.trim(), thumb: null };
}

function clean(html, baseUrl) {
  return html
    .replace(/<script\b[\s\S]*?<\/script>/gi, '')
    .replace(/<script\b[^>]*\/?>/gi, '')
    .replace(/<base\b[^>]*>/gi, '')
    .replace(/<meta[^>]+http-equiv=["']?(refresh|content-security-policy)[^>]*>/gi, '')
    .replace(/\son[a-z]+\s*=\s*("[^"]*"|'[^']*'|[^\s>]+)/gi, '')
    .replace(/(<head\b[^>]*>)/i, `$1<base href="${baseUrl.replace(/"/g, '&quot;')}">`);
}

// ---------- fonts ----------
// Collect every @font-face the page can use (linked CSS, @import, inline <style>).
// Font files are not downloaded here: /fonts/:id/:n fetches and caches them on
// first use, so a site with hundreds of subsets costs nothing until one is used.
const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0 Safari/537.36';

function absUrl(u, base) { try { return new URL(u, base).href; } catch { return null; } }

async function fetchText(url, referer) {
  try {
    const r = await fetch(url, { headers: { 'User-Agent': UA, Accept: 'text/css,*/*', Referer: referer }, signal: AbortSignal.timeout(10000) });
    return r.ok ? await r.text() : '';
  } catch { return ''; }
}

async function collectCss(html, pageUrl) {
  const sheets = []; // { css, base }
  const seen = new Set();
  async function load(url, depth) {
    if (!url || seen.has(url) || seen.size > 40) return;
    seen.add(url);
    const css = await fetchText(url, pageUrl);
    sheets.push({ css, base: url });
    if (depth < 2) await Promise.all(imports(css, url).map((u) => load(u, depth + 1)));
  }
  const imports = (css, base) => [...css.matchAll(/@import\s+(?:url\()?\s*['"]?([^'")\s;]+)/gi)].map((m) => absUrl(m[1], base)).filter(Boolean);

  const links = [...html.matchAll(/<link\b[^>]*>/gi)].map((m) => m[0])
    .filter((t) => /rel=["']?[^"'>]*stylesheet/i.test(t) || /as=["']?style/i.test(t))
    .map((t) => (t.match(/href=["']([^"']+)["']/i) || t.match(/href=([^\s>]+)/i) || [])[1])
    .filter(Boolean).map((h) => absUrl(h.replace(/&amp;/g, '&'), pageUrl));
  const inline = [...html.matchAll(/<style\b[^>]*>([\s\S]*?)<\/style>/gi)].map((m) => m[1]);
  inline.forEach((css) => sheets.push({ css, base: pageUrl }));
  await Promise.all([...links, ...inline.flatMap((css) => imports(css, pageUrl))].map((u) => load(u, 0)));
  return sheets;
}

const unquote = (s) => s.trim().replace(/^['"]|['"]$/g, '').trim();

async function extractFonts(html, pageUrl, id) {
  const faces = [];
  const seen = new Set();
  for (const { css, base } of await collectCss(html, pageUrl)) {
    for (const [block] of css.matchAll(/@font-face\s*\{[^}]*\}/gi)) {
      const get = (prop) => (block.match(new RegExp(`(?:^|[;{\\s])${prop}\\s*:\\s*([^;}]+)`, 'i')) || [])[1];
      const family = get('font-family');
      const src = get('src');
      if (!family || !src) continue;
      // First url() in src is the preferred format (normally woff2).
      const m = src.match(/url\(\s*['"]?([^'")]+)['"]?\s*\)(?:\s*format\(\s*['"]?([^'")]+)['"]?\s*\))?/i);
      if (!m) continue;
      const url = m[1].startsWith('data:') ? m[1] : absUrl(m[1], base);
      if (!url || seen.has(url + family)) continue;
      seen.add(url + family);
      const n = faces.length;
      const face = {
        family: unquote(family),
        weight: (get('font-weight') || '400').trim(),
        style: (get('font-style') || 'normal').trim(),
        unicodeRange: (get('unicode-range') || '').trim(),
        url,
        format: m[2] || '',
      };
      const srcOut = url.startsWith('data:') ? `url("${url}")` : `url("/fonts/${id}/${n}")${face.format ? ` format("${face.format}")` : ''}`;
      face.css = `@font-face{font-family:"${face.family.replace(/"/g, '')}";src:${srcOut};font-weight:${face.weight};font-style:${face.style};font-display:swap;${face.unicodeRange ? `unicode-range:${face.unicodeRange};` : ''}}`;
      faces.push(face);
      if (faces.length >= 400) return faces;
    }
  }
  return faces;
}

const FONT_MIME = { woff2: 'font/woff2', woff: 'font/woff', ttf: 'font/ttf', truetype: 'font/ttf', otf: 'font/otf', opentype: 'font/otf' };

async function serveFont(res, id, n, pageUrl) {
  const dir = path.join(DATA, id, 'fonts');
  const file = path.join(dir, `${n}.bin`);
  const typeFile = path.join(dir, `${n}.type`);
  if (!fs.existsSync(file)) {
    const faces = JSON.parse(fs.readFileSync(path.join(DATA, id, 'fonts.json'), 'utf8'));
    const face = faces[n];
    if (!face || face.url.startsWith('data:')) return send(res, 404, 'no font', 'text/plain');
    const r = await fetch(face.url, { headers: { 'User-Agent': UA, Referer: pageUrl, Origin: new URL(pageUrl).origin }, signal: AbortSignal.timeout(15000) });
    if (!r.ok) return send(res, 502, `font fetch ${r.status}`, 'text/plain');
    const buf = Buffer.from(await r.arrayBuffer());
    if (buf.length > 5e6) return send(res, 413, 'font too large', 'text/plain');
    const ext = (face.format || face.url.split('?')[0].split('.').pop() || '').toLowerCase();
    fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(file, buf);
    fs.writeFileSync(typeFile, FONT_MIME[ext] || 'font/woff2');
  }
  res.writeHead(200, { 'Content-Type': fs.readFileSync(typeFile, 'utf8'), 'Cache-Control': 'public, max-age=31536000' });
  res.end(fs.readFileSync(file));
}

function slug(s) {
  return s.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 40) || 'site';
}

async function addTemplate(rawUrl) {
  let url;
  try { url = new URL(/^https?:\/\//i.test(rawUrl) ? rawUrl : `https://${rawUrl}`); } catch { throw new Error('Invalid URL'); }
  if (!/^https?:$/.test(url.protocol)) throw new Error('Only http/https URLs');
  const { html, finalUrl, title, thumb } = await capture(url.href);
  let finalHost = url.hostname;
  try { finalHost = new URL(finalUrl).hostname; } catch {}
  const id = `${slug(finalHost)}-${Date.now().toString(36)}`;
  const dir = path.join(DATA, id);
  fs.mkdirSync(dir, { recursive: true });
  let out = clean(html, finalUrl);
  if (!/<base\b/i.test(out)) out = `<base href="${finalUrl}">` + out; // page without <head>
  fs.writeFileSync(path.join(dir, 'index.html'), out);
  if (thumb) fs.writeFileSync(path.join(dir, 'thumb.png'), thumb);
  const fonts = await extractFonts(html, finalUrl, id).catch(() => []);
  fs.writeFileSync(path.join(dir, 'fonts.json'), JSON.stringify(fonts));
  const meta = { id, url: finalUrl, host: finalHost, title: title || finalHost, hasThumb: !!thumb, fonts: fonts.length, createdAt: new Date().toISOString() };
  fs.writeFileSync(path.join(dir, 'meta.json'), JSON.stringify(meta, null, 2));
  return meta;
}

function listTemplates() {
  return fs.readdirSync(DATA)
    .map((id) => { try { return JSON.parse(fs.readFileSync(path.join(DATA, id, 'meta.json'), 'utf8')); } catch { return null; } })
    .filter(Boolean)
    .sort((a, b) => b.createdAt.localeCompare(a.createdAt));
}

const safeId = (id) => /^[a-z0-9-]+$/.test(id);

// ---------- routes ----------
const server = http.createServer(async (req, res) => {
  const { pathname } = new URL(req.url, 'http://x');
  try {
    if (pathname === '/api/templates' && req.method === 'GET') return send(res, 200, listTemplates());
    if (pathname === '/api/templates' && req.method === 'POST') {
      const { url } = await readBody(req);
      if (!url) return send(res, 400, { error: 'url required' });
      return send(res, 200, await addTemplate(String(url)));
    }
    let m = pathname.match(/^\/api\/templates\/([^/]+)$/);
    if (m && req.method === 'DELETE') {
      if (!safeId(m[1])) return send(res, 400, { error: 'bad id' });
      fs.rmSync(path.join(DATA, m[1]), { recursive: true, force: true });
      return send(res, 200, { ok: true });
    }
    m = pathname.match(/^\/fonts\/([^/]+)\/(\d+)$/);
    if (m && safeId(m[1])) {
      const meta = JSON.parse(fs.readFileSync(path.join(DATA, m[1], 'meta.json'), 'utf8'));
      return await serveFont(res, m[1], Number(m[2]), meta.url);
    }
    m = pathname.match(/^\/templates\/([^/]+)\/(view|thumb\.png|fonts\.json)$/);
    if (m && safeId(m[1])) {
      const dir = path.join(DATA, m[1]);
      if (m[2] === 'thumb.png') {
        if (!fs.existsSync(path.join(dir, 'thumb.png'))) return send(res, 404, 'no thumb', 'text/plain');
        return send(res, 200, fs.readFileSync(path.join(dir, 'thumb.png')), MIME['.png']);
      }
      const fontsFile = path.join(dir, 'fonts.json');
      const fonts = fs.existsSync(fontsFile) ? JSON.parse(fs.readFileSync(fontsFile, 'utf8')) : [];
      if (m[2] === 'fonts.json') return send(res, 200, fonts.map(({ url, ...f }) => f));
      let html = fs.readFileSync(path.join(dir, 'index.html'), 'utf8');
      // Absolute URL: <base> points at the original site, so a relative one would miss.
      const origin = `http://${req.headers.host}`;
      // The site's own font files usually refuse other origins (CORS); serve them through /fonts.
      const fontCss = fonts.map((f) => f.css.replace(/url\("\/fonts\//g, `url("${origin}/fonts/`)).join('');
      const picker = `<style>${fontCss}</style><script src="${origin}/picker.js"></script>`;
      html = /<\/body>/i.test(html) ? html.replace(/<\/body>(?![\s\S]*<\/body>)/i, `${picker}</body>`) : html + picker;
      return send(res, 200, html, MIME['.html']);
    }
    // static
    const file = path.normalize(path.join(PUBLIC, pathname === '/' ? 'index.html' : pathname));
    if (!file.startsWith(PUBLIC) || !fs.existsSync(file) || fs.statSync(file).isDirectory()) return send(res, 404, 'Not found', 'text/plain');
    return send(res, 200, fs.readFileSync(file), MIME[path.extname(file)] || 'application/octet-stream');
  } catch (err) {
    console.error(err);
    return send(res, 500, { error: err.message || String(err) });
  }
});

server.listen(PORT, HOST, () => {
  console.log(`Website Maker Alpha → http://${HOST}:${PORT}`);
  console.log(playwright ? 'Capture: Playwright (full render + thumbnails)' : 'Capture: plain fetch (install playwright for better results)');
});
