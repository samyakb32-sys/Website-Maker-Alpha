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
  const meta = { id, url: finalUrl, host: finalHost, title: title || finalHost, hasThumb: !!thumb, createdAt: new Date().toISOString() };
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
    m = pathname.match(/^\/templates\/([^/]+)\/(view|thumb\.png)$/);
    if (m && safeId(m[1])) {
      const dir = path.join(DATA, m[1]);
      if (m[2] === 'thumb.png') {
        if (!fs.existsSync(path.join(dir, 'thumb.png'))) return send(res, 404, 'no thumb', 'text/plain');
        return send(res, 200, fs.readFileSync(path.join(dir, 'thumb.png')), MIME['.png']);
      }
      let html = fs.readFileSync(path.join(dir, 'index.html'), 'utf8');
      // Absolute URL: <base> points at the original site, so a relative one would miss.
      const picker = `<script src="http://${req.headers.host}/picker.js"></script>`;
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
