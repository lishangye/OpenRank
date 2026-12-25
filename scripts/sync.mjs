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
import { fileURLToPath } from 'node:url';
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

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const DATA_DIR = path.join(ROOT, 'public', 'data');
const INDEX_PATH = path.join(DATA_DIR, 'index.json');
const SHARD_DIR_PATH = path.join(DATA_DIR, SHARD_DIR);
const BADGES_DIR = path.join(ROOT, 'public', 'badges');
const LEGACY_REPOS_PATH = path.join(DATA_DIR, 'repos.json');
const META_PATH = path.join(DATA_DIR, 'meta.json');
const INSIGHTS_PATH = path.join(DATA_DIR, 'insights.json');
const LEGACY_PATH = path.join(ROOT, 'scripts', 'legacy-repos.json');
const CURATED_PATH = path.join(ROOT, 'scripts', 'curated-repos.json');
const SOURCES_PATH = path.join(ROOT, 'scripts', 'sources.json');

const USER_AGENT = 'openrank-static-sync/4.0 (+https://github.com/lishangye/OpenRank)';
const GITHUB_TOKEN = process.env.GITHUB_TOKEN?.trim();
const OPENDIGGER_BASE = 'https://oss.x-lab.info/open_digger/github';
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

async function fetchJson(url, headers = {}, timeoutMs = GITHUB_TIMEOUT_MS) {
  const res = await fetch(url, {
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
  if (GITHUB_TOKEN) headers.Authorization = `Bearer ${GITHUB_TOKEN}`;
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
async function fetchLiveForRepos(repos, previousByKey, generatedAt) {
  const enabled = Boolean(GITHUB_TOKEN);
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
    const res = await fetch(`https://api.github.com${pathname}`, {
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

function readPreviousRepos() {
  // Prefer split dataset (index + shards), falling back to a legacy repos.json if present.
  const legacy = readJsonIfExists(LEGACY_REPOS_PATH);
  if (Array.isArray(legacy) && legacy.length > 0) return legacy;
  const index = readJsonIfExists(INDEX_PATH);
  if (!index || !Array.isArray(index.repos)) return [];
  const list = [];
  for (const raw of index.repos) {
    const decoded = decodeIndexEntry(raw);
    if (!decoded || typeof decoded.full_name !== 'string') continue;
    try {
      const shardPath = path.join(SHARD_DIR_PATH, repoShardFilename(decoded.full_name));
      const full = existsSync(shardPath) ? JSON.parse(readFileSync(shardPath, 'utf8')) : null;
      list.push(full && typeof full === 'object' ? full : decoded);
    } catch {
      list.push(decoded);
    }
  }
  return list;
}

function segmentsFor(kind, openrank) {
  const segments = [kind];
  if (isFiniteNumber(openrank) && openrank >= HIGH_SCORE_THRESHOLD) segments.push('high-score');
  return segments;
}

function keepExistingReview(existing, repoForRule) {
  if (
    existing &&
    typeof existing.review === 'string' &&
    existing.review.trim() &&
    (existing.reviewSource === 'llm' || existing.reviewSource === 'rule')
  ) {
    return { review: existing.review, reviewSource: existing.reviewSource };
  }
  return { review: buildRuleReview(repoForRule), reviewSource: 'rule' };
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

async function fetchRepoMetricMaps(seedMetrics, previous) {
  const previousMaps = {};
  for (const field of METRIC_FIELDS) {
    previousMaps[field] = metricMapFromSeries(previous, field);
  }
  const maps = {};
  const stats = { requests: 0, succeeded: 0, notFound: 0, failures: 0 };
  for (const field of METRIC_FIELDS) {
    const endpoint = OPENDIGGER_ENDPOINTS[field];
    const url = `${OPENDIGGER_BASE}/${encodeURIComponent(seedMetrics.owner)}/${encodeURIComponent(seedMetrics.repo)}/${endpoint}.json`;
    stats.requests += 1;
    let lastError;
    for (let attempt = 0; attempt < 3; attempt += 1) {
      try {
        const raw = await fetchJson(url, {}, OPENDIGGER_TIMEOUT_MS);
        let parsed = extractMetricMap(field, raw);
        if (Object.keys(parsed).length === 0 && Object.keys(previousMaps[field]).length > 0) {
          parsed = previousMaps[field]; // preserve last-good if upstream returned an empty payload
        }
        maps[field] = parsed;
        stats.succeeded += 1;
        lastError = null;
        break;
      } catch (error) {
        lastError = error;
        if (error.status === 404) break;
        if (attempt < 2) await sleep(300 * (attempt + 1));
      }
    }
    if (lastError) {
      if (lastError.status === 404) stats.notFound += 1;
      else stats.failures += 1;
      maps[field] = previousMaps[field];
    }
  }
  return { maps, stats };
}

async function main() {
  const startedAt = new Date();
  const generatedAt = startedAt.toISOString();

  const legacyRaw = readJsonIfExists(LEGACY_PATH);
  if (!Array.isArray(legacyRaw) || legacyRaw.length === 0) {
    throw new Error('scripts/legacy-repos.json is missing or empty');
  }
  const curatedRaw = readJsonIfExists(CURATED_PATH);
  const curatedList = Array.isArray(curatedRaw) ? curatedRaw : [];
  if (curatedList.length === 0) {
    throw new Error('scripts/curated-repos.json is missing or empty');
  }
  const sourcesConfig = readJsonIfExists(SOURCES_PATH) ?? {};
  const searchQueries = Array.isArray(sourcesConfig.searchQueries) ? sourcesConfig.searchQueries : [];
  const manualRepos = Array.isArray(sourcesConfig.manualRepos) ? sourcesConfig.manualRepos : [];

  const previous = readPreviousRepos();
  const previousList = Array.isArray(previous) ? previous : [];
  const previousByKey = new Map();
  for (const repo of previousList) {
    if (repo && typeof repo.full_name === 'string') {
      previousByKey.set(repo.full_name.toLowerCase(), repo);
    }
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

  // 1) Legacy baseline (always present).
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
      baseOpenrank: isFiniteNumber(base.openrank) ? base.openrank : null,
      basePeriod: base.period ?? null,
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
    if (!searchPartial && freshCandidates.size > 0) {
      // Keep up to a small set of previous radar repos with OpenRank to preserve continuity.
    }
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

  // 5) Fetch OpenDigger multi-metric series for all seeds (catalog + radar candidates).
  const allSeeds = [...catalogSeeds.values(), ...radarSeeds.values()];
  let nextSeed = 0;
  const fetchStats = { requests: 0, succeeded: 0, notFound: 0, failures: 0, reposAttempted: 0 };
  const metricsByKey = new Map();

  async function seedWorker() {
    while (nextSeed < allSeeds.length) {
      const seed = allSeeds[nextSeed];
      nextSeed += 1;
      const key = seed.full_name.toLowerCase();
      const previousMetrics = Array.isArray(seed.existing?.metrics) ? seed.existing.metrics : [];
      fetchStats.reposAttempted += 1;
      const { maps, stats } = await fetchRepoMetricMaps(seed, previousMetrics);
      fetchStats.requests += stats.requests;
      fetchStats.succeeded += stats.succeeded;
      fetchStats.notFound += stats.notFound;
      fetchStats.failures += stats.failures;
      metricsByKey.set(key, buildMultiMetricSeries(maps, { limit: DEFAULT_SERIES_MONTHS }));
      if (fetchStats.reposAttempted % 25 === 0) {
        console.log(`OpenDigger fetched ${fetchStats.reposAttempted}/${allSeeds.length} repos`);
      }
    }
  }
  await Promise.all(Array.from({ length: OPENDIGGER_CONCURRENCY }, seedWorker));

  function materializeRepo(seed, metrics, segmentKind) {
    const existing = seed.existing;
    const openrankLatest = latestMetric(metrics, 'openrank');
    let openrank = openrankLatest?.value ?? null;
    let period = openrankLatest?.period ?? null;
    if (openrank === null && seed.kind === 'legacy' && isFiniteNumber(seed.baseOpenrank)) {
      openrank = seed.baseOpenrank;
      period = seed.basePeriod ?? existing?.period ?? null;
    }
    const baseRepo = {
      full_name: seed.full_name,
      owner: seed.owner,
      repo: seed.repo,
      description: seed.description ?? null,
      language: seed.language ?? null,
      stars: isFiniteNumber(seed.stars) ? seed.stars : isFiniteNumber(existing?.stars) ? existing.stars : null,
      openrank,
      period,
      tags: Array.isArray(seed.tags) ? seed.tags : [],
      segments: segmentsFor(segmentKind, openrank),
      domain: ALLOWED_DOMAINS.includes(seed.domain) ? seed.domain : classifyDomain(seed),
      source: seed.source,
      createdAt: seed.createdAt ?? null,
      pushedAt: seed.pushedAt ?? null,
      addedAt: seed.addedAt ?? existing?.addedAt ?? null,
      metrics,
      live: existing?.live ?? null,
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
  // Preserve some previously discovered radar repos on partial search failures.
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

  // 5b) Live GitHub metadata (rate-limit aware; cached fallback; skipped without token).
  const liveStats = await fetchLiveForRepos(repos, previousByKey, generatedAt);
  console.log(
    `Live GitHub: ${liveStats.succeeded} fetched, ${liveStats.cached} cached, ${liveStats.missing} missing; requests=${liveStats.repoRequests + liveStats.releaseRequests}, failed=${liveStats.failed}, rateLimited=${liveStats.rateLimited}, remaining=${liveStats.remaining ?? '—'}`,
  );

  // 5c) Forecast next 6 months of OpenRank from each repo's stored monthly series.
  for (const repo of repos) {
    const { forecast, reason } = forecastOpenrank(repo.metrics);
    repo.forecast = forecast;
    repo.forecastReason = reason;
  }

  // 6) Health model + risk flags + summaries.
  const { healthByKey, catalog: healthCatalog } = computeCatalogHealth(repos);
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

  // 7) Validate before writing anything.
  const validation = validateDataset(repos);
  if (!validation.ok) {
    console.error('Generated dataset is invalid; keeping previous files untouched.');
    for (const error of validation.errors.slice(0, 25)) console.error(`  - ${error}`);
    process.exitCode = 1;
    return;
  }
  const insights = buildInsights(repos, { generatedAt });
  const insightsValidation = validateInsights(insights, repos);
  if (!insightsValidation.ok) {
    console.error('Generated insights are invalid; keeping previous files untouched.');
    for (const error of insightsValidation.errors.slice(0, 25)) console.error(`  - ${error}`);
    process.exitCode = 1;
    return;
  }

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
    withForecast: repos.filter((repo) => repo.forecast !== null).length,
    forecastDirections: {
      rising: repos.filter((repo) => repo.forecast?.direction === 'rising').length,
      stable: repos.filter((repo) => repo.forecast?.direction === 'stable').length,
      falling: repos.filter((repo) => repo.forecast?.direction === 'falling').length,
    },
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
      : fetchStats.failures === 0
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

  const meta = {
    generatedAt,
    latestPeriod: healthCatalog.latestPeriod,
    liveFetchedAt,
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
        endpoints: Object.values(OPENDIGGER_ENDPOINTS),
        reposAttempted: fetchStats.reposAttempted,
        requests: fetchStats.requests,
        succeeded: fetchStats.succeeded,
        notFound: fetchStats.notFound,
        failures: fetchStats.failures,
      },
      live: {
        status: liveStatus,
        enabled: liveStats.enabled,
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
        liveStats.rateLimited > 0,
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
      `OpenDigger 有 ${fetchStats.failures} 次请求失败（非 404），已尽量复用上次成功数据。`,
    ].slice(0, MAX_WARNINGS);
  }
  if (liveStats.rateLimited > 0 || liveStats.skippedForBudget > 0) {
    meta.warnings = [
      ...meta.warnings,
      `GitHub 实时元数据抓取遇到限流/配额不足（rateLimited=${liveStats.rateLimited}, skipped=${liveStats.skippedForBudget}），已停止后续实时请求并复用上次缓存。`,
    ].slice(0, MAX_WARNINGS);
  }

  // Build and validate the lightweight index + per-repo shards before touching old files.
  const index = buildIndex(repos, { generatedAt });
  const indexValidation = validateIndex(index, repos);
  if (!indexValidation.ok) {
    console.error('Generated index is invalid; keeping previous files untouched.');
    for (const error of indexValidation.errors.slice(0, 25)) console.error(`  - ${error}`);
    process.exitCode = 1;
    return;
  }

  mkdirSync(DATA_DIR, { recursive: true });
  rmSync(SHARD_DIR_PATH, { recursive: true, force: true });
  mkdirSync(SHARD_DIR_PATH, { recursive: true });
  rmSync(BADGES_DIR, { recursive: true, force: true });
  mkdirSync(BADGES_DIR, { recursive: true });
  const shardNames = new Set();
  const badgeSlugs = new Set();
  for (const repo of repos) {
    const filename = repoShardFilename(repo.full_name);
    if (shardNames.has(filename)) throw new Error(`Duplicate shard filename ${filename}`);
    shardNames.add(filename);
    writeFileSync(path.join(SHARD_DIR_PATH, filename), `${JSON.stringify(repo)}\n`);
    const slug = badgeSlugFor(repo.full_name);
    if (badgeSlugs.has(slug)) throw new Error(`Duplicate badge slug ${slug}`);
    badgeSlugs.add(slug);
    writeFileSync(path.join(BADGES_DIR, `${slug}.json`), `${JSON.stringify(buildHealthBadge(repo))}\n`);
  }
  const indexJson = `${JSON.stringify(index)}\n`;
  writeFileSync(INDEX_PATH, indexJson);
  writeFileSync(INSIGHTS_PATH, `${JSON.stringify(insights, null, 2)}\n`);
  writeFileSync(META_PATH, `${JSON.stringify(meta, null, 2)}\n`);
  if (existsSync(LEGACY_REPOS_PATH)) rmSync(LEGACY_REPOS_PATH, { force: true });

  console.log(
    `Wrote ${counts.total} repos (legacy=${counts.legacy}, established=${counts.established}, radar=${counts.radar}, withOpenrank=${counts.withOpenrank}, withCompleteMetrics=${counts.withCompleteMetrics}, withHealth=${counts.withHealth}, highConfidence=${counts.highConfidence})`,
  );
  console.log(
    `Health verdicts: ${Object.entries(counts.verdicts)
      .map(([key, value]) => `${key}=${value}`)
      .join(', ')}; domains: ${Object.entries(counts.domains)
      .map(([key, value]) => `${key}=${value}`)
      .join(', ')}`,
  );
  console.log(
    `GitHub search ${searchSucceeded}/${searchQueries.length}, manual ${manuallyFetched}/${validManualRepos.length}; OpenDigger ${fetchStats.succeeded}/${fetchStats.requests} requests ok (404=${fetchStats.notFound}, failures=${fetchStats.failures})`,
  );
  console.log(
    `Live GitHub ${liveStatus}: fetched=${liveStats.succeeded}, cached=${liveStats.cached}, missing=${liveStats.missing}, requests=${liveStats.repoRequests + liveStats.releaseRequests}; Forecast ${counts.withForecast}/${counts.total} (rising=${counts.forecastDirections.rising}, stable=${counts.forecastDirections.stable}, falling=${counts.forecastDirections.falling})`,
  );
  console.log(
    `Output: ${path.relative(ROOT, INDEX_PATH)} (${Buffer.byteLength(indexJson)} bytes), ${repos.length} shard(s) under ${path.relative(ROOT, SHARD_DIR_PATH)}, ${repos.length} badge(s) under ${path.relative(ROOT, BADGES_DIR)}, ${path.relative(ROOT, INSIGHTS_PATH)}, ${path.relative(ROOT, META_PATH)}`,
  );
}

main().catch((error) => {
  console.error(`Sync failed: ${error.message}`);
  process.exitCode = 1;
});
