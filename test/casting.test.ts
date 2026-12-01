import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { buildCasting } from '../src/casting.ts';
import type { Base } from '../src/casting.ts';
import { validateCasting } from '../src/run.ts';
import type { Goal, Profile } from '../src/types.ts';

const base: Base = JSON.parse(fs.readFileSync('casting/base.json', 'utf8'));
const goals: Goal[] = [{ kind: 'call', label: 'Appeler la boulangerie' }, { kind: 'submit', label: 'Commander une pièce montée' },
  { kind: 'find', label: 'Trouver les horaires du dimanche' }, { kind: 'find', label: 'Trouver le prix d\'une baguette' },
  { kind: 'submit', label: 'Envoyer un message' }];
const per = (c: Profile[], g: Goal) => c.filter((p) => p.goal.label === g.label);

test('profils de base : ceux du garage, sans contexte ni but, avec un modèle de contexte', () => {
  const garage: Profile[] = JSON.parse(fs.readFileSync('bench/casting-garage.json', 'utf8'));
  assert.deepEqual(base.profiles.map(({ contextTemplate, ...p }) => p), garage.map(({ context, goal, ...p }) => p));
  for (const p of base.profiles) assert.ok(p.contextTemplate.includes('{but}') && p.contextTemplate.includes('{activite}'), p.id);
  assert.deepEqual([...base.order].sort(), base.profiles.map((p) => p.id).sort(), 'order : les 20 ids, chacun une fois');
});

test('répartition fixe 9/6/5, 8/5/4/3, 6/5/4/3/2 ; le lecteur d\'écran a le but 1 ; chaque but mélange les profils', () => {
  for (const [n, split] of [[3, [9, 6, 5]], [4, [8, 5, 4, 3]], [5, [6, 5, 4, 3, 2]]] as const) {
    const g = goals.slice(0, n), c = validateCasting(buildCasting(base, g, 'une boulangerie'));
    assert.equal(c.length, 20);
    assert.deepEqual(g.map((x) => per(c, x).length), split, `${n} buts`);
    assert.equal(c.find((p) => p.vision === 'screenreader')!.goal.label, g[0].label);
    for (const x of g) {
      const groups = new Set(per(c, x).map((p) => p.group));
      assert.ok(groups.size >= Math.min(3, per(c, x).length), `${n} buts, « ${x.label} » : ${[...groups]}`);
      if (per(c, x).length >= 4) assert.ok(groups.has('Comparateurs') && (groups.has('Seniors') || groups.has('Pressés')), x.label);
    }
    assert.ok(per(c, g[0]).some((p) => p.group === 'Pressés'), 'le but le plus fréquent a un pressé');
  }
});

test('contexte : le modèle rempli avec l\'activité et le but', () => {
  const c = buildCasting(base, goals.slice(0, 3), 'une boulangerie');
  for (const p of c) {
    assert.doesNotMatch(p.context, /[{}]/, p.id);
    assert.ok(p.context.includes('une boulangerie') && p.context.includes(p.goal.label[0].toLowerCase() + p.goal.label.slice(1)), p.context);
  }
  const rdv = buildCasting(base, [{ kind: 'submit', label: 'RDV en ligne' }, ...goals.slice(1, 3)], 'un garage');
  assert.ok(per(rdv, { kind: 'submit', label: 'RDV en ligne' }).every((p) => p.context.includes('RDV en ligne')), 'un sigle garde ses majuscules');
});

test('déterministe : mêmes buts, même casting', () => {
  assert.deepEqual(buildCasting(base, goals.slice(0, 4), 'un garage'), buildCasting(base, goals.slice(0, 4), 'un garage'));
});

test('erreurs : moins de 3 ou plus de 5 buts, deux buts au même libellé', () => {
  assert.throws(() => buildCasting(base, goals.slice(0, 2), 'un garage'), /3 à 5 buts/);
  assert.throws(() => buildCasting(base, [...goals, goals[0]], 'un garage'), /3 à 5 buts/);
  assert.throws(() => buildCasting(base, [goals[0], goals[1], goals[0]], 'un garage'), /même libellé/);
});
