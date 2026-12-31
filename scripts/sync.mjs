#!/usr/bin/env node
/**
 * Static data pipeline for the OpenRank health & selection radar site.
 *
 * - Legacy baseline: 105 repos from the old rankopen.sql snapshot (enriched with OpenDigger series).
 * - Curated established catalog: scripts/curated-repos.json across 8 domains (metadata snapshot).
 * - Radar discovery: a few modest GitHub Search queries targeting newer but data-covered repos.
 * - OpenDigger multi-metric monthly series (10 metrics) for every catalog repo, with last-good fallback.
 * - Live GitHub metadata (<=2 REST calls/repo, rate-limit aware, cached fallback) stored under repo.live.
 * - 6-month OpenRank forecast per repo stored under repo.forecast (damped log-linear trend).
 * - Transparent health model + risk flags + live flags + momentum/insights, computed by pure modules.
 *
 * Writes public/data/index.json + public/data/repos/<owner>__<repo>.json shards, meta.json and insights.json. No database, no server.
 */
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import {
  DEFAULT_SERIES_MONTHS,
  HIGH_SCORE_THRESHOLD,
  OPENDIGGER_ENDPOINTS,
  SHARD_DIR,
  buildIndex,
  buildMultiMetricSeries,
  decodeIndexEntry,
  repoShardFilename,
  buildRuleReview,
  extractMetricMap,
  metricMapFromSeries,
  validateDataset,
  validateIndex,
  validateInsights,
} from './lib/data.mjs';
import { ALLOWED_DOMAINS, classifyDomain } from './lib/domain.mjs';
import { forecastOpenrank } from './lib/forecast.mjs';
import { METRIC_FIELDS, buildHealthModelMeta, computeCatalogHealth } from './lib/health.mjs';
import { buildInsights } from './lib/insights.mjs';
import { badgeSlugFor, buildHealthBadge } from './lib/badges.mjs';
import { computeLiveActivity, normalizeLiveMetadata } from './lib/live.mjs';
import {
  OPENDIGGER_SOURCE,
  DATA_PIPELINE_VERSION,
  GITHUB_LIVE_SOURCE,
  FRESHNESS_POLICY,
} from './lib/source.mjs';
import { getMetricsFreshness, getForecastFreshness, periodFromIso } from './lib/freshness.mjs';
import {
  QUALITY_POLICY,
  applyQualityToForecast,
  detectCrossMonthAnomalies,
} from './lib/quality.mjs';

const DEFAULT_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

function pathsForRoot(root) {
  const dataDir = path.join(root, 'public', 'data');
  return {
    root,
    dataDir,
    indexPath: path.join(dataDir, 'index.json'),
    shardDirPath: path.join(dataDir, SHARD_DIR),
    badgesDir: path.join(root, 'public', 'badges'),
    legacyReposPath: path.join(dataDir, 'repos.json'),
    metaPath: path.join(dataDir, 'meta.json'),
    insightsPath: path.join(dataDir, 'insights.json'),
    legacyPath: path.join(root, 'scripts', 'legacy-repos.json'),
    curatedPath: path.join(root, 'scripts', 'curated-repos.json'),
    sourcesPath: path.join(root, 'scripts', 'sources.json'),
  };
}

let PATHS = pathsForRoot(DEFAULT_ROOT);
const OPENDIGGER_BASE = OPENDIGGER_SOURCE.baseUrl;
const runtime = { fetchImpl: fetch, token: process.env.GITHUB_TOKEN?.trim() ?? '' };

const USER_AGENT = 'openrank-static-sync/5.0 (+https://github.com/lishangye/OpenRank)';
const GITHUB_TIMEOUT_MS = 12_000;
const OPENDIGGER_TIMEOUT_MS = 6_000;
const OPENDIGGER_CONCURRENCY = 14;
const LIVE_GITHUB_CONCURRENCY = 6;
const LIVE_RATE_BUDGET_RESERVE = 5;
const MAX_WARNINGS = 25;
const MAX_RADAR_REPOS = 20;
const MIN_RADAR_METRIC_FIELDS = 7;

const warnings = [];
function warn(message) {
  warnings.push(message);
  console.warn(`[warn] ${message}`);
}

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function isoDateDaysAgo(days, now = Date.now()) {
  return new Date(now - days * 86_400_000).toISOString().slice(0, 10);
}

function toIsoOrNull(value) {
  if (typeof value !== 'string' || !value.trim()) return null;
  const time = Date.parse(value);
  return Number.isFinite(time) ? new Date(time).toISOString() : null;
}

function cleanText(value) {
  if (typeof value !== 'string') return null;
  const trimmed = value.replace(/\s+/g, ' ').trim();
  return trimmed || null;
}

function isFiniteNumber(value) {
  return typeof value === 'number' && Number.isFinite(value);
}

export function evaluateTotalStars(repos) {
  const counts = { measured: 0, cached: 0, fallback: 0, seed: 0, missing: 0 };
  const list = Array.isArray(repos) ? repos : [];
  for (const repo of list) {
    const totalStars = repo?.fieldStatus?.totalStars;
    const status = totalStars?.missing === true ? 'missing' : totalStars?.status ?? 'missing';
    counts[status] = (counts[status] ?? 0) + 1;
  }
  const warning =
    list.length > 0 && counts.missing >= list.length
      ? `GitHub 总 Stars 全部缺失（0/${list.length}）：本次同步未获得可核实的 GitHub 实时或缓存总 Stars，已按缺失记录，未用种子、旧版或 OpenDigger 月度新增 Stars 冒充当前总数；总 Stars 展示与健康分影响力维度（GitHub Stars 占该维度 30%）将受影响。请检查 GITHUB_TOKEN 凭据、网络或 API 配额后重新同步。`
      : null;
  return { counts, warning };
}

async function fetchJson(url, headers = {}, timeoutMs = GITHUB_TIMEOUT_MS) {
  const res = await runtime.fetchImpl(url, {
    headers: { 'User-Agent': USER_AGENT, ...headers },
    signal: AbortSignal.timeout(timeoutMs),
  });
  if (!res.ok) {
    const error = new Error(`HTTP ${res.status}`);
    error.status = res.status;
    throw error;
  }
  return res.json();
}

function githubHeaders(extra = {}) {
  const headers = {
    Accept: 'application/vnd.github+json',
    'X-GitHub-Api-Version': '2022-11-28',
    ...extra,
  };
  if (runtime.token) headers.Authorization = `Bearer ${runtime.token}`;
  return headers;
}

function buildSearchQuery(config, now = Date.now()) {
  const parts = [
    config.maxStars
      ? `stars:${config.minStars}..${config.maxStars}`
      : `stars:>=${config.minStars}`,
    'fork:false',
    'archived:false',
  ];
  if (config.createdWithinDays) parts.push(`created:>=${isoDateDaysAgo(config.createdWithinDays, now)}`);
  if (config.createdAfterDays) parts.push(`created:>=${isoDateDaysAgo(config.createdAfterDays, now)}`);
  if (config.createdBeforeDays) parts.push(`created:<=${isoDateDaysAgo(config.createdBeforeDays, now)}`);
  if (config.pushedWithinDays) parts.push(`pushed:>=${isoDateDaysAgo(config.pushedWithinDays, now)}`);
  return parts.join(' ');
}

function normalizeGithubItem(item, source) {
  const fullName = cleanText(item?.full_name);
  const owner = cleanText(item?.owner?.login) ?? (fullName ? fullName.split('/')[0] : null);
  const repo = cleanText(item?.name) ?? (fullName ? fullName.split('/')[1] : null);
  if (!fullName || !owner || !repo) return null;
  const topics = Array.isArray(item.topics)
    ? item.topics.map((topic) => cleanText(topic)).filter(Boolean).slice(0, 6)
    : [];
  const starsRaw = item.stargazers_count;
  const stars = isFiniteNumber(starsRaw) && starsRaw >= 0 ? Math.round(starsRaw) : null;
  return {
    full_name: `${owner}/${repo}`,
    owner,
    repo,
    description: cleanText(item.description),
    language: cleanText(item.language),
    stars,
    tags: topics,
    createdAt: toIsoOrNull(item.created_at),
    pushedAt: toIsoOrNull(item.pushed_at),
    source,
  };
}

