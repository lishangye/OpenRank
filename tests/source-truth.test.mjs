import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync, readFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import {
  OPENDIGGER_SOURCE,
  buildIndex,
  validateDataset,
  validateIndex,
  validateInsights,
} from '../scripts/lib/data.mjs';
import {
  getMetricsFreshness,
  getForecastFreshness,
  applyFreshnessToRepo,
  capConfidenceForFreshness,
} from '../scripts/lib/freshness.mjs';
import { forecastOpenrank } from '../scripts/lib/forecast.mjs';
import { normalizeLiveMetadata } from '../scripts/lib/live.mjs';
import { repoShardFilename } from '../scripts/lib/shard.mjs';
import { runSync } from '../scripts/sync.mjs';

const NOW = '2026-12-20T00:00:00.000Z';

function periodRange(startYear, startMonth, count) {
  const out = [];
  let index = startYear * 12 + (startMonth - 1);
  for (let i = 0; i < count; i += 1) {
    const year = Math.floor(index / 12);
    const month = (index % 12) + 1;
    out.push(`${year}-${String(month).padStart(2, '0')}`);
    index += 1;
  }
  return out;
}

function openDiggerPayload(endpoint, months, base = 10) {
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
        ? base + index
        : endpoint === 'stars'
          ? 5
          : endpoint === 'participants'
            ? 10
            : endpoint === 'new_contributors'
              ? 2
              : endpoint === 'issues_new'
                ? 4
                : endpoint === 'issues_closed'
                  ? 3
                  : 20,
    ]),
  );
}

function previousRepo(fullName, { sourceCurrent = false, period = '2026-11', openrank = 55 } = {}) {
  const [owner, repo] = fullName.split('/');
  const metrics = periodRange(2026, 6, 6).map((month) => ({
    period: month,
    openrank,
    stars: 5,
    activity: 20,
    attention: 20,
    participants: 10,
    issueResponse7d: 0.9,
    issuesNew: 4,
    issuesClosed: 3,
    changeRequests: 1,
    newContributors: 2,
  }));
  return {
    full_name: fullName,
    owner,
    repo,
    description: 'previous',
    language: 'TypeScript',
    stars: 1,
    openrank,
    period,
    tags: [],
    segments: ['legacy'],
    domain: 'ai',
    source: 'legacy',
    createdAt: '2024-01-01T00:00:00.000Z',
    pushedAt: '2024-01-01T00:00:00.000Z',
    addedAt: '2024-01-01T00:00:00.000Z',
    metrics,
    ...(sourceCurrent
      ? {
          metricsSource: {
            id: OPENDIGGER_SOURCE.id,
            baseUrl: OPENDIGGER_SOURCE.baseUrl,
            version: OPENDIGGER_SOURCE.version,
            fetchedAt: '2026-12-01T00:00:00.000Z',
            windowMonths: 12,
          },
          fieldStatus: {
            openrank: {
              source: OPENDIGGER_SOURCE.id,
              status: 'measured',
              latestPeriod: '2026-11',
              missing: false,
              fetchedAt: '2026-12-01T00:00:00.000Z',
            },
          },
        }
      : {}),
    live: null,
    forecast: {
      horizonMonths: 6,
      method: 'damped-log-linear-trend',
      sourcePeriod: '2024-10',
      sourceValue: 9999,
      points: periodRange(2024, 11, 6).map((month) => ({ month, openrank: 9999 })),
      direction: 'rising',
      changePct: 10,
      confidence: 'high',
      backtestMape: 1,
      backtestPoints: 3,
      volatilityPct: 1,
      bandPct: 10,
    },
    forecastReason: null,
    health: {
      score: null,
      rawScore: null,
      historicalScore: null,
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
      flags: [],
      summary: 'old snapshot',
      liveActivity: { status: 'unknown', daysSincePush: null, daysSinceRelease: null, activityScore: null },
      liveGuardrail: null,
    },
    review: 'old review',
    reviewSource: 'rule',
  };
}

