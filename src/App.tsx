import { useEffect, useMemo, useState } from 'react';
import { useFavorites, useNotes } from './hooks/useLocalUserData';
import { loadDataset } from './lib/data';
import { parseHashRoute, type Route } from './lib/routes';
import type { DatasetMeta, Repo } from './types';
import { DetailView } from './views/DetailView';
import { HomeView } from './views/HomeView';

export function App() {
  const [route, setRoute] = useState<Route>(() => parseHashRoute(window.location.hash));
  const [repos, setRepos] = useState<Repo[] | null>(null);
  const [meta, setMeta] = useState<DatasetMeta | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [reloadKey, setReloadKey] = useState(0);

  const { favorites, toggleFavorite } = useFavorites();
  const { notes, setNote } = useNotes();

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
    loadDataset(controller.signal)
      .then((dataset) => {
        setRepos(dataset.repos);
        setMeta(dataset.meta);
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
    const map = new Map<string, Repo>();
    for (const repo of repos ?? []) map.set(repo.full_name.toLowerCase(), repo);
    return map;
  }, [repos]);

  useEffect(() => {
    if (route.name === 'repo') {
      document.title = `${route.owner}/${route.repo} · OpenRank`;
    } else {
      document.title = 'OpenRank · 新仓库雷达';
    }
  }, [route]);

  const selectedRepo =
    route.name === 'repo' ? repoMap.get(`${route.owner}/${route.repo}`.toLowerCase()) : undefined;

  return (
    <div className="app">
      <header className="site-header">
        <div className="site-header-inner">
          <a className="brand" href="#/">
            <span className="brand-mark" aria-hidden="true">
              ★
            </span>
            <span>OpenRank</span>
          </a>
          <span className="header-note">用 OpenRank 发现新仓库 · 静态站点</span>
        </div>
      </header>

      <main className="container">
        {loading ? (
          <div className="state state-loading" aria-live="polite">
            <p>正在加载静态数据集…</p>
          </div>
        ) : error ? (
          <div className="state state-error" role="alert">
            <p>{error}</p>
            <button type="button" className="btn" onClick={() => setReloadKey((key) => key + 1)}>
              重试
            </button>
          </div>
        ) : route.name === 'home' ? (
          <HomeView
            repos={repos ?? []}
            meta={meta}
            favorites={favoriteSet}
            onToggleFavorite={toggleFavorite}
            notes={notes}
          />
        ) : (
          <DetailView
            key={`${route.owner}/${route.repo}`}
            owner={route.owner}
            name={route.repo}
            repo={selectedRepo}
            favorites={favoriteSet}
            onToggleFavorite={toggleFavorite}
            notes={notes}
            onNoteChange={setNote}
          />
        )}
      </main>

      <footer className="site-footer">
        <div className="site-footer-inner">
          <span className="site-footer-award">
            🏆 第二届开放原子大赛 · OpenRank 开源数字生态分析与应用创新赛（OpenSODA）三等奖 ·{' '}
            <a
              href="https://www.openatom.org/journalism/detail/qNEFvZuQbln7"
              target="_blank"
              rel="noopener noreferrer"
            >
              官方赛事页 ↗
            </a>
          </span>
          <span>数据来源：GitHub API · OpenDigger · 旧版 rankopen.sql 基线</span>
          <span>点评由 AI/规则离线生成 · 收藏与笔记仅存本机浏览器</span>
        </div>
      </footer>
    </div>
  );
}
