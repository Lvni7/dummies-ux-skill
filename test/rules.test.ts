import { test } from 'node:test';
import assert from 'node:assert/strict';
import { addFrustration, dummyScore, scoreColor, siteScore } from '../src/rules.ts';
import type { LeaveReason, Outcome } from '../src/types.ts';
import { profile } from './helpers.ts';

test('dummyScore', () => {
  assert.equal(dummyScore({ status: 'gave_up', frustration: 10 }), 0);
  assert.equal(dummyScore({ status: 'success', frustration: 20 }), 100);
  assert.equal(dummyScore({ status: 'success', frustration: 60 }), 70);   // 90 − (f−20)×40/80
  assert.equal(dummyScore({ status: 'success', frustration: 100 }), 50);
});
test('siteScore exclut bot_blocked', () => {
  const o = (score: number, reason?: LeaveReason) => ({ score, reason } as Outcome);
  assert.equal(siteScore([o(100), o(0), o(0, 'bot_blocked')]), 50);
  assert.equal(siteScore([o(0, 'bot_blocked')]), null);
});
test('scoreColor', () => {
  assert.equal(scoreColor(49), 'red'); assert.equal(scoreColor(50), 'orange');
  assert.equal(scoreColor(89), 'orange'); assert.equal(scoreColor(90), 'green');
});
test('addFrustration', () => {
  assert.equal(addFrustration(10, ['dead_click'], profile({ tech: 'low', stress: 2 })), 55);
  assert.equal(addFrustration(90, ['pdf'], profile({ tech: 'low', stress: 2 })), 100);   // plafond
  assert.equal(addFrustration(0, [], profile()), 0);
});
