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
import { readFavorites, readWatchSnapshot, writeWatchSnapshot } from '../hooks/useLocalUserData';
import type { ToggleCompareResult } from '../lib/compare';
import { formatDateOnly, formatDateTime, formatInteger, formatOpenrank } from '../lib/format';
import {
  DIMENSION_DESCRIPTIONS,
  DIMENSION_LABELS,
  DIMENSION_ORDER,
  DIMENSION_WEIGHTS,
  DOMAIN_LABELS,
  VERDICT_LABELS,
  formatScore,
  formatSignedPercent,
} from '../lib/health';
import { OPEN_SODA_AWARD_URL, REPO_REQUEST_URL } from '../lib/links';
import {
  deriveDomains,
  deriveLanguages,
  filterAndSortRepos,
  sortRepos,
  type SortKey,
} from '../lib/repos';
import { parseRepoInput } from '../lib/liveRepo';
import { repoHash } from '../lib/routes';
import {
  buildWatchSnapshot,
  computeWatchlistChanges,
  type WatchlistChange,
} from '../lib/watchlist';
import type { DatasetMeta, IndexRepo, InsightPick, Insights } from '../types';

const PAGE_SIZE = 18;
const MAX_COMPARE = 3;

interface HomeViewProps {
  repos: IndexRepo[];
  meta: DatasetMeta | null;
  insights: Insights | null;
  favorites: ReadonlySet<string>;
  onToggleFavorite: (fullName: string) => void;
  notes: Record<string, string>;
  compare: ReadonlySet<string>;
  onToggleCompare: (fullName: string) => ToggleCompareResult;
}

const SORT_OPTIONS: Array<{ value: SortKey; label: string }> = [
  { value: 'health', label: '健康分' },
  { value: 'openrank', label: 'OpenRank' },
  { value: 'activity', label: '活跃' },
  { value: 'growth', label: '增长' },
];

