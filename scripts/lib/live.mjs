/**
 * Pure helpers for live GitHub metadata, live activity summaries, and live risk flags.
 * No Node/network dependencies — safe to import from sync scripts and tests.
 *
 * Live metadata is fetched at most 1–2 REST calls per repo (repo + latest
 * release) and stored separately from OpenDigger monthly metrics under
 * repo.live. Live activity signals drive transparent live guardrails in
 * Health Model v1.1 while preserving the historical OpenDigger score.
 */

export const MAX_LIVE_TOPICS = 8;
export const LIVE_ACTIVE_DAYS = 90;
export const LIVE_HALF_YEAR_DAYS = 180;
export const LIVE_STALE_DAYS = 365;
export const LIVE_RELEASE_GAP_DAYS = 365;
export const LIVE_RELEASE_STATUSES = ['ok', 'none', 'not_checked'];
export const ALLOWED_LIVE_SEVERITIES = ['info', 'warn', 'risk'];
export const LIVE_ACTIVITY_STATUSES = ['active', 'quiet', 'stale', 'archived', 'unknown'];

const DAY_MS = 86_400_000;

function cleanText(value) {
  if (typeof value !== 'string') return null;
  const trimmed = value.replace(/\s+/g, ' ').trim();
  return trimmed || null;
}

function toIsoOrNull(value) {
  if (typeof value !== 'string' || !value.trim()) return null;
  const time = Date.parse(value);
  return Number.isFinite(time) ? new Date(time).toISOString() : null;
}

function nonNegativeIntOrNull(value) {
  if (typeof value !== 'number' || !Number.isFinite(value) || value < 0) return null;
  return Math.round(value);
}

function dayDiff(laterIso, earlierIso) {
  const later = Date.parse(laterIso);
  const earlier = Date.parse(earlierIso);
  if (!Number.isFinite(later) || !Number.isFinite(earlier)) return null;
  return Math.max(0, Math.floor((later - earlier) / DAY_MS));
}

function normalizeLicense(license) {
  if (!license || typeof license !== 'object') return null;
  const spdx = cleanText(license.spdx_id);
  if (spdx && spdx !== 'NOASSERTION') return spdx;
  return cleanText(license.name) ?? cleanText(license.key);
}

