/**
 * Pure data helpers shared by the static data pipeline and tests.
 * No Node/network dependencies — safe to import anywhere.
 */
import { ALLOWED_DOMAINS } from './domain.mjs';
import {
  DIMENSION_KEYS,
  HEALTH_MODEL,
  METRIC_FIELDS,
  VERDICT_META,
  confidenceFor,
  scoreToVerdict,
  verdictLabel,
} from './health.mjs';
import { FORECAST_DIRECTIONS } from './forecast.mjs';
import { validateLive, validateLiveActivity } from './live.mjs';
import { OPENDIGGER_SOURCE, DATA_PIPELINE_VERSION } from './source.mjs';

export { OPENDIGGER_SOURCE, DATA_PIPELINE_VERSION };

export const HIGH_SCORE_THRESHOLD = 300;
export const ALLOWED_SEGMENTS = ['radar', 'legacy', 'established', 'high-score'];
export const ALLOWED_SOURCES = ['legacy', 'github', 'manual', 'curated'];
export const ALLOWED_REVIEW_SOURCES = ['llm', 'rule'];
export const ALLOWED_CONFIDENCE = ['high', 'medium', 'low', 'insufficient'];
export const ALLOWED_SEVERITIES = ['info', 'warn', 'risk'];
export const ALLOWED_VERDICTS = Object.keys(VERDICT_META);
export const DEFAULT_SERIES_MONTHS = 12;
export const MAX_REVIEW_LENGTH = 320;
export const MAX_SERIES_MONTHS = 24;
export const MAX_HEALTH_SUMMARY_LENGTH = 600;

export const OPENDIGGER_ENDPOINTS = {
  openrank: 'openrank',
  stars: 'stars',
  activity: 'activity',
  attention: 'attention',
  participants: 'participants',
  issueResponse7d: 'issue_response_time',
  issuesNew: 'issues_new',
  issuesClosed: 'issues_closed',
  changeRequests: 'change_requests',
  newContributors: 'new_contributors',
};

function toFiniteNumber(value) {
  if (typeof value === 'number' && Number.isFinite(value)) return value;
  if (typeof value === 'string' && value.trim() !== '') {
    const parsed = Number(value);
    if (Number.isFinite(parsed)) return parsed;
  }
  return null;
}

function extractMonthlyPairs(raw) {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return [];
  const pairs = [];
  for (const [key, value] of Object.entries(raw)) {
    if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(key)) continue;
    const num = toFiniteNumber(value);
    if (num !== null) pairs.push([key, num]);
  }
  pairs.sort((a, b) => a[0].localeCompare(b[0]));
  return pairs;
}

/** Normalize an OpenDigger metric object to [{ period, value }] ascending, latest `limit` months. */
export function normalizeMonthlySeries(raw, { limit = DEFAULT_SERIES_MONTHS } = {}) {
  const pairs = extractMonthlyPairs(raw);
  const sliced = Number.isFinite(limit) && limit > 0 ? pairs.slice(-limit) : pairs;
  return sliced.map(([period, value]) => ({ period, value }));
}

/**
 * Normalize OpenDigger `issue_response_time.json`.
 * Upstream `avg` is in days per OpenDigger source but the public files contain
 * corrupted negative values in practice; `levels` is a stable 4-bucket count
 * ([<=3d, <=7d, <=15d, >15d]); unanswered issues never enter the first two buckets.
 * We derive the share of issues responded to within 7 days (0..1, higher is better)
 * from the first two buckets only, so unanswered/>15d issues never enter the numerator.
 */
export function normalizeResponseTimeLevels(raw) {
  const levels = raw && typeof raw === 'object' ? raw.levels : null;
  if (!levels || typeof levels !== 'object' || Array.isArray(levels)) return {};
  const result = {};
  const periods = Object.keys(levels)
    .filter((key) => /^\d{4}-(0[1-9]|1[0-2])$/.test(key))
    .sort();
  for (const period of periods) {
    const buckets = levels[period];
    if (!Array.isArray(buckets) || buckets.length < 4) continue;
    const numbers = buckets.slice(0, 4).map((value) => toFiniteNumber(value));
    if (numbers.some((value) => value === null)) continue;
    const total = numbers.reduce((sum, value) => sum + value, 0);
    if (total <= 0) continue;
    const within7d = (numbers[0] + numbers[1]) / total;
    result[period] = roundTo(Math.min(1, Math.max(0, within7d)), 4);
  }
  return result;
}

/** Extract a period->value map from an OpenDigger JSON payload for a field. */
export function extractMetricMap(field, raw) {
  if (field === 'issueResponse7d') return normalizeResponseTimeLevels(raw);
  const map = {};
  for (const [period, value] of extractMonthlyPairs(raw)) map[period] = value;
  return map;
}

/** Extract a non-null metric field from an existing series as an OpenDigger-style period map. */
export function metricMapFromSeries(metrics, field) {
  const result = {};
  if (!Array.isArray(metrics)) return result;
  for (const metric of metrics) {
    if (
      metric &&
      typeof metric.period === 'string' &&
      /^\d{4}-(0[1-9]|1[0-2])$/.test(metric.period) &&
      typeof metric[field] === 'number' &&
      Number.isFinite(metric[field])
    ) {
      result[metric.period] = metric[field];
    }
  }
  return result;
}

/** Combine OpenDigger openrank + stars maps into [{ period, openrank, stars }] ascending. */
export function buildMetricSeries(openrankRaw, starsRaw, { limit = DEFAULT_SERIES_MONTHS } = {}) {
  const openrank = new Map(extractMonthlyPairs(openrankRaw));
  const stars = new Map(extractMonthlyPairs(starsRaw));
  const periods = [...new Set([...openrank.keys(), ...stars.keys()])].sort();
  const sliced = Number.isFinite(limit) && limit > 0 ? periods.slice(-limit) : periods;
  return sliced.map((period) => ({
    period,
    openrank: openrank.has(period) ? openrank.get(period) : null,
    stars: stars.has(period) ? stars.get(period) : null,
  }));
}

