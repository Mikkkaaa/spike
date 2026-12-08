const STORAGE_KEY = 'spike.reports.v1';
const DATE = /^\d{4}-\d{2}-\d{2}$/;

function validDate(value) {
  if (typeof value !== 'string' || !DATE.test(value)) return false;
  const date = new Date(value + 'T00:00:00Z');
  return Number.isFinite(date.getTime()) && date.toISOString().slice(0, 10) === value;
}

function publicSource(source) {
  const safe = {};
  if (!source || typeof source !== 'object') return safe;
  if (validDate(source.excludedWeek)) safe.excludedWeek = source.excludedWeek;
  for (const key of ['title', 'source', 'description', 'unit']) {
    if (typeof source[key] === 'string') safe[key] = source[key];
  }
  if (typeof source.sourceUrl === 'string') {
    try {
      const url = new URL(source.sourceUrl);
      if (url.protocol === 'https:') safe.sourceUrl = url.href;
    } catch {
      // Keep the source name even when its URL is invalid.
    }
  }
  return safe;
}

function snapshot(report) {
  if (
    typeof report?.id !== 'string' ||
    typeof report.savedAt !== 'string' || !Number.isFinite(Date.parse(report.savedAt)) ||
    typeof report.name !== 'string' ||
    !['week', 'month'].includes(report.cadence) ||
    !validDate(report.start) ||
    !validDate(report.end) ||
    report.start > report.end ||
    !Array.isArray(report.rows) ||
    !report.rows.length ||
    !report.rows.every(row => row && validDate(row.date) && Number.isFinite(row.value) && row.value >= 0) ||
    !report.rows.some(row => row.date === report.start) ||
    !report.rows.some(row => row.date === report.end)
  ) return null;

  const { id, savedAt, name, cadence, start, end, rows } = report;
  return {
    id, savedAt, name, cadence, start, end,
    rows: rows.map(({ date, value }) => ({ date, value })),
    source: publicSource(report.source),
  };
}

export function readHistory(storage = globalThis.localStorage) {
  const raw = storage.getItem(STORAGE_KEY);
  if (!raw) return [];
  let parsed;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return [];
  }
  return Array.isArray(parsed) ? parsed.map(snapshot).filter(Boolean) : [];
}

export function saveReport(report, storage = globalThis.localStorage) {
  if (report?.ephemeral === true) throw new Error('Этот отчёт доступен только в текущей сессии.');
  const entry = snapshot({
    ...report,
    id: globalThis.crypto.randomUUID(),
    savedAt: new Date().toISOString(),
    name: typeof report.name === 'string' ? report.name.trim() : '',
  });
  if (!entry?.name) throw new Error('Введите название отчёта.');
  storage.setItem(STORAGE_KEY, JSON.stringify([entry, ...readHistory(storage)]));
  return entry;
}

export function deleteReport(id, storage = globalThis.localStorage) {
  const remaining = readHistory(storage).filter(report => report.id !== id);
  storage.setItem(STORAGE_KEY, JSON.stringify(remaining));
  return remaining;
}