async function fetchGithubSearch(config, now) {
  const q = buildSearchQuery(config, now);
  const params = new URLSearchParams({
    q,
    sort: 'stars',
    order: 'desc',
    per_page: String(Math.min(Math.max(config.perPage ?? 20, 1), 50)),
    page: '1',
  });
  const url = `https://api.github.com/search/repositories?${params.toString()}`;
  const data = await fetchJson(url, githubHeaders());
  const items = Array.isArray(data?.items) ? data.items : [];
  return items.map((item) => normalizeGithubItem(item, 'github')).filter(Boolean);
}

async function fetchGithubRepo(fullName) {
  const [owner, repo] = fullName.split('/');
  if (!owner || !repo) throw new Error('invalid manual repo name');
  const url = `https://api.github.com/repos/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}`;
  const data = await fetchJson(url, githubHeaders());
  return normalizeGithubItem(data, 'manual');
}

async function mapLimit(items, limit, worker) {
  const results = new Array(items.length);
  let next = 0;
  async function run() {
    while (next < items.length) {
      const index = next;
      next += 1;
      results[index] = await worker(items[index], index);
    }
  }
  const count = Math.min(Math.max(limit, 1), items.length);
  await Promise.all(Array.from({ length: count }, run));
  return results;
}

/**
 * Fetch live GitHub metadata for the materialized catalog (max 2 REST calls
 * per repo: repo metadata + latest release). Rate-limit aware: honors
 * 403/429 and x-ratelimit-* / retry-after headers, stops early when the budget
 * is exhausted, and falls back to last-good repo.live from the previous
 * snapshot. Without GITHUB_TOKEN it skips network calls and reuses cache.
 */
async function fetchLiveForRepos(repos, previousByKey, generatedAt, options = {}) {
  const enabled = options.enabled ?? Boolean(runtime.token);
  const stats = {
    enabled,
    considered: repos.length,
    attempted: 0,
    repoRequests: 0,
    releaseRequests: 0,
    succeeded: 0,
    cached: 0,
    failed: 0,
    missing: 0,
    rateLimited: 0,
    skippedForBudget: 0,
    releaseNotFound: 0,
    remaining: null,
    resetAt: null,
  };
  const rate = { remaining: null, resetAt: null, blockedUntil: 0, stopped: false };
  const blocked = () =>
    rate.stopped ||
    (rate.blockedUntil > 0 && Date.now() < rate.blockedUntil) ||
    (rate.remaining !== null && rate.remaining <= LIVE_RATE_BUDGET_RESERVE);

  function recordRateHeaders(res) {
    const remainingHeader = res.headers.get('x-ratelimit-remaining');
    const resetHeader = res.headers.get('x-ratelimit-reset');
    const retryAfterHeader = res.headers.get('retry-after');
    if (remainingHeader !== null && Number.isFinite(Number(remainingHeader))) {
      rate.remaining = Number(remainingHeader);
    }
    if (resetHeader !== null && Number.isFinite(Number(resetHeader))) {
      rate.resetAt = Number(resetHeader) * 1000;
    }
    if (retryAfterHeader !== null && Number.isFinite(Number(retryAfterHeader))) {
      rate.blockedUntil = Math.max(rate.blockedUntil, Date.now() + Number(retryAfterHeader) * 1000);
    }
  }

  async function githubLiveGet(pathname) {
    const res = await runtime.fetchImpl(`https://api.github.com${pathname}`, {
      headers: githubHeaders(),
      signal: AbortSignal.timeout(GITHUB_TIMEOUT_MS),
    });
    recordRateHeaders(res);
    if (!res.ok) {
      const body =
        res.status === 403 || res.status === 429 ? await res.text().catch(() => '') : '';
      const rateLimited =
        res.status === 429 ||
        (res.status === 403 &&
          (res.headers.get('x-ratelimit-remaining') === '0' ||
            res.headers.get('retry-after') !== null ||
            /rate limit/i.test(body)));
      if (rateLimited) {
        rate.stopped = true;
        rate.blockedUntil = Math.max(rate.blockedUntil, rate.resetAt ?? Date.now() + 60_000);
        const error = new Error(
          `HTTP ${res.status} (rate limited; remaining=${res.headers.get('x-ratelimit-remaining') ?? '?'})`,
        );
        error.status = res.status;
        error.rateLimited = true;
        throw error;
      }
      const error = new Error(`HTTP ${res.status}`);
      error.status = res.status;
      throw error;
    }
    return res.json();
  }

  async function worker(repo) {
    const previous = previousByKey.get(repo.full_name.toLowerCase());
    const existingLive = previous?.live ?? null;
    if (!enabled) {
      return existingLive
        ? { live: existingLive, source: 'cached' }
        : { live: null, source: 'missing' };
    }
    if (blocked()) {
      stats.skippedForBudget += 1;
      return existingLive
        ? { live: existingLive, source: 'cached' }
        : { live: null, source: 'missing' };
    }
    const [owner, repoName] = repo.full_name.split('/');
    const encoded = `${encodeURIComponent(owner)}/${encodeURIComponent(repoName)}`;
    stats.attempted += 1;
    stats.repoRequests += 1;
    try {
      const repoData = await githubLiveGet(`/repos/${encoded}`);
      let releaseData = null;
      let releaseStatus = 'not_checked';
      if (!blocked()) {
        stats.releaseRequests += 1;
        try {
          releaseData = await githubLiveGet(`/repos/${encoded}/releases/latest`);
          releaseStatus = releaseData && releaseData.tag_name ? 'ok' : 'none';
        } catch (error) {
          if (error.status === 404) {
            stats.releaseNotFound += 1;
            releaseStatus = 'none';
          } else if (error.rateLimited) {
            stats.rateLimited += 1;
            releaseStatus = 'not_checked';
          } else {
            releaseStatus = 'not_checked';
          }
        }
      }
      const live = normalizeLiveMetadata(repoData, releaseData, {
        fetchedAt: generatedAt,
        releaseStatus,
      });
      stats.succeeded += 1;
      return { live, source: 'fetched' };
    } catch (error) {
      stats.failed += 1;
      if (error.rateLimited) stats.rateLimited += 1;
      warn(
        `Live GitHub fetch ${repo.full_name} failed: ${error.message}${existingLive ? ' (using cached live data)' : ''}`,
      );
      return existingLive
        ? { live: existingLive, source: 'cached' }
        : { live: null, source: 'missing' };
    }
  }

  const results = await mapLimit(repos, LIVE_GITHUB_CONCURRENCY, worker);
  results.forEach((result, index) => {
    const repo = repos[index];
    if (result.source === 'cached') stats.cached += 1;
    else if (result.source === 'missing') stats.missing += 1;
    repo.live = result.live
      ? { ...result.live, liveActivity: computeLiveActivity(result.live) }
      : null;
    repo.liveFetchSource = result.source;
    if (repo.live) {
      if (repo.live.pushedAt) repo.pushedAt = repo.live.pushedAt;
      if (repo.live.createdAt) repo.createdAt = repo.live.createdAt;
    }
  });
  stats.remaining = rate.remaining;
  stats.resetAt = rate.resetAt ? new Date(rate.resetAt).toISOString() : null;
  return stats;
}

function readJsonIfExists(filePath) {
  if (!existsSync(filePath)) return null;
  try {
    return JSON.parse(readFileSync(filePath, 'utf8'));
  } catch (error) {
    warn(`Could not parse existing ${path.basename(filePath)} (${error.message}); ignoring it.`);
    return null;
  }
}

function readPreviousRepos(paths = PATHS) {
  // Prefer split dataset (index + shards), falling back to a legacy repos.json if present.
  const legacy = readJsonIfExists(paths.legacyReposPath);
  if (Array.isArray(legacy) && legacy.length > 0) return legacy;
  const index = readJsonIfExists(paths.indexPath);
  if (!index || !Array.isArray(index.repos)) return [];
  const list = [];
  for (const raw of index.repos) {
    const decoded = decodeIndexEntry(raw);
    if (!decoded || typeof decoded.full_name !== 'string') continue;
    try {
      const shardPath = path.join(paths.shardDirPath, repoShardFilename(decoded.full_name));
      const full = existsSync(shardPath) ? JSON.parse(readFileSync(shardPath, 'utf8')) : null;
      list.push(full && typeof full === 'object' ? full : decoded);
    } catch {
      list.push(decoded);
    }
  }
  return list;
}


