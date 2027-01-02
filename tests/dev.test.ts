import assert from 'node:assert/strict';
import test from 'node:test';
import { classifyDevRepo, DEV_DOMAIN_ORDER } from '../src/lib/devDomain';
import {
  DEV_CACHE_TTL_MS,
  DEV_TOKEN_SESSION_KEY,
  GithubApiError,
  fetchGithubProfile,
  formatGithubErrorMessage,
  formatResetTime,
  isDevCacheEntry,
  normalizeGitHubRepo,
  normalizeGitHubUser,
  normalizeGithubLogin,
  parseRateLimit,
  readDevCache,
  readGithubToken,
  saveGithubToken,
  writeDevCache,
  type FetchLike,
  type GitHubRepo,
  type GitHubUser,
} from '../src/lib/github';
import {
  DEV_DIMENSION_ORDER,
  aggregateGithubProfile,
  analyzeDevProfile,
  buildDevMarkdown,
  buildLearningSuggestions,
  computeDevDimensions,
  inferDevNarrative,
  inferExperienceStage,
  inferTaskPersona,
} from '../src/lib/devProfile';
import { matchReposForDeveloper } from '../src/lib/devMatch';
import { devHash, devShareUrl, parseHashRoute } from '../src/lib/routes';
import type { HealthInfo, LiveInfo, Repo } from '../src/types';

const NOW = '2026-01-01T00:00:00.000Z';
const HAN_RE = /[\u3400-\u9fff]/;

function noHan(text: string, label: string): void {
  assert.equal(HAN_RE.test(text), false, `${label} contains Chinese: ${text}`);
}

function makeUser(overrides: Partial<GitHubUser> = {}): GitHubUser {
  return {
    login: 'demo',
    id: 42,
    avatarUrl: 'https://avatars.githubusercontent.com/u/42',
    htmlUrl: 'https://github.com/demo',
    name: 'Demo Dev',
    company: null,
    blog: null,
    location: null,
    bio: null,
    publicRepos: 3,
    publicGists: 0,
    followers: 10,
    following: 2,
    createdAt: '2020-01-01T00:00:00.000Z',
    updatedAt: '2025-12-20T00:00:00.000Z',
    ...overrides,
  };
}

function ghRepo(overrides: Partial<GitHubRepo> & { fullName: string }): GitHubRepo {
  const { fullName, name: overrideName, ...rest } = overrides;
  const derivedName = fullName.split('/')[1] ?? fullName;
  return {
    id: null,
    htmlUrl: `https://github.com/${fullName}`,
    description: null,
    fork: false,
    createdAt: '2021-01-01T00:00:00.000Z',
    updatedAt: '2025-12-20T00:00:00.000Z',
    pushedAt: '2025-12-20T00:00:00.000Z',
    homepage: null,
    stars: 0,
    forks: 0,
    openIssues: 0,
    language: null,
    topics: [],
    archived: false,
    disabled: false,
    hasIssues: true,
    hasProjects: true,
    hasWiki: true,
    license: null,
    defaultBranch: 'main',
    ...rest,
    fullName,
    name: overrideName ?? derivedName,
  };
}

function health(overrides: Partial<HealthInfo> = {}): HealthInfo {
  return {
    score: 80,
    verdict: 'excellent',
    verdictLabel: '优秀',
    confidence: 'high',
    dataCoverage: 1,
    dimensions: { activity: 80, community: 80, growth: 80, sustainability: 80, influence: 80 },
    flags: [],
    summary: '综合健康分 80.0（优秀）。',
    ...overrides,
  };
}

function live(overrides: Partial<LiveInfo> = {}): LiveInfo {
  return {
    fetchedAt: '2025-12-31T00:00:00.000Z',
    pushedAt: '2025-12-20T00:00:00.000Z',
    updatedAt: '2025-12-20T00:00:00.000Z',
    createdAt: '2021-01-01T00:00:00.000Z',
    archived: false,
    disabled: false,
    forks: 100,
    openIssues: 10,
    defaultBranch: 'main',
    license: 'MIT',
    topics: ['ai'],
    homepage: null,
    releaseStatus: 'ok',
    latestRelease: null,
    flags: [],
    ...overrides,
  };
}

function catalogRepo(
  fullName: string,
  overrides: Partial<Repo> & Pick<Repo, 'domain' | 'language'>,
): Repo {
  const [owner, repo] = fullName.split('/');
  return {
    full_name: fullName,
    owner,
    repo,
    description: `${fullName} description`,
    stars: 1000,
    openrank: 100,
    period: '2024-10',
    tags: [],
    segments: ['radar'],
    source: 'curated',
    createdAt: '2021-01-01T00:00:00.000Z',
    pushedAt: '2025-12-20T00:00:00.000Z',
    addedAt: null,
    metrics: [],
    health: health(),
    live: live(),
    forecast: null,
    forecastReason: null,
    review: 'review',
    reviewSource: 'rule',
    ...overrides,
  };
}

function makeStorage() {
  const map = new Map<string, string>();
  return {
    map,
    getItem: (key: string) => map.get(key) ?? null,
    setItem: (key: string, value: string) => {
      map.set(key, value);
    },
    removeItem: (key: string) => {
      map.delete(key);
    },
  };
}

const richUser = makeUser({ publicRepos: 4, followers: 120 });
const richRepos: GitHubRepo[] = [
  ghRepo({
    fullName: 'demo/react-kit',
    description: 'React UI component kit',
    language: 'TypeScript',
    stars: 100,
    forks: 20,
    openIssues: 5,
    topics: ['react', 'vite'],
    homepage: 'https://example.com',
    license: 'MIT',
    hasIssues: true,
    pushedAt: '2025-12-20T00:00:00.000Z',
  }),
  ghRepo({
    fullName: 'demo/llm-agent',
    description: null,
    language: 'Python',
    stars: 50,
    forks: 5,
    openIssues: 2,
    topics: [],
    homepage: null,
    license: null,
    hasIssues: false,
    pushedAt: '2024-01-01T00:00:00.000Z',
  }),
  ghRepo({
    fullName: 'demo/backend-api',
    description: 'Backend API server in Go',
    language: 'Go',
    stars: 0,
    forks: 0,
    openIssues: 0,
    topics: [],
    archived: true,
    hasIssues: true,
    pushedAt: '2025-11-01T00:00:00.000Z',
  }),
  ghRepo({
    fullName: 'demo/fork-python-lib',
    description: 'Forked Python database library',
    language: 'Python',
    fork: true,
    stars: 500,
    forks: 100,
    openIssues: 50,
    topics: ['sql'],
    license: 'Apache-2.0',
    hasIssues: true,
    pushedAt: '2026-01-01T00:00:00.000Z',
  }),
];

