import type { Lang } from './i18nDict';
import {
  decodePathSegments,
  homePath,
  rankingsPath,
  repoPath,
  siteBasePath,
  type RankingsKind,
} from './site';

export type Route =
  | { name: 'home' }
  | { name: 'repo'; owner: string; repo: string }
  | { name: 'compare'; repos: string[] }
  | { name: 'dev'; username: string | null }
  | { name: 'rankings'; kind: RankingsKind }
  | { name: 'notFound' };

function safeDecode(value: string): string | null {
  try {
    return decodeURIComponent(value);
  } catch {
    return null;
  }
}

/** Parse the `repos=a/b,c/d` query into unique, shape-valid full names. */
export function parseCompareRepos(raw: string): string[] {
  const result: string[] = [];
  const seen = new Set<string>();
  for (const chunk of raw.split(',')) {
    const decoded = safeDecode(chunk.trim());
    if (!decoded) continue;
    const parts = decoded.split('/');
    if (parts.length !== 2) continue;
    const [owner, repo] = parts.map((part) => part.trim());
    if (!owner || !repo) continue;
    const fullName = `${owner}/${repo}`;
    const key = fullName.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    result.push(fullName);
  }
  return result;
}

export function parseHashRoute(hash: string): Route {
  const withoutHash = hash.replace(/^#/, '');
  const [pathPart, queryPart = ''] = withoutHash.split('?');
  const parts = pathPart.split('/').filter(Boolean).map((part) => safeDecode(part) ?? part);

  if (parts[0] === 'compare') {
    const params = new URLSearchParams(queryPart);
    return { name: 'compare', repos: parseCompareRepos(params.get('repos') ?? '') };
  }
  if (parts[0] === 'dev') {
    const username = parts[1]?.trim() || null;
    return { name: 'dev', username };
  }
  if (parts[0] === 'repo' && parts.length >= 3 && parts[1] && parts[2]) {
    return {
      name: 'repo',
      owner: parts[1],
      repo: parts[2],
    };
  }
  return { name: 'home' };
}

export interface PathRouteResult {
  /** Whether the pathname belongs to the configured site base path. */
  inBase: boolean;
  recognized: boolean;
  route: Route;
  lang: Lang;
}

/** Parse a clean, static-hosting path such as `/OpenRank/en/repo/owner/name/`. */
export function parsePathRoute(pathname: string, base = siteBasePath()): PathRouteResult {
  const normalizedBase = base.endsWith('/') ? base : `${base}/`;
  const baseNoSlash = normalizedBase.slice(0, -1);
  let rest: string;
  if (pathname === baseNoSlash) {
    rest = '';
  } else if (pathname.startsWith(normalizedBase)) {
    rest = pathname.slice(normalizedBase.length);
  } else {
    return { inBase: false, recognized: false, route: { name: 'notFound' }, lang: 'zh' };
  }

  const segments = decodePathSegments(rest);
  if (!segments) {
    return { inBase: true, recognized: false, route: { name: 'notFound' }, lang: 'zh' };
  }

  let lang: Lang = 'zh';
  if (segments[0] === 'en') {
    lang = 'en';
    segments.shift();
  }

  if (segments.length === 0) {
    return { inBase: true, recognized: true, route: { name: 'home' }, lang };
  }
  if (segments[0] === 'repo' && segments.length === 3 && segments[1] && segments[2]) {
    return {
      inBase: true,
      recognized: true,
      route: { name: 'repo', owner: segments[1], repo: segments[2] },
      lang,
    };
  }
  if (segments[0] === 'rankings') {
    if (segments.length === 1) {
      return { inBase: true, recognized: true, route: { name: 'rankings', kind: 'overview' }, lang };
    }
    if (segments.length === 2 && (segments[1] === 'languages' || segments[1] === 'topics')) {
      return {
        inBase: true,
        recognized: true,
        route: { name: 'rankings', kind: segments[1] as RankingsKind },
        lang,
      };
    }
  }
  return { inBase: true, recognized: false, route: { name: 'notFound' }, lang };
}

export interface ResolvedLocation {
  route: Route;
  isPathRoute: boolean;
}

type LocationLike = Pick<Location, 'pathname' | 'hash'> & { search?: string };

/** Resolve a browser location: non-home `#/` routes take precedence, otherwise static paths. */
export function resolveLocation(location: LocationLike, base = siteBasePath()): ResolvedLocation {
  const hash = location.hash || '';
  const hashRoute = hash.startsWith('#/') && hash !== '#/';
  if (hashRoute) {
    return { route: parseHashRoute(hash), isPathRoute: false };
  }
  const pathResult = parsePathRoute(location.pathname || '/', base);
  if (pathResult.inBase) {
    return { route: pathResult.route, isPathRoute: true };
  }
  if (hash.startsWith('#/')) {
    return { route: parseHashRoute(hash), isPathRoute: false };
  }
  return { route: { name: 'home' }, isPathRoute: false };
}

/**
 * Build the canonical localized path for an indexable route, or null for
 * legacy hash-only / non-indexable routes.
 */
export function localizedRoutePath(route: Route, lang: Lang, base = siteBasePath()): string | null {
  if (route.name === 'home') return homePath(lang, base);
  if (route.name === 'repo') return repoPath(`${route.owner}/${route.repo}`, lang, base);
  if (route.name === 'rankings') return rankingsPath(route.kind, lang, base);
  return null;
}

export function repoHash(fullName: string): string {
  const [owner, repo] = fullName.split('/');
  return `#/repo/${encodeURIComponent(owner ?? '')}/${encodeURIComponent(repo ?? '')}`;
}

function encodeFullName(fullName: string): string {
  return fullName
    .split('/')
    .map((part) => encodeURIComponent(part))
    .join('/');
}

export function compareHash(fullNames: string[]): string {
  return `#/compare?repos=${fullNames.map(encodeFullName).join(',')}`;
}

/** Absolute share URL for a compare selection, preserving the active UI language. */
export function compareShareUrl(
  fullNames: string[],
  lang: Lang,
  origin: string,
  pathname: string,
): string {
  return `${origin}${pathname}${compareHash(fullNames)}&lang=${lang}`;
}

export function devHash(username?: string | null): string {
  const trimmed = username?.trim();
  if (!trimmed) return '#/dev';
  return `#/dev/${encodeURIComponent(trimmed)}`;
}

/** Absolute share URL for a developer profile, preserving the active UI language. */
export function devShareUrl(
  username: string | null | undefined,
  lang: Lang,
  origin: string,
  pathname: string,
): string {
  return `${origin}${pathname}${devHash(username)}?lang=${lang}`;
}

/** Client-side path navigation helper (noop during SSR/tests without window). */
export function navigateTo(path: string): void {
  if (typeof window === 'undefined') return;
  window.history.pushState(null, '', path);
  window.dispatchEvent(new PopStateEvent('popstate'));
}
