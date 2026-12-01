import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import http from 'node:http';
import { chromium } from 'playwright';
import { startWall } from '../src/wall.ts';
import type { Outcome, Profile } from '../src/types.ts';
import { profile } from './helpers.ts';

const PORT = 4360;
let root: string, wall: Awaited<ReturnType<typeof startWall>>;
const PNG = Buffer.from('89504e470d0a1a0a0000000d49484452', 'hex');
const outcome = (dummyId: string, over: Partial<Outcome>): Outcome =>
  ({ dummyId, status: 'success', easy: true, frustration: 0, simMs: 60000, steps: 2, score: 100, ...over });
const live = { status: 'success', url: 'http://x/', thought: '<img src=x onerror=alert(1)>', said: 'Tu as trouvé.', frustration: 10,
  actionsLeft: 6, simMs: 60000, n: 2, tap: { x: 10, y: 20 }, viewport: { w: 412, h: 839 }, outcome: outcome('a', {}) };
const put = (f: string, v: unknown) => { fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, typeof v === 'string' || Buffer.isBuffer(v) ? v : JSON.stringify(v)); };

// A raw request: fetch would fold « ../ » before sending it.
const get = (p: string, port = Number(new URL(wall.url).port)) => new Promise<{ status: number; headers: http.IncomingHttpHeaders; body: Buffer }>(
  (ok, no) => http.get({ host: '127.0.0.1', port, path: p }, (res) => {
    const chunks: Buffer[] = [];
    res.on('data', (c) => chunks.push(c)).on('end', () => ok({ status: res.statusCode!, headers: res.headers, body: Buffer.concat(chunks) }));
  }).on('error', no));
const json = async (p: string) => JSON.parse((await get(p)).body.toString());

before(async () => {
  root = fs.mkdtempSync(path.join(os.tmpdir(), 'dummies-wall-'));
  put(path.join(root, 'ancien', 'run.json'), { url: 'http://x/', startedAt: 1000, finishedAt: 5000, count: 2, errors: 0 });
  put(path.join(root, 'ancien', 'casting.json'), [profile({ id: 'a' }), profile({ id: 'b' })]);
  put(path.join(root, 'ancien', 'a', 'live.json'), live);
  put(path.join(root, 'ancien', 'a', 'live.png'), PNG);
  put(path.join(root, 'ancien', 'a', 'steps.jsonl'), '{}\n');
  put(path.join(root, 'ancien', 'a', 'result.json'), outcome('a', {}));
  put(path.join(root, 'ancien', 'b', 'result.json'), outcome('b', { status: 'gave_up', score: 0, reason: 'not_found' }));
  put(path.join(root, 'recent', 'run.json'), { url: 'http://x/', startedAt: 2000, count: 1 });
  put(path.join(root, 'recent', 'casting.json'), [profile({ id: 'c' })]);
  fs.mkdirSync(path.join(root, 'recent', 'c'));
  fs.mkdirSync(path.join(root, 'sans-run'));
  put(path.join(root, 'secret.txt'), 'secret');
  wall = await startWall(root, PORT);
});
after(async () => { await wall.close(); fs.rmSync(root, { recursive: true, force: true }); });

test('mur : la page, les tests du plus récent au plus ancien', async () => {
  assert.equal(wall.url, `http://127.0.0.1:${PORT}`);
  const page = await get('/');
  assert.equal(page.status, 200);
  assert.match(String(page.headers['content-type']), /^text\/html/);
  assert.match(page.body.toString(), /<title>/);
  assert.deepEqual(await json('/api/runs'), ['recent', 'ancien']);
});

test('mur : un test en cours, un test fini avec sa note', async () => {
  assert.deepEqual(await json('/api/run/recent'), { run: { url: 'http://x/', startedAt: 2000, count: 1 },
    casting: [profile({ id: 'c' })], live: { c: null } });
  const done = await json('/api/run/ancien');
  assert.deepEqual(done.live, { a: live, b: null });
  assert.deepEqual(done.summary, { site: 50, ok: 1, total: 2 });
  assert.equal(done.casting.length, 2);
});

test('mur : la capture, jamais en cache', async () => {
  const r = await get('/files/ancien/a/live.png');
  assert.equal(r.status, 200);
  assert.equal(r.headers['content-type'], 'image/png');
  assert.equal(r.headers['cache-control'], 'no-store');
  assert.deepEqual(r.body, PNG);
});

test('mur : rien d\'autre n\'est servi, aucune adresse forgée', async () => {
  for (const p of ['/api/run/../ancien', '/api/run/..%2Fancien', '/api/run/a.b', '/api/run/nope', '/api/run/sans-run',
    '/files/ancien/a/../../ancien/run.json', '/files/ancien/a/steps.jsonl', '/files/ancien/a/result.json',
    '/files/ancien/a%2F..%2Fb/live.png', '/files/..%2F..%2Fetc/a/live.png', '/files/ancien/b/live.png', '/files/ancien/a/live.png/x',
    '/secret.txt', '/ancien/run.json', '/ancien/casting.json', '/src/wall.ts', '/wall.html', '/api/runs/x', '/files/../../etc/passwd'])
    assert.equal((await get(p)).status, 404, p);
});

test('mur : port pris, il prend le suivant', async () => {
  const next = await startWall(root, PORT);
  try {
    assert.equal(next.url, `http://127.0.0.1:${PORT + 1}`);
    assert.deepEqual(await json('/api/runs'), ['recent', 'ancien']);
  } finally { await next.close(); }
});

