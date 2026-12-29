// Award annotation wording: OpenSODA 2025 (localized copy lives in i18nDict).
import { useEffect, useMemo, useState } from 'react';
import {
  DomainBadge,
  ForecastBadge,
  LiveStatusBadge,
  SegmentBadges,
} from '../components/Badges';
import {
  DimensionMiniBars,
  GuardrailCallout,
  HealthBadge,
  RiskCountBadge,
  VerdictBadge,
} from '../components/Health';
import {
  exportUserData,
  importUserData,
  readFavorites,
  readWatchSnapshot,
  serializeUserData,
  writeWatchSnapshot,
  type UserDataImportMode,
} from '../hooks/useLocalUserData';
import type { ToggleCompareResult } from '../lib/compare';
import { formatDateOnly, formatDateTime, formatInteger, formatOpenrank } from '../lib/format';
import {
  DIMENSION_DESCRIPTIONS,
  DIMENSION_DESCRIPTIONS_EN,
  DIMENSION_ORDER,
  DIMENSION_WEIGHTS,
  formatHealthSummary,
  formatScore,
  formatSignedPercent,
} from '../lib/health';
import { useI18n } from '../lib/i18n';
import { datasetFreshness } from '../lib/freshness';
import { metaQualityAnomalies } from '../lib/quality';
import type { TranslationKey } from '../lib/i18nDict';
import { OPEN_SODA_AWARD_URL, REPO_REQUEST_URL } from '../lib/links';
import { formatInsightReason, formatInsightVerdictLabel } from '../lib/insights';
import {
  SEGMENT_ORDER,
  VERDICT_ORDER,
  deriveDomains,
  deriveLanguages,
  deriveSegmentCounts,
  deriveVerdictCounts,
  filterAndSortRepos,
  sortRepos,
  type SortKey,
} from '../lib/repos';
import { parseRepoInput } from '../lib/liveRepo';
import { navigateTo, repoHash } from '../lib/routes';
import { rankingsPath, repoPath } from '../lib/site';
import {
  buildWatchSnapshot,
  computeWatchlistChanges,
  type WatchlistChange,
} from '../lib/watchlist';
import type { DatasetMeta, Domain, IndexRepo, InsightPick, Insights, Segment, VerdictKey } from '../types';

const PAGE_SIZE = 18;
const MAX_COMPARE = 3;

interface HomeViewProps {
  repos: IndexRepo[];
  meta: DatasetMeta | null;
  insights: Insights | null;
  favorites: ReadonlySet<string>;
  onToggleFavorite: (fullName: string, aliases?: string[]) => void;
  notes: Record<string, string>;
  compare: ReadonlySet<string>;
  onToggleCompare: (fullName: string, aliases?: string[]) => ToggleCompareResult;
}

const SORT_OPTIONS: Array<{ value: SortKey; labelKey: TranslationKey }> = [
  { value: 'health', labelKey: 'sort.health' },
  { value: 'openrank', labelKey: 'sort.openrank' },
  { value: 'activity', labelKey: 'sort.activity' },
  { value: 'growth', labelKey: 'sort.growth' },
];

const INSIGHT_GROUPS: Array<{
  key: keyof Pick<Insights, 'rising' | 'newEntrants' | 'warnings' | 'forecasts'>;
  titleKey: TranslationKey;
  subtitleKey: TranslationKey;
  tone: string;
}> = [
  {
    key: 'rising',
    titleKey: 'radar.rising.title',
    subtitleKey: 'radar.rising.subtitle',
    tone: 'rising',
  },
  {
    key: 'newEntrants',
    titleKey: 'radar.newEntrants.title',
    subtitleKey: 'radar.newEntrants.subtitle',
    tone: 'new',
  },
  {
    key: 'warnings',
    titleKey: 'radar.warnings.title',
    subtitleKey: 'radar.warnings.subtitle',
    tone: 'warning',
  },
  {
    key: 'forecasts',
    titleKey: 'radar.forecasts.title',
    subtitleKey: 'radar.forecasts.subtitle',
    tone: 'forecast',
  },
];

