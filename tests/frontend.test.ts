import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { App } from '../src/App';
import { ForecastBadge, LiveStatusBadge } from '../src/components/Badges';
import { I18nProvider } from '../src/lib/i18n';
import {
  clearRepoShardCache,
  decodeIndexEntry,
  loadRepoShard,
  repoShardFilename,
} from '../src/lib/data';
import {
  buildCompareConclusion,
  findBestIndices,
  resolveCompareOverflow,
  resolveCompareRepos,
  splitCompareNames,
  toggleCompareList,
} from '../src/lib/compare';
import { translate } from '../src/lib/i18nDict';
import {
  formatCompact,
  formatDateOnly,
  formatDateTime,
  formatInteger,
  formatOpenrank,
  formatSigned,
} from '../src/lib/format';
import {
  buildEvidenceRows,
  buildForecastLagNotice,
  buildMarkdownReport,
  dimensionBars,
  findSimilarRepos,
  formatGuardrailNotice,
  formatScore,
  formatSharePercent,
  formatSignedPercent,
  hasLiveGuardrailDowngrade,
  monthsLagBetweenPeriodAndIso,
  notableRiskCount,
  windowStats,
} from '../src/lib/health';
import {
  deriveDomains,
  deriveLanguages,
  deriveSegmentCounts,
  filterAndSortRepos,
  filterRepos,
  sortRepos,
} from '../src/lib/repos';
import {
  ACTION_PLAN_KEY,
  buildAudienceHints,
  generateRecommendations,
  isActionPlanItemDone,
  loadActionPlan,
  parseActionPlan,
  saveActionPlan,
  serializeActionPlan,
  toggleActionPlanItem,
  type ActionPlanState,
} from '../src/lib/recommendations';
import { getLiveStatus } from '../src/lib/live';
import { safeExternalUrl } from '../src/lib/links';
import { compareHash, parseCompareRepos, parseHashRoute, repoHash } from '../src/lib/routes';
import { computeTrend } from '../src/lib/trend';
import { buildWatchSnapshot, computeWatchlistChanges } from '../src/lib/watchlist';
import type { ForecastInfo, HealthInfo, LiveInfo, LiveSummary, Repo, RepoMetric } from '../src/types';

function metric(overrides: Partial<RepoMetric> = {}): RepoMetric {
  return {
    period: '2026-02',
    openrank: null,
    stars: null,
    activity: null,
    attention: null,
    participants: null,
    issueResponse7d: null,
    issuesNew: null,
    issuesClosed: null,
    changeRequests: null,
    newContributors: null,
    ...overrides,
  };
}

function health(overrides: Partial<HealthInfo> = {}): HealthInfo {
  return {
    score: 70,
    verdict: 'good',
    verdictLabel: '良好',
    confidence: 'high',
    dataCoverage: 1,
    dimensions: {
      activity: 70,
      community: 65,
      growth: 60,
      sustainability: 68,
      influence: 75,
    },
    flags: [],
    summary: '综合健康分 70.0（良好，置信度高）。',
    ...overrides,
  };
}

function liveInfo(overrides: Partial<LiveInfo> = {}): LiveInfo {
  return {
    fetchedAt: '2026-12-24T12:00:00.000Z',
    pushedAt: '2026-12-20T08:00:00.000Z',
    updatedAt: '2026-12-20T08:00:00.000Z',
    createdAt: '2024-01-02T00:00:00.000Z',
    archived: false,
    disabled: false,
    forks: 320,
    openIssues: 14,
    defaultBranch: 'main',
    license: 'MIT',
    topics: ['ai', 'agent'],
    homepage: null,
    releaseStatus: 'ok',
    latestRelease: {
      tag: 'v1.2.0',
      publishedAt: '2026-11-15T00:00:00.000Z',
      url: 'https://github.com/alpha/agent-kit/releases/tag/v1.2.0',
    },
    flags: [],
    ...overrides,
  };
}

function forecastInfo(overrides: Partial<ForecastInfo> = {}): ForecastInfo {
  return {
    horizonMonths: 6,
    method: 'damped-log-linear-trend',
    sourcePeriod: '2026-02',
    sourceValue: 1200,
    points: [
      { month: '2026-03', openrank: 1230 },
      { month: '2026-04', openrank: 1250 },
      { month: '2026-05', openrank: 1270 },
      { month: '2026-06', openrank: 1288 },
      { month: '2026-07', openrank: 1304 },
      { month: '2026-08', openrank: 1318 },
    ],
    direction: 'rising',
    changePct: 9.8,
    confidence: 'high',
    backtestMape: 8.2,
    backtestPoints: 6,
    volatilityPct: 6.1,
    bandPct: 18.4,
    ...overrides,
  };
}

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
    domain: 'ai',
    source: 'github',
    createdAt: null,
    pushedAt: null,
    addedAt: null,
    metrics: [],
    health: health(),
    live: null,
    forecast: null,
    forecastReason: null,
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
    domain: 'ai',
    stars: 5000,
    openrank: 1200,
    period: '2026-02',
    tags: ['ai', 'agent'],
    segments: ['radar', 'high-score'],
    pushedAt: '2026-12-20T08:00:00Z',
    addedAt: '2026-12-01T10:00:00Z',
    metrics: [
      metric({ period: '2026-01', openrank: 1000, activity: 80 }),
      metric({ period: '2026-02', openrank: 1200, activity: 120 }),
    ],
    health: health({
      score: 82.5,
      verdict: 'excellent',
      verdictLabel: '优秀',
      dimensions: { activity: 85, community: 70, growth: 88, sustainability: 78, influence: 90 },
      flags: [],
    }),
    review: '主要语言 TypeScript，智能体方向新仓库。',
  }),
  makeRepo({
    full_name: 'beta/python-cli',
    description: 'Command line helper for database',
    language: 'Python',
    domain: 'database',
    stars: 800,
    openrank: null,
    tags: ['cli', 'tool'],
    segments: ['radar'],
    pushedAt: '2026-11-01T00:00:00Z',
    addedAt: '2026-12-10T10:00:00Z',
    health: health({
      score: null,
      verdict: 'insufficient',
      verdictLabel: '数据不足',
      confidence: 'insufficient',
      dataCoverage: 0,
      dimensions: {
        activity: null,
        community: null,
        growth: null,
        sustainability: null,
        influence: null,
      },
      flags: [
        {
          id: 'missing-metrics',
          severity: 'warn',
          label_zh: '数据不足',
          label_en: 'Insufficient metrics',
          evidence: 'OpenDigger 暂无可用指标。',
        },
      ],
      summary: 'OpenDigger 暂无可用月度指标，无法计算健康分。',
    }),
    review: 'Python 命令行小工具。',
  }),
  makeRepo({
    full_name: 'gamma/legacy-editor',
    description: 'Visual Studio Code',
    language: 'TypeScript',
    domain: 'tools',
    stars: 180546,
    openrank: 779.68,
    period: '2026-01',
    tags: [],
    segments: ['legacy'],
    source: 'legacy',
    addedAt: '2026-01-12T00:00:00Z',
    metrics: [metric({ period: '2026-01', openrank: 779.68, activity: 300 })],
    health: health({
      score: 76,
      verdict: 'good',
      verdictLabel: '良好',
      dimensions: { activity: 80, community: 72, growth: 64, sustainability: 74, influence: 92 },
      flags: [
        {
          id: 'stale-data',
          severity: 'warn',
          label_zh: '数据滞后',
          label_en: 'Stale data',
          evidence: '最新周期落后 4 个月。',
        },
        {
          id: 'missing-metrics',
          severity: 'info',
          label_zh: '指标覆盖不完整',
          label_en: 'Partial coverage',
          evidence: '可用指标 7/10。',
        },
      ],
    }),
    review: '主要语言 TypeScript，OpenRank 779.68（2026-01），180,546 Stars。',
  }),
  makeRepo({
    full_name: 'delta/legacy-service',
    description: 'Go service toolkit',
    language: 'Go',
    domain: 'backend',
    stars: 20000,
    openrank: 1500,
    period: '2026-01',
    tags: ['infra'],
    segments: ['legacy', 'high-score'],
    source: 'legacy',
    addedAt: '2026-01-11T00:00:00Z',
    metrics: [
      metric({ period: '2026-01', openrank: 1500, activity: 400 }),
      metric({ period: '2026-02', openrank: 1400, activity: 250 }),
    ],
    health: health({
      score: 58,
      verdict: 'fair',
      verdictLabel: '一般',
      dimensions: { activity: 55, community: 60, growth: 40, sustainability: 62, influence: 70 },
      flags: [
        {
          id: 'openrank-drop',
          severity: 'risk',
          label_zh: 'OpenRank 下滑',
          label_en: 'OpenRank drop',
          evidence: '下降 25%。',
        },
        {
          id: 'activity-drop',
          severity: 'warn',
          label_zh: '活跃度下降',
          label_en: 'Activity drop',
          evidence: '下降 30%。',
        },
      ],
    }),
    review: 'Go 基础设施服务。',
  }),
  makeRepo({
    full_name: 'epsilon/rust-tool',
    description: 'Rust utility',
    language: 'Rust',
    domain: 'tools',
    stars: 3000,
    openrank: 50,
    period: '2026-02',
    tags: ['rust', 'cli'],
    segments: ['radar'],
    pushedAt: '2026-12-22T00:00:00Z',
    addedAt: '2026-12-02T10:00:00Z',
    metrics: [
      metric({ period: '2026-01', openrank: 50, activity: 20 }),
      metric({ period: '2026-02', openrank: 50, activity: 20 }),
    ],
    health: health({
      score: 62.4,
      verdict: 'fair',
      verdictLabel: '一般',
      dimensions: { activity: 60, community: 58, growth: 45, sustainability: 64, influence: 66 },
    }),
    review: 'Rust 工具，走势持平。',
  }),
];