test('mur : tout texte inséré comme du texte', () => {
  const html = fs.readFileSync(new URL('../src/wall.html', import.meta.url), 'utf8');
  assert.doesNotMatch(html, /innerHTML|outerHTML|insertAdjacentHTML|document\.write|\.html\(/);
  assert.doesNotMatch(html, /<(script|link)[^>]+(src|href)=["']?https?:/, 'aucune ressource du web');
});

test('erreur tardive du serveur : journalisée, jamais levée', async (t) => {
  let server!: http.Server;
  const create = http.createServer;
  t.mock.method(http, 'createServer', (...a: Parameters<typeof create>) => (server = create(...a)));
  const log = t.mock.method(console, 'error', () => {});
  const w = await startWall(root, PORT + 20);
  try {
    assert.doesNotThrow(() => server.emit('error', Object.assign(new Error('boum'), { code: 'EMFILE' })));
    assert.equal(log.mock.callCount(), 1);
  } finally { await w.close(); }
});

test('barre du haut : « en cours », pas « en route » (les cartes gardent EN ROUTE)', async () => {
  const page = (await get('/')).body.toString();
  assert.match(page, /<b id="road">0<\/b> en cours/);
  assert.doesNotMatch(page, /<\/b> en route/);
});

test('mur dans le navigateur : une ligne par but, qui est qui, derniers gestes, fin de visite ; un test d\'avant', async () => {
  const kind = { Appeler: 'call', 'Trouver les horaires': 'find', Envoyer: 'submit' } as const;
  const p = (id: string, label: keyof typeof kind, over: Partial<Profile> = {}) => profile({ id, goal: { kind: kind[label], label }, ...over });
  // The first goal in the casting is not the biggest: lanes go by size.
  const casting = [p('h1', 'Trouver les horaires'), p('c1', 'Appeler', { vision: 'low', group: 'Seniors' }), p('e1', 'Envoyer'),
    p('c2', 'Appeler', { dexterity: 'low' }), p('h2', 'Trouver les horaires'), p('c3', 'Appeler', { tech: 'low', stress: 2 })];
  const ends: Record<string, Partial<Outcome>> = { c1: { dialed: true }, c2: { status: 'gave_up', reason: 'not_found', score: 0 },
    c3: { status: 'gave_up', reason: 'too_complex', score: 0 }, h1: {}, h2: { status: 'gave_up', reason: 'no_trust', score: 0 }, e1: {} };
  put(path.join(root, 'mur-neuf', 'run.json'), { url: 'http://x/', startedAt: 3000, finishedAt: 9000, count: 6, errors: 0 });
  put(path.join(root, 'mur-neuf', 'casting.json'), [...casting, p('e2', 'Envoyer')]); // e2: no live.json, live is null
  for (const { id } of casting) {
    const o = outcome(id, ends[id]);
    put(path.join(root, 'mur-neuf', id, 'result.json'), o);
    put(path.join(root, 'mur-neuf', id, 'live.json'), { ...live, status: o.status, outcome: o,
      last: id === 'c1' ? [{ kind: 'tap', text: 'Appeler', accident: 'mis_tap' }] : [{ kind: 'down' }] });
  }
  // Written before Live.last and Outcome.dialed.
  put(path.join(root, 'mur-ancien', 'run.json'), { url: 'http://x/', startedAt: 500, finishedAt: 900, count: 1, errors: 0 });
  put(path.join(root, 'mur-ancien', 'casting.json'), [p('a', 'Appeler')]);
  put(path.join(root, 'mur-ancien', 'a', 'live.json'), live);
  put(path.join(root, 'mur-ancien', 'a', 'result.json'), outcome('a', {}));

  const browser = await chromium.launch();
  try {
    const page = await browser.newPage(), errors: Error[] = [];
    page.on('pageerror', (e) => errors.push(e));
    await page.goto(`${wall.url}/?run=mur-neuf`);
    await page.locator('.lane .ph').first().waitFor({ timeout: 5000 });
    assert.deepEqual(await page.locator('.lane h2').allTextContents(), ['Appeler', 'Trouver les horaires', 'Envoyer']);
    const call = page.locator('.lane').first();
    assert.equal(await call.locator('.rate').textContent(), '1/3');
    const [c1, c2] = [call.locator('.ph').nth(0), call.locator('.ph').nth(1)];
    assert.equal(await c1.locator('.grp').textContent(), 'SENIORS');
    assert.deepEqual(await c1.locator('.traits .hot').allTextContents(), ['vue faible']);
    assert.deepEqual(await c2.locator('.traits .hot').allTextContents(), ['doigts maladroits']);
    assert.match(String(await c2.locator('.state').textContent()), /^pas trouvé · /);
    assert.deepEqual(await call.locator('.ph').nth(2).locator('.traits span:not(.hot, .grp)').allTextContents(), ['peu à l\'aise', 'stressé']);
    assert.equal(await page.locator('.lane').nth(2).locator('.ph').nth(1).locator('.state').textContent(), 'EN ROUTE');
    const text = await page.locator('body').innerText();
    assert.match(text, /doigt glissé/);
    assert.match(text, /numéro composé à la main/);
    assert.doesNotMatch(text, /SON BUT/);

    await page.goto(`${wall.url}/?run=mur-ancien`);
    await page.locator('.lane .ph').first().waitFor({ timeout: 5000 });
    assert.match(await page.locator('body').innerText(), /appel lancé/);
    assert.deepEqual(errors, []);
  } finally { await browser.close(); }
});
