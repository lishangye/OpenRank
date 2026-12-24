import { useEffect, useMemo, useState } from 'react';
import { ReviewSourceBadge, SegmentBadges, TrendBadge } from '../components/Badges';
import { formatDateOnly, formatDateTime, formatInteger, formatOpenrank } from '../lib/format';
import {
  SEGMENT_LABELS,
  deriveLanguages,
  deriveSegmentCounts,
  filterAndSortRepos,
  type SortKey,
} from '../lib/repos';
import { repoHash } from '../lib/routes';
import { computeTrend } from '../lib/trend';
import type { DatasetMeta, Repo, Segment } from '../types';

const PAGE_SIZE = 12;
type SegmentFilter = '' | Segment;

interface HomeViewProps {
  repos: Repo[];
  meta: DatasetMeta | null;
  favorites: ReadonlySet<string>;
  onToggleFavorite: (fullName: string) => void;
  notes: Record<string, string>;
}

const SORT_OPTIONS: Array<{ value: SortKey; label: string }> = [
  { value: 'openrank', label: 'OpenRank 分数' },
  { value: 'stars', label: 'Stars' },
  { value: 'active', label: '最新活跃' },
  { value: 'added', label: '新近入库' },
];

export function HomeView({ repos, meta, favorites, onToggleFavorite, notes }: HomeViewProps) {
  const [searchInput, setSearchInput] = useState('');
  const [query, setQuery] = useState('');
  const [language, setLanguage] = useState('');
  const [segment, setSegment] = useState<SegmentFilter>('radar');
  const [sort, setSort] = useState<SortKey>('openrank');
  const [favoritesOnly, setFavoritesOnly] = useState(false);
  const [page, setPage] = useState(0);

  useEffect(() => {
    const timer = window.setTimeout(() => {
      setQuery(searchInput.trim());
      setPage(0);
    }, 250);
    return () => window.clearTimeout(timer);
  }, [searchInput]);

  const languages = useMemo(() => deriveLanguages(repos), [repos]);
  const segmentCounts = useMemo(() => deriveSegmentCounts(repos), [repos]);

  const filtered = useMemo(
    () =>
      filterAndSortRepos(repos, {
        query,
        language,
        segment,
        favoritesOnly,
        favorites,
        sort,
      }),
    [repos, query, language, segment, favoritesOnly, favorites, sort],
  );

  const totalPages = Math.max(1, Math.ceil(filtered.length / PAGE_SIZE));
  useEffect(() => {
    if (page > totalPages - 1) setPage(totalPages - 1);
  }, [page, totalPages]);

  const pageItems = filtered.slice(page * PAGE_SIZE, page * PAGE_SIZE + PAGE_SIZE);
  const offset = filtered.length === 0 ? 0 : page * PAGE_SIZE + 1;
  const end = Math.min(filtered.length, (page + 1) * PAGE_SIZE);

  const segmentOptions: Array<{ value: SegmentFilter; label: string; count: number }> = [
    { value: '', label: '全部', count: repos.length },
    { value: 'radar', label: SEGMENT_LABELS.radar, count: segmentCounts.radar },
    { value: 'high-score', label: SEGMENT_LABELS['high-score'], count: segmentCounts['high-score'] },
    { value: 'legacy', label: SEGMENT_LABELS.legacy, count: segmentCounts.legacy },
  ];

  const hasFilters =
    searchInput.trim() !== '' ||
    language !== '' ||
    segment !== 'radar' ||
    sort !== 'openrank' ||
    favoritesOnly;

  function clearFilters() {
    setSearchInput('');
    setQuery('');
    setLanguage('');
    setSegment('radar');
    setSort('openrank');
    setFavoritesOnly(false);
    setPage(0);
  }

  function goToPage(nextPage: number) {
    setPage(nextPage);
    window.scrollTo({ top: 0, behavior: 'smooth' });
  }

  return (
    <div className="home">
      <section className="hero">
        <p className="eyebrow">Open Source Discovery</p>
        <h1>新仓库雷达 · 用 OpenRank 发现值得关注的开源项目</h1>
        <a
          className="hero-award"
          href="https://www.openatom.org/journalism/detail/qNEFvZuQbln7"
          target="_blank"
          rel="noopener noreferrer"
        >
          <span aria-hidden="true">🏆</span>{' '}
          第二届开放原子大赛 · OpenRank 开源数字生态分析与应用创新赛（OpenSODA）三等奖
        </a>
        <p className="hero-sub">
          结合 GitHub 元数据与 OpenDigger OpenRank 指标，重点关注新近创建或近期活跃的仓库，并保留
          {' '}
          {segmentCounts.legacy} 个历史基线仓库作为参照。
        </p>
        <div className="dataset-meta">
          <span className="meta-chip">数据更新于 {formatDateTime(meta?.generatedAt)}</span>
          <span className="meta-chip">共 {repos.length} 个仓库</span>
          <span className="meta-chip meta-chip-accent">新仓库雷达 {segmentCounts.radar}</span>
          <span className="meta-chip">高分榜 {segmentCounts['high-score']}</span>
          {meta?.reviewsUpdatedAt ? (
            <span className="meta-chip">点评更新于 {formatDateTime(meta.reviewsUpdatedAt)}</span>
          ) : null}
        </div>
      </section>

      <section className="controls" aria-label="搜索、筛选与排序">
        <div className="field field-search">
          <label htmlFor="search-input">搜索仓库</label>
          <input
            id="search-input"
            type="search"
            placeholder="仓库名、描述、点评、语言或标签，如 agent / Rust / vscode"
            value={searchInput}
            onChange={(event) => {
              setSearchInput(event.target.value);
              setPage(0);
            }}
            autoComplete="off"
          />
        </div>

        <div className="segment-tabs" role="group" aria-label="榜单分组">
          {segmentOptions.map((option) => (
            <button
              key={option.value || 'all'}
              type="button"
              className={`segment-tab ${segment === option.value ? 'is-active' : ''}`}
              aria-pressed={segment === option.value}
              onClick={() => {
                setSegment(option.value);
                setPage(0);
              }}
            >
              {option.label}
              <span className="segment-count">{option.count}</span>
            </button>
          ))}
        </div>

        <div className="filter-row">
          <div className="field">
            <label htmlFor="language-select">语言</label>
            <select
              id="language-select"
              value={language}
              onChange={(event) => {
                setLanguage(event.target.value);
                setPage(0);
              }}
            >
              <option value="">全部语言</option>
              {languages.map((item) => (
                <option key={item.language} value={item.language}>
                  {item.language} ({item.count})
                </option>
              ))}
            </select>
          </div>
          <div className="field">
            <label htmlFor="sort-select">排序</label>
            <select
              id="sort-select"
              value={sort}
              onChange={(event) => {
                setSort(event.target.value as SortKey);
                setPage(0);
              }}
            >
              {SORT_OPTIONS.map((option) => (
                <option key={option.value} value={option.value}>
                  {option.label}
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
                  setPage(0);
                }}
              />
              <span>仅看收藏</span>
              <span className="favorite-count">{favorites.size}</span>
            </label>
            {hasFilters ? (
              <button type="button" className="btn-link" onClick={clearFilters}>
                清除筛选
              </button>
            ) : null}
          </div>
        </div>
      </section>

      <div className="results-head" aria-live="polite">
        <span>
          共 {formatInteger(filtered.length)} 个结果
          {segment === 'radar' ? '（新仓库雷达）' : segment === 'legacy' ? '（经典基线）' : ''}
        </span>
        {filtered.length > 0 ? (
          <span className="muted">
            第 {offset}–{end} 条 · 第 {Math.min(page + 1, totalPages)} / {totalPages} 页
          </span>
        ) : null}
      </div>

      {pageItems.length === 0 ? (
        <div className="state">
          {favoritesOnly && favorites.size === 0 ? (
            <>
              <p>还没有收藏任何仓库。</p>
              <p className="muted">点击卡片上的 ☆ 即可收藏，收藏仅保存在当前浏览器。</p>
            </>
          ) : (
            <>
              <p>没有匹配的仓库。</p>
              <p className="muted">可以调整搜索词、切换分组或清除筛选后重试。</p>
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
              onToggleFavorite={onToggleFavorite}
            />
          ))}
        </div>
      )}

      {totalPages > 1 ? (
        <nav className="pagination" aria-label="分页">
          <button
            type="button"
            className="btn"
            disabled={page <= 0}
            onClick={() => goToPage(Math.max(0, page - 1))}
          >
            上一页
          </button>
          <span className="page-info">
            第 {Math.min(page + 1, totalPages)} / {totalPages} 页
          </span>
          <button
            type="button"
            className="btn"
            disabled={page >= totalPages - 1}
            onClick={() => goToPage(Math.min(totalPages - 1, page + 1))}
          >
            下一页
          </button>
        </nav>
      ) : null}

      <section className="panel about" id="about" aria-labelledby="about-title">
        <h2 id="about-title">关于数据与点评</h2>
        <div className="about-grid">
          <div>
            <h3>数据来源与刷新</h3>
            <p>
              仓库元数据来自 GitHub Search API（Stars、语言、Topics、创建/推送日期），OpenRank /
              Stars 月度序列来自 OpenDigger 公共数据。经典基线来自旧版 <code>rankopen.sql</code>{' '}
              的 106 条仓库快照，保留原始分数与周期。
            </p>
            <p>
              当前静态数据生成于 {formatDateTime(meta?.generatedAt)}；GitHub Actions 每日定时执行同步并重新发布静态站点。
            </p>
          </div>
          <div>
            <h3>点评与本地数据</h3>
            <p>
              每条点评由离线脚本生成：配置 LLM 时为「AI 点评」，否则或调用失败时回退为仅基于真实字段的「规则点评」，不会编造日期或数据。点评仅供参考。
            </p>
            <p>
              收藏与个人笔记仅保存在当前浏览器的 localStorage 中，不会上传，也不跨设备同步；清除浏览器数据会将其删除。
            </p>
          </div>
        </div>
      </section>
    </div>
  );
}

