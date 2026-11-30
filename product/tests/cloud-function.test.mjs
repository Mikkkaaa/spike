import test from "node:test";
import assert from "node:assert/strict";
import { generateKeyPairSync, sign } from "node:crypto";
import { handler } from "../cloud-function/index.mjs";

const ORIGIN = "https://mikkkaaa.github.io";
const BOT_ID = "123456";
const USER_ID = 987654321;
const NOW = Date.UTC(2026, 10, 30, 12, 0, 0);
const { publicKey, privateKey } = generateKeyPairSync("ed25519");
const pubHex = publicKey.export({ format: "der", type: "spki" }).subarray(-32).toString("hex");

function signedInitData({ userId = USER_ID, username, authDate = Math.floor(NOW / 1000), duplicate = false } = {}) {
  const fields = new Map([["auth_date", String(authDate)], ["user", JSON.stringify({ id: userId, first_name: "Pilot", ...(username ? { username } : {}) })], ["query_id", "query"]]);
  const canonical = [...fields].sort(([a], [b]) => a.localeCompare(b)).map(([key, value]) => `${key}=${value}`).join("\n");
  const signature = sign(null, Buffer.from(`${BOT_ID}:WebAppData\n${canonical}`), privateKey).toString("base64url");
  const pairs = [...fields, ["signature", signature], ["hash", "unused-by-third-party-validation"]];
  if (duplicate) pairs.push(["user", "{}"]);
  return new URLSearchParams(pairs).toString();
}

const event = (body, { initData = signedInitData(), method = "POST", origin = ORIGIN, headers = {} } = {}) => ({
  httpMethod: method,
  headers: { origin, "content-type": "application/json", "x-telegram-init-data": initData, ...headers },
  body: JSON.stringify(body),
});
const env = { TELEGRAM_BOT_ID: BOT_ID, TELEGRAM_PILOT_USER_IDS: String(USER_ID), WORDSTAT_QUOTA_BUCKET: "spike-private-quota-bucket" };
const context = { functionFolderId: "folder-id", token: { access_token: "runtime-token" } };
const results = ["2025-01-06", "2025-01-13", "2025-01-20", "2025-01-27", "2025-02-03"].map((date, i) => ({ date: `${date}T00:00:00Z`, count: String(i + 1) }));
const body = { phrase: "coffee", cadence: "week", start: "2025-02-03", end: "2025-02-03" };

test("accepts a signed allowlisted pilot request and reserves one fixed five-minute slot", async () => {
  const calls = [];
  const response = await handler(event(body), context, {
    env, now: () => NOW, publicKey: pubHex,
    fetchImpl: async (url, options) => {
      calls.push([url, options]);
      if (url.includes("storage.yandexcloud.net")) return new Response(null, { status: 200 });
      return Response.json({ results });
    },
  });
  assert.equal(response.statusCode, 200);
  assert.equal(response.headers["Access-Control-Allow-Origin"], ORIGIN);
  assert.deepEqual(JSON.parse(response.body).rows.map((row) => row.value), [1, 2, 3, 4, 5]);
  assert.match(calls[0][0], /wordstat-quota\/5986800$/);
  assert.equal(calls[0][1].headers["If-None-Match"], "*");
  assert.equal(calls[1][1].headers.Authorization, "Bearer runtime-token");
  assert.equal(calls[1][1].headers["x-data-logging-enabled"], "false");
  assert.equal(calls[1][1].redirect, "manual");
  assert.deepEqual(JSON.parse(calls[1][1].body), { phrase: "coffee", period: "PERIOD_WEEKLY", fromDate: "2025-01-06T00:00:00Z", toDate: "2025-02-09T00:00:00Z", folderId: "folder-id" });
  assert.doesNotMatch(response.body, /runtime-token|Pilot|987654321/);
});

test("requires exact origin, fresh nonduplicate signed allowlisted Telegram identity", async () => {
  let calls = 0;
  const opts = { env, now: () => NOW, publicKey: pubHex, fetchImpl: async () => { calls++; return new Response(null, { status: 200 }); } };
  for (const [initData, origin] of [
    ["", ORIGIN], [signedInitData({ duplicate: true }), ORIGIN], [signedInitData({ authDate: Math.floor(NOW / 1000) - 301 }), ORIGIN], [signedInitData({ authDate: Math.floor(NOW / 1000) + 31 }), ORIGIN], [signedInitData({ userId: USER_ID + 1 }), ORIGIN], [signedInitData(), "https://attacker.example"],
  ]) {
    const response = await handler(event(body, { initData, origin }), context, opts);
    assert.ok(response.statusCode === 401 || response.statusCode === 403);
  }
  assert.equal(calls, 0);
});

