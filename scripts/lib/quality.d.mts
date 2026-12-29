import type { ForecastInfo, RepoMetric } from '../../src/types';

export const QUALITY_METRIC_FIELDS: string[];
export const QUALITY_POLICY: {
  minPaired: number;
  jumpFactor: number;
  minShare: number;
  minFields: number;
  fields: string[];
};

export interface QualityAnomalyField {
  field: string;
  paired: number;
  jumps: number;
  jumpShare: number;
  medianFrom: number | null;
  medianTo: number | null;
}

export interface QualityAnomaly {
  id: string;
  fromPeriod: string;
  toPeriod: string;
  period: string;
  direction: 'up' | 'down';
  fields: QualityAnomalyField[];
  pairedRepos: number;
  sampleSize: number;
}

export function detectCrossMonthAnomalies(repos: Array<{ metrics?: RepoMetric[] | null }>, options?: Record<string, unknown>): QualityAnomaly[];
export function qualityAnomaliesFromMeta(meta: unknown): QualityAnomaly[];
export function anomaliesAffectingRepoMetrics(metrics: RepoMetric[] | null | undefined, anomalies: QualityAnomaly[]): QualityAnomaly[];
export function qualityAnomalyFlag(anomalies: QualityAnomaly[]): Record<string, unknown> | null;
export function applyQualityToForecast<T extends ForecastInfo | null | undefined>(forecast: T, anomalies: QualityAnomaly[], metrics: RepoMetric[] | null | undefined): T;
