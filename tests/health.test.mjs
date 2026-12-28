import assert from 'node:assert/strict';
import test from 'node:test';
import {
  CALIBRATION_TARGETS,
  COMPONENT_DEFINITIONS,
  DIMENSION_KEYS,
  DIMENSION_META,
  HEALTH_MODEL,
  HEALTH_MODEL_VERSION,
  OVERALL_WEIGHTS,
  REFERENCE_QUANTILE_STEPS,
  applyLiveGuardrail,
  buildCalibration,
  buildHealthModelMeta,
  buildQuantileArray,
  buildReferenceQuantiles,
  calibrateRawScore,
  computeCatalogHealth,
  computeFeatures,
  confidenceFor,
  percentileScore,
  scoreToVerdict,
  verdictLabel,
  windowStats,
} from '../scripts/lib/health.mjs';
import { computeLiveActivity } from '../scripts/lib/live.mjs';
import { classifyDomain } from '../scripts/lib/domain.mjs';
import { buildInsights } from '../scripts/lib/insights.mjs';
import { validateInsights } from '../scripts/lib/data.mjs';

function periods(count = 12, year = 2024) {
  return Array.from({ length: count }, (_, i) => `${year}-${String(i + 1).padStart(2, '0')}`);
}

function makeMetrics({
  months = 12,
  openrankBase = 10,
  activityBase = 30,
  participantsBase = 8,
  attentionBase = 15,
  starsBase = 5,
  newContribBase = 1.2,
  slope = 0,
  issuesNew = 10,
  issuesClosed = 8,
  response = 0.85,
  participantsSlope = slope,
  newContribSlope = slope,
} = {}) {
  return periods(months).map((period, i) => {
    const factor = Math.max(0.001, Math.pow(1 + slope, i));
    const participantsFactor = Math.max(0.001, Math.pow(1 + participantsSlope, i));
    const newContribFactor = Math.max(0.001, Math.pow(1 + newContribSlope, i));
    return {
      period,
      openrank: Math.max(0.01, openrankBase * factor),
      stars: Math.max(0, starsBase * factor),
      activity: Math.max(0.01, activityBase * factor),
      attention: Math.max(0.01, attentionBase * factor),
      participants: Math.max(1, participantsBase * participantsFactor),
      issueResponse7d: response,
      issuesNew,
      issuesClosed,
      changeRequests: 5,
      newContributors: Math.max(0, newContribBase * newContribFactor),
    };
  });
}

function makeRepo(full_name, overrides = {}) {
  const [owner, repo] = full_name.split('/');
  return {
    full_name,
    owner,
    repo,
    description: 'synthetic test repo',
    language: 'TypeScript',
    stars: 1000,
    openrank: 10,
    period: '2024-12',
    tags: [],
    segments: ['curated'],
    domain: 'ai',
    source: 'curated',
    createdAt: '2023-01-01T00:00:00Z',
    pushedAt: null,
    addedAt: null,
    metrics: makeMetrics(),
    review: 'ok',
    reviewSource: 'rule',
    ...overrides,
  };
}

test('percentileScore handles ordering, ties, single values, null and inversion', () => {
  const sample = [1, 2, 3];
  assert.equal(percentileScore(1, sample), 0);
  assert.equal(percentileScore(1.5, sample), 25);
  assert.equal(percentileScore(2, sample), 50);
  assert.equal(percentileScore(3, sample), 100);
  assert.equal(percentileScore(4, sample), 100);
  assert.equal(percentileScore(0, sample), 0);
  assert.equal(percentileScore(2, [5, 5]), 0);
  assert.equal(percentileScore(5, [5, 5]), 50);
  assert.equal(percentileScore(5, [5]), 50);
  assert.equal(percentileScore(5, []), null);
  assert.equal(percentileScore(null, sample), null);
  assert.equal(percentileScore(1, sample, { lowerIsBetter: true }), 100);
  assert.equal(percentileScore(3, sample, { lowerIsBetter: true }), 0);
  assert.equal(percentileScore(2, sample, { lowerIsBetter: true }), 50);
  assert.equal(percentileScore(4, sample, { lowerIsBetter: true }), 0);
  assert.equal(percentileScore(0, sample, { lowerIsBetter: true }), 100);
});

