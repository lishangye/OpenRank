export const GITHUB_REPO_URL = 'https://github.com/lishangye/OpenRank';
export const REPO_REQUEST_URL = `${GITHUB_REPO_URL}/issues/new?template=repo_request.md&title=${encodeURIComponent('求体检：owner/repo')}`;
export const OPENDIGGER_URL = 'https://open-digger.cn/';
export const OPEN_SODA_AWARD_URL =
  'https://competition.openatom.tech/competitionInfo?id=0a5e298718189f3e889e18507064323d';
export const OPEN_SODA_TEAM_URL =
  'https://atomgit.com/opensoda2025/00423bd8ce6a89996955a6fbd5d0d5f9';

/**
 * Normalize an external URL from GitHub metadata into an http(s) link.
 * Bare hostnames/paths get an https:// prefix; unsupported schemes return null.
 */
export function safeExternalUrl(value: string | null | undefined): string | null {
  if (!value) return null;
  const trimmed = value.trim();
  if (/^https?:\/\//i.test(trimmed)) return trimmed;
  if (/^[\w.-]+\.[a-z]{2,}(\/.*)?$/i.test(trimmed)) return `https://${trimmed}`;
  return null;
}
