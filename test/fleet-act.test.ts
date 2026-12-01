import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { setTimeout as sleep } from 'node:timers/promises';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { startBench } from '../bench/serve.ts';
import { Fleet } from '../src/fleet.ts';
import type { View } from '../src/fleet.ts';
import type { Candidate } from '../src/types.ts';
import { deflateSync } from 'node:zlib';
import { pdf, profile, zeros } from './helpers.ts';

// Throwaway pages on a same-origin server (fetch, ping and popups need http), nothing added to the bench.
const doc = (body: string) => '<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width, '
  + `initial-scale=1"><title>Test</title><body style="margin:0;padding:20px">${body}`;
const PAGES: Record<string, string> = {
  '/menu': doc('<div style="position:fixed;top:20%;left:10%;right:10%;height:50%;overflow:auto;background:#eee">'
    + '<p style="height:1500px;margin:0">Début du menu</p><p>Fin du menu</p></div><div style="height:3000px">Page</div><p>Bas de page</p>'),
  '/menu-ombre': doc('<div id="h"></div><div style="height:3000px">Page</div><p>Bas de page</p><script>h.attachShadow({ mode: "open" })'
    + '.innerHTML = \'<div style="position:fixed;top:20%;left:10%;right:10%;height:50%;overflow:auto;background:#eee">'
    + '<p style="height:1500px;margin:0">Début du menu</p><p>Fin du menu</p></div>\'</script>'),
  // A web component's scroller wraps a <slot>: the menu's text is the host's own (light DOM) children.
  '/menu-slot': doc('<div id="h"><p style="height:1500px;margin:0">Début du menu</p><p>Fin du menu</p></div><div style="height:3000px">Page</div>'
    + '<p>Bas de page</p><script>h.attachShadow({ mode: "open" }).innerHTML = \'<div style="position:fixed;top:20%;left:10%;right:10%;'
    + 'height:50%;overflow:auto;background:#eee"><slot></slot></div>\'</script>'),
  '/html-clip': '<!doctype html><html style="overflow-y:clip"><meta charset="utf-8"><meta name="viewport" content="width=device-width, '
    + 'initial-scale=1"><body style="margin:0"><div style="height:3000px">Haut</div><p>Bas</p>',
  '/corps-clip': '<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">'
    + '<body style="overflow-y:clip;margin:0"><div style="height:3000px">Haut</div><p>Bas</p>',
  '/bloque': '<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">'
    + '<body style="overflow:hidden;margin:0"><div style="height:3000px">Haut</div><p>Bas</p>',
  // body hidden does not reach the viewport when html is not visible: the page scrolls.
  '/corps-cache': '<!doctype html><html style="overflow:auto"><meta charset="utf-8"><meta name="viewport" content="width=device-width, '
    + 'initial-scale=1"><body style="overflow:hidden;margin:0"><div style="height:3000px">Haut</div><p>Bas</p>',
  '/liste-fine': doc('<p><label>Motif <select style="height:48px"><option>Vidange</option><option disabled>Freins</option>'
    + '<option>Pneus&nbsp;&nbsp;hiver</option></select></label></p><p><label>Atelier <select style="height:48px"><option>Nord</option></select></label></p>'),
  '/dead': doc('<p><button>Rien</button></p><p>Texte inerte</p><p><input placeholder="Nom"></p>'
    + '<p><label><input type="checkbox"> J\'accepte</label></p><p><button onclick="this.textContent = \'Masquer\'">Afficher</button></p>'),
  '/clock': doc('<p>Il est <span id="c">0</span></p><p><button>Rien</button></p>'
    + '<script>setInterval(() => { c.textContent = +c.textContent + 1; }, 100)</script>'),
  '/ping': doc('<a href="/dead" ping="/ping">Lien suivi</a>'),
  '/ajax': doc('<form id="f"><input placeholder="Nom"> <button>Envoyer</button> <button type="button" id="v">Vérifier</button></form>'
    + '<p><button id="a">Accepter</button></p>'
    + '<script>f.onsubmit = (e) => { e.preventDefault(); fetch("/api", { method: "POST", body: "nom" }).catch(() => {}); };'
    + 'v.onclick = () => fetch("/check", { method: "POST", body: "nom" }).catch(() => {});'
    + 'a.onclick = () => fetch("/consent", { method: "POST", body: "ok" }).catch(() => {});</script>'),
  '/required': doc('<form><p><input required placeholder="Nom"></p><button>Envoyer</button></form>'),
  '/rerender': doc('<p id="w"><input placeholder="Nom"></p><script>setTimeout(() => { w.innerHTML = "<input placeholder=Nom>"; }, 800)</script>'),
  '/opener': doc('<a href="/bye" target="_blank">Ouvrir</a>'),
  '/bye': doc('<p>Au revoir</p><script>window.close()</script>'),
  '/later': doc('<a href="/bye-later" target="_blank">Ouvrir</a>'),
  '/bye-later': doc('<p>Au revoir</p><script>setTimeout(() => window.close(), 1500)</script>'),
  '/avant-vide': doc('<a href="/vide" style="display:inline-block;width:200px;height:60px">Aller</a>'),
  '/liste-off': doc('<label>Motif <select disabled style="height:48px"><option>Vidange</option></select></label>'),
  '/vide': doc('<button style="height:48px" onclick="location.href=\'about:blank\'">Vider</button>'),
  '/form': doc('<form><p><label>Motif <select style="height:48px"><option value="">Choisir</option><option>Vidange</option>'
    + '<option>Pneus été</option><option>Pneus hiver</option></select></label></p>'
    + '<p><label>Date <input type="date" style="height:48px"></label></p><p><label>Heure <input type="time" style="height:48px"></label></p></form>'
    + '<p id="out">vide</p><script>for (const t of ["input", "change"]) addEventListener(t, (e) => { out.textContent = e.target.value; })</script>'),
  '/bombe': doc('<a href="/bombe.pdf">Tarifs</a> <a href="/gros.pdf">Catalogue</a>'),
  '/flux': doc('<p><a href="/Grille tarifaire.pdf">Grille</a></p><p><a href="/zip.pdf">Archive</a></p>'),
  '/form-onglet': doc('<form method="post" action="/merci" target="_blank"><input name="n" placeholder="Nom"> <button>Envoyer</button></form>'),
};
const FILES: Record<string, Buffer> = {}; // PDFs built in before()
const site = createServer((req, res) => {
  const at = new URL(req.url ?? '/', 'http://x').pathname, file = FILES[at];
  if (file) {
    res.setHeader('content-type', 'application/pdf');
    if (at === '/zip.pdf') res.setHeader('content-encoding', 'deflate'); // its size is the compressed one
    if (at.includes('%20')) { res.write(file); return res.end(); } // sent in chunks, without its size
    return res.end(file);
  }
  const body = PAGES[new URL(req.url ?? '/', 'http://x').pathname];
  res.statusCode = body ? 200 : 404;
  res.setHeader('content-type', 'text/html; charset=utf-8');
  res.end(body ?? 'introuvable');
});

