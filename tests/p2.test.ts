import assert from 'node:assert/strict';
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { App } from '../src/App';
import {
  DIMENSION_DESCRIPTIONS,
  DIMENSION_LABELS,
  DIMENSION_ORDER,
  DIMENSION_WEIGHTS,
  HEALTH_MODEL_VERSION,
  applyLiveGuardrail,
  calibrateRawScore,
  scoreFromQuantiles,
  windowStats,
} from '../src/lib/health';
import {
  applyLiveGuardrail as liveRepoApplyLiveGuardrail,
  calibrateRawScore as liveRepoCalibrateRawScore,
  computeLiveActivity as liveRepoComputeLiveActivity,
  forecastOpenrank,
  scoreFromQuantiles as liveRepoScoreFromQuantiles,
} from '../src/lib/liveRepo';
import {
  detectInitialLang,
  detectRequestedLang,
  LANG_STORAGE_KEY,
  useI18n,
} from '../src/lib/i18n';
import { dictionary, en, isLang, translate, zh, type TranslationKey } from '../src/lib/i18nDict';
import {
  COMPONENT_DEFINITIONS,
  DIMENSION_KEYS,
  DIMENSION_META,
  HEALTH_MODEL_VERSION as SERVER_HEALTH_MODEL_VERSION,
  OVERALL_WEIGHTS,
  VERDICT_META,
  applyLiveGuardrail as serverApplyLiveGuardrail,
  calibrateRawScore as serverCalibrateRawScore,
  scoreFromQuantiles as serverScoreFromQuantiles,
  windowStats as serverWindowStats,
} from '../scripts/lib/health.mjs';
import { forecastOpenrank as serverForecastOpenrank } from '../scripts/lib/forecast.mjs';
import { computeLiveActivity as serverComputeLiveActivity } from '../scripts/lib/live.mjs';
import {
  BADGE_COLORS,
  BADGE_LABEL,
  badgeColorFor,
  badgeEndpointUrl,
  badgeMarkdown,
  badgeRepoUrl,
  buildHealthBadge,
} from '../scripts/lib/badges.mjs';
import { repoShardSlug } from '../scripts/lib/shard.mjs';
import {
  COMPARE_KEY,
  FAVORITES_KEY,
  NOTES_KEY,
  USER_DATA_VERSION,
  exportUserData,
  importUserData,
  parseUserDataImport,
  serializeUserData,
  validateUserDataPayload,
  type UserDataImportResult,
} from '../src/hooks/useLocalUserData';
import { ACTION_PLAN_KEY } from '../src/lib/recommendations';
import type { RepoMetric } from '../src/types';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

function metric(period: string, openrank: number): RepoMetric {
  return {
    period,
    openrank,
    stars: 10,
    activity: 30,
    attention: 20,
    participants: 8,
    issueResponse7d: 0.8,
    issuesNew: 8,
    issuesClosed: 6,
    changeRequests: 4,
    newContributors: 2,
  };
}

function memoryStorage() {
  const map = new Map<string, string>();
  return {
    map,
    getItem: (key: string) => map.get(key) ?? null,
    setItem: (key: string, value: string) => {
      map.set(key, value);
    },
  };
}