test("preflight is exact-origin and never contacts storage or Wordstat", async () => {
  const options = { httpMethod: "OPTIONS", headers: { origin: ORIGIN } };
  const response = await handler(options, {}, { fetchImpl: async () => assert.fail("unexpected network") });
  assert.equal(response.statusCode, 204);
  assert.equal(response.headers["Access-Control-Allow-Origin"], ORIGIN);
  assert.equal((await handler({ ...options, headers: { origin: "null" } })).statusCode, 403);
});

test("quota collision returns 429, fail-closed storage errors return 503, neither calls Wordstat", async () => {
  for (const [storageStatus, expected] of [[412, 429], [409, 429], [403, 503], [503, 503]]) {
    const calls = [];
    const response = await handler(event(body), context, { env, now: () => NOW, publicKey: pubHex, fetchImpl: async (url) => { calls.push(url); return new Response(null, { status: storageStatus }); } });
    assert.equal(response.statusCode, expected);
    assert.equal(calls.length, 1);
  }
  let calls = 0;
  const response = await handler(event(body), context, { env: { ...env, WORDSTAT_QUOTA_BUCKET: "bad.-bucket" }, now: () => NOW, publicKey: pubHex, fetchImpl: async () => { calls++; } });
  assert.equal(response.statusCode, 503);
  assert.equal(calls, 0);
});

test("rejects invalid payload before quota reservation and handles malformed upstream", async () => {
  let calls = 0;
  const opts = { env, now: () => NOW, publicKey: pubHex, fetchImpl: async (url) => { calls++; return url.includes("storage.yandexcloud.net") ? new Response(null, { status: 200 }) : Response.json({ results: [] }); } };
  assert.equal((await handler(event({ ...body, cadence: "day" }), context, opts)).statusCode, 400);
  assert.equal(calls, 0);
  assert.equal((await handler({ ...event(body), body: "x".repeat(16_385) }, context, opts)).statusCode, 413);
  assert.equal(calls, 0);
  assert.equal((await handler(event(body), context, opts)).statusCode, 502);
  assert.equal(calls, 2);
});

test("claims a configured username once, case-insensitively, and preserves access after rename", async () => {
  const store = new Map();
  const calls = [];
  const inviteEnv = { ...env, TELEGRAM_PILOT_USER_IDS: "", TELEGRAM_PILOT_USERNAMES: "Test_Pilot,Next_Pilot", TELEGRAM_PILOT_INVITES_BUCKET: "spike-private-invites" };
  const fetchImpl = async (url, options) => {
    if (!url.includes("storage.yandexcloud.net")) return Response.json({ results });
    if (url.includes("wordstat-quota/")) return new Response(null, { status: 200 });
    calls.push([url, options]);
    const key = url.split("/").slice(-1)[0];
    if (options.method === "GET") return store.has(key) ? new Response(store.get(key), { status: 200 }) : new Response(null, { status: 404 });
    if (store.has(key)) return new Response(null, { status: 412 });
    store.set(key, options.body);
    return new Response(null, { status: 200 });
  };
  const opts = { env: inviteEnv, now: () => NOW, publicKey: pubHex, fetchImpl };
  let response = await handler(event(body, { initData: signedInitData({ userId: USER_ID, username: "tEsT_pIlOt" }) }), context, opts);
  assert.equal(response.statusCode, 200);
  assert.equal(store.get("test_pilot"), String(USER_ID));
  assert.equal(calls.filter(([url, req]) => url.includes("wordstat-invites/") && req.method === "PUT").length, 1);

  response = await handler(event(body, { initData: signedInitData({ userId: USER_ID, username: "next_pilot" }) }), context, opts);
  assert.equal(response.statusCode, 200);
  assert.equal(store.has("next_pilot"), false);
  assert.doesNotMatch(response.body, /Test_Pilot|test_pilot|987654321/);
});

