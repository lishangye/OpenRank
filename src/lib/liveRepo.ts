/**
 * Browser-direct arbitrary GitHub repository health check.
 *
 * - GitHub REST: at most 2 requests (/repos/:owner/:repo + /releases/latest)
 *   using the same optional sessionStorage token and rate-limit handling as DevView.
 * - OpenDigger public OSS JSON: 10 metrics fetched concurrently with per-request
 *   timeout; 404/CORS/network failures degrade gracefully to "live diagnostics mode".
 * - Scoring mirrors scripts/lib/health.mjs v1.1 using healthModel.referenceQuantiles,
 *   healthModel.calibration.anchors and healthModel.liveGuardrails from meta.json.
 * - 6-month damped log-linear forecast mirrors scripts/lib/forecast.mjs.
 * - Results cached in localStorage for 6 hours.
 */
import type {
  ConfidenceKey,
  DatasetMeta,
  DimensionKey,
  Domain,
  ForecastInfo,
  HealthInfo,
  LiveActivity,
  LiveInfo,
  Repo,
  RepoMetric,
  RiskFlag,
  RiskSeverity,
  Segment,
  VerdictKey,
} from '../types';
import { classifyDevRepo } from './devDomain';
import {
  DEV_CACHE_TTL_MS,
  GithubApiError,
  fetchGithubRepoLive,
  normalizeGitHubRepo,
  type FetchLike,
  type StorageLike,
} from './github';

export const LIVE_REPO_CACHE_PREFIX = 'openrank:live-repo-cache:';
export const LIVE_REPO_CACHE_TTL_MS = DEV_CACHE_TTL_MS;
export const OPENDIGGER_BASE = 'https://oss.x-lab.info/open_digger/github';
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

const DIMENSION_KEYS: DimensionKey[] = [
  'activity',
  'community',
  'growth',
  'sustainability',
  'influence',
];

const DEFAULT_OVERALL_WEIGHTS: Record<DimensionKey, number> = {
  activity: 0.25,
  community: 0.25,
  growth: 0.2,
  sustainability: 0.15,
  influence: 0.15,
};

const DEFAULT_COMPONENTS: Record<DimensionKey, Array<{ key: string; weight: number }>> = {
  activity: [
    { key: 'activityLevel', weight: 0.35 },
    { key: 'activityChange', weight: 0.3 },
    { key: 'openrankChange', weight: 0.35 },
  ],
  community: [
    { key: 'participantsLevel', weight: 0.35 },
    { key: 'issueResponse7d', weight: 0.35 },
    { key: 'issueCloseRatio', weight: 0.3 },
  ],
  growth: [
    { key: 'openrankGrowth', weight: 0.3 },
    { key: 'starGrowth', weight: 0.25 },
    { key: 'newContributorsLevel', weight: 0.25 },
    { key: 'newContributorsGrowth', weight: 0.2 },
  ],
  sustainability: [
    { key: 'participantsChange', weight: 0.35 },
    { key: 'newContributorRatio', weight: 0.35 },
    { key: 'backlogImprovement', weight: 0.3 },
  ],
  influence: [
    { key: 'openrankLevel', weight: 0.4 },
    { key: 'githubStars', weight: 0.3 },
    { key: 'attentionLevel', weight: 0.3 },
  ],
};

const DEFAULT_GUARDRAILS = {
  archived: { capScore: 39, capVerdict: 'caution' as const },
  disabled: { capScore: 39, capVerdict: 'caution' as const },
  inactive365d: { minDays: 365, capScore: 45, capVerdict: 'caution' as const },
  stale180d: { minDays: 180, capScore: 62, capVerdict: 'fair' as const },
};

const VERDICT_LABELS: Record<VerdictKey, string> = {
  excellent: '优秀',
  good: '良好',
  fair: '一般',
  caution: '需谨慎',
  insufficient: '数据不足',
};

