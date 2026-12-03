// Storage on Vercel: a private Vercel Blob store (needs BLOB_READ_WRITE_TOKEN,
// which Vercel adds when a Blob store is connected to the project).
const blob = require('@vercel/blob');

module.exports = function blobStorage() {
  return {
    async get(key) {
      const r = await blob.get(key, { access: 'private', useCache: false }).catch((e) => {
        if (e instanceof blob.BlobNotFoundError) return null;
        throw e;
      });
      if (!r || r.statusCode !== 200) return null;
      return { data: Buffer.from(await new Response(r.stream).arrayBuffer()), type: r.blob.contentType };
    },
    async put(key, data, type) {
      await blob.put(key, data, { access: 'private', contentType: type, addRandomSuffix: false, allowOverwrite: true, cacheControlMaxAge: 60 });
    },
    async del(prefix) {
      let cursor;
      do {
        const page = await blob.list({ prefix, cursor, limit: 1000 });
        if (page.blobs.length) await blob.del(page.blobs.map((b) => b.url));
        cursor = page.hasMore ? page.cursor : undefined;
      } while (cursor);
    },
    async folders(prefix) {
      const out = [];
      let cursor;
      do {
        const page = await blob.list({ prefix, cursor, mode: 'folded', limit: 1000 });
        out.push(...page.folders.map((f) => f.slice(prefix.length).replace(/\/$/, '')));
        cursor = page.hasMore ? page.cursor : undefined;
      } while (cursor);
      return out;
    },
  };
};
