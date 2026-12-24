#!/usr/bin/env node
/**
 * Static data pipeline for the OpenRank discovery site.
 *
 * - Legacy baseline: 106 repos converted from the old rankopen.sql dump.
 * - Discovery: a few modest GitHub Search queries for newer/active repos.
 * - OpenRank/Stars monthly series: OpenDigger public JSON files.
 * - Reviews: preserves existing LLM reviews; fills missing ones with deterministic rule text.
 *
 * Writes public/data/repos.json and public/data/meta.json. No database, no server.
 * Partial API failures keep the last good data (and always keep the legacy baseline).
 */
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  DEFAULT_SERIES_MONTHS,
  HIGH_SCORE_THRESHOLD,
  buildMetricSeries,
  buildRuleReview,
  metricMapFromSeries,
  validateDataset,
} from './lib/data.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const DATA_DIR = path.join(ROOT, 'public', 'data');
const REPOS_PATH = path.join(DATA_DIR, 'repos.json');
const META_PATH = path.join(DATA_DIR, 'meta.json');
const LEGACY_PATH = path.join(ROOT, 'scripts', 'legacy-repos.json');
const SOURCES_PATH = path.join(ROOT, 'scripts', 'sources.json');

const USER_AGENT = 'openrank-static-sync/3.0 (+https://github.com/lishangye/OpenRank)';
const GITHUB_TOKEN = process.env.GITHUB_TOKEN?.trim();
const OPENDIGGER_BASE = 'https://oss.x-lab.info/open_digger/github';
const GITHUB_TIMEOUT_MS = 12_000;
const OPENDIGGER_TIMEOUT_MS = 7_000;
const OPENDIGGER_CONCURRENCY = 6;
const MAX_WARNINGS = 15;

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
  const stars =
    typeof starsRaw === 'number' && Number.isFinite(starsRaw) && starsRaw >= 0 ? Math.round(starsRaw) : null;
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
    per_page: String(Math.min(Math.max(config.perPage ?? 30, 1), 50)),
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