const INSIGHT_GROUPS: Array<{
  key: keyof Pick<Insights, 'rising' | 'newEntrants' | 'warnings' | 'forecasts'>;
  title: string;
  subtitle: string;
  tone: string;
}> = [
  {
    key: 'rising',
    title: '上升最快',
    subtitle: 'OpenRank 近 3 个月相对此前 3 个月增长领先',
    tone: 'rising',
  },
  {
    key: 'newEntrants',
    title: '值得关注的新项目',
    subtitle: '2021 年后创建或新仓库雷达收录的高分项目',
    tone: 'new',
  },
  {
    key: 'warnings',
    title: '风险预警',
    subtitle: 'OpenRank / 活跃度下滑或出现数据化风险信号',
    tone: 'warning',
  },
  {
    key: 'forecasts',
    title: '预测上升',
    subtitle: '未来 6 个月 OpenRank 预测上升（锚定最新采样月，非相对今天）',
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
  const [sort, setSort] = useState<SortKey>('health');
  const [favoritesOnly, setFavoritesOnly] = useState(false);
  const [visibleCount, setVisibleCount] = useState(PAGE_SIZE);
  const [compareNotice, setCompareNotice] = useState('');
  const [watchChanges, setWatchChanges] = useState<WatchlistChange[]>([]);
  const [liveInput, setLiveInput] = useState('');
  const [liveError, setLiveError] = useState('');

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
  const repoMap = useMemo(() => {
    const map = new Map<string, IndexRepo>();
    for (const repo of repos) map.set(repo.full_name.toLowerCase(), repo);
    return map;
  }, [repos]);
  const latestPeriod = meta?.latestPeriod ?? null;
  const topHealth = useMemo(() => sortRepos(repos, 'health').slice(0, 3), [repos]);

  const filtered = useMemo(
    () =>
      filterAndSortRepos(repos, {
        query,
        language,
        domain,
        favoritesOnly,
        favorites,
        sort,
      }),
    [repos, query, language, domain, favoritesOnly, favorites, sort],
  );

  const pageItems = filtered.slice(0, visibleCount);

  const hasFilters =
    searchInput.trim() !== '' || language !== '' || domain !== '' || sort !== 'health' || favoritesOnly;

  function clearFilters() {
    setSearchInput('');
    setQuery('');
    setLanguage('');
    setDomain('');
    setSort('health');
    setFavoritesOnly(false);
    setVisibleCount(PAGE_SIZE);
    setCompareNotice('');
  }

  function handleToggleCompare(fullName: string) {
    const result = onToggleCompare(fullName);
    setCompareNotice(result.limitReached ? `最多对比 ${MAX_COMPARE} 个项目，请先移除一个再添加。` : '');
  }

  function handleLiveCheck(event: React.FormEvent) {
    event.preventDefault();
    const parsed = parseRepoInput(liveInput);
    if (!parsed) {
      setLiveError('请输入 owner/repo（如 vercel/next.js）或 GitHub 仓库 URL（如 https://github.com/vercel/next.js）。');
      return;
    }
    setLiveError('');
    window.location.hash = repoHash(parsed.fullName).slice(1);
  }

  return (
    <div className="home">
      <section className="hero">
        <p className="eyebrow">Open Source Health Check & Selection Radar</p>
        <h1>OpenRank · 开源项目体检与选型雷达</h1>
        <p className="hero-sub">
          回答「这个项目健康吗？适合学习、使用还是依赖？」——用 OpenDigger 多维月度指标与 GitHub
          元数据给出透明的五维健康分、风险预警与选型对比，全部数据离线预计算，纯静态站点。
        </p>
        <a
          className="hero-award"
          href={OPEN_SODA_AWARD_URL}
          target="_blank"
          rel="noopener noreferrer"
        >
          <span aria-hidden="true">🏆</span> 2025 “OpenRank杯”开源数字生态分析与应用创新赛（OpenSODA 2025）三等奖
        </a>

        <div className="hero-actions">
          <a className="btn btn-primary dev-cta" href="#/dev">
            开发者侧写 · GitHub 账号画像 + 项目匹配 →
          </a>
          <span className="hero-action-note">输入 GitHub 用户名，浏览器内生成六维画像与目录匹配，不上传数据</span>
        </div>

        <div className="panel hero-live-check">
          <div className="hero-live-head">
            <strong>即时体检任意 GitHub 仓库</strong>
            <span className="muted">
              输入 owner/repo 或 GitHub URL，未收录仓库将在浏览器内直连 GitHub 与 OpenDigger 实时体检（最多 2 次 GitHub 请求，6 小时本地缓存）。
            </span>
          </div>
          <form className="hero-search live-check-form" onSubmit={handleLiveCheck}>
            <label htmlFor="live-repo-input" className="sr-only">
              即时体检任意 GitHub 仓库
            </label>
            <input
              id="live-repo-input"
              type="text"
              placeholder="owner/repo 或 GitHub URL，如 vercel/next.js"
              value={liveInput}
              onChange={(event) => {
                setLiveInput(event.target.value);
                if (liveError) setLiveError('');
              }}
              autoComplete="off"
              spellCheck={false}
            />
            <button type="submit" className="btn btn-primary">
              即时体检 →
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
            搜索仓库
          </label>
          <input
            id="search-input"
            type="search"
            placeholder="搜索仓库名、描述、领域、语言或标签，如 agent / Rust / 数据库"
            value={searchInput}
            onChange={(event) => {
              setSearchInput(event.target.value);
              setVisibleCount(PAGE_SIZE);
            }}
            autoComplete="off"
          />
          <span className="hero-search-hint">
            不知道选什么？先看下方「本周异动雷达」，再勾选 2–3 个项目对比。
          </span>
        </div>

        <div className="dataset-meta">
          <span className="meta-chip">数据更新于 {formatDateTime(meta?.generatedAt)}</span>
          <span className="meta-chip">共 {formatInteger(repos.length)} 个项目</span>
          <span className="meta-chip meta-chip-accent">
            可评分 {formatInteger(meta?.counts?.withHealth ?? repos.filter((r) => r.health.score !== null).length)}
          </span>
          <span className="meta-chip">高置信度 {formatInteger(meta?.counts?.highConfidence ?? 0)}</span>
          <span className="meta-chip">领域 {domains.length}</span>
          <span className="meta-chip">OpenDigger 最新周期 {latestPeriod ?? '—'}</span>
          {meta?.liveFetchedAt ? (
            <span className="meta-chip">实时信号抓取 {formatDateTime(meta.liveFetchedAt)}</span>
          ) : null}
          <a className="meta-chip meta-chip-link" href={REPO_REQUEST_URL} target="_blank" rel="noopener noreferrer">
            没找到想查的项目？求体检 ↗
          </a>
        </div>
      </section>

      <section className="panel dev-promo" aria-labelledby="dev-promo-title">
        <div>
          <p className="eyebrow">Developer Profile &amp; Match</p>
          <h2 id="dev-promo-title">开发者侧写：从 GitHub 账号到 OpenRank 项目匹配</h2>
          <p className="dev-promo-text">
            输入 GitHub 用户名，纯浏览器内聚合公开仓库：六维公开画像、中文侧写与任务侧写、适合参与的协作任务类型，并结合本目录 263
            个项目给出带理由的个性化匹配。
          </p>
        </div>
        <div className="dev-promo-actions">
          <a className="btn btn-primary" href="#/dev">
            生成开发者侧写 →
          </a>
          <span className="muted">试试 @antfu · @torvalds · @sindresorhus</span>
        </div>
      </section>

      {watchChanges.length > 0 && favorites.size > 0 ? (
        <section className="panel watch-diff" aria-labelledby="watch-diff-title">
          <div className="panel-head">
            <h2 id="watch-diff-title">自上次访问以来，你的关注项目有变化</h2>
            <button type="button" className="btn-link" onClick={() => setWatchChanges([])}>
              收起
            </button>
          </div>
          <ul className="watch-diff-list">
            {watchChanges.map((change) => (
              <li key={change.full_name}>
                <a href={repoHash(change.full_name)}>{change.full_name}</a>
                <span>
                  {change.scoreDelta !== null
                    ? `健康分 ${change.previousScore === null ? '—' : formatScore(change.previousScore)} → ${change.currentScore === null ? '—' : formatScore(change.currentScore)}（${formatSignedPercent(change.scoreDelta)}）`
                    : '健康分数据不足'}
                </span>
                <VerdictBadge
                  verdict={change.currentVerdict}
                  label={
                    change.previousVerdict !== change.currentVerdict
                      ? `${VERDICT_LABELS[change.previousVerdict]} → ${VERDICT_LABELS[change.currentVerdict]}`
                      : VERDICT_LABELS[change.currentVerdict]
                  }
                />
              </li>
            ))}
          </ul>
        </section>
      ) : null}

      <InsightsRadar insights={insights} repoMap={repoMap} compare={compare} onToggleCompare={handleToggleCompare} />

      {topHealth.length > 0 ? (
        <section className="quick-picks" aria-label="健康分领先">
          <span className="quick-picks-label">当前健康分领先</span>
          {topHealth.map((repo) => (
            <a className="quick-pick" href={repoHash(repo.full_name)} key={repo.full_name}>
              {repo.full_name}
              <strong>{repo.health.score === null ? '—' : formatScore(repo.health.score)}</strong>
            </a>
          ))}
        </section>
      ) : null}

      <section className="controls" aria-label="筛选与排序">
        <div className="filter-row">
          <div className="field">
            <label htmlFor="domain-select">领域</label>
            <select
              id="domain-select"
              value={domain}
              onChange={(event) => {
                setDomain(event.target.value);
                setVisibleCount(PAGE_SIZE);
              }}
            >
              <option value="">全部领域</option>
              {domains.map((item) => (
                <option key={item.domain} value={item.domain}>
                  {item.label} ({item.count})
                </option>
              ))}
            </select>
          </div>
          <div className="field">
            <label htmlFor="language-select">语言</label>
            <select
              id="language-select"
              value={language}
              onChange={(event) => {
                setLanguage(event.target.value);
                setVisibleCount(PAGE_SIZE);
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
                setVisibleCount(PAGE_SIZE);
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
                  setVisibleCount(PAGE_SIZE);
                }}
              />
              <span>仅看关注</span>
              <span className="favorite-count">{favorites.size}</span>
            </label>
            {hasFilters ? (
              <button type="button" className="btn-link" onClick={clearFilters}>
                清除筛选
              </button>
            ) : null}
          </div>
        </div>
        {compareNotice ? <p className="compare-notice" role="status">{compareNotice}</p> : null}
      </section>

      <div className="results-head" aria-live="polite">
        <span>
          共 {formatInteger(filtered.length)} 个结果
          {domain ? `（${DOMAIN_LABELS[domain as keyof typeof DOMAIN_LABELS]}）` : ''}
          {sort !== 'health' ? ` · 按 ${SORT_OPTIONS.find((item) => item.value === sort)?.label} 排序` : ' · 默认按健康分排序'}
        </span>
        {filtered.length > 0 ? (
          <span className="muted">
            已显示 {Math.min(pageItems.length, filtered.length)} / {formatInteger(filtered.length)}
          </span>
        ) : null}
      </div>

      {pageItems.length === 0 ? (
        <div className="state">
          {favoritesOnly && favorites.size === 0 ? (
            <>
              <p>还没有关注任何项目。</p>
              <p className="muted">点击卡片上的 ☆ 即可加入关注，关注列表仅保存在当前浏览器。</p>
            </>
          ) : (
            <>
              <p>没有匹配的项目。</p>
              <p className="muted">可以调整搜索词、切换领域/语言或清除筛选后重试。</p>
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
            加载更多（剩余 {formatInteger(filtered.length - pageItems.length)} 个）
          </button>
        </div>
      ) : null}

      <section className="panel about" id="about" aria-labelledby="about-title">
        <h2 id="about-title">健康分怎么算？数据从哪里来？</h2>
        <div className="about-grid">
          <div>
            <h3>五维健康分（目录内百分位归一化）</h3>
            <ul className="about-list">
              {DIMENSION_ORDER.map((key) => (
                <li key={key}>
                  <strong>{DIMENSION_LABELS[key]}</strong>（权重 {Math.round(DIMENSION_WEIGHTS[key] * 100)}%）：{DIMENSION_DESCRIPTIONS[key]}
                </li>
              ))}
            </ul>
            <p>
              健康模型 v1.1 先按目录内百分位计算五维得分与加权原始均分（<code>rawScore</code>），再通过单调分位锚点校准至
              20–95 区间得到历史 OpenDigger 校准分（<code>historicalScore</code>），最后叠加显式 GitHub
              实时活跃护栏（已归档/禁用 ≤39 需谨慎，≥365 天未推送 ≤45 需谨慎，≥180 天未推送 ≤62
              一般），并同时保留历史分方便核对。维度覆盖低于 65% 时标为「数据不足」而不强行给分。OpenRank
              衡量关注度与协作活跃，不等于代码质量。
            </p>
          </div>
          <div>
            <h3>数据来源与刷新</h3>
            <p>
              仓库元数据来自 GitHub API（Stars、语言、Topics、创建/推送日期）；月度序列来自
              OpenDigger 公共数据（OpenRank、Stars、Activity、Attention、Participants、Issue
              响应分桶、Issue 增关、变更请求、新增贡献者），保留最近 12 个月。
            </p>
            <p>
              每日同步还会通过 GitHub REST API 抓取实时元数据（最近推送、Release、归档、Issue、License
              等）并计算近 90 天活跃度与实时护栏；同时基于最近月度序列生成 6 个月 OpenRank
              预测（锚定最新采样月而非今天，滞后超 3 个月会在图表中显式提示）。
            </p>
            <p>
              当前静态数据生成于 {formatDateTime(meta?.generatedAt)}；GitHub Actions
              每日定时同步并重新发布静态站点。OpenDigger 公共数据存在覆盖范围与更新滞后限制，页面会如实标注。
            </p>
            <p>
              关注、对比篮与个人笔记仅保存在当前浏览器 localStorage，不会上传；清除浏览器数据会丢失。
              想添加新项目？<a href={REPO_REQUEST_URL} target="_blank" rel="noopener noreferrer">提交「求体检」Issue ↗</a>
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
  onToggleCompare: (fullName: string) => void;
}) {
  if (!insights) {
    return (
      <section className="panel radar-panel" aria-labelledby="radar-title">
        <div className="panel-head">
          <h2 id="radar-title">本周异动雷达</h2>
        </div>
        <p className="empty-note">暂无异动雷达数据（insights.json 未生成或加载失败）。</p>
      </section>
    );
  }
  const generated = formatDateTime(insights.generatedAt);
  return (
    <section className="radar-panel" aria-labelledby="radar-title">
      <div className="radar-head">
        <div>
          <h2 id="radar-title">本周异动雷达</h2>
          <p className="muted">
            基于最近 3 个月对比此前 3 个月的 OpenRank / Stars / Activity 异动与风险信号（数据时间 {generated}）
          </p>
        </div>
      </div>
      <div className="radar-groups">
        {INSIGHT_GROUPS.map((group) => {
          const picks = insights[group.key] ?? [];
          return (
            <div className={`radar-group radar-group-${group.tone}`} key={group.key}>
              <div className="radar-group-head">
                <h3>{group.title}</h3>
                <span>{group.subtitle}</span>
              </div>
              {picks.length === 0 ? (
                <p className="empty-note">本组暂无符合条件的数据。</p>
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
  onToggleCompare: (fullName: string) => void;
}) {
  return (
    <li className="radar-card">
      <div className="radar-card-head">
        <a className="radar-repo" href={repoHash(pick.full_name)}>
          {pick.full_name}
        </a>
        <VerdictBadge verdict={pick.verdict} label={pick.verdictLabel} />
      </div>
      <p className="radar-reason">{pick.reason}</p>
      <div className="radar-card-foot">
        <span className="radar-meta">
          {repo?.domain ? DOMAIN_LABELS[repo.domain] : ''}
          {repo?.language ? ` · ${repo.language}` : ''}
        </span>
        <div className="radar-card-actions">
          <label className="compare-check compare-check-small">
            <input
              type="checkbox"
              checked={compareChecked}
              disabled={compareDisabled}
              onChange={() => onToggleCompare(pick.full_name)}
            />
            <span>对比</span>
          </label>
          <a href={repoHash(pick.full_name)}>体检报告 →</a>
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
  onToggleFavorite: (fullName: string) => void;
  onToggleCompare: (fullName: string) => void;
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
  const href = repoHash(repo.full_name);
  const visibleTags = repo.tags.slice(0, 4);

  return (
    <article
      className="repo-card"
      onClick={(event) => {
        if ((event.target as Element).closest('a, button, input, label')) return;
        window.location.hash = href.slice(1);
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
            title={compareDisabled ? `最多对比 ${MAX_COMPARE} 个项目` : '加入对比（最多 3 个）'}
            onClick={(event) => event.stopPropagation()}
          >
            <input
              type="checkbox"
              checked={compareChecked}
              disabled={compareDisabled}
              onChange={() => onToggleCompare(repo.full_name)}
            />
            <span>对比</span>
          </label>
          <button
            type="button"
            className={`fav-btn ${favorite ? 'is-active' : ''}`}
            aria-pressed={favorite}
            aria-label={favorite ? `取消关注 ${repo.full_name}` : `关注 ${repo.full_name}`}
            title={favorite ? '取消关注' : '关注（保存在本机浏览器）'}
            onClick={() => onToggleFavorite(repo.full_name)}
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
          <p className="repo-desc repo-desc-empty">暂无仓库描述</p>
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

        <p className="card-summary">{repo.health.summary}</p>

        <p className="repo-activity">
          {repo.period ? `指标周期 ${repo.period}` : '暂无指标周期'}
          {repo.pushedAt
            ? ` · 最近推送 ${formatDateOnly(repo.pushedAt)}`
            : repo.createdAt
              ? ` · 创建于 ${formatDateOnly(repo.createdAt)}`
              : ''}
          {hasNote ? ' · 有个人笔记' : ''}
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
          体检报告 →
        </a>
      </div>
    </article>
  );
}