test('dev hash routes round-trip landing and profile usernames', () => {
  assert.deepEqual(parseHashRoute('#/dev'), { name: 'dev', username: null });
  assert.deepEqual(parseHashRoute('#/dev/'), { name: 'dev', username: null });
  assert.deepEqual(parseHashRoute('#/dev/antfu'), { name: 'dev', username: 'antfu' });
  assert.deepEqual(parseHashRoute('#/dev/some-user'), { name: 'dev', username: 'some-user' });
  assert.equal(devHash('antfu'), '#/dev/antfu');
  assert.equal(devHash(''), '#/dev');
  assert.equal(devHash(null), '#/dev');
  assert.deepEqual(parseHashRoute(devHash('antfu')), { name: 'dev', username: 'antfu' });
  assert.deepEqual(parseHashRoute('#/repo/a/b'), { name: 'repo', owner: 'a', repo: 'b' });
});

test('dev share URL preserves active language, base path and encoded username', () => {
  const en = devShareUrl('demo-user', 'en', 'https://lishangye.github.io', '/OpenRank/');
  assert.equal(en, 'https://lishangye.github.io/OpenRank/#/dev/demo-user?lang=en');
  const parsedEn = new URL(en);
  assert.equal(new URLSearchParams(parsedEn.hash.split('?')[1]).get('lang'), 'en');
  assert.deepEqual(parseHashRoute(parsedEn.hash), { name: 'dev', username: 'demo-user' });

  const zhOnLocalizedPath = devShareUrl(
    'demo-user',
    'zh',
    'https://lishangye.github.io',
    '/OpenRank/en/repo/astral-sh/uv/',
  );
  assert.equal(
    zhOnLocalizedPath,
    'https://lishangye.github.io/OpenRank/en/repo/astral-sh/uv/#/dev/demo-user?lang=zh',
  );
  assert.deepEqual(parseHashRoute(new URL(zhOnLocalizedPath).hash), {
    name: 'dev',
    username: 'demo-user',
  });

  const encoded = devShareUrl('demo?user#1', 'en', 'https://lishangye.github.io', '/OpenRank/');
  assert.equal(encoded, 'https://lishangye.github.io/OpenRank/#/dev/demo%3Fuser%231?lang=en');
  assert.deepEqual(parseHashRoute(new URL(encoded).hash), { name: 'dev', username: 'demo?user#1' });

  const legacy = devHash('demo-user');
  assert.equal(legacy, '#/dev/demo-user');
  assert.deepEqual(parseHashRoute(legacy), { name: 'dev', username: 'demo-user' });
});

test('GitHub login, response normalization and rate-limit helpers are safe', () => {
  assert.equal(normalizeGithubLogin(' antfu '), 'antfu');
  assert.equal(normalizeGithubLogin('@sindresorhus'), 'sindresorhus');
  assert.equal(normalizeGithubLogin('A-B'), 'A-B');
  assert.equal(normalizeGithubLogin('bad_user'), null);
  assert.equal(normalizeGithubLogin('a--b'), null);
  assert.equal(normalizeGithubLogin('-abc'), null);
  assert.equal(normalizeGithubLogin('abc-'), null);
  assert.equal(normalizeGithubLogin('a'.repeat(40)), null);
  assert.equal(normalizeGithubLogin(''), null);
  assert.equal(normalizeGithubLogin(null), null);

  const user = normalizeGitHubUser(
    {
      login: 'demo',
      avatar_url: 'https://avatars.githubusercontent.com/demo',
      followers: 12,
      public_repos: 3,
      created_at: '2020-01-01T00:00:00Z',
    },
    'fallback',
  );
  assert.equal(user.login, 'demo');
  assert.equal(user.followers, 12);
  assert.equal(user.htmlUrl, 'https://github.com/demo');
  assert.equal(user.name, null);
  assert.equal(normalizeGitHubUser({}, 'fallback').login, 'fallback');

  const repo = normalizeGitHubRepo({
    name: 'kit',
    full_name: 'demo/kit',
    description: '  React UI  ',
    stargazers_count: 10,
    topics: ['React', 'react', ' vite '],
    license: { spdx_id: 'MIT', name: 'MIT License' },
    has_issues: false,
  });
  assert.ok(repo);
  assert.equal(repo?.fullName, 'demo/kit');
  assert.equal(repo?.description, 'React UI');
  assert.deepEqual(repo?.topics, ['react', 'vite']);
  assert.equal(repo?.license, 'MIT');
  assert.equal(repo?.hasIssues, false);
  assert.equal(normalizeGitHubRepo({ full_name: 'demo/noassert', license: { spdx_id: 'NOASSERTION' } })?.license, null);
  assert.equal(normalizeGitHubRepo(null), null);
  assert.equal(normalizeGitHubRepo({ name: 'only-name' }, 'owner')?.fullName, 'owner/only-name');

  const now = Date.UTC(2026, 0, 1, 0, 0, 0);
  const headers = new Headers({
    'x-ratelimit-reset': String((now + 600_000) / 1000),
    'x-ratelimit-remaining': '0',
    'x-ratelimit-limit': '60',
  });
  const parsed = parseRateLimit(headers, now);
  assert.equal(parsed.resetAt, now + 600_000);
  assert.equal(parsed.remaining, 0);
  assert.equal(parsed.limit, 60);
  assert.match(formatResetTime(parsed.resetAt, now), /约 10 分钟后/);
  assert.match(formatResetTime(parsed.resetAt, now), /UTC/);
  assert.match(formatResetTime(now - 1000, now), /即将重置/);
  assert.equal(formatResetTime(null, now), '重置时间未知，请稍后重试。');

  const resetEn = formatResetTime(parsed.resetAt, now, 'en');
  assert.match(resetEn, /in about 10 minutes/);
  assert.match(resetEn, /UTC/);
  noHan(resetEn, 'EN formatResetTime minutes');
  const resetSoonEn = formatResetTime(now - 1000, now, 'en');
  assert.match(resetSoonEn, /resetting soon/);
  noHan(resetSoonEn, 'EN formatResetTime soon');
  const resetHoursEn = formatResetTime(now + 90 * 60_000, now, 'en');
  assert.match(resetHoursEn, /in about 1 hour 30 minutes/);
  noHan(resetHoursEn, 'EN formatResetTime hours');
  const resetUnknownEn = formatResetTime(null, now, 'en');
  assert.match(resetUnknownEn, /Reset time unknown/);
  noHan(resetUnknownEn, 'EN formatResetTime unknown');

  const retryHeaders = new Headers({ 'retry-after': '120' });
  const retry = parseRateLimit(retryHeaders, now);
  assert.equal(retry.retryAfterSeconds, 120);
  assert.equal(retry.resetAt, now + 120_000);
});