test('windowStats compares the recent 3 months with the previous 3 months', () => {
  const series = [
    { period: '2024-01', openrank: 1 },
    { period: '2024-02', openrank: 2 },
    { period: '2024-03', openrank: 3 },
    { period: '2024-04', openrank: 4 },
    { period: '2024-05', openrank: 5 },
    { period: '2024-06', openrank: 6 },
    { period: '2024-07', openrank: 7 },
    { period: '2024-08', openrank: 8 },
    { period: '2024-09', openrank: 9 },
    { period: '2024-10', openrank: 10 },
  ];
  const stats = windowStats(series, 'openrank');
  assert.equal(stats.recentAvg, 9);
  assert.equal(stats.priorAvg, 6);
  assert.equal(stats.changePct, 50);
  assert.equal(stats.latest, 10);
  assert.equal(stats.recentRange, '2024-08~2024-10');
  assert.equal(stats.priorRange, '2024-05~2024-07');

  const short = windowStats(series.slice(0, 4), 'openrank');
  assert.equal(short.changePct, null);
  assert.equal(short.recentAvg, 3);

  const flat = windowStats(series.map((row) => ({ ...row, openrank: 5 })), 'openrank');
  assert.equal(flat.changePct, 0);

  const zeroPrior = windowStats(
    [
      { period: '2024-01', openrank: 0 },
      { period: '2024-02', openrank: 0 },
      { period: '2024-03', openrank: 0 },
      { period: '2024-04', openrank: 1 },
      { period: '2024-05', openrank: 1 },
      { period: '2024-06', openrank: 1 },
    ],
    'openrank',
  );
  assert.equal(zeroPrior.changePct, null);
  assert.equal(windowStats([], 'openrank'), null);
});

test('computeFeatures derives close ratio, new contributor ratio and backlog improvement', () => {
  const metrics = makeMetrics({ issuesNew: 10, issuesClosed: 8 });
  const features = computeFeatures({ full_name: 'a/b', stars: 100, metrics });
  assert.equal(features.closeRatio, 0.8);
  assert.equal(features.latestPeriod, '2024-12');
  assert.equal(features.seriesMonths, 12);
  assert.equal(features.latestMetricCount, 10);
  assert.ok(features.newContributorRatio > 0);
  assert.equal(features.backlogImprovement, 0);

  const growingBacklog = makeMetrics({ issuesNew: 20, issuesClosed: 5, slope: 0 });
  const growingFeatures = computeFeatures({ full_name: 'a/b', metrics: growingBacklog });
  assert.equal(growingFeatures.closeRatio, 0.25);

  const noMetrics = computeFeatures({ full_name: 'a/b', stars: 5, metrics: [] });
  assert.equal(noMetrics.seriesMonths, 0);
  assert.equal(noMetrics.latestMetricCount, 0);
  assert.equal(noMetrics.closeRatio, null);
  assert.equal(noMetrics.latestPeriod, null);
});

test('model metadata weights are transparent and normalized', () => {
  const overallSum = Object.values(OVERALL_WEIGHTS).reduce((sum, value) => sum + value, 0);
  assert.ok(Math.abs(overallSum - 1) < 1e-9);
  for (const key of DIMENSION_KEYS) {
    assert.equal(DIMENSION_META[key].weight, OVERALL_WEIGHTS[key]);
    const componentSum = COMPONENT_DEFINITIONS[key].reduce((sum, item) => sum + item.weight, 0);
    assert.ok(Math.abs(componentSum - 1) < 1e-9, `${key} component weights should sum to 1`);
  }
  assert.equal(HEALTH_MODEL.normalization.includes('percentile'), true);
  assert.ok(HEALTH_MODEL.metricNotes.issueResponse7d.includes('levels'));
  assert.ok(HEALTH_MODEL.metricNotes.busFactor.includes('未纳入'));
});

test('scoreToVerdict and confidenceFor apply documented thresholds', () => {
  assert.equal(scoreToVerdict(80), 'excellent');
  assert.equal(scoreToVerdict(79.9), 'good');
  assert.equal(scoreToVerdict(65), 'good');
  assert.equal(scoreToVerdict(50), 'fair');
  assert.equal(scoreToVerdict(49.9), 'caution');
  assert.equal(scoreToVerdict(0), 'caution');
  assert.equal(scoreToVerdict(null), 'insufficient');
  assert.equal(verdictLabel('excellent'), '优秀');
  assert.equal(verdictLabel('insufficient'), '数据不足');

  assert.equal(confidenceFor(1, 12), 'high');
  assert.equal(confidenceFor(0.75, 12), 'medium');
  assert.equal(confidenceFor(0.75, 3), 'low');
  assert.equal(confidenceFor(1, 3), 'low');
  assert.equal(confidenceFor(0.6, 12), 'insufficient');
  assert.equal(confidenceFor(0.5, 12), 'insufficient');
});

