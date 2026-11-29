// Forgiving search used by every list and picker in the app.
//
//   "6a swtich"  finds "6A Modular Switch"  (words in any order, a typo)
//   "2pin"       finds "2 Pin Top"          (spaces and punctuation ignored)
//   "mod sw"     finds "Modular Switch"     (beginnings of words)
//   "98111"      finds "+91 98111 22334"    (part of a number)
//
// Every word typed must be found somewhere in the record. Words of 4+ letters
// may have one small typo (two for 8+ letters); numbers must match exactly.

const normalize = (value: unknown) =>
  String(value ?? '')
    .normalize('NFKC')
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .trim();

/** Edit distance where swapping two neighbouring letters ("swtich") counts as one change. */
function typoDistance(a: string, b: string, limit: number) {
  if (Math.abs(a.length - b.length) > limit) return limit + 1;
  const rows: number[][] = Array.from({ length: a.length + 1 }, (_, i) => [i]);
  for (let j = 1; j <= b.length; j++) rows[0][j] = j;
  for (let i = 1; i <= a.length; i++) {
    let best = Infinity;
    for (let j = 1; j <= b.length; j++) {
      const cost = a[i - 1] === b[j - 1] ? 0 : 1;
      let value = Math.min(rows[i - 1][j] + 1, rows[i][j - 1] + 1, rows[i - 1][j - 1] + cost);
      if (i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1])
        value = Math.min(value, rows[i - 2][j - 2] + 1);
      rows[i][j] = value;
      best = Math.min(best, value);
    }
    if (best > limit) return limit + 1;
  }
  return rows[a.length][b.length];
}

/** How well one typed word matches the record: 0 = not found. */
function wordScore(token: string, words: string[], compact: string, typos: boolean) {
  if (words.includes(token)) return 4;
  if (words.some((word) => word.startsWith(token))) return 3;
  if (/\d/.test(token) && !/^\d{4,}$/.test(token)) {
    // Codes and sizes ("6a", "2pin") must start where a word starts, so "6a" never
    // matches inside "16a"; spacing is still ignored ("2pin" finds "2 Pin").
    let start = 0;
    for (const word of words) {
      if (compact.startsWith(token, start)) return 2;
      start += word.length;
    }
    return 0;
  }
  // Letters anywhere in a word, and 4+ digit numbers anywhere (part of a mobile number).
  if (compact.includes(token)) return 2;
  // Typos only for real words; "16a" must never match "6a".
  if (!typos || token.length < 4 || /\d/.test(token)) return 0;
  const limit = token.length >= 8 ? 2 : 1;
  for (const word of words) {
    if (word.length < 3 || /^\d+$/.test(word)) continue;
    // Compare with the whole word and with its beginning, so half-typed words with a typo still match.
    if (typoDistance(token, word, limit) <= limit || typoDistance(token, word.slice(0, token.length), limit) <= limit)
      return 1;
  }
  return 0;
}

/** Relevance of a record for a search (0 = no match). Empty searches match everything. */
export function searchScore(query: string, text: unknown, typos = true): number {
  const q = normalize(query);
  if (!q) return 1;
  const value = normalize(text);
  const words = value.split(' '),
    compact = value.replace(/ /g, '');
  let score = 0;
  for (const token of q.split(' ')) {
    const points = wordScore(token, words, compact, typos);
    if (!points) return 0;
    score += points;
  }
  if (value.startsWith(q)) score += 3;
  else if (value.includes(q) || compact.includes(q.replace(/ /g, ''))) score += 2;
  return score;
}

/** True when every typed word is found, allowing small typos (for a single record). */
export const smartMatch = (query: string, text: unknown) => searchScore(query, text) > 0;

/**
 * Items matching the search, in their original order. Typo matches are used only
 * when nothing matches as typed, so "wire" does not also list "fire".
 */
export function smartFilter<T>(items: T[], query: string, text: (item: T) => string): T[] {
  if (!normalize(query)) return items;
  const exact = items.filter((item) => searchScore(query, text(item), false) > 0);
  return exact.length ? exact : items.filter((item) => searchScore(query, text(item)) > 0);
}

/** Matching items, best match first (for pickers and suggestion lists). */
export function smartRank<T>(items: T[], query: string, text: (item: T) => string): T[] {
  if (!normalize(query)) return items;
  const scored = (typos: boolean) =>
    items
      .map((item, index) => ({ item, index, score: searchScore(query, text(item), typos) }))
      .filter((entry) => entry.score > 0);
  const exact = scored(false);
  return (exact.length ? exact : scored(true))
    .sort((a, b) => b.score - a.score || a.index - b.index)
    .map((entry) => entry.item);
}
