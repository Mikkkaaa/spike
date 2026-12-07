export function searchArchive(campaigns, query) {
  const normalize = s => s.normalize("NFKC").toLowerCase().replaceAll("ё", "е")
    .replace(/[хx](?=5)/gu, "x").replace(/[^\p{L}\p{N}]/gu, "");
  const key = normalize(query);
  if (!query.trim()) return campaigns;
  return key ? campaigns.filter(c => [c.brand, c.title, ...c.channels].some(s => normalize(s).includes(key))) : [];
}

export function archiveReport(row) {
  const week = new Date(row.start_on + "T00:00:00Z");
  week.setUTCDate(week.getUTCDate() - (week.getUTCDay() + 6) % 7);
  const start = week.toISOString().slice(0, 10);
  const events = row.sources.map(source => ({
    kind: "Публикация", title: source.title, date: source.published_on, url: source.url, source: source.publisher,
    details: "«" + source.evidence + "». " + ({
      context_year: "Год запуска определён из контекста статьи.",
      publication_day: "Издание указывает «сегодня». Взята дата публикации.",
      explicit_year: "Год указан в тексте.",
    })[source.date_basis],
  }));
  for (const step of row.milestones) {
    events.push({kind: "Анонс этапа", title: step.label, date: step.date, details: step.evidence,
      source: row.sources.find(s => s.url === step.url).publisher, url: step.url});
  }
  const source = row.sources[0];
  const schedule = row.end_on ? (row.end_status === "actual" ? "Окончание по итогам кампании" : "Объявленное окончание") + " — " + row.end_on + ". " : "";
  return {id: row.id, cached: null, events: events.sort((a,b) => a.date.localeCompare(b.date)),
    launch: {kind: "launch", brand: row.brand, title: row.title, date: row.start_on, platform: row.channels.join(", "),
      source: source.publisher, url: source.url, details: schedule + "Для проверки спроса выбрана календарная неделя старта. В неё могут входить дни до начала кампании."},
    demand: {phrase: row.brand, cadence: "week", start, end: start}};
}
