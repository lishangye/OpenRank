import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { GuardrailCallout, VerdictBadge } from '../src/components/Health';
import { TrendChart } from '../src/components/TrendChart';
import { buildCompareConclusion } from '../src/lib/compare';
import {
  analyzeDevProfile,
  buildDevMarkdown,
  buildLearningSuggestions,
} from '../src/lib/devProfile';
import { matchReposForDeveloper } from '../src/lib/devMatch';
import {
  buildEvidenceRows,
  formatHealthSummary,
  localizedConfidenceLabel,
} from '../src/lib/health';
import { decodeIndexEntry } from '../src/lib/data';
import { I18nProvider } from '../src/lib/i18n';
import { LANG_STORAGE_KEY } from '../src/lib/i18n';
import {
  fetchOpenDiggerMetrics,
  LIVE_REPO_CACHE_PREFIX,
  runLiveRepoCheck,
} from '../src/lib/liveRepo';
import { generateRecommendations } from '../src/lib/recommendations';
import { deriveSegmentCounts, deriveVerdictCounts, filterAndSortRepos, filterRepos } from '../src/lib/repos';
import type {
  DatasetMeta,
  HealthInfo,
  LiveInfo,
  Repo,
  RepoMetric,
} from '../src/types';
import type { FetchLike, StorageLike } from '../src/lib/github';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const META = JSON.parse(readFileSync(path.join(ROOT, 'public/data/meta.json'), 'utf8')) as DatasetMeta;
const HAN_RE = /[\u3400-\u9fff]/;
const NOW = Date.parse('2026-12-25T00:00:00.000Z');

function noHan(text: string, label: string): void {
  assert.equal(HAN_RE.test(text), false, `${label} contains Chinese: ${text}`);
}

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
    dimensions: { activity: 70, community: 65, growth: 60, sustainability: 68, influence: 75 },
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
    forks: 10,
    openIssues: 2,
    defaultBranch: 'main',
    license: 'MIT',
    topics: ['ai'],
    homepage: null,
    releaseStatus: 'ok',
    latestRelease: { tag: 'v1.0.0', publishedAt: '2026-11-15T00:00:00.000Z', url: null },
    flags: [],
    ...overrides,
  };
}

function makeRepo(overrides: Partial<Repo> & Pick<Repo, 'full_name'>): Repo {
  const [owner, repo] = overrides.full_name.split('/');
  const metrics = Array.from({ length: 12 }, (_, index) => {
    const month = String(index + 1).padStart(2, '0');
    return metric({
      period: `2024-${month}`,
      openrank: 100 + index * 10,
      stars: 50 + index * 2,
      activity: 80 + index * 3,
      attention: 200 + index * 5,
      participants: 20 + index,
      issueResponse7d: 0.8,
      issuesNew: 10,
      issuesClosed: 8,
      changeRequests: 4,
      newContributors: 2,
    });
  });
  return {
    owner,
    repo,
    description: 'demo',
    language: 'TypeScript',
    stars: 1000,
    openrank: 250,
    period: '2024-12',
    tags: ['ai'],
    segments: ['radar'],
    domain: 'ai',
    source: 'curated',
    createdAt: '2023-01-01T00:00:00.000Z',
    pushedAt: '2026-12-20T00:00:00.000Z',
    addedAt: '2024-01-01',
    metrics,
    health: health(),
    live: liveInfo(),
    forecast: null,
    forecastReason: 'missing_series',
    review: '点评',
    reviewSource: 'rule',
    ...overrides,
  };
}

function stubWindow(lang: 'zh' | 'en') {
  const original = (globalThis as { window?: unknown }).window;
  const map = new Map<string, string>();
  map.set(LANG_STORAGE_KEY, lang);
  const storage = {
    getItem: (key: string) => map.get(key) ?? null,
    setItem: (key: string, value: string) => {
      map.set(key, value);
    },
    removeItem: (key: string) => {
      map.delete(key);
    },
  };
  (globalThis as { window?: unknown }).window = {
    location: { hash: '#/', search: '', href: 'http://localhost/', origin: 'http://localhost', pathname: '/' },
    localStorage: storage,
    sessionStorage: storage,
    scrollTo: () => undefined,
    addEventListener: () => undefined,
    removeEventListener: () => undefined,
  };
  return () => {
    (globalThis as { window?: unknown }).window = original;
  };
}

