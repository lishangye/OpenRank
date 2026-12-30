import { useEffect, useMemo, useState } from 'react';
import { badgeEndpointUrl, badgeMarkdown } from '../../scripts/lib/badges.mjs';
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
import { withRepoFreshness } from '../lib/freshness';
import { NOTE_CONFLICT_SEPARATOR } from '../lib/aliasPrefs';
import { metaQualityAnomalies } from '../lib/quality';
import { formatDateOnly, formatDateTime, formatInteger, formatOpenrank } from '../lib/format';
import {
  GithubApiError,
  formatGithubErrorMessage,
  formatResetTime,
  readGithubToken,
  saveGithubToken,
} from '../lib/github';
import {
  DIMENSION_DESCRIPTIONS,
  DIMENSION_DESCRIPTIONS_EN,
  DIMENSION_ORDER,
  DIMENSION_WEIGHTS,
  HEALTH_MODEL_VERSION,
  buildEvidenceRows,
  buildMarkdownReport,
  containsHan,
  findSimilarRepos,
  formatHealthSummary,
  formatScore,
  formatSignedPercent,
  liveActivityLabel,
  notableRiskCount,
  windowStats,
} from '../lib/health';
import { useI18n } from '../lib/i18n';
import { OPENDIGGER_URL, REPO_REQUEST_URL, safeExternalUrl } from '../lib/links';
import { runLiveRepoCheck, type LiveRepoResult } from '../lib/liveRepo';
import {
  buildAudienceHints,
  CATEGORY_LABELS,
  generateRecommendations,
  PRIORITY_LABELS,
  localizedRecommendationLinkLabel,
} from '../lib/recommendations';
import { compareHash } from '../lib/routes';
import { canonicalUrl, homePath, repoPath } from '../lib/site';
import { computeTrend } from '../lib/trend';
import type { DatasetMeta, IndexRepo, Repo, RepoSource } from '../types';

interface DetailViewProps {
  owner: string;
  name: string;
  indexRepo: IndexRepo | undefined;
  initialRepo?: Repo | null;
  allRepos: IndexRepo[];
  meta?: DatasetMeta | null;
  catalogLoading: boolean;
  catalogError: string | null;
  favorites: ReadonlySet<string>;
  onToggleFavorite: (fullName: string, aliases?: string[]) => void;
  notes: Record<string, string>;
  onNoteChange: (fullName: string, text: string, aliases?: string[]) => void;
  compare: ReadonlySet<string>;
  onToggleCompare: (fullName: string, aliases?: string[]) => ToggleCompareResult;
}

const SOURCE_LABELS: Record<RepoSource, string> = {
  legacy: '历史基线（rankopen.sql 转换，已补充 OpenDigger 指标）',
  github: 'GitHub Search API（新仓库雷达）',
  manual: '手动收录（scripts/sources.json）',
  curated: '精选成熟项目（scripts/curated-repos.json）',
};

const SOURCE_LABELS_EN: Record<RepoSource, string> = {
  legacy: 'Legacy baseline',
  github: 'GitHub Search radar',
  manual: 'Manual',
  curated: 'Curated established',
};

