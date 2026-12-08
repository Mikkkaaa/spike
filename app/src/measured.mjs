import { analyze } from "./analysis.mjs";

const sources = new Set(["Яндекс Вордстат, вкладка «Динамика»", "Yandex Wordstat GetDynamics"]);
const normalize = text => String(text ?? "").toLowerCase().replaceAll("ё", "е").replace(/х(?=5)/gu, "x")
  .replace(/[^\p{L}\p{N}]+/gu, "");
const move = (date, days) => new Date(Date.parse(date + "T00:00:00Z") + 86400000 * days).toISOString().slice(0, 10);

export function measuredReport(snapshot, campaign) {
  if (!sources.has(snapshot?.source) || !Array.isArray(snapshot.reports) ||
      snapshot.regions !== "all" || snapshot.devices !== "all" || !Number.isFinite(Date.parse(snapshot.fetchedAt))) return null;
  const {launch} = campaign;
  const report = snapshot.reports.find(r => r?.launch === launch.date && normalize(r.phrase) === normalize(launch.brand));
  if (!report || !Array.isArray(report.weeks) || report.weeks.length !== 9) return null;
  const day = new Date(launch.date + "T00:00:00Z").getUTCDay();
  const monday = move(launch.date, -((day + 6) % 7));
  const valid = report.weeks.every((week, i) => week?.monday === move(monday, (i - 4) * 7) &&
    week.period === (i < 4 ? "before" : i === 4 ? "launch_excluded" : "after") &&
    Number.isSafeInteger(week.count) && week.count >= 0);
  if (!valid) return null;
  return {
    rows: report.weeks.map(w => ({date: w.monday, value: w.count})),
    start: report.weeks[5].monday, end: report.weeks[8].monday, excludedWeek: monday,
    source: snapshot.source, sourceUrl: "https://wordstat.yandex.ru/", phrase: report.phrase,
    insight: typeof report.insight === "string" ? report.insight : "",
    description: `Фраза «${report.phrase}». Все регионы и устройства. Данные получены ${snapshot.fetchedAt.slice(0, 10)}. Сравниваются четыре полные недели до и четыре после старта. Неделя с ${monday} показана на графике и исключена из обоих средних.`,
  };
}

export function compareWeeklyRows(rows, start, end, excludedWeek) {
  return analyze(excludedWeek ? rows.filter(r => r.date !== excludedWeek) : rows, start, end, 4);
}
