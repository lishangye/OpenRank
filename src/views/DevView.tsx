import { useEffect, useMemo, useRef, useState } from 'react';
import { DevRadar } from '../components/DevRadar';
import { DomainBadge, ForecastBadge, LiveStatusBadge } from '../components/Badges';
import { VerdictBadge } from '../components/Health';
import { formatDateOnly, formatDateTime, formatInteger } from '../lib/format';
import {
  GithubApiError,
  fetchGithubProfile,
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
import { DOMAIN_LABELS, formatScore } from '../lib/health';
import { devHash, repoHash } from '../lib/routes';
import type { Repo } from '../types';

const EXAMPLES = ['antfu', 'torvalds', 'sindresorhus'];

interface DevViewProps {
  username: string | null;
  repos: Repo[];
}

export function DevView({ username, repos }: DevViewProps) {
  if (!username) return <DevLanding />;
  return <DevProfilePanel key={username} rawUsername={username} repos={repos} />;
}

function DevLanding() {
  const [input, setInput] = useState('');
  const [error, setError] = useState('');

  function go(raw: string) {
    const login = normalizeGithubLogin(raw);
    if (!login) {
      setError('请输入合法的 GitHub 用户名（字母、数字或连字符，最长 39 个字符，例如 antfu）。');
      return;
    }
    setError('');
    window.location.hash = devHash(login).slice(1);
  }

  return (
    <div className="dev-view">
      <section className="hero dev-hero">
        <p className="eyebrow">Developer Persona &amp; Project Match</p>
        <h1>开发者侧写 · GitHub 账号画像与项目匹配</h1>
        <p className="hero-sub">
          输入一个 GitHub 用户名，仅用 2–3 次公开 REST 请求在浏览器内聚合公开仓库，生成六维画像、中文侧写、任务侧写，并结合 OpenRank
          静态目录推荐匹配项目。全部计算在本机浏览器完成，不上传任何数据。
        </p>
        <form
          className="dev-search-form"
          onSubmit={(event) => {
            event.preventDefault();
            go(input);
          }}
        >
          <label htmlFor="dev-login-input" className="sr-only">
            GitHub 用户名
          </label>
          <input
            id="dev-login-input"
            type="text"
            placeholder="GitHub 用户名，如 antfu / torvalds / sindresorhus"
            value={input}
            onChange={(event) => {
              setInput(event.target.value);
              if (error) setError('');
            }}
            autoComplete="off"
            spellCheck={false}
          />
          <button type="submit" className="btn btn-primary">
            生成开发者侧写
          </button>
        </form>
        {error ? (
          <p className="dev-inline-error" role="alert">
            {error}
          </p>
        ) : null}
        <div className="dev-examples" aria-label="示例账号">
          <span>试试示例：</span>
          {EXAMPLES.map((name) => (
            <a className="dev-example-chip" href={devHash(name)} key={name}>
              @{name}
            </a>
          ))}
        </div>
        <p className="dev-privacy">
          隐私说明：GitHub 公开数据请求仅发往 api.github.com；画像与匹配全部在浏览器内计算，不上传、不存储到服务器；结果按用户名缓存在本机
          localStorage 6 小时；可选 Token 仅存 sessionStorage。
        </p>
      </section>

      <section className="dev-landing-grid" aria-label="功能说明">
        <article className="panel dev-feature-card">
          <h2>六维公开画像</h2>
          <p>
            基于公开仓库聚合 Stars、Forks、语言、领域、Topics、近期推送与元信息完整度，按透明公式计算社区影响力、项目产出、维护活跃、技术广度、工程规范、协作开放度六维分数（0–100）。
          </p>
        </article>
        <article className="panel dev-feature-card">
          <h2>开发者侧写 &amp; 任务侧写</h2>
          <p>
            只用真实聚合数据生成确定性中文叙述、角色标签、经验阶段、优势与注意事项，并推断适合参与的协作任务类型及其数据证据，不编造经历。
          </p>
        </article>
        <article className="panel dev-feature-card">
          <h2>结合目录的项目匹配</h2>
          <p>
            将你的语言、领域与 Topics 同 OpenRank 目录 263 个项目的领域/语言/标签比对，结合目录健康分、实时活跃与预测信号做多样性推荐，并链接到体检报告。
          </p>
        </article>
      </section>

      <section className="panel dev-landing-notes">
        <h2>使用说明与边界</h2>
        <ul className="about-list">
          <li>
            GitHub 匿名 API 限制为每 IP 每小时 60 次；每次查询最多 3 次请求（用户信息 + 最多 2 页仓库），命中 6
            小时本机缓存时不重复请求。限流时会显示重置时间，并优先回退到旧缓存。
          </li>
          <li>
            使用 fork 的仓库只统计数量，不进入原创项目的语言/领域/健康类指标；所有分数采用对数或封顶尺度，仅反映公开信号，不代表代码质量或真实资历。
          </li>
          <li>
            项目匹配只把目录健康分/实时信号作为平手参考与推荐理由，不把它们当作你的技能水平；推荐结果固定确定性排序，可复现。
          </li>
          <li>
            这是纯静态前端功能，不需要登录、后端或密钥；输入任意公开 GitHub 用户名即可生成可分享的 <code>#/dev/&lt;username&gt;</code> 链接。
          </li>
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

function describeError(error: GithubApiError, login: string): { title: string; body: string } {
  switch (error.kind) {
    case 'invalid_user':
      return {
        title: '用户名格式不正确',
        body: 'GitHub 用户名只能包含字母、数字与单个连字符，且不能以连字符开头或结尾。',
      };
    case 'not_found':
      return {
        title: `未找到 GitHub 用户 @${login}`,
        body: '请检查用户名拼写；该账号可能不存在、已改名或已注销。',
      };
    case 'rate_limit': {
      const reset = formatResetTime(error.rateLimit.resetAt);
      const quota =
        error.rateLimit.remaining !== null && error.rateLimit.limit !== null
          ? `（剩余 ${error.rateLimit.remaining}/${error.rateLimit.limit}）`
          : '';
      return {
        title: 'GitHub API 请求触发限流',
        body:
          `GitHub 匿名 API 配额受限${quota}。预计重置时间：${reset}。` +
          '每次查询最多使用 3 次请求；你可以在高级选项中填写可选 GitHub Token（仅保存在本会话 sessionStorage，仅发送到 api.github.com）以提高配额，或稍后重试。',
      };
    }
    case 'network':
      return {
        title: '网络请求失败',
        body: '无法连接 api.github.com，请检查网络连接、代理或浏览器拦截设置后重试。',
      };
    case 'aborted':
      return { title: '请求已取消', body: '请重试。' };
    default:
      return {
        title: 'GitHub 数据获取失败',
        body: `${error.message} 请稍后重试；若持续失败，可检查 GitHub 服务状态。`,
      };
  }
}

function safeExternalUrl(value: string | null | undefined): string | null {
  if (!value) return null;
  const trimmed = value.trim();
  if (/^https?:\/\//i.test(trimmed)) return trimmed;
  if (/^[\w.-]+\.[a-z]{2,}(\/.*)?$/i.test(trimmed)) return `https://${trimmed}`;
  return null;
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

function DevProfilePanel({ rawUsername, repos }: { rawUsername: string; repos: Repo[] }) {
  const loginResult = useMemo(() => normalizeGithubLogin(rawUsername), [rawUsername]);
  const login = loginResult ?? rawUsername.trim();
  const [profile, setProfile] = useState<LoadedProfile | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<GithubApiError | null>(null);
  const [warning, setWarning] = useState<string | null>(null);
  const [request, setRequest] = useState<{ nonce: number; force: boolean }>({ nonce: 0, force: false });
  const tokenRef = useRef(readGithubToken(window.sessionStorage));
  const [hasToken, setHasToken] = useState(() => Boolean(tokenRef.current));
  const [tokenDraft, setTokenDraft] = useState(() => tokenRef.current);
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
          setWarning(
            `GitHub API 触发限流（预计重置时间：${formatResetTime(ghError.rateLimit.resetAt)}）。` +
              `已回退到 ${formatDateTime(cached.entry.cachedAt)} 的本机缓存结果，数据可能不是最新；可在高级选项中填写可选 Token 后点击「重新分析」，或稍后重试。`,
          );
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
  }, [loginResult, login, request]);

  const analysis = useMemo(() => {
    if (!profile) return null;
    return analyzeDevProfile(
      {
        user: profile.payload.user,
        repos: profile.payload.repos,
        truncated: profile.payload.truncated,
      },
      { now: Date.now() },
    );
  }, [profile]);

  const matches = useMemo(
    () => (analysis ? matchReposForDeveloper(analysis.stats, repos, { limit: 8 }) : []),
    [analysis, repos],
  );
  const suggestions = useMemo(
    () => (analysis ? buildLearningSuggestions(analysis.stats, matches) : []),
    [analysis, matches],
  );
  const markdown = useMemo(
    () => (analysis ? buildDevMarkdown(analysis, matches, suggestions) : ''),
    [analysis, matches, suggestions],
  );

  const profileUrl =
    typeof window !== 'undefined' && profile
      ? `${window.location.origin}${window.location.pathname}${devHash(profile.payload.user.login)}`
      : '';

  function retry(force = true) {
    setRequest((previous) => ({ nonce: previous.nonce + 1, force }));
  }

  function handleNewLogin(event: React.FormEvent) {
    event.preventDefault();
    const next = normalizeGithubLogin(newLogin);
    if (!next) {
      setNewLoginError('请输入合法的 GitHub 用户名，例如 antfu。');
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
    setTokenNotice(
      nextToken
        ? 'Token 已保存到当前标签页的 sessionStorage（关闭标签页即失效），仅会发送到 api.github.com。'
        : '已清除会话 Token，将使用匿名 GitHub API 配额。',
    );
    retry(true);
  }

  function clearToken() {
    setTokenDraft('');
    saveGithubToken(window.sessionStorage, '');
    tokenRef.current = '';
    setHasToken(false);
    setTokenNotice('已清除会话 Token，将使用匿名 GitHub API 配额。');
  }

  async function handleCopyMarkdown() {
    const ok = await copyToClipboard(markdown);
    setExportNotice(ok ? '已复制 Markdown 画像到剪贴板。' : '复制失败，请使用「下载 .md」或手动选择文本。');
  }

  function handleDownloadMarkdown() {
    const name = `openrank-dev-${profile?.payload.user.login ?? login}.md`;
    downloadTextFile(name, markdown);
    setExportNotice(`已生成 ${name}。`);
  }

  async function handleCopyLink() {
    const ok = await copyToClipboard(profileUrl);
    setExportNotice(ok ? '已复制分享链接。' : '复制失败，请手动复制地址栏链接。');
  }

  const errorInfo = error ? describeError(error, login) : null;

  return (
    <div className="dev-view dev-profile-view">
      <div className="dev-topbar">
        <a className="back-link" href="#/dev">
          ← 开发者侧写首页
        </a>
        <form className="dev-compact-form" onSubmit={handleNewLogin}>
          <label htmlFor="dev-switch-input" className="sr-only">
            分析另一个 GitHub 用户
          </label>
          <input
            id="dev-switch-input"
            type="text"
            placeholder="换一个 GitHub 用户名"
            value={newLogin}
            onChange={(event) => {
              setNewLogin(event.target.value);
              if (newLoginError) setNewLoginError('');
            }}
            autoComplete="off"
            spellCheck={false}
          />
          <button type="submit" className="btn">
            分析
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
            @{login} · 开发者侧写
          </h1>
          <p className="muted">
            公开数据画像 · 六维透明公式 · 任务侧写 · OpenRank 目录项目匹配
          </p>
        </div>
        <div className="dev-head-actions">
          <button type="button" className="btn btn-primary" disabled={loading} onClick={() => retry(true)}>
            {loading ? '分析中…' : '重新分析'}
          </button>
          <button type="button" className="btn" onClick={handleCopyLink} disabled={!profile}>
            复制分享链接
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
              ? `使用本机缓存（缓存于 ${formatDateTime(profile.cachedAt)}，6 小时内不重复请求 GitHub）`
              : profile.source === 'stale-cache'
                ? `限流回退：使用 ${formatDateTime(profile.cachedAt)} 的本机缓存（可能不是最新）`
                : `已从 GitHub 获取并更新缓存（${formatDateTime(profile.cachedAt)}）`}
          </span>
          <span className="muted">最多 3 次公开 REST 请求 / 次分析</span>
        </div>
      ) : null}

      {warning ? (
        <div className="dev-banner dev-banner-warn" role="status">
          <p>{warning}</p>
          <div className="state-actions">
            <button type="button" className="btn" onClick={() => retry(true)}>
              重试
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
              打开高级选项（可选 Token）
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
              重试
            </button>
            <a className="btn" href="#/dev">
              换一个用户名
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
                填写可选 Token
              </button>
            ) : null}
          </div>
        </div>
      ) : analysis ? (
        <>
          {errorInfo ? (
            <div className="dev-banner dev-banner-error" role="alert">
              <p>
                <strong>{errorInfo.title}：</strong>
                {errorInfo.body}
              </p>
              <div className="state-actions">
                <button type="button" className="btn btn-primary" onClick={() => retry(true)}>
                  重试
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
        <summary>高级选项：可选 GitHub Token（仅保存在本会话 sessionStorage）</summary>
        <div className="dev-token-form">
          <div className="field">
            <label htmlFor="dev-token-input">GitHub Token（可选，password 输入）</label>
            <input
              id="dev-token-input"
              type="password"
              value={tokenDraft}
              onChange={(event) => setTokenDraft(event.target.value)}
              placeholder="ghp_… / github_pat_…（留空表示匿名请求）"
              autoComplete="off"
              spellCheck={false}
            />
          </div>
          <div className="dev-token-actions">
            <button type="button" className="btn btn-primary" onClick={saveTokenAndMaybeAnalyze} disabled={loading}>
              保存并重新分析
            </button>
            <button type="button" className="btn" onClick={clearToken} disabled={!hasToken && !tokenDraft}>
              清除 Token
            </button>
          </div>
        </div>
        {tokenNotice ? (
          <p className="dev-notice" role="status">
            {tokenNotice}
          </p>
        ) : null}
        <p className="panel-note">
          可选：匿名 GitHub API 限制为每 IP 每小时 60 次；填写 Token 可提高配额。Token 仅保存在当前标签页的 sessionStorage，不会写入
          localStorage、URL 或日志，也只会发送到 api.github.com；关闭标签页即失效。建议使用只读/细粒度 Token，或保持匿名。
        </p>
        <p className="panel-note">当前状态：{hasToken ? '已设置会话 Token（不会显示或记录）' : '未设置（匿名请求）'}</p>
      </details>
    </div>
  );
}

function DevLoading({ login }: { login: string }) {
  return (
    <div className="dev-loading" aria-live="polite" aria-busy="true">
      <div className="state state-loading">
        <p>正在获取 @{login} 的 GitHub 公开数据并生成侧写…</p>
        <p className="muted">通常只需要 2–3 次 GitHub API 请求；命中 6 小时本机缓存时不会重复请求。</p>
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
  return (
    <div className="dimension-bars dev-dim-bars">
      {dimensions.map((dimension) => {
        const width = Math.max(2, Math.min(100, dimension.score));
        return (
          <div
            className="dimension-row"
            key={dimension.key}
            title={`${dimension.label}：${dimension.score.toFixed(1)} / 100。${dimension.hint} 公式：${dimension.formula}`}
          >
            <div className="dimension-row-head">
              <span className="dimension-name">{dimension.label}</span>
              <span className="dimension-weight">{dimension.labelEn}</span>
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
              alt={`@${stats.login} 的 GitHub 头像`}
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
                GitHub 主页 ↗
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
                经验阶段：{narrative.stage.label}（{Math.round(narrative.stage.score)}/{narrative.stage.maxScore}）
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
              {` · 加入 GitHub：${formatDateOnly(stats.accountCreatedAt)}`}
            </p>
          </div>
          <div className="dev-export-actions">
            <button type="button" className="btn" onClick={onCopyMarkdown}>
              复制 Markdown
            </button>
            <button type="button" className="btn" onClick={onDownloadMarkdown}>
              下载 .md
            </button>
          </div>
        </div>

        <div className="dev-stat-grid">
          <div>
            <span className="dev-stat-label">公开仓库</span>
            <strong>{formatInteger(stats.fetchedRepoCount)}</strong>
            <span className="dev-stat-sub">
              原创 {stats.originalCount} · fork {stats.forkedCount}
              {stats.truncated ? ' · 仅分析最近 200 个' : ''}
            </span>
          </div>
          <div>
            <span className="dev-stat-label">原创 Stars</span>
            <strong>{formatInteger(stats.originalStars)}</strong>
            <span className="dev-stat-sub">全部 Stars {formatInteger(stats.totalStars)}</span>
          </div>
          <div>
            <span className="dev-stat-label">原创 Forks</span>
            <strong>{formatInteger(stats.originalForks)}</strong>
            <span className="dev-stat-sub">关注者 {formatInteger(stats.followers)} · 关注 {formatInteger(stats.following)}</span>
          </div>
          <div>
            <span className="dev-stat-label">账号年龄</span>
            <strong>{stats.accountAgeYears.toFixed(1)} 年</strong>
            <span className="dev-stat-sub">{stats.accountAgeDays} 天</span>
          </div>
          <div>
            <span className="dev-stat-label">语言 / 领域</span>
            <strong>
              {stats.languages.length} / {stats.domains.filter((item) => item.domain !== 'other').length}
            </strong>
            <span className="dev-stat-sub">Topics {stats.topics.length}</span>
          </div>
          <div>
            <span className="dev-stat-label">最近原创推送</span>
            <strong>{stats.recency.latestPush ? formatDateOnly(stats.recency.latestPush) : '—'}</strong>
            <span className="dev-stat-sub">
              近 90 天活跃 {stats.recency.active90}/{stats.originalCount}
            </span>
          </div>
        </div>
      </section>

      <section className="panel" aria-labelledby="dev-narrative-title">
        <div className="panel-head">
          <h2 id="dev-narrative-title">开发者侧写</h2>
          <span className="dev-section-note">仅用公开数据规则生成，不含推测性事实</span>
        </div>
        <p className="dev-narrative">{narrative.narrative}</p>
        <p className="dev-role-evidence">{narrative.roleEvidence}</p>
        <p className="dev-stage-note">{narrative.stage.reason}</p>
        <div className="dev-strength-caution">
          <div className="dev-strength">
            <h3>优势信号</h3>
            <ul>
              {narrative.strengths.map((item) => (
                <li key={item}>{item}</li>
              ))}
            </ul>
          </div>
          <div className="dev-caution">
            <h3>注意事项 / 数据边界</h3>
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
          <h2 id="dev-radar-title">六维公开画像（0–100）</h2>
          <span className="dev-section-note">悬停维度条可查看公式；对数/封顶尺度，不代表代码质量</span>
        </div>
        <div className="dev-radar-layout">
          <div className="dev-radar-chart">
            <DevRadar dimensions={dimensions} />
          </div>
          <DimBars dimensions={dimensions} />
        </div>
        <details className="dev-formula-details">
          <summary>查看六维公式与口径说明</summary>
          <div className="dimension-docs">
            {dimensions.map((dimension) => (
              <div className="dimension-doc" key={dimension.key}>
                <div className="dimension-doc-head">
                  <strong>{dimension.label}</strong>
                  <span>{dimension.labelEn}</span>
                </div>
                <p>{dimension.formula}</p>
                <p>{dimension.hint}</p>
              </div>
            ))}
          </div>
        </details>
      </section>

      <div className="dev-two-col">
        <section className="panel" aria-labelledby="dev-lang-title">
          <h2 id="dev-lang-title">语言与领域分布</h2>
          <p className="panel-note">基于非 fork 原创仓库；占比分母为原创仓库总数。</p>
          <h3 className="dev-subhead">主要语言</h3>
          {stats.languages.length === 0 ? (
            <p className="empty-note">暂无原创仓库语言统计。</p>
          ) : (
            <div className="dev-share-list">
              {stats.languages.slice(0, 8).map((item) => (
                <div className="dev-share-row" key={item.language}>
                  <span className="dev-share-name">{item.language}</span>
                  <span className="dev-share-track" aria-hidden="true">
                    <span style={{ width: `${Math.max(2, Math.round(item.repoShare * 100))}%` }} />
                  </span>
                  <span className="dev-share-value">
                    {item.repoCount} 个 · {Math.round(item.repoShare * 100)}%
                    {item.stars > 0 ? ` · Stars ${Math.round(item.starsShare * 100)}%` : ''}
                  </span>
                </div>
              ))}
            </div>
          )}
          <h3 className="dev-subhead">领域分布（目录九分类）</h3>
          {stats.domains.length === 0 ? (
            <p className="empty-note">暂无原创仓库领域统计。</p>
          ) : (
            <div className="dev-share-list">
              {stats.domains.map((item) => (
                <div className="dev-share-row" key={item.domain}>
                  <span className="dev-share-name">{DOMAIN_LABELS[item.domain] ?? item.domain}</span>
                  <span className="dev-share-track" aria-hidden="true">
                    <span style={{ width: `${Math.max(2, Math.round(item.repoShare * 100))}%` }} />
                  </span>
                  <span className="dev-share-value">
                    {item.repoCount} 个 · {Math.round(item.repoShare * 100)}%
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
          <h2 id="dev-tasks-title">任务侧写 · 适合参与的协作任务类型</h2>
          <p className="panel-note">由语言、领域、Topics 与元信息完整度规则推断，附数据证据；契合度仅供参考。</p>
          <div className="dev-task-list">
            {taskPersona.map((task) => (
              <article className="dev-task-card" key={task.key}>
                <div className="dev-task-head">
                  <h3>{task.title}</h3>
                  <span className="dev-fit-badge">契合度 {task.fit.toFixed(0)}</span>
                </div>
                <p className="dev-task-evidence">{task.evidence}</p>
                <p className="dev-task-suggestion">建议：{task.suggestion}</p>
              </article>
            ))}
          </div>
          <p className="panel-note">
            说明：无原创仓库或公开数据不足时，不会编造匹配证据，只会给出低契合度提示。
          </p>
        </section>
      </div>

      <section className="panel" aria-labelledby="dev-repos-title">
        <div className="panel-head">
          <h2 id="dev-repos-title">代表仓库（Top 6）</h2>
          <span className="dev-section-note">按 Stars 排序（并列按最近推送）；全部为 fork 时展示 fork</span>
        </div>
        {stats.topRepos.length === 0 ? (
          <p className="empty-note">该账号暂无可展示的公开仓库，可能是仓库均为私有或尚未创建公开仓库。</p>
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
                    {repo.archived ? <span className="pill dev-pill-archived">已归档</span> : null}
                    <span className="pill pill-domain">{DOMAIN_LABELS[repo.domain] ?? repo.domain}</span>
                  </div>
                </div>
                {repo.description ? (
                  <p className="dev-repo-desc">{repo.description}</p>
                ) : (
                  <p className="dev-repo-desc dev-repo-desc-empty">暂无仓库描述</p>
                )}
                <div className="dev-repo-meta">
                  <span className="pill pill-lang">{repo.language ?? '未标注语言'}</span>
                  <span>★ {formatInteger(repo.stars)}</span>
                  <span>Forks {formatInteger(repo.forks)}</span>
                  <span>推送 {formatDateOnly(repo.pushedAt)}</span>
                  {repo.license ? <span>License {repo.license}</span> : <span>无 License 标识</span>}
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
          <h2 id="dev-match-title">项目匹配 · 来自 OpenRank 目录</h2>
          <span className="dev-section-note">
            {catalogCount > 0
              ? `已基于 ${formatInteger(catalogCount)} 个静态目录项目匹配，多样性惩罚避免同领域扎堆`
              : '静态目录暂不可用'}
          </span>
        </div>
        {matches.length === 0 ? (
          <p className="empty-note">
            静态项目目录为空或尚未加载完成，暂时无法生成项目匹配；开发者侧写本身不受影响。请稍后刷新重试。
          </p>
        ) : (
          <div className="dev-match-grid">
            {matches.map((match, index) => (
              <article className="dev-match-card" key={match.repo.full_name}>
                <div className="dev-match-head">
                  <span className="dev-match-rank">#{index + 1}</span>
                  <a className="dev-match-name" href={repoHash(match.repo.full_name)}>
                    {match.repo.full_name}
                  </a>
                  <span className="dev-match-score" title="匹配度为语言/领域/Topics 重合度 + 目录健康与活跃平手参考">
                    {match.matchScore.toFixed(0)}
                    <small> 分</small>
                  </span>
                </div>
                <div className="badge-row">
                  <DomainBadge domain={match.repo.domain} />
                  {match.repo.language ? <span className="pill pill-lang">{match.repo.language}</span> : null}
                  {typeof match.repo.health?.score === 'number' ? (
                    <span className="dev-match-health">
                      <VerdictBadge verdict={match.repo.health.verdict} label={`健康 ${formatScore(match.repo.health.score)} · ${match.repo.health.verdictLabel}`} />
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
                  <span className="muted">目录 Stars {formatInteger(match.repo.stars)}</span>
                  <a href={repoHash(match.repo.full_name)}>查看体检报告 →</a>
                </div>
              </article>
            ))}
          </div>
        )}
        <p className="panel-note">
          匹配逻辑：语言匹配（45 分，按你原创仓库语言占比×2 封顶）+ 领域匹配（25 分，按领域占比×2 封顶）+ Topics 重叠（15
          分）+ 目录健康分/实时活跃/预测上升参考（最多 15 分）；目录健康分只作平手参考与理由，不代表你的技能水平。
        </p>
      </section>

      <section className="panel" aria-labelledby="dev-suggest-title">
        <h2 id="dev-suggest-title">任务 / 学习建议</h2>
        {suggestions.length === 0 ? (
          <p className="empty-note">暂无建议。</p>
        ) : (
          <ol className="dev-suggestion-list">
            {suggestions.map((item) => (
              <li key={item}>{item}</li>
            ))}
          </ol>
        )}
        <p className="panel-note">
          以上建议只基于本次聚合的真实字段与目录匹配结果生成，不构成能力评价或保证；请结合具体仓库代码与文档判断。
        </p>
      </section>

      <section className="panel dev-markdown-panel">
        <div className="panel-head">
          <h2>Markdown 导出 / 分享</h2>
          <div className="dev-export-actions">
            <button type="button" className="btn" onClick={onCopyMarkdown}>
              复制 Markdown
            </button>
            <button type="button" className="btn" onClick={onDownloadMarkdown}>
              下载 .md
            </button>
          </div>
        </div>
        <p className="panel-note">
          当前链接可直接分享（hash 路由，包含用户名）；Markdown
          包含侧写、六维分数、代表仓库、任务侧写与项目匹配，全部在浏览器内生成。
        </p>
        <details className="dev-markdown-preview">
          <summary>预览 Markdown（{markdown.length} 字符）</summary>
          <pre>{markdown}</pre>
        </details>
      </section>
    </>
  );
}
