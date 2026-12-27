import assert from 'node:assert/strict';
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import {
  HEALTH_MODEL,
  HIGH_SCORE_THRESHOLD,
  buildMetricSeries,
  buildMultiMetricSeries,
  buildRuleReview,
  computeTrend,
  extractMetricMap,
  metricMapFromSeries,
  normalizeMonthlySeries,
  normalizeResponseTimeLevels,
  validateDataset,
  validateIndex,
  validateInsights,
  buildIndex,
  decodeIndexEntry,
  repoShardFilename,
  repoShardSlug,
  SHARD_DIR,
  indexSummary,
} from '../scripts/lib/data.mjs';
import {
  FORECAST_METHOD,
  addMonths,
  extractOpenrankSeries,
  forecastOpenrank,
} from '../scripts/lib/forecast.mjs';
import {
  buildLiveFlags,
  computeLiveActivity,
  normalizeLiveMetadata,
  validateLive,
} from '../scripts/lib/live.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

function loadCommittedShardDataset() {
  const index = JSON.parse(readFileSync(path.join(ROOT, 'public/data/index.json'), 'utf8'));
  const repos = index.repos.map((entry) => {
    const decoded = decodeIndexEntry(entry);
    const shardPath = path.join(ROOT, 'public/data', SHARD_DIR, repoShardFilename(decoded.full_name));
    return JSON.parse(readFileSync(shardPath, 'utf8'));
  });
  return { index, repos };
}


function validMetric(overrides = {}) {
  return {
    period: '2024-10',
    openrank: 45.67,
    stars: 12,
    activity: 30,
    attention: 20,
    participants: 5,
    issueResponse7d: 0.8,
    issuesNew: 8,
    issuesClosed: 6,
    changeRequests: 4,
    newContributors: 2,
    ...overrides,
  };
}

function validHealth(overrides = {}) {
  return {
    score: 72.5,
    rawScore: 58.2,
    historicalScore: 72.5,
    verdict: 'good',
    verdictLabel: '良好',
    confidence: 'high',
    dataCoverage: 1,
    dimensions: {
      activity: 70,
      community: 74,
      growth: 68,
      sustainability: 65,
      influence: 80,
    },
    flags: [
      {
        id: 'sample-flag',
        severity: 'info',
        label_zh: '示例提示',
        label_en: 'Sample note',
        evidence: '示例证据 12.3%。',
      },
    ],
    summary: '综合健康分 72.5（良好，置信度高）。',
    liveActivity: {
      status: 'active',
      daysSincePush: 4,
      daysSinceRelease: 53,
      activityScore: 100,
    },
    liveGuardrail: null,
    ...overrides,
  };
}

function validForecast(overrides = {}) {
  return {
    horizonMonths: 6,
    method: FORECAST_METHOD,
    sourcePeriod: '2024-10',
    sourceValue: 45.67,
    points: [
      { month: '2024-11', openrank: 47.1 },
      { month: '2024-12', openrank: 48.4 },
      { month: '2025-01', openrank: 49.6 },
      { month: '2025-02', openrank: 50.7 },
      { month: '2025-03', openrank: 51.7 },
      { month: '2025-04', openrank: 52.6 },
    ],
    direction: 'rising',
    changePct: 15.2,
    confidence: 'medium',
    backtestMape: 12.4,
    backtestPoints: 4,
    volatilityPct: 8.2,
    bandPct: 22.5,
    ...overrides,
  };
}

function validLive(overrides = {}) {
  return {
    fetchedAt: '2026-12-24T00:00:00.000Z',
    pushedAt: '2026-12-20T00:00:00.000Z',
    updatedAt: '2026-12-20T00:00:00.000Z',
    createdAt: '2024-01-02T00:00:00.000Z',
    archived: false,
    disabled: false,
    forks: 120,
    openIssues: 12,
    defaultBranch: 'main',
    license: 'MIT',
    topics: ['ai', 'tool'],
    homepage: 'https://example.com',
    releaseStatus: 'ok',
    latestRelease: {
      tag: 'v1.2.3',
      publishedAt: '2026-11-01T00:00:00.000Z',
      url: 'https://github.com/example/new-repo/releases/tag/v1.2.3',
    },
    liveActivity: {
      status: 'active',
      daysSincePush: 4,
      daysSinceRelease: 53,
      activityScore: 100,
    },
    flags: [],
    ...overrides,
  };
}

function validRepo(overrides = {}) {
  return {
    full_name: 'example/new-repo',
    owner: 'example',
    repo: 'new-repo',
    description: 'An example project',
    language: 'TypeScript',
    stars: 1200,
    openrank: 45.67,
    period: '2024-10',
    tags: ['ai', 'tool'],
    segments: ['radar'],
    domain: 'ai',
    source: 'github',
    createdAt: '2024-01-02T00:00:00Z',
    pushedAt: '2026-11-20T00:00:00Z',
    addedAt: '2026-12-01T00:00:00Z',
    metrics: [
      validMetric({ period: '2024-09', openrank: 40.5 }),
      validMetric({ period: '2024-10', openrank: 45.67 }),
    ],
    health: validHealth(),
    live: validLive(),
    forecast: validForecast(),
    forecastReason: null,
    review: '示例点评。',
    reviewSource: 'rule',
    ...overrides,
  };
}

