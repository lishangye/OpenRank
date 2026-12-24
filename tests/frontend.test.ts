import assert from 'node:assert/strict';
import test from 'node:test';
import {
  formatCompact,
  formatDateOnly,
  formatDateTime,
  formatInteger,
  formatOpenrank,
  formatSigned,
} from '../src/lib/format';
import {
  deriveLanguages,
  deriveSegmentCounts,
  filterAndSortRepos,
  filterRepos,
  sortRepos,
} from '../src/lib/repos';
import { parseHashRoute, repoHash } from '../src/lib/routes';
import { computeTrend } from '../src/lib/trend';
import type { Repo } from '../src/types';

function makeRepo(overrides: Partial<Repo> & Pick<Repo, 'full_name'>): Repo {
  const [owner, repo] = overrides.full_name.split('/');
  return {
    owner,
    repo,
    description: null,
    language: null,
    stars: null,
    openrank: null,
    period: null,
    tags: [],
    segments: ['radar'],
    source: 'github',
    createdAt: null,
    pushedAt: null,
    addedAt: null,
    metrics: [],
    review: '点评',
    reviewSource: 'rule',
    ...overrides,
  };
}

const repos: Repo[] = [
  makeRepo({
    full_name: 'alpha/agent-kit',
    description: '智能体 Agent framework for TypeScript',
    language: 'TypeScript',
    stars: 5000,
    openrank: 1200,
    period: '2026-02',
    tags: ['ai', 'agent'],
    segments: ['radar', 'high-score'],
    pushedAt: '2026-12-20T08:00:00Z',
    addedAt: '2026-12-01T10:00:00Z',
    metrics: [
      { period: '2026-01', openrank: 1000, stars: null },
      { period: '2026-02', openrank: 1200, stars: null },
    ],
    review: '主要语言 TypeScript，智能体方向新仓库。',
  }),
  makeRepo({
    full_name: 'beta/python-cli',
    description: 'Command line helper',
    language: 'Python',
    stars: 800,
    openrank: null,
    tags: ['cli', 'tool'],
    segments: ['radar'],
    pushedAt: '2026-11-01T00:00:00Z',
    addedAt: '2026-12-10T10:00:00Z',
    review: 'Python 命令行小工具。',
  }),
  makeRepo({
    full_name: 'gamma/legacy-editor',
    description: 'Visual Studio Code',
    language: 'TypeScript',
    stars: 180546,
    openrank: 779.68,
    period: '2026-01',
    tags: [],
    segments: ['legacy'],
    source: 'legacy',
    addedAt: '2026-01-12T00:00:00Z',
    review: '主要语言 TypeScript，OpenRank 779.68（2026-01），180,546 Stars。',
  }),
  makeRepo({
    full_name: 'delta/legacy-service',
    description: 'Go service toolkit',
    language: 'Go',
    stars: 20000,
    openrank: 1500,
    period: '2026-01',
    tags: ['infra'],
    segments: ['legacy', 'high-score'],
    source: 'legacy',
    addedAt: '2026-01-11T00:00:00Z',
    review: 'Go 基础设施服务。',
  }),
  makeRepo({
    full_name: 'epsilon/rust-tool',
    description: 'Rust utility',
    language: 'Rust',
    stars: 3000,
    openrank: 50,
    period: '2026-02',
    tags: ['rust', 'cli'],
    segments: ['radar'],
    pushedAt: '2026-12-22T00:00:00Z',
    addedAt: '2026-12-02T10:00:00Z',
    metrics: [
      { period: '2026-01', openrank: 50, stars: null },
      { period: '2026-02', openrank: 50, stars: null },
    ],
    review: 'Rust 工具，走势持平。',
  }),
];