test('EN health summary, verdict badge and evidence rows never render Chinese', () => {
  const repo = makeRepo({
    full_name: 'alpha/agent-kit',
    health: health({
      score: 82.5,
      verdict: 'excellent',
      verdictLabel: '优秀',
      dimensions: { activity: 85, community: 70, growth: 88, sustainability: 78, influence: 90 },
      flags: [
        {
          id: 'issue-backlog',
          severity: 'warn',
          label_zh: 'Issue 积压',
          label_en: 'Issue backlog',
          evidence: '关闭率 30%。',
        },
      ],
    }),
  });
  const summary = formatHealthSummary(repo, 'en');
  noHan(summary, 'EN health summary');
  assert.match(summary, /Overall health score 82\.5/);
  assert.match(summary, /Excellent/);
  assert.match(summary, /Issue backlog/);

  const rows = buildEvidenceRows(repo, 'en');
  const labels = rows.map((row) => row.label);
  assert.ok(labels.includes('GitHub Total Stars'));
  assert.ok(labels.includes('Participants'));
  assert.ok(labels.includes('7d Issue Response Rate'));
  assert.ok(labels.includes('Change Requests'));
  const starsRow = rows.find((row) => row.key === 'github-stars');
  assert.match(starsRow?.recent ?? '', /Monthly Avg/);
  for (const row of rows) {
    noHan(`${row.label} ${row.latest} ${row.recent} ${row.trend}`, `EN evidence row ${row.key}`);
  }

  const restore = stubWindow('en');
  try {
    const markup = renderToStaticMarkup(
      createElement(I18nProvider, null, createElement(VerdictBadge, { verdict: 'good', label: '良好' })),
    );
    noHan(markup, 'EN VerdictBadge');
    assert.match(markup, />Good</);
  } finally {
    restore();
  }
});

test('EN GuardrailCallout keeps a non-empty English reason and clean separator', () => {
  const index = JSON.parse(readFileSync(path.join(ROOT, 'public/data/index.json'), 'utf8'));
  const rawWithGuardrail = index.repos.find((entry: { health?: unknown[] }) => Array.isArray(entry.health?.[11]));
  assert.ok(rawWithGuardrail, 'committed index.json should contain at least one live guardrail entry');
  const decoded = decodeIndexEntry(rawWithGuardrail);
  assert.ok(decoded?.health.liveGuardrail);
  const restore = stubWindow('en');
  try {
    const markup = renderToStaticMarkup(
      createElement(
        I18nProvider,
        null,
        createElement(GuardrailCallout, { health: decoded.health, compact: true }),
      ),
    );
    noHan(markup, 'EN GuardrailCallout markup');
    assert.doesNotMatch(markup, /·\s*<\/p>/);
    assert.match(markup, /(archived|disabled|365\+ days|180\+ days)/);

    const emptyReasonMarkup = renderToStaticMarkup(
      createElement(
        I18nProvider,
        null,
        createElement(GuardrailCallout, {
          health: health({
            score: 62,
            verdict: 'fair',
            verdictLabel: '一般',
            liveGuardrail: {
              rule: 'stale-180d',
              capScore: 62,
              capVerdict: 'fair',
              downgraded: true,
              historicalScore: 68.8,
              historicalVerdict: 'good',
              reason_zh: '中文原因',
              reason_en: '',
            },
          }),
          compact: true,
        }),
      ),
    );
    noHan(emptyReasonMarkup, 'EN GuardrailCallout fallback markup');
    assert.doesNotMatch(emptyReasonMarkup, /·\s*<\/p>/);
    assert.match(emptyReasonMarkup, /No GitHub push for 180\+ days/);
  } finally {
    restore();
  }
});

test('EN TrendChart aria-label is localized and contains zero Chinese', () => {
  const restore = stubWindow('en');
  try {
    const markup = renderToStaticMarkup(
      createElement(
        I18nProvider,
        null,
        createElement(TrendChart, {
          title: 'OpenRank',
          color: '#2563eb',
          points: [
            { period: '2024-01', value: 10 },
            { period: '2024-02', value: 20 },
          ],
          formatValue: (value: number) => String(value),
        }),
      ),
    );
    noHan(markup, 'EN TrendChart markup');
    assert.match(markup, /aria-label="OpenRank monthly trend from 2024-01 to 2024-02"/);
  } finally {
    restore();
  }
});

