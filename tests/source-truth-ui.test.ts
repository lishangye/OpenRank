import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { ForecastBadge } from '../src/components/Badges';
import { I18nProvider } from '../src/lib/i18n';
import {
  OPENDIGGER_ENDPOINTS,
  LIVE_REPO_CACHE_PREFIX,
  fetchOpenDiggerMetrics,
  readLiveRepoCache,
  runLiveRepoCheck,
} from '../src/lib/liveRepo';
import {
  applyFreshnessToIndexEntry,
  applyFreshnessToRepo,
  getForecastFreshness,
  getMetricsFreshness,
} from '../src/lib/freshness';
import { buildMarkdownReport, formatHealthSummary } from '../src/lib/health';
import { generateRecommendations } from '../src/lib/recommendations';
import { buildSeoMeta } from '../src/lib/seo';
import { buildSitemapEntries } from '../src/lib/sitemap';
import { RankingsView } from '../src/views/RankingsView';
import { decodeIndexEntry } from '../src/lib/data';
import type { DatasetMeta, ForecastInfo, HealthInfo, IndexRepo, Repo } from '../src/types';
import type { FetchLike, StorageLike } from '../src/lib/github';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const HAN_RE = /[\u3400-\u9fff]/;
const NOW = Date.parse('2026-12-20T00:00:00.000Z');
const META = JSON.parse(readFileSync(path.join(ROOT, 'public/data/meta.json'), 'utf8')) as DatasetMeta;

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

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json' },
  });
}

function months2026() {
  return Array.from({ length: 6 }, (_, index) => `2026-${String(index + 6).padStart(2, '0')}`);
}

function openDiggerPayload(endpoint: string, months = months2026(), base = 40) {
  if (endpoint === 'issue_response_time') {
    return {
      avg: {},
      levels: Object.fromEntries(months.map((month) => [month, [7, 2, 1, 1]])),
    };
  }
  return Object.fromEntries(
    months.map((month, index) => [
      month,
      endpoint === 'openrank'
        ? base + index * 2
        : endpoint === 'stars'
          ? 30
          : endpoint === 'participants'
            ? 20
            : endpoint === 'new_contributors'
              ? 3
              : endpoint === 'issues_new'
                ? 10
                : endpoint === 'issues_closed'
                  ? 9
                  : 100,
    ]),
  );
}

function githubPayload(fullName: string, overrides: Record<string, unknown> = {}) {
  const [owner, repo] = fullName.split('/');
  return {
    name: repo,
    full_name: fullName,
    html_url: `https://github.com/${fullName}`,
    description: 'fixture',
    fork: false,
    created_at: '2023-01-01T00:00:00Z',
    updated_at: '2026-12-01T00:00:00Z',
    pushed_at: '2026-12-01T00:00:00Z',
    stargazers_count: 0,
    forks_count: 0,
    open_issues_count: 0,
    language: 'TypeScript',
    topics: ['ai'],
    archived: false,
    disabled: false,
    has_issues: true,
    license: { spdx_id: 'MIT' },
    default_branch: 'main',
    owner: { login: owner },
    ...overrides,
  };
}

test('OpenDigger client uses official OSS root with original case, preserves zero values and marks missing fields', async () => {
  const urls: string[] = [];
  const fetchImpl: FetchLike = async (input) => {
    const url = String(input);
    urls.push(url);
    const endpoint = url.split('/').pop()?.replace(/\.json$/, '') ?? '';
    if (endpoint === 'openrank') {
      return jsonResponse({ '2026-10': 0, '2026-11': 0 });
    }
    if (endpoint === 'stars') return jsonResponse({ '2026-11': 0 });
    if (endpoint === 'issues_new') return jsonResponse({});
    if (endpoint === 'issues_closed') throw new TypeError('network down');
    return jsonResponse(openDiggerPayload(endpoint));
  };
  const result = await fetchOpenDiggerMetrics('FreeCodeCamp', 'FreeCodeCamp', {
    fetchImpl,
    now: () => NOW,
  });
  assert.equal(result.sourceId, 'open-digger-oss');
  assert.ok(
    urls.every((url) => url.startsWith('https://oss.open-digger.cn/github/FreeCodeCamp/FreeCodeCamp/')),
  );
  assert.equal(result.fieldStatus.openrank.status, 'measured');
  assert.equal(result.fieldStatus.openrank.latestPeriod, '2026-11');
  assert.equal(result.fieldStatus.openrank.missing, false);
  assert.equal(result.fieldStatus.stars.status, 'measured');
  assert.equal(result.fieldStatus.issuesNew.status, 'missing');
  assert.equal(result.fieldStatus.issuesNew.missing, true);
  assert.equal(result.fieldStatus.issuesClosed.missing, true);
  assert.equal(result.fieldStatus.openrank.fetchedAt, new Date(NOW).toISOString());
  const latest = result.metrics[result.metrics.length - 1];
  assert.equal(latest.openrank, 0);
  assert.equal(latest.stars, 0);
  assert.equal(result.status, 'partial');

  // All-empty/404/network failures stay unavailable rather than reusing stale values.
  const empty = await fetchOpenDiggerMetrics('octo', 'none', {
    fetchImpl: async () => jsonResponse({}),
    now: () => NOW,
  });
  assert.equal(empty.status, 'unavailable');
  assert.equal(empty.metrics.length, 0);
  assert.equal(Object.values(empty.fieldStatus).every((field) => field.missing), true);
});