function reviewContextFor(repo) {
  return {
    sourceId: repo.metricsSource?.id ?? null,
    sourceVersion: repo.metricsSource?.version ?? null,
    full_name: repo.full_name,
    language: repo.language ?? null,
    stars: repo.stars,
    openrank: repo.openrank,
    period: repo.period,
    metricsLatestPeriod: Array.isArray(repo.metrics) && repo.metrics.length
      ? repo.metrics[repo.metrics.length - 1].period ?? null
      : null,
    metricsCount: Array.isArray(repo.metrics) ? repo.metrics.length : 0,
  };
}

function sameReviewContext(a, b) {
  if (!a || typeof a !== 'object' || !b || typeof b !== 'object') return false;
  return (
    a.sourceId === b.sourceId &&
    a.sourceVersion === b.sourceVersion &&
    a.full_name === b.full_name &&
    (a.language ?? null) === (b.language ?? null) &&
    a.stars === b.stars &&
    a.openrank === b.openrank &&
    a.period === b.period &&
    a.metricsLatestPeriod === b.metricsLatestPeriod &&
    a.metricsCount === b.metricsCount
  );
}

function keepExistingReview(existing, repoForRule) {
  const context = reviewContextFor(repoForRule);
  if (
    existing &&
    typeof existing.review === 'string' &&
    existing.review.trim() &&
    (existing.reviewSource === 'llm' || existing.reviewSource === 'rule') &&
    sameReviewContext(existing.reviewContext, context)
  ) {
    return { review: existing.review, reviewSource: existing.reviewSource, reviewContext: context };
  }
  return { review: buildRuleReview(repoForRule), reviewSource: 'rule', reviewContext: context };
}

function latestMetric(metrics, field) {
  if (!Array.isArray(metrics)) return null;
  for (let i = metrics.length - 1; i >= 0; i -= 1) {
    const value = metrics[i]?.[field];
    if (isFiniteNumber(value)) return { value, period: metrics[i].period };
  }
  return null;
}

function metricFieldCoverage(metrics) {
  const fields = new Set();
  if (!Array.isArray(metrics)) return 0;
  for (const row of metrics) {
    for (const field of METRIC_FIELDS) {
      if (isFiniteNumber(row?.[field])) fields.add(field);
    }
  }
  return fields.size;
}

function latestPeriodOfMap(map) {
  if (!map || typeof map !== 'object') return null;
  const periods = Object.keys(map).filter((key) => /^\d{4}-(0[1-9]|1[0-2])$/.test(key)).sort();
  return periods.length ? periods[periods.length - 1] : null;
}

function filterMapToMaxPeriod(map, maxPeriod) {
  if (!map || typeof map !== 'object') return {};
  const result = {};
  for (const [period, value] of Object.entries(map)) {
    if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(period)) continue;
    if (maxPeriod && period > maxPeriod) continue;
    result[period] = value;
  }
  return result;
}

function sameMetricsSource(repo) {
  return (
    repo &&
    repo.metricsSource &&
    typeof repo.metricsSource === 'object' &&
    repo.metricsSource.id === OPENDIGGER_SOURCE.id &&
    repo.metricsSource.version === OPENDIGGER_SOURCE.version
  );
}

async function fetchRepoMetricMaps(seedMetrics, previous, generatedAt) {
  const maxPeriod = periodFromIso(generatedAt);
  const previousCompatible = sameMetricsSource(previous);
  const previousFieldStatus =
    previousCompatible && previous.fieldStatus && typeof previous.fieldStatus === 'object'
      ? previous.fieldStatus
      : {};
  const previousMaps = {};
  for (const field of METRIC_FIELDS) {
    previousMaps[field] = previousCompatible
      ? filterMapToMaxPeriod(metricMapFromSeries(previous?.metrics, field), maxPeriod)
      : {};
  }
  const maps = {};
  const fieldStatus = {};
  const stats = {
    requests: 0,
    succeeded: 0,
    notFound: 0,
    failures: 0,
    empty: 0,
    fallback: 0,
    missing: 0,
  };
  const owner = encodeURIComponent(seedMetrics.owner);
  const repo = encodeURIComponent(seedMetrics.repo);
  for (const field of METRIC_FIELDS) {
    const endpoint = OPENDIGGER_ENDPOINTS[field];
    const url = `${OPENDIGGER_BASE}/${owner}/${repo}/${endpoint}.json`;
    stats.requests += 1;
    let lastError = null;
    let succeeded = false;
    let parsed = {};
    for (let attempt = 0; attempt < 3; attempt += 1) {
      try {
        const raw = await fetchJson(url, {}, OPENDIGGER_TIMEOUT_MS);
        parsed = filterMapToMaxPeriod(extractMetricMap(field, raw), maxPeriod);
        stats.succeeded += 1;
        succeeded = true;
        lastError = null;
        break;
      } catch (error) {
        lastError = error;
        if (error.status === 404) break;
        if (attempt < 2) await sleep(300 * (attempt + 1));
      }
    }
    if (succeeded) {
      const hasValues = Object.keys(parsed).length > 0;
      maps[field] = hasValues ? parsed : {};
      if (!hasValues) stats.empty += 1;
      fieldStatus[field] = {
        source: OPENDIGGER_SOURCE.id,
        sourceVersion: OPENDIGGER_SOURCE.version,
        status: hasValues ? 'measured' : 'missing',
        latestPeriod: latestPeriodOfMap(maps[field]),
        missing: !hasValues,
        fetchedAt: generatedAt,
      };
      continue;
    }
    const isNotFound = lastError?.status === 404;
    if (isNotFound) stats.notFound += 1;
    else stats.failures += 1;
    const fallbackMap = previousMaps[field];
    const fallbackPeriod = latestPeriodOfMap(fallbackMap);
    if (isNotFound) {
      maps[field] = {};
      stats.missing += 1;
      fieldStatus[field] = {
        source: OPENDIGGER_SOURCE.id,
        sourceVersion: OPENDIGGER_SOURCE.version,
        status: 'missing',
        latestPeriod: null,
        missing: true,
        fetchedAt: generatedAt,
        error: 'HTTP 404',
      };
    } else if (Object.keys(fallbackMap).length > 0 && previousCompatible) {
      // Explicit, non-silent same-source fallback only. Old-source/seed data is never reused.
      // Repeated fallback keeps the original measured timestamp instead of refreshing it.
      const previousStatus = previousFieldStatus[field];
      const measuredAt =
        typeof previousStatus?.fetchedAt === 'string'
          ? previousStatus.fetchedAt
          : typeof previous?.metricsSource?.fetchedAt === 'string'
            ? previous.metricsSource.fetchedAt
            : null;
      maps[field] = fallbackMap;
      stats.fallback += 1;
      fieldStatus[field] = {
        source: OPENDIGGER_SOURCE.id,
        sourceVersion: OPENDIGGER_SOURCE.version,
        status: 'fallback',
        latestPeriod: fallbackPeriod,
        missing: false,
        fetchedAt: measuredAt,
        checkedAt: generatedAt,
        fallbackFrom: previousStatus?.fetchedAt ?? previous?.metricsSource?.fetchedAt ?? null,
        fallbackPeriod: fallbackPeriod ?? previousStatus?.latestPeriod ?? previous?.period ?? null,
        error: lastError?.message ?? 'request failed',
      };
    } else {
      maps[field] = {};
      stats.missing += 1;
      fieldStatus[field] = {
        source: OPENDIGGER_SOURCE.id,
        sourceVersion: OPENDIGGER_SOURCE.version,
        status: 'missing',
        latestPeriod: null,
        missing: true,
        fetchedAt: generatedAt,
        error: lastError?.message ?? 'request failed',
      };
    }
  }
  return { maps, stats, fieldStatus, previousCompatible };
}

