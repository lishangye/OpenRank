import type { ConfidenceKey, HealthInfo, Repo, RepoMetric } from '../../src/types';

export interface MetricsFreshness {
  available: boolean;
  latestPeriod: string | null;
  asOfPeriod: string | null;
  lagMonths: number | null;
  stale: boolean;
  expired: boolean;
  status: 'fresh' | 'stale' | 'expired' | 'missing' | 'unknown';
}

export interface ForecastFreshness {
  present?: boolean;
  expired: boolean;
  stale?: boolean;
  status: string;
  sourcePeriod: string | null;
  lastMonth: string | null;
  asOfPeriod: string | null;
  lagMonths: number | null;
}

export function periodFromIso(iso: string | null | undefined): string | null;
export function monthIndexOf(period: string | null | undefined): number | null;
export function periodFromIndex(index: number): string | null;
export function monthsBetweenPeriods(earlier: string | null | undefined, later: string | null | undefined): number | null;
export function latestMetricPeriod(metrics?: RepoMetric[] | null, fallbackPeriod?: string | null): string | null;
export function getMetricsFreshness(latestPeriod: string | null | undefined, asOf: string | null | undefined, options?: { expiredAfterMonths?: number; freshMaxLagMonths?: number }): MetricsFreshness;
export function forecastLastMonth(forecast: unknown): string | null;
export function getForecastFreshness(forecast: unknown, asOf: string | null | undefined, options?: { expiredAfterMonths?: number }): ForecastFreshness;
export function capConfidenceForFreshness(confidence: ConfidenceKey, freshness: unknown): ConfidenceKey;
export function downgradeConfidenceSummary(summary: string, lang?: 'zh' | 'en'): string;
export function applyFreshnessToRepo<T extends Repo>(repo: T, options?: { asOf?: string | null }): T;
export function applyFreshnessToIndexEntry<T extends { period?: string | null; forecast?: unknown; health?: HealthInfo }>(entry: T, options?: { asOf?: string | null }): T;
