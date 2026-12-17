// Tiny local dev server: serves /public and runs the real /api handlers against an
// embedded Postgres (PGlite). No Vercel account or database needed.
//   npm run dev:local     (then open http://localhost:3000)
process.env.LOCAL_DB = '1';

import http from 'node:http';
import { readFile } from 'node:fs/promises';
import { existsSync, statSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const publicDir = path.join(root, 'public');
process.env.LOCAL_SQL_MODULE = pathToFileURL(path.join(root, 'dev', 'localSql.js')).href; // read by api/_lib/db.js
const port = Number(process.env.PORT) || 3000;

const MIME = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8', '.svg': 'image/svg+xml', '.png': 'image/png',
  '.css': 'text/css; charset=utf-8', '.ico': 'image/x-icon'
};

async function readBody(req) {
  const chunks = [];
  for await (const c of req) chunks.push(c);
  const raw = Buffer.concat(chunks).toString('utf8');
  if (!raw) return undefined;
  try { return JSON.parse(raw); } catch { return raw; }
}

function wrap(res) {
  res.status = (code) => { res.statusCode = code; return res; };
  res.json = (obj) => {
    res.setHeader('Content-Type', 'application/json; charset=utf-8');
    res.setHeader('Cache-Control', 'no-store');
    res.end(JSON.stringify(obj));
    return res;
  };
  return res;
}

async function loadHandler(rel, query) {
  const mod = await import(pathToFileURL(path.join(root, rel)).href);
  return (req, res) => mod.default(Object.assign(req, { query }), res);
}

const server = http.createServer(async (req, res) => {
  wrap(res);
  const url = new URL(req.url, `http://${req.headers.host}`);
  try {
    if (url.pathname.startsWith('/api/')) {
      req.body = await readBody(req);
      let m;
      let handler;
      if (url.pathname === '/api/health') handler = await loadHandler('api/health.js', {});
      else if ((m = url.pathname.match(/^\/api\/trips\/([^/]+)\/expenses\/?$/)))
        handler = await loadHandler('api/trips/[tripId]/expenses.js', { tripId: decodeURIComponent(m[1]) });
      else if ((m = url.pathname.match(/^\/api\/trips\/([^/]+)\/requests\/?$/)))
        handler = await loadHandler('api/trips/[tripId]/requests.js', { tripId: decodeURIComponent(m[1]) });
      else if ((m = url.pathname.match(/^\/api\/trips\/([^/]+)\/auth\/?$/)))
        handler = await loadHandler('api/trips/[tripId]/auth.js', { tripId: decodeURIComponent(m[1]) });
      else if ((m = url.pathname.match(/^\/api\/trips\/([^/]+)\/?$/)))
        handler = await loadHandler('api/trips/[tripId].js', { tripId: decodeURIComponent(m[1]) });
      if (!handler) return res.status(404).json({ error: 'Not found' });
      return await handler(req, res);
    }
    let file = path.join(publicDir, decodeURIComponent(url.pathname));
    if (!file.startsWith(publicDir)) { res.statusCode = 403; return res.end('Forbidden'); }
    if (!existsSync(file) || statSync(file).isDirectory()) file = path.join(publicDir, 'index.html');
    res.setHeader('Content-Type', MIME[path.extname(file)] || 'application/octet-stream');
    if (path.basename(file) === 'sw.js') res.setHeader('Cache-Control', 'no-cache');
    res.end(await readFile(file));
  } catch (err) {
    console.error(err);
    if (!res.headersSent) res.status(500).json({ error: err.message });
  }
});

server.listen(port, () => console.log(`TripSplit dev server: http://localhost:${port}`));
