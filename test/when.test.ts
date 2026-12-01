import { test } from 'node:test';
import assert from 'node:assert/strict';
import { inputValue } from '../src/when.ts';

const NOW = new Date(2026, 11, 1); // 1er décembre 2026
test('dates écrites comme on les dit', () => {
  for (const [text, want] of [['15/12/2026', '2026-12-15'], ['2026-12-15', '2026-12-15'], ['15-12-2026', '2026-12-15'],
    ['15.12.2026', '2026-12-15'], ['15/12/26', '2026-12-15'], ['15 décembre 2026', '2026-12-15'], ['mardi 15 Décembre 2026', '2026-12-15'],
    ['le 15 dec. 2026', '2026-12-15'], ['1er janvier 2027', '2027-01-01'], ['15 décembre', '2026-12-15'],
    ['15 janvier', '2027-01-15'], ['3/1', '2027-01-03'], ['5 juin 2027', '2027-06-05'], ['5 juil 2027', '2027-07-05'], ['15 janvier 28', '2028-01-15']])
    assert.equal(inputValue('date', text, NOW), want, text);
  for (const text of ['31/02/2026', '15/13/2026', 'demain', 'la semaine prochaine', '', '2026', '15/12/202', '15/12/20267', '1/1/1'])
    assert.equal(inputValue('date', text, NOW), null, text);
});
test('heures, date et heure', () => {
  for (const [text, want] of [['14h30', '14:30'], ['14 h 30', '14:30'], ['9h', '09:00'], ['14:05', '14:05'], ['à 10h', '10:00'], ['14 heures 30', '14:30']])
    assert.equal(inputValue('time', text, NOW), want, text);
  for (const text of ['25h', '14h75', 'midi', '']) assert.equal(inputValue('time', text, NOW), null, text);
  assert.equal(inputValue('datetime-local', '15/12/2026 14h30', NOW), '2026-12-15T14:30');
  assert.equal(inputValue('datetime-local', '15 janvier 2027 14h30', NOW), '2027-01-15T14:30');
  assert.equal(inputValue('datetime-local', '15 janvier 14h30', NOW), '2027-01-15T14:30');
  assert.equal(inputValue('datetime-local', '15/12/2026', NOW), null, 'il manque l\'heure');
  assert.equal(inputValue('datetime-local', '2026-12-15T14:30', NOW), '2026-12-15T14:30', 'ISO');
});
test('l\'après-midi et le soir', () => {
  for (const [text, want] of [['2h de l\'après-midi', '14:00'], ['2h30 de l’après midi', '14:30'], ['8h du soir', '20:00'],
    ['2h du matin', '02:00'], ['14h de l\'après-midi', '14:00'], ['bonsoir, 8h', '08:00'], ['8h, rasoir en main', '08:00']])
    assert.equal(inputValue('time', text, NOW), want, text);
  assert.equal(inputValue('datetime-local', '15/12/2026 à 8h du soir', NOW), '2026-12-15T20:00');
});