test('freshness helpers compare monthly periods without hardcoded dates', () => {
  const fresh = getMetricsFreshness('2026-11', NOW);
  assert.equal(fresh.status, 'fresh');
  assert.equal(fresh.lagMonths, 1);
  assert.equal(fresh.expired, false);

  const stale = getMetricsFreshness('2026-09', NOW);
  assert.equal(stale.status, 'stale');
  assert.equal(stale.expired, false);
  assert.equal(stale.stale, true);

  const expired = getMetricsFreshness('2024-10', NOW);
  assert.equal(expired.status, 'expired');
  assert.equal(expired.expired, true);
  assert.equal(capConfidenceForFreshness('high', expired), 'low');
  assert.equal(capConfidenceForFreshness('high', fresh), 'high');
  assert.equal(capConfidenceForFreshness('insufficient', expired), 'insufficient');

  // Month boundary: same month is fresh; a future period is not flagged stale.
  assert.equal(getMetricsFreshness('2026-12', '2026-12-01T00:00:00.000Z').lagMonths, 0);
  assert.equal(getMetricsFreshness('2026-12', '2026-12-31T23:59:59.000Z').status, 'fresh');
  assert.equal(getMetricsFreshness('2026-12', '2027-01-01T00:00:00.000Z').lagMonths, 1);
  assert.equal(getMetricsFreshness(null, NOW).status, 'missing');
  assert.equal(getMetricsFreshness('2026-11', null).status, 'unknown');

  const activeForecast = {
    sourcePeriod: '2026-11',
    horizonMonths: 6,
    points: [{ month: '2027-05', openrank: 12 }],
  };
  assert.equal(getForecastFreshness(activeForecast, NOW).expired, false);
  const oldForecast = {
    sourcePeriod: '2024-10',
    horizonMonths: 6,
    points: [{ month: '2025-04', openrank: 12 }],
  };
  assert.equal(getForecastFreshness(oldForecast, NOW).expired, true);
  assert.equal(
    getForecastFreshness({ sourcePeriod: '2026-11', horizonMonths: 6, points: [{ month: '2027-05', openrank: 1 }] }, '2027-06-01T00:00:00Z').expired,
    true,
  );

  const futureForecast = forecastOpenrank(
    periodRange(2026, 1, 11).map((period, index) => ({ period, openrank: 10 + index })),
    { now: NOW, sourceId: OPENDIGGER_SOURCE.id, expectedSourceId: OPENDIGGER_SOURCE.id },
  );
  assert.ok(futureForecast.forecast);
  assert.equal(futureForecast.forecast.expired, false);
  assert.equal(futureForecast.forecast.sourceId, OPENDIGGER_SOURCE.id);
  const untrusted = forecastOpenrank(
    periodRange(2026, 1, 11).map((period, index) => ({ period, openrank: 10 + index })),
    { now: NOW, sourceId: null, expectedSourceId: OPENDIGGER_SOURCE.id },
  );
  assert.equal(untrusted.forecast, null);
  assert.equal(untrusted.reason, 'untrusted_source');

  const expiredRepo = applyFreshnessToRepo(
    {
      full_name: 'a/b',
      owner: 'a',
      repo: 'b',
      description: null,
      language: null,
      stars: 0,
      openrank: 1,
      period: '2024-10',
      tags: [],
      segments: ['radar'],
      domain: 'other',
      source: 'github',
      createdAt: null,
      pushedAt: null,
      addedAt: null,
      metrics: [{ period: '2024-10', openrank: 1 }],
      health: {
        score: 70,
        verdict: 'good',
        verdictLabel: '良好',
        confidence: 'high',
        dataCoverage: 1,
        dimensions: { activity: 70, community: 70, growth: 70, sustainability: 70, influence: 70 },
        flags: [],
        summary: '综合健康分 70.0（良好，置信度高）。',
      },
      live: null,
      forecast: {
        horizonMonths: 6,
        method: 'damped-log-linear-trend',
        sourcePeriod: '2024-10',
        sourceValue: 1,
        points: [{ month: '2025-04', openrank: 2 }],
        direction: 'rising',
        changePct: 100,
        confidence: 'high',
        backtestMape: null,
        backtestPoints: 0,
        volatilityPct: null,
        bandPct: 10,
      },
      forecastReason: null,
      review: 'x',
      reviewSource: 'rule',
    },
    { asOf: NOW },
  );
  assert.equal(expiredRepo.health.confidence, 'low');
  assert.match(expiredRepo.health.summary, /置信度低/);
  assert.ok(expiredRepo.health.flags.some((flag) => flag.id === 'sample-expired'));
  assert.equal(expiredRepo.forecast.expired, true);
});

test('real zero values stay measured while GitHub live metadata carries zero stars and dates', () => {
  const live = normalizeLiveMetadata(
    {
      full_name: 'Zero/Repo',
      stargazers_count: 0,
      pushed_at: '2026-12-01T00:00:00Z',
      created_at: '2024-01-01T00:00:00Z',
      updated_at: '2026-12-01T00:00:00Z',
      archived: true,
      disabled: false,
      forks_count: 0,
      open_issues_count: 0,
      license: null,
      topics: [],
    },
    null,
    { fetchedAt: NOW, releaseStatus: 'none' },
  );
  assert.equal(live.stars, 0);
  assert.equal(live.fullName, 'Zero/Repo');
  assert.equal(live.archived, true);
  assert.equal(live.pushedAt, '2026-12-01T00:00:00.000Z');
});

