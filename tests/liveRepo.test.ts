import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import {
  applyLiveGuardrail as serverApplyLiveGuardrail,
  calibrateRawScore as serverCalibrateRawScore,
} from '../scripts/lib/health.mjs';
import { repoShardFilename } from '../scripts/lib/shard.mjs';
import { buildMarkdownReport } from '../src/lib/health';
import { generateRecommendations } from '../src/lib/recommendations';
import {
  GithubApiError,
  type FetchLike,
  type StorageLike,
} from '../src/lib/github';
import {
  LIVE_REPO_CACHE_PREFIX,
  OPENDIGGER_ENDPOINTS,
  calibrateRawScore,
  computeClientHealth,
  fetchOpenDiggerMetrics,
  parseRepoInput,
  readLiveRepoCache,
  runLiveRepoCheck,
  scoreFromQuantiles,
  type LiveRepoResult,
} from '../src/lib/liveRepo';
import type { DatasetMeta, Repo } from '../src/types';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const META = JSON.parse(readFileSync(path.join(ROOT, 'public/data/meta.json'), 'utf8')) as DatasetMeta;
const NOW = Date.parse('2026-12-25T00:00:00.000Z');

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

function jsonResponse(body: unknown, status = 200, headers: Record<string, string> = {}): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json', ...headers },
  });
}

function githubRepoPayload(fullName: string, overrides: Record<string, unknown> = {}) {
  const [owner, repo] = fullName.split('/');
  return {
    name: repo,
    full_name: fullName,
    html_url: `https://github.com/${fullName}`,
    description: 'A demo repository for live diagnostics',
    fork: false,
    created_at: '2023-01-02T00:00:00Z',
    updated_at: '2026-12-20T00:00:00Z',
    pushed_at: '2026-12-20T00:00:00Z',
    homepage: 'https://example.com',
    stargazers_count: 1234,
    forks_count: 56,
    open_issues_count: 7,
    language: 'TypeScript',
    topics: ['agent', 'tool'],
    archived: false,
    disabled: false,
    has_issues: true,
    has_projects: true,
    has_wiki: true,
    license: { spdx_id: 'MIT', name: 'MIT License' },
    default_branch: 'main',
    owner: { login: owner },
    ...overrides,
  };
}

function openDiggerPayload(endpoint: string) {
  const months = Array.from({ length: 12 }, (_, index) => {
    const year = 2024 + Math.floor(index / 12);
    const month = String(index + 1).padStart(2, '0');
    return `${year}-${month}`;
  });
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
        ? 40 + index * 2
        : endpoint === 'stars'
          ? 30 + index
          : endpoint === 'participants'
            ? 20 + index
            : endpoint === 'new_contributors'
              ? 3 + (index % 3)
              : endpoint === 'issues_new'
                ? 10
                : endpoint === 'issues_closed'
                  ? 9
                  : 100 + index * 5,
    ]),
  );
}

function mockFetch(
  options: {
    repoStatus?: number;
    repoHeaders?: Record<string, string>;
    releaseStatus?: number;
    openDiggerMode?: 'ok' | '404' | 'cors';
  } = {},
): { fetchImpl: FetchLike; calls: string[] } {
  const calls: string[] = [];
  const fetchImpl: FetchLike = async (input) => {
    calls.push(input);
    if (input === 'https://api.github.com/repos/octo/demo') {
      if (options.repoStatus && options.repoStatus !== 200) {
        return jsonResponse({ message: 'error' }, options.repoStatus, options.repoHeaders ?? {});
      }
      return jsonResponse(githubRepoPayload('octo/demo'));
    }
    if (input === 'https://api.github.com/repos/octo/demo/releases/latest') {
      if (options.releaseStatus && options.releaseStatus !== 200) {
        return jsonResponse({ message: 'Not Found' }, options.releaseStatus);
      }
      return jsonResponse({
        tag_name: 'v1.2.3',
        published_at: '2026-12-01T00:00:00Z',
        html_url: 'https://github.com/octo/demo/releases/tag/v1.2.3',
      });
    }
    if (input.startsWith('https://oss.x-lab.info/open_digger/github/octo/demo/')) {
      if (options.openDiggerMode === '404') return jsonResponse({ message: 'not found' }, 404);
      if (options.openDiggerMode === 'cors') throw new TypeError('Failed to fetch');
      const endpoint = input.split('/').pop()?.replace(/\.json$/, '') ?? '';
      return jsonResponse(openDiggerPayload(endpoint));
    }
    if (input.includes('/repos/') && input.endsWith('/releases/latest')) {
      return jsonResponse({ message: 'Not Found' }, 404);
    }
    return jsonResponse({ message: 'Not Found' }, 404);
  };
  return { fetchImpl, calls };
}

