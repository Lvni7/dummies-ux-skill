import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import { extname, join, normalize } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = fileURLToPath(new URL('./garage-bidon/', import.meta.url));
const TYPES: Record<string, string> = {
  '.html': 'text/html; charset=utf-8', '.css': 'text/css', '.js': 'text/javascript',
  '.svg': 'image/svg+xml', '.pdf': 'application/pdf',
};

export function startBench(port = 4173): Promise<{ url: string; close(): Promise<void> }> {
  const server = createServer(async (req, res) => {
    const path = new URL(req.url ?? '/', 'http://x').pathname;
    if (path === '/forever') return; // ne répond jamais
    if (path === '/bot') {
      res.setHeader('content-type', 'text/html; charset=utf-8');
      return res.end('<!doctype html><title>Just a moment...</title><h1>Just a moment...</h1>');
    }
    if (req.method === 'POST') {
      res.setHeader('content-type', 'text/html; charset=utf-8');
      return res.end('<!doctype html><meta charset="utf-8"><title>Garage Bidon</title><h1>Demande reçue</h1><a href="/">Accueil</a>');
    }
    if (path === '/hero.svg') await new Promise((r) => setTimeout(r, 2500));
    try {
      const file = join(ROOT, normalize(path === '/' ? '/index.html' : path));
      if (!file.startsWith(ROOT)) throw new Error('hors racine');
      const body = await readFile(file);
      res.setHeader('content-type', TYPES[extname(file)] ?? 'application/octet-stream');
      res.end(body);
    } catch {
      res.statusCode = 404;
      res.end('Page introuvable');
    }
  });
  return new Promise((resolve) => server.listen(port, '127.0.0.1', () => resolve({
    url: `http://127.0.0.1:${port}`,
    close: () => new Promise<void>((done) => { server.close(() => done()); server.closeAllConnections(); }),
  })));
}

if (import.meta.main) console.log((await startBench()).url);