test('offline fixture sync isolates old source data, updates stars, aliases renames with case, and monitors fields', async () => {
  const root = mkdtempSync(path.join(os.tmpdir(), 'openrank-source-truth-'));
  try {
    mkdirSync(path.join(root, 'scripts'), { recursive: true });
    mkdirSync(path.join(root, 'public', 'data'), { recursive: true });
    writeFileSync(
      path.join(root, 'scripts', 'legacy-repos.json'),
      JSON.stringify([
        {
          full_name: 'old/legacy',
          owner: 'old',
          repo: 'legacy',
          description: 'legacy seed',
          language: 'TypeScript',
          stars: 999,
          tags: ['ai'],
          openrank: 123,
          period: '2020-01',
        },
        {
          full_name: 'empty/legacy',
          owner: 'empty',
          repo: 'legacy',
          description: 'empty metrics',
          language: 'Go',
          stars: 7,
          tags: [],
          openrank: 88,
          period: '2020-01',
        },
        {
          full_name: 'zero/legacy',
          owner: 'zero',
          repo: 'legacy',
          description: 'zero metrics',
          language: 'Rust',
          stars: 5,
          tags: [],
        },
        {
          full_name: 'oldfail/repo',
          owner: 'oldfail',
          repo: 'repo',
          description: 'old source failure',
          language: 'Python',
          stars: 9,
          tags: [],
          openrank: 77,
          period: '2020-01',
        },
        {
          full_name: 'retry/repo',
          owner: 'retry',
          repo: 'repo',
          description: 'same source fallback',
          language: 'Python',
          stars: 2,
          tags: [],
        },
      ]),
    );
    writeFileSync(
      path.join(root, 'scripts', 'curated-repos.json'),
      JSON.stringify([
        {
          full_name: 'NewOwner/NewName',
          owner: 'NewOwner',
          repo: 'NewName',
          description: 'new canonical entry',
          language: 'TypeScript',
          stars: 1,
          tags: ['ai'],
          domain: 'ai',
        },
        {
          full_name: 'Good/Repo',
          owner: 'Good',
          repo: 'Repo',
          description: 'good repo',
          language: 'Python',
          stars: 1,
          tags: ['ai'],
          domain: 'ai',
        },
        {
          full_name: 'Truncated/Repo',
          owner: 'Truncated',
          repo: 'Repo',
          description: 'old openrank outside 12-month union',
          language: 'Go',
          stars: 1,
          tags: ['ai'],
          domain: 'ai',
        },
      ]),
    );
    writeFileSync(
      path.join(root, 'scripts', 'sources.json'),
      JSON.stringify({ manualRepos: [], searchQueries: [] }),
    );

    // Simulate a checkout that still contains the old-source snapshot.
    const oldGood = previousRepo('Good/Repo', { openrank: 9999, period: '2024-10' });
    oldGood.review = 'old LLM review 9999 2024-10';
    oldGood.reviewSource = 'llm';
    oldGood.metrics = periodRange(2024, 1, 10).map((month) => ({
      ...oldGood.metrics[0],
      period: month,
      openrank: 9999,
    }));
    oldGood.openrank = 9999;
    const oldFailPrev = previousRepo('OldFail/Repo', { openrank: 77, period: '2024-10' });
    const sameSourceRetry = previousRepo('Retry/Repo', { sourceCurrent: true, openrank: 55 });
    const previousRepos = [oldGood, oldFailPrev, sameSourceRetry];
    const previousIndex = buildIndex(previousRepos, { generatedAt: '2026-12-25T00:00:00.000Z' });
    writeFileSync(path.join(root, 'public', 'data', 'index.json'), JSON.stringify(previousIndex));
    mkdirSync(path.join(root, 'public', 'data', 'repos'), { recursive: true });
    for (const repo of previousRepos) {
      writeFileSync(
        path.join(root, 'public', 'data', 'repos', repoShardFilename(repo.full_name)),
        JSON.stringify(repo),
      );
    }

    const calls = [];
    const months = periodRange(2026, 6, 6);
    const githubRepos = {
      'old/legacy': { full_name: 'NewOwner/NewName', stars: 321, archived: false },
      'newowner/newname': { full_name: 'NewOwner/NewName', stars: 321, archived: false },
      'good/repo': { full_name: 'Good/Repo', stars: 4321, archived: false },
      'truncated/repo': { full_name: 'Truncated/Repo', stars: 9, archived: false },
      'empty/legacy': { full_name: 'Empty/Legacy', stars: 12, archived: false },
      'zero/legacy': { full_name: 'Zero/Legacy', stars: 0, archived: true },
      'oldfail/repo': { full_name: 'OldFail/Repo', stars: 77, archived: false },
      'retry/repo': { full_name: 'Retry/Repo', stars: 88, archived: false },
    };
    const json = (body, status = 200) =>
      new Response(JSON.stringify(body), {
        status,
        headers: { 'content-type': 'application/json' },
      });
    const fetchImpl = async (input) => {
      const url = String(input);
      calls.push(url);
      if (url.startsWith('https://api.github.com/repos/')) {
        const parts = url.split('/');
        const lookup = `${parts[4]}/${parts[5]}`.toLowerCase();
        if (url.endsWith('/releases/latest')) return json({ message: 'none' }, 404);
        const repo = githubRepos[lookup];
        if (!repo) return json({ message: 'not found' }, 404);
        const [owner, name] = repo.full_name.split('/');
        return json({
          name,
          full_name: repo.full_name,
          html_url: `https://github.com/${repo.full_name}`,
          description: 'fixture',
          fork: false,
          created_at: '2024-01-01T00:00:00Z',
          updated_at: '2026-12-01T00:00:00Z',
          pushed_at: '2026-12-01T00:00:00Z',
          stargazers_count: repo.stars,
          forks_count: 1,
          open_issues_count: 0,
          language: 'TypeScript',
          topics: ['ai'],
          archived: repo.archived,
          disabled: false,
          license: { spdx_id: 'MIT' },
          default_branch: 'main',
          owner: { login: owner },
        });
      }
      if (url.startsWith(`${OPENDIGGER_SOURCE.baseUrl}/`)) {
        const rest = url.slice(OPENDIGGER_SOURCE.baseUrl.length + 1);
        const [owner, repo, file] = rest.split('/');
        const endpoint = file.replace(/\.json$/, '');
        const key = `${owner}/${repo}`;
        if (key === 'Good/Repo') {
          const payload = openDiggerPayload(endpoint, months, 100);
          if (endpoint === 'openrank') {
            return json({ ...payload, '2026-00': 123, '2026-13': 456, '2027-01': 999 });
          }
          return json(payload);
        }
        if (key === 'Truncated/Repo') {
          if (endpoint === 'openrank') {
            return json({ '2025-09': 96.08, '2025-10': 0.54, '2026-13': 1, '2027-01': 2 });
          }
          return json(openDiggerPayload(endpoint, months, 30));
        }
        if (key === 'NewOwner/NewName') return json(openDiggerPayload(endpoint, months, 50));
        if (key === 'Zero/Legacy') {
          if (endpoint === 'issue_response_time') {
            return json({ avg: {}, levels: Object.fromEntries(months.map((month) => [month, [0, 0, 0, 0]])) });
          }
          return json(Object.fromEntries(months.map((month) => [month, 0])));
        }
        if (key === 'Empty/Legacy') {
          return endpoint === 'openrank' ? json({}) : json({ message: 'not found' }, 404);
        }
        if (key === 'OldFail/Repo') {
          if (endpoint === 'openrank') throw new TypeError('network down');
          return json({ message: 'not found' }, 404);
        }
        if (key === 'Retry/Repo') {
          if (endpoint === 'openrank') throw new TypeError('network down');
          return json(openDiggerPayload(endpoint, months, 30));
        }
        return json({ message: 'unexpected path ' + key }, 404);
      }
      return json({ message: 'unexpected' }, 404);
    };

    const result = await runSync({
      root,
      fetchImpl,
      token: 'fixture-token',
      now: new Date(NOW),
    });
    assert.equal(result.ok, true, JSON.stringify(result.errors ?? []));
    const dataDir = path.join(root, 'public', 'data');
    const index = JSON.parse(readFileSync(path.join(dataDir, 'index.json'), 'utf8'));
    const meta = JSON.parse(readFileSync(path.join(dataDir, 'meta.json'), 'utf8'));
    const insights = JSON.parse(readFileSync(path.join(dataDir, 'insights.json'), 'utf8'));
    const shards = index.repos.map((entry) =>
      JSON.parse(readFileSync(path.join(dataDir, 'repos', repoShardFilename(entry.full_name)), 'utf8')),
    );
    assert.deepEqual(validateDataset(shards), { ok: true, errors: [] });
    assert.deepEqual(validateIndex(index, shards), { ok: true, errors: [] });
    assert.deepEqual(validateInsights(insights, shards), { ok: true, errors: [] });

    const names = shards.map((repo) => repo.full_name);
    assert.equal(new Set(names.map((name) => name.toLowerCase())).size, names.length);
    assert.equal(names.filter((name) => name === 'NewOwner/NewName').length, 1);
    const renamed = shards.find((repo) => repo.full_name === 'NewOwner/NewName');
    assert.ok(renamed);
    assert.deepEqual(renamed.aliases, ['old/legacy']);
    assert.equal(renamed.stars, 321);
    assert.equal(renamed.fieldStatus.totalStars.status, 'measured');
    assert.equal(renamed.metricsSource.id, OPENDIGGER_SOURCE.id);
    assert.equal(renamed.metricsSource.version, OPENDIGGER_SOURCE.version);
    assert.equal(renamed.metricsSource.baseUrl, 'https://oss.open-digger.cn/github');
    assert.ok(renamed.metrics.every((row) => row.period.startsWith('2026-')));
    assert.equal(renamed.forecast.sourceId, OPENDIGGER_SOURCE.id);
    assert.equal(renamed.forecast.expired, false);
    assert.ok(calls.some((url) => url.includes('/NewOwner/NewName/openrank.json')));
    assert.equal(
      calls.some((url) => url.startsWith(OPENDIGGER_SOURCE.baseUrl) && url.includes('/old/legacy/')),
      false,
    );

    const zero = shards.find((repo) => repo.full_name === 'Zero/Legacy');
    assert.ok(zero);
    assert.equal(zero.stars, 0);
    assert.equal(zero.fieldStatus.totalStars.status, 'measured');
    assert.equal(zero.openrank, 0);
    assert.equal(zero.fieldStatus.openrank.status, 'measured');
    assert.equal(zero.fieldStatus.openrank.missing, false);
    assert.equal(zero.fieldStatus.openrank.latestPeriod, '2026-11');

    const empty = shards.find((repo) => repo.full_name === 'Empty/Legacy');
    assert.ok(empty);
    assert.equal(empty.openrank, null);
    assert.equal(empty.period, null);
    assert.equal(empty.metrics.length, 0);
    assert.equal(empty.fieldStatus.openrank.status, 'missing');
    assert.equal(empty.fieldStatus.openrank.missing, true);
    assert.equal(empty.forecast, null);
    assert.equal(empty.forecastReason, 'missing_series');
    assert.equal(empty.stars, 12);
    assert.equal(empty.fieldStatus.totalStars.status, 'measured');

    const good = shards.find((repo) => repo.full_name === 'Good/Repo');
    assert.ok(good);
    assert.equal(good.openrank, 105);
    assert.equal(good.period, '2026-11');
    assert.equal(good.reviewSource, 'rule');
    assert.equal(good.review.includes('old LLM review'), false);
    assert.match(good.review, /105\.00/);
    assert.match(good.review, /2026-11/);
    assert.match(good.review, /4,321 Stars/);
    assert.equal(good.reviewContext.sourceId, OPENDIGGER_SOURCE.id);
    assert.equal(good.reviewContext.stars, 4321);

    const truncated = shards.find((repo) => repo.full_name === 'Truncated/Repo');
    assert.ok(truncated);
    assert.equal(truncated.openrank, 0.54);
    assert.equal(truncated.period, '2025-10');
    assert.equal(truncated.fieldStatus.openrank.status, 'measured');
    assert.equal(truncated.fieldStatus.openrank.latestPeriod, '2025-10');
    assert.ok(truncated.metrics.some((row) => row.period === '2025-10' && row.openrank === 0.54));
    assert.equal(truncated.metrics.some((row) => row.period === '2026-00' || row.period === '2026-13' || row.period === '2027-01'), false);
    assert.equal(truncated.forecast, null);
    assert.ok(good.metrics.every((row) => row.period.startsWith('2026-')));
    assert.equal(good.forecast.expired, false);
    assert.equal(good.metricsSource.id, OPENDIGGER_SOURCE.id);

    const oldFail = shards.find((repo) => repo.full_name === 'OldFail/Repo');
    assert.ok(oldFail);
    assert.equal(oldFail.fieldStatus.openrank.status, 'missing');
    assert.equal(oldFail.openrank, null);
    assert.equal(oldFail.metrics.length, 0);

    const retry = shards.find((repo) => repo.full_name === 'Retry/Repo');
    assert.ok(retry);
    assert.equal(retry.fieldStatus.openrank.status, 'fallback');
    assert.equal(retry.fieldStatus.openrank.missing, false);
    assert.equal(retry.fieldStatus.openrank.latestPeriod, '2026-11');
    assert.equal(retry.fieldStatus.openrank.fetchedAt, '2026-12-01T00:00:00.000Z');
    assert.equal(retry.fieldStatus.openrank.checkedAt, NOW);
    assert.equal(retry.openrank, 55);

    assert.equal(meta.sources.opendigger.root, 'https://oss.open-digger.cn/github');
    assert.equal(meta.sources.opendigger.sourceId, OPENDIGGER_SOURCE.id);
    assert.equal(meta.sources.opendigger.sourceVersion, OPENDIGGER_SOURCE.version);
    assert.ok(meta.sources.opendigger.legacySourceReposIgnored >= 2);
    assert.ok(meta.sources.opendigger.fallbackFields >= 1);
    assert.ok(meta.monitoring.fields.openrank.present >= 4);
    assert.ok(meta.monitoring.fields.openrank.missing >= 2);
    assert.equal(meta.monitoring.fields.openrank.fallback, 1);
    assert.equal(meta.monitoring.aliases.repos >= 1, true);
    assert.equal(meta.monitoring.stars.measured >= 4, true);
    assert.equal(meta.monitoring.forecasts.expired, 0);
    assert.equal(
      meta.counts.forecastDirections.rising +
        meta.counts.forecastDirections.stable +
        meta.counts.forecastDirections.falling,
      meta.counts.withForecast,
    );
    assert.equal(meta.counts.withForecast, meta.counts.withFreshForecast);
    assert.equal(meta.monitoring.metricsFreshness.status, 'fresh');
    assert.ok(meta.warnings.some((warning) => warning.includes('fallback')));
    for (const repo of shards) {
      for (const field of ['openrank', 'stars', 'activity', 'attention', 'participants', 'issueResponse7d', 'issuesNew', 'issuesClosed', 'changeRequests', 'newContributors', 'totalStars']) {
        assert.ok(repo.fieldStatus[field], `${repo.full_name} missing fieldStatus.${field}`);
        assert.equal(typeof repo.fieldStatus[field].status, 'string');
        assert.equal(typeof repo.fieldStatus[field].missing, 'boolean');
      }
    }
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test('sync fails closed on widespread source outage but allows a single uncovered repo', async () => {
  const json = (body, status = 200) =>
    new Response(JSON.stringify(body), {
      status,
      headers: { 'content-type': 'application/json' },
    });
  function makeRoot(legacy, curated, options = {}) {
    const root = mkdtempSync(path.join(os.tmpdir(), 'openrank-source-outage-'));
    mkdirSync(path.join(root, 'scripts'), { recursive: true });
    mkdirSync(path.join(root, 'public', 'data'), { recursive: true });
    writeFileSync(path.join(root, 'scripts', 'legacy-repos.json'), JSON.stringify(legacy));
    writeFileSync(path.join(root, 'scripts', 'curated-repos.json'), JSON.stringify(curated));
    writeFileSync(path.join(root, 'scripts', 'sources.json'), JSON.stringify({ manualRepos: [], searchQueries: [] }));
    if (options.oldFiles) {
      for (const [name, content] of Object.entries(options.oldFiles)) {
        writeFileSync(path.join(root, 'public', 'data', name), content);
      }
    }
    return root;
  }
  function mockGitHub(names) {
    return async (input) => {
      const url = String(input);
      if (url.startsWith('https://api.github.com/repos/')) {
        if (url.endsWith('/releases/latest')) return json({ message: 'none' }, 404);
        const parts = url.split('/');
        const fullName = names[`${parts[4]}/${parts[5]}`.toLowerCase()];
        if (!fullName) return json({ message: 'not found' }, 404);
        const [owner, repo] = fullName.split('/');
        return json({
          name: repo,
          full_name: fullName,
          html_url: `https://github.com/${fullName}`,
          description: 'fixture',
          fork: false,
          created_at: '2024-01-01T00:00:00Z',
          updated_at: '2026-12-01T00:00:00Z',
          pushed_at: '2026-12-01T00:00:00Z',
          stargazers_count: 1,
          forks_count: 0,
          open_issues_count: 0,
          language: 'TypeScript',
          topics: [],
          archived: false,
          disabled: false,
          owner: { login: owner },
        });
      }
      return json({ message: 'not found' }, 404);
    };
  }

  const root = makeRoot(
    [
      { full_name: 'a/one', owner: 'a', repo: 'one', stars: 1, tags: [] },
      { full_name: 'b/two', owner: 'b', repo: 'two', stars: 1, tags: [] },
    ],
    [{ full_name: 'a/one', owner: 'a', repo: 'one', stars: 1, tags: [], domain: 'other' }],
    {
      oldFiles: {
        'meta.json': '{"sentinel":"keep-old-meta"}',
        'index.json': '{"sentinel":"keep-old-index"}',
      },
    },
  );
  try {
    const result = await runSync({
      root,
      fetchImpl: mockGitHub({ 'a/one': 'a/one', 'b/two': 'b/two' }),
      token: 'fixture-token',
      now: new Date(NOW),
    });
    assert.equal(result.ok, false);
    assert.ok(result.errors.some((error) => error.includes('OpenDigger source appears unavailable')));
    assert.equal(readFileSync(path.join(root, 'public', 'data', 'meta.json'), 'utf8'), '{"sentinel":"keep-old-meta"}');
    assert.equal(readFileSync(path.join(root, 'public', 'data', 'index.json'), 'utf8'), '{"sentinel":"keep-old-index"}');
  } finally {
    rmSync(root, { recursive: true, force: true });
  }

  const singleRoot = makeRoot(
    [{ full_name: 'solo/repo', owner: 'solo', repo: 'repo', stars: 1, tags: [] }],
    [{ full_name: 'solo/repo', owner: 'solo', repo: 'repo', stars: 1, tags: [], domain: 'other' }],
  );
  try {
    const result = await runSync({
      root: singleRoot,
      fetchImpl: mockGitHub({ 'solo/repo': 'solo/repo' }),
      token: 'fixture-token',
      now: new Date(NOW),
    });
    assert.equal(result.ok, true, JSON.stringify(result.errors ?? []));
    const meta = JSON.parse(readFileSync(path.join(singleRoot, 'public', 'data', 'meta.json'), 'utf8'));
    assert.equal(meta.counts.total, 1);
    assert.equal(meta.counts.withOpenrank, 0);
    assert.ok(meta.monitoring.fields.openrank.missing >= 1);
  } finally {
    rmSync(singleRoot, { recursive: true, force: true });
  }
});

function makeSyncGuardRoot({ previousRepos = [], legacy = [] }) {
  const root = mkdtempSync(path.join(os.tmpdir(), 'openrank-sync-guard-'));
  mkdirSync(path.join(root, 'scripts'), { recursive: true });
  mkdirSync(path.join(root, 'public', 'data', 'repos'), { recursive: true });
  writeFileSync(path.join(root, 'scripts', 'legacy-repos.json'), JSON.stringify(legacy));
  writeFileSync(
    path.join(root, 'scripts', 'curated-repos.json'),
    JSON.stringify([
      {
        full_name: legacy[0].full_name,
        owner: legacy[0].owner,
        repo: legacy[0].repo,
        stars: legacy[0].stars,
        tags: [],
        domain: 'other',
      },
    ]),
  );
  writeFileSync(
    path.join(root, 'scripts', 'sources.json'),
    JSON.stringify({ manualRepos: [], searchQueries: [] }),
  );
  if (previousRepos.length > 0) {
    writeFileSync(
      path.join(root, 'public', 'data', 'index.json'),
      JSON.stringify(buildIndex(previousRepos, { generatedAt: '2026-12-25T00:00:00.000Z' })),
    );
    for (const repo of previousRepos) {
      writeFileSync(
        path.join(root, 'public', 'data', 'repos', repoShardFilename(repo.full_name)),
        JSON.stringify(repo),
      );
    }
  }
  return root;
}

function syncGuardLive(fullName, stars) {
  const live = normalizeLiveMetadata(
    {
      full_name: fullName,
      ...(stars === undefined ? {} : { stargazers_count: stars }),
      pushed_at: '2026-12-24T00:00:00Z',
      created_at: '2024-01-01T00:00:00Z',
      updated_at: '2026-12-24T00:00:00Z',
      archived: false,
      disabled: false,
      forks_count: 1,
      open_issues_count: 0,
      default_branch: 'main',
      license: { spdx_id: 'MIT' },
      topics: ['fixture'],
    },
    null,
    { fetchedAt: '2026-12-25T16:08:47.030Z', releaseStatus: 'none' },
  );
  if (stars === undefined) {
    delete live.stars;
    delete live.fullName;
  }
  return live;
}

function syncGuardFetch(githubRepos = {}) {
  const months = periodRange(2026, 6, 6);
  const json = (body, status = 200) =>
    new Response(JSON.stringify(body), {
      status,
      headers: { 'content-type': 'application/json' },
    });
  return async (input) => {
    const url = String(input);
    if (url.startsWith('https://api.github.com/repos/')) {
      if (url.endsWith('/releases/latest')) return json({ message: 'none' }, 404);
      const parts = url.split('/');
      const item = githubRepos[`${parts[4]}/${parts[5]}`.toLowerCase()];
      if (!item) return json({ message: 'not found' }, 404);
      const [owner, repo] = item.full_name.split('/');
      return json({
        name: repo,
        full_name: item.full_name,
        html_url: `https://github.com/${item.full_name}`,
        description: 'fixture',
        fork: false,
        created_at: '2024-01-01T00:00:00Z',
        updated_at: '2026-12-01T00:00:00Z',
        pushed_at: '2026-12-01T00:00:00Z',
        stargazers_count: item.stars,
        forks_count: 0,
        open_issues_count: 0,
        language: 'TypeScript',
        topics: [],
        archived: false,
        disabled: false,
        default_branch: 'main',
        license: { spdx_id: 'MIT' },
        owner: { login: owner },
      });
    }
    if (url.startsWith(`${OPENDIGGER_SOURCE.baseUrl}/`)) {
      const rest = url.slice(OPENDIGGER_SOURCE.baseUrl.length + 1);
      const endpoint = rest.split('/')[2].replace(/\.json$/, '');
      return json(openDiggerPayload(endpoint, months, 10));
    }
    return json({ message: `unexpected ${url}` }, 404);
  };
}

function legacySeed(fullName, stars) {
  const [owner, repo] = fullName.split('/');
  return { full_name: fullName, owner, repo, description: 'fixture', language: 'TypeScript', stars, tags: [] };
}

test('credentialless sync warns when all GitHub total stars are missing and never promotes old snapshot values', async () => {
  const names = ['old/alpha', 'old/beta'];
  const previousRepos = names.map((name, index) => {
    const repo = previousRepo(name);
    repo.stars = index === 0 ? 262 : 17;
    repo.live = syncGuardLive(name, undefined);
    return repo;
  });
  const root = makeSyncGuardRoot({
    previousRepos,
    legacy: names.map((name, index) => legacySeed(name, index === 0 ? 262 : 17)),
  });
  try {
    const result = await runSync({
      root,
      fetchImpl: syncGuardFetch(),
      token: '',
      now: new Date(NOW),
    });
    assert.equal(result.ok, true, JSON.stringify(result.errors ?? []));
    const meta = JSON.parse(readFileSync(path.join(root, 'public', 'data', 'meta.json'), 'utf8'));
    for (const repo of result.repos) {
      assert.equal(repo.stars, null);
      assert.equal(repo.fieldStatus.totalStars.status, 'missing');
      assert.equal(repo.fieldStatus.totalStars.missing, true);
      assert.equal(repo.fieldStatus.totalStars.fetchedAt, '2026-12-25T16:08:47.030Z');
      assert.ok(repo.metrics.some((row) => row.stars === 5), 'monthly new stars stay separate');
    }
    assert.deepEqual(meta.monitoring.stars, { measured: 0, cached: 0, fallback: 0, seed: 0, missing: 2 });
    assert.ok(
      meta.warnings.some(
        (warning) =>
          warning.includes('GitHub 总 Stars 全部缺失') &&
          warning.includes('GITHUB_TOKEN') &&
          warning.includes('未用'),
      ),
      JSON.stringify(meta.warnings),
    );
  } finally {
    rmSync(root, { recursive: true, force: true });
  }

  const freshRoot = makeSyncGuardRoot({ legacy: [legacySeed('fresh/repo', 99)] });
  try {
    const result = await runSync({
      root: freshRoot,
      fetchImpl: syncGuardFetch(),
      token: '',
      now: new Date(NOW),
    });
    assert.equal(result.ok, true, JSON.stringify(result.errors ?? []));
    const meta = JSON.parse(readFileSync(path.join(freshRoot, 'public', 'data', 'meta.json'), 'utf8'));
    assert.equal(result.repos[0].stars, null);
    assert.equal(result.repos[0].fieldStatus.totalStars.status, 'missing');
    assert.ok(meta.warnings.some((warning) => warning.includes('GitHub 总 Stars 全部缺失')));
  } finally {
    rmSync(freshRoot, { recursive: true, force: true });
  }
});

test('credentialless sync reuses verifiable cached live stars, preserves zero, and reports partial missing without false total-missing warning', async () => {
  const names = ['zero/cache', 'good/cache', 'partial/missing'];
  const previousRepos = names.map((name, index) => {
    const repo = previousRepo(name);
    repo.stars = 999 + index;
    repo.live = syncGuardLive(name, index === 0 ? 0 : index === 1 ? 321 : undefined);
    return repo;
  });
  const root = makeSyncGuardRoot({
    previousRepos,
    legacy: names.map((name, index) => legacySeed(name, 999 + index)),
  });
  try {
    const result = await runSync({
      root,
      fetchImpl: syncGuardFetch(),
      token: '',
      now: new Date(NOW),
    });
    assert.equal(result.ok, true, JSON.stringify(result.errors ?? []));
    const byName = new Map(result.repos.map((repo) => [repo.full_name, repo]));
    const zero = byName.get('zero/cache');
    assert.equal(zero.stars, 0);
    assert.equal(zero.fieldStatus.totalStars.status, 'cached');
    assert.equal(zero.fieldStatus.totalStars.missing, false);
    assert.equal(zero.fieldStatus.totalStars.fetchedAt, '2026-12-25T16:08:47.030Z');
    const good = byName.get('good/cache');
    assert.equal(good.stars, 321);
    assert.equal(good.fieldStatus.totalStars.status, 'cached');
    assert.equal(good.fieldStatus.totalStars.missing, false);
    const partial = byName.get('partial/missing');
    assert.equal(partial.stars, null);
    assert.equal(partial.fieldStatus.totalStars.status, 'missing');
    assert.equal(partial.fieldStatus.totalStars.missing, true);
    const meta = JSON.parse(readFileSync(path.join(root, 'public', 'data', 'meta.json'), 'utf8'));
    assert.deepEqual(meta.monitoring.stars, { measured: 0, cached: 2, fallback: 0, seed: 0, missing: 1 });
    assert.equal(
      meta.warnings.some((warning) => warning.includes('GitHub 总 Stars 全部缺失')),
      false,
      JSON.stringify(meta.warnings),
    );
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test('live GitHub sync marks fetched stars measured including real zero and emits no total-missing warning', async () => {
  const names = ['zero/live', 'real/live'];
  const root = makeSyncGuardRoot({
    legacy: [legacySeed(names[0], 77), legacySeed(names[1], 88)],
  });
  try {
    const result = await runSync({
      root,
      fetchImpl: syncGuardFetch({
        [names[0]]: { full_name: names[0], stars: 0 },
        [names[1]]: { full_name: names[1], stars: 456 },
      }),
      token: 'fixture-token',
      now: new Date(NOW),
    });
    assert.equal(result.ok, true, JSON.stringify(result.errors ?? []));
    const byName = new Map(result.repos.map((repo) => [repo.full_name, repo]));
    assert.equal(byName.get(names[0]).stars, 0);
    assert.equal(byName.get(names[0]).fieldStatus.totalStars.status, 'measured');
    assert.equal(byName.get(names[0]).fieldStatus.totalStars.missing, false);
    assert.equal(byName.get(names[1]).stars, 456);
    assert.equal(byName.get(names[1]).fieldStatus.totalStars.status, 'measured');
    const meta = JSON.parse(readFileSync(path.join(root, 'public', 'data', 'meta.json'), 'utf8'));
    assert.equal(meta.monitoring.stars.measured, 2);
    assert.equal(meta.monitoring.stars.missing, 0);
    assert.equal(
      meta.warnings.some((warning) => warning.includes('GitHub 总 Stars 全部缺失')),
      false,
      JSON.stringify(meta.warnings),
    );
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});
