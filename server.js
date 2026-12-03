// Website Maker Alpha — local server (`npm start`).
// Templates are kept in data/templates. The same code runs on Vercel through
// api/handler.js, with a Vercel Blob store instead of the data/ folder.
const http = require('http');
const fs = require('fs');
const path = require('path');
const { handle, send } = require('./lib/core');
const fsStorage = require('./lib/storage-fs');

const PORT = Number(process.env.PORT) || 3000;
const HOST = process.env.HOST || '127.0.0.1';
const PUBLIC = path.join(__dirname, 'public');
const store = fsStorage(path.join(__dirname, 'data'));

const MIME = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8', '.png': 'image/png', '.json': 'application/json',
  '.svg': 'image/svg+xml', '.ico': 'image/x-icon',
};

const server = http.createServer(async (req, res) => {
  const { pathname } = new URL(req.url, 'http://x');
  if (await handle(req, res, store, decodeURIComponent(pathname))) return;
  if (res.headersSent) return;
  const file = path.normalize(path.join(PUBLIC, pathname === '/' ? 'index.html' : pathname));
  if (!file.startsWith(PUBLIC) || !fs.existsSync(file) || fs.statSync(file).isDirectory()) return send(req, res, 404, 'Not found', 'text/plain');
  return send(req, res, 200, fs.readFileSync(file), MIME[path.extname(file)] || 'application/octet-stream');
});

server.listen(PORT, HOST, () => {
  let pw = false;
  try { require.resolve('playwright'); pw = true; } catch {}
  console.log(`Website Maker Alpha → http://${HOST}:${PORT}`);
  console.log(pw ? 'Capture: Playwright (full render + thumbnails)' : 'Capture: plain fetch (install playwright for better results)');
  if (process.env.APP_PASSWORD) console.log('Password login: on');
});
