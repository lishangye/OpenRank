/**
 * Pure freshness helpers for monthly metrics, forecasts and live GitHub fields.
 * Timestamps/periods are always compared with a caller-supplied `asOf` time;
 * no calendar date is hardcoded in this module.
 */
import { FRESHNESS_POLICY } from './source.mjs';

const PERIOD_RE = /^(\d{4})-(0[1-9]|1[0-2])$/;

export function periodFromIso(iso) {
  if (typeof iso !== 'string' || !iso.trim()) return null;
  const time = Date.parse(iso);
  if (!Number.isFinite(time)) return null;
  return new Date(time).toISOString().slice(0, 7);
}

export function monthIndexOf(period) {
  if (typeof period !== 'string') return null;
  const match = PERIOD_RE.exec(period);
  if (!match) return null;
  const year = Number(match[1]);
  const month = Number(match[2]);
  if (!Number.isInteger(year) || !Number.isInteger(month) || month < 1 || month > 12) return null;
  return year * 12 + (month - 1);
}

export function periodFromIndex(index) {
  if (!Number.isInteger(index)) return null;
  const year = Math.floor(index / 12);
  const month = (index % 12) + 1;
  return `${String(year).padStart(4, '0')}-${String(month).padStart(2, '0')}`;
}

export function monthsBetweenPeriods(earlier, later) {
  const a = monthIndexOf(earlier);
  const b = monthIndexOf(later);
  if (a === null || b === null) return null;
  return b - a;
}

export function latestMetricPeriod(metrics, fallbackPeriod = null) {
  if (Array.isArray(metrics)) {
    for (let i = metrics.length - 1; i >= 0; i -= 1) {
      const period = metrics[i]?.period;
      if (typeof period === 'string' && PERIOD_RE.test(period)) return period;
    }
  }
  return typeof fallbackPeriod === 'string' && PERIOD_RE.test(fallbackPeriod) ? fallbackPeriod : null;
}

/**
 * Assess a monthly OpenDigger sample against an as-of timestamp.
 * `expired` means claims of "current high confidence" must not be made;
 * `stale` means the sample is older than the accepted publication lag.
 */
export function getMetricsFreshness(latestPeriod, asOf, options = {}) {
  const expiredAfter = Number.isFinite(options.expiredAfterMonths)
    ? options.expiredAfterMonths
    : FRESHNESS_POLICY.metricsExpiredAfterMonths;
  const freshMax = Number.isFinite(options.freshMaxLagMonths)
    ? options.freshMaxLagMonths
    : FRESHNESS_POLICY.metricsFreshMaxLagMonths;
  const asOfPeriod = periodFromIso(asOf);
  if (!latestPeriod || !PERIOD_RE.test(latestPeriod)) {
    return {
      available: false,
      latestPeriod: null,
      asOfPeriod,
      lagMonths: null,
      stale: true,
      expired: true,
      status: 'missing',
    };
  }
  if (!asOfPeriod) {
    return {
      available: true,
      latestPeriod,
      asOfPeriod: null,
      lagMonths: null,
      stale: false,
      expired: false,
      status: 'unknown',
    };
  }
  const lag = monthsBetweenPeriods(latestPeriod, asOfPeriod);
  const lagMonths = lag === null ? null : Math.max(0, lag);
  const stale = lagMonths === null ? true : lagMonths > freshMax;
  const expired = lagMonths === null ? true : lagMonths > expiredAfter;
  const status = expired ? 'expired' : stale ? 'stale' : 'fresh';
  return {
    available: true,
    latestPeriod,
    asOfPeriod,
    lagMonths,
    stale,
    expired,
    status,
  };
}

export function forecastLastMonth(forecast) {
  if (!forecast || typeof forecast !== 'object') return null;
  if (Array.isArray(forecast.points) && forecast.points.length > 0) {
    const last = forecast.points[forecast.points.length - 1];
    if (last && typeof last.month === 'string' && PERIOD_RE.test(last.month)) return last.month;
  }
  const sourceIndex = monthIndexOf(forecast.sourcePeriod);
  if (sourceIndex === null) return null;
  const horizon = Number.isInteger(forecast.horizonMonths) ? forecast.horizonMonths : 6;
  return periodFromIndex(sourceIndex + Math.max(0, horizon));
}

/**
 * A forecast is expired when its source sample is older than the freshness
 * policy, its horizon end is before the as-of month, or it was explicitly
 * marked expired by the sync pipeline.
 */
export function getForecastFreshness(forecast, asOf, options = {}) {
  if (!forecast || typeof forecast !== 'object') {
    return {
      present: false,
      expired: true,
      stale: true,
      status: 'missing',
      sourcePeriod: null,
      lastMonth: null,
      asOfPeriod: periodFromIso(asOf),
      lagMonths: null,
    };
  }
  const sourceFreshness = getMetricsFreshness(
    forecast.sourcePeriod,
    asOf,
    { expiredAfterMonths: options.expiredAfterMonths ?? FRESHNESS_POLICY.forecastExpiredAfterMonths },
  );
  const lastMonth = forecastLastMonth(forecast);
  const asOfPeriod = sourceFreshness.asOfPeriod;
  const horizonEnded =
    Boolean(lastMonth && asOfPeriod) && monthIndexOf(lastMonth) < monthIndexOf(asOfPeriod);
  const expired = Boolean(forecast.expired || sourceFreshness.expired || horizonEnded);
  const stale = Boolean(forecast.expired || sourceFreshness.stale || horizonEnded);
  return {
    present: true,
    expired,
    stale,
    status: expired ? 'expired' : stale ? 'stale' : 'fresh',
    sourcePeriod: forecast.sourcePeriod ?? null,
    lastMonth,
    asOfPeriod,
    lagMonths: sourceFreshness.lagMonths,
  };
}

