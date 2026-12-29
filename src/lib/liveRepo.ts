/**
 * Browser-direct arbitrary GitHub repository health check.
 *
 * - GitHub REST: at most 2 requests (/repos/:owner/:repo + /releases/latest)
 *   using the same optional sessionStorage token and rate-limit handling as DevView.
 * - OpenDigger public OSS JSON: 10 metrics fetched concurrently with per-request
 *   timeout; 404/CORS/network failures degrade gracefully to "live diagnostics mode".
 * - Scoring reuses the shared pure ESM health/forecast/live modules in scripts/lib/
 *   (single source of truth with the sync pipeline), using healthModel.referenceQuantiles,
 *   healthModel.calibration.anchors and healthModel.liveGuardrails from meta.json.
 * - Results cached in localStorage for 6 hours.
 */
import type {
  DatasetMeta,
  Domain,
  HealthInfo,
  LiveInfo,
  Repo,
  RepoMetric,
  RiskFlag,
  RiskSeverity,
  Segment,
} from '../types';
import type { Lang } from './i18nDict';
import { classifyDevRepo } from './devDomain';
import {
  DEV_CACHE_TTL_MS,
  GithubApiError,
  fetchGithubRepoLive,
  normalizeGitHubRepo,
  type FetchLike,
  type StorageLike,
} from './github';
import {
  COMPONENT_DEFINITIONS,
  DIMENSION_KEYS,
  DIMENSION_MIN_CONFIDENCE,
  MIN_OVERALL_COVERAGE,
  OVERALL_WEIGHTS,
  VERDICT_META,
  applyLiveGuardrail,
  buildHealthSummary,
  buildRiskFlags,
  calibrateRawScore,
  componentValue,
  computeFeatures,
  confidenceFor,
  resolveGuardrails,
  roundTo,
  scoreFromQuantiles,
  scoreToVerdict,
  type Features,
} from '../../scripts/lib/health.mjs';
import {
  addMonths,
  forecastOpenrank as forecastOpenrankShared,
} from '../../scripts/lib/forecast.mjs';
import { OPENDIGGER_SOURCE, GITHUB_LIVE_SOURCE } from '../../scripts/lib/source.mjs';
import {
  getMetricsFreshness,
  capConfidenceForFreshness,
  periodFromIso,
} from '../../scripts/lib/freshness.mjs';
import {
  anomaliesAffectingRepoMetrics,
  applyQualityToForecast,
  qualityAnomaliesFromMeta,
  qualityAnomalyFlag,
} from '../../scripts/lib/quality.mjs';
import {
  computeLiveActivity,
  normalizeLiveMetadata,
} from '../../scripts/lib/live.mjs';

export const LIVE_REPO_CACHE_PREFIX = 'openrank:live-repo-cache:';
export const LIVE_REPO_CACHE_TTL_MS = DEV_CACHE_TTL_MS;
export const OPENDIGGER_BASE = OPENDIGGER_SOURCE.baseUrl;
export const OPENDIGGER_TIMEOUT_MS = 6500;
export const LIVE_REPO_SEGMENTS: Segment[] = ['radar'];

export const OPENDIGGER_ENDPOINTS: Record<string, string> = {
  openrank: 'openrank',
  stars: 'stars',
  activity: 'activity',
  attention: 'attention',
  participants: 'participants',
  issueResponse7d: 'issue_response_time',
  issuesNew: 'issues_new',
  issuesClosed: 'issues_closed',
  changeRequests: 'change_requests',
  newContributors: 'new_contributors',
};

const METRIC_FIELDS: Array<Exclude<keyof RepoMetric, 'period'>> = [
  'openrank',
  'stars',
  'activity',
  'attention',
  'participants',
  'issueResponse7d',
  'issuesNew',
  'issuesClosed',
  'changeRequests',
  'newContributors',
];

export interface ParsedRepoInput {
  owner: string;
  repo: string;
  fullName: string;
}

const REPO_PART = /^[A-Za-z0-9._-]+$/;

function validPart(value: string): boolean {
  return REPO_PART.test(value) && value !== '.' && value !== '..';
}

