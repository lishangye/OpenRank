import type { RepoMetric } from '../types';

export interface Trend {
  latest: number;
  previous: number;
  delta: number;
  direction: 'up' | 'down' | 'flat';
  period: string;
  previousPeriod: string;
}

function roundTo(value: number, digits = 2): number {
  const factor = 10 ** digits;
  return Math.round((value + Number.EPSILON) * factor) / factor;
}

/**
 * Trend from the latest two non-null OpenRank points in the monthly series.
 * Returns null when fewer than two points exist.
 */
export function computeTrend(metrics: RepoMetric[] | null | undefined): Trend | null {
  if (!Array.isArray(metrics)) return null;
  const points = metrics
    .filter(
      (metric) =>
        metric &&
        typeof metric.period === 'string' &&
        /^\d{4}-(0[1-9]|1[0-2])$/.test(metric.period) &&
        typeof metric.openrank === 'number' &&
        Number.isFinite(metric.openrank),
    )
    .sort((a, b) => a.period.localeCompare(b.period));
  if (points.length < 2) return null;
  const previous = points[points.length - 2];
  const latest = points[points.length - 1];
  const rawDelta = (latest.openrank as number) - (previous.openrank as number);
  const delta = Math.abs(rawDelta) < 0.005 ? 0 : roundTo(rawDelta, 2);
  return {
    latest: roundTo(latest.openrank as number, 2),
    previous: roundTo(previous.openrank as number, 2),
    delta,
    direction: delta > 0 ? 'up' : delta < 0 ? 'down' : 'flat',
    period: latest.period,
    previousPeriod: previous.period,
  };
}