test('computeCatalogHealth ranks healthy, steady and declining repos and emits data-backed flags', () => {
  const repos = [
    makeRepo('leader/growth', {
      stars: 50000,
      domain: 'ai',
      metrics: makeMetrics({
        openrankBase: 40,
        activityBase: 120,
        participantsBase: 40,
        attentionBase: 60,
        starsBase: 20,
        newContribBase: 6,
        slope: 0.08,
        issuesNew: 10,
        issuesClosed: 12,
        response: 0.95,
      }),
    }),
    makeRepo('steady/stable', {
      stars: 20000,
      domain: 'backend',
      metrics: makeMetrics({
        openrankBase: 20,
        activityBase: 60,
        participantsBase: 20,
        attentionBase: 30,
        starsBase: 10,
        newContribBase: 3,
        slope: 0,
        issuesNew: 10,
        issuesClosed: 8,
        response: 0.85,
      }),
    }),
    makeRepo('declining/risk', {
      stars: 5000,
      domain: 'tools',
      metrics: makeMetrics({
        openrankBase: 15,
        activityBase: 40,
        participantsBase: 15,
        attentionBase: 20,
        starsBase: 8,
        newContribBase: 12,
        slope: -0.18,
        issuesNew: 20,
        issuesClosed: 4,
        response: 0.25,
      }),
    }),
  ];
  const { healthByKey, catalog } = computeCatalogHealth(repos);
  const leader = healthByKey.get('leader/growth');
  const steady = healthByKey.get('steady/stable');
  const declining = healthByKey.get('declining/risk');

  assert.ok(leader.score > steady.score);
  assert.ok(steady.score > declining.score);
  assert.equal(leader.confidence, 'high');
  assert.equal(catalog.latestPeriod, '2024-12');
  assert.equal(catalog.withScore, 3);
  assert.equal(catalog.total, 3);
  assert.equal(catalog.verdictCounts.excellent + catalog.verdictCounts.good + catalog.verdictCounts.fair + catalog.verdictCounts.caution, 3);

  for (const dimension of DIMENSION_KEYS) {
    assert.ok(typeof leader.dimensions[dimension] === 'number');
    assert.ok(leader.dimensions[dimension] >= 0 && leader.dimensions[dimension] <= 100);
  }

  const flagIds = declining.flags.map((flag) => flag.id);
  assert.ok(flagIds.includes('openrank-drop'));
  assert.ok(flagIds.includes('activity-drop'));
  assert.ok(flagIds.includes('participants-drop'));
  assert.ok(flagIds.includes('issue-backlog'));
  assert.ok(flagIds.includes('issue-response-slow'));
  assert.ok(flagIds.includes('new-contributors-drop'));
  const openrankFlag = declining.flags.find((flag) => flag.id === 'openrank-drop');
  assert.equal(openrankFlag.severity, 'risk');
  assert.match(openrankFlag.evidence, /近 3 个月/);
  assert.match(openrankFlag.evidence, /\d/);
  assert.match(openrankFlag.evidence, /%/);
  assert.ok(openrankFlag.label_zh.length > 0 && openrankFlag.label_en.length > 0);

  // Flags are sorted by severity.
  const severityRank = { risk: 0, warn: 1, info: 2 };
  const ranks = declining.flags.map((flag) => severityRank[flag.severity]);
  assert.deepEqual(ranks, [...ranks].sort((a, b) => a - b));

  assert.match(leader.summary, /综合健康分/);
  assert.match(leader.summary, /优秀|良好|一般|需谨慎/);
  assert.equal(leader.summary, computeCatalogHealth(repos).healthByKey.get('leader/growth').summary);
});