/** Parse `owner/repo`, a GitHub URL, or a bare github.com URL into a safe canonical pair. */
export function parseRepoInput(raw: string | null | undefined): ParsedRepoInput | null {
  if (typeof raw !== 'string') return null;
  let value = raw.trim();
  if (!value) return null;
  value = value.replace(/^git\+/i, '');
  const urlMatch = value.match(
    /^(?:https?:\/\/)?(?:www\.)?github\.com\/([^/\s?#]+)\/([^/\s?#]+)(?:[/?#].*)?$/i,
  );
  let owner: string;
  let repo: string;
  if (urlMatch) {
    try {
      owner = decodeURIComponent(urlMatch[1]);
      repo = decodeURIComponent(urlMatch[2]);
    } catch (error) {
      if (error instanceof URIError) return null;
      throw error;
    }
  } else {
    const parts = value.split('/');
    if (parts.length !== 2) return null;
    owner = parts[0].trim();
    repo = parts[1].trim();
  }
  repo = repo.replace(/\.git$/i, '');
  if (!validPart(owner) || !validPart(repo)) return null;
  return { owner, repo, fullName: `${owner}/${repo}` };
}

function toFinite(value: unknown): number | null {
  if (typeof value === 'number' && Number.isFinite(value)) return value;
  if (typeof value === 'string' && value.trim() !== '') {
    const parsed = Number(value);
    if (Number.isFinite(parsed)) return parsed;
  }
  return null;
}

function extractMonthlyPairs(raw: unknown): Array<[string, number]> {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return [];
  const pairs: Array<[string, number]> = [];
  for (const [key, value] of Object.entries(raw as Record<string, unknown>)) {
    if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(key)) continue;
    const num = toFinite(value);
    if (num !== null) pairs.push([key, num]);
  }
  pairs.sort((a, b) => a[0].localeCompare(b[0]));
  return pairs;
}

function normalizeResponseTimeLevels(raw: unknown): Record<string, number> {
  const source =
    raw && typeof raw === 'object' && !Array.isArray(raw)
      ? (raw as Record<string, unknown>)
      : null;
  const levels = source?.levels;
  if (!levels || typeof levels !== 'object' || Array.isArray(levels)) return {};
  const result: Record<string, number> = {};
  const periods = Object.keys(levels as Record<string, unknown>)
    .filter((key) => /^\d{4}-(0[1-9]|1[0-2])$/.test(key))
    .sort();
  for (const period of periods) {
    const buckets = (levels as Record<string, unknown>)[period];
    if (!Array.isArray(buckets) || buckets.length < 4) continue;
    const numbers = buckets.slice(0, 4).map((value) => toFinite(value));
    if (numbers.some((value) => value === null)) continue;
    const total = (numbers as number[]).reduce((sum, value) => sum + value, 0);
    if (total <= 0) continue;
    const within7d = ((numbers[0] as number) + (numbers[1] as number)) / total;
    result[period] = roundTo(Math.min(1, Math.max(0, within7d)), 4) ?? 0;
  }
  return result;
}

function extractMetricMap(field: string, raw: unknown): Record<string, number> {
  if (field === 'issueResponse7d') return normalizeResponseTimeLevels(raw);
  const map: Record<string, number> = {};
  for (const [period, value] of extractMonthlyPairs(raw)) map[period] = value;
  return map;
}

function buildMultiMetricSeries(
  maps: Record<string, Record<string, number>>,
  options: { limit?: number; maxPeriod?: string | null; preserveLatestFields?: string[] } = {},
): RepoMetric[] {
  const limit = options.limit ?? 12;
  const maxPeriod = options.maxPeriod ?? null;
  const preserveLatestFields = options.preserveLatestFields ?? ['openrank'];
  const normalized: Record<string, Map<string, number>> = {};
  const periodSet = new Set<string>();
  for (const field of METRIC_FIELDS) {
    const map = new Map<string, number>();
    for (const [period, value] of Object.entries(maps[field] ?? {})) {
      if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(period) || !Number.isFinite(value)) continue;
      if (maxPeriod && period > maxPeriod) continue;
      map.set(period, value);
      periodSet.add(period);
    }
    normalized[field] = map;
  }
  const periods = [...periodSet].sort().slice(-limit);
  const selected = new Set(periods);
  for (const field of preserveLatestFields) {
    const fieldMap = normalized[field];
    if (!fieldMap || fieldMap.size === 0) continue;
    const latest = [...fieldMap.keys()].sort().slice(-1)[0];
    if (latest) selected.add(latest);
  }
  const sorted = [...selected].sort();
  return sorted.map((period) => {
    const point = { period } as RepoMetric;
    for (const field of METRIC_FIELDS) {
      point[field] = normalized[field].has(period)
        ? (normalized[field].get(period) as number)
        : null;
    }
    return point;
  });
}

export type ClientFeatures = Features;

export function computeClientFeatures(
  metrics: RepoMetric[] | null | undefined,
  repoStars: number | null,
): ClientFeatures {
  return computeFeatures({ metrics, stars: repoStars });
}

export { applyLiveGuardrail, calibrateRawScore, computeLiveActivity, scoreFromQuantiles, scoreToVerdict };

export interface ClientHealthOptions {
  meta?: DatasetMeta | null;
  latestCatalogPeriod?: string | null;
  asOf?: string | null;
  qualityAnomalies?: ReturnType<typeof qualityAnomaliesFromMeta>;
}

