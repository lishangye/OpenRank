import { useEffect, useMemo, useState } from 'react';
import { DomainBadge } from '../components/Badges';
import { HealthBadge, VerdictBadge } from '../components/Health';
import {
  buildCompareConclusion,
  findBestIndices,
  resolveCompareOverflow,
  resolveCompareRepos,
  splitCompareNames,
} from '../lib/compare';
import { loadRepoShard } from '../lib/data';
import { withRepoFreshness } from '../lib/freshness';
import { formatDateOnly, formatInteger, formatOpenrank } from '../lib/format';
import { readGithubToken, type StorageLike } from '../lib/github';
import {
  DIMENSION_ORDER,
  formatScore,
  formatSharePercent,
  formatSignedPercent,
  latestMetricValue,
  notableRiskCount,
  windowStats,
} from '../lib/health';
import { useI18n } from '../lib/i18n';
import type { Lang } from '../lib/i18nDict';
import { getLiveStatus } from '../lib/live';
import { parseRepoInput, runLiveRepoCheck, type LiveRepoOptions } from '../lib/liveRepo';
import { compareHash, compareShareUrl, navigateTo } from '../lib/routes';
import { homePath, repoPath } from '../lib/site';
import type { DatasetMeta, IndexRepo, Repo } from '../types';

interface CompareViewProps {
  names: string[];
  catalog: IndexRepo[];
  meta: DatasetMeta | null;
  compare: ReadonlySet<string>;
  onRemoveCompare: (fullName: string, aliases?: string[]) => void;
  onClearCompare: () => void;
}

export interface CompareLiveLookupInput {
  meta: DatasetMeta | null;
  lang: Lang;
  token: string;
  storage: StorageLike | null;
  signal?: AbortSignal;
}

export function buildCompareLiveLookupOptions({
  meta,
  lang,
  token,
  storage,
  signal,
}: CompareLiveLookupInput): LiveRepoOptions {
  return { meta, lang, token, storage, signal };
}

export function formatCompareLoadError(name: string, message: string, lang: Lang): string {
  return `${name}${lang === 'en' ? ': ' : '：'}${message}`;
}

interface CompareRow {
  key: string;
  label: string;
  hint?: string;
  values: Array<string>;
  numeric: Array<number | null>;
  lowerIsBetter?: boolean;
  emphasize?: boolean;
}

