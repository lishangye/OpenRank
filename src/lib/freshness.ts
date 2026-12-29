import {
  applyFreshnessToIndexEntry,
  applyFreshnessToRepo,
  getForecastFreshness,
  getMetricsFreshness,
  latestMetricPeriod,
} from '../../scripts/lib/freshness.mjs';
import type { DatasetMeta, ForecastInfo, ForecastSummary, IndexRepo, Repo } from '../types';

export { applyFreshnessToIndexEntry, applyFreshnessToRepo, getForecastFreshness, getMetricsFreshness };

export function currentAsOf(): string {
  return new Date().toISOString();
}

export function withRepoFreshness(repo: Repo, asOf = currentAsOf()): Repo {
  return applyFreshnessToRepo(repo, { asOf }) as Repo;
}

export function withDatasetFreshness(repos: IndexRepo[], asOf = currentAsOf()): IndexRepo[] {
  return repos.map((repo) => applyFreshnessToIndexEntry(repo, { asOf }) as IndexRepo);
}

export function datasetFreshness(meta: DatasetMeta | null | undefined, asOf = currentAsOf()) {
  return getMetricsFreshness(meta?.latestPeriod ?? null, asOf);
}

export function forecastExpired(
  forecast: ForecastInfo | ForecastSummary | null | undefined,
  asOf = currentAsOf(),
): boolean {
  if (!forecast) return false;
  if (forecast.expired) return true;
  return getForecastFreshness(forecast, asOf).expired;
}

export function repoLatestPeriod(repo: Pick<Repo, 'period' | 'metrics'>): string | null {
  return latestMetricPeriod(repo.metrics, repo.period);
}
