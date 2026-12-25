import type { IndexRepo, VerdictKey } from '../types';

export interface WatchSnapshotEntry {
  score: number | null;
  verdict: VerdictKey;
  openrank: number | null;
  savedAt: string;
}

export type WatchSnapshot = Record<string, WatchSnapshotEntry>;

export interface WatchlistChange {
  full_name: string;
  previousScore: number | null;
  currentScore: number | null;
  scoreDelta: number | null;
  previousVerdict: VerdictKey;
  currentVerdict: VerdictKey;
  openrankDelta: number | null;
}

export function buildWatchSnapshot(
  repos: IndexRepo[],
  favoriteNames: Iterable<string>,
  savedAt: string,
): WatchSnapshot {
  const wanted = new Set(favoriteNames);
  const snapshot: WatchSnapshot = {};
  for (const repo of repos) {
    if (!wanted.has(repo.full_name)) continue;
    snapshot[repo.full_name] = {
      score: repo.health?.score ?? null,
      verdict: repo.health?.verdict ?? 'insufficient',
      openrank: repo.openrank,
      savedAt,
    };
  }
  return snapshot;
}

/** Compare the previous snapshot with current data for favorited repos. */
export function computeWatchlistChanges(
  snapshot: WatchSnapshot | null | undefined,
  repos: IndexRepo[],
  favoriteNames: Iterable<string>,
): WatchlistChange[] {
  if (!snapshot) return [];
  const wanted = new Set(favoriteNames);
  const changes: WatchlistChange[] = [];
  for (const repo of repos) {
    if (!wanted.has(repo.full_name)) continue;
    const previous = snapshot[repo.full_name];
    if (!previous) continue;
    const currentScore = repo.health?.score ?? null;
    const currentVerdict = repo.health?.verdict ?? 'insufficient';
    const currentOpenrank = repo.openrank;
    const scoreDelta =
      previous.score !== null && currentScore !== null
        ? Math.round((currentScore - previous.score) * 10) / 10
        : null;
    const openrankDelta =
      previous.openrank !== null && currentOpenrank !== null
        ? Math.round((currentOpenrank - previous.openrank) * 100) / 100
        : null;
    const scoreChanged = scoreDelta !== null && Math.abs(scoreDelta) >= 0.1;
    const verdictChanged = previous.verdict !== currentVerdict;
    const openrankChanged = openrankDelta !== null && Math.abs(openrankDelta) >= 0.01;
    if (!scoreChanged && !verdictChanged && !openrankChanged) continue;
    changes.push({
      full_name: repo.full_name,
      previousScore: previous.score,
      currentScore,
      scoreDelta,
      previousVerdict: previous.verdict,
      currentVerdict,
      openrankDelta,
    });
  }
  changes.sort(
    (a, b) =>
      Math.abs(b.scoreDelta ?? 0) - Math.abs(a.scoreDelta ?? 0) ||
      Math.abs(b.openrankDelta ?? 0) - Math.abs(a.openrankDelta ?? 0) ||
      a.full_name.localeCompare(b.full_name),
  );
  return changes;
}