export function DetailView({
  owner,
  name,
  indexRepo,
  initialRepo = null,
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
  const { lang, t } = useI18n();
  const [exportState, setExportState] = useState('');
  const [compareNotice, setCompareNotice] = useState('');
  const [badgeCopyState, setBadgeCopyState] = useState('');
  const [manualRecLang, setManualRecLang] = useState<'zh' | 'en' | null>(null);
  const recLang = manualRecLang ?? lang;
  const { actionPlan, toggleAction } = useActionPlan();

  const [shardRepo, setShardRepo] = useState<Repo | null>(initialRepo);
  const [shardLoading, setShardLoading] = useState(false);
  const [shardError, setShardError] = useState<string | null>(null);
  const [shardRetryKey, setShardRetryKey] = useState(0);
  const [liveResult, setLiveResult] = useState<LiveRepoResult | null>(null);
  const [liveLoading, setLiveLoading] = useState(false);
  const [liveError, setLiveError] = useState<GithubApiError | null>(null);
  const [liveRetryKey, setLiveRetryKey] = useState(0);
  const qualityAnomalies = useMemo(() => metaQualityAnomalies(meta), [meta]);
  const [tokenDraft, setTokenDraft] = useState(() => readGithubToken(typeof window !== 'undefined' ? window.sessionStorage : null));
  const [tokenNotice, setTokenNotice] = useState('');
  const [hasToken, setHasToken] = useState(() => Boolean(readGithubToken(typeof window !== 'undefined' ? window.sessionStorage : null)));

  const freshnessAsOf = useMemo(() => new Date().toISOString(), []);
  const rawRepo = indexRepo ? shardRepo : liveResult?.repo ?? null;
  const repo = useMemo(
    () => (rawRepo ? withRepoFreshness(rawRepo, freshnessAsOf) : null),
    [rawRepo, freshnessAsOf],
  );

  // Load full detail shard on demand when the repo is in the catalog index.
  useEffect(() => {
    if (!indexRepo) return;
    if (
      initialRepo &&
      initialRepo.full_name.toLowerCase() === indexRepo.full_name.toLowerCase() &&
      shardRetryKey === 0
    ) {
      setShardRepo(initialRepo);
      setShardLoading(false);
      setShardError(null);
      return;
    }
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
  }, [indexRepo, initialRepo, shardRetryKey]);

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
    <a className="back-link" href={homePath(lang)}>
      {t('common.backRadar')}
    </a>
  );

  function saveLiveToken() {
    saveGithubToken(window.sessionStorage, tokenDraft);
    const next = tokenDraft.trim();
    setHasToken(Boolean(next));
    setTokenNotice(next ? t('detail.token.saved') : t('detail.token.cleared'));
    setLiveRetryKey((key) => key + 1);
  }

  const tokenPanel = (
    <details className="panel dev-advanced">
      <summary>{t('detail.token.summary')}</summary>
      <div className="dev-token-form">
        <div className="field">
          <label htmlFor="live-token-input">{t('detail.token.label')}</label>
          <input
            id="live-token-input"
            type="password"
            value={tokenDraft}
            onChange={(event) => setTokenDraft(event.target.value)}
            placeholder={t('detail.token.placeholder')}
            autoComplete="off"
            spellCheck={false}
          />
        </div>
        <div className="dev-token-actions">
          <button type="button" className="btn btn-primary" onClick={saveLiveToken} disabled={liveLoading}>
            {t('detail.token.save')}
          </button>
          <button
            type="button"
            className="btn"
            onClick={() => {
              setTokenDraft('');
              saveGithubToken(window.sessionStorage, '');
              setHasToken(false);
              setTokenNotice(t('detail.token.cleared'));
            }}
            disabled={!hasToken && !tokenDraft}
          >
            {t('detail.token.clear')}
          </button>
        </div>
      </div>
      {tokenNotice ? (
        <p className="dev-notice" role="status">
          {tokenNotice}
        </p>
      ) : null}
      <p className="panel-note">{t('detail.token.note')}</p>
    </details>
  );

  if (indexRepo && (shardLoading || !shardRepo) && !shardError) {
    return (
      <div className="detail-view">
        {backLink}
        <div className="state state-loading" aria-live="polite">
          <p>{t('detail.loadingShard', { name: indexRepo.full_name })}</p>
          <p className="muted">{t('detail.loadingShardDesc')}</p>
        </div>
      </div>
    );
  }

  if (indexRepo && shardError && !shardRepo) {
    return (
      <div className="detail-view">
        {backLink}
        <div className="state state-error" role="alert">
          <p>{t('detail.shardError')}：{shardError}</p>
          <div className="state-actions">
            <button type="button" className="btn" onClick={() => setShardRetryKey((key) => key + 1)}>
              {t('common.retry')}
            </button>
            <a className="btn" href={homePath(lang)}>
              {t('common.backHome')}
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
          <p>{t('detail.loadingIndex', { name: `${owner}/${name}` })}</p>
        </div>
      </div>
    );
  }

  if (!repo && liveLoading) {
    return (
      <div className="detail-view">
        {backLink}
        <div className="state state-loading" aria-live="polite" aria-busy="true">
          <p>{t('detail.liveLoading', { name: `${owner}/${name}` })}</p>
          <p className="muted">{t('detail.liveLoadingDesc')}</p>
        </div>
        {tokenPanel}
      </div>
    );
  }

  if (!repo && liveError) {
    const reset = formatResetTime(liveError.rateLimit.resetAt, Date.now(), lang);
    const title =
      liveError.kind === 'not_found'
        ? t('detail.liveError.notFoundTitle', { name: `${owner}/${name}` })
        : liveError.kind === 'rate_limit'
          ? t('detail.liveError.rateLimitTitle')
          : liveError.kind === 'invalid_user'
            ? t('detail.liveError.invalidTitle')
            : liveError.kind === 'network'
              ? t('detail.liveError.networkTitle')
              : t('detail.liveError.genericTitle');
    const body =
      liveError.kind === 'not_found'
        ? t('detail.liveError.notFoundBody')
        : liveError.kind === 'rate_limit'
          ? t('detail.liveError.rateLimitBody', { reset })
          : liveError.kind === 'network'
            ? t('detail.liveError.networkBody')
            : formatGithubErrorMessage(liveError, lang);
    return (
      <div className="detail-view">
        <div className="detail-topline">{backLink}</div>
        <div className="state state-error" role="alert">
          <h2>{title}</h2>
          <p>{body}</p>
          <div className="state-actions">
            <button type="button" className="btn btn-primary" onClick={() => setLiveRetryKey((key) => key + 1)}>
              {t('common.retry')}
            </button>
            <a className="btn" href={homePath(lang)}>
              {t('common.backHome')}
            </a>
            <a className="btn" href={REPO_REQUEST_URL} target="_blank" rel="noopener noreferrer">
              {t('detail.liveError.request')}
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
          <p>{t('detail.preparing', { name: `${owner}/${name}` })}</p>
        </div>
      </div>
    );
  }

  const health = repo.health;
  const currentRepo = repo;
  const favorite = favorites.has(repo.full_name);
  const note = notes[repo.full_name] ?? '';
  const noteConflict = note.includes(NOTE_CONFLICT_SEPARATOR);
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
  const evidenceRows = buildEvidenceRows(repo, lang);
  const openrankWindow = windowStats(metrics, 'openrank');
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

  function handleToggleCompare(fullName: string, aliases: string[] = []) {
    const result = onToggleCompare(fullName, aliases);
    setCompareNotice(
      result.limitReached
        ? t('detail.compareLimit')
        : result.added
          ? t('detail.compareAdded')
          : t('detail.compareRemoved'),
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
        .then(() => setExportState(t('common.copied')))
        .catch(() => setExportState(t('common.copyFailed')));
    } else {
      setExportState(t('common.copyFailed'));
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
    setExportState(t('detail.action.downloadMarkdown'));
  }

  async function handleCopyBadge() {
    const snippet = badgeMarkdown(currentRepo.full_name);
    try {
      if (navigator.clipboard?.writeText) {
        await navigator.clipboard.writeText(snippet);
        setBadgeCopyState(t('detail.badge.copied'));
      } else {
        setBadgeCopyState(t('common.copyFailed'));
      }
    } catch {
      setBadgeCopyState(t('common.copyFailed'));
    }
  }

  return (
    <article className="detail-view">
      <div className="detail-topline">
        {backLink}
        <a className="back-link" href={compareHash(compareTargets)}>
          {t('detail.goCompare')}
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
                ? t('detail.liveBanner.liveOnlyTitle')
                : t('detail.liveBanner.liveTitle')}
            </h2>
            <span className="muted">
              {liveResult.cached
                ? t('detail.liveBanner.cached', { date: formatDateTime(liveResult.cachedAt) })
                : t('detail.liveBanner.fetched', { date: formatDateTime(liveResult.cachedAt) })}
            </span>
          </div>
          <p>
            {lang === 'en'
              ? liveResult.opendiggerMessageEn ??
                (containsHan(liveResult.opendiggerMessage)
                  ? 'OpenDigger historical metrics status is available in the summary below.'
                  : liveResult.opendiggerMessage)
              : liveResult.opendiggerMessageZh ?? liveResult.opendiggerMessage}
          </p>
          {liveResult.mode === 'live-only' ? (
            <p>
              {t('detail.liveBanner.liveOnlyBody')}{' '}
              <a href={REPO_REQUEST_URL} target="_blank" rel="noopener noreferrer">
                {t('detail.liveError.request')}
              </a>
              .
            </p>
          ) : (
            <p className="muted">{t('detail.liveBanner.fullBody')}</p>
          )}
        </section>
      ) : null}

      {qualityAnomalies.length > 0 ? (
        <section className="panel quality-banner" role="note" aria-labelledby="detail-quality-title">
          <h2 id="detail-quality-title">{t('quality.bannerTitle')}</h2>
          {qualityAnomalies.map((anomaly) => (
            <p key={anomaly.id}>
              {t('quality.bannerBody', {
                period: anomaly.period,
                fields: anomaly.fields.map((field) => field.field).join(', '),
                samples: anomaly.pairedRepos ?? anomaly.sampleSize,
              })}
            </p>
          ))}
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
            <p className="detail-desc muted">{t('common.noDescription')}</p>
          )}
          <div className="detail-links">
            <a
              className="external-link"
              href={`https://github.com/${repo.full_name}`}
              target="_blank"
              rel="noreferrer noopener"
            >
              {t('detail.link.github')}
            </a>
            <a className="external-link" href={OPENDIGGER_URL} target="_blank" rel="noreferrer noopener">
              OpenDigger ↗
            </a>
            <a className="external-link" href={`https://github.com/${repo.full_name}/issues`} target="_blank" rel="noreferrer noopener">
              {t('detail.link.issues')}
            </a>
          </div>
        </div>

        <div className="detail-head-side">
          <HealthBadge health={health} large />
          <div className="detail-verdict-line">
            <VerdictBadge
              verdict={health.verdict}
              label={lang === 'en' ? t(`verdict.${health.verdict}`) : health.verdictLabel}
            />
            <RiskCountBadge health={health} />
          </div>
          <div className="detail-actions">
            <button
              type="button"
              className="btn btn-primary"
              onClick={() => handleToggleCompare(repo.full_name, repo.aliases)}
              disabled={compareDisabled}
              title={compareDisabled ? t('home.card.compareLimitTitle') : undefined}
            >
              {compareChecked ? t('detail.action.inCompare') : t('detail.action.addCompare')}
            </button>
            <button
              type="button"
              className={`btn fav-btn-large ${favorite ? 'is-active' : ''}`}
              aria-pressed={favorite}
              onClick={() => onToggleFavorite(repo.full_name, repo.aliases)}
            >
              {favorite ? t('detail.action.favorite') : t('detail.action.addFavorite')}
            </button>
            <button type="button" className="btn" onClick={handleCopyMarkdown}>
              {t('detail.action.copyMarkdown')}
            </button>
            <button type="button" className="btn" onClick={handleDownloadMarkdown}>
              {t('detail.action.downloadMarkdown')}
            </button>
          </div>
          {compareNotice ? <p className="compare-notice" role="status">{compareNotice}</p> : null}
          {exportState ? <p className="compare-notice" role="status">{exportState}</p> : null}
        </div>
      </header>

      <section className="panel summary-panel" aria-labelledby="summary-title">
        <div className="panel-head">
          <h2 id="summary-title">{t('detail.summary.title')}</h2>
          <span className="muted">
            {t('detail.summary.meta', { coverage: Math.round(health.dataCoverage * 100), months: metrics.length })}
          </span>
        </div>
        <p className="health-summary-full">{formatHealthSummary(currentRepo, lang)}</p>
        <GuardrailCallout health={health} />
        {repo.reviewSource === 'llm' && repo.review && (lang === 'zh' || !containsHan(repo.review)) ? (
          <blockquote className="llm-review">
            <p>{repo.review}</p>
            <footer>
              <ReviewSourceBadge source="llm" />
              <span>{t('detail.summary.llmNote')}</span>
            </footer>
          </blockquote>
        ) : null}
      </section>

      {indexRepo ? (
        <section className="panel readme-badge-panel" aria-labelledby="readme-badge-title">
          <div className="panel-head">
            <h2 id="readme-badge-title">{t('detail.badge.title')}</h2>
            <a
              className="external-link"
              href={canonicalUrl(repoPath(repo.full_name, lang))}
              target="_blank"
              rel="noreferrer noopener"
            >
              {t('detail.badge.openReport')}
            </a>
          </div>
          <p className="panel-note">{t('detail.badge.desc')}</p>
          <div className="readme-badge-preview">
            <img
              src={badgeEndpointUrl(repo.full_name)}
              alt={t('detail.badge.previewAlt', { name: repo.full_name })}
              loading="lazy"
            />
          </div>
          <div className="readme-badge-snippet">
            <code>{badgeMarkdown(repo.full_name)}</code>
            <button type="button" className="btn" onClick={handleCopyBadge}>
              {t('detail.badge.copy')}
            </button>
          </div>
          {badgeCopyState ? (
            <p className="compare-notice" role="status">
              {badgeCopyState}
            </p>
          ) : null}
        </section>
      ) : null}

      <div className="detail-grid">
        <div className="detail-main">
          <section className="panel" aria-labelledby="health-title">
            <div className="panel-head">
              <h2 id="health-title">{t('detail.health.title')}</h2>
              <span className="muted">
                {t('detail.health.meta', { confidence: t(`confidence.${health.confidence}`) })}
              </span>
            </div>
            <div className="health-profile">
              <div className="radar-wrap">
                <RadarChart health={health} />
              </div>
              <div className="health-bars-wrap">
                <DimensionBars health={health} />
                <p className="panel-note">
                  {t('detail.health.note', {
                    version: HEALTH_MODEL_VERSION,
                    score:
                      health.score === null
                        ? t('common.insufficient')
                        : `${formatScore(health.score)} / 100`,
                    historical:
                      typeof health.historicalScore === 'number'
                        ? t('detail.health.historical', { score: formatScore(health.historicalScore) })
                        : '',
                    raw:
                      typeof health.rawScore === 'number'
                        ? t('detail.health.raw', { score: formatScore(health.rawScore) })
                        : '',
                  })}
                </p>
              </div>
            </div>
            <div className="dimension-docs">
              {DIMENSION_ORDER.map((key) => (
                <div className="dimension-doc" key={key}>
                  <span className="dimension-doc-head">
                    <strong>{t(`dimension.${key}`)}</strong>
                    <span>{t('health.weight', { weight: Math.round(DIMENSION_WEIGHTS[key] * 100) })}</span>
                  </span>
                  <p>{lang === 'en' ? DIMENSION_DESCRIPTIONS_EN[key] : DIMENSION_DESCRIPTIONS[key]}</p>
                </div>
              ))}
            </div>
          </section>

          <section className="panel" aria-labelledby="risk-title">
            <div className="panel-head">
              <h2 id="risk-title">{t('detail.risk.title')}</h2>
              <span className="muted">
                {t('detail.risk.meta', { total: health.flags.length, notable: notableCount })}
              </span>
            </div>
            <RiskFlagsList flags={health.flags} />
            <p className="panel-note">{t('detail.risk.note')}</p>
          </section>

          <section className="panel live-panel" aria-labelledby="live-title">
            <div className="panel-head">
              <h2 id="live-title">{t('detail.live.title')}</h2>
              <span className="muted">
                {repo.live
                  ? t('detail.live.fetchedAt', { date: formatDateTime(repo.live.fetchedAt) })
                  : t('detail.live.noLive')}
              </span>
            </div>
            {repo.live ? (
              <>
                <p className="live-freshness">
                  {t('detail.live.freshness', {
                    date: formatDateTime(repo.live.fetchedAt),
                    period: repo.period ?? '—',
                    version: HEALTH_MODEL_VERSION,
                  })}
                </p>
                <dl className="live-grid">
                  {liveActivity ? (
                    <div>
                      <dt>{t('detail.live.activityStatus')}</dt>
                      <dd>
                        {liveActivityLabel(liveActivity.status, lang)}
                        {liveActivity.activityScore !== null
                          ? ` · ${liveActivity.activityScore} / 100`
                          : ''}
                        {liveActivity.daysSincePush !== null
                          ? t('detail.live.daysSincePush', { days: liveActivity.daysSincePush })
                          : ''}
                      </dd>
                    </div>
                  ) : null}
                  <div>
                    <dt>{t('detail.live.lastPush')}</dt>
                    <dd>{formatDateOnly(repo.live.pushedAt)}</dd>
                  </div>
                  <div>
                    <dt>{t('detail.live.lastUpdate')}</dt>
                    <dd>{formatDateOnly(repo.live.updatedAt)}</dd>
                  </div>
                  <div>
                    <dt>{t('detail.live.latestRelease')}</dt>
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
                        t('detail.live.noRelease')
                      ) : (
                        t('detail.live.notChecked')
                      )}
                    </dd>
                  </div>
                  <div>
                    <dt>{t('detail.live.openIssues')}</dt>
                    <dd>{formatInteger(repo.live.openIssues)}</dd>
                  </div>
                  <div>
                    <dt>{t('detail.live.forks')}</dt>
                    <dd>{formatInteger(repo.live.forks)}</dd>
                  </div>
                  <div>
                    <dt>{t('detail.live.archived')}</dt>
                    <dd>
                      {repo.live.archived ? t('detail.live.archivedYes') : t('detail.live.archivedNo')} / {repo.live.disabled ? t('detail.live.disabledYes') : t('detail.live.disabledNo')}
                    </dd>
                  </div>
                  <div>
                    <dt>{t('detail.live.license')}</dt>
                    <dd>{repo.live.license ?? t('detail.live.unrecognized')}</dd>
                  </div>
                  <div>
                    <dt>{t('detail.live.defaultBranch')}</dt>
                    <dd>{repo.live.defaultBranch ?? '—'}</dd>
                  </div>
                  <div>
                    <dt>{t('detail.live.homepage')}</dt>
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
                    <h3>{t('detail.live.flagsTitle')}</h3>
                    <RiskFlagsList flags={repo.live.flags} />
                  </div>
                ) : (
                  <p className="empty-note live-empty-flags">{t('detail.live.noFlags')}</p>
                )}
              </>
            ) : (
              <p className="empty-note">{t('detail.live.noLiveNote')}</p>
            )}
          </section>

          <section className="panel" aria-labelledby="evidence-title">
            <div className="panel-head">
              <h2 id="evidence-title">{t('detail.evidence.title')}</h2>
              <span className="muted">{t('detail.evidence.meta', { period: repo.period ?? '—' })}</span>
            </div>
            <div className="table-wrap">
              <table className="metrics-table evidence-table">
                <thead>
                  <tr>
                    <th scope="col">{t('detail.evidence.columnMetric')}</th>
                    <th scope="col">{t('detail.evidence.columnLatest')}</th>
                    <th scope="col">{t('detail.evidence.columnRecent')}</th>
                    <th scope="col">{t('detail.evidence.columnChange')}</th>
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
                {formatOpenrank(openrankWindow.priorAvg)} ({openrankWindow.priorRange}) → {formatOpenrank(openrankWindow.recentAvg)} ({openrankWindow.recentRange}) · {formatSignedPercent(openrankWindow.changePct)}
              </p>
            ) : null}
          </section>

          <section className="panel" aria-labelledby="trend-title">
            <div className="panel-head">
              <h2 id="trend-title">{t('detail.trend.title')}</h2>
              <TrendBadge trend={trend} />
            </div>
            {metrics.length === 0 ? (
              <p className="empty-note">{t('detail.trend.noSeries')}</p>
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
                        title={t('common.starsMonthly')}
                        color="#d97706"
                        points={starPoints}
                        formatValue={(value) => formatInteger(value)}
                      />
                    ) : null}
                  </div>
                ) : null}
                <details className="monthly-details">
                  <summary>{t('detail.trend.showTable', { count: metrics.length })}</summary>
                  <div className="table-wrap">
                    <table className="metrics-table">
                      <thead>
                        <tr>
                          <th scope="col">{t('common.periodColumn')}</th>
                          <th scope="col">{t('common.openrank')}</th>
                          <th scope="col">{t('common.activity')}</th>
                          <th scope="col">{t('common.starsMonthly')}</th>
                          <th scope="col">{t('common.participants')}</th>
                          <th scope="col">{t('common.newContributors')}</th>
                          <th scope="col">{t('common.issuesNewClosed')}</th>
                          <th scope="col">{t('common.response7d')}</th>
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
                <p className="panel-note">{t('detail.trend.note', { count: metrics.length })}</p>
              </>
            )}
          </section>

          <section className="panel forecast-panel" aria-labelledby="forecast-title">
            <div className="panel-head">
              <h2 id="forecast-title">{t('detail.forecast.title')}</h2>
              <ForecastBadge forecast={forecast} />
            </div>
            {qualityAnomalies.length > 0 || forecast?.qualityAdjusted ? (
              <p className="quality-forecast-notice" role="note">
                {t('quality.forecastNotice')}
              </p>
            ) : null}
            {forecast && forecast.expired ? (
              <div className="forecast-expired-notice" role="note">
                <p>
                  {t('detail.forecast.expiredNotice', {
                    sourcePeriod: forecast.sourcePeriod,
                    lastMonth: forecast.points[forecast.points.length - 1]?.month ?? '—',
                  })}
                </p>
                <p className="panel-note">{t('detail.forecast.expiredHint')}</p>
              </div>
            ) : forecast ? (
              <>
                <p className="forecast-conclusion">
                  {t('detail.forecast.conclusion', {
                    horizon: forecast.horizonMonths,
                    sourcePeriod: forecast.sourcePeriod,
                    sourceValue: formatOpenrank(forecast.sourceValue),
                    targetPeriod: forecast.points[forecast.points.length - 1].month,
                    targetValue: formatOpenrank(forecast.points[forecast.points.length - 1].openrank),
                    direction: t(`direction.${forecast.direction}`),
                    pct: forecast.changePct === null ? '' : ` ${formatSignedPercent(forecast.changePct)}`,
                    confidence: t(`confidence.${forecast.confidence}`),
                    mape:
                      forecast.backtestMape === null
                        ? t('detail.forecast.mapeInsufficient')
                        : t('detail.forecast.mape', { mape: forecast.backtestMape.toFixed(1) }),
                  })}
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
                  {t('detail.forecast.methodNote', {
                    method: forecast.method,
                    horizon: forecast.horizonMonths,
                    band: forecast.bandPct,
                    period: forecast.sourcePeriod,
                  })}
                </p>
              </>
            ) : (
              <p className="empty-note">
                {t('detail.forecast.unavailable', {
                  reason:
                    repo.forecastReason === 'missing_series'
                      ? t('detail.forecast.reasonMissing')
                      : repo.forecastReason === 'too_few_points'
                        ? t('detail.forecast.reasonFew')
                        : repo.forecastReason === 'untrusted_source'
                          ? t('detail.forecast.reasonUntrusted')
                          : t('detail.forecast.reasonModel'),
                })}
              </p>
            )}
          </section>

          <section className="panel action-plan-panel" aria-labelledby="action-title">
            <div className="panel-head">
              <h2 id="action-title">{t('detail.actionPlan.title')}</h2>
              <div className="action-plan-tools">
                <span className="muted">
                  {t('detail.actionPlan.progress', { done: completedActionCount, total: recommendations.length })}
                </span>
                <button
                  type="button"
                  className="btn-link"
                  onClick={() => setManualRecLang(recLang === 'zh' ? 'en' : 'zh')}
                >
                  {recLang === 'zh' ? 'English' : 'Chinese'}
                </button>
              </div>
            </div>
            {audienceHints.length > 0 ? (
              <div className="audience-row" aria-label={t('detail.actionPlan.audienceAria')}>
                {audienceHints.map((hint) => (
                  <div className={`audience-hint audience-${hint.tone}`} key={hint.key}>
                    <strong>{recLang === 'zh' ? hint.label_zh : hint.label_en}</strong>
                    <p>{recLang === 'zh' ? hint.text_zh : hint.text_en}</p>
                  </div>
                ))}
              </div>
            ) : null}
            {recommendations.length === 0 ? (
              <p className="empty-note">{t('detail.actionPlan.empty')}</p>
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
                        <strong>{recLang === 'zh' ? '依据：' : 'Why: '}</strong>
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
                              {recLang === 'en'
                                ? link.label_en ?? localizedRecommendationLinkLabel(link.label, 'en')
                                : link.label}{' '}
                              ↗
                            </a>
                          ))}
                        </div>
                      ) : null}
                    </li>
                  );
                })}
              </ol>
            )}
            <p className="panel-note">{t('detail.actionPlan.note')}</p>
          </section>

          <section className="panel" aria-labelledby="similar-title">
            <div className="panel-head">
              <h2 id="similar-title">{t('detail.similar.title')}</h2>
              <span className="muted">{t('detail.similar.meta')}</span>
            </div>
            {similar.length === 0 ? (
              <p className="empty-note">{t('detail.similar.empty')}</p>
            ) : (
              <div className="similar-grid">
                {similar.map((item) => {
                  const checked = compare.has(item.full_name);
                  const disabled = !checked && compare.size >= 3;
                  return (
                    <div className="similar-card" key={item.full_name}>
                      <div className="similar-card-head">
                        <a href={repoPath(item.full_name, lang)}>{item.full_name}</a>
                        <VerdictBadge
                          verdict={item.health.verdict}
                          label={lang === 'en' ? t(`verdict.${item.health.verdict}`) : item.health.verdictLabel}
                        />
                      </div>
                      <p className="similar-meta">
                        {t('detail.similar.score', {
                          language: item.language ?? t('common.notLabeledLanguage'),
                          score:
                            item.health.score === null
                              ? t('common.insufficient')
                              : formatScore(item.health.score),
                        })}
                      </p>
                      <label className="compare-check compare-check-small">
                        <input
                          type="checkbox"
                          checked={checked}
                          disabled={disabled}
                          onChange={() => handleToggleCompare(item.full_name, item.aliases)}
                        />
                        <span>{checked ? t('detail.similar.added') : t('detail.similar.add')}</span>
                      </label>
                    </div>
                  );
                })}
              </div>
            )}
          </section>

          <section className="panel" aria-labelledby="caveat-title">
            <h2 id="caveat-title">{t('detail.caveat.title')}</h2>
            <ul className="about-list">
              <li>
                <strong>{t('detail.caveat.percentileTitle')}</strong>
                {t('detail.caveat.percentile')}
              </li>
              <li>
                <strong>{t('detail.caveat.responseTitle')}</strong>
                {t('detail.caveat.response')}
              </li>
              <li>
                <strong>{t('detail.caveat.busTitle')}</strong>
                {t('detail.caveat.bus')}
              </li>
              <li>
                <strong>{t('detail.caveat.qualityTitle')}</strong>
                {t('detail.caveat.quality')}
              </li>
              <li>
                <strong>{t('detail.caveat.lagTitle')}</strong>
                {t('detail.caveat.lag', {
                  period: repo.period ?? '—',
                  date: repo.live ? formatDateTime(repo.live.fetchedAt) : t('common.noData'),
                  version: HEALTH_MODEL_VERSION,
                })}
              </li>
            </ul>
          </section>
        </div>

        <aside className="detail-side">
          <section className="panel">
            <h2>{t('detail.aside.infoTitle')}</h2>
            <dl className="meta-list">
              <div>
                <dt>{t('detail.aside.domain')}</dt>
                <dd>{t(`domain.${repo.domain}`)}</dd>
              </div>
              <div>
                <dt>{t('detail.aside.segment')}</dt>
                <dd>{repo.segments.map((segment) => t(`segment.${segment}`)).join(' / ')}</dd>
              </div>
              <div>
                <dt>{t('detail.aside.stars')}</dt>
                <dd>{formatInteger(repo.stars)}</dd>
              </div>
              <div>
                <dt>{t('detail.aside.openrank')}</dt>
                <dd>
                  {formatOpenrank(repo.openrank)} <TrendBadge trend={trend} />
                </dd>
              </div>
              <div>
                <dt>{t('detail.aside.period')}</dt>
                <dd>{repo.period ?? '—'}</dd>
              </div>
              <div>
                <dt>{t('detail.aside.series')}</dt>
                <dd>{metrics.length > 0 ? t('detail.aside.seriesValue', { count: metrics.length }) : t('common.noData')}</dd>
              </div>
              <div>
                <dt>{t('detail.aside.coverage')}</dt>
                <dd>{Math.round(health.dataCoverage * 100)}%</dd>
              </div>
              <div>
                <dt>{t('detail.aside.source')}</dt>
                <dd>{lang === 'en' ? SOURCE_LABELS_EN[repo.source] : SOURCE_LABELS[repo.source]}</dd>
              </div>
              <div>
                <dt>{t('detail.aside.addedAt')}</dt>
                <dd>
                  {repo.addedAt && !repo.addedAt.includes('T')
                    ? formatDateOnly(repo.addedAt)
                    : formatDateTime(repo.addedAt)}
                </dd>
              </div>
              <div>
                <dt>{t('detail.aside.lastPush')}</dt>
                <dd>{formatDateOnly(repo.pushedAt)}</dd>
              </div>
              <div>
                <dt>{t('detail.aside.createdAt')}</dt>
                <dd>{formatDateOnly(repo.createdAt)}</dd>
              </div>
              <div>
                <dt>{t('detail.aside.liveFetched')}</dt>
                <dd>{repo.live ? formatDateTime(repo.live.fetchedAt) : t('common.noData')}</dd>
              </div>
              <div>
                <dt>{t('detail.aside.forecast')}</dt>
                <dd>
                  {forecast
                    ? `${t(`direction.${forecast.direction}`)} · ${forecast.changePct === null ? '—' : formatSignedPercent(forecast.changePct)}`
                    : t('common.insufficient')}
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
            <h2>{t('detail.aside.noteTitle')}</h2>
            <textarea
              id="personal-note"
              aria-label={t('detail.aside.noteAria')}
              value={note}
              rows={6}
              maxLength={1000}
              placeholder={t('detail.aside.notePlaceholder')}
              onChange={(event) => onNoteChange(repo.full_name, event.target.value, repo.aliases)}
            />
            {noteConflict ? (
              <p className="panel-note note-conflict" role="note">
                {t('detail.aside.noteConflict')}
              </p>
            ) : null}
            <p className="panel-note">
              {note.trim() ? t('detail.aside.noteSaved') : t('detail.aside.noteUnsaved')}
            </p>
          </section>
        </aside>
      </div>
    </article>
  );
}
