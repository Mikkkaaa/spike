export function parseCSV(text, cadence = null) {
  const lines = text.replace(/^\uFEFF/, '').trim().split(/\r\n|[\n\r]/);
  if (lines.length < 2 || lines[0].trim().toLowerCase() !== 'date,value') throw new Error('CSV должен содержать заголовок date,value и строки данных.');
  const byDate = new Map();
  let dates = [];
  for (let i = 1; i < lines.length; i++) {
    const parts = lines[i].split(',').map(x => x.trim());
    if (parts.length !== 2 || !/^\d{4}-\d{2}-\d{2}$/.test(parts[0])) throw new Error(`Строка ${i + 1}: ожидаются дата YYYY-MM-DD и число.`);
    const date = new Date(`${parts[0]}T00:00:00Z`);
    const valid = !Number.isNaN(date.valueOf()) && date.toISOString().slice(0, 10) === parts[0];
    const matchesCadence = cadence === 'month' ? parts[0].slice(8) === '01' : cadence === 'week' ? date.getUTCDay() === 1 : date.getUTCDay() === 1 || parts[0].slice(8) === '01';
    if (!valid || !matchesCadence) throw new Error(`Строка ${i + 1}: дата не соответствует выбранному шагу (${cadence === 'month' ? 'первое число месяца' : 'понедельник'}).`);
    dates.push({ text: parts[0], day: date.getUTCDay() });
    if (byDate.has(parts[0])) throw new Error(`Повторяется неделя ${parts[0]}.`);
    if (parts[1] === '') throw new Error(`Строка ${i + 1}: значение не может быть пустым.`);
    const value = Number(parts[1]);
    if (!Number.isFinite(value) || value < 0) throw new Error(`Строка ${i + 1}: значение должно быть неотрицательным числом.`);
    byDate.set(parts[0], value);
  }
  const monthly = dates.every(d => d.text.slice(8) === '01');
  const weekly = dates.every(d => d.day === 1);
  if (!cadence && !monthly && !weekly) throw new Error('Нельзя смешивать месячные и недельные даты.');
  return [...byDate].sort(([a], [b]) => a.localeCompare(b)).map(([date, value]) => ({ date, value }));
}

export function findGaps(rows, cadence = 'week') {
  const known = new Set(rows.map(r => r.date));
  if (!rows.length) return [];
  const gaps = [];
  const first = new Date(`${rows[0].date}T00:00:00Z`);
  const last = new Date(`${rows.at(-1).date}T00:00:00Z`);
  for (let cursor = new Date(first); cursor <= last; ) {
    const date = cursor.toISOString().slice(0, 10);
    if (!known.has(date)) gaps.push(date);
    if (cadence === 'month') cursor.setUTCMonth(cursor.getUTCMonth() + 1);
    else cursor.setUTCDate(cursor.getUTCDate() + 7);
  }
  return gaps;
}

const WORDSTAT_MONTHS = new Map([
  ['январь', '01'], ['февраль', '02'], ['март', '03'], ['апрель', '04'],
  ['май', '05'], ['июнь', '06'], ['июль', '07'], ['август', '08'],
  ['сентябрь', '09'], ['октябрь', '10'], ['ноябрь', '11'], ['декабрь', '12'],
]);

export function isWordstatMonthlyCSV(text) {
  const header = String(text).replace(/^\uFEFF/, '').split(/\r\n|[\n\r]/, 1)[0].split(';').map((field) => field.trim().toLocaleLowerCase('ru-RU'));
  return header[0] === 'период' && header[1] === 'число запросов';
}

export function parseWordstatMonthlyCSV(text) {
  const lines = String(text).replace(/^\uFEFF/, '').trim().split(/\r\n|[\n\r]/);
  if (!isWordstatMonthlyCSV(lines[0] || '')) throw new Error('Вордстат CSV должен содержать столбцы «Период;Число запросов».');
  const rows = ['date,value'];
  for (let index = 1; index < lines.length; index += 1) {
    if (!lines[index].trim()) continue;
    const [period, rawValue] = lines[index].split(';').map((field) => field.trim());
    const match = /^(\p{L}+)\s+(\d{4})$/u.exec(period || '');
    const month = match && WORDSTAT_MONTHS.get(match[1].toLocaleLowerCase('ru-RU'));
    const valueText = (rawValue || '').replace(/\s/gu, '');
    if (!month || !match || !/^\d+$/.test(valueText)) throw new Error(`Строка ${index + 1}: ожидаются месяц и год, затем целое число запросов.`);
    rows.push(`${match[2]}-${month}-01,${Number(valueText)}`);
  }
  return parseCSV(rows.join('\n'), 'month');
}