test('filterRepos searches full_name, description, review, tags and language case-insensitively', () => {
  const names = (query: string) => filterRepos(repos, { query }).map((r) => r.full_name);
  assert.deepEqual(names('AGENT'), ['alpha/agent-kit']);
  assert.deepEqual(names('visual studio'), ['gamma/legacy-editor']);
  assert.deepEqual(names('RUST'), ['epsilon/rust-tool']);
  assert.deepEqual(names('基础设施'), ['delta/legacy-service']);
  assert.deepEqual(names('cli'), ['beta/python-cli', 'epsilon/rust-tool']);
  assert.deepEqual(names('does-not-exist'), []);
});

test('filterRepos filters by segment, language and local favorites', () => {
  const names = (filters: Parameters<typeof filterRepos>[1]) =>
    filterRepos(repos, filters).map((r) => r.full_name);
  assert.deepEqual(names({ segment: 'radar' }), ['alpha/agent-kit', 'beta/python-cli', 'epsilon/rust-tool']);
  assert.deepEqual(names({ segment: 'legacy' }), ['gamma/legacy-editor', 'delta/legacy-service']);
  assert.deepEqual(names({ segment: 'high-score' }), ['alpha/agent-kit', 'delta/legacy-service']);
  assert.deepEqual(names({ language: 'typescript' }), ['alpha/agent-kit', 'gamma/legacy-editor']);
  assert.deepEqual(names({ language: 'TYPESCRIPT' }), ['alpha/agent-kit', 'gamma/legacy-editor']);
  assert.deepEqual(names({ language: 'Kotlin' }), []);
  assert.deepEqual(
    names({ favoritesOnly: true, favorites: new Set(['beta/python-cli', 'delta/legacy-service']) }),
    ['beta/python-cli', 'delta/legacy-service'],
  );
  assert.deepEqual(
    names({
      segment: 'radar',
      favoritesOnly: true,
      favorites: new Set(['beta/python-cli', 'delta/legacy-service']),
    }),
    ['beta/python-cli'],
  );
  assert.deepEqual(names({ favoritesOnly: true }), []);
});

test('sortRepos handles openrank, stars, activity and added dates with nulls last', () => {
  assert.deepEqual(sortRepos(repos, 'openrank').map((r) => r.full_name), [
    'delta/legacy-service',
    'alpha/agent-kit',
    'gamma/legacy-editor',
    'epsilon/rust-tool',
    'beta/python-cli',
  ]);
  assert.deepEqual(sortRepos(repos, 'stars').map((r) => r.full_name), [
    'gamma/legacy-editor',
    'delta/legacy-service',
    'alpha/agent-kit',
    'epsilon/rust-tool',
    'beta/python-cli',
  ]);
  assert.deepEqual(sortRepos(repos, 'active').map((r) => r.full_name), [
    'epsilon/rust-tool',
    'alpha/agent-kit',
    'beta/python-cli',
    'gamma/legacy-editor',
    'delta/legacy-service',
  ]);
  assert.deepEqual(sortRepos(repos, 'added').map((r) => r.full_name), [
    'beta/python-cli',
    'epsilon/rust-tool',
    'alpha/agent-kit',
    'gamma/legacy-editor',
    'delta/legacy-service',
  ]);
});

test('filterAndSortRepos combines search, segment and sort', () => {
  const result = filterAndSortRepos(repos, {
    segment: 'radar',
    sort: 'stars',
  });
  assert.deepEqual(result.map((r) => r.full_name), [
    'alpha/agent-kit',
    'epsilon/rust-tool',
    'beta/python-cli',
  ]);
  const combined = filterAndSortRepos(repos, {
    query: 'cli',
    segment: 'radar',
    sort: 'stars',
  });
  assert.deepEqual(combined.map((r) => r.full_name), ['epsilon/rust-tool', 'beta/python-cli']);
  const legacy = filterAndSortRepos(repos, { segment: 'legacy', sort: 'openrank' });
  assert.deepEqual(legacy.map((r) => r.full_name), ['delta/legacy-service', 'gamma/legacy-editor']);
});

