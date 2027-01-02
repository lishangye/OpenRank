import { useEffect, useMemo, useRef, useState } from 'react';
import { DevRadar } from '../components/DevRadar';
import { DomainBadge, ForecastBadge, LiveStatusBadge } from '../components/Badges';
import { VerdictBadge } from '../components/Health';
import { formatDateOnly, formatDateTime, formatInteger } from '../lib/format';
import {
  GithubApiError,
  fetchGithubProfile,
  formatGithubErrorMessage,
  formatResetTime,
  normalizeGithubLogin,
  readDevCache,
  readGithubToken,
  saveGithubToken,
  writeDevCache,
  type GitHubProfilePayload,
} from '../lib/github';
import {
  analyzeDevProfile,
  buildDevMarkdown,
  buildLearningSuggestions,
  type DevDimension,
} from '../lib/devProfile';
import { matchReposForDeveloper, type DevMatch } from '../lib/devMatch';
import { DOMAIN_LABELS, DOMAIN_LABELS_EN, formatScore, localizedVerdictLabel } from '../lib/health';
import { useI18n } from '../lib/i18n';
import { safeExternalUrl } from '../lib/links';
import { devHash, devShareUrl } from '../lib/routes';
import { repoPath } from '../lib/site';
import type { IndexRepo } from '../types';

const EXAMPLES = ['antfu', 'torvalds', 'sindresorhus'];

interface DevViewProps {
  username: string | null;
  repos: IndexRepo[];
}

export function DevView({ username, repos }: DevViewProps) {
  if (!username) return <DevLanding />;
  return <DevProfilePanel key={username} rawUsername={username} repos={repos} />;
}

function DevLanding() {
  const { t } = useI18n();
  const [input, setInput] = useState('');
  const [error, setError] = useState('');

  function go(raw: string) {
    const login = normalizeGithubLogin(raw);
    if (!login) {
      setError(t('dev.landing.error'));
      return;
    }
    setError('');
    window.location.hash = devHash(login).slice(1);
  }

  return (
    <div className="dev-view">
      <section className="hero dev-hero">
        <p className="eyebrow">{t('dev.landing.eyebrow')}</p>
        <h1>{t('dev.landing.title')}</h1>
        <p className="hero-sub">{t('dev.landing.desc')}</p>
        <form
          className="dev-search-form"
          onSubmit={(event) => {
            event.preventDefault();
            go(input);
          }}
        >
          <label htmlFor="dev-login-input" className="sr-only">
            {t('dev.landing.label')}
          </label>
          <input
            id="dev-login-input"
            type="text"
            placeholder={t('dev.landing.placeholder')}
            value={input}
            onChange={(event) => {
              setInput(event.target.value);
              if (error) setError('');
            }}
            autoComplete="off"
            spellCheck={false}
          />
          <button type="submit" className="btn btn-primary">
            {t('dev.landing.button')}
          </button>
        </form>
        {error ? (
          <p className="dev-inline-error" role="alert">
            {error}
          </p>
        ) : null}
        <div className="dev-examples" aria-label={t('dev.landing.examplesAria')}>
          <span>{t('dev.landing.examples')}</span>
          {EXAMPLES.map((name) => (
            <a className="dev-example-chip" href={devHash(name)} key={name}>
              @{name}
            </a>
          ))}
        </div>
        <p className="dev-privacy">{t('dev.landing.privacy')}</p>
      </section>

      <section className="dev-landing-grid" aria-label={t('dev.landing.notesTitle')}>
        <article className="panel dev-feature-card">
          <h2>{t('dev.landing.feature1Title')}</h2>
          <p>{t('dev.landing.feature1Desc')}</p>
        </article>
        <article className="panel dev-feature-card">
          <h2>{t('dev.landing.feature2Title')}</h2>
          <p>{t('dev.landing.feature2Desc')}</p>
        </article>
        <article className="panel dev-feature-card">
          <h2>{t('dev.landing.feature3Title')}</h2>
          <p>{t('dev.landing.feature3Desc')}</p>
        </article>
      </section>

      <section className="panel dev-landing-notes">
        <h2>{t('dev.landing.notesTitle')}</h2>
        <ul className="about-list">
          <li>{t('dev.landing.notes')}</li>
          <li>{t('dev.landing.shareNote')}</li>
        </ul>
      </section>
    </div>
  );
}

type LoadSource = 'cache' | 'network' | 'stale-cache';

interface LoadedProfile {
  payload: GitHubProfilePayload;
  cachedAt: string;
  source: LoadSource;
}

interface RateLimitFallback {
  resetAt: number | null;
  cachedAt: string;
}

function describeRateLimitFallback(warning: RateLimitFallback, lang: 'zh' | 'en'): string {
  const reset = formatResetTime(warning.resetAt, Date.now(), lang);
  const cachedAt = formatDateTime(warning.cachedAt);
  if (lang === 'en') {
    return `GitHub API rate limit reached (estimated reset: ${reset}). Fell back to the local cache from ${cachedAt}; data may be out of date. Add an optional Token in advanced options and click "Re-analyze", or retry later.`;
  }
  return (
    `GitHub API 触发限流（预计重置时间：${reset}）。` +
    `已回退到 ${cachedAt} 的本机缓存结果，数据可能不是最新；可在高级选项中填写可选 Token 后点击「重新分析」，或稍后重试。`
  );
}

