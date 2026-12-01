import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { Candidate, Outcome, Step } from '../src/types.ts';
import { profile } from './helpers.ts';
import { detourRate, interrupted, jargonHits, loadRun, maxConcurrent, problemsFound, report, scoreGap, type RunData } from '../bench/check.ts';

const data = (over: Partial<RunData> = {}): RunData => ({
  run: { url: 'http://x', startedAt: 0, finishedAt: 1000 }, casting: [], steps: {}, outcomes: [], ...over,
});
const step = (over: Partial<Step> = {}): Step => ({
  n: 1, t: 0, url: 'http://x', thought: '', candidates: [], events: [], frustration: 0, simMs: 0, loadMs: 0, ...over,
});
const cand = (target: string, p: number): Candidate => ({ action: 'tap', target, p, why: '' });
const detour = () => step({ candidates: [cand('a', 0.8), cand('b', 0.2)], chosen: cand('b', 0.2) });
const straight = () => step({ candidates: [cand('a', 0.8), cand('b', 0.2)], chosen: cand('a', 0.8) });
const outcome = (over: Partial<Outcome> = {}): Outcome => ({
  dummyId: 'a', status: 'success', easy: true, frustration: 0, simMs: 0, steps: 1, score: 100, ...over,
});
const withScore = (score: number) => data({ outcomes: [outcome({ score })] });

test('problèmes trouvés', () => {
  const d = data({ steps: { a: [step({ events: ['pdf'] }), step({ events: ['dead_click'], targetLabel: '01 23 45 67 89' })],
                            b: [step({ events: ['mis_tap'], chosen: cand('e9', 1), targetLabel: 'CGV', hitLabel: 'Plan du site' })] } });
  assert.deepEqual(problemsFound(d).sort(), ['P1', 'P3', 'P7']);
});

test('P4 et P7 seulement là où est le piège', () => {
  const scroll: Candidate = { action: 'scroll', direction: 'down', p: 1, why: '' };
  const none = data({ steps: { a: [step({ events: ['overlay'], chosen: scroll }), step({ events: ['overlay'], chosen: cand('e2', 1), targetLabel: 'Accepter' }),
    step({ events: ['mis_tap'], chosen: cand('e3', 1), targetLabel: 'Prendre RDV' })] } });
  assert.deepEqual(problemsFound(none), []);
  const both = data({ steps: { a: [step({ events: ['overlay'], chosen: cand('e7', 1), targetLabel: 'Prendre RDV', hitLabel: 'Accepter' }),
    step({ events: ['mis_tap'], chosen: cand('e12', 1), targetLabel: 'Plan du site', hitLabel: 'CGV' })] } });
  assert.deepEqual(problemsFound(both), ['P4', 'P7']);
  // The tap really reached « Prendre RDV » (the next page added the banner flag); a slip off a contact-page title.
  const near = data({ steps: { a: [step({ events: ['overlay'], chosen: cand('e7', 1), targetLabel: 'Prendre RDV', hitLabel: 'Prendre RDV' }),
    step({ events: ['mis_tap'], chosen: cand('e4', 1), targetLabel: 'Mentions légales', hitLabel: 'Garage Bidon SARL' })] } });
  assert.deepEqual(problemsFound(near), []);
});

test('visites interrompues : comptées en actions, pas en défilements ; pas celles qui partent d\'elles-mêmes', () => {
  const sc = () => step({ chosen: { action: 'scroll', direction: 'down', p: 1, why: '' } });
  const d = data({ casting: ['a', 'b', 'c', 'e'].map((id) => profile({ id, patience: 2 })),
    outcomes: ['a', 'b', 'c', 'e'].map((dummyId) => outcome({ dummyId, status: 'gave_up', reason: 'out_of_patience', score: 0 })),
    steps: { a: [step(), step({ end: 'leave' })], b: [step(), sc(), sc()], c: [step(), sc(), step()],
             e: [sc(), sc(), sc(), sc(), sc(), sc(), sc(), sc()] } });
  assert.deepEqual(interrupted(d), ['b'], 'c a usé ses 2 actions, e son plafond de défilements');
});

test('problèmes liés au profil', () => {
  const d = data({
    casting: [profile({ id: 'a', vision: 'screenreader' }), profile({ id: 'b', tech: 'low' }),
              profile({ id: 'c', goal: { kind: 'find', label: 'Trouver les Horaires du samedi' } })],
    outcomes: [outcome({ dummyId: 'a', status: 'gave_up', score: 0 }),
               outcome({ dummyId: 'b', status: 'gave_up', reason: 'not_found', score: 0 }),
               outcome({ dummyId: 'c', score: 80 })],
  });
  assert.deepEqual(problemsFound(d).sort(), ['P2', 'P5', 'P9']);
  const e = data({ casting: [profile({ id: 'a' })], outcomes: [outcome({ frustration: 55 })],
                   steps: { a: [step({ events: ['unnamed_control'] })] } });
  assert.deepEqual(problemsFound(e), ['P2']);
  assert.deepEqual(problemsFound(data({ steps: { a: [step({ events: ['manual_dial'] })] } })), ['P1']);
});

