/**
 * Shields.io endpoint badge helpers shared by the sync pipeline, frontend and tests.
 * Pure module — no Node/network dependencies.
 */
import { VERDICT_META } from './health.mjs';
import { repoShardSlug } from './shard.mjs';

export const BADGE_LABEL = 'OpenRank Health';
export const BADGE_BASE_URL = 'https://lishangye.github.io/OpenRank';
export const BADGE_ENDPOINT_BASE = 'https://img.shields.io/endpoint?url=';

export const BADGE_COLORS = {
  excellent: 'brightgreen',
  good: 'green',
  fair: 'yellow',
  caution: 'orange',
  insufficient: 'lightgrey',
};

/** Map a health verdict (and archived/disabled live state) to a shields.io named color. */
export function badgeColorFor(verdict, live = null) {
  if (live?.archived || live?.disabled) return 'red';
  return BADGE_COLORS[verdict] ?? BADGE_COLORS.insufficient;
}

/** Build the shields.io endpoint JSON schema object for one repo. */
export function buildHealthBadge(repo) {
  const verdict = repo?.health?.verdict ?? 'insufficient';
  const rawScore = repo?.health?.score;
  const scoreText =
    typeof rawScore === 'number' && Number.isFinite(rawScore) ? rawScore.toFixed(1) : 'N/A';
  const verdictLabel = VERDICT_META[verdict]?.labelEn ?? VERDICT_META.insufficient.labelEn;
  return {
    schemaVersion: 1,
    label: BADGE_LABEL,
    message: `${scoreText} · ${verdictLabel}`,
    color: badgeColorFor(verdict, repo?.live ?? null),
  };
}

export function badgeSlugFor(repoOrFullName) {
  const fullName =
    typeof repoOrFullName === 'string' ? repoOrFullName : repoOrFullName?.full_name;
  return repoShardSlug(fullName);
}

export function badgeEndpointUrl(repoOrFullName) {
  return `${BADGE_ENDPOINT_BASE}${BADGE_BASE_URL}/badges/${badgeSlugFor(repoOrFullName)}.json`;
}

export function badgeRepoUrl(repoOrFullName) {
  const fullName =
    typeof repoOrFullName === 'string' ? repoOrFullName : repoOrFullName?.full_name;
  return `${BADGE_BASE_URL}/#/repo/${fullName}`;
}

export function badgeMarkdown(repoOrFullName) {
  return `[![${BADGE_LABEL}](${badgeEndpointUrl(repoOrFullName)})](${badgeRepoUrl(repoOrFullName)})`;
}