/** Compute Health Model v1.1 client-side using meta.json reference quantiles/anchors/guardrails. */
export function computeClientHealth(
  metrics: RepoMetric[] | null | undefined,
  live: LiveInfo | null,
  repoStars: number | null,
  options: ClientHealthOptions = {},
): HealthInfo {
  const meta = options.meta ?? null;
  const features = computeFeatures({ metrics, stars: repoStars });
  const components = meta?.healthModel?.referenceQuantiles?.components ?? {};
  const dimensionsMeta = meta?.healthModel?.dimensions;
  const overallWeights = { ...OVERALL_WEIGHTS, ...(meta?.healthModel?.overallWeights ?? {}) };
  const minConfidence = meta?.healthModel?.dimensionMinConfidence ?? DIMENSION_MIN_CONFIDENCE;
  const minCoverage = meta?.healthModel?.minOverallCoverage ?? MIN_OVERALL_COVERAGE;

  const dimensions = {} as Record<(typeof DIMENSION_KEYS)[number], number | null>;
  for (const dimension of DIMENSION_KEYS) {
    const defs = dimensionsMeta?.[dimension]?.components ?? COMPONENT_DEFINITIONS[dimension];
    let weightedSum = 0;
    let availableWeight = 0;
    for (const component of defs) {
      const rawValue = componentValue(component.key, features);
      if (rawValue === null) continue;
      const score = scoreFromQuantiles(rawValue, components[component.key]);
      if (score === null) continue;
      weightedSum += score * component.weight;
      availableWeight += component.weight;
    }
    dimensions[dimension] =
      availableWeight >= minConfidence ? roundTo(weightedSum / availableWeight, 1) : null;
  }

  let weightedSum = 0;
  let dataCoverage = 0;
  for (const dimension of DIMENSION_KEYS) {
    const value = dimensions[dimension];
    if (value === null) continue;
    weightedSum += value * overallWeights[dimension];
    dataCoverage += overallWeights[dimension];
  }
  dataCoverage = roundTo(dataCoverage, 2) ?? 0;
  const rawScore = dataCoverage >= minCoverage ? roundTo(weightedSum / dataCoverage, 1) : null;
  const freshness = options.asOf ? getMetricsFreshness(features.latestPeriod, options.asOf) : null;
  const rawConfidence = confidenceFor(dataCoverage, features.seriesMonths);
  const confidence = freshness ? capConfidenceForFreshness(rawConfidence, freshness) : rawConfidence;
  const historicalScore =
    rawScore !== null
      ? calibrateRawScore(rawScore, meta?.healthModel?.calibration?.anchors)
      : null;
  const liveActivity = computeLiveActivity(live);
  const thresholds = resolveGuardrails(meta);
  const { score, verdict, liveGuardrail, guardrailFlag } = applyLiveGuardrail(
    historicalScore,
    live,
    liveActivity,
    thresholds,
  );
  const draft = { score, dimensions, dataCoverage };
  const flags = buildRiskFlags(
    {},
    features,
    draft,
    { latestPeriod: options.latestCatalogPeriod ?? meta?.latestPeriod ?? null },
  );
  const affectedQuality = anomaliesAffectingRepoMetrics(metrics, options.qualityAnomalies ?? []);
  if (affectedQuality.length > 0) {
    const qualityFlag = qualityAnomalyFlag(affectedQuality);
    if (qualityFlag && !flags.some((flag) => flag.id === qualityFlag.id)) {
      flags.push(qualityFlag as unknown as RiskFlag);
    }
  }
  if (freshness && freshness.available && (freshness.stale || freshness.expired)) {
    const expired = Boolean(freshness.expired);
    const id = expired ? 'sample-expired' : 'sample-stale';
    if (!flags.some((flag) => flag.id === id)) {
      flags.push({
        id,
        severity: 'warn',
        label_zh: expired ? 'OpenDigger 月度样本已过期' : 'OpenDigger 月度样本滞后',
        label_en: expired ? 'Expired OpenDigger monthly sample' : 'Stale OpenDigger monthly sample',
        evidence: `OpenDigger 最新指标周期为 ${freshness.latestPeriod}，距评估月份 ${freshness.asOfPeriod} 约 ${freshness.lagMonths} 个月，不应当作当前高置信数据。`,
        evidence_en: `Latest OpenDigger metric period is ${freshness.latestPeriod}, about ${freshness.lagMonths} months behind ${freshness.asOfPeriod}; it must not be called current high-confidence data.`,
      });
    }
  }
  if (guardrailFlag) {
    flags.push(guardrailFlag);
  }
  if (guardrailFlag || (freshness && (freshness.stale || freshness.expired)) || affectedQuality.length > 0) {
    const order: Record<RiskSeverity, number> = { risk: 0, warn: 1, info: 2 };
    flags.sort((a, b) => order[a.severity] - order[b.severity] || a.id.localeCompare(b.id));
  }
  const health: HealthInfo = {
    score,
    rawScore,
    historicalScore,
    verdict,
    verdictLabel: VERDICT_META[verdict].labelZh,
    confidence,
    dataCoverage,
    dimensions,
    flags,
    summary: '',
    liveActivity,
    liveGuardrail,
  };
  health.summary = buildHealthSummary(health, features, 'zh');
  health.summaryEn = buildHealthSummary(health, features, 'en');
  return health;
}

// Forecast is re-exported from the shared pure module; keep the legacy
// numeric `horizonMonths` wrapper signature for existing callers/tests.
export { addMonths };

