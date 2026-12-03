// Vercel entry: every /api, /templates and /fonts request is rewritten here
// (see vercel.json) with the original path in ?__p=. Static files in public/
// are served by Vercel directly.
const { handle, send } = require('../lib/core');
const blobStorage = require('../lib/storage-blob');

let store;
module.exports = async (req, res) => {
  store = store || blobStorage();
  const url = new URL(req.url, 'http://x');
  const pathname = url.searchParams.get('__p') || url.pathname;
  if (!(await handle(req, res, store, pathname))) send(req, res, 404, { error: 'Not found' });
};
