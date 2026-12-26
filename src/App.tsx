// Award annotation wording: OpenSODA 2025 (localized copy lives in i18nDict).
import { useEffect, useMemo, useState } from 'react';
import { CompareBar } from './components/CompareBar';
import { useCompare, useFavorites, useNotes } from './hooks/useLocalUserData';
import { loadIndex } from './lib/data';
import { I18nProvider, useI18n } from './lib/i18n';
import { OPEN_SODA_AWARD_URL, OPEN_SODA_TEAM_URL, REPO_REQUEST_URL } from './lib/links';
import { compareHash } from './lib/routes';
import { parseHashRoute, type Route } from './lib/routes';
import type { DatasetMeta, IndexRepo, Insights } from './types';
import { CompareView } from './views/CompareView';
import { DetailView } from './views/DetailView';
import { HomeView } from './views/HomeView';
import { DevView } from './views/DevView';

type CatalogError = { kind: 'message'; message: string } | { kind: 'fallback' };

export function App() {
  return (
    <I18nProvider>
      <AppShell />
    </I18nProvider>
  );
}

function AppShell() {
  const { lang, setLang, t } = useI18n();
  const [route, setRoute] = useState<Route>(() => parseHashRoute(window.location.hash));
  const [repos, setRepos] = useState<IndexRepo[] | null>(null);
  const [meta, setMeta] = useState<DatasetMeta | null>(null);
  const [insights, setInsights] = useState<Insights | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<CatalogError | null>(null);
  const [reloadKey, setReloadKey] = useState(0);

  const { favorites, toggleFavorite } = useFavorites();
  const { notes, setNote } = useNotes();
  const { compare, toggleCompare, clearCompare, removeCompare } = useCompare();

  useEffect(() => {
    function onHashChange() {
      setRoute(parseHashRoute(window.location.hash));
      window.scrollTo({ top: 0 });
    }
    window.addEventListener('hashchange', onHashChange);
    return () => window.removeEventListener('hashchange', onHashChange);
  }, []);

  useEffect(() => {
    const controller = new AbortController();
    setLoading(true);
    setError(null);
    loadIndex(controller.signal)
      .then((dataset) => {
        setRepos(dataset.repos);
        setMeta(dataset.meta);
        setInsights(dataset.insights);
        setLoading(false);
      })
      .catch((err: unknown) => {
        if (err instanceof DOMException && err.name === 'AbortError') return;
        setError(
          err instanceof Error && err.message
            ? { kind: 'message', message: err.message }
            : { kind: 'fallback' },
        );
        setLoading(false);
      });
    return () => controller.abort();
  }, [reloadKey]);

  const errorMessage = error
    ? error.kind === 'message'
      ? error.message
      : t('app.error')
    : null;

  const favoriteSet = useMemo(() => new Set(favorites), [favorites]);
  const repoMap = useMemo(() => {
    const map = new Map<string, IndexRepo>();
    for (const repo of repos ?? []) map.set(repo.full_name.toLowerCase(), repo);
    return map;
  }, [repos]);

  useEffect(() => {
    if (typeof document === 'undefined') return;
    if (route.name === 'repo') {
      document.title = t('title.repo', { repo: `${route.owner}/${route.repo}` });
    } else if (route.name === 'compare') {
      document.title = t('title.compare');
    } else if (route.name === 'dev') {
      document.title = route.username
        ? t('title.devUser', { user: route.username })
        : t('title.dev');
    } else {
      document.title = t('title.home');
    }
  }, [route, lang, t]);

  const selectedRepo =
    route.name === 'repo' ? repoMap.get(`${route.owner}/${route.repo}`.toLowerCase()) : undefined;

  const compareSet = useMemo(() => new Set(compare), [compare]);

  // #/dev renders immediately without waiting for the catalog index; matches fill in once loaded.
  let content: React.ReactNode;
  if (route.name === 'dev') {
    content = <DevView username={route.username} repos={repos ?? []} />;
  } else if (route.name === 'repo') {
    content = (
      <DetailView
        key={`${route.owner}/${route.repo}`}
        owner={route.owner}
        name={route.repo}
        indexRepo={selectedRepo}
        allRepos={repos ?? []}
        meta={meta}
        catalogLoading={loading && repos === null}
        catalogError={repos === null ? errorMessage : null}
        favorites={favoriteSet}
        onToggleFavorite={toggleFavorite}
        notes={notes}
        onNoteChange={setNote}
        compare={compareSet}
        onToggleCompare={toggleCompare}
      />
    );
  } else if (loading) {
    content = (
      <div className="state state-loading" aria-live="polite">
        <p>{t('app.loading')}</p>
      </div>
    );
  } else if (errorMessage) {
    content = (
      <div className="state state-error" role="alert">
        <p>{errorMessage}</p>
        <button type="button" className="btn" onClick={() => setReloadKey((key) => key + 1)}>
          {t('app.retry')}
        </button>
      </div>
    );
  } else if (route.name === 'home') {
    content = (
      <HomeView
        repos={repos ?? []}
        meta={meta}
        insights={insights}
        favorites={favoriteSet}
        onToggleFavorite={toggleFavorite}
        notes={notes}
        compare={compareSet}
        onToggleCompare={toggleCompare}
      />
    );
  } else {
    content = (
      <CompareView
        names={route.repos}
        catalog={repos ?? []}
        meta={meta}
        compare={compareSet}
        onRemoveCompare={removeCompare}
        onClearCompare={clearCompare}
      />
    );
  }

  return (
    <div className="app">
      <header className="site-header">
        <div className="site-header-inner">
          <a className="brand" href="#/">
            <span className="brand-mark" aria-hidden="true">
              ✚
            </span>
            <span>{t('app.brand')}</span>
          </a>
          <nav className="site-nav" aria-label={t('app.nav.aria')}>
            <a href="#/">{t('app.nav.home')}</a>
            <a href="#/dev">{t('app.nav.dev')}</a>
            <a href={compare.length >= 2 ? compareHash(compare) : '#/compare'}>
              {t('app.nav.compare')}
            </a>
            <a href={REPO_REQUEST_URL} target="_blank" rel="noopener noreferrer">
              {t('app.nav.request')}
            </a>
          </nav>
          <div className="lang-switch" role="group" aria-label={t('lang.label')}>
            <button
              type="button"
              className={`lang-btn ${lang === 'zh' ? 'is-active' : ''}`}
              aria-pressed={lang === 'zh'}
              onClick={() => setLang('zh')}
            >
              {t('lang.zh')}
            </button>
            <span aria-hidden="true">/</span>
            <button
              type="button"
              className={`lang-btn ${lang === 'en' ? 'is-active' : ''}`}
              aria-pressed={lang === 'en'}
              onClick={() => setLang('en')}
            >
              {t('lang.en')}
            </button>
          </div>
          <span className="header-note">{t('app.header.note')}</span>
        </div>
      </header>

      <main className="container">{content}</main>

      {route.name !== 'compare' ? (
        <CompareBar compare={compare} onRemove={removeCompare} onClear={clearCompare} />
      ) : null}

      <footer className="site-footer">
        <div className="site-footer-inner">
          <span className="site-footer-award">
            {t('app.footer.award')}{' '}
            <a href={OPEN_SODA_AWARD_URL} target="_blank" rel="noopener noreferrer">
              {t('app.footer.awardLink')}
            </a>{' '}
            ·{' '}
            <a href={OPEN_SODA_TEAM_URL} target="_blank" rel="noopener noreferrer">
              {t('app.footer.teamLink')}
            </a>
          </span>
          <span>
            {t('app.footer.sources')}{' '}
            <a href="#/dev">{t('app.footer.devLink')}</a> ·{' '}
            <a href={REPO_REQUEST_URL} target="_blank" rel="noopener noreferrer">
              {t('app.footer.requestLink')}
            </a>
          </span>
          <span>{t('app.footer.privacy')}</span>
        </div>
      </footer>
    </div>
  );
}
