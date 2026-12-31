import type { Domain, IndexRepo, Repo, Segment, VerdictKey } from '../types';
import { DOMAIN_LABELS, DOMAIN_LABELS_EN, DOMAIN_ORDER, latestMetricValue } from './health';

export type SortKey = 'health' | 'openrank' | 'activity' | 'growth';

export interface RepoFilters {
  query?: string;
  language?: string;
  domain?: string;
  segment?: string;
  verdict?: string;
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

export function filterRepos(repos: IndexRepo[], filters: RepoFilters = {}): IndexRepo[] {
  const query = (filters.query ?? '').trim().toLowerCase();
  const language = (filters.language ?? '').trim().toLowerCase();
  const domain = (filters.domain ?? '').trim();
  const segment = (filters.segment ?? '').trim();
  const verdict = (filters.verdict ?? '').trim();
  const favoritesOnly = Boolean(filters.favoritesOnly);
  const favorites = filters.favorites;

  return repos.filter((repo) => {
    if (segment && !repo.segments.includes(segment as Segment)) return false;
    if (verdict && repo.health?.verdict !== verdict) return false;
    if (domain && repo.domain !== domain) return false;
    if (language && (repo.language ?? '').toLowerCase() !== language) return false;
    if (favoritesOnly && (!favorites || !favorites.has(repo.full_name))) return false;
    if (!query) return true;
    const haystacks = [
      repo.full_name,
      repo.description ?? '',
      (repo as { review?: string }).review ?? '',
      repo.health?.summary ?? '',
      repo.language ?? '',
      repo.domain ? DOMAIN_LABELS[repo.domain] : '',
      repo.domain ? DOMAIN_LABELS_EN[repo.domain] : '',
      repo.tags.join(' '),
    ];
    return haystacks.some((text) => text.toLowerCase().includes(query));
  });
}

function activitySortValue(repo: IndexRepo): number | null {
  if ('metrics' in repo && Array.isArray((repo as Repo).metrics)) {
    const metric = latestMetricValue((repo as Repo).metrics, 'activity');
    if (metric) return metric.value;
  }
  const dim = repo.health?.dimensions?.activity;
  return typeof dim === 'number' && Number.isFinite(dim) ? dim : null;
}

export function sortRepos<T extends IndexRepo>(repos: T[], sort: SortKey): T[] {
  const list = [...repos];
  list.sort((a, b) => {
    let primary: number;
    if (sort === 'health') {
      primary = compareNumberDesc(a.health?.score ?? null, b.health?.score ?? null);
      if (primary === 0) primary = compareNumberDesc(a.openrank, b.openrank);
      if (primary === 0) primary = compareTimeDesc(a.pushedAt, b.pushedAt);
    } else if (sort === 'activity') {
      primary = compareNumberDesc(activitySortValue(a), activitySortValue(b));
      if (primary === 0) primary = compareTimeDesc(a.pushedAt, b.pushedAt);
      if (primary === 0) primary = compareNumberDesc(a.health?.score ?? null, b.health?.score ?? null);
    } else if (sort === 'growth') {
      primary = compareNumberDesc(
        a.health?.dimensions?.growth ?? null,
        b.health?.dimensions?.growth ?? null,
      );
      if (primary === 0) primary = compareNumberDesc(a.health?.score ?? null, b.health?.score ?? null);
      if (primary === 0) primary = compareNumberDesc(a.openrank, b.openrank);
    } else {
      primary = compareNumberDesc(a.openrank, b.openrank);
      if (primary === 0) primary = compareNumberDesc(a.health?.score ?? null, b.health?.score ?? null);
      if (primary === 0) primary = compareNumberDesc(a.stars, b.stars);
    }
    if (primary !== 0) return primary;
    return a.full_name.localeCompare(b.full_name);
  });
  return list;
}

export function filterAndSortRepos<T extends IndexRepo>(repos: T[], options: RepoFilterAndSortOptions): T[] {
  return sortRepos(filterRepos(repos, options) as T[], options.sort);
}

export function deriveLanguages(repos: IndexRepo[]): Array<{ language: string; count: number }> {
  const counts = new Map<string, number>();
  for (const repo of repos) {
    if (!repo.language) continue;
    counts.set(repo.language, (counts.get(repo.language) ?? 0) + 1);
  }
  return [...counts.entries()]
    .map(([language, count]) => ({ language, count }))
    .sort((a, b) => b.count - a.count || a.language.localeCompare(b.language));
}

export function deriveDomainCounts(repos: IndexRepo[]): Record<string, number> {
  const counts: Record<string, number> = {};
  for (const repo of repos) {
    if (!repo.domain) continue;
    counts[repo.domain] = (counts[repo.domain] ?? 0) + 1;
  }
  return counts;
}

export function deriveDomains(repos: IndexRepo[]): Array<{ domain: Domain; label: string; count: number }> {
  const counts = deriveDomainCounts(repos);
  return DOMAIN_ORDER.filter((domain) => (counts[domain] ?? 0) > 0).map((domain) => ({
    domain,
    label: DOMAIN_LABELS[domain],
    count: counts[domain],
  }));
}

export function deriveSegmentCounts(repos: IndexRepo[]): Record<Segment, number> {
  const counts: Record<Segment, number> = {
    radar: 0,
    legacy: 0,
    established: 0,
    'high-score': 0,
  };
  for (const repo of repos) {
    for (const segment of repo.segments) {
      if (segment in counts) counts[segment] += 1;
    }
  }
  return counts;
}

export const VERDICT_ORDER: VerdictKey[] = [
  'excellent',
  'good',
  'fair',
  'caution',
  'insufficient',
];

export function deriveVerdictCounts(repos: IndexRepo[]): Record<VerdictKey, number> {
  const counts: Record<VerdictKey, number> = {
    excellent: 0,
    good: 0,
    fair: 0,
    caution: 0,
    insufficient: 0,
  };
  for (const repo of repos) {
    const verdict = repo.health?.verdict;
    if (verdict && verdict in counts) counts[verdict] += 1;
  }
  return counts;
}

export const SEGMENT_ORDER: Segment[] = ['radar', 'established', 'legacy', 'high-score'];

export const SEGMENT_LABELS: Record<Segment, string> = {
  radar: '新仓库雷达',
  legacy: '经典基线',
  established: '成熟项目',
  'high-score': '高分榜',
};