test("a claimed invite cannot be reused by another ID and storage/configuration failures fail closed", async () => {
  const inviteEnv = { ...env, TELEGRAM_PILOT_USER_IDS: "", TELEGRAM_PILOT_USERNAMES: "Test_Pilot", TELEGRAM_PILOT_INVITES_BUCKET: "spike-private-invites" };
  const opts = { env: inviteEnv, now: () => NOW, publicKey: pubHex, fetchImpl: async (url, options) => {
    if (options.method === "GET") return new Response("987654321", { status: 200 });
    return new Response(null, { status: 412 });
  } };
  const recycled = await handler(event(body, { initData: signedInitData({ userId: USER_ID + 1, username: "test_pilot" }) }), context, opts);
  assert.equal(recycled.statusCode, 401);
  for (const failure of [
    { env: { ...inviteEnv, TELEGRAM_PILOT_INVITES_BUCKET: "" }, fetchImpl: async () => assert.fail("unexpected storage request") },
    { env: inviteEnv, fetchImpl: async () => new Response(null, { status: 403 }) },
    { env: { ...inviteEnv, TELEGRAM_PILOT_USERNAMES: "valid_name,invalid-name" }, fetchImpl: async () => assert.fail("malformed configuration must not access storage") },
  ]) {
    const response = await handler(event(body, { initData: signedInitData({ userId: USER_ID + 2, username: "valid_name" }) }), context, { ...opts, ...failure });
    assert.equal(response.statusCode, 401);
  }
});

test("invalid request data and runtime configuration do not consume a username invite", async () => {
  const calls = [];
  const inviteEnv = { ...env, TELEGRAM_PILOT_USER_IDS: "", TELEGRAM_PILOT_USERNAMES: "Test_Pilot", TELEGRAM_PILOT_INVITES_BUCKET: "spike-private-invites" };
  const fetchImpl = async (url, options) => {
    calls.push([url, options]);
    if (url.includes("wordstat-quota/")) return new Response(null, { status: 200 });
    if (url.includes("wordstat-invites/") && options.method === "GET") return new Response(null, { status: 404 });
    if (url.includes("wordstat-invites/")) return new Response(null, { status: 200 });
    return Response.json({ results });
  };
  const opts = { env: inviteEnv, now: () => NOW, publicKey: pubHex, fetchImpl };
  const signed = signedInitData({ userId: USER_ID + 10, username: "test_pilot" });
  assert.equal((await handler(event({ ...body, cadence: "bad" }, { initData: signed }), context, opts)).statusCode, 400);
  assert.equal((await handler(event(body, { initData: signed }), { token: context.token }, opts)).statusCode, 503);
  assert.equal(calls.filter(([url]) => url.includes("wordstat-invites/")).length, 0);
  assert.equal((await handler(event(body, { initData: signed }), context, opts)).statusCode, 200);
  assert.equal(calls.filter(([url, request]) => url.includes("wordstat-invites/") && request.method === "PUT").length, 1);
});

test("conditional invite race rereads the winner and removed invites stay bound when re-added", async () => {
  const store = new Map();
  const inviteEnv = { ...env, TELEGRAM_PILOT_USER_IDS: "", TELEGRAM_PILOT_USERNAMES: "Test_Pilot", TELEGRAM_PILOT_INVITES_BUCKET: "spike-private-invites" };
  const fetchImpl = async (url, options) => {
    if (!url.includes("storage.yandexcloud.net")) return Response.json({ results });
    if (url.includes("wordstat-quota/")) return new Response(null, { status: 200 });
    if (options.method === "GET") return store.has("test_pilot") ? new Response(store.get("test_pilot"), { status: 200 }) : new Response(null, { status: 404 });
    if (store.has("test_pilot")) return new Response(null, { status: 412 });
    store.set("test_pilot", options.body);
    return new Response(null, { status: 200 });
  };
  const opts = { env: inviteEnv, now: () => NOW, publicKey: pubHex, fetchImpl };
  const competing = await Promise.all([
    handler(event(body, { initData: signedInitData({ userId: USER_ID + 1, username: "test_pilot" }) }), context, opts),
    handler(event(body, { initData: signedInitData({ userId: USER_ID + 2, username: "TEST_PILOT" }) }), context, opts),
  ]);
  assert.deepEqual(competing.map((response) => response.statusCode).sort(), [200, 401]);
  const winner = Number(store.get("test_pilot"));
  const removed = await handler(event(body, { initData: signedInitData({ userId: winner, username: "test_pilot" }) }), context, { ...opts, env: { ...inviteEnv, TELEGRAM_PILOT_USERNAMES: "" } });
  assert.equal(removed.statusCode, 401);
  const recycled = await handler(event(body, { initData: signedInitData({ userId: winner + 1, username: "test_pilot" }) }), context, opts);
  assert.equal(recycled.statusCode, 401);
});
