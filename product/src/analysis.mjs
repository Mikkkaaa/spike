export function analyze(rows, start, end, minimumHistory = 4) {
  if (!rows.length) throw new Error('Добавьте данные.');
  if (start > end) throw new Error('Начало периода позже его окончания.');
  if (!rows.some(r => r.date === start) || !rows.some(r => r.date === end)) throw new Error('Даты кампании должны совпадать с началом периода в данных.');
  const history = rows.filter(r => r.date < start);
  const period = rows.filter(r => r.date >= start && r.date <= end);
  if (history.length < minimumHistory) throw new Error(`Нужно минимум ${minimumHistory} периодов данных до начала кампании; сейчас ${history.length}.`);
  if (!period.length) throw new Error('В выбранном периоде нет периодов с данными.');
  const baseline = history.reduce((sum, r) => sum + r.value, 0) / history.length;
  let actual = period.reduce((sum, r) => sum + r.value, 0) / period.length;
  const equalityTolerance = Number.EPSILON * Math.max(Math.abs(actual), Math.abs(baseline)) * Math.max(history.length, period.length) * 4;
  if (Math.abs(actual - baseline) <= equalityTolerance) actual = baseline;
  const deviation = actual - baseline;
  return { history, period, baseline, actual, deviation, percent: baseline === 0 ? null : deviation / baseline * 100 };
}

export function buildSummary(rows, result, start, end, unit = 'ед.') {
  const direction = result.deviation > 0 ? 'выше' : result.deviation < 0 ? 'ниже' : 'на уровне';
  const number = value => new Intl.NumberFormat('ru-RU', { maximumFractionDigits: 2 }).format(value);
  let summary = result.deviation === 0
    ? `С ${start} по ${end} поисковый интерес в среднем на базовом уровне: ${number(result.actual)} ${unit}`
    : `С ${start} по ${end} поисковый интерес в среднем ${direction} базового уровня: ${number(result.actual)} против ${number(result.baseline)} ${unit}`;
  summary += result.percent === null
    ? '; процентное изменение не рассчитывается, потому что база равна нулю.'
    : ` (${result.percent > 0 ? '+' : ''}${number(result.percent)}%).`;

  const earlier = result.history || rows.filter(row => row.date < start);
  const campaign = result.period || rows.filter(row => row.date >= start && row.date <= end);
  const earlierPeak = earlier.reduce((best, row) => row.value > best.value ? row : best, earlier[0]);
  const campaignPeak = campaign.reduce((best, row) => row.value > best.value ? row : best, campaign[0]);
  if (earlierPeak && campaignPeak && earlierPeak.value > campaignPeak.value) {
    summary += ` До кампании был более высокий пик: ${earlierPeak.date} — ${number(earlierPeak.value)}; максимум кампании ${campaignPeak.date} — ${number(campaignPeak.value)}.`;
  }
  return `${summary} Это описание данных, оно само по себе не доказывает эффект рекламы.`;
}

export function findHistoricalSignals(rows, threshold = 30, windowSize = 4) {
  return rows.map((row, index) => {
    const previous = rows.slice(Math.max(0, index - windowSize), index);
    if (previous.length < windowSize) return null;
    const baseline = previous.reduce((sum, item) => sum + item.value, 0) / windowSize;
    if (baseline === 0) return row.value > 0
      ? { date: row.date, value: row.value, baseline, percent: null, unscorable: true }
      : null;
    const percent = (row.value - baseline) / baseline * 100;
    const tolerance = Number.EPSILON * Math.max(100, Math.abs(percent), Math.abs(threshold)) * 4;
    return percent + tolerance >= threshold ? { date: row.date, value: row.value, baseline, percent, unscorable: false } : null;
  }).filter(Boolean);
}