export function CompareView({
  names,
  catalog,
  meta,
  compare,
  onRemoveCompare,
  onClearCompare,
}: CompareViewProps) {
  const [shareState, setShareState] = useState('');
  const [loadedRepos, setLoadedRepos] = useState<Repo[]>([]);
  const [loadingShards, setLoadingShards] = useState(false);
  const [loadErrors, setLoadErrors] = useState<string[]>([]);
  const { wanted, overflow } = useMemo(() => splitCompareNames(names, catalog), [names, catalog]);
  const { lang, t } = useI18n();

  useEffect(() => {
    if (wanted.length === 0) {
      setLoadedRepos([]);
      setLoadingShards(false);
      setLoadErrors([]);
      return;
    }
    let cancelled = false;
    const controller = new AbortController();
    setLoadingShards(true);
    setLoadErrors([]);
    const catalogMap = new Map<string, IndexRepo>();
    for (const repo of catalog) {
      catalogMap.set(repo.full_name.toLowerCase(), repo);
      for (const alias of repo.aliases ?? []) catalogMap.set(alias.toLowerCase(), repo);
    }
    Promise.allSettled(
      wanted.map(async (name) => {
        const entry = catalogMap.get(name.trim().toLowerCase());
        if (entry) {
          return loadRepoShard(entry.owner, entry.repo, controller.signal);
        }
        const parsed = parseRepoInput(name);
        if (!parsed) throw new Error(`${name}: ${t('detail.liveError.invalidTitle')}`);
        const liveResult = await runLiveRepoCheck(
          parsed.owner,
          parsed.repo,
          buildCompareLiveLookupOptions({
            meta,
            lang,
            token: readGithubToken(window.sessionStorage),
            storage: window.localStorage,
            signal: controller.signal,
          }),
        );
        return liveResult.repo;
      }),
    )
      .then((results) => {
        if (cancelled) return;
        const repos: Repo[] = [];
        const errors: string[] = [];
        results.forEach((result, index) => {
          if (result.status === 'fulfilled') {
            repos.push(result.value);
          } else {
            const reason = result.reason;
            if (reason instanceof DOMException && reason.name === 'AbortError') return;
            const message = reason instanceof Error ? reason.message : String(reason);
            errors.push(formatCompareLoadError(wanted[index], message, lang));
          }
        });
        setLoadedRepos(repos);
        setLoadErrors(errors);
        setLoadingShards(false);
      });
    return () => {
      cancelled = true;
      controller.abort();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [wanted, catalog, meta, lang]);

  const freshLoadedRepos = useMemo(() => {
    const asOf = new Date().toISOString();
    return loadedRepos.map((repo) => withRepoFreshness(repo, asOf));
  }, [loadedRepos]);
  const resolvedLoaded = useMemo(
    () => resolveCompareRepos(freshLoadedRepos, wanted),
    [freshLoadedRepos, wanted],
  );
  const resolved = useMemo(
    () => ({
      found: resolvedLoaded.found,
      missing: resolvedLoaded.missing,
      overflow: resolveCompareOverflow(
        [...resolvedLoaded.overflow, ...overflow],
        resolvedLoaded.found,
        catalog,
      ),
    }),
    [resolvedLoaded, overflow, catalog],
  );
  const found = resolved.found;
  const conclusion = useMemo(() => buildCompareConclusion(found, lang), [found, lang]);
  const shareHref =
    typeof window === 'undefined'
      ? ''
      : compareShareUrl(
          found.map((repo) => repo.full_name),
          lang,
          window.location.origin,
          window.location.pathname,
        );

  const rows: CompareRow[] = useMemo(() => {
    if (found.length < 2) return [];
    const dimensionRows: CompareRow[] = DIMENSION_ORDER.map((dimension) => ({
      key: dimension,
      label: t(`dimension.${dimension}`),
      values: found.map((repo) => {
        const value = repo.health.dimensions[dimension];
        return value === null || value === undefined ? t('common.insufficient') : formatScore(value);
      }),
      numeric: found.map((repo) => repo.health.dimensions[dimension] ?? null),
    }));

    const openrankChange = found.map((repo) => windowStats(repo.metrics, 'openrank')?.changePct ?? null);
    const activityLatest = found.map((repo) => latestMetricValue(repo.metrics, 'activity')?.value ?? null);
    const participantsAvg = found.map(
      (repo) => windowStats(repo.metrics, 'participants')?.recentAvg ?? null,
    );
    const responseAvg = found.map(
      (repo) => windowStats(repo.metrics, 'issueResponse7d')?.recentAvg ?? null,
    );
    const newContribAvg = found.map(
      (repo) => windowStats(repo.metrics, 'newContributors')?.recentAvg ?? null,
    );
    const riskCounts = found.map((repo) => notableRiskCount(repo.health));

    return [
      {
        key: 'score',
        label: t('compare.row.score'),
        hint: t('compare.row.scoreHint'),
        values: found.map((repo) => {
          if (repo.health.score === null) return t('common.insufficient');
          const verdict = lang === 'en' ? t(`verdict.${repo.health.verdict}`) : repo.health.verdictLabel;
          const base = `${formatScore(repo.health.score)} · ${verdict}`;
          if (repo.health.liveGuardrail?.downgraded && typeof repo.health.historicalScore === 'number') {
            return t('compare.row.scoreDowngraded', {
              base,
              historical: formatScore(repo.health.historicalScore),
            });
          }
          return base;
        }),
        numeric: found.map((repo) => repo.health.score),
        emphasize: true,
      },
      ...dimensionRows,
      {
        key: 'openrank',
        label: t('compare.row.openrank'),
        values: found.map((repo) =>
          repo.openrank === null ? '—' : formatOpenrank(repo.openrank),
        ),
        numeric: found.map((repo) => repo.openrank),
      },
      {
        key: 'openrank-change',
        label: t('compare.row.openrankChange'),
        hint: t('compare.row.openrankChangeHint'),
        values: openrankChange.map((value) => formatSignedPercent(value)),
        numeric: openrankChange,
      },
      {
        key: 'stars',
        label: t('compare.row.stars'),
        values: found.map((repo) => formatInteger(repo.stars)),
        numeric: found.map((repo) => repo.stars),
      },
      {
        key: 'activity',
        label: t('compare.row.activity'),
        values: activityLatest.map((value) => formatInteger(value)),
        numeric: activityLatest,
      },
      {
        key: 'participants',
        label: t('compare.row.participants'),
        values: participantsAvg.map((value) => formatInteger(value)),
        numeric: participantsAvg,
      },
      {
        key: 'response',
        label: t('compare.row.response'),
        hint: t('compare.row.responseHint'),
        values: responseAvg.map((value) => formatSharePercent(value)),
        numeric: responseAvg,
      },
      {
        key: 'new-contributors',
        label: t('compare.row.newContributors'),
        values: newContribAvg.map((value) => (value === null ? '—' : value.toFixed(1))),
        numeric: newContribAvg,
      },
      {
        key: 'coverage',
        label: t('compare.row.coverage'),
        values: found.map(
          (repo) => `${Math.round(repo.health.dataCoverage * 100)}% · ${t(`confidence.${repo.health.confidence}`)}`,
        ),
        numeric: found.map((repo) => repo.health.dataCoverage),
      },
      {
        key: 'risks',
        label: t('compare.row.risks'),
        hint: t('compare.row.risksHint'),
        values: riskCounts.map((count) => t('common.items', { count })),
        numeric: riskCounts,
        lowerIsBetter: true,
      },
      {
        key: 'forecast',
        label: t('compare.row.forecast'),
        hint: t('compare.row.forecastHint'),
        values: found.map((repo) => {
          if (!repo.forecast) return t('common.insufficient');
          if (repo.forecast.expired) {
            return t('compare.row.forecastExpired', { period: repo.forecast.sourcePeriod });
          }
          return t('compare.row.forecastValue', {
            direction: t(`direction.${repo.forecast.direction}`),
            pct: formatSignedPercent(repo.forecast.changePct),
            confidence: t(`confidence.${repo.forecast.confidence}`),
          });
        }),
        numeric: found.map((repo) =>
          repo.forecast && !repo.forecast.expired ? repo.forecast.changePct : null,
        ),
      },
      {
        key: 'live',
        label: t('compare.row.live'),
        hint: t('compare.row.liveHint'),
        values: found.map((repo) => {
          if (!repo.live) return t('compare.row.liveNoData');
          const status = getLiveStatus(repo.live, repo.health.liveActivity);
          const parts = [status ? (lang === 'en' ? status.labelEn : status.labelZh) : t('compare.row.liveStatusUnknown')];
          if (status?.activityScore !== null && status?.activityScore !== undefined) {
            parts.push(t('compare.row.liveActivityScore', { score: status.activityScore }));
          }
          parts.push(t('compare.row.liveLastPush', { date: formatDateOnly(repo.live.pushedAt) }));
          if (repo.live.latestRelease) parts.push(`Release ${repo.live.latestRelease.tag}`);
          parts.push(t('compare.row.liveLicense', { license: repo.live.license ?? t('detail.live.unrecognized') }));
          return parts.join(' · ');
        }),
        numeric: found.map((repo) => repo.health.liveActivity?.activityScore ?? repo.live?.liveActivity?.activityScore ?? null),
      },
    ];
  }, [found, lang, t]);

  function handleCopyShare() {
    const url = shareHref;
    if (navigator.clipboard?.writeText) {
      navigator.clipboard
        .writeText(url)
        .then(() => setShareState(t('compare.copied')))
        .catch(() => setShareState(t('compare.copyFailed')));
    } else {
      setShareState(t('compare.copyUnsupported'));
    }
  }

  function removeAndNavigate(fullName: string) {
    const target = found.find((repo) => repo.full_name === fullName);
    const remaining = found.filter((repo) => repo.full_name !== fullName).map((repo) => repo.full_name);
    onRemoveCompare(fullName, target?.aliases ?? []);
    if (remaining.length >= 2) {
      window.location.hash = compareHash(remaining);
    } else {
      navigateTo(homePath(lang));
    }
  }

  if (loadingShards && found.length < 2) {
    return (
      <div className="compare-view">
        <a className="back-link" href={homePath(lang)}>
          {t('common.backRadar')}
        </a>
        <div className="state state-loading" aria-live="polite">
          <p>{t('compare.loading', { names: wanted.join(lang === 'en' ? ', ' : '、') })}</p>
          <p className="muted">{t('compare.loadingDesc')}</p>
        </div>
      </div>
    );
  }

  if (found.length < 2) {
    return (
      <div className="compare-view">
        <a className="back-link" href={homePath(lang)}>
          {t('common.backRadar')}
        </a>
        <header className="panel compare-head">
          <h1>{t('compare.title')}</h1>
          <p className="hero-sub">{t('compare.emptyDesc')}</p>
        </header>
        <div className="state">
          <p>{t('compare.tooFew')}</p>
          {loadErrors.length > 0 ? (
            <p className="muted">{t('compare.loadErrors', { errors: loadErrors.join(lang === 'en' ? '; ' : '；') })}</p>
          ) : null}
          {resolved.missing.length > 0 ? (
            <p className="muted">{t('compare.missing', { names: resolved.missing.join(lang === 'en' ? ', ' : '、') })}</p>
          ) : null}
          {resolved.overflow.length > 0 ? (
            <p className="muted">
              {t('compare.ignoredOverflow', { names: resolved.overflow.join(lang === 'en' ? ', ' : '、') })}
            </p>
          ) : null}
          {found.length === 1 ? (
            <p>
              {t('compare.recognized')} <a href={repoPath(found[0].full_name, lang)}>{found[0].full_name}</a>
            </p>
          ) : null}
          {names.length === 0 ? (
            <p className="muted">{t('compare.emptyParams')}</p>
          ) : null}
          <div className="state-actions">
            <a className="btn btn-primary" href={homePath(lang)}>
              {t('compare.chooseHome')}
            </a>
            {compare.size >= 2 ? (
              <a className="btn" href={compareHash([...compare].slice(0, 3))}>
                {t('compare.useCompare', { count: compare.size })}
              </a>
            ) : null}
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className="compare-view">
      <div className="detail-topline">
        <a className="back-link" href={homePath(lang)}>
          {t('common.backRadar')}
        </a>
        <span className="muted">{t('compare.count', { count: found.length })}</span>
      </div>

      <header className="panel compare-head">
        <div>
          <h1>{t('compare.headTitle')}</h1>
          <p className="hero-sub">{t('compare.headDesc')}</p>
        </div>
        <div className="compare-actions">
          <button type="button" className="btn btn-primary" onClick={handleCopyShare}>
            {t('compare.copyShare')}
          </button>
          <button
            type="button"
            className="btn"
            onClick={() => {
              onClearCompare();
              navigateTo(homePath(lang));
            }}
          >
            {t('compare.clearBack')}
          </button>
        </div>
        <div className="share-link-row">
          <span>{t('compare.shareLink')}</span>
          <code className="share-link">{shareHref}</code>
        </div>
        {shareState ? <p className="compare-notice" role="status">{shareState}</p> : null}
        {resolved.missing.length > 0 ? (
          <p className="compare-notice" role="status">
            {t('compare.ignoredMissing', { names: resolved.missing.join(lang === 'en' ? ', ' : '、') })}
          </p>
        ) : null}
        {resolved.overflow.length > 0 ? (
          <p className="compare-notice" role="status">
            {t('compare.ignoredOverflow', { names: resolved.overflow.join(lang === 'en' ? ', ' : '、') })}
          </p>
        ) : null}
      </header>

      <section className="panel conclusion-panel" aria-labelledby="compare-conclusion-title">
        <div className="panel-head">
          <h2 id="compare-conclusion-title">{t('compare.conclusionTitle')}</h2>
          <span className="muted">{t('compare.conclusionMeta')}</span>
        </div>
        <p className="conclusion-headline">{conclusion.headline}</p>
        <ul className="conclusion-list">
          {conclusion.points.map((point, index) => (
            <li key={index}>{point}</li>
          ))}
        </ul>
      </section>

      <section className="panel compare-table-panel" aria-label={t('compare.tableAria')}>
        <div className="table-wrap">
          <table className="compare-table">
            <thead>
              <tr>
                <th scope="col">{t('compare.columnItem')}</th>
                {found.map((repo) => (
                  <th scope="col" key={repo.full_name}>
                    <div className="compare-col-head">
                      <a href={repoPath(repo.full_name, lang)}>{repo.full_name}</a>
                      <DomainBadge domain={repo.domain} />
                    </div>
                    <div className="compare-col-health">
                      <HealthBadge health={repo.health} />
                    </div>
                    <div className="compare-col-actions">
                      <span className="muted">{repo.language ?? t('common.notLabeledLanguage')}</span>
                      <button
                        type="button"
                        className="btn-link"
                        onClick={() => removeAndNavigate(repo.full_name)}
                      >
                        {t('common.remove')}
                      </button>
                    </div>
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              <tr className="compare-verdict-row">
                <th scope="row">{t('compare.columnVerdict')}</th>
                {found.map((repo) => (
                  <td key={repo.full_name}>
                    <VerdictBadge verdict={repo.health.verdict} label={lang === 'en' ? t(`verdict.${repo.health.verdict}`) : repo.health.verdictLabel} />
                    <span className="muted"> {t('compare.confidence', { confidence: t(`confidence.${repo.health.confidence}`) })}</span>
                  </td>
                ))}
              </tr>
              {rows.map((row) => {
                const best = findBestIndices(row.numeric, { lowerIsBetter: Boolean(row.lowerIsBetter) });
                return (
                  <tr key={row.key} className={row.emphasize ? 'compare-score-row' : undefined}>
                    <th scope="row">
                      {row.label}
                      {row.hint ? <span className="compare-row-hint">{row.hint}</span> : null}
                    </th>
                    {found.map((repo, index) => (
                      <td key={repo.full_name} className={best.has(index) ? 'is-best' : undefined}>
                        {row.values[index]}
                        {best.has(index) ? <span className="best-mark" aria-label={t('compare.bestAria')}>{t('compare.best')}</span> : null}
                      </td>
                    ))}
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
        <p className="panel-note">{t('compare.highlightNote')}</p>
      </section>
    </div>
  );
}