let bench: Awaited<ReturnType<typeof startBench>>, fleet: Fleet, url: string, local: string;
before(async () => {
  bench = await startBench(4182); url = bench.url;
  const price: [string, Buffer] = ['/Filter/FlateDecode', deflateSync(Buffer.from('BT (Prix 89 \\200) Tj ET', 'latin1'))];
  FILES['/bombe.pdf'] = pdf(['/Filter/FlateDecode', await zeros(600)], price);
  FILES['/gros.pdf'] = Buffer.concat([pdf(price), Buffer.alloc(11 << 20)]);
  FILES['/Grille%20tarifaire.pdf'] = pdf(price);
  FILES['/zip.pdf'] = await zeros(100); // 100 MB once inflated
  await new Promise<void>((r) => site.listen(0, '127.0.0.1', r));
  local = `http://127.0.0.1:${(site.address() as AddressInfo).port}`;
  fleet = new Fleet({ headless: true }); await fleet.start();
});
after(async () => {
  await fleet.close(); await bench.close();
  await new Promise((r) => { site.close(r); site.closeAllConnections(); });
});

const tap = (target: string): Candidate => ({ action: 'tap', target, p: 1, why: '' });
const type = (target: string, text: string): Candidate => ({ action: 'type', target, text, p: 1, why: '' });
const el = (v: View, label: string) => v.elements.find(e => e.label === label)!;
const mid = (b: { x: number; y: number; w: number; h: number }) => ({ x: b.x + b.w / 2, y: b.y + b.h / 2 });