test('fetchGithubProfile makes at most 3 requests, sends Accept header and maps errors', async () => {
  const calls: Array<{ url: string; headers: Record<string, string> }> = [];
  const makeFetch = (handler: (url: string, headers: Record<string, string>) => Response): FetchLike =>
    async (url, init) => {
      const headers = (init?.headers ?? {}) as Record<string, string>;
      calls.push({ url, headers });
      return handler(url, headers);
    };

  // 2 requests: user + repos page 1.
  const twoCalls = makeFetch((url) => {
    if (url.includes('/repos')) {
      return new Response(JSON.stringify([{ full_name: 'demo/one', name: 'one', fork: false }]), {
        status: 200,
      });
    }
    return new Response(
      JSON.stringify({ login: 'demo', public_repos: 1, followers: 5, created_at: '2020-01-01T00:00:00Z' }),
      { status: 200 },
    );
  });
  const basic = await fetchGithubProfile('demo', { fetchImpl: twoCalls });
  assert.equal(calls.length, 2);
  assert.equal(calls[0].url, 'https://api.github.com/users/demo');
  assert.ok(calls[1].url.includes('/repos?per_page=100&page=1&sort=pushed'));
  assert.equal(calls[0].headers.Accept, 'application/vnd.github+json');
  assert.equal(calls[0].headers.Authorization, undefined);
  assert.equal(basic.user.login, 'demo');
  assert.equal(basic.repos.length, 1);
  assert.equal(basic.truncated, false);

  // Token is only sent in Authorization to api.github.com; 3 requests when page 1 is full.
  calls.length = 0;
  const page = (prefix: string) =>
    Array.from({ length: 100 }, (_, index) => ({
      full_name: `demo/${prefix}-${index}`,
      name: `${prefix}-${index}`,
      fork: false,
    }));
  const threeCalls = makeFetch((url) => {
    if (url.includes('/repos')) {
      if (url.includes('page=2')) return new Response(JSON.stringify(page('p2').slice(0, 30)), { status: 200 });
      return new Response(JSON.stringify(page('p1')), { status: 200 });
    }
    return new Response(JSON.stringify({ login: 'demo', public_repos: 130 }), { status: 200 });
  });
  const full = await fetchGithubProfile('@demo', {
    fetchImpl: threeCalls,
    token: 'secret-token',
  });
  assert.equal(calls.length, 3);
  assert.equal(calls[0].headers.Authorization, 'Bearer secret-token');
  assert.equal(full.repos.length, 130);
  assert.equal(full.truncated, false);

  // Both pages full -> truncated true.
  calls.length = 0;
  const twoHundred = makeFetch((url) => {
    if (url.includes('/repos')) {
      if (url.includes('page=2')) return new Response(JSON.stringify(page('p2')), { status: 200 });
      return new Response(JSON.stringify(page('p1')), { status: 200 });
    }
    return new Response(JSON.stringify({ login: 'demo', public_repos: 250 }), { status: 200 });
  });
  const capped = await fetchGithubProfile('demo', { fetchImpl: twoHundred });
  assert.equal(calls.length, 3);
  assert.equal(capped.repos.length, 200);
  assert.equal(capped.truncated, true);

  // 404 user -> not_found and only one request.
  calls.length = 0;
  const notFound = makeFetch(() => new Response(JSON.stringify({ message: 'Not Found' }), { status: 404 }));
  await assert.rejects(
    () => fetchGithubProfile('missing-user', { fetchImpl: notFound }),
    (error: unknown) => error instanceof GithubApiError && error.kind === 'not_found' && error.status === 404,
  );
  assert.equal(calls.length, 1);

  // 403 rate limit -> rate_limit with reset time.
  calls.length = 0;
  const now = Date.UTC(2026, 0, 1, 0, 0, 0);
  const limited = makeFetch(
    () =>
      new Response(JSON.stringify({ message: 'API rate limit exceeded' }), {
        status: 403,
        headers: {
          'x-ratelimit-reset': String((now + 300_000) / 1000),
          'x-ratelimit-remaining': '0',
          'x-ratelimit-limit': '60',
        },
      }),
  );
  await assert.rejects(
    () => fetchGithubProfile('demo', { fetchImpl: limited, now: () => now }),
    (error: unknown) =>
      error instanceof GithubApiError &&
      error.kind === 'rate_limit' &&
      error.rateLimit.resetAt === now + 300_000 &&
      error.rateLimit.remaining === 0,
  );
  assert.equal(calls.length, 1);

  // Network failure.
  const network: FetchLike = async () => {
    throw new TypeError('fetch failed');
  };
  await assert.rejects(
    () => fetchGithubProfile('demo', { fetchImpl: network }),
    (error: unknown) => error instanceof GithubApiError && error.kind === 'network',
  );

  // Invalid login -> no requests.
  calls.length = 0;
  await assert.rejects(
    () => fetchGithubProfile('bad_user', { fetchImpl: twoCalls }),
    (error: unknown) => error instanceof GithubApiError && error.kind === 'invalid_user',
  );
  assert.equal(calls.length, 0);
});

test('EN GitHub error details localize rate-limit, not-found, network, HTTP and invalid JSON paths', async () => {
  const capture = async (run: () => Promise<unknown>): Promise<GithubApiError> => {
    try {
      await run();
    } catch (error) {
      assert.ok(error instanceof GithubApiError);
      return error;
    }
    assert.fail('expected GithubApiError');
  };
  const now = Date.UTC(2026, 0, 1, 0, 0, 0);
  const rateLimitError = await capture(() =>
    fetchGithubProfile('demo', {
      fetchImpl: async () =>
        new Response(JSON.stringify({ message: 'rate limited' }), {
          status: 403,
          headers: { 'x-ratelimit-remaining': '0', 'x-ratelimit-reset': String((now + 300_000) / 1000) },
        }),
      now: () => now,
    }),
  );
  const notFoundError = await capture(() =>
    fetchGithubProfile('demo', {
      fetchImpl: async () => new Response(JSON.stringify({ message: 'Not Found' }), { status: 404 }),
    }),
  );
  const networkError = await capture(() =>
    fetchGithubProfile('demo', {
      fetchImpl: async () => {
        throw new TypeError('fetch failed');
      },
    }),
  );
  const httpError = await capture(() =>
    fetchGithubProfile('demo', {
      fetchImpl: async () => new Response(JSON.stringify({ message: 'boom' }), { status: 500 }),
    }),
  );
  const invalidJsonError = await capture(() =>
    fetchGithubProfile('demo', {
      fetchImpl: async () => new Response('{not json', { status: 200 }),
    }),
  );
  const malformedShapeError = await capture(() =>
    fetchGithubProfile('demo', {
      fetchImpl: async () => new Response(JSON.stringify({}), { status: 200 }),
    }),
  );

  const details = [
    formatGithubErrorMessage(rateLimitError, 'en'),
    formatGithubErrorMessage(notFoundError, 'en'),
    formatGithubErrorMessage(networkError, 'en'),
    formatGithubErrorMessage(httpError, 'en'),
    formatGithubErrorMessage(invalidJsonError, 'en'),
    formatGithubErrorMessage(malformedShapeError, 'en'),
  ];
  for (const detail of details) noHan(detail, 'EN GitHub error detail');
  assert.match(details[0], /rate limit/i);
  assert.match(details[1], /not found/i);
  assert.match(details[2], /Network request failed/i);
  assert.match(details[3], /HTTP 500/);
  assert.match(details[4], /malformed data/i);
  assert.match(details[5], /malformed data/i);
  assert.match(formatGithubErrorMessage(httpError, 'zh'), /HTTP 500/);
});

