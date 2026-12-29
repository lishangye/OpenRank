/**
 * Canonical upstream data source identity shared by sync, live client and tests.
 * Source id/version are stored with every generated dataset so old snapshots from
 * a different upstream root or schema are never silently mixed with current data.
 */
export const OPENDIGGER_SOURCE = Object.freeze({
  id: 'open-digger-oss',
  baseUrl: 'https://oss.open-digger.cn/github',
  version: '2',
  label: 'OpenDigger public OSS JSON',
});

export const DATA_PIPELINE_VERSION = '2';

export const GITHUB_LIVE_SOURCE = 'github-rest';

export const FRESHNESS_POLICY = Object.freeze({
  // Monthly OpenDigger files are published with a short lag; >1 month is stale
  // and >3 months is treated as expired for current-confidence claims.
  metricsFreshMaxLagMonths: 1,
  metricsExpiredAfterMonths: 3,
  forecastExpiredAfterMonths: 3,
  // GitHub live metadata (stars, archived, pushedAt) is refreshed by the daily sync.
  liveFreshMaxAgeDays: 2,
  liveExpiredAfterDays: 35,
});
