import assert from 'node:assert/strict';
import test from 'node:test';
import { DOMAIN_LABELS, DOMAIN_LABELS_EN, DOMAIN_ORDER } from '../src/lib/health';
import { filterRepos } from '../src/lib/repos';
import type { Domain, IndexRepo } from '../src/types';

function makeRepo(domain: Domain, overrides: Partial<IndexRepo> = {}): IndexRepo {
  return {
    full_name: `org/${domain}-sample`,
    owner: 'org',
    repo: `${domain}-sample`,
    description: 'Sample project',
    language: 'TypeScript',
    stars: 100,
    openrank: 10,
    period: '2026-02',
    tags: [],
    segments: ['radar'],
    domain,
    source: 'curated',
    createdAt: null,
    pushedAt: null,
    health: {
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
      summary: '健康分摘要',
    },
    live: null,
    forecast: null,
    ...overrides,
  };
}

test('filterRepos matches every English domain display name shown in the English UI', () => {
  const repos = DOMAIN_ORDER.map((domain, index) =>
    makeRepo(domain, { full_name: `org/catalog-${index}`, repo: `catalog-${index}` }),
  );
  for (const [index, domain] of DOMAIN_ORDER.entries()) {
    const expected = [`org/catalog-${index}`];
    const label = DOMAIN_LABELS_EN[domain];
    assert.deepEqual(filterRepos(repos, { query: label }).map((repo) => repo.full_name), expected, label);
    assert.deepEqual(filterRepos(repos, { query: label.toLowerCase() }).map((repo) => repo.full_name), expected, label);
    assert.deepEqual(filterRepos(repos, { query: label.toUpperCase() }).map((repo) => repo.full_name), expected, label);
  }
});

test('filterRepos keeps Chinese domain labels, repo-name search and empty results', () => {
  const repos = [makeRepo('frontend', { full_name: 'vuejs/core' }), makeRepo('database', { full_name: 'redis/redis' })];
  const names = (query: string, extra: Parameters<typeof filterRepos>[1] = {}) =>
    filterRepos(repos, { ...extra, query }).map((repo) => repo.full_name);

  assert.deepEqual(names('前端'), ['vuejs/core']);
  assert.deepEqual(names(DOMAIN_LABELS.database), ['redis/redis']);
  assert.deepEqual(names('redis/redis'), ['redis/redis']);
  assert.deepEqual(names('vuejs/core'), ['vuejs/core']);
  assert.deepEqual(names('does-not-exist'), []);
});

test('filterRepos combines English domain search with explicit filters without unrelated matches', () => {
  const repos = [
    makeRepo('frontend', { full_name: 'vuejs/core' }),
    makeRepo('database', { full_name: 'redis/redis' }),
    makeRepo('tools', { full_name: 'astral-sh/uv' }),
  ];
  const names = (filters: Parameters<typeof filterRepos>[1]) =>
    filterRepos(repos, filters).map((repo) => repo.full_name);

  assert.deepEqual(names({ query: 'Frontend', domain: 'frontend' }), ['vuejs/core']);
  assert.deepEqual(names({ query: 'Frontend', domain: 'database' }), []);
  assert.deepEqual(names({ query: 'Developer Tools', domain: 'tools', language: 'typescript' }), ['astral-sh/uv']);
  assert.deepEqual(names({ query: 'Developer Tools', domain: 'tools', language: 'rust' }), []);
  assert.deepEqual(names({ query: 'Frontend', segment: 'legacy' }), []);
  assert.deepEqual(names({ query: 'Frontend', favoritesOnly: true, favorites: new Set(['redis/redis']) }), []);
});
