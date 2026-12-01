import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, statSync } from 'node:fs';
import { startBench } from '../bench/serve.ts';

test('Garage Bidon répond et ses routes spéciales marchent', async () => {
  const b = await startBench(4180);
  try {
    assert.match(await (await fetch(b.url + '/')).text(), /Garage Bidon/);
    const t0 = Date.now(); await fetch(b.url + '/hero.svg'); assert.ok(Date.now() - t0 >= 2400);
    assert.match(await (await fetch(b.url + '/bot')).text(), /Just a moment/);
    assert.equal((await fetch(b.url + '/tarifs.pdf')).headers.get('content-type'), 'application/pdf');
    const post = await fetch(b.url + '/rendez-vous.html', { method: 'POST', body: 'x=1' });
    assert.match(await post.text(), /Demande reçue/);
  } finally { await b.close(); }
});

test('les pièges sont en place', () => {
  const rd = (f: string) => readFileSync(new URL('../bench/garage-bidon/' + f, import.meta.url), 'latin1');
  assert.ok(statSync(new URL('../bench/garage-bidon/hero.svg', import.meta.url)).size > 120_000);
  assert.ok(!/\d\s?€/.test(rd('index.html')) && !/\d\s?€/.test(rd('tarifs.html')));
  assert.match(rd('tarifs.pdf'), /Vidange 89 \\200/);
  assert.match(rd('contact.html'), /<img src="horaires.svg">/);
  assert.match(rd('contact.html'), /Samedi 9h/);
  assert.match(rd('site.js'), /Erreur 0x3F/);
});

test('chaque ancre du pied de page mène à une vraie section de contact.html', () => {
  const rd = (f: string) => readFileSync(new URL('../bench/garage-bidon/' + f, import.meta.url), 'utf8');
  const anchors = [...rd('index.html').matchAll(/href="contact\.html#(\w+)"/g)].map((m) => m[1]);
  assert.deepEqual(anchors, ['mentions', 'cgv', 'plan', 'cookies', 'faq']);
  for (const a of anchors) assert.match(rd('contact.html'), new RegExp(`id="${a}"`), a);
});

test('le casting a 20 profils valides, Josiane en premier', () => {
  const c = JSON.parse(readFileSync(new URL('../bench/casting-garage.json', import.meta.url), 'utf8'));
  assert.equal(c.length, 20);
  assert.equal(c[0].id, 'josiane');
  assert.equal(new Set(c.map((p: any) => p.id)).size, 20);
  const n = (k: string) => c.filter((p: any) => p.goal.label === k).length;
  assert.deepEqual([n('Appeler le garage'), n('Trouver le prix d\'une vidange'), n('Prendre RDV'), n('Trouver les horaires du samedi')], [8, 5, 4, 3]);
  const g = (k: string) => c.filter((p: any) => p.group === k).length;
  assert.deepEqual(['Seniors', 'Malvoyant', 'Pressés', 'Méfiants', 'Comparateurs', 'Ordinateur', 'Autres'].map(g), [4, 1, 3, 2, 5, 3, 2]);
  for (const p of c) assert.equal(p.device, p.group === 'Ordinateur' ? 'desktop' : 'mobile');
});

test('le pied de page reste au-dessus du bandeau cookies en bas de page', () => {
  const css = readFileSync(new URL('../bench/garage-bidon/site.css', import.meta.url), 'utf8');
  assert.match(css, /body \{[^}]*padding-bottom: calc\(30vh \+ 40px\)/);
});