test('dev cache and token helpers respect TTL, stale fallback and storage boundaries', () => {
  const storage = makeStorage();
  const payload = {
    user: makeUser({ login: 'antfu' }),
    repos: [ghRepo({ fullName: 'antfu/one' })],
    truncated: false,
  };
  const written = writeDevCache(storage, 'AntFu', payload, Date.parse(NOW));
  assert.ok(written);
  assert.equal(written?.cachedAt, NOW);
  assert.equal(storage.map.has('openrank:dev-cache:antfu'), true);

  const fresh = readDevCache(storage, 'antfu', Date.parse(NOW) + 60 * 60 * 1000);
  assert.equal(fresh?.fresh, true);
  assert.equal(fresh?.entry.user.login, 'antfu');

  const boundary = readDevCache(storage, 'antfu', Date.parse(NOW) + DEV_CACHE_TTL_MS);
  assert.equal(boundary?.fresh, false);
  assert.equal(boundary?.entry.repos.length, 1);

  const expired = readDevCache(storage, 'antfu', Date.parse(NOW) + DEV_CACHE_TTL_MS + 1);
  assert.equal(expired?.fresh, false);
  assert.equal(expired?.ageMs, DEV_CACHE_TTL_MS + 1);

  storage.setItem('openrank:dev-cache:broken', '{not json');
  assert.equal(readDevCache(storage, 'broken'), null);
  storage.setItem('openrank:dev-cache:shape', JSON.stringify({ version: 1, cachedAt: NOW, user: {}, repos: [] }));
  assert.equal(readDevCache(storage, 'shape'), null);
  assert.equal(readDevCache(null, 'antfu'), null);
  assert.equal(writeDevCache(null, 'antfu', payload), null);
  assert.equal(readDevCache(storage, 'missing'), null);

  const brokenStorage = {
    getItem: () => {
      throw new Error('blocked');
    },
    setItem: () => {
      throw new Error('blocked');
    },
    removeItem: () => {
      throw new Error('blocked');
    },
  };
  assert.equal(readDevCache(brokenStorage, 'antfu'), null);
  assert.equal(writeDevCache(brokenStorage, 'antfu', payload), null);

  saveGithubToken(storage, '  ghp_example  ');
  assert.equal(storage.map.get(DEV_TOKEN_SESSION_KEY), 'ghp_example');
  assert.equal(readGithubToken(storage), 'ghp_example');
  saveGithubToken(storage, '');
  assert.equal(readGithubToken(storage), '');
  assert.equal(readGithubToken(brokenStorage), '');
  saveGithubToken(brokenStorage, 'ignored');
});

test('dev cache rejects malformed nested profile data and preserves valid historical entries', () => {
  const storage = makeStorage();
  const payload = {
    user: makeUser({ login: 'demo' }),
    repos: [ghRepo({ fullName: 'demo/lib', topics: ['react'], stars: 12 })],
    truncated: false,
  };
  const written = writeDevCache(storage, 'demo', payload, Date.parse(NOW));
  assert.ok(written);

  // A valid cache entry written by the current version remains readable while fresh and stale.
  const fresh = readDevCache(storage, 'demo', Date.parse(NOW) + 60 * 1000);
  assert.equal(fresh?.fresh, true);
  assert.equal(fresh?.entry.user.login, 'demo');
  assert.deepEqual(fresh?.entry.repos[0], payload.repos[0]);
  const stale = readDevCache(storage, 'demo', Date.parse(NOW) + DEV_CACHE_TTL_MS + 1);
  assert.equal(stale?.fresh, false);
  assert.equal(stale?.entry.repos[0].fullName, 'demo/lib');

  const badEntries: Array<[string, unknown]> = [
    ['null repo', { ...written, repos: [null] }],
    ['primitive repo', { ...written, repos: ['not-a-repo'] }],
    ['repo without identity', { ...written, repos: [{ ...payload.repos[0], fullName: undefined }] }],
    ['repo with non-array topics', { ...written, repos: [{ ...payload.repos[0], topics: 'react' }] }],
    ['repo with non-string topic', { ...written, repos: [{ ...payload.repos[0], topics: [42] }] }],
    ['repo with malformed boolean', { ...written, repos: [{ ...payload.repos[0], fork: 'false' }] }],
    ['repo with malformed number', { ...written, repos: [{ ...payload.repos[0], stars: '12' }] }],
    ['mixed valid and invalid repos', { ...written, repos: [payload.repos[0], {}] }],
    ['malformed user numbers', { ...written, user: { ...payload.user, followers: '10' } }],
    ['user missing fields', { ...written, user: { login: 'demo' } }],
    ['missing truncated flag', { ...written, truncated: undefined }],
  ];

  for (const [label, entry] of badEntries) {
    assert.equal(isDevCacheEntry(entry), false, label);
    storage.setItem('openrank:dev-cache:poison', JSON.stringify(entry));
    assert.equal(readDevCache(storage, 'poison', Date.parse(NOW)), null, label);
  }

  // Poisoned sibling keys do not disturb a valid existing cache entry.
  const stillValid = readDevCache(storage, 'demo', Date.parse(NOW) + 60 * 1000);
  assert.equal(stillValid?.fresh, true);
  assert.equal(stillValid?.entry.repos[0].fullName, 'demo/lib');

  // Valid cached payloads still feed the profile analysis without crashing.
  const analysis = analyzeDevProfile(
    { user: fresh!.entry.user, repos: fresh!.entry.repos, truncated: fresh!.entry.truncated },
    { now: Date.parse(NOW) + 60 * 1000 },
  );
  assert.equal(analysis.stats.login, 'demo');
  assert.equal(analysis.stats.totalRepos, 1);
  assert.equal(analysis.stats.totalStars, 12);
});