export function HomeView({
  repos,
  meta,
  insights,
  favorites,
  onToggleFavorite,
  notes,
  compare,
  onToggleCompare,
}: HomeViewProps) {
  const [searchInput, setSearchInput] = useState('');
  const [query, setQuery] = useState('');
  const [language, setLanguage] = useState('');
  const [domain, setDomain] = useState('');
  const [verdict, setVerdict] = useState('');
  const [segment, setSegment] = useState('');
  const [sort, setSort] = useState<SortKey>('health');
  const [favoritesOnly, setFavoritesOnly] = useState(false);
  const [visibleCount, setVisibleCount] = useState(PAGE_SIZE);
  const [compareNotice, setCompareNotice] = useState('');
  const [watchChanges, setWatchChanges] = useState<WatchlistChange[]>([]);
  const [liveInput, setLiveInput] = useState('');
  const [liveError, setLiveError] = useState('');
  const [userDataNotice, setUserDataNotice] = useState('');
  const [importMode, setImportMode] = useState<UserDataImportMode>('merge');
  const { lang, t } = useI18n();

  useEffect(() => {
    const timer = window.setTimeout(() => {
      setQuery(searchInput.trim());
      setVisibleCount(PAGE_SIZE);
    }, 220);
    return () => window.clearTimeout(timer);
  }, [searchInput]);

  useEffect(() => {
    if (repos.length === 0) return;
    const favoriteNames = readFavorites();
    if (favoriteNames.length === 0) return;
    const snapshot = readWatchSnapshot();
    const changes = computeWatchlistChanges(snapshot, repos, favoriteNames);
    setWatchChanges(changes);
    writeWatchSnapshot(buildWatchSnapshot(repos, favoriteNames, new Date().toISOString()));
  }, [repos]);

  const languages = useMemo(() => deriveLanguages(repos), [repos]);
  const domains = useMemo(() => deriveDomains(repos), [repos]);
  const verdictCounts = useMemo(() => deriveVerdictCounts(repos), [repos]);
  const segmentCounts = useMemo(() => deriveSegmentCounts(repos), [repos]);
  const repoMap = useMemo(() => {
    const map = new Map<string, IndexRepo>();
    for (const repo of repos) map.set(repo.full_name.toLowerCase(), repo);
    return map;
  }, [repos]);
  const latestPeriod = meta?.latestPeriod ?? null;
  const freshnessAsOf = useMemo(() => new Date().toISOString(), []);
  const freshness = useMemo(
    () => datasetFreshness(meta, freshnessAsOf),
    [meta, freshnessAsOf],
  );
  const effectiveInsights = useMemo(() => {
    if (!insights) return null;
    return freshness.expired ? { ...insights, forecasts: [] } : insights;
  }, [insights, freshness.expired]);
  const effectiveHighConfidence = useMemo(
    () => repos.filter((repo) => repo.health.confidence === 'high').length,
    [repos],
  );
  const topHealth = useMemo(() => sortRepos(repos, 'health').slice(0, 3), [repos]);
  const qualityAnomalies = useMemo(() => metaQualityAnomalies(meta), [meta]);
  const directoryGroups = useMemo(() => {
    const groups = new Map<string, IndexRepo[]>();
    for (const repo of repos) {
      const list = groups.get(repo.domain);
      if (list) list.push(repo);
      else groups.set(repo.domain, [repo]);
    }
    return deriveDomains(repos).map((item) => ({
      domain: item.domain,
      repos: (groups.get(item.domain) ?? []).slice().sort((a, b) => a.full_name.localeCompare(b.full_name)),
    }));
  }, [repos]);

  const filtered = useMemo(
    () =>
      filterAndSortRepos(repos, {
        query,
        language,
        domain,
        verdict,
        segment,
        favoritesOnly,
        favorites,
        sort,
      }),
    [repos, query, language, domain, verdict, segment, favoritesOnly, favorites, sort],
  );

  const pageItems = filtered.slice(0, visibleCount);

  const hasFilters =
    searchInput.trim() !== '' ||
    language !== '' ||
    domain !== '' ||
    verdict !== '' ||
    segment !== '' ||
    sort !== 'health' ||
    favoritesOnly;

  function clearFilters() {
    setSearchInput('');
    setQuery('');
    setLanguage('');
    setDomain('');
    setVerdict('');
    setSegment('');
    setSort('health');
    setFavoritesOnly(false);
    setVisibleCount(PAGE_SIZE);
    setCompareNotice('');
  }

  function handleToggleCompare(fullName: string, aliases: string[] = []) {
    const result = onToggleCompare(fullName, aliases);
    setCompareNotice(result.limitReached ? t('home.compareLimit') : '');
  }

  function handleLiveCheck(event: React.FormEvent) {
    event.preventDefault();
    const parsed = parseRepoInput(liveInput);
    if (!parsed) {
      setLiveError(t('home.live.error'));
      return;
    }
    setLiveError('');
    window.location.hash = repoHash(parsed.fullName).slice(1);
  }

  function handleExportUserData() {
    try {
      const content = serializeUserData();
      const blob = new Blob([content], { type: 'application/json;charset=utf-8' });
      const url = URL.createObjectURL(blob);
      const link = document.createElement('a');
      link.href = url;
      link.download = `openrank-user-data-${new Date().toISOString().slice(0, 10)}.json`;
      document.body.appendChild(link);
      link.click();
      link.remove();
      URL.revokeObjectURL(url);
      setUserDataNotice(t('userData.exported'));
    } catch {
      const data = exportUserData();
      setUserDataNotice(JSON.stringify(data));
    }
  }

  async function handleImportUserData(event: React.ChangeEvent<HTMLInputElement>) {
    const file = event.target.files?.[0];
    if (!file) return;
    try {
      const text = await file.text();
      const result = importUserData(text, importMode);
      if (result.ok) {
        setUserDataNotice(
          t('userData.imported', {
            mode: t(importMode === 'merge' ? 'userData.merge' : 'userData.overwrite'),
          }),
        );
      } else {
        const message = result.errorKey
          ? t(result.errorKey, { field: result.field || '—', name: result.name || '—' })
          : result.error ?? '';
        setUserDataNotice(t('userData.importError', { error: message }));
      }
    } catch {
      setUserDataNotice(t('userData.importError', { error: t('userData.readError') }));
    } finally {
      event.target.value = '';
    }
  }

  return (
    <div className="home">
      <section className="hero">
        <p className="eyebrow">{t('home.hero.eyebrow')}</p>
        <h1>{t('home.hero.title')}</h1>
        <p className="hero-sub">{t('home.hero.sub')}</p>
        <a
          className="hero-award"
          href={OPEN_SODA_AWARD_URL}
          target="_blank"
          rel="noopener noreferrer"
        >
          <span aria-hidden="true">🏆</span> {t('home.hero.award').replace('🏆 ', '')}
        </a>

        <div className="hero-actions">
          <a className="btn btn-primary dev-cta" href="#/dev">
            {t('home.hero.devCta')}
          </a>
          <span className="hero-action-note">{t('home.hero.devNote')}</span>
        </div>

        <div className="panel hero-live-check">
          <div className="hero-live-head">
            <strong>{t('home.live.title')}</strong>
            <span className="muted">{t('home.live.desc')}</span>
          </div>
          <form className="hero-search live-check-form" onSubmit={handleLiveCheck}>
            <label htmlFor="live-repo-input" className="sr-only">
              {t('home.live.label')}
            </label>
            <input
              id="live-repo-input"
              type="text"
              placeholder={t('home.live.placeholder')}
              value={liveInput}
              onChange={(event) => {
                setLiveInput(event.target.value);
                if (liveError) setLiveError('');
              }}
              autoComplete="off"
              spellCheck={false}
            />
            <button type="submit" className="btn btn-primary">
              {t('home.live.button')}
            </button>
          </form>
          {liveError ? (
            <p className="dev-inline-error" role="alert">
              {liveError}
            </p>
          ) : null}
        </div>

        <div className="hero-search">
          <label htmlFor="search-input" className="sr-only">
            {t('home.search.label')}
          </label>
          <input
            id="search-input"
            type="search"
            placeholder={t('home.search.placeholder')}
            value={searchInput}
            onChange={(event) => {
              setSearchInput(event.target.value);
              setVisibleCount(PAGE_SIZE);
            }}
            autoComplete="off"
          />
          <span className="hero-search-hint">{t('home.search.hint')}</span>
        </div>

        <div className="dataset-meta">
          <span className="meta-chip">{t('home.meta.updated', { date: formatDateTime(meta?.generatedAt) })}</span>
          <span className="meta-chip">{t('home.meta.total', { count: formatInteger(repos.length) })}</span>
          <span className="meta-chip meta-chip-accent">
            {t('home.meta.scored', { count: formatInteger(meta?.counts?.withHealth ?? repos.filter((r) => r.health.score !== null).length) })}
          </span>
          <span className="meta-chip">{t('home.meta.highConfidence', { count: formatInteger(effectiveHighConfidence) })}</span>
          <span className="meta-chip">{t('home.meta.domains', { count: domains.length })}</span>
          <span className="meta-chip">{t('home.meta.latestPeriod', { period: latestPeriod ?? '—' })}</span>
          {freshness.stale || freshness.expired ? (
            <span className="meta-chip meta-chip-warning">
              {t(freshness.expired ? 'home.meta.sampleExpired' : 'home.meta.sampleStale', {
                months: freshness.lagMonths ?? '—',
              })}
            </span>
          ) : null}
          {meta?.liveFetchedAt ? (
            <span className="meta-chip">{t('home.meta.liveFetched', { date: formatDateTime(meta.liveFetchedAt) })}</span>
          ) : null}
          <a className="meta-chip meta-chip-link" href={REPO_REQUEST_URL} target="_blank" rel="noopener noreferrer">
            {t('home.meta.request')}
          </a>
        </div>
      </section>

      {qualityAnomalies.length > 0 ? (
        <section className="panel quality-banner" role="note" aria-labelledby="quality-banner-title">
          <h2 id="quality-banner-title">{t('quality.bannerTitle')}</h2>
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

      <section className="panel dev-promo" aria-labelledby="dev-promo-title">
        <div>
          <p className="eyebrow">{t('home.devPromo.eyebrow')}</p>
          <h2 id="dev-promo-title">{t('home.devPromo.title')}</h2>
          <p className="dev-promo-text">{t('home.devPromo.text', { count: repos.length })}</p>
        </div>
        <div className="dev-promo-actions">
          <a className="btn btn-primary" href="#/dev">
            {t('home.devPromo.cta')}
          </a>
          <span className="muted">{t('home.devPromo.examples')}</span>
        </div>
      </section>

      {watchChanges.length > 0 && favorites.size > 0 ? (
        <section className="panel watch-diff" aria-labelledby="watch-diff-title">
          <div className="panel-head">
            <h2 id="watch-diff-title">{t('home.watch.title')}</h2>
            <button type="button" className="btn-link" onClick={() => setWatchChanges([])}>
              {t('home.watch.collapse')}
            </button>
          </div>
          <ul className="watch-diff-list">
            {watchChanges.map((change) => (
              <li key={change.full_name}>
                <a href={repoPath(change.full_name, lang)}>{change.full_name}</a>
                <span>
                  {change.scoreDelta !== null
                    ? t('home.watch.scoreChanged', {
                        prev: change.previousScore === null ? '—' : formatScore(change.previousScore),
                        current: change.currentScore === null ? '—' : formatScore(change.currentScore),
                        delta: formatSignedPercent(change.scoreDelta),
                      })
                    : t('home.watch.insufficient')}
                </span>
                <VerdictBadge
                  verdict={change.currentVerdict}
                  label={
                    change.previousVerdict !== change.currentVerdict
                      ? `${t(`verdict.${change.previousVerdict}`)} → ${t(`verdict.${change.currentVerdict}`)}`
                      : t(`verdict.${change.currentVerdict}`)
                  }
                />
              </li>
            ))}
          </ul>
        </section>
      ) : null}

      <InsightsRadar insights={effectiveInsights} repoMap={repoMap} compare={compare} onToggleCompare={handleToggleCompare} />

      {topHealth.length > 0 ? (
        <section className="quick-picks" aria-label={t('home.quickPicks')}>
          <span className="quick-picks-label">{t('home.quickPicks')}</span>
          {topHealth.map((repo) => (
            <a className="quick-pick" href={repoPath(repo.full_name, lang)} key={repo.full_name}>
              {repo.full_name}
              <strong>{repo.health.score === null ? '—' : formatScore(repo.health.score)}</strong>
            </a>
          ))}
        </section>
      ) : null}

      <section className="controls" aria-label={t('home.controls.aria')}>
        <div className="filter-row">
          <div className="field">
            <label htmlFor="domain-select">{t('home.controls.domain')}</label>
            <select
              id="domain-select"
              value={domain}
              onChange={(event) => {
                setDomain(event.target.value);
                setVisibleCount(PAGE_SIZE);
              }}
            >
              <option value="">{t('home.controls.allDomains')}</option>
              {domains.map((item) => (
                <option key={item.domain} value={item.domain}>
                  {t(`domain.${item.domain}`)} ({item.count})
                </option>
              ))}
            </select>
          </div>
          <div className="field">
            <label htmlFor="language-select">{t('home.controls.language')}</label>
            <select
              id="language-select"
              value={language}
              onChange={(event) => {
                setLanguage(event.target.value);
                setVisibleCount(PAGE_SIZE);
              }}
            >
              <option value="">{t('home.controls.allLanguages')}</option>
              {languages.map((item) => (
                <option key={item.language} value={item.language}>
                  {item.language} ({item.count})
                </option>
              ))}
            </select>
          </div>
          <div className="field">
            <label htmlFor="verdict-select">{t('home.controls.verdict')}</label>
            <select
              id="verdict-select"
              value={verdict}
              onChange={(event) => {
                setVerdict(event.target.value);
                setVisibleCount(PAGE_SIZE);
              }}
            >
              <option value="">{t('home.controls.allVerdicts')}</option>
              {VERDICT_ORDER.filter((item) => verdictCounts[item] > 0).map((item) => (
                <option key={item} value={item}>
                  {t(`verdict.${item}`)} ({verdictCounts[item]})
                </option>
              ))}
            </select>
          </div>
          <div className="field">
            <label htmlFor="segment-select">{t('home.controls.segment')}</label>
            <select
              id="segment-select"
              value={segment}
              onChange={(event) => {
                setSegment(event.target.value);
                setVisibleCount(PAGE_SIZE);
              }}
            >
              <option value="">{t('home.controls.allSegments')}</option>
              {SEGMENT_ORDER.filter((item) => segmentCounts[item] > 0).map((item) => (
                <option key={item} value={item}>
                  {t(`segment.${item}`)} ({segmentCounts[item]})
                </option>
              ))}
            </select>
          </div>
          <div className="field">
            <label htmlFor="sort-select">{t('home.controls.sort')}</label>
            <select
              id="sort-select"
              value={sort}
              onChange={(event) => {
                setSort(event.target.value as SortKey);
                setVisibleCount(PAGE_SIZE);
              }}
            >
              {SORT_OPTIONS.map((option) => (
                <option key={option.value} value={option.value}>
                  {t(option.labelKey)}
                </option>
              ))}
            </select>
          </div>
          <div className="filter-tail">
            <label className="favorite-filter">
              <input
                type="checkbox"
                checked={favoritesOnly}
                onChange={(event) => {
                  setFavoritesOnly(event.target.checked);
                  setVisibleCount(PAGE_SIZE);
                }}
              />
              <span>{t('home.controls.favoritesOnly')}</span>
              <span className="favorite-count">{favorites.size}</span>
            </label>
            {hasFilters ? (
              <button type="button" className="btn-link" onClick={clearFilters}>
                {t('home.controls.clearFilters')}
              </button>
            ) : null}
            <div className="user-data-tools" role="group" aria-label={t('userData.toolsAria')}>
              <select
                className="user-data-mode"
                aria-label={t('userData.mode')}
                value={importMode}
                onChange={(event) => setImportMode(event.target.value as UserDataImportMode)}
              >
                <option value="merge">{t('userData.merge')}</option>
                <option value="overwrite">{t('userData.overwrite')}</option>
              </select>
              <button type="button" className="btn-link" onClick={handleExportUserData}>
                {t('userData.export')}
              </button>
              <label className="btn-link user-data-import">
                {t('userData.import')}
                <input
                  className="sr-only"
                  type="file"
                  accept="application/json,.json"
                  aria-label={t('userData.import')}
                  onChange={handleImportUserData}
                />
              </label>
            </div>
          </div>
        </div>
        {userDataNotice ? <p className="compare-notice" role="status">{userDataNotice}</p> : null}
        {compareNotice ? <p className="compare-notice" role="status">{compareNotice}</p> : null}
      </section>

      <div className="results-head" aria-live="polite">
        <span>
          {t('home.results.count', { count: formatInteger(filtered.length) })}
          {domain ? ` (${t(`domain.${domain as Domain}`)})` : ''}
          {verdict ? ` (${t(`verdict.${verdict as VerdictKey}`)})` : ''}
          {segment ? ` (${t(`segment.${segment as Segment}`)})` : ''}
          {sort !== 'health'
            ? t('home.results.sortedBy', {
                sort: t(SORT_OPTIONS.find((item) => item.value === sort)?.labelKey ?? 'sort.health'),
              })
            : t('home.results.defaultSort')}
        </span>
        {filtered.length > 0 ? (
          <span className="muted">
            {t('home.results.shown', { shown: Math.min(pageItems.length, filtered.length), total: formatInteger(filtered.length) })}
          </span>
        ) : null}
      </div>

      {pageItems.length === 0 ? (
        <div className="state">
          {favoritesOnly && favorites.size === 0 ? (
            <>
              <p>{t('home.empty.favTitle')}</p>
              <p className="muted">{t('home.empty.favDesc')}</p>
            </>
          ) : (
            <>
              <p>{t('home.empty.title')}</p>
              <p className="muted">{t('home.empty.desc')}</p>
            </>
          )}
        </div>
      ) : (
        <div className="repo-grid">
          {pageItems.map((repo) => (
            <RepoCard
              key={repo.full_name}
              repo={repo}
              favorite={favorites.has(repo.full_name)}
              hasNote={Boolean(notes[repo.full_name]?.trim())}
              compareChecked={compare.has(repo.full_name)}
              compareDisabled={!compare.has(repo.full_name) && compare.size >= MAX_COMPARE}
              onToggleFavorite={onToggleFavorite}
              onToggleCompare={handleToggleCompare}
            />
          ))}
        </div>
      )}

      {pageItems.length < filtered.length ? (
        <div className="load-more-wrap">
          <button
            type="button"
            className="btn btn-primary"
            onClick={() => setVisibleCount((count) => count + PAGE_SIZE)}
          >
            {t('home.loadMore', { count: formatInteger(filtered.length - pageItems.length) })}
          </button>
        </div>
      ) : null}

      <section className="panel project-directory" id="directory" aria-labelledby="directory-title">
        <h2 id="directory-title">{t('home.directory.title', { count: formatInteger(repos.length) })}</h2>
        <p className="panel-note">{t('home.directory.desc')}</p>
        <details className="directory-details">
          <summary>{t('home.directory.title', { count: formatInteger(repos.length) })}</summary>
          <div className="directory-groups">
            {directoryGroups.map((group) => (
              <div className="directory-group" key={group.domain}>
                <h3>
                  {t(`domain.${group.domain}`)} <span className="muted">({group.repos.length})</span>
                </h3>
                <ul className="directory-list">
                  {group.repos.map((repo) => (
                    <li key={repo.full_name}>
                      <a href={repoPath(repo.full_name, lang)}>{repo.full_name}</a>
                      {repo.language ? <span className="muted"> · {repo.language}</span> : null}
                      {repo.health.score === null ? null : (
                        <span className="muted"> · {formatScore(repo.health.score)}</span>
                      )}
                    </li>
                  ))}
                </ul>
              </div>
            ))}
          </div>
        </details>
      </section>

      <section className="panel rankings-promo" aria-labelledby="rankings-promo-title">
        <div>
          <h2 id="rankings-promo-title">{t('rankings.title')}</h2>
          <p className="panel-note">{t('home.rankingsCtaDesc')}</p>
        </div>
        <div className="rankings-promo-links">
          <a className="btn btn-primary" href={rankingsPath('overview', lang)}>
            {t('home.rankingsCta')}
          </a>
          <a href={rankingsPath('languages', lang)}>{t('rankings.languages.title')}</a>
          <a href={rankingsPath('topics', lang)}>{t('rankings.topics.title')}</a>
        </div>
      </section>

      <section className="panel about" id="about" aria-labelledby="about-title">
        <h2 id="about-title">{t('home.about.title')}</h2>
        <div className="about-grid">
          <div>
            <h3>{t('home.about.healthTitle')}</h3>
            <ul className="about-list">
              {DIMENSION_ORDER.map((key) => (
                <li key={key}>
                  <strong>{t(`dimension.${key}`)}</strong>{t('home.about.weight', { weight: Math.round(DIMENSION_WEIGHTS[key] * 100) })}：{lang === 'en' ? DIMENSION_DESCRIPTIONS_EN[key] : DIMENSION_DESCRIPTIONS[key]}
                </li>
              ))}
            </ul>
            <p>{t('home.about.healthBody')}</p>
          </div>
          <div>
            <h3>{t('home.about.dataTitle')}</h3>
            <p>{t('home.about.dataP1')}</p>
            <p>{t('home.about.dataP2')}</p>
            <p>{t('home.about.dataP3', { date: formatDateTime(meta?.generatedAt) })}</p>
            <p>
              {t('home.about.dataP4')}{' '}
              <a href={REPO_REQUEST_URL} target="_blank" rel="noopener noreferrer">
                {t('home.about.requestLink')}
              </a>
            </p>
          </div>
        </div>
      </section>
    </div>
  );
}

function InsightsRadar({
  insights,
  repoMap,
  compare,
  onToggleCompare,
}: {
  insights: Insights | null;
  repoMap: Map<string, IndexRepo>;
  compare: ReadonlySet<string>;
  onToggleCompare: (fullName: string, aliases?: string[]) => void;
}) {
  const { t } = useI18n();
  if (!insights) {
    return (
      <section className="panel radar-panel" aria-labelledby="radar-title">
        <div className="panel-head">
          <h2 id="radar-title">{t('home.radar.title')}</h2>
        </div>
        <p className="empty-note">{t('home.radar.noData')}</p>
      </section>
    );
  }
  const generated = formatDateTime(insights.generatedAt);
  return (
    <section className="radar-panel" aria-labelledby="radar-title">
      <div className="radar-head">
        <div>
          <h2 id="radar-title">{t('home.radar.title')}</h2>
          <p className="muted">{t('home.radar.desc', { date: generated })}</p>
        </div>
      </div>
      <div className="radar-groups">
        {INSIGHT_GROUPS.map((group) => {
          const picks = insights[group.key] ?? [];
          return (
            <div className={`radar-group radar-group-${group.tone}`} key={group.key}>
              <div className="radar-group-head">
                <h3>{t(group.titleKey)}</h3>
                <span>{t(group.subtitleKey)}</span>
              </div>
              {picks.length === 0 ? (
                <p className="empty-note">{t('home.radar.groupEmpty')}</p>
              ) : (
                <ol className="radar-list">
                  {picks.map((pick) => (
                    <InsightCard
                      key={pick.full_name}
                      pick={pick}
                      repo={repoMap.get(pick.full_name.toLowerCase())}
                      compareChecked={compare.has(pick.full_name)}
                      compareDisabled={!compare.has(pick.full_name) && compare.size >= MAX_COMPARE}
                      onToggleCompare={onToggleCompare}
                    />
                  ))}
                </ol>
              )}
            </div>
          );
        })}
      </div>
    </section>
  );
}

function InsightCard({
  pick,
  repo,
  compareChecked,
  compareDisabled,
  onToggleCompare,
}: {
  pick: InsightPick;
  repo: IndexRepo | undefined;
  compareChecked: boolean;
  compareDisabled: boolean;
  onToggleCompare: (fullName: string, aliases?: string[]) => void;
}) {
  const { lang, t } = useI18n();
  return (
    <li className="radar-card">
      <div className="radar-card-head">
        <a className="radar-repo" href={repoPath(pick.full_name, lang)}>
          {pick.full_name}
        </a>
        <VerdictBadge
          verdict={pick.verdict}
          label={formatInsightVerdictLabel(pick, lang)}
        />
      </div>
      <p className="radar-reason">{formatInsightReason(pick, lang, repo)}</p>
      <div className="radar-card-foot">
        <span className="radar-meta">
          {repo?.domain ? t(`domain.${repo.domain}`) : ''}
          {repo?.language ? ` · ${repo.language}` : ''}
        </span>
        <div className="radar-card-actions">
          <label className="compare-check compare-check-small">
            <input
              type="checkbox"
              checked={compareChecked}
              disabled={compareDisabled}
              onChange={() => onToggleCompare(pick.full_name, repo?.aliases)}
            />
            <span>{t('common.compare')}</span>
          </label>
          <a href={repoPath(pick.full_name, lang)}>{t('common.viewReport')}</a>
        </div>
      </div>
    </li>
  );
}

interface RepoCardProps {
  repo: IndexRepo;
  favorite: boolean;
  hasNote: boolean;
  compareChecked: boolean;
  compareDisabled: boolean;
  onToggleFavorite: (fullName: string, aliases?: string[]) => void;
  onToggleCompare: (fullName: string, aliases?: string[]) => void;
}

function RepoCard({
  repo,
  favorite,
  hasNote,
  compareChecked,
  compareDisabled,
  onToggleFavorite,
  onToggleCompare,
}: RepoCardProps) {
  const { lang, t } = useI18n();
  const href = repoPath(repo.full_name, lang);
  const visibleTags = repo.tags.slice(0, 4);

  return (
    <article
      className="repo-card"
      onClick={(event) => {
        if ((event.target as Element).closest('a, button, input, label')) return;
        navigateTo(href);
      }}
    >
      <div className="card-top">
        <div className="badge-row">
          <DomainBadge domain={repo.domain} />
          <SegmentBadges segments={repo.segments} limit={1} />
          <LiveStatusBadge live={repo.live} liveActivity={repo.health.liveActivity} />
          <RiskCountBadge health={repo.health} />
        </div>
        <div className="card-actions">
          <label
            className="compare-check"
            title={compareDisabled ? t('home.card.compareLimitTitle') : t('home.card.compareTitle')}
            onClick={(event) => event.stopPropagation()}
          >
            <input
              type="checkbox"
              checked={compareChecked}
              disabled={compareDisabled}
              onChange={() => onToggleCompare(repo.full_name, repo.aliases)}
            />
            <span>{t('common.compare')}</span>
          </label>
          <button
            type="button"
            className={`fav-btn ${favorite ? 'is-active' : ''}`}
            aria-pressed={favorite}
            aria-label={favorite ? t('home.favorite.remove', { name: repo.full_name }) : t('home.favorite.add', { name: repo.full_name })}
            title={favorite ? t('home.favorite.removeTitle') : t('home.favorite.addTitle')}
            onClick={() => onToggleFavorite(repo.full_name, repo.aliases)}
          >
            {favorite ? '★' : '☆'}
          </button>
        </div>
      </div>

      <div className="card-main">
        <div className="card-title-row">
          <h2 className="repo-name">
            <a href={href}>{repo.full_name}</a>
          </h2>
          <HealthBadge health={repo.health} />
        </div>
        {repo.description ? (
          <p className="repo-desc">{repo.description}</p>
        ) : (
          <p className="repo-desc repo-desc-empty">{t('common.noDescription')}</p>
        )}

        <DimensionMiniBars health={repo.health} />

        <GuardrailCallout health={repo.health} compact />

        <div className="repo-meta">
          {repo.language ? <span className="pill pill-lang">{repo.language}</span> : null}
          <span className="stat-inline">
            <span className="stat-label">Stars</span>
            <strong>{formatInteger(repo.stars)}</strong>
          </span>
          <span className="stat-inline">
            <span className="stat-label">OpenRank</span>
            <strong className="stat-openrank">{formatOpenrank(repo.openrank)}</strong>
          </span>
          <ForecastBadge forecast={repo.forecast} />
        </div>

        <p className="card-summary">{formatHealthSummary(repo, lang)}</p>

        <p className="repo-activity">
          {repo.period ? t('common.period', { period: repo.period }) : t('common.noPeriod')}
          {repo.pushedAt
            ? ` · ${t('common.lastPush', { date: formatDateOnly(repo.pushedAt) })}`
            : repo.createdAt
              ? ` · ${t('common.createdAt', { date: formatDateOnly(repo.createdAt) })}`
              : ''}
          {hasNote ? ` · ${t('common.hasNote')}` : ''}
        </p>
      </div>

      <div className="card-foot">
        <div className="tag-row">
          {visibleTags.map((tag) => (
            <span className="tag" key={tag}>
              #{tag}
            </span>
          ))}
        </div>
        <a className="detail-link" href={href}>
          {t('common.viewReport')}
        </a>
      </div>
    </article>
  );
}
