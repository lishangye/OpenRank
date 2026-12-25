import { useEffect, useMemo, useState } from 'react';
import { CompareBar } from './components/CompareBar';
import { useCompare, useFavorites, useNotes } from './hooks/useLocalUserData';
import { loadIndex } from './lib/data';
import { OPEN_SODA_AWARD_URL, OPEN_SODA_TEAM_URL, REPO_REQUEST_URL } from './lib/links';
import { compareHash } from './lib/routes';
import { parseHashRoute, type Route } from './lib/routes';
import type { DatasetMeta, IndexRepo, Insights } from './types';
import { CompareView } from './views/CompareView';
import { DetailView } from './views/DetailView';
import { HomeView } from './views/HomeView';
import { DevView } from './views/DevView';

export function App() {
  const [route, setRoute] = useState<Route>(() => parseHashRoute(window.location.hash));
  const [repos, setRepos] = useState<IndexRepo[] | null>(null);
  const [meta, setMeta] = useState<DatasetMeta | null>(null);
  const [insights, setInsights] = useState<Insights | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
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
        setError(err instanceof Error ? err.message : '数据加载失败');
        setLoading(false);
      });
    return () => controller.abort();
  }, [reloadKey]);

  const favoriteSet = useMemo(() => new Set(favorites), [favorites]);
  const repoMap = useMemo(() => {
    const map = new Map<string, IndexRepo>();
    for (const repo of repos ?? []) map.set(repo.full_name.toLowerCase(), repo);
    return map;
  }, [repos]);

  useEffect(() => {
    if (route.name === 'repo') {
      document.title = `${route.owner}/${route.repo} · 体检报告 · OpenRank`;
    } else if (route.name === 'compare') {
      document.title = '项目对比 · OpenRank 体检雷达';
    } else if (route.name === 'dev') {
      document.title = route.username
        ? `@${route.username} · 开发者侧写 · OpenRank`
        : '开发者侧写 · GitHub 账号画像与项目匹配 · OpenRank';
    } else {
      document.title = 'OpenRank · 开源项目体检与选型雷达';
    }
  }, [route]);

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
        catalogError={repos === null ? error : null}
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
        <p>正在加载静态目录索引…</p>
      </div>
    );
  } else if (error) {
    content = (
      <div className="state state-error" role="alert">
        <p>{error}</p>
        <button type="button" className="btn" onClick={() => setReloadKey((key) => key + 1)}>
          重试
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
            <span>OpenRank 体检雷达</span>
          </a>
          <nav className="site-nav" aria-label="主导航">
            <a href="#/">首页</a>
            <a href="#/dev">开发者侧写</a>
            <a href={compare.length >= 2 ? compareHash(compare) : '#/compare'}>对比</a>
            <a href={REPO_REQUEST_URL} target="_blank" rel="noopener noreferrer">
              求体检
            </a>
          </nav>
          <span className="header-note">开源项目体检 · 选型对比 · 异动雷达</span>
        </div>
      </header>

      <main className="container">{content}</main>

      {route.name !== 'compare' ? (
        <CompareBar compare={compare} onRemove={removeCompare} onClear={clearCompare} />
      ) : null}

      <footer className="site-footer">
        <div className="site-footer-inner">
          <span className="site-footer-award">
            🏆 2025 “OpenRank杯”开源数字生态分析与应用创新赛（OpenSODA 2025）三等奖 ·{' '}
            <a href={OPEN_SODA_AWARD_URL} target="_blank" rel="noopener noreferrer">
              官方赛事页 ↗
            </a>{' '}
            ·{' '}
            <a href={OPEN_SODA_TEAM_URL} target="_blank" rel="noopener noreferrer">
              团队仓库 ↗
            </a>
          </span>
          <span>
            数据来源：GitHub API · OpenDigger · 旧版 rankopen.sql 基线 ·{' '}
            <a href="#/dev">开发者侧写 / 项目匹配</a> ·{' '}
            <a href={REPO_REQUEST_URL} target="_blank" rel="noopener noreferrer">
              求体检 / 推荐仓库
            </a>
          </span>
          <span>健康分与开发者画像仅供参考 · 收藏、对比与笔记仅存本机浏览器</span>
        </div>
      </footer>
    </div>
  );
}
