import { formatDateTime } from './format';
import type { Lang } from './i18nDict';

/** Minimal, browser-safe GitHub REST client for public developer profiles. */

export const GITHUB_API_BASE = 'https://api.github.com';
export const DEV_CACHE_PREFIX = 'openrank:dev-cache:';
export const DEV_CACHE_TTL_MS = 6 * 60 * 60 * 1000;
export const DEV_TOKEN_SESSION_KEY = 'openrank:github-token';

export interface GitHubUser {
  login: string;
  id: number | null;
  avatarUrl: string;
  htmlUrl: string;
  name: string | null;
  company: string | null;
  blog: string | null;
  location: string | null;
  bio: string | null;
  publicRepos: number;
  publicGists: number;
  followers: number;
  following: number;
  createdAt: string | null;
  updatedAt: string | null;
}

export interface GitHubRepo {
  id: number | null;
  name: string;
  fullName: string;
  htmlUrl: string;
  description: string | null;
  fork: boolean;
  createdAt: string | null;
  updatedAt: string | null;
  pushedAt: string | null;
  homepage: string | null;
  stars: number;
  forks: number;
  openIssues: number;
  language: string | null;
  topics: string[];
  archived: boolean;
  disabled: boolean;
  hasIssues: boolean;
  hasProjects: boolean;
  hasWiki: boolean;
  license: string | null;
  defaultBranch: string | null;
}

export interface GitHubProfilePayload {
  user: GitHubUser;
  repos: GitHubRepo[];
  truncated: boolean;
}

export type GithubErrorKind =
  | 'invalid_user'
  | 'not_found'
  | 'rate_limit'
  | 'network'
  | 'http'
  | 'aborted';

export interface GitHubRateLimit {
  resetAt: number | null;
  retryAfterSeconds: number | null;
  remaining: number | null;
  limit: number | null;
}

export class GithubApiError extends Error {
  readonly kind: GithubErrorKind;
  readonly status: number | null;
  readonly rateLimit: GitHubRateLimit;

  constructor(
    kind: GithubErrorKind,
    message: string,
    options: { status?: number | null; rateLimit?: Partial<GitHubRateLimit> } = {},
  ) {
    super(message);
    this.name = 'GithubApiError';
    this.kind = kind;
    this.status = options.status ?? null;
    this.rateLimit = {
      resetAt: options.rateLimit?.resetAt ?? null,
      retryAfterSeconds: options.rateLimit?.retryAfterSeconds ?? null,
      remaining: options.rateLimit?.remaining ?? null,
      limit: options.rateLimit?.limit ?? null,
    };
  }
}

/** Localized user-facing detail for a GitHub API error (ZH default preserves existing copy). */
export function formatGithubErrorMessage(error: GithubApiError, lang: Lang = 'zh'): string {
  if (lang !== 'en') return error.message;
  switch (error.kind) {
    case 'invalid_user':
      return 'Invalid GitHub username or repository name format.';
    case 'not_found':
      return 'GitHub resource not found.';
    case 'rate_limit':
      return 'GitHub API anonymous rate limit reached (60 requests per hour when signed out).';
    case 'network':
      return 'Network request failed; check your network connection and try again.';
    case 'aborted':
      return 'Request cancelled.';
    default:
      if (error.status !== null && error.status >= 400) {
        return `GitHub API request failed (HTTP ${error.status}).`;
      }
      return 'GitHub API returned malformed data.';
  }
}

export interface StorageLike {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
  removeItem?(key: string): void;
}

export type FetchLike = (input: string, init?: RequestInit) => Promise<Response>;

const LOGIN_PATTERN = /^[a-z\d](?:[a-z\d-]{0,37}[a-z\d])?$/i;

/** Normalize and validate a GitHub login (strips whitespace and a leading @). */
export function normalizeGithubLogin(raw: string | null | undefined): string | null {
  if (typeof raw !== 'string') return null;
  let value = raw.trim();
  if (value.startsWith('@')) value = value.slice(1).trim();
  if (!value || value.length > 39) return null;
  if (value.includes('--')) return null;
  if (!LOGIN_PATTERN.test(value)) return null;
  return value;
}

function asString(value: unknown): string | null {
  if (typeof value !== 'string') return null;
  const trimmed = value.trim();
  return trimmed.length > 0 ? trimmed : null;
}

function asNumber(value: unknown, fallback = 0): number {
  return typeof value === 'number' && Number.isFinite(value) && value >= 0 ? value : fallback;
}

