// Website Maker Alpha — shared server logic.
// Used by server.js (your computer, files in data/) and api/handler.js
// (Vercel, files in a private Vercel Blob store). Downloads websites into the
// "Templates" section and serves them back (scripts stripped, picker injected).
const crypto = require('crypto');
const dns = require('dns').promises;
const net = require('net');
const zlib = require('zlib');

const ON_VERCEL = !!process.env.VERCEL;
const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0 Safari/537.36';

// ---------- http helpers ----------
function send(req, res, status, body, type = 'application/json', extra = {}) {
  let data = typeof body === 'string' || Buffer.isBuffer(body) ? body : JSON.stringify(body);
  const headers = { 'Content-Type': type, 'Cache-Control': 'no-store', ...extra };
  // Big pages are gzipped (Vercel functions may answer at most 4.5 MB).
  if (Buffer.byteLength(data) > 64 * 1024 && /\bgzip\b/.test(req.headers['accept-encoding'] || '') && !/^(image|font)\//.test(type)) {
    data = zlib.gzipSync(data);
    headers['Content-Encoding'] = 'gzip';
    headers.Vary = 'Accept-Encoding';
  }
  res.writeHead(status, headers);
  res.end(data);
  return true;
}

async function readBody(req) {
  if (req.body !== undefined) return typeof req.body === 'string' ? JSON.parse(req.body || '{}') : req.body || {}; // Vercel pre-parses
  return new Promise((resolve, reject) => {
    let data = '';
    req.on('data', (c) => { data += c; if (data.length > 1e6) req.destroy(); });
    req.on('end', () => { try { resolve(data ? JSON.parse(data) : {}); } catch (e) { reject(e); } });
    req.on('error', reject);
  });
}

function originOf(req) {
  const proto = (req.headers['x-forwarded-proto'] || '').split(',')[0] || (req.socket && req.socket.encrypted ? 'https' : 'http');
  return `${proto}://${req.headers['x-forwarded-host'] || req.headers.host}`;
}

// ---------- password ----------
// Online, everything except the static page needs a login. The cookie holds an
// HMAC of the password, so changing APP_PASSWORD logs everyone out.
const COOKIE = 'wma_auth';
const password = () => process.env.APP_PASSWORD || '';
const tokenFor = (pw) => crypto.createHmac('sha256', pw).update('website-maker-alpha:v1').digest('hex');
const sameText = (a, b) => {
  const x = crypto.createHash('sha256').update(String(a)).digest();
  const y = crypto.createHash('sha256').update(String(b)).digest();
  return crypto.timingSafeEqual(x, y);
};
function cookies(req) {
  return Object.fromEntries((req.headers.cookie || '').split(';').map((c) => c.trim().split('=')).filter((p) => p[0]).map(([k, ...v]) => [k, decodeURIComponent(v.join('='))]));
}
function authState(req) {
  const pw = password();
  if (!pw) return ON_VERCEL ? 'misconfigured' : 'open'; // local use needs no password
  return cookies(req)[COOKIE] && sameText(cookies(req)[COOKIE], tokenFor(pw)) ? 'ok' : 'login';
}

// ---------- browser ----------
// Vercel: @sparticuz/chromium (a Chrome built for serverless) + playwright-core.
// Your computer: the full `playwright` package if installed, else plain fetch.
async function launchBrowser() {
  if (ON_VERCEL) {
    const chromium = (await import('@sparticuz/chromium')).default;
    const { chromium: pw } = require('playwright-core');
    return pw.launch({ args: chromium.args, executablePath: await chromium.executablePath(), headless: true });
  }
  let playwright;
  try { playwright = require('playwright'); } catch { return null; }
  return playwright.chromium.launch();
}

