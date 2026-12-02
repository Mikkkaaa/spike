import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { parsePlacementCSV, dedupeImportedPlacements } from '../src/placement-import.mjs';
import { OPEN_PLACEMENTS } from '../src/open-placements.mjs';
import { findPlacements } from '../src/placements.mjs';

const header = 'source,creative_id,brand,title,date,time,channel,city,url';
const row = 'AdMonitor,ad-4,Сбер,Ролик,2026-06-02,08:15,ТВ,Москва,https://admonitor.ru/card/4';

test('imports quoted comma rows as airings and never as a launch', () => {
  const [placement] = parsePlacementCSV(`${header}\nAdMonitor,ad-4,Сбер,"Ролик, рядом",2026-06-02,08:15,ТВ,Москва,https://admonitor.ru/card/4`);
  assert.equal(placement.kind, 'airing');
  assert.equal(placement.imported, true);
  assert.equal(placement.title, 'Ролик, рядом');
  assert.match(placement.details, /импортированной выгрузки/);
});

test('drops exact duplicate event ids but keeps another airing time', () => {
  const rows = parsePlacementCSV(`${header}\n${row}\n${row}\n${row.replace('08:15', '08:30')}`);
  assert.equal(rows.length, 2);
  assert.equal(dedupeImportedPlacements(rows.slice(0, 1), rows).length, 1);
});

test('rejects invalid dates and untrusted or non-HTTPS URLs atomically', () => {
  assert.throws(() => parsePlacementCSV(`${header}\n${row.replace('2026-06-02', '2026-02-30')}`), /дата/);
  assert.throws(() => parsePlacementCSV(`${header}\n${row.replace('https://admonitor.ru', 'http://admonitor.ru')}`), /HTTPS/);
  assert.throws(() => parsePlacementCSV(`${header}\n${row.replace('admonitor.ru', 'example.com')}`), /HTTPS/);
});

test('accepts semicolon files and Mediascope source with matching trusted host', () => {
  const [placement] = parsePlacementCSV(`source;creative_id;brand;title;date;time;channel;city;url\nMediascope;42;Бренд;"Ролик, версия 2";2026-06-02;08:15;ТВ;Москва;https://mediascope.net/card/42`);
  assert.equal(placement.source, 'Mediascope');
  assert.equal(placement.title, 'Ролик, версия 2');
});

test('deduplicates the real sample against confirmed linked airings and reimport', async () => {
  const csv = await readFile(new URL('../examples/admonitor-open-cards.csv', import.meta.url), 'utf8');
  const parsed = parsePlacementCSV(csv);
  assert.equal(parsed.length, 20);
  const imported = dedupeImportedPlacements(OPEN_PLACEMENTS, parsed);
  assert.equal(imported.length, 18);
  assert.equal(dedupeImportedPlacements([...OPEN_PLACEMENTS, ...imported], parsed).length, 0);
  const barsik = OPEN_PLACEMENTS.filter((item) => item.creativeId === '-2583386');
  assert.equal(barsik.length, 2);
  assert.ok(barsik.every((item) => item.campaignId === 'tbank-barsik-2026'));
});

test('accumulates disjoint imports and lets known brand aliases find canonical imported names', async () => {
  const csv = await readFile(new URL('../examples/admonitor-open-cards.csv', import.meta.url), 'utf8');
  const rows = parsePlacementCSV(csv);
  let imported = [];
  for (const batch of [rows.slice(0, 10), rows.slice(10), rows.slice(0, 10)]) {
    const added = dedupeImportedPlacements([...OPEN_PLACEMENTS, ...imported], batch);
    imported = [...imported, ...added];
  }
  assert.equal(imported.length, 18);
  const sberMatches = findPlacements('Сбербанк', [...OPEN_PLACEMENTS, ...imported]);
  assert.ok(sberMatches.some((item) => item.imported && item.brand === 'Сбер'));
  assert.ok(sberMatches.some((item) => !item.imported && item.brand === 'Сбер'));
});