function asRecord(value: unknown): Record<string, unknown> {
  return value && typeof value === 'object' && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : {};
}

export function normalizeGitHubUser(raw: unknown, fallbackLogin = ''): GitHubUser {
  const data = asRecord(raw);
  const login = asString(data.login) ?? fallbackLogin;
  const htmlUrl = asString(data.html_url) ?? `https://github.com/${login}`;
  return {
    login,
    id: typeof data.id === 'number' && Number.isFinite(data.id) ? data.id : null,
    avatarUrl: asString(data.avatar_url) ?? '',
    htmlUrl,
    name: asString(data.name),
    company: asString(data.company),
    blog: asString(data.blog),
    location: asString(data.location),
    bio: asString(data.bio),
    publicRepos: asNumber(data.public_repos),
    publicGists: asNumber(data.public_gists),
    followers: asNumber(data.followers),
    following: asNumber(data.following),
    createdAt: asString(data.created_at),
    updatedAt: asString(data.updated_at),
  };
}

export function normalizeGitHubRepo(raw: unknown, fallbackOwner = ''): GitHubRepo | null {
  const data = asRecord(raw);
  const name = asString(data.name);
  const fullName =
    asString(data.full_name) ??
    (name ? `${fallbackOwner}/${name}`.replace(/^\//, '') : null);
  if (!fullName || !fullName.includes('/')) return null;
  const license = asRecord(data.license);
  const spdx = asString(license.spdx_id);
  const resolvedLicense = spdx && spdx.toUpperCase() !== 'NOASSERTION' ? spdx : null;
  const topics = Array.isArray(data.topics)
    ? Array.from(
        new Set(
          data.topics
            .filter((topic): topic is string => typeof topic === 'string')
            .map((topic) => topic.trim().toLowerCase())
            .filter(Boolean),
        ),
      )
    : [];
  const createdAt = asString(data.created_at);
  const updatedAt = asString(data.updated_at);
  const pushedAt = asString(data.pushed_at);
  return {
    id: typeof data.id === 'number' && Number.isFinite(data.id) ? data.id : null,
    name: name ?? fullName.split('/')[1] ?? fullName,
    fullName,
    htmlUrl: asString(data.html_url) ?? `https://github.com/${fullName}`,
    description: asString(data.description),
    fork: data.fork === true,
    createdAt,
    updatedAt,
    pushedAt,
    homepage: asString(data.homepage),
    stars: asNumber(data.stargazers_count),
    forks: asNumber(data.forks_count),
    openIssues: asNumber(data.open_issues_count),
    language: asString(data.language),
    topics,
    archived: data.archived === true,
    disabled: data.disabled === true,
    hasIssues: typeof data.has_issues === 'boolean' ? data.has_issues : true,
    hasProjects: typeof data.has_projects === 'boolean' ? data.has_projects : true,
    hasWiki: typeof data.has_wiki === 'boolean' ? data.has_wiki : true,
    license: resolvedLicense,
    defaultBranch: asString(data.default_branch),
  };
}

function headerNumber(headers: Headers, name: string): number | null {
  const raw = headers.get(name);
  if (raw === null) return null;
  const value = Number(raw);
  return Number.isFinite(value) && value >= 0 ? value : null;
}

/** Parse X-RateLimit-Reset (epoch seconds) and Retry-After (seconds or HTTP date). */
export function parseRateLimit(
  headers: Headers,
  now = Date.now(),
): GitHubRateLimit {
  const resetRaw = headers.get('x-ratelimit-reset');
  let resetAt: number | null = null;
  if (resetRaw !== null) {
    const seconds = Number(resetRaw);
    if (Number.isFinite(seconds) && seconds > 0) resetAt = seconds * 1000;
  }
  const retryRaw = headers.get('retry-after');
  let retryAfterSeconds: number | null = null;
  if (retryRaw !== null) {
    const seconds = Number(retryRaw);
    if (Number.isFinite(seconds) && seconds >= 0) {
      retryAfterSeconds = seconds;
      resetAt = now + seconds * 1000;
    } else {
      const date = Date.parse(retryRaw);
      if (Number.isFinite(date)) {
        resetAt = date;
        retryAfterSeconds = Math.max(0, Math.ceil((date - now) / 1000));
      }
    }
  }
  return {
    resetAt,
    retryAfterSeconds,
    remaining: headerNumber(headers, 'x-ratelimit-remaining'),
    limit: headerNumber(headers, 'x-ratelimit-limit'),
  };
}

function isRateLimitResponse(status: number, rateLimit: GitHubRateLimit, headers: Headers): boolean {
  if (status === 429) return true;
  if (status !== 403) return false;
  return rateLimit.remaining === 0 || headers.get('retry-after') !== null;
}

export interface FetchGithubOptions {
  token?: string;
  fetchImpl?: FetchLike;
  signal?: AbortSignal;
  now?: () => number;
}

async function githubGet(
  url: string,
  options: FetchGithubOptions,
  notFoundMessage: string,
): Promise<unknown> {
  const fetchImpl = options.fetchImpl ?? fetch;
  const headers: Record<string, string> = {
    Accept: 'application/vnd.github+json',
  };
  const token = options.token?.trim();
  if (token) headers.Authorization = `Bearer ${token}`;

  let response: Response;
  try {
    response = await fetchImpl(url, { headers, signal: options.signal });
  } catch (error) {
    if (
      (error instanceof DOMException || error instanceof Error) &&
      error.name === 'AbortError'
    ) {
      throw new GithubApiError('aborted', '请求已取消');
    }
    throw new GithubApiError('network', '网络请求失败，请检查网络连接后重试。');
  }

  if (!response.ok) {
    const rateLimit = parseRateLimit(response.headers, options.now?.() ?? Date.now());
    if (response.status === 404) {
      throw new GithubApiError('not_found', notFoundMessage, { status: 404, rateLimit });
    }
    if (isRateLimitResponse(response.status, rateLimit, response.headers)) {
      throw new GithubApiError(
        'rate_limit',
        'GitHub API 匿名配额受限（未登录时每小时 60 次请求）。',
        { status: response.status, rateLimit },
      );
    }
    throw new GithubApiError('http', `GitHub API 请求失败（HTTP ${response.status}）。`, {
      status: response.status,
      rateLimit,
    });
  }
  try {
    return await response.json();
  } catch {
    throw new GithubApiError('http', 'GitHub API 返回了无法解析的数据。', {
      status: response.status,
    });
  }
}

export interface GitHubLiveRepoPayload {
  repoData: unknown;
  releaseData: unknown;
  releaseStatus: 'ok' | 'none' | 'not_checked';
}

const REPO_PART_PATTERN = /^[A-Za-z0-9._-]+$/;

/** Fetch GitHub live repo metadata using at most 2 requests (repo + latest release). */
export async function fetchGithubRepoLive(
  owner: string,
  repo: string,
  options: FetchGithubOptions = {},
): Promise<GitHubLiveRepoPayload> {
  if (
    !REPO_PART_PATTERN.test(owner) ||
    !REPO_PART_PATTERN.test(repo) ||
    owner === '.' ||
    owner === '..' ||
    repo === '.' ||
    repo === '..'
  ) {
    throw new GithubApiError('invalid_user', '仓库名称格式不正确，应为 owner/repo。');
  }
  const path = `${encodeURIComponent(owner)}/${encodeURIComponent(repo)}`;
  const repoData = await githubGet(
    `${GITHUB_API_BASE}/repos/${path}`,
    options,
    `未找到 GitHub 仓库 ${owner}/${repo}（可能是私有仓库、已改名或拼写有误）。`,
  );
  let releaseData: unknown = null;
  let releaseStatus: GitHubLiveRepoPayload['releaseStatus'] = 'not_checked';
  try {
    releaseData = await githubGet(
      `${GITHUB_API_BASE}/repos/${path}/releases/latest`,
      options,
      `仓库 ${owner}/${repo} 暂无 Release。`,
    );
    releaseStatus = 'ok';
  } catch (error) {
    if (error instanceof GithubApiError) {
      if (error.kind === 'aborted' || error.kind === 'rate_limit') throw error;
      if (error.kind === 'not_found') releaseStatus = 'none';
    }
  }
  return { repoData, releaseData, releaseStatus };
}

/**
 * Fetch at most 3 requests per lookup:
 * 1) /users/{login}; 2) repos page 1; 3) repos page 2 only when page 1 is full.
 * Does not call events/readme APIs.
 */
export async function fetchGithubProfile(
  rawLogin: string,
  options: FetchGithubOptions = {},
): Promise<GitHubProfilePayload> {
  const login = normalizeGithubLogin(rawLogin);
  if (!login) {
    throw new GithubApiError('invalid_user', 'GitHub 用户名格式不正确。');
  }
  const encoded = encodeURIComponent(login);
  const userRaw = await githubGet(
    `${GITHUB_API_BASE}/users/${encoded}`,
    options,
    `未找到 GitHub 用户 @${login}。`,
  );
  const userData = asRecord(userRaw);
  if (!asString(userData.login)) {
    throw new GithubApiError('http', 'GitHub 用户数据格式异常。');
  }
  const user = normalizeGitHubUser(userData, login);

  const pageOneRaw = await githubGet(
    `${GITHUB_API_BASE}/users/${encoded}/repos?per_page=100&page=1&sort=pushed`,
    options,
    `未找到 GitHub 用户 @${login} 的公开仓库。`,
  );
  if (!Array.isArray(pageOneRaw)) {
    throw new GithubApiError('http', 'GitHub 仓库数据格式异常。');
  }
  const rawRepos = [...pageOneRaw];
  let truncated = false;
  let pageTwoCount = 0;

  if (pageOneRaw.length === 100) {
    try {
      const pageTwoRaw = await githubGet(
        `${GITHUB_API_BASE}/users/${encoded}/repos?per_page=100&page=2&sort=pushed`,
        options,
        `未找到 GitHub 用户 @${login} 的更多公开仓库。`,
      );
      if (Array.isArray(pageTwoRaw)) {
        rawRepos.push(...pageTwoRaw);
        pageTwoCount = pageTwoRaw.length;
      } else {
        truncated = true;
      }
    } catch (error) {
      if (error instanceof GithubApiError && error.kind === 'aborted') throw error;
      // Keep the first page rather than failing the whole profile.
      truncated = true;
    }
  }
  if (pageOneRaw.length === 100 && pageTwoCount >= 100) truncated = true;

  const repos = rawRepos
    .map((raw) => normalizeGitHubRepo(raw, user.login))
    .filter((repo): repo is GitHubRepo => repo !== null);

  return { user, repos, truncated };
}

export interface DevCacheEntry extends GitHubProfilePayload {
  cachedAt: string;
  version: 1;
}

export interface DevCacheRead {
  entry: DevCacheEntry;
  fresh: boolean;
  ageMs: number;
}

function cacheKey(login: string): string {
  return `${DEV_CACHE_PREFIX}${login.trim().toLowerCase()}`;
}

const CACHED_USER_NULLABLE_STRINGS = [
  'name',
  'company',
  'blog',
  'location',
  'bio',
  'createdAt',
  'updatedAt',
] as const;
const CACHED_USER_NUMBERS = ['publicRepos', 'publicGists', 'followers', 'following'] as const;
const CACHED_REPO_NULLABLE_STRINGS = [
  'description',
  'createdAt',
  'updatedAt',
  'pushedAt',
  'homepage',
  'language',
  'license',
  'defaultBranch',
] as const;
const CACHED_REPO_BOOLEANS = [
  'fork',
  'archived',
  'disabled',
  'hasIssues',
  'hasProjects',
  'hasWiki',
] as const;
const CACHED_REPO_NUMBERS = ['stars', 'forks', 'openIssues'] as const;

function isNullableString(value: unknown): value is string | null {
  return value === null || typeof value === 'string';
}

function isFiniteNumber(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value);
}

function isCachedGitHubUser(value: unknown): value is GitHubUser {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return false;
  const user = value as Partial<GitHubUser>;
  if (typeof user.login !== 'string' || user.login.trim().length === 0) return false;
  if (user.id !== null && !isFiniteNumber(user.id)) return false;
  if (typeof user.avatarUrl !== 'string' || typeof user.htmlUrl !== 'string') return false;
  for (const key of CACHED_USER_NULLABLE_STRINGS) {
    if (!isNullableString(user[key])) return false;
  }
  for (const key of CACHED_USER_NUMBERS) {
    if (!isFiniteNumber(user[key])) return false;
  }
  return true;
}

function isCachedGitHubRepo(value: unknown): value is GitHubRepo {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return false;
  const repo = value as Partial<GitHubRepo>;
  if (repo.id !== null && !isFiniteNumber(repo.id)) return false;
  if (typeof repo.name !== 'string' || repo.name.trim().length === 0) return false;
  if (
    typeof repo.fullName !== 'string' ||
    repo.fullName.trim().length === 0 ||
    !repo.fullName.includes('/')
  ) {
    return false;
  }
  if (typeof repo.htmlUrl !== 'string') return false;
  for (const key of CACHED_REPO_NULLABLE_STRINGS) {
    if (!isNullableString(repo[key])) return false;
  }
  for (const key of CACHED_REPO_BOOLEANS) {
    if (typeof repo[key] !== 'boolean') return false;
  }
  for (const key of CACHED_REPO_NUMBERS) {
    if (!isFiniteNumber(repo[key])) return false;
  }
  return (
    Array.isArray(repo.topics) &&
    repo.topics.every((topic): topic is string => typeof topic === 'string')
  );
}

export function isDevCacheEntry(value: unknown): value is DevCacheEntry {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return false;
  const entry = value as Partial<DevCacheEntry>;
  if (entry.version !== 1 || typeof entry.cachedAt !== 'string') return false;
  if (typeof entry.truncated !== 'boolean') return false;
  if (!isCachedGitHubUser(entry.user)) return false;
  return Array.isArray(entry.repos) && entry.repos.every(isCachedGitHubRepo);
}

export function readDevCache(
  storage: StorageLike | null | undefined,
  login: string,
  now = Date.now(),
): DevCacheRead | null {
  if (!storage) return null;
  try {
    const raw = storage.getItem(cacheKey(login));
    if (!raw) return null;
    const parsed: unknown = JSON.parse(raw);
    if (!isDevCacheEntry(parsed)) return null;
    const cachedMs = Date.parse(parsed.cachedAt);
    if (!Number.isFinite(cachedMs)) return null;
    const ageMs = Math.max(0, now - cachedMs);
    return { entry: parsed, fresh: ageMs < DEV_CACHE_TTL_MS, ageMs };
  } catch {
    return null;
  }
}

export function writeDevCache(
  storage: StorageLike | null | undefined,
  login: string,
  payload: GitHubProfilePayload,
  now = Date.now(),
): DevCacheEntry | null {
  if (!storage) return null;
  const entry: DevCacheEntry = {
    version: 1,
    cachedAt: new Date(now).toISOString(),
    user: payload.user,
    repos: payload.repos,
    truncated: payload.truncated,
  };
  try {
    storage.setItem(cacheKey(login), JSON.stringify(entry));
    return entry;
  } catch {
    // localStorage 不可用或超出配额时忽略，本次仍展示内存结果。
    return null;
  }
}

export function readGithubToken(storage: StorageLike | null | undefined): string {
  if (!storage) return '';
  try {
    return (storage.getItem(DEV_TOKEN_SESSION_KEY) ?? '').trim();
  } catch {
    return '';
  }
}

export function saveGithubToken(storage: StorageLike | null | undefined, token: string): void {
  if (!storage) return;
  try {
    const trimmed = token.trim();
    if (!trimmed) {
      storage.removeItem?.(DEV_TOKEN_SESSION_KEY);
      storage.setItem(DEV_TOKEN_SESSION_KEY, '');
    } else {
      storage.setItem(DEV_TOKEN_SESSION_KEY, trimmed);
    }
  } catch {
    // sessionStorage 不可用时仅在内存中使用。
  }
}

/** Human-readable reset time for rate-limit banners. */
export function formatResetTime(resetAt: number | null, now = Date.now(), lang: Lang = 'zh'): string {
  const en = lang === 'en';
  if (resetAt === null || !Number.isFinite(resetAt)) {
    return en ? 'Reset time unknown; please try again later.' : '重置时间未知，请稍后重试。';
  }
  const iso = new Date(resetAt).toISOString();
  const absolute = formatDateTime(iso);
  const diffMs = resetAt - now;
  if (diffMs <= 0) return en ? `${absolute} (resetting soon)` : `${absolute}（即将重置）`;
  const minutes = Math.ceil(diffMs / 60000);
  if (minutes < 60) {
    if (en) return `${absolute} (in about ${minutes} minute${minutes === 1 ? '' : 's'})`;
    return `${absolute}（约 ${minutes} 分钟后）`;
  }
  const hours = Math.floor(minutes / 60);
  const rest = minutes % 60;
  if (en) {
    const hourText = `${hours} hour${hours === 1 ? '' : 's'}`;
    const restText = rest > 0 ? ` ${rest} minute${rest === 1 ? '' : 's'}` : '';
    return `${absolute} (in about ${hourText}${restText})`;
  }
  return `${absolute}（约 ${hours} 小时${rest > 0 ? ` ${rest} 分钟` : ''}后）`;
}
