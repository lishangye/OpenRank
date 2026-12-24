/**
 * Pure data helpers shared by the static data pipeline and tests.
 * No Node/network dependencies — safe to import anywhere.
 */

export const HIGH_SCORE_THRESHOLD = 1000;
export const ALLOWED_SEGMENTS = ['radar', 'legacy', 'high-score'];
export const ALLOWED_SOURCES = ['legacy', 'github', 'manual'];
export const ALLOWED_REVIEW_SOURCES = ['llm', 'rule'];
export const DEFAULT_SERIES_MONTHS = 24;
export const MAX_REVIEW_LENGTH = 320;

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
    if (!/^\d{4}-\d{2}$/.test(key)) continue;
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

/** Extract a non-null metric field from an existing series as an OpenDigger-style period map. */
export function metricMapFromSeries(metrics, field) {
  const result = {};
  if (!Array.isArray(metrics)) return result;
  for (const metric of metrics) {
    if (
      metric &&
      typeof metric.period === 'string' &&
      /^\d{4}-\d{2}$/.test(metric.period) &&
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
        /^\d{4}-\d{2}$/.test(metric.period) &&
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
 * Never mentions facts or dates that are not present in those fields.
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
      let previousPeriod = '';
      repo.metrics.forEach((metric, metricIndex) => {
        if (!isPlainObject(metric)) {
          add(`metrics[${metricIndex}] must be an object`);
          return;
        }
        if (typeof metric.period !== 'string' || !/^\d{4}-\d{2}$/.test(metric.period)) {
          add(`metrics[${metricIndex}].period must be YYYY-MM`);
        } else if (metric.period <= previousPeriod) {
          add(`metrics must be sorted ascending by period (at index ${metricIndex})`);
        } else {
          previousPeriod = metric.period;
        }
        if (metric.openrank !== null && (typeof metric.openrank !== 'number' || !Number.isFinite(metric.openrank))) {
          add(`metrics[${metricIndex}].openrank must be a finite number or null`);
        }
        if (metric.stars !== null && (typeof metric.stars !== 'number' || !Number.isFinite(metric.stars))) {
          add(`metrics[${metricIndex}].stars must be a finite number or null`);
        }
      });
    }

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
