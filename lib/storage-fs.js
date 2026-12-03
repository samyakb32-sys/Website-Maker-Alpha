// Storage on this computer: files under data/ (used by `npm start`).
const fs = require('fs');
const path = require('path');

module.exports = function fsStorage(root) {
  fs.mkdirSync(root, { recursive: true });
  const file = (key) => {
    const f = path.normalize(path.join(root, key));
    if (!f.startsWith(root + path.sep)) throw new Error('bad key');
    return f;
  };
  return {
    async get(key) {
      const f = file(key);
      if (!fs.existsSync(f)) return null;
      const type = fs.existsSync(f + '.type') ? fs.readFileSync(f + '.type', 'utf8') : 'application/octet-stream';
      return { data: fs.readFileSync(f), type };
    },
    async put(key, data, type) {
      const f = file(key);
      fs.mkdirSync(path.dirname(f), { recursive: true });
      fs.writeFileSync(f, data);
      fs.writeFileSync(f + '.type', type);
    },
    async del(prefix) {
      fs.rmSync(file(prefix.replace(/\/$/, '')), { recursive: true, force: true });
    },
    // Names of the "folders" directly under prefix (e.g. template ids).
    async folders(prefix) {
      const d = file(prefix.replace(/\/$/, ''));
      return fs.existsSync(d) ? fs.readdirSync(d).filter((n) => fs.statSync(path.join(d, n)).isDirectory()) : [];
    },
  };
};
