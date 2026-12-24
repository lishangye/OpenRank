import type { DatasetMeta, Repo } from '../types';

export interface LoadedDataset {
  repos: Repo[];
  meta: DatasetMeta | null;
}

function dataUrl(file: string): string {
  return new URL(`${import.meta.env.BASE_URL}data/${file}`, window.location.href).toString();
}

async function fetchJson(url: string, signal?: AbortSignal): Promise<unknown> {
  const res = await fetch(url, { signal, headers: { Accept: 'application/json' } });
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  return res.json();
}

export async function loadDataset(signal?: AbortSignal): Promise<LoadedDataset> {
  const [reposResult, metaResult] = await Promise.allSettled([
    fetchJson(dataUrl('repos.json'), signal),
    fetchJson(dataUrl('meta.json'), signal),
  ]);

  if (reposResult.status === 'rejected') {
    const reason = reposResult.reason;
    if (reason instanceof DOMException && reason.name === 'AbortError') throw reason;
    const message = reason instanceof Error ? reason.message : String(reason);
    throw new Error(`静态数据加载失败（${message}）。请确认 public/data/repos.json 存在。`);
  }
  if (!Array.isArray(reposResult.value)) {
    throw new Error('repos.json 格式不正确：应为数组。');
  }

  const meta = metaResult.status === 'fulfilled' ? (metaResult.value as DatasetMeta) : null;
  return { repos: reposResult.value as Repo[], meta };
}