test('EN recommendations and compare conclusions use English labels and zero Chinese', () => {
  const repo = makeRepo({
    full_name: 'risk/archived-project',
    health: health({
      score: 30,
      verdict: 'caution',
      verdictLabel: '需谨慎',
      dimensions: { activity: 30, community: 28, growth: 40, sustainability: 32, influence: 60 },
      flags: [
        {
          id: 'issue-backlog',
          severity: 'risk',
          label_zh: 'Issue 积压',
          label_en: 'Issue backlog',
          evidence: '关闭率 25%。',
          evidence_en: 'Close rate 25% over the last 3 months.',
        },
      ],
    }),
    live: liveInfo({
      archived: true,
      flags: [
        {
          id: 'live-archived',
          severity: 'risk',
          label_zh: '实时信号：仓库已归档',
          label_en: 'Live signal: repository is archived',
          evidence: '仓库已归档。',
          evidence_en: 'Repository archived (archived=true).',
        },
      ],
    }),
  });
  const recs = generateRecommendations(repo);
  assert.ok(recs.length > 0);
  for (const rec of recs) {
    noHan(rec.title_en, `rec title ${rec.id}`);
    noHan(rec.why_en, `rec why ${rec.id}`);
    for (const step of rec.steps_en) noHan(step, `rec step ${rec.id}`);
    for (const link of rec.links) {
      assert.ok(link.label_en && !HAN_RE.test(link.label_en), `link label ${link.label}`);
    }
  }
  assert.ok(recs.some((rec) => rec.why_en.includes('Close rate 25%')));
  assert.ok(!recs.some((rec) => rec.why_en.includes('关闭率')));

  const other = makeRepo({
    full_name: 'beta/healthy-tool',
    health: health({
      score: 84,
      verdict: 'excellent',
      verdictLabel: '优秀',
      dimensions: { activity: 84, community: 80, growth: 86, sustainability: 82, influence: 88 },
    }),
    live: liveInfo(),
  });
  const conclusion = buildCompareConclusion([repo, other], 'en');
  const text = [conclusion.headline, ...conclusion.points].join('\n');
  noHan(text, 'EN compare conclusion');
  assert.match(text, /Overall health:/);
  assert.match(text, /How to choose:/);
  assert.match(text, /highest overall health score/);
});

test('ZH recommendations map confidence enums to Chinese and avoid raw Why prefix', () => {
  const repo = makeRepo({
    full_name: 'good/healthy-project',
    health: health({
      score: 88,
      verdict: 'excellent',
      verdictLabel: '优秀',
      confidence: 'medium',
      dimensions: { activity: 90, community: 82, growth: 88, sustainability: 80, influence: 85 },
    }),
    live: liveInfo(),
    forecast: {
      horizonMonths: 6,
      method: 'damped-log-linear-trend',
      sourcePeriod: '2024-12',
      sourceValue: 250,
      points: [
        { month: '2025-01', openrank: 255 },
        { month: '2025-02', openrank: 260 },
      ],
      direction: 'rising',
      changePct: 4,
      confidence: 'low',
      backtestMape: 5,
      backtestPoints: 6,
      volatilityPct: 5,
      bandPct: 10,
    },
  });
  const recs = generateRecommendations(repo);
  const verdictRec = recs.find((rec) => rec.id === 'verdict-excellent');
  assert.ok(verdictRec);
  assert.match(verdictRec.why_zh, /置信度中/);
  assert.doesNotMatch(verdictRec.why_zh, /\b(high|medium|low|insufficient)\b/);
  const forecastRec = recs.find((rec) => rec.id === 'forecast-rising');
  assert.ok(forecastRec);
  assert.match(forecastRec.why_zh, /置信度低/);
  assert.doesNotMatch(forecastRec.why_zh, /\b(high|medium|low|insufficient)\b/);
  for (const rec of recs) {
    assert.doesNotMatch(rec.why_zh, /Why：/);
    assert.doesNotMatch(rec.why_en, /Why：/);
  }
  assert.equal(localizedConfidenceLabel('high', 'zh'), '高');
  assert.equal(localizedConfidenceLabel('low', 'zh'), '低');
});