test('live client detects rename casing, real zero stars, expired forecasts and rejects old-source cache', async () => {
  const storage = memoryStorage();
  const calls: string[] = [];
  const fetchImpl: FetchLike = async (input) => {
    const url = String(input);
    calls.push(url);
    if (url === 'https://api.github.com/repos/antfu/ni') {
      return jsonResponse(githubPayload('Made-In-Common/Ni', { stargazers_count: 0 }));
    }
    if (url === 'https://api.github.com/repos/antfu/ni/releases/latest') {
      return jsonResponse({ message: 'none' }, 404);
    }
    if (url.startsWith('https://oss.open-digger.cn/github/Made-In-Common/Ni/')) {
      const endpoint = url.split('/').pop()?.replace(/\.json$/, '') ?? '';
      return jsonResponse(openDiggerPayload(endpoint));
    }
    return jsonResponse({ message: 'unexpected ' + url }, 404);
  };

  const result = await runLiveRepoCheck('antfu', 'ni', {
    meta: META,
    storage,
    fetchImpl,
    now: () => NOW,
    lang: 'en',
  });
  assert.equal(result.repo.full_name, 'Made-In-Common/Ni');
  assert.deepEqual(result.repo.aliases, ['antfu/ni']);
  assert.equal(result.repo.stars, 0);
  assert.equal(result.repo.fieldStatus?.totalStars?.status, 'measured');
  assert.equal(result.repo.fieldStatus?.openrank?.latestPeriod, '2026-11');
  assert.equal(result.repo.forecast?.expired, false);
  assert.equal(result.repo.forecast?.sourceId, 'open-digger-oss');
  assert.equal(result.repo.health.confidence, 'high');
  assert.equal(result.opendiggerStatus, 'ok');
  assert.ok(calls.some((url) => url.includes('/Made-In-Common/Ni/openrank.json')));
  assert.equal(calls.some((url) => url.includes('/antfu/ni/openrank.json')), false);
  assert.equal(calls.some((url) => url.includes('oss.x-lab.info')), false);
  assert.ok(result.repo.health.summary);
  assert.equal(HAN_RE.test(result.repo.health.summary), false);

  const cacheKey = `${LIVE_REPO_CACHE_PREFIX}antfu/ni`;
  assert.ok(storage.map.has(cacheKey));
  const entry = JSON.parse(storage.map.get(cacheKey) as string) as Record<string, unknown>;
  assert.equal(entry.sourceId, 'open-digger-oss');

  // An old-source cache entry (missing/mismatched sourceId) is discarded, never served.
  storage.setItem(cacheKey, JSON.stringify({ ...entry, sourceId: 'old-x-lab-root' }));
  assert.equal(readLiveRepoCache(storage, 'antfu/ni', NOW + 1000), null);
  assert.equal(storage.map.has(cacheKey), false);

  // Expired old cached result is not used as fresh; with an old period it is marked expired.
  const oldPeriodFetch: FetchLike = async (input) => {
    const url = String(input);
    if (url === 'https://api.github.com/repos/octo/demo') {
      return jsonResponse(githubPayload('octo/demo'));
    }
    if (url === 'https://api.github.com/repos/octo/demo/releases/latest') {
      return jsonResponse({ message: 'none' }, 404);
    }
    if (url.startsWith('https://oss.open-digger.cn/github/octo/demo/')) {
      const endpoint = url.split('/').pop()?.replace(/\.json$/, '') ?? '';
      return jsonResponse(openDiggerPayload(endpoint, Array.from({ length: 12 }, (_, i) => `2024-${String(i + 1).padStart(2, '0')}`)));
    }
    return jsonResponse({}, 404);
  };
  const oldResult = await runLiveRepoCheck('octo', 'demo', {
    meta: META,
    storage: memoryStorage(),
    fetchImpl: oldPeriodFetch,
    now: () => NOW,
    lang: 'en',
  });
  assert.equal(oldResult.repo.forecast?.expired, true);
  assert.equal(oldResult.repo.health.confidence, 'low');
  assert.ok(oldResult.repo.health.flags.some((flag) => flag.id === 'sample-expired'));
  assert.equal(HAN_RE.test(oldResult.repo.health.summary), false);
  assert.ok(getForecastFreshness(oldResult.repo.forecast, new Date(NOW).toISOString()).expired);
});

