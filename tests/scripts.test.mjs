import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import {
  HIGH_SCORE_THRESHOLD,
  buildMetricSeries,
  buildRuleReview,
  computeTrend,
  metricMapFromSeries,
  normalizeMonthlySeries,
  validateDataset,
} from '../scripts/lib/data.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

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
    source: 'github',
    createdAt: '2024-01-02T00:00:00Z',
    pushedAt: '2026-11-20T00:00:00Z',
    addedAt: '2026-12-01T00:00:00Z',
    metrics: [
      { period: '2024-09', openrank: 40.5, stars: 10 },
      { period: '2024-10', openrank: 45.67, stars: 12 },
    ],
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
    period: '2026-01',
    metrics: [],
    source: 'legacy',
    segments: ['legacy'],
  };
  assert.equal(
    buildRuleReview(legacy),
    '主要语言 TypeScript，OpenRank 779.68（2026-01），180,546 Stars。历史基线快照，暂无月度序列用于趋势对比。',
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
      segments: ['unknown'],
      review: '   ',
      reviewSource: 'manual',
      metrics: [
        { period: '2024-10', openrank: 1, stars: null },
        { period: '2024-09', openrank: 2, stars: null },
      ],
      addedAt: 'not-a-date',
    }),
  ]);
  assert.equal(bad.ok, false);
  assert.ok(bad.errors.some((error) => error.includes('full_name must match owner/repo')));
  assert.ok(bad.errors.some((error) => error.includes('stars must be')));
  assert.ok(bad.errors.some((error) => error.includes('openrank must be')));
  assert.ok(bad.errors.some((error) => error.includes('segments must be')));
  assert.ok(bad.errors.some((error) => error.includes('review must be')));
  assert.ok(bad.errors.some((error) => error.includes('reviewSource must be')));
  assert.ok(bad.errors.some((error) => error.includes('sorted ascending')));
  assert.ok(bad.errors.some((error) => error.includes('addedAt must be')));
});

test('committed static dataset is valid, deduped and keeps all 106 legacy repos', () => {
  const repos = JSON.parse(readFileSync(path.join(ROOT, 'public/data/repos.json'), 'utf8'));
  const validation = validateDataset(repos);
  assert.deepEqual(validation.errors, []);
  assert.equal(validation.ok, true);
  assert.ok(repos.length >= 106);

  const legacyRepos = repos.filter((repo) => repo.segments.includes('legacy'));
  assert.equal(legacyRepos.length, 106);
  const radarRepos = repos.filter((repo) => repo.segments.includes('radar'));
  assert.ok(radarRepos.length > 0);
  for (const repo of radarRepos) {
    assert.ok(['github', 'manual'].includes(repo.source));
    assert.equal(typeof repo.review, 'string');
    assert.ok(repo.review.trim().length > 0);
  }
  const names = new Set(repos.map((repo) => repo.full_name.toLowerCase()));
  assert.equal(names.size, repos.length);

  const vscode = repos.find((repo) => repo.full_name === 'microsoft/vscode');
  assert.ok(vscode);
  assert.equal(vscode.openrank, 779.68);
  assert.equal(vscode.stars, 180546);
  assert.equal(vscode.language, 'TypeScript');
  assert.equal(vscode.period, '2026-01');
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
  assert.equal(legacyBaseline.length, 106);
  assert.equal(
    new Set(legacyBaseline.map((repo) => repo.full_name.toLowerCase())).size,
    106,
  );
});

test('meta.json describes generated dataset counts consistently', () => {
  const repos = JSON.parse(readFileSync(path.join(ROOT, 'public/data/repos.json'), 'utf8'));
  const meta = JSON.parse(readFileSync(path.join(ROOT, 'public/data/meta.json'), 'utf8'));
  assert.ok(Number.isFinite(Date.parse(meta.generatedAt)));
  assert.equal(meta.counts.total, repos.length);
  assert.equal(meta.counts.legacy, repos.filter((r) => r.segments.includes('legacy')).length);
  assert.equal(meta.counts.radar, repos.filter((r) => r.segments.includes('radar')).length);
  assert.equal(meta.counts.reviews.total, repos.filter((r) => r.review.trim()).length);
  assert.equal(
    meta.counts.reviews.total,
    meta.counts.reviews.llm + meta.counts.reviews.rule,
  );
});