test('EN recommendations use localized verdict and confidence labels instead of raw enums', () => {
  const repo = makeRepo({
    full_name: 'good/healthy-project',
    health: health({
      score: 88,
      verdict: 'excellent',
      verdictLabel: '优秀',
      confidence: 'high',
      dimensions: { activity: 90, community: 82, growth: 88, sustainability: 80, influence: 85 },
    }),
    live: liveInfo(),
    forecast: {
      horizonMonths: 6,
      method: 'damped-log-linear-trend',
      sourcePeriod: '2026-02',
      sourceValue: 1200,
      points: [
        { month: '2026-03', openrank: 1230 },
        { month: '2026-04', openrank: 1260 },
      ],
      direction: 'rising',
      changePct: 5,
      confidence: 'low',
      backtestMape: 5,
      backtestPoints: 6,
      volatilityPct: 5,
      bandPct: 10,
    },
  });
  const recs = generateRecommendations(repo);
  const verdictRec = recs.find((rec) => rec.id === 'verdict-excellent');
  assert.ok(verdictRec);
  assert.match(verdictRec.why_en, /\(Excellent, confidence: High\)/);
  assert.doesNotMatch(verdictRec.why_en, /\(excellent, confidence high\)/);
  const forecastRec = recs.find((rec) => rec.id === 'forecast-rising');
  assert.ok(forecastRec);
  assert.match(forecastRec.why_en, /\(confidence: Low\)/);
  assert.doesNotMatch(forecastRec.why_en, /with low confidence/);
  for (const rec of recs) {
    assert.doesNotMatch(rec.why_en, /\b(excellent|good|fair|caution|insufficient)\b\s*,/);
    assert.doesNotMatch(rec.why_en, /confidence (high|medium|low|insufficient)\b/);
  }

  const fairRec = generateRecommendations(
    makeRepo({
      full_name: 'fair/project',
      health: health({ verdict: 'fair', verdictLabel: '一般', confidence: 'medium' }),
    }),
  ).find((rec) => rec.id === 'verdict-fair');
  assert.ok(fairRec);
  assert.match(fairRec.why_en, /\(Fair\)/);
  assert.doesNotMatch(fairRec.why_en, /\(fair\)/);

  const cautionRec = generateRecommendations(
    makeRepo({
      full_name: 'caution/project',
      health: health({ verdict: 'caution', verdictLabel: '需谨慎', confidence: 'low' }),
    }),
  ).find((rec) => rec.id === 'verdict-caution');
  assert.ok(cautionRec);
  assert.match(cautionRec.why_en, /\(Caution\)/);
  assert.doesNotMatch(cautionRec.why_en, /\(caution\)/);
});