function describeError(
  error: GithubApiError,
  login: string,
  lang: 'zh' | 'en' = 'zh',
): { title: string; body: string } {
  const en = lang === 'en';
  switch (error.kind) {
    case 'invalid_user':
      return {
        title: en ? 'Invalid username format' : '用户名格式不正确',
        body: en
          ? 'GitHub usernames may contain only letters, numbers and single hyphens, and cannot start or end with a hyphen.'
          : 'GitHub 用户名只能包含字母、数字与单个连字符，且不能以连字符开头或结尾。',
      };
    case 'not_found':
      return {
        title: en ? `GitHub user @${login} not found` : `未找到 GitHub 用户 @${login}`,
        body: en
          ? 'Check the username spelling; the account may not exist, may have been renamed, or may be deleted.'
          : '请检查用户名拼写；该账号可能不存在、已改名或已注销。',
      };
    case 'rate_limit': {
      const reset = formatResetTime(error.rateLimit.resetAt, Date.now(), lang);
      const quota =
        error.rateLimit.remaining !== null && error.rateLimit.limit !== null
          ? en
            ? ` (remaining ${error.rateLimit.remaining}/${error.rateLimit.limit})`
            : `（剩余 ${error.rateLimit.remaining}/${error.rateLimit.limit}）`
          : '';
      return {
        title: en ? 'GitHub API rate limit reached' : 'GitHub API 请求触发限流',
        body: en
          ? `Anonymous GitHub API quota is limited${quota}. Estimated reset: ${reset}. Each lookup uses at most 3 requests; add an optional GitHub Token in advanced options (kept in this sessionStorage tab, sent only to api.github.com) to raise the quota, or retry later.`
          : `GitHub 匿名 API 配额受限${quota}。预计重置时间：${reset}。` +
            '每次查询最多使用 3 次请求；你可以在高级选项中填写可选 GitHub Token（仅保存在本会话 sessionStorage，仅发送到 api.github.com）以提高配额，或稍后重试。',
      };
    }
    case 'network':
      return {
        title: en ? 'Network request failed' : '网络请求失败',
        body: en
          ? 'Could not reach api.github.com; check your network connection, proxy or browser blocking settings and retry.'
          : '无法连接 api.github.com，请检查网络连接、代理或浏览器拦截设置后重试。',
      };
    case 'aborted':
      return { title: en ? 'Request cancelled' : '请求已取消', body: en ? 'Please retry.' : '请重试。' };
    default: {
      const detail = formatGithubErrorMessage(error, lang);
      return {
        title: en ? 'GitHub data fetch failed' : 'GitHub 数据获取失败',
        body: en
          ? `${detail} Please retry later; if it keeps failing, check GitHub service status.`
          : `${detail} 请稍后重试；若持续失败，可检查 GitHub 服务状态。`,
      };
    }
  }
}

async function copyToClipboard(text: string): Promise<boolean> {
  try {
    if (navigator.clipboard?.writeText) {
      await navigator.clipboard.writeText(text);
      return true;
    }
  } catch {
    // fall through to textarea fallback
  }
  try {
    const textarea = document.createElement('textarea');
    textarea.value = text;
    textarea.setAttribute('readonly', '');
    textarea.style.position = 'fixed';
    textarea.style.opacity = '0';
    document.body.appendChild(textarea);
    textarea.select();
    const ok = document.execCommand('copy');
    document.body.removeChild(textarea);
    return ok;
  } catch {
    return false;
  }
}

