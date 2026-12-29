import assert from 'node:assert/strict';
import test from 'node:test';
import {
  buildAliasNoteView,
  canonicalizeRepoNameList,
  isRepoInList,
  removeRepoFromList,
  resolveRepoNote,
  setRepoNote,
  toggleRepoInList,
} from '../src/lib/aliasPrefs';
import { resolveCompareRepos, toggleCompareList } from '../src/lib/compare';
import {
  applyQualityToForecast,
  detectCrossMonthAnomalies,
  qualityAnomaliesFromMeta,
  qualityAnomalyFlag,
} from '../src/lib/quality';
import { computeCatalogHealth } from '../scripts/lib/health.mjs';
import type { ForecastInfo, Repo, RepoMetric } from '../src/types';

const REACT = { full_name: 'react/react', aliases: ['facebook/react'] };

test('alias favorites toggle removes every alias spelling without adding canonical or touching unknown entries', () => {
  let favorites = ['facebook/react', 'unknown/retained'];
  assert.equal(isRepoInList(favorites, REACT), true);
  const removed = toggleRepoInList(favorites, REACT);
  assert.equal(removed.added, false);
  assert.deepEqual(removed.list, ['unknown/retained']);
  favorites = removed.list;
  const added = toggleRepoInList(favorites, REACT);
  assert.equal(added.added, true);
  assert.deepEqual(added.list, ['unknown/retained', 'react/react']);
  // Toggling that canonical entry again removes it; no duplicate canonical/alias pair.
  const removedAgain = toggleRepoInList(added.list, REACT);
  assert.deepEqual(removedAgain.list, ['unknown/retained']);
  assert.deepEqual(removeRepoFromList(['FACEBOOK/react', 'unknown/retained'], REACT), ['unknown/retained']);
  assert.deepEqual(toggleRepoInList(['react/react', 'facebook/react', 'unknown/retained'], REACT).list, ['unknown/retained']);
});

test('alias notes merge conflicts, clear/update whole group and preserve unknown notes', () => {
  const notes = { 'facebook/react': 'reviewed', 'unknown/retained': 'keep' };
  const view = buildAliasNoteView(notes, [REACT]);
  assert.equal(view['react/react'], 'reviewed');
  assert.equal(view['unknown/retained'], 'keep');

  const cleared = setRepoNote(notes, REACT, '');
  assert.deepEqual(cleared, { 'unknown/retained': 'keep' });
  assert.equal(buildAliasNoteView(cleared, [REACT])['react/react'] ?? '', '');

  const updated = setRepoNote(notes, REACT, 'updated');
  assert.deepEqual(updated, { 'unknown/retained': 'keep', 'react/react': 'updated' });

  const conflictNotes = { 'facebook/react': 'old note', 'react/react': 'new note', 'unknown/retained': 'keep' };
  const resolved = resolveRepoNote(conflictNotes, REACT);
  assert.equal(resolved.conflict, true);
  assert.match(resolved.value, /old note/);
  assert.match(resolved.value, /new note/);
  const mergedView = buildAliasNoteView(conflictNotes, [REACT]);
  assert.match(mergedView['react/react'], /old note/);
  assert.match(mergedView['react/react'], /new note/);
  // Saving the merged text applies to the whole group and does not drop either note.
  const savedMerged = setRepoNote(conflictNotes, REACT, resolved.value);
  assert.deepEqual(Object.keys(savedMerged).sort(), ['react/react', 'unknown/retained']);
  assert.match(savedMerged['react/react'], /old note/);
  assert.match(savedMerged['react/react'], /new note/);
});

test('compare selection and resolution treat old/new aliases as one repository', () => {
  const list = ['facebook/react', 'unknown/retained'];
  assert.equal(toggleCompareList(list, 'react/react', 3, ['facebook/react']).list.includes('react/react'), false);
  assert.deepEqual(toggleCompareList(list, 'react/react', 3, ['facebook/react']).list, ['unknown/retained']);
  const added = toggleRepoInList(['unknown/retained'], REACT, 3);
  assert.deepEqual(added.list, ['unknown/retained', 'react/react']);

  const repo = (full_name: string, aliases: string[] = []) =>
    ({
      full_name,
      owner: full_name.split('/')[0],
      repo: full_name.split('/')[1],
      aliases,
      description: null,
      language: null,
      stars: 0,
      openrank: null,
      period: null,
      tags: [],
      segments: ['radar'],
      domain: 'other',
      source: 'github',
      createdAt: null,
      pushedAt: null,
      addedAt: null,
      metrics: [],
      health: {
        score: null,
        verdict: 'insufficient',
        verdictLabel: '数据不足',
        confidence: 'insufficient',
        dataCoverage: 0,
        dimensions: { activity: null, community: null, growth: null, sustainability: null, influence: null },
        flags: [],
        summary: 'x',
      },
      live: null,
      forecast: null,
      forecastReason: null,
      review: 'x',
      reviewSource: 'rule',
    }) as Repo;
  const catalog = [repo('react/react', ['facebook/react']), repo('rails/rails')];
  const bothAliases = resolveCompareRepos(catalog, ['facebook/react', 'react/react', 'rails/rails']);
  assert.deepEqual(bothAliases.found.map((item) => item.full_name), ['react/react', 'rails/rails']);
  const duplicate = resolveCompareRepos(catalog, ['facebook/react', 'react/react']);
  assert.equal(duplicate.found.length, 1);
  assert.deepEqual(canonicalizeRepoNameList(['facebook/react', 'react/react', 'unknown/retained'], (name) =>
    name.toLowerCase() === 'facebook/react'
      ? REACT
      : name.toLowerCase() === 'react/react'
        ? REACT
        : null,
  ), ['react/react', 'unknown/retained']);
});