test('shared health/live/forecast modules are the single source of truth for the frontend', () => {
  assert.equal(HEALTH_MODEL_VERSION, SERVER_HEALTH_MODEL_VERSION);
  assert.deepEqual(DIMENSION_ORDER, DIMENSION_KEYS);
  assert.equal(DIMENSION_WEIGHTS, OVERALL_WEIGHTS);
  assert.equal(calibrateRawScore, serverCalibrateRawScore);
  assert.equal(applyLiveGuardrail, serverApplyLiveGuardrail);
  assert.equal(scoreFromQuantiles, serverScoreFromQuantiles);
  assert.equal(liveRepoCalibrateRawScore, serverCalibrateRawScore);
  assert.equal(liveRepoApplyLiveGuardrail, serverApplyLiveGuardrail);
  assert.equal(liveRepoScoreFromQuantiles, serverScoreFromQuantiles);
  assert.equal(liveRepoComputeLiveActivity, serverComputeLiveActivity);

  for (const key of DIMENSION_KEYS) {
    assert.equal(DIMENSION_LABELS[key], DIMENSION_META[key].labelZh);
    assert.equal(DIMENSION_DESCRIPTIONS[key], DIMENSION_META[key].descriptionZh);
    assert.equal(DIMENSION_WEIGHTS[key], DIMENSION_META[key].weight);
    const weightSum = COMPONENT_DEFINITIONS[key].reduce((sum, item) => sum + item.weight, 0);
    assert.ok(Math.abs(weightSum - 1) < 1e-9);
  }
  assert.equal(Object.keys(VERDICT_META).length, 5);

  const metrics = Array.from({ length: 12 }, (_, i) =>
    metric(`2024-${String(i + 1).padStart(2, '0')}`, 20 + i * 3 + (i % 2)),
  );
  const clientWindow = windowStats(metrics, 'openrank');
  const serverWindow = serverWindowStats(metrics, 'openrank');
  assert.equal(clientWindow?.recentAvg, serverWindow?.recentAvg);
  assert.equal(clientWindow?.priorAvg, serverWindow?.priorAvg);
  assert.equal(clientWindow?.changePct, serverWindow?.changePct);

  const clientForecast = forecastOpenrank(metrics);
  const serverForecast = serverForecastOpenrank(metrics);
  assert.deepEqual(clientForecast, serverForecast);

  const live = {
    fetchedAt: '2026-12-25T00:00:00.000Z',
    pushedAt: '2026-05-01T00:00:00.000Z',
    updatedAt: null,
    createdAt: null,
    archived: false,
    disabled: false,
    forks: 10,
    openIssues: 5,
    defaultBranch: 'main',
    license: 'MIT',
    topics: [],
    homepage: null,
    releaseStatus: 'ok' as const,
    latestRelease: { tag: 'v1.0.0', publishedAt: '2026-11-25T00:00:00.000Z', url: null },
    flags: [],
  };
  assert.deepEqual(
    liveRepoComputeLiveActivity(live),
    serverComputeLiveActivity(live),
  );
  assert.deepEqual(
    liveRepoApplyLiveGuardrail(74.5, live, null),
    serverApplyLiveGuardrail(74.5, live, null),
  );
});

test('i18n dictionary keys are 100% aligned between zh and en', () => {
  const zhKeys = Object.keys(zh).sort();
  const enKeys = Object.keys(en).sort();
  assert.deepEqual(zhKeys, enKeys);
  assert.equal(zhKeys.length, enKeys.length);
  assert.deepEqual(Object.keys(dictionary.zh).sort(), Object.keys(dictionary.en).sort());
  assert.ok(zhKeys.length >= 100);
  for (const key of zhKeys as TranslationKey[]) {
    assert.ok(zh[key].trim().length > 0, `empty zh value for ${key}`);
    assert.ok(en[key].trim().length > 0, `empty en value for ${key}`);
  }
  assert.equal(isLang('zh'), true);
  assert.equal(isLang('en'), true);
  assert.equal(isLang('fr'), false);
  assert.equal(translate('en', 'home.results.count', { count: 12 }), '12 result(s)');
  assert.equal(translate('zh', 'home.results.count', { count: 12 }), '共 12 个结果');
  assert.equal(translate('zh', 'missing.key' as TranslationKey), 'missing.key');
});

test('i18n startup reads URL query/hash ?lang= then localStorage and renders English UI', () => {
  const originalWindow = (globalThis as { window?: unknown }).window;
  const storage = memoryStorage();
  const stub: {
    location: { hash: string; search: string; href: string; origin: string; pathname: string };
    localStorage: ReturnType<typeof memoryStorage>;
    sessionStorage: ReturnType<typeof memoryStorage>;
    scrollTo: () => void;
    addEventListener: () => void;
    removeEventListener: () => void;
  } = {
    location: { hash: '#/', search: '', href: 'http://localhost/', origin: 'http://localhost', pathname: '/' },
    localStorage: storage,
    sessionStorage: memoryStorage(),
    scrollTo: () => undefined,
    addEventListener: () => undefined,
    removeEventListener: () => undefined,
  };
  (globalThis as { window?: unknown }).window = stub;
  try {
    assert.equal(detectInitialLang(), 'zh');
    stub.location.search = '?lang=en';
    assert.equal(detectInitialLang(), 'en');
    stub.location.search = '';
    stub.location.hash = '#/compare?repos=a/b,c/d&lang=zh';
    assert.equal(detectInitialLang(), 'zh');
    stub.location.hash = '#/';
    storage.setItem(LANG_STORAGE_KEY, 'en');
    assert.equal(detectInitialLang(), 'en');
    stub.location.search = '?lang=zh';
    assert.equal(detectInitialLang(), 'zh');

    stub.location.search = '?lang=en';
    const markup = renderToStaticMarkup(createElement(App));
    assert.match(markup, /Loading static catalog index/);
    assert.match(markup, /lang-switch/);
    assert.match(markup, />EN</);
    assert.match(markup, />中文</);
    assert.doesNotMatch(markup, /正在加载静态目录索引/);
  } finally {
    (globalThis as { window?: unknown }).window = originalWindow;
  }
  assert.equal(typeof useI18n, 'function');
});