async function capture(url) {
  const browser = await launchBrowser().catch((e) => { console.error('browser failed, using fetch:', e.message); return null; });
  if (browser) {
    try {
      const page = await browser.newPage({ viewport: { width: 1280, height: 800 } });
      await page.goto(url, { waitUntil: 'domcontentloaded', timeout: 25000 });
      await page.waitForLoadState('networkidle', { timeout: 8000 }).catch(() => {});
      // Scroll down so lazy-loaded images get their real src.
      await page.evaluate(async () => {
        for (let y = 0; y < document.body.scrollHeight && y < 15000; y += 700) {
          window.scrollTo(0, y);
          await new Promise((r) => setTimeout(r, 100));
        }
        window.scrollTo(0, 0);
      });
      await page.waitForTimeout(400);
      const thumb = await page.screenshot({ type: 'png' });
      return { html: await page.content(), finalUrl: page.url(), title: await page.title(), thumb };
    } finally {
      await browser.close();
    }
  }
  const res = await fetch(url, { redirect: 'follow', headers: { 'User-Agent': UA, Accept: 'text/html' }, signal: AbortSignal.timeout(20000) });
  if (!res.ok) throw new Error(`Site answered ${res.status}`);
  const html = await res.text();
  const title = (html.match(/<title[^>]*>([^<]*)<\/title>/i) || [])[1] || '';
  return { html, finalUrl: res.url, title: title.trim(), thumb: null };
}

