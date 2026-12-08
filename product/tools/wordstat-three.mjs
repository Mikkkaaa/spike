import { writeFile } from "node:fs/promises";
import { pathToFileURL } from "node:url";
import { parseWordstatResults, periodBounds } from "../cloud-function/wordstat.mjs";

const endpoint = "https://searchapi.api.cloud.yandex.net/v2/wordstat/dynamics";
const campaigns = [
  { phrase: "х5 клуб", launch: "2025-03-05", source: "https://adindex.ru/news/creative/2025/03/10/331545.phtml" },
  { phrase: "буквоед", launch: "2025-10-01", source: "https://adindex.ru/news/marketing/2025/10/2/337572.phtml" },
  { phrase: "читай город", launch: "2026-08-01", source: "https://www.sostav.ru/publication/uznat-sebya-v-reklame-kak-chitaj-gorod-pokazal-podgotovku-k-shkole-87217.html" },
];

const shift = (date, days) => new Date(Date.parse(date + "T00:00:00Z") + days * 86_400_000).toISOString().slice(0, 10);
const mean = rows => rows.reduce((total, row) => total + row.value, 0) / rows.length;

export async function collectWordstat({ env = process.env, fetchImpl = fetch } = {}) {
  const key = env.YANDEX_API_KEY?.trim(), folderId = env.YANDEX_FOLDER_ID?.trim();
  if (!key || !folderId) throw new Error("Для запроса требуются YANDEX_API_KEY и YANDEX_FOLDER_ID.");
  const reports = [];
  for (const campaign of campaigns) {
    const weekday = new Date(campaign.launch + "T00:00:00Z").getUTCDay();
    const monday = shift(campaign.launch, -((weekday + 6) % 7));
    const bounds = periodBounds(monday, shift(monday, 28), "week");
    const response = await fetchImpl(endpoint, {
      method: "POST", redirect: "error", signal: AbortSignal.timeout(30_000),
      headers: { Authorization: "Api-Key " + key, "Content-Type": "application/json" },
      body: JSON.stringify({ folderId, phrase: campaign.phrase, fromDate: bounds.fromDate, toDate: bounds.toDate,
        period: bounds.period, devices: ["DEVICE_ALL"] }),
    });
    if (!response.ok) throw new Error(`Wordstat отклонил запрос «${campaign.phrase}» (HTTP ${response.status}).`);
    const rows = parseWordstatResults(await response.json(), bounds);
    const before = mean(rows.slice(0, 4)), after = mean(rows.slice(5, 9));
    reports.push({
      ...campaign,
      before: { from: rows[0].date, to: shift(monday, -1), meanWeeklyCount: before },
      after: { from: rows[5].date, to: shift(monday, 34), meanWeeklyCount: after },
      deltaWeeklyCount: after - before, deltaPercent: before ? (after - before) / before * 100 : null,
      weeks: rows.map(({ date, value }, i) => ({ monday: date, count: value, period: i < 4 ? "before" : i === 4 ? "launch_excluded" : "after" })),
    });
  }
  return { source: "Yandex Wordstat GetDynamics", fetchedAt: new Date().toISOString(), regions: "all", devices: "all", reports };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try {
    const args = process.argv.slice(2);
    if (args.length && (args.length !== 2 || args[0] !== "--output" || !args[1])) {
      throw new Error("Запуск: node wordstat-three.mjs [--output новый-файл.json]");
    }
    const result = await collectWordstat();
    const json = JSON.stringify(result, null, 2) + "\n";
    process.stdout.write(json);
    if (args.length) await writeFile(args[1], json, { flag: "wx", mode: 0o600 });
  } catch (error) {
    const key = process.env.YANDEX_API_KEY?.trim();
    console.error(key ? error.message.replaceAll(key, "[скрыто]") : error.message);
    process.exitCode = 1;
  }
}