test('i18n preserves localized path language across hash routes with explicit locale and storage fallback', () => {
  const originalWindow = (globalThis as { window?: unknown }).window;
  const storage = memoryStorage();
  const stub = {
    location: {
      hash: '',
      search: '',
      href: 'http://localhost/',
      origin: 'http://localhost',
      pathname: '/OpenRank/en/',
    },
    localStorage: storage,
    sessionStorage: memoryStorage(),
    scrollTo: () => undefined,
    addEventListener: () => undefined,
    removeEventListener: () => undefined,
  };
  (globalThis as { window?: unknown }).window = stub;
  try {
    assert.equal(detectInitialLang(), 'en');
    stub.location.hash = '#/dev';
    assert.equal(detectInitialLang(), 'en');
    stub.location.hash = '#/compare?repos=a/b,c/d';
    assert.equal(detectInitialLang(), 'en');

    storage.setItem(LANG_STORAGE_KEY, 'zh');
    assert.equal(detectInitialLang(), 'en');
    stub.location.pathname = '/OpenRank/en/repo/a/b/';
    assert.equal(detectInitialLang(), 'en');

    stub.location.hash = '#/compare?repos=a/b,c/d&lang=zh';
    assert.equal(detectInitialLang(), 'zh');
    assert.equal(detectRequestedLang(), 'zh');
    stub.location.search = '?lang=en';
    storage.setItem(LANG_STORAGE_KEY, 'zh');
    assert.equal(detectInitialLang(), 'en');

    stub.location.search = '?lang=zh';
    stub.location.pathname = '/OpenRank/en/';
    stub.location.hash = '#/dev';
    assert.equal(detectInitialLang(), 'zh');

    stub.location.search = '';
    storage.setItem(LANG_STORAGE_KEY, 'en');
    stub.location.pathname = '/OpenRank/repo/a/b/';
    stub.location.hash = '#/dev';
    assert.equal(detectInitialLang(), 'zh');
    stub.location.pathname = '/OpenRank/rankings/';
    stub.location.hash = '#/compare';
    assert.equal(detectInitialLang(), 'zh');

    stub.location.pathname = '/OpenRank/';
    stub.location.hash = '#/dev';
    assert.equal(detectInitialLang(), 'en');
    storage.setItem(LANG_STORAGE_KEY, 'zh');
    assert.equal(detectInitialLang(), 'zh');

    stub.location.search = '?lang=fr';
    stub.location.pathname = '/OpenRank/en/';
    assert.equal(detectInitialLang(), 'en');
  } finally {
    (globalThis as { window?: unknown }).window = originalWindow;
  }
});