test('dev domain classifier mirrors catalog taxonomy deterministically', () => {
  assert.equal(
    classifyDevRepo({ full_name: 'demo/react-ui', description: 'React UI components', language: 'TypeScript', topics: ['react'] }),
    'frontend',
  );
  assert.equal(
    classifyDevRepo({ full_name: 'demo/llm-agent', description: 'LLM agent framework', language: 'Python', topics: ['llm'] }),
    'ai',
  );
  assert.equal(
    classifyDevRepo({ full_name: 'demo/flutter-app', description: 'Flutter mobile app for Android and iOS', language: 'Dart' }),
    'mobile',
  );
  assert.equal(
    classifyDevRepo({ full_name: 'demo/redis-client', description: 'Redis and SQL database toolkit', language: 'Go' }),
    'database',
  );
  assert.equal(
    classifyDevRepo({ full_name: 'demo/k8s-ops', description: 'Kubernetes deployment and monitoring', language: 'Go' }),
    'devops',
  );
  assert.equal(
    classifyDevRepo({ full_name: 'demo/awesome-cs', description: 'Awesome tutorials and learning guide', topics: ['awesome'] }),
    'learning',
  );
  assert.equal(
    classifyDevRepo({ full_name: 'demo/cli-tool', description: 'Command line developer tool and formatter', language: 'Rust' }),
    'tools',
  );
  assert.equal(
    classifyDevRepo({ full_name: 'demo/api-server', description: 'Backend HTTP API server framework', language: 'Python' }),
    'backend',
  );
  assert.equal(classifyDevRepo({ full_name: 'demo/misc', description: 'misc utility', language: 'Go' }), 'other');
  assert.equal(classifyDevRepo({ full_name: 'x/y', domain: 'database' }), 'database');
  assert.equal(classifyDevRepo({ full_name: 'demo/redis-client', description: 'database' }, { respectExisting: true }), 'database');
  assert.equal(
    classifyDevRepo({ full_name: 'demo/redis-client', domain: 'ai', description: 'database' }, { respectExisting: false }),
    'database',
  );
  assert.equal(classifyDevRepo(null), 'other');
  assert.deepEqual(DEV_DOMAIN_ORDER, ['ai', 'frontend', 'backend', 'database', 'devops', 'mobile', 'learning', 'tools', 'other']);
  assert.equal(classifyDevRepo({ full_name: 'x/y', description: 'React UI' }), classifyDevRepo({ full_name: 'x/y', description: 'React UI' }));
});

test('aggregateGithubProfile computes fork-aware totals, shares, recency and hygiene', () => {
  const stats = aggregateGithubProfile(richUser, richRepos, { now: NOW });
  assert.equal(stats.totalRepos, 4);
  assert.equal(stats.originalCount, 3);
  assert.equal(stats.forkedCount, 1);
  assert.equal(stats.originalRatio, 0.75);
  assert.equal(stats.totalStars, 650);
  assert.equal(stats.originalStars, 150);
  assert.equal(stats.totalForks, 125);
  assert.equal(stats.originalForks, 25);
  assert.equal(stats.openIssues, 57);
  assert.equal(stats.archivedCount, 1);
  assert.equal(stats.fetchedRepoCount, 4);
  assert.ok(stats.accountAgeYears > 5.9 && stats.accountAgeYears < 6.1);

  // Forks excluded from language/domain/topic metrics.
  assert.deepEqual(
    stats.languages.map((item) => [item.language, item.repoCount, Math.round(item.repoShare * 100), Math.round(item.starsShare * 100)]),
    [
      ['TypeScript', 1, 33, 67],
      ['Python', 1, 33, 33],
      ['Go', 1, 33, 0],
    ],
  );
  assert.deepEqual(
    stats.domains.map((item) => [item.domain, item.repoCount, Math.round(item.repoShare * 100)]),
    [
      ['frontend', 1, 33],
      ['ai', 1, 33],
      ['backend', 1, 33],
    ],
  );
  assert.deepEqual(stats.topics.map((item) => [item.topic, item.count]), [
    ['react', 1],
    ['vite', 1],
  ]);

  assert.equal(stats.recency.latestPush, '2025-12-20T00:00:00.000Z');
  assert.equal(stats.recency.daysSinceLatestPush, 12);
  assert.equal(stats.recency.active90, 2);
  assert.equal(stats.recency.active180, 2);
  assert.equal(stats.recency.active365, 2);
  assert.equal(stats.recency.active90Ratio, 2 / 3);
  assert.equal(stats.recency.latestPush !== null, true);

  assert.equal(stats.hygiene.withDescription, 2);
  assert.equal(stats.hygiene.withLicense, 1);
  assert.equal(stats.hygiene.withTopics, 1);
  assert.equal(stats.hygiene.withHomepage, 1);
  assert.equal(stats.hygiene.issuesEnabled, 2);
  assert.equal(Math.round(stats.hygiene.descriptionRatio * 100), 67);
  assert.equal(Math.round(stats.hygiene.licenseRatio * 100), 33);

  // Top repos exclude forks, sorted by stars then recent.
  assert.deepEqual(stats.topRepos.map((repo) => repo.fullName), [
    'demo/react-kit',
    'demo/llm-agent',
    'demo/backend-api',
  ]);
  assert.equal(stats.topRepos[2].archived, true);
  assert.equal(stats.topRepoStars, 100);
  assert.ok(Math.abs(stats.starsConcentration - 100 / 150) < 1e-9);
});