function qualityMetrics(period: string, base: number, factor = 1): RepoMetric {
  return {
    period,
    openrank: 10,
    stars: base * factor,
    activity: base * 2 * factor,
    participants: base * 3 * factor,
    attention: 20,
    issueResponse7d: 0.8,
    issuesNew: 10,
    issuesClosed: 9,
    changeRequests: 5,
    newContributors: 2,
  };
}

function makeQualityRepos(count: number, multiplier: number, months = ['2026-08', '2026-09']) {
  return Array.from({ length: count }, (_, index) => {
    const base = 10 + index;
    return {
      full_name: `org/repo-${index}`,
      owner: 'org',
      repo: `repo-${index}`,
      description: null,
      language: 'TypeScript',
      stars: 100,
      openrank: 10,
      period: months[1],
      tags: [],
      segments: ['established'],
      domain: 'other',
      source: 'curated',
      createdAt: null,
      pushedAt: null,
      addedAt: null,
      metrics: months.map((period, monthIndex) =>
        qualityMetrics(period, base, monthIndex === 1 ? multiplier : 1),
      ),
      health: {
        score: 70,
        verdict: 'good',
        verdictLabel: '良好',
        confidence: 'high' as const,
        dataCoverage: 1,
        dimensions: { activity: 70, community: 70, growth: 70, sustainability: 70, influence: 70 },
        flags: [],
        summary: '综合健康分 70.0（良好，置信度高）。',
      },
      live: null,
      forecast: null,
      forecastReason: null,
      review: 'x',
      reviewSource: 'rule' as const,
    };
  });
}

test('catalog cross-month anomaly detection requires enough paired repos, multiple fields and same-direction 3x jumps', () => {
  const anomalous = detectCrossMonthAnomalies(makeQualityRepos(60, 4));
  assert.equal(anomalous.length, 1);
  assert.equal(anomalous[0].fromPeriod, '2026-08');
  assert.equal(anomalous[0].toPeriod, '2026-09');
  assert.equal(anomalous[0].direction, 'up');
  assert.deepEqual(anomalous[0].fields.map((item) => item.field).sort(), ['activity', 'participants', 'stars']);
  assert.ok(anomalous[0].fields.every((item) => item.paired === 60 && item.jumps === 60));
  assert.equal(anomalous[0].pairedRepos, 60);
  const flag = qualityAnomalyFlag(anomalous);
  assert.ok(flag);
  assert.equal(flag.id, 'quality-cross-month-anomaly');

  // Too few paired repositories: no catalog-wide anomaly.
  assert.deepEqual(detectCrossMonthAnomalies(makeQualityRepos(20, 4)), []);
  // Normal fluctuation (<3x): no anomaly.
  assert.deepEqual(detectCrossMonthAnomalies(makeQualityRepos(60, 1.5)), []);
  // Missing/zero denominator and missing field values are excluded from paired count.
  const sparse = makeQualityRepos(60, 4).map((repo, index) => {
    if (index < 20) {
      repo.metrics[0] = { ...repo.metrics[0], stars: 0, activity: 0, participants: 0 };
    }
    if (index < 15) {
      repo.metrics[1] = { ...repo.metrics[1], stars: null, activity: null, participants: null };
    }
    return repo;
  });
  assert.deepEqual(detectCrossMonthAnomalies(sparse), []);

  // Only one independent metric jumping is not enough.
  const oneField = makeQualityRepos(60, 1).map((repo) => ({
    ...repo,
    metrics: [repo.metrics[0], { ...repo.metrics[1], stars: (repo.metrics[1]?.stars ?? 0) * 5 }],
  }));
  assert.deepEqual(detectCrossMonthAnomalies(oneField), []);

  const meta = { monitoring: { qualityAnomalies: anomalous } };
  assert.equal(qualityAnomaliesFromMeta(meta).length, 1);
});

test('quality anomaly downgrades forecast confidence and adds a bilingual health flag without changing values', () => {
  const anomalies = detectCrossMonthAnomalies(makeQualityRepos(60, 4));
  const metrics = qualityMetrics('2026-08', 10).stars !== null
    ? [qualityMetrics('2026-08', 10), qualityMetrics('2026-09', 10, 4)]
    : [];
  const forecast: ForecastInfo = {
    horizonMonths: 6,
    method: 'damped-log-linear-trend',
    sourcePeriod: '2026-09',
    sourceValue: 10,
    points: [{ month: '2027-03', openrank: 12 }],
    direction: 'rising',
    changePct: 20,
    confidence: 'high',
    backtestMape: 5,
    backtestPoints: 4,
    volatilityPct: 5,
    bandPct: 15,
  };
  const adjusted = applyQualityToForecast(forecast, anomalies, metrics);
  assert.ok(adjusted);
  assert.equal(adjusted.confidence, 'medium');
  assert.equal(adjusted.qualityAdjusted, true);
  assert.deepEqual(adjusted.qualityPeriods, ['2026-08→2026-09']);
  assert.equal(adjusted.changePct, 20);

  const repos = makeQualityRepos(60, 4);
  const { healthByKey } = computeCatalogHealth(repos, { qualityAnomalies: anomalies });
  const health = healthByKey.get('org/repo-0');
  assert.ok(health);
  assert.ok(health.flags.some((flag: { id: string; evidence_en?: string }) => flag.id === 'quality-cross-month-anomaly'));
});