test('live client OpenDigger outage degrades to live-only without old-source fallback', async () => {
  const fetchImpl: FetchLike = async (input) => {
    const url = String(input);
    if (url === 'https://api.github.com/repos/octo/demo') {
      return jsonResponse(githubPayload('octo/demo', { stargazers_count: 0 }));
    }
    if (url === 'https://api.github.com/repos/octo/demo/releases/latest') {
      return jsonResponse({ message: 'none' }, 404);
    }
    if (url.startsWith('https://oss.open-digger.cn/github/octo/demo/')) {
      throw new TypeError('network down');
    }
    return jsonResponse({}, 404);
  };
  const result = await runLiveRepoCheck('octo', 'demo', {
    storage: memoryStorage(),
    fetchImpl,
    now: () => NOW,
  });
  assert.equal(result.mode, 'live-only');
  assert.equal(result.opendiggerStatus, 'unavailable');
  assert.equal(result.repo.metrics.length, 0);
  assert.equal(result.repo.forecast, null);
  assert.equal(result.repo.forecastReason, 'missing_series');
  assert.equal(result.repo.stars, 0);
  assert.ok(result.repo.fieldStatus?.openrank?.missing);
  assert.equal(Object.keys(OPENDIGGER_ENDPOINTS).length, 10);
});

function baseHealth(overrides: Partial<HealthInfo> = {}): HealthInfo {
  return {
    score: 72,
    verdict: 'good',
    verdictLabel: '良好',
    confidence: 'high',
    dataCoverage: 1,
    dimensions: { activity: 70, community: 70, growth: 70, sustainability: 70, influence: 70 },
    flags: [],
    summary: '综合健康分 72.0（良好，置信度高）。',
    ...overrides,
  };
}

function oldRepo(): Repo {
  const metrics = Array.from({ length: 12 }, (_, index) => ({
    period: `2024-${String(index + 1).padStart(2, '0')}`,
    openrank: 10 + index,
    stars: 1,
    activity: 10,
    attention: 10,
    participants: 5,
    issueResponse7d: 0.8,
    issuesNew: 4,
    issuesClosed: 3,
    changeRequests: 1,
    newContributors: 2,
  }));
  return {
    full_name: 'newowner/newname',
    owner: 'newowner',
    repo: 'newname',
    description: 'demo',
    language: 'TypeScript',
    stars: 0,
    openrank: 21,
    period: '2024-12',
    tags: ['ai'],
    segments: ['radar'],
    domain: 'ai',
    source: 'github',
    aliases: ['old/name'],
    createdAt: '2022-01-01T00:00:00Z',
    pushedAt: '2026-12-01T00:00:00Z',
    addedAt: null,
    metrics,
    health: baseHealth(),
    live: null,
    forecast: {
      horizonMonths: 6,
      method: 'damped-log-linear-trend',
      sourcePeriod: '2024-12',
      sourceValue: 21,
      points: [{ month: '2025-06', openrank: 25 }],
      direction: 'rising',
      changePct: 19,
      confidence: 'high',
      backtestMape: 5,
      backtestPoints: 5,
      volatilityPct: 5,
      bandPct: 15,
    },
    forecastReason: null,
    review: '旧点评',
    reviewSource: 'rule',
  };
}

