import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:net';
import type { AddressInfo } from 'node:net';
import { startBench } from '../bench/serve.ts';
import { Fleet } from '../src/fleet.ts';
import { profile } from './helpers.ts';

let bench: Awaited<ReturnType<typeof startBench>>, fleet: Fleet, url: string;
before(async () => {
  bench = await startBench(4181); url = bench.url;
  fleet = new Fleet({ headless: true }); await fleet.start();
});
after(async () => { await fleet.close(); await bench.close(); });

const pngWidth = (b: Buffer) => b.readUInt32BE(16);
const pngHeight = (b: Buffer) => b.readUInt32BE(20);

test('mobile : capture à la taille de l\'écran, icônes et blocages', async () => {
  const v = await fleet.open(profile({ id: 'a', os: 'android' }), url);
  assert.equal(pngWidth(v.shot!), 412);
  assert.ok(v.elements.some(e => e.label === '[icône]'));
  assert.ok(fleet.blocked('a').some(u => u.includes('googletagmanager.com')));
  assert.ok(v.flags.includes('overlay'));
});
test('senior : texte trop petit ; vision basse : capture floutée', async () => {
  const s = await fleet.open(profile({ id: 'b', age: 70, vision: 'low' }), url);
  const n = await fleet.open(profile({ id: 'c' }), url);
  assert.ok(s.flags.includes('tiny_text')); assert.notDeepEqual(s.shot, n.shot);
});
test('lecteur d\'écran : pas de capture, contrôles sans nom', async () => {
  const v = await fleet.open(profile({ id: 'd', vision: 'screenreader' }), url);
  assert.equal(v.shot, undefined); assert.ok(v.text!.length > 0);
  assert.ok(v.elements.some(e => e.label === '')); assert.ok(v.flags.includes('unnamed_control'));
  assert.ok(!v.flags.includes('overlay') && !v.flags.includes('tiny_text'), 'ni bandeau ni petit texte pour l\'oreille');
  assert.equal(v.words, v.text!.match(/\S+/g)!.length, 'les mots entendus');
});
test('réseau lent, page infinie, mur anti-robots', { timeout: 40000 }, async () => {
  const e = await fleet.open(profile({ id: 'e', network: 'slow4g' }), url);
  assert.ok(e.loadMs > 3000, `slow4g loadMs = ${e.loadMs}`);
  const f = await fleet.open(profile({ id: 'f' }), url + '/forever');
  assert.ok(f.loadMs >= 15000);
  assert.equal((await fleet.open(profile({ id: 'g' }), url + '/bot')).botWall, true);
});
test('Pixel 7 et iPhone 14 : « Prendre RDV » sous le bandeau cookies au premier écran', async () => {
  for (const [id, os] of [['h', 'android'], ['i', 'ios']] as const) {
    const v = await fleet.open(profile({ id, os }), url);
    const vh = pngHeight(v.shot!), rdv = v.elements.find(e => e.label === 'Prendre RDV')!;
    assert.ok(v.flags.includes('overlay'));
    assert.ok(rdv.box.y >= vh * 0.7 && rdv.box.y + rdv.box.h <= vh, `${os} : RDV ${JSON.stringify(rdv.box)} hors du bandeau (y ≥ ${vh * 0.7})`);
    assert.ok(!(await fleet.visibleText(id)).includes('Prendre RDV'), `${os} : RDV pas couvert`);
  }
});
test('rendez-vous : champs et « Confirmer » d\'au moins 48 px (la page témoin n\'est pas un piège)', async () => {
  for (const [id, os] of [['rdv-a', 'android'], ['rdv-i', 'ios']] as const) {
    const v = await fleet.open(profile({ id, os }), url + '/rendez-vous.html'), banner = pngHeight(v.shot!) * 0.7;
    const form = v.elements.filter(e => e.kind === 'input' || e.label === 'Confirmer');
    assert.equal(form.length, 4);
    assert.ok(form.some(e => e.label === '[date : Date souhaitée]'), 'le champ date est reconnu');
    for (const e of form) assert.ok(e.box.h >= 48 && e.box.w >= 48 && e.box.y + e.box.h <= banner,
      `${os} ${e.label} ${JSON.stringify(e.box)}, bandeau à ${banner}`);
  }
});
test('regarder : texte de l\'écran seul, numéro en texte tapable, ids réattribués ; ordinateur', async () => {
  await fleet.open(profile({ id: 'k' }), url);
  const t = await fleet.visibleText('k');
  assert.ok(t.includes('Garage Bidon') && !t.includes('Mentions légales'));
  const v = await fleet.look('k');
  assert.deepEqual(v.elements.map(e => e.id), v.elements.map((_, i) => 'e' + (i + 1)));
  assert.ok(v.elements.some(e => e.kind === 'other' && e.label === '01 23 45 67 89'));
  const desk = await fleet.open(profile({ id: 'l', device: 'desktop', os: 'windows' }), url);
  assert.equal(pngWidth(desk.shot!), 1366);
});