test('normalizeMonthlySeries filters and sorts monthly keys only', () => {
  const raw = {
    2015: 352.84,
    '2024-03': 4,
    '2024-01': 1.5,
    '2024-02': '2.5',
    '2024-04': null,
    '2023-12': 0.5,
    bad: 99,
  };
  assert.deepEqual(normalizeMonthlySeries(raw), [
    { period: '2023-12', value: 0.5 },
    { period: '2024-01', value: 1.5 },
    { period: '2024-02', value: 2.5 },
    { period: '2024-03', value: 4 },
  ]);
  assert.deepEqual(normalizeMonthlySeries(raw, { limit: 2 }), [
    { period: '2024-02', value: 2.5 },
    { period: '2024-03', value: 4 },
  ]);
  assert.deepEqual(normalizeMonthlySeries(null), []);
  assert.deepEqual(normalizeMonthlySeries([1, 2, 3]), []);
});

test('normalizeResponseTimeLevels derives 7-day response share from levels buckets', () => {
  const raw = {
    avg: { '2024-10': -5476.69 },
    levels: {
      '2024-09': [10, 5, 5, 30],
      '2024-10': [80, 10, 5, 5],
      '2024-11': [0, 0, 0, 0],
      'bad': [1, 2, 3, 4],
    },
  };
  assert.deepEqual(normalizeResponseTimeLevels(raw), {
    '2024-09': 0.3,
    '2024-10': 0.9,
  });
  assert.deepEqual(normalizeResponseTimeLevels({ avg: { '2024-10': -1 } }), {});
  assert.deepEqual(normalizeResponseTimeLevels(null), {});
  assert.deepEqual(extractMetricMap('issueResponse7d', raw), {
    '2024-09': 0.3,
    '2024-10': 0.9,
  });
  assert.deepEqual(extractMetricMap('openrank', { '2024-01': 3, avg: 99 }), { '2024-01': 3 });
});

test('buildMetricSeries combines openrank and stars by month', () => {
  const metrics = buildMetricSeries(
    { '2024-01': 10, '2024-02': 20, '2024-03': 30 },
    { '2024-02': 5, '2024-03': 7, '2024-04': 9 },
    { limit: 3 },
  );
  assert.deepEqual(metrics, [
    { period: '2024-02', openrank: 20, stars: 5 },
    { period: '2024-03', openrank: 30, stars: 7 },
    { period: '2024-04', openrank: null, stars: 9 },
  ]);
  assert.deepEqual(buildMetricSeries(null, null), []);
});

test('buildMultiMetricSeries merges all metric fields compactly', () => {
  const series = buildMultiMetricSeries(
    {
      openrank: { '2024-01': 10, '2024-02': 20 },
      stars: { '2024-02': 5 },
      activity: { '2024-01': 30 },
      attention: { '2024-02': 12 },
      participants: { '2024-01': 4, '2024-02': 5 },
      issueResponse7d: { '2024-02': 0.75 },
      issuesNew: { '2024-02': 8 },
      issuesClosed: { '2024-02': 6 },
      changeRequests: { '2024-02': 3 },
      newContributors: { '2024-01': 1, '2024-02': 2 },
    },
    { limit: 2 },
  );
  assert.equal(series.length, 2);
  assert.equal(series[0].period, '2024-01');
  assert.equal(series[0].openrank, 10);
  assert.equal(series[0].activity, 30);
  assert.equal(series[0].stars, null);
  assert.equal(series[1].period, '2024-02');
  assert.equal(series[1].issueResponse7d, 0.75);
  assert.equal(series[1].newContributors, 2);
  assert.deepEqual(buildMultiMetricSeries(null), []);
  const limited = buildMultiMetricSeries(
    { openrank: { '2024-01': 1, '2024-02': 2, '2024-03': 3 } },
    { limit: 2 },
  );
  assert.deepEqual(limited.map((row) => row.period), ['2024-02', '2024-03']);
});

test('metricMapFromSeries extracts valid values for last-good metric fallback', () => {
  const metrics = [
    { period: '2024-01', openrank: 10, stars: null },
    { period: '2024-02', openrank: null, stars: 5 },
    { period: 'bad', openrank: 3, stars: 4 },
    { period: '2024-03', openrank: Number.NaN, stars: 6 },
  ];
  assert.deepEqual(metricMapFromSeries(metrics, 'openrank'), { '2024-01': 10 });
  assert.deepEqual(metricMapFromSeries(metrics, 'stars'), { '2024-02': 5, '2024-03': 6 });
  assert.deepEqual(metricMapFromSeries(null, 'openrank'), {});

  // A transient OpenRank failure keeps the last-good series while still updating stars.
  const merged = buildMetricSeries(
    metricMapFromSeries(metrics, 'openrank'),
    { '2024-02': 7, '2024-03': 8 },
    { limit: 3 },
  );
  assert.deepEqual(merged, [
    { period: '2024-01', openrank: 10, stars: null },
    { period: '2024-02', openrank: null, stars: 7 },
    { period: '2024-03', openrank: null, stars: 8 },
  ]);
});

test('computeTrend from script helper matches frontend semantics', () => {
  const trend = computeTrend([
    { period: '2024-09', openrank: 40.5, stars: 1 },
    { period: '2024-10', openrank: 45.67, stars: 2 },
  ]);
  assert.equal(trend.direction, 'up');
  assert.equal(trend.delta, 5.17);
  assert.equal(trend.latest, 45.67);
  assert.equal(computeTrend([{ period: '2024-10', openrank: 45.67, stars: 2 }]), null);
});