test('safeExternalUrl normalizes web links and rejects unsafe schemes', () => {
  assert.equal(safeExternalUrl('https://example.com/docs'), 'https://example.com/docs');
  assert.equal(safeExternalUrl('HTTP://Example.com'), 'HTTP://Example.com');
  assert.equal(safeExternalUrl('example.com/docs'), 'https://example.com/docs');
  assert.equal(safeExternalUrl('  www.example.org  '), 'https://www.example.org');
  assert.equal(safeExternalUrl('javascript:alert(1)'), null);
  assert.equal(safeExternalUrl('//evil.example/path'), null);
  assert.equal(safeExternalUrl('ftp://example.com/file'), null);
  assert.equal(safeExternalUrl('not a url'), null);
  assert.equal(safeExternalUrl(''), null);
  assert.equal(safeExternalUrl(null), null);
  assert.equal(safeExternalUrl(undefined), null);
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

test('filterRepos searches name, description, review, summary, domain label and tags', () => {
  const names = (query: string) => filterRepos(repos, { query }).map((r) => r.full_name);
  assert.deepEqual(names('AGENT'), ['alpha/agent-kit']);
  assert.deepEqual(names('visual studio'), ['gamma/legacy-editor']);
  assert.deepEqual(names('RUST'), ['epsilon/rust-tool']);
  assert.deepEqual(names('基础设施'), ['delta/legacy-service']);
  assert.deepEqual(names('cli'), ['beta/python-cli', 'epsilon/rust-tool']);
  assert.deepEqual(names('数据库'), ['beta/python-cli']);
  assert.deepEqual(names('无法计算健康分'), ['beta/python-cli']);
  assert.deepEqual(names('does-not-exist'), []);
});

test('filterRepos filters by domain, language, segment and local favorites', () => {
  const names = (filters: Parameters<typeof filterRepos>[1]) =>
    filterRepos(repos, filters).map((r) => r.full_name);
  assert.deepEqual(names({ segment: 'radar' }), ['alpha/agent-kit', 'beta/python-cli', 'epsilon/rust-tool']);
  assert.deepEqual(names({ segment: 'legacy' }), ['gamma/legacy-editor', 'delta/legacy-service']);
  assert.deepEqual(names({ segment: 'high-score' }), ['alpha/agent-kit', 'delta/legacy-service']);
  assert.deepEqual(names({ domain: 'ai' }), ['alpha/agent-kit']);
  assert.deepEqual(names({ domain: 'tools' }), ['gamma/legacy-editor', 'epsilon/rust-tool']);
  assert.deepEqual(names({ language: 'typescript' }), ['alpha/agent-kit', 'gamma/legacy-editor']);
  assert.deepEqual(names({ language: 'Kotlin' }), []);
  assert.deepEqual(
    names({ favoritesOnly: true, favorites: new Set(['beta/python-cli', 'delta/legacy-service']) }),
    ['beta/python-cli', 'delta/legacy-service'],
  );
  assert.deepEqual(
    names({
      domain: 'database',
      favoritesOnly: true,
      favorites: new Set(['beta/python-cli', 'delta/legacy-service']),
    }),
    ['beta/python-cli'],
  );
  assert.deepEqual(names({ favoritesOnly: true }), []);
});

test('sortRepos handles health, openrank, activity and growth with nulls last', () => {
  assert.deepEqual(sortRepos(repos, 'health').map((r) => r.full_name), [
    'alpha/agent-kit',
    'gamma/legacy-editor',
    'epsilon/rust-tool',
    'delta/legacy-service',
    'beta/python-cli',
  ]);
  assert.deepEqual(sortRepos(repos, 'openrank').map((r) => r.full_name), [
    'delta/legacy-service',
    'alpha/agent-kit',
    'gamma/legacy-editor',
    'epsilon/rust-tool',
    'beta/python-cli',
  ]);
  assert.deepEqual(sortRepos(repos, 'activity').map((r) => r.full_name), [
    'gamma/legacy-editor',
    'delta/legacy-service',
    'alpha/agent-kit',
    'epsilon/rust-tool',
    'beta/python-cli',
  ]);
  assert.deepEqual(sortRepos(repos, 'growth').map((r) => r.full_name), [
    'alpha/agent-kit',
    'gamma/legacy-editor',
    'epsilon/rust-tool',
    'delta/legacy-service',
    'beta/python-cli',
  ]);
});

test('filterAndSortRepos combines query, domain, language and sort', () => {
  const result = filterAndSortRepos(repos, {
    domain: 'tools',
    sort: 'health',
  });
  assert.deepEqual(result.map((r) => r.full_name), ['gamma/legacy-editor', 'epsilon/rust-tool']);
  const combined = filterAndSortRepos(repos, {
    query: 'tool',
    sort: 'openrank',
  });
  assert.deepEqual(combined.map((r) => r.full_name), [
    'delta/legacy-service',
    'gamma/legacy-editor',
    'epsilon/rust-tool',
    'beta/python-cli',
  ]);
  const legacy = filterAndSortRepos(repos, { segment: 'legacy', sort: 'openrank' });
  assert.deepEqual(legacy.map((r) => r.full_name), ['delta/legacy-service', 'gamma/legacy-editor']);
});

test('deriveLanguages, deriveDomains and deriveSegmentCounts provide stable options', () => {
  assert.deepEqual(deriveLanguages(repos), [
    { language: 'TypeScript', count: 2 },
    { language: 'Go', count: 1 },
    { language: 'Python', count: 1 },
    { language: 'Rust', count: 1 },
  ]);
  assert.deepEqual(deriveDomains(repos).map((item) => `${item.domain}:${item.count}`), [
    'ai:1',
    'backend:1',
    'database:1',
    'tools:2',
  ]);
  assert.deepEqual(deriveSegmentCounts(repos), {
    radar: 3,
    legacy: 2,
    established: 0,
    'high-score': 2,
  });
});

test('computeTrend handles up/down/flat, unordered series, nulls and insufficient points', () => {
  assert.deepEqual(
    computeTrend([
      metric({ period: '2026-02', openrank: 1200.5 }),
      metric({ period: '2026-01', openrank: 1000.25 }),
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
  assert.equal(
    computeTrend([
      metric({ period: '2026-01', openrank: 100 }),
      metric({ period: '2026-02', openrank: 90.5 }),
    ])?.direction,
    'down',
  );
  assert.equal(
    computeTrend([
      metric({ period: '2026-01', openrank: 50 }),
      metric({ period: '2026-02', openrank: 50 }),
    ])?.direction,
    'flat',
  );
  assert.equal(computeTrend([metric({ period: '2026-01', openrank: 50 })]), null);
  assert.equal(computeTrend([]), null);
  assert.equal(computeTrend(null), null);
  const withNulls = computeTrend([
    metric({ period: '2026-01', openrank: 10 }),
    metric({ period: '2026-02', openrank: null }),
    metric({ period: '2026-03', openrank: 12.345 }),
  ]);
  assert.equal(withNulls?.period, '2026-03');
  assert.equal(withNulls?.previousPeriod, '2026-01');
  assert.equal(withNulls?.delta, 2.35);
});

test('hash routing parses home, repo and compare routes and round-trips names', () => {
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

  assert.deepEqual(parseHashRoute('#/compare?repos=a/b,c/d'), {
    name: 'compare',
    repos: ['a/b', 'c/d'],
  });
  assert.deepEqual(parseHashRoute('#/compare?repos=a/b,bad,,a/b,c/d'), {
    name: 'compare',
    repos: ['a/b', 'c/d'],
  });
  assert.deepEqual(parseHashRoute('#/compare'), { name: 'compare', repos: [] });
  assert.deepEqual(parseCompareRepos('alpha/agent-kit,%20beta/tool'), [
    'alpha/agent-kit',
    'beta/tool',
  ]);
  assert.equal(compareHash(['a/b', 'c/d']), '#/compare?repos=a/b,c/d');
  assert.deepEqual(parseHashRoute(compareHash(['a/b', 'c/d'])), {
    name: 'compare',
    repos: ['a/b', 'c/d'],
  });
});

test('health frontend helpers compute windows, evidence rows, similarity and Markdown reports', () => {
  const stats = windowStats(
    [
      metric({ period: '2026-01', openrank: 100 }),
      metric({ period: '2026-02', openrank: 110 }),
      metric({ period: '2026-03', openrank: 120 }),
      metric({ period: '2026-04', openrank: 130 }),
      metric({ period: '2026-05', openrank: 140 }),
      metric({ period: '2026-06', openrank: 150 }),
    ],
    'openrank',
  );
  assert.equal(stats?.recentAvg, 140);
  assert.equal(stats?.priorAvg, 110);
  assert.equal(stats?.changePct, 27.3);
  assert.equal(formatScore(72.54), '72.5');
  assert.equal(formatScore(null), '—');
  assert.equal(formatSignedPercent(27.3), '+27.3%');
  assert.equal(formatSignedPercent(-12.34), '-12.3%');
  assert.equal(formatSignedPercent(150), '+150%');
  assert.equal(formatSharePercent(0.876), '88%');
  assert.equal(formatSharePercent(null), '—');

  const alpha = repos[0];
  const rows = buildEvidenceRows(alpha);
  assert.ok(rows.some((row) => row.key === 'openrank' && row.latest === '1,200.00'));
  assert.equal(rows.length, 10);
  assert.equal(dimensionBars(alpha.health).length, 5);
  assert.equal(notableRiskCount(alpha.health), 0);
  assert.equal(notableRiskCount(repos[3].health), 2);

  const similar = findSimilarRepos(alpha, repos, 2);
  assert.equal(similar.length, 1);
  assert.equal(similar[0].full_name, 'gamma/legacy-editor');
});

test('detail evidence note renders prior window before recent window in both languages', () => {
  const originalWindow = (globalThis as { window?: unknown }).window;
  const makeStorage = () => {
    const map = new Map<string, string>();
    return {
      getItem: (key: string) => map.get(key) ?? null,
      setItem: (key: string, value: string) => {
        map.set(key, value);
      },
      removeItem: (key: string) => {
        map.delete(key);
      },
    };
  };
  const windowFixture = (prior: number[], recent: number[]): Repo => {
    const periods = ['2024-05', '2024-06', '2024-07', '2024-08', '2024-09', '2024-10'];
    const values = [...prior, ...recent];
    return makeRepo({
      full_name: 'fixture/rank-window',
      openrank: recent[recent.length - 1],
      period: periods[periods.length - 1],
      metrics: periods.map((period, index) => metric({ period, openrank: values[index] })),
    });
  };
  const renderDetail = (fixture: Repo, lang: 'zh' | 'en') => {
    const stub = {
      location: {
        search: `?lang=${lang}`,
        hash: '#/repo/fixture/rank-window',
        href: `http://localhost/?lang=${lang}#/repo/fixture/rank-window`,
        origin: 'http://localhost',
        pathname: '/',
      },
      localStorage: makeStorage(),
      sessionStorage: makeStorage(),
      scrollTo: () => undefined,
      addEventListener: () => undefined,
      removeEventListener: () => undefined,
    };
    (globalThis as { window?: unknown }).window = stub;
    const AppWithProps = App as (
      props: NonNullable<Parameters<typeof App>[0]>,
    ) => ReturnType<typeof App>;
    const html = renderToStaticMarkup(
      createElement(AppWithProps, {
        initialState: {
          route: { name: 'repo', owner: 'fixture', repo: 'rank-window' },
          lang,
          repos: [fixture],
          meta: null,
          insights: null,
          detailRepo: fixture,
        },
      }),
    );
    const notes = Array.from(html.matchAll(/<p class="panel-note">([\s\S]*?)<\/p>/g)).map(
      (match) => match[1].replace(/<!-- -->/g, ''),
    );
    return { html, note: notes.find((text) => text.includes('→')) };
  };
  try {
    const rising = windowFixture([90, 120, 150], [180, 210, 240]);
    const falling = windowFixture([240, 300, 360], [120, 150, 180]);
    const cases = [
      {
        fixture: rising,
        prior: '120.00 (2024-05~2024-07)',
        recent: '210.00 (2024-08~2024-10)',
        expected: '120.00 (2024-05~2024-07) → 210.00 (2024-08~2024-10) · +75.0%',
      },
      {
        fixture: falling,
        prior: '300.00 (2024-05~2024-07)',
        recent: '150.00 (2024-08~2024-10)',
        expected: '300.00 (2024-05~2024-07) → 150.00 (2024-08~2024-10) · -50.0%',
      },
    ];
    for (const lang of ['zh', 'en'] as const) {
      for (const item of cases) {
        const { html, note } = renderDetail(item.fixture, lang);
        assert.ok(note, `${lang} detail window note rendered`);
        assert.match(
          html,
          lang === 'zh' ? /关键指标与证据/ : /Key metrics and evidence/,
          `${lang} detail evidence section localized`,
        );
        const priorIndex = note.indexOf(item.prior);
        const recentIndex = note.indexOf(item.recent);
        assert.ok(priorIndex >= 0, `${lang} shows prior value and range`);
        assert.ok(recentIndex > priorIndex, `${lang} shows recent value and range after prior`);
        assert.equal(note, item.expected);
      }
    }

    const missingPrior = makeRepo({
      full_name: 'fixture/rank-window',
      openrank: 130,
      period: '2024-08',
      metrics: [
        metric({ period: '2024-05', openrank: 100 }),
        metric({ period: '2024-06', openrank: 110 }),
        metric({ period: '2024-07', openrank: 120 }),
        metric({ period: '2024-08', openrank: 130 }),
      ],
    });
    for (const lang of ['zh', 'en'] as const) {
      const { note } = renderDetail(missingPrior, lang);
      assert.equal(note, undefined, `${lang} hides window note when prior window is incomplete`);
    }
  } finally {
    (globalThis as { window?: unknown }).window = originalWindow;
  }
});

test('findSimilarRepos prefers same domain then same language and sorts by health', () => {
  const target = makeRepo({
    full_name: 'x/target',
    domain: 'frontend',
    language: 'TypeScript',
    tags: ['react'],
  });
  const catalog = [
    target,
    makeRepo({ full_name: 'a/same-domain', domain: 'frontend', language: 'Go', health: health({ score: 60 }) }),
    makeRepo({ full_name: 'b/same-lang', domain: 'backend', language: 'TypeScript', health: health({ score: 90 }) }),
    makeRepo({ full_name: 'c/both', domain: 'frontend', language: 'TypeScript', health: health({ score: 50 }) }),
    makeRepo({ full_name: 'd/unrelated', domain: 'mobile', language: 'Dart', health: health({ score: 99 }) }),
  ];
  const similar = findSimilarRepos(target, catalog, 3);
  assert.deepEqual(similar.map((repo) => repo.full_name), [
    'c/both',
    'a/same-domain',
    'b/same-lang',
  ]);
});

test('buildMarkdownReport includes score, dimensions, risk evidence and links', () => {
  const markdown = buildMarkdownReport(repos[3], [repos[0]]);
  assert.match(markdown, /# delta\/legacy-service · 开源项目体检报告/);
  assert.match(markdown, /综合健康分：58\.0 \/ 100/);
  assert.match(markdown, /活跃度 \| 55\.0 \| 25%/);
  assert.match(markdown, /OpenRank 下滑：下降 25%/);
  assert.match(markdown, /alpha\/agent-kit/);
  assert.match(markdown, /https:\/\/github\.com\/delta\/legacy-service/);
  assert.match(markdown, /OpenRank 不等于代码质量/);
});

test('compare helpers enforce 3-item limit, resolve invalid repos and highlight best cells', () => {
  const first = toggleCompareList([], 'alpha/agent-kit');
  assert.deepEqual(first, { list: ['alpha/agent-kit'], added: true, limitReached: false });
  const second = toggleCompareList(first.list, 'beta/python-cli');
  const third = toggleCompareList(second.list, 'gamma/legacy-editor');
  assert.equal(third.list.length, 3);
  const fourth = toggleCompareList(third.list, 'delta/legacy-service');
  assert.deepEqual(fourth, { list: third.list, added: false, limitReached: true });
  const removed = toggleCompareList(third.list, 'beta/python-cli');
  assert.deepEqual(removed, { list: ['alpha/agent-kit', 'gamma/legacy-editor'], added: false, limitReached: false });

  const resolved = resolveCompareRepos(repos, [
    'alpha/agent-kit',
    'missing/repo',
    'beta/python-cli',
    'gamma/legacy-editor',
    'delta/legacy-service',
  ]);
  assert.deepEqual(resolved.found.map((r) => r.full_name), [
    'alpha/agent-kit',
    'beta/python-cli',
    'gamma/legacy-editor',
  ]);
  assert.deepEqual(resolved.missing, ['missing/repo']);
  assert.deepEqual(resolved.overflow, ['delta/legacy-service']);

  assert.deepEqual([...findBestIndices([10, 20, 20, null])], [1, 2]);
  assert.deepEqual([...findBestIndices([5, 0, 3], { lowerIsBetter: true })], [1]);
  assert.deepEqual([...findBestIndices([null, null])], []);

  const conclusion = buildCompareConclusion([repos[0], repos[1], repos[3]]);
  assert.match(conclusion.headline, /alpha\/agent-kit/);
  assert.match(conclusion.headline, /82\.5/);
  assert.ok(conclusion.points.length >= 3);
  const joined = conclusion.points.join('\n');
  assert.match(joined, /综合健康度/);
  assert.match(joined, /分维度领先/);
  assert.match(joined, /怎么选/);
  assert.match(joined, /beta\/python-cli 的 OpenDigger 指标不足/);
  assert.match(joined, /delta\/legacy-service/);

  const partialWithWarning = makeRepo({
    full_name: 'warn/partial-coverage',
    health: health({
      score: 48,
      verdict: 'caution',
      verdictLabel: '需谨慎',
      flags: [
        {
          id: 'missing-metrics',
          severity: 'warn',
          label_zh: '指标覆盖不完整',
          label_en: 'Partial coverage',
          evidence: '可用指标 6/10。',
        },
        {
          id: 'participants-drop',
          severity: 'warn',
          label_zh: '参与者规模收缩',
          label_en: 'Participants dropped',
          evidence: '参与者均值下降 25%。',
        },
      ],
    }),
  });
  const partialConclusion = buildCompareConclusion([repos[0], partialWithWarning]);
  const partialAdvice = partialConclusion.points.join('\n');
  assert.match(partialAdvice, /warn\/partial-coverage 有风险\/预警：参与者规模收缩/);
  assert.doesNotMatch(partialAdvice, /warn\/partial-coverage 有风险\/预警：指标覆盖不完整/);

  const insufficient = buildCompareConclusion([repos[1], makeRepo({ full_name: 'z/none', health: health({ score: null, verdict: 'insufficient', verdictLabel: '数据不足', dimensions: { activity: null, community: null, growth: null, sustainability: null, influence: null } }) })]);
  assert.match(insufficient.headline, /缺少足够/);
  assert.match(insufficient.points[0], /数据覆盖不足/);
  assert.match(buildCompareConclusion([repos[0]]).headline, /至少选择 2 个/);
});

test('compare view separates overflow names from genuinely missing repositories', () => {
  const four = ['astral-sh/uv', 'rails/rails', 'facebook/react', 'vitejs/vite'];
  const splitFour = splitCompareNames(four);
  assert.deepEqual(splitFour.wanted, ['astral-sh/uv', 'rails/rails', 'facebook/react']);
  assert.deepEqual(splitFour.overflow, ['vitejs/vite']);
  const loadedThree = splitFour.wanted.map((full_name) => makeRepo({ full_name }));
  const resolvedFour = resolveCompareRepos(loadedThree, splitFour.wanted);
  assert.deepEqual(resolvedFour.missing, []);
  assert.deepEqual(resolvedFour.overflow, []);
  assert.deepEqual(
    resolveCompareOverflow(splitFour.overflow, resolvedFour.found),
    ['vitejs/vite'],
  );

  for (const names of [four.slice(0, 2), four.slice(0, 3)]) {
    const split = splitCompareNames(names);
    assert.deepEqual(split.wanted, names);
    assert.deepEqual(split.overflow, []);
  }

  const mixed = ['alpha/agent-kit', 'missing/repo', 'beta/python-cli', 'gamma/legacy-editor'];
  const splitMixed = splitCompareNames(mixed);
  assert.deepEqual(splitMixed.wanted, ['alpha/agent-kit', 'missing/repo', 'beta/python-cli']);
  assert.deepEqual(splitMixed.overflow, ['gamma/legacy-editor']);
  const loadedMixed = [makeRepo({ full_name: 'alpha/agent-kit' }), makeRepo({ full_name: 'beta/python-cli' })];
  const resolvedMixed = resolveCompareRepos(loadedMixed, splitMixed.wanted);
  assert.deepEqual(resolvedMixed.missing, ['missing/repo']);
  assert.deepEqual(
    resolveCompareOverflow(splitMixed.overflow, resolvedMixed.found),
    ['gamma/legacy-editor'],
  );

  const splitDuplicates = splitCompareNames([
    'alpha/agent-kit',
    'alpha/agent-kit',
    'beta/python-cli',
    'BETA/python-cli',
    'gamma/legacy-editor',
  ]);
  assert.deepEqual(splitDuplicates.wanted, ['alpha/agent-kit', 'beta/python-cli', 'gamma/legacy-editor']);
  assert.deepEqual(splitDuplicates.overflow, []);

  const aliasCatalog = [
    { full_name: 'alpha/agent-kit', aliases: ['old/agent-kit'] },
    { full_name: 'beta/python-cli' },
    { full_name: 'gamma/legacy-editor' },
    { full_name: 'delta/legacy-service' },
  ];
  for (const names of [
    ['old/agent-kit', 'alpha/agent-kit', 'beta/python-cli', 'gamma/legacy-editor'],
    ['alpha/agent-kit', 'old/agent-kit', 'beta/python-cli', 'gamma/legacy-editor'],
  ]) {
    const splitAlias = splitCompareNames(names, aliasCatalog);
    assert.deepEqual(splitAlias.wanted, [names[0], 'beta/python-cli', 'gamma/legacy-editor']);
    assert.deepEqual(splitAlias.overflow, []);
    const aliasRepo = makeRepo({ full_name: 'alpha/agent-kit', aliases: ['old/agent-kit'] });
    const resolvedAlias = resolveCompareRepos(
      [aliasRepo, makeRepo({ full_name: 'beta/python-cli' }), makeRepo({ full_name: 'gamma/legacy-editor' })],
      splitAlias.wanted,
    );
    assert.deepEqual(
      resolvedAlias.found.map((item) => item.full_name),
      ['alpha/agent-kit', 'beta/python-cli', 'gamma/legacy-editor'],
    );
    assert.deepEqual(resolvedAlias.missing, []);
    assert.deepEqual(
      resolveCompareOverflow(splitAlias.overflow, resolvedAlias.found, aliasCatalog),
      [],
    );
  }

  for (const names of [
    ['alpha/agent-kit', 'old/agent-kit', 'beta/python-cli', 'gamma/legacy-editor', 'delta/legacy-service'],
    ['old/agent-kit', 'alpha/agent-kit', 'beta/python-cli', 'gamma/legacy-editor', 'delta/legacy-service'],
  ]) {
    const splitAliasFive = splitCompareNames(names, aliasCatalog);
    assert.deepEqual(splitAliasFive.wanted, [names[0], 'beta/python-cli', 'gamma/legacy-editor']);
    assert.deepEqual(splitAliasFive.overflow, ['delta/legacy-service']);
    const aliasRepo = makeRepo({ full_name: 'alpha/agent-kit', aliases: ['old/agent-kit'] });
    const resolvedAliasFive = resolveCompareRepos(
      [aliasRepo, makeRepo({ full_name: 'beta/python-cli' }), makeRepo({ full_name: 'gamma/legacy-editor' })],
      splitAliasFive.wanted,
    );
    assert.equal(resolvedAliasFive.found.length, 3);
    assert.deepEqual(resolvedAliasFive.missing, []);
    assert.deepEqual(
      resolveCompareOverflow(splitAliasFive.overflow, resolvedAliasFive.found, aliasCatalog),
      ['delta/legacy-service'],
    );
  }

  const reactAlias = makeRepo({ full_name: 'react/react', aliases: ['facebook/react'] });
  assert.deepEqual(resolveCompareOverflow(['facebook/react'], [reactAlias]), []);
  assert.deepEqual(
    resolveCompareOverflow(
      ['vitejs/vite', 'vitejs/vite'],
      resolvedFour.found,
      [{ full_name: 'vitejs/vite' }],
    ),
    ['vitejs/vite'],
  );

  assert.equal(
    translate('zh', 'compare.missing', { names: 'missing/repo' }),
    '以下项目不在当前数据集中：missing/repo',
  );
  assert.equal(
    translate('zh', 'compare.ignoredOverflow', { names: 'vitejs/vite' }),
    '最多同时对比 3 个项目，已忽略：vitejs/vite',
  );
  assert.equal(
    translate('en', 'compare.missing', { names: 'missing/repo' }),
    'Not in the current dataset: missing/repo',
  );
  assert.equal(
    translate('en', 'compare.ignoredOverflow', { names: 'vitejs/vite' }),
    'Compare at most 3 projects; ignored: vitejs/vite',
  );
});

test('watchlist snapshot computes score/verdict/openrank changes for favorites', () => {
  const snapshot = buildWatchSnapshot(
    [repos[0], repos[3]],
    ['alpha/agent-kit', 'delta/legacy-service'],
    '2026-12-01T00:00:00Z',
  );
  assert.equal(snapshot['alpha/agent-kit'].score, 82.5);
  assert.equal(snapshot['delta/legacy-service'].verdict, 'fair');

  const previous = {
    'alpha/agent-kit': { score: 80, verdict: 'good' as const, openrank: 1200, savedAt: '2026-12-01T00:00:00Z' },
    'delta/legacy-service': { score: 58, verdict: 'fair' as const, openrank: 1500, savedAt: '2026-12-01T00:00:00Z' },
  };
  const changes = computeWatchlistChanges(previous, repos, ['alpha/agent-kit', 'delta/legacy-service']);
  assert.equal(changes.length, 1);
  assert.equal(changes[0].full_name, 'alpha/agent-kit');
  assert.equal(changes[0].scoreDelta, 2.5);
  assert.equal(changes[0].previousVerdict, 'good');
  assert.equal(changes[0].currentVerdict, 'excellent');

  const current = buildWatchSnapshot(repos, ['alpha/agent-kit'], '2026-12-24T00:00:00Z');
  assert.deepEqual(computeWatchlistChanges(current, repos, ['alpha/agent-kit']), []);
  assert.deepEqual(computeWatchlistChanges(null, repos, ['alpha/agent-kit']), []);
});

test('recommendation generator maps risk flags, weak dimensions, verdicts, live signals and forecast', () => {
  const riskyRepo = makeRepo({
    full_name: 'risk/archived-project',
    health: health({
      score: 28,
      verdict: 'caution',
      verdictLabel: '需谨慎',
      dataCoverage: 0.9,
      dimensions: {
        activity: 30,
        community: 28,
        growth: 40,
        sustainability: 32,
        influence: 60,
      },
      flags: [
        {
          id: 'issue-backlog',
          severity: 'risk',
          label_zh: 'Issue 关闭率偏低 / 积压扩大',
          label_en: 'Issue closure rate is low or backlog is growing',
          evidence: '近 3 个月新增 Issue 40 个，关闭 10 个，关闭率 25%。',
        },
        {
          id: 'issue-response-slow',
          severity: 'warn',
          label_zh: 'Issue 响应偏慢',
          label_en: 'Issue response is slow',
          evidence: '7 天内响应率仅 30%。',
        },
        {
          id: 'stale-data',
          severity: 'warn',
          label_zh: 'OpenDigger 数据滞后',
          label_en: 'Stale OpenDigger data',
          evidence: '落后目录最新周期约 4 个月。',
        },
      ],
    }),
    live: liveInfo({
      archived: true,
      license: null,
      openIssues: 240,
      flags: [
        {
          id: 'live-archived',
          severity: 'risk',
          label_zh: '实时信号：仓库已归档',
          label_en: 'Live signal: repository is archived',
          evidence: 'GitHub 实时元数据显示仓库已归档（archived=true）。',
        },
      ],
    }),
    forecast: forecastInfo({ direction: 'falling', changePct: -22.5, confidence: 'medium' }),
  });

  const recs = generateRecommendations(riskyRepo);
  const ids = recs.map((rec) => rec.id);
  assert.ok(ids.includes('live-archived'));
  assert.ok(ids.includes('live-license-missing'));
  assert.ok(ids.includes('flag-issue-backlog'));
  assert.ok(ids.includes('flag-issue-response-slow'));
  assert.ok(ids.includes('flag-stale-data'));
  assert.ok(ids.includes('weak-community'));
  assert.ok(ids.includes('verdict-caution'));
  assert.ok(ids.includes('forecast-falling'));
  assert.equal(recs[0].priority, 'high');
  // Sorted by priority high -> medium -> low.
  const priorityRanks = recs.map((rec) => (rec.priority === 'high' ? 0 : rec.priority === 'medium' ? 1 : 2));
  assert.deepEqual(priorityRanks, [...priorityRanks].sort((a, b) => a - b));
  for (const rec of recs) {
    assert.ok(rec.title_zh.trim().length > 0);
    assert.ok(rec.title_en.trim().length > 0);
    assert.ok(rec.why_zh.trim().length > 0);
    assert.ok(rec.why_en.trim().length > 0);
    assert.ok(rec.steps_zh.length > 0);
    assert.ok(rec.steps_en.length > 0);
    assert.doesNotMatch(rec.why_zh, /undefined|NaN/);
  }
  const archivedRec = recs.find((rec) => rec.id === 'live-archived');
  assert.match(archivedRec?.title_zh ?? '', /归档/);
  const issueRec = recs.find((rec) => rec.id === 'flag-issue-backlog');
  assert.ok(issueRec?.links.some((link) => link.url.includes('/issues')));
  assert.ok(issueRec?.links.some((link) => link.url.includes('good%20first%20issue')));

  const healthyRepo = makeRepo({
    full_name: 'good/healthy-project',
    health: health({
      score: 88,
      verdict: 'excellent',
      verdictLabel: '优秀',
      dimensions: { activity: 90, community: 82, growth: 88, sustainability: 80, influence: 85 },
      flags: [],
    }),
    live: liveInfo(),
    forecast: forecastInfo(),
  });
  const healthyRecs = generateRecommendations(healthyRepo);
  assert.ok(healthyRecs.some((rec) => rec.id === 'verdict-excellent'));
  assert.ok(healthyRecs.some((rec) => rec.id === 'forecast-rising'));
  assert.ok(!healthyRecs.some((rec) => rec.id === 'live-archived'));
  assert.ok(healthyRecs.every((rec) => rec.priority === 'low' || rec.priority === 'medium'));

  const insufficient = makeRepo({
    full_name: 'empty/data-project',
    health: health({
      score: null,
      verdict: 'insufficient',
      verdictLabel: '数据不足',
      confidence: 'insufficient',
      dataCoverage: 0.2,
      dimensions: { activity: null, community: null, growth: null, sustainability: null, influence: null },
      flags: [
        {
          id: 'missing-metrics',
          severity: 'warn',
          label_zh: '数据不足',
          label_en: 'Insufficient metrics',
          evidence: 'OpenDigger 暂无可用指标。',
        },
      ],
    }),
    forecastReason: 'missing_series',
  });
  const insufficientRecs = generateRecommendations(insufficient);
  assert.ok(insufficientRecs.some((rec) => rec.id === 'verdict-insufficient'));
  assert.ok(insufficientRecs.some((rec) => rec.id === 'flag-missing-metrics'));

  const hints = buildAudienceHints(riskyRepo);
  assert.deepEqual(hints.map((hint) => hint.key), ['production', 'learning', 'contribution']);
  assert.match(hints[0].text_zh, /不建议/);
  assert.match(hints[0].text_en, /Not recommended/);
  assert.match(hints[2].text_zh, /维护活跃度低/);
  const healthyHints = buildAudienceHints(healthyRepo);
  assert.match(healthyHints[0].text_zh, /候选/);
  assert.match(healthyHints[1].text_zh, /学习参考/);
});

test('action plan localStorage helpers parse, serialize, toggle and persist per repo', () => {
  assert.deepEqual(parseActionPlan(null), {});
  assert.deepEqual(parseActionPlan('not json'), {});
  assert.deepEqual(parseActionPlan('[1,2]'), {});
  assert.deepEqual(
    parseActionPlan(
      JSON.stringify({
        'Alpha/Repo': ['r1', 'r1', 'r2', 3, ''],
        '': ['ignored'],
        'bad/value': 'not-array',
      }),
    ),
    { 'alpha/repo': ['r1', 'r2'] },
  );

  let state: ActionPlanState = {};
  state = toggleActionPlanItem(state, 'Alpha/Repo', 'r1');
  assert.equal(isActionPlanItemDone(state, 'alpha/repo', 'r1'), true);
  assert.equal(isActionPlanItemDone(state, 'alpha/repo', 'r2'), false);
  state = toggleActionPlanItem(state, 'Alpha/Repo', 'r2');
  assert.deepEqual(state['alpha/repo'], ['r1', 'r2']);
  const afterRemove = toggleActionPlanItem(state, 'Alpha/Repo', 'r1');
  assert.deepEqual(afterRemove['alpha/repo'], ['r2']);
  assert.deepEqual(toggleActionPlanItem(afterRemove, 'alpha/repo', 'r2'), {});
  // Original state is immutable.
  assert.deepEqual(state['alpha/repo'], ['r1', 'r2']);

  const serialized = serializeActionPlan({ 'B/Repo': ['z', 'a'], 'A/Repo': ['x', 'x'] });
  assert.equal(serialized, '{"a/repo":["x"],"b/repo":["a","z"]}');
  const parsed = parseActionPlan(serialized);
  assert.deepEqual(parsed, { 'a/repo': ['x'], 'b/repo': ['a', 'z'] });

  const store = new Map<string, string>();
  const storage = {
    getItem: (key: string) => store.get(key) ?? null,
    setItem: (key: string, value: string) => {
      store.set(key, value);
    },
  };
  saveActionPlan(storage, state);
  assert.equal(store.has(ACTION_PLAN_KEY), true);
  assert.deepEqual(loadActionPlan(storage), state);
  assert.deepEqual(loadActionPlan(null), {});
  assert.deepEqual(loadActionPlan({ getItem: () => { throw new Error('blocked'); }, setItem: () => undefined }), {});
});

test('live status helper and Markdown export include live signals, forecast and action plan', () => {
  const archived = liveInfo({
    archived: true,
    flags: [
      {
        id: 'live-archived',
        severity: 'risk',
        label_zh: '实时信号：仓库已归档',
        label_en: 'Live signal: repository is archived',
        evidence: '已归档。',
      },
    ],
  });
  assert.equal(getLiveStatus(archived)?.key, 'archived');
  assert.equal(getLiveStatus(archived)?.labelZh, '已归档');
  const inactive = liveInfo({ pushedAt: '2024-01-01T00:00:00.000Z' });
  assert.equal(getLiveStatus(inactive)?.key, 'stale');
  assert.equal(getLiveStatus(inactive)?.labelZh, '停更警告');
  assert.equal(getLiveStatus(inactive)?.tone, 'risk');
  const stale = liveInfo({ pushedAt: '2026-05-01T00:00:00.000Z' });
  assert.equal(getLiveStatus(stale)?.key, 'stale');
  assert.equal(getLiveStatus(stale)?.labelZh, '停更警告');
  assert.equal(getLiveStatus(stale)?.tone, 'warn');
  const quiet = liveInfo({ pushedAt: '2026-09-01T00:00:00.000Z' });
  assert.equal(getLiveStatus(quiet)?.key, 'quiet');
  assert.equal(getLiveStatus(quiet)?.labelZh, '近期安静');
  assert.equal(getLiveStatus(quiet)?.tone, 'quiet');
  assert.equal(getLiveStatus(liveInfo())?.key, 'active');
  assert.equal(getLiveStatus(liveInfo())?.labelZh, '近 90 天活跃');
  assert.equal(getLiveStatus(null), null);

  // Forecast lag notice helper (> 3 months triggers callout, <= 3 months returns null).
  assert.equal(monthsLagBetweenPeriodAndIso('2024-10', '2026-12-25T00:00:00.000Z'), 26);
  assert.equal(monthsLagBetweenPeriodAndIso('2026-09', '2026-12-25T00:00:00.000Z'), 3);
  assert.equal(
    buildForecastLagNotice(forecastInfo({ sourcePeriod: '2026-10' }), {
      liveFetchedAt: '2026-12-25T00:00:00.000Z',
    }),
    null,
  );
  const lagNotice = buildForecastLagNotice(forecastInfo({ sourcePeriod: '2024-10' }), {
    liveFetchedAt: '2026-12-25T00:00:00.000Z',
    liveActivity: { status: 'active', daysSincePush: 2, daysSinceRelease: 10, activityScore: 100 },
  });
  assert.ok(lagNotice !== null);
  assert.equal(lagNotice.lagMonths, 26);
  assert.match(lagNotice.messageZh, /2024-10/);
  assert.match(lagNotice.messageZh, /近 90 天 GitHub 实时活跃信号/);
  assert.match(lagNotice.messageZh, /近 90 天活跃/);

  // Guardrail formatting helpers.
  const downgradedHealth = health({
    score: 39,
    rawScore: 52.4,
    historicalScore: 64.5,
    verdict: 'caution',
    verdictLabel: '需谨慎',
    liveActivity: { status: 'archived', daysSincePush: 42, daysSinceRelease: 90, activityScore: 0 },
    liveGuardrail: {
      rule: 'archived',
      capScore: 39,
      capVerdict: 'caution',
      downgraded: true,
      historicalScore: 64.5,
      historicalVerdict: 'fair',
      reason_zh: 'GitHub 实时信号显示仓库已归档（archived=true），结论封顶为「需谨慎」（≤39 分）',
      reason_en: 'Archived',
    },
  });
  assert.equal(hasLiveGuardrailDowngrade(downgradedHealth), true);
  assert.equal(hasLiveGuardrailDowngrade(health()), false);
  assert.match(formatGuardrailNotice(downgradedHealth) ?? '', /64\.5.*39\.0/);

  const repo = makeRepo({
    full_name: 'alpha/agent-kit',
    openrank: 1200,
    period: '2026-02',
    live: liveInfo(),
    forecast: forecastInfo(),
    health: health({
      score: 72,
      rawScore: 57.5,
      historicalScore: 72,
      verdict: 'good',
      verdictLabel: '良好',
      liveActivity: { status: 'active', daysSincePush: 4, daysSinceRelease: 39, activityScore: 100 },
      liveGuardrail: null,
      flags: [
        {
          id: 'issue-backlog',
          severity: 'warn',
          label_zh: 'Issue 关闭率偏低 / 积压扩大',
          label_en: 'Issue backlog',
          evidence: '关闭率 55%。',
        },
      ],
    }),
  });
  const recs = generateRecommendations(repo);
  const firstRec = recs[0];
  const markdown = buildMarkdownReport(repo, [], {
    completedActionIds: new Set([firstRec.id]),
  });
  assert.match(markdown, /## 实时信号 \/ Live signals/);
  assert.match(markdown, /最新 Release：v1\.2\.0/);
  assert.match(markdown, /近 90 天活跃/);
  assert.match(markdown, /实时护栏/);
  assert.match(markdown, /## 趋势预测 \/ Forecast/);
  assert.match(markdown, /锚定最新采样月 2026-02/);
  assert.match(markdown, /## 行动建议 \/ Action plan/);
  assert.match(markdown, /### 适合谁/);
  assert.match(markdown, /- \[x\] \[/);
  assert.ok(markdown.includes(firstRec.title_zh));

  const noForecast = makeRepo({
    full_name: 'empty/no-data',
    live: null,
    forecast: null,
    forecastReason: 'missing_series',
  });
  const markdownNoData = buildMarkdownReport(noForecast);
  assert.match(markdownNoData, /暂不提供预测：missing_series/);
  assert.doesNotMatch(markdownNoData, /## 实时信号/);
});

test('live status omits missing or invalid fetch dates without dangling punctuation', () => {
  const badPunctuation = /— 抓取|fetched —|（）|\(\)|（，|，）|\(,|,\)|抓取，|fetched ,/;

  const valid = getLiveStatus(liveInfo({ archived: true, fetchedAt: '2026-12-25T16:08:47.030Z' }));
  assert.ok(valid);
  assert.equal(valid.detail, 'GitHub 实时信号：仓库已归档（2026-12-25 抓取，实时护栏封顶为需谨慎 ≤39 分）');
  assert.equal(
    valid.detailEn,
    'GitHub live signal: repository is archived (fetched 2026-12-25, live guardrail caps score at Caution ≤39)',
  );

  const summary: LiveSummary = {
    pushedAt: '2024-01-01T00:00:00.000Z',
    archived: true,
    disabled: false,
    license: null,
    topics: [],
    releaseStatus: 'none',
    latestRelease: null,
    liveActivity: { status: 'archived', daysSincePush: null, daysSinceRelease: null, activityScore: 0 },
    flags: [],
  };
  const missing = getLiveStatus(summary);
  assert.ok(missing);
  assert.equal(missing.key, 'archived');
  assert.equal(missing.detail, 'GitHub 实时信号：仓库已归档（实时护栏封顶为需谨慎 ≤39 分）');
  assert.equal(
    missing.detailEn,
    'GitHub live signal: repository is archived (live guardrail caps score at Caution ≤39)',
  );
  assert.doesNotMatch(missing.detail, badPunctuation);
  assert.doesNotMatch(missing.detailEn, badPunctuation);

  for (const fetchedAt of ['', 'not-a-date', '2026-02-30T00:00:00.000Z']) {
    const invalid = getLiveStatus(liveInfo({ archived: true, fetchedAt }));
    assert.ok(invalid);
    assert.equal(invalid.detail, missing.detail);
    assert.equal(invalid.detailEn, missing.detailEn);
  }

  const disabledValid = getLiveStatus(liveInfo({ disabled: true, fetchedAt: '2026-12-25T16:08:47.030Z' }));
  assert.ok(disabledValid);
  assert.equal(disabledValid.key, 'disabled');
  assert.equal(disabledValid.labelZh, '已禁用');
  assert.equal(disabledValid.detail, 'GitHub 实时信号：仓库已禁用（2026-12-25 抓取，实时护栏封顶为需谨慎 ≤39 分）');
  assert.equal(
    disabledValid.detailEn,
    'GitHub live signal: repository is disabled (fetched 2026-12-25, live guardrail caps score at Caution ≤39)',
  );

  const disabledMissing = getLiveStatus({ ...summary, archived: false, disabled: true });
  assert.ok(disabledMissing);
  assert.equal(disabledMissing.key, 'disabled');
  assert.equal(disabledMissing.detail, 'GitHub 实时信号：仓库已禁用（实时护栏封顶为需谨慎 ≤39 分）');
  assert.equal(
    disabledMissing.detailEn,
    'GitHub live signal: repository is disabled (live guardrail caps score at Caution ≤39)',
  );
  assert.doesNotMatch(disabledMissing.detail, badPunctuation);
  assert.doesNotMatch(disabledMissing.detailEn, badPunctuation);

  for (const fetchedAt of ['', 'not-a-date', '2026-02-30T00:00:00.000Z']) {
    const invalid = getLiveStatus(liveInfo({ disabled: true, fetchedAt }));
    assert.ok(invalid);
    assert.equal(invalid.detail, disabledMissing.detail);
    assert.equal(invalid.detailEn, disabledMissing.detailEn);
  }

  // Normal active status keeps existing fetch-relative wording when a valid timestamp is present.
  const active = getLiveStatus(liveInfo({ fetchedAt: '2026-12-24T12:00:00.000Z' }));
  assert.ok(active);
  assert.equal(active.key, 'active');
  assert.match(active.detail, /最近推送于 2026-12-20，距实时抓取 4 天/);
  assert.match(active.detailEn, /last pushed 2026-12-20, 4 days before the live fetch/);

  // Without a valid fetch date, normal status must not fabricate one or show a fetch placeholder.
  for (const fetchedAt of ['', 'not-a-date']) {
    const activeNoFetch = getLiveStatus(
      liveInfo({
        fetchedAt,
        pushedAt: null,
        liveActivity: { status: 'active', daysSincePush: 4, daysSinceRelease: null, activityScore: 98 },
      }),
    );
    assert.ok(activeNoFetch);
    assert.equal(activeNoFetch.key, 'active');
    assert.doesNotMatch(activeNoFetch.detail, /—|抓取/);
    assert.doesNotMatch(activeNoFetch.detailEn, /—|fetched/);
  }
});

test('LiveStatusBadge localizes tooltip detail and labels in EN while keeping ZH', () => {
  const HAN_RE = /[\u3400-\u9fff]/;
  const originalWindow = (globalThis as { window?: unknown }).window;
  function renderBadge(lang: 'en' | 'zh', props: Parameters<typeof LiveStatusBadge>[0]): string {
    const makeStorage = () => {
      const map = new Map<string, string>();
      return {
        getItem: (key: string) => map.get(key) ?? null,
        setItem: (key: string, value: string) => {
          map.set(key, value);
        },
        removeItem: (key: string) => {
          map.delete(key);
        },
      };
    };
    (globalThis as { window?: unknown }).window = {
      location: {
        search: `?lang=${lang}`,
        hash: '',
        href: `http://localhost/?lang=${lang}`,
        origin: 'http://localhost',
        pathname: '/',
      },
      localStorage: makeStorage(),
      sessionStorage: makeStorage(),
      scrollTo: () => undefined,
      addEventListener: () => undefined,
      removeEventListener: () => undefined,
    };
    try {
      return renderToStaticMarkup(
        createElement(I18nProvider, null, createElement(LiveStatusBadge, props)),
      );
    } finally {
      (globalThis as { window?: unknown }).window = originalWindow;
    }
  }

  const archived = liveInfo({ archived: true });
  const stale180 = liveInfo({ pushedAt: '2026-05-01T00:00:00.000Z' });
  const inactive365 = liveInfo({ pushedAt: '2024-01-01T00:00:00.000Z' });
  const quiet = liveInfo({ pushedAt: '2026-09-01T00:00:00.000Z' });
  const active = liveInfo();
  const daysNull = liveInfo({
    pushedAt: null,
    liveActivity: { status: 'stale', daysSincePush: null, daysSinceRelease: null, activityScore: 42 },
  });

  const cases: Array<{
    name: string;
    props: Parameters<typeof LiveStatusBadge>[0];
    enDetail: RegExp;
    enLabel: string;
    zhDetail: RegExp;
  }> = [
    {
      name: 'archived',
      props: { live: archived },
      enDetail: /repository is archived.*live guardrail caps score at Caution ≤39/,
      enLabel: 'Archived',
      zhDetail: /仓库已归档/,
    },
    {
      name: 'stale180',
      props: { live: stale180 },
      enDetail: /no push for ≥180 days.*live guardrail caps score at Fair ≤62/,
      enLabel: 'Stale 180d+',
      zhDetail: /≥180 天未推送/,
    },
    {
      name: 'inactive365',
      props: { live: inactive365 },
      enDetail: /no push for ≥365 days.*live guardrail caps score at Caution ≤45/,
      enLabel: 'Inactive >1y',
      zhDetail: /≥365 天未推送/,
    },
    {
      name: 'quiet',
      props: { live: quiet },
      enDetail: /no push for 91–179 days/,
      enLabel: 'Quiet (91-179d)',
      zhDetail: /91–179 天未推送/,
    },
    {
      name: 'active',
      props: { live: active },
      enDetail: /last pushed 2026-12-20, 4 days before the live fetch \(active in the last 90 days\)/,
      enLabel: 'Active (<=90d)',
      zhDetail: /近 90 天活跃/,
    },
    {
      name: 'days-null',
      props: { live: daysNull },
      enDetail: /GitHub live activity status: Inactivity warning/,
      enLabel: 'Inactivity warning',
      zhDetail: /GitHub 实时活跃状态：停更警告/,
    },
  ];

  for (const item of cases) {
    const en = renderBadge('en', item.props);
    assert.equal(HAN_RE.test(en), false, `EN ${item.name} badge leaked Chinese: ${en}`);
    assert.match(en, item.enDetail, `EN ${item.name} detail`);
    const visibleEn = en.replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&amp;/g, '&');
    assert.ok(visibleEn.includes(item.enLabel), `EN ${item.name} label: ${en}`);
    assert.match(en, /class="live-badge live-badge-/);

    const zh = renderBadge('zh', item.props);
    assert.match(zh, HAN_RE, `ZH ${item.name} badge should show Chinese: ${zh}`);
    assert.match(zh, item.zhDetail, `ZH ${item.name} detail`);
  }

  // days === null must map every status to a human-readable EN label, never the raw enum.
  const statusLabels = [
    'active',
    'quiet',
    'stale',
    'archived',
  ] as const;
  for (const status of statusLabels) {
    const statusWithNullDays = getLiveStatus(
      liveInfo({
        pushedAt: null,
        liveActivity: { status, daysSincePush: null, daysSinceRelease: null, activityScore: 42 },
      }),
    );
    assert.ok(statusWithNullDays);
    assert.notEqual(statusWithNullDays.labelEn, status);
    assert.equal(HAN_RE.test(statusWithNullDays.labelEn), false);
    assert.equal(HAN_RE.test(statusWithNullDays.detailEn), false);
  }
});


test('ForecastBadge localizes confidence enum in tooltip title for ZH and EN', () => {
  const originalWindow = (globalThis as { window?: unknown }).window;
  function renderBadge(lang: 'en' | 'zh'): string {
    const makeStorage = () => {
      const map = new Map<string, string>();
      return {
        getItem: (key: string) => map.get(key) ?? null,
        setItem: (key: string, value: string) => {
          map.set(key, value);
        },
        removeItem: (key: string) => {
          map.delete(key);
        },
      };
    };
    (globalThis as { window?: unknown }).window = {
      location: {
        search: `?lang=${lang}`,
        hash: '',
        href: `http://localhost/?lang=${lang}`,
        origin: 'http://localhost',
        pathname: '/',
      },
      localStorage: makeStorage(),
      sessionStorage: makeStorage(),
      scrollTo: () => undefined,
      addEventListener: () => undefined,
      removeEventListener: () => undefined,
    };
    try {
      return renderToStaticMarkup(
        createElement(
          I18nProvider,
          null,
          createElement(ForecastBadge, { forecast: forecastInfo({ confidence: 'medium' }) }),
        ),
      );
    } finally {
      (globalThis as { window?: unknown }).window = originalWindow;
    }
  }

  const zh = renderBadge('zh');
  assert.match(zh, /title="[^"]*置信度 中[^"]*"/);
  assert.doesNotMatch(zh, /置信度 medium/);

  const en = renderBadge('en');
  assert.match(en, /title="[^"]*confidence Medium[^"]*"/);
  assert.doesNotMatch(en, /confidence medium/);
});

test('client index decoder mirrors index.json and safe shard filenames', () => {
  const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
  const index = JSON.parse(readFileSync(path.join(root, 'public/data/index.json'), 'utf8'));
  assert.equal(index.version, 1);
  assert.equal(index.format, 'compact-arrays');
  const first = decodeIndexEntry(index.repos[0]);
  assert.ok(first);
  assert.ok(first.full_name.includes('/'));
  assert.equal(typeof first.health.score, 'number');
  assert.equal(typeof first.health.summary, 'string');
  assert.ok(first.health.summary.length > 0);
  assert.equal(Array.isArray(first.tags), true);
  assert.equal(first.health.flags.every((flag) => typeof flag.severity === 'string'), true);
  if (first.live) {
    assert.equal(typeof first.live.archived, 'boolean');
    assert.equal(Array.isArray(first.live.topics), true);
  }
  assert.equal(repoShardFilename(first.full_name), `${first.full_name.toLowerCase().replace('/', '__')}.json`);
  assert.equal(decodeIndexEntry({ full_name: 'broken' }), null);
  assert.equal(decodeIndexEntry(null), null);
});

test('#/dev renders immediately without waiting for index.json to finish loading', () => {
  const originalWindow = (globalThis as { window?: unknown }).window;
  const makeStorage = () => {
    const map = new Map<string, string>();
    return {
      getItem: (key: string) => map.get(key) ?? null,
      setItem: (key: string, value: string) => {
        map.set(key, value);
      },
      removeItem: (key: string) => {
        map.delete(key);
      },
    };
  };
  const stub = {
    location: { hash: '#/dev/demo', href: 'http://localhost/#/dev/demo', origin: 'http://localhost', pathname: '/' },
    localStorage: makeStorage(),
    sessionStorage: makeStorage(),
    scrollTo: () => undefined,
    addEventListener: () => undefined,
    removeEventListener: () => undefined,
  };
  (globalThis as { window?: unknown }).window = stub;
  try {
    const markup = renderToStaticMarkup(createElement(App));
    assert.match(markup, /@demo · 开发者侧写/);
    assert.match(markup, /开发者侧写/);
    assert.doesNotMatch(markup, /正在加载静态目录索引/);

    stub.location.hash = '#/';
    const homeMarkup = renderToStaticMarkup(createElement(App));
    assert.match(homeMarkup, /正在加载静态目录索引/);
  } finally {
    (globalThis as { window?: unknown }).window = originalWindow;
  }
});

test('loadRepoShard caches with AbortSignal and does not poison other callers', async () => {
  const originalWindow = (globalThis as { window?: unknown }).window;
  const originalFetch = globalThis.fetch;
  (globalThis as { window?: unknown }).window = {
    location: { href: 'http://localhost/' },
  };
  try {
    clearRepoShardCache();
    let fetchCount = 0;
    globalThis.fetch = (async () => {
      fetchCount += 1;
      return {
        ok: true,
        status: 200,
        json: async () => ({ full_name: 'owner/repo' }),
      } as Response;
    }) as typeof fetch;

    const first = new AbortController();
    const second = new AbortController();
    const a = await loadRepoShard('owner', 'repo', first.signal);
    const b = await loadRepoShard('owner', 'repo', second.signal);
    assert.equal(a.full_name, 'owner/repo');
    assert.equal(b.full_name, 'owner/repo');
    assert.equal(fetchCount, 1);

    clearRepoShardCache();
    fetchCount = 0;
    let resolveFetch: ((value: Response) => void) | undefined;
    globalThis.fetch = (() => {
      fetchCount += 1;
      return new Promise<Response>((resolve) => {
        resolveFetch = resolve;
      });
    }) as typeof fetch;

    const aborted = new AbortController();
    const healthy = new AbortController();
    const pendingAborted = loadRepoShard('owner', 'repo', aborted.signal);
    const pendingHealthy = loadRepoShard('owner', 'repo', healthy.signal);
    aborted.abort();
    await assert.rejects(
      pendingAborted,
      (error: unknown) => error instanceof DOMException && error.name === 'AbortError',
    );
    assert.ok(resolveFetch);
    resolveFetch({
      ok: true,
      status: 200,
      json: async () => ({ full_name: 'owner/repo' }),
    } as Response);
    const recovered = await pendingHealthy;
    assert.equal(recovered.full_name, 'owner/repo');
    assert.equal(fetchCount, 1);

    const alreadyAborted = new AbortController();
    alreadyAborted.abort();
    await assert.rejects(
      loadRepoShard('owner', 'repo', alreadyAborted.signal),
      (error: unknown) => error instanceof DOMException && error.name === 'AbortError',
    );
    assert.equal(fetchCount, 1);
  } finally {
    globalThis.fetch = originalFetch;
    clearRepoShardCache();
    (globalThis as { window?: unknown }).window = originalWindow;
  }
});