test('dev dimensions are transparent, bounded and handle zero/all-fork/huge/invalid inputs', () => {
  const stats = aggregateGithubProfile(richUser, richRepos, { now: NOW });
  const dims = computeDevDimensions(stats);
  assert.deepEqual(dims.map((d) => d.key), DEV_DIMENSION_ORDER);
  for (const dim of dims) {
    assert.ok(dim.score >= 0 && dim.score <= 100, `${dim.key} bounded`);
    assert.ok(Number.isFinite(dim.score), `${dim.key} finite`);
    assert.ok(dim.formula.length > 10);
    assert.ok(dim.hint.length > 5);
  }
  const byKey = Object.fromEntries(dims.map((d) => [d.key, d.score]));
  // No license/description on one repo and a 2024 stale repo lower hygiene/activity than a fresh repo.
  assert.ok(byKey.hygiene > 40 && byKey.hygiene < 100);
  assert.ok(byKey.output > 0 && byKey.output < 100);
  assert.ok(byKey.activity > 0 && byKey.activity < 100);
  assert.equal(byKey.breadth, 40.2);

  // Exact cap check: full-size account hits 100 on impact with capped log scale.
  const maxStats = aggregateGithubProfile(
    makeUser({ followers: 20_000, publicRepos: 1 }),
    [ghRepo({ fullName: 'max/repo', language: 'TypeScript', stars: 100_000 })],
    { now: NOW },
  );
  const maxDims = Object.fromEntries(computeDevDimensions(maxStats).map((d) => [d.key, d.score]));
  assert.equal(maxDims.impact, 100);

  // Zero repos: no NaN, only account-level impact can be non-zero.
  const emptyStats = aggregateGithubProfile(
    makeUser({ publicRepos: 0, followers: 0, createdAt: NOW }),
    [],
    { now: NOW },
  );
  assert.equal(emptyStats.totalRepos, 0);
  assert.equal(emptyStats.languages.length, 0);
  assert.equal(emptyStats.recency.latestPush, null);
  assert.equal(emptyStats.recency.active90Ratio, 0);
  assert.deepEqual(emptyStats.topRepos, []);
  const emptyDims = Object.fromEntries(computeDevDimensions(emptyStats).map((d) => [d.key, d.score]));
  for (const value of Object.values(emptyDims)) assert.equal(value, 0);
  const emptyNarrative = inferDevNarrative(emptyStats);
  assert.equal(emptyNarrative.primaryRole, '待观察');
  assert.match(emptyNarrative.narrative, /未获取到公开仓库/);
  assert.ok(emptyNarrative.cautions.some((item) => item.includes('未获取到公开仓库')));
  const emptyTasks = inferTaskPersona(emptyStats);
  assert.equal(emptyTasks.length, 3);
  assert.ok(emptyTasks.every((item) => item.fit <= 18 && item.evidence.includes('公开原创仓库较少')));

  // All forks: original-project dimensions zero, no NaN, cautious narrative.
  const forkStats = aggregateGithubProfile(
    makeUser({ publicRepos: 1, followers: 5 }),
    [ghRepo({ fullName: 'demo/fork-only', fork: true, stars: 20, language: 'Rust' })],
    { now: NOW },
  );
  assert.equal(forkStats.originalCount, 0);
  assert.equal(forkStats.forkedCount, 1);
  assert.equal(forkStats.topRepos[0].fork, true);
  const forkDims = Object.fromEntries(computeDevDimensions(forkStats).map((d) => [d.key, d.score]));
  assert.equal(forkDims.output, 0);
  assert.equal(forkDims.activity, 0);
  assert.equal(forkDims.breadth, 0);
  assert.equal(forkDims.hygiene, 0);
  assert.equal(forkDims.collaboration, 0);
  assert.ok(forkDims.impact > 0);
  const forkNarrative = inferDevNarrative(forkStats);
  assert.match(forkNarrative.narrative, /全部为 fork/);
  assert.ok(forkNarrative.cautions.some((item) => item.includes('全部为 fork')));

  // Very new account.
  const newStats = aggregateGithubProfile(
    makeUser({ publicRepos: 1, followers: 0, createdAt: '2025-12-31T00:00:00.000Z' }),
    [ghRepo({ fullName: 'new/one', language: 'Python', stars: 1, pushedAt: NOW })],
    { now: NOW },
  );
  const newNarrative = inferDevNarrative(newStats);
  assert.equal(newNarrative.stage.label, '新秀');
  assert.ok(newNarrative.cautions.some((item) => item.includes('不足 1 年')));
  assert.ok(newNarrative.strengths.length >= 1);

  // Huge values never overflow 0–100 or produce NaN.
  const hugeStats = aggregateGithubProfile(
    makeUser({ followers: 1e9, publicRepos: 500, createdAt: '2000-01-01T00:00:00.000Z' }),
    Array.from({ length: 50 }, (_, index) =>
      ghRepo({
        fullName: `huge/repo-${index}`,
        language: index % 2 === 0 ? 'Python' : 'TypeScript',
        stars: 1e8,
        forks: 1e7,
        topics: ['ai'],
      }),
    ),
    { now: NOW },
  );
  for (const dim of computeDevDimensions(hugeStats)) {
    assert.ok(Number.isFinite(dim.score) && dim.score >= 0 && dim.score <= 100);
  }

  // Invalid dates / missing timestamps do not poison statistics.
  const invalidStats = aggregateGithubProfile(
    makeUser({ createdAt: null, publicRepos: 1 }),
    [ghRepo({ fullName: 'x/y', pushedAt: null, createdAt: null, language: 'Go' })],
    { now: NOW },
  );
  for (const dim of computeDevDimensions(invalidStats)) {
    assert.ok(Number.isFinite(dim.score) && dim.score >= 0 && dim.score <= 100);
  }
  assert.equal(invalidStats.recency.latestPush, null);
});

test('narrative role/stage inference, strengths and cautions stay grounded in data', () => {
  const frontendStats = aggregateGithubProfile(
    makeUser({ publicRepos: 3, followers: 5 }),
    Array.from({ length: 3 }, (_, index) =>
      ghRepo({
        fullName: `fe/app-${index}`,
        description: 'React UI components for frontend',
        language: 'TypeScript',
        topics: ['react', 'vite'],
        stars: 20,
      }),
    ),
    { now: NOW },
  );
  const frontendNarrative = inferDevNarrative(frontendStats);
  assert.equal(frontendNarrative.primaryRole, '前端');
  assert.ok(frontendNarrative.roles.includes('前端'));
  assert.match(frontendNarrative.roleEvidence, /前端/);
  const frontendTasks = inferTaskPersona(frontendStats);
  assert.ok(frontendTasks.some((item) => item.title === '应用开发' && item.evidence.includes('前端占原创仓库')));
  assert.ok(frontendTasks.some((item) => item.evidence.includes('Topics 命中')));

  const aiStats = aggregateGithubProfile(
    makeUser({ publicRepos: 2 }),
    [
      ghRepo({ fullName: 'ai/llm-kit', description: 'LLM agent RAG framework', language: 'Python', topics: ['llm', 'agent'], stars: 50 }),
      ghRepo({ fullName: 'ai/model-tools', description: 'AI model inference toolkit', language: 'Python', topics: ['ai'], stars: 10 }),
    ],
    { now: NOW },
  );
  const aiNarrative = inferDevNarrative(aiStats);
  assert.equal(aiNarrative.primaryRole, 'AI 应用');
  const aiTasks = inferTaskPersona(aiStats);
  assert.equal(aiTasks[0].title, 'AI 应用原型');
  assert.match(aiTasks[0].evidence, /AI \/ LLM/);

  const fullstackStats = aggregateGithubProfile(
    makeUser({ publicRepos: 2 }),
    [
      ghRepo({ fullName: 'fs/web', description: 'React frontend UI', language: 'TypeScript', topics: ['react'] }),
      ghRepo({ fullName: 'fs/api', description: 'Backend API server', language: 'Go', topics: ['api'] }),
    ],
    { now: NOW },
  );
  const fullstackNarrative = inferDevNarrative(fullstackStats);
  assert.equal(fullstackNarrative.primaryRole, '全栈');
  assert.ok(fullstackNarrative.roles.includes('前端'));
  assert.ok(fullstackNarrative.roles.includes('后端'));

  const broadStats = aggregateGithubProfile(
    makeUser({ publicRepos: 5 }),
    [
      ghRepo({ fullName: 'mix/web', description: 'React frontend', language: 'TypeScript' }),
      ghRepo({ fullName: 'mix/api', description: 'Backend API', language: 'Go' }),
      ghRepo({ fullName: 'mix/ai', description: 'LLM agent', language: 'Python' }),
      ghRepo({ fullName: 'mix/mobile', description: 'Flutter mobile app', language: 'Dart' }),
      ghRepo({ fullName: 'mix/db', description: 'SQL database tool', language: 'Rust' }),
    ],
    { now: NOW },
  );
  const broadNarrative = inferDevNarrative(broadStats);
  assert.ok(['多面手', '全栈'].includes(broadNarrative.primaryRole));
  assert.ok(broadNarrative.roles.length >= 2);

  // Experience stages.
  const newbie = inferExperienceStage(
    aggregateGithubProfile(makeUser({ createdAt: '2025-12-01T00:00:00Z', publicRepos: 0 }), [], { now: NOW }),
  );
  assert.equal(newbie.label, '新秀');
  const senior = inferExperienceStage(
    aggregateGithubProfile(
      makeUser({ createdAt: '2014-01-01T00:00:00Z', publicRepos: 40, followers: 100 }),
      Array.from({ length: 30 }, (_, index) =>
        ghRepo({ fullName: `senior/repo-${index}`, language: 'Go', stars: 800, pushedAt: '2025-12-20T00:00:00Z' }),
      ),
      { now: NOW },
    ),
  );
  assert.equal(senior.label, '资深');
  assert.ok(senior.score >= 70 && senior.score <= senior.maxScore);
  assert.match(senior.reason, /不代表真实资历/);

  // Strengths/cautions: concentration, stale, missing metadata, fork-heavy.
  const concentrated = aggregateGithubProfile(
    makeUser({ publicRepos: 2, createdAt: '2020-01-01T00:00:00Z' }),
    [
      ghRepo({ fullName: 'c/mega', language: 'Python', stars: 950, pushedAt: '2023-01-01T00:00:00Z', license: null, description: null }),
      ghRepo({ fullName: 'c/small', language: 'Python', stars: 60, pushedAt: '2023-02-01T00:00:00Z', license: null, description: null }),
      ghRepo({ fullName: 'c/f1', fork: true, language: 'Python' }),
      ghRepo({ fullName: 'c/f2', fork: true, language: 'Python' }),
    ],
    { now: NOW },
  );
  const concentratedNarrative = inferDevNarrative(concentrated);
  assert.ok(concentratedNarrative.cautions.some((item) => item.includes('关注度集中')));
  assert.ok(concentratedNarrative.cautions.some((item) => item.includes('长期未更新')));
  assert.ok(concentratedNarrative.cautions.some((item) => item.includes('许可证标识不足')));
  assert.ok(concentratedNarrative.cautions.some((item) => item.includes('描述完整度偏低')));
  assert.ok(concentratedNarrative.cautions.some((item) => item.includes('fork 占比较高')));
  assert.ok(concentratedNarrative.strengths.some((item) => item.includes('社区关注')));

  // Truncated flag surfaces a caution.
  const truncatedStats = aggregateGithubProfile(richUser, richRepos, { now: NOW, truncated: true });
  assert.ok(inferDevNarrative(truncatedStats).cautions.some((item) => item.includes('最多 200')));
});