test('buildRuleReview generates honest deterministic fallback text', () => {
  const legacy = {
    full_name: 'microsoft/vscode',
    language: 'TypeScript',
    stars: 180546,
    openrank: 779.68,
    period: '2024-10',
    metrics: [],
    source: 'legacy',
    segments: ['legacy'],
  };
  assert.equal(
    buildRuleReview(legacy),
    '主要语言 TypeScript，OpenRank 779.68（2024-10），180,546 Stars。历史基线快照，暂无月度序列用于趋势对比。',
  );
  assert.equal(buildRuleReview(legacy), buildRuleReview(legacy));

  const up = buildRuleReview({
    full_name: 'example/up',
    language: 'Rust',
    stars: 1234,
    openrank: 45.67,
    period: '2024-10',
    segments: ['radar'],
    pushedAt: '2026-11-20T00:00:00Z',
    metrics: [
      { period: '2024-09', openrank: 40.5, stars: 10 },
      { period: '2024-10', openrank: 45.67, stars: 12 },
    ],
  });
  assert.match(up, /主要语言 Rust/);
  assert.match(up, /OpenRank 45\.67（2024-10）/);
  assert.match(up, /1,234 Stars/);
  assert.match(up, /较上一周期上升 5\.17/);
  assert.equal((up.match(/。/g) ?? []).length, 2);

  const down = buildRuleReview({
    full_name: 'example/down',
    language: 'C',
    stars: 11951,
    openrank: 46.88,
    period: '2024-10',
    segments: ['radar'],
    metrics: [
      { period: '2024-09', openrank: 52.32, stars: 99 },
      { period: '2024-10', openrank: 46.88, stars: 100 },
    ],
  });
  assert.match(down, /较上一周期下降 5\.44/);

  const flat = buildRuleReview({
    full_name: 'example/flat',
    language: 'Go',
    stars: 10,
    openrank: 5,
    period: '2024-10',
    segments: ['radar'],
    metrics: [
      { period: '2024-09', openrank: 5, stars: null },
      { period: '2024-10', openrank: 5, stars: null },
    ],
  });
  assert.match(flat, /基本持平/);

  const noMetrics = buildRuleReview({
    full_name: 'example/radar-empty',
    language: null,
    stars: null,
    openrank: null,
    segments: ['radar'],
    pushedAt: '2026-11-05T12:00:00Z',
  });
  assert.match(noMetrics, /OpenRank 暂缺/);
  assert.match(noMetrics, /最近推送日期为 2026-11-05/);
  assert.doesNotMatch(noMetrics, /undefined|NaN|null/);
  assert.doesNotMatch(noMetrics, /OpenRank \d/);

  const noFacts = buildRuleReview({ full_name: 'example/empty', segments: ['radar'] });
  assert.equal(noFacts, 'OpenRank 暂缺。暂无可比月度序列。');
  assert.doesNotMatch(noFacts, /\d{4}-\d{2}-\d{2}/);

  const createdOnly = buildRuleReview({
    full_name: 'example/new',
    segments: ['radar'],
    createdAt: '2026-08-13T01:02:03Z',
  });
  assert.match(createdOnly, /创建日期为 2026-08-13/);
});

test('validateDataset accepts valid data and rejects duplicates / missing fields / bad shapes', () => {
  assert.deepEqual(validateDataset([validRepo()]), { ok: true, errors: [] });
  assert.equal(validateDataset('not-array').ok, false);

  const duplicate = validateDataset([
    validRepo(),
    validRepo({ full_name: 'Example/New-Repo', owner: 'Example', repo: 'New-Repo' }),
  ]);
  assert.equal(duplicate.ok, false);
  assert.ok(duplicate.errors.some((error) => error.includes('duplicate full_name')));

  for (const field of [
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
  ]) {
    const repo = validRepo();
    delete repo[field];
    const result = validateDataset([repo]);
    assert.equal(result.ok, false, `removing ${field} should fail validation`);
    assert.ok(
      result.errors.some((error) => error.includes(`missing required field "${field}"`)),
      `expected missing field error for ${field}`,
    );
  }

  const bad = validateDataset([
    validRepo({
      full_name: 'example/new-repo',
      owner: 'someone-else',
      repo: 'new-repo',
      stars: -1,
      openrank: 'high',
      domain: 'unknown-domain',
      segments: ['unknown'],
      review: '   ',
      reviewSource: 'manual',
      health: validHealth({
        score: 120,
        verdict: 'great',
        confidence: 'certain',
        dataCoverage: 2,
        dimensions: { activity: 80, community: null, growth: 101, sustainability: null, influence: null },
        flags: [{ id: '', severity: 'fatal', label_zh: '', label_en: 'x', evidence: '' }],
        summary: '',
      }),
      metrics: [
        validMetric({ period: '2024-10', openrank: 1, extra: true, stars: undefined }),
        validMetric({ period: '2024-09', openrank: 2 }),
      ],
      addedAt: 'not-a-date',
    }),
  ]);
  assert.equal(bad.ok, false);
  assert.ok(bad.errors.some((error) => error.includes('full_name must match owner/repo')));
  assert.ok(bad.errors.some((error) => error.includes('stars must be')));
  assert.ok(bad.errors.some((error) => error.includes('openrank must be')));
  assert.ok(bad.errors.some((error) => error.includes('domain must be')));
  assert.ok(bad.errors.some((error) => error.includes('segments must be')));
  assert.ok(bad.errors.some((error) => error.includes('health.score must be')));
  assert.ok(bad.errors.some((error) => error.includes('health.verdict must be')));
  assert.ok(bad.errors.some((error) => error.includes('health.flags[0].severity')));
  assert.ok(bad.errors.some((error) => error.includes('metrics[0].stars must be')));
  assert.ok(bad.errors.some((error) => error.includes('sorted ascending')));
  assert.ok(bad.errors.some((error) => error.includes('review must be')));
  assert.ok(bad.errors.some((error) => error.includes('reviewSource must be')));
  assert.ok(bad.errors.some((error) => error.includes('addedAt must be')));

  const badForecast = validRepo({
    forecast: validForecast({ points: [], confidence: 'certain', direction: 'sideways', bandPct: 0, backtestPoints: -1 }),
  });
  const badForecastResult = validateDataset([badForecast]);
  assert.equal(badForecastResult.ok, false);
  assert.ok(badForecastResult.errors.some((error) => error.includes('forecast.points length')));
  assert.ok(badForecastResult.errors.some((error) => error.includes('forecast.direction')));
  assert.ok(badForecastResult.errors.some((error) => error.includes('forecast.confidence')));
  assert.ok(badForecastResult.errors.some((error) => error.includes('forecast.bandPct')));
  assert.ok(badForecastResult.errors.some((error) => error.includes('forecast.backtestPoints')));

  const missingForecastReason = validateDataset([
    validRepo({ forecast: null, forecastReason: null }),
  ]);
  assert.equal(missingForecastReason.ok, false);
  assert.ok(missingForecastReason.errors.some((error) => error.includes('forecastReason')));

  const badLive = validateDataset([
    validRepo({
      live: validLive({
        archived: 'yes',
        topics: ['ok', 1],
        releaseStatus: 'unknown',
        flags: [{ id: '', severity: 'fatal', label_zh: '', label_en: 'x', evidence: '' }],
      }),
    }),
  ]);
  assert.equal(badLive.ok, false);
  assert.ok(badLive.errors.some((error) => error.includes('live.archived')));
  assert.ok(badLive.errors.some((error) => error.includes('live.topics')));
  assert.ok(badLive.errors.some((error) => error.includes('live.releaseStatus')));
  assert.ok(badLive.errors.some((error) => error.includes('live.flags[0].severity')));

  assert.deepEqual(validateDataset([validRepo({ live: null })]), { ok: true, errors: [] });
});

