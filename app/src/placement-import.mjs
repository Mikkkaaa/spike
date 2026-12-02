const HEADERS = ["source", "creative_id", "brand", "title", "date", "time", "channel", "city", "url"];
export const MAX_PLACEMENT_CSV_BYTES = 2 * 1024 * 1024;

function parseRecords(text, delimiter) {
  const records = [];
  let record = [], field = "", quoted = false, closedQuote = false;
  for (let i = 0; i < text.length; i++) {
    const char = text[i];
    if (quoted) {
      if (char === '"' && text[i + 1] === '"') { field += '"'; i++; }
      else if (char === '"') { quoted = false; closedQuote = true; }
      else field += char;
    } else if (char === '"') {
      if (field || closedQuote) throw new Error("Некорректная кавычка в CSV.");
      quoted = true;
    } else if (char === delimiter) { record.push(field); field = ""; closedQuote = false; }
    else if (char === "\n" || char === "\r") {
      if (char === "\r" && text[i + 1] === "\n") i++;
      record.push(field); field = "";
      if (record.some((value) => value.trim())) records.push(record);
      record = []; closedQuote = false;
    } else {
      if (closedQuote) throw new Error("Некорректный текст после кавычки в CSV.");
      field += char;
    }
  }
  if (quoted) throw new Error("В CSV не закрыта кавычка.");
  record.push(field);
  if (record.some((value) => value.trim())) records.push(record);
  return records;
}

function validDate(value) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const date = new Date(`${value}T00:00:00Z`);
  return !Number.isNaN(date.valueOf()) && date.toISOString().slice(0, 10) === value;
}

function normalizeSource(value) {
  const source = value.trim().toLowerCase();
  if (source === "admonitor") return "AdMonitor";
  if (source === "mediascope") return "Mediascope";
  return "";
}

export function parsePlacementCSV(input) {
  const text = String(input).replace(/^\uFEFF/, "");
  if (new TextEncoder().encode(text).length > MAX_PLACEMENT_CSV_BYTES) throw new Error("Файл больше 2 МБ.");
  const firstLine = text.split(/\r?\n/, 1)[0];
  const counts = { ",": 0, ";": 0 };
  let inQuotes = false;
  for (let i = 0; i < firstLine.length; i++) {
    if (firstLine[i] === '"' && firstLine[i + 1] === '"' && inQuotes) i++;
    else if (firstLine[i] === '"') inQuotes = !inQuotes;
    else if (!inQuotes && firstLine[i] in counts) counts[firstLine[i]]++;
  }
  const delimiter = counts[";"] > counts[","] ? ";" : ",";
  const records = parseRecords(text, delimiter);
  if (!records.length) throw new Error("CSV-файл пуст.");
  const headers = records[0].map((value) => value.trim().toLowerCase());
  if (HEADERS.some((header) => !headers.includes(header)) || headers.length !== HEADERS.length)
    throw new Error(`В CSV нужны столбцы: ${HEADERS.join(", ")}.`);
  const index = Object.fromEntries(headers.map((header, i) => [header, i]));
  const seen = new Set();
  return records.slice(1).map((record, rowIndex) => {
    if (record.length !== headers.length) throw new Error(`Строка ${rowIndex + 2}: неверное число столбцов.`);
    const value = Object.fromEntries(HEADERS.map((key) => [key, record[index[key]].trim()]));
    if (Object.values(value).some((item) => !item)) throw new Error(`Строка ${rowIndex + 2}: заполните все поля.`);
    const source = normalizeSource(value.source);
    if (!source) throw new Error(`Строка ${rowIndex + 2}: источник должен быть AdMonitor или Mediascope.`);
    if (!validDate(value.date)) throw new Error(`Строка ${rowIndex + 2}: дата должна быть корректной датой ГГГГ-ММ-ДД.`);
    if (!/^([01]\d|2[0-3]):[0-5]\d$/.test(value.time)) throw new Error(`Строка ${rowIndex + 2}: время должно быть в формате ЧЧ:ММ.`);
    let url;
    try { url = new URL(value.url); } catch { throw new Error(`Строка ${rowIndex + 2}: некорректная ссылка.`); }
    const host = url.hostname.toLowerCase();
    const allowed = source === "AdMonitor" ? "admonitor.ru" : "mediascope.net";
    if (url.protocol !== "https:" || url.username || url.password || (host !== allowed && !host.endsWith(`.${allowed}`)))
      throw new Error(`Строка ${rowIndex + 2}: нужна HTTPS-ссылка на ${allowed}.`);
    const key = [source.toLowerCase(), value.creative_id, value.date, value.time, value.channel, value.city].join("\u001f").toLocaleLowerCase("ru-RU");
    if (seen.has(key)) return null;
    seen.add(key);
    return { brand: value.brand, aliases: [], title: value.title, date: value.date, kind: "airing", imported: true, platform: `${value.channel} · ${value.city} · ${value.time}`, source, url: url.href, creativeId: value.creative_id, time: value.time, channel: value.channel, city: value.city, details: `Эфир ${value.time} по данным импортированной выгрузки.` };
  }).filter(Boolean);
}

export function dedupeImportedPlacements(existing, incoming) {
  const key = (item) => {
    if (!item.creativeId || !item.time || !item.channel || !item.city) return "";
    return [item.source?.toLowerCase(), item.creativeId, item.date, item.time, item.channel, item.city]
      .join("\u001f").toLocaleLowerCase("ru-RU");
  };
  const known = new Set(existing.map(key).filter(Boolean));
  const result = [];
  for (const item of incoming) {
    const id = key(item);
    if (!id || !known.has(id)) { if (id) known.add(id); result.push(item); }
  }
  return result;
}
