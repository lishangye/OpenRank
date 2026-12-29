// Award annotation wording: OpenSODA 2025 (localized copy lives in i18nDict).
import { useEffect, useMemo, useRef, useState } from 'react';
import { CompareBar } from './components/CompareBar';
import { useCompare, useFavorites, useNotes } from './hooks/useLocalUserData';
import { loadIndex } from './lib/data';
import { withDatasetFreshness } from './lib/freshness';
import { buildAliasNoteView, canonicalizeRepoNameList } from './lib/aliasPrefs';
import {
  detectInitialLang,
  detectRequestedLang,
  I18nProvider,
  useI18n,
} from './lib/i18n';
import type { Lang } from './lib/i18nDict';
import { OPEN_SODA_AWARD_URL, OPEN_SODA_TEAM_URL, REPO_REQUEST_URL } from './lib/links';
import {
  compareHash,
  localizedRoutePath,
  parsePathRoute,
  resolveLocation,
  type Route,
} from './lib/routes';
import { applyNoIndex, applySeoHead, buildSeoMeta } from './lib/seo';
import { homePath, rankingsPath, siteBasePath } from './lib/site';
import type { DatasetMeta, IndexRepo, Insights, Repo } from './types';
import { CompareView } from './views/CompareView';
import { DetailView } from './views/DetailView';
import { DevView } from './views/DevView';
import { HomeView } from './views/HomeView';
import { RankingsView } from './views/RankingsView';

type CatalogError = { kind: 'message'; message: string } | { kind: 'fallback' };

export interface AppInitialState {
  route?: Route;
  lang?: Lang;
  repos?: IndexRepo[] | null;
  meta?: DatasetMeta | null;
  insights?: Insights | null;
  detailRepo?: Repo | null;
}

function initialRoute(): Route {
  if (typeof window === 'undefined') return { name: 'home' };
  return resolveLocation(window.location).route;
}

function needsHashLangParam(): boolean {
  const hash = window.location.hash || '';
  if (!hash.startsWith('#/') || hash === '#/') return false;
  const pathname = window.location.pathname;
  const root = homePath('zh', siteBasePath());
  if (pathname === root || pathname === root.slice(0, -1)) return false;
  const parsed = parsePathRoute(pathname, siteBasePath());
  return parsed.inBase && parsed.recognized;
}

function syncExplicitLangParam(next: Lang): void {
  try {
    const search = new URLSearchParams(window.location.search);
    const hash = window.location.hash || '';
    const queryIndex = hash.indexOf('?');
    const addHashLang = needsHashLangParam();
    let nextSearch = window.location.search;
    let nextHash = hash;
    let hasExplicitLang = false;
    if (search.has('lang')) {
      search.set('lang', next);
      nextSearch = `?${search.toString()}`;
      hasExplicitLang = true;
    }
    if (queryIndex >= 0) {
      const hashQuery = new URLSearchParams(hash.slice(queryIndex + 1));
      if (hashQuery.has('lang')) {
        hashQuery.set('lang', next);
        nextHash = `${hash.slice(0, queryIndex)}?${hashQuery.toString()}`;
        hasExplicitLang = true;
      } else if (!hasExplicitLang && addHashLang) {
        hashQuery.set('lang', next);
        nextHash = `${hash.slice(0, queryIndex)}?${hashQuery.toString()}`;
      }
    } else if (!hasExplicitLang && addHashLang) {
      nextHash = `${hash}?lang=${next}`;
    }
    if (nextSearch !== window.location.search || nextHash !== hash) {
      window.history.replaceState(
        window.history.state,
        '',
        `${window.location.pathname}${nextSearch}${nextHash}`,
      );
    }
  } catch {
    // Ignore malformed URLs.
  }
}

export function App({ initialState }: { initialState?: AppInitialState } = {}) {
  return (
    <I18nProvider initialLang={initialState?.lang}>
      <AppShell initialState={initialState} />
    </I18nProvider>
  );
}

