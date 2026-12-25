import type { HealthInfo, LiveInfo } from '../../src/types';

export const BADGE_LABEL: string;
export const BADGE_BASE_URL: string;
export const BADGE_ENDPOINT_BASE: string;
export const BADGE_COLORS: Record<
  'excellent' | 'good' | 'fair' | 'caution' | 'insufficient',
  string
>;

export interface HealthBadgeJson {
  schemaVersion: 1;
  label: string;
  message: string;
  color: string;
}

export function badgeColorFor(
  verdict: string,
  live?: Pick<LiveInfo, 'archived' | 'disabled'> | null,
): string;
export function buildHealthBadge(repo: {
  health?: Pick<HealthInfo, 'score' | 'verdict'>;
  live?: Pick<LiveInfo, 'archived' | 'disabled'> | null;
}): HealthBadgeJson;
export function badgeSlugFor(repoOrFullName: string | { full_name: string }): string;
export function badgeEndpointUrl(repoOrFullName: string | { full_name: string }): string;
export function badgeRepoUrl(repoOrFullName: string | { full_name: string }): string;
export function badgeMarkdown(repoOrFullName: string | { full_name: string }): string;