/**
 * Build the compact multi-metric monthly series.
 * `maps` is { [field]: { [period]: value } } for any subset of METRIC_FIELDS.
 */
export function buildMultiMetricSeries(
  maps,
  { limit = DEFAULT_SERIES_MONTHS, maxPeriod = null, preserveLatestFields = ['openrank'] } = {},
) {
  const safeMaps = maps && typeof maps === 'object' ? maps : {};
  const normalized = {};
  const periodSet = new Set();
  for (const field of METRIC_FIELDS) {
    const source = safeMaps[field];
    const map = new Map();
    if (source && typeof source === 'object' && !Array.isArray(source)) {
      for (const [period, value] of Object.entries(source)) {
        if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(period)) continue;
        if (typeof maxPeriod === 'string' && /^\d{4}-(0[1-9]|1[0-2])$/.test(maxPeriod) && period > maxPeriod) continue;
        const num = toFiniteNumber(value);
        if (num === null) continue;
        map.set(period, num);
        periodSet.add(period);
      }
    }
    normalized[field] = map;
  }
  let periods = [...periodSet].sort();
  periods = Number.isFinite(limit) && limit > 0 ? periods.slice(-limit) : periods;
  const selected = new Set(periods);
  // Keep the latest measured openrank point even when another metric pushes
  // the 12-month union window past it; callers flag it stale/expired separately.
  for (const field of Array.isArray(preserveLatestFields) ? preserveLatestFields : []) {
    const fieldMap = normalized[field];
    if (!fieldMap || fieldMap.size === 0) continue;
    const latestPeriod = [...fieldMap.keys()].sort().slice(-1)[0];
    if (latestPeriod) selected.add(latestPeriod);
  }
  const sorted = [...selected].sort();
  return sorted.map((period) => {
    const point = { period };
    for (const field of METRIC_FIELDS) {
      point[field] = normalized[field].has(period) ? normalized[field].get(period) : null;
    }
    return point;
  });
}

export function roundTo(value, digits = 2) {
  const factor = 10 ** digits;
  return Math.round((value + Number.EPSILON) * factor) / factor;
}

/**
 * Trend from the latest two non-null OpenRank points.
 * Returns null when fewer than two points exist.
 */
export function computeTrend(metrics) {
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
  const rawDelta = latest.openrank - previous.openrank;
  const delta = Math.abs(rawDelta) < 0.005 ? 0 : roundTo(rawDelta, 2);
  const direction = delta > 0 ? 'up' : delta < 0 ? 'down' : 'flat';
  return {
    latest: roundTo(latest.openrank, 2),
    previous: roundTo(previous.openrank, 2),
    delta,
    direction,
    period: latest.period,
    previousPeriod: previous.period,
  };
}

export function formatOpenrankValue(value) {
  return Number(value).toLocaleString('en-US', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  });
}

export function formatStarsValue(value) {
  return Math.round(Number(value)).toLocaleString('en-US');
}

export function formatDateOnly(value) {
  if (typeof value !== 'string') return null;
  const match = value.match(/^(\d{4}-\d{2}-\d{2})/);
  return match ? match[1] : null;
}

/**
 * Deterministic, honest Chinese commentary built only from real repo fields.
 * Kept as the fallback `review` text; health summaries are stored in repo.health.summary.
 */
export function buildRuleReview(repo) {
  const safe = repo && typeof repo === 'object' ? repo : {};
  const lang = typeof safe.language === 'string' && safe.language.trim() ? safe.language.trim() : null;
  const openrank = toFiniteNumber(safe.openrank);
  const stars = toFiniteNumber(safe.stars);
  const period = typeof safe.period === 'string' && safe.period.trim() ? safe.period.trim() : null;
  const trend = computeTrend(safe.metrics);

  const facts = [];
  if (lang) facts.push(`主要语言 ${lang}`);
  if (openrank !== null) {
    facts.push(`OpenRank ${formatOpenrankValue(openrank)}${period ? `（${period}）` : ''}`);
  } else {
    facts.push('OpenRank 暂缺');
  }
  if (stars !== null) facts.push(`${formatStarsValue(stars)} Stars`);
  const first = `${facts.join('，')}。`;

  let second;
  if (trend) {
    if (trend.direction === 'up') {
      second = `OpenRank 较上一周期上升 ${formatOpenrankValue(trend.delta)}。`;
    } else if (trend.direction === 'down') {
      second = `OpenRank 较上一周期下降 ${formatOpenrankValue(Math.abs(trend.delta))}。`;
    } else {
      second = 'OpenRank 与上一周期基本持平。';
    }
  } else if (safe.source === 'legacy' || (Array.isArray(safe.segments) && safe.segments.includes('legacy'))) {
    second = '历史基线快照，暂无月度序列用于趋势对比。';
  } else if (formatDateOnly(safe.pushedAt)) {
    second = `GitHub 最近推送日期为 ${formatDateOnly(safe.pushedAt)}。`;
  } else if (formatDateOnly(safe.createdAt)) {
    second = `GitHub 创建日期为 ${formatDateOnly(safe.createdAt)}。`;
  } else {
    second = '暂无可比月度序列。';
  }

  return `${first}${second}`;
}

