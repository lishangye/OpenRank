import type { Lang } from './i18nDict';

export const SITE_ORIGIN = 'https://lishangye.github.io';
export const DEFAULT_SITE_BASE_PATH = '/OpenRank/';
export const SITE_VERIFICATION_META =
  '<meta name="google-site-verification" content="q9ZkT_xg0zZU3UCrrKjbzyX3u7rY1iwdKWDSkHEiiFw" />';

declare global {
  // Build scripts can override the base path without relying on Vite's import.meta.env.
  var __OPENRANK_BASE_PATH__: string | undefined;
}

function normalizeBasePath(value: string): string {
  let base = value.trim();
  if (!base.startsWith('/')) base = `/${base}`;
  if (!base.endsWith('/')) base = `${base}/`;
  return base.replace(/\/{2,}/g, '/');
}

/** Current site base path (GitHub Pages project subpath by default). */
export function siteBasePath(): string {
  try {
    const env = (import.meta as unknown as { env?: { BASE_URL?: string } }).env;
    if (typeof env?.BASE_URL === 'string' && env.BASE_URL.startsWith('/')) {
      return normalizeBasePath(env.BASE_URL);
    }
  } catch {
    // Running outside Vite (tests / prerender scripts).
  }
  if (typeof globalThis.__OPENRANK_BASE_PATH__ === 'string' && globalThis.__OPENRANK_BASE_PATH__) {
    return normalizeBasePath(globalThis.__OPENRANK_BASE_PATH__);
  }
  return DEFAULT_SITE_BASE_PATH;
}

export function encodeRepoPath(fullName: string): string {
  const parts = fullName.trim().split('/');
  if (parts.length !== 2 || !parts[0] || !parts[1]) {
    throw new Error(`Invalid repository name: ${fullName}`);
  }
  return parts.map((part) => encodeURIComponent(part.toLowerCase())).join('/');
}

export function homePath(lang: Lang, base = siteBasePath()): string {
  const normalized = normalizeBasePath(base);
  return lang === 'en' ? `${normalized}en/` : normalized;
}

/**
 * Canonical repository URL path. Catalog repository paths are always lowercase
 * so mixed-case GitHub names do not create duplicate URLs; the client resolves
 * case-insensitively and static generation creates noindex redirect aliases for
 * the original casing.
 */
export function repoPath(fullName: string, lang: Lang, base = siteBasePath()): string {
  const normalized = normalizeBasePath(base);
  const repo = encodeRepoPath(fullName);
  return lang === 'en' ? `${normalized}en/repo/${repo}/` : `${normalized}repo/${repo}/`;
}

export type RankingsKind = 'overview' | 'languages' | 'topics';

export function rankingsPath(kind: RankingsKind, lang: Lang, base = siteBasePath()): string {
  const normalized = normalizeBasePath(base);
  const suffix = kind === 'overview' ? 'rankings/' : `rankings/${kind}/`;
  return lang === 'en' ? `${normalized}en/${suffix}` : `${normalized}${suffix}`;
}

export function canonicalUrl(path: string, origin = SITE_ORIGIN): string {
  if (/^https?:\/\//i.test(path)) return path;
  return `${origin.replace(/\/$/, '')}${path.startsWith('/') ? path : `/${path}`}`;
}

export function absoluteSiteUrl(path: string): string {
  return canonicalUrl(path, SITE_ORIGIN);
}

export function sitemapUrl(base = siteBasePath()): string {
  return absoluteSiteUrl(`${normalizeBasePath(base)}sitemap.xml`);
}

/** Path segments of a URL path, safely decoded; malformed escapes return null. */
export function decodePathSegments(pathname: string): string[] | null {
  const raw = pathname.split('/').filter(Boolean);
  const decoded: string[] = [];
  for (const part of raw) {
    let value: string;
    try {
      value = decodeURIComponent(part);
    } catch {
      return null;
    }
    if (!value || value === '.' || value === '..' || value.includes('/') || value.includes('\\')) {
      return null;
    }
    decoded.push(value);
  }
  return decoded;
}

/**
 * Return the language encoded in an SEO path under the site base, or null when
 * the pathname is not a recognized localized SEO path (legacy hosts, `/`, etc.).
 */
export function langFromPathname(pathname: string, base = siteBasePath()): Lang | null {
  const normalized = normalizeBasePath(base);
  const baseNoSlash = normalized.slice(0, -1);
  let rest: string;
  if (pathname === baseNoSlash) {
    rest = '';
  } else if (pathname.startsWith(normalized)) {
    rest = pathname.slice(normalized.length);
  } else {
    return null;
  }
  const segments = decodePathSegments(rest);
  if (!segments) return null;
  if (segments[0] === 'en') return 'en';
  if (segments.length === 0) return 'zh';
  if (segments[0] === 'repo' && segments.length === 3) return 'zh';
  if (segments[0] === 'rankings' && (segments.length === 1 || (segments.length === 2 && (segments[1] === 'languages' || segments[1] === 'topics')))) {
    return 'zh';
  }
  return null;
}