function clean(html, baseUrl) {
  let out = html
    .replace(/<script\b[\s\S]*?<\/script>/gi, '')
    .replace(/<script\b[^>]*\/?>/gi, '')
    .replace(/<base\b[^>]*>/gi, '')
    .replace(/<meta[^>]+http-equiv=["']?(refresh|content-security-policy)[^>]*>/gi, '')
    .replace(/\son[a-z]+\s*=\s*("[^"]*"|'[^']*'|[^\s>]+)/gi, '')
    .replace(/(<head\b[^>]*>)/i, `$1<base href="${baseUrl.replace(/"/g, '&quot;')}">`);
  if (!/<base\b/i.test(out)) out = `<base href="${baseUrl.replace(/"/g, '&quot;')}">` + out; // page without <head>
  return out;
}

// ---------- public addresses only ----------
// Refuse localhost, LAN and other private addresses, so a pasted URL can't make
// the server read things on your own machine or network.
function isPrivateIp(ip) {
  if (net.isIPv4(ip)) {
    const [a, b] = ip.split('.').map(Number);
    return a === 10 || a === 127 || a === 0 || (a === 169 && b === 254) || (a === 172 && b >= 16 && b <= 31) ||
      (a === 192 && b === 168) || (a === 100 && b >= 64 && b <= 127) || a >= 224;
  }
  const v = ip.toLowerCase();
  if (v.startsWith('::ffff:')) return isPrivateIp(v.slice(7));
  return v === '::1' || v === '::' || v.startsWith('fc') || v.startsWith('fd') || v.startsWith('fe80');
}
async function assertPublic(url) {
  const host = url.hostname.replace(/^\[|\]$/g, '');
  if (/^localhost$/i.test(host) || /\.local$/i.test(host)) throw new Error('Local addresses are not allowed');
  const addrs = net.isIP(host) ? [{ address: host }] : await dns.lookup(host, { all: true }).catch(() => { throw new Error(`Cannot find ${host}`); });
  if (addrs.some((a) => isPrivateIp(a.address))) throw new Error('Private network addresses are not allowed');
}

// ---------- fonts ----------
// Collect every @font-face the page can use (linked CSS, @import, inline <style>).
// Font files are not downloaded here: /fonts/:id/:n fetches and caches them on
// first use, so a site with hundreds of subsets costs nothing until one is used.
function absUrl(u, base) { try { return new URL(u, base).href; } catch { return null; } }

async function fetchText(url, referer) {
  try {
    await assertPublic(new URL(url));
    const r = await fetch(url, { headers: { 'User-Agent': UA, Accept: 'text/css,*/*', Referer: referer }, signal: AbortSignal.timeout(10000) });
    return r.ok ? await r.text() : '';
  } catch { return ''; }
}

async function collectCss(html, pageUrl) {
  const sheets = []; // { css, base }
  const seen = new Set();
  const imports = (css, base) => [...css.matchAll(/@import\s+(?:url\()?\s*['"]?([^'")\s;]+)/gi)].map((m) => absUrl(m[1], base)).filter(Boolean);
  async function load(url, depth) {
    if (!url || seen.has(url) || seen.size > 40) return;
    seen.add(url);
    const css = await fetchText(url, pageUrl);
    sheets.push({ css, base: url });
    if (depth < 2) await Promise.all(imports(css, url).map((u) => load(u, depth + 1)));
  }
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

// ---------- templates ----------
const slug = (s) => s.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 40) || 'site';
const safeId = (id) => /^[a-z0-9-]+$/.test(id);
const key = (id, file) => `templates/${id}/${file}`;
const readJson = async (store, k) => { const f = await store.get(k); return f ? JSON.parse(f.data.toString('utf8')) : null; };

async function addTemplate(store, rawUrl, existingId) {
  let url;
  try { url = new URL(/^https?:\/\//i.test(rawUrl) ? rawUrl : `https://${rawUrl}`); } catch { throw new Error('Invalid URL'); }
  if (!/^https?:$/.test(url.protocol)) throw new Error('Only http/https URLs');
  await assertPublic(url);
  const { html, finalUrl, title, thumb } = await capture(url.href);
  let finalHost = url.hostname;
  try { finalHost = new URL(finalUrl).hostname; } catch {}
  const id = existingId || `${slug(finalHost)}-${Date.now().toString(36)}`;
  if (existingId) await store.del(`templates/${id}/`); // refresh: start clean (old fonts cache, thumb)
  const fonts = await extractFonts(html, finalUrl, id).catch(() => []);
  const meta = { id, url: finalUrl, host: finalHost, title: title || finalHost, hasThumb: !!thumb, fonts: fonts.length, createdAt: new Date().toISOString() };
  await Promise.all([
    store.put(key(id, 'index.html'), clean(html, finalUrl), 'text/html; charset=utf-8'),
    thumb && store.put(key(id, 'thumb.png'), thumb, 'image/png'),
    store.put(key(id, 'fonts.json'), JSON.stringify(fonts), 'application/json'),
  ]);
  await store.put(key(id, 'meta.json'), JSON.stringify(meta, null, 2), 'application/json'); // last: marks the template complete
  return meta;
}

async function listTemplates(store) {
  const ids = (await store.folders('templates/')).filter(safeId);
  const metas = await Promise.all(ids.map((id) => readJson(store, key(id, 'meta.json')).catch(() => null)));
  return metas.filter(Boolean).sort((a, b) => b.createdAt.localeCompare(a.createdAt));
}

async function serveFont(req, res, store, id, n) {
  const k = key(id, `fonts/${n}`);
  let file = await store.get(k);
  if (!file) {
    const [faces, meta] = await Promise.all([readJson(store, key(id, 'fonts.json')), readJson(store, key(id, 'meta.json'))]);
    const face = faces && faces[n];
    if (!face || !meta || face.url.startsWith('data:')) return send(req, res, 404, 'no font', 'text/plain');
    try { await assertPublic(new URL(face.url)); } catch (e) { return send(req, res, 403, e.message, 'text/plain'); }
    const r = await fetch(face.url, { headers: { 'User-Agent': UA, Referer: meta.url, Origin: new URL(meta.url).origin }, signal: AbortSignal.timeout(15000) });
    if (!r.ok) return send(req, res, 502, `font fetch ${r.status}`, 'text/plain');
    const data = Buffer.from(await r.arrayBuffer());
    if (data.length > 5e6) return send(req, res, 413, 'font too large', 'text/plain');
    const ext = (face.format || face.url.split('?')[0].split('.').pop() || '').toLowerCase().replace(/-variations$/, '');
    file = { data, type: FONT_MIME[ext] || 'font/woff2' };
    await store.put(k, data, file.type);
  }
  return send(req, res, 200, file.data, file.type, { 'Cache-Control': 'private, max-age=31536000' });
}

// ---------- routes ----------
// Returns false when the path is not an app route (the caller serves static files).
async function handle(req, res, store, pathname) {
  const isApp = /^\/(api|templates|fonts)\//.test(pathname);
  if (!isApp) return false;
  try {
    // Login endpoints work without a session.
    if (pathname === '/api/me') return send(req, res, 200, { auth: authState(req), online: ON_VERCEL });
    if (pathname === '/api/login' && req.method === 'POST') {
      const pw = password();
      if (!pw) return send(req, res, 400, { error: ON_VERCEL ? 'APP_PASSWORD is not set on the server' : 'No password needed' });
      const body = await readBody(req);
      if (!sameText(body.password || '', pw)) {
        await new Promise((r) => setTimeout(r, 800)); // slow down guessing
        return send(req, res, 401, { error: 'Wrong password' });
      }
      const secure = originOf(req).startsWith('https') ? '; Secure' : '';
      return send(req, res, 200, { ok: true }, 'application/json', { 'Set-Cookie': `${COOKIE}=${tokenFor(pw)}; Path=/; HttpOnly; SameSite=Lax; Max-Age=2592000${secure}` });
    }
    if (pathname === '/api/logout' && req.method === 'POST') {
      return send(req, res, 200, { ok: true }, 'application/json', { 'Set-Cookie': `${COOKIE}=; Path=/; HttpOnly; SameSite=Lax; Max-Age=0` });
    }
    const auth = authState(req);
    if (auth === 'misconfigured') return send(req, res, 503, { error: 'Set APP_PASSWORD in the Vercel project settings, then redeploy.' });
    if (auth === 'login') return send(req, res, 401, { error: 'Login required' });

    if (pathname === '/api/templates' && req.method === 'GET') return send(req, res, 200, await listTemplates(store));
    if (pathname === '/api/templates' && req.method === 'POST') {
      const { url } = await readBody(req);
      if (!url) return send(req, res, 400, { error: 'url required' });
      return send(req, res, 200, await addTemplate(store, String(url)));
    }
    let m = pathname.match(/^\/api\/templates\/([^/]+)\/refresh$/);
    if (m && req.method === 'POST') {
      const old = safeId(m[1]) && await readJson(store, key(m[1], 'meta.json'));
      if (!old) return send(req, res, 404, { error: 'no such template' });
      return send(req, res, 200, await addTemplate(store, old.url, m[1]));
    }
    m = pathname.match(/^\/api\/templates\/([^/]+)$/);
    if (m && req.method === 'DELETE') {
      if (!safeId(m[1])) return send(req, res, 400, { error: 'bad id' });
      await store.del(`templates/${m[1]}/`);
      return send(req, res, 200, { ok: true });
    }
    m = pathname.match(/^\/fonts\/([^/]+)\/(\d+)$/);
    if (m && safeId(m[1])) return await serveFont(req, res, store, m[1], Number(m[2]));

    m = pathname.match(/^\/templates\/([^/]+)\/(view|thumb\.png|fonts\.json)$/);
    if (m && safeId(m[1])) {
      const id = m[1];
      if (m[2] === 'thumb.png') {
        const f = await store.get(key(id, 'thumb.png'));
        return f ? send(req, res, 200, f.data, 'image/png', { 'Cache-Control': 'private, max-age=60' }) : send(req, res, 404, 'no thumb', 'text/plain');
      }
      const fonts = (await readJson(store, key(id, 'fonts.json'))) || [];
      if (m[2] === 'fonts.json') return send(req, res, 200, fonts.map(({ url, ...f }) => f));
      const page = await store.get(key(id, 'index.html'));
      if (!page) return send(req, res, 404, 'no such template', 'text/plain');
      let html = page.data.toString('utf8');
      // Absolute URLs: <base> points at the original site, so relative ones would miss.
      const origin = originOf(req);
      // The site's own font files usually refuse other origins (CORS); serve them through /fonts.
      const fontCss = fonts.map((f) => f.css.replace(/url\("\/fonts\//g, `url("${origin}/fonts/`)).join('');
      const picker = `<style>${fontCss}</style><script src="${origin}/picker.js"></script>`;
      html = /<\/body>/i.test(html) ? html.replace(/<\/body>(?![\s\S]*<\/body>)/i, `${picker}</body>`) : html + picker;
      return send(req, res, 200, html, 'text/html; charset=utf-8');
    }
    return send(req, res, 404, { error: 'Not found' });
  } catch (err) {
    console.error(err);
    return send(req, res, 500, { error: err.message || String(err) });
  }
}

module.exports = { handle, send, ON_VERCEL };
