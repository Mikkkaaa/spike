import test from 'node:test';
import assert from 'node:assert/strict';
import { findPlacements, normalizeBrand } from '../src/placements.mjs';

const placements = [
  { brand: 'Альфа-Банк', aliases: ['Альфа'], date: '2025-02-01' },
  { brand: 'Яндекс', aliases: ['Yandex'], date: '2025-01-01' },
];

test('normalizes Cyrillic case, ё, and punctuation', () => {
  assert.equal(normalizeBrand('Ёлка-Медиа, ООО'), 'елка медиа ооо');
});

test('matches full names, aliases, and sensible partial brand queries', () => {
  assert.deepEqual(findPlacements('АЛЬФА банк', placements), [placements[0]]);
  assert.deepEqual(findPlacements('альфа', placements), [placements[0]]);
  assert.deepEqual(findPlacements('yand', placements), [placements[1]]);
});

test('sorts matching placements by newest date and ignores very short queries', () => {
  const matches = findPlacements('а', placements);
  assert.deepEqual(matches, []);
  assert.deepEqual(findPlacements('банк', [...placements, { brand: 'Альфа Банк', aliases: [], date: '2025-03-01' }]).map(item => item.date), ['2025-03-01', '2025-02-01']);
});

test('matches Т-Банк without false matches on the separate word банк', async () => {
  const { OPEN_PLACEMENTS } = await import('../src/open-placements.mjs');
  const matches = findPlacements('Т-Банк', OPEN_PLACEMENTS);
  assert.equal(matches.length, 3);
  assert.ok(matches.every(item => item.brand === 'Т-Банк'));
});
