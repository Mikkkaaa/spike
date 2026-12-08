import assert from "node:assert/strict";
import test from "node:test";
import { collectWordstat } from "../tools/wordstat-three.mjs";

const env = { YANDEX_API_KEY: "test-key", YANDEX_FOLDER_ID: "folder" };
const spans = [
  ["2025-02-03", "2025-04-06"], ["2025-09-01", "2025-11-02"], ["2026-06-29", "2026-08-30"],
];
test("three full weekly windows exclude launch and retain genuine zero counts", async () => {
  let calls = 0;
  const result = await collectWordstat({ env, fetchImpl: async (url, options) => {
    assert.equal(url, "https://searchapi.api.cloud.yandex.net/v2/wordstat/dynamics");
    const body = JSON.parse(options.body), span = spans[calls++];
    assert.deepEqual([body.fromDate.slice(0, 10), body.toDate.slice(0, 10)], span);
    assert.equal(options.redirect, "error");
    assert.equal(body.period, "PERIOD_WEEKLY");
    const results = [0, 0, 0, 0, 100000, 10, 12, 14, 16].map((n, i) => ({
      date: new Date(Date.parse(body.fromDate) + i * 7 * 86400000).toISOString(), count: String(n),
    }));
    return Response.json({ results: results.reverse() });
  }});
  assert.equal(calls, 3);
  for (const report of result.reports) {
    assert.equal(report.before.meanWeeklyCount, 0);
    assert.equal(report.after.meanWeeklyCount, 13);
    assert.equal(report.deltaWeeklyCount, 13);
    assert.equal(report.deltaPercent, null);
    assert.equal(report.weeks[4].period, "launch_excluded");
  }
  assert.ok(!JSON.stringify(result).includes(env.YANDEX_API_KEY));
});

test("missing settings, unauthorized requests, and incomplete weeks produce no fabricated results", async () => {
  await assert.rejects(collectWordstat({ env: {}, fetchImpl: () => assert.fail() }), /YANDEX_API_KEY/);
  await assert.rejects(collectWordstat({ env, fetchImpl: async () => new Response(null, {status: 403}) }), /HTTP 403/);
  await assert.rejects(collectWordstat({ env, fetchImpl: async () => Response.json({results: []}) }), /неполный/);
});