function mergeAliases(...lists) {
  const seen = new Set();
  const out = [];
  for (const list of lists) {
    for (const alias of Array.isArray(list) ? list : []) {
      if (typeof alias !== 'string' || !alias.includes('/')) continue;
      const key = alias.toLowerCase();
      if (seen.has(key)) continue;
      seen.add(key);
      out.push(alias);
    }
  }
  return out;
}

function canonicalizeSeed(seed) {
  const canonical =
    typeof seed.live?.fullName === 'string' && seed.live.fullName.includes('/')
      ? seed.live.fullName
      : seed.full_name;
  const [owner, repo] = canonical.split('/');
  const aliases = mergeAliases(
    seed.aliases,
    seed.existing?.aliases,
    seed.full_name.toLowerCase() !== canonical.toLowerCase() ? [seed.full_name] : [],
    seed.existing?.full_name && seed.existing.full_name.toLowerCase() !== canonical.toLowerCase()
      ? [seed.existing.full_name]
      : [],
  ).filter((alias) => alias.toLowerCase() !== canonical.toLowerCase());
  return { ...seed, full_name: canonical, owner, repo, aliases };
}

function mergeCanonicalSeed(map, seed) {
  const key = seed.full_name.toLowerCase();
  const existing = map.get(key);
  if (!existing) {
    map.set(key, seed);
    return;
  }
  existing.aliases = mergeAliases(existing.aliases, seed.aliases).filter(
    (alias) => alias.toLowerCase() !== key,
  );
  existing.tags = [...new Set([...(existing.tags ?? []), ...(seed.tags ?? [])])];
  if (seed.kind !== existing.kind) {
    existing.extraSegments = [...new Set([...(existing.extraSegments ?? []), seed.kind])];
  }
  if (!existing.existing && seed.existing) existing.existing = seed.existing;
  if (!existing.description && seed.description) existing.description = seed.description;
  if (!existing.language && seed.language) existing.language = seed.language;
  if (!isFiniteNumber(existing.stars) && isFiniteNumber(seed.stars)) existing.stars = seed.stars;
  if (!existing.live && seed.live) {
    existing.live = seed.live;
    existing.liveFetchSource = seed.liveFetchSource;
  }
}

