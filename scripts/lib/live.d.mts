import type {
  LiveActivity,
  LiveInfo,
  RepoMetric,
  RiskFlag,
  RiskSeverity,
} from '../../src/types';

export const MAX_LIVE_TOPICS: number;
export const LIVE_ACTIVE_DAYS: number;
export const LIVE_HALF_YEAR_DAYS: number;
export const LIVE_STALE_DAYS: number;
export const LIVE_RELEASE_GAP_DAYS: number;
export const LIVE_RELEASE_STATUSES: string[];
export const ALLOWED_LIVE_SEVERITIES: RiskSeverity[];
export const LIVE_ACTIVITY_STATUSES: string[];

export function computeLiveActivity(
  live: Partial<LiveInfo> | Record<string, unknown> | null | undefined,
): LiveActivity;
export function validateLiveActivity(
  activity: unknown,
  add: (message: string) => void,
  prefix?: string,
): void;
export function buildLiveFlags(
  live: Partial<LiveInfo> | Record<string, unknown> | null | undefined,
): RiskFlag[];
export function normalizeLiveMetadata(
  repoData: Record<string, unknown> | null | undefined,
  releaseData?: unknown,
  options?: { fetchedAt?: string; releaseStatus?: 'ok' | 'none' | 'not_checked' },
): LiveInfo;
export function validateLive(
  live: unknown,
  add: (message: string) => void,
): void;
export function liveDayDiff(laterIso: string, earlierIso: string): number | null;

export type { RepoMetric };