test('parseRepoInput accepts owner/repo, GitHub URLs and rejects unsafe input', () => {
  assert.deepEqual(parseRepoInput('vercel/next.js'), {
    owner: 'vercel',
    repo: 'next.js',
    fullName: 'vercel/next.js',
  });
  assert.deepEqual(parseRepoInput('  https://github.com/vercel/next.js/tree/canary  '), {
    owner: 'vercel',
    repo: 'next.js',
    fullName: 'vercel/next.js',
  });
  assert.deepEqual(parseRepoInput('github.com/owner/repo.git'), {
    owner: 'owner',
    repo: 'repo',
    fullName: 'owner/repo',
  });
  assert.equal(parseRepoInput('just-a-name'), null);
  assert.equal(parseRepoInput('a/b/c'), null);
  assert.equal(parseRepoInput('../evil'), null);
  assert.equal(parseRepoInput('owner/..'), null);
  assert.equal(parseRepoInput('owner/bad repo'), null);
  assert.equal(parseRepoInput(''), null);
});

test('parseRepoInput guards malformed percent-encoding and decodes valid segments', () => {
  assert.equal(parseRepoInput('https://github.com/%E0%A4%A/repo'), null);
  assert.equal(parseRepoInput('https://github.com/owner/%E0%A4%A'), null);
  assert.deepEqual(parseRepoInput('https://github.com/my%2Downer/my%2Erepo'), {
    owner: 'my-owner',
    repo: 'my.repo',
    fullName: 'my-owner/my.repo',
  });
});

test('client quantile interpolation, v1.1 calibration and guardrails match scripts/lib/health.mjs', () => {
  const rawIndex = JSON.parse(readFileSync(path.join(ROOT, 'public/data/index.json'), 'utf8'));
  const sampleName = rawIndex.repos[0].full_name as string;
  const sample = JSON.parse(
    readFileSync(path.join(ROOT, 'public/data/repos', repoShardFilename(sampleName)), 'utf8'),
  ) as Repo;
  const healthModel = META.healthModel!;
  const anchors = healthModel.calibration!.anchors;

  for (const raw of [0, 12.5, 35.89, 52.78, 64.67, 80.7, 100]) {
    assert.equal(
      calibrateRawScore(raw, anchors),
      serverCalibrateRawScore(raw, anchors),
      `calibration mismatch at raw=${raw}`,
    );
  }
  assert.equal(calibrateRawScore(null, anchors), null);
  assert.equal(calibrateRawScore(42, []), 42);

  const quantiles = healthModel.referenceQuantiles!.components.activityLevel;
  assert.equal(scoreFromQuantiles(quantiles[0], quantiles), 0);
  assert.equal(scoreFromQuantiles(quantiles[quantiles.length - 1], quantiles), 100);
  assert.equal(scoreFromQuantiles(quantiles[10], quantiles), 50);
  assert.equal(scoreFromQuantiles(null, quantiles), null);
  assert.ok((scoreFromQuantiles(quantiles[15], quantiles) ?? 0) > 70);

  // Backend rawScore -> calibration -> live guardrail is reproduced exactly by client helpers.
  const clientHealth = computeClientHealth(sample.metrics, sample.live, sample.stars, {
    meta: META,
    latestCatalogPeriod: META.latestPeriod,
  });
  assert.equal(clientHealth.dimensions.activity !== null, true);
  assert.equal(
    calibrateRawScore(clientHealth.rawScore ?? null, anchors),
    clientHealth.historicalScore,
  );
  assert.equal(
    calibrateRawScore(sample.health.rawScore ?? null, anchors),
    sample.health.historicalScore,
  );

  const guardrails = healthModel.liveGuardrails!;
  const guard = serverApplyLiveGuardrail(sample.health.historicalScore ?? null, sample.live, sample.health.liveActivity);
  const clientGuard = computeClientHealth(sample.metrics, sample.live, sample.stars, { meta: META });
  assert.equal(clientGuard.verdict, sample.health.verdict);
  assert.equal(clientGuard.liveGuardrail?.rule ?? null, guard.liveGuardrail?.rule ?? null);
  assert.equal(clientGuard.liveGuardrail?.downgraded ?? false, guard.liveGuardrail?.downgraded ?? false);
  assert.ok(guardrails.archived && guardrails.stale180d);

  // Reference quantiles approximate catalog percentile ranks; the score stays aligned on catalog samples.
  assert.ok(
    Math.abs((clientHealth.rawScore ?? 0) - (sample.health.rawScore ?? 0)) <= 2,
    `rawScore drift too large: client=${clientHealth.rawScore} server=${sample.health.rawScore}`,
  );
  assert.ok(
    Math.abs((clientHealth.score ?? 0) - (sample.health.score ?? 0)) <= 2.5,
    `score drift too large: client=${clientHealth.score} server=${sample.health.score}`,
  );
  assert.equal(clientHealth.verdict, sample.health.verdict);
});