export function forecastOpenrank(
  metrics: RepoMetric[] | null | undefined,
  horizonOrOptions: number | Record<string, unknown> = 6,
): { forecast: Repo['forecast']; reason: string | null } {
  const options =
    typeof horizonOrOptions === 'object' && horizonOrOptions !== null
      ? horizonOrOptions
      : { horizonMonths: horizonOrOptions };
  return forecastOpenrankShared(metrics, options);
}

// ---------------------------------------------------------------------------
// OpenDigger fetch + cache + orchestration
// ---------------------------------------------------------------------------

function createAbortError(signal?: AbortSignal): DOMException {
  if (signal?.reason instanceof DOMException && signal.reason.name === 'AbortError') {
    return signal.reason;
  }
  return new DOMException('The operation was aborted.', 'AbortError');
}

function isAbortError(error: unknown): boolean {
  return (
    (error instanceof DOMException || error instanceof Error) &&
    error.name === 'AbortError'
  );
}

function throwIfAborted(signal?: AbortSignal): void {
  if (signal?.aborted) throw createAbortError(signal);
}

async function fetchWithTimeout(
  fetchImpl: FetchLike,
  url: string,
  timeoutMs: number,
  outerSignal?: AbortSignal,
): Promise<Response> {
  const controller = new AbortController();
  let timedOut = false;
  const timer = setTimeout(() => {
    timedOut = true;
    controller.abort();
  }, timeoutMs);
  const onAbort = () => controller.abort();
  if (outerSignal) {
    if (outerSignal.aborted) controller.abort();
    else outerSignal.addEventListener('abort', onAbort, { once: true });
  }
  try {
    const response = await fetchImpl(url, {
      signal: controller.signal,
      headers: { Accept: 'application/json' },
    });
    if (!response.ok) {
      const error = new Error(`HTTP ${response.status}`);
      (error as Error & { status?: number }).status = response.status;
      throw error;
    }
    return response;
  } catch (error) {
    // Internal per-request timeouts degrade like other OpenDigger failures; only
    // outer AbortSignal cancellations should propagate as AbortError.
    if (timedOut && !outerSignal?.aborted) {
      const timeoutError = new Error('Request timed out');
      timeoutError.name = 'TimeoutError';
      throw timeoutError;
    }
    throw error;
  } finally {
    clearTimeout(timer);
    outerSignal?.removeEventListener('abort', onAbort);
  }
}

export interface OpenDiggerFieldStatus {
  source: string;
  sourceVersion: string;
  status: 'measured' | 'missing';
  latestPeriod: string | null;
  missing: boolean;
  fetchedAt: string;
}

export interface OpenDiggerResult {
  metrics: RepoMetric[];
  latestOpenrank: { period: string; value: number } | null;
  status: 'ok' | 'partial' | 'unavailable';
  succeeded: number;
  notFound: number;
  failed: number;
  sourceId: string;
  fieldStatus: Record<string, OpenDiggerFieldStatus>;
  message: string;
  messageEn: string;
  messageZh: string;
}