function AppShell({ initialState }: { initialState?: AppInitialState }) {
  const { lang, setLang, t } = useI18n();
  const [route, setRoute] = useState<Route>(() => initialState?.route ?? initialRoute());
  const [repos, setRepos] = useState<IndexRepo[] | null>(() => initialState?.repos ?? null);
  const [meta, setMeta] = useState<DatasetMeta | null>(() => initialState?.meta ?? null);
  const [insights, setInsights] = useState<Insights | null>(() => initialState?.insights ?? null);
  const [loading, setLoading] = useState(() => initialState?.repos == null);
  const [error, setError] = useState<CatalogError | null>(null);
  const [reloadKey, setReloadKey] = useState(0);
  const lastPathnameRef = useRef<string | null>(null);

  const { favorites, toggleFavorite } = useFavorites();
  const { notes, setNote } = useNotes();
  const { compare, toggleCompare, clearCompare, removeCompare } = useCompare();
  const hasInitialDataset = initialState?.repos != null;

  useEffect(() => {
    if (hasInitialDataset && reloadKey === 0) return;
    const controller = new AbortController();
    setLoading(true);
    setError(null);
    loadIndex(controller.signal)
      .then((dataset) => {
        setRepos(withDatasetFreshness(dataset.repos));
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
  }, [reloadKey, hasInitialDataset]);

  useEffect(() => {
    if (typeof window === 'undefined') return;
    lastPathnameRef.current = window.location.pathname;

    function syncFromLocation() {
      const resolved = resolveLocation(window.location);
      setRoute(resolved.route);
      const requestedLang = detectRequestedLang();
      const pathname = window.location.pathname;
      if (requestedLang) {
        setLang(requestedLang);
      } else if (resolved.isPathRoute || lastPathnameRef.current !== pathname) {
        setLang(detectInitialLang());
      }
      lastPathnameRef.current = pathname;
      window.scrollTo({ top: 0 });
    }

    function onHashChange() {
      syncFromLocation();
    }

    function onPopState() {
      syncFromLocation();
    }

    function onDocumentClick(event: MouseEvent) {
      if (
        event.defaultPrevented ||
        event.button !== 0 ||
        event.metaKey ||
        event.ctrlKey ||
        event.shiftKey ||
        event.altKey
      ) {
        return;
      }
      const target = event.target as Element | null;
      const anchor = target?.closest?.('a') as HTMLAnchorElement | null;
      if (!anchor) return;
      if (anchor.target && anchor.target !== '_self') return;
      if (anchor.hasAttribute('download')) return;
      const rawHref = anchor.getAttribute('href');
      if (!rawHref || rawHref.startsWith('#') || !rawHref.startsWith('/')) return;
      try {
        const url = new URL(rawHref, window.location.href);
        if (url.origin !== window.location.origin) return;
        const parsed = parsePathRoute(url.pathname, siteBasePath());
        if (!parsed.inBase || !parsed.recognized) return;
        const resolved = resolveLocation(
          { pathname: url.pathname, hash: url.hash, search: url.search },
          siteBasePath(),
        );
        if (!resolved.isPathRoute) return;
        event.preventDefault();
        window.history.pushState(null, '', url.pathname + url.search);
        setRoute(resolved.route);
        setLang(parsed.lang);
        window.scrollTo({ top: 0 });
      } catch {
        // Let the browser handle malformed links.
      }
    }

    window.addEventListener('hashchange', onHashChange);
    window.addEventListener('popstate', onPopState);
    document.addEventListener('click', onDocumentClick);
    return () => {
      window.removeEventListener('hashchange', onHashChange);
      window.removeEventListener('popstate', onPopState);
      document.removeEventListener('click', onDocumentClick);
    };
  }, [setLang]);

  const errorMessage = error
    ? error.kind === 'message'
      ? error.message
      : t('app.error')
    : null;

  const repoMap = useMemo(() => {
    const map = new Map<string, IndexRepo>();
    for (const repo of repos ?? []) {
      map.set(repo.full_name.toLowerCase(), repo);
      for (const alias of repo.aliases ?? []) map.set(alias.toLowerCase(), repo);
    }
    return map;
  }, [repos]);
  const favoriteSet = useMemo(() => {
    const set = new Set<string>();
    for (const name of favorites) {
      set.add(name);
      const resolved = repoMap.get(name.toLowerCase());
      if (resolved) set.add(resolved.full_name);
    }
    return set;
  }, [favorites, repoMap]);
  const effectiveNotes = useMemo(
    () => buildAliasNoteView(notes, repos ?? []),
    [notes, repos],
  );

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
    } else if (route.name === 'rankings') {
      document.title =
        route.kind === 'languages'
          ? t('title.rankings.languages')
          : route.kind === 'topics'
            ? t('title.rankings.topics')
            : t('title.rankings');
    } else if (route.name === 'notFound') {
      document.title = t('title.notFound');
    } else {
      document.title = t('title.home');
    }
  }, [route, lang, t]);

  useEffect(() => {
    if (typeof document === 'undefined' || typeof window === 'undefined') return;
    const resolved = resolveLocation(window.location);
    if (resolved.isPathRoute && route.name !== 'notFound') {
      if (repos === null) return;
      const seo = buildSeoMeta({ route, lang, repos, meta });
      if (seo.indexable) applySeoHead(document, seo);
      else applyNoIndex(document, seo.title);
      return;
    }
    const seo = buildSeoMeta({ route, lang, repos: repos ?? [], meta });
    applyNoIndex(document, seo.title);
  }, [route, lang, repos, meta]);

  const selectedRepo =
    route.name === 'repo' ? repoMap.get(`${route.owner}/${route.repo}`.toLowerCase()) : undefined;
  const initialDetailRepo =
    initialState?.detailRepo &&
    route.name === 'repo' &&
    [initialState.detailRepo.full_name, ...(initialState.detailRepo.aliases ?? [])].some(
      (name) => name.toLowerCase() === `${route.owner}/${route.repo}`.toLowerCase(),
    )
      ? initialState.detailRepo
      : undefined;

  const resolvedCompare = useMemo(
    () =>
      canonicalizeRepoNameList(compare, (name) => repoMap.get(name.toLowerCase()) ?? null),
    [compare, repoMap],
  );
  const compareSet = useMemo(() => new Set(resolvedCompare), [resolvedCompare]);
  function removeCompareResolved(fullName: string, aliases: string[] = []) {
    const resolved = repoMap.get(fullName.toLowerCase());
    removeCompare(fullName, [...aliases, ...(resolved?.aliases ?? [])]);
  }

  function changeLanguage(next: Lang) {
    if (typeof window !== 'undefined') {
      const resolved = resolveLocation(window.location);
      if (resolved.isPathRoute) {
        const targetPath = localizedRoutePath(route, next);
        if (targetPath && targetPath !== window.location.pathname) {
          window.history.pushState(null, '', targetPath);
          setRoute(parsePathRoute(targetPath).route);
        }
      } else {
        syncExplicitLangParam(next);
      }
    }
    setLang(next);
  }

  function languageHref(next: Lang): string {
    const isPathPage =
      typeof window === 'undefined' ? true : resolveLocation(window.location).isPathRoute;
    if (isPathPage) {
      const target = localizedRoutePath(route, next);
      if (target) return target;
    }
    if (typeof window !== 'undefined') {
      try {
        const params = new URLSearchParams(window.location.search);
        params.set('lang', next);
        return `${window.location.pathname}?${params.toString()}${window.location.hash || ''}`;
      } catch {
        return homePath(next);
      }
    }
    return homePath(next);
  }

  function handleLanguageClick(event: React.MouseEvent<HTMLAnchorElement>, next: Lang) {
    if (
      event.defaultPrevented ||
      event.button !== 0 ||
      event.metaKey ||
      event.ctrlKey ||
      event.shiftKey ||
      event.altKey
    ) {
      return;
    }
    event.preventDefault();
    changeLanguage(next);
  }

  // #/dev renders immediately without waiting for the catalog index; matches fill in once loaded.
  let content: React.ReactNode;
  if (route.name === 'dev') {
    content = <DevView username={route.username} repos={repos ?? []} />;
  } else if (route.name === 'notFound') {
    content = (
      <div className="state state-not-found">
        <h1>{t('notFound.title')}</h1>
        <p>{t('notFound.desc')}</p>
        <div className="state-actions">
          <a className="btn btn-primary" href={homePath(lang)}>
            {t('notFound.back')}
          </a>
          <a className="btn" href={rankingsPath('overview', lang)}>
            {t('app.nav.rankings')}
          </a>
          <a className="btn" href={`${siteBasePath()}sitemap.xml`}>
            {t('notFound.sitemap')}
          </a>
        </div>
      </div>
    );
  } else if (route.name === 'repo') {
    content = (
      <DetailView
        key={`${route.owner}/${route.repo}`}
        owner={route.owner}
        name={route.repo}
        indexRepo={selectedRepo}
        initialRepo={initialDetailRepo}
        allRepos={repos ?? []}
        meta={meta}
        catalogLoading={loading && repos === null}
        catalogError={repos === null ? errorMessage : null}
        favorites={favoriteSet}
        onToggleFavorite={toggleFavorite}
        notes={effectiveNotes}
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
        notes={effectiveNotes}
        compare={compareSet}
        onToggleCompare={toggleCompare}
      />
    );
  } else if (route.name === 'rankings') {
    content = <RankingsView kind={route.kind} repos={repos ?? []} meta={meta} />;
  } else {
    content = (
      <CompareView
        names={route.repos}
        catalog={repos ?? []}
        meta={meta}
        compare={compareSet}
        onRemoveCompare={removeCompareResolved}
        onClearCompare={clearCompare}
      />
    );
  }

  return (
    <div className="app">
      <header className="site-header">
        <div className="site-header-inner">
          <a className="brand" href={homePath(lang)}>
            <span className="brand-mark" aria-hidden="true">
              ✚
            </span>
            <span>{t('app.brand')}</span>
          </a>
          <nav className="site-nav" aria-label={t('app.nav.aria')}>
            <a href={homePath(lang)}>{t('app.nav.home')}</a>
            <a href={rankingsPath('overview', lang)}>{t('app.nav.rankings')}</a>
            <a href="#/dev">{t('app.nav.dev')}</a>
            <a href={resolvedCompare.length >= 2 ? compareHash(resolvedCompare) : '#/compare'}>
              {t('app.nav.compare')}
            </a>
            <a href={REPO_REQUEST_URL} target="_blank" rel="noopener noreferrer">
              {t('app.nav.request')}
            </a>
          </nav>
          <div className="lang-switch" role="group" aria-label={t('lang.label')}>
            <a
              className={`lang-btn ${lang === 'zh' ? 'is-active' : ''}`}
              href={languageHref('zh')}
              hrefLang="zh-CN"
              aria-current={lang === 'zh' ? 'page' : undefined}
              onClick={(event) => handleLanguageClick(event, 'zh')}
            >
              {t('lang.zh')}
            </a>
            <span aria-hidden="true">/</span>
            <a
              className={`lang-btn ${lang === 'en' ? 'is-active' : ''}`}
              href={languageHref('en')}
              hrefLang="en"
              aria-current={lang === 'en' ? 'page' : undefined}
              onClick={(event) => handleLanguageClick(event, 'en')}
            >
              {t('lang.en')}
            </a>
          </div>
          <span className="header-note">{t('app.header.note')}</span>
        </div>
      </header>

      <main className="container">{content}</main>

      {route.name !== 'compare' ? (
        <CompareBar
          compare={resolvedCompare}
          onRemove={(name) => removeCompareResolved(name)}
          onClear={clearCompare}
        />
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
            </a>{' '}
            ·{' '}
            <a href={`${siteBasePath()}sitemap.xml`} target="_blank" rel="noopener noreferrer">
              {t('app.footer.sitemap')}
            </a>
          </span>
          <span>{t('app.footer.privacy')}</span>
        </div>
      </footer>
    </div>
  );
}