function downloadTextFile(filename: string, content: string): void {
  try {
    const blob = new Blob([content], { type: 'text/markdown;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const anchor = document.createElement('a');
    anchor.href = url;
    anchor.download = filename;
    document.body.appendChild(anchor);
    anchor.click();
    document.body.removeChild(anchor);
    window.setTimeout(() => URL.revokeObjectURL(url), 1000);
  } catch {
    // 下载不可用时仍可复制 Markdown
  }
}

function DevProfilePanel({ rawUsername, repos }: { rawUsername: string; repos: IndexRepo[] }) {
  const { lang, t } = useI18n();
  const loginResult = useMemo(() => normalizeGithubLogin(rawUsername), [rawUsername]);
  const login = loginResult ?? rawUsername.trim();
  const [profile, setProfile] = useState<LoadedProfile | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<GithubApiError | null>(null);
  const [warning, setWarning] = useState<RateLimitFallback | null>(null);
  const [request, setRequest] = useState<{ nonce: number; force: boolean }>({ nonce: 0, force: false });
  const [initialToken] = useState(() => readGithubToken(window.sessionStorage));
  const tokenRef = useRef(initialToken);
  const [hasToken, setHasToken] = useState(() => Boolean(initialToken));
  const [tokenDraft, setTokenDraft] = useState(initialToken);
  const [tokenNotice, setTokenNotice] = useState('');
  const [exportNotice, setExportNotice] = useState('');
  const [newLogin, setNewLogin] = useState('');
  const [newLoginError, setNewLoginError] = useState('');
  const advancedRef = useRef<HTMLDetailsElement>(null);

  useEffect(() => {
    if (!loginResult) {
      setError(new GithubApiError('invalid_user', 'GitHub 用户名格式不正确。'));
      setProfile(null);
      setLoading(false);
      setWarning(null);
      return;
    }

    let cancelled = false;
    const controller = new AbortController();
    const cached = readDevCache(window.localStorage, loginResult);

    if (!request.force && cached?.fresh) {
      setProfile({
        payload: { user: cached.entry.user, repos: cached.entry.repos, truncated: cached.entry.truncated },
        cachedAt: cached.entry.cachedAt,
        source: 'cache',
      });
      setError(null);
      setWarning(null);
      setLoading(false);
      return;
    }

    setLoading(true);
    setError(null);
    setWarning(null);
    fetchGithubProfile(loginResult, { token: tokenRef.current, signal: controller.signal })
      .then((payload) => {
        if (cancelled) return;
        const entry = writeDevCache(window.localStorage, loginResult, payload);
        setProfile({
          payload,
          cachedAt: entry?.cachedAt ?? new Date().toISOString(),
          source: 'network',
        });
        setLoading(false);
      })
      .catch((err: unknown) => {
        if (cancelled) return;
        if (err instanceof DOMException && err.name === 'AbortError') return;
        const ghError =
          err instanceof GithubApiError
            ? err
            : new GithubApiError('network', '网络请求失败，请稍后重试。');
        if (ghError.kind === 'aborted') return;
        if (ghError.kind === 'rate_limit' && cached) {
          setProfile({
            payload: { user: cached.entry.user, repos: cached.entry.repos, truncated: cached.entry.truncated },
            cachedAt: cached.entry.cachedAt,
            source: 'stale-cache',
          });
          setWarning({
            resetAt: ghError.rateLimit.resetAt,
            cachedAt: cached.entry.cachedAt,
          });
          setError(null);
          setLoading(false);
          return;
        }
        setError(ghError);
        setLoading(false);
      });

    return () => {
      cancelled = true;
      controller.abort();
    };
  }, [loginResult, request]);

  const analysis = useMemo(() => {
    if (!profile) return null;
    return analyzeDevProfile(
      {
        user: profile.payload.user,
        repos: profile.payload.repos,
        truncated: profile.payload.truncated,
      },
      { now: Date.now(), lang },
    );
  }, [profile, lang]);

  const matches = useMemo(
    () => (analysis ? matchReposForDeveloper(analysis.stats, repos, { limit: 8, lang }) : []),
    [analysis, repos, lang],
  );
  const suggestions = useMemo(
    () => (analysis ? buildLearningSuggestions(analysis.stats, matches, lang) : []),
    [analysis, matches, lang],
  );
  const markdown = useMemo(
    () => (analysis ? buildDevMarkdown(analysis, matches, suggestions, lang) : ''),
    [analysis, matches, suggestions, lang],
  );

  const profileUrl =
    typeof window !== 'undefined' && profile
      ? devShareUrl(
          profile.payload.user.login,
          lang,
          window.location.origin,
          window.location.pathname,
        )
      : '';

  function retry(force = true) {
    setRequest((previous) => ({ nonce: previous.nonce + 1, force }));
  }

  function handleNewLogin(event: React.FormEvent) {
    event.preventDefault();
    const next = normalizeGithubLogin(newLogin);
    if (!next) {
      setNewLoginError(t('dev.landing.error'));
      return;
    }
    setNewLoginError('');
    window.location.hash = devHash(next).slice(1);
  }

  function saveTokenAndMaybeAnalyze() {
    saveGithubToken(window.sessionStorage, tokenDraft);
    const nextToken = tokenDraft.trim();
    tokenRef.current = nextToken;
    setHasToken(Boolean(nextToken));
    setTokenNotice(nextToken ? t('detail.token.saved') : t('detail.token.cleared'));
    retry(true);
  }

  function clearToken() {
    setTokenDraft('');
    saveGithubToken(window.sessionStorage, '');
    tokenRef.current = '';
    setHasToken(false);
    setTokenNotice(t('detail.token.cleared'));
  }

  async function handleCopyMarkdown() {
    const ok = await copyToClipboard(markdown);
    setExportNotice(ok ? t('common.copied') : t('common.copyFailed'));
  }

  function handleDownloadMarkdown() {
    const name = `openrank-dev-${profile?.payload.user.login ?? login}.md`;
    downloadTextFile(name, markdown);
    setExportNotice(t('common.download'));
  }

  async function handleCopyLink() {
    const ok = await copyToClipboard(profileUrl);
    setExportNotice(ok ? t('dev.profile.copiedLink') : t('common.copyFailed'));
  }

  const errorInfo = error ? describeError(error, login, lang) : null;
  const warningInfo = warning ? describeRateLimitFallback(warning, lang) : null;

  return (
    <div className="dev-view dev-profile-view">
      <div className="dev-topbar">
        <a className="back-link" href="#/dev">
          {t('dev.profile.back')}
        </a>
        <form className="dev-compact-form" onSubmit={handleNewLogin}>
          <label htmlFor="dev-switch-input" className="sr-only">
            {t('dev.landing.label')}
          </label>
          <input
            id="dev-switch-input"
            type="text"
            placeholder={t('dev.profile.switchPlaceholder')}
            value={newLogin}
            onChange={(event) => {
              setNewLogin(event.target.value);
              if (newLoginError) setNewLoginError('');
            }}
            autoComplete="off"
            spellCheck={false}
          />
          <button type="submit" className="btn">
            {t('dev.profile.analysis')}
          </button>
        </form>
      </div>
      {newLoginError ? (
        <p className="dev-inline-error" role="alert">
          {newLoginError}
        </p>
      ) : null}

      <div className="dev-profile-head">
        <div>
          <p className="eyebrow">Developer Profile</p>
          <h1>
            @{login} · {t('dev.profile.narrativeTitle')}
          </h1>
          <p className="muted">
            {lang === 'en'
              ? 'Public-data profile · six transparent formulas · task persona · OpenRank catalog match'
              : '公开数据画像 · 六维透明公式 · 任务侧写 · OpenRank 目录项目匹配'}
          </p>
        </div>
        <div className="dev-head-actions">
          <button type="button" className="btn btn-primary" disabled={loading} onClick={() => retry(true)}>
            {loading ? `${t('dev.profile.analysis')}…` : t('dev.profile.analyze')}
          </button>
          <button type="button" className="btn" onClick={handleCopyLink} disabled={!profile}>
            {t('dev.profile.copyLink')}
          </button>
        </div>
      </div>
      {exportNotice ? (
        <p className="dev-notice" role="status">
          {exportNotice}
        </p>
      ) : null}

      {profile ? (
        <div className="dev-cache-line">
          <span>
            {profile.source === 'cache'
              ? lang === 'en'
                ? `Using local cache (cached at ${formatDateTime(profile.cachedAt)}; no GitHub requests within 6 hours)`
                : `使用本机缓存（缓存于 ${formatDateTime(profile.cachedAt)}，6 小时内不重复请求 GitHub）`
              : profile.source === 'stale-cache'
                ? lang === 'en'
                  ? `Rate-limit fallback: using local cache from ${formatDateTime(profile.cachedAt)} (may be out of date)`
                  : `限流回退：使用 ${formatDateTime(profile.cachedAt)} 的本机缓存（可能不是最新）`
                : lang === 'en'
                  ? `Fetched from GitHub and updated cache (${formatDateTime(profile.cachedAt)})`
                  : `已从 GitHub 获取并更新缓存（${formatDateTime(profile.cachedAt)}）`}
          </span>
          <span className="muted">
            {lang === 'en'
              ? 'At most 3 public REST requests per analysis'
              : '最多 3 次公开 REST 请求 / 次分析'}
          </span>
        </div>
      ) : null}

      {warningInfo ? (
        <div className="dev-banner dev-banner-warn" role="status">
          <p>{warningInfo}</p>
          <div className="state-actions">
            <button type="button" className="btn" onClick={() => retry(true)}>
              {t('common.retry')}
            </button>
            <button
              type="button"
              className="btn-link"
              onClick={() => {
                if (advancedRef.current) {
                  advancedRef.current.open = true;
                  advancedRef.current.scrollIntoView({ behavior: 'smooth', block: 'center' });
                }
              }}
            >
              {t('dev.profile.tokenSummary')}
            </button>
          </div>
        </div>
      ) : null}

      {loading ? (
        <DevLoading login={login} />
      ) : errorInfo && !analysis ? (
        <div className="state state-error dev-error-state" role="alert">
          <h2>{errorInfo.title}</h2>
          <p>{errorInfo.body}</p>
          <div className="state-actions">
            <button type="button" className="btn btn-primary" onClick={() => retry(true)}>
              {t('common.retry')}
            </button>
            <a className="btn" href="#/dev">
              {t('dev.profile.switchPlaceholder')}
            </a>
            {error?.kind === 'rate_limit' ? (
              <button
                type="button"
                className="btn-link"
                onClick={() => {
                  if (advancedRef.current) {
                    advancedRef.current.open = true;
                    advancedRef.current.scrollIntoView({ behavior: 'smooth', block: 'center' });
                  }
                }}
              >
                {t('dev.profile.tokenLabel')}
              </button>
            ) : null}
          </div>
        </div>
      ) : analysis ? (
        <>
          {errorInfo ? (
            <div className="dev-banner dev-banner-error" role="alert">
              <p>
                <strong>{errorInfo.title}{lang === 'en' ? ': ' : '：'}</strong>
                {errorInfo.body}
              </p>
              <div className="state-actions">
                <button type="button" className="btn btn-primary" onClick={() => retry(true)}>
                  {t('common.retry')}
                </button>
              </div>
            </div>
          ) : null}
          <DevProfileContent
            analysis={analysis}
            matches={matches}
            suggestions={suggestions}
            markdown={markdown}
            catalogCount={repos.length}
            onCopyMarkdown={handleCopyMarkdown}
            onDownloadMarkdown={handleDownloadMarkdown}
          />
        </>
      ) : null}

      <details className="panel dev-advanced" ref={advancedRef}>
        <summary>{t('dev.profile.tokenSummary')}</summary>
        <div className="dev-token-form">
          <div className="field">
            <label htmlFor="dev-token-input">{t('dev.profile.tokenLabel')}</label>
            <input
              id="dev-token-input"
              type="password"
              value={tokenDraft}
              onChange={(event) => setTokenDraft(event.target.value)}
              placeholder={t('dev.profile.tokenPlaceholder')}
              autoComplete="off"
              spellCheck={false}
            />
          </div>
          <div className="dev-token-actions">
            <button type="button" className="btn btn-primary" onClick={saveTokenAndMaybeAnalyze} disabled={loading}>
              {t('dev.profile.tokenSave')}
            </button>
            <button type="button" className="btn" onClick={clearToken} disabled={!hasToken && !tokenDraft}>
              {t('dev.profile.tokenClear')}
            </button>
          </div>
        </div>
        {tokenNotice ? (
          <p className="dev-notice" role="status">
            {tokenNotice}
          </p>
        ) : null}
        <p className="panel-note">{t('dev.profile.tokenNote')}</p>
        <p className="panel-note">
          {lang === 'en'
            ? `Current status: ${hasToken ? 'session Token set (never displayed or logged)' : 'not set (anonymous requests)'}`
            : `当前状态：${hasToken ? '已设置会话 Token（不会显示或记录）' : '未设置（匿名请求）'}`}
        </p>
      </details>
    </div>
  );
}

function DevLoading({ login }: { login: string }) {
  const { t } = useI18n();
  return (
    <div className="dev-loading" aria-live="polite" aria-busy="true">
      <div className="state state-loading">
        <p>{t('dev.profile.loading', { login })}</p>
        <p className="muted">{t('dev.landing.notes')}</p>
      </div>
      <div className="dev-skeleton-grid" aria-hidden="true">
        <div className="dev-skeleton-block dev-skeleton-wide" />
        <div className="dev-skeleton-block" />
        <div className="dev-skeleton-block" />
      </div>
    </div>
  );
}

function DimBars({ dimensions }: { dimensions: DevDimension[] }) {
  const { lang } = useI18n();
  const en = lang === 'en';
  return (
    <div className="dimension-bars dev-dim-bars">
      {dimensions.map((dimension) => {
        const width = Math.max(2, Math.min(100, dimension.score));
        const label = en ? dimension.labelEn : dimension.label;
        const secondary = en ? dimension.shortLabelEn : dimension.labelEn;
        const hint = en ? dimension.hintEn : dimension.hint;
        const formula = en ? dimension.formulaEn : dimension.formula;
        return (
          <div
            className="dimension-row"
            key={dimension.key}
            title={
              en
                ? `${label}: ${dimension.score.toFixed(1)} / 100. ${hint} Formula: ${formula}`
                : `${label}：${dimension.score.toFixed(1)} / 100。${hint} 公式：${formula}`
            }
          >
            <div className="dimension-row-head">
              <span className="dimension-name">{label}</span>
              <span className="dimension-weight">{secondary}</span>
              <strong className="dimension-score">{dimension.score.toFixed(1)}</strong>
            </div>
            <div className="dimension-track" aria-hidden="true">
              <span className="dimension-fill dev-dim-fill" style={{ width: `${width}%` }} />
            </div>
          </div>
        );
      })}
    </div>
  );
}

function DevProfileContent({
  analysis,
  matches,
  suggestions,
  markdown,
  catalogCount,
  onCopyMarkdown,
  onDownloadMarkdown,
}: {
  analysis: NonNullable<ReturnType<typeof analyzeDevProfile>>;
  matches: DevMatch[];
  suggestions: string[];
  markdown: string;
  catalogCount: number;
  onCopyMarkdown: () => void;
  onDownloadMarkdown: () => void;
}) {
  const { lang, t } = useI18n();
  const { stats, dimensions, narrative, taskPersona } = analysis;
  const avatarUrl = /^https?:\/\//i.test(stats.avatarUrl) ? stats.avatarUrl : '';
  const blogUrl = safeExternalUrl(stats.blog);
  const githubUrl = safeExternalUrl(stats.htmlUrl) ?? `https://github.com/${stats.login}`;

  return (
    <>
      <section className="panel dev-profile-card">
        <div className="dev-identity">
          {avatarUrl ? (
            <img
              className="dev-avatar"
              src={avatarUrl}
              alt={lang === 'en' ? `GitHub avatar of @${stats.login}` : `@${stats.login} 的 GitHub 头像`}
              width={84}
              height={84}
              loading="lazy"
              referrerPolicy="no-referrer"
            />
          ) : (
            <div className="dev-avatar dev-avatar-fallback" aria-hidden="true">
              {stats.login.slice(0, 1).toUpperCase()}
            </div>
          )}
          <div className="dev-identity-main">
            <div className="dev-name-row">
              <h2>{stats.name ?? stats.login}</h2>
              <span className="dev-login">@{stats.login}</span>
              <a className="external-link" href={githubUrl} target="_blank" rel="noopener noreferrer">
                {lang === 'en' ? 'GitHub profile ↗' : 'GitHub 主页 ↗'}
              </a>
            </div>
            {stats.bio ? <p className="dev-bio">{stats.bio}</p> : null}
            <div className="dev-role-row">
              {narrative.roles.map((role) => (
                <span className="dev-role-badge" key={role}>
                  {role}
                </span>
              ))}
              <span className="dev-stage-badge" title={narrative.stage.reason}>
                {lang === 'en'
                  ? `Experience stage: ${narrative.stage.label} (${Math.round(narrative.stage.score)}/${narrative.stage.maxScore})`
                  : `经验阶段：${narrative.stage.label}（${Math.round(narrative.stage.score)}/${narrative.stage.maxScore}）`}
              </span>
            </div>
            <p className="dev-meta-line">
              {stats.location ? `📍 ${stats.location}` : null}
              {stats.company ? ` · 🏢 ${stats.company}` : null}
              {blogUrl ? (
                <>
                  {' · '}
                  <a href={blogUrl} target="_blank" rel="noopener noreferrer">
                    {stats.blog}
                  </a>
                </>
              ) : null}
              {lang === 'en'
                ? ` · Joined GitHub: ${formatDateOnly(stats.accountCreatedAt)}`
                : ` · 加入 GitHub：${formatDateOnly(stats.accountCreatedAt)}`}
            </p>
          </div>
          <div className="dev-export-actions">
            <button type="button" className="btn" onClick={onCopyMarkdown}>
              {t('dev.profile.copyMarkdown')}
            </button>
            <button type="button" className="btn" onClick={onDownloadMarkdown}>
              {t('dev.profile.downloadMarkdown')}
            </button>
          </div>
        </div>

        <div className="dev-stat-grid">
          <div>
            <span className="dev-stat-label">{lang === 'en' ? 'Public repos' : '公开仓库'}</span>
            <strong>{formatInteger(stats.fetchedRepoCount)}</strong>
            <span className="dev-stat-sub">
              {lang === 'en'
                ? `${stats.originalCount} original · ${stats.forkedCount} forks${stats.truncated ? ' · latest 200 only' : ''}`
                : `原创 ${stats.originalCount} · fork ${stats.forkedCount}${stats.truncated ? ' · 仅分析最近 200 个' : ''}`}
            </span>
          </div>
          <div>
            <span className="dev-stat-label">{lang === 'en' ? 'Original Stars' : '原创 Stars'}</span>
            <strong>{formatInteger(stats.originalStars)}</strong>
            <span className="dev-stat-sub">
              {lang === 'en' ? `All Stars ${formatInteger(stats.totalStars)}` : `全部 Stars ${formatInteger(stats.totalStars)}`}
            </span>
          </div>
          <div>
            <span className="dev-stat-label">{lang === 'en' ? 'Original Forks' : '原创 Forks'}</span>
            <strong>{formatInteger(stats.originalForks)}</strong>
            <span className="dev-stat-sub">
              {lang === 'en'
                ? `Followers ${formatInteger(stats.followers)} · Following ${formatInteger(stats.following)}`
                : `关注者 ${formatInteger(stats.followers)} · 关注 ${formatInteger(stats.following)}`}
            </span>
          </div>
          <div>
            <span className="dev-stat-label">{lang === 'en' ? 'Account age' : '账号年龄'}</span>
            <strong>{lang === 'en' ? `${stats.accountAgeYears.toFixed(1)} yr` : `${stats.accountAgeYears.toFixed(1)} 年`}</strong>
            <span className="dev-stat-sub">{lang === 'en' ? `${stats.accountAgeDays} days` : `${stats.accountAgeDays} 天`}</span>
          </div>
          <div>
            <span className="dev-stat-label">{lang === 'en' ? 'Languages / domains' : '语言 / 领域'}</span>
            <strong>
              {stats.languages.length} / {stats.domains.filter((item) => item.domain !== 'other').length}
            </strong>
            <span className="dev-stat-sub">Topics {stats.topics.length}</span>
          </div>
          <div>
            <span className="dev-stat-label">{lang === 'en' ? 'Latest original push' : '最近原创推送'}</span>
            <strong>{stats.recency.latestPush ? formatDateOnly(stats.recency.latestPush) : '—'}</strong>
            <span className="dev-stat-sub">
              {lang === 'en'
                ? `Active in 90d ${stats.recency.active90}/${stats.originalCount}`
                : `近 90 天活跃 ${stats.recency.active90}/${stats.originalCount}`}
            </span>
          </div>
        </div>
      </section>

      <section className="panel" aria-labelledby="dev-narrative-title">
        <div className="panel-head">
          <h2 id="dev-narrative-title">{t('dev.profile.narrativeTitle')}</h2>
          <span className="dev-section-note">
            {lang === 'en'
              ? 'Generated deterministically from public data; no speculative facts'
              : '仅用公开数据规则生成，不含推测性事实'}
          </span>
        </div>
        <p className="dev-narrative">{narrative.narrative}</p>
        <p className="dev-role-evidence">{narrative.roleEvidence}</p>
        <p className="dev-stage-note">{narrative.stage.reason}</p>
        <div className="dev-strength-caution">
          <div className="dev-strength">
            <h3>{lang === 'en' ? 'Strengths' : '优势信号'}</h3>
            <ul>
              {narrative.strengths.map((item) => (
                <li key={item}>{item}</li>
              ))}
            </ul>
          </div>
          <div className="dev-caution">
            <h3>{lang === 'en' ? 'Caveats / data boundaries' : '注意事项 / 数据边界'}</h3>
            <ul>
              {narrative.cautions.map((item) => (
                <li key={item}>{item}</li>
              ))}
            </ul>
          </div>
        </div>
      </section>

      <section className="panel" aria-labelledby="dev-radar-title">
        <div className="panel-head">
          <h2 id="dev-radar-title">{t('dev.profile.radarTitle')}</h2>
          <span className="dev-section-note">
            {lang === 'en'
              ? 'Hover dimension bars for formulas; log/capped scales, not code quality'
              : '悬停维度条可查看公式；对数/封顶尺度，不代表代码质量'}
          </span>
        </div>
        <div className="dev-radar-layout">
          <div className="dev-radar-chart">
            <DevRadar dimensions={dimensions} />
          </div>
          <DimBars dimensions={dimensions} />
        </div>
        <details className="dev-formula-details">
          <summary>{lang === 'en' ? 'View six-dimension formulas and notes' : '查看六维公式与口径说明'}</summary>
          <div className="dimension-docs">
            {dimensions.map((dimension) => (
              <div className="dimension-doc" key={dimension.key}>
                <div className="dimension-doc-head">
                  <strong>{lang === 'en' ? dimension.labelEn : dimension.label}</strong>
                  <span>{lang === 'en' ? dimension.shortLabelEn : dimension.labelEn}</span>
                </div>
                <p>{lang === 'en' ? dimension.formulaEn : dimension.formula}</p>
                <p>{lang === 'en' ? dimension.hintEn : dimension.hint}</p>
              </div>
            ))}
          </div>
        </details>
      </section>

      <div className="dev-two-col">
        <section className="panel" aria-labelledby="dev-lang-title">
          <h2 id="dev-lang-title">{t('dev.profile.languagesTitle')}</h2>
          <p className="panel-note">
            {lang === 'en'
              ? 'Based on non-fork original repositories; shares use total original repositories as denominator.'
              : '基于非 fork 原创仓库；占比分母为原创仓库总数。'}
          </p>
          <h3 className="dev-subhead">{lang === 'en' ? 'Top languages' : '主要语言'}</h3>
          {stats.languages.length === 0 ? (
            <p className="empty-note">{lang === 'en' ? 'No original-repository language stats yet.' : '暂无原创仓库语言统计。'}</p>
          ) : (
            <div className="dev-share-list">
              {stats.languages.slice(0, 8).map((item) => (
                <div className="dev-share-row" key={item.language}>
                  <span className="dev-share-name">{item.language}</span>
                  <span className="dev-share-track" aria-hidden="true">
                    <span style={{ width: `${Math.max(2, Math.round(item.repoShare * 100))}%` }} />
                  </span>
                  <span className="dev-share-value">
                    {lang === 'en' ? `${item.repoCount} repo(s)` : `${item.repoCount} 个`} · {Math.round(item.repoShare * 100)}%
                    {item.stars > 0 ? ` · Stars ${Math.round(item.starsShare * 100)}%` : ''}
                  </span>
                </div>
              ))}
            </div>
          )}
          <h3 className="dev-subhead">{lang === 'en' ? 'Domain distribution (nine catalog categories)' : '领域分布（目录九分类）'}</h3>
          {stats.domains.length === 0 ? (
            <p className="empty-note">{lang === 'en' ? 'No original-repository domain stats yet.' : '暂无原创仓库领域统计。'}</p>
          ) : (
            <div className="dev-share-list">
              {stats.domains.map((item) => (
                <div className="dev-share-row" key={item.domain}>
                  <span className="dev-share-name">{lang === 'en' ? DOMAIN_LABELS_EN[item.domain] ?? t(`domain.${item.domain}`) : DOMAIN_LABELS[item.domain] ?? item.domain}</span>
                  <span className="dev-share-track" aria-hidden="true">
                    <span style={{ width: `${Math.max(2, Math.round(item.repoShare * 100))}%` }} />
                  </span>
                  <span className="dev-share-value">
                    {lang === 'en' ? `${item.repoCount} repo(s)` : `${item.repoCount} 个`} · {Math.round(item.repoShare * 100)}%
                  </span>
                </div>
              ))}
            </div>
          )}
          {stats.topics.length > 0 ? (
            <>
              <h3 className="dev-subhead">Topics</h3>
              <div className="tag-row dev-topic-row">
                {stats.topics.slice(0, 18).map((item) => (
                  <span className="tag dev-topic-chip" key={item.topic}>
                    #{item.topic} ×{item.count}
                  </span>
                ))}
              </div>
            </>
          ) : null}
        </section>

        <section className="panel" aria-labelledby="dev-tasks-title">
          <h2 id="dev-tasks-title">{t('dev.profile.tasksTitle')}</h2>
          <p className="panel-note">
            {lang === 'en'
              ? 'Inferred by rules from languages, domains, Topics and metadata completeness with data evidence; fit is for reference only.'
              : '由语言、领域、Topics 与元信息完整度规则推断，附数据证据；契合度仅供参考。'}
          </p>
          <div className="dev-task-list">
            {taskPersona.map((task) => (
              <article className="dev-task-card" key={task.key}>
                <div className="dev-task-head">
                  <h3>{task.title}</h3>
                  <span className="dev-fit-badge">
                    {lang === 'en' ? `Fit ${task.fit.toFixed(0)}` : `契合度 ${task.fit.toFixed(0)}`}
                  </span>
                </div>
                <p className="dev-task-evidence">{task.evidence}</p>
                <p className="dev-task-suggestion">
                  {lang === 'en' ? `Suggestion: ${task.suggestion}` : `建议：${task.suggestion}`}
                </p>
              </article>
            ))}
          </div>
          <p className="panel-note">
            {lang === 'en'
              ? 'Note: with no original repositories or limited public data, no match evidence is fabricated; only low-fit guidance is shown.'
              : '说明：无原创仓库或公开数据不足时，不会编造匹配证据，只会给出低契合度提示。'}
          </p>
        </section>
      </div>

      <section className="panel" aria-labelledby="dev-repos-title">
        <div className="panel-head">
          <h2 id="dev-repos-title">{t('dev.profile.reposTitle')}</h2>
          <span className="dev-section-note">
            {lang === 'en'
              ? 'Sorted by Stars (ties by latest push); shows forks when all repos are forks'
              : '按 Stars 排序（并列按最近推送）；全部为 fork 时展示 fork'}
          </span>
        </div>
        {stats.topRepos.length === 0 ? (
          <p className="empty-note">
            {lang === 'en'
              ? 'This account has no public repositories to show; they may all be private or none created yet.'
              : '该账号暂无可展示的公开仓库，可能是仓库均为私有或尚未创建公开仓库。'}
          </p>
        ) : (
          <div className="dev-repo-grid">
            {stats.topRepos.map((repo) => (
              <article className="dev-repo-card" key={repo.fullName}>
                <div className="dev-repo-head">
                  <a href={repo.htmlUrl} target="_blank" rel="noopener noreferrer">
                    {repo.fullName}
                  </a>
                  <div className="badge-row">
                    {repo.fork ? <span className="pill">fork</span> : null}
                    {repo.archived ? <span className="pill dev-pill-archived">{t('detail.live.archivedYes')}</span> : null}
                    <span className="pill pill-domain">{t(`domain.${repo.domain}`)}</span>
                  </div>
                </div>
                {repo.description ? (
                  <p className="dev-repo-desc">{repo.description}</p>
                ) : (
                  <p className="dev-repo-desc dev-repo-desc-empty">
                    {lang === 'en' ? 'No repository description' : '暂无仓库描述'}
                  </p>
                )}
                <div className="dev-repo-meta">
                  <span className="pill pill-lang">
                    {repo.language ?? (lang === 'en' ? 'Language not labeled' : '未标注语言')}
                  </span>
                  <span>★ {formatInteger(repo.stars)}</span>
                  <span>{t('detail.live.forks')} {formatInteger(repo.forks)}</span>
                  <span>
                    {lang === 'en' ? `Pushed ${formatDateOnly(repo.pushedAt)}` : `推送 ${formatDateOnly(repo.pushedAt)}`}
                  </span>
                  {repo.license ? (
                    <span>License {repo.license}</span>
                  ) : (
                    <span>{lang === 'en' ? 'No License detected' : '无 License 标识'}</span>
                  )}
                </div>
                {repo.topics.length > 0 ? (
                  <div className="tag-row">
                    {repo.topics.slice(0, 5).map((topic) => (
                      <span className="tag" key={topic}>
                        #{topic}
                      </span>
                    ))}
                  </div>
                ) : null}
              </article>
            ))}
          </div>
        )}
      </section>

      <section className="panel" aria-labelledby="dev-match-title">
        <div className="panel-head">
          <h2 id="dev-match-title">{t('dev.profile.matchTitle')}</h2>
          <span className="dev-section-note">
            {catalogCount > 0
              ? lang === 'en'
                ? `Matched against ${formatInteger(catalogCount)} static catalog projects with a diversity penalty to avoid same-domain crowding`
                : `已基于 ${formatInteger(catalogCount)} 个静态目录项目匹配，多样性惩罚避免同领域扎堆`
              : lang === 'en'
                ? 'Static catalog unavailable'
                : '静态目录暂不可用'}
          </span>
        </div>
        {matches.length === 0 ? (
          <p className="empty-note">
            {lang === 'en'
              ? 'The static catalog is empty or not loaded yet, so no project matches can be generated; the developer profile itself is unaffected. Refresh and retry later.'
              : '静态项目目录为空或尚未加载完成，暂时无法生成项目匹配；开发者侧写本身不受影响。请稍后刷新重试。'}
          </p>
        ) : (
          <div className="dev-match-grid">
            {matches.map((match, index) => (
              <article className="dev-match-card" key={match.repo.full_name}>
                <div className="dev-match-head">
                  <span className="dev-match-rank">#{index + 1}</span>
                  <a className="dev-match-name" href={repoPath(match.repo.full_name, lang)}>
                    {match.repo.full_name}
                  </a>
                  <span
                    className="dev-match-score"
                    title={
                      lang === 'en'
                        ? 'Match score is language/domain/Topics overlap plus catalog health/activity tie-breakers'
                        : '匹配度为语言/领域/Topics 重合度 + 目录健康与活跃平手参考'
                    }
                  >
                    {match.matchScore.toFixed(0)}
                    <small>{lang === 'en' ? ' pts' : ' 分'}</small>
                  </span>
                </div>
                <div className="badge-row">
                  <DomainBadge domain={match.repo.domain} />
                  {match.repo.language ? <span className="pill pill-lang">{match.repo.language}</span> : null}
                  {typeof match.repo.health?.score === 'number' ? (
                    <span className="dev-match-health">
                      <VerdictBadge
                        verdict={match.repo.health.verdict}
                        label={
                          lang === 'en'
                            ? `Health ${formatScore(match.repo.health.score)} · ${localizedVerdictLabel(match.repo.health.verdict, 'en')}`
                            : `健康 ${formatScore(match.repo.health.score)} · ${match.repo.health.verdictLabel}`
                        }
                      />
                    </span>
                  ) : null}
                  <LiveStatusBadge live={match.repo.live} />
                  <ForecastBadge forecast={match.repo.forecast} />
                </div>
                {match.repo.description ? <p className="dev-match-desc">{match.repo.description}</p> : null}
                <ul className="dev-reason-list">
                  {match.reasons.map((reason) => (
                    <li key={reason}>{reason}</li>
                  ))}
                </ul>
                <div className="dev-match-foot">
                  <span className="muted">
                    {lang === 'en' ? `Catalog Stars ${formatInteger(match.repo.stars)}` : `目录 Stars ${formatInteger(match.repo.stars)}`}
                  </span>
                  <a href={repoPath(match.repo.full_name, lang)}>{t('common.viewReport')}</a>
                </div>
              </article>
            ))}
          </div>
        )}
        <p className="panel-note">
          {lang === 'en'
            ? 'Matching logic: language match (45 pts, 2× your original-repo language share, capped) + domain match (25 pts, 2× domain share, capped) + Topics overlap (15 pts) + catalog health/live/forecast-rising reference (up to 15 pts); catalog health is only a tie-breaker and reason, not your skill level.'
            : '匹配逻辑：语言匹配（45 分，按你原创仓库语言占比×2 封顶）+ 领域匹配（25 分，按领域占比×2 封顶）+ Topics 重叠（15 分）+ 目录健康分/实时活跃/预测上升参考（最多 15 分）；目录健康分只作平手参考与理由，不代表你的技能水平。'}
        </p>
      </section>

      <section className="panel" aria-labelledby="dev-suggest-title">
        <h2 id="dev-suggest-title">{t('dev.profile.suggestTitle')}</h2>
        {suggestions.length === 0 ? (
          <p className="empty-note">{lang === 'en' ? 'No suggestions.' : '暂无建议。'}</p>
        ) : (
          <ol className="dev-suggestion-list">
            {suggestions.map((item) => (
              <li key={item}>{item}</li>
            ))}
          </ol>
        )}
        <p className="panel-note">
          {lang === 'en'
            ? 'Suggestions are generated only from the real aggregated fields and catalog matching results; they are not a capability judgement or guarantee. Judge by specific repository code and documentation.'
            : '以上建议只基于本次聚合的真实字段与目录匹配结果生成，不构成能力评价或保证；请结合具体仓库代码与文档判断。'}
        </p>
      </section>

      <section className="panel dev-markdown-panel">
        <div className="panel-head">
          <h2>{t('dev.profile.exportTitle')}</h2>
          <div className="dev-export-actions">
            <button type="button" className="btn" onClick={onCopyMarkdown}>
              {t('dev.profile.copyMarkdown')}
            </button>
            <button type="button" className="btn" onClick={onDownloadMarkdown}>
              {t('dev.profile.downloadMarkdown')}
            </button>
          </div>
        </div>
        <p className="panel-note">
          {lang === 'en'
            ? 'This link can be shared directly (hash route with username); the Markdown includes the narrative, six-dimension scores, representative repositories, task persona and project matches, all generated in your browser.'
            : '当前链接可直接分享（hash 路由，包含用户名）；Markdown 包含侧写、六维分数、代表仓库、任务侧写与项目匹配，全部在浏览器内生成。'}
        </p>
        <details className="dev-markdown-preview">
          <summary>{lang === 'en' ? `Preview Markdown (${markdown.length} chars)` : `预览 Markdown（${markdown.length} 字符）`}</summary>
          <pre>{markdown}</pre>
        </details>
      </section>
    </>
  );
}