test('computeCatalogHealth refuses confident scores when metrics are missing or partial', () => {
  const full = makeRepo('full/one', { metrics: makeMetrics({ slope: 0.1 }) });
  const empty = makeRepo('empty/zero', { metrics: [], openrank: null, period: null, stars: 100 });
  const partial = makeRepo('partial/one', {
    metrics: makeMetrics({ slope: 0.1 }).map((row) => ({
      ...row,
      participants: null,
      issueResponse7d: null,
      issuesNew: null,
      issuesClosed: null,
      newContributors: null,
      changeRequests: null,
      attention: null,
    })),
  });
  const noIssues = makeRepo('no-issues/one', {
    metrics: makeMetrics({ slope: 0.1 }).map((row) => ({
      ...row,
      issuesNew: null,
      issuesClosed: null,
      issueResponse7d: null,
    })),
  });

  const { healthByKey } = computeCatalogHealth([full, empty, partial, noIssues]);
  const emptyHealth = healthByKey.get('empty/zero');
  assert.equal(emptyHealth.score, null);
  assert.equal(emptyHealth.verdict, 'insufficient');
  assert.equal(emptyHealth.confidence, 'insufficient');
  assert.equal(emptyHealth.dataCoverage, 0);
  assert.ok(emptyHealth.flags.some((flag) => flag.id === 'missing-metrics'));
  assert.ok(emptyHealth.summary.includes('无法计算健康分'));
  assert.equal(emptyHealth.dimensions.activity, null);
  assert.equal(emptyHealth.dimensions.influence, null);

  const partialHealth = healthByKey.get('partial/one');
  assert.ok(partialHealth.dataCoverage < 0.65);
  assert.equal(partialHealth.score, null);
  assert.equal(partialHealth.verdict, 'insufficient');
  assert.equal(partialHealth.dimensions.community, null);
  assert.equal(partialHealth.dimensions.sustainability, null);

  // Repos without issues still get a score if the remaining dimensions cover >=65% weight.
  const noIssuesHealth = healthByKey.get('no-issues/one');
  assert.ok(noIssuesHealth.score !== null);
  assert.ok(noIssuesHealth.dataCoverage >= 0.65);
  assert.equal(noIssuesHealth.dimensions.community, null);
  assert.ok(noIssuesHealth.flags.some((flag) => flag.id === 'missing-metrics' && flag.severity === 'info'));
});

test('issue response slowing and backlog growth are flagged with numeric evidence', () => {
  const responseSlowingMetrics = periods().map((period, i) => ({
    ...makeMetrics()[i],
    issueResponse7d: i >= 9 ? 0.6 : 0.95,
    issuesNew: 10,
    issuesClosed: 9,
  }));
  const backlogMetrics = periods().map((period, i) => ({
    ...makeMetrics()[i],
    issueResponse7d: 0.9,
    issuesNew: i >= 9 ? 20 : 10,
    issuesClosed: i >= 9 ? 14 : 10,
  }));
  const repos = [
    makeRepo('slow/response', { metrics: responseSlowingMetrics }),
    makeRepo('growing/backlog', { domain: 'backend', metrics: backlogMetrics }),
    makeRepo('healthy/sample', { domain: 'frontend', metrics: makeMetrics({ slope: 0.05 }) }),
  ];
  const { healthByKey } = computeCatalogHealth(repos);
  const slowHealth = healthByKey.get('slow/response');
  const slowFlag = slowHealth.flags.find((flag) => flag.id === 'issue-response-slow');
  assert.ok(slowFlag);
  assert.match(slowFlag.evidence, /95%/);
  assert.match(slowFlag.evidence, /60%/);
  assert.match(slowFlag.evidence, /个百分点/);

  const backlogHealth = healthByKey.get('growing/backlog');
  const backlogFlag = backlogHealth.flags.find((flag) => flag.id === 'issue-backlog');
  assert.ok(backlogFlag);
  assert.match(backlogFlag.evidence, /缺口较此前 3 个月扩大 6/);
});

test('stale-data flag compares repo latest period with catalog latest period', () => {
  const current = makeRepo('current/repo', { metrics: makeMetrics({ slope: 0.1 }) });
  const stale = makeRepo('stale/repo', {
    period: '2024-04',
    metrics: makeMetrics({ months: 4, slope: 0.1 }),
  });
  const { healthByKey } = computeCatalogHealth([current, stale]);
  const staleHealth = healthByKey.get('stale/repo');
  const flag = staleHealth.flags.find((item) => item.id === 'stale-data');
  assert.ok(flag);
  assert.equal(flag.severity, 'warn');
  assert.match(flag.evidence, /2024-04/);
  assert.match(flag.evidence, /2024-12/);
  assert.match(flag.evidence, /8 个月/);
});