test('EN developer narrative, task persona, matches, suggestions and Markdown have zero Chinese', () => {
  const user = {
    id: 1,
    login: 'demo',
    name: 'Demo',
    updatedAt: '2026-12-01T00:00:00Z',
    avatarUrl: 'https://avatars.example/demo.png',
    htmlUrl: 'https://github.com/demo',
    bio: null,
    company: null,
    location: null,
    blog: null,
    followers: 120,
    following: 10,
    publicRepos: 2,
    publicGists: 0,
    createdAt: '2018-01-01T00:00:00Z',
  };
  const repos = [
    {
      id: 1,
      name: 'react-kit',
      fullName: 'demo/react-kit',
      htmlUrl: 'https://github.com/demo/react-kit',
      description: 'React UI kit',
      language: 'TypeScript',
      stars: 500,
      forks: 20,
      openIssues: 5,
      archived: false,
      disabled: false,
      fork: false,
      hasProjects: true,
      hasWiki: true,
      pushedAt: '2026-12-01T00:00:00Z',
      createdAt: '2022-01-01T00:00:00Z',
      updatedAt: '2026-12-01T00:00:00Z',
      homepage: 'https://example.com',
      topics: ['react', 'vite'],
      license: 'MIT',
      hasIssues: true,
      defaultBranch: 'main',
      size: 100,
    },
    {
      id: 2,
      name: 'llm-tools',
      fullName: 'demo/llm-tools',
      htmlUrl: 'https://github.com/demo/llm-tools',
      description: 'LLM agent toolkit',
      language: 'Python',
      stars: 200,
      forks: 5,
      openIssues: 1,
      archived: false,
      disabled: false,
      fork: false,
      hasProjects: true,
      hasWiki: true,
      pushedAt: '2026-11-01T00:00:00Z',
      createdAt: '2023-01-01T00:00:00Z',
      updatedAt: '2026-11-01T00:00:00Z',
      homepage: null,
      topics: ['ai', 'llm'],
      license: 'MIT',
      hasIssues: true,
      defaultBranch: 'main',
      size: 80,
    },
  ];
  const analysis = analyzeDevProfile({ user, repos, truncated: false }, { now: NOW, lang: 'en' });
  const narrativeText = [
    analysis.narrative.primaryRole,
    ...analysis.narrative.roles,
    analysis.narrative.roleEvidence,
    analysis.narrative.narrative,
    analysis.narrative.stage.label,
    analysis.narrative.stage.reason,
    ...analysis.narrative.strengths,
    ...analysis.narrative.cautions,
  ].join('\n');
  noHan(narrativeText, 'EN dev narrative');
  for (const task of analysis.taskPersona) {
    noHan(`${task.title} ${task.evidence} ${task.suggestion}`, `EN task ${task.key}`);
  }
  const catalog = [
    makeRepo({ full_name: 'org/fe-ts', domain: 'frontend', language: 'TypeScript', tags: ['react', 'vite'] }),
    makeRepo({ full_name: 'org/ai-py', domain: 'ai', language: 'Python', tags: ['llm', 'agent'] }),
  ];
  const matches = matchReposForDeveloper(analysis.stats, catalog, { now: NOW, lang: 'en' });
  for (const match of matches) {
    for (const reason of match.reasons) noHan(reason, `EN match reason ${match.repo.full_name}`);
  }
  const suggestions = buildLearningSuggestions(analysis.stats, matches, 'en');
  for (const suggestion of suggestions) noHan(suggestion, 'EN suggestion');
  const markdown = buildDevMarkdown(analysis, matches, suggestions, 'en');
  noHan(markdown, 'EN dev markdown');
});

test('HOME verdict and segment filters combine and tabulate options', () => {
  const alpha = makeRepo({ full_name: 'alpha/a', segments: ['radar', 'high-score'], health: health({ verdict: 'excellent' }) });
  const beta = makeRepo({ full_name: 'beta/b', segments: ['legacy'], health: health({ verdict: 'fair' }) });
  const gamma = makeRepo({ full_name: 'gamma/c', segments: ['radar'], health: health({ verdict: 'excellent' }) });
  const list = [alpha, beta, gamma];
  assert.deepEqual(filterRepos(list, { verdict: 'excellent' }).map((r) => r.full_name), ['alpha/a', 'gamma/c']);
  assert.deepEqual(filterRepos(list, { segment: 'radar' }).map((r) => r.full_name), ['alpha/a', 'gamma/c']);
  assert.deepEqual(
    filterAndSortRepos(list, { verdict: 'excellent', segment: 'radar', sort: 'health' }).map((r) => r.full_name),
    ['alpha/a', 'gamma/c'],
  );
  assert.deepEqual(
    filterRepos(list, { verdict: 'fair', segment: 'radar' }).map((r) => r.full_name),
    [],
  );
  assert.equal(deriveVerdictCounts(list).excellent, 2);
  assert.equal(deriveVerdictCounts(list).fair, 1);
  assert.equal(deriveSegmentCounts(list).radar, 2);
});

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json' },
  });
}

function memoryStorage(): StorageLike & { map: Map<string, string> } {
  const map = new Map<string, string>();
  return {
    map,
    getItem: (key) => map.get(key) ?? null,
    setItem: (key, value) => {
      map.set(key, value);
    },
    removeItem: (key) => {
      map.delete(key);
    },
  };
}

function openDiggerPayload(endpoint: string) {
  const months = Array.from({ length: 12 }, (_, index) => `2024-${String(index + 1).padStart(2, '0')}`);
  if (endpoint === 'issue_response_time') {
    return { avg: {}, levels: Object.fromEntries(months.map((month) => [month, [7, 2, 1, 1]])) };
  }
  return Object.fromEntries(
    months.map((month, index) => [
      month,
      endpoint === 'openrank'
        ? 40 + index * 2
        : endpoint === 'stars'
          ? 30 + index
          : endpoint === 'participants'
            ? 20 + index
            : endpoint === 'new_contributors'
              ? 3
              : endpoint === 'issues_new'
                ? 10
                : endpoint === 'issues_closed'
                  ? 9
                  : 100 + index * 5,
    ]),
  );
}

