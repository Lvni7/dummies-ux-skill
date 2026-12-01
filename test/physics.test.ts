import { test } from 'node:test';
import assert from 'node:assert/strict';
import { misTap, readingMs, typeMs, NETWORK } from '../src/physics.ts';
import { profile } from './helpers.ts';

test('misTap', () => {
  assert.equal(misTap({ w: 48, h: 48 }, profile({ dexterity: 'low' }), 0), false);
  assert.equal(misTap({ w: 22, h: 22 }, profile({ dexterity: 'low' }), 0.39), true);   // seuil 0.4
  assert.equal(misTap({ w: 22, h: 22 }, profile({ dexterity: 'low' }), 0.41), false);
  assert.equal(misTap({ w: 60, h: 22 }, profile({ dexterity: 'normal' }), 0.14), true); // min(w,h), seuil 0.15
});

test('lecture et frappe', () => {
  assert.equal(readingMs(230, profile({ age: 30 })), 60000);
  assert.equal(readingMs(160, profile({ age: 70 })), 60000);
  assert.equal(readingMs(150, profile({ age: 70, vision: 'screenreader' })), 60000);
  assert.equal(typeMs('abc', profile({ tech: 'low' })), 1350);
  assert.equal(typeMs('ab', profile({ tech: 'high' })), 300);
});

test('réseau', () => {
  assert.equal(NETWORK.fast, null);
  assert.deepEqual(NETWORK.slow4g, { downloadKbps: 1600, latencyMs: 150 });
});