interface RepoCardProps {
  repo: Repo;
  favorite: boolean;
  hasNote: boolean;
  onToggleFavorite: (fullName: string) => void;
}

function RepoCard({ repo, favorite, hasNote, onToggleFavorite }: RepoCardProps) {
  const trend = computeTrend(repo.metrics);
  const href = repoHash(repo.full_name);
  const visibleTags = repo.tags.slice(0, 4);

  return (
    <article
      className="repo-card"
      onClick={(event) => {
        if ((event.target as Element).closest('a, button')) return;
        window.location.hash = href.slice(1);
      }}
    >
      <div className="card-head">
        <div className="badge-row">
          <SegmentBadges segments={repo.segments} />
        </div>
        <button
          type="button"
          className={`fav-btn ${favorite ? 'is-active' : ''}`}
          aria-pressed={favorite}
          aria-label={favorite ? `取消收藏 ${repo.full_name}` : `收藏 ${repo.full_name}`}
          title={favorite ? '取消收藏' : '收藏（保存在本机浏览器）'}
          onClick={() => onToggleFavorite(repo.full_name)}
        >
          {favorite ? '★' : '☆'}
        </button>
      </div>

      <h2 className="repo-name">
        <a href={href}>{repo.full_name}</a>
      </h2>
      {repo.description ? <p className="repo-desc">{repo.description}</p> : <p className="repo-desc repo-desc-empty">暂无仓库描述</p>}

      <div className="repo-meta">
        {repo.language ? <span className="pill pill-lang">{repo.language}</span> : null}
        <span className="stat-inline">
          <span className="stat-label">Stars</span>
          <strong>{formatInteger(repo.stars)}</strong>
        </span>
        <span className="stat-inline">
          <span className="stat-label">OpenRank</span>
          <strong className="stat-openrank">{formatOpenrank(repo.openrank)}</strong>
          <TrendBadge trend={trend} />
        </span>
      </div>

      <p className="repo-activity">
        {repo.pushedAt
          ? `最近推送 ${formatDateOnly(repo.pushedAt)}`
          : repo.period
            ? `指标周期 ${repo.period}`
            : '暂无活跃日期'}
        {repo.createdAt ? ` · 创建于 ${formatDateOnly(repo.createdAt)}` : ''}
      </p>

      <blockquote className="repo-review">
        <p>{repo.review}</p>
        <footer className="review-foot">
          <ReviewSourceBadge source={repo.reviewSource} />
          {hasNote ? <span className="note-flag">有个人笔记</span> : null}
        </footer>
      </blockquote>

      <div className="card-foot">
        <div className="tag-row">
          {visibleTags.map((tag) => (
            <span className="tag" key={tag}>
              #{tag}
            </span>
          ))}
        </div>
        <a className="detail-link" href={href}>
          查看详情 →
        </a>
      </div>
    </article>
  );
}
