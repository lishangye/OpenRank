/**
 * Pure, explainable OpenRank forecasting module.
 * No Node/network dependencies — safe to import from sync scripts and tests.
 *
 * Method: damped log-linear trend on the most recent <= 12 monthly OpenRank
 * samples. We fit ordinary least squares to log(1 + openrank) against actual
 * month offsets, project forward with geometric damping (phi = 0.7), and map
 * back with expm1. This keeps forecasts non-negative, captures percentage
 * momentum, and dampens extrapolation of recent bursts.
 *
 * Uncertainty/confidence use (a) rolling-origin backtest MAPE (predict the
 * next observed month from prefixes of the series), (b) residual volatility,
 * and (c) data sufficiency. The forecast is anchored to the latest sampled
 * month (not "today") because OpenDigger public history may lag.
 */

import { getForecastFreshness } from './freshness.mjs';

export const FORECAST_METHOD = 'damped-log-linear-trend';
export const FORECAST_METHOD_VERSION = 'v1';
export const FORECAST_HORIZON_MONTHS = 6;
export const FORECAST_MIN_POINTS = 3;
export const FORECAST_WINDOW_MONTHS = 12;
export const FORECAST_DAMPING = 0.7;
export const FORECAST_DIRECTION_THRESHOLD_PCT = 3;
export const FORECAST_MAX_BACKTEST_ORIGINS = 8;
export const FORECAST_UNTRUSTED_SOURCE_REASON = 'untrusted_source';

export const FORECAST_DIRECTIONS = ['rising', 'stable', 'falling'];
export const FORECAST_CONFIDENCE = ['high', 'medium', 'low', 'insufficient'];

function roundTo(value, digits = 2) {
  if (typeof value !== 'number' || !Number.isFinite(value)) return null;
  const factor = 10 ** digits;
  return Math.round((value + Number.EPSILON) * factor) / factor;
}

function monthIndex(period) {
  const match = /^(\d{4})-(\d{2})$/.exec(period);
  if (!match) return null;
  const year = Number(match[1]);
  const month = Number(match[2]);
  if (!Number.isInteger(year) || !Number.isInteger(month) || month < 1 || month > 12) return null;
  return year * 12 + (month - 1);
}

function periodFromIndex(index) {
  const year = Math.floor(index / 12);
  const month = (index % 12) + 1;
  return `${String(year).padStart(4, '0')}-${String(month).padStart(2, '0')}`;
}

export function addMonths(period, months) {
  const index = monthIndex(period);
  if (index === null || !Number.isInteger(months)) return null;
  return periodFromIndex(index + months);
}

/** Extract valid, ascending { period, value } OpenRank samples (deduped by period). */
export function extractOpenrankSeries(metrics) {
  if (!Array.isArray(metrics)) return [];
  const byPeriod = new Map();
  for (const row of metrics) {
    if (!row || typeof row.period !== 'string' || monthIndex(row.period) === null) continue;
    const value = row.openrank;
    if (typeof value !== 'number' || !Number.isFinite(value) || value < 0) continue;
    byPeriod.set(row.period, value);
  }
  return [...byPeriod.entries()]
    .sort((a, b) => a[0].localeCompare(b[0]))
    .map(([period, value]) => ({ period, value }));
}

function fitWindow(points) {
  const base = monthIndex(points[0].period);
  const xs = points.map((point) => monthIndex(point.period) - base);
  const zs = points.map((point) => Math.log1p(point.value));
  const n = points.length;
  const meanX = xs.reduce((sum, value) => sum + value, 0) / n;
  const meanZ = zs.reduce((sum, value) => sum + value, 0) / n;
  let numerator = 0;
  let denominator = 0;
  for (let i = 0; i < n; i += 1) {
    const dx = xs[i] - meanX;
    numerator += dx * (zs[i] - meanZ);
    denominator += dx * dx;
  }
  const slope = denominator > 0 ? numerator / denominator : 0;
  const intercept = meanZ - slope * meanX;
  const lastX = xs[xs.length - 1];
  const fitted = xs.map((x) => Math.expm1(Math.max(0, intercept + slope * x)));
  return {
    slope,
    intercept,
    meanX,
    meanZ,
    lastX,
    fitted,
  };
}

function dampedStepSum(steps, phi = FORECAST_DAMPING) {
  let sum = 0;
  let weight = 1;
  for (let k = 1; k <= steps; k += 1) {
    weight *= phi;
    sum += weight;
  }
  return sum;
}

function projectValue(fit, steps) {
  const logForecast = fit.meanZ + fit.slope * (fit.lastX - fit.meanX) + fit.slope * dampedStepSum(steps);
  const value = Math.expm1(Math.max(0, logForecast));
  return Number.isFinite(value) && value >= 0 ? value : null;
}

function rollingBacktest(points) {
  if (points.length < FORECAST_MIN_POINTS + 1) return { mape: null, points: 0 };
  const errors = [];
  const start = Math.max(FORECAST_MIN_POINTS, points.length - FORECAST_MAX_BACKTEST_ORIGINS);
  for (let i = start; i < points.length; i += 1) {
    const train = points.slice(Math.max(0, i - FORECAST_WINDOW_MONTHS), i);
    if (train.length < FORECAST_MIN_POINTS) continue;
    const fit = fitWindow(train);
    const lastPeriod = train[train.length - 1].period;
    const gap = Math.max(1, monthIndex(points[i].period) - monthIndex(lastPeriod));
    const predicted = projectValue(fit, gap);
    const actual = points[i].value;
    if (predicted === null || actual <= 0) continue;
    errors.push((Math.abs(predicted - actual) / actual) * 100);
  }
  if (errors.length === 0) return { mape: null, points: 0 };
  return {
    mape: roundTo(errors.reduce((sum, value) => sum + value, 0) / errors.length, 1),
    points: errors.length,
  };
}

