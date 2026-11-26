import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { join } from 'node:path';

export const name = 'contract-stamp';
export const inject = ['webServer'];
export const ROUTE = '/contract-stamp';
const types = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.mjs': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.bcmap': 'application/octet-stream', '.pfb': 'application/octet-stream', '.ttf': 'font/ttf', '.wasm': 'application/wasm' };

export function createHandler(root = fileURLToPath(new URL('./assets/', import.meta.url))) {
  return async (req, res) => {
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Cache-Control', 'no-cache');
    if (!['GET', 'HEAD'].includes(req.method)) {
      res.setHeader('Allow', 'GET, HEAD'); res.writeHead(405).end(); return;
    }
    let path;
    try { path = decodeURIComponent(new URL(req.url, 'http://localhost').pathname); }
    catch { res.writeHead(400).end(); return; }
    if (path === ROUTE) { res.writeHead(302, { Location: `${ROUTE}/` }).end(); return; }
    if (!path.startsWith(`${ROUTE}/`)) { res.writeHead(404).end(); return; }
    const relative = path.slice(ROUTE.length + 1) || 'index.html';
    // Serve only shipped assets, never arbitrary Host paths or submitted files.
    if (!/^(?:index\.html|app\.js|style\.css|pdf\.worker\.mjs|(?:cmaps|standard_fonts|wasm)\/[a-zA-Z0-9_.-]+)$/.test(relative)) {
      res.writeHead(404).end(); return;
    }
    try {
      const body = await readFile(join(root, relative));
      const ext = relative.slice(relative.lastIndexOf('.'));
      res.setHeader('Content-Type', types[ext] || 'application/octet-stream');
      if (relative === 'index.html') {
        res.setHeader('Content-Security-Policy', "default-src 'self'; script-src 'self' 'wasm-unsafe-eval'; worker-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' blob: data:; font-src 'self' blob:; connect-src 'self'; frame-ancestors 'self'; base-uri 'self'; form-action 'none'");
        res.setHeader('Referrer-Policy', 'no-referrer');
      }
      res.writeHead(200).end(req.method === 'HEAD' ? undefined : body);
    } catch (error) { res.writeHead(error.code === 'ENOENT' ? 404 : 500).end(); }
  };
}

export function apply(ctx) {
  ctx.effect(() => ctx.webServer.register({ kind: 'prefix', path: ROUTE, handler: createHandler() }));
}