export async function fetchOpenDiggerMetrics(
  owner: string,
  repo: string,
  options: {
    fetchImpl?: FetchLike;
    signal?: AbortSignal;
    timeoutMs?: number;
    lang?: Lang;
    now?: () => number;
  } = {},
): Promise<OpenDiggerResult> {
  const fetchImpl = options.fetchImpl ?? fetch;
  const timeoutMs = options.timeoutMs ?? OPENDIGGER_TIMEOUT_MS;
  throwIfAborted(options.signal);
  const fields = Object.keys(OPENDIGGER_ENDPOINTS);
  const fetchedAt = new Date((options.now ?? Date.now)()).toISOString();
  let succeeded = 0;
  let notFound = 0;
  let failed = 0;
  const results = await Promise.all(
    fields.map(async (field) => {
      const endpoint = OPENDIGGER_ENDPOINTS[field];
      // Preserve the canonical GitHub owner/repo casing: the official root is case-sensitive.
      const url = `${OPENDIGGER_BASE}/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}/${endpoint}.json`;
      try {
        const response = await fetchWithTimeout(fetchImpl, url, timeoutMs, options.signal);
        const raw: unknown = await response.json();
        const map = extractMetricMap(field, raw);
        const hasValues = Object.keys(map).length > 0;
        if (hasValues) succeeded += 1;
        else notFound += 1;
        return [field, map, hasValues ? 'measured' : 'missing', null] as const;
      } catch (error) {
        if (options.signal?.aborted) throw createAbortError(options.signal);
        if (isAbortError(error)) throw error;
        const status = (error as { status?: number })?.status;
        if (status === 404) notFound += 1;
        else failed += 1;
        return [field, {}, 'missing', status === 404 ? 'HTTP 404' : 'request failed'] as const;
      }
    }),
  );
  throwIfAborted(options.signal);
  const maxPeriod = periodFromIso(fetchedAt);
  const maps: Record<string, Record<string, number>> = {};
  const fieldStatus: Record<string, OpenDiggerFieldStatus> = {};
  for (const [field, map, fieldState] of results) {
    const filtered: Record<string, number> = {};
    for (const [period, value] of Object.entries(map)) {
      if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(period)) continue;
      if (maxPeriod && period > maxPeriod) continue;
      filtered[period] = value;
    }
    maps[field] = filtered;
    const periods = Object.keys(filtered).sort();
    fieldStatus[field] = {
      source: OPENDIGGER_SOURCE.id,
      sourceVersion: OPENDIGGER_SOURCE.version,
      status: fieldState === 'measured' && periods.length === 0 ? 'missing' : fieldState,
      latestPeriod: periods.length ? periods[periods.length - 1] : null,
      missing: periods.length === 0,
      fetchedAt,
    };
  }
  const openrankPeriods = Object.keys(maps.openrank ?? {}).sort();
  const latestOpenrankPeriod = openrankPeriods.length
    ? openrankPeriods[openrankPeriods.length - 1]
    : null;
  const latestOpenrank =
    latestOpenrankPeriod !== null
      ? { period: latestOpenrankPeriod, value: maps.openrank[latestOpenrankPeriod] }
      : null;
  const metrics = buildMultiMetricSeries(maps, {
    limit: 12,
    maxPeriod,
    preserveLatestFields: ['openrank'],
  });
  const anyData = metrics.some((row) => METRIC_FIELDS.some((field) => row[field] !== null));
  const status: OpenDiggerResult['status'] = !anyData
    ? 'unavailable'
    : failed > 0 || notFound > 0
      ? 'partial'
      : 'ok';
  const messageZh = !anyData
    ? 'OpenDigger 历史指标暂不可用（可能尚未收录该仓库，或公共 OSS 接口 404 / CORS / 网络不可达），已切换为 GitHub 实时活性诊断模式。'
    : status === 'partial'
      ? `OpenDigger 部分指标不可用（成功 ${succeeded}/10，404=${notFound}，异常=${failed}），已按可用指标降级计算。`
      : 'OpenDigger 10 项历史指标已加载。';
  const messageEn = !anyData
    ? 'OpenDigger historical metrics unavailable (this repository may not be indexed yet, or the public OSS endpoint returned 404 / CORS / network error). Switching to GitHub live activity diagnostics mode.'
    : status === 'partial'
      ? `OpenDigger partial metrics available (${succeeded}/10 succeeded, 404=${notFound}, errors=${failed}); degraded calculation uses the available metrics.`
      : 'OpenDigger 10 historical metrics loaded.';
  const message = options.lang === 'en' ? messageEn : messageZh;
  return {
    metrics,
    latestOpenrank,
    status,
    succeeded,
    notFound,
    failed,
    sourceId: OPENDIGGER_SOURCE.id,
    fieldStatus,
    message,
    messageEn,
    messageZh,
  };
}

export interface LiveRepoResult {
  repo: Repo;
  mode: 'full' | 'live-only';
  opendiggerStatus: 'ok' | 'partial' | 'unavailable';
  opendiggerMessage: string;
  opendiggerMessageEn?: string;
  opendiggerMessageZh?: string;
  cached: boolean;
  cachedAt: string;
}

interface LiveRepoCacheEntry {
  version: 1;
  sourceId: string;
  cachedAt: string;
  result: LiveRepoResult;
}

const LIVE_REPO_MODES: ReadonlyArray<LiveRepoResult['mode']> = ['full', 'live-only'];
const OPENDIGGER_STATUSES: ReadonlyArray<LiveRepoResult['opendiggerStatus']> = [
  'ok',
  'partial',
  'unavailable',
];
const VERDICTS: ReadonlyArray<HealthInfo['verdict']> = [
  'excellent',
  'good',
  'fair',
  'caution',
  'insufficient',
];
const CONFIDENCE_LEVELS: ReadonlyArray<HealthInfo['confidence']> = [
  'high',
  'medium',
  'low',
  'insufficient',
];

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function isNullableFiniteNumber(value: unknown): value is number | null {
  return value === null || (typeof value === 'number' && Number.isFinite(value));
}

function isOptionalString(value: unknown): value is string | undefined | null {
  return value === undefined || value === null || typeof value === 'string';
}