test('forecastOpenrank handles rising, falling, flat, short and empty series', () => {
  const series = (values, startYear = 2024) =>
    values.map((openrank, index) => ({
      period: addMonths(`${startYear}-01`, index),
      openrank,
    }));

  const rising = forecastOpenrank(series([10, 12, 14, 17, 20, 24, 28, 33, 39, 45, 52, 60]));
  assert.equal(rising.reason, null);
  assert.equal(rising.forecast.horizonMonths, 6);
  assert.equal(rising.forecast.direction, 'rising');
  assert.ok(rising.forecast.changePct > 0);
  assert.equal(rising.forecast.points.length, 6);
  assert.equal(rising.forecast.sourcePeriod, '2024-12');
  assert.equal(rising.forecast.points[0].month, '2025-01');
  assert.equal(rising.forecast.points[5].month, '2025-06');
  assert.equal(rising.forecast.confidence, 'high');
  assert.ok(rising.forecast.backtestMape !== null && rising.forecast.backtestMape < 25);
  assert.ok(rising.forecast.points.every((point, index, list) => index === 0 || point.openrank >= list[index - 1].openrank));
  assert.ok(rising.forecast.points.every((point) => point.openrank > 0));

  const falling = forecastOpenrank(series([120, 110, 100, 90, 80, 72, 65, 58, 52, 46, 41, 36]));
  assert.equal(falling.forecast.direction, 'falling');
  assert.ok(falling.forecast.changePct < 0);
  assert.ok(falling.forecast.points.every((point) => point.openrank >= 0));
  // Damped forecast should not fall below the linear endpoint trend.
  assert.ok(falling.forecast.points[5].openrank > 0);

  const flat = forecastOpenrank(series([50, 50, 50, 50, 50, 50, 50, 50, 50, 50, 50, 50]));
  assert.equal(flat.forecast.direction, 'stable');
  assert.equal(flat.forecast.changePct, 0);
  assert.ok(flat.forecast.points.every((point) => point.openrank === 50));
  assert.ok(flat.forecast.backtestMape === 0);

  const short = forecastOpenrank(series([10, 20]));
  assert.equal(short.forecast, null);
  assert.equal(short.reason, 'too_few_points');

  const empty = forecastOpenrank([]);
  assert.equal(empty.forecast, null);
  assert.equal(empty.reason, 'missing_series');
  assert.equal(forecastOpenrank(null).reason, 'missing_series');
  assert.equal(forecastOpenrank([{ period: '2024-01', openrank: null }]).forecast, null);

  // Three points still forecast, but with low confidence due to no backtest.
  const minimal = forecastOpenrank(series([10, 11, 12]));
  assert.equal(minimal.reason, null);
  assert.equal(minimal.forecast.backtestMape, null);
  assert.equal(minimal.forecast.confidence, 'low');
  assert.equal(extractOpenrankSeries([{ period: 'bad', openrank: 1 }, { period: '2024-01', openrank: -2 }, { period: '2024-02', openrank: 3 }]).length, 1);
  assert.equal(addMonths('2024-12', 1), '2025-01');
});

test('forecast backtest error is lower on clean trend than on noisy data', () => {
  const cleanSeries = Array.from({ length: 12 }, (_, index) => ({
    period: addMonths('2024-01', index),
    openrank: 20 * Math.pow(1.1, index),
  }));
  const noisySeries = cleanSeries.map((row, index) => ({
    ...row,
    openrank: row.openrank * (index % 2 === 0 ? 1.55 : 0.55),
  }));
  const clean = forecastOpenrank(cleanSeries);
  const noisy = forecastOpenrank(noisySeries);
  assert.ok(clean.forecast.backtestMape < noisy.forecast.backtestMape);
  assert.ok(noisy.forecast.bandPct >= clean.forecast.bandPct);
  assert.notEqual(clean.forecast.confidence, 'low');
});