const CONFIDENCE_LABELS: Record<ConfidenceKey, string> = {
  high: '高',
  medium: '中',
  low: '低',
  insufficient: '不足',
};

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
  const urlMatch = value.match(/^(?:https?:\/\/)?(?:www\.)?github\.com\/([^/\s?#]+)\/([^/\s?#]+)(?:[/?#].*)?$/i);
  let owner: string;
  let repo: string;
  if (urlMatch) {
    owner = decodeURIComponent(urlMatch[1]);
    repo = decodeURIComponent(urlMatch[2]);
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

function roundTo(value: number, digits = 2): number {
  const factor = 10 ** digits;
  return Math.round((value + Number.EPSILON) * factor) / factor;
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
    if (!/^\d{4}-\d{2}$/.test(key)) continue;
    const num = toFinite(value);
    if (num !== null) pairs.push([key, num]);
  }
  pairs.sort((a, b) => a[0].localeCompare(b[0]));
  return pairs;
}

function normalizeResponseTimeLevels(raw: unknown): Record<string, number> {
  const source = raw && typeof raw === 'object' && !Array.isArray(raw) ? (raw as Record<string, unknown>) : null;
  const levels = source?.levels;
  if (!levels || typeof levels !== 'object' || Array.isArray(levels)) return {};
  const result: Record<string, number> = {};
  const periods = Object.keys(levels as Record<string, unknown>)
    .filter((key) => /^\d{4}-\d{2}$/.test(key))
    .sort();
  for (const period of periods) {
    const buckets = (levels as Record<string, unknown>)[period];
    if (!Array.isArray(buckets) || buckets.length < 4) continue;
    const numbers = buckets.slice(0, 4).map((value) => toFinite(value));
    if (numbers.some((value) => value === null)) continue;
    const total = (numbers as number[]).reduce((sum, value) => sum + value, 0);
    if (total <= 0) continue;
    const within7d = ((numbers[0] as number) + (numbers[1] as number)) / total;
    result[period] = roundTo(Math.min(1, Math.max(0, within7d)), 4);
  }
  return result;
}

function extractMetricMap(field: string, raw: unknown): Record<string, number> {
  if (field === 'issueResponse7d') return normalizeResponseTimeLevels(raw);
  const map: Record<string, number> = {};
  for (const [period, value] of extractMonthlyPairs(raw)) map[period] = value;
  return map;
}

function buildMultiMetricSeries(maps: Record<string, Record<string, number>>, limit = 12): RepoMetric[] {
  const normalized: Record<string, Map<string, number>> = {};
  const periodSet = new Set<string>();
  for (const field of METRIC_FIELDS) {
    const map = new Map<string, number>();
    for (const [period, value] of Object.entries(maps[field] ?? {})) {
      if (!/^\d{4}-\d{2}$/.test(period) || !Number.isFinite(value)) continue;
      map.set(period, value);
      periodSet.add(period);
    }
    normalized[field] = map;
  }
  const periods = [...periodSet].sort().slice(-limit);
  return periods.map((period) => {
    const point = { period } as RepoMetric;
    for (const field of METRIC_FIELDS) {
      point[field] = normalized[field].has(period) ? (normalized[field].get(period) as number) : null;
    }
    return point;
  });
}

function sortMetrics(metrics: RepoMetric[] | null | undefined): RepoMetric[] {
  if (!Array.isArray(metrics)) return [];
  return metrics
    .filter((metric) => metric && /^\d{4}-\d{2}$/.test(metric.period))
    .slice()
    .sort((a, b) => a.period.localeCompare(b.period));
}

interface WindowStats {
  latest: number | null;
  latestPeriod: string | null;
  recentAvg: number | null;
  priorAvg: number | null;
  changePct: number | null;
  recentPoints: number;
  priorPoints: number;
  recentRange: string | null;
  priorRange: string | null;
}

function rangeLabel(rows: RepoMetric[]): string | null {
  if (!rows.length) return null;
  const first = rows[0].period;
  const last = rows[rows.length - 1].period;
  return first === last ? first : `${first}~${last}`;
}

function windowStats(metrics: RepoMetric[], field: Exclude<keyof RepoMetric, 'period'>, window = 3): WindowStats | null {
  const rows = sortMetrics(metrics);
  if (rows.length === 0) return null;
  const slice = rows.slice(-window * 2);
  const recentRows = slice.slice(-window);
  const priorRows = slice.slice(0, Math.max(0, slice.length - window));
  const valuesOf = (windowRows: RepoMetric[]) =>
    windowRows.map((row) => toFinite(row[field])).filter((value): value is number => value !== null);
  const recentValues = valuesOf(recentRows);
  const priorValues = valuesOf(priorRows);
  if (recentValues.length === 0) return null;
  const recentAvg = recentValues.reduce((sum, value) => sum + value, 0) / recentValues.length;
  const priorAvg = priorValues.length
    ? priorValues.reduce((sum, value) => sum + value, 0) / priorValues.length
    : null;
  const changePct =
    priorAvg !== null && priorValues.length >= 2 && priorAvg > 0
      ? roundTo(((recentAvg - priorAvg) / priorAvg) * 100, 1)
      : null;
  const allValues = rows.map((row) => toFinite(row[field])).filter((value): value is number => value !== null);
  return {
    latest: allValues.length ? allValues[allValues.length - 1] : null,
    latestPeriod: rows[rows.length - 1].period,
    recentAvg: roundTo(recentAvg, 2),
    priorAvg: priorAvg === null ? null : roundTo(priorAvg, 2),
    changePct,
    recentPoints: recentValues.length,
    priorPoints: priorValues.length,
    recentRange: rangeLabel(recentRows),
    priorRange: rangeLabel(priorRows),
  };
}

function sumWindow(metrics: RepoMetric[], field: Exclude<keyof RepoMetric, 'period'>, window = 3) {
  const rows = sortMetrics(metrics).slice(-window * 2);
  const recentRows = rows.slice(-window);
  const priorRows = rows.slice(0, Math.max(0, rows.length - window));
  const sum = (windowRows: RepoMetric[]) =>
    windowRows.reduce((total, row) => {
      const value = toFinite(row[field]);
      return value === null ? total : total + value;
    }, 0);
  const count = (windowRows: RepoMetric[]) =>
    windowRows.filter((row) => toFinite(row[field]) !== null).length;
  return {
    recentSum: sum(recentRows),
    priorSum: sum(priorRows),
    recentCount: count(recentRows),
    priorCount: count(priorRows),
  };
}

function backlogStats(metrics: RepoMetric[], window = 3): number | null {
  const rows = sortMetrics(metrics).slice(-window * 2);
  const recentRows = rows.slice(-window);
  const priorRows = rows.slice(0, Math.max(0, rows.length - window));
  const valuesOf = (windowRows: RepoMetric[]) =>
    windowRows
      .map((row) => {
        const opened = toFinite(row.issuesNew);
        const closed = toFinite(row.issuesClosed);
        if (opened === null || closed === null) return null;
        return opened - closed;
      })
      .filter((value): value is number => value !== null);
  const avg = (values: number[]) => (values.length ? values.reduce((sum, value) => sum + value, 0) / values.length : null);
  const recentAvg = avg(valuesOf(recentRows));
  const priorAvg = avg(valuesOf(priorRows));
  if (recentAvg === null || priorAvg === null) return null;
  return roundTo(priorAvg - recentAvg, 2);
}

export interface ClientFeatures {
  metrics: RepoMetric[];
  openrank: WindowStats | null;
  stars: WindowStats | null;
  activity: WindowStats | null;
  attention: WindowStats | null;
  participants: WindowStats | null;
  issueResponse7d: WindowStats | null;
  newContributors: WindowStats | null;
  issuesNewSum: number;
  issuesClosedSum: number;
  closeRatio: number | null;
  newContributorRatio: number | null;
  backlogImprovement: number | null;
  latestPeriod: string | null;
  latestMetricCount: number;
  seriesMonths: number;
  repoStars: number | null;
}

export function computeClientFeatures(metrics: RepoMetric[] | null | undefined, repoStars: number | null): ClientFeatures {
  const rows = sortMetrics(metrics);
  const stats = {} as Record<Exclude<keyof RepoMetric, 'period'>, WindowStats | null>;
  for (const field of METRIC_FIELDS) stats[field] = windowStats(rows, field, 3);
  const issuesNew = sumWindow(rows, 'issuesNew', 3);
  const issuesClosed = sumWindow(rows, 'issuesClosed', 3);
  const closeRatio =
    issuesNew.recentCount > 0 && issuesClosed.recentCount > 0 && issuesNew.recentSum > 0
      ? roundTo(Math.min(1, issuesClosed.recentSum / issuesNew.recentSum), 3)
      : null;
  const newContributorRatio =
    stats.newContributors?.recentAvg !== null &&
    stats.newContributors?.recentAvg !== undefined &&
    stats.participants?.recentAvg !== null &&
    stats.participants?.recentAvg !== undefined
      ? roundTo(stats.newContributors.recentAvg / Math.max(stats.participants.recentAvg, 1), 4)
      : null;
  const backlogImprovement = backlogStats(rows, 3);
  const latestRow = [...rows].reverse().find((row) => METRIC_FIELDS.some((field) => toFinite(row[field]) !== null));
  const latestMetricCount = latestRow
    ? METRIC_FIELDS.filter((field) => toFinite(latestRow[field]) !== null).length
    : 0;
  const seriesFields: Array<Exclude<keyof RepoMetric, 'period'>> = ['openrank', 'activity', 'participants', 'stars'];
  const seriesMonths = rows.filter((row) =>
    seriesFields.some((field) => toFinite(row[field]) !== null),
  ).length;
  return {
    metrics: rows,
    openrank: stats.openrank,
    stars: stats.stars,
    activity: stats.activity,
    attention: stats.attention,
    participants: stats.participants,
    issueResponse7d: stats.issueResponse7d,
    newContributors: stats.newContributors,
    issuesNewSum: roundTo(issuesNew.recentSum, 0),
    issuesClosedSum: roundTo(issuesClosed.recentSum, 0),
    closeRatio,
    newContributorRatio,
    backlogImprovement,
    latestPeriod: latestRow ? latestRow.period : null,
    latestMetricCount,
    seriesMonths,
    repoStars: repoStars === null || repoStars === undefined || !Number.isFinite(repoStars) ? null : repoStars,
  };
}

function componentValue(key: string, f: ClientFeatures): number | null {
  const map: Record<string, number | null | undefined> = {
    activityLevel: f.activity?.recentAvg,
    activityChange: f.activity?.changePct,
    openrankChange: f.openrank?.changePct,
    participantsLevel: f.participants?.recentAvg,
    issueResponse7d: f.issueResponse7d?.recentAvg,
    issueCloseRatio: f.closeRatio,
    openrankGrowth: f.openrank?.changePct,
    starGrowth: f.stars?.changePct,
    newContributorsLevel: f.newContributors?.recentAvg,
    newContributorsGrowth: f.newContributors?.changePct,
    participantsChange: f.participants?.changePct,
    newContributorRatio: f.newContributorRatio,
    backlogImprovement: f.backlogImprovement,
    openrankLevel: f.openrank?.recentAvg,
    githubStars: f.repoStars,
    attentionLevel: f.attention?.recentAvg,
  };
  const value = map[key];
  return typeof value === 'number' && Number.isFinite(value) ? value : null;
}

/** Invert a reference quantile array to a 0..100 percentile score (linear interpolation). */
export function scoreFromQuantiles(value: number | null, quantiles: number[] | null | undefined): number | null {
  if (value === null || !Number.isFinite(value)) return null;
  const q = (Array.isArray(quantiles) ? quantiles : []).filter((item) => typeof item === 'number' && Number.isFinite(item));
  if (q.length === 0) return null;
  if (q.length === 1) return 50;
  const last = q.length - 1;
  if (value <= q[0]) return 0;
  if (value >= q[last]) return 100;
  for (let i = 0; i < last; i += 1) {
    if (value >= q[i] && value <= q[i + 1]) {
      const span = q[i + 1] - q[i];
      const t = span <= 0 ? 1 : (value - q[i]) / span;
      const percentile = ((i + t) / last) * 100;
      return roundTo(Math.max(0, Math.min(100, percentile)), 2);
    }
  }
  return null;
}

export function scoreToVerdict(score: number | null): VerdictKey {
  if (typeof score !== 'number' || !Number.isFinite(score)) return 'insufficient';
  if (score >= 80) return 'excellent';
  if (score >= 65) return 'good';
  if (score >= 50) return 'fair';
  return 'caution';
}

/** Monotonic piecewise-linear calibration; identical formula to scripts/lib/health.mjs. */
export function calibrateRawScore(
  rawScore: number | null,
  anchors: Array<{ quantile: number; raw: number; calibrated: number }> | undefined | null,
): number | null {
  if (rawScore === null || rawScore === undefined || !Number.isFinite(rawScore)) return null;
  const clampedRaw = Math.max(0, Math.min(100, rawScore));
  if (!Array.isArray(anchors) || anchors.length < 2) return roundTo(clampedRaw, 1);
  const first = anchors[0];
  const last = anchors[anchors.length - 1];
  if (clampedRaw <= first.raw) {
    if (first.raw <= 0) return roundTo(first.calibrated, 1);
    const val = (clampedRaw / first.raw) * first.calibrated;
    return roundTo(Math.max(0, Math.min(100, val)), 1);
  }
  if (clampedRaw >= last.raw) {
    if (last.raw >= 100) return roundTo(last.calibrated, 1);
    const val = last.calibrated + ((clampedRaw - last.raw) / (100 - last.raw)) * (100 - last.calibrated);
    return roundTo(Math.max(0, Math.min(100, val)), 1);
  }
  for (let i = 0; i < anchors.length - 1; i += 1) {
    const a = anchors[i];
    const b = anchors[i + 1];
    if (clampedRaw >= a.raw && clampedRaw <= b.raw) {
      if (b.raw <= a.raw) return roundTo(b.calibrated, 1);
      const t = (clampedRaw - a.raw) / (b.raw - a.raw);
      return roundTo(a.calibrated + t * (b.calibrated - a.calibrated), 1);
    }
  }
  return roundTo(clampedRaw, 1);
}

function confidenceFor(dataCoverage: number, seriesMonths: number): ConfidenceKey {
  if (dataCoverage < 0.65) return 'insufficient';
  if (dataCoverage >= 0.85 && seriesMonths >= 6) return 'high';
  if (dataCoverage >= 0.65 && seriesMonths >= 4) return 'medium';
  return 'low';
}

// ---------------------------------------------------------------------------
// Live GitHub activity / flags (mirrors scripts/lib/live.mjs)
// ---------------------------------------------------------------------------

function cleanText(value: unknown): string | null {
  if (typeof value !== 'string') return null;
  const trimmed = value.replace(/\s+/g, ' ').trim();
  return trimmed || null;
}

function toIsoOrNull(value: unknown): string | null {
  if (typeof value !== 'string' || !value.trim()) return null;
  const time = Date.parse(value);
  return Number.isFinite(time) ? new Date(time).toISOString() : null;
}

function dayDiff(laterIso: string, earlierIso: string): number | null {
  const later = Date.parse(laterIso);
  const earlier = Date.parse(earlierIso);
  if (!Number.isFinite(later) || !Number.isFinite(earlier)) return null;
  return Math.max(0, Math.floor((later - earlier) / 86_400_000));
}

function piecewiseLinear(value: number, knots: Array<[number, number]>): number {
  if (value <= knots[0][0]) return knots[0][1];
  const last = knots[knots.length - 1];
  if (value >= last[0]) return last[1];
  for (let i = 0; i < knots.length - 1; i += 1) {
    const [x0, y0] = knots[i];
    const [x1, y1] = knots[i + 1];
    if (value >= x0 && value <= x1) {
      if (x1 === x0) return y1;
      return y0 + ((value - x0) / (x1 - x0)) * (y1 - y0);
    }
  }
  return last[1];
}

const PUSH_RECENCY_KNOTS: Array<[number, number]> = [
  [0, 60],
  [7, 60],
  [30, 54],
  [90, 42],
  [179, 24],
  [365, 8],
  [730, 0],
];

const RELEASE_RECENCY_KNOTS: Array<[number, number]> = [
  [0, 20],
  [90, 20],
  [180, 14],
  [365, 6],
  [730, 0],
];

export function computeLiveActivity(live: LiveInfo | null | undefined): LiveActivity {
  if (!live || typeof live !== 'object') {
    return { status: 'unknown', daysSincePush: null, daysSinceRelease: null, activityScore: null };
  }
  const fetchedAt = toIsoOrNull(live.fetchedAt);
  const daysSincePush = fetchedAt && live.pushedAt ? dayDiff(fetchedAt, live.pushedAt) : null;
  const daysSinceRelease =
    fetchedAt && live.releaseStatus === 'ok' && live.latestRelease?.publishedAt
      ? dayDiff(fetchedAt, live.latestRelease.publishedAt)
      : null;
  if (live.archived || live.disabled) {
    return { status: 'archived', daysSincePush, daysSinceRelease, activityScore: 0 };
  }
  if (daysSincePush === null) {
    return { status: 'unknown', daysSincePush: null, daysSinceRelease, activityScore: null };
  }
  let status: LiveActivity['status'];
  if (daysSincePush <= 90) status = 'active';
  else if (daysSincePush < 180) status = 'quiet';
  else status = 'stale';
  const basePoints = 20;
  const pushPoints = piecewiseLinear(daysSincePush, PUSH_RECENCY_KNOTS);
  const releasePoints = daysSinceRelease !== null ? piecewiseLinear(daysSinceRelease, RELEASE_RECENCY_KNOTS) : 10;
  return {
    status,
    daysSincePush,
    daysSinceRelease,
    activityScore: Math.max(0, Math.min(100, Math.round(basePoints + pushPoints + releasePoints))),
  };
}

function buildLiveFlags(live: LiveInfo): RiskFlag[] {
  const flags: RiskFlag[] = [];
  const add = (id: string, severity: RiskSeverity, label_zh: string, label_en: string, evidence: string) => {
    flags.push({ id, severity, label_zh, label_en, evidence });
  };
  const fetchedAt = toIsoOrNull(live.fetchedAt) ?? new Date().toISOString();
  const fetchedDate = fetchedAt.slice(0, 10);
  if (live.archived) {
    add('live-archived', 'risk', '实时信号：仓库已归档', 'Live signal: repository is archived', `GitHub 实时元数据（${fetchedDate} 抓取）显示仓库已归档（archived=true），通常不再接受新维护。`);
  }
  if (live.disabled) {
    add('live-disabled', 'risk', '实时信号：仓库已禁用', 'Live signal: repository is disabled', `GitHub 实时元数据（${fetchedDate} 抓取）显示仓库已被禁用（disabled=true）。`);
  }
  const pushedDays = live.pushedAt ? dayDiff(fetchedAt, live.pushedAt) : null;
  if (pushedDays !== null && pushedDays >= 365) {
    add('live-inactive', 'risk', '实时信号：超过 1 年未推送', 'Live signal: no push for over a year', `GitHub 最近推送于 ${live.pushedAt?.slice(0, 10)}，距实时抓取（${fetchedDate}）已 ${pushedDays} 天（≥365 天未推送）。`);
  } else if (pushedDays !== null && pushedDays >= 180) {
    add('live-stale-push', 'warn', '实时信号：超过 180 天未推送', 'Live signal: no push for over 180 days', `GitHub 最近推送于 ${live.pushedAt?.slice(0, 10)}，距实时抓取（${fetchedDate}）已 ${pushedDays} 天（≥180 天未推送）。`);
  }
  if (live.releaseStatus === 'ok' && live.latestRelease?.publishedAt) {
    const releaseDays = dayDiff(fetchedAt, live.latestRelease.publishedAt);
    if (releaseDays !== null && releaseDays >= 365) {
      add('live-release-gap', 'info', '实时信号：最新 Release 超过 365 天', 'Live signal: latest release is older than 365 days', `最新 GitHub Release ${live.latestRelease.tag} 发布于 ${live.latestRelease.publishedAt.slice(0, 10)}，距实时抓取（${fetchedDate}）已 ${releaseDays} 天；若项目通过其他渠道分发可忽略。`);
    }
  } else if (live.releaseStatus === 'none') {
    add('live-no-release', 'info', '实时信号：未发现 GitHub Release', 'Live signal: no GitHub release found', 'GitHub Releases API 未返回已发布的 Release（项目可能通过 tag、包管理器或源码分发，不代表停止维护）。');
  }
  const order: Record<RiskSeverity, number> = { risk: 0, warn: 1, info: 2 };
  flags.sort((a, b) => order[a.severity] - order[b.severity] || a.id.localeCompare(b.id));
  return flags;
}

function normalizeLiveLicense(license: unknown): string | null {
  if (!license || typeof license !== 'object') return null;
  const record = license as Record<string, unknown>;
  const spdx = cleanText(record.spdx_id);
  if (spdx && spdx !== 'NOASSERTION') return spdx;
  return cleanText(record.name) ?? cleanText(record.key);
}

function normalizeLiveMetadata(
  repoData: Record<string, unknown>,
  releaseData: unknown,
  { fetchedAt, releaseStatus }: { fetchedAt: string; releaseStatus: 'ok' | 'none' | 'not_checked' },
): LiveInfo {
  const rawRelease = releaseData && typeof releaseData === 'object' ? (releaseData as Record<string, unknown>) : null;
  const tag = cleanText(rawRelease?.tag_name);
  const latestRelease = tag
    ? {
        tag,
        publishedAt: toIsoOrNull(rawRelease?.published_at) ?? toIsoOrNull(rawRelease?.created_at),
        url: cleanText(rawRelease?.html_url),
      }
    : null;
  const topics = Array.isArray(repoData.topics)
    ? (repoData.topics as unknown[]).map(cleanText).filter((item): item is string => Boolean(item)).slice(0, 8)
    : [];
  const status = latestRelease ? 'ok' : releaseStatus === 'none' || releaseStatus === 'ok' ? 'none' : 'not_checked';
  const live: LiveInfo = {
    fetchedAt,
    pushedAt: toIsoOrNull(repoData.pushed_at),
    updatedAt: toIsoOrNull(repoData.updated_at),
    createdAt: toIsoOrNull(repoData.created_at),
    archived: repoData.archived === true,
    disabled: repoData.disabled === true,
    forks: toFinite(repoData.forks_count),
    openIssues: toFinite(repoData.open_issues_count),
    defaultBranch: cleanText(repoData.default_branch),
    license: normalizeLiveLicense(repoData.license),
    topics,
    homepage: cleanText(repoData.homepage),
    releaseStatus: status,
    latestRelease,
    flags: [],
  };
  live.liveActivity = computeLiveActivity(live);
  live.flags = buildLiveFlags(live);
  return live;
}

// ---------------------------------------------------------------------------
// Health model v1.1 client port
// ---------------------------------------------------------------------------

function formatNumber(value: number | null, digits = 1): string {
  if (value === null || !Number.isFinite(value)) return '—';
  return value.toLocaleString('en-US', { maximumFractionDigits: digits, minimumFractionDigits: 0 });
}

function formatPctAbs(value: number | null): string {
  if (value === null || !Number.isFinite(value)) return '—';
  const abs = Math.abs(value);
  return `${abs >= 100 ? Math.round(abs) : abs.toFixed(1)}%`;
}

function monthsBetween(earlier: string, later: string): number {
  const [ey, em] = earlier.split('-').map(Number);
  const [ly, lm] = later.split('-').map(Number);
  if (![ey, em, ly, lm].every(Number.isFinite)) return 0;
  return Math.max(0, (ly - ey) * 12 + (lm - em));
}

function buildRiskFlags(
  f: ClientFeatures,
  draft: { score: number | null; dimensions: Record<DimensionKey, number | null>; dataCoverage: number },
  latestPeriod: string | null,
): RiskFlag[] {
  const flags: RiskFlag[] = [];
  const add = (id: string, severity: RiskSeverity, label_zh: string, label_en: string, evidence: string) => {
    flags.push({ id, severity, label_zh, label_en, evidence });
  };
  const metricCount = f.latestMetricCount ?? 0;
  if (f.seriesMonths === 0) {
    add('missing-metrics', 'warn', '数据不足', 'Insufficient metrics', `OpenDigger 暂无可用的月度指标（最新周期可用指标 ${metricCount}/10 项），未计算健康分。`);
  } else if (draft.score === null || draft.dataCoverage < 0.85) {
    const missingDims = DIMENSION_KEYS.filter((key) => draft.dimensions[key] === null);
    const coveragePct = Math.round(draft.dataCoverage * 100);
    add(
      'missing-metrics',
      draft.score === null ? 'warn' : 'info',
      '指标覆盖不完整',
      'Partial metric coverage',
      `最新周期（${f.latestPeriod ?? '—'}）可用指标 ${metricCount}/10 项，维度权重覆盖 ${coveragePct}%${missingDims.length ? `，缺失维度：${missingDims.join('、')}` : ''}。`,
    );
  }
  if (f.openrank?.changePct !== null && f.openrank?.changePct !== undefined && f.openrank.changePct <= -20) {
    add('openrank-drop', f.openrank.changePct <= -35 ? 'risk' : 'warn', 'OpenRank 近 3 月明显下滑', 'OpenRank declined over the last 3 months', `近 3 个月（${f.openrank.recentRange}）OpenRank 均值 ${formatNumber(f.openrank.recentAvg, 2)}，较此前 3 个月（${f.openrank.priorRange}）${formatNumber(f.openrank.priorAvg, 2)} 下降 ${formatPctAbs(f.openrank.changePct)}。`);
  }
  if (f.activity?.changePct !== null && f.activity?.changePct !== undefined && f.activity.changePct <= -30) {
    add('activity-drop', f.activity.changePct <= -50 ? 'risk' : 'warn', '活跃度明显下降', 'Activity dropped', `近 3 个月（${f.activity.recentRange}）Activity 均值 ${formatNumber(f.activity.recentAvg, 1)}，较此前 3 个月（${f.activity.priorRange}）${formatNumber(f.activity.priorAvg, 1)} 下降 ${formatPctAbs(f.activity.changePct)}。`);
  }
  if (f.participants?.changePct !== null && f.participants?.changePct !== undefined && f.participants.changePct <= -25) {
    add('participants-drop', 'warn', '参与者规模收缩', 'Participant count shrank', `近 3 个月（${f.participants.recentRange}）月均参与者 ${formatNumber(f.participants.recentAvg, 0)}，较此前 3 个月（${f.participants.priorRange}）${formatNumber(f.participants.priorAvg, 0)} 下降 ${formatPctAbs(f.participants.changePct)}。`);
  }
  if (
    f.newContributors?.changePct !== null &&
    f.newContributors?.changePct !== undefined &&
    f.newContributors.changePct <= -40 &&
    f.newContributors.priorAvg !== null &&
    f.newContributors.priorAvg >= 2
  ) {
    add('new-contributors-drop', 'warn', '新增贡献者减少', 'New contributors declined', `近 3 个月（${f.newContributors.recentRange}）月均新增贡献者 ${formatNumber(f.newContributors.recentAvg, 1)}，较此前 3 个月（${f.newContributors.priorRange}）${formatNumber(f.newContributors.priorAvg, 1)} 下降 ${formatPctAbs(f.newContributors.changePct)}。`);
  }
  const backlogWorsening = f.backlogImprovement !== null && f.backlogImprovement <= -5;
  if ((f.closeRatio !== null && f.issuesNewSum >= 10 && f.closeRatio < 0.6) || backlogWorsening) {
    const severity: RiskSeverity = f.closeRatio !== null && f.closeRatio < 0.4 ? 'risk' : 'warn';
    const evidence =
      f.closeRatio !== null && f.issuesNewSum >= 10 && f.closeRatio < 0.6
        ? `近 3 个月新增 Issue ${formatNumber(f.issuesNewSum, 0)} 个，关闭 ${formatNumber(f.issuesClosedSum, 0)} 个，关闭率 ${Math.round(f.closeRatio * 100)}%。`
        : `近 3 个月月均未关闭 Issue 缺口较此前 3 个月扩大 ${formatNumber(Math.abs(f.backlogImprovement ?? 0), 1)} 个（新增 ${formatNumber(f.issuesNewSum, 0)} / 关闭 ${formatNumber(f.issuesClosedSum, 0)}）。`;
    add('issue-backlog', severity, 'Issue 关闭率偏低 / 积压扩大', 'Issue closure rate is low or backlog is growing', evidence);
  }
  const responseRecent = f.issueResponse7d?.recentAvg ?? null;
  const responsePrior = f.issueResponse7d?.priorAvg ?? null;
  const responseSlowing = responseRecent !== null && responsePrior !== null && responsePrior >= 0.5 && responsePrior - responseRecent >= 0.2;
  if ((responseRecent !== null && f.issuesNewSum >= 5 && responseRecent < 0.5) || responseSlowing) {
    const evidence =
      responseRecent !== null && f.issuesNewSum >= 5 && responseRecent < 0.5
        ? `近 3 个月（${f.issueResponse7d?.recentRange}）Issue 7 天内响应率仅 ${Math.round(responseRecent * 100)}%（低于 50%）。`
        : `近 3 个月（${f.issueResponse7d?.recentRange}）Issue 7 天内响应率由此前 3 个月（${f.issueResponse7d?.priorRange}）的 ${Math.round((responsePrior ?? 0) * 100)}% 降至 ${Math.round((responseRecent ?? 0) * 100)}%。`;
    add('issue-response-slow', 'warn', 'Issue 响应偏慢', 'Issue response is slow', evidence);
  }
  if (f.stars?.changePct !== null && f.stars?.changePct !== undefined && f.stars.changePct <= -25 && f.stars.priorAvg !== null && f.stars.priorAvg >= 5) {
    add('stars-slowdown', 'info', 'Stars 月度增速放缓', 'Monthly star growth slowed', `近 3 个月（${f.stars.recentRange}）月均新增 Stars ${formatNumber(f.stars.recentAvg, 0)}，较此前 3 个月（${f.stars.priorRange}）${formatNumber(f.stars.priorAvg, 0)} 下降 ${formatPctAbs(f.stars.changePct)}。`);
  }
  if (f.latestPeriod && latestPeriod && f.latestPeriod < latestPeriod && monthsBetween(f.latestPeriod, latestPeriod) >= 3) {
    const diff = monthsBetween(f.latestPeriod, latestPeriod);
    add('stale-data', 'warn', 'OpenDigger 数据滞后', 'Stale OpenDigger data', `该仓库最新指标周期为 ${f.latestPeriod}，落后目录最新周期 ${latestPeriod} 约 ${diff} 个月。`);
  }
  const order: Record<RiskSeverity, number> = { risk: 0, warn: 1, info: 2 };
  flags.sort((a, b) => order[a.severity] - order[b.severity] || a.id.localeCompare(b.id));
  return flags;
}

interface GuardrailThresholds {
  archived: { capScore: number; capVerdict: 'caution' | 'fair' };
  disabled: { capScore: number; capVerdict: 'caution' | 'fair' };
  inactive365d: { minDays: number; capScore: number; capVerdict: 'caution' | 'fair' };
  stale180d: { minDays: number; capScore: number; capVerdict: 'caution' | 'fair' };
}

function resolveGuardrails(meta: DatasetMeta | null | undefined): GuardrailThresholds {
  const raw = meta?.healthModel?.liveGuardrails;
  if (!raw) return DEFAULT_GUARDRAILS;
  return {
    archived: raw.archived ?? DEFAULT_GUARDRAILS.archived,
    disabled: raw.disabled ?? DEFAULT_GUARDRAILS.disabled,
    inactive365d: raw.inactive365d ?? DEFAULT_GUARDRAILS.inactive365d,
    stale180d: raw.stale180d ?? DEFAULT_GUARDRAILS.stale180d,
  };
}

export interface GuardrailResult {
  score: number | null;
  verdict: VerdictKey;
  liveGuardrail: HealthInfo['liveGuardrail'];
  guardrailFlag: RiskFlag | null;
}

export function applyLiveGuardrail(
  historicalScore: number | null,
  live: LiveInfo | null,
  liveActivity: LiveActivity | null,
  thresholds: GuardrailThresholds = DEFAULT_GUARDRAILS,
): GuardrailResult {
  const activity = liveActivity ?? computeLiveActivity(live);
  if (typeof historicalScore !== 'number' || !Number.isFinite(historicalScore)) {
    return { score: null, verdict: 'insufficient', liveGuardrail: null, guardrailFlag: null };
  }
  const historicalVerdict = scoreToVerdict(historicalScore);
  const cap = (
    rule: 'archived' | 'disabled' | 'inactive-365d' | 'stale-180d',
    capScore: number,
    capVerdict: 'caution' | 'fair',
    reason_zh: string,
    reason_en: string,
    flag: RiskFlag | null,
  ): GuardrailResult => {
    const score = roundTo(Math.min(historicalScore, capScore), 1);
    const verdict = capVerdict;
    const downgraded = score < historicalScore || verdict !== historicalVerdict;
    return {
      score,
      verdict,
      liveGuardrail: {
        rule,
        capScore,
        capVerdict,
        downgraded,
        historicalScore,
        historicalVerdict,
        reason_zh,
        reason_en,
      },
      guardrailFlag: flag,
    };
  };
  if (live?.archived) {
    const t = thresholds.archived;
    return cap(
      'archived',
      t.capScore,
      t.capVerdict,
      `GitHub 实时信号显示仓库已归档（archived=true），结论封顶为「需谨慎」（≤${t.capScore} 分）`,
      `Live GitHub metadata reports repository is archived (archived=true); capped at caution (<=${t.capScore})`,
      {
        id: 'live-guardrail-archived',
        severity: 'risk',
        label_zh: '实时护栏：仓库已归档',
        label_en: 'Live guardrail: repository archived',
        evidence: `仓库已归档，受实时护栏约束封顶为「需谨慎」（≤${t.capScore} 分），当前健康分 ${roundTo(Math.min(historicalScore, t.capScore), 1).toFixed(1)}。`,
      },
    );
  }
  if (live?.disabled) {
    const t = thresholds.disabled;
    return cap(
      'disabled',
      t.capScore,
      t.capVerdict,
      `GitHub 实时信号显示仓库已被禁用（disabled=true），结论封顶为「需谨慎」（≤${t.capScore} 分）`,
      `Live GitHub metadata reports repository is disabled (disabled=true); capped at caution (<=${t.capScore})`,
      {
        id: 'live-guardrail-disabled',
        severity: 'risk',
        label_zh: '实时护栏：仓库已禁用',
        label_en: 'Live guardrail: repository disabled',
        evidence: `仓库已被禁用，受实时护栏约束封顶为「需谨慎」（≤${t.capScore} 分）。`,
      },
    );
  }
  if (activity.daysSincePush !== null && activity.daysSincePush >= thresholds.inactive365d.minDays) {
    const t = thresholds.inactive365d;
    return cap(
      'inactive-365d',
      t.capScore,
      t.capVerdict,
      `GitHub 最近推送距实时抓取已 ${activity.daysSincePush} 天（≥${t.minDays} 天），结论封顶为「需谨慎」（≤${t.capScore} 分）`,
      `Last GitHub push was ${activity.daysSincePush} days before live fetch (>=${t.minDays}d); capped at caution (<=${t.capScore})`,
      {
        id: 'live-guardrail-inactive',
        severity: 'risk',
        label_zh: '实时护栏：超过 1 年未推送',
        label_en: 'Live guardrail: no push for 365+ days',
        evidence: `已连续 ${activity.daysSincePush} 天未推送，受实时护栏约束封顶为「需谨慎」（≤${t.capScore} 分）。`,
      },
    );
  }
  if (activity.daysSincePush !== null && activity.daysSincePush >= thresholds.stale180d.minDays) {
    const t = thresholds.stale180d;
    const score = roundTo(Math.min(historicalScore, t.capScore), 1);
    const verdict = scoreToVerdict(score);
    const downgraded = score < historicalScore || verdict !== historicalVerdict;
    const flag: RiskFlag | null = downgraded
      ? {
          id: 'live-guardrail-stale',
          severity: 'warn',
          label_zh: '实时护栏：超过 180 天未推送',
          label_en: 'Live guardrail: no push for 180+ days',
          evidence: `已连续 ${activity.daysSincePush} 天未推送，健康分由历史 OpenDigger 校准分 ${historicalScore.toFixed(1)}（${VERDICT_LABELS[historicalVerdict]}）降级封顶至 ${score.toFixed(1)}（${VERDICT_LABELS[verdict]}）。`,
        }
      : null;
    return {
      score,
      verdict,
      liveGuardrail: {
        rule: 'stale-180d',
        capScore: t.capScore,
        capVerdict: t.capVerdict,
        downgraded,
        historicalScore,
        historicalVerdict,
        reason_zh: `GitHub 最近推送距实时抓取已 ${activity.daysSincePush} 天（≥${t.minDays} 天），结论封顶为「一般」（≤${t.capScore} 分）`,
        reason_en: `Last GitHub push was ${activity.daysSincePush} days before live fetch (>=${t.minDays}d); capped at fair (<=${t.capScore})`,
      },
      guardrailFlag: flag,
    };
  }
  return { score: historicalScore, verdict: historicalVerdict, liveGuardrail: null, guardrailFlag: null };
}

function buildHealthSummary(health: HealthInfo, features: ClientFeatures): string {
  const verdictText = VERDICT_LABELS[health.verdict];
  if (health.score === null) {
    if (features.seriesMonths === 0) {
      return 'OpenDigger 暂无可用的月度指标，无法计算健康分；请结合 GitHub 基础信息与项目文档自行判断。';
    }
    return `OpenDigger 指标覆盖不足（最新周期可用 ${features.latestMetricCount}/10 项，维度覆盖 ${Math.round(health.dataCoverage * 100)}%），暂不给出健康分。`;
  }
  const parts: string[] = [];
  if (health.liveGuardrail?.downgraded && typeof health.historicalScore === 'number') {
    parts.push(`综合健康分 ${health.score.toFixed(1)}（${verdictText}，置信度${CONFIDENCE_LABELS[health.confidence]}；受实时活跃护栏限制，由历史 OpenDigger 分 ${health.historicalScore.toFixed(1)} 降级）。`);
  } else {
    parts.push(`综合健康分 ${health.score.toFixed(1)}（${verdictText}，置信度${CONFIDENCE_LABELS[health.confidence]}）。`);
  }
  const dimLabels: Record<DimensionKey, string> = {
    activity: '活跃度',
    community: '社区与响应',
    growth: '增长趋势',
    sustainability: '可持续性 / 风险',
    influence: '影响力',
  };
  const scored = DIMENSION_KEYS.map((key) => ({ key, score: health.dimensions[key] })).filter(
    (item): item is { key: DimensionKey; score: number } => item.score !== null && item.score !== undefined,
  );
  if (scored.length > 0) {
    parts.push(`${scored.map((item) => `${dimLabels[item.key]} ${item.score.toFixed(1)}`).join('、')}。`);
    if (scored.length >= 2) {
      const sorted = [...scored].sort((a, b) => b.score - a.score);
      parts.push(`相对强项是${dimLabels[sorted[0].key]}（${sorted[0].score.toFixed(1)}），相对短板是${dimLabels[sorted[sorted.length - 1].key]}（${sorted[sorted.length - 1].score.toFixed(1)}）。`);
    }
  }
  if (features.openrank?.changePct !== null && features.openrank?.changePct !== undefined) {
    const dir = features.openrank.changePct > 0 ? '上升' : features.openrank.changePct < 0 ? '下降' : '持平';
    const delta = features.openrank.changePct === 0 ? '' : ` ${formatPctAbs(features.openrank.changePct)}`;
    parts.push(`近 3 个月 OpenRank 均值 ${formatNumber(features.openrank.recentAvg, 2)}，较此前 3 个月${dir}${delta}。`);
  }
  const notable = health.flags.filter((flag) => flag.severity === 'risk' || flag.severity === 'warn');
  if (notable.length > 0) parts.push(`发现 ${notable.length} 项风险/预警信号：${notable.map((flag) => flag.label_zh).join('、')}。`);
  else if (health.flags.length > 0) parts.push(`有 ${health.flags.length} 项数据提示，未发现明显风险信号。`);
  else parts.push('未发现明显风险信号。');
  return parts.join('');
}

export interface ClientHealthOptions {
  meta?: DatasetMeta | null;
  latestCatalogPeriod?: string | null;
}

/** Compute Health Model v1.1 client-side using meta.json reference quantiles/anchors/guardrails. */
export function computeClientHealth(
  metrics: RepoMetric[] | null | undefined,
  live: LiveInfo | null,
  repoStars: number | null,
  options: ClientHealthOptions = {},
): HealthInfo {
  const meta = options.meta ?? null;
  const features = computeClientFeatures(metrics, repoStars);
  const components = meta?.healthModel?.referenceQuantiles?.components ?? {};
  const dimensionsMeta = meta?.healthModel?.dimensions;
  const overallWeights = { ...DEFAULT_OVERALL_WEIGHTS, ...(meta?.healthModel?.overallWeights ?? {}) };
  const minConfidence = meta?.healthModel?.dimensionMinConfidence ?? 0.5;
  const minCoverage = meta?.healthModel?.minOverallCoverage ?? 0.65;

  const dimensions = {} as Record<DimensionKey, number | null>;
  for (const dimension of DIMENSION_KEYS) {
    const defs = dimensionsMeta?.[dimension]?.components ?? DEFAULT_COMPONENTS[dimension];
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
    dimensions[dimension] = availableWeight >= minConfidence ? roundTo(weightedSum / availableWeight, 1) : null;
  }

  let weightedSum = 0;
  let dataCoverage = 0;
  for (const dimension of DIMENSION_KEYS) {
    if (dimensions[dimension] === null) continue;
    weightedSum += (dimensions[dimension] as number) * overallWeights[dimension];
    dataCoverage += overallWeights[dimension];
  }
  dataCoverage = roundTo(dataCoverage, 2);
  const rawScore = dataCoverage >= minCoverage ? roundTo(weightedSum / dataCoverage, 1) : null;
  const confidence = confidenceFor(dataCoverage, features.seriesMonths);
  const historicalScore = rawScore !== null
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
  const flags = buildRiskFlags(features, draft, options.latestCatalogPeriod ?? meta?.latestPeriod ?? null);
  if (guardrailFlag) {
    flags.push(guardrailFlag);
    const order: Record<RiskSeverity, number> = { risk: 0, warn: 1, info: 2 };
    flags.sort((a, b) => order[a.severity] - order[b.severity] || a.id.localeCompare(b.id));
  }
  const health: HealthInfo = {
    score,
    rawScore,
    historicalScore,
    verdict,
    verdictLabel: VERDICT_LABELS[verdict],
    confidence,
    dataCoverage,
    dimensions,
    flags,
    summary: '',
    liveActivity,
    liveGuardrail,
  };
  health.summary = buildHealthSummary(health, features);
  return health;
}

// ---------------------------------------------------------------------------
// Forecast (mirrors scripts/lib/forecast.mjs)
// ---------------------------------------------------------------------------

export function addMonths(period: string, months: number): string | null {
  const match = /^(\d{4})-(\d{2})$/.exec(period);
  if (!match || !Number.isInteger(months)) return null;
  const year = Number(match[1]);
  const month = Number(match[2]);
  if (month < 1 || month > 12) return null;
  const index = year * 12 + (month - 1) + months;
  return `${String(Math.floor(index / 12)).padStart(4, '0')}-${String((index % 12) + 1).padStart(2, '0')}`;
}

function monthIndex(period: string): number | null {
  const match = /^(\d{4})-(\d{2})$/.exec(period);
  if (!match) return null;
  const month = Number(match[2]);
  if (month < 1 || month > 12) return null;
  return Number(match[1]) * 12 + (month - 1);
}

function fitWindow(points: Array<{ period: string; value: number }>) {
  const base = monthIndex(points[0].period) ?? 0;
  const xs = points.map((point) => (monthIndex(point.period) ?? base) - base);
  const zs = points.map((point) => Math.log1p(point.value));
  const n = points.length;
  const meanX = xs.reduce((sum, value) => sum + value, 0) / n;
  const meanZ = zs.reduce((sum, value) => sum + value, 0) / n;
  let numerator = 0;
  let denominator = 0;
  for (let i = 0; i < n; i += 1) {
    const dx = xs[i] - meanX;
    numerator += dx * (zs[i] - meanZ);
    denominator += dx * dx;
  }
  const slope = denominator > 0 ? numerator / denominator : 0;
  const intercept = meanZ - slope * meanX;
  const lastX = xs[xs.length - 1];
  const fitted = xs.map((x) => Math.expm1(Math.max(0, intercept + slope * x)));
  return { slope, meanX, meanZ, lastX, fitted };
}

function dampedStepSum(steps: number, phi = 0.7): number {
  let sum = 0;
  let weight = 1;
  for (let k = 1; k <= steps; k += 1) {
    weight *= phi;
    sum += weight;
  }
  return sum;
}

function projectValue(fit: ReturnType<typeof fitWindow>, steps: number): number | null {
  const logForecast = fit.meanZ + fit.slope * (fit.lastX - fit.meanX) + fit.slope * dampedStepSum(steps);
  const value = Math.expm1(Math.max(0, logForecast));
  return Number.isFinite(value) && value >= 0 ? value : null;
}

export function forecastOpenrank(metrics: RepoMetric[] | null | undefined, horizonMonths = 6): { forecast: ForecastInfo | null; reason: string | null } {
  const all = sortMetrics(metrics)
    .map((row) => ({ period: row.period, value: toFinite(row.openrank) }))
    .filter((item): item is { period: string; value: number } => item.value !== null && item.value >= 0)
    .slice()
    .sort((a, b) => a.period.localeCompare(b.period));
  if (all.length === 0) return { forecast: null, reason: 'missing_series' };
  if (all.length < 3) return { forecast: null, reason: 'too_few_points' };
  const windowPoints = all.slice(-12);
  const fit = fitWindow(windowPoints);
  const lastPoint = windowPoints[windowPoints.length - 1];
  const points = [];
  for (let step = 1; step <= horizonMonths; step += 1) {
    const projected = projectValue(fit, step);
    const month = addMonths(lastPoint.period, step);
    if (projected === null || !month) return { forecast: null, reason: 'model_error' };
    points.push({ month, openrank: roundTo(projected, 2) });
  }
  const sourceValue = roundTo(lastPoint.value, 2);
  const finalValue = points[points.length - 1].openrank;
  let changePct: number | null = null;
  if (lastPoint.value > 0) changePct = roundTo(((finalValue - lastPoint.value) / lastPoint.value) * 100, 1);
  else if (finalValue === 0) changePct = 0;
  const direction: ForecastInfo['direction'] =
    changePct !== null
      ? changePct >= 3
        ? 'rising'
        : changePct <= -3
          ? 'falling'
          : 'stable'
      : finalValue > lastPoint.value + 0.005
        ? 'rising'
        : finalValue < lastPoint.value - 0.005
          ? 'falling'
          : 'stable';
  const errors: number[] = [];
  if (all.length >= 4) {
    const start = Math.max(3, all.length - 8);
    for (let i = start; i < all.length; i += 1) {
      const train = all.slice(Math.max(0, i - 12), i);
      if (train.length < 3) continue;
      const subFit = fitWindow(train);
      const gap = Math.max(1, (monthIndex(all[i].period) ?? 0) - (monthIndex(train[train.length - 1].period) ?? 0));
      const predicted = projectValue(subFit, gap);
      if (predicted === null || all[i].value <= 0) continue;
      errors.push((Math.abs(predicted - all[i].value) / all[i].value) * 100);
    }
  }
  const backtestMape = errors.length ? roundTo(errors.reduce((sum, v) => sum + v, 0) / errors.length, 1) : null;
  const squared = windowPoints.map((point, index) => {
    const denom = Math.max(point.value, 1);
    const error = (point.value - fit.fitted[index]) / denom;
    return error * error;
  });
  const volatilityPct = roundTo(Math.sqrt(squared.reduce((sum, v) => sum + v, 0) / squared.length) * 100, 1);
  const lengthScore = windowPoints.length >= 9 ? 2 : windowPoints.length >= 6 ? 1 : 0;
  const mapeScore = backtestMape === null ? 0 : backtestMape <= 15 ? 2 : backtestMape <= 30 ? 1 : 0;
  const volScore = volatilityPct <= 10 ? 2 : volatilityPct <= 25 ? 1 : 0;
  const total = lengthScore + mapeScore + volScore;
  const confidence: ConfidenceKey = total >= 5 ? 'high' : total >= 3 ? 'medium' : 'low';
  const bandBase = Math.max(volatilityPct, backtestMape ?? 0, 5);
  const bandPct = roundTo(Math.min(80, Math.max(10, 1.28 * bandBase * Math.sqrt(horizonMonths / 6))), 1);
  return {
    forecast: {
      horizonMonths,
      method: 'damped-log-linear-trend',
      sourcePeriod: lastPoint.period,
      sourceValue,
      points,
      direction,
      changePct,
      confidence,
      backtestMape,
      backtestPoints: errors.length,
      volatilityPct,
      bandPct,
    },
    reason: null,
  };
}

// ---------------------------------------------------------------------------
// OpenDigger fetch + cache + orchestration
// ---------------------------------------------------------------------------

async function fetchWithTimeout(
  fetchImpl: FetchLike,
  url: string,
  timeoutMs: number,
  outerSignal?: AbortSignal,
): Promise<Response> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  const onAbort = () => controller.abort();
  if (outerSignal) {
    if (outerSignal.aborted) controller.abort();
    else outerSignal.addEventListener('abort', onAbort, { once: true });
  }
  try {
    const response = await fetchImpl(url, { signal: controller.signal, headers: { Accept: 'application/json' } });
    if (!response.ok) {
      const error = new Error(`HTTP ${response.status}`);
      (error as Error & { status?: number }).status = response.status;
      throw error;
    }
    return response;
  } finally {
    clearTimeout(timer);
    outerSignal?.removeEventListener('abort', onAbort);
  }
}

export interface OpenDiggerResult {
  metrics: RepoMetric[];
  status: 'ok' | 'partial' | 'unavailable';
  succeeded: number;
  notFound: number;
  failed: number;
  message: string;
}

export async function fetchOpenDiggerMetrics(
  owner: string,
  repo: string,
  options: { fetchImpl?: FetchLike; signal?: AbortSignal; timeoutMs?: number } = {},
): Promise<OpenDiggerResult> {
  const fetchImpl = options.fetchImpl ?? fetch;
  const timeoutMs = options.timeoutMs ?? OPENDIGGER_TIMEOUT_MS;
  const fields = Object.keys(OPENDIGGER_ENDPOINTS);
  let succeeded = 0;
  let notFound = 0;
  let failed = 0;
  const results = await Promise.all(
    fields.map(async (field) => {
      const endpoint = OPENDIGGER_ENDPOINTS[field];
      const url = `${OPENDIGGER_BASE}/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}/${endpoint}.json`;
      try {
        const response = await fetchWithTimeout(fetchImpl, url, timeoutMs, options.signal);
        const raw: unknown = await response.json();
        const map = extractMetricMap(field, raw);
        if (Object.keys(map).length > 0) succeeded += 1;
        else notFound += 1;
        return [field, map] as const;
      } catch (error) {
        const status = (error as { status?: number })?.status;
        if (status === 404) notFound += 1;
        else failed += 1;
        return [field, {}] as const;
      }
    }),
  );
  const maps: Record<string, Record<string, number>> = {};
  for (const [field, map] of results) maps[field] = map;
  const metrics = buildMultiMetricSeries(maps, 12);
  const anyData = metrics.some((row) => METRIC_FIELDS.some((field) => row[field] !== null));
  const status: OpenDiggerResult['status'] = !anyData
    ? 'unavailable'
    : failed > 0 || notFound > 0
      ? 'partial'
      : 'ok';
  const message = !anyData
    ? 'OpenDigger 历史指标暂不可用（可能尚未收录该仓库，或公共 OSS 接口 404 / CORS / 网络不可达），已切换为 GitHub 实时活性诊断模式。'
    : status === 'partial'
      ? `OpenDigger 部分指标不可用（成功 ${succeeded}/10，404=${notFound}，异常=${failed}），已按可用指标降级计算。`
      : 'OpenDigger 10 项历史指标已加载。';
  return { metrics, status, succeeded, notFound, failed, message };
}

export interface LiveRepoResult {
  repo: Repo;
  mode: 'full' | 'live-only';
  opendiggerStatus: 'ok' | 'partial' | 'unavailable';
  opendiggerMessage: string;
  cached: boolean;
  cachedAt: string;
}

interface LiveRepoCacheEntry {
  version: 1;
  cachedAt: string;
  result: LiveRepoResult;
}

function liveCacheKey(fullName: string): string {
  return `${LIVE_REPO_CACHE_PREFIX}${fullName.trim().toLowerCase()}`;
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
    const parsed = JSON.parse(raw) as Partial<LiveRepoCacheEntry>;
    if (parsed.version !== 1 || typeof parsed.cachedAt !== 'string' || !parsed.result) return null;
    const cachedMs = Date.parse(parsed.cachedAt);
    if (!Number.isFinite(cachedMs)) return null;
    const ageMs = Math.max(0, now - cachedMs);
    return { result: { ...(parsed.result as LiveRepoResult), cached: true }, fresh: ageMs < LIVE_REPO_CACHE_TTL_MS, ageMs };
  } catch {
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
      cachedAt: new Date(now).toISOString(),
      result: { ...result, cached: false },
    };
    storage.setItem(liveCacheKey(fullName), JSON.stringify(entry));
  } catch {
    // localStorage quota/unavailable: keep the in-memory result only.
  }
}

