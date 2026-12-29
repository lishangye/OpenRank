import { repoShardFilename } from '../../scripts/lib/shard.mjs';
import type {
  DatasetMeta,
  Domain,
  ForecastSummary,
  HealthInfo,
  IndexRepo,
  Insights,
  LiveActivity,
  LiveGuardrail,
  LiveSummary,
  Repo,
  RepoSource,
  RepoSource as Source,
  RiskFlag,
  RiskSeverity,
  Segment,
  VerdictKey,
  ConfidenceKey,
} from '../types';

export interface LoadedDataset {
  repos: IndexRepo[];
  meta: DatasetMeta | null;
  insights: Insights | null;
}

export { repoShardFilename };

function dataUrl(file: string): string {
  return new URL(`${import.meta.env?.BASE_URL ?? './'}data/${file}`, window.location.href).toString();
}

async function fetchJson(url: string, signal?: AbortSignal): Promise<unknown> {
  const res = await fetch(url, { signal, headers: { Accept: 'application/json' } });
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  return res.json();
}

function isInsights(value: unknown): value is Insights {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return false;
  const candidate = value as Partial<Insights>;
  return (
    typeof candidate.generatedAt === 'string' &&
    Array.isArray(candidate.rising) &&
    Array.isArray(candidate.newEntrants) &&
    Array.isArray(candidate.warnings) &&
    Array.isArray(candidate.forecasts ?? [])
  );
}

function asString(value: unknown, fallback = ''): string {
  return typeof value === 'string' ? value : fallback;
}

function asNullableString(value: unknown): string | null {
  return typeof value === 'string' ? value : null;
}

function asNumber(value: unknown): number | null {
  return typeof value === 'number' && Number.isFinite(value) ? value : null;
}

function decodeFlag(raw: unknown, index: number): RiskFlag {
  const pair = Array.isArray(raw) ? raw : [];
  const id = asString(pair[0]) || `flag-${index}`;
  const severity = (['info', 'warn', 'risk'].includes(asString(pair[1])) ? pair[1] : 'info') as RiskSeverity;
  return { id, severity, label_zh: id, label_en: id, evidence: '' };
}

function decodeLiveActivity(raw: unknown): LiveActivity | undefined {
  if (!Array.isArray(raw)) return undefined;
  const statuses = ['active', 'quiet', 'stale', 'archived', 'unknown'];
  return {
    status: (statuses.includes(asString(raw[0])) ? raw[0] : 'unknown') as LiveActivity['status'],
    daysSincePush: asNumber(raw[1]),
    daysSinceRelease: null,
    activityScore: asNumber(raw[2]),
  };
}

function guardrailFallbackReasonEn(rule: string, capScore: number): string {
  switch (rule) {
    case 'archived':
      return `Live GitHub metadata reports repository is archived (archived=true); capped at caution (<=${capScore})`;
    case 'disabled':
      return `Live GitHub metadata reports repository is disabled (disabled=true); capped at caution (<=${capScore})`;
    case 'inactive-365d':
      return `No GitHub push for 365+ days; capped at caution (<=${capScore})`;
    case 'stale-180d':
      return `No GitHub push for 180+ days; capped at fair (<=${capScore})`;
    default:
      return `Live GitHub activity guardrail applied; capped at ${capScore}`;
  }
}

function decodeGuardrail(raw: unknown): LiveGuardrail | null {
  if (!Array.isArray(raw)) return null;
  const rule = asString(raw[0], 'archived');
  const capScore = asNumber(raw[1]) ?? 0;
  const reasonEnRaw = asString(raw[7]);
  return {
    rule: rule as LiveGuardrail['rule'],
    capScore,
    capVerdict: raw[2] === 'fair' ? 'fair' : 'caution',
    downgraded: Boolean(raw[3]),
    historicalScore: asNumber(raw[4]) ?? 0,
    historicalVerdict: asString(raw[5], 'caution') as VerdictKey,
    reason_zh: asString(raw[6]),
    reason_en: reasonEnRaw.trim() ? reasonEnRaw : guardrailFallbackReasonEn(rule, capScore),
  };
}

