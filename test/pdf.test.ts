import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { deflateSync } from 'node:zlib';
import { PDF_MAX_BYTES, pdfText } from '../src/pdf.ts';
import { pdf, zeros } from './helpers.ts';

const latin1 = (s: string) => Buffer.from(s, 'latin1');

test('tarifs.pdf du banc : écrit à la main, non compressé, € en WinAnsi', () => {
  assert.equal(pdfText(readFileSync(new URL('../bench/garage-bidon/tarifs.pdf', import.meta.url))),
    'Tarifs Garage Bidon\nVidange 89 €\nFreins sur devis');
});

test('FlateDecode, échappements, TJ, hexadécimal ; flux cassé, image et police ignorés', () => {
  const page = 'BT /F1 12 Tf 72 700 Td (Prix \\(TTC\\) : 89 \\200) Tj T* [(Vid) -50 (ange) -300 (rapide)] TJ\n'
    + '(C\\351line \\\\ ok) \' 0 -20 Td <46726569 6E73> Tj 0 -20 Td (a \\\nsuite (b) c) Tj ET';
  const doc = pdf(['/Filter/FlateDecode', deflateSync(latin1(page))],
    ['/Filter/FlateDecode', Buffer.from('pas du zlib')],
    ['/Subtype/Image/Filter/FlateDecode', deflateSync(latin1('BT (Image) Tj ET'))],
    ['/Length1 30/Filter/FlateDecode', deflateSync(latin1('BT (Police) Tj ET'))],
    ['/Filter/DCTDecode', latin1('BT (Photo) Tj ET')],
    ['', latin1('BT 1 0 0 1 72 600 Tm (Dernier stream\n) Tj (flux) Tj ET')]); // « stream » in a text is no stream
  assert.equal(pdfText(doc), 'Prix (TTC) : 89 €\nVidange rapide\nCéline \\ ok\nFreins\na suite (b) c\nDernier stream\nflux');
});

const quick = (f: () => unknown) => { const t0 = Date.now(); const r = f(); return { r, ms: Date.now() - t0 }; };
const price: [string, Buffer] = ['/Filter/FlateDecode', deflateSync(latin1('BT (Prix 89 \\200) Tj ET'))];

test('bombe de décompression : le flux est sauté, sans exception, vite', async () => {
  const bomb = pdf(['/Filter/FlateDecode', await zeros(600)], price); // 600 MB once inflated: past a string's limit
  const { r, ms } = quick(() => pdfText(bomb));
  assert.equal(r, 'Prix 89 €');
  assert.ok(ms < 1000, `${ms} ms`);
});

test('bornes : flux juste sous 1 Mo à la chaîne, flux sans fin, fichier de plus de 10 Mo, rien ne lève', () => {
  const near: [string, Buffer] = ['/Filter/FlateDecode', deflateSync(latin1('0 0 m '.repeat(170_000)))]; // 1 020 000 bytes
  const many = quick(() => pdfText(pdf(...Array.from({ length: 40 }, () => near), price)));
  assert.ok(many.ms < 1000, `${many.ms} ms`);
  for (const tail of ['', 'endstream']) {
    const { r, ms } = quick(() => pdfText(latin1('>>stream\n'.repeat(80_000) + tail))); // 720 KB
    assert.ok(ms < 1000, `${tail || 'sans endstream'} : ${ms} ms`);
    assert.equal(r, '');
  }
  assert.equal(pdfText(Buffer.concat([pdf(price), Buffer.alloc(PDF_MAX_BYTES)])), '', 'plus de 10 Mo : illisible');
  assert.equal(pdfText({ toString() { throw new Error('boum'); } } as unknown as Buffer), '', 'jamais d\'exception');
});

test('police Identity-H : du charabia, lu comme illisible', () => {
  const cid = [...'Tarifs Garage Bidon Vidange 89 € Freins sur devis']
    .map((c) => (c.charCodeAt(0) - 29).toString(16).padStart(4, '0')).join(''); // glyph ids, two bytes each
  assert.equal(pdfText(pdf(['/Filter/FlateDecode', deflateSync(latin1(`BT /F1 12 Tf <${cid}> Tj ET`))])), '');
  assert.equal(pdfText(pdf(price, ['', latin1('BT (Vidange 89 \\200 TTC, pneus 60 \\200, freins 120 \\200) Tj ET')])),
    'Prix 89 €\nVidange 89 € TTC, pneus 60 €, freins 120 €', 'une grille de prix reste lisible');
});

test('rien à lire : pas un PDF, ou trop long', () => {
  assert.equal(pdfText(Buffer.from('pas un pdf')), '');
  assert.equal(pdfText(Buffer.alloc(0)), '');
  const long = pdf(...Array.from({ length: 50 }, () => ['/Filter/FlateDecode', deflateSync(latin1(`BT (${'mot '.repeat(100)}) Tj ET`))] as [string, Buffer]));
  assert.ok(pdfText(long).length <= 3000);
});