test('normalizeLiveMetadata and live risk flags are data-backed', () => {
  const fetchedAt = '2026-12-24T00:00:00.000Z';
  const live = normalizeLiveMetadata(
    {
      pushed_at: '2024-01-01T00:00:00Z',
      updated_at: '2024-01-02T00:00:00Z',
      created_at: '2020-01-01T00:00:00Z',
      archived: true,
      disabled: false,
      forks_count: 321,
      open_issues_count: 42,
      default_branch: 'main',
      license: { spdx_id: 'Apache-2.0', name: 'Apache License 2.0' },
      topics: ['a', 'b', 'c', 'd', 'e', 'f', 'g', 'h', 'i', 'j'],
      homepage: 'https://example.com',
    },
    { tag_name: 'v1.0.0', published_at: '2024-02-01T00:00:00Z', html_url: 'https://github.com/x/y/releases/tag/v1.0.0' },
    { fetchedAt, releaseStatus: 'ok' },
  );
  assert.equal(live.archived, true);
  assert.equal(live.license, 'Apache-2.0');
  assert.equal(live.forks, 321);
  assert.equal(live.openIssues, 42);
  assert.equal(live.topics.length, 8);
  assert.equal(live.latestRelease.tag, 'v1.0.0');
  assert.equal(live.releaseStatus, 'ok');
  assert.equal(live.liveActivity.status, 'archived');
  assert.equal(live.liveActivity.activityScore, 0);
  const ids = live.flags.map((flag) => flag.id);
  assert.ok(ids.includes('live-archived'));
  assert.ok(ids.includes('live-inactive'));
  assert.ok(ids.includes('live-release-gap'));
  assert.equal(live.flags[0].severity, 'risk');

  const stale = normalizeLiveMetadata(
    { pushed_at: '2026-05-01T00:00:00Z', updated_at: '2026-05-01T00:00:00Z', created_at: '2024-01-01T00:00:00Z', archived: false, disabled: false, forks_count: 1, open_issues_count: 0, default_branch: 'main', license: null, topics: [], homepage: '' },
    null,
    { fetchedAt, releaseStatus: 'none' },
  );
  assert.equal(stale.pushedAt, '2026-05-01T00:00:00.000Z');
  assert.equal(stale.liveActivity.status, 'stale');
  assert.ok(stale.liveActivity.daysSincePush >= 180);
  assert.equal(stale.liveActivity.daysSinceRelease, null);
  assert.ok(stale.liveActivity.activityScore > 0 && stale.liveActivity.activityScore < 60);
  const staleIds = stale.flags.map((flag) => flag.id);
  assert.ok(staleIds.includes('live-stale-push'));
  assert.ok(staleIds.includes('live-no-release'));
  assert.equal(stale.license, null);
  assert.equal(stale.latestRelease, null);
  assert.equal(buildLiveFlags(null).length, 0);
  assert.equal(computeLiveActivity(null).status, 'unknown');

  const errors = [];
  validateLive(validLive({ archived: 'nope' }), (message) => errors.push(message));
  assert.ok(errors.some((message) => message.includes('live.archived')));
});

test('validateInsights checks schema, duplicates and dataset references', () => {
  const repos = [validRepo()];
  const pick = {
    full_name: 'example/new-repo',
    reason: '近 3 个月 OpenRank 上升 12.3%。',
    score: 72.5,
    verdict: 'good',
    verdictLabel: '良好',
    openrankChangePct: 12.3,
    starsChangePct: 5,
    activityChangePct: 8,
    riskCount: 0,
  };
  const valid = {
    generatedAt: '2026-12-24T00:00:00Z',
    windowMonths: 3,
    rising: [pick],
    newEntrants: [],
    warnings: [],
    forecasts: [pick],
  };
  assert.deepEqual(validateInsights(valid, repos), { ok: true, errors: [] });
  assert.equal(validateInsights({ ...valid, forecasts: 'nope' }, repos).ok, false);
  assert.equal(validateInsights({ ...valid, generatedAt: 'nope' }, repos).ok, false);
  assert.equal(validateInsights({ ...valid, rising: [pick, pick] }, repos).ok, false);
  assert.equal(
    validateInsights({ ...valid, warnings: [{ ...pick, full_name: 'missing/repo' }] }, repos).ok,
    false,
  );
  assert.equal(validateInsights({ ...valid, rising: [{ ...pick, reason: ' ' }] }, repos).ok, false);
  assert.equal(validateInsights(null, repos).ok, false);
});

