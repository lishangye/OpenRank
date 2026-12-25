import { useEffect, useMemo, useState } from 'react';
import {
  DomainBadge,
  ForecastBadge,
  LiveStatusBadge,
  ReviewSourceBadge,
  SegmentBadges,
  TrendBadge,
} from '../components/Badges';
import { ForecastChart } from '../components/ForecastChart';
import {
  DimensionBars,
  GuardrailCallout,
  HealthBadge,
  RadarChart,
  RiskCountBadge,
  RiskFlagsList,
  VerdictBadge,
} from '../components/Health';
import { TrendChart, type TrendPoint } from '../components/TrendChart';
import { useActionPlan } from '../hooks/useLocalUserData';
import type { ToggleCompareResult } from '../lib/compare';
import { loadRepoShard } from '../lib/data';
import { formatDateOnly, formatDateTime, formatInteger, formatOpenrank } from '../lib/format';
import {
  GithubApiError,
  formatResetTime,
  readGithubToken,
  saveGithubToken,
} from '../lib/github';
import {
  DIMENSION_DESCRIPTIONS,
  DIMENSION_LABELS,
  DIMENSION_ORDER,
  DIMENSION_WEIGHTS,
  DOMAIN_LABELS,
  HEALTH_MODEL_VERSION,
  buildEvidenceRows,
  buildMarkdownReport,
  findSimilarRepos,
  formatScore,
  formatSignedPercent,
  liveActivityLabel,
  notableRiskCount,
  windowStats,
} from '../lib/health';
import { OPENDIGGER_URL, REPO_REQUEST_URL, safeExternalUrl } from '../lib/links';
import { runLiveRepoCheck, type LiveRepoResult } from '../lib/liveRepo';
import {
  buildAudienceHints,
  CATEGORY_LABELS,
  generateRecommendations,
  PRIORITY_LABELS,
} from '../lib/recommendations';
import { SEGMENT_LABELS } from '../lib/repos';
import { compareHash, repoHash } from '../lib/routes';
import { computeTrend } from '../lib/trend';
import type { DatasetMeta, IndexRepo, Repo, RepoSource } from '../types';

interface DetailViewProps {
  owner: string;
  name: string;
  indexRepo: IndexRepo | undefined;
  allRepos: IndexRepo[];
  meta?: DatasetMeta | null;
  catalogLoading: boolean;
  catalogError: string | null;
  favorites: ReadonlySet<string>;
  onToggleFavorite: (fullName: string) => void;
  notes: Record<string, string>;
  onNoteChange: (fullName: string, text: string) => void;
  compare: ReadonlySet<string>;
  onToggleCompare: (fullName: string) => ToggleCompareResult;
}

const SHARD_LOAD_ERROR = '详情分片加载失败';

const SOURCE_LABELS: Record<RepoSource, string> = {
  legacy: '历史基线（rankopen.sql 转换，已补充 OpenDigger 指标）',
  github: 'GitHub Search API（新仓库雷达）',
  manual: '手动收录（scripts/sources.json）',
  curated: '精选成熟项目（scripts/curated-repos.json）',
};

