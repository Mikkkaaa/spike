import { createPublicKey, verify } from "node:crypto";
import { periodBounds, parseWordstatResults } from "./wordstat.mjs";

const ORIGIN = "https://mikkkaaa.github.io";
const UPSTREAM = "https://searchapi.api.cloud.yandex.net/v2/wordstat/dynamics";
const OFFICIAL_KEY = "e7bf03a2fa4602af4580703d88dda5bb59f32ed8b02a56c187fe7d34caed242d";
const MAX_BODY = 16_384;
const json = (statusCode, body, cors = false) => ({
  statusCode,
  headers: { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store", "X-Content-Type-Options": "nosniff", ...(cors ? { "Access-Control-Allow-Origin": ORIGIN, "Access-Control-Allow-Methods": "POST, OPTIONS", "Access-Control-Allow-Headers": "Content-Type, X-Telegram-Init-Data", "Vary": "Origin" } : {}) },
  body: JSON.stringify(body),
});
const fail = (status, message, cors = true) => json(status, { error: message }, cors);
const normalizeHeaders = (headers = {}) => Object.fromEntries(Object.entries(headers).map(([key, value]) => [key.toLowerCase(), value]));
const publicKeyObject = (hex) => createPublicKey({ key: Buffer.concat([Buffer.from("302a300506032b6570032100", "hex"), Buffer.from(hex, "hex")]), format: "der", type: "spki" });

function validateInitData(raw, { botId, userIds, now = Date.now(), publicKey = OFFICIAL_KEY }) {
  if (typeof raw !== "string" || !raw || raw.length > 8192 || !/^\d+$/.test(botId || "") || !(userIds instanceof Set)) return null;
  const params = new URLSearchParams(raw), fields = new Map();
  for (const [key, value] of params) {
    if (fields.has(key) || !/^[A-Za-z0-9_]+$/.test(key) || /[\r\n]/.test(value)) return null;
    fields.set(key, value);
  }
  const signature = fields.get("signature"), authDateText = fields.get("auth_date"), hash = fields.get("hash");
  if (!signature || !/^[A-Za-z0-9_-]{86}(?:==)?$/.test(signature) || !authDateText || !hash || !/^\d+$/.test(authDateText)) return null;
  let signatureBytes;
  try { signatureBytes = Buffer.from(signature, "base64url"); } catch { return null; }
  const dataCheck = [...fields.entries()].filter(([key]) => key !== "hash" && key !== "signature").sort(([a], [b]) => a < b ? -1 : a > b ? 1 : 0).map(([key, value]) => `${key}=${value}`).join("\n");
  const message = `${botId}:WebAppData\n${dataCheck}`;
  try { if (!verify(null, Buffer.from(message), publicKeyObject(publicKey), signatureBytes)) return null; } catch { return null; }
  const authDate = Number(authDateText), age = Math.floor(now / 1000) - authDate;
  if (!Number.isSafeInteger(authDate) || age < -30 || age > 300) return null;
  let user;
  try { user = JSON.parse(fields.get("user") || "{}"); } catch { return null; }
  const id = user?.id;
  if (!(typeof id === "number" && Number.isSafeInteger(id) && id > 0)) return null;
  const username = typeof user?.username === "string" && /^[A-Za-z0-9_]{5,32}$/.test(user.username) ? user.username.toLowerCase() : null;
  return { id, username };
}

function parseRequest(event) {
  if (typeof event.body !== "string") throw Object.assign(new Error("Некорректный JSON."), { status: 400 });
  const bytes = event.isBase64Encoded ? Buffer.from(event.body, "base64") : Buffer.from(event.body, "utf8");
  if (bytes.length > MAX_BODY) throw Object.assign(new Error("Слишком большой запрос."), { status: 413 });
  try { return JSON.parse(bytes.toString("utf8")); } catch { throw Object.assign(new Error("Некорректный JSON."), { status: 400 }); }
}

async function reserveMinute({ env, context, fetchImpl, now }) {
  const bucket = env.WORDSTAT_QUOTA_BUCKET;
  const token = context?.token?.access_token;
  const validBucket = typeof bucket === "string" && bucket.length >= 3 && bucket.length <= 63 && bucket.split(".").every((label) => /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/.test(label)) && !/^\d{1,3}(?:\.\d{1,3}){3}$/.test(bucket);
  if (!validBucket || !token) return "unavailable";
  const slot = Math.floor(now / 300_000);
  const url = `https://storage.yandexcloud.net/${bucket}/wordstat-quota/${slot}`;
  try {
    const response = await fetchImpl(url, { method: "PUT", headers: { Authorization: `Bearer ${token}`, "If-None-Match": "*", "Content-Length": "0" }, body: "", redirect: "manual", signal: AbortSignal.timeout(5_000) });
    if (response.status === 200) return "reserved";
    if (response.status === 409 || response.status === 412) return "limited";
    return "unavailable";
  } catch { return "unavailable"; }
}

const inviteKey = (username) => `wordstat-invites/${username}`;
async function inviteClaim({ username, userId, invites, env, context, fetchImpl }) {
  const bucket = env.TELEGRAM_PILOT_INVITES_BUCKET;
  const token = context?.token?.access_token;
  const validBucket = typeof bucket === "string" && bucket.length >= 3 && bucket.length <= 63 && bucket.split(".").every((label) => /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/.test(label)) && !/^\d{1,3}(?:\.\d{1,3}){3}$/.test(bucket);
  if (!validBucket || bucket === env.WORDSTAT_QUOTA_BUCKET || !token || invites.length > 20) return false;
  const objectUrl = (name) => `https://storage.yandexcloud.net/${bucket}/${inviteKey(name)}`;
  const request = async (name, method, headers = {}, body) => fetchImpl(objectUrl(name), { method, headers: { Authorization: `Bearer ${token}`, ...headers }, ...(body === undefined ? {} : { body }), redirect: "manual", signal: AbortSignal.timeout(5_000) });
  const readClaim = async (name) => {
    const response = await request(name, "GET");
    if (response.status === 404) return { missing: true };
    if (response.status !== 200) throw new Error("storage unavailable");
    const size = response.headers.get("content-length");
    if (size !== null && (!/^\d+$/.test(size) || Number(size) > 20)) throw new Error("malformed claim");
    const value = await response.text();
    if (value.length > 20 || !/^\d{1,20}$/.test(value)) throw new Error("malformed claim");
    return { id: value };
  };
  try {
    // Reading only the configured names keeps the scan bounded and makes removal revoke access.
    const claims = await Promise.all(invites.map(readClaim));
    if (claims.some((claim) => claim.id === String(userId))) return true;
    if (!username || !invites.includes(username)) return false;
    const idText = String(userId);
    const response = await request(username, "PUT", { "If-None-Match": "*", "Content-Length": String(Buffer.byteLength(idText)) }, idText);
    if (response.status === 200) return true;
    if (response.status !== 409 && response.status !== 412) return false;
    return (await readClaim(username)).id === String(userId);
  } catch { return false; }
}

export async function handler(event, context = {}, deps = {}) {
  const headers = normalizeHeaders(event?.headers);
  const origin = headers.origin;
  if (origin !== ORIGIN) return fail(403, "Запрос разрешён только с сайта Spike.", false);
  const method = event?.httpMethod || event?.requestContext?.http?.method;
  if (method === "OPTIONS") return { statusCode: 204, headers: { "Access-Control-Allow-Origin": ORIGIN, "Access-Control-Allow-Methods": "POST, OPTIONS", "Access-Control-Allow-Headers": "Content-Type, X-Telegram-Init-Data", "Access-Control-Max-Age": "600", "Vary": "Origin" }, body: "" };
  if (method !== "POST") return fail(405, "Метод не поддерживается.");
  if (!/^application\/json(?:\s*;|\s*$)/i.test(headers["content-type"] || "")) return fail(415, "Ожидается JSON-запрос.");
  const env = deps.env || process.env;
  const now = (deps.now || Date.now)();
  const allowed = new Set((env.TELEGRAM_PILOT_USER_IDS || "").split(",").filter((id) => /^\d{1,20}$/.test(id)));
  const identity = validateInitData(headers["x-telegram-init-data"], { botId: env.TELEGRAM_BOT_ID, userIds: allowed, now, publicKey: deps.publicKey || OFFICIAL_KEY });
  if (!identity) return fail(401, "Откройте приложение в Telegram и проверьте доступ к пилоту.");
  const rawInvites = env.TELEGRAM_PILOT_USERNAMES || "";
  const inviteValues = rawInvites ? rawInvites.split(",").map((name) => name.trim().replace(/^@/, "")) : [];
  const invitesValid = inviteValues.length <= 20 && inviteValues.every((name) => /^[A-Za-z0-9_]{5,32}$/.test(name));
  const invites = invitesValid ? [...new Set(inviteValues.map((name) => name.toLowerCase()))] : [];
  const explicitlyAllowed = allowed.has(String(identity.id));
  if (!explicitlyAllowed && (!invitesValid || !invites.length)) return fail(401, "Откройте приложение в Telegram и проверьте доступ к пилоту.");
  let input;
  try { input = parseRequest(event); } catch (error) { return fail(error.status || 400, error.message); }
  if (!input || typeof input !== "object" || Array.isArray(input)) return fail(400, "Ожидается JSON-объект запроса.");
  const phrase = typeof input.phrase === "string" ? input.phrase.trim() : "";
  if (!phrase || phrase.length > 200 || /[\u0000-\u001f\u007f]/.test(phrase)) return fail(400, "Фраза должна содержать от 1 до 200 обычных символов.");
  let bounds;
  try { bounds = periodBounds(input.start, input.end, input.cadence); } catch (error) { return fail(400, error.message); }
  const folderId = context?.functionFolderId || env.YANDEX_FOLDER_ID;
  const accessToken = context?.token?.access_token;
  if (!accessToken || !folderId || !/^[a-zA-Z0-9_-]{1,128}$/.test(folderId)) return fail(503, "Пилот временно недоступен.");
  const fetchImpl = deps.fetchImpl || fetch;
  if (!explicitlyAllowed && !(await inviteClaim({ username: identity.username, userId: identity.id, invites, env, context, fetchImpl }))) return fail(401, "Откройте приложение в Telegram и проверьте доступ к пилоту.");
  const reservation = await reserveMinute({ env, context, fetchImpl, now });
  if (reservation === "limited") return fail(429, "Лимит пилота на этот пятиминутный интервал исчерпан.");
  if (reservation !== "reserved") return fail(503, "Пилот временно недоступен.");
  try {
    const upstream = await fetchImpl(UPSTREAM, { method: "POST", headers: { Authorization: `Bearer ${accessToken}`, "Content-Type": "application/json", "x-data-logging-enabled": "false" }, body: JSON.stringify({ phrase, period: bounds.period, fromDate: bounds.fromDate, toDate: bounds.toDate, folderId }), redirect: "manual", signal: AbortSignal.timeout(20_000) });
    if (!upstream.ok) return fail(502, "Яндекс Вордстат не принял запрос. Повторите попытку позже.");
    let rows;
    try { rows = parseWordstatResults(await upstream.json(), bounds); } catch { return fail(502, "Вордстат вернул данные в неожиданном формате."); }
    return json(200, { rows }, true);
  } catch { return fail(502, "Не удалось связаться с Яндекс Вордстатом."); }
}

export { validateInitData };