/** Runtime shape guard for cached live results; mirrors the fields consumers dereference. */
export function isLiveRepoResult(value: unknown): value is LiveRepoResult {
  if (!isPlainObject(value) || !isPlainObject(value.repo)) return false;
  const repo = value.repo;
  if (typeof repo.full_name !== 'string' || repo.full_name.trim() === '') return false;
  if (!isPlainObject(repo.health)) return false;
  const health = repo.health;
  if (!isPlainObject(health.dimensions)) return false;
  for (const dimension of DIMENSION_KEYS) {
    if (!isNullableFiniteNumber(health.dimensions[dimension])) return false;
  }
  if (!Array.isArray(health.flags)) return false;
  if (typeof health.summary !== 'string') return false;
  if (!isOptionalString(health.summaryEn) || !isOptionalString(health.summaryZh)) return false;
  if (!VERDICTS.includes(health.verdict as HealthInfo['verdict'])) return false;
  if (!CONFIDENCE_LEVELS.includes(health.confidence as HealthInfo['confidence'])) return false;
  if (!isNullableFiniteNumber(health.dataCoverage) || health.dataCoverage === null) return false;
  if (typeof health.verdictLabel !== 'string') return false;
  if (typeof repo.review !== 'string') return false;
  if (!isOptionalString(repo.review_en) || !isOptionalString(repo.review_zh)) return false;
  if (!Array.isArray(repo.metrics)) return false;
  if (repo.live !== null && !isPlainObject(repo.live)) return false;
  if (repo.forecast !== null && !isPlainObject(repo.forecast)) return false;
  if (repo.forecastReason !== null && typeof repo.forecastReason !== 'string') return false;
  if (!LIVE_REPO_MODES.includes(value.mode as LiveRepoResult['mode'])) return false;
  if (!OPENDIGGER_STATUSES.includes(value.opendiggerStatus as LiveRepoResult['opendiggerStatus'])) {
    return false;
  }
  if (typeof value.opendiggerMessage !== 'string') return false;
  if (
    !isOptionalString(value.opendiggerMessageEn) ||
    !isOptionalString(value.opendiggerMessageZh)
  ) {
    return false;
  }
  if (typeof value.cached !== 'boolean') return false;
  if (typeof value.cachedAt !== 'string') return false;
  return true;
}

function liveCacheKey(fullName: string): string {
  return `${LIVE_REPO_CACHE_PREFIX}${fullName.trim().toLowerCase()}`;
}

function removeLiveRepoCacheEntry(storage: StorageLike, fullName: string): void {
  try {
    storage.removeItem?.(liveCacheKey(fullName));
  } catch {
    // Best-effort cleanup of corrupted cache entries.
  }
}

export function readLiveRepoCache(
  storage: StorageLike | null | undefined,
  fullName: string,
  now = Date.now(),
): { result: LiveRepoResult; fresh: boolean; ageMs: number } | null {
  if (!storage) return null;
  try {
    const raw = storage.getItem(liveCacheKey(fullName));
    if (!raw) return null;
    const parsed: unknown = JSON.parse(raw);
    if (!isPlainObject(parsed)) {
      removeLiveRepoCacheEntry(storage, fullName);
      return null;
    }
    const cachedResult = parsed.result;
    if (
      parsed.version !== 1 ||
      parsed.sourceId !== OPENDIGGER_SOURCE.id ||
      typeof parsed.cachedAt !== 'string' ||
      !isLiveRepoResult(cachedResult)
    ) {
      removeLiveRepoCacheEntry(storage, fullName);
      return null;
    }
    const cachedMs = Date.parse(parsed.cachedAt);
    if (!Number.isFinite(cachedMs)) {
      removeLiveRepoCacheEntry(storage, fullName);
      return null;
    }
    const ageMs = Math.max(0, now - cachedMs);
    return {
      result: { ...cachedResult, cached: true },
      fresh: ageMs < LIVE_REPO_CACHE_TTL_MS,
      ageMs,
    };
  } catch {
    removeLiveRepoCacheEntry(storage, fullName);
    return null;
  }
}

export function writeLiveRepoCache(
  storage: StorageLike | null | undefined,
  fullName: string,
  result: LiveRepoResult,
  now = Date.now(),
): void {
  if (!storage) return;
  try {
    const entry: LiveRepoCacheEntry = {
      version: 1,
      sourceId: OPENDIGGER_SOURCE.id,
      cachedAt: new Date(now).toISOString(),
      result: { ...result, cached: false },
    };
    storage.setItem(liveCacheKey(fullName), JSON.stringify(entry));
  } catch {
    // localStorage quota/unavailable: keep the in-memory result only.
  }
}

function buildRuleReviewText(
  repo: {
    full_name: string;
    language: string | null;
    stars: number | null;
    openrank: number | null;
    period: string | null;
  },
  lang: Lang = 'zh',
): string {
  if (lang === 'en') {
    const factsEn: string[] = [];
    if (repo.language) factsEn.push(`Primary language ${repo.language}`);
    if (repo.openrank !== null) {
      factsEn.push(`OpenRank ${repo.openrank.toFixed(2)}${repo.period ? ` (${repo.period})` : ''}`);
    } else factsEn.push('OpenRank unavailable');
    if (repo.stars !== null) factsEn.push(`${Math.round(repo.stars).toLocaleString('en-US')} Stars`);
    return `${factsEn.join(', ')}. Browser live health check result; for reference only.`;
  }
  const facts: string[] = [];
  if (repo.language) facts.push(`主要语言 ${repo.language}`);
  if (repo.openrank !== null) {
    facts.push(`OpenRank ${repo.openrank.toFixed(2)}${repo.period ? `（${repo.period}）` : ''}`);
  } else facts.push('OpenRank 暂缺');
  if (repo.stars !== null) facts.push(`${Math.round(repo.stars).toLocaleString('en-US')} Stars`);
  return `${facts.join('，')}。浏览器实时体检结果，仅供参考。`;
}

