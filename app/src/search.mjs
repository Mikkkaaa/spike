import { archiveReport } from "./archive.mjs";

const normalize = value => String(value || "").normalize("NFKC").toLowerCase().replaceAll("ё", "е")
  .replace(/[хx](?=5)/gu, "x").replace(/[^\p{L}\p{N}]+/gu, "");

export function searchCampaigns(legacy, archive, query) {
  const key = normalize(query);
  const items = legacy.map(c => ({campaign: c, terms: [c.launch.brand, c.launch.title, ...(c.launch.aliases || [])]}));
  for (const row of archive) {
    const terms = [row.brand, row.title, ...row.channels];
    const duplicate = items.find(({campaign: c}) => c.launch.date === row.start_on
      && normalize(c.launch.brand) === normalize(row.brand) && row.sources.some(s => s.url === c.launch.url));
    if (duplicate) duplicate.terms.push(...terms);
    else items.push({campaign: archiveReport(row), terms});
  }
  return items.filter(({terms}) => !query.trim() || (key && terms.some(t => normalize(t).includes(key))))
    .map(item => item.campaign)
    .sort((a, b) => b.launch.date.localeCompare(a.launch.date) || a.launch.brand.localeCompare(b.launch.brand, "ru"));
}