// Throwaway pages as data: URLs (nothing added to the bench); srcdoc keeps the challenge frames offline.
const html = (body: string, title = 'Test') => 'data:text/html;charset=utf-8,' + encodeURIComponent(
  `<!doctype html><meta name="viewport" content="width=device-width, initial-scale=1"><title>${title}</title><body style="margin:0">${body}`);
const frame = (src: string, style = 'width:300px;height:300px') => `<iframe src="${src}" srcdoc="défi" style="border:0;${style}"></iframe>`;

// The full Chromium paints its own UI (date fields, validation bubbles) in --lang on Linux and Windows, in the system
// language on macOS: what is checked here is the browser itself (it has the PDF viewer the headless shell lacks) and the
// page's French locale, never this computer's language.
test('navigateur complet, en français', async () => {
  await fleet.open(profile({ id: 'fr' }), html('<p>Bonjour</p>'));
  const page = (fleet as any).dummies.get('fr').page;
  assert.equal(await page.evaluate(() => navigator.pdfViewerEnabled), true, 'le Chromium complet, pas la coquille sans écran');
  assert.deepEqual(await page.evaluate(() => [navigator.language, new Date(2026, 11, 15).toLocaleDateString()]), ['fr-FR', '15/12/2026']);
});
test('mur anti-robots : défi visible oui ; badge invisible, cadre caché, case à cocher, hors écran, Turnstile, page normale non', async () => {
  const notWalls = [
    frame('https://www.google.com/recaptcha/api2/anchor?k=x&size=invisible', 'width:256px;height:60px;position:fixed;right:0;bottom:0'),
    `<div style="visibility:hidden;position:absolute;top:-10000px">${frame('https://www.google.com/recaptcha/api2/bframe?k=x')}</div>`,
    frame('https://www.google.com/recaptcha/api2/anchor?k=x'),
    frame('https://newassets.hcaptcha.com/captcha/v1/x/static/hcaptcha.html#frame=challenge', 'display:none'),
    '<div style="height:3000px"></div>' + frame('https://www.google.com/recaptcha/enterprise/bframe?k=x'),
  ];
  assert.equal((await fleet.open(profile({ id: 'w0' }), html('<p>Formulaire</p>' + notWalls.join('')))).botWall, false);
  const contact = '<h1>Contact</h1><form><label>Nom <input name="nom"></label>'
    + frame('https://challenges.cloudflare.com/cdn-cgi/challenge-platform/turnstile/if/x', 'width:300px;height:65px')
    + '<button>Envoyer</button></form>';
  assert.equal((await fleet.open(profile({ id: 'w01' }), html(contact))).botWall, false, 'Turnstile dans un formulaire');
  const hero = '<p>Un instant de détente pour votre voiture : vidange, freins, pneus et climatisation, '
    + 'notre équipe de mécaniciens passionnés vous accueille du lundi au samedi dans notre atelier '.repeat(3) + '</p>';
  assert.equal((await fleet.open(profile({ id: 'w00' }), html(hero))).botWall, false, '« Un instant » dans une page normale');
  const shop = html('<h1>Bienvenue</h1><p>Soins du visage, épilation, manucure. Prenez rendez-vous en ligne.</p>',
    'Un instant beauté - Institut à Lyon');
  assert.equal((await fleet.open(profile({ id: 'w02' }), shop)).botWall, false, '« Un instant » dans le titre d\'une boutique');
  const slogan = html('<h1>Un instant pour vous</h1><p>Soins du visage et du corps à Lyon.</p><a href="/rdv">Réserver</a>',
    'Institut Lumière');
  assert.equal((await fleet.open(profile({ id: 'w03' }), slogan)).botWall, false, '« Un instant » en slogan d\'une page courte');
  const walls = [
    html(frame('https://www.google.com/recaptcha/api2/bframe?k=x')),
    html(frame('https://newassets.hcaptcha.com/captcha/v1/x/static/hcaptcha.html#frame=challenge')),
    html('<form id="challenge-form"></form>'),
    html('<h1>Verify you are human</h1><p>Cochez la case pour continuer.</p>'),
    html('<p>Vérification en cours</p>', 'Un instant…'),
    html('<p>Vérification en cours</p>', 'Attention requise ! | Cloudflare'),
  ];
  for (const [i, u] of walls.entries()) assert.equal((await fleet.open(profile({ id: 'w' + (i + 1) }), u)).botWall, true, `mur ${i + 1}`);
});
test('shadow DOM ouvert : bandeau, bouton et texte visibles, ce qu\'il couvre caché', async () => {
  const v = await fleet.open(profile({ id: 's' }), html(`<p>Bienvenue au garage</p>
    <p style="position:absolute;bottom:10px">Caché dessous</p><div id="h"></div><script>
    document.getElementById('h').attachShadow({ mode: 'open' }).innerHTML = '<div style="position:fixed;left:0;right:0;'
      + 'bottom:0;height:40vh;background:#eee"><p>Nous utilisons des cookies</p><button>Tout accepter</button></div>';
  </script>`));
  assert.ok(v.flags.includes('overlay'));
  assert.ok(v.elements.some(e => e.kind === 'button' && e.label === 'Tout accepter'));
  const t = await fleet.visibleText('s');
  assert.ok(t.includes('Bienvenue au garage') && t.includes('Nous utilisons des cookies') && !t.includes('Caché dessous'), t);
});
test('WebSocket : bloqué, jamais connecté au serveur', async () => {
  let hits = 0;
  const srv = createServer((s) => { hits++; s.destroy(); });
  await new Promise<void>((r) => srv.listen(0, '127.0.0.1', r));
  const port = (srv.address() as AddressInfo).port;
  try {
    await fleet.open(profile({ id: 'ws' }), html(`<script>new WebSocket('ws://127.0.0.1:${port}/live')</script>`));
    for (let i = 0; i < 40 && !fleet.blocked('ws').length; i++) await new Promise((r) => setTimeout(r, 50));
    assert.deepEqual(fleet.blocked('ws'), [`WS ws://127.0.0.1:${port}/live`]);
    assert.equal(hits, 0);
  } finally { srv.close(); }
});
test('mesure d\'audience élargie : Matomo, Clarity, pixels en GET ; une page facebook.com/trips non', async () => {
  const pixels = ['https://pixel.wp.com/g.gif', 'https://stats.wp.com/e-1.js', 'https://frog.wix.com/bolt-performance',
    'https://bat.bing.com/action/0', 'https://px.ads.linkedin.com/collect', 'https://snap.licdn.com/li.lms-analytics/x.js',
    'https://analytics.tiktok.com/i18n/pixel/events.js', 'https://mc.yandex.ru/watch/1', 'https://www.googleadservices.com/pagead/conversion/1',
    'https://static.cloudflareinsights.com/beacon.min.js', 'https://script.hotjar.com/modules.js', 'https://site.fr/_vercel/speed-insights/script.js',
    'https://cdn.segment.com/analytics.js/v1/x/analytics.min.js', 'https://cdn.usefathom.com/script.js',
    'https://www.facebook.com/tr/?id=1&ev=PageView'];
  await fleet.open(profile({ id: 'an' }), html('<script src="https://cdn.matomo.cloud/x/matomo.js"></script>'
    + '<script src="https://www.clarity.ms/tag/x"></script><img src="https://www.facebook.com/tr?id=1&ev=PageView">'
    + pixels.map((u) => `<img src="${u}">`).join('') + '<img src="http://127.0.0.1:9/facebook.com/trips">'));
  for (const k of ['matomo.js', 'clarity.ms', 'facebook.com/tr?', ...pixels]) assert.ok(fleet.blocked('an').some(u => u.includes(k)), k);
  assert.ok(!fleet.blocked('an').some(u => u.includes('trips')), 'une adresse qui commence par /tr n\'est pas un pixel');
});