function isPlainObject(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

export const ALLOWED_FORECAST_CONFIDENCE = ['high', 'medium', 'low'];
export const ALLOWED_FORECAST_REASONS = ['missing_series', 'too_few_points', 'model_error', 'untrusted_source'];

function validateForecast(repo, add) {
  const forecast = repo.forecast;
  const reason = repo.forecastReason;
  if (forecast === null) {
    if (typeof reason !== 'string' || !ALLOWED_FORECAST_REASONS.includes(reason)) {
      add(`forecastReason must be one of ${ALLOWED_FORECAST_REASONS.join('/')} when forecast is null`);
    }
    return;
  }
  if (!isPlainObject(forecast)) {
    add('forecast must be an object or null');
    return;
  }
  if (reason !== null) add('forecastReason must be null when forecast is present');
  if (
    !Number.isInteger(forecast.horizonMonths) ||
    forecast.horizonMonths < 1 ||
    forecast.horizonMonths > 12
  ) {
    add('forecast.horizonMonths must be an integer in [1, 12]');
  }
  if (typeof forecast.method !== 'string' || !forecast.method.trim()) {
    add('forecast.method must be a non-empty string');
  }
  if (typeof forecast.sourcePeriod !== 'string' || !/^\d{4}-(0[1-9]|1[0-2])$/.test(forecast.sourcePeriod)) {
    add('forecast.sourcePeriod must be YYYY-MM');
  }
  if (
    typeof forecast.sourceValue !== 'number' ||
    !Number.isFinite(forecast.sourceValue) ||
    forecast.sourceValue < 0
  ) {
    add('forecast.sourceValue must be a non-negative finite number');
  }
  if (!Array.isArray(forecast.points)) {
    add('forecast.points must be an array');
  } else {
    if (forecast.points.length !== forecast.horizonMonths) {
      add('forecast.points length must equal forecast.horizonMonths');
    }
    let previousMonth = '';
    forecast.points.forEach((point, index) => {
      if (!isPlainObject(point)) {
        add(`forecast.points[${index}] must be an object`);
        return;
      }
      if (typeof point.month !== 'string' || !/^\d{4}-(0[1-9]|1[0-2])$/.test(point.month)) {
        add(`forecast.points[${index}].month must be YYYY-MM`);
      } else if (point.month <= previousMonth) {
        add(`forecast.points must be sorted ascending by month (at index ${index})`);
      } else {
        previousMonth = point.month;
      }
      if (
        typeof point.openrank !== 'number' ||
        !Number.isFinite(point.openrank) ||
        point.openrank < 0
      ) {
        add(`forecast.points[${index}].openrank must be a non-negative finite number`);
      }
    });
  }
  if (!FORECAST_DIRECTIONS.includes(forecast.direction)) {
    add(`forecast.direction must be one of ${FORECAST_DIRECTIONS.join('/')}`);
  }
  if (
    forecast.changePct !== null &&
    (typeof forecast.changePct !== 'number' || !Number.isFinite(forecast.changePct))
  ) {
    add('forecast.changePct must be a finite number or null');
  }
  if (forecast.expired !== undefined && typeof forecast.expired !== 'boolean') {
    add('forecast.expired must be a boolean when present');
  }
  if (forecast.sourceId !== undefined && (typeof forecast.sourceId !== 'string' || !forecast.sourceId.trim())) {
    add('forecast.sourceId must be a non-empty string when present');
  }
  if (!ALLOWED_FORECAST_CONFIDENCE.includes(forecast.confidence)) {
    add(`forecast.confidence must be one of ${ALLOWED_FORECAST_CONFIDENCE.join('/')}`);
  }
  if (
    forecast.backtestMape !== null &&
    (typeof forecast.backtestMape !== 'number' ||
      !Number.isFinite(forecast.backtestMape) ||
      forecast.backtestMape < 0)
  ) {
    add('forecast.backtestMape must be a non-negative finite number or null');
  }
  if (!Number.isInteger(forecast.backtestPoints) || forecast.backtestPoints < 0) {
    add('forecast.backtestPoints must be a non-negative integer');
  }
  if (
    forecast.volatilityPct !== null &&
    (typeof forecast.volatilityPct !== 'number' ||
      !Number.isFinite(forecast.volatilityPct) ||
      forecast.volatilityPct < 0)
  ) {
    add('forecast.volatilityPct must be a non-negative finite number or null');
  }
  if (
    typeof forecast.bandPct !== 'number' ||
    !Number.isFinite(forecast.bandPct) ||
    forecast.bandPct <= 0 ||
    forecast.bandPct > 100
  ) {
    add('forecast.bandPct must be a number in (0, 100]');
  }
}

const ALLOWED_GUARDRAIL_RULES = ['archived', 'disabled', 'inactive-365d', 'stale-180d'];
const ALLOWED_GUARDRAIL_VERDICTS = ['caution', 'fair'];

function validateHealth(health, add) {
  if (!isPlainObject(health)) {
    add('health must be an object');
    return;
  }
  if (health.score !== null && (typeof health.score !== 'number' || !Number.isFinite(health.score) || health.score < 0 || health.score > 100)) {
    add('health.score must be a number in [0, 100] or null');
  }
  for (const field of ['rawScore', 'historicalScore']) {
    if (field in health) {
      const value = health[field];
      if (value !== null && (typeof value !== 'number' || !Number.isFinite(value) || value < 0 || value > 100)) {
        add(`health.${field} must be a number in [0, 100] or null`);
      }
    }
  }
  if (!ALLOWED_VERDICTS.includes(health.verdict)) {
    add(`health.verdict must be one of ${ALLOWED_VERDICTS.join('/')}`);
  }
  if (typeof health.verdictLabel !== 'string' || !health.verdictLabel.trim()) {
    add('health.verdictLabel must be a non-empty string');
  }
  if (!ALLOWED_CONFIDENCE.includes(health.confidence)) {
    add(`health.confidence must be one of ${ALLOWED_CONFIDENCE.join('/')}`);
  }
  if (
    typeof health.dataCoverage !== 'number' ||
    !Number.isFinite(health.dataCoverage) ||
    health.dataCoverage < 0 ||
    health.dataCoverage > 1
  ) {
    add('health.dataCoverage must be a number in [0, 1]');
  }
  if (!isPlainObject(health.dimensions)) {
    add('health.dimensions must be an object');
  } else {
    for (const key of DIMENSION_KEYS) {
      if (!(key in health.dimensions)) {
        add(`health.dimensions.${key} is required`);
        continue;
      }
      const value = health.dimensions[key];
      if (value !== null && (typeof value !== 'number' || !Number.isFinite(value) || value < 0 || value > 100)) {
        add(`health.dimensions.${key} must be a number in [0, 100] or null`);
      }
    }
  }
  if (!Array.isArray(health.flags)) {
    add('health.flags must be an array');
  } else {
    health.flags.forEach((flag, index) => {
      if (!isPlainObject(flag)) {
        add(`health.flags[${index}] must be an object`);
        return;
      }
      if (typeof flag.id !== 'string' || !flag.id.trim()) add(`health.flags[${index}].id must be a non-empty string`);
      if (!ALLOWED_SEVERITIES.includes(flag.severity)) {
        add(`health.flags[${index}].severity must be one of ${ALLOWED_SEVERITIES.join('/')}`);
      }
      for (const key of ['label_zh', 'label_en', 'evidence']) {
        if (typeof flag[key] !== 'string' || !flag[key].trim()) {
          add(`health.flags[${index}].${key} must be a non-empty string`);
        }
      }
    });
  }
  if (typeof health.summary !== 'string' || !health.summary.trim()) {
    add('health.summary must be a non-empty string');
  } else if (health.summary.length > MAX_HEALTH_SUMMARY_LENGTH) {
    add(`health.summary must be at most ${MAX_HEALTH_SUMMARY_LENGTH} characters`);
  }
  if (health.liveActivity !== undefined) {
    validateLiveActivity(health.liveActivity, add, 'health.liveActivity');
  }
  if (health.liveGuardrail !== undefined && health.liveGuardrail !== null) {
    const g = health.liveGuardrail;
    if (!isPlainObject(g)) {
      add('health.liveGuardrail must be an object or null');
    } else {
      if (!ALLOWED_GUARDRAIL_RULES.includes(g.rule)) {
        add(`health.liveGuardrail.rule must be one of ${ALLOWED_GUARDRAIL_RULES.join('/')}`);
      }
      if (typeof g.capScore !== 'number' || !Number.isFinite(g.capScore) || g.capScore < 0 || g.capScore > 100) {
        add('health.liveGuardrail.capScore must be a number in [0, 100]');
      }
      if (!ALLOWED_GUARDRAIL_VERDICTS.includes(g.capVerdict)) {
        add(`health.liveGuardrail.capVerdict must be one of ${ALLOWED_GUARDRAIL_VERDICTS.join('/')}`);
      }
      if (typeof g.downgraded !== 'boolean') {
        add('health.liveGuardrail.downgraded must be a boolean');
      }
      if (typeof g.historicalScore !== 'number' || !Number.isFinite(g.historicalScore) || g.historicalScore < 0 || g.historicalScore > 100) {
        add('health.liveGuardrail.historicalScore must be a number in [0, 100]');
      }
      if (!ALLOWED_VERDICTS.includes(g.historicalVerdict)) {
        add(`health.liveGuardrail.historicalVerdict must be one of ${ALLOWED_VERDICTS.join('/')}`);
      }
      for (const key of ['reason_zh', 'reason_en']) {
        if (typeof g[key] !== 'string' || !g[key].trim()) {
          add(`health.liveGuardrail.${key} must be a non-empty string`);
        }
      }
    }
  }
}

/**
 * Validate the generated static dataset. Returns { ok, errors }.
 */
export function validateDataset(dataset) {
  const errors = [];
  if (!Array.isArray(dataset)) {
    return { ok: false, errors: ['dataset must be an array'] };
  }
  const requiredKeys = [
    'full_name',
    'owner',
    'repo',
    'description',
    'language',
    'stars',
    'openrank',
    'period',
    'tags',
    'segments',
    'metrics',
    'domain',
    'health',
    'live',
    'forecast',
    'forecastReason',
    'review',
    'reviewSource',
    'source',
    'addedAt',
    'createdAt',
    'pushedAt',
  ];
  const seen = new Map();

  dataset.forEach((repo, index) => {
    const label = `#${index}${repo && typeof repo.full_name === 'string' ? ` (${repo.full_name})` : ''}`;
    const add = (message) => errors.push(`${label}: ${message}`);

    if (!isPlainObject(repo)) {
      add('repo entry must be an object');
      return;
    }
    for (const key of requiredKeys) {
      if (!(key in repo)) add(`missing required field "${key}"`);
    }

    if (typeof repo.full_name !== 'string' || !repo.full_name.trim() || !repo.full_name.includes('/')) {
      add('full_name must be a non-empty "owner/repo" string');
    }
    if (typeof repo.owner !== 'string' || !repo.owner.trim()) add('owner must be a non-empty string');
    if (typeof repo.repo !== 'string' || !repo.repo.trim()) add('repo must be a non-empty string');
    if (
      typeof repo.full_name === 'string' &&
      typeof repo.owner === 'string' &&
      typeof repo.repo === 'string' &&
      repo.full_name.toLowerCase() !== `${repo.owner}/${repo.repo}`.toLowerCase()
    ) {
      add('full_name must match owner/repo');
    }
    if (typeof repo.full_name === 'string') {
      const key = repo.full_name.toLowerCase();
      if (!repo.full_name.trim()) {
        // already reported above
      } else if (seen.has(key)) {
        add(`duplicate full_name (first seen at #${seen.get(key)})`);
      } else {
        seen.set(key, index);
      }
    }

    if (repo.description !== null && typeof repo.description !== 'string') {
      add('description must be a string or null');
    }
    if (repo.language !== null && (typeof repo.language !== 'string' || !repo.language.trim())) {
      add('language must be a non-empty string or null');
    }
    if (repo.stars !== null && (typeof repo.stars !== 'number' || !Number.isFinite(repo.stars) || repo.stars < 0)) {
      add('stars must be a non-negative number or null');
    }
    if (repo.openrank !== null && (typeof repo.openrank !== 'number' || !Number.isFinite(repo.openrank))) {
      add('openrank must be a finite number or null');
    }
    if (repo.period !== null && typeof repo.period !== 'string') {
      add('period must be a string or null');
    }
    if (!Array.isArray(repo.tags) || repo.tags.some((tag) => typeof tag !== 'string')) {
      add('tags must be an array of strings');
    }
    if (!ALLOWED_DOMAINS.includes(repo.domain)) {
      add(`domain must be one of ${ALLOWED_DOMAINS.join('/')}`);
    }
    if (
      !Array.isArray(repo.segments) ||
      repo.segments.length === 0 ||
      repo.segments.some((segment) => !ALLOWED_SEGMENTS.includes(segment))
    ) {
      add(`segments must be a non-empty array using ${ALLOWED_SEGMENTS.join('/')}`);
    }
    if (!Array.isArray(repo.metrics)) {
      add('metrics must be an array');
    } else {
      if (repo.metrics.length > MAX_SERIES_MONTHS) {
        add(`metrics must contain at most ${MAX_SERIES_MONTHS} months`);
      }
      let previousPeriod = '';
      repo.metrics.forEach((metric, metricIndex) => {
        if (!isPlainObject(metric)) {
          add(`metrics[${metricIndex}] must be an object`);
          return;
        }
        if (typeof metric.period !== 'string' || !/^\d{4}-(0[1-9]|1[0-2])$/.test(metric.period)) {
          add(`metrics[${metricIndex}].period must be YYYY-MM`);
        } else if (metric.period <= previousPeriod) {
          add(`metrics must be sorted ascending by period (at index ${metricIndex})`);
        } else {
          previousPeriod = metric.period;
        }
        for (const field of METRIC_FIELDS) {
          if (!(field in metric)) {
            add(`metrics[${metricIndex}].${field} is required (number or null)`);
            continue;
          }
          const value = metric[field];
          if (value !== null && (typeof value !== 'number' || !Number.isFinite(value))) {
            add(`metrics[${metricIndex}].${field} must be a finite number or null`);
          }
        }
      });
    }

    if (repo.aliases !== undefined) {
      if (!Array.isArray(repo.aliases) || repo.aliases.some((alias) => typeof alias !== 'string' || !alias.includes('/'))) {
        add('aliases must be an array of "owner/repo" strings when present');
      }
    }
    if (repo.metricsSource !== undefined) {
      if (!isPlainObject(repo.metricsSource) || typeof repo.metricsSource.id !== 'string' || !repo.metricsSource.id.trim()) {
        add('metricsSource must be an object with a non-empty id when present');
      }
    }
    if (repo.fieldStatus !== undefined) {
      if (!isPlainObject(repo.fieldStatus)) {
        add('fieldStatus must be an object when present');
      } else {
        for (const [field, status] of Object.entries(repo.fieldStatus)) {
          if (!isPlainObject(status)) {
            add(`fieldStatus.${field} must be an object`);
            continue;
          }
          if (!['measured', 'missing', 'fallback', 'seed', 'cached'].includes(status.status)) {
            add(`fieldStatus.${field}.status is invalid`);
          }
          if (status.missing !== undefined && typeof status.missing !== 'boolean') {
            add(`fieldStatus.${field}.missing must be a boolean when present`);
          }
          if (status.latestPeriod !== undefined && status.latestPeriod !== null && (typeof status.latestPeriod !== 'string' || !/^\d{4}-(0[1-9]|1[0-2])$/.test(status.latestPeriod))) {
            add(`fieldStatus.${field}.latestPeriod must be YYYY-MM or null`);
          }
        }
      }
    }

    validateHealth(repo.health, add);
    validateLive(repo.live, add);
    validateForecast(repo, add);

    if (typeof repo.review !== 'string' || !repo.review.trim()) {
      add('review must be a non-empty string');
    } else if (repo.review.length > MAX_REVIEW_LENGTH) {
      add(`review must be at most ${MAX_REVIEW_LENGTH} characters`);
    }
    if (!ALLOWED_REVIEW_SOURCES.includes(repo.reviewSource)) {
      add(`reviewSource must be one of ${ALLOWED_REVIEW_SOURCES.join('/')}`);
    }
    if (!ALLOWED_SOURCES.includes(repo.source)) {
      add(`source must be one of ${ALLOWED_SOURCES.join('/')}`);
    }
    for (const dateField of ['addedAt', 'createdAt', 'pushedAt']) {
      const value = repo[dateField];
      if (value !== null && (typeof value !== 'string' || !Number.isFinite(Date.parse(value)) || !formatDateOnly(value))) {
        add(`${dateField} must be a parseable date string or null`);
      }
    }
  });

  return { ok: errors.length === 0, errors };
}

const INSIGHT_GROUPS = ['rising', 'newEntrants', 'warnings', 'forecasts'];

export function validateInsights(insights, dataset = null) {
  const errors = [];
  const add = (message) => errors.push(message);
  if (!isPlainObject(insights)) return { ok: false, errors: ['insights must be an object'] };
  if (typeof insights.generatedAt !== 'string' || !Number.isFinite(Date.parse(insights.generatedAt))) {
    add('insights.generatedAt must be a parseable timestamp');
  }
  if (!Number.isInteger(insights.windowMonths) || insights.windowMonths <= 0) {
    add('insights.windowMonths must be a positive integer');
  }
  const knownNames = Array.isArray(dataset)
    ? new Set(dataset.map((repo) => (typeof repo?.full_name === 'string' ? repo.full_name.toLowerCase() : '')))
    : null;

  for (const group of INSIGHT_GROUPS) {
    if (!Array.isArray(insights[group])) {
      add(`insights.${group} must be an array`);
      continue;
    }
    const seen = new Set();
    insights[group].forEach((item, index) => {
      const label = `insights.${group}[${index}]`;
      if (!isPlainObject(item)) {
        add(`${label} must be an object`);
        return;
      }
      if (typeof item.full_name !== 'string' || !/^[^/\s]+\/[^/\s]+$/.test(item.full_name)) {
        add(`${label}.full_name must be "owner/repo"`);
      } else {
        const key = item.full_name.toLowerCase();
        if (seen.has(key)) add(`${label}: duplicate full_name ${item.full_name}`);
        seen.add(key);
        if (knownNames && !knownNames.has(key)) {
          add(`${label}: full_name ${item.full_name} not found in dataset`);
        }
      }
      if (typeof item.reason !== 'string' || !item.reason.trim()) {
        add(`${label}.reason must be a non-empty string`);
      }
      if (item.score !== null && (typeof item.score !== 'number' || !Number.isFinite(item.score))) {
        add(`${label}.score must be a finite number or null`);
      }
      if (!ALLOWED_VERDICTS.includes(item.verdict)) {
        add(`${label}.verdict must be one of ${ALLOWED_VERDICTS.join('/')}`);
      }
      for (const field of ['openrankChangePct', 'starsChangePct', 'activityChangePct']) {
        const value = item[field];
        if (value !== null && (typeof value !== 'number' || !Number.isFinite(value))) {
          add(`${label}.${field} must be a finite number or null`);
        }
      }
      if (!Number.isInteger(item.riskCount) || item.riskCount < 0) {
        add(`${label}.riskCount must be a non-negative integer`);
      }
    });
  }
  return { ok: errors.length === 0, errors };
}

export { HEALTH_MODEL, confidenceFor, scoreToVerdict, verdictLabel };

// ---------------------------------------------------------------------------
// Split static data: lightweight index.json + per-repo shards.
// ---------------------------------------------------------------------------

export const INDEX_VERSION = 1;
export const INDEX_INLINE_SUMMARY_LIMIT = 60;
export const SHARD_DIR = 'repos';

export const INDEX_SCHEMA = {
  health: [
    'score',
    'rawScore',
    'historicalScore',
    'verdict',
    'verdictLabel',
    'confidence',
    'dataCoverage',
    'dimensions',
    'flags',
    'summary',
    'liveActivity',
    'liveGuardrail',
  ],
  dimensions: ['activity', 'community', 'growth', 'sustainability', 'influence'],
  flags: ['id', 'severity'],
  liveActivity: ['status', 'daysSincePush', 'activityScore'],
  liveGuardrail: [
    'rule',
    'capScore',
    'capVerdict',
    'downgraded',
    'historicalScore',
    'historicalVerdict',
    'reason_zh',
    'reason_en',
  ],
  live: [
    'pushedAt',
    'archived',
    'disabled',
    'license',
    'topics',
    'releaseStatus',
    'latestRelease',
    'liveActivity',
    'flags',
  ],
  latestRelease: ['tag', 'publishedAt'],
  forecast: ['direction', 'changePct', 'confidence', 'sourcePeriod'],
};

export function indexSummary(text) {
  const value = typeof text === 'string' ? text.trim() : '';
  if (!value) return '';
  const stop = value.indexOf('。');
  if (stop > 0 && stop + 1 <= INDEX_INLINE_SUMMARY_LIMIT) return value.slice(0, stop + 1);
  if (value.length <= INDEX_INLINE_SUMMARY_LIMIT) return value;
  return `${value.slice(0, INDEX_INLINE_SUMMARY_LIMIT)}…`;
}

function compactFlag(flag) {
  return isPlainObject(flag) ? [flag.id ?? '', flag.severity ?? 'info'] : ['', 'info'];
}

function compactLiveActivity(activity) {
  if (!isPlainObject(activity)) return null;
  return [activity.status ?? 'unknown', activity.daysSincePush ?? null, activity.activityScore ?? null];
}

function compactLatestRelease(release) {
  if (!isPlainObject(release)) return null;
  return [release.tag ?? '', release.publishedAt ?? null];
}

function compactLiveGuardrail(guardrail) {
  if (!isPlainObject(guardrail)) return null;
  return [
    guardrail.rule ?? '',
    guardrail.capScore ?? 0,
    guardrail.capVerdict ?? 'caution',
    Boolean(guardrail.downgraded),
    guardrail.historicalScore ?? 0,
    guardrail.historicalVerdict ?? 'caution',
    guardrail.reason_zh ?? '',
    guardrail.reason_en ?? '',
  ];
}

export function guardrailFallbackReasonEn(rule, capScore) {
  switch (rule) {
    case 'archived':
      return `Live GitHub metadata reports repository is archived (archived=true); capped at caution (<=${capScore})`;
    case 'disabled':
      return `Live GitHub metadata reports repository is disabled (disabled=true); capped at caution (<=${capScore})`;
    case 'inactive-365d':
      return `No GitHub push for 365+ days; capped at caution (<=${capScore})`;
    case 'stale-180d':
      return `No GitHub push for 180+ days; capped at fair (<=${capScore})`;
    default:
      return `Live GitHub activity guardrail applied; capped at ${capScore}`;
  }
}

function compactHealth(health) {
  const h = isPlainObject(health) ? health : {};
  const dims = isPlainObject(h.dimensions) ? h.dimensions : {};
  return [
    h.score ?? null,
    h.rawScore ?? null,
    h.historicalScore ?? null,
    h.verdict ?? 'insufficient',
    h.verdictLabel ?? '',
    h.confidence ?? 'insufficient',
    h.dataCoverage ?? 0,
    INDEX_SCHEMA.dimensions.map((key) => dims[key] ?? null),
    Array.isArray(h.flags) ? h.flags.map(compactFlag) : [],
    indexSummary(h.summary),
    compactLiveActivity(h.liveActivity),
    compactLiveGuardrail(h.liveGuardrail),
  ];
}

function compactLive(live) {
  if (!isPlainObject(live)) return null;
  return [
    live.pushedAt ?? null,
    Boolean(live.archived),
    Boolean(live.disabled),
    live.license ?? null,
    Array.isArray(live.topics) ? live.topics : [],
    live.releaseStatus ?? 'not_checked',
    compactLatestRelease(live.latestRelease),
    compactLiveActivity(live.liveActivity),
    Array.isArray(live.flags) ? live.flags.map(compactFlag) : [],
  ];
}

function compactForecast(forecast) {
  if (!isPlainObject(forecast)) return null;
  return [
    forecast.direction ?? 'stable',
    forecast.changePct ?? null,
    forecast.confidence ?? 'low',
    forecast.sourcePeriod ?? '',
  ];
}

/** Build the compact index entry for one full repo (named, JSON-safe shape). */
export function toIndexEntry(repo) {
  return {
    full_name: repo.full_name,
    owner: repo.owner,
    repo: repo.repo,
    description: repo.description ?? null,
    language: repo.language ?? null,
    stars: repo.stars ?? null,
    openrank: repo.openrank ?? null,
    period: repo.period ?? null,
    tags: Array.isArray(repo.tags) ? repo.tags : [],
    segments: Array.isArray(repo.segments) ? repo.segments : [],
    domain: repo.domain,
    source: repo.source,
    ...(Array.isArray(repo.aliases) && repo.aliases.length > 0 ? { aliases: repo.aliases } : {}),
    createdAt: repo.createdAt ?? null,
    pushedAt: repo.pushedAt ?? null,
    // Compact positional arrays; see INDEX_SCHEMA above. Decoded by decodeIndexEntry.
    health: compactHealth(repo.health),
    live: compactLive(repo.live),
    forecast: compactForecast(repo.forecast),
  };
}

function decodeFlag(raw, index = 0) {
  const id = typeof raw?.[0] === 'string' ? raw[0] : '';
  const severity = ['info', 'warn', 'risk'].includes(raw?.[1]) ? raw[1] : 'info';
  return {
    id: id || `flag-${index}`,
    severity,
    label_zh: id || '提示',
    label_en: id || 'Note',
    evidence: '',
  };
}

/** Decode a stored compact index entry back into named IndexEntry fields. */
export function decodeIndexEntry(raw) {
  if (!isPlainObject(raw)) return null;
  const h = Array.isArray(raw.health) ? raw.health : [];
  const dims = Array.isArray(h[7]) ? h[7] : [];
  const dimensions = {};
  INDEX_SCHEMA.dimensions.forEach((key, index) => {
    const value = dims[index];
    dimensions[key] = typeof value === 'number' && Number.isFinite(value) ? value : null;
  });
  const liveActivityRaw = Array.isArray(h[10]) ? h[10] : null;
  const guardrailRaw = Array.isArray(h[11]) ? h[11] : null;
  const health = {
    score: typeof h[0] === 'number' && Number.isFinite(h[0]) ? h[0] : null,
    rawScore: typeof h[1] === 'number' && Number.isFinite(h[1]) ? h[1] : null,
    historicalScore: typeof h[2] === 'number' && Number.isFinite(h[2]) ? h[2] : null,
    verdict: typeof h[3] === 'string' ? h[3] : 'insufficient',
    verdictLabel: typeof h[4] === 'string' ? h[4] : '',
    confidence: typeof h[5] === 'string' ? h[5] : 'insufficient',
    dataCoverage: typeof h[6] === 'number' && Number.isFinite(h[6]) ? h[6] : 0,
    dimensions,
    flags: Array.isArray(h[8]) ? h[8].map(decodeFlag) : [],
    summary: typeof h[9] === 'string' ? h[9] : '',
    liveActivity: liveActivityRaw
      ? {
          status: typeof liveActivityRaw[0] === 'string' ? liveActivityRaw[0] : 'unknown',
          daysSincePush: typeof liveActivityRaw[1] === 'number' ? liveActivityRaw[1] : null,
          daysSinceRelease: null,
          activityScore: typeof liveActivityRaw[2] === 'number' ? liveActivityRaw[2] : null,
        }
      : undefined,
    liveGuardrail: guardrailRaw
      ? (() => {
          const rule = String(guardrailRaw[0] ?? 'archived');
          const capScore = Number(guardrailRaw[1] ?? 0);
          const reasonEnRaw = typeof guardrailRaw[7] === 'string' ? guardrailRaw[7] : '';
          return {
            rule,
            capScore,
            capVerdict: guardrailRaw[2] === 'fair' ? 'fair' : 'caution',
            downgraded: Boolean(guardrailRaw[3]),
            historicalScore: Number(guardrailRaw[4] ?? 0),
            historicalVerdict: typeof guardrailRaw[5] === 'string' ? guardrailRaw[5] : 'caution',
            reason_zh: String(guardrailRaw[6] ?? ''),
            reason_en: reasonEnRaw.trim()
              ? reasonEnRaw
              : guardrailFallbackReasonEn(rule, capScore),
          };
        })()
      : null,
  };

  let live = null;
  if (Array.isArray(raw.live)) {
    const l = raw.live;
    const lr = Array.isArray(l[6]) ? l[6] : null;
    const la = Array.isArray(l[7]) ? l[7] : null;
    live = {
      pushedAt: typeof l[0] === 'string' ? l[0] : null,
      archived: Boolean(l[1]),
      disabled: Boolean(l[2]),
      license: typeof l[3] === 'string' ? l[3] : null,
      topics: Array.isArray(l[4]) ? l[4].filter((item) => typeof item === 'string') : [],
      releaseStatus: ['ok', 'none', 'not_checked'].includes(l[5]) ? l[5] : 'not_checked',
      latestRelease: lr
        ? {
            tag: String(lr[0] ?? ''),
            publishedAt: typeof lr[1] === 'string' ? lr[1] : null,
            url: null,
          }
        : null,
      liveActivity: la
        ? {
            status: typeof la[0] === 'string' ? la[0] : 'unknown',
            daysSincePush: typeof la[1] === 'number' ? la[1] : null,
            daysSinceRelease: null,
            activityScore: typeof la[2] === 'number' ? la[2] : null,
          }
        : undefined,
      flags: Array.isArray(l[8]) ? l[8].map(decodeFlag) : [],
    };
  }

  let forecast = null;
  if (Array.isArray(raw.forecast)) {
    const f = raw.forecast;
    forecast = {
      direction: typeof f[0] === 'string' ? f[0] : 'stable',
      changePct: typeof f[1] === 'number' && Number.isFinite(f[1]) ? f[1] : null,
      confidence: typeof f[2] === 'string' ? f[2] : 'low',
      sourcePeriod: typeof f[3] === 'string' ? f[3] : '',
    };
  }

  return {
    full_name: raw.full_name,
    owner: raw.owner,
    repo: raw.repo,
    description: raw.description ?? null,
    language: raw.language ?? null,
    stars: raw.stars ?? null,
    openrank: raw.openrank ?? null,
    period: raw.period ?? null,
    tags: Array.isArray(raw.tags) ? raw.tags : [],
    segments: Array.isArray(raw.segments) ? raw.segments : [],
    domain: raw.domain,
    source: raw.source,
    ...(Array.isArray(raw.aliases) ? { aliases: raw.aliases.filter((alias) => typeof alias === 'string') } : {}),
    createdAt: raw.createdAt ?? null,
    pushedAt: raw.pushedAt ?? null,
    health,
    live,
    forecast,
  };
}

/** Build the compact index document written to public/data/index.json. */
export function buildIndex(repos, { generatedAt = new Date().toISOString() } = {}) {
  const list = Array.isArray(repos) ? repos : [];
  return {
    version: INDEX_VERSION,
    generatedAt,
    count: list.length,
    format: 'compact-arrays',
    schema: INDEX_SCHEMA,
    repos: list.map(toIndexEntry),
  };
}

/** Validate generated index.json against schema and (optionally) the full dataset. */
export function validateIndex(index, dataset = null) {
  const errors = [];
  const add = (message) => errors.push(message);
  if (!isPlainObject(index)) return { ok: false, errors: ['index must be an object'] };
  if (index.version !== INDEX_VERSION) add(`index.version must be ${INDEX_VERSION}`);
  if (typeof index.generatedAt !== 'string' || !Number.isFinite(Date.parse(index.generatedAt))) {
    add('index.generatedAt must be a parseable timestamp');
  }
  if (!Array.isArray(index.repos)) {
    return { ok: false, errors: [...errors, 'index.repos must be an array'] };
  }
  if (index.count !== index.repos.length) add('index.count must equal index.repos.length');
  if (index.format !== 'compact-arrays') add('index.format must be "compact-arrays"');
  if (!isPlainObject(index.schema)) add('index.schema must be an object');

  const seen = new Set();
  const baseKeys = [
    'full_name',
    'owner',
    'repo',
    'description',
    'language',
    'stars',
    'openrank',
    'period',
    'tags',
    'segments',
    'domain',
    'source',
    'createdAt',
    'pushedAt',
  ];
  const fullByKey = new Map();
  if (Array.isArray(dataset)) {
    for (const repo of dataset) {
      if (repo && typeof repo.full_name === 'string') {
        fullByKey.set(repo.full_name.toLowerCase(), repo);
      }
    }
    if (dataset.length !== index.repos.length) {
      add(`index contains ${index.repos.length} entries but dataset has ${dataset.length}`);
    }
  }

  index.repos.forEach((raw, position) => {
    const label = `index.repos[${position}]${typeof raw?.full_name === 'string' ? ` (${raw.full_name})` : ''}`;
    const fail = (message) => add(`${label}: ${message}`);
    if (!isPlainObject(raw)) {
      fail('entry must be an object');
      return;
    }
    for (const key of baseKeys) {
      if (!(key in raw)) fail(`missing "${key}"`);
    }
    for (const forbidden of ['metrics', 'review', 'reviewSource', 'addedAt', 'forecastReason']) {
      if (forbidden in raw) fail(`must not contain "${forbidden}"`);
    }
    if (typeof raw.full_name !== 'string' || !raw.full_name.includes('/')) {
      fail('full_name must be owner/repo');
    } else {
      const key = raw.full_name.toLowerCase();
      if (seen.has(key)) fail('duplicate full_name');
      seen.add(key);
    }
    if (!Array.isArray(raw.health) || raw.health.length !== INDEX_SCHEMA.health.length) {
      fail(`health must be a ${INDEX_SCHEMA.health.length}-item array`);
    } else if (Array.isArray(raw.health[7]) && raw.health[7].length !== 5) {
      fail('health.dimensions must have 5 values');
    }
    if (raw.live !== null && (!Array.isArray(raw.live) || raw.live.length !== INDEX_SCHEMA.live.length)) {
      fail(`live must be null or a ${INDEX_SCHEMA.live.length}-item array`);
    } else if (Array.isArray(raw.live)) {
      if (Array.isArray(raw.live[6])) {
        if (raw.live[6].length !== INDEX_SCHEMA.latestRelease.length) fail('live.latestRelease must have 2 values');
      } else if (raw.live[6] !== null) fail('live.latestRelease must be an array or null');
      if (raw.live[7] !== null && (!Array.isArray(raw.live[7]) || raw.live[7].length !== 3)) {
        fail('live.liveActivity must be a 3-item array or null');
      }
    }
    if (raw.forecast !== null && (!Array.isArray(raw.forecast) || raw.forecast.length !== INDEX_SCHEMA.forecast.length)) {
      fail(`forecast must be null or a ${INDEX_SCHEMA.forecast.length}-item array`);
    }

    const decoded = decodeIndexEntry(raw);
    if (decoded && typeof decoded.full_name === 'string' && !decoded.full_name.includes('/')) {
      fail('decoded full_name invalid');
    }
    if (decoded && fullByKey.size > 0) {
      const full = fullByKey.get(String(raw.full_name).toLowerCase());
      if (!full) {
        fail('full_name not found in dataset');
      } else {
        if (decoded.health.score !== full.health?.score) fail('health.score differs from dataset');
        if (decoded.openrank !== full.openrank) fail('openrank differs from dataset');
        if ((decoded.live?.pushedAt ?? null) !== (full.live?.pushedAt ?? null)) fail('live.pushedAt differs from dataset');
        const forecastDirection = full.forecast?.direction ?? null;
        if ((decoded.forecast?.direction ?? null) !== forecastDirection) {
          fail('forecast.direction differs from dataset');
        }
      }
    }
  });

  if (Array.isArray(dataset) && seen.size !== dataset.length) {
    add('index does not cover every dataset repo');
  }
  return { ok: errors.length === 0, errors };
}

export { repoShardFilename, repoShardSlug } from './shard.mjs';
