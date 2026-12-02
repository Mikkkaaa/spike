import test from 'node:test';
import assert from 'node:assert/strict';
import { parseCSV, findGaps } from '../src/csv.mjs';
import { analyze, buildSummary, findHistoricalSignals } from '../src/analysis.mjs';
const weeks = 'date,value\n2025-01-06,0\n2025-01-13,0\n2025-01-20,0\n2025-01-27,0\n2025-02-03,3\n2025-02-10,1';
test('parses weekly series and computes deviation with zero baseline safely',()=>{
 const rows=parseCSV(weeks), result=analyze(rows,'2025-02-03','2025-02-10');
 assert.equal(result.baseline,0);assert.equal(result.actual,2);assert.equal(result.deviation,2);assert.equal(result.percent,null);
});
test('accepts calendar months and identifies missing periods',()=>{
 const rows=parseCSV('date,value\n2024-01-01,2\n2024-03-01,4');
 assert.deepEqual(findGaps(rows,'month'),['2024-02-01']);
});
test('rejects duplicate dates and non-monday weekly dates',()=>{
 assert.throws(()=>parseCSV('date,value\n2025-01-06,1\n2025-01-06,2'),/Повторяется/);
 assert.throws(()=>parseCSV('date,value\n2024-04-08,1', 'month'),/первое число/);
 assert.throws(()=>parseCSV('date,value\n2025-01-07,1'),/понедельник/);
});
test('rejects a campaign without four pre-period observations',()=>{
 const rows=parseCSV(weeks);assert.throws(()=>analyze(rows,'2025-01-27','2025-02-03'),/минимум 4/);
});
test('rejects mixed monthly and weekly cadence',()=>assert.throws(()=>parseCSV('date,value\n2025-01-01,1\n2025-01-06,2'),/смешивать/));
test('rejects blank values instead of treating them as zero',()=>{
 assert.throws(()=>parseCSV('date,value\n2025-01-06,'),/не может быть пустым/);
});
test('handles a weekly Monday that falls on the first day of a month',()=>{
 const rows=parseCSV('date,value\n2024-04-01,1\n2024-04-08,2');assert.equal(rows.length,2);
});

test('summarizes direction, figures, dates, earlier peak, and caveat',()=>{
 const rows=parseCSV('date,value\n2025-01-06,2\n2025-01-13,4\n2025-01-20,3\n2025-01-27,2\n2025-02-03,3\n2025-02-10,2');
 const result=analyze(rows,'2025-02-03','2025-02-10');
 const summary=buildSummary(rows,result,'2025-02-03','2025-02-10','запросов');
 assert.match(summary,/ниже базового уровня/);assert.match(summary,/2025-01-13/);assert.match(summary,/2025-02-03/);assert.match(summary,/не доказывает эффект рекламы/);
});

test('normalizes equal decimal averages and reports a neutral direction',()=>{
 const rows=parseCSV('date,value\n2025-01-06,0.1\n2025-01-13,0.1\n2025-01-20,0.1\n2025-01-27,0.1\n2025-02-03,0.1\n2025-02-10,0.1\n2025-02-17,0.1');
 const result=analyze(rows,'2025-02-03','2025-02-17');
 assert.equal(result.deviation,0);assert.equal(result.percent,0);
 assert.match(buildSummary(rows,result,'2025-02-03','2025-02-17','п. индекса'),/на базовом уровне/);
});

test('finds historical increases against the immediately preceding four periods',()=>{
 const rows=parseCSV('date,value\n2025-01-06,1\n2025-01-13,1\n2025-01-20,1\n2025-01-27,1\n2025-02-03,1.3\n2025-02-10,0\n2025-02-17,3');
 const signals=findHistoricalSignals(rows);
 assert.deepEqual(signals.map(signal=>signal.date),['2025-02-03','2025-02-17']);
 assert.ok(Math.abs(signals[0].percent-30)<1e-9);
});

test('includes a decimal increase exactly at the threshold and excludes a real increase below it',()=>{
 const rows=parseCSV('date,value\n2025-01-06,0.9\n2025-01-13,0.9\n2025-01-20,0.9\n2025-01-27,0.9\n2025-02-03,1.17\n2025-02-10,1.169999');
 assert.deepEqual(findHistoricalSignals(rows).map(signal=>signal.date),['2025-02-03']);
});

test('marks increases after a zero comparison base as unscorable, not infinite',()=>{
 const rows=parseCSV('date,value\n2025-01-06,0\n2025-01-13,0\n2025-01-20,0\n2025-01-27,0\n2025-02-03,2');
 assert.deepEqual(findHistoricalSignals(rows),[{date:'2025-02-03',value:2,baseline:0,percent:null,unscorable:true}]);
});

test('requires campaign dates to match recorded period boundaries',()=>{
 const rows=parseCSV(weeks);assert.throws(()=>analyze(rows,'2025-02-04','2025-02-10'),/совпадать с началом периода/);
});

test('imports Russian monthly Wordstat CSV with BOM, semicolons, grouped counts, and extra fields', async () => {
 const { isWordstatMonthlyCSV, parseWordstatMonthlyCSV } = await import('../src/csv.mjs');
 const text = '\uFEFFПериод;Число запросов;Доля от всех запросов, %;Динамика\rсентябрь 2026;150 039;0,00129;\rоктябрь 2026;33 104;0,00031;';
 assert.equal(isWordstatMonthlyCSV(text), true);
 assert.deepEqual(parseWordstatMonthlyCSV(text), [
  { date: '2026-09-01', value: 150039 },
  { date: '2026-10-01', value: 33104 },
 ]);
});

test('rejects malformed monthly Wordstat CSV without relaxing date,value parsing', async () => {
 const { parseWordstatMonthlyCSV } = await import('../src/csv.mjs');
 assert.throws(() => parseWordstatMonthlyCSV('Период;Число запросов\nсентябрь 2026;150 тыс.'), /целое число/);
 assert.throws(() => parseCSV('date,value\n2026-09-01,150 039', 'month'), /неотрицательным числом/);
});
