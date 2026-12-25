import type { ForecastInfo, RepoMetric } from '../../src/types';

export const FORECAST_METHOD: string;
export const FORECAST_METHOD_VERSION: string;
export const FORECAST_HORIZON_MONTHS: number;
export const FORECAST_MIN_POINTS: number;
export const FORECAST_WINDOW_MONTHS: number;
export const FORECAST_DAMPING: number;
export const FORECAST_DIRECTION_THRESHOLD_PCT: number;
export const FORECAST_MAX_BACKTEST_ORIGINS: number;
export const FORECAST_DIRECTIONS: string[];
export const FORECAST_CONFIDENCE: string[];

export function addMonths(period: string, months: number): string | null;
export function extractOpenrankSeries(
  metrics: RepoMetric[] | null | undefined,
): Array<{ period: string; value: number }>;
export function forecastOpenrank(
  metrics: RepoMetric[] | null | undefined,
  options?: { horizonMonths?: number },
): { forecast: ForecastInfo | null; reason: string | null };
export function forecastDirectionLabel(direction: string | null | undefined): string;
export function roundForecastTo(value: number | null | undefined, digits?: number): number | null;
