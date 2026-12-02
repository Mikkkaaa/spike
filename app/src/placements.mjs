import { OPEN_PLACEMENTS } from './open-placements.mjs';

export function normalizeBrand(value) {
  return String(value ?? '')
    .normalize('NFKC')
    .toLocaleLowerCase('ru-RU')
    .replaceAll('ё', 'е')
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .trim();
}

function matchesName(query, name) {
  if (name === query) return true;
  const queryWords = query.split(/\s+/);
  const nameWords = name.split(/\s+/);
  return nameWords.some((_, start) =>
    queryWords.every((word, index) => nameWords[start + index]?.startsWith(word)),
  );
}

export function findPlacements(query, placements = OPEN_PLACEMENTS) {
  const normalized = normalizeBrand(query);
  if (normalized.length < 2) return [];
  return placements
    .filter((placement) =>
      [placement.brand, ...(placement.aliases || [])]
        .map(normalizeBrand)
        .some((name) => matchesName(normalized, name)),
    )
    .sort((a, b) => b.date.localeCompare(a.date) || a.brand.localeCompare(b.brand, 'ru'));
}