test('committed static dataset is valid, deduped, well-covered and keeps all 105 legacy repos', () => {
  const { repos } = loadCommittedShardDataset();
  const validation = validateDataset(repos);
  assert.deepEqual(validation.errors, []);
  assert.equal(validation.ok, true);
  assert.ok(repos.length >= 180, `expected 180-300 repos, got ${repos.length}`);
  assert.ok(repos.length <= 300, `expected 180-300 repos, got ${repos.length}`);

  const legacyRepos = repos.filter((repo) => repo.segments.includes('legacy'));
  assert.equal(legacyRepos.length, 105);
  const radarRepos = repos.filter((repo) => repo.segments.includes('radar'));
  assert.ok(radarRepos.length > 0, 'radar repos should be kept');
  for (const repo of radarRepos) {
    assert.ok(['github', 'manual'].includes(repo.source));
    assert.equal(typeof repo.review, 'string');
    assert.ok(repo.review.trim().length > 0);
  }
  const names = new Set(repos.map((repo) => repo.full_name.toLowerCase()));
  assert.equal(names.size, repos.length);

  const withHealth = repos.filter((repo) => repo.health.score !== null);
  assert.ok(withHealth.length >= 180, `expected broad health coverage, got ${withHealth.length}`);
  const withComplete = repos.filter(
    (repo) => repo.metrics.length >= 6 && new Set(repo.metrics.flatMap((row) => Object.keys(row))).size >= 11,
  );
  assert.ok(withComplete.length >= 180, `expected broad metric coverage, got ${withComplete.length}`);
  for (const domain of ['ai', 'frontend', 'backend', 'database', 'devops', 'mobile', 'learning', 'tools']) {
    assert.ok(repos.some((repo) => repo.domain === domain), `domain ${domain} should be populated`);
  }
  for (const repo of repos) {
    assert.ok(repo.metrics.length <= 18, `${repo.full_name} series should be compact`);
    assert.equal(typeof repo.health.summary, 'string');
    assert.ok(repo.health.summary.trim().length > 0);
    for (const flag of repo.health.flags) {
      assert.ok(flag.evidence.trim().length > 0);
    }
    if (repo.live) {
      assert.ok(Number.isFinite(Date.parse(repo.live.fetchedAt)));
      assert.ok(Array.isArray(repo.live.flags));
    }
    if (repo.forecast) {
      assert.equal(repo.forecast.points.length, repo.forecast.horizonMonths);
      assert.equal(repo.forecastReason, null);
    } else {
      assert.ok(['missing_series', 'too_few_points', 'model_error'].includes(repo.forecastReason));
    }
  }
  const withLive = repos.filter((repo) => repo.live !== null);
  assert.ok(withLive.length >= 200, `expected live metadata for most repos, got ${withLive.length}`);
  const withForecast = repos.filter((repo) => repo.forecast !== null);
  assert.ok(withForecast.length >= 200, `expected forecast coverage, got ${withForecast.length}`);

  const vscode = repos.find((repo) => repo.full_name === 'microsoft/vscode');
  assert.ok(vscode);
  assert.equal(vscode.openrank, 779.68);
  assert.equal(vscode.stars, 180546);
  assert.equal(vscode.language, 'TypeScript');
  assert.equal(vscode.period, '2024-10');
  assert.equal(vscode.source, 'legacy');
  assert.ok(vscode.segments.includes('legacy'));

  // High-score segment is consistent with threshold.
  for (const repo of repos) {
    if (typeof repo.openrank === 'number' && repo.openrank >= HIGH_SCORE_THRESHOLD) {
      assert.ok(repo.segments.includes('high-score'), `${repo.full_name} should be high-score`);
    }
  }

  const legacyBaseline = JSON.parse(
    readFileSync(path.join(ROOT, 'scripts/legacy-repos.json'), 'utf8'),
  );
  assert.equal(legacyBaseline.length, 105);
  assert.equal(
    new Set(legacyBaseline.map((repo) => repo.full_name.toLowerCase())).size,
    105,
  );
});

test('insights.json is valid and references existing repos', () => {
  const { repos } = loadCommittedShardDataset();
  const insights = JSON.parse(readFileSync(path.join(ROOT, 'public/data/insights.json'), 'utf8'));
  const validation = validateInsights(insights, repos);
  assert.deepEqual(validation.errors, []);
  assert.equal(validation.ok, true);
  assert.ok(insights.rising.length > 0);
  assert.ok(insights.newEntrants.length > 0);
  assert.ok(insights.warnings.length > 0);
  assert.ok(Array.isArray(insights.forecasts));
  for (const group of ['rising', 'newEntrants', 'warnings', 'forecasts']) {
    for (const pick of insights[group]) {
      assert.ok(pick.reason.trim().length > 0);
      assert.match(pick.reason, /\d/);
    }
  }
});