test('deriveLanguages and deriveSegmentCounts provide stable options', () => {
  assert.deepEqual(deriveLanguages(repos), [
    { language: 'TypeScript', count: 2 },
    { language: 'Go', count: 1 },
    { language: 'Python', count: 1 },
    { language: 'Rust', count: 1 },
  ]);
  assert.deepEqual(deriveSegmentCounts(repos), { radar: 3, legacy: 2, 'high-score': 2 });
});

test('computeTrend handles up/down/flat, unordered series, nulls and insufficient points', () => {
  assert.deepEqual(
    computeTrend([
      { period: '2026-02', openrank: 1200.5, stars: null },
      { period: '2026-01', openrank: 1000.25, stars: null },
    ]),
    {
      latest: 1200.5,
      previous: 1000.25,
      delta: 200.25,
      direction: 'up',
      period: '2026-02',
      previousPeriod: '2026-01',
    },
  );
  assert.equal(computeTrend([
    { period: '2026-01', openrank: 100, stars: null },
    { period: '2026-02', openrank: 90.5, stars: null },
  ])?.direction, 'down');
  assert.equal(computeTrend([
    { period: '2026-01', openrank: 50, stars: null },
    { period: '2026-02', openrank: 50, stars: null },
  ])?.direction, 'flat');
  assert.equal(computeTrend([{ period: '2026-01', openrank: 50, stars: null }]), null);
  assert.equal(computeTrend([]), null);
  assert.equal(computeTrend(null), null);
  const withNulls = computeTrend([
    { period: '2026-01', openrank: 10, stars: null },
    { period: '2026-02', openrank: null, stars: null },
    { period: '2026-03', openrank: 12.345, stars: null },
  ]);
  assert.equal(withNulls?.period, '2026-03');
  assert.equal(withNulls?.previousPeriod, '2026-01');
  assert.equal(withNulls?.delta, 2.35);
});

test('format helpers format numbers, dates and signed deltas deterministically', () => {
  assert.equal(formatInteger(180546), '180,546');
  assert.equal(formatInteger(null), '—');
  assert.equal(formatOpenrank(779.68), '779.68');
  assert.equal(formatOpenrank(1200), '1,200.00');
  assert.equal(formatOpenrank(undefined), '—');
  assert.equal(formatCompact(999), '999');
  assert.equal(formatCompact(1500), '1.5k');
  assert.equal(formatCompact(150000), '150k');
  assert.equal(formatCompact(2500000), '2.5M');
  assert.equal(formatDateOnly('2026-12-24T11:13:06.970Z'), '2026-12-24');
  assert.equal(formatDateOnly('2026-01-12'), '2026-01-12');
  assert.equal(formatDateOnly(null), '—');
  assert.equal(formatDateTime('2026-12-24T11:13:06.970Z'), '2026-12-24 11:13 UTC');
  assert.equal(formatDateTime('not-a-date'), '—');
  assert.equal(formatSigned(12.3), '+12.30');
  assert.equal(formatSigned(-5.44), '-5.44');
  assert.equal(formatSigned(0), '0.00');
});

test('hash routing parses repo routes and round-trips names', () => {
  assert.deepEqual(parseHashRoute(''), { name: 'home' });
  assert.deepEqual(parseHashRoute('#/'), { name: 'home' });
  assert.deepEqual(parseHashRoute('#/about'), { name: 'home' });
  assert.deepEqual(parseHashRoute('#/repo/microsoft/vscode'), {
    name: 'repo',
    owner: 'microsoft',
    repo: 'vscode',
  });
  assert.deepEqual(parseHashRoute('#/repo/owner/next.js'), {
    name: 'repo',
    owner: 'owner',
    repo: 'next.js',
  });
  const hash = repoHash('freeCodeCamp/freeCodeCamp');
  assert.equal(hash, '#/repo/freeCodeCamp/freeCodeCamp');
  assert.deepEqual(parseHashRoute(hash), {
    name: 'repo',
    owner: 'freeCodeCamp',
    repo: 'freeCodeCamp',
  });
});