export function DetailView({
  owner,
  name,
  indexRepo,
  allRepos,
  meta = null,
  catalogLoading,
  catalogError,
  favorites,
  onToggleFavorite,
  notes,
  onNoteChange,
  compare,
  onToggleCompare,
}: DetailViewProps) {
  const [exportState, setExportState] = useState('');
  const [compareNotice, setCompareNotice] = useState('');
  const [recLang, setRecLang] = useState<'zh' | 'en'>('zh');
  const { actionPlan, toggleAction } = useActionPlan();

  const [shardRepo, setShardRepo] = useState<Repo | null>(null);
  const [shardLoading, setShardLoading] = useState(false);
  const [shardError, setShardError] = useState<string | null>(null);
  const [shardRetryKey, setShardRetryKey] = useState(0);
  const [liveResult, setLiveResult] = useState<LiveRepoResult | null>(null);
  const [liveLoading, setLiveLoading] = useState(false);
  const [liveError, setLiveError] = useState<GithubApiError | null>(null);
  const [liveRetryKey, setLiveRetryKey] = useState(0);
  const [tokenDraft, setTokenDraft] = useState(() => readGithubToken(typeof window !== 'undefined' ? window.sessionStorage : null));
  const [tokenNotice, setTokenNotice] = useState('');
  const [hasToken, setHasToken] = useState(() => Boolean(readGithubToken(typeof window !== 'undefined' ? window.sessionStorage : null)));

  const repo = indexRepo ? shardRepo : liveResult?.repo ?? null;

  // Load full detail shard on demand when the repo is in the catalog index.
  useEffect(() => {
    if (!indexRepo) return;
    let cancelled = false;
    const controller = new AbortController();
    setShardLoading(true);
    setShardError(null);
    loadRepoShard(indexRepo.owner, indexRepo.repo, controller.signal)
      .then((data) => {
        if (cancelled) return;
        setShardRepo(data);
        setShardLoading(false);
      })
      .catch((error: unknown) => {
        if (cancelled) return;
        if (error instanceof DOMException && error.name === 'AbortError') return;
        setShardError(error instanceof Error ? error.message : String(error));
        setShardLoading(false);
      });
    return () => {
      cancelled = true;
      controller.abort();
    };
  }, [indexRepo, shardRetryKey]);

  // Repo not in catalog: run browser-direct live health check automatically.
  useEffect(() => {
    if (indexRepo || catalogLoading) return;
    let cancelled = false;
    const controller = new AbortController();
    setLiveLoading(true);
    setLiveError(null);
    const token = readGithubToken(window.sessionStorage);
    runLiveRepoCheck(owner, name, {
      meta,
      token,
      storage: window.localStorage,
      signal: controller.signal,
    })
      .then((result) => {
        if (cancelled) return;
        setLiveResult(result);
        setLiveLoading(false);
      })
      .catch((error: unknown) => {
        if (cancelled) return;
        if (error instanceof DOMException && error.name === 'AbortError') return;
        const ghError =
          error instanceof GithubApiError
            ? error
            : new GithubApiError('network', error instanceof Error ? error.message : '网络请求失败，请稍后重试。');
        if (ghError.kind === 'aborted') return;
        setLiveError(ghError);
        setLiveLoading(false);
      });
    return () => {
      cancelled = true;
      controller.abort();
    };
  }, [indexRepo, catalogLoading, catalogError, owner, name, meta, liveRetryKey]);

  const similar = useMemo(
    () => (repo ? findSimilarRepos(repo, allRepos, 4) : []),
    [repo, allRepos],
  );
  const recommendations = useMemo(
    () => (repo ? generateRecommendations(repo) : []),
    [repo],
  );
  const audienceHints = useMemo(() => (repo ? buildAudienceHints(repo) : []), [repo]);

  const backLink = (
    <a className="back-link" href="#/">
      ← 返回体检雷达
    </a>
  );

  function saveLiveToken() {
    saveGithubToken(window.sessionStorage, tokenDraft);
    const next = tokenDraft.trim();
    setHasToken(Boolean(next));
    setTokenNotice(next ? 'Token 已保存到当前标签页 sessionStorage，仅会发送到 api.github.com。' : '已清除 Token，将使用匿名配额。');
    setLiveRetryKey((key) => key + 1);
  }

  const tokenPanel = (
    <details className="panel dev-advanced">
      <summary>高级选项：可选 GitHub Token（仅存当前标签页 sessionStorage）</summary>
      <div className="dev-token-form">
        <div className="field">
          <label htmlFor="live-token-input">GitHub Token（可选，password 输入）</label>
          <input
            id="live-token-input"
            type="password"
            value={tokenDraft}
            onChange={(event) => setTokenDraft(event.target.value)}
            placeholder="留空表示匿名请求（每小时 60 次）"
            autoComplete="off"
            spellCheck={false}
          />
        </div>
        <div className="dev-token-actions">
          <button type="button" className="btn btn-primary" onClick={saveLiveToken} disabled={liveLoading}>
            保存并重新体检
          </button>
          <button
            type="button"
            className="btn"
            onClick={() => {
              setTokenDraft('');
              saveGithubToken(window.sessionStorage, '');
              setHasToken(false);
              setTokenNotice('已清除 Token。');
            }}
            disabled={!hasToken && !tokenDraft}
          >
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
        匿名 GitHub API 限制为每 IP 每小时 60 次；即时体检最多使用 2 次请求（仓库元数据 + 最新 Release）。Token
        仅保存在本会话 sessionStorage，不会写入 localStorage、URL 或日志。
      </p>
    </details>
  );

  if (indexRepo && (shardLoading || !shardRepo) && !shardError) {
    return (
      <div className="detail-view">
        {backLink}
        <div className="state state-loading" aria-live="polite">
          <p>正在按需加载 {indexRepo.full_name} 的详情分片…</p>
          <p className="muted">仅请求当前仓库的分片，并在内存中缓存。</p>
        </div>
      </div>
    );
  }

  if (indexRepo && shardError && !shardRepo) {
    return (
      <div className="detail-view">
        {backLink}
        <div className="state state-error" role="alert">
          <p>{SHARD_LOAD_ERROR}：{shardError}</p>
          <div className="state-actions">
            <button type="button" className="btn" onClick={() => setShardRetryKey((key) => key + 1)}>
              重试
            </button>
            <a className="btn" href="#/">
              返回首页
            </a>
          </div>
        </div>
      </div>
    );
  }

  if (!indexRepo && catalogLoading) {
    return (
      <div className="detail-view">
        {backLink}
        <div className="state state-loading" aria-live="polite">
          <p>正在加载目录索引，确认 {owner}/{name} 是否已收录…</p>
        </div>
      </div>
    );
  }

  if (!repo && liveLoading) {
    return (
      <div className="detail-view">
        {backLink}
        <div className="state state-loading" aria-live="polite" aria-busy="true">
          <p>正在浏览器内实时体检 {owner}/{name}…</p>
          <p className="muted">
            最多 2 次 GitHub REST 请求（仓库元数据 + 最新 Release）与 10 项 OpenDigger 公共指标并发请求；结果缓存 6 小时。
          </p>
        </div>
        {tokenPanel}
      </div>
    );
  }

  if (!repo && liveError) {
    const reset = formatResetTime(liveError.rateLimit.resetAt);
    const title =
      liveError.kind === 'not_found'
        ? `未找到 GitHub 仓库 ${owner}/${name}`
        : liveError.kind === 'rate_limit'
          ? 'GitHub API 请求触发限流'
          : liveError.kind === 'invalid_user'
            ? '仓库名称格式不正确'
            : liveError.kind === 'network'
              ? '网络请求失败'
              : 'GitHub 实时体检失败';
    const body =
      liveError.kind === 'not_found'
        ? '该仓库可能为私有、已改名或拼写有误；请检查 owner/repo 或 GitHub URL。'
        : liveError.kind === 'rate_limit'
          ? `GitHub 匿名 API 配额受限。预计重置时间：${reset}。可在下方高级选项中填写可选 GitHub Token 提高配额，或稍后重试。`
          : liveError.kind === 'network'
            ? '无法连接 api.github.com，请检查网络、代理或浏览器拦截设置后重试。'
            : liveError.message;
    return (
      <div className="detail-view">
        <div className="detail-topline">{backLink}</div>
        <div className="state state-error" role="alert">
          <h2>{title}</h2>
          <p>{body}</p>
          <div className="state-actions">
            <button type="button" className="btn btn-primary" onClick={() => setLiveRetryKey((key) => key + 1)}>
              重试
            </button>
            <a className="btn" href="#/">
              返回首页
            </a>
            <a className="btn" href={REPO_REQUEST_URL} target="_blank" rel="noopener noreferrer">
              求体检 / 提交收录申请 ↗
            </a>
          </div>
        </div>
        {tokenPanel}
      </div>
    );
  }

  if (!repo) {
    return (
      <div className="detail-view">
        {backLink}
        <div className="state state-loading" aria-live="polite">
          <p>正在准备 {owner}/{name} 的体检报告…</p>
        </div>
      </div>
    );
  }

  const health = repo.health;
  const currentRepo = repo;
  const favorite = favorites.has(repo.full_name);
  const note = notes[repo.full_name] ?? '';
  const trend = computeTrend(repo.metrics);
  const metrics = repo.metrics ?? [];
  const openrankPoints: TrendPoint[] = metrics.map((metric) => ({
    period: metric.period,
    value: metric.openrank,
  }));
  const activityPoints: TrendPoint[] = metrics.map((metric) => ({
    period: metric.period,
    value: metric.activity,
  }));
  const starPoints: TrendPoint[] = metrics.map((metric) => ({
    period: metric.period,
    value: metric.stars,
  }));
  const hasOpenrankTrend = openrankPoints.some((point) => point.value !== null);
  const hasActivityTrend = activityPoints.some((point) => point.value !== null);
  const hasStarTrend = starPoints.some((point) => point.value !== null);
  const evidenceRows = buildEvidenceRows(repo);
  const openrankWindow = windowStats(metrics, 'openrank');
  const segmentText = repo.segments.map((segment) => SEGMENT_LABELS[segment]).join(' / ');
  const compareChecked = compare.has(repo.full_name);
  const compareDisabled = !compareChecked && compare.size >= 3;
  const notableCount = notableRiskCount(health);
  const compareTargets = [
    repo.full_name,
    ...Array.from(compare).filter(
      (name) => name.toLowerCase() !== repo.full_name.toLowerCase(),
    ),
  ].slice(0, 3);
  const completedActionIds = new Set(actionPlan[repo.full_name.toLowerCase()] ?? []);
  const completedActionCount = recommendations.filter((rec) =>
    completedActionIds.has(rec.id),
  ).length;
  const forecast = repo.forecast;
  const homepageUrl = safeExternalUrl(repo.live?.homepage);
  const liveActivity = health.liveActivity ?? repo.live?.liveActivity ?? null;
  const liveFetchedAt = repo.live?.fetchedAt ?? meta?.liveFetchedAt ?? null;

  function handleToggleCompare(fullName: string) {
    const result = onToggleCompare(fullName);
    setCompareNotice(
      result.limitReached
        ? '最多对比 3 个项目，请先在底部对比篮移除一个。'
        : result.added
          ? '已加入对比篮，可继续选择或点击底部「对比」。'
          : '已从对比篮移除。',
    );
  }

  function buildReport() {
    return buildMarkdownReport(currentRepo, similar, {
      recommendations,
      audience: audienceHints,
      completedActionIds,
    });
  }

  function handleCopyMarkdown() {
    const markdown = buildReport();
    if (navigator.clipboard?.writeText) {
      navigator.clipboard
        .writeText(markdown)
        .then(() => setExportState('已复制 Markdown 体检报告到剪贴板。'))
        .catch(() => setExportState('复制失败，请改用下载 Markdown。'));
    } else {
      setExportState('当前浏览器不支持剪贴板 API，请改用下载 Markdown。');
    }
  }

  function handleDownloadMarkdown() {
    const markdown = buildReport();
    const blob = new Blob([markdown], { type: 'text/markdown;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = `${currentRepo.owner}-${currentRepo.repo}-health-report.md`;
    document.body.appendChild(link);
    link.click();
    link.remove();
    URL.revokeObjectURL(url);
    setExportState('已导出 Markdown 体检报告。');
  }

  return (
    <article className="detail-view">
      <div className="detail-topline">
        {backLink}
        <a className="back-link" href={compareHash(compareTargets)}>
          去对比 →
        </a>
      </div>

      {liveResult ? (
        <section
          className={`panel live-fetch-banner ${liveResult.mode === 'live-only' ? 'live-fetch-banner-diagnostic' : ''}`}
          role="status"
          aria-labelledby="live-fetch-title"
        >
          <div className="panel-head">
            <h2 id="live-fetch-title">
              {liveResult.mode === 'live-only'
                ? 'GitHub 实时活性诊断模式（OpenDigger 历史指标暂不可用）'
                : '未收录仓库 · 浏览器实时体检'}
            </h2>
            <span className="muted">
              {liveResult.cached
                ? `命中 6 小时本机缓存（${formatDateTime(liveResult.cachedAt)}）`
                : `浏览器直连体检完成于 ${formatDateTime(liveResult.cachedAt)}`}
            </span>
          </div>
          <p>{liveResult.opendiggerMessage}</p>
          {liveResult.mode === 'live-only' ? (
            <p>
              仍展示完整的 GitHub 实时活性诊断：Stars / Forks / Open Issues / License / Topics / 最新 Release / 活跃状态与活跃分 /
              风险标记 / 行动建议。历史月度趋势、五维健康分与预测暂不可用；如需纳入每日静态目录，欢迎{' '}
              <a href={REPO_REQUEST_URL} target="_blank" rel="noopener noreferrer">
                求体检 / 提交收录申请 ↗
              </a>
              。
            </p>
          ) : (
            <p className="muted">
              已按 meta.json 导出的 healthModel.referenceQuantiles 与校准锚点做分位插值 + v1.1 校准，并叠加 GitHub 实时活跃护栏；结果仅存本机
              6 小时缓存。
            </p>
          )}
        </section>
      ) : null}

      <header className="panel detail-head">
        <div className="detail-head-main">
          <div className="badge-row">
            <DomainBadge domain={repo.domain} />
            <SegmentBadges segments={repo.segments} />
            <LiveStatusBadge live={repo.live} liveActivity={liveActivity} />
            <ForecastBadge forecast={repo.forecast} />
            <ReviewSourceBadge source={repo.reviewSource} />
          </div>
          <h1 className="detail-title">{repo.full_name}</h1>
          {repo.description ? (
            <p className="detail-desc">{repo.description}</p>
          ) : (
            <p className="detail-desc muted">暂无仓库描述</p>
          )}
          <div className="detail-links">
            <a
              className="external-link"
              href={`https://github.com/${repo.full_name}`}
              target="_blank"
              rel="noreferrer noopener"
            >
              GitHub 仓库 ↗
            </a>
            <a className="external-link" href={OPENDIGGER_URL} target="_blank" rel="noreferrer noopener">
              OpenDigger ↗
            </a>
            <a className="external-link" href={`https://github.com/${repo.full_name}/issues`} target="_blank" rel="noreferrer noopener">
              Issue 列表 ↗
            </a>
          </div>
        </div>

        <div className="detail-head-side">
          <HealthBadge health={health} large />
          <div className="detail-verdict-line">
            <VerdictBadge verdict={health.verdict} label={health.verdictLabel} />
            <RiskCountBadge health={health} />
          </div>
          <div className="detail-actions">
            <button
              type="button"
              className="btn btn-primary"
              onClick={() => handleToggleCompare(repo.full_name)}
              disabled={compareDisabled}
              title={compareDisabled ? '最多对比 3 个项目' : undefined}
            >
              {compareChecked ? '✓ 已在对比篮' : '+ 加入对比'}
            </button>
            <button
              type="button"
              className={`btn fav-btn-large ${favorite ? 'is-active' : ''}`}
              aria-pressed={favorite}
              onClick={() => onToggleFavorite(repo.full_name)}
            >
              {favorite ? '★ 已关注' : '☆ 关注'}
            </button>
            <button type="button" className="btn" onClick={handleCopyMarkdown}>
              复制 Markdown
            </button>
            <button type="button" className="btn" onClick={handleDownloadMarkdown}>
              导出 Markdown
            </button>
          </div>
          {compareNotice ? <p className="compare-notice" role="status">{compareNotice}</p> : null}
          {exportState ? <p className="compare-notice" role="status">{exportState}</p> : null}
        </div>
      </header>

      <section className="panel summary-panel" aria-labelledby="summary-title">
        <div className="panel-head">
          <h2 id="summary-title">数据化体检摘要</h2>
          <span className="muted">
            数据覆盖 {Math.round(health.dataCoverage * 100)}% · 月度序列 {metrics.length} 期
          </span>
        </div>
        <p className="health-summary-full">{health.summary}</p>
        <GuardrailCallout health={health} />
        {repo.reviewSource === 'llm' && repo.review ? (
          <blockquote className="llm-review">
            <p>{repo.review}</p>
            <footer>
              <ReviewSourceBadge source="llm" />
              <span>由离线脚本调用 LLM 生成，仅使用真实字段，仅供参考。</span>
            </footer>
          </blockquote>
        ) : null}
      </section>

      <div className="detail-grid">
        <div className="detail-main">
          <section className="panel" aria-labelledby="health-title">
            <div className="panel-head">
              <h2 id="health-title">五维健康画像</h2>
              <span className="muted">目录内百分位 0–100 · 置信度{health.confidence}</span>
            </div>
            <div className="health-profile">
              <div className="radar-wrap">
                <RadarChart health={health} />
              </div>
              <div className="health-bars-wrap">
                <DimensionBars health={health} />
                <p className="panel-note">
                  最终健康分（v{HEALTH_MODEL_VERSION}）：
                  {health.score === null ? '数据不足（未评分）' : `${formatScore(health.score)} / 100`}
                  {typeof health.historicalScore === 'number'
                    ? ` · OpenDigger 历史校准分 ${formatScore(health.historicalScore)}`
                    : ''}
                  {typeof health.rawScore === 'number'
                    ? `（五维原始均分 ${formatScore(health.rawScore)}）`
                    : ''}
                  。各维度按目录内百分位归一化后加权并单调校准，再叠加 GitHub 实时活跃护栏，缺失指标会降低维度置信度并在覆盖不足时显示「数据不足」。
                </p>
              </div>
            </div>
            <div className="dimension-docs">
              {DIMENSION_ORDER.map((key) => (
                <div className="dimension-doc" key={key}>
                  <span className="dimension-doc-head">
                    <strong>{DIMENSION_LABELS[key]}</strong>
                    <span>权重 {Math.round(DIMENSION_WEIGHTS[key] * 100)}%</span>
                  </span>
                  <p>{DIMENSION_DESCRIPTIONS[key]}</p>
                </div>
              ))}
            </div>
          </section>

          <section className="panel" aria-labelledby="risk-title">
            <div className="panel-head">
              <h2 id="risk-title">风险信号与数据提示</h2>
              <span className="muted">共 {health.flags.length} 条（风险/预警 {notableCount} 条）</span>
            </div>
            <RiskFlagsList flags={health.flags} />
            <p className="panel-note">
              风险信号均由存储的月度指标自动计算并附真实数值证据；OpenDigger 数据滞后、覆盖不足会单独提示。
            </p>
          </section>

          <section className="panel live-panel" aria-labelledby="live-title">
            <div className="panel-head">
              <h2 id="live-title">实时信号 / Live signals</h2>
              <span className="muted">
                {repo.live
                  ? `GitHub REST 抓取于 ${formatDateTime(repo.live.fetchedAt)}`
                  : '本次未获取实时 GitHub 元数据'}
              </span>
            </div>
            {repo.live ? (
              <>
                <p className="live-freshness">
                  <strong>口径与护栏说明：</strong>实时字段来自 GitHub REST API（{formatDateTime(repo.live.fetchedAt)} 抓取），
                  OpenDigger 月度指标最新采样月为 {repo.period ?? '—'}。健康模型 v{HEALTH_MODEL_VERSION}{' '}
                  保留 OpenDigger 历史五维校准分透明展示，并对已归档/禁用（≤39 需谨慎）、≥365 天未推送（≤45 需谨慎）与
                  ≥180 天未推送（≤62 一般）应用显式实时护栏，防止停更项目被高估。
                </p>
                <dl className="live-grid">
                  {liveActivity ? (
                    <div>
                      <dt>近 90 天活跃状态 / 活跃分</dt>
                      <dd>
                        {liveActivityLabel(liveActivity.status)}
                        {liveActivity.activityScore !== null
                          ? ` · ${liveActivity.activityScore} / 100`
                          : ''}
                        {liveActivity.daysSincePush !== null
                          ? `（距推送 ${liveActivity.daysSincePush} 天）`
                          : ''}
                      </dd>
                    </div>
                  ) : null}
                  <div>
                    <dt>最近推送</dt>
                    <dd>{formatDateOnly(repo.live.pushedAt)}</dd>
                  </div>
                  <div>
                    <dt>最近更新</dt>
                    <dd>{formatDateOnly(repo.live.updatedAt)}</dd>
                  </div>
                  <div>
                    <dt>最新 Release</dt>
                    <dd>
                      {repo.live.latestRelease ? (
                        <>
                          <a
                            href={
                              safeExternalUrl(repo.live.latestRelease.url) ??
                              `https://github.com/${repo.full_name}/releases`
                            }
                            target="_blank"
                            rel="noreferrer noopener"
                          >
                            {repo.live.latestRelease.tag}
                          </a>
                          {repo.live.latestRelease.publishedAt
                            ? ` · ${formatDateOnly(repo.live.latestRelease.publishedAt)}`
                            : ''}
                        </>
                      ) : repo.live.releaseStatus === 'none' ? (
                        '未发现 GitHub Release'
                      ) : (
                        '本次未查询'
                      )}
                    </dd>
                  </div>
                  <div>
                    <dt>未关闭 Issue</dt>
                    <dd>{formatInteger(repo.live.openIssues)}</dd>
                  </div>
                  <div>
                    <dt>Forks</dt>
                    <dd>{formatInteger(repo.live.forks)}</dd>
                  </div>
                  <div>
                    <dt>归档 / 禁用</dt>
                    <dd>
                      {repo.live.archived ? '已归档' : '未归档'} / {repo.live.disabled ? '已禁用' : '正常'}
                    </dd>
                  </div>
                  <div>
                    <dt>License</dt>
                    <dd>{repo.live.license ?? '未识别'}</dd>
                  </div>
                  <div>
                    <dt>默认分支</dt>
                    <dd>{repo.live.defaultBranch ?? '—'}</dd>
                  </div>
                  <div>
                    <dt>Homepage</dt>
                    <dd>
                      {repo.live.homepage ? (
                        homepageUrl ? (
                          <a href={homepageUrl} target="_blank" rel="noreferrer noopener">
                            {repo.live.homepage}
                          </a>
                        ) : (
                          repo.live.homepage
                        )
                      ) : (
                        '—'
                      )}
                    </dd>
                  </div>
                </dl>
                {repo.live.topics.length > 0 ? (
                  <div className="tag-row live-topics">
                    {repo.live.topics.map((topic) => (
                      <span className="tag" key={topic}>
                        #{topic}
                      </span>
                    ))}
                  </div>
                ) : null}
                {repo.live.flags.length > 0 ? (
                  <div className="live-flags">
                    <h3>实时风险标记</h3>
                    <RiskFlagsList flags={repo.live.flags} />
                  </div>
                ) : (
                  <p className="empty-note live-empty-flags">
                    实时元数据未发现归档、禁用、长期未推送或 Release 缺失等标记。
                  </p>
                )}
              </>
            ) : (
              <p className="empty-note">
                暂无实时 GitHub 信号（本次同步未设置 GITHUB_TOKEN 且没有上次缓存）；以下健康分、风险与趋势仍基于已存储的 OpenDigger 月度数据。
              </p>
            )}
          </section>

          <section className="panel" aria-labelledby="evidence-title">
            <div className="panel-head">
              <h2 id="evidence-title">关键指标与证据</h2>
              <span className="muted">最新周期 {repo.period ?? '—'}</span>
            </div>
            <div className="table-wrap">
              <table className="metrics-table evidence-table">
                <thead>
                  <tr>
                    <th scope="col">指标</th>
                    <th scope="col">最新</th>
                    <th scope="col">近 3 月均值 / 合计</th>
                    <th scope="col">近 3 月环比</th>
                  </tr>
                </thead>
                <tbody>
                  {evidenceRows.map((row) => (
                    <tr key={row.key}>
                      <th scope="row">{row.label}</th>
                      <td>{row.latest}</td>
                      <td>{row.recent}</td>
                      <td>
                        <span
                          className={
                            row.changePct === null
                              ? 'muted'
                              : row.changePct > 0
                                ? 'delta-up'
                                : row.changePct < 0
                                  ? 'delta-down'
                                  : 'muted'
                          }
                        >
                          {row.trend}
                        </span>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            {openrankWindow?.changePct !== null && openrankWindow?.changePct !== undefined ? (
              <p className="panel-note">
                OpenRank 近 3 个月（{openrankWindow.recentRange}）均值 {formatOpenrank(openrankWindow.recentAvg)}，较此前 3
                个月（{openrankWindow.priorRange}）{formatOpenrank(openrankWindow.priorAvg)} 变化{' '}
                {formatSignedPercent(openrankWindow.changePct)}。
              </p>
            ) : null}
          </section>

          <section className="panel" aria-labelledby="trend-title">
            <div className="panel-head">
              <h2 id="trend-title">OpenRank / Activity / Stars 月度趋势</h2>
              <TrendBadge trend={trend} />
            </div>
            {metrics.length === 0 ? (
              <p className="empty-note">
                该仓库暂无 OpenDigger 月度序列（可能是新项目尚未被覆盖，或上游暂无数据），无法绘制趋势图。
              </p>
            ) : (
              <>
                {hasOpenrankTrend || hasActivityTrend || hasStarTrend ? (
                  <div className="charts-grid charts-grid-3">
                    {hasOpenrankTrend ? (
                      <TrendChart
                        title="OpenRank"
                        color="#2563eb"
                        points={openrankPoints}
                        formatValue={formatOpenrank}
                      />
                    ) : null}
                    {hasActivityTrend ? (
                      <TrendChart
                        title="Activity"
                        color="#0d9488"
                        points={activityPoints}
                        formatValue={(value) => formatInteger(value)}
                      />
                    ) : null}
                    {hasStarTrend ? (
                      <TrendChart
                        title="月度新增 Stars"
                        color="#d97706"
                        points={starPoints}
                        formatValue={(value) => formatInteger(value)}
                      />
                    ) : null}
                  </div>
                ) : null}
                <details className="monthly-details">
                  <summary>查看完整月度数据表（最近 {metrics.length} 期）</summary>
                  <div className="table-wrap">
                    <table className="metrics-table">
                      <thead>
                        <tr>
                          <th scope="col">周期</th>
                          <th scope="col">OpenRank</th>
                          <th scope="col">Activity</th>
                          <th scope="col">月度 Stars</th>
                          <th scope="col">参与者</th>
                          <th scope="col">新增贡献者</th>
                          <th scope="col">Issue 新增/关闭</th>
                          <th scope="col">7 天响应率</th>
                        </tr>
                      </thead>
                      <tbody>
                        {[...metrics].reverse().map((metric) => (
                          <tr key={metric.period}>
                            <td>{metric.period}</td>
                            <td>{formatOpenrank(metric.openrank)}</td>
                            <td>{formatInteger(metric.activity)}</td>
                            <td>{formatInteger(metric.stars)}</td>
                            <td>{formatInteger(metric.participants)}</td>
                            <td>{formatInteger(metric.newContributors)}</td>
                            <td>
                              {formatInteger(metric.issuesNew)} / {formatInteger(metric.issuesClosed)}
                            </td>
                            <td>
                              {metric.issueResponse7d === null
                                ? '—'
                                : `${Math.round(metric.issueResponse7d * 100)}%`}
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                </details>
                <p className="panel-note">
                  月度序列来自 OpenDigger 公共数据文件，保留最近 {metrics.length} 期；OpenDigger 的 stars
                  指标表示当月新增 Stars，并非 GitHub 总 Stars。
                </p>
              </>
            )}
          </section>

          <section className="panel forecast-panel" aria-labelledby="forecast-title">
            <div className="panel-head">
              <h2 id="forecast-title">趋势预测 / Forecast</h2>
              <ForecastBadge forecast={forecast} />
            </div>
            {forecast ? (
              <>
                <p className="forecast-conclusion">
                  预计未来 {forecast.horizonMonths} 个月 OpenRank 自最新采样月 {forecast.sourcePeriod} 的{' '}
                  {formatOpenrank(forecast.sourceValue)} 变化至{' '}
                  {forecast.points[forecast.points.length - 1].month} 约{' '}
                  {formatOpenrank(forecast.points[forecast.points.length - 1].openrank)}（
                  {forecast.direction === 'rising' ? '上升' : forecast.direction === 'falling' ? '下降' : '平稳'}
                  {forecast.changePct === null ? '' : ` ${formatSignedPercent(forecast.changePct)}`}），置信度{' '}
                  {forecast.confidence}
                  {forecast.backtestMape === null
                    ? '，回测样本不足'
                    : `，滚动回测 MAPE ${forecast.backtestMape.toFixed(1)}%`}
                  。
                </p>
                <ForecastChart
                  historical={openrankPoints}
                  forecast={forecast}
                  formatValue={formatOpenrank}
                  liveFetchedAt={liveFetchedAt}
                  latestPeriod={meta?.latestPeriod ?? repo.period}
                  liveActivity={liveActivity}
                />
                <p className="panel-note">
                  方法：{forecast.method}（最近 ≤12 个月 log(1+OpenRank) 线性趋势 + 0.7 阻尼，外推{' '}
                  {forecast.horizonMonths} 个月；区间 ±{forecast.bandPct}% 随步长扩大）。预测锚定最新采样月{' '}
                  {forecast.sourcePeriod} 而非今天；OpenDigger 公共数据可能滞后（当前快照约至 2024-10），预测仅作趋势参考，不构成保证。实时 GitHub 信号见上节。
                </p>
              </>
            ) : (
              <p className="empty-note">
                暂不提供预测：
                {repo.forecastReason === 'missing_series'
                  ? '缺少 OpenDigger OpenRank 月度序列'
                  : repo.forecastReason === 'too_few_points'
                    ? '有效 OpenRank 月度样本少于 3 期'
                    : '模型无法给出有效结果'}
                （不会虚构数据）。
              </p>
            )}
          </section>

          <section className="panel action-plan-panel" aria-labelledby="action-title">
            <div className="panel-head">
              <h2 id="action-title">行动建议 / Action plan</h2>
              <div className="action-plan-tools">
                <span className="muted">
                  已完成 {completedActionCount}/{recommendations.length} · 进度存于本机 localStorage
                </span>
                <button
                  type="button"
                  className="btn-link"
                  onClick={() => setRecLang((lang) => (lang === 'zh' ? 'en' : 'zh'))}
                >
                  {recLang === 'zh' ? 'English' : '中文'}
                </button>
              </div>
            </div>
            {audienceHints.length > 0 ? (
              <div className="audience-row" aria-label="适合谁">
                {audienceHints.map((hint) => (
                  <div className={`audience-hint audience-${hint.tone}`} key={hint.key}>
                    <strong>{recLang === 'zh' ? hint.label_zh : hint.label_en}</strong>
                    <p>{recLang === 'zh' ? hint.text_zh : hint.text_en}</p>
                  </div>
                ))}
              </div>
            ) : null}
            {recommendations.length === 0 ? (
              <p className="empty-note">暂无额外行动建议。</p>
            ) : (
              <ol className="action-list">
                {recommendations.map((rec) => {
                  const done = completedActionIds.has(rec.id);
                  return (
                    <li key={rec.id} className={`action-item ${done ? 'is-done' : ''}`}>
                      <label className="action-check">
                        <input
                          type="checkbox"
                          checked={done}
                          onChange={() => toggleAction(currentRepo.full_name, rec.id)}
                        />
                        <span className="action-title">
                          {recLang === 'zh' ? rec.title_zh : rec.title_en}
                        </span>
                      </label>
                      <div className="action-meta">
                        <span className={`priority-badge priority-${rec.priority}`}>
                          {PRIORITY_LABELS[recLang][rec.priority]}
                        </span>
                        <span className="pill">{CATEGORY_LABELS[recLang][rec.category]}</span>
                        <span className="action-id">{rec.id}</span>
                      </div>
                      <p className="action-why">
                        <strong>{recLang === 'zh' ? '依据' : 'Why'}：</strong>
                        {recLang === 'zh' ? rec.why_zh : rec.why_en}
                      </p>
                      <ul className="action-steps">
                        {(recLang === 'zh' ? rec.steps_zh : rec.steps_en).map((step, index) => (
                          <li key={index}>{step}</li>
                        ))}
                      </ul>
                      {rec.links.length > 0 ? (
                        <div className="action-links">
                          {rec.links.map((link) => (
                            <a
                              key={link.url}
                              className="external-link"
                              href={link.url}
                              target="_blank"
                              rel="noreferrer noopener"
                            >
                              {link.label} ↗
                            </a>
                          ))}
                        </div>
                      ) : null}
                    </li>
                  );
                })}
              </ol>
            )}
            <p className="panel-note">
              建议由规则基于风险信号、弱维度、结论、实时信号与预测生成，每条附存储的真实证据，不构成保证；勾选进度仅保存在当前浏览器 localStorage，不跨设备同步。
            </p>
          </section>

          <section className="panel" aria-labelledby="similar-title">
            <div className="panel-head">
              <h2 id="similar-title">同类项目</h2>
              <span className="muted">同领域优先，其次同语言，按健康分排序</span>
            </div>
            {similar.length === 0 ? (
              <p className="empty-note">暂未找到同领域或同语言的同类项目。</p>
            ) : (
              <div className="similar-grid">
                {similar.map((item) => {
                  const checked = compare.has(item.full_name);
                  const disabled = !checked && compare.size >= 3;
                  return (
                    <div className="similar-card" key={item.full_name}>
                      <div className="similar-card-head">
                        <a href={repoHash(item.full_name)}>{item.full_name}</a>
                        <VerdictBadge verdict={item.health.verdict} label={item.health.verdictLabel} />
                      </div>
                      <p className="similar-meta">
                        {item.language ?? '未标注语言'} · 健康分{' '}
                        {item.health.score === null ? '数据不足' : formatScore(item.health.score)}
                      </p>
                      <label className="compare-check compare-check-small">
                        <input
                          type="checkbox"
                          checked={checked}
                          disabled={disabled}
                          onChange={() => handleToggleCompare(item.full_name)}
                        />
                        <span>{checked ? '已加入对比' : '加入对比'}</span>
                      </label>
                    </div>
                  );
                })}
              </div>
            )}
          </section>

          <section className="panel" aria-labelledby="caveat-title">
            <h2 id="caveat-title">维度说明与使用注意</h2>
            <ul className="about-list">
              <li>
                <strong>百分位归一化：</strong>每个细分指标在本目录内按平均值排名换算为 0–100
                分（并列取平均排名），因此健康分是「在目录中的相对位置」，会随目录变化。
              </li>
              <li>
                <strong>Issue 响应率：</strong>OpenDigger <code>issue_response_time</code> 的 avg
                字段经核查为负值且量纲不可靠，本项目改用其 <code>levels</code> 分桶（≤3 天 / ≤7 天 / ≤15 天 /
                &gt;15 天，未响应计入末桶）计算 7 天内响应率，数值越高越好。
              </li>
              <li>
                <strong>未使用 bus_factor：</strong>其公开语义与数值口径未能可靠核对，因此用 participants
                规模与 new_contributors 占比间接反映贡献者结构。
              </li>
              <li>
                <strong>OpenRank 不等于质量：</strong>OpenRank、Stars、Activity
                反映关注度与协作活跃，不代表代码质量、安全性或文档完整度；请结合代码审查、Issue
                讨论与实际试用做决策。
              </li>
              <li>
                <strong>数据滞后与实时活跃护栏：</strong>OpenDigger 公共月度数据最新采样月为 {repo.period ?? '—'}{' '}
                附近；静态站点每日同步，但上游不更新时月度指标与预测不会变化。GitHub
                实时信号（最近推送、Release、归档、License 等）展示于「实时信号 / Live signals」，抓取时间为{' '}
                {repo.live ? formatDateTime(repo.live.fetchedAt) : '暂无'}，并在健康模型 v{HEALTH_MODEL_VERSION}{' '}
                中作为显式护栏约束归档/长期停更仓库的最终结论（同时完整保留历史 OpenDigger 校准分）。
              </li>
            </ul>
          </section>
        </div>

        <aside className="detail-side">
          <section className="panel">
            <h2>仓库信息</h2>
            <dl className="meta-list">
              <div>
                <dt>领域</dt>
                <dd>{DOMAIN_LABELS[repo.domain] ?? repo.domain}</dd>
              </div>
              <div>
                <dt>分类</dt>
                <dd>{segmentText}</dd>
              </div>
              <div>
                <dt>GitHub Stars</dt>
                <dd>{formatInteger(repo.stars)}</dd>
              </div>
              <div>
                <dt>最新 OpenRank</dt>
                <dd>
                  {formatOpenrank(repo.openrank)} <TrendBadge trend={trend} />
                </dd>
              </div>
              <div>
                <dt>指标周期</dt>
                <dd>{repo.period ?? '—'}</dd>
              </div>
              <div>
                <dt>月度序列</dt>
                <dd>{metrics.length > 0 ? `${metrics.length} 期` : '暂无'}</dd>
              </div>
              <div>
                <dt>数据覆盖</dt>
                <dd>{Math.round(health.dataCoverage * 100)}%</dd>
              </div>
              <div>
                <dt>数据来源</dt>
                <dd>{SOURCE_LABELS[repo.source]}</dd>
              </div>
              <div>
                <dt>入库时间</dt>
                <dd>
                  {repo.addedAt && !repo.addedAt.includes('T')
                    ? formatDateOnly(repo.addedAt)
                    : formatDateTime(repo.addedAt)}
                </dd>
              </div>
              <div>
                <dt>最近推送</dt>
                <dd>{formatDateOnly(repo.pushedAt)}</dd>
              </div>
              <div>
                <dt>创建日期</dt>
                <dd>{formatDateOnly(repo.createdAt)}</dd>
              </div>
              <div>
                <dt>实时信号抓取</dt>
                <dd>{repo.live ? formatDateTime(repo.live.fetchedAt) : '暂无'}</dd>
              </div>
              <div>
                <dt>OpenRank 预测</dt>
                <dd>
                  {forecast
                    ? `${forecast.direction === 'rising' ? '上升' : forecast.direction === 'falling' ? '下降' : '平稳'} · ${forecast.changePct === null ? '—' : formatSignedPercent(forecast.changePct)}`
                    : '数据不足'}
                </dd>
              </div>
            </dl>
            {repo.tags.length > 0 ? (
              <div className="tag-row detail-tags">
                {repo.tags.map((tag) => (
                  <span className="tag" key={tag}>
                    #{tag}
                  </span>
                ))}
              </div>
            ) : null}
          </section>

          <section className="panel note-panel">
            <h2>我的笔记</h2>
            <textarea
              id="personal-note"
              aria-label="个人笔记"
              value={note}
              rows={6}
              maxLength={1000}
              placeholder="记录你对这个项目的想法、适用场景或待验证事项…"
              onChange={(event) => onNoteChange(repo.full_name, event.target.value)}
            />
            <p className="panel-note">
              {note.trim()
                ? '已保存在当前浏览器 localStorage，不会上传或跨设备同步。'
                : '仅保存在当前浏览器 localStorage，不会上传或跨设备同步。'}
            </p>
          </section>
        </aside>
      </div>
    </article>
  );
}