test('meta.json describes generated dataset counts consistently', () => {
  const { repos } = loadCommittedShardDataset();
  const meta = JSON.parse(readFileSync(path.join(ROOT, 'public/data/meta.json'), 'utf8'));
  assert.ok(Number.isFinite(Date.parse(meta.generatedAt)));
  assert.equal(meta.counts.total, repos.length);
  assert.equal(meta.counts.legacy, repos.filter((r) => r.segments.includes('legacy')).length);
  assert.equal(meta.counts.radar, repos.filter((r) => r.segments.includes('radar')).length);
  assert.equal(
    meta.counts.established,
    repos.filter((r) => r.segments.includes('established')).length,
  );
  assert.equal(meta.counts.withHealth, repos.filter((r) => r.health.score !== null).length);
  assert.equal(
    meta.counts.highConfidence,
    repos.filter((r) => r.health.confidence === 'high').length,
  );
  assert.equal(meta.counts.reviews.total, repos.filter((r) => r.review.trim()).length);
  assert.equal(meta.counts.reviews.total, meta.counts.reviews.llm + meta.counts.reviews.rule);
  assert.equal(
    Object.values(meta.counts.verdicts).reduce((sum, value) => sum + value, 0),
    repos.length,
  );
  assert.equal(
    Object.values(meta.counts.domains).reduce((sum, value) => sum + value, 0),
    repos.length,
  );
  assert.equal(meta.healthModel.version, HEALTH_MODEL.version);
  assert.equal(meta.healthModel.version, '1.1');
  assert.deepEqual(meta.healthModel.overallWeights, HEALTH_MODEL.overallWeights);
  assert.deepEqual(meta.healthModel.verdictThresholds, HEALTH_MODEL.verdictThresholds);
  assert.equal(meta.healthModel.calibration.method, 'piecewise-quantile-anchors');
  assert.equal(meta.healthModel.calibration.anchors.length, 5);
  assert.equal(meta.healthModel.referenceQuantiles.steps, 21);
  assert.equal(meta.healthModel.referenceQuantiles.quantiles.length, 21);
  assert.equal(Object.keys(meta.healthModel.referenceQuantiles.components).length, 16);
  for (const [key, quantiles] of Object.entries(meta.healthModel.referenceQuantiles.components)) {
    assert.equal(quantiles.length, 21, `component ${key} should export 21 quantiles`);
  }

  // Guardrail compliance across every scored repo in the committed dataset.
  for (const repo of repos) {
    if (repo.health.score === null) continue;
    const days = repo.health.liveActivity?.daysSincePush ?? null;
    if (repo.live?.archived || repo.live?.disabled) {
      assert.equal(repo.health.verdict, 'caution', `${repo.full_name} archived/disabled must be caution`);
      assert.ok(repo.health.score <= 39, `${repo.full_name} archived/disabled score must be <= 39`);
      assert.ok(repo.health.liveGuardrail !== null);
    } else if (days !== null && days >= 365) {
      assert.equal(repo.health.verdict, 'caution', `${repo.full_name} >=365d stale must be caution`);
      assert.ok(repo.health.score <= 45, `${repo.full_name} >=365d stale score must be <= 45`);
      assert.ok(repo.health.liveGuardrail !== null);
    } else if (days !== null && days >= 180) {
      assert.ok(
        repo.health.verdict === 'fair' || repo.health.verdict === 'caution',
        `${repo.full_name} >=180d stale must be at most fair`,
      );
      assert.ok(repo.health.score <= 62, `${repo.full_name} >=180d stale score must be <= 62`);
      assert.ok(repo.health.liveGuardrail !== null);
    }
  }
  assert.equal(meta.sources.opendigger.requests > 0, true);
  assert.ok(meta.liveFetchedAt === null || Number.isFinite(Date.parse(meta.liveFetchedAt)));
  assert.equal(meta.counts.withLive, repos.filter((r) => r.live !== null).length);
  assert.equal(meta.counts.withForecast, repos.filter((r) => r.forecast !== null).length);
  assert.equal(
    meta.counts.forecastDirections.rising +
      meta.counts.forecastDirections.stable +
      meta.counts.forecastDirections.falling,
    meta.counts.withForecast,
  );
});

test('award annotation uses verified OpenSODA 2025 wording and official link', () => {
  const readme = readFileSync(path.join(ROOT, 'README.md'), 'utf8');
  const links = readFileSync(path.join(ROOT, 'src/lib/links.ts'), 'utf8');
  const home = readFileSync(path.join(ROOT, 'src/views/HomeView.tsx'), 'utf8');
  const app = readFileSync(path.join(ROOT, 'src/App.tsx'), 'utf8');
  const official = 'https://competition.openatom.tech/competitionInfo?id=0a5e298718189f3e889e18507064323d';
  const team = 'https://atomgit.com/opensoda2025/00423bd8ce6a89996955a6fbd5d0d5f9';
  for (const text of [readme, home, app]) {
    assert.match(text, /OpenSODA 2025/);
  }
  assert.match(links, /OpenSODA|competition\.openatom\.tech/);
  assert.match(readme, /2025 “OpenRank杯”开源数字生态分析与应用创新赛（OpenSODA 2025）三等奖/);
  assert.match(readme, /神秘的变色土豆/);
  assert.match(readme, /2026-01-23/);
  assert.ok(readme.includes(official));
  assert.ok(readme.includes(team));
  assert.ok(links.includes(official));
  assert.doesNotMatch(readme, /第二届开放原子大赛/);
  assert.doesNotMatch(home, /第二届开放原子大赛/);
  assert.doesNotMatch(app, /第二届开放原子大赛/);
});


test('index.json is lightweight, schema-valid and removes the legacy repos.json', () => {
  const indexPath = path.join(ROOT, 'public/data/index.json');
  const indexBytes = readFileSync(indexPath);
  assert.ok(existsSync(indexPath));
  assert.equal(existsSync(path.join(ROOT, 'public/data/repos.json')), false, 'legacy repos.json must be removed');
  assert.ok(indexBytes.byteLength < 250 * 1024, `index.json should be < 250 KiB, got ${indexBytes.byteLength}`);
  assert.ok(indexBytes.byteLength < 250_000, `index.json should be < 250 KB, got ${indexBytes.byteLength}`);

  const { index, repos } = loadCommittedShardDataset();
  const validation = validateIndex(index, repos);
  assert.deepEqual(validation.errors, []);
  assert.equal(validation.ok, true);
  assert.equal(index.count, repos.length);
  assert.equal(index.repos.length, repos.length);

  const allowedTopKeys = new Set([
    'full_name', 'owner', 'repo', 'description', 'language', 'stars', 'openrank', 'period',
    'tags', 'segments', 'domain', 'source', 'createdAt', 'pushedAt', 'health', 'live', 'forecast',
  ]);
  for (const raw of index.repos) {
    for (const key of Object.keys(raw)) {
      assert.ok(allowedTopKeys.has(key), `unexpected index key ${key}`);
    }
    for (const forbidden of ['metrics', 'review', 'reviewSource', 'addedAt', 'forecastReason']) {
      assert.equal(forbidden in raw, false, `${raw.full_name} must not inline ${forbidden}`);
    }
    assert.equal(Array.isArray(raw.health), true);
    assert.equal(raw.health.length, 12);
    assert.equal(typeof raw.health[9], 'string');
    assert.ok(raw.health[9].length <= 61, 'inline summary stays compact');
    if (raw.live !== null) {
      assert.equal(Array.isArray(raw.live), true);
      assert.equal(raw.live.length, 9);
    }
    if (raw.forecast !== null) {
      assert.equal(Array.isArray(raw.forecast), true);
      assert.equal(raw.forecast.length, 4);
    }
    const decoded = decodeIndexEntry(raw);
    assert.equal(decoded.full_name, raw.full_name);
    assert.equal(decoded.health.summary, indexSummary(repos.find((r) => r.full_name === raw.full_name).health.summary));
  }
});