const DIMENSION_KEYS = ['activity', 'community', 'growth', 'sustainability', 'influence'] as const;

function decodeHealth(raw: unknown): HealthInfo {
  const h = Array.isArray(raw) ? raw : [];
  const dims = Array.isArray(h[7]) ? h[7] : [];
  const dimensions = Object.fromEntries(
    DIMENSION_KEYS.map((key, index) => [key, asNumber(dims[index])]),
  ) as HealthInfo['dimensions'];
  return {
    score: asNumber(h[0]),
    rawScore: asNumber(h[1]),
    historicalScore: asNumber(h[2]),
    verdict: asString(h[3], 'insufficient') as VerdictKey,
    verdictLabel: asString(h[4]),
    confidence: asString(h[5], 'insufficient') as ConfidenceKey,
    dataCoverage: asNumber(h[6]) ?? 0,
    dimensions,
    flags: Array.isArray(h[8]) ? h[8].map(decodeFlag) : [],
    summary: asString(h[9]),
    liveActivity: decodeLiveActivity(h[10]),
    liveGuardrail: decodeGuardrail(h[11]),
  };
}

function decodeLive(raw: unknown): LiveSummary | null {
  if (!Array.isArray(raw)) return null;
  const release = Array.isArray(raw[6]) ? raw[6] : null;
  return {
    pushedAt: asNullableString(raw[0]),
    archived: Boolean(raw[1]),
    disabled: Boolean(raw[2]),
    license: asNullableString(raw[3]),
    topics: Array.isArray(raw[4]) ? raw[4].filter((item): item is string => typeof item === 'string') : [],
    releaseStatus: (['ok', 'none', 'not_checked'].includes(asString(raw[5])) ? raw[5] : 'not_checked') as LiveSummary['releaseStatus'],
    latestRelease: release
      ? {
          tag: asString(release[0]),
          publishedAt: asNullableString(release[1]),
          url: null,
        }
      : null,
    liveActivity: decodeLiveActivity(raw[7]),
    flags: Array.isArray(raw[8]) ? raw[8].map(decodeFlag) : [],
  };
}

function decodeForecast(raw: unknown): ForecastSummary | null {
  if (!Array.isArray(raw)) return null;
  return {
    direction: asString(raw[0], 'stable') as ForecastSummary['direction'],
    changePct: asNumber(raw[1]),
    confidence: asString(raw[2], 'low') as ConfidenceKey,
    sourcePeriod: asString(raw[3]),
  };
}

/** Decode a compact index entry stored in public/data/index.json. */
export function decodeIndexEntry(raw: unknown): IndexRepo | null {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const entry = raw as Record<string, unknown>;
  if (typeof entry.full_name !== 'string' || !entry.full_name.includes('/')) return null;
  const segments = Array.isArray(entry.segments) ? entry.segments.filter((item): item is Segment => typeof item === 'string') : [];
  return {
    full_name: entry.full_name,
    owner: asString(entry.owner),
    repo: asString(entry.repo),
    description: asNullableString(entry.description),
    language: asNullableString(entry.language),
    stars: asNumber(entry.stars),
    openrank: asNumber(entry.openrank),
    period: asNullableString(entry.period),
    tags: Array.isArray(entry.tags) ? entry.tags.filter((item): item is string => typeof item === 'string') : [],
    segments,
    domain: asString(entry.domain, 'other') as Domain,
    source: asString(entry.source, 'github') as RepoSource,
    ...(Array.isArray(entry.aliases)
      ? { aliases: entry.aliases.filter((item): item is string => typeof item === 'string') }
      : {}),
    createdAt: asNullableString(entry.createdAt),
    pushedAt: asNullableString(entry.pushedAt),
    health: decodeHealth(entry.health),
    live: decodeLive(entry.live),
    forecast: decodeForecast(entry.forecast),
  };
}

