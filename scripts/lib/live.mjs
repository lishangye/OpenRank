/**
 * Pure helpers for live GitHub metadata and live risk flags.
 * No Node/network dependencies — safe to import from sync scripts and tests.
 *
 * Live metadata is fetched at most 1–2 REST calls per repo (repo + latest
 * release) and stored separately from OpenDigger monthly metrics under
 * repo.live. It does NOT change the health score model (keeping scores
 * comparable across snapshots); live risk flags are stored in repo.live.flags.
 */

export const MAX_LIVE_TOPICS = 8;
export const LIVE_HALF_YEAR_DAYS = 180;
export const LIVE_STALE_DAYS = 365;
export const LIVE_RELEASE_GAP_DAYS = 365;
export const LIVE_RELEASE_STATUSES = ['ok', 'none', 'not_checked'];
export const ALLOWED_LIVE_SEVERITIES = ['info', 'warn', 'risk'];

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

export function buildLiveFlags(live) {
  const flags = [];
  if (!live || typeof live !== 'object') return flags;
  const add = (id, severity, label_zh, label_en, evidence) => {
    flags.push({ id, severity, label_zh, label_en, evidence });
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
    );
  }
  if (live.disabled) {
    add(
      'live-disabled',
      'risk',
      '实时信号：仓库已禁用',
      'Live signal: repository is disabled',
      `GitHub 实时元数据（${fetchedDate} 抓取）显示仓库已被禁用（disabled=true）。`,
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
    );
  } else if (pushedDays !== null && pushedDays >= LIVE_HALF_YEAR_DAYS) {
    add(
      'live-stale-push',
      'warn',
      '实时信号：超过 180 天未推送',
      'Live signal: no push for over 180 days',
      `GitHub 最近推送于 ${live.pushedAt.slice(0, 10)}，距实时抓取（${fetchedDate}）已 ${pushedDays} 天（≥${LIVE_HALF_YEAR_DAYS} 天未推送）。`,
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
      );
    }
  } else if (live.releaseStatus === 'none') {
    add(
      'live-no-release',
      'info',
      '实时信号：未发现 GitHub Release',
      'Live signal: no GitHub release found',
      'GitHub Releases API 未返回已发布的 Release（项目可能通过 tag、包管理器或源码分发，不代表停止维护）。',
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
  for (const field of ['forks', 'openIssues']) {
    const value = live[field];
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