export interface LiveRepoOptions {
  meta?: DatasetMeta | null;
  token?: string;
  storage?: StorageLike | null;
  fetchImpl?: FetchLike;
  signal?: AbortSignal;
  now?: () => number;
  opendiggerTimeoutMs?: number;
  lang?: Lang;
}

function localizeLiveResult(result: LiveRepoResult, lang: Lang): LiveRepoResult {
  if (lang === 'zh') {
    return {
      ...result,
      opendiggerMessage: result.opendiggerMessageZh ?? result.opendiggerMessage,
      repo: {
        ...result.repo,
        review: result.repo.review_zh ?? result.repo.review,
        health: {
          ...result.repo.health,
          summary: result.repo.health.summaryZh ?? result.repo.health.summary,
        },
      },
    };
  }
  return {
    ...result,
    opendiggerMessage: result.opendiggerMessageEn ?? result.opendiggerMessage,
    repo: {
      ...result.repo,
      review: result.repo.review_en ?? result.repo.review,
      health: {
        ...result.repo.health,
        summary: result.repo.health.summaryEn ?? result.repo.health.summary,
      },
    },
  };
}

/**
 * Run a browser-direct health check for any public GitHub repo.
 * Throws GithubApiError for GitHub 404 / 403 rate limit / network errors so the UI
 * can show explicit messages; OpenDigger failures degrade to live-only diagnostics.
 */