test('per-repo shard filenames are safe, lowercase and round-trip index entries', () => {
  assert.equal(repoShardFilename('Astral-Sh/UV'), 'astral-sh__uv.json');
  assert.equal(repoShardSlug('Owner/My.Repo_v2'), 'owner__my.repo_v2');
  assert.equal(repoShardFilename('a/..'), 'a__dot2.json');
  assert.equal(repoShardFilename('../evil'), 'dot2__evil.json');
  assert.throws(() => repoShardFilename('a/b/c'));
  assert.throws(() => repoShardFilename('a\\b/c'));
  assert.equal(repoShardSlug('owner', 'repo'), 'owner__repo');
  assert.match(repoShardFilename('owner/repo'), /^[a-z0-9._-]+\.json$/);

  const { index, repos } = loadCommittedShardDataset();
  const shardDir = path.join(ROOT, 'public/data', SHARD_DIR);
  const files = readdirSync(shardDir).filter((name) => name.endsWith('.json')).sort();
  assert.equal(files.length, repos.length);
  const expected = repos.map((repo) => repoShardFilename(repo.full_name)).sort();
  assert.deepEqual(files, expected);
  assert.equal(new Set(files).size, files.length, 'shard filenames must be unique even after lowercasing');
  for (const file of files) {
    assert.match(file, /^[a-z0-9._-]+\.json$/);
    assert.equal(file.includes('..'), false);
  }

  for (const raw of index.repos) {
    const decoded = decodeIndexEntry(raw);
    const shard = JSON.parse(readFileSync(path.join(shardDir, repoShardFilename(decoded.full_name)), 'utf8'));
    assert.equal(shard.full_name, decoded.full_name);
    assert.equal(shard.owner, decoded.owner);
    assert.equal(shard.repo, decoded.repo);
    assert.equal(shard.openrank, decoded.openrank);
    assert.equal(shard.health.score, decoded.health.score);
    assert.equal(shard.health.verdict, decoded.health.verdict);
    assert.equal(shard.health.rawScore, decoded.health.rawScore);
    assert.equal(shard.health.historicalScore, decoded.health.historicalScore);
    assert.equal(shard.live?.pushedAt ?? null, decoded.live?.pushedAt ?? null);
    assert.equal(shard.forecast?.direction ?? null, decoded.forecast?.direction ?? null);
    assert.equal(decodeIndexEntry(raw).health.summary, indexSummary(shard.health.summary));
  }

  const rebuilt = buildIndex(repos, { generatedAt: index.generatedAt });
  assert.equal(rebuilt.schema.liveGuardrail.length, 8);
  assert.equal(rebuilt.schema.liveGuardrail[7], 'reason_en');
  const legacyRebuilt = JSON.parse(JSON.stringify(rebuilt));
  legacyRebuilt.schema.liveGuardrail = legacyRebuilt.schema.liveGuardrail.slice(0, 7);
  for (const entry of legacyRebuilt.repos) {
    if (Array.isArray(entry.health[11])) entry.health[11] = entry.health[11].slice(0, 7);
  }
  assert.equal(Buffer.byteLength(JSON.stringify(legacyRebuilt)), Buffer.byteLength(JSON.stringify(index)));
});

test('decoded liveGuardrail entries synthesize English reasons for 7-element entries and preserve 8th field', () => {
  const HAN_RE = /[\u3400-\u9fff]/;
  const index = JSON.parse(readFileSync(path.join(ROOT, 'public/data/index.json'), 'utf8'));
  const rawWithGuardrail = index.repos.find((entry) => Array.isArray(entry.health?.[11]));
  assert.ok(rawWithGuardrail, 'committed index.json should contain at least one live guardrail entry');
  const decoded = decodeIndexEntry(rawWithGuardrail);
  assert.ok(decoded?.health.liveGuardrail);
  const legacyReasonEn = decoded.health.liveGuardrail.reason_en;
  assert.ok(legacyReasonEn.trim().length > 0, 'decoded reason_en must not be empty');
  assert.equal(HAN_RE.test(legacyReasonEn), false, `reason_en contains Han characters: ${legacyReasonEn}`);
  assert.match(legacyReasonEn, /(archived|disabled|365\+ days|180\+ days)/);

  const raw8 = structuredClone(rawWithGuardrail);
  raw8.health[11] = [
    'stale-180d',
    62,
    'fair',
    true,
    68.8,
    'good',
    'GitHub 最近推送距实时抓取已 312 天（≥180 天），结论封顶为「一般」（≤62 分）',
    'Verified verbatim English guardrail reason.',
  ];
  const decoded8 = decodeIndexEntry(raw8);
  assert.equal(decoded8?.health.liveGuardrail?.reason_en, 'Verified verbatim English guardrail reason.');
});
