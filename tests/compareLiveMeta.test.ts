import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import type { FetchLike, StorageLike } from '../src/lib/github';
import { runLiveRepoCheck } from '../src/lib/liveRepo';
import {
  buildCompareLiveLookupOptions,
  formatCompareLoadError,
} from '../src/views/CompareView';
import type { DatasetMeta } from '../src/types';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const META = JSON.parse(readFileSync(path.join(ROOT, 'public/data/meta.json'), 'utf8')) as DatasetMeta;
const NOW = Date.parse('2026-12-25T00:00:00.000Z');
const HAN_RE = /[\u3400-\u9fff]/;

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

function mockFetch(): FetchLike {
  const months = Array.from({ length: 12 }, (_, index) => `2025-${String(index + 1).padStart(2, '0')}`);
  return async (input) => {
    if (input === 'https://api.github.com/repos/octo/demo') {
      return jsonResponse({
        name: 'demo',
        full_name: 'octo/demo',
        html_url: 'https://github.com/octo/demo',
        description: 'A demo repository for compare live lookup',
        fork: false,
        created_at: '2023-01-02T00:00:00Z',
        updated_at: '2026-12-20T00:00:00Z',
        pushed_at: '2026-12-20T00:00:00Z',
        stargazers_count: 1234,
        forks_count: 56,
        open_issues_count: 7,
        language: 'TypeScript',
        topics: ['agent', 'tool'],
        archived: false,
        disabled: false,
        has_issues: true,
        license: { spdx_id: 'MIT', name: 'MIT License' },
        default_branch: 'main',
        owner: { login: 'octo' },
      });
    }
    if (input === 'https://api.github.com/repos/octo/demo/releases/latest') {
      return jsonResponse({
        tag_name: 'v1.2.3',
        published_at: '2026-12-01T00:00:00Z',
        html_url: 'https://github.com/octo/demo/releases/tag/v1.2.3',
      });
    }
    if (input.startsWith('https://oss.x-lab.info/open_digger/github/octo/demo/')) {
      const endpoint = input.split('/').pop()?.replace(/\.json$/, '') ?? '';
      if (endpoint === 'issue_response_time') {
        return jsonResponse({
          avg: {},
          levels: Object.fromEntries(months.map((month) => [month, [7, 2, 1, 1]])),
        });
      }
      return jsonResponse(
        Object.fromEntries(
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
        ),
      );
    }
    return jsonResponse({ message: 'Not Found' }, 404);
  };
}

test('Compare live lookup options forward meta and lang to runLiveRepoCheck', () => {
  const storage = memoryStorage();
  const controller = new AbortController();
  const options = buildCompareLiveLookupOptions({
    meta: META,
    lang: 'en',
    token: 'demo-token',
    storage,
    signal: controller.signal,
  });

  assert.equal(options.meta, META);
  assert.equal(options.lang, 'en');
  assert.equal(options.token, 'demo-token');
  assert.equal(options.storage, storage);
  assert.equal(options.signal, controller.signal);
});

test('Compare live lookup with real meta quantiles yields a non-null health score and EN text', async () => {
  const options = buildCompareLiveLookupOptions({
    meta: META,
    lang: 'en',
    token: '',
    storage: memoryStorage(),
  });
  const result = await runLiveRepoCheck('octo', 'demo', {
    ...options,
    fetchImpl: mockFetch(),
    now: () => NOW,
  });

  assert.equal(result.mode, 'full');
  assert.equal(typeof result.repo.health.score, 'number');
  assert.notEqual(result.repo.health.verdict, 'insufficient');
  assert.equal(result.opendiggerMessage, 'OpenDigger 10 historical metrics loaded.');
  assert.equal(HAN_RE.test(result.repo.health.summary), false);

  const withoutMeta = await runLiveRepoCheck('octo', 'demo', {
    lang: 'en',
    storage: memoryStorage(),
    fetchImpl: mockFetch(),
    now: () => NOW,
  });
  assert.equal(withoutMeta.repo.health.score, null);
  assert.equal(withoutMeta.repo.health.verdict, 'insufficient');
});

test('Compare load error formatting uses a localized separator', () => {
  assert.equal(formatCompareLoadError('octo/demo', 'Not Found', 'en'), 'octo/demo: Not Found');
  assert.equal(formatCompareLoadError('octo/demo', '未找到仓库', 'zh'), 'octo/demo：未找到仓库');
});
