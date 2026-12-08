import assert from "node:assert/strict";
import test from "node:test";
import { compareWeeklyRows, measuredReport } from "../src/measured.mjs";

const campaign = { launch: { brand: "Х5 Клуб", date: "2025-03-05" } };
function fixture() {
  const weeks = [80, 120, 110, 90, 9999, 100, 150, 125, 125].map((count, i) => ({
    monday: new Date(Date.UTC(2025, 1, 3 + i * 7)).toISOString().slice(0, 10),
    count, period: i < 4 ? "before" : i === 4 ? "launch_excluded" : "after",
  }));
  return { source: "Яндекс Вордстат, вкладка «Динамика»", fetchedAt: "2026-12-08", regions: "all", devices: "all",
    reports: [{phrase:"x5 клуб", launch: campaign.launch.date, weeks}] };
}
test("measured report includes nine chart points but only four weeks per mean", () => {
  const m = measuredReport(fixture(), campaign);
  assert.equal(m.rows.length, 9);
  assert.equal(m.source, "Яндекс Вордстат, вкладка «Динамика»");
  assert.match(m.description, /2025-03-03/);
  assert.deepEqual([m.start, m.end], ["2025-03-10", "2025-03-31"]);
  const result = compareWeeklyRows(m.rows, m.start, m.end, m.excludedWeek);
  assert.deepEqual([result.baseline, result.actual, result.percent], [100, 125, 25]);
  assert.equal(result.history.length, 4);
});
test("invalid attribution, unmatched campaign, missing week or synthetic value cannot produce a measured chart", () => {
  for (const change of [
    x => { x.source = "Демонстрационные данные"; }, x => { x.reports[0].phrase = "буквоед"; },
    x => { x.reports[0].weeks[4].count = null; }, x => { x.reports[0].weeks.pop(); },
    x => { x.reports[0].weeks[5].monday = x.reports[0].weeks[4].monday; }, x => { x.reports[0].launch = "2024-03-05"; },
  ]) {
    const snapshot = fixture(); change(snapshot);
    assert.equal(measuredReport(snapshot, campaign), null);
  }
  assert.equal(measuredReport({reports:[]}, campaign), null);
});
