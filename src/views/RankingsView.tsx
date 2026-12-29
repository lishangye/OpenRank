import { useMemo } from 'react';
import { useI18n } from '../lib/i18n';
import { datasetFreshness } from '../lib/freshness';
import { formatDateOnly, formatInteger } from '../lib/format';
import {
  deriveLanguageRankings,
  deriveTopicRankings,
  formatAverageHealth,
  healthLeaderRepos,
  type LanguageRankingRow,
  type TopicRankingRow,
} from '../lib/rankings';
import { homePath, rankingsPath, repoPath, type RankingsKind } from '../lib/site';
import type { DatasetMeta, IndexRepo } from '../types';

interface RankingsViewProps {
  kind: RankingsKind;
  repos: IndexRepo[];
  meta: DatasetMeta | null;
}

export function RankingsView({ kind, repos, meta }: RankingsViewProps) {
  const { lang, t } = useI18n();
  const languages = deriveLanguageRankings(repos);
  const topics = deriveTopicRankings(repos);
  const scored = repos.filter(
    (repo) => typeof repo.health?.score === 'number' && Number.isFinite(repo.health.score),
  ).length;
  const updated = meta?.generatedAt
    ? formatDateOnly(meta.generatedAt)
    : t('common.unknown');
  const asOf = useMemo(() => new Date().toISOString(), []);
  const freshness = datasetFreshness(meta, asOf);

  const titleKey =
    kind === 'languages'
      ? 'rankings.languages.title'
      : kind === 'topics'
        ? 'rankings.topics.title'
        : 'rankings.title';
  const descKey =
    kind === 'languages'
      ? 'rankings.languages.desc'
      : kind === 'topics'
        ? 'rankings.topics.desc'
        : 'rankings.overview.desc';

  const methodForKind =
    kind === 'languages'
      ? t('rankings.method.languages')
      : kind === 'topics'
        ? t('rankings.method.topics')
        : `${t('rankings.method.languages')} ${t('rankings.method.topics')}`;

  const leaders = healthLeaderRepos(repos, 10);

  function renderTable(
    rows: Array<LanguageRankingRow | TopicRankingRow>,
    labelOf: (row: LanguageRankingRow | TopicRankingRow) => string,
    headingKey: 'rankings.table.language' | 'rankings.table.topic',
  ) {
    return (
      <div className="table-wrap rankings-table-wrap">
        <table className="metrics-table rankings-table">
          <thead>
            <tr>
              <th scope="col">{t('rankings.table.rank')}</th>
              <th scope="col">{t(headingKey)}</th>
              <th scope="col">{t('rankings.table.projects')}</th>
              <th scope="col">{t('rankings.table.scored')}</th>
              <th scope="col">{t('rankings.table.avgHealth')}</th>
              <th scope="col">{t('rankings.table.totalStars')}</th>
              <th scope="col">{t('rankings.table.topProjects')}</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((row, index) => (
              <tr key={labelOf(row)}>
                <td>{index + 1}</td>
                <th scope="row">{labelOf(row)}</th>
                <td>{formatInteger(row.count)}</td>
                <td>{formatInteger(row.scoredCount)}</td>
                <td>{formatAverageHealth(row.avgHealth)}</td>
                <td>{formatInteger(row.totalStars)}</td>
                <td>
                  <div className="rankings-top-repos">
                    {row.topRepos.map((repo) => (
                      <a key={repo.full_name} href={repoPath(repo.full_name, lang)}>
                        {repo.full_name}
                      </a>
                    ))}
                  </div>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    );
  }

  return (
    <div className="rankings-view">
      <div className="detail-topline">
        <a className="back-link" href={homePath(lang)}>
          {t('rankings.home')}
        </a>
        {kind !== 'overview' ? (
          <a className="back-link" href={rankingsPath('overview', lang)}>
            {t('rankings.back')}
          </a>
        ) : null}
      </div>

      <section className="hero rankings-hero">
        <p className="eyebrow">{t('rankings.eyebrow')}</p>
        <h1>{t(titleKey)}</h1>
        <p className="hero-sub">{t(descKey)}</p>
      </section>

      <section className="panel rankings-method" id="method" aria-labelledby="rankings-method-title">
        <h2 id="rankings-method-title">{t('rankings.method.title')}</h2>
        <p>{t('rankings.method.body')}</p>
        <p className="panel-note">
          <strong>{t('rankings.method.label')}：</strong>
          {methodForKind}
        </p>
        <div className="dataset-meta">
          <span className="meta-chip">
            {t('rankings.sample', {
              count: formatInteger(repos.length),
              scored: formatInteger(scored),
              languages: formatInteger(languages.length),
              topics: formatInteger(topics.length),
            })}
          </span>
          <span className="meta-chip">{t('rankings.updated', { date: updated })}</span>
          <span className="meta-chip">{t('rankings.source')}</span>
        </div>
        {freshness.stale || freshness.expired ? (
          <p className="panel-note rankings-freshness-warning" role="note">
            {t(freshness.expired ? 'rankings.freshnessExpired' : 'rankings.freshnessStale', {
              period: meta?.latestPeriod ?? '—',
              date: updated,
              months: freshness.lagMonths ?? '—',
            })}
          </p>
        ) : null}
      </section>

      {kind === 'overview' ? (
        <>
          <div className="rankings-grid">
            <a className="panel rankings-link-card" href={rankingsPath('languages', lang)}>
              <h2>{t('rankings.languages.title')}</h2>
              <p>{t('rankings.languages.linkDesc', { count: formatInteger(languages.length) })}</p>
              <span className="rankings-link-cta">{t('rankings.languages.link')}</span>
            </a>
            <a className="panel rankings-link-card" href={rankingsPath('topics', lang)}>
              <h2>{t('rankings.topics.title')}</h2>
              <p>{t('rankings.topics.linkDesc', { count: formatInteger(topics.length) })}</p>
              <span className="rankings-link-cta">{t('rankings.topics.link')}</span>
            </a>
          </div>
          <section className="panel" aria-labelledby="rankings-leaders-title">
            <div className="panel-head">
              <h2 id="rankings-leaders-title">{t('rankings.overview.leaders')}</h2>
              <span className="muted">{t('rankings.overview.leadersDesc')}</span>
            </div>
            {leaders.length === 0 ? (
              <p className="empty-note">{t('rankings.noData')}</p>
            ) : (
              <ol className="rankings-leader-list">
                {leaders.map((repo, index) => (
                  <li key={repo.full_name}>
                    <span className="rankings-rank">#{index + 1}</span>
                    <a href={repoPath(repo.full_name, lang)}>{repo.full_name}</a>
                    <span className="muted">
                      {repo.language ?? t('common.notLabeledLanguage')} · {t(`domain.${repo.domain}`)}
                    </span>
                    <strong>{formatAverageHealth(repo.health.score)}</strong>
                  </li>
                ))}
              </ol>
            )}
          </section>
          {languages.length === 0 ? null : (
            <section className="panel" aria-labelledby="rankings-overview-languages-title">
              <div className="panel-head">
                <h2 id="rankings-overview-languages-title">{t('rankings.languages.title')}</h2>
                <a href={rankingsPath('languages', lang)}>{t('rankings.languages.link')}</a>
              </div>
              <div className="rankings-preview-list">
                {languages.slice(0, 8).map((row, index) => (
                  <div key={row.language}>
                    <span className="rankings-rank">#{index + 1}</span>
                    <strong>{row.language}</strong>
                    <span>{t('rankings.table.projects')} {formatInteger(row.count)}</span>
                    <span>{t('rankings.table.avgHealth')} {formatAverageHealth(row.avgHealth)}</span>
                    <span>
                      {row.topRepos.map((repo) => (
                        <a key={repo.full_name} href={repoPath(repo.full_name, lang)}>
                          {repo.full_name}
                        </a>
                      ))}
                    </span>
                  </div>
                ))}
              </div>
            </section>
          )}
          {topics.length === 0 ? null : (
            <section className="panel" aria-labelledby="rankings-overview-topics-title">
              <div className="panel-head">
                <h2 id="rankings-overview-topics-title">{t('rankings.topics.title')}</h2>
                <a href={rankingsPath('topics', lang)}>{t('rankings.topics.link')}</a>
              </div>
              <div className="rankings-preview-list">
                {topics.slice(0, 8).map((row, index) => (
                  <div key={row.topic}>
                    <span className="rankings-rank">#{index + 1}</span>
                    <strong>#{row.topic}</strong>
                    <span>{t('rankings.table.projects')} {formatInteger(row.count)}</span>
                    <span>{t('rankings.table.avgHealth')} {formatAverageHealth(row.avgHealth)}</span>
                    <span>
                      {row.topRepos.map((repo) => (
                        <a key={repo.full_name} href={repoPath(repo.full_name, lang)}>
                          {repo.full_name}
                        </a>
                      ))}
                    </span>
                  </div>
                ))}
              </div>
            </section>
          )}
        </>
      ) : null}

      {kind === 'languages' ? (
        <section className="panel" aria-labelledby="rankings-languages-table-title">
          <div className="panel-head">
            <h2 id="rankings-languages-table-title">{t('rankings.languages.title')}</h2>
            <span className="muted">
              {t('rankings.updated', { date: updated })}
            </span>
          </div>
          {languages.length === 0 ? (
            <p className="empty-note">{t('rankings.noData')}</p>
          ) : (
            renderTable(languages, (row) => ('language' in row ? row.language : ''), 'rankings.table.language')
          )}
        </section>
      ) : null}

      {kind === 'topics' ? (
        <section className="panel" aria-labelledby="rankings-topics-table-title">
          <div className="panel-head">
            <h2 id="rankings-topics-table-title">{t('rankings.topics.title')}</h2>
            <span className="muted">
              {t('rankings.updated', { date: updated })}
            </span>
          </div>
          <p className="panel-note">{t('rankings.topics.note')}</p>
          {topics.length === 0 ? (
            <p className="empty-note">{t('rankings.noData')}</p>
          ) : (
            renderTable(topics, (row) => `#${'topic' in row ? row.topic : ''}`, 'rankings.table.topic')
          )}
        </section>
      ) : null}
    </div>
  );
}
