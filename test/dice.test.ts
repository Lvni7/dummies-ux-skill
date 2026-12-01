import { test } from 'node:test';
import assert from 'node:assert/strict';
import { rng, pick } from '../src/dice.ts';
import type { Candidate, Profile } from '../src/types.ts';
import { profile } from './helpers.ts';

test('rng reproductible', () => {
  const a = rng('x'), b = rng('x'), c = rng('y');
  const sa = [a(), a()], sb = [b(), b()];
  assert.deepEqual(sa, sb);
  assert.notEqual(sa[0], c());
});

test('pick : moins on est à l\'aise, plus on fait de détours', () => {
  const cands: Candidate[] = [{ action: 'tap', target: 'e1', p: 0.7, why: '' }, { action: 'tap', target: 'e2', p: 0.3, why: '' }];
  const ratio = (tech: Profile['tech']) => {
    const r = rng('s'); let top = 0;
    for (let i = 0; i < 2000; i++) if (pick(cands, r(), profile({ tech })).target === 'e1') top++;
    return top / 2000;
  };
  assert.ok(ratio('low') < ratio('high') - 0.04);
  assert.equal(pick([cands[0]], 0.99, profile()).target, 'e1');
});

test('pick : probabilités nulles = tirage uniforme', () => {
  const cands: Candidate[] = [{ action: 'back', p: 0, why: '' }, { action: 'scroll', p: 0, why: '' }];
  assert.equal(pick(cands, 0.1, profile()).action, 'back');
  assert.equal(pick(cands, 0.9, profile()).action, 'scroll');
});