function residualVolatilityPct(points, fitted) {
  if (!points.length || points.length !== fitted.length) return null;
  const squared = points.map((point, index) => {
    const denom = Math.max(point.value, 1);
    const error = (point.value - fitted[index]) / denom;
    return error * error;
  });
  const rms = Math.sqrt(squared.reduce((sum, value) => sum + value, 0) / squared.length);
  return roundTo(rms * 100, 1);
}

function confidenceFrom({ length, backtestMape, volatilityPct }) {
  const lengthScore = length >= 9 ? 2 : length >= 6 ? 1 : 0;
  const mapeScore = backtestMape === null ? 0 : backtestMape <= 15 ? 2 : backtestMape <= 30 ? 1 : 0;
  const volScore =
    volatilityPct === null ? 0 : volatilityPct <= 10 ? 2 : volatilityPct <= 25 ? 1 : 0;
  const total = lengthScore + mapeScore + volScore;
  if (total >= 5) return 'high';
  if (total >= 3) return 'medium';
  return 'low';
}

/**
 * Forecast OpenRank for the next `horizonMonths` months after the latest
 * sampled month. Returns { forecast, reason }:
 *  - forecast is null with reason 'missing_series' or 'too_few_points' when
 *    there is not enough real data (no synthetic points are invented);
 *  - otherwise forecast has the stored shape documented in README.
 */
export function forecastOpenrank(
  metrics,
  {
    horizonMonths = FORECAST_HORIZON_MONTHS,
    now = null,
    sourceId = null,
    expectedSourceId = null,
  } = {},
) {
  if (expectedSourceId && sourceId !== expectedSourceId) {
    return { forecast: null, reason: 'untrusted_source' };
  }
  const horizon =
    Number.isInteger(horizonMonths) && horizonMonths >= 1 && horizonMonths <= 12
      ? horizonMonths
      : FORECAST_HORIZON_MONTHS;
  const allPoints = extractOpenrankSeries(metrics);
  if (allPoints.length === 0) return { forecast: null, reason: 'missing_series' };
  if (allPoints.length < FORECAST_MIN_POINTS) return { forecast: null, reason: 'too_few_points' };

  const windowPoints = allPoints.slice(-FORECAST_WINDOW_MONTHS);
  const fit = fitWindow(windowPoints);
  const lastPoint = windowPoints[windowPoints.length - 1];
  const points = [];
  for (let step = 1; step <= horizon; step += 1) {
    const projected = projectValue(fit, step);
    const month = addMonths(lastPoint.period, step);
    if (projected === null || !month) return { forecast: null, reason: 'model_error' };
    points.push({ month, openrank: roundTo(projected, 2) });
  }

  const sourceValue = roundTo(lastPoint.value, 2);
  const finalValue = points[points.length - 1].openrank;
  let changePct = null;
  if (lastPoint.value > 0) {
    changePct = roundTo(((finalValue - lastPoint.value) / lastPoint.value) * 100, 1);
  } else if (finalValue === 0) {
    changePct = 0;
  }

  let direction;
  if (changePct !== null) {
    direction =
      changePct >= FORECAST_DIRECTION_THRESHOLD_PCT
        ? 'rising'
        : changePct <= -FORECAST_DIRECTION_THRESHOLD_PCT
          ? 'falling'
          : 'stable';
  } else {
    direction = finalValue > lastPoint.value + 0.005 ? 'rising' : finalValue < lastPoint.value - 0.005 ? 'falling' : 'stable';
  }

  const backtest = rollingBacktest(allPoints);
  const volatilityPct = residualVolatilityPct(windowPoints, fit.fitted);
  const confidence = confidenceFrom({
    length: windowPoints.length,
    backtestMape: backtest.mape,
    volatilityPct,
  });
  const bandBase = Math.max(volatilityPct ?? 0, backtest.mape ?? 0, 5);
  const bandPct = roundTo(
    Math.min(80, Math.max(10, 1.28 * bandBase * Math.sqrt(horizon / 6))),
    1,
  );

  const forecast = {
    horizonMonths: horizon,
    method: FORECAST_METHOD,
    sourcePeriod: lastPoint.period,
    sourceValue,
    points,
    direction,
    changePct,
    confidence,
    backtestMape: backtest.mape,
    backtestPoints: backtest.points,
    volatilityPct,
    bandPct,
  };
  if (sourceId) forecast.sourceId = sourceId;
  if (now) {
    const freshness = getForecastFreshness(forecast, now);
    forecast.expired = freshness.expired;
    forecast.freshnessStatus = freshness.status;
  }
  return { forecast, reason: null };
}

export function forecastDirectionLabel(direction) {
  if (direction === 'rising') return '上升';
  if (direction === 'falling') return '下降';
  if (direction === 'stable') return '平稳';
  return '—';
}

export { roundTo as roundForecastTo };