test('runLiveRepoCheck full mode uses <=2 GitHub calls, 10 OpenDigger metrics, forecast, actions and cache', async () => {
  const storage = memoryStorage();
  const { fetchImpl, calls } = mockFetch();
  const result: LiveRepoResult = await runLiveRepoCheck('octo', 'demo', {
    meta: META,
    storage,
    fetchImpl,
    now: () => NOW,
  });
  const githubCalls = calls.filter((url) => url.startsWith('https://api.github.com/'));
  const opendiggerCalls = calls.filter((url) => url.startsWith('https://oss.x-lab.info/'));
  assert.equal(githubCalls.length, 2);
  assert.equal(opendiggerCalls.length, 10);
  assert.deepEqual(
    opendiggerCalls.map((url) => url.split('/').pop()).sort(),
    Object.values(OPENDIGGER_ENDPOINTS).map((name) => `${name}.json`).sort(),
  );
  assert.equal(result.mode, 'full');
  assert.equal(result.opendiggerStatus, 'ok');
  assert.equal(result.cached, false);
  assert.equal(result.repo.full_name, 'octo/demo');
  assert.equal(result.repo.metrics.length, 12);
  assert.equal(typeof result.repo.health.score, 'number');
  assert.notEqual(result.repo.health.verdict, 'insufficient');
  assert.equal(result.repo.live?.liveActivity?.status, 'active');
  assert.equal(result.repo.forecast?.points.length, 6);
  assert.match(result.repo.forecast?.method ?? '', /damped-log-linear/);

  const recs = generateRecommendations(result.repo);
  assert.ok(recs.length > 0);
  assert.ok(recs.every((rec) => rec.title_zh && rec.title_en && rec.steps_zh.length > 0 && rec.steps_en.length > 0));
  const markdown = buildMarkdownReport(result.repo);
  assert.match(markdown, /octo\/demo · 开源项目体检报告/);
  assert.match(markdown, /## 行动建议 \/ Action plan/);
  assert.match(markdown, /## 趋势预测 \/ Forecast/);
  assert.match(markdown, /月度序列 12 期/);

  // 6-hour local cache: second call is served without any network requests.
  const callsBefore = calls.length;
  const cached = await runLiveRepoCheck('octo', 'demo', {
    meta: META,
    storage,
    fetchImpl,
    now: () => NOW + 60_000,
  });
  assert.equal(cached.cached, true);
  assert.equal(cached.mode, 'full');
  assert.equal(calls.length, callsBefore);
  assert.equal(storage.map.size > 0, true);

  // After TTL expiry the network path runs again.
  await runLiveRepoCheck('octo', 'demo', { meta: META, storage, fetchImpl, now: () => NOW + 7 * 60 * 60 * 1000 });
  assert.equal(calls.length, callsBefore + 12);
});

async function seedValidLiveCache(): Promise<{
  storage: ReturnType<typeof memoryStorage>;
  key: string;
  entry: Record<string, unknown>;
}> {
  const storage = memoryStorage();
  const { fetchImpl } = mockFetch();
  await runLiveRepoCheck('octo', 'demo', {
    meta: META,
    storage,
    fetchImpl,
    now: () => NOW,
  });
  const key = `${LIVE_REPO_CACHE_PREFIX}octo/demo`;
  const raw = storage.map.get(key);
  assert.ok(raw, 'seeded live cache entry');
  return { storage, key, entry: JSON.parse(raw) as Record<string, unknown> };
}

test('readLiveRepoCache rejects malformed cached result and removes corrupted key', () => {
  const storage = memoryStorage();
  const key = `${LIVE_REPO_CACHE_PREFIX}octo/demo`;
  storage.setItem(
    key,
    JSON.stringify({ version: 1, cachedAt: '2026-12-25T00:00:00.000Z', result: {} }),
  );
  assert.equal(readLiveRepoCache(storage, 'octo/demo', NOW + 1000), null);
  assert.equal(storage.map.has(key), false);
});

test('readLiveRepoCache rejects wrong cache version and removes the entry', async () => {
  const { storage, key, entry } = await seedValidLiveCache();
  storage.setItem(key, JSON.stringify({ ...entry, version: 2 }));
  assert.equal(readLiveRepoCache(storage, 'octo/demo', NOW + 1000), null);
  assert.equal(storage.map.has(key), false);
});

test('readLiveRepoCache rejects invalid cachedAt and removes the entry', async () => {
  const { storage, key, entry } = await seedValidLiveCache();
  storage.setItem(key, JSON.stringify({ ...entry, cachedAt: 'not-a-timestamp' }));
  assert.equal(readLiveRepoCache(storage, 'octo/demo', NOW + 1000), null);
  assert.equal(storage.map.has(key), false);
});

test('readLiveRepoCache rejects unparseable JSON and removes the entry', () => {
  const storage = memoryStorage();
  const key = `${LIVE_REPO_CACHE_PREFIX}octo/demo`;
  storage.setItem(key, '{not json');
  assert.equal(readLiveRepoCache(storage, 'octo/demo', NOW + 1000), null);
  assert.equal(storage.map.has(key), false);
});

test('runLiveRepoCheck falls back to network when cached result is malformed', async () => {
  const storage = memoryStorage();
  const key = `${LIVE_REPO_CACHE_PREFIX}octo/demo`;
  storage.setItem(
    key,
    JSON.stringify({
      version: 1,
      cachedAt: '2026-12-25T00:00:00.000Z',
      result: {},
    }),
  );
  const { fetchImpl, calls } = mockFetch();
  const result = await runLiveRepoCheck('octo', 'demo', {
    meta: META,
    storage,
    fetchImpl,
    now: () => NOW + 1000,
  });
  assert.equal(result.repo.full_name, 'octo/demo');
  assert.equal(result.mode, 'full');
  assert.equal(result.cached, false);
  assert.equal(calls.filter((url) => url.startsWith('https://api.github.com/')).length, 2);
  const rewritten = readLiveRepoCache(storage, 'octo/demo', NOW + 2000);
  assert.ok(rewritten);
  assert.equal(rewritten.fresh, true);
  assert.equal(rewritten.result.repo.full_name, 'octo/demo');
});

test('readLiveRepoCache keeps valid cached result fresh', async () => {
  const { storage } = await seedValidLiveCache();
  const cached = readLiveRepoCache(storage, 'octo/demo', NOW + 60_000);
  assert.ok(cached);
  assert.equal(cached.fresh, true);
  assert.equal(cached.ageMs, 60_000);
  assert.equal(cached.result.cached, true);
  assert.equal(cached.result.repo.full_name, 'octo/demo');
  const result = await runLiveRepoCheck('octo', 'demo', {
    meta: META,
    storage,
    fetchImpl: async () => {
      throw new Error('network should not be called for a fresh cached result');
    },
    now: () => NOW + 60_000,
  });
  assert.equal(result.cached, true);
  assert.equal(result.repo.full_name, 'octo/demo');
});

test('OpenDigger 404/CORS degrades gracefully to GitHub live diagnostic mode', async () => {
  for (const mode of ['404', 'cors'] as const) {
    const storage = memoryStorage();
    const { fetchImpl } = mockFetch({ openDiggerMode: mode, releaseStatus: 404 });
    const result = await runLiveRepoCheck('octo', 'demo', {
      meta: META,
      storage,
      fetchImpl,
      now: () => NOW,
    });
    assert.equal(result.mode, 'live-only', `mode for ${mode}`);
    assert.equal(result.opendiggerStatus, 'unavailable');
    assert.match(result.opendiggerMessage, /实时活性诊断|暂不可用/);
    assert.equal(result.repo.health.score, null);
    assert.equal(result.repo.health.verdict, 'insufficient');
    assert.equal(result.repo.forecast, null);
    assert.equal(result.repo.forecastReason, 'missing_series');
    assert.equal(result.repo.metrics.length, 0);
    assert.equal(result.repo.live?.releaseStatus, 'none');
    assert.equal(result.repo.live?.liveActivity?.status, 'active');
    assert.equal(typeof result.repo.live?.liveActivity?.activityScore, 'number');
    assert.equal(result.repo.stars, 1234);
    assert.equal(result.repo.live?.forks, 56);
    assert.equal(result.repo.live?.openIssues, 7);
    assert.equal(result.repo.live?.license, 'MIT');
    assert.deepEqual(result.repo.live?.topics, ['agent', 'tool']);
    assert.ok(result.repo.health.flags.some((flag) => flag.id === 'missing-metrics'));
    assert.ok(result.repo.health.flags.some((flag) => flag.id === 'live-no-release'));
    assert.match(result.repo.health.summary, /实时活性诊断模式/);
    assert.match(result.repo.health.summary, /OpenDigger 历史指标暂不可用/);
    const recs = generateRecommendations(result.repo);
    assert.ok(recs.length > 0);
    const markdown = buildMarkdownReport(result.repo);
    assert.match(markdown, /数据不足/);
    assert.match(markdown, /实时信号/);
  }
});

test('aborted OpenDigger requests propagate AbortError and never write live cache', async () => {
  function abortingFetch(controller: AbortController): FetchLike {
    return async (input) => {
      if (input === 'https://api.github.com/repos/octo/demo') {
        return jsonResponse(githubRepoPayload('octo/demo'));
      }
      if (input === 'https://api.github.com/repos/octo/demo/releases/latest') {
        return jsonResponse({ message: 'Not Found' }, 404);
      }
      if (input.startsWith('https://oss.x-lab.info/open_digger/github/octo/demo/')) {
        // Simulate an in-flight OpenDigger request cancelled mid-check.
        controller.abort();
        throw new DOMException('The operation was aborted.', 'AbortError');
      }
      return jsonResponse({ message: 'Not Found' }, 404);
    };
  }

  const metricsController = new AbortController();
  await assert.rejects(
    () =>
      fetchOpenDiggerMetrics('octo', 'demo', {
        fetchImpl: abortingFetch(metricsController),
        signal: metricsController.signal,
      }),
    (error: unknown) => error instanceof DOMException && error.name === 'AbortError',
  );

  const storage = memoryStorage();
  const checkController = new AbortController();
  await assert.rejects(
    () =>
      runLiveRepoCheck('octo', 'demo', {
        meta: META,
        storage,
        fetchImpl: abortingFetch(checkController),
        signal: checkController.signal,
        now: () => NOW,
      }),
    (error: unknown) => error instanceof DOMException && error.name === 'AbortError',
  );
  assert.deepEqual(
    [...storage.map.keys()].filter((key) => key.startsWith(LIVE_REPO_CACHE_PREFIX)),
    [],
  );
});

test('GitHub 404 and 403 rate-limit errors are explicit and do not call OpenDigger', async () => {
  const notFoundFetch = mockFetch({ repoStatus: 404 }).fetchImpl;
  await assert.rejects(
    () =>
      runLiveRepoCheck('octo', 'demo', {
        meta: META,
        storage: memoryStorage(),
        fetchImpl: notFoundFetch,
        now: () => NOW,
      }),
    (error: unknown) => {
      assert.ok(error instanceof GithubApiError);
      assert.equal(error.kind, 'not_found');
      assert.equal(error.status, 404);
      assert.match(error.message, /未找到 GitHub 仓库/);
      return true;
    },
  );

  const resetSeconds = Math.floor((NOW + 600_000) / 1000);
  const rateMock = mockFetch({
    repoStatus: 403,
    repoHeaders: {
      'x-ratelimit-remaining': '0',
      'x-ratelimit-limit': '60',
      'x-ratelimit-reset': String(resetSeconds),
    },
  });
  await assert.rejects(
    () =>
      runLiveRepoCheck('octo', 'demo', {
        meta: META,
        storage: memoryStorage(),
        fetchImpl: rateMock.fetchImpl,
        now: () => NOW,
      }),
    (error: unknown) => {
      assert.ok(error instanceof GithubApiError);
      assert.equal(error.kind, 'rate_limit');
      assert.equal(error.status, 403);
      assert.equal(error.rateLimit.remaining, 0);
      assert.equal(error.rateLimit.resetAt, resetSeconds * 1000);
      return true;
    },
  );
  assert.equal(rateMock.calls.filter((url) => url.startsWith('https://api.github.com/')).length, 1);
  assert.equal(rateMock.calls.filter((url) => url.includes('oss.x-lab.info')).length, 0);

  // Release 403 rate limit propagates too (still <=2 GitHub requests).
  const releaseRateLimits = new Set(['https://api.github.com/repos/octo/demo/releases/latest']);
  const releaseFetch: FetchLike = async (input) => {
    if (releaseRateLimits.has(input)) {
      return jsonResponse({ message: 'rate limit' }, 403, {
        'x-ratelimit-remaining': '0',
        'x-ratelimit-reset': String(resetSeconds),
      });
    }
    if (input === 'https://api.github.com/repos/octo/demo') {
      return jsonResponse(githubRepoPayload('octo/demo'));
    }
    return jsonResponse({}, 404);
  };
  await assert.rejects(
    () =>
      runLiveRepoCheck('octo', 'demo', {
        meta: META,
        storage: memoryStorage(),
        fetchImpl: releaseFetch,
        now: () => NOW,
      }),
    (error: unknown) => error instanceof GithubApiError && error.kind === 'rate_limit',
  );
});