// The promo strip lands 2000 ms after load on the home page: tests that need a still page use tarifs.html.
test('numéro en texte : clic mort', async () => {
  const v = await fleet.open(profile({ id: 'a' }), url + '/tarifs.html');
  const tel = v.elements.find(e => /01 23 45 67 89/.test(e.label))!;
  const e = await fleet.perform('a', { action: 'tap', target: tel.id, p: 1, why: '' }, false);
  assert.ok(e.events.includes('dead_click'));
  assert.deepEqual(e.point, mid(tel.box), 'le point touché');
});
test('icône d\'appel : appel bloqué ; RDV : envoi bloqué', async () => {
  const v = await fleet.open(profile({ id: 'b' }), url + '/tarifs.html');
  const icon = v.elements.find(e => e.kind === 'link' && e.label === '[icône]')!;
  const call = await fleet.perform('b', tap(icon.id), false);
  assert.equal(call.blocked, 'call');
  assert.ok(!call.events.includes('dead_click'));
  assert.ok(fleet.blocked('b').includes('tel:0123456789'));

  const r = await fleet.open(profile({ id: 'b2' }), url + '/rendez-vous.html');
  const focus = await fleet.perform('b2', tap(el(r, '[champ : Nom]').id), false);
  assert.ok(!focus.events.includes('dead_click'), 'un champ qui prend le focus n\'est pas un clic mort');
  await fleet.perform('b2', type(el(r, '[champ : Nom]').id, 'Camille'), false);
  await fleet.perform('b2', type(el(r, '[champ : Téléphone]').id, '0612345678'), false);
  await fleet.perform('b2', type(el(r, '[date : Date souhaitée]').id, '15/01/2027'), false);
  const send = await fleet.perform('b2', tap(el(r, 'Confirmer').id), false);
  assert.equal(send.blocked, 'submit');
  assert.ok(fleet.blocked('b2').some(u => u.startsWith('POST ') && u.endsWith('/rendez-vous.html')));
  assert.match((await fleet.look('b2')).url, /\/rendez-vous\.html$/);
});
test('tarifs en PDF', async () => {
  const v = await fleet.open(profile({ id: 'c' }), url + '/tarifs.html');
  const e = await fleet.perform('c', tap(el(v, 'Voir nos tarifs (PDF)').id), false);
  assert.ok(e.events.includes('pdf'));
  assert.deepEqual(e.pdf, { name: 'tarifs.pdf', text: 'Tarifs Garage Bidon\nVidange 89 €\nFreins sur devis' }, 'lu comme sur un téléphone');
  assert.match((await fleet.look('c')).url, /\/tarifs\.html$/);
  // In a new tab: the viewer's tab is closed, the PDF is read on the page it came from.
  const w = await fleet.open(profile({ id: 'c2' }), 'data:text/html;charset=utf-8,' + encodeURIComponent(
    `<meta name="viewport" content="width=device-width, initial-scale=1"><a href="${url}/tarifs.pdf" target="_blank">Tarifs</a>`));
  const n = await fleet.perform('c2', tap(el(w, 'Tarifs').id), false);
  assert.deepEqual([n.events, n.newTab, n.pdf?.name], [['pdf'], undefined, 'tarifs.pdf']);
  assert.match(n.pdf!.text, /Vidange 89 €/);
  assert.match((await fleet.look('c2')).url, /^data:/);
});
test('PDF envoyé sans sa taille : lu, nom décodé ; compressé, gonflé au-delà de 10 Mo : jamais gardé en mémoire', async () => {
  const v = await fleet.open(profile({ id: 'flux' }), local + '/flux');
  const chunked = await fleet.perform('flux', tap(el(v, 'Grille').id), false);
  assert.deepEqual([chunked.events, chunked.pdf], [['pdf'], { name: 'Grille tarifaire.pdf', text: 'Prix 89 €' }]);
  const peak = process.resourceUsage().maxRSS; // kB
  const zip = await fleet.perform('flux', tap(el(await fleet.look('flux'), 'Archive').id), false);
  assert.deepEqual([zip.events, zip.pdf], [['pdf'], { name: 'zip.pdf', text: '' }]);
  const grown = (process.resourceUsage().maxRSS - peak) / 1024;
  assert.ok(grown < 50, `${Math.round(grown)} Mo de plus au plus fort`);
});
test('PDF piégé ou trop gros : le geste ne casse pas, le texte est borné', async () => {
  const v = await fleet.open(profile({ id: 'bombe' }), local + '/bombe');
  const bomb = await fleet.perform('bombe', tap(el(v, 'Tarifs').id), false);
  assert.deepEqual([bomb.events, bomb.pdf], [['pdf'], { name: 'bombe.pdf', text: 'Prix 89 €' }], 'le flux qui gonfle est sauté');
  const big = await fleet.perform('bombe', tap(el(await fleet.look('bombe'), 'Catalogue').id), false);
  assert.deepEqual([big.events, big.pdf], [['pdf'], { name: 'gros.pdf', text: '' }], 'plus de 10 Mo : illisible');
});
test('bandeau cookies sur « Prendre RDV »', async () => {
  const v = await fleet.open(profile({ id: 'd' }), url);
  const e = await fleet.perform('d', tap(el(v, 'Prendre RDV').id), false);
  assert.ok(e.events.includes('overlay'));
  assert.notEqual(e.hitLabel, e.targetLabel);
});
test('bandeau promo après 2 s : décalage au toucher, pas en défilant', async () => {
  const v = await fleet.open(profile({ id: 'e' }), url);
  await sleep(2200);
  const e = await fleet.perform('e', tap(el(v, 'Votre garage de confiance').id), false);
  assert.ok(e.events.includes('layout_shift'), JSON.stringify(e));
  assert.notEqual(e.hitLabel, e.targetLabel);
  await fleet.open(profile({ id: 'e2' }), url);
  await sleep(2500);
  const s = await fleet.perform('e2', { action: 'scroll', direction: 'down', p: 1, why: '' }, false);
  assert.ok(!s.events.includes('layout_shift'), JSON.stringify(s));
});
test('la page a bougé mais le doigt tombe juste : pas de décalage', async () => {
  const v = await fleet.open(profile({ id: 'e3' }), url);
  await sleep(2200); // the promo strip is in: the main column moved, not the header
  const e = await fleet.perform('e3', tap(el(v, 'Garage Bidon').id), false);
  assert.equal(e.hitLabel, e.targetLabel);
  assert.ok(!e.events.includes('layout_shift'), JSON.stringify(e));
});
test('champ obligatoire vide : la bulle du navigateur, pas un clic mort', async () => {
  const v = await fleet.open(profile({ id: 'bu' }), local + '/required');
  const e = await fleet.perform('bu', tap(el(v, 'Envoyer').id), false);
  assert.ok(e.bubble, JSON.stringify(e));
  assert.equal(e.bubble, 'Veuillez renseigner ce champ.');
  assert.deepEqual([e.events, e.blocked], [[], undefined]);
});
test('mauvais doigt dans le pied de page', async () => {
  const v = await fleet.open(profile({ id: 'f' }), url + '/tarifs.html');
  const e = await fleet.perform('f', tap(el(v, 'CGV').id), true);
  assert.ok(e.events.includes('mis_tap'));
  assert.notDeepEqual(e.point, mid(el(v, 'CGV').box));
  assert.ok(v.elements.some((x) => x.label === e.hitLabel && JSON.stringify(mid(x.box)) === JSON.stringify(e.point)), 'là où le doigt a glissé');
  assert.equal(e.targetLabel, 'CGV');
  assert.notEqual(e.hitLabel, e.targetLabel);
});
test('erreur incompréhensible du formulaire', async () => {
  const v = await fleet.open(profile({ id: 'g' }), url + '/contact.html');
  await fleet.perform('g', tap(el(v, 'Accepter').id), false); // « Envoyer » is under the cookie banner
  const w = await fleet.look('g');
  await fleet.perform('g', type(el(w, '[champ : Téléphone]').id, 'abc'), false);
  const e = await fleet.perform('g', tap(el(w, 'Envoyer').id), false);
  assert.ok(e.events.includes('form_error'), JSON.stringify(e));
  assert.equal(e.blocked, undefined);
});
test('nouvel onglet', async () => {
  const v = await fleet.open(profile({ id: 'h' }), url + '/tarifs.html');
  const e = await fleet.perform('h', tap(el(v, 'Nous écrire').id), false);
  assert.equal(e.newTab, true);
  assert.match((await fleet.look('h')).url, /\/contact\.html$/);
});
test('défiler de 80 % de l\'écran, revenir en arrière', async () => {
  await fleet.open(profile({ id: 'i' }), url + '/contact.html');
  assert.ok(!(await fleet.visibleText('i')).includes('Carte bancaire'));
  await fleet.perform('i', { action: 'scroll', direction: 'down', p: 1, why: '' }, false);
  assert.ok((await fleet.visibleText('i')).includes('Carte bancaire'));
  const v = await fleet.open(profile({ id: 'j' }), url + '/tarifs.html');
  await fleet.perform('j', tap(el(v, 'FAQ').id), false);
  assert.match((await fleet.look('j')).url, /\/contact\.html#faq$/);
  await fleet.perform('j', { action: 'back', p: 1, why: '' }, false);
  assert.match((await fleet.look('j')).url, /\/tarifs\.html$/);
});
test('lien vers une page qui ne finit jamais : arrêtée, lente, on peut encore regarder', { timeout: 40000 }, async () => {
  const page = 'data:text/html;charset=utf-8,' + encodeURIComponent(
    `<!doctype html><meta name="viewport" content="width=device-width, initial-scale=1"><a href="${url}/forever">Suite</a>`);
  const v = await fleet.open(profile({ id: 'k' }), page);
  const e = await fleet.perform('k', tap(el(v, 'Suite').id), false);
  assert.ok(e.loadMs >= 15000, `loadMs = ${e.loadMs}`);
  assert.ok(e.events.includes('slow_load'));
  assert.ok((await fleet.look('k')).elements.some(x => x.label === 'Suite'));
});

test('bouton mort, puis texte mort ; champ et case à cocher vivants', async () => {
  const v = await fleet.open(profile({ id: 'm' }), local + '/dead');
  assert.deepEqual((await fleet.perform('m', tap(el(v, 'Rien').id), false)).events, ['dead_click'], 'bouton sans effet');
  const w = await fleet.look('m');
  assert.deepEqual((await fleet.perform('m', tap(el(w, 'Texte inerte').id), false)).events, ['dead_click'],
    'le bouton qui perd le focus ne compte pas');
  assert.ok(!(await fleet.perform('m', tap(el(w, '[champ : Nom]').id), false)).events.includes('dead_click'), 'champ');
  assert.ok(!(await fleet.perform('m', tap(el(w, "[champ : J'accepte]").id), false)).events.includes('dead_click'), 'case');
  assert.ok(!(await fleet.perform('m', tap(el(w, 'Afficher').id), false)).events.includes('dead_click'),
    'un élément de la liste qui change (ses marques de vue ne le rendent pas « ambiant »)');
});
test('horloge qui tourne : le bouton mort reste mort', async () => {
  const v = await fleet.open(profile({ id: 'n' }), local + '/clock');
  await sleep(500); // the time a person takes to decide: the clock is already ticking
  assert.ok((await fleet.perform('n', tap(el(v, 'Rien').id), false)).events.includes('dead_click'));
});
test('envoi : un ping n\'est pas un envoi ; fetch POST depuis un formulaire oui, hors formulaire non', async () => {
  const v = await fleet.open(profile({ id: 'o' }), local + '/ping');
  const e = await fleet.perform('o', tap(el(v, 'Lien suivi').id), false);
  assert.ok(fleet.blocked('o').includes(`POST ${local}/ping`), 'le ping est bloqué');
  assert.equal(e.blocked, undefined);
  const w = await fleet.open(profile({ id: 'o2' }), local + '/ajax');
  assert.equal((await fleet.perform('o2', tap(el(w, 'Accepter').id), false)).blocked, undefined, 'consentement');
  assert.ok(fleet.blocked('o2').includes(`POST ${local}/consent`));
  assert.equal((await fleet.perform('o2', tap(el(w, 'Vérifier').id), false)).blocked, undefined, 'un bouton du formulaire qui n\'envoie pas');
  assert.ok(fleet.blocked('o2').includes(`POST ${local}/check`));
  assert.equal((await fleet.perform('o2', tap(el(w, 'Envoyer').id), false)).blocked, 'submit');
});
test('formulaire envoyé dans un nouvel onglet : bloqué, compté comme envoyé', async () => {
  const v = await fleet.open(profile({ id: 'fo' }), local + '/form-onglet');
  assert.equal((await fleet.perform('fo', tap(el(v, 'Envoyer').id), false)).blocked, 'submit');
  assert.ok(fleet.blocked('fo').includes(`POST ${local}/merci`));
});
test('taper dans un champ redessiné depuis la vue : rien de tapé, vite', async () => {
  const v = await fleet.open(profile({ id: 'q' }), local + '/rerender');
  await sleep(1200);
  const t0 = Date.now(), e = await fleet.perform('q', type(el(v, '[champ : Nom]').id, 'Camille'), false);
  assert.ok(Date.now() - t0 < 3000, `${Date.now() - t0} ms`);
  assert.deepEqual([e.events, e.typed], [[], false]);
});
test('onglet qui se ferme tout seul : on reste sur la page', async () => {
  const v = await fleet.open(profile({ id: 'r' }), local + '/opener');
  const e = await fleet.perform('r', tap(el(v, 'Ouvrir').id), false);
  assert.ok(!e.newTab);
  assert.equal((await fleet.look('r')).url, local + '/opener');
  const w = await fleet.open(profile({ id: 'r2' }), local + '/later');
  assert.equal((await fleet.perform('r2', tap(el(w, 'Ouvrir').id), false)).newTab, true);
  await sleep(1500); // it closes once adopted: the person is back on the page before
  assert.equal((await fleet.look('r2')).url, local + '/later');
});

const back: Candidate = { action: 'back', p: 1, why: '' };
test('retour : première page, appel proposé, onglet sans historique', async () => {
  const v = await fleet.open(profile({ id: 'rb' }), url + '/tarifs.html');
  assert.deepEqual(await fleet.perform('rb', back, false), { events: [], loadMs: 0, back: 'first' });
  assert.match((await fleet.look('rb')).url, /\/tarifs\.html$/, 'jamais la page blanche');
  const icon = v.elements.find((e) => e.kind === 'link' && e.label === '[icône]')!;
  assert.equal((await fleet.perform('rb', tap(icon.id), false)).blocked, 'call');
  await fleet.look('rb');
  assert.equal((await fleet.perform('rb', back, false)).back, 'call');
  const w = await fleet.look('rb');
  assert.match(w.url, /\/tarifs\.html$/);
  assert.equal((await fleet.perform('rb', back, false)).back, 'first', 'l\'appel annulé, le retour suivant est un vrai retour');
  assert.equal((await fleet.perform('rb', tap(el(w, 'Nous écrire').id), false)).newTab, true);
  assert.match((await fleet.look('rb')).url, /\/contact\.html$/);
  assert.equal((await fleet.perform('rb', back, false)).back, 'tab');
  assert.match((await fleet.look('rb')).url, /\/tarifs\.html$/);
});
test('page devenue blanche sans retour : l\'outil revient à la dernière page vue', async () => {
  const v = await fleet.open(profile({ id: 'bl' }), local + '/vide');
  await fleet.perform('bl', tap(el(v, 'Vider').id), false);
  const w = await fleet.look('bl');
  assert.deepEqual([w.url, w.restored], [local + '/vide', true]);
  assert.equal((await fleet.look('bl')).restored, undefined, 'une seule fois');
});
test('après la page blanche restaurée, retour est un vrai retour', async () => {
  const a = await fleet.open(profile({ id: 'bk' }), local + '/avant-vide');
  const b = await fleet.perform('bk', tap(el(a, 'Aller').id), false).then(() => fleet.look('bk'));
  await fleet.perform('bk', tap(el(b, 'Vider').id), false);
  assert.equal((await fleet.look('bk')).restored, true);
  const eff = await fleet.perform('bk', { action: 'back', p: 1, why: '' }, false);
  assert.equal(eff.back, undefined);
  assert.match((await fleet.look('bk')).url, /\/avant-vide$/);
});
test('toucher une liste désactivée : pas de choix annoncés', async () => {
  const v = await fleet.open(profile({ id: 'ds' }), local + '/liste-off');
  assert.equal((await fleet.perform('ds', tap(el(v, '[liste : Motif]').id), false)).choices, undefined);
});

const swipe = (id: string, direction: Candidate['direction']) => fleet.perform(id, { action: 'scroll', direction, p: 1, why: '' }, false);
test('défiler ce qui est sous le doigt : le menu ouvert, puis la page ; déjà tout en bas', async () => {
  await fleet.open(profile({ id: 'sc' }), local + '/menu');
  assert.equal((await swipe('sc', 'bottom')).scrolled, undefined);
  const t = await fleet.visibleText('sc');
  assert.ok(t.includes('Fin du menu') && !t.includes('Bas de page'), 'le menu, pas la page');
  await swipe('sc', 'bottom');
  assert.ok((await fleet.visibleText('sc')).includes('Bas de page'), 'au bout du menu, la page défile');
  assert.equal((await swipe('sc', 'down')).scrolled, false);
});
test('un menu dans un shadow DOM ouvert défile sous le doigt', async () => {
  await fleet.open(profile({ id: 'so' }), local + '/menu-ombre');
  assert.equal((await swipe('so', 'bottom')).scrolled, undefined);
  const t = await fleet.visibleText('so');
  assert.ok(t.includes('Fin du menu') && !t.includes('Bas de page'), 'le menu, pas la page');
});
test('un menu dont le contenu passe par un <slot> défile sous le doigt', async () => {
  await fleet.open(profile({ id: 'sl' }), local + '/menu-slot');
  assert.equal((await swipe('sl', 'bottom')).scrolled, undefined);
  const t = await fleet.visibleText('sl');
  assert.ok(t.includes('Fin du menu') && !t.includes('Bas de page'), 'le menu, pas la page');
});
test('page coupée (overflow clip) sur html ou body : rien ne défile', async () => {
  for (const [id, page] of [['cl', '/html-clip'], ['cb', '/corps-clip']]) {
    await fleet.open(profile({ id }), local + page);
    assert.equal((await swipe(id, 'bottom')).scrolled, false, page);
  }
});
test('page bloquée (overflow hidden) : rien ne défile ; body caché sous un html qui défile : la page défile', async () => {
  await fleet.open(profile({ id: 'sb' }), local + '/bloque');
  assert.equal((await swipe('sb', 'bottom')).scrolled, false);
  assert.ok(!(await fleet.visibleText('sb')).includes('Bas'));
  await fleet.open(profile({ id: 'sh' }), local + '/corps-cache');
  assert.equal((await swipe('sh', 'bottom')).scrolled, undefined);
  assert.ok((await fleet.visibleText('sh')).includes('Bas'));
});
const out = async (id: string) => (await fleet.visibleText(id)).split('\n').at(-1);
test('liste : toucher montre les choix ; écrire un choix le sélectionne (majuscules, accents) ; sinon rien', async () => {
  const v = await fleet.open(profile({ id: 'li' }), local + '/form');
  const list = el(v, '[liste : Motif]');
  assert.deepEqual((await fleet.perform('li', tap(list.id), false)).choices, ['Choisir', 'Vidange', 'Pneus été', 'Pneus hiver']);
  await fleet.look('li');
  assert.equal((await fleet.perform('li', type(list.id, 'PNEUS ETE'), false)).picked, 'Pneus été');
  assert.equal(await out('li'), 'Pneus été');
  for (const text of ['Pneus', 'Freins']) {
    const e = await fleet.perform('li', type(list.id, text), false);
    assert.deepEqual([e.picked, e.choices?.length, e.events], [undefined, 4, []], text);
  }
  assert.equal(await out('li'), 'Pneus été', 'rien de changé');
});
test('liste : un choix désactivé ne se prend pas, espaces repliés, un texte blanc ne choisit rien', async () => {
  const v = await fleet.open(profile({ id: 'lf' }), local + '/liste-fine');
  const list = el(v, '[liste : Motif]'), one = el(v, '[liste : Atelier]');
  const off = await fleet.perform('lf', type(list.id, 'Freins'), false);
  assert.deepEqual([off.picked, off.choices?.length], [undefined, 3], 'désactivé');
  assert.equal((await fleet.perform('lf', type(list.id, 'pneus hiver'), false)).picked, 'Pneus  hiver');
  const blank = await fleet.perform('lf', type(one.id, '  '), false);
  assert.deepEqual([blank.picked, blank.choices], [undefined, ['Nord']], 'blanc');
});
test('date et heure écrites comme on les dit ; format inconnu : rien d\'écrit, sans agacement', async () => {
  const v = await fleet.open(profile({ id: 'da' }), local + '/form');
  assert.equal((await fleet.perform('da', type(el(v, '[date : Date]').id, '15 décembre 2026'), false)).format, undefined);
  assert.equal(await out('da'), '2026-12-15');
  await fleet.perform('da', type(el(v, '[heure : Heure]').id, '14h30'), false);
  assert.equal(await out('da'), '14:30');
  const bad = await fleet.perform('da', type(el(v, '[date : Date]').id, 'la semaine prochaine'), false);
  assert.deepEqual([bad.events, bad.format], [[], '15/12/2026']);
});
test('écrire sur un texte qui n\'est pas un champ : rien ne casse, rien d\'écrit', async () => {
  const v = await fleet.open(profile({ id: 'tx' }), local + '/dead');
  const e = await fleet.perform('tx', type(el(v, 'Texte inerte').id, 'bonjour'), false);
  assert.deepEqual([e.picked, e.choices, e.format, e.typed], [undefined, undefined, undefined, undefined]);
});
