import { formatScore } from './health';
import type { IndexRepo } from '../types';

export interface LanguageRankingRow {
  language: string;
  count: number;
  scoredCount: number;
  avgHealth: number | null;
  totalStars: number;
  totalOpenrank: number | null;
  topRepos: IndexRepo[];
}

export interface TopicRankingRow {
  topic: string;
  count: number;
  scoredCount: number;
  avgHealth: number | null;
  totalStars: number;
  totalOpenrank: number | null;
  topRepos: IndexRepo[];
}

export interface RankingRepoSummary {
  repo: IndexRepo;
  rank: number;
}

function finite(value: number | null | undefined): number | null {
  return typeof value === 'number' && Number.isFinite(value) ? value : null;
}

export function compareRankingRepos(a: IndexRepo, b: IndexRepo): number {
  const aScore = finite(a.health?.score);
  const bScore = finite(b.health?.score);
  if (aScore !== null && bScore !== null && aScore !== bScore) return bScore - aScore;
  if (aScore === null && bScore !== null) return 1;
  if (aScore !== null && bScore === null) return -1;
  const aOpenrank = finite(a.openrank);
  const bOpenrank = finite(b.openrank);
  if (aOpenrank !== null && bOpenrank !== null && aOpenrank !== bOpenrank) {
    return bOpenrank - aOpenrank;
  }
  const aStars = finite(a.stars) ?? 0;
  const bStars = finite(b.stars) ?? 0;
  if (aStars !== bStars) return bStars - aStars;
  return a.full_name.localeCompare(b.full_name);
}

export function sortRankingRepos(repos: IndexRepo[]): IndexRepo[] {
  return [...repos].sort(compareRankingRepos);
}

function aggregateGroup(repos: IndexRepo[]) {
  const scores = repos
    .map((repo) => finite(repo.health?.score))
    .filter((score): score is number => score !== null);
  const openranks = repos
    .map((repo) => finite(repo.openrank))
    .filter((value): value is number => value !== null);
  const totalStars = repos.reduce((sum, repo) => sum + (finite(repo.stars) ?? 0), 0);
  const avgHealth =
    scores.length > 0
      ? Math.round((scores.reduce((sum, score) => sum + score, 0) / scores.length) * 10) / 10
      : null;
  return {
    count: repos.length,
    scoredCount: scores.length,
    avgHealth,
    totalStars,
    totalOpenrank:
      openranks.length > 0
        ? Math.round(openranks.reduce((sum, value) => sum + value, 0) * 100) / 100
        : null,
    topRepos: sortRankingRepos(repos).slice(0, 3),
  };
}

function compareGroups(
  a: { count: number; avgHealth: number | null; totalStars: number; name: string },
  b: { count: number; avgHealth: number | null; totalStars: number; name: string },
): number {
  if (a.count !== b.count) return b.count - a.count;
  if (a.avgHealth !== null && b.avgHealth !== null && a.avgHealth !== b.avgHealth) {
    return b.avgHealth - a.avgHealth;
  }
  if (a.avgHealth === null && b.avgHealth !== null) return 1;
  if (a.avgHealth !== null && b.avgHealth === null) return -1;
  if (a.totalStars !== b.totalStars) return b.totalStars - a.totalStars;
  return a.name.localeCompare(b.name);
}

/** Rank languages by catalog project count, then average health score and total Stars. */
export function deriveLanguageRankings(repos: IndexRepo[]): LanguageRankingRow[] {
  const groups = new Map<string, IndexRepo[]>();
  for (const repo of repos) {
    const language = repo.language?.trim();
    if (!language) continue;
    const key = language;
    const list = groups.get(key);
    if (list) list.push(repo);
    else groups.set(key, [repo]);
  }
  const rows: LanguageRankingRow[] = [];
  for (const [language, list] of groups) {
    const summary = aggregateGroup(list);
    if (summary.count === 0) continue;
    rows.push({
      language,
      count: summary.count,
      scoredCount: summary.scoredCount,
      avgHealth: summary.avgHealth,
      totalStars: summary.totalStars,
      totalOpenrank: summary.totalOpenrank,
      topRepos: summary.topRepos,
    });
  }
  rows.sort((a, b) =>
    compareGroups(
      { ...a, name: a.language },
      { ...b, name: b.language },
    ),
  );
  return rows;
}

/**
 * Rank Topics by the number of catalog projects carrying the tag. Single-project
 * long-tail tags are excluded by default so the ranking is meaningful and never
 * turns into an empty placeholder when real topics exist.
 */
export function deriveTopicRankings(
  repos: IndexRepo[],
  { minCount = 2 }: { minCount?: number } = {},
): TopicRankingRow[] {
  const groups = new Map<string, IndexRepo[]>();
  for (const repo of repos) {
    const seen = new Set<string>();
    for (const rawTag of repo.tags ?? []) {
      const tag = rawTag.trim().toLowerCase();
      if (!tag || seen.has(tag)) continue;
      seen.add(tag);
      const list = groups.get(tag);
      if (list) list.push(repo);
      else groups.set(tag, [repo]);
    }
  }
  const allRows: TopicRankingRow[] = [];
  for (const [topic, list] of groups) {
    const summary = aggregateGroup(list);
    if (summary.count === 0) continue;
    allRows.push({
      topic,
      count: summary.count,
      scoredCount: summary.scoredCount,
      avgHealth: summary.avgHealth,
      totalStars: summary.totalStars,
      totalOpenrank: summary.totalOpenrank,
      topRepos: summary.topRepos,
    });
  }
  allRows.sort((a, b) =>
    compareGroups(
      { ...a, name: a.topic },
      { ...b, name: b.topic },
    ),
  );
  if (minCount <= 1) return allRows;
  const filtered = allRows.filter((row) => row.count >= minCount);
  return filtered.length > 0 ? filtered : allRows;
}

export function rankingRepoSample(rows: Array<{ topRepos: IndexRepo[] }>, limit = 12): IndexRepo[] {
  const result: IndexRepo[] = [];
  const seen = new Set<string>();
  for (const row of rows) {
    for (const repo of row.topRepos) {
      const key = repo.full_name.toLowerCase();
      if (seen.has(key)) continue;
      seen.add(key);
      result.push(repo);
      if (result.length >= limit) return result;
    }
  }
  return result;
}

export function healthLeaderRepos(repos: IndexRepo[], limit = 10): IndexRepo[] {
  return repos
    .filter((repo) => typeof repo.health?.score === 'number' && Number.isFinite(repo.health.score))
    .sort(compareRankingRepos)
    .slice(0, limit);
}

export function formatAverageHealth(value: number | null): string {
  return value === null ? '—' : formatScore(value);
}