function buildRuleReviewText(repo: {
  full_name: string;
  language: string | null;
  stars: number | null;
  openrank: number | null;
  period: string | null;
}): string {
  const facts: string[] = [];
  if (repo.language) facts.push(`主要语言 ${repo.language}`);
  if (repo.openrank !== null) facts.push(`OpenRank ${repo.openrank.toFixed(2)}${repo.period ? `（${repo.period}）` : ''}`);
  else facts.push('OpenRank 暂缺');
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
  const lookupName = `${owner}/${repo}`;
  const now = options.now ?? Date.now;
  const storage = options.storage;
  const cached = readLiveRepoCache(storage, lookupName, now());
  if (cached?.fresh) return cached.result;

  const github = await fetchGithubRepoLive(owner, repo, {
    token: options.token,
    fetchImpl: options.fetchImpl,
    signal: options.signal,
    now: options.now,
  });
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
  const openDigger = await fetchOpenDiggerMetrics(canonicalOwner || owner, canonicalRepo || repo, {
    fetchImpl: options.fetchImpl,
    signal: options.signal,
    timeoutMs: options.opendiggerTimeoutMs,
  });

  const metrics = openDigger.metrics;
  const latestOpenrank = [...metrics].reverse().find((row) => typeof row.openrank === 'number' && Number.isFinite(row.openrank));
  const openrank = latestOpenrank?.openrank ?? null;
  const period = latestOpenrank?.period ?? [...metrics].reverse().find((row) => METRIC_FIELDS.some((field) => row[field] !== null))?.period ?? null;
  const forecastResult = forecastOpenrank(metrics);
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
      },
    ];
    const statusText =
      live.liveActivity?.status === 'archived'
        ? '仓库已归档/禁用'
        : live.liveActivity?.daysSincePush !== null && live.liveActivity?.daysSincePush !== undefined
          ? `距最近推送 ${live.liveActivity.daysSincePush} 天`
          : '推送时间未知';
    health = {
      score: null,
      rawScore: null,
      historicalScore: null,
      verdict: 'insufficient',
      verdictLabel: VERDICT_LABELS.insufficient,
      confidence: 'insufficient',
      dataCoverage: 0,
      dimensions: { activity: null, community: null, growth: null, sustainability: null, influence: null },
      flags: liveDiagnosticFlags,
      summary: `GitHub 实时活性诊断模式：${statusText}，活跃分 ${live.liveActivity?.activityScore ?? '—'}/100。OpenDigger 历史指标暂不可用，因此不计算五维健康分，请结合实时信号、Issue 与项目文档判断。`,
      liveActivity: live.liveActivity,
      liveGuardrail: null,
    };
  } else {
    health = computeClientHealth(metrics, live, normalized.stars, {
      meta: options.meta ?? null,
      latestCatalogPeriod: options.meta?.latestPeriod ?? null,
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
    createdAt: normalized.createdAt ?? live.createdAt,
    pushedAt: normalized.pushedAt ?? live.pushedAt,
    addedAt: null,
    metrics,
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
    reviewSource: 'rule',
  };

  const result: LiveRepoResult = {
    repo: resultRepo,
    mode: liveOnly ? 'live-only' : 'full',
    opendiggerStatus: openDigger.status,
    opendiggerMessage: openDigger.message,
    cached: false,
    cachedAt: fetchedAt,
  };
  writeLiveRepoCache(storage, lookupName, result, now());
  if (fullName.toLowerCase() !== lookupName.toLowerCase()) {
    writeLiveRepoCache(storage, fullName, result, now());
  }
  return result;
}
