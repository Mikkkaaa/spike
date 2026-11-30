import assert from 'node:assert/strict';
import test from 'node:test';
import { deleteReport, readHistory, saveReport } from '../src/history.mjs';

function memoryStorage(initial = null) {
  let value = initial;
  return { getItem: () => value, setItem: (_key, next) => { value = next; } };
}

const rows = [
  { date: '2026-01-05', value: 100 },
  { date: '2026-01-12', value: 100 },
  { date: '2026-01-19', value: 100 },
  { date: '2026-01-26', value: 100 },
  { date: '2026-02-02', value: 120 },
];
const input = { name: '  Кампания  ', rows, cadence: 'week', start: '2026-02-02', end: '2026-02-02' };

test('creates independent snapshots, newest first, and deletes by ID', () => {
  const storage = memoryStorage();
  const first = saveReport(input, storage);
  const second = saveReport({ ...input, name: 'Вторая кампания' }, storage);
  assert.equal(first.name, 'Кампания');
  assert.notEqual(first.id, second.id);
  assert.deepEqual(readHistory(storage), [second, first]);
  assert.deepEqual(deleteReport(first.id, storage), [second]);
  assert.deepEqual(readHistory(storage), [second]);
});

test('stores only chart values and supported public source fields', () => {
  const storage = memoryStorage();
  const snapshot = saveReport({
    ...input,
    fileName: 'private.csv',
    rows: rows.map(row => ({ ...row, raw: 'extra cell' })),
    source: { source: 'Public', sourceUrl: 'javascript:alert(1)', unit: 'пункты индекса', token: 'private' },
  }, storage);
  assert.deepEqual(snapshot.rows, rows);
  assert.deepEqual(snapshot.source, { source: 'Public', unit: 'пункты индекса' });
  assert.equal(snapshot.fileName, undefined);
});

test('does not persist reports marked as current-session-only', () => {
  const storage = memoryStorage();
  assert.throws(() => saveReport({ ...input, ephemeral: true }, storage), /текущей сессии/);
  assert.deepEqual(readHistory(storage), []);
});

test('ignores damaged history and propagates storage failures for the UI', () => {
  assert.deepEqual(readHistory(memoryStorage('{bad json')), []);
  const storage = { ...memoryStorage(), setItem: () => { throw Error('Storage is full'); } };
  assert.throws(() => saveReport(input, storage), /Storage is full/);
});

test('skips impossible calendar dates without losing valid reports', () => {
  const storage = memoryStorage();
  const valid = saveReport(input, storage);
  const invalid = {
    ...valid,
    id: 'invalid',
    start: '2026-14-01',
    end: '2026-14-01',
    rows: [{ date: '2026-14-01', value: 2 }],
  };
  assert.deepEqual(readHistory(memoryStorage(JSON.stringify([invalid, valid]))), [valid]);
});
