import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { App, type AppInitialState } from './App';
import { loadIndex, loadRepoShard } from './lib/data';
import { detectInitialLang } from './lib/i18n';
import { parsePathRoute, resolveLocation } from './lib/routes';
import { repoPath } from './lib/site';
import type { Repo } from './types';
import './styles.css';

const rootElement = document.getElementById('root');
if (!rootElement) {
  throw new Error('Root element #root not found');
}

async function createInitialState(): Promise<AppInitialState | undefined> {
  if (typeof window === 'undefined') return undefined;
  const resolved = resolveLocation(window.location);
  if (!resolved.isPathRoute || resolved.route.name === 'notFound') return undefined;

  try {
    const dataset = await loadIndex();
    let route = resolved.route;
    let detailRepo: Repo | null = null;

    if (route.name === 'repo') {
      const lower = `${route.owner}/${route.repo}`.toLowerCase();
      const entry = dataset.repos.find((repo) => repo.full_name.toLowerCase() === lower);
      if (entry) {
        detailRepo = await loadRepoShard(entry.owner, entry.repo);
        const parsedPath = parsePathRoute(window.location.pathname);
        const canonicalPath = repoPath(entry.full_name, parsedPath.lang);
        if (window.location.pathname !== canonicalPath) {
          window.history.replaceState(null, '', `${canonicalPath}${window.location.search}`);
        }
        route = { name: 'repo', owner: entry.owner, repo: entry.repo };
      }
    }

    return {
      route,
      lang: detectInitialLang(),
      repos: dataset.repos,
      meta: dataset.meta,
      insights: dataset.insights,
      detailRepo,
    };
  } catch {
    return undefined;
  }
}

createInitialState().then((initialState) => {
  createRoot(rootElement).render(
    <StrictMode>
      <App initialState={initialState} />
    </StrictMode>,
  );
});
