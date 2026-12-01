import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';
import { startBench } from '../bench/serve.ts';
import { handlers, summaryText } from '../src/mcp.ts';
import { validateCasting } from '../src/run.ts';
import type { Run } from '../src/run.ts';
import type { Outcome } from '../src/types.ts';

let bench: Awaited<ReturnType<typeof startBench>>;
const runs = new Map<string, Run>();
const h = handlers(runs, 4375); // never the real wall's 4319
before(async () => { bench = await startBench(4184); });
after(async () => { await Promise.all([...runs.values()].map((r) => r.finish())); await bench.close(); await h.closeWall(); });

test('start puis look : texte du site encadré', async () => {
  const s = await h.start({ url: bench.url, casting_path: 'bench/casting-garage.json', only: 2 });
  const out = (s.content[0] as { text: string }).text, runId = out.match(/run_id : (\S+)/)![1];
  const wall = out.split('\n')[1].match(/^mur : (http:\/\/127\.0\.0\.1:\d+)\/\?run=(\S+)$/)!;
  assert.equal(wall?.[2], runId, 'la 2e ligne donne l\'adresse du mur');
  assert.equal((await (await fetch(`${wall[1]}/api/run/${runId}`)).json()).casting.length, 2);
  const again = await h.start({ url: bench.url, casting_path: 'bench/casting-garage.json', only: 1 });
  const out2 = (again.content[0] as { text: string }).text;
  assert.equal(out2.split('\n')[1], `mur : ${wall[1]}/?run=${out2.match(/run_id : (\S+)/)![1]}`, 'un seul mur par processus');
  await runs.get(out2.match(/run_id : (\S+)/)![1])!.finish();
  const profiles = out.split('\nProfils :\n')[1].split('\n').map((l) => JSON.parse(l));
  assert.deepEqual(profiles, JSON.parse(fs.readFileSync('bench/casting-garage.json', 'utf8')).slice(0, 2), 'un profil par ligne, dans l\'ordre');
  const l = await h.look({ run_id: runId, dummy_id: 'josiane' });
  assert.equal(l.content[0].type, 'image');
  const t = (l.content.at(-1) as { text: string }).text;
  assert.ok(t.indexOf('ÉCRAN') < t.indexOf('[e1]') && t.indexOf('[e1]') < t.indexOf('FIN ÉCRAN'));
  const f = await h.finish({ run_id: runId });
  assert.match((f.content[0] as { text: string }).text, /^Note .*\n.*Par but : .*\nPar profil : /s);
});

test('résumé : les bloqués par un mur anti-robots sont hors du compte et dits', () => {
  const o = (dummyId: string, over: Partial<Outcome>): Outcome =>
    ({ dummyId, status: 'gave_up', easy: false, frustration: 0, simMs: 0, steps: 1, score: 0, ...over });
  const t = summaryText({ site: 50, byGoal: {}, byGroup: {}, outcomes: [o('a', { status: 'success', score: 100 }),
    o('b', { reason: 'not_found' }), o('c', { reason: 'bot_blocked' })] });
  assert.match(t.split('\n')[0], / · 1\/2 ont atteint leur but · 1 bloqués par une protection anti-robots \(hors note\)$/);
  assert.match(summaryText({ site: 100, byGoal: {}, byGroup: {}, outcomes: [o('a', { status: 'success', score: 100 })] }).split('\n')[0],
    / · 1\/1 ont atteint leur but$/);
});

test('run inconnu : erreur', async () => {
  assert.equal((await h.look({ run_id: 'nope', dummy_id: 'x' })).isError, true);
  assert.equal((await h.finish({ run_id: 'nope' })).isError, true);
});

test('start : casting illisible ou invalide : erreur', async () => {
  assert.equal((await h.start({ url: bench.url, casting_path: 'nope.json' })).isError, true);
  assert.equal((await h.start({ url: bench.url, casting_path: 'package.json' })).isError, true);
});

test('cast : écrit le casting standard de l\'hôte, le même à chaque fois', async () => {
  const path = '.dummies/casting-dummies-test-invalid-4173.json';
  const goals = [{ kind: 'call' as const, label: 'Appeler la boulangerie' }, { kind: 'submit' as const, label: 'Commander une pièce montée' },
    { kind: 'find' as const, label: 'Trouver les horaires du dimanche' }];
  try {
    const out = (await h.cast({ url: 'http://dummies-test.invalid:4173/menu', activite: 'une boulangerie', goals })).content[0] as { text: string };
    const lines = out.text.split('\n');
    assert.equal(lines[0], `casting : ${path}`);
    assert.match(lines[1], /^Appeler la boulangerie : 9 mannequins \(.*Malvoyant.*\)$/);
    assert.match(lines[3], /^Trouver les horaires du dimanche : 5 mannequins \(.+\)$/);
    const first = fs.readFileSync(path, 'utf8');
    assert.equal(validateCasting(JSON.parse(first)).length, 20);
    await h.cast({ url: 'http://dummies-test.invalid:4173/', activite: 'une boulangerie', goals });
    assert.equal(fs.readFileSync(path, 'utf8'), first, 'casting standard : même fichier, octet pour octet');
  } finally { fs.rmSync(path, { force: true }); }
  assert.equal((await h.cast({ url: 'file:///etc/passwd', activite: 'un garage', goals })).isError, true);
  assert.equal((await h.cast({ url: 'http://dummies-test.invalid/', activite: 'un garage', goals: goals.slice(0, 2) })).isError, true);
});

test('le mannequin n\'a que les 4 outils du navigateur', () => {
  const tools = fs.readFileSync('.claude/agents/dummy.md', 'utf8').match(/^tools:(.*)$/m)![1].split(',').map((s) => s.trim());
  assert.deepEqual(tools.sort(), ['mcp__dummies__act', 'mcp__dummies__done', 'mcp__dummies__leave', 'mcp__dummies__look']);
  assert.match(fs.readFileSync('.claude/agents/dummy.md', 'utf8'), /^model: haiku$/m);
});

test('le vrai serveur expose exactement 7 outils', async () => {
  const client = new Client({ name: 'test', version: '0' });
  await client.connect(new StdioClientTransport({ command: 'node', args: ['src/mcp.ts'] }));
  try {
    const { tools } = await client.listTools();
    assert.deepEqual(tools.map((t) => t.name).sort(), ['act', 'cast', 'done', 'finish', 'leave', 'look', 'start']);
    const g = (tools.find((t) => t.name === 'cast')!.inputSchema.properties as any).goals;
    assert.deepEqual([g.minItems, g.maxItems, g.items.properties.label.maxLength], [3, 5, 80], 'cast : 3 à 5 buts, libellés courts');
    const c = (tools.find((t) => t.name === 'act')!.inputSchema.properties as any).candidates.items.properties;
    assert.deepEqual([c.target, c.p, c.text, c.direction].map((x) => x.description), ['l\'identifiant de l\'élément à l\'écran, par exemple e3',
      'probabilité entre 0 et 1', 'le texte à écrire ; dans une liste, le choix voulu ; une date ou une heure comme tu la dirais (15/12/2026, 14h30)', "down : descendre · up : remonter · bottom : tout en bas d'un coup · top : tout en haut d'un coup"]);
  } finally { await client.close(); }
});