function piecewiseLinear(value, knots) {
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

const PUSH_RECENCY_KNOTS = [
  [0, 60],
  [7, 60],
  [30, 54],
  [90, 42],
  [179, 24],
  [365, 8],
  [730, 0],
];

const RELEASE_RECENCY_KNOTS = [
  [0, 20],
  [90, 20],
  [180, 14],
  [365, 6],
  [730, 0],
];

/**
 * Compute a transparent live GitHub activity summary from repo.live:
 * - status: 'active' (<=90d), 'quiet' (91-179d), 'stale' (>=180d),
 *   'archived' (archived or disabled), 'unknown' (missing live or push timestamp)
 * - activityScore (0-100): non-archived baseline (20) + push recency (60) + release recency (20, neutral 10 if no release)
 */
export function computeLiveActivity(live) {
  if (!live || typeof live !== 'object') {
    return {
      status: 'unknown',
      daysSincePush: null,
      daysSinceRelease: null,
      activityScore: null,
    };
  }
  const fetchedAt = toIsoOrNull(live.fetchedAt);
  const daysSincePush =
    fetchedAt && live.pushedAt ? dayDiff(fetchedAt, live.pushedAt) : null;
  const daysSinceRelease =
    fetchedAt &&
    live.releaseStatus === 'ok' &&
    live.latestRelease?.publishedAt
      ? dayDiff(fetchedAt, live.latestRelease.publishedAt)
      : null;

  if (live.archived || live.disabled) {
    return {
      status: 'archived',
      daysSincePush,
      daysSinceRelease,
      activityScore: 0,
    };
  }
  if (daysSincePush === null) {
    return {
      status: 'unknown',
      daysSincePush: null,
      daysSinceRelease,
      activityScore: null,
    };
  }

  let status;
  if (daysSincePush <= LIVE_ACTIVE_DAYS) status = 'active';
  else if (daysSincePush < LIVE_HALF_YEAR_DAYS) status = 'quiet';
  else status = 'stale';

  const basePoints = 20;
  const pushPoints = piecewiseLinear(daysSincePush, PUSH_RECENCY_KNOTS);
  const releasePoints =
    daysSinceRelease !== null
      ? piecewiseLinear(daysSinceRelease, RELEASE_RECENCY_KNOTS)
      : 10;
  const activityScore = Math.max(
    0,
    Math.min(100, Math.round(basePoints + pushPoints + releasePoints)),
  );

  return {
    status,
    daysSincePush,
    daysSinceRelease,
    activityScore,
  };
}

export function validateLiveActivity(activity, add, prefix = 'liveActivity') {
  if (!activity || typeof activity !== 'object' || Array.isArray(activity)) {
    add(`${prefix} must be an object`);
    return;
  }
  if (!LIVE_ACTIVITY_STATUSES.includes(activity.status)) {
    add(`${prefix}.status must be one of ${LIVE_ACTIVITY_STATUSES.join('/')}`);
  }
  for (const field of ['daysSincePush', 'daysSinceRelease']) {
    const value = activity[field];
    if (
      value !== null &&
      (typeof value !== 'number' || !Number.isInteger(value) || value < 0)
    ) {
      add(`${prefix}.${field} must be a non-negative integer or null`);
    }
  }
  if (
    activity.activityScore !== null &&
    (typeof activity.activityScore !== 'number' ||
      !Number.isFinite(activity.activityScore) ||
      activity.activityScore < 0 ||
      activity.activityScore > 100)
  ) {
    add(`${prefix}.activityScore must be a number in [0, 100] or null`);
  }
}

export function buildLiveFlags(live) {
  const flags = [];
  if (!live || typeof live !== 'object') return flags;
  const add = (id, severity, label_zh, label_en, evidence, evidence_en) => {
    const flag = { id, severity, label_zh, label_en, evidence };
    if (evidence_en) flag.evidence_en = evidence_en;
    flags.push(flag);
  };
  const fetchedAt = toIsoOrNull(live.fetchedAt) ?? new Date().toISOString();
  const fetchedDate = fetchedAt.slice(0, 10);

  if (live.archived) {
    add(
      'live-archived',
      'risk',
      '实时信号：仓库已归档',
      'Live signal: repository is archived',
      `GitHub 实时元数据（${fetchedDate} 抓取）显示仓库已归档（archived=true），通常不再接受新维护。`,
      `Live GitHub metadata (fetched ${fetchedDate}) reports the repository is archived (archived=true); it usually no longer receives maintenance.`,
    );
  }
  if (live.disabled) {
    add(
      'live-disabled',
      'risk',
      '实时信号：仓库已禁用',
      'Live signal: repository is disabled',
      `GitHub 实时元数据（${fetchedDate} 抓取）显示仓库已被禁用（disabled=true）。`,
      `Live GitHub metadata (fetched ${fetchedDate}) reports the repository is disabled (disabled=true).`,
    );
  }

  const pushedDays = live.pushedAt ? dayDiff(fetchedAt, live.pushedAt) : null;
  if (pushedDays !== null && pushedDays >= LIVE_STALE_DAYS) {
    add(
      'live-inactive',
      'risk',
      '实时信号：超过 1 年未推送',
      'Live signal: no push for over a year',
      `GitHub 最近推送于 ${live.pushedAt.slice(0, 10)}，距实时抓取（${fetchedDate}）已 ${pushedDays} 天（≥${LIVE_STALE_DAYS} 天未推送）。`,
      `Latest GitHub push was ${live.pushedAt.slice(0, 10)}, ${pushedDays} days before the live fetch (${fetchedDate}) (≥${LIVE_STALE_DAYS} days without push).`,
    );
  } else if (pushedDays !== null && pushedDays >= LIVE_HALF_YEAR_DAYS) {
    add(
      'live-stale-push',
      'warn',
      '实时信号：超过 180 天未推送',
      'Live signal: no push for over 180 days',
      `GitHub 最近推送于 ${live.pushedAt.slice(0, 10)}，距实时抓取（${fetchedDate}）已 ${pushedDays} 天（≥${LIVE_HALF_YEAR_DAYS} 天未推送）。`,
      `Latest GitHub push was ${live.pushedAt.slice(0, 10)}, ${pushedDays} days before the live fetch (${fetchedDate}) (≥${LIVE_HALF_YEAR_DAYS} days without push).`,
    );
  }

  if (live.releaseStatus === 'ok' && live.latestRelease?.publishedAt) {
    const releaseDays = dayDiff(fetchedAt, live.latestRelease.publishedAt);
    if (releaseDays !== null && releaseDays >= LIVE_RELEASE_GAP_DAYS) {
      add(
        'live-release-gap',
        'info',
        '实时信号：最新 Release 超过 365 天',
        'Live signal: latest release is older than 365 days',
        `最新 GitHub Release ${live.latestRelease.tag} 发布于 ${live.latestRelease.publishedAt.slice(0, 10)}，距实时抓取（${fetchedDate}）已 ${releaseDays} 天；若项目通过其他渠道分发可忽略。`,
        `Latest GitHub Release ${live.latestRelease.tag} was published on ${live.latestRelease.publishedAt.slice(0, 10)}, ${releaseDays} days before the live fetch (${fetchedDate}); ignore this if releases are distributed elsewhere.`,
      );
    }
  } else if (live.releaseStatus === 'none') {
    add(
      'live-no-release',
      'info',
      '实时信号：未发现 GitHub Release',
      'Live signal: no GitHub release found',
      'GitHub Releases API 未返回已发布的 Release（项目可能通过 tag、包管理器或源码分发，不代表停止维护）。',
      'The GitHub Releases API returned no published release (the project may distribute via tags, package managers or source code; this does not mean maintenance stopped).',
    );
  }

  const order = { risk: 0, warn: 1, info: 2 };
  flags.sort((a, b) => order[a.severity] - order[b.severity] || a.id.localeCompare(b.id));
  return flags;
}

/**
 * Normalize GitHub REST `/repos/:owner/:repo` and optional
 * `/repos/:owner/:repo/releases/latest` payloads into the compact live object.
 */
export function normalizeLiveMetadata(
  repoData,
  releaseData = null,
  { fetchedAt, releaseStatus = 'not_checked' } = {},
) {
  if (!repoData || typeof repoData !== 'object') throw new Error('repoData is required');
  const fetched = toIsoOrNull(fetchedAt) ?? new Date().toISOString();
  const rawRelease =
    releaseData && typeof releaseData === 'object' ? releaseData : null;
  const latestRelease =
    rawRelease && cleanText(rawRelease.tag_name)
      ? {
          tag: cleanText(rawRelease.tag_name),
          publishedAt:
            toIsoOrNull(rawRelease.published_at) ??
            toIsoOrNull(rawRelease.created_at) ??
            null,
          url: cleanText(rawRelease.html_url),
        }
      : null;
  let status;
  if (latestRelease) status = 'ok';
  else if (releaseStatus === 'none') status = 'none';
  else if (releaseStatus === 'ok') status = 'none';
  else status = 'not_checked';

  const topics = Array.isArray(repoData.topics)
    ? repoData.topics
        .map((topic) => cleanText(topic))
        .filter(Boolean)
        .slice(0, MAX_LIVE_TOPICS)
    : [];

  const live = {
    fetchedAt: fetched,
    fullName: cleanText(repoData.full_name),
    stars: nonNegativeIntOrNull(repoData.stargazers_count ?? repoData.stars),
    pushedAt: toIsoOrNull(repoData.pushed_at),
    updatedAt: toIsoOrNull(repoData.updated_at),
    createdAt: toIsoOrNull(repoData.created_at),
    archived: Boolean(repoData.archived),
    disabled: Boolean(repoData.disabled),
    forks: nonNegativeIntOrNull(repoData.forks_count ?? repoData.forks),
    openIssues: nonNegativeIntOrNull(repoData.open_issues_count),
    defaultBranch: cleanText(repoData.default_branch),
    license: normalizeLicense(repoData.license),
    topics,
    homepage: cleanText(repoData.homepage),
    releaseStatus: LIVE_RELEASE_STATUSES.includes(status) ? status : 'not_checked',
    latestRelease,
  };
  live.liveActivity = computeLiveActivity(live);
  live.flags = buildLiveFlags(live);
  return live;
}

export function validateLive(live, add) {
  if (live === null) return;
  if (!live || typeof live !== 'object' || Array.isArray(live)) {
    add('live must be an object or null');
    return;
  }
  if (typeof live.fetchedAt !== 'string' || !Number.isFinite(Date.parse(live.fetchedAt))) {
    add('live.fetchedAt must be a parseable timestamp');
  }
  for (const field of ['pushedAt', 'updatedAt', 'createdAt']) {
    const value = live[field];
    if (value !== null && (typeof value !== 'string' || !Number.isFinite(Date.parse(value)))) {
      add(`live.${field} must be a parseable date string or null`);
    }
  }
  for (const field of ['archived', 'disabled']) {
    if (typeof live[field] !== 'boolean') add(`live.${field} must be a boolean`);
  }
  if (live.fullName !== undefined && live.fullName !== null && (typeof live.fullName !== 'string' || !live.fullName.includes('/'))) {
    add('live.fullName must be an "owner/repo" string or null');
  }
  for (const field of ['stars', 'forks', 'openIssues']) {
    const value = live[field];
    if (value === undefined && field === 'stars') continue;
    if (value !== null && (typeof value !== 'number' || !Number.isFinite(value) || value < 0)) {
      add(`live.${field} must be a non-negative number or null`);
    }
  }
  for (const field of ['defaultBranch', 'license', 'homepage']) {
    const value = live[field];
    if (value !== null && (typeof value !== 'string' || !value.trim())) {
      add(`live.${field} must be a non-empty string or null`);
    }
  }
  if (!Array.isArray(live.topics) || live.topics.some((topic) => typeof topic !== 'string')) {
    add('live.topics must be an array of strings');
  } else if (live.topics.length > MAX_LIVE_TOPICS) {
    add(`live.topics must contain at most ${MAX_LIVE_TOPICS} topics`);
  }
  if (!LIVE_RELEASE_STATUSES.includes(live.releaseStatus)) {
    add(`live.releaseStatus must be one of ${LIVE_RELEASE_STATUSES.join('/')}`);
  }
  if (live.latestRelease !== null) {
    if (!live.latestRelease || typeof live.latestRelease !== 'object' || Array.isArray(live.latestRelease)) {
      add('live.latestRelease must be an object or null');
    } else {
      if (typeof live.latestRelease.tag !== 'string' || !live.latestRelease.tag.trim()) {
        add('live.latestRelease.tag must be a non-empty string');
      }
      for (const field of ['publishedAt', 'url']) {
        const value = live.latestRelease[field];
        if (value !== null && typeof value !== 'string') {
          add(`live.latestRelease.${field} must be a string or null`);
        }
      }
      if (
        live.latestRelease.publishedAt !== null &&
        !Number.isFinite(Date.parse(live.latestRelease.publishedAt))
      ) {
        add('live.latestRelease.publishedAt must be parseable or null');
      }
    }
  }
  if (live.liveActivity !== undefined) {
    validateLiveActivity(live.liveActivity, add, 'live.liveActivity');
  }
  if (!Array.isArray(live.flags)) {
    add('live.flags must be an array');
  } else {
    live.flags.forEach((flag, index) => {
      if (!flag || typeof flag !== 'object' || Array.isArray(flag)) {
        add(`live.flags[${index}] must be an object`);
        return;
      }
      if (typeof flag.id !== 'string' || !flag.id.trim()) add(`live.flags[${index}].id must be a non-empty string`);
      if (!ALLOWED_LIVE_SEVERITIES.includes(flag.severity)) {
        add(`live.flags[${index}].severity must be one of ${ALLOWED_LIVE_SEVERITIES.join('/')}`);
      }
      for (const key of ['label_zh', 'label_en', 'evidence']) {
        if (typeof flag[key] !== 'string' || !flag[key].trim()) {
          add(`live.flags[${index}].${key} must be a non-empty string`);
        }
      }
    });
  }
}

export { dayDiff as liveDayDiff };
