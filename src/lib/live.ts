import type { LiveInfo } from '../types';

export type LiveStatusKey = 'archived' | 'disabled' | 'inactive' | 'stale' | 'active';

export interface LiveStatus {
  key: LiveStatusKey;
  labelZh: string;
  labelEn: string;
  tone: 'risk' | 'warn' | 'ok';
  detail: string;
}

const DAY_MS = 86_400_000;

export function daysBetweenIso(laterIso: string, earlierIso: string): number | null {
  const later = Date.parse(laterIso);
  const earlier = Date.parse(earlierIso);
  if (!Number.isFinite(later) || !Number.isFinite(earlier)) return null;
  return Math.max(0, Math.floor((later - earlier) / DAY_MS));
}

/**
 * Small, non-noisy live status badge derived from live GitHub metadata.
 * Uses live.fetchedAt as the reference time so cached snapshots stay honest.
 */
export function getLiveStatus(live: LiveInfo | null | undefined): LiveStatus | null {
  if (!live) return null;
  const fetchedAt = live.fetchedAt;
  if (live.archived) {
    return {
      key: 'archived',
      labelZh: '已归档',
      labelEn: 'Archived',
      tone: 'risk',
      detail: `GitHub 实时信号：仓库已归档（${fetchedAt.slice(0, 10)} 抓取）`,
    };
  }
  if (live.disabled) {
    return {
      key: 'disabled',
      labelZh: '已禁用',
      labelEn: 'Disabled',
      tone: 'risk',
      detail: `GitHub 实时信号：仓库已禁用（${fetchedAt.slice(0, 10)} 抓取）`,
    };
  }
  const days = live.pushedAt ? daysBetweenIso(fetchedAt, live.pushedAt) : null;
  if (days === null) return null;
  if (days >= 365) {
    return {
      key: 'inactive',
      labelZh: '停更 >1 年',
      labelEn: 'Inactive >1y',
      tone: 'risk',
      detail: `最近推送于 ${live.pushedAt?.slice(0, 10)}，距实时抓取 ${days} 天`,
    };
  }
  if (days >= 180) {
    return {
      key: 'stale',
      labelZh: '半年未更新',
      labelEn: 'No push 180d+',
      tone: 'warn',
      detail: `最近推送于 ${live.pushedAt?.slice(0, 10)}，距实时抓取 ${days} 天`,
    };
  }
  if (days <= 90) {
    return {
      key: 'active',
      labelZh: '最近活跃',
      labelEn: 'Recently active',
      tone: 'ok',
      detail: `最近推送于 ${live.pushedAt?.slice(0, 10)}，距实时抓取 ${days} 天`,
    };
  }
  return null;
}

export function liveRiskCount(live: LiveInfo | null | undefined): number {
  if (!live || !Array.isArray(live.flags)) return 0;
  return live.flags.filter((flag) => flag.severity === 'risk' || flag.severity === 'warn').length;
}