test('shields.io health badge schema and color mapping match the contract', () => {
  const expected: Record<string, string> = {
    excellent: 'brightgreen',
    good: 'green',
    fair: 'yellow',
    caution: 'orange',
    insufficient: 'lightgrey',
  };
  assert.deepEqual(BADGE_COLORS, expected);
  assert.equal(BADGE_LABEL, 'OpenRank Health');
  for (const [verdict, color] of Object.entries(expected)) {
    assert.equal(badgeColorFor(verdict), color);
    assert.equal(badgeColorFor(verdict, { archived: true, disabled: false }), 'red');
    assert.equal(badgeColorFor(verdict, { archived: false, disabled: true }), 'red');
  }
  assert.deepEqual(
    buildHealthBadge({ health: { score: 82.46, verdict: 'excellent' }, live: { archived: false, disabled: false } }),
    {
      schemaVersion: 1,
      label: 'OpenRank Health',
      message: '82.5 · Excellent',
      color: 'brightgreen',
    },
  );
  assert.deepEqual(
    buildHealthBadge({ health: { score: 39, verdict: 'caution' }, live: { archived: true, disabled: false } }),
    { schemaVersion: 1, label: 'OpenRank Health', message: '39.0 · Caution', color: 'red' },
  );
  assert.deepEqual(
    buildHealthBadge({ health: { score: null, verdict: 'insufficient' }, live: null }),
    { schemaVersion: 1, label: 'OpenRank Health', message: 'N/A · Insufficient', color: 'lightgrey' },
  );
  assert.equal(
    badgeEndpointUrl('astral-sh/uv'),
    'https://img.shields.io/endpoint?url=https://lishangye.github.io/OpenRank/badges/astral-sh__uv.json',
  );
  assert.equal(badgeRepoUrl('astral-sh/uv'), 'https://lishangye.github.io/OpenRank/#/repo/astral-sh/uv');
  assert.match(
    badgeMarkdown('astral-sh/uv'),
    /^\[!\[OpenRank Health\]\(https:\/\/img\.shields\.io\/endpoint\?url=https:\/\/lishangye\.github\.io\/OpenRank\/badges\/astral-sh__uv\.json\)\]\(https:\/\/lishangye\.github\.io\/OpenRank\/#\/repo\/astral-sh\/uv\)$/,
  );
});

test('generated public/badges has one valid shields.io endpoint JSON per catalog repo', () => {
  const index = JSON.parse(readFileSync(path.join(ROOT, 'public/data/index.json'), 'utf8')) as {
    repos: Array<{ full_name: string }>;
  };
  const badgesDir = path.join(ROOT, 'public/badges');
  assert.equal(existsSync(badgesDir), true);
  const files = readdirSync(badgesDir).filter((name) => name.endsWith('.json'));
  assert.equal(files.length, 262);
  assert.equal(index.repos.length, 262);
  const allowedColors = new Set(Object.values(BADGE_COLORS).concat('red'));
  const expectedNames = new Set(index.repos.map((repo) => `${repoShardSlug(repo.full_name)}.json`));
  for (const file of files) {
    assert.ok(expectedNames.has(file), `unexpected badge file ${file}`);
    const badge = JSON.parse(readFileSync(path.join(badgesDir, file), 'utf8')) as Record<string, unknown>;
    assert.deepEqual(Object.keys(badge).sort(), ['color', 'label', 'message', 'schemaVersion']);
    assert.equal(badge.schemaVersion, 1);
    assert.equal(badge.label, 'OpenRank Health');
    assert.equal(typeof badge.message, 'string');
    assert.match(badge.message as string, /^(.+ · (Excellent|Good|Fair|Caution|Insufficient))$/);
    assert.ok(allowedColors.has(badge.color as string), `invalid color ${String(badge.color)}`);
  }
  const sample = JSON.parse(readFileSync(path.join(badgesDir, 'astral-sh__uv.json'), 'utf8')) as {
    message: string;
    color: string;
  };
  assert.match(sample.message, / · /);
  assert.equal(typeof sample.color, 'string');
});

test('local user data export/import validates payloads and supports merge and overwrite modes', () => {
  const storage = memoryStorage();
  storage.setItem('openrank:favorites', JSON.stringify(['alpha/one', 'beta/two']));
  storage.setItem('openrank:notes', JSON.stringify({ 'alpha/one': 'keep an eye on releases' }));
  storage.setItem('openrank:compare', JSON.stringify(['alpha/one', 'beta/two']));
  storage.setItem('openrank:action-plan', JSON.stringify({ 'alpha/one': ['risk-1'] }));

  const exported = exportUserData(storage);
  assert.equal(exported.version, USER_DATA_VERSION);
  assert.deepEqual(exported.favorites, ['alpha/one', 'beta/two']);
  assert.deepEqual(exported.notes, { 'alpha/one': 'keep an eye on releases' });
  assert.deepEqual(exported.compare, ['alpha/one', 'beta/two']);
  assert.deepEqual(exported.actionPlan, { 'alpha/one': ['risk-1'] });
  const serialized = serializeUserData(storage);
  assert.equal(JSON.parse(serialized).version, 1);

  const incoming = {
    version: 1,
    exportedAt: '2026-12-25T00:00:00.000Z',
    favorites: ['beta/two', 'gamma/three'],
    notes: { 'gamma/three': 'imported note' },
    compare: ['gamma/three'],
    actionPlan: { 'alpha/one': ['risk-2'], 'gamma/three': ['growth-1'] },
  };
  const merged = importUserData(incoming, 'merge', storage);
  assert.equal(merged.ok, true);
  assert.deepEqual(exportUserData(storage).favorites, ['alpha/one', 'beta/two', 'gamma/three']);
  assert.deepEqual(exportUserData(storage).compare, ['alpha/one', 'beta/two', 'gamma/three']);
  assert.deepEqual(exportUserData(storage).notes, {
    'alpha/one': 'keep an eye on releases',
    'gamma/three': 'imported note',
  });
  assert.deepEqual(exportUserData(storage).actionPlan, {
    'alpha/one': ['risk-1', 'risk-2'],
    'gamma/three': ['growth-1'],
  });

  const overwritten = importUserData(
    JSON.stringify({ ...incoming, favorites: ['only/one'], compare: ['only/one'] }),
    'overwrite',
    storage,
  );
  assert.equal(overwritten.ok, true);
  assert.deepEqual(exportUserData(storage).favorites, ['only/one']);
  assert.deepEqual(exportUserData(storage).notes, { 'gamma/three': 'imported note' });
  assert.deepEqual(exportUserData(storage).actionPlan, {
    'alpha/one': ['risk-2'],
    'gamma/three': ['growth-1'],
  });

  const invalidJson = parseUserDataImport('{not json');
  assert.equal(invalidJson.ok, false);
  assert.equal(!invalidJson.ok && invalidJson.errorKey, 'userData.invalidJson');

  const badPayloads: unknown[] = [
    null,
    [],
    { version: 2, favorites: [], notes: {}, compare: [], actionPlan: {} },
    { version: 1, favorites: 'alpha/one', notes: {}, compare: [], actionPlan: {} },
    { version: 1, favorites: ['not a repo'], notes: {}, compare: [], actionPlan: {} },
    { version: 1, favorites: ['../evil'], notes: {}, compare: [], actionPlan: {} },
    { version: 1, favorites: [], notes: { 'alpha/one': 123 }, compare: [], actionPlan: {} },
    { version: 1, favorites: [], notes: {}, compare: ['a/b', 'c/d', 'e/f', 'g/h'], actionPlan: {} },
    { version: 1, favorites: [], notes: {}, compare: [], actionPlan: { 'alpha/one': 'x' } },
    { version: 1, favorites: [], notes: {}, compare: [], actionPlan: { bad: ['x'] } },
  ];
  for (const payload of badPayloads) {
    const result = validateUserDataPayload(payload);
    assert.equal(result.ok, false, `should reject ${JSON.stringify(payload)}`);
  }
  const before = exportUserData(storage);
  const rejected = importUserData('{"version":1,"favorites":["bad"]}', 'overwrite', storage);
  assert.equal(rejected.ok, false);
  const after = exportUserData(storage);
  assert.deepEqual(
    { favorites: after.favorites, notes: after.notes, compare: after.compare, actionPlan: after.actionPlan },
    { favorites: before.favorites, notes: before.notes, compare: before.compare, actionPlan: before.actionPlan },
  );
});

test('user data import errors carry field and repo name for localized messages', () => {
  const storage = memoryStorage();

  const unsupportedVersion = validateUserDataPayload({
    version: 2,
    favorites: [],
    notes: {},
    compare: [],
    actionPlan: {},
  });
  const versionField = unsupportedVersion.ok ? undefined : unsupportedVersion.field;
  assert.equal(unsupportedVersion.ok, false);
  assert.equal(!unsupportedVersion.ok && unsupportedVersion.errorKey, 'userData.invalidField');
  assert.equal(versionField, 'version');

  const invalidRepo = validateUserDataPayload({
    version: 1,
    favorites: ['bad'],
    notes: {},
    compare: [],
    actionPlan: {},
  });
  const invalidRepoName = invalidRepo.ok ? undefined : invalidRepo.name;
  assert.equal(invalidRepo.ok, false);
  assert.equal(!invalidRepo.ok && invalidRepo.errorKey, 'userData.invalidRepo');
  assert.equal(invalidRepoName, 'bad');

  const importedVersionError = importUserData({ version: 2 }, 'merge', storage);
  assert.equal(importedVersionError.ok, false);
  assert.equal(importedVersionError.errorKey, 'userData.invalidField');
  assert.equal(importedVersionError.field, 'version');

  const importedRepoError = importUserData(
    { version: 1, favorites: ['bad'], notes: {}, compare: [], actionPlan: {} },
    'merge',
    storage,
  );
  assert.equal(importedRepoError.ok, false);
  assert.equal(importedRepoError.errorKey, 'userData.invalidRepo');
  assert.equal(importedRepoError.name, 'bad');

  for (const lang of ['en', 'zh'] as const) {
    const fieldMessage = translate(lang, 'userData.invalidField', {
      field: versionField || '—',
      name: '—',
    });
    assert.ok(fieldMessage.includes('version'), `${lang} field message was: ${fieldMessage}`);
    const repoMessage = translate(lang, 'userData.invalidRepo', {
      field: '—',
      name: invalidRepoName || '—',
    });
    assert.ok(repoMessage.includes('bad'), `${lang} repo message was: ${repoMessage}`);
  }
});

function failingUserDataStorage(
  initial: Record<string, string>,
  options: {
    getFailKey?: string;
    setFailKey?: string;
    rollbackFailKey?: string;
    removeFailKey?: string;
  } = {},
) {
  const map = new Map(Object.entries(initial));
  const setCounts = new Map<string, number>();
  return {
    map,
    getItem(key: string) {
      if (key === options.getFailKey) throw new Error(`read blocked: ${key}`);
      return map.get(key) ?? null;
    },
    setItem(key: string, value: string) {
      const count = (setCounts.get(key) ?? 0) + 1;
      setCounts.set(key, count);
      if (key === options.setFailKey) throw new Error(`write blocked: ${key}`);
      if (key === options.rollbackFailKey && count >= 2) {
        throw new Error(`restore blocked: ${key}`);
      }
      map.set(key, value);
    },
    removeItem(key: string) {
      if (key === options.removeFailKey) throw new Error(`remove blocked: ${key}`);
      map.delete(key);
    },
  };
}

function captureUserDataNotifications<T>(run: () => T): { result: T; notifications: number } {
  const originalWindow = (globalThis as { window?: unknown }).window;
  let notifications = 0;
  (globalThis as { window?: unknown }).window = {
    dispatchEvent: () => {
      notifications += 1;
      return true;
    },
  };
  try {
    return { result: run(), notifications };
  } finally {
    (globalThis as { window?: unknown }).window = originalWindow;
  }
}

const STORAGE_IMPORT_KEYS = [FAVORITES_KEY, NOTES_KEY, COMPARE_KEY, ACTION_PLAN_KEY] as const;

const validImportPayload = {
  version: 1,
  exportedAt: '2026-12-31T00:00:00.000Z',
  favorites: ['new/one', 'new/two'],
  notes: { 'new/one': 'fresh note' },
  compare: ['new/one'],
  actionPlan: { 'new/two': ['growth-1'] },
};

test('user data import restores every snapshotted key when any storage write fails', () => {
  const initial: Record<string, string> = {
    [FAVORITES_KEY]: JSON.stringify(['old/one']),
    // NOTES_KEY is intentionally absent to verify rollback removes newly created keys.
    [COMPARE_KEY]: '',
    [ACTION_PLAN_KEY]: JSON.stringify({ 'old/one': ['risk-1'] }),
  };
  for (const mode of ['merge', 'overwrite'] as const) {
    for (const failKey of STORAGE_IMPORT_KEYS) {
      const storage = failingUserDataStorage(initial, { setFailKey: failKey });
      const { result, notifications } = captureUserDataNotifications(() =>
        importUserData(validImportPayload, mode, storage),
      );
      assert.equal(result.ok, false, `${mode}/${failKey} should fail`);
      assert.equal(result.rollbackFailed, undefined, `${mode}/${failKey} rollback should succeed`);
      assert.equal(notifications, 0, `${mode}/${failKey} must not notify`);
      for (const key of STORAGE_IMPORT_KEYS) {
        assert.equal(
          storage.map.has(key),
          key in initial,
          `${mode}/${failKey} presence mismatch for ${key}`,
        );
        if (key in initial) {
          assert.equal(storage.map.get(key), initial[key], `${mode}/${failKey} value mismatch for ${key}`);
        }
      }
    }
  }
});

test('user data import writes all four stores and notifies exactly once on success', () => {
  for (const mode of ['merge', 'overwrite'] as const) {
    const storage = failingUserDataStorage({
      [FAVORITES_KEY]: JSON.stringify(['old/one']),
      [NOTES_KEY]: JSON.stringify({ 'old/one': 'keep' }),
      [COMPARE_KEY]: JSON.stringify(['old/one']),
      [ACTION_PLAN_KEY]: JSON.stringify({ 'old/one': ['risk-1'] }),
    });
    const { result, notifications } = captureUserDataNotifications(() =>
      importUserData(validImportPayload, mode, storage),
    );
    assert.equal(result.ok, true, `${mode} should succeed`);
    assert.equal(notifications, 1, `${mode} should notify once`);
    const persisted = exportUserData(storage);
    if (mode === 'merge') {
      assert.deepEqual(persisted.favorites, ['old/one', 'new/one', 'new/two']);
      assert.deepEqual(persisted.notes, { 'old/one': 'keep', 'new/one': 'fresh note' });
      assert.deepEqual(persisted.compare, ['old/one', 'new/one']);
      assert.deepEqual(persisted.actionPlan, { 'old/one': ['risk-1'], 'new/two': ['growth-1'] });
    } else {
      assert.deepEqual(persisted.favorites, validImportPayload.favorites);
      assert.deepEqual(persisted.notes, validImportPayload.notes);
      assert.deepEqual(persisted.compare, validImportPayload.compare);
      assert.deepEqual(persisted.actionPlan, validImportPayload.actionPlan);
    }
  }
});

test('user data import aborts without writing when any snapshot read fails', () => {
  const initial: Record<string, string> = {
    [FAVORITES_KEY]: JSON.stringify(['old/one']),
    [NOTES_KEY]: JSON.stringify({ 'old/one': 'keep' }),
    [COMPARE_KEY]: JSON.stringify(['old/one']),
    [ACTION_PLAN_KEY]: JSON.stringify({ 'old/one': ['risk-1'] }),
  };
  for (const mode of ['merge', 'overwrite'] as const) {
    for (const getFailKey of STORAGE_IMPORT_KEYS) {
      const storage = failingUserDataStorage(initial, { getFailKey });
      const { result, notifications } = captureUserDataNotifications(() =>
        importUserData(validImportPayload, mode, storage),
      );
      assert.equal(result.ok, false, `${mode}/${getFailKey} should fail`);
      assert.match(result.error ?? '', /read failed/, `${mode}/${getFailKey} error should mention read`);
      assert.equal(notifications, 0, `${mode}/${getFailKey} must not notify`);
      assert.deepEqual(Object.fromEntries(storage.map), initial);
    }
  }
});

test('user data import reports rollback failures without throwing, notifying or claiming success', () => {
  const initial: Record<string, string> = {
    [FAVORITES_KEY]: JSON.stringify(['old/one']),
    [NOTES_KEY]: JSON.stringify({ 'old/one': 'keep' }),
    [COMPARE_KEY]: JSON.stringify(['old/one']),
    [ACTION_PLAN_KEY]: JSON.stringify({ 'old/one': ['risk-1'] }),
  };
  const restoreFailStorage = failingUserDataStorage(initial, {
    setFailKey: NOTES_KEY,
    rollbackFailKey: FAVORITES_KEY,
  });
  const restoreResult = captureUserDataNotifications(() =>
    importUserData(validImportPayload, 'overwrite', restoreFailStorage),
  );
  assert.equal(restoreResult.result.ok, false);
  assert.equal(restoreResult.result.rollbackFailed, true);
  assert.match(restoreResult.result.error ?? '', /rollback failed/);
  assert.equal(restoreResult.notifications, 0);
  assert.equal(restoreFailStorage.map.get(FAVORITES_KEY), JSON.stringify(['new/one', 'new/two']));
  assert.equal(restoreFailStorage.map.get(NOTES_KEY), initial[NOTES_KEY]);

  const missingKeyInitial: Record<string, string> = {
    [FAVORITES_KEY]: JSON.stringify(['old/one']),
    [COMPARE_KEY]: JSON.stringify(['old/one']),
    [ACTION_PLAN_KEY]: JSON.stringify({ 'old/one': ['risk-1'] }),
  };
  const removeFailStorage = failingUserDataStorage(missingKeyInitial, {
    setFailKey: COMPARE_KEY,
    removeFailKey: NOTES_KEY,
  });
  const removeResult = captureUserDataNotifications(() =>
    importUserData(validImportPayload, 'overwrite', removeFailStorage),
  );
  assert.equal(removeResult.result.ok, false);
  assert.equal(removeResult.result.rollbackFailed, true);
  assert.match(removeResult.result.error ?? '', /rollback failed/);
  assert.equal(removeResult.notifications, 0);
  assert.equal(removeFailStorage.map.get(FAVORITES_KEY), missingKeyInitial[FAVORITES_KEY]);
  assert.equal(removeFailStorage.map.has(NOTES_KEY), true);
});

function displayedImportError(result: UserDataImportResult, lang: 'zh' | 'en'): string {
  const message = result.errorKey
    ? translate(lang, result.errorKey, { field: result.field || '—', name: result.name || '—' })
    : result.error ?? '';
  return translate(lang, 'userData.importError', { error: message });
}

test('user data import uses distinct bilingual storage errors while preserving validation and success paths', () => {
  const initial: Record<string, string> = {
    [FAVORITES_KEY]: JSON.stringify(['old/one']),
    [NOTES_KEY]: JSON.stringify({ 'old/one': 'keep' }),
    [COMPARE_KEY]: JSON.stringify(['old/one']),
    [ACTION_PLAN_KEY]: JSON.stringify({ 'old/one': ['risk-1'] }),
  };

  const read = captureUserDataNotifications(() =>
    importUserData(
      validImportPayload,
      'merge',
      failingUserDataStorage(initial, { getFailKey: NOTES_KEY }),
    ),
  );
  const unavailable = importUserData(validImportPayload, 'merge', null);
  const write = captureUserDataNotifications(() =>
    importUserData(
      validImportPayload,
      'merge',
      failingUserDataStorage(initial, { setFailKey: NOTES_KEY }),
    ),
  );
  const rollback = captureUserDataNotifications(() =>
    importUserData(
      validImportPayload,
      'merge',
      failingUserDataStorage(initial, {
        setFailKey: NOTES_KEY,
        rollbackFailKey: FAVORITES_KEY,
      }),
    ),
  );
  assert.equal(read.result.errorKey, 'userData.storageReadError');
  assert.equal(unavailable.errorKey, 'userData.storageReadError');
  assert.equal(write.result.errorKey, 'userData.storageWriteError');
  assert.equal(write.result.rollbackFailed, undefined);
  assert.equal(rollback.result.errorKey, 'userData.storageRollbackError');
  assert.equal(rollback.result.rollbackFailed, true);
  assert.equal(read.notifications, 0);
  assert.equal(write.notifications, 0);
  assert.equal(rollback.notifications, 0);

  for (const lang of ['zh', 'en'] as const) {
    const formatError = translate(lang, 'userData.invalidPayload');
    const readMessage = translate(lang, 'userData.storageReadError');
    const writeMessage = translate(lang, 'userData.storageWriteError');
    const rollbackMessage = translate(lang, 'userData.storageRollbackError');
    assert.notEqual(readMessage, formatError);
    assert.notEqual(writeMessage, formatError);
    assert.notEqual(rollbackMessage, formatError);
    assert.notEqual(readMessage, writeMessage);
    assert.notEqual(writeMessage, rollbackMessage);
    assert.notEqual(readMessage, rollbackMessage);
    if (lang === 'en') {
      assert.doesNotMatch(readMessage, /[\u3400-\u9fff]/);
      assert.doesNotMatch(writeMessage, /[\u3400-\u9fff]/);
      assert.doesNotMatch(rollbackMessage, /[\u3400-\u9fff]/);
    }
  }
  assert.match(translate('zh', 'userData.storageReadError'), /本机存储/);
  assert.match(translate('en', 'userData.storageReadError'), /local storage/i);
  assert.match(translate('zh', 'userData.storageWriteError'), /恢复/);
  assert.match(translate('en', 'userData.storageWriteError'), /restore/i);
  assert.match(translate('zh', 'userData.storageRollbackError'), /部分写入/);
  assert.match(translate('zh', 'userData.storageRollbackError'), /核对/);
  assert.match(translate('en', 'userData.storageRollbackError'), /partially written/i);
  assert.match(translate('en', 'userData.storageRollbackError'), /review/i);
  assert.match(displayedImportError(read.result, 'zh'), /导入失败：.*本机存储/);
  assert.match(displayedImportError(read.result, 'en'), /Import failed: .*local storage/i);
  assert.match(displayedImportError(write.result, 'zh'), /写入本机存储失败/);
  assert.match(displayedImportError(write.result, 'en'), /Failed to write local storage/i);
  assert.match(displayedImportError(rollback.result, 'zh'), /本地数据可能已部分写入/);
  assert.match(displayedImportError(rollback.result, 'en'), /local data may be partially written/i);

  const invalidJson = importUserData('{not json', 'merge', failingUserDataStorage(initial));
  const invalidVersion = importUserData({ version: 2 }, 'merge', failingUserDataStorage(initial));
  assert.equal(invalidJson.errorKey, 'userData.invalidJson');
  assert.equal(invalidVersion.errorKey, 'userData.invalidField');
  assert.match(displayedImportError(invalidJson, 'zh'), /不是合法的 JSON/);
  assert.match(displayedImportError(invalidJson, 'en'), /Not valid JSON/);
  assert.match(displayedImportError(invalidVersion, 'zh'), /字段 version 格式不正确/);
  assert.match(displayedImportError(invalidVersion, 'en'), /Field version has an invalid format/);

  const successStorage = failingUserDataStorage(initial);
  const success = captureUserDataNotifications(() =>
    importUserData(validImportPayload, 'overwrite', successStorage),
  );
  assert.equal(success.result.ok, true);
  assert.equal(success.result.errorKey, undefined);
  assert.equal(success.result.rollbackFailed, undefined);
  assert.equal(success.notifications, 1);
  const persisted = exportUserData(successStorage);
  assert.deepEqual(persisted.favorites, validImportPayload.favorites);
  assert.deepEqual(persisted.notes, validImportPayload.notes);
  assert.deepEqual(persisted.compare, validImportPayload.compare);
  assert.deepEqual(persisted.actionPlan, validImportPayload.actionPlan);
});