test('expired samples and forecasts are downgraded, hidden from future claims and recommendations', () => {
  const asOf = new Date(NOW).toISOString();
  const fresh = applyFreshnessToRepo(oldRepo(), { asOf });
  assert.equal(fresh.health.confidence, 'low');
  assert.match(fresh.health.summary, /置信度低/);
  assert.doesNotMatch(fresh.health.summary, /置信度高/);
  assert.ok(fresh.health.flags.some((flag) => flag.id === 'sample-expired'));
  assert.equal(fresh.forecast?.expired, true);
  assert.equal(HAN_RE.test(formatHealthSummary(fresh, 'en')), false);
  assert.match(formatHealthSummary(fresh, 'en'), /confidence Low/);

  const recs = generateRecommendations(fresh);
  assert.equal(recs.some((rec) => rec.id === 'forecast-rising' || rec.id === 'forecast-falling'), false);
  const markdown = buildMarkdownReport(fresh);
  assert.match(markdown, /预测已过期/);
  assert.doesNotMatch(markdown, /预测期：/);

  // A future/current forecast stays active and is still recommended.
  const current = applyFreshnessToRepo(
    {
      ...oldRepo(),
      period: '2026-11',
      metrics: months2026().map((period, index) => ({
        ...oldRepo().metrics[0],
        period,
        openrank: 10 + index,
      })),
      forecast: {
        ...oldRepo().forecast!,
        sourcePeriod: '2026-11',
        points: [{ month: '2027-05', openrank: 25 }],
      },
    },
    { asOf },
  );
  assert.equal(current.forecast?.expired, false);
  assert.equal(current.health.confidence, 'high');
  const currentRecs = generateRecommendations(current);
  assert.ok(currentRecs.some((rec) => rec.id === 'forecast-rising'));

  // ForecastBadge never presents expired forecasts as a future projection.
  const renderBadge = (lang: 'zh' | 'en') => {
    const original = (globalThis as { window?: unknown }).window;
    const memory = () => {
      const store = new Map<string, string>();
      return {
        getItem: (key: string) => store.get(key) ?? null,
        setItem: (key: string, value: string) => {
          store.set(key, value);
        },
        removeItem: (key: string) => {
          store.delete(key);
        },
      };
    };
    (globalThis as { window?: unknown }).window = {
      location: { search: `?lang=${lang}`, hash: '', href: `http://localhost/?lang=${lang}`, origin: 'http://localhost', pathname: '/' },
      localStorage: memory(),
      sessionStorage: memory(),
      scrollTo: () => undefined,
      addEventListener: () => undefined,
      removeEventListener: () => undefined,
    };
    try {
      return renderToStaticMarkup(
        createElement(
          I18nProvider,
          null,
          createElement(ForecastBadge, {
            forecast: fresh.forecast as ForecastInfo,
          }),
        ),
      );
    } finally {
      (globalThis as { window?: unknown }).window = original;
    }
  };
  const zh = renderBadge('zh');
  assert.match(zh, /预测已过期/);
  assert.match(zh, /forecast-expired/);
  const en = renderBadge('en');
  assert.match(en, /Forecast expired/);
  assert.equal(HAN_RE.test(en), false);
});

test('index freshness downgrades old public snapshot entries without mutating stored data', () => {
  const rawIndex = JSON.parse(readFileSync(path.join(ROOT, 'public/data/index.json'), 'utf8')) as {
    repos: unknown[];
    generatedAt: string;
  };
  const asOf = new Date(NOW).toISOString();
  assert.ok(getMetricsFreshness('2024-10', asOf).expired);
  const first = rawIndex.repos[0] as Record<string, unknown>;
  assert.equal(Array.isArray(first.health), true);
  const before = JSON.stringify(first);
  const decoded = decodeIndexEntry(first);
  assert.ok(decoded);
  const fresh = applyFreshnessToIndexEntry(decoded, { asOf });
  assert.equal(fresh.health.confidence, 'low');
  assert.equal(fresh.forecast?.expired, true);
  assert.equal(JSON.stringify(first), before);
  assert.equal(HAN_RE.test(formatHealthSummary(fresh as IndexRepo, 'en')), false);
});