export async function runSync(options = {}) {
  PATHS = pathsForRoot(options.root ?? DEFAULT_ROOT);
  runtime.fetchImpl = options.fetchImpl ?? fetch;
  runtime.token = options.token ?? process.env.GITHUB_TOKEN?.trim() ?? '';
  warnings.length = 0;
  const startedAt = options.now instanceof Date ? options.now : new Date(options.now ?? Date.now());
  const generatedAt = startedAt.toISOString();

  const legacyRaw = readJsonIfExists(PATHS.legacyPath);
  if (!Array.isArray(legacyRaw) || legacyRaw.length === 0) {
    throw new Error('scripts/legacy-repos.json is missing or empty');
  }
  const curatedRaw = readJsonIfExists(PATHS.curatedPath);
  const curatedList = Array.isArray(curatedRaw) ? curatedRaw : [];
  if (curatedList.length === 0) {
    throw new Error('scripts/curated-repos.json is missing or empty');
  }
  const sourcesConfig = readJsonIfExists(PATHS.sourcesPath) ?? {};
  const searchQueries = Array.isArray(sourcesConfig.searchQueries) ? sourcesConfig.searchQueries : [];
  const manualRepos = Array.isArray(sourcesConfig.manualRepos) ? sourcesConfig.manualRepos : [];

  const previous = readPreviousRepos(PATHS);
  const previousList = Array.isArray(previous) ? previous : [];
  const previousByKey = new Map();
  for (const repo of previousList) {
    if (repo && typeof repo.full_name === 'string') {
      previousByKey.set(repo.full_name.toLowerCase(), repo);
      for (const alias of Array.isArray(repo.aliases) ? repo.aliases : []) {
        if (typeof alias === 'string') previousByKey.set(alias.toLowerCase(), repo);
      }
    }
  }
  let legacySourceReposIgnored = 0;
  for (const repo of previousList) {
    if (repo && !sameMetricsSource(repo)) legacySourceReposIgnored += 1;
  }

  const catalogSeeds = new Map(); // key -> seed (base kind: legacy | established)
  const radarSeeds = new Map(); // key -> seed (candidate radar repos, filtered after metrics)

  function addSeed(seed) {
    const key = seed.full_name.toLowerCase();
    if (!catalogSeeds.has(key) && !radarSeeds.has(key)) {
      if (seed.kind === 'radar') radarSeeds.set(key, seed);
      else catalogSeeds.set(key, seed);
    }
  }

  // 1) Legacy baseline (always present). Seed stars/openrank are metadata only,
  // never presented as current measurements.
  for (const base of legacyRaw) {
    if (!base || typeof base.full_name !== 'string' || !base.full_name.includes('/')) continue;
    const key = base.full_name.toLowerCase();
    if (catalogSeeds.has(key)) continue;
    const existing = previousByKey.get(key);
    const tags = Array.isArray(base.tags) ? base.tags : [];
    const description = base.description ?? existing?.description ?? null;
    const language = base.language ?? existing?.language ?? null;
    addSeed({
      kind: 'legacy',
      full_name: base.full_name,
      owner: base.owner ?? base.full_name.split('/')[0],
      repo: base.repo ?? base.full_name.split('/')[1],
      description,
      language,
      stars: isFiniteNumber(base.stars) ? base.stars : isFiniteNumber(existing?.stars) ? existing.stars : null,
      tags,
      source: 'legacy',
      createdAt: existing?.createdAt ?? null,
      pushedAt: existing?.pushedAt ?? null,
      addedAt: base.addedAt ?? existing?.addedAt ?? null,
      domain: classifyDomain({ full_name: base.full_name, description, language, tags }),
      existing,
    });
  }

  // 2) Curated established catalog.
  for (const item of curatedList) {
    if (!item || typeof item.full_name !== 'string' || !item.full_name.includes('/')) continue;
    const key = item.full_name.toLowerCase();
    if (catalogSeeds.has(key)) continue;
    const existing = previousByKey.get(key);
    const [owner, repo] = item.full_name.split('/');
    const tags = Array.isArray(item.tags) ? item.tags.filter((t) => typeof t === 'string') : [];
    const domain = ALLOWED_DOMAINS.includes(item.domain)
      ? item.domain
      : classifyDomain({ ...item, tags });
    addSeed({
      kind: 'established',
      full_name: item.full_name,
      owner: item.owner ?? owner,
      repo: item.repo ?? repo,
      description: item.description ?? existing?.description ?? null,
      language: item.language ?? existing?.language ?? null,
      stars: isFiniteNumber(item.stars)
        ? item.stars
        : isFiniteNumber(existing?.stars)
          ? existing.stars
          : null,
      tags,
      source: 'curated',
      createdAt: item.createdAt ?? existing?.createdAt ?? null,
      pushedAt: item.pushedAt ?? existing?.pushedAt ?? null,
      addedAt: existing?.addedAt ?? generatedAt,
      domain,
      existing,
    });
  }

  // 3) Manual repos (modest GitHub metadata fetch).
  const validManualRepos = manualRepos.filter(
    (name) => typeof name === 'string' && name.includes('/'),
  );
  let manuallyFetched = 0;
  for (const fullName of validManualRepos) {
    const key = fullName.trim().toLowerCase();
    if (catalogSeeds.has(key) || radarSeeds.has(key)) continue;
    const existing = previousByKey.get(key);
    try {
      const item = await fetchGithubRepo(fullName.trim());
      if (!item) continue;
      manuallyFetched += 1;
      addSeed({
        kind: 'established',
        full_name: item.full_name,
        owner: item.owner,
        repo: item.repo,
        description: item.description,
        language: item.language,
        stars: item.stars,
        tags: item.tags,
        source: 'manual',
        createdAt: item.createdAt,
        pushedAt: item.pushedAt,
        addedAt: existing?.addedAt ?? generatedAt,
        domain: classifyDomain(item),
        existing,
      });
      console.log(`Manual repo ${item.full_name}: ok`);
    } catch (error) {
      warn(`Manual repo ${fullName} failed: ${error.message}`);
      if (existing && typeof existing.full_name === 'string') {
        addSeed({
          kind: 'established',
          full_name: existing.full_name,
          owner: existing.owner,
          repo: existing.repo,
          description: existing.description ?? null,
          language: existing.language ?? null,
          stars: isFiniteNumber(existing.stars) ? existing.stars : null,
          tags: Array.isArray(existing.tags) ? existing.tags : [],
          source: 'manual',
          createdAt: existing.createdAt ?? null,
          pushedAt: existing.pushedAt ?? null,
          addedAt: existing.addedAt ?? null,
          domain: classifyDomain(existing),
          existing,
        });
      }
    }
  }

  // 4) Radar discovery: modest GitHub Search queries targeted at newer repos with OpenDigger coverage.
  const freshCandidates = new Map();
  let searchSucceeded = 0;
  const now = startedAt.getTime();
  for (let i = 0; i < searchQueries.length; i += 1) {
    const config = searchQueries[i];
    try {
      const items = await fetchGithubSearch(config, now);
      searchSucceeded += 1;
      for (const item of items) {
        const key = item.full_name.toLowerCase();
        if (catalogSeeds.has(key) || radarSeeds.has(key)) continue;
        if (!freshCandidates.has(key)) freshCandidates.set(key, item);
      }
      console.log(`GitHub search "${config.name ?? i + 1}": ${items.length} item(s)`);
    } catch (error) {
      warn(`GitHub search "${config.name ?? i + 1}" failed: ${error.message}`);
    }
    if (i < searchQueries.length - 1) await sleep(1200);
  }

  const searchPartial = searchSucceeded < searchQueries.length;
  for (const [key, item] of freshCandidates) {
    const existing = previousByKey.get(key);
    radarSeeds.set(key, {
      kind: 'radar',
      radarOrigin: 'fresh',
      full_name: item.full_name,
      owner: item.owner,
      repo: item.repo,
      description: item.description,
      language: item.language,
      stars: item.stars,
      tags: item.tags,
      source: item.source,
      createdAt: item.createdAt,
      pushedAt: item.pushedAt,
      addedAt: existing?.addedAt ?? generatedAt,
      domain: classifyDomain({ ...item, domain: undefined }),
      existing,
    });
  }

  // Keep some previously discovered radar repos (that had OpenDigger OpenRank) as candidates too;
  // on partial GitHub failures the previous radar set is preserved as last-good.
  for (const repo of previousList) {
    if (!repo || typeof repo.full_name !== 'string') continue;
    const key = repo.full_name.toLowerCase();
    if (catalogSeeds.has(key) || radarSeeds.has(key)) continue;
    const isRadar = Array.isArray(repo.segments) && repo.segments.includes('radar');
    if (!isRadar) continue;
    if (!isFiniteNumber(repo.openrank) && !(Array.isArray(repo.metrics) && repo.metrics.length > 0)) continue;
    radarSeeds.set(key, {
      kind: 'radar',
      radarOrigin: 'previous',
      full_name: repo.full_name,
      owner: repo.owner,
      repo: repo.repo,
      description: repo.description ?? null,
      language: repo.language ?? null,
      stars: isFiniteNumber(repo.stars) ? repo.stars : null,
      tags: Array.isArray(repo.tags) ? repo.tags : [],
      source: ['github', 'manual'].includes(repo.source) ? repo.source : 'github',
      createdAt: repo.createdAt ?? null,
      pushedAt: repo.pushedAt ?? null,
      addedAt: repo.addedAt ?? generatedAt,
      domain: classifyDomain(repo),
      existing: repo,
    });
  }

  // 5) GitHub live metadata first: canonical current name (rename/redirect detection),
  // total stars, archived/pushed timestamps. Rate-limit aware; cached fallback; skipped without token.
  const seedsBeforeLive = [...catalogSeeds.values(), ...radarSeeds.values()];
  const liveStats = await fetchLiveForRepos(seedsBeforeLive, previousByKey, generatedAt, {
    enabled: options.enableGitHub ?? Boolean(runtime.token),
  });
  console.log(
    `Live GitHub: ${liveStats.succeeded} fetched, ${liveStats.cached} cached, ${liveStats.missing} missing; requests=${liveStats.repoRequests + liveStats.releaseRequests}, failed=${liveStats.failed}, rateLimited=${liveStats.rateLimited}, remaining=${liveStats.remaining ?? '—'}`,
  );

  // Canonicalize renamed/transferred repos and deduplicate catalog entries while preserving aliases.
  const canonicalCatalog = new Map();
  for (const seed of catalogSeeds.values()) mergeCanonicalSeed(canonicalCatalog, canonicalizeSeed(seed));
  const canonicalRadar = new Map();
  for (const seed of radarSeeds.values()) {
    const canonical = canonicalizeSeed(seed);
    const key = canonical.full_name.toLowerCase();
    if (canonicalCatalog.has(key)) {
      const target = canonicalCatalog.get(key);
      target.aliases = mergeAliases(target.aliases, canonical.aliases).filter(
        (alias) => alias.toLowerCase() !== key,
      );
      continue;
    }
    mergeCanonicalSeed(canonicalRadar, canonical);
  }
  catalogSeeds.clear();
  for (const [key, seed] of canonicalCatalog) catalogSeeds.set(key, seed);
  radarSeeds.clear();
  for (const [key, seed] of canonicalRadar) radarSeeds.set(key, seed);

  // 6) Fetch OpenDigger multi-metric series at the canonical current name with original case.
  const allSeeds = [...catalogSeeds.values(), ...radarSeeds.values()];
  let nextSeed = 0;
  const fetchStats = {
    requests: 0,
    succeeded: 0,
    notFound: 0,
    failures: 0,
    empty: 0,
    fallback: 0,
    missing: 0,
    reposAttempted: 0,
    fallbackRepos: 0,
  };
  const metricsByKey = new Map();
  const fieldStatusByKey = new Map();

  async function seedWorker() {
    while (nextSeed < allSeeds.length) {
      const seed = allSeeds[nextSeed];
      nextSeed += 1;
      const key = seed.full_name.toLowerCase();
      fetchStats.reposAttempted += 1;
      const { maps, stats, fieldStatus } = await fetchRepoMetricMaps(
        seed,
        seed.existing,
        generatedAt,
      );
      fetchStats.requests += stats.requests;
      fetchStats.succeeded += stats.succeeded;
      fetchStats.notFound += stats.notFound;
      fetchStats.failures += stats.failures;
      fetchStats.empty += stats.empty;
      fetchStats.fallback += stats.fallback;
      fetchStats.missing += stats.missing;
      if (stats.fallback > 0) fetchStats.fallbackRepos += 1;
      metricsByKey.set(
        key,
        buildMultiMetricSeries(maps, {
          limit: DEFAULT_SERIES_MONTHS,
          maxPeriod: periodFromIso(generatedAt),
          preserveLatestFields: ['openrank'],
        }),
      );
      fieldStatusByKey.set(key, fieldStatus);
      if (fetchStats.reposAttempted % 25 === 0) {
        console.log(`OpenDigger fetched ${fetchStats.reposAttempted}/${allSeeds.length} repos`);
      }
    }
  }
  await Promise.all(Array.from({ length: OPENDIGGER_CONCURRENCY }, seedWorker));

  const measuredFields = Math.max(0, fetchStats.succeeded - fetchStats.empty);
  const openrankAvailableCount = [...metricsByKey.values()].filter((series) =>
    series.some((row) => isFiniteNumber(row.openrank)),
  ).length;
  const totalRequests = fetchStats.requests;
  const unavailableRequests = fetchStats.notFound + fetchStats.empty + fetchStats.failures;
  const severeOutage =
    allSeeds.length > 1 &&
    totalRequests > 0 &&
    (measuredFields === 0 ||
      fetchStats.failures === totalRequests ||
      unavailableRequests >= Math.ceil(totalRequests * 0.95) ||
      openrankAvailableCount === 0);
  if (severeOutage) {
    const errors = [
      `OpenDigger source appears unavailable/mostly missing across ${allSeeds.length} repos: requests=${totalRequests}, measuredFields=${measuredFields}, openrankRepos=${openrankAvailableCount}, notFound=${fetchStats.notFound}, empty=${fetchStats.empty}, failures=${fetchStats.failures}. Keeping previous dataset untouched.`,
    ];
    console.error(errors[0]);
    return { ok: false, errors };
  }

  function materializeRepo(seed, metrics, segmentKind) {
    const existing = seed.existing;
    const key = seed.full_name.toLowerCase();
    const openrankLatest = latestMetric(metrics, 'openrank');
    const openrank = openrankLatest?.value ?? null;
    const period = openrankLatest?.period ?? null;
    const live = seed.live ?? existing?.live ?? null;
    const liveFetchSource = seed.liveFetchSource ?? 'missing';
    const liveStars = isFiniteNumber(live?.stars) ? live.stars : null;
    // Seed/metadata Stars are never promoted to measured current totals. Only
    // GitHub live metadata (fetched or an explicit cached live snapshot) supplies
    // total stars, and a real 0 is preserved.
    const stars = liveStars;
    const totalStarsStatus =
      liveStars !== null
        ? liveFetchSource === 'fetched'
          ? 'measured'
          : liveFetchSource === 'cached'
            ? 'cached'
            : 'fallback'
        : 'missing';
    const metricFieldStatus = fieldStatusByKey.get(key) ?? {};
    const fieldStatus = {
      ...metricFieldStatus,
      totalStars: {
        source: GITHUB_LIVE_SOURCE,
        status: totalStarsStatus,
        latestPeriod: null,
        missing: stars === null,
        fetchedAt: live?.fetchedAt ?? null,
        value: stars,
      },
      pushedAt: {
        source: GITHUB_LIVE_SOURCE,
        status: live?.pushedAt
          ? liveFetchSource === 'fetched'
            ? 'measured'
            : 'cached'
          : 'missing',
        latestPeriod: null,
        missing: !live?.pushedAt,
        fetchedAt: live?.fetchedAt ?? null,
      },
      archived: {
        source: GITHUB_LIVE_SOURCE,
        status: live
          ? liveFetchSource === 'fetched'
            ? 'measured'
            : 'cached'
          : 'missing',
        latestPeriod: null,
        missing: !live,
        fetchedAt: live?.fetchedAt ?? null,
        value: live ? Boolean(live.archived) : null,
      },
    };
    const segments = [
      ...new Set([
        segmentKind,
        ...(Array.isArray(seed.extraSegments) ? seed.extraSegments : []),
      ]),
    ];
    if (isFiniteNumber(openrank) && openrank >= HIGH_SCORE_THRESHOLD) segments.push('high-score');
    const baseRepo = {
      full_name: seed.full_name,
      owner: seed.owner,
      repo: seed.repo,
      description: seed.description ?? null,
      language: seed.language ?? null,
      stars,
      openrank,
      period,
      tags: Array.isArray(seed.tags) ? seed.tags : [],
      segments,
      domain: ALLOWED_DOMAINS.includes(seed.domain) ? seed.domain : classifyDomain(seed),
      source: seed.source,
      createdAt: live?.createdAt ?? seed.createdAt ?? existing?.createdAt ?? null,
      pushedAt: live?.pushedAt ?? seed.pushedAt ?? existing?.pushedAt ?? null,
      addedAt: seed.addedAt ?? existing?.addedAt ?? null,
      metrics,
      metricsSource: {
        id: OPENDIGGER_SOURCE.id,
        baseUrl: OPENDIGGER_SOURCE.baseUrl,
        version: OPENDIGGER_SOURCE.version,
        fetchedAt: generatedAt,
        windowMonths: DEFAULT_SERIES_MONTHS,
      },
      fieldStatus,
      ...(seed.aliases.length > 0 ? { aliases: seed.aliases } : {}),
      live,
      forecast: null,
      forecastReason: null,
    };
    const review = keepExistingReview(existing, baseRepo);
    return { ...baseRepo, ...review };
  }

  // Materialize catalog seeds.
  const repos = [];
  for (const seed of catalogSeeds.values()) {
    const key = seed.full_name.toLowerCase();
    const metrics = metricsByKey.get(key) ?? [];
    const segmentKind = seed.kind === 'legacy' ? 'legacy' : 'established';
    repos.push(materializeRepo(seed, metrics, segmentKind));
  }

  // Select radar repos: must have OpenDigger OpenRank and reasonable metric field coverage.
  const radarCandidates = [...radarSeeds.values()]
    .map((seed) => {
      const key = seed.full_name.toLowerCase();
      const metrics = metricsByKey.get(key) ?? [];
      return {
        seed,
        metrics,
        openrankLatest: latestMetric(metrics, 'openrank'),
        coverage: metricFieldCoverage(metrics),
      };
    })
    .filter(
      (item) =>
        item.openrankLatest !== null &&
        item.coverage >= MIN_RADAR_METRIC_FIELDS &&
        item.metrics.length >= 3,
    )
    .sort(
      (a, b) =>
        b.openrankLatest.value - a.openrankLatest.value ||
        (b.seed.stars ?? 0) - (a.seed.stars ?? 0) ||
        a.seed.full_name.localeCompare(b.seed.full_name),
    );

  let selectedRadar = radarCandidates.slice(0, MAX_RADAR_REPOS);
  if (searchPartial) {
    const previousRadar = radarCandidates.filter((item) => item.seed.radarOrigin === 'previous');
    const freshRadar = radarCandidates.filter((item) => item.seed.radarOrigin === 'fresh');
    const merged = [...previousRadar, ...freshRadar];
    const seen = new Set();
    selectedRadar = merged
      .filter((item) => {
        const key = item.seed.full_name.toLowerCase();
        if (seen.has(key)) return false;
        seen.add(key);
        return true;
      })
      .slice(0, MAX_RADAR_REPOS);
  }
  for (const item of selectedRadar) {
    repos.push(materializeRepo(item.seed, item.metrics, 'radar'));
  }

  console.log(
    `Catalog: catalogSeeds=${catalogSeeds.size}, total repos materialized=${repos.length}, radar selected=${selectedRadar.length}/${radarSeeds.size} candidates`,
  );

  // 7) Catalog-wide cross-month quality check before forecasts/health.
  const qualityAnomalies = detectCrossMonthAnomalies(repos);

  // Forecast next 6 months only from current-source metrics with known dates.
  for (const repo of repos) {
    const openrankStatus = repo.fieldStatus?.openrank?.status;
    const trusted = openrankStatus === 'measured' || openrankStatus === 'fallback';
    if (!trusted) {
      repo.forecast = null;
      repo.forecastReason = repo.metrics.some((row) => isFiniteNumber(row.openrank))
        ? 'untrusted_source'
        : 'missing_series';
      continue;
    }
    const { forecast, reason } = forecastOpenrank(repo.metrics, {
      now: generatedAt,
      sourceId: OPENDIGGER_SOURCE.id,
      expectedSourceId: OPENDIGGER_SOURCE.id,
    });
    repo.forecast = applyQualityToForecast(forecast, qualityAnomalies, repo.metrics);
    repo.forecastReason = reason;
  }

  // 8) Health model + risk flags + summaries (freshness-aware at generatedAt).
  const { healthByKey, catalog: healthCatalog } = computeCatalogHealth(repos, {
    asOf: generatedAt,
    qualityAnomalies,
  });
  for (const repo of repos) {
    repo.health = healthByKey.get(repo.full_name.toLowerCase());
  }

  repos.sort((a, b) => {
    const ah = isFiniteNumber(a.health?.score) ? a.health.score : -Infinity;
    const bh = isFiniteNumber(b.health?.score) ? b.health.score : -Infinity;
    if (ah !== bh) return bh - ah;
    const ao = isFiniteNumber(a.openrank) ? a.openrank : -Infinity;
    const bo = isFiniteNumber(b.openrank) ? b.openrank : -Infinity;
    if (ao !== bo) return bo - ao;
    return a.full_name.localeCompare(b.full_name);
  });

  const validation = validateDataset(repos);
  if (!validation.ok) {
    console.error('Generated dataset is invalid; keeping previous files untouched.');
    for (const error of validation.errors.slice(0, 25)) console.error(`  - ${error}`);
    return { ok: false, errors: validation.errors };
  }
  const insights = buildInsights(repos, { generatedAt });
  const insightsValidation = validateInsights(insights, repos);
  if (!insightsValidation.ok) {
    console.error('Generated insights are invalid; keeping previous files untouched.');
    for (const error of insightsValidation.errors.slice(0, 25)) console.error(`  - ${error}`);
    return { ok: false, errors: insightsValidation.errors };
  }

  const latestPeriod = healthCatalog.latestPeriod;
  const latestFreshness = getMetricsFreshness(latestPeriod, generatedAt);
  const forecastExpiredCount = repos.filter(
    (repo) => repo.forecast && getForecastFreshness(repo.forecast, generatedAt).expired,
  ).length;
  const forecastFreshCount = repos.filter(
    (repo) => repo.forecast && !getForecastFreshness(repo.forecast, generatedAt).expired,
  ).length;
  const resolvedJson = (value) => JSON.parse(JSON.stringify(value));

  const counts = {
    total: repos.length,
    legacy: repos.filter((repo) => repo.segments.includes('legacy')).length,
    established: repos.filter((repo) => repo.segments.includes('established')).length,
    radar: repos.filter((repo) => repo.segments.includes('radar')).length,
    highScore: repos.filter((repo) => repo.segments.includes('high-score')).length,
    withOpenrank: repos.filter((repo) => repo.openrank !== null).length,
    withMetrics: repos.filter((repo) => repo.metrics.length > 0).length,
    withCompleteMetrics: repos.filter(
      (repo) => repo.metrics.length >= 6 && metricFieldCoverage(repo.metrics) >= 8,
    ).length,
    withHealth: repos.filter((repo) => repo.health.score !== null).length,
    highConfidence: repos.filter((repo) => repo.health.confidence === 'high').length,
    withLive: repos.filter((repo) => repo.live !== null).length,
    liveArchived: repos.filter((repo) => repo.live?.archived).length,
    liveInactive: repos.filter((repo) =>
      (repo.live?.flags ?? []).some(
        (flag) => flag.id === 'live-inactive' || flag.id === 'live-stale-push',
      ),
    ).length,
    liveActivity: healthCatalog.liveActivityCounts,
    liveGuardrailTriggered: healthCatalog.liveGuardrailTriggered,
    liveGuardrailDowngraded: healthCatalog.liveGuardrailDowngraded,
    withForecast: forecastFreshCount,
    withForecastHistory: repos.filter((repo) => repo.forecast !== null).length,
    withFreshForecast: forecastFreshCount,
    expiredForecasts: forecastExpiredCount,
    forecastDirections: {
      rising: repos.filter((repo) => repo.forecast && !repo.forecast.expired && repo.forecast.direction === 'rising').length,
      stable: repos.filter((repo) => repo.forecast && !repo.forecast.expired && repo.forecast.direction === 'stable').length,
      falling: repos.filter((repo) => repo.forecast && !repo.forecast.expired && repo.forecast.direction === 'falling').length,
    },
    renamedRepos: repos.filter((repo) => Array.isArray(repo.aliases) && repo.aliases.length > 0).length,
    aliases: repos.reduce((sum, repo) => sum + (repo.aliases?.length ?? 0), 0),
    expiredSamples: repos.filter(
      (repo) =>
        getMetricsFreshness(repo.period, generatedAt).expired ||
        getMetricsFreshness(repo.metrics?.[repo.metrics.length - 1]?.period, generatedAt).expired,
    ).length,
    languages: new Set(repos.map((repo) => repo.language).filter(Boolean)).size,
    domains: healthCatalog.domainCounts,
    verdicts: healthCatalog.verdictCounts,
    verdictsBeforeGuardrails: healthCatalog.verdictsBeforeGuardrails,
    confidence: healthCatalog.confidenceCounts,
    reviews: {
      total: repos.filter((repo) => repo.review.trim()).length,
      llm: repos.filter((repo) => repo.reviewSource === 'llm').length,
      rule: repos.filter((repo) => repo.reviewSource === 'rule').length,
    },
  };

  const opendiggerStatus =
    fetchStats.requests === 0
      ? 'skipped'
      : fetchStats.failures === 0 && fetchStats.fallback === 0
        ? 'ok'
        : fetchStats.succeeded > 0
          ? 'partial'
          : 'failed';

  const liveStatus = !liveStats.enabled
    ? liveStats.cached > 0
      ? 'cached'
      : 'skipped'
    : liveStats.rateLimited > 0 || liveStats.failed > 0 || liveStats.skippedForBudget > 0
      ? liveStats.succeeded > 0
        ? 'partial'
        : liveStats.cached > 0
          ? 'cached'
          : 'failed'
      : liveStats.succeeded > 0
        ? 'ok'
        : liveStats.cached > 0
          ? 'cached'
          : 'skipped';
  const liveFetchTimes = repos
    .map((repo) => repo.live?.fetchedAt)
    .filter((value) => typeof value === 'string' && Number.isFinite(Date.parse(value)))
    .sort();
  const liveFetchedAt =
    liveStats.succeeded > 0 ? generatedAt : liveFetchTimes[liveFetchTimes.length - 1] ?? null;

  const fieldCoverage = {};
  for (const field of METRIC_FIELDS) {
    const statuses = repos.map((repo) => repo.fieldStatus?.[field]).filter(Boolean);
    const present = statuses.filter((status) => !status.missing).length;
    const missing = statuses.filter((status) => status.missing).length;
    const fallback = statuses.filter((status) => status.status === 'fallback').length;
    const periods = statuses
      .map((status) => status.latestPeriod)
      .filter((value) => typeof value === 'string')
      .sort();
    fieldCoverage[field] = {
      present,
      missing,
      fallback,
      coverage: repos.length > 0 ? Math.round((present / repos.length) * 1000) / 10 : 0,
      latestPeriod: periods.length ? periods[periods.length - 1] : null,
    };
  }
  const { counts: starsStatusCounts, warning: totalStarsWarning } = evaluateTotalStars(repos);

  const meta = {
    generatedAt,
    latestPeriod,
    liveFetchedAt,
    dataSource: resolvedJson({
      pipelineVersion: DATA_PIPELINE_VERSION,
      opendigger: OPENDIGGER_SOURCE,
      freshnessPolicy: FRESHNESS_POLICY,
    }),
    counts,
    sources: {
      legacy: { file: 'scripts/legacy-repos.json', count: counts.legacy },
      curated: { file: 'scripts/curated-repos.json', count: curatedList.length },
      github: {
        status:
          searchQueries.length === 0
            ? 'skipped'
            : searchSucceeded === searchQueries.length
              ? 'ok'
              : searchSucceeded > 0
                ? 'partial'
                : 'failed',
        queries: searchQueries.length,
        succeeded: searchSucceeded,
        freshCandidates: freshCandidates.size,
        manualConfigured: validManualRepos.length,
        manualSucceeded: manuallyFetched,
      },
      opendigger: {
        status: opendiggerStatus,
        sourceId: OPENDIGGER_SOURCE.id,
        sourceVersion: OPENDIGGER_SOURCE.version,
        root: OPENDIGGER_SOURCE.baseUrl,
        endpoints: Object.values(OPENDIGGER_ENDPOINTS),
        reposAttempted: fetchStats.reposAttempted,
        requests: fetchStats.requests,
        succeeded: fetchStats.succeeded,
        notFound: fetchStats.notFound,
        empty: fetchStats.empty,
        failures: fetchStats.failures,
        fallbackFields: fetchStats.fallback,
        fallbackRepos: fetchStats.fallbackRepos,
        missingFields: fetchStats.missing,
        legacySourceReposIgnored: legacySourceReposIgnored,
      },
      live: {
        status: liveStatus,
        enabled: liveStats.enabled,
        source: GITHUB_LIVE_SOURCE,
        endpoints: ['repos/:owner/:repo', 'repos/:owner/:repo/releases/latest'],
        considered: liveStats.considered,
        attempted: liveStats.attempted,
        succeeded: liveStats.succeeded,
        cached: liveStats.cached,
        failed: liveStats.failed,
        missing: liveStats.missing,
        rateLimited: liveStats.rateLimited,
        skippedForBudget: liveStats.skippedForBudget,
        releaseNotFound: liveStats.releaseNotFound,
        repoRequests: liveStats.repoRequests,
        releaseRequests: liveStats.releaseRequests,
        requests: liveStats.repoRequests + liveStats.releaseRequests,
        remaining: liveStats.remaining,
        resetAt: liveStats.resetAt,
      },
      partialFailure:
        searchPartial ||
        manuallyFetched < validManualRepos.length ||
        liveStatus === 'partial' ||
        liveStats.failed > 0 ||
        liveStats.rateLimited > 0 ||
        fetchStats.failures > 0 ||
        fetchStats.fallback > 0,
    },
    monitoring: {
      asOf: generatedAt,
      latestPeriod,
      metricsFreshness: latestFreshness,
      expiredSamples: counts.expiredSamples,
      fields: fieldCoverage,
      fallbackFields: fetchStats.fallback,
      missingFields: fetchStats.missing,
      stars: starsStatusCounts,
      aliases: { repos: counts.renamedRepos, total: counts.aliases },
      forecasts: {
        total: forecastFreshCount,
        fresh: forecastFreshCount,
        history: counts.withForecastHistory,
        expired: forecastExpiredCount,
      },
      qualityPolicy: resolvedJson(QUALITY_POLICY),
      qualityAnomalies: resolvedJson(qualityAnomalies),
    },
    healthModel: buildHealthModelMeta(healthCatalog),
    insights: {
      rising: insights.rising.length,
      newEntrants: insights.newEntrants.length,
      warnings: insights.warnings.length,
      forecasts: insights.forecasts.length,
    },
    warnings: warnings.slice(0, MAX_WARNINGS),
  };

  if (fetchStats.failures > 0) {
    meta.warnings = [
      ...meta.warnings,
      `OpenDigger 有 ${fetchStats.failures} 次请求失败（非 404），仅在同源旧快照可用时显式标记 fallback，未混用旧源或种子数据。`,
    ].slice(0, MAX_WARNINGS);
  }
  if (fetchStats.fallback > 0) {
    meta.warnings = [
      ...meta.warnings,
      `OpenDigger 有 ${fetchStats.fallback} 个字段使用同源上次成功值（fallback，已按字段标记）。`,
    ].slice(0, MAX_WARNINGS);
  }
  if (latestFreshness.expired) {
    meta.warnings = [
      ...meta.warnings,
      `OpenDigger 最新月度样本 ${latestPeriod ?? '—'} 相对 ${generatedAt.slice(0, 10)} 已过期（约 ${latestFreshness.lagMonths} 个月），健康置信度已降级且不展示过期预测。`,
    ].slice(0, MAX_WARNINGS);
  }
  if (qualityAnomalies.length > 0) {
    const summary = qualityAnomalies
      .map((item) => `${item.period}(${item.fields.map((field) => field.field).join('/')}, ~${item.pairedRepos} repos)`)
      .join('；');
    meta.warnings = [
      ...meta.warnings,
      `检测到全目录跨月批量突变：${summary}。仅作为数据质量提示，不推断上游或具体成因，不修改原值；跨月比较可能偏移，相关预测置信度已降级为参考。`,
    ].slice(0, MAX_WARNINGS);
  }
  if (liveStats.rateLimited > 0 || liveStats.skippedForBudget > 0) {
    meta.warnings = [
      ...meta.warnings,
      `GitHub 实时元数据抓取遇到限流/配额不足（rateLimited=${liveStats.rateLimited}, skipped=${liveStats.skippedForBudget}），已停止后续实时请求并复用上次缓存。`,
    ].slice(0, MAX_WARNINGS);
  }
  if (totalStarsWarning) {
    console.warn(`[warn] ${totalStarsWarning}`);
    meta.warnings = [totalStarsWarning, ...meta.warnings].slice(0, MAX_WARNINGS);
  }

  const index = buildIndex(repos, { generatedAt });
  const indexValidation = validateIndex(index, repos);
  if (!indexValidation.ok) {
    console.error('Generated index is invalid; keeping previous files untouched.');
    for (const error of indexValidation.errors.slice(0, 25)) console.error(`  - ${error}`);
    return { ok: false, errors: indexValidation.errors };
  }

  mkdirSync(PATHS.dataDir, { recursive: true });
  rmSync(PATHS.shardDirPath, { recursive: true, force: true });
  mkdirSync(PATHS.shardDirPath, { recursive: true });
  rmSync(PATHS.badgesDir, { recursive: true, force: true });
  mkdirSync(PATHS.badgesDir, { recursive: true });
  const shardNames = new Set();
  const badgeSlugs = new Set();
  for (const repo of repos) {
    const filename = repoShardFilename(repo.full_name);
    if (shardNames.has(filename)) throw new Error(`Duplicate shard filename ${filename}`);
    shardNames.add(filename);
    writeFileSync(path.join(PATHS.shardDirPath, filename), `${JSON.stringify(repo)}\n`);
    const slug = badgeSlugFor(repo.full_name);
    if (badgeSlugs.has(slug)) throw new Error(`Duplicate badge slug ${slug}`);
    badgeSlugs.add(slug);
    writeFileSync(path.join(PATHS.badgesDir, `${slug}.json`), `${JSON.stringify(buildHealthBadge(repo))}\n`);
  }
  const indexJson = `${JSON.stringify(index)}\n`;
  writeFileSync(PATHS.indexPath, indexJson);
  writeFileSync(PATHS.insightsPath, `${JSON.stringify(insights, null, 2)}\n`);
  writeFileSync(PATHS.metaPath, `${JSON.stringify(meta, null, 2)}\n`);
  if (existsSync(PATHS.legacyReposPath)) rmSync(PATHS.legacyReposPath, { force: true });

  console.log(
    `Wrote ${counts.total} repos (legacy=${counts.legacy}, established=${counts.established}, radar=${counts.radar}, withOpenrank=${counts.withOpenrank}, withCompleteMetrics=${counts.withCompleteMetrics}, withHealth=${counts.withHealth}, highConfidence=${counts.highConfidence}, renamed=${counts.renamedRepos}, expiredForecasts=${counts.expiredForecasts})`,
  );
  console.log(
    `Health verdicts: ${Object.entries(counts.verdicts)
      .map(([key, value]) => `${key}=${value}`)
      .join(', ')}; domains: ${Object.entries(counts.domains)
      .map(([key, value]) => `${key}=${value}`)
      .join(', ')}`,
  );
  console.log(
    `GitHub search ${searchSucceeded}/${searchQueries.length}, manual ${manuallyFetched}/${validManualRepos.length}; OpenDigger ${fetchStats.succeeded}/${fetchStats.requests} requests ok (404=${fetchStats.notFound}, empty=${fetchStats.empty}, failures=${fetchStats.failures}, fallback=${fetchStats.fallback})`,
  );
  console.log(
    `Live GitHub ${liveStatus}: fetched=${liveStats.succeeded}, cached=${liveStats.cached}, missing=${liveStats.missing}, requests=${liveStats.repoRequests + liveStats.releaseRequests}; Forecast available=${counts.withForecast}/${counts.total} (history=${counts.withForecastHistory}, fresh=${forecastFreshCount}, expired=${forecastExpiredCount}, rising=${counts.forecastDirections.rising}, stable=${counts.forecastDirections.stable}, falling=${counts.forecastDirections.falling})`,
  );
  console.log(
    `Output: ${path.relative(PATHS.root, PATHS.indexPath)} (${Buffer.byteLength(indexJson)} bytes), ${repos.length} shard(s) under ${path.relative(PATHS.root, PATHS.shardDirPath)}, ${repos.length} badge(s) under ${path.relative(PATHS.root, PATHS.badgesDir)}, ${path.relative(PATHS.root, PATHS.insightsPath)}, ${path.relative(PATHS.root, PATHS.metaPath)}`,
  );
  return { ok: true, repos, meta, counts, insights };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  runSync().then(
    (result) => {
      if (!result.ok) process.exitCode = 1;
    },
    (error) => {
      console.error(`Sync failed: ${error.message}`);
      process.exitCode = 1;
    },
  );
}
