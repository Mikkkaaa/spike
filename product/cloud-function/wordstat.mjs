const CUTOFF = "2026-10-07";
const validDate = (value) => typeof value === "string" && /^\d{4}-\d{2}-\d{2}$/.test(value) && !Number.isNaN(Date.parse(`${value}T00:00:00Z`)) && new Date(`${value}T00:00:00Z`).toISOString().slice(0, 10) === value;
const date = (value) => new Date(`${value}T00:00:00Z`);
const iso = (value) => value.toISOString().slice(0, 10);
const utc = (value) => `${iso(value)}T00:00:00Z`;

export function periodBounds(start, end, cadence) {
  if (!validDate(start) || !validDate(end)) throw new Error("Укажите корректные даты периода.");
  const first = date(start), last = date(end);
  if (first > last) throw new Error("Начало кампании должно быть не позже её окончания.");
  const weekly = cadence === "week";
  if (!weekly && cadence !== "month") throw new Error("Неизвестный шаг данных.");
  if (weekly && (first.getUTCDay() !== 1 || last.getUTCDay() !== 1)) throw new Error("Для недель выберите понедельники.");
  if (!weekly && (first.getUTCDate() !== 1 || last.getUTCDate() !== 1)) throw new Error("Для месяцев выберите первые числа.");
  const queryStart = new Date(first);
  if (weekly) queryStart.setUTCDate(queryStart.getUTCDate() - 28);
  else queryStart.setUTCMonth(queryStart.getUTCMonth() - 4);
  const queryEnd = new Date(last);
  if (weekly) queryEnd.setUTCDate(queryEnd.getUTCDate() + 6);
  else queryEnd.setUTCMonth(queryEnd.getUTCMonth() + 1, 0);
  if (iso(queryEnd) > CUTOFF) throw new Error("Вордстат для этого MVP доступен только по 7 октября 2026 года включительно. Выбранный период выходит за эту дату.");
  return { fromDate: utc(queryStart), toDate: utc(queryEnd), period: weekly ? "PERIOD_WEEKLY" : "PERIOD_MONTHLY", firstRow: iso(queryStart), lastRow: iso(last), weekly };
}

export function parseWordstatResults(payload, bounds) {
  if (!Array.isArray(payload?.results) || payload.results.length > 2000) throw new Error("Вордстат вернул данные в неожиданном формате.");
  const rows = payload.results.map((item) => ({ date: typeof item.date === "string" ? item.date.slice(0, 10) : "", value: typeof item.count === "string" && /^\d+(?:\.\d+)?$/.test(item.count) ? Number(item.count) : NaN }));
  if (rows.some((row) => !validDate(row.date) || !Number.isFinite(row.value) || row.value < 0)) throw new Error("Вордстат вернул некорректные даты или значения.");
  rows.sort((a, b) => a.date.localeCompare(b.date));
  const expected = [], cursor = date(bounds.firstRow), final = date(bounds.lastRow);
  while (cursor <= final) { expected.push(iso(cursor)); if (bounds.weekly) cursor.setUTCDate(cursor.getUTCDate() + 7); else cursor.setUTCMonth(cursor.getUTCMonth() + 1); }
  if (rows.length !== expected.length || rows.some((row, index) => row.date !== expected[index])) throw new Error("Вордстат вернул неполный диапазон. Проверьте даты и повторите запрос позже.");
  return rows;
}
