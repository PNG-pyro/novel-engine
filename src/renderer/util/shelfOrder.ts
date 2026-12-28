export const SHELF_KEY = 'novel-engine:library-order';
type ShelfOrder = { sort: 'recent' | 'title'; recent: string[] };

export function readShelfOrder(): ShelfOrder {
  try {
    const saved = JSON.parse(localStorage.getItem(SHELF_KEY) ?? 'null');
    if (Array.isArray(saved?.recent) && saved.recent.every((slug: unknown) => typeof slug === 'string')) {
      return { sort: saved.sort === 'title' ? 'title' : 'recent', recent: saved.recent };
    }
  } catch {
    // Missing or unavailable storage leaves the shelf usable for this session.
  }
  return { sort: 'recent', recent: [] };
}