export function capConfidenceForFreshness(confidence, freshness) {
  if (!freshness || (!freshness.stale && !freshness.expired)) return confidence;
  if (confidence === 'insufficient') return confidence;
  return 'low';
}

export function downgradeConfidenceSummary(summary, lang = 'zh') {
  if (typeof summary !== 'string' || !summary) return summary;
  if (lang === 'en') {
    return summary.replace(/confidence (High|Medium)\b/g, 'confidence Low');
  }
  return summary.replace(/置信度(高|中)/g, '置信度低');
}

function addFreshnessFlag(flags, flag) {
  const list = Array.isArray(flags) ? flags.slice() : [];
  if (list.some((item) => item.id === flag.id)) return list;
  list.push(flag);
  const order = { risk: 0, warn: 1, info: 2 };
  list.sort(
    (a, b) =>
      (order[a.severity] ?? 3) - (order[b.severity] ?? 3) ||
      String(a.id).localeCompare(String(b.id)),
  );
  return list;
}

function freshFlag(freshness) {
  if (!freshness || (!freshness.stale && !freshness.expired) || !freshness.available) return null;
  const expired = Boolean(freshness.expired);
  return {
    id: expired ? 'sample-expired' : 'sample-stale',
    severity: 'warn',
    label_zh: expired ? 'OpenDigger 月度样本已过期' : 'OpenDigger 月度样本滞后',
    label_en: expired ? 'Expired OpenDigger monthly sample' : 'Stale OpenDigger monthly sample',
    evidence: `OpenDigger 最新指标周期为 ${freshness.latestPeriod}，距评估时间 ${freshness.asOfPeriod} 已滞后约 ${freshness.lagMonths} 个月（阈值：超过 ${FRESHNESS_POLICY.metricsExpiredAfterMonths} 个月视为过期，不能称为当前高置信数据）。`,
    evidence_en: `Latest OpenDigger metric period is ${freshness.latestPeriod}, about ${freshness.lagMonths} months behind the evaluation month ${freshness.asOfPeriod} (more than ${FRESHNESS_POLICY.metricsExpiredAfterMonths} months is expired and must not be presented as current high-confidence data).`,
  };
}

export function applyFreshnessToRepo(repo, { asOf } = {}) {
  if (!repo || typeof repo !== 'object') return repo;
  const latestPeriod = latestMetricPeriod(repo.metrics, repo.period);
  const freshness = getMetricsFreshness(latestPeriod, asOf);
  const forecastFreshness = repo.forecast
    ? getForecastFreshness(repo.forecast, asOf)
    : { present: false, expired: false, stale: false, status: 'missing' };
  const health = repo.health && typeof repo.health === 'object' ? { ...repo.health } : repo.health;
  if (health) {
    const capped = capConfidenceForFreshness(health.confidence, freshness);
    if (capped !== health.confidence) {
      health.confidence = capped;
      if (typeof health.summary === 'string') {
        health.summary = downgradeConfidenceSummary(health.summary, 'zh');
      }
      if (typeof health.summaryEn === 'string') {
        health.summaryEn = downgradeConfidenceSummary(health.summaryEn, 'en');
      }
    }
    const flag = freshFlag(freshness);
    if (flag) health.flags = addFreshnessFlag(health.flags, flag);
  }
  const forecast = repo.forecast
    ? {
        ...repo.forecast,
        expired: forecastFreshness.expired,
        freshnessStatus: forecastFreshness.status,
      }
    : null;
  return {
    ...repo,
    health,
    forecast,
    dataFreshness: {
      asOf: typeof asOf === 'string' ? asOf : null,
      latestPeriod,
      lagMonths: freshness.lagMonths,
      stale: freshness.stale,
      expired: freshness.expired,
      status: freshness.status,
      forecastExpired: Boolean(forecast && forecastFreshness.expired),
    },
  };
}

export function applyFreshnessToIndexEntry(entry, { asOf } = {}) {
  if (!entry || typeof entry !== 'object') return entry;
  const latestPeriod = latestMetricPeriod(null, entry.period);
  const freshness = getMetricsFreshness(latestPeriod, asOf);
  const health = entry.health && typeof entry.health === 'object' ? { ...entry.health } : entry.health;
  if (health) {
    const capped = capConfidenceForFreshness(health.confidence, freshness);
    if (capped !== health.confidence) {
      health.confidence = capped;
      if (typeof health.summary === 'string') {
        health.summary = downgradeConfidenceSummary(health.summary, 'zh');
      }
      if (typeof health.summaryEn === 'string') {
        health.summaryEn = downgradeConfidenceSummary(health.summaryEn, 'en');
      }
    }
    const flag = freshFlag(freshness);
    if (flag) health.flags = addFreshnessFlag(health.flags, flag);
  }
  const forecastFreshness = entry.forecast
    ? getForecastFreshness(entry.forecast, asOf)
    : { present: false, expired: false, stale: false, status: 'missing' };
  const forecast = entry.forecast
    ? {
        ...entry.forecast,
        expired: forecastFreshness.expired,
        freshnessStatus: forecastFreshness.status,
      }
    : null;
  return {
    ...entry,
    health,
    forecast,
    dataFreshness: {
      asOf: typeof asOf === 'string' ? asOf : null,
      latestPeriod,
      lagMonths: freshness.lagMonths,
      stale: freshness.stale,
      expired: freshness.expired,
      status: freshness.status,
      forecastExpired: Boolean(forecast && forecastFreshness.expired),
    },
  };
}