test('domain classification is deterministic and preserves curated domain', () => {
  assert.equal(classifyDomain({ full_name: 'freeCodeCamp/freeCodeCamp', description: 'Learn to code', tags: ['education'] }), 'learning');
  assert.equal(classifyDomain({ full_name: 'microsoft/vscode', description: 'Visual Studio Code', language: 'TypeScript' }), 'tools');
  assert.equal(classifyDomain({ full_name: 'redis/redis', description: 'In-memory database', tags: ['database'] }), 'database');
  assert.equal(classifyDomain({ full_name: 'kubernetes/kubernetes', description: 'Production-Grade Container Scheduling and Management', tags: ['kubernetes'] }), 'devops');
  assert.equal(classifyDomain({ full_name: 'flutter/flutter', description: 'Flutter makes it easy to build mobile apps', language: 'Dart' }), 'mobile');
  assert.equal(classifyDomain({ full_name: 'vllm-project/vllm', description: 'A high-throughput LLM inference engine', language: 'Python' }), 'ai');
  assert.equal(classifyDomain({ full_name: 'vitejs/vite', description: 'Next generation frontend tooling', language: 'TypeScript' }), 'frontend');
  assert.equal(classifyDomain({ full_name: 'django/django', description: 'The Web framework for perfectionists', language: 'Python' }), 'backend');
  assert.equal(classifyDomain({ full_name: 'denoland/deno', description: 'A modern runtime for JavaScript and TypeScript' }), 'tools');
  assert.equal(classifyDomain({ full_name: 'some/unknown', description: 'misc', tags: [] }), 'other');
  assert.equal(classifyDomain({ full_name: 'redis/redis', domain: 'database' }), 'database');
  assert.equal(classifyDomain({ full_name: 'redis/redis', domain: 'ai' }, { respectExisting: false }), 'database');
});

test('buildInsights produces data-backed rising, new entrant and warning picks', () => {
  const repos = [
    makeRepo('rising/star', {
      stars: 12000,
      createdAt: '2023-04-01T00:00:00Z',
      metrics: makeMetrics({ openrankBase: 30, activityBase: 90, participantsBase: 30, starsBase: 15, newContribBase: 4, slope: 0.1 }),
    }),
    makeRepo('declining/warn', {
      stars: 8000,
      createdAt: '2022-01-01T00:00:00Z',
      domain: 'backend',
      metrics: makeMetrics({ openrankBase: 20, activityBase: 60, participantsBase: 20, starsBase: 10, newContribBase: 12, slope: -0.15, issuesNew: 20, issuesClosed: 5, response: 0.2 }),
    }),
    makeRepo('steady/old', {
      stars: 30000,
      createdAt: '2015-01-01T00:00:00Z',
      domain: 'database',
      metrics: makeMetrics({ openrankBase: 25, activityBase: 70, participantsBase: 25, starsBase: 12, newContribBase: 3, slope: 0.01 }),
    }),
    makeRepo('new/entrant', {
      stars: 15000,
      createdAt: '2023-06-01T00:00:00Z',
      domain: 'frontend',
      metrics: makeMetrics({ openrankBase: 60, activityBase: 130, participantsBase: 50, attentionBase: 60, starsBase: 20, newContribBase: 6, slope: 0 }),
    }),
  ];
  const { healthByKey } = computeCatalogHealth(repos);
  for (const repo of repos) repo.health = healthByKey.get(repo.full_name);

  const insights = buildInsights(repos, { generatedAt: '2026-12-24T00:00:00Z', limit: 2 });
  assert.equal(insights.generatedAt, '2026-12-24T00:00:00Z');
  assert.equal(insights.windowMonths, 3);
  assert.equal(insights.rising.length, 2);
  assert.equal(insights.rising[0].full_name, 'rising/star');
  assert.match(insights.rising[0].reason, /OpenRank/);
  assert.match(insights.rising[0].reason, /%/);
  assert.ok(insights.rising[0].openrankChangePct > 0);
  assert.equal(insights.warnings[0].full_name, 'declining/warn');
  assert.match(insights.warnings[0].reason, /风险|下滑|下降/);
  assert.ok(insights.warnings[0].riskCount > 0);
  assert.equal(insights.newEntrants[0].full_name, 'new/entrant');
  assert.match(insights.newEntrants[0].reason, /健康分/);
  // Only 2021+ created projects qualify as new entrants.
  assert.ok(insights.newEntrants.every((pick) => pick.full_name !== 'declining/warn'));
  assert.ok(insights.newEntrants.every((pick) => pick.full_name !== 'steady/old'));

  const validation = validateInsights(insights, repos);
  assert.equal(validation.ok, true, validation.errors.join('; '));
  assert.equal(validateInsights({ ...insights, generatedAt: 'bad' }, repos).ok, false);
});