async function fetchOpenDigger(owner, repo, metric) {
  const url = `${OPENDIGGER_BASE}/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}/${metric}.json`;
  return fetchJson(url, {}, OPENDIGGER_TIMEOUT_MS);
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

function readJsonIfExists(filePath) {
  if (!existsSync(filePath)) return null;
  try {
    return JSON.parse(readFileSync(filePath, 'utf8'));
  } catch (error) {
    warn(`Could not parse existing ${path.basename(filePath)} (${error.message}); ignoring it.`);
    return null;
  }
}

function segmentsForLegacy(openrank) {
  const segments = ['legacy'];
  if (typeof openrank === 'number' && Number.isFinite(openrank) && openrank >= HIGH_SCORE_THRESHOLD) {
    segments.push('high-score');
  }
  return segments;
}

function segmentsForRadar(openrank) {
  const segments = ['radar'];
  if (typeof openrank === 'number' && Number.isFinite(openrank) && openrank >= HIGH_SCORE_THRESHOLD) {
    segments.push('high-score');
  }
  return segments;
}

function keepExistingReview(existing, fallbackRepo) {
  if (
    existing &&
    typeof existing.review === 'string' &&
    existing.review.trim() &&
    (existing.reviewSource === 'llm' || existing.reviewSource === 'rule')
  ) {
    return { review: existing.review, reviewSource: existing.reviewSource };
  }
  return { review: buildRuleReview(fallbackRepo), reviewSource: 'rule' };
}

function latestOpenrankFromMetrics(metrics) {
  for (let i = metrics.length - 1; i >= 0; i -= 1) {
    const value = metrics[i]?.openrank;
    if (typeof value === 'number' && Number.isFinite(value)) return { openrank: value, period: metrics[i].period };
  }
  return null;
}

async function main() {
  const startedAt = new Date();
  const legacyRaw = readJsonIfExists(LEGACY_PATH);
  if (!Array.isArray(legacyRaw) || legacyRaw.length === 0) {
    throw new Error('scripts/legacy-repos.json is missing or empty');
  }
  const sourcesConfig = readJsonIfExists(SOURCES_PATH) ?? {};
  const searchQueries = Array.isArray(sourcesConfig.searchQueries) ? sourcesConfig.searchQueries : [];
  const manualRepos = Array.isArray(sourcesConfig.manualRepos) ? sourcesConfig.manualRepos : [];

  const previous = readJsonIfExists(REPOS_PATH);
  const previousList = Array.isArray(previous) ? previous : [];
  const previousByKey = new Map();
  for (const repo of previousList) {
    if (repo && typeof repo.full_name === 'string') {
      previousByKey.set(repo.full_name.toLowerCase(), repo);
    }
  }

  // 1) Legacy baseline (always present, never fetched from network).
  const legacyRepos = [];
  const legacyKeys = new Set();
  for (const base of legacyRaw) {
    if (!base || typeof base.full_name !== 'string') continue;
    const key = base.full_name.toLowerCase();
    if (legacyKeys.has(key)) continue;
    legacyKeys.add(key);
    const existing = previousByKey.get(key);
    const metrics = Array.isArray(existing?.metrics) ? existing.metrics : [];
    const baseRepo = {
      full_name: base.full_name,
      owner: base.owner,
      repo: base.repo,
      description: base.description ?? null,
      language: base.language ?? null,
      stars: typeof base.stars === 'number' ? base.stars : null,
      openrank: typeof base.openrank === 'number' ? base.openrank : null,
      period: base.period ?? null,
      tags: Array.isArray(base.tags) ? base.tags : [],
      segments: segmentsForLegacy(base.openrank),
      source: 'legacy',
      createdAt: existing?.createdAt ?? null,
      pushedAt: existing?.pushedAt ?? null,
      addedAt: base.addedAt ?? existing?.addedAt ?? null,
      metrics,
    };
    const review = keepExistingReview(existing, baseRepo);
    legacyRepos.push({ ...baseRepo, ...review });
  }

  // 2) GitHub Search discovery.
  const freshCandidates = new Map();
  let searchSucceeded = 0;
  let manuallyFetched = 0;
  const now = startedAt.getTime();

  for (let i = 0; i < searchQueries.length; i += 1) {
    const config = searchQueries[i];
    try {
      const items = await fetchGithubSearch(config, now);
      searchSucceeded += 1;
      for (const item of items) {
        const key = item.full_name.toLowerCase();
        if (legacyKeys.has(key)) continue;
        if (!freshCandidates.has(key)) freshCandidates.set(key, item);
      }
      console.log(`GitHub search "${config.name ?? i + 1}": ${items.length} item(s)`);
    } catch (error) {
      warn(`GitHub search "${config.name ?? i + 1}" failed: ${error.message}`);
    }
    if (i < searchQueries.length - 1) await sleep(1200);
  }

  const validManualRepos = manualRepos.filter(
    (name) => typeof name === 'string' && name.includes('/'),
  );
  for (const fullName of validManualRepos) {
    try {
      const item = await fetchGithubRepo(fullName.trim());
      if (!item) continue;
      manuallyFetched += 1;
      const key = item.full_name.toLowerCase();
      if (!legacyKeys.has(key)) freshCandidates.set(key, { ...item, source: 'manual' });
      console.log(`Manual repo ${item.full_name}: ok`);
    } catch (error) {
      warn(`Manual repo ${fullName} failed: ${error.message}`);
    }
  }

  const searchPartial = searchSucceeded < searchQueries.length;
  const manualPartial = manuallyFetched < validManualRepos.length;
  const partialFailure = searchPartial || manualPartial;
  const discoveredBase = new Map();

  // On partial GitHub failures, carry over previously discovered repos as last-good data.
  if (partialFailure) {
    for (const [key, repo] of previousByKey) {
      if (legacyKeys.has(key)) continue;
      if (!discoveredBase.has(key)) discoveredBase.set(key, { carried: repo });
    }
  }
  for (const [key, item] of freshCandidates) {
    discoveredBase.set(key, { fresh: item, existing: previousByKey.get(key) });
  }

  // 3) OpenDigger metrics for fresh candidates (carried-over entries keep their last-good data).
  let odReposAttempted = 0;
  let odOpenrankOk = 0;
  let odOpenrankFailed = 0;
  let odStarsOk = 0;

  const discoveredItems = [...discoveredBase.entries()];
  const discoveredRepos = await mapLimit(discoveredItems, OPENDIGGER_CONCURRENCY, async ([key, entry]) => {
    if (!entry.fresh) {
      const carried = entry.carried;
      if (!carried || typeof carried.full_name !== 'string') return null;
      return {
        ...carried,
        tags: Array.isArray(carried.tags) ? carried.tags : [],
        segments: segmentsForRadar(carried.openrank),
        metrics: Array.isArray(carried.metrics) ? carried.metrics : [],
        reviewSource: carried.reviewSource === 'llm' ? 'llm' : 'rule',
        review: carried.review?.trim() ? carried.review : buildRuleReview(carried),
      };
    }

    const fresh = entry.fresh;
    const existing = entry.existing;
    odReposAttempted += 1;
    const [openrankRes, starsRes] = await Promise.allSettled([
      fetchOpenDigger(fresh.owner, fresh.repo, 'openrank'),
      fetchOpenDigger(fresh.owner, fresh.repo, 'stars'),
    ]);
    const openrankOk = openrankRes.status === 'fulfilled';
    const starsOk = starsRes.status === 'fulfilled';
    if (openrankOk) odOpenrankOk += 1;
    else odOpenrankFailed += 1;
    if (starsOk) odStarsOk += 1;

    let metrics = Array.isArray(existing?.metrics) ? existing.metrics : [];
    let openrank = existing?.openrank ?? null;
    let period = existing?.period ?? null;

    if (openrankOk || starsOk) {
      // Preserve the last-good series for whichever metric failed transiently.
      metrics = buildMetricSeries(
        openrankOk ? openrankRes.value : metricMapFromSeries(existing?.metrics, 'openrank'),
        starsOk ? starsRes.value : metricMapFromSeries(existing?.metrics, 'stars'),
        { limit: DEFAULT_SERIES_MONTHS },
      );
    }
    if (openrankOk) {
      const latest = latestOpenrankFromMetrics(metrics);
      if (latest) {
        openrank = latest.openrank;
        period = latest.period;
      }
    } else if (!existing) {
      openrank = null;
      period = null;
    }

    const repo = {
      full_name: fresh.full_name,
      owner: fresh.owner,
      repo: fresh.repo,
      description: fresh.description,
      language: fresh.language,
      stars: fresh.stars,
      openrank,
      period,
      tags: fresh.tags,
      segments: segmentsForRadar(openrank),
      source: fresh.source,
      createdAt: fresh.createdAt,
      pushedAt: fresh.pushedAt,
      addedAt: existing?.addedAt ?? startedAt.toISOString(),
      metrics,
    };
    const review = keepExistingReview(existing, repo);
    return { ...repo, ...review };
  });

  const repos = [...legacyRepos, ...discoveredRepos.filter(Boolean)];
  repos.sort((a, b) => {
    const ao = typeof a.openrank === 'number' ? a.openrank : -Infinity;
    const bo = typeof b.openrank === 'number' ? b.openrank : -Infinity;
    if (ao !== bo) return bo - ao;
    const as = typeof a.stars === 'number' ? a.stars : -Infinity;
    const bs = typeof b.stars === 'number' ? b.stars : -Infinity;
    if (as !== bs) return bs - as;
    return a.full_name.localeCompare(b.full_name);
  });

  const validation = validateDataset(repos);
  if (!validation.ok) {
    console.error('Generated dataset is invalid; keeping previous files untouched.');
    for (const error of validation.errors.slice(0, 20)) console.error(`  - ${error}`);
    process.exitCode = 1;
    return;
  }

  const counts = {
    total: repos.length,
    legacy: repos.filter((repo) => repo.segments.includes('legacy')).length,
    radar: repos.filter((repo) => repo.segments.includes('radar')).length,
    highScore: repos.filter((repo) => repo.segments.includes('high-score')).length,
    withOpenrank: repos.filter((repo) => repo.openrank !== null).length,
    withMetrics: repos.filter((repo) => repo.metrics.length > 0).length,
    languages: new Set(repos.map((repo) => repo.language).filter(Boolean)).size,
    reviews: {
      total: repos.filter((repo) => repo.review.trim()).length,
      llm: repos.filter((repo) => repo.reviewSource === 'llm').length,
      rule: repos.filter((repo) => repo.reviewSource === 'rule').length,
    },
  };

  const meta = {
    generatedAt: startedAt.toISOString(),
    counts,
    sources: {
      legacy: { file: 'scripts/legacy-repos.json', count: legacyRepos.length },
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
        status:
          odReposAttempted === 0
            ? 'skipped'
            : odOpenrankFailed === 0
              ? 'ok'
              : odOpenrankOk > 0
                ? 'partial'
                : 'failed',
        reposAttempted: odReposAttempted,
        openrankSucceeded: odOpenrankOk,
        openrankFailed: odOpenrankFailed,
        starsSucceeded: odStarsOk,
      },
      partialFailure,
    },
    warnings: warnings.slice(0, MAX_WARNINGS),
  };

  mkdirSync(DATA_DIR, { recursive: true });
  writeFileSync(REPOS_PATH, `${JSON.stringify(repos, null, 2)}\n`);
  writeFileSync(META_PATH, `${JSON.stringify(meta, null, 2)}\n`);

  console.log(
    `Wrote ${repos.length} repos (legacy=${counts.legacy}, radar=${counts.radar}, high-score=${counts.highScore}, withOpenrank=${counts.withOpenrank}, withMetrics=${counts.withMetrics})`,
  );
  console.log(
    `GitHub search ${searchSucceeded}/${searchQueries.length}, manual ${manuallyFetched}/${validManualRepos.length}; OpenDigger openrank ${odOpenrankOk}/${odReposAttempted} (stars ${odStarsOk}/${odReposAttempted})`,
  );
  console.log(`Output: ${path.relative(ROOT, REPOS_PATH)}, ${path.relative(ROOT, META_PATH)}`);
}

main().catch((error) => {
  console.error(`Sync failed: ${error.message}`);
  process.exitCode = 1;
});