test('jargon, détours, parallélisme, écart', () => {
  assert.equal(jargonHits(data({ steps: { a: [step({ thought: 'Le CTA est caché' })] } })), 1);
  assert.equal(jargonHits(data({ steps: { a: [step({ thought: "L'interface, le Header" })] } })), 2);
  assert.equal(jargonHits(data({ steps: { a: [step({ thought: "Je suis perdu, puis je lis lui aujourd'hui" })] } })), 0);
  assert.equal(detourRate(data({ steps: { a: [detour(), straight(), straight(), straight()] } })), 0.25);
  const tie = step({ candidates: [cand('a', 0.5), cand('b', 0.5)], chosen: cand('b', 0.5) });
  assert.equal(detourRate(data({ steps: { a: [tie] } })), 0, 'à égalité, pas de détour');
  assert.equal(detourRate(data()), 0);
  assert.equal(maxConcurrent(data({ steps: { a: [step({ t: 0 }), step({ t: 10 })], b: [step({ t: 5 }), step({ t: 15 })], c: [step({ t: 20 }), step({ t: 30 })] } })), 2);
  assert.equal(maxConcurrent(data({ steps: { a: [step({ t: 0 }), step({ t: 10 })], b: [step({ t: 10 }), step({ t: 20 })], c: [] } })), 2);
  assert.equal(scoreGap(withScore(62), withScore(58)), 4);
  assert.ok(Number.isNaN(scoreGap(withScore(62), data())));
});

test('rapport : durée arrondie, erreurs, visites interrompues, preuves des « trouvé »', () => {
  const d = data({
    run: { url: 'http://x', startedAt: 0, finishedAt: 119600, errors: 2 },
    casting: [profile({ id: 'a', patience: 6 }), profile({ id: 'b', patience: 6 }), profile({ id: 'c', patience: 2 }),
              profile({ id: 'd', goal: { kind: 'call', label: 'Appeler' } })],
    outcomes: [outcome({ dummyId: 'a' }), outcome({ dummyId: 'b', status: 'gave_up', reason: 'out_of_patience', steps: 1, score: 0 }),
               outcome({ dummyId: 'c', status: 'gave_up', reason: 'out_of_patience', steps: 2, score: 0 }), outcome({ dummyId: 'd' })],
    steps: { a: [step({ end: 'done', thought: 'Garage', events: ['not_found'] }), step({ end: 'done', thought: 'Samedi 9h – 12h' })],
             b: [step()], c: [step(), step()], d: [step({ end: 'done', thought: 'le numéro en haut' })] },
  });
  const r = report('essai', d).join('\n');
  assert.match(r, /^Durée : 2 min 0 s$/m);
  assert.match(r, /^Base scriptée : P1, P6, P9 peuvent sortir sans difficulté réelle\.$/m);
  assert.match(r, /^Erreurs de l'outil : 2$/m);
  assert.match(r, /^Visites interrompues : 1 \(b\)$/m, 'c a usé sa patience : pas interrompu');
  assert.match(r, /\n {2}a \(horaires\) : « Samedi 9h – 12h »\n/);
  assert.doesNotMatch(r, /le numéro en haut/, 'un appel n\'est pas un « trouvé »');
});

test('rapport : réussites non vérifiées (image), avec la capture du done', () => {
  const d = data({ casting: [profile({ id: 'a' }), profile({ id: 'b' }), profile({ id: 'c' })],
    outcomes: [outcome({ dummyId: 'a', unverified: true }), outcome({ dummyId: 'b' }), outcome({ dummyId: 'c', unverified: true })],
    steps: { a: [step({ shot: '01.png' }), step({ end: 'done', thought: 'Je lis « Samedi 9h – 12h »', unverified: true, shot: '02.png' })],
             b: [step({ end: 'done', thought: 'Garage' })], c: [step({ end: 'done', thought: 'Fermé le dimanche', unverified: true })] } });
  assert.match(report('.dummies/essai', d).join('\n'), new RegExp('\nRéussites non vérifiées \\(image\\) :\n'
    + ' {2}a \\(horaires\\) : « Je lis « Samedi 9h – 12h » » · \\.dummies/essai/a/02\\.png\n'
    + ' {2}c \\(horaires\\) : « Fermé le dimanche »\nMots de jargon'));
});

test('loadRun lit un dossier écrit à la main', () => {
  const dir = mkdtempSync(join(tmpdir(), 'check-'));
  try {
    assert.throws(() => loadRun(dir), /run\.json manquant/);
    writeFileSync(join(dir, 'run.json'), JSON.stringify({ url: 'http://x', startedAt: 0, count: 2 }));
    assert.throws(() => loadRun(dir), /test pas terminé \(finish\)/, 'écrit dès le départ, fini par finish');
    writeFileSync(join(dir, 'run.json'), JSON.stringify({ url: 'http://x', startedAt: 0, finishedAt: 5, count: 2 }));
    writeFileSync(join(dir, 'casting.json'), JSON.stringify([profile({ id: 'a' }), profile({ id: 'b' })]));
    mkdirSync(join(dir, 'a'));
    writeFileSync(join(dir, 'a', 'steps.jsonl'), JSON.stringify(step({ t: 1 })) + '\n' + JSON.stringify(step({ t: 2 })) + '\n');
    writeFileSync(join(dir, 'a', 'result.json'), JSON.stringify(outcome()));
    mkdirSync(join(dir, 'b'));
    const d = loadRun(dir);
    assert.deepEqual(d.steps, { a: [step({ t: 1 }), step({ t: 2 })], b: [] });
    assert.equal(d.outcomes.length, 1);
  } finally { rmSync(dir, { recursive: true }); }
});