test('buildInsights treats radar-segment repos as new entrants regardless of creation date', () => {
  const steadyMetrics = makeMetrics({ slope: 0 });
  const radarOld = makeRepo('radar/old', {
    createdAt: null,
    addedAt: '2025-01-01T00:00:00Z',
    source: 'github',
    segments: ['radar'],
    metrics: steadyMetrics,
  });
  const classicOld = makeRepo('classic/old', {
    createdAt: '2019-01-01T00:00:00Z',
    addedAt: '2025-01-01T00:00:00Z',
    source: 'curated',
    segments: ['established'],
    metrics: steadyMetrics,
  });
  const repos = [radarOld, classicOld];
  const { healthByKey } = computeCatalogHealth(repos);
  for (const repo of repos) repo.health = healthByKey.get(repo.full_name);

  const insights = buildInsights(repos, { generatedAt: '2026-12-24T00:00:00Z' });
  const names = insights.newEntrants.map((pick) => pick.full_name);
  assert.deepEqual(names, ['radar/old']);
  assert.match(insights.newEntrants[0].reason, /新仓库雷达收录/);
  assert.equal(validateInsights(insights, repos).ok, true);
});

test('buildInsights includes low-confidence forecasts and downweights them in ranking', () => {
  const makeForecast = (confidence, changePct) => ({
    horizonMonths: 6,
    method: 'damped-log-linear-trend',
    sourcePeriod: '2024-10',
    sourceValue: 100,
    points: [{ month: '2025-04', openrank: 200 }],
    direction: 'rising',
    changePct,
    confidence,
    backtestMape: null,
    backtestPoints: 0,
    volatilityPct: 10,
    bandPct: 20,
  });
  const specs = [
    ['forecast/low', 'low', 100],
    ['forecast/medium', 'medium', 50],
    ['forecast/high', 'high', 40],
  ];
  const repos = specs.map(([full_name, confidence, changePct]) =>
    makeRepo(full_name, {
      createdAt: '2015-01-01T00:00:00Z',
      metrics: makeMetrics({ slope: 0 }),
      forecast: makeForecast(confidence, changePct),
    }),
  );
  const { healthByKey } = computeCatalogHealth(repos);
  for (const repo of repos) repo.health = healthByKey.get(repo.full_name);

  const insights = buildInsights(repos, { generatedAt: '2026-12-24T00:00:00Z' });
  assert.deepEqual(
    insights.forecasts.map((pick) => pick.full_name),
    ['forecast/low', 'forecast/medium', 'forecast/high'],
  );
  assert.match(insights.method, /低置信度项目仍可入选/);
  assert.match(insights.method, /低 0\.6/);
  assert.doesNotMatch(insights.method, /置信度非低/);
});

