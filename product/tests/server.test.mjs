import test from "node:test";
import assert from "node:assert/strict";
import { request as httpRequest } from "node:http";
import { createAppServer } from "../server.mjs";

async function withServer(options, run) {
  const server = createAppServer(options);
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  try { await run(`http://127.0.0.1:${server.address().port}`); }
  finally { await new Promise((resolve, reject) => server.close((error) => error ? reject(error) : resolve())); }
}

const request = (base, body, headers = {}) => fetch(`${base}/api/wordstat`, {
  method: "POST",
  headers: { Origin: base, "Content-Type": "application/json", ...headers },
  body: JSON.stringify(body),
});

test("local readiness requires both Wordstat settings", async () => {
  for (const [env, available] of [[{}, false], [{YANDEX_API_KEY: "test"}, false],
    [{YANDEX_FOLDER_ID: "folder"}, false], [{YANDEX_API_KEY: "test", YANDEX_FOLDER_ID: "folder"}, true]]) {
    await withServer({env}, async base => {
      const response = await fetch(base + "/api/health");
      assert.deepEqual(await response.json(), {available});
    });
  }
});

test("proxies a validated weekly query and converts counts to analysis rows", async () => {
  let upstreamUrl, upstreamOptions;
  await withServer({
    env: { YANDEX_API_KEY: "test-secret", YANDEX_FOLDER_ID: "folder" },
    fetchImpl: async (url, options) => {
      upstreamUrl = url; upstreamOptions = options;
      return Response.json({ results: [
        { date: "2025-01-06T00:00:00Z", count: "1" },
        { date: "2025-01-13T00:00:00Z", count: "2" },
        { date: "2025-01-20T00:00:00Z", count: "3" },
        { date: "2025-01-27T00:00:00Z", count: "2" },
        { date: "2025-02-03T00:00:00Z", count: "4" },
      ] });
    },
  }, async (base) => {
    const response = await request(base, { phrase: "coffee", cadence: "week", start: "2025-02-03", end: "2025-02-03" });
    assert.equal(response.status, 200);
    assert.deepEqual(await response.json(), { rows: [
      { date: "2025-01-06", value: 1 }, { date: "2025-01-13", value: 2 },
      { date: "2025-01-20", value: 3 }, { date: "2025-01-27", value: 2 },
      { date: "2025-02-03", value: 4 },
    ] });
  });
  assert.equal(upstreamUrl, "https://searchapi.api.cloud.yandex.net/v2/wordstat/dynamics");
  assert.equal(upstreamOptions.headers.Authorization, "Api-Key test-secret");
  assert.deepEqual(JSON.parse(upstreamOptions.body), {
    phrase: "coffee", period: "PERIOD_WEEKLY", fromDate: "2025-01-06T00:00:00Z",
    toDate: "2025-02-09T00:00:00Z", folderId: "folder",
  });
});

test("rejects invalid dates, periods beyond documented cutoff, and cross-origin calls before upstream", async () => {
  let calls = 0;
  await withServer({ env: { YANDEX_API_KEY: "secret", YANDEX_FOLDER_ID: "folder" }, fetchImpl: async () => { calls++; } }, async (base) => {
    assert.equal((await request(base, { phrase: "x", cadence: "week", start: "2025-01-07", end: "2025-01-13" })).status, 400);
    const future = await request(base, { phrase: "x", cadence: "week", start: "2026-10-05", end: "2026-10-05" });
    assert.match((await future.json()).error, /7 октября 2026 года/);
    assert.equal((await request(base, { phrase: "x", cadence: "month", start: "2025-01-01", end: "2025-02-01" }, { Origin: "http://attacker.example" })).status, 403);
    assert.equal((await fetch(`${base}/api/wordstat`, { method: "POST", headers: { "Content-Type": "application/json" }, body: "null" })).status, 403);
    assert.equal((await fetch(`${base}/api/wordstat`, { method: "POST", headers: { Origin: base, "Content-Type": "text/plain" }, body: "{}" })).status, 415);
    assert.equal((await request(base, null)).status, 400);
    assert.equal(calls, 0);
  });
});

test("does not call upstream without credentials or for malformed response rows", async () => {
  let calls = 0;
  await withServer({ env: {}, fetchImpl: async () => { calls++; return Response.json({ results: [] }); } }, async (base) => {
    const missing = await request(base, { phrase: "x", cadence: "week", start: "2025-01-06", end: "2025-01-06" });
    assert.equal(missing.status, 503);
  });
  await withServer({ env: { YANDEX_API_KEY: "secret", YANDEX_FOLDER_ID: "folder" }, fetchImpl: async () => { calls++; return Response.json({ results: [{ date: "2025-01-06T00:00:00Z", count: "NaN" }] }); } }, async (base) => {
    const malformed = await request(base, { phrase: "x", cadence: "week", start: "2025-01-06", end: "2025-01-06" });
    assert.equal(malformed.status, 502);
    assert.match((await malformed.json()).error, /некорректные/);
    assert.equal(calls, 1);
  });
});

test("rejects empty, incomplete, and out-of-range upstream coverage", async () => {
  for (const results of [
    [],
    [{ date: "2025-01-06T00:00:00Z", count: "1" }],
    [
      { date: "2025-01-06T00:00:00Z", count: "1" },
      { date: "2025-01-13T00:00:00Z", count: "1" },
      { date: "2025-01-20T00:00:00Z", count: "1" },
      { date: "2025-01-27T00:00:00Z", count: "1" },
      { date: "2025-02-10T00:00:00Z", count: "1" },
    ],
  ]) {
    await withServer({ env: { YANDEX_API_KEY: "secret", YANDEX_FOLDER_ID: "folder" }, fetchImpl: async () => Response.json({ results }) }, async (base) => {
      const response = await request(base, { phrase: "фраза", cadence: "week", start: "2025-02-03", end: "2025-02-03" });
      assert.equal(response.status, 502);
      assert.match((await response.json()).error, /неполный диапазон/);
    });
  }
});

test("preserves a Cyrillic phrase split across request chunks", async () => {
  let forwardedPhrase;
  const results = ["2025-01-06", "2025-01-13", "2025-01-20", "2025-01-27", "2025-02-03"]
    .map((date, index) => ({ date: `${date}T00:00:00Z`, count: String(index + 1) }));
  await withServer({ env: { YANDEX_API_KEY: "secret", YANDEX_FOLDER_ID: "folder" }, fetchImpl: async (_url, options) => {
    forwardedPhrase = JSON.parse(options.body).phrase;
    return Response.json({ results });
  } }, async (base) => {
    const body = Buffer.from(JSON.stringify({ phrase: "фраза поиска", cadence: "week", start: "2025-02-03", end: "2025-02-03" }));
    const split = body.indexOf(Buffer.from("ф")) + 1;
    const response = await new Promise((resolve, reject) => {
      const url = new URL("/api/wordstat", base);
      const req = httpRequest(url, { method: "POST", headers: { Origin: base, "Content-Type": "application/json" } }, resolve);
      req.on("error", reject);
      req.write(body.subarray(0, split));
      req.end(body.subarray(split));
    });
    assert.equal(response.statusCode, 200);
  });
  assert.equal(forwardedPhrase, "фраза поиска");
});

test("serves static files from dist on the same loopback origin", async () => {
  await withServer({}, async (base) => {
    const response = await fetch(`${base}/`);
    assert.equal(response.status, 200);
    assert.match(response.headers.get("content-security-policy"), /script-src 'self'/);
    assert.match(await response.text(), /Spike/);
  });
});