export async function runLiveRepoCheck(
  owner: string,
  repo: string,
  options: LiveRepoOptions = {},
): Promise<LiveRepoResult> {
  if (!validPart(owner) || !validPart(repo)) {
    throw new GithubApiError('invalid_user', '仓库名称格式不正确，应为 owner/repo 或 GitHub URL。');
  }
  throwIfAborted(options.signal);
  const lang: Lang = options.lang ?? 'zh';
  const lookupName = `${owner}/${repo}`;
  const now = options.now ?? Date.now;
  const storage = options.storage;
  const cached = readLiveRepoCache(storage, lookupName, now());
  if (cached?.fresh) return localizeLiveResult(cached.result, lang);

  let github: Awaited<ReturnType<typeof fetchGithubRepoLive>>;
  try {
    github = await fetchGithubRepoLive(owner, repo, {
      token: options.token,
      fetchImpl: options.fetchImpl,
      signal: options.signal,
      now: options.now,
    });
  } catch (error) {
    if (
      options.signal?.aborted ||
      (error instanceof GithubApiError && error.kind === 'aborted')
    ) {
      throw createAbortError(options.signal);
    }
    throw error;
  }
  throwIfAborted(options.signal);
  const rawRepo =
    github.repoData && typeof github.repoData === 'object' && !Array.isArray(github.repoData)
      ? (github.repoData as Record<string, unknown>)
      : {};
  const normalized = normalizeGitHubRepo(rawRepo, owner);
  if (!normalized) {
    throw new GithubApiError('http', 'GitHub 仓库元数据格式异常。');
  }
  const fetchedAt = new Date(now()).toISOString();
  const live = normalizeLiveMetadata(rawRepo, github.releaseData, {
    fetchedAt,
    releaseStatus: github.releaseStatus,
  });
  const canonicalFullName = normalized.fullName;
  const [canonicalOwner, canonicalRepo] = canonicalFullName.split('/');
  const canonicalDiffers =
    canonicalFullName.toLowerCase() !== lookupName.toLowerCase();
  // Always query the current canonical GitHub name with its original casing on the
  // official OpenDigger root; never fall back to an old-name path that may hold
  // stale/unknown-period data.
  const openDigger = await fetchOpenDiggerMetrics(canonicalOwner || owner, canonicalRepo || repo, {
    fetchImpl: options.fetchImpl,
    signal: options.signal,
    timeoutMs: options.opendiggerTimeoutMs,
    lang,
    now,
  });
  throwIfAborted(options.signal);

  const metrics = openDigger.metrics;
  const openrank = openDigger.latestOpenrank?.value ?? null;
  const period = openDigger.latestOpenrank?.period ?? null;
  const qualityAnomalies = qualityAnomaliesFromMeta(options.meta);
  const forecastBase = forecastOpenrank(metrics, {
    now: fetchedAt,
    sourceId: OPENDIGGER_SOURCE.id,
    expectedSourceId: OPENDIGGER_SOURCE.id,
  });
  const forecastResult = {
    ...forecastBase,
    forecast: applyQualityToForecast(forecastBase.forecast, qualityAnomalies, metrics),
  };
  const domain: Domain = classifyDevRepo({
    full_name: canonicalFullName,
    description: normalized.description,
    language: normalized.language,
    topics: normalized.topics,
  });
  const tags = normalized.topics.slice(0, 8);
  const segments: Segment[] = ['radar'];
  if (typeof openrank === 'number' && openrank >= 300) segments.push('high-score');
  const liveOnly = openDigger.status === 'unavailable';

  let health: HealthInfo;
  if (liveOnly) {
    const liveDiagnosticFlags: RiskFlag[] = [
      ...live.flags,
      {
        id: 'missing-metrics',
        severity: 'warn',
        label_zh: 'OpenDigger 历史指标暂不可用',
        label_en: 'OpenDigger historical metrics unavailable',
        evidence: openDigger.message,
        evidence_en: openDigger.messageEn,
      },
    ];
    const statusText =
      live.liveActivity?.status === 'archived'
        ? '仓库已归档/禁用'
        : live.liveActivity?.daysSincePush !== null && live.liveActivity?.daysSincePush !== undefined
          ? `距最近推送 ${live.liveActivity.daysSincePush} 天`
          : '推送时间未知';
    const statusTextEn =
      live.liveActivity?.status === 'archived'
        ? 'repository archived/disabled'
        : live.liveActivity?.daysSincePush !== null && live.liveActivity?.daysSincePush !== undefined
          ? `${live.liveActivity.daysSincePush} days since last push`
          : 'push time unknown';
    health = {
      score: null,
      rawScore: null,
      historicalScore: null,
      verdict: 'insufficient',
      verdictLabel: VERDICT_META.insufficient.labelZh,
      confidence: 'insufficient',
      dataCoverage: 0,
      dimensions: {
        activity: null,
        community: null,
        growth: null,
        sustainability: null,
        influence: null,
      },
      flags: liveDiagnosticFlags,
      summary: `GitHub 实时活性诊断模式：${statusText}，活跃分 ${live.liveActivity?.activityScore ?? '—'}/100。OpenDigger 历史指标暂不可用，因此不计算五维健康分，请结合实时信号、Issue 与项目文档判断。`,
      summaryEn: `GitHub live activity diagnostics mode: ${statusTextEn}, activity score ${live.liveActivity?.activityScore ?? '—'}/100. OpenDigger historical metrics are unavailable, so no five-dimension health score is computed; judge the project using live signals, issues and documentation.`,
      liveActivity: live.liveActivity,
      liveGuardrail: null,
    };
  } else {
    health = computeClientHealth(metrics, live, normalized.stars, {
      meta: options.meta ?? null,
      latestCatalogPeriod: options.meta?.latestPeriod ?? null,
      asOf: fetchedAt,
      qualityAnomalies,
    });
  }

  const fullName = canonicalFullName.includes('/') ? canonicalFullName : lookupName;
  const resultRepo: Repo = {
    full_name: fullName,
    owner: fullName.split('/')[0],
    repo: fullName.split('/')[1],
    description: normalized.description,
    language: normalized.language,
    stars: normalized.stars,
    openrank,
    period,
    tags,
    segments,
    domain,
    source: 'github',
    ...(canonicalDiffers ? { aliases: [lookupName] } : {}),
    createdAt: normalized.createdAt ?? live.createdAt,
    pushedAt: normalized.pushedAt ?? live.pushedAt,
    addedAt: null,
    metrics,
    metricsSource: {
      id: OPENDIGGER_SOURCE.id,
      baseUrl: OPENDIGGER_SOURCE.baseUrl,
      version: OPENDIGGER_SOURCE.version,
      fetchedAt,
      windowMonths: 12,
    },
    fieldStatus: {
      ...openDigger.fieldStatus,
      totalStars: {
        source: GITHUB_LIVE_SOURCE,
        status: 'measured',
        latestPeriod: null,
        missing: false,
        fetchedAt,
        value: normalized.stars,
      },
      pushedAt: {
        source: GITHUB_LIVE_SOURCE,
        status: normalized.pushedAt ? 'measured' : 'missing',
        latestPeriod: null,
        missing: !normalized.pushedAt,
        fetchedAt,
      },
      archived: {
        source: GITHUB_LIVE_SOURCE,
        status: 'measured',
        latestPeriod: null,
        missing: false,
        fetchedAt,
        value: normalized.archived,
      },
    },
    health,
    live,
    forecast: forecastResult.forecast,
    forecastReason: forecastResult.reason,
    review: buildRuleReviewText({
      full_name: fullName,
      language: normalized.language,
      stars: normalized.stars,
      openrank,
      period,
    }),
    review_en: buildRuleReviewText(
      {
        full_name: fullName,
        language: normalized.language,
        stars: normalized.stars,
        openrank,
        period,
      },
      'en',
    ),
    reviewSource: 'rule',
  };

  const result: LiveRepoResult = {
    repo: resultRepo,
    mode: liveOnly ? 'live-only' : 'full',
    opendiggerStatus: openDigger.status,
    opendiggerMessage: lang === 'en' ? openDigger.messageEn : openDigger.messageZh,
    opendiggerMessageEn: openDigger.messageEn,
    opendiggerMessageZh: openDigger.messageZh,
    cached: false,
    cachedAt: fetchedAt,
  };
  // Persist one canonical lookup entry only; writing both lookup and canonical keys
  // created duplicate, potentially contradictory cache records for renamed repos.
  throwIfAborted(options.signal);
  writeLiveRepoCache(storage, lookupName, result, now());
  if (canonicalDiffers && storage?.removeItem) {
    try {
      storage.removeItem(liveCacheKey(fullName));
    } catch {
      // Ignore storage removal errors.
    }
  }
  return localizeLiveResult(result, lang);
}