test('v1.1 calibration is monotonic, stretches scores cleanly and exports 21 reference quantiles per component', () => {
  assert.equal(HEALTH_MODEL_VERSION, '1.1');
  assert.equal(HEALTH_MODEL.version, '1.1');
  assert.equal(REFERENCE_QUANTILE_STEPS, 21);

  const syntheticRaw = Array.from({ length: 100 }, (_, i) => 20 + i * 0.55); // compressed 20..74.45
  const calibration = buildCalibration(syntheticRaw);
  assert.equal(calibration.method, 'piecewise-quantile-anchors');
  assert.deepEqual(calibration.range, [20, 95]);
  assert.equal(calibration.sampleSize, 100);
  assert.equal(calibration.anchors.length, CALIBRATION_TARGETS.length);

  // Anchors themselves are monotonically increasing.
  for (let i = 1; i < calibration.anchors.length; i += 1) {
    assert.ok(calibration.anchors[i].raw >= calibration.anchors[i - 1].raw);
    assert.ok(calibration.anchors[i].calibrated > calibration.anchors[i - 1].calibrated);
  }

  // calibrateRawScore is monotonically non-decreasing across the full [0, 100] input domain.
  let previous = -1;
  for (let raw = 0; raw <= 100; raw += 1) {
    const calibrated = calibrateRawScore(raw, calibration);
    assert.ok(calibrated >= 0 && calibrated <= 100);
    assert.ok(calibrated >= previous, `expected monotonic calibration at raw=${raw}`);
    previous = calibrated;
  }
  assert.equal(calibrateRawScore(null, calibration), null);
  assert.equal(calibrateRawScore(calibration.anchors[0].raw, calibration), 20);
  assert.equal(calibrateRawScore(calibration.anchors[calibration.anchors.length - 1].raw, calibration), 95);

  // Balanced verdict buckets across a 100-repo smooth sample.
  const buckets = { excellent: 0, good: 0, fair: 0, caution: 0 };
  for (const raw of syntheticRaw) {
    buckets[scoreToVerdict(calibrateRawScore(raw, calibration))] += 1;
  }
  assert.ok(buckets.excellent >= 10 && buckets.excellent <= 18, `excellent=${buckets.excellent}`);
  assert.ok(buckets.good >= 25 && buckets.good <= 35, `good=${buckets.good}`);
  assert.ok(buckets.fair >= 30 && buckets.fair <= 40, `fair=${buckets.fair}`);
  assert.ok(buckets.caution >= 12 && buckets.caution <= 22, `caution=${buckets.caution}`);

  // Reference quantiles export 21 evenly-spaced quantiles for all 16 components.
  const repos = Array.from({ length: 12 }, (_, idx) =>
    makeRepo(`org/repo-${idx}`, {
      stars: 1000 * (idx + 1),
      metrics: makeMetrics({
        openrankBase: 5 + idx * 4,
        activityBase: 10 + idx * 10,
        participantsBase: 4 + idx * 3,
        attentionBase: 8 + idx * 5,
        starsBase: 5 + idx * 4,
        newContribBase: 1 + idx * 0.6,
        slope: -0.05 + idx * 0.015,
        issuesNew: 10 + idx,
        issuesClosed: 6 + idx,
        response: 0.4 + idx * 0.05,
      }),
    }),
  );
  const { healthByKey, catalog } = computeCatalogHealth(repos);
  const modelMeta = buildHealthModelMeta(catalog);
  assert.equal(modelMeta.version, '1.1');
  assert.equal(modelMeta.calibration.anchors.length, 5);
  assert.equal(modelMeta.referenceQuantiles.steps, 21);
  assert.equal(modelMeta.referenceQuantiles.quantiles.length, 21);
  assert.equal(modelMeta.referenceQuantiles.quantiles[0], 0);
  assert.equal(modelMeta.referenceQuantiles.quantiles[20], 1);
  for (const dim of DIMENSION_KEYS) {
    for (const comp of COMPONENT_DEFINITIONS[dim]) {
      const qArr = modelMeta.referenceQuantiles.components[comp.key];
      assert.equal(qArr.length, 21, `component ${comp.key} should have 21 quantiles`);
      for (let i = 1; i < qArr.length; i += 1) {
        assert.ok(qArr[i] >= qArr[i - 1], `quantiles for ${comp.key} must be non-decreasing`);
      }
    }
  }
  assert.deepEqual(buildQuantileArray([], 21), []);
  assert.equal(buildReferenceQuantiles(new Map()).quantiles.length, 21);

  // Every scored repo preserves rawScore and historicalScore.
  for (const repo of repos) {
    const h = healthByKey.get(repo.full_name.toLowerCase());
    assert.equal(typeof h.rawScore, 'number');
    assert.equal(typeof h.historicalScore, 'number');
    assert.equal(h.score, h.historicalScore);
    assert.equal(h.liveGuardrail, null);
    assert.equal(h.liveActivity.status, 'unknown');
  }
});