export interface IndexDocument {
  version: number;
  generatedAt?: string;
  count?: number;
  repos: unknown[];
}

/** Load only the lightweight index + meta + insights (Home / catalog views). */
export async function loadIndex(signal?: AbortSignal): Promise<LoadedDataset> {
  const [indexResult, metaResult, insightsResult] = await Promise.allSettled([
    fetchJson(dataUrl('index.json'), signal),
    fetchJson(dataUrl('meta.json'), signal),
    fetchJson(dataUrl('insights.json'), signal),
  ]);

  if (indexResult.status === 'rejected') {
    const reason = indexResult.reason;
    if (reason instanceof DOMException && reason.name === 'AbortError') throw reason;
    const message = reason instanceof Error ? reason.message : String(reason);
    throw new Error(`静态目录加载失败（${message}）。请确认 public/data/index.json 存在。`);
  }
  const raw = indexResult.value;
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    throw new Error('index.json 格式不正确：应为包含 repos 数组的对象。');
  }
  const doc = raw as IndexDocument;
  if (!Array.isArray(doc.repos)) {
    throw new Error('index.json 格式不正确：缺少 repos 数组。');
  }
  const repos = doc.repos
    .map((entry) => decodeIndexEntry(entry))
    .filter((entry): entry is IndexRepo => entry !== null);
  if (repos.length === 0 && doc.repos.length > 0) {
    throw new Error('index.json 中没有可解析的仓库条目。');
  }

  const meta = metaResult.status === 'fulfilled' ? (metaResult.value as DatasetMeta) : null;
  const insights =
    insightsResult.status === 'fulfilled' && isInsights(insightsResult.value)
      ? insightsResult.value
      : null;
  return { repos, meta, insights };
}

/** Backwards-compatible alias used by older imports/tests. */
export const loadDataset = loadIndex;

const shardCache = new Map<string, Promise<Repo>>();

function createAbortError(signal?: AbortSignal): DOMException {
  if (signal?.reason instanceof DOMException && signal.reason.name === 'AbortError') {
    return signal.reason;
  }
  return new DOMException('The operation was aborted.', 'AbortError');
}

/** Let one caller opt out of a shared request without cancelling it for other callers. */
function abortable<T>(promise: Promise<T>, signal?: AbortSignal): Promise<T> {
  if (!signal) return promise;
  if (signal.aborted) return Promise.reject(createAbortError(signal));
  return new Promise<T>((resolve, reject) => {
    const onAbort = () => reject(createAbortError(signal));
    signal.addEventListener('abort', onAbort, { once: true });
    promise.then(
      (value) => {
        signal.removeEventListener('abort', onAbort);
        resolve(value);
      },
      (reason) => {
        signal.removeEventListener('abort', onAbort);
        reject(reason);
      },
    );
  });
}

/** Load one full repo detail shard on demand, cached in memory by lowercase full_name. */
export async function loadRepoShard(
  ownerOrFullName: string,
  repoName?: string,
  signal?: AbortSignal,
): Promise<Repo> {
  if (signal?.aborted) throw createAbortError(signal);
  const fullName =
    repoName === undefined
      ? ownerOrFullName
      : `${ownerOrFullName}/${repoName}`;
  const key = fullName.trim().toLowerCase();
  let request = shardCache.get(key);
  if (!request) {
    let filename: string;
    try {
      filename = repoShardFilename(fullName);
    } catch {
      throw new Error(`仓库名称不合法：${fullName}`);
    }
    request = (async () => {
      const raw = await fetchJson(dataUrl(`repos/${filename}`));
      if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
        throw new Error(`分片数据格式不正确：${filename}`);
      }
      return raw as Repo;
    })();
    shardCache.set(key, request);
    request.catch(() => {
      if (shardCache.get(key) === request) shardCache.delete(key);
    });
  }
  return abortable(request, signal);
}

export function clearRepoShardCache(): void {
  shardCache.clear();
}

export function repoShardPath(fullName: string): string {
  return `repos/${repoShardFilename(fullName)}`;
}

export type { Source };
