import { createServer as nodeCreateServer } from "node:http";
import { createReadStream, statSync } from "node:fs";
import { extname, resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";
import { periodBounds, parseWordstatResults } from "./cloud-function/wordstat.mjs";

const PRODUCT = fileURLToPath(new URL(".", import.meta.url));
const DIST = resolve(PRODUCT, "dist");
const UPSTREAM = "https://searchapi.api.cloud.yandex.net/v2/wordstat/dynamics";
const MIME = { ".html": "text/html; charset=utf-8", ".mjs": "text/javascript; charset=utf-8", ".js": "text/javascript; charset=utf-8", ".css": "text/css; charset=utf-8", ".json": "application/json; charset=utf-8", ".csv": "text/csv; charset=utf-8", ".svg": "image/svg+xml", ".ttf": "font/ttf" };

const json = (res, status, body) => {
  res.writeHead(status, { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store", "X-Content-Type-Options": "nosniff" });
  res.end(JSON.stringify(body));
};
const fail = (res, status, message) => json(res, status, { error: message });
async function readJson(req) {
  const chunks = [];
  let size = 0;
  for await (const chunk of req) {
    const bytes = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
    size += bytes.length;
    if (size > 16_384) throw Object.assign(new Error("Слишком большой запрос."), { status: 413 });
    chunks.push(bytes);
  }
  try { return JSON.parse(Buffer.concat(chunks).toString("utf8")); } catch { throw Object.assign(new Error("Некорректный JSON."), { status: 400 }); }
}

function resolveStatic(pathname) {
  let decoded;
  try { decoded = decodeURIComponent(pathname); } catch { return null; }
  if (decoded.includes("\\") || decoded.includes("\0")) return null;
  const target = resolve(DIST, `.${decoded === "/" ? "/index.html" : decoded}`);
  if (target !== DIST && !target.startsWith(`${DIST}${sep}`)) return null;
  try { return statSync(target).isFile() ? target : null; } catch { return null; }
}

export function createAppServer({ env = process.env, fetchImpl = fetch } = {}) {
  let server;
  server = nodeCreateServer(async (req, res) => {
    const host = req.headers.host;
    const origin = `http://${host}`;
    if (host !== `127.0.0.1:${server.address()?.port}` || (req.headers.origin && req.headers.origin !== origin)) return fail(res, 403, "Запрос разрешён только с этого локального адреса.");
    if (req.url === "/api/health" && req.method === "GET") return json(res, 200, {
      available: Boolean(env.YANDEX_API_KEY && env.YANDEX_FOLDER_ID),
    });
    if (req.url === "/api/wordstat" && req.method === "POST") {
      if (req.headers.origin !== origin) return fail(res, 403, "Для запроса Wordstat требуется тот же локальный origin.");
      if (!/^application\/json(?:\s*;|\s*$)/i.test(req.headers["content-type"] || "")) return fail(res, 415, "Ожидается JSON-запрос.");
      let input;
      try { input = await readJson(req); } catch (error) { return fail(res, error.status || 400, error.message); }
      if (!input || typeof input !== "object" || Array.isArray(input)) return fail(res, 400, "Ожидается JSON-объект запроса.");
      const phrase = typeof input.phrase === "string" ? input.phrase.trim() : "";
      if (!phrase || phrase.length > 200 || /[\u0000-\u001f\u007f]/.test(phrase)) return fail(res, 400, "Фраза должна содержать от 1 до 200 обычных символов.");
      let bounds;
      try { bounds = periodBounds(input.start, input.end, input.cadence); } catch (error) { return fail(res, 400, error.message); }
      if (!env.YANDEX_API_KEY || !env.YANDEX_FOLDER_ID) return fail(res, 503, "Задайте YANDEX_API_KEY и YANDEX_FOLDER_ID для локального сервера.");
      try {
        const upstream = await fetchImpl(UPSTREAM, {
          method: "POST",
          headers: { Authorization: `Api-Key ${env.YANDEX_API_KEY}`, "Content-Type": "application/json" },
          body: JSON.stringify({ phrase, period: bounds.period, fromDate: bounds.fromDate, toDate: bounds.toDate, folderId: env.YANDEX_FOLDER_ID }),
          signal: AbortSignal.timeout(20_000),
        });
        if (!upstream.ok) return fail(res, 502, "Яндекс Вордстат не принял запрос. Проверьте локальную настройку доступа и повторите попытку.");
        const payload = await upstream.json();
        let rows;
        try { rows = parseWordstatResults(payload, bounds); } catch (error) { return fail(res, 502, error.message); }
        return json(res, 200, { rows });
      } catch {
        return fail(res, 502, "Не удалось связаться с Яндекс Вордстатом.");
      }
    }
    if (req.method !== "GET" || !req.url.startsWith("/")) return fail(res, 404, "Не найдено.");
    const target = resolveStatic(new URL(req.url, origin).pathname);
    if (!target) return fail(res, 404, "Не найдено.");
    const headers = { "Content-Type": MIME[extname(target)] || "application/octet-stream", "X-Content-Type-Options": "nosniff", "Cache-Control": "no-cache" };
    if (extname(target) === ".html") headers["Content-Security-Policy"] = "script-src 'self'; object-src 'none'; base-uri 'self'";
    res.writeHead(200, headers);
    const stream = createReadStream(target);
    stream.on("error", () => {
      if (!res.headersSent) fail(res, 500, "Не удалось прочитать файл приложения.");
      else res.destroy();
    });
    stream.pipe(res);
  });
  return server;
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const key = process.env.YANDEX_API_KEY;
  const folder = process.env.YANDEX_FOLDER_ID;
  if ((key && key.length > 4096) || (folder && !/^[a-zA-Z0-9_-]{1,128}$/.test(folder))) {
    console.error("Invalid Yandex credential environment values.");
    process.exit(1);
  }
  const server = createAppServer();
  server.listen(Number(process.env.PORT || 8000), "127.0.0.1", () => console.log(`Spike local server: http://127.0.0.1:${server.address().port}/`));
}
