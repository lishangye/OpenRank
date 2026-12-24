import { ReviewSourceBadge, SegmentBadges, TrendBadge } from '../components/Badges';
import { TrendChart, type TrendPoint } from '../components/TrendChart';
import {
  formatDateOnly,
  formatDateTime,
  formatInteger,
  formatOpenrank,
} from '../lib/format';
import { SEGMENT_LABELS } from '../lib/repos';
import { computeTrend } from '../lib/trend';
import type { Repo, RepoSource } from '../types';

interface DetailViewProps {
  owner: string;
  name: string;
  repo: Repo | undefined;
  favorites: ReadonlySet<string>;
  onToggleFavorite: (fullName: string) => void;
  notes: Record<string, string>;
  onNoteChange: (fullName: string, text: string) => void;
}

const SOURCE_LABELS: Record<RepoSource, string> = {
  legacy: '历史基线（rankopen.sql 转换）',
  github: 'GitHub Search API',
  manual: '手动收录（scripts/sources.json）',
};

export function DetailView({
  owner,
  name,
  repo,
  favorites,
  onToggleFavorite,
  notes,
  onNoteChange,
}: DetailViewProps) {
  const backLink = (
    <a className="back-link" href="#/">
      ← 返回发现
    </a>
  );

  if (!repo) {
    return (
      <div className="detail-view">
        {backLink}
        <div className="state" role="alert">
          <p>未找到仓库 {owner}/{name}。</p>
          <p className="muted">它可能不在当前静态数据集中，或链接中的名称有误。</p>
        </div>
      </div>
    );
  }

  const favorite = favorites.has(repo.full_name);
  const note = notes[repo.full_name] ?? '';
  const trend = computeTrend(repo.metrics);
  const metrics = repo.metrics ?? [];
  const openrankPoints: TrendPoint[] = metrics.map((metric) => ({
    period: metric.period,
    value: metric.openrank,
  }));
  const starPoints: TrendPoint[] = metrics.map((metric) => ({
    period: metric.period,
    value: metric.stars,
  }));
  const hasOpenrankTrend = openrankPoints.some((point) => point.value !== null);
  const hasStarTrend = starPoints.some((point) => point.value !== null);
  const segmentText = repo.segments.map((segment) => SEGMENT_LABELS[segment]).join(' / ');

  return (
    <article className="detail-view">
      {backLink}

      <header className="panel detail-head">
        <div className="detail-head-main">
          <div className="badge-row">
            <SegmentBadges segments={repo.segments} />
            <ReviewSourceBadge source={repo.reviewSource} />
          </div>
          <h1 className="detail-title">{repo.full_name}</h1>
          {repo.description ? (
            <p className="detail-desc">{repo.description}</p>
          ) : (
            <p className="detail-desc muted">暂无仓库描述</p>
          )}
          <div className="detail-links">
            <a
              className="external-link"
              href={`https://github.com/${repo.full_name}`}
              target="_blank"
              rel="noreferrer noopener"
            >
              GitHub 仓库 ↗
            </a>
            <a
              className="external-link"
              href="https://open-digger.cn/"
              target="_blank"
              rel="noreferrer noopener"
            >
              OpenDigger ↗
            </a>
          </div>
        </div>
        <button
          type="button"
          className={`btn fav-btn-large ${favorite ? 'is-active' : ''}`}
          aria-pressed={favorite}
          onClick={() => onToggleFavorite(repo.full_name)}
        >
          {favorite ? '★ 已收藏' : '☆ 收藏'}
        </button>
      </header>

      <section className="stat-grid" aria-label="关键指标">
        <div className="stat-card">
          <span className="stat-label">OpenRank</span>
          <span className="stat-value stat-openrank">
            {formatOpenrank(repo.openrank)}
            <TrendBadge trend={trend} />
          </span>
          <span className="stat-sub">
            {repo.period ? `周期 ${repo.period}` : '暂无周期'}
          </span>
        </div>
        <div className="stat-card">
          <span className="stat-label">GitHub Stars</span>
          <span className="stat-value">{formatInteger(repo.stars)}</span>
          <span className="stat-sub">
            {repo.pushedAt ? `最近推送 ${formatDateOnly(repo.pushedAt)}` : '暂无推送日期'}
          </span>
        </div>
        <div className="stat-card">
          <span className="stat-label">主要语言</span>
          <span className="stat-value stat-small">{repo.language ?? '未标注'}</span>
          <span className="stat-sub">{repo.createdAt ? `创建于 ${formatDateOnly(repo.createdAt)}` : '暂无创建日期'}</span>
        </div>
        <div className="stat-card">
          <span className="stat-label">月度序列</span>
          <span className="stat-value stat-small">{metrics.length > 0 ? `${metrics.length} 期` : '暂无'}</span>
          <span className="stat-sub">OpenDigger OpenRank / Stars</span>
        </div>
      </section>

      <div className="detail-grid">
        <div className="detail-main">
          <section className="panel review-panel">
            <div className="panel-head">
              <h2>点评</h2>
              <ReviewSourceBadge source={repo.reviewSource} />
            </div>
            <p className="review-full">{repo.review}</p>
            <p className="panel-note">
              {repo.reviewSource === 'llm'
                ? '由离线脚本调用 LLM 生成，仅使用仓库真实字段，仅供参考。'
                : '由离线脚本按真实字段规则生成（未调用 LLM 或调用失败时的回退），仅供参考。'}
            </p>
          </section>

          <section className="panel">
            <h2>OpenRank / Stars 月度趋势</h2>
            {metrics.length === 0 ? (
              <p className="empty-note">
                该仓库暂无月度序列数据（历史基线仅保留快照分数，或 OpenDigger 暂未覆盖该仓库）。
              </p>
            ) : (
              <>
                {hasOpenrankTrend || hasStarTrend ? (
                  <div className="charts-grid">
                    {hasOpenrankTrend ? (
                      <TrendChart
                        title="OpenRank"
                        color="#2563eb"
                        points={openrankPoints}
                        formatValue={formatOpenrank}
                      />
                    ) : null}
                    {hasStarTrend ? (
                      <TrendChart
                        title="Stars"
                        color="#d97706"
                        points={starPoints}
                        formatValue={formatInteger}
                      />
                    ) : null}
                  </div>
                ) : null}
                <div className="table-wrap">
                  <table className="metrics-table">
                    <thead>
                      <tr>
                        <th scope="col">周期</th>
                        <th scope="col">OpenRank</th>
                        <th scope="col">Stars</th>
                      </tr>
                    </thead>
                    <tbody>
                      {[...metrics].reverse().map((metric) => (
                        <tr key={metric.period}>
                          <td>{metric.period}</td>
                          <td>{formatOpenrank(metric.openrank)}</td>
                          <td>{formatInteger(metric.stars)}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
                <p className="panel-note">月度序列来自 OpenDigger 公共数据文件，展示最近 {metrics.length} 期。</p>
              </>
            )}
          </section>
        </div>

        <aside className="detail-side">
          <section className="panel">
            <h2>仓库信息</h2>
            <dl className="meta-list">
              <div>
                <dt>分类</dt>
                <dd>{segmentText}</dd>
              </div>
              <div>
                <dt>数据来源</dt>
                <dd>{SOURCE_LABELS[repo.source]}</dd>
              </div>
              <div>
                <dt>入库时间</dt>
                <dd>
                  {repo.addedAt && !repo.addedAt.includes('T')
                    ? formatDateOnly(repo.addedAt)
                    : formatDateTime(repo.addedAt)}
                </dd>
              </div>
              <div>
                <dt>最近推送</dt>
                <dd>{formatDateOnly(repo.pushedAt)}</dd>
              </div>
              <div>
                <dt>创建日期</dt>
                <dd>{formatDateOnly(repo.createdAt)}</dd>
              </div>
              <div>
                <dt>指标周期</dt>
                <dd>{repo.period ?? '—'}</dd>
              </div>
            </dl>
            {repo.tags.length > 0 ? (
              <div className="tag-row detail-tags">
                {repo.tags.map((tag) => (
                  <span className="tag" key={tag}>
                    #{tag}
                  </span>
                ))}
              </div>
            ) : null}
          </section>

          <section className="panel note-panel">
            <h2>我的笔记</h2>
            <textarea
              id="personal-note"
              aria-label="个人笔记"
              value={note}
              rows={6}
              maxLength={1000}
              placeholder="记录你对这个仓库的想法、适用场景或待验证事项…"
              onChange={(event) => onNoteChange(repo.full_name, event.target.value)}
            />
            <p className="panel-note">
              {note.trim()
                ? '已保存在当前浏览器 localStorage，不会上传或跨设备同步。'
                : '仅保存在当前浏览器 localStorage，不会上传或跨设备同步。'}
            </p>
          </section>
        </aside>
      </div>
    </article>
  );
}
