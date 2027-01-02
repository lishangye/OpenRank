import type { LiveActivity, LiveActivityStatus, LiveInfo, LiveSummary } from '../types';
import {
  LIVE_ACTIVE_DAYS,
  LIVE_HALF_YEAR_DAYS,
    LIVE_STALE_DAYS,
  liveDayDiff,
} from '../../scripts/lib/live.mjs';
import { LIVE_GUARDRAIL_THRESHOLDS as GUARDRAILS } from '../../scripts/lib/health.mjs';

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
  detailEn: string;
}

export const LIVE_ACTIVITY_STATUS_LABELS: Record<LiveActivityStatus, string> = {
  active: '近 90 天活跃',
  quiet: '近期安静',
  stale: '停更警告',
  archived: '已归档',
  unknown: '状态未知',
};

export const LIVE_ACTIVITY_STATUS_LABELS_EN: Record<LiveActivityStatus, string> = {
  active: 'Active in last 90 days',
  quiet: 'Recently quiet',
  stale: 'Inactivity warning',
  archived: 'Archived',
  unknown: 'Status unknown',
};

export function daysBetweenIso(laterIso: string, earlierIso: string): number | null {
  return liveDayDiff(laterIso, earlierIso);
}

function validFetchedDate(live: LiveInfo | LiveSummary | null | undefined): string | null {
  if (!live || !('fetchedAt' in live) || typeof live.fetchedAt !== 'string') return null;
  const value = live.fetchedAt.trim();
  if (!value || !Number.isFinite(Date.parse(value))) return null;
  const date = value.slice(0, 10);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) return null;
  const parsed = new Date(`${date}T00:00:00.000Z`);
  if (Number.isNaN(parsed.getTime()) || parsed.toISOString().slice(0, 10) !== date) return null;
  return date;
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
  const fetchedDate = validFetchedDate(live);
  const fetchedNoteZh = fetchedDate ? `${fetchedDate} 抓取，` : '';
  const fetchedNoteEn = fetchedDate ? `fetched ${fetchedDate}, ` : '';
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
      detail: `GitHub 实时信号：仓库已归档（${fetchedNoteZh}实时护栏封顶为需谨慎 ≤${GUARDRAILS.archived.capScore} 分）`,
      detailEn: `GitHub live signal: repository is archived (${fetchedNoteEn}live guardrail caps score at Caution ≤${GUARDRAILS.archived.capScore})`,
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
      detail: `GitHub 实时信号：仓库已禁用（${fetchedNoteZh}实时护栏封顶为需谨慎 ≤${GUARDRAILS.disabled.capScore} 分）`,
      detailEn: `GitHub live signal: repository is disabled (${fetchedNoteEn}live guardrail caps score at Caution ≤${GUARDRAILS.disabled.capScore})`,
    };
  }
  if (days === null) {
    if (!activity || activity.status === 'unknown') return null;
    return {
      key: activity.status,
      status: activity.status,
      labelZh: LIVE_ACTIVITY_STATUS_LABELS[activity.status],
      labelEn: LIVE_ACTIVITY_STATUS_LABELS_EN[activity.status],
      tone: activity.status === 'active' ? 'ok' : activity.status === 'quiet' ? 'quiet' : 'warn',
      daysSincePush: null,
      activityScore,
      detail: `GitHub 实时活跃状态：${LIVE_ACTIVITY_STATUS_LABELS[activity.status]}`,
      detailEn: `GitHub live activity status: ${LIVE_ACTIVITY_STATUS_LABELS_EN[activity.status]}`,
    };
  }
  const pushSummary = pushedDate
    ? `最近推送于 ${pushedDate}，距实时抓取 ${days} 天`
    : `距最近推送 ${days} 天`;
  const pushSummaryEn = pushedDate
    ? `last pushed ${pushedDate}, ${days} days before the live fetch`
    : `${days} days since last push`;
  if (days >= LIVE_STALE_DAYS) {
    return {
      key: 'stale',
      status: 'stale',
      labelZh: '停更警告',
      labelEn: 'Inactive >1y',
      tone: 'risk',
      daysSincePush: days,
      activityScore,
      detail: `${pushSummary}（≥${LIVE_STALE_DAYS} 天未推送，实时护栏封顶为需谨慎 ≤${GUARDRAILS.inactive365d.capScore} 分）`,
      detailEn: `${pushSummaryEn} (no push for ≥${LIVE_STALE_DAYS} days, live guardrail caps score at Caution ≤${GUARDRAILS.inactive365d.capScore})`,
    };
  }
  if (days >= LIVE_HALF_YEAR_DAYS) {
    return {
      key: 'stale',
      status: 'stale',
      labelZh: '停更警告',
      labelEn: 'Stale 180d+',
      tone: 'warn',
      daysSincePush: days,
      activityScore,
      detail: `${pushSummary}（≥${LIVE_HALF_YEAR_DAYS} 天未推送，实时护栏封顶为一般 ≤${GUARDRAILS.stale180d.capScore} 分）`,
      detailEn: `${pushSummaryEn} (no push for ≥${LIVE_HALF_YEAR_DAYS} days, live guardrail caps score at Fair ≤${GUARDRAILS.stale180d.capScore})`,
    };
  }
  if (days > LIVE_ACTIVE_DAYS) {
    return {
      key: 'quiet',
      status: 'quiet',
      labelZh: '近期安静',
      labelEn: 'Quiet (91-179d)',
      tone: 'quiet',
      daysSincePush: days,
      activityScore,
      detail: `${pushSummary}（${LIVE_ACTIVE_DAYS + 1}–${LIVE_HALF_YEAR_DAYS - 1} 天未推送）`,
      detailEn: `${pushSummaryEn} (no push for ${LIVE_ACTIVE_DAYS + 1}–${LIVE_HALF_YEAR_DAYS - 1} days)`,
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
    detail: `${pushSummary}（近 ${LIVE_ACTIVE_DAYS} 天活跃）`,
    detailEn: `${pushSummaryEn} (active in the last ${LIVE_ACTIVE_DAYS} days)`,
  };
}

export function liveRiskCount(live: LiveInfo | LiveSummary | null | undefined): number {
  if (!live || !Array.isArray(live.flags)) return 0;
  return live.flags.filter((flag) => flag.severity === 'risk' || flag.severity === 'warn').length;
}