test('project matching scores stack, reasons, catalog tie-breakers, diversity and degradation', () => {
  const stats = aggregateGithubProfile(
    makeUser({ login: 'demo', publicRepos: 5 }),
    [
      ghRepo({ fullName: 'demo/fe', description: 'React UI', language: 'TypeScript', topics: ['react', 'vite'] }),
      ghRepo({ fullName: 'demo/fe2', description: 'Frontend components', language: 'TypeScript', topics: ['react'] }),
      ghRepo({ fullName: 'demo/ai', description: 'LLM agent', language: 'Python', topics: ['ai', 'llm', 'agent'] }),
      ghRepo({ fullName: 'demo/ai2', description: 'AI toolkit', language: 'Python', topics: ['ai'] }),
      ghRepo({ fullName: 'demo/back', description: 'Backend API server', language: 'Go', topics: ['api'] }),
    ],
    { now: NOW },
  );

  const catalog: Repo[] = [
    catalogRepo('org/ai-ts', {
      domain: 'ai',
      language: 'TypeScript',
      tags: ['ai', 'agent'],
      health: health({ score: 90, verdict: 'excellent', verdictLabel: '优秀' }),
      live: live(),
      forecast: {
        horizonMonths: 6,
        method: 'test',
        sourcePeriod: '2024-10',
        sourceValue: 100,
        points: [{ month: '2025-01', openrank: 112 }],
        direction: 'rising',
        changePct: 12.3,
        confidence: 'medium',
        backtestMape: null,
        backtestPoints: 0,
        volatilityPct: null,
        bandPct: 10,
      },
    }),
    catalogRepo('org/fe-ts', { domain: 'frontend', language: 'TypeScript', tags: ['react', 'vite'], health: health({ score: 82, verdict: 'good', verdictLabel: '良好' }), live: live() }),
    catalogRepo('org/ai-py', { domain: 'ai', language: 'Python', tags: ['llm', 'agent'], health: health({ score: 88, verdict: 'excellent', verdictLabel: '优秀' }), live: live() }),
    catalogRepo('org/backend-go', { domain: 'backend', language: 'Go', tags: ['api'], health: health({ score: 70, verdict: 'good', verdictLabel: '良好' }), live: live() }),
    catalogRepo('org/mobile-swift', { domain: 'mobile', language: 'Swift', tags: ['ios'], health: health({ score: 60, verdict: 'fair', verdictLabel: '一般' }), live: live({ archived: true }) }),
    catalogRepo('org/unknown', { domain: 'other', language: null, tags: [], health: health({ score: null, verdict: 'insufficient', verdictLabel: '数据不足' }), live: null }),
  ];
  const matches = matchReposForDeveloper(stats, catalog, { now: NOW });
  assert.equal(matches.length, 6);
  assert.equal(new Set(matches.map((m) => m.repo.full_name)).size, matches.length);
  assert.ok(matches.every((m) => m.matchScore >= 0 && m.matchScore <= 100));
  assert.ok(matches.every((m) => m.reasons.length >= 1));
  const top = matches[0];
  assert.ok(top.matchScore > 60);
  assert.ok(top.reasons.some((r) => r.startsWith('主语言匹配：')));
  assert.ok(top.reasons.some((r) => r.startsWith('领域匹配：') || r.includes('目录健康分')));
  const feMatch = matches.find((m) => m.repo.full_name === 'org/fe-ts');
  assert.ok(feMatch);
  assert.match(feMatch.reasons.join(' '), /主语言匹配：TypeScript（你 40% 原创仓库）/);
  assert.match(feMatch.reasons.join(' '), /领域匹配：前端（你 40% 原创仓库）/);
  assert.match(feMatch.reasons.join(' '), /话题重叠：#react、#vite/);
  assert.match(feMatch.reasons.join(' '), /目录健康分 82\.0（良好）/);
  assert.match(feMatch.reasons.join(' '), /近期活跃/);
  assert.equal(feMatch.breakdown.language, 36);
  assert.equal(feMatch.breakdown.domain, 20);
  assert.ok(feMatch.breakdown.topics > 0);
  const aiMatch = matches.find((m) => m.repo.full_name === 'org/ai-ts');
  assert.ok(aiMatch);
  assert.match(aiMatch.reasons.join(' '), /OpenRank 预测上升 \+12\.3%/);
  const archivedMatch = matches.find((m) => m.repo.full_name === 'org/mobile-swift');
  assert.ok(archivedMatch);
  assert.match(archivedMatch.reasons.join(' '), /已归档或禁用/);

  // Higher catalog health wins ties (tie-breaker, not user-skill proxy).
  const tieStats = aggregateGithubProfile(
    makeUser({ publicRepos: 1 }),
    [ghRepo({ fullName: 'demo/only', language: 'Go', description: 'Backend API', stars: 10 })],
    { now: NOW },
  );
  const low = catalogRepo('tie/low', { domain: 'backend', language: 'Go', health: health({ score: 40, verdict: 'caution', verdictLabel: '需谨慎' }), live: live({ archived: true }) });
  const high = catalogRepo('tie/high', { domain: 'backend', language: 'Go', health: health({ score: 90, verdict: 'excellent', verdictLabel: '优秀' }), live: live() });
  const tieMatches = matchReposForDeveloper(tieStats, [low, high], { now: NOW });
  assert.equal(tieMatches[0].repo.full_name, 'tie/high');
  assert.ok(tieMatches[0].matchScore > tieMatches[1].matchScore);

  // Own repos and explicit exclude lists are skipped.
  const ownRepo = catalogRepo('demo/react-kit', { domain: 'frontend', language: 'TypeScript' });
  const otherRepo = catalogRepo('other/repo', { domain: 'frontend', language: 'TypeScript' });
  const filtered = matchReposForDeveloper(stats, [ownRepo, otherRepo], {
    excludeFullNames: ['other/repo'],
    now: NOW,
  });
  assert.deepEqual(filtered, []);
  const noOwn = matchReposForDeveloper(stats, [ownRepo, otherRepo], { now: NOW });
  assert.deepEqual(noOwn.map((m) => m.repo.full_name), ['other/repo']);

  // Determinism.
  const repeat = matchReposForDeveloper(stats, catalog, { now: NOW });
  assert.deepEqual(repeat.map((m) => [m.repo.full_name, m.matchScore]), matches.map((m) => [m.repo.full_name, m.matchScore]));

  // Empty catalog degrades gracefully.
  assert.deepEqual(matchReposForDeveloper(stats, [], { now: NOW }), []);
  assert.deepEqual(matchReposForDeveloper(stats, null, { now: NOW }), []);

  // Diversity: many same-domain high-score repos, a different domain gets selected eventually.
  const sameDomainCatalog = [
    ...Array.from({ length: 10 }, (_, index) =>
      catalogRepo(`ai/repo-${index}`, {
        domain: 'ai',
        language: 'TypeScript',
        tags: ['ai', 'agent'],
        health: health({ score: 95, verdict: 'excellent', verdictLabel: '优秀' }),
        live: live(),
      }),
    ),
    catalogRepo('fe/one', { domain: 'frontend', language: 'TypeScript', tags: ['react'], health: health({ score: 70, verdict: 'good', verdictLabel: '良好' }), live: live() }),
    catalogRepo('fe/two', { domain: 'frontend', language: 'TypeScript', tags: ['vite'], health: health({ score: 68, verdict: 'good', verdictLabel: '良好' }), live: live() }),
  ];
  const diverseStats = aggregateGithubProfile(
    makeUser({ publicRepos: 2 }),
    [
      ghRepo({ fullName: 'demo/ai', description: 'LLM agent', language: 'TypeScript', topics: ['ai', 'agent'] }),
      ghRepo({ fullName: 'demo/fe', description: 'React frontend UI', language: 'TypeScript', topics: ['react', 'vite'] }),
    ],
    { now: NOW },
  );
  const diverse = matchReposForDeveloper(diverseStats, sameDomainCatalog, { limit: 8, now: NOW });
  assert.equal(diverse.length, 8);
  const domains = new Set(diverse.map((m) => m.repo.domain));
  assert.ok(domains.has('frontend'), 'diversity penalty should bring in another domain');
  assert.ok(diverse.filter((m) => m.repo.domain === 'ai').length <= 7);

  // No-original-repo profiles still get graceful catalog-based recommendations.
  const noSignalStats = aggregateGithubProfile(makeUser({ publicRepos: 0 }), [], { now: NOW });
  const fallbackMatches = matchReposForDeveloper(noSignalStats, [high, low], { now: NOW });
  assert.equal(fallbackMatches.length, 2);
  assert.match(fallbackMatches[0].reasons.join(' '), /公开原创仓库信号较少/);
  assert.equal(fallbackMatches[0].matchScore <= 15, true);
});

test('learning suggestions and Markdown export include profile, matches and limitations', () => {
  const analysis = analyzeDevProfile({ user: richUser, repos: richRepos, truncated: false }, { now: NOW });
  assert.equal(analysis.stats.login, 'demo');
  assert.equal(analysis.dimensions.length, 6);
  assert.equal(analysis.narrative.roles.length >= 1, true);
  assert.equal(analysis.taskPersona.length >= 2, true);

  const matchCatalog = [
    catalogRepo('org/fe-ts', { domain: 'frontend', language: 'TypeScript', tags: ['react'], health: health({ score: 82, verdict: 'good', verdictLabel: '良好' }), live: live() }),
    catalogRepo('org/ai-py', { domain: 'ai', language: 'Python', tags: ['llm'], health: health({ score: 88, verdict: 'excellent', verdictLabel: '优秀' }), live: live() }),
  ];
  const matches = matchReposForDeveloper(analysis.stats, matchCatalog, { now: NOW });
  const suggestions = buildLearningSuggestions(analysis.stats, matches);
  assert.ok(suggestions.length >= 2 && suggestions.length <= 3);
  const suggestionText = suggestions.join('\n');
  assert.match(suggestionText, /TypeScript/);
  assert.match(suggestionText, /org\/fe-ts|org\/ai-py/);
  assert.match(suggestionText, /README/);

  const markdown = buildDevMarkdown(analysis, matches, suggestions);
  assert.match(markdown, /^# @demo · 开发者侧写/);
  assert.match(markdown, /## 开发者侧写/);
  assert.match(markdown, /## 六维画像/);
  assert.match(markdown, /\| 社区影响力 \|/);
  assert.match(markdown, /\| 项目产出 \|/);
  assert.match(markdown, /## 优势与注意事项/);
  assert.match(markdown, /## 任务侧写/);
  assert.match(markdown, /## 代表仓库（Top 6）/);
  assert.match(markdown, /demo\/react-kit/);
  assert.match(markdown, /## 项目匹配推荐/);
  assert.match(markdown, /org\/fe-ts/);
  assert.match(markdown, /推荐理由：/);
  assert.match(markdown, /## 任务 \/ 学习建议/);
  assert.match(markdown, /不上传任何数据/);
  assert.match(markdown, /不代表你的技能水平/);
  assert.match(markdown, /OpenScout/);
  assert.match(markdown, /在思考/);

  const emptyAnalysis = analyzeDevProfile(
    { user: makeUser({ publicRepos: 0, followers: 0, createdAt: NOW }), repos: [], truncated: false },
    { now: NOW },
  );
  const emptyMarkdown = buildDevMarkdown(emptyAnalysis, [], buildLearningSuggestions(emptyAnalysis.stats, []));
  assert.match(emptyMarkdown, /暂无公开仓库/);
  assert.match(emptyMarkdown, /静态项目目录为空或不可用/);
  assert.match(emptyMarkdown, /公开原创仓库较少/);
});
