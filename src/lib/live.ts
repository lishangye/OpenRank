import type { LiveActivity, LiveActivityStatus, LiveInfo, LiveSummary } from '../types';

export type LiveStatusKey = 'archived' | 'disabled' | 'stale' | 'quiet' | 'active';
export type LiveStatusTone = 'risk' | 'warn' | 'quiet' | 'ok';

export interface LiveStatus {
  key: LiveStatusKey;
  status: LiveActivityStatus;
  labelZh: string;
  labelEn: string;
  tone: LiveStatusTone;
  daysSincePush: number | null;
  activityScore: number | null;
  detail: string;
}

export const LIVE_ACTIVITY_STATUS_LABELS: Record<LiveActivityStatus, string> = {
  active: '近 90 天活跃',
  quiet: '近期安静',
  stale: '停更警告',
  archived: '已归档',
  unknown: '状态未知',
};

const DAY_MS = 86_400_000;

export function daysBetweenIso(laterIso: string, earlierIso: string): number | null {
  const later = Date.parse(laterIso);
  const earlier = Date.parse(earlierIso);
  if (!Number.isFinite(later) || !Number.isFinite(earlier)) return null;
  return Math.max(0, Math.floor((later - earlier) / DAY_MS));
}

/**
 * Live GitHub activity badge derived from repo.live / liveActivity.
 * Uses live.fetchedAt as the reference time so cached snapshots stay honest.
 */
export function getLiveStatus(
  live: LiveInfo | LiveSummary | null | undefined,
  liveActivity?: LiveActivity | null,
): LiveStatus | null {
  const activity = liveActivity ?? live?.liveActivity ?? null;
  if (!live && !activity) return null;
  const fetchedDate = live && 'fetchedAt' in live && live.fetchedAt ? live.fetchedAt.slice(0, 10) : '—';
  const pushedDate = live?.pushedAt ? live.pushedAt.slice(0, 10) : null;
  const days =
    activity?.daysSincePush !== undefined && activity?.daysSincePush !== null
      ? activity.daysSincePush
      : live?.pushedAt && live && 'fetchedAt' in live && live.fetchedAt
        ? daysBetweenIso(live.fetchedAt, live.pushedAt)
        : null;
  const activityScore = activity?.activityScore ?? null;

  if (live?.archived || (activity?.status === 'archived' && !live?.disabled)) {
    return {
      key: 'archived',
      status: 'archived',
      labelZh: '已归档',
      labelEn: 'Archived',
      tone: 'risk',
      daysSincePush: days,
      activityScore: activityScore ?? 0,
      detail: `GitHub 实时信号：仓库已归档（${fetchedDate} 抓取，实时护栏封顶为需谨慎 ≤39 分）`,
    };
  }
  if (live?.disabled) {
    return {
      key: 'disabled',
      status: 'archived',
      labelZh: '已禁用',
      labelEn: 'Disabled',
      tone: 'risk',
      daysSincePush: days,
      activityScore: activityScore ?? 0,
      detail: `GitHub 实时信号：仓库已禁用（${fetchedDate} 抓取，实时护栏封顶为需谨慎 ≤39 分）`,
    };
  }
  if (days === null) {
    if (!activity || activity.status === 'unknown') return null;
    return {
      key: activity.status,
      status: activity.status,
      labelZh: LIVE_ACTIVITY_STATUS_LABELS[activity.status],
      labelEn: activity.status,
      tone: activity.status === 'active' ? 'ok' : activity.status === 'quiet' ? 'quiet' : 'warn',
      daysSincePush: null,
      activityScore,
      detail: `GitHub 实时活跃状态：${LIVE_ACTIVITY_STATUS_LABELS[activity.status]}`,
    };
  }
  const pushSummary = pushedDate
    ? `最近推送于 ${pushedDate}，距实时抓取 ${days} 天`
    : `距最近推送 ${days} 天`;
  if (days >= 365) {
    return {
      key: 'stale',
      status: 'stale',
      labelZh: '停更警告',
      labelEn: 'Inactive >1y',
      tone: 'risk',
      daysSincePush: days,
      activityScore,
      detail: `${pushSummary}（≥365 天未推送，实时护栏封顶为需谨慎 ≤45 分）`,
    };
  }
  if (days >= 180) {
    return {
      key: 'stale',
      status: 'stale',
      labelZh: '停更警告',
      labelEn: 'Stale 180d+',
      tone: 'warn',
      daysSincePush: days,
      activityScore,
      detail: `${pushSummary}（≥180 天未推送，实时护栏封顶为一般 ≤62 分）`,
    };
  }
  if (days >= 91) {
    return {
      key: 'quiet',
      status: 'quiet',
      labelZh: '近期安静',
      labelEn: 'Quiet (91-179d)',
      tone: 'quiet',
      daysSincePush: days,
      activityScore,
      detail: `${pushSummary}（91–179 天未推送）`,
    };
  }
  return {
    key: 'active',
    status: 'active',
    labelZh: '近 90 天活跃',
    labelEn: 'Active (<=90d)',
    tone: 'ok',
    daysSincePush: days,
    activityScore,
    detail: `${pushSummary}（近 90 天活跃）`,
  };
}

export function liveRiskCount(live: LiveInfo | LiveSummary | null | undefined): number {
  if (!live || !Array.isArray(live.flags)) return 0;
  return live.flags.filter((flag) => flag.severity === 'risk' || flag.severity === 'warn').length;
}