test('SEO resolves old renamed aliases to the current canonical page and keeps one sitemap entry', () => {
  const meta: DatasetMeta = { generatedAt: '2026-12-20T00:00:00.000Z', latestPeriod: '2024-10' };
  const repo: IndexRepo = {
    full_name: 'NewOwner/NewName',
    owner: 'NewOwner',
    repo: 'NewName',
    description: 'renamed repo',
    language: 'TypeScript',
    stars: 0,
    openrank: 10,
    period: '2024-10',
    tags: ['ai'],
    segments: ['established'],
    domain: 'ai',
    source: 'curated',
    aliases: ['old/name'],
    createdAt: '2023-01-01T00:00:00.000Z',
    pushedAt: '2026-12-01T00:00:00.000Z',
    health: baseHealth(),
    live: null,
    forecast: null,
  };
  const seo = buildSeoMeta({
    route: { name: 'repo', owner: 'old', repo: 'name' },
    lang: 'en',
    repos: [repo],
    meta,
  });
  assert.equal(seo.indexable, true);
  assert.equal(seo.canonical, 'https://lishangye.github.io/OpenRank/en/repo/newowner/newname/');
  assert.match(seo.title, /NewOwner\/NewName/);
  assert.equal(HAN_RE.test(seo.title), false);
  const entries = buildSitemapEntries([repo], meta);
  assert.equal(entries.length, 10);
  assert.ok(entries.every((entry) => !entry.loc.toLowerCase().includes('/repo/old/name/')));
  assert.equal(new Set(entries.map((entry) => entry.loc)).size, entries.length);
});

test('rankings label expired samples instead of implying current high-confidence data', () => {
  const repo: IndexRepo = {
    full_name: 'a/b',
    owner: 'a',
    repo: 'b',
    description: 'demo',
    language: 'TypeScript',
    stars: 0,
    openrank: 10,
    period: '2024-10',
    tags: ['ai'],
    segments: ['established'],
    domain: 'ai',
    source: 'curated',
    createdAt: null,
    pushedAt: null,
    health: baseHealth(),
    live: null,
    forecast: null,
  };
  const meta: DatasetMeta = { generatedAt: '2026-12-20T00:00:00.000Z', latestPeriod: '2024-10' };
  const original = (globalThis as { window?: unknown }).window;
  (globalThis as { window?: unknown }).window = {
    location: { search: '?lang=zh', hash: '', href: 'http://localhost/?lang=zh', origin: 'http://localhost', pathname: '/' },
    localStorage: { getItem: () => null, setItem: () => undefined, removeItem: () => undefined },
    sessionStorage: { getItem: () => null, setItem: () => undefined, removeItem: () => undefined },
    scrollTo: () => undefined,
    addEventListener: () => undefined,
    removeEventListener: () => undefined,
  };
  try {
    const html = renderToStaticMarkup(
      createElement(
        I18nProvider,
        null,
        createElement(RankingsView, { kind: 'overview', repos: [repo], meta }),
      ),
    );
    assert.match(html, /样本提示/);
    assert.match(html, /过期/);
    assert.match(html, /2024-10/);
  } finally {
    (globalThis as { window?: unknown }).window = original;
  }
});

test('live check preserves latest measured OpenRank outside the 12-month union and rejects invalid/future months', async () => {
  const fetchImpl: FetchLike = async (input) => {
    const url = String(input);
    if (url === 'https://api.github.com/repos/octo/truncated') {
      return jsonResponse(githubPayload('octo/truncated'));
    }
    if (url === 'https://api.github.com/repos/octo/truncated/releases/latest') {
      return jsonResponse({ message: 'none' }, 404);
    }
    if (url.startsWith('https://oss.open-digger.cn/github/octo/truncated/')) {
      const endpoint = url.split('/').pop()?.replace(/\.json$/, '') ?? '';
      if (endpoint === 'openrank') {
        return jsonResponse({
          '2025-09': 96.08,
          '2025-10': 0.54,
          '2026-00': 1,
          '2026-13': 2,
          '2027-01': 3,
        });
      }
      return jsonResponse(openDiggerPayload(endpoint, months2026(), 30));
    }
    return jsonResponse({}, 404);
  };
  const result = await runLiveRepoCheck('octo', 'truncated', {
    meta: META,
    storage: memoryStorage(),
    fetchImpl,
    now: () => NOW,
  });
  assert.equal(result.mode, 'full');
  assert.equal(result.repo.openrank, 0.54);
  assert.equal(result.repo.period, '2025-10');
  assert.equal(result.repo.fieldStatus?.openrank?.latestPeriod, '2025-10');
  assert.equal(result.repo.fieldStatus?.openrank?.status, 'measured');
  assert.ok(result.repo.metrics.some((row) => row.period === '2025-10' && row.openrank === 0.54));
  assert.equal(
    result.repo.metrics.some(
      (row) => row.period === '2026-00' || row.period === '2026-13' || row.period === '2027-01',
    ),
    false,
  );
  assert.notEqual(result.repo.period, '2026-11');
  assert.ok(result.repo.forecast === null || result.repo.forecast.expired === true);
});