test('live activity classification and live guardrails cap archived, inactive and stale repos while keeping historicalScore', () => {
  const fetchedAt = '2026-12-25T00:00:00.000Z';
  const makeLive = (overrides = {}) => ({
    fetchedAt,
    pushedAt: '2026-12-20T00:00:00.000Z',
    updatedAt: '2026-12-20T00:00:00.000Z',
    createdAt: '2020-01-01T00:00:00.000Z',
    archived: false,
    disabled: false,
    forks: 10,
    openIssues: 5,
    defaultBranch: 'main',
    license: 'MIT',
    topics: [],
    homepage: null,
    releaseStatus: 'ok',
    latestRelease: { tag: 'v1.0.0', publishedAt: '2026-11-25T00:00:00.000Z', url: null },
    flags: [],
    ...overrides,
  });

  const active = computeLiveActivity(makeLive());
  assert.equal(active.status, 'active');
  assert.equal(active.daysSincePush, 5);
  assert.equal(active.daysSinceRelease, 30);
  assert.equal(active.activityScore, 100);

  const quiet = computeLiveActivity(makeLive({ pushedAt: '2026-08-27T00:00:00.000Z' })); // 120d
  assert.equal(quiet.status, 'quiet');
  assert.equal(quiet.daysSincePush, 120);
  assert.ok(quiet.activityScore > 50 && quiet.activityScore < 90);

  const stale = computeLiveActivity(makeLive({ pushedAt: '2026-05-01T00:00:00.000Z' })); // 238d
  assert.equal(stale.status, 'stale');
  assert.ok(stale.daysSincePush >= 180 && stale.daysSincePush < 365);

  const archived = computeLiveActivity(makeLive({ archived: true }));
  assert.equal(archived.status, 'archived');
  assert.equal(archived.activityScore, 0);

  const disabled = computeLiveActivity(makeLive({ disabled: true }));
  assert.equal(disabled.status, 'archived');
  assert.equal(disabled.activityScore, 0);

  const unknown = computeLiveActivity(null);
  assert.equal(unknown.status, 'unknown');
  assert.equal(unknown.activityScore, null);

  // Guardrail unit checks on applyLiveGuardrail
  const gArchived = applyLiveGuardrail(86.4, makeLive({ archived: true }));
  assert.equal(gArchived.score, 39);
  assert.equal(gArchived.verdict, 'caution');
  assert.equal(gArchived.liveGuardrail.rule, 'archived');
  assert.equal(gArchived.liveGuardrail.downgraded, true);
  assert.equal(gArchived.liveGuardrail.historicalScore, 86.4);
  assert.equal(gArchived.guardrailFlag.id, 'live-guardrail-archived');

  const gDisabled = applyLiveGuardrail(72.0, makeLive({ disabled: true }));
  assert.equal(gDisabled.score, 39);
  assert.equal(gDisabled.verdict, 'caution');
  assert.equal(gDisabled.liveGuardrail.rule, 'disabled');
  assert.equal(gDisabled.guardrailFlag.id, 'live-guardrail-disabled');

  const gInactive = applyLiveGuardrail(78.2, makeLive({ pushedAt: '2025-10-01T00:00:00.000Z' }));
  assert.equal(gInactive.score, 45);
  assert.equal(gInactive.verdict, 'caution');
  assert.equal(gInactive.liveGuardrail.rule, 'inactive-365d');
  assert.equal(gInactive.liveGuardrail.downgraded, true);
  assert.equal(gInactive.guardrailFlag.id, 'live-guardrail-inactive');

  const gStale = applyLiveGuardrail(74.5, makeLive({ pushedAt: '2026-05-01T00:00:00.000Z' }));
  assert.equal(gStale.score, 62);
  assert.equal(gStale.verdict, 'fair');
  assert.equal(gStale.liveGuardrail.rule, 'stale-180d');
  assert.equal(gStale.liveGuardrail.downgraded, true);
  assert.equal(gStale.guardrailFlag.id, 'live-guardrail-stale');

  // Already-low historical score is never raised by a guardrail cap.
  const gAlreadyLow = applyLiveGuardrail(31.2, makeLive({ archived: true }));
  assert.equal(gAlreadyLow.score, 31.2);
  assert.equal(gAlreadyLow.verdict, 'caution');
  assert.equal(gAlreadyLow.liveGuardrail.downgraded, false);

  // Active repo receives no guardrail.
  const gActive = applyLiveGuardrail(84.0, makeLive());
  assert.equal(gActive.score, 84.0);
  assert.equal(gActive.verdict, 'excellent');
  assert.equal(gActive.liveGuardrail, null);
  assert.equal(gActive.guardrailFlag, null);

  // End-to-end computeCatalogHealth with archived leader vs active steady repo.
  const catalogRepos = [
    makeRepo('archived/leader', {
      stars: 80000,
      metrics: makeMetrics({ openrankBase: 80, activityBase: 200, participantsBase: 60, slope: 0.1 }),
      live: makeLive({ archived: true }),
    }),
    makeRepo('active/steady', {
      stars: 20000,
      metrics: makeMetrics({ openrankBase: 20, activityBase: 60, participantsBase: 20, slope: 0 }),
      live: makeLive(),
    }),
    makeRepo('stale/old', {
      stars: 10000,
      metrics: makeMetrics({ openrankBase: 10, activityBase: 30, participantsBase: 10, slope: -0.05 }),
      live: makeLive({ pushedAt: '2025-01-01T00:00:00.000Z' }),
    }),
  ];
  const { healthByKey, catalog } = computeCatalogHealth(catalogRepos);
  const archivedHealth = healthByKey.get('archived/leader');
  assert.ok(archivedHealth.historicalScore >= 80);
  assert.equal(archivedHealth.score, 39);
  assert.equal(archivedHealth.verdict, 'caution');
  assert.equal(archivedHealth.liveGuardrail.downgraded, true);
  assert.ok(archivedHealth.flags.some((f) => f.id === 'live-guardrail-archived'));
  assert.match(archivedHealth.summary, /实时活跃护栏/);
  assert.equal(catalog.liveGuardrailTriggered, 2);
  assert.equal(catalog.liveGuardrailDowngraded, 1);
  assert.equal(catalog.verdictsBeforeGuardrails.excellent, 1);
  assert.equal(catalog.verdictCounts.excellent, 0);
});
