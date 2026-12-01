import http from 'node:http';
import { once } from 'node:events';
import { readFile, readdir } from 'node:fs/promises';
import path from 'node:path';
import { siteScore } from './rules.ts';
import type { Outcome, Profile } from './types.ts';

// The live wall: one page, a JSON view of each run, the dummies' live.png. Nothing else under the root is served.
// Run and dummy ids are folder names (run.ts): a path segment outside [\w-] (« .. », « %2F ») matches no route.
const ID = /^[\w-]+$/;
const PAGE = new URL('./wall.html', import.meta.url);
const TRIES = 10; // the next ports tried when the first one is taken
// Only a page opened at 127.0.0.1 or localhost: a site rebinding its own name to 127.0.0.1 gets nothing.
const HOST = /^(127\.0\.0\.1|localhost)(:\d+)?$/;

const json = async (f: string) => JSON.parse(await readFile(f, 'utf8'));
const maybe = (f: string) => json(f).catch(() => null);

// Ids of the runs under root, the latest start first.
async function runs(root: string): Promise<string[]> {
  const ids = (await readdir(root).catch(() => [] as string[])).filter((id) => ID.test(id));
  const started = await Promise.all(ids.map(async (id) => [id, (await maybe(path.join(root, id, 'run.json')))?.startedAt] as const));
  return started.filter(([, t]) => typeof t === 'number').sort((a, b) => b[1] - a[1]).map(([id]) => id);
}

// A run as the wall reads it: its live.json per dummy (null before it is written), its score once finished.
async function run(root: string, id: string) {
  const dir = path.join(root, id), run = await json(path.join(dir, 'run.json'));
  const casting: Profile[] = await json(path.join(dir, 'casting.json'));
  const read = (p: Profile, f: string) => (ID.test(p.id) ? maybe(path.join(dir, p.id, f)) : null);
  const live = Object.fromEntries(await Promise.all(casting.map(async (p) => [p.id, await read(p, 'live.json')])));
  if (run.finishedAt === undefined) return { run, casting, live };
  const outcomes: Outcome[] = (await Promise.all(casting.map((p) => read(p, 'result.json')))).filter(Boolean);
  const kept = outcomes.filter((o) => o.reason !== 'bot_blocked'); // out of the score, as in the summary
  return { run, casting, live, summary: { site: siteScore(outcomes), ok: kept.filter((o) => o.status === 'success').length,
    total: kept.length } };
}

export async function startWall(root: string, port = 4319): Promise<{ url: string; close(): Promise<void> }> {
  const server = http.createServer(async (req, res) => {
    // The raw path: never folded, so « /files/a/../b » stays four segments and matches nothing.
    const p = (req.url ?? '').split('?')[0];
    let m: RegExpMatchArray | null, type = 'application/json; charset=utf-8', body: string | Buffer;
    try {
      if (req.method !== 'GET' || !HOST.test(req.headers.host ?? '')) throw new Error('refusé');
      if (p === '/') { type = 'text/html; charset=utf-8'; body = await readFile(PAGE); }
      else if (p === '/api/runs') body = JSON.stringify(await runs(root));
      else if ((m = p.match(/^\/api\/run\/([\w-]+)$/))) body = JSON.stringify(await run(root, m[1]));
      else if ((m = p.match(/^\/files\/([\w-]+)\/([\w-]+)\/live\.png$/))) {
        type = 'image/png'; body = await readFile(path.join(root, m[1], m[2], 'live.png'));
      } else throw new Error('introuvable');
    } catch { // a missing or half-made run is not found either
      res.writeHead(404, { 'content-type': 'text/plain; charset=utf-8' });
      return res.end('introuvable');
    }
    res.writeHead(200, { 'content-type': type, 'cache-control': 'no-store' });
    res.end(body);
  });
  for (let p = port; ; p++) {
    try {
      server.listen(p, '127.0.0.1');
      await once(server, 'listening'); // rejects on 'error'
      server.on('error', (e) => console.error('dummies mur :', e)); // a late accept error (EMFILE) must not kill the process
      return { url: `http://127.0.0.1:${p}`,
        close: () => new Promise<void>((done) => { server.close(() => done()); server.closeAllConnections(); }) };
    } catch (e) {
      if ((e as NodeJS.ErrnoException).code !== 'EADDRINUSE' || p >= port + TRIES) throw e;
    }
  }
}

// node src/wall.ts: the runs of ./.dummies, a finished one included.
if (import.meta.main) console.log(`mur : ${(await startWall('.dummies')).url}`);
