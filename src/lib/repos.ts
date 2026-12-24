import type { Repo, Segment } from '../types';

export type SortKey = 'openrank' | 'stars' | 'active' | 'added';

export interface RepoFilters {
  query?: string;
  language?: string;
  segment?: string;
  favoritesOnly?: boolean;
  favorites?: ReadonlySet<string>;
}

export interface RepoFilterAndSortOptions extends RepoFilters {
  sort: SortKey;
}

function parseTime(value: string | null | undefined): number | null {
  if (!value) return null;
  const time = Date.parse(value);
  return Number.isFinite(time) ? time : null;
}

function compareNumberDesc(a: number | null, b: number | null): number {
  const aNull = a === null || a === undefined || !Number.isFinite(a);
  const bNull = b === null || b === undefined || !Number.isFinite(b);
  if (aNull && bNull) return 0;
  if (aNull) return 1;
  if (bNull) return -1;
  return (b as number) - (a as number);
}

function compareTimeDesc(a: string | null, b: string | null): number {
  const at = parseTime(a);
  const bt = parseTime(b);
  if (at === null && bt === null) return 0;
  if (at === null) return 1;
  if (bt === null) return -1;
  return bt - at;
}

export function filterRepos(repos: Repo[], filters: RepoFilters = {}): Repo[] {
  const query = (filters.query ?? '').trim().toLowerCase();
  const language = (filters.language ?? '').trim().toLowerCase();
  const segment = (filters.segment ?? '').trim();
  const favoritesOnly = Boolean(filters.favoritesOnly);
  const favorites = filters.favorites;

  return repos.filter((repo) => {
    if (segment && !repo.segments.includes(segment as Segment)) return false;
    if (language && (repo.language ?? '').toLowerCase() !== language) return false;
    if (favoritesOnly && (!favorites || !favorites.has(repo.full_name))) return false;
    if (!query) return true;
    const haystacks = [
      repo.full_name,
      repo.description ?? '',
      repo.review,
      repo.language ?? '',
      repo.tags.join(' '),
    ];
    return haystacks.some((text) => text.toLowerCase().includes(query));
  });
}

export function sortRepos(repos: Repo[], sort: SortKey): Repo[] {
  const list = [...repos];
  list.sort((a, b) => {
    let primary = 0;
    if (sort === 'stars') {
      primary = compareNumberDesc(a.stars, b.stars);
      if (primary === 0) primary = compareNumberDesc(a.openrank, b.openrank);
    } else if (sort === 'active') {
      primary = compareTimeDesc(a.pushedAt, b.pushedAt);
      if (primary === 0) primary = compareTimeDesc(a.addedAt, b.addedAt);
    } else if (sort === 'added') {
      primary = compareTimeDesc(a.addedAt, b.addedAt);
      if (primary === 0) primary = compareNumberDesc(a.openrank, b.openrank);
    } else {
      primary = compareNumberDesc(a.openrank, b.openrank);
      if (primary === 0) primary = compareNumberDesc(a.stars, b.stars);
    }
    if (primary !== 0) return primary;
    return a.full_name.localeCompare(b.full_name);
  });
  return list;
}

export function filterAndSortRepos(repos: Repo[], options: RepoFilterAndSortOptions): Repo[] {
  return sortRepos(filterRepos(repos, options), options.sort);
}

export function deriveLanguages(repos: Repo[]): Array<{ language: string; count: number }> {
  const counts = new Map<string, number>();
  for (const repo of repos) {
    if (!repo.language) continue;
    counts.set(repo.language, (counts.get(repo.language) ?? 0) + 1);
  }
  return [...counts.entries()]
    .map(([language, count]) => ({ language, count }))
    .sort((a, b) => b.count - a.count || a.language.localeCompare(b.language));
}

export function deriveSegmentCounts(repos: Repo[]): Record<Segment, number> {
  const counts: Record<Segment, number> = { radar: 0, legacy: 0, 'high-score': 0 };
  for (const repo of repos) {
    for (const segment of repo.segments) {
      if (segment in counts) counts[segment] += 1;
    }
  }
  return counts;
}

export const SEGMENT_LABELS: Record<Segment, string> = {
  radar: '新仓库雷达',
  legacy: '经典基线',
  'high-score': '高分榜',
};