test('OpenDigger status messages localize to EN and ZH', async () => {
  const okFetch: FetchLike = async (input) => {
    const endpoint = String(input).split('/').pop()?.replace(/\.json$/, '') ?? '';
    return jsonResponse(openDiggerPayload(endpoint));
  };
  const okEn = await fetchOpenDiggerMetrics('octo', 'demo', { fetchImpl: okFetch, lang: 'en' });
  assert.equal(okEn.message, 'OpenDigger 10 historical metrics loaded.');
  const okZh = await fetchOpenDiggerMetrics('octo', 'demo', { fetchImpl: okFetch, lang: 'zh' });
  assert.match(okZh.message, /10 项历史指标已加载/);

  const missingFetch: FetchLike = async () => jsonResponse({ message: 'not found' }, 404);
  const missingEn = await fetchOpenDiggerMetrics('octo', 'demo', { fetchImpl: missingFetch, lang: 'en' });
  assert.match(missingEn.message, /OpenDigger historical metrics unavailable/);
  noHan(missingEn.message, 'EN OpenDigger message');
  assert.equal(missingEn.status, 'unavailable');
});

test('renamed repositories query OpenDigger by canonical current name with original casing and keep one cache key', async () => {
  const storage = memoryStorage();
  const calls: string[] = [];
  const fetchImpl: FetchLike = async (input) => {
    const url = String(input);
    calls.push(url);
    if (url === 'https://api.github.com/repos/antfu/ni') {
      const [owner, repo] = 'Made-In-Common/Ni'.split('/');
      return jsonResponse({
        name: repo,
        full_name: 'Made-In-Common/Ni',
        html_url: 'https://github.com/Made-In-Common/Ni',
        description: 'Node package manager',
        fork: false,
        created_at: '2020-01-01T00:00:00Z',
        updated_at: '2026-12-20T00:00:00Z',
        pushed_at: '2026-12-20T00:00:00Z',
        homepage: null,
        stargazers_count: 0,
        forks_count: 400,
        open_issues_count: 100,
        language: 'TypeScript',
        topics: ['cli'],
        archived: false,
        disabled: false,
        has_issues: true,
        license: { spdx_id: 'MIT' },
        default_branch: 'main',
        owner: { login: owner },
      });
    }
    if (url.endsWith('/releases/latest')) {
      return jsonResponse({ tag_name: 'v1.0.0', published_at: '2026-11-01T00:00:00Z', html_url: null });
    }
    if (url.startsWith('https://oss.open-digger.cn/github/Made-In-Common/Ni/')) {
      const endpoint = url.split('/').pop()?.replace(/\.json$/, '') ?? '';
      return jsonResponse(openDiggerPayload(endpoint));
    }
    if (url.startsWith('https://oss.open-digger.cn/github/antfu/ni/')) {
      return jsonResponse({ message: 'old path must not be queried' }, 500);
    }
    return jsonResponse({ message: 'not found' }, 404);
  };
  const result = await runLiveRepoCheck('antfu', 'ni', {
    meta: META,
    storage,
    fetchImpl,
    now: () => NOW,
    lang: 'en',
  });
  assert.equal(result.mode, 'full');
  assert.equal(result.opendiggerStatus, 'ok');
  assert.equal(result.repo.full_name, 'Made-In-Common/Ni');
  assert.deepEqual(result.repo.aliases, ['antfu/ni']);
  assert.equal(result.repo.stars, 0);
  assert.equal(result.repo.fieldStatus?.totalStars?.status, 'measured');
  assert.ok(result.repo.metrics.length > 0);
  assert.ok(calls.some((url) => url.includes('/Made-In-Common/Ni/openrank.json')));
  assert.equal(calls.some((url) => url.includes('/antfu/ni/openrank.json')), false);
  noHan(result.opendiggerMessage, 'EN live repo message');
  const cacheKeys = [...storage.map.keys()].filter((key) => key.startsWith(LIVE_REPO_CACHE_PREFIX));
  assert.deepEqual(cacheKeys, [`${LIVE_REPO_CACHE_PREFIX}antfu/ni`]);
});
