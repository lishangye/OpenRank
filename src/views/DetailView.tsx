import { useMemo, useState } from 'react';
import { DomainBadge, ReviewSourceBadge, SegmentBadges, TrendBadge } from '../components/Badges';
import {
  DimensionBars,
  HealthBadge,
  RadarChart,
  RiskCountBadge,
  RiskFlagsList,
  VerdictBadge,
} from '../components/Health';
import { TrendChart, type TrendPoint } from '../components/TrendChart';
import type { ToggleCompareResult } from '../lib/compare';
import { formatDateOnly, formatDateTime, formatInteger, formatOpenrank } from '../lib/format';
import {
  DIMENSION_DESCRIPTIONS,
  DIMENSION_LABELS,
  DIMENSION_ORDER,
  DIMENSION_WEIGHTS,
  DOMAIN_LABELS,
  buildEvidenceRows,
  buildMarkdownReport,
  findSimilarRepos,
  formatScore,
  formatSignedPercent,
  notableRiskCount,
  windowStats,
} from '../lib/health';
import { OPENDIGGER_URL } from '../lib/links';
import { SEGMENT_LABELS } from '../lib/repos';
import { compareHash, repoHash } from '../lib/routes';
import { computeTrend } from '../lib/trend';
import type { Repo, RepoSource } from '../types';

interface DetailViewProps {
  owner: string;
  name: string;
  repo: Repo | undefined;
  allRepos: Repo[];
  favorites: ReadonlySet<string>;
  onToggleFavorite: (fullName: string) => void;
  notes: Record<string, string>;
  onNoteChange: (fullName: string, text: string) => void;
  compare: ReadonlySet<string>;
  onToggleCompare: (fullName: string) => ToggleCompareResult;
}

const SOURCE_LABELS: Record<RepoSource, string> = {
  legacy: '历史基线（rankopen.sql 转换，已补充 OpenDigger 指标）',
  github: 'GitHub Search API（新仓库雷达）',
  manual: '手动收录（scripts/sources.json）',
  curated: '精选成熟项目（scripts/curated-repos.json）',
};

export function DetailView({
  owner,
  name,
  repo,
  allRepos,
  favorites,
  onToggleFavorite,
  notes,
  onNoteChange,
  compare,
  onToggleCompare,
}: DetailViewProps) {
  const [exportState, setExportState] = useState('');
  const [compareNotice, setCompareNotice] = useState('');

  const similar = useMemo(
    () => (repo ? findSimilarRepos(repo, allRepos, 4) : []),
    [repo, allRepos],
  );

  const backLink = (
    <a className="back-link" href="#/">
      ← 返回体检雷达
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

  const health = repo.health;
  const currentRepo = repo;
  const favorite = favorites.has(repo.full_name);
  const note = notes[repo.full_name] ?? '';
  const trend = computeTrend(repo.metrics);
  const metrics = repo.metrics ?? [];
  const openrankPoints: TrendPoint[] = metrics.map((metric) => ({
    period: metric.period,
    value: metric.openrank,
  }));
  const activityPoints: TrendPoint[] = metrics.map((metric) => ({
    period: metric.period,
    value: metric.activity,
  }));
  const starPoints: TrendPoint[] = metrics.map((metric) => ({
    period: metric.period,
    value: metric.stars,
  }));
  const hasOpenrankTrend = openrankPoints.some((point) => point.value !== null);
  const hasActivityTrend = activityPoints.some((point) => point.value !== null);
  const hasStarTrend = starPoints.some((point) => point.value !== null);
  const evidenceRows = buildEvidenceRows(repo);
  const openrankWindow = windowStats(metrics, 'openrank');
  const segmentText = repo.segments.map((segment) => SEGMENT_LABELS[segment]).join(' / ');
  const compareChecked = compare.has(repo.full_name);
  const compareDisabled = !compareChecked && compare.size >= 3;
  const notableCount = notableRiskCount(health);
  const compareTargets = [
    repo.full_name,
    ...Array.from(compare).filter(
      (name) => name.toLowerCase() !== repo.full_name.toLowerCase(),
    ),
  ].slice(0, 3);

  function handleToggleCompare(fullName: string) {
    const result = onToggleCompare(fullName);
    setCompareNotice(
      result.limitReached
        ? '最多对比 3 个项目，请先在底部对比篮移除一个。'
        : result.added
          ? '已加入对比篮，可继续选择或点击底部「对比」。'
          : '已从对比篮移除。',
    );
  }

  function handleCopyMarkdown() {
    const markdown = buildMarkdownReport(currentRepo, similar);
    if (navigator.clipboard?.writeText) {
      navigator.clipboard
        .writeText(markdown)
        .then(() => setExportState('已复制 Markdown 体检报告到剪贴板。'))
        .catch(() => setExportState('复制失败，请改用下载 Markdown。'));
    } else {
      setExportState('当前浏览器不支持剪贴板 API，请改用下载 Markdown。');
    }
  }

  function handleDownloadMarkdown() {
    const markdown = buildMarkdownReport(currentRepo, similar);
    const blob = new Blob([markdown], { type: 'text/markdown;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = `${currentRepo.owner}-${currentRepo.repo}-health-report.md`;
    document.body.appendChild(link);
    link.click();
    link.remove();
    URL.revokeObjectURL(url);
    setExportState('已导出 Markdown 体检报告。');
  }

  return (
    <article className="detail-view">
      <div className="detail-topline">
        {backLink}
        <a className="back-link" href={compareHash(compareTargets)}>
          去对比 →
        </a>
      </div>

      <header className="panel detail-head">
        <div className="detail-head-main">
          <div className="badge-row">
            <DomainBadge domain={repo.domain} />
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
            <a className="external-link" href={OPENDIGGER_URL} target="_blank" rel="noreferrer noopener">
              OpenDigger ↗
            </a>
            <a className="external-link" href={`https://github.com/${repo.full_name}/issues`} target="_blank" rel="noreferrer noopener">
              Issue 列表 ↗
            </a>
          </div>
        </div>

        <div className="detail-head-side">
          <HealthBadge health={health} large />
          <div className="detail-verdict-line">
            <VerdictBadge verdict={health.verdict} label={health.verdictLabel} />
            <RiskCountBadge health={health} />
          </div>
          <div className="detail-actions">
            <button
              type="button"
              className="btn btn-primary"
              onClick={() => handleToggleCompare(repo.full_name)}
              disabled={compareDisabled}
              title={compareDisabled ? '最多对比 3 个项目' : undefined}
            >
              {compareChecked ? '✓ 已在对比篮' : '+ 加入对比'}
            </button>
            <button
              type="button"
              className={`btn fav-btn-large ${favorite ? 'is-active' : ''}`}
              aria-pressed={favorite}
              onClick={() => onToggleFavorite(repo.full_name)}
            >
              {favorite ? '★ 已关注' : '☆ 关注'}
            </button>
            <button type="button" className="btn" onClick={handleCopyMarkdown}>
              复制 Markdown
            </button>
            <button type="button" className="btn" onClick={handleDownloadMarkdown}>
              导出 Markdown
            </button>
          </div>
          {compareNotice ? <p className="compare-notice" role="status">{compareNotice}</p> : null}
          {exportState ? <p className="compare-notice" role="status">{exportState}</p> : null}
        </div>
      </header>

      <section className="panel summary-panel" aria-labelledby="summary-title">
        <div className="panel-head">
          <h2 id="summary-title">数据化体检摘要</h2>
          <span className="muted">
            数据覆盖 {Math.round(health.dataCoverage * 100)}% · 月度序列 {metrics.length} 期
          </span>
        </div>
        <p className="health-summary-full">{health.summary}</p>
        {repo.reviewSource === 'llm' && repo.review ? (
          <blockquote className="llm-review">
            <p>{repo.review}</p>
            <footer>
              <ReviewSourceBadge source="llm" />
              <span>由离线脚本调用 LLM 生成，仅使用真实字段，仅供参考。</span>
            </footer>
          </blockquote>
        ) : null}
      </section>

      <div className="detail-grid">
        <div className="detail-main">
          <section className="panel" aria-labelledby="health-title">
            <div className="panel-head">
              <h2 id="health-title">五维健康画像</h2>
              <span className="muted">目录内百分位 0–100 · 置信度{health.confidence}</span>
            </div>
            <div className="health-profile">
              <div className="radar-wrap">
                <RadarChart health={health} />
              </div>
              <div className="health-bars-wrap">
                <DimensionBars health={health} />
                <p className="panel-note">
                  综合健康分：{health.score === null ? '数据不足（未评分）' : `${formatScore(health.score)} / 100`}。
                  各维度按目录内百分位归一化后加权，缺失指标会降低维度置信度并在覆盖不足时显示「数据不足」。
                </p>
              </div>
            </div>
            <div className="dimension-docs">
              {DIMENSION_ORDER.map((key) => (
                <div className="dimension-doc" key={key}>
                  <span className="dimension-doc-head">
                    <strong>{DIMENSION_LABELS[key]}</strong>
                    <span>权重 {Math.round(DIMENSION_WEIGHTS[key] * 100)}%</span>
                  </span>
                  <p>{DIMENSION_DESCRIPTIONS[key]}</p>
                </div>
              ))}
            </div>
          </section>

          <section className="panel" aria-labelledby="risk-title">
            <div className="panel-head">
              <h2 id="risk-title">风险信号与数据提示</h2>
              <span className="muted">共 {health.flags.length} 条（风险/预警 {notableCount} 条）</span>
            </div>
            <RiskFlagsList flags={health.flags} />
            <p className="panel-note">
              风险信号均由存储的月度指标自动计算并附真实数值证据；OpenDigger 数据滞后、覆盖不足会单独提示。
            </p>
          </section>

          <section className="panel" aria-labelledby="evidence-title">
            <div className="panel-head">
              <h2 id="evidence-title">关键指标与证据</h2>
              <span className="muted">最新周期 {repo.period ?? '—'}</span>
            </div>
            <div className="table-wrap">
              <table className="metrics-table evidence-table">
                <thead>
                  <tr>
                    <th scope="col">指标</th>
                    <th scope="col">最新</th>
                    <th scope="col">近 3 月均值 / 合计</th>
                    <th scope="col">近 3 月环比</th>
                  </tr>
                </thead>
                <tbody>
                  {evidenceRows.map((row) => (
                    <tr key={row.key}>
                      <th scope="row">{row.label}</th>
                      <td>{row.latest}</td>
                      <td>{row.recent}</td>
                      <td>
                        <span
                          className={
                            row.changePct === null
                              ? 'muted'
                              : row.changePct > 0
                                ? 'delta-up'
                                : row.changePct < 0
                                  ? 'delta-down'
                                  : 'muted'
                          }
                        >
                          {row.trend}
                        </span>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            {openrankWindow?.changePct !== null && openrankWindow?.changePct !== undefined ? (
              <p className="panel-note">
                OpenRank 近 3 个月（{openrankWindow.recentRange}）均值 {formatOpenrank(openrankWindow.recentAvg)}，较此前 3
                个月（{openrankWindow.priorRange}）{formatOpenrank(openrankWindow.priorAvg)} 变化{' '}
                {formatSignedPercent(openrankWindow.changePct)}。
              </p>
            ) : null}
          </section>

          <section className="panel" aria-labelledby="trend-title">
            <div className="panel-head">
              <h2 id="trend-title">OpenRank / Activity / Stars 月度趋势</h2>
              <TrendBadge trend={trend} />
            </div>
            {metrics.length === 0 ? (
              <p className="empty-note">
                该仓库暂无 OpenDigger 月度序列（可能是新项目尚未被覆盖，或上游暂无数据），无法绘制趋势图。
              </p>
            ) : (
              <>
                {hasOpenrankTrend || hasActivityTrend || hasStarTrend ? (
                  <div className="charts-grid charts-grid-3">
                    {hasOpenrankTrend ? (
                      <TrendChart
                        title="OpenRank"
                        color="#2563eb"
                        points={openrankPoints}
                        formatValue={formatOpenrank}
                      />
                    ) : null}
                    {hasActivityTrend ? (
                      <TrendChart
                        title="Activity"
                        color="#0d9488"
                        points={activityPoints}
                        formatValue={(value) => formatInteger(value)}
                      />
                    ) : null}
                    {hasStarTrend ? (
                      <TrendChart
                        title="月度新增 Stars"
                        color="#d97706"
                        points={starPoints}
                        formatValue={(value) => formatInteger(value)}
                      />
                    ) : null}
                  </div>
                ) : null}
                <details className="monthly-details">
                  <summary>查看完整月度数据表（最近 {metrics.length} 期）</summary>
                  <div className="table-wrap">
                    <table className="metrics-table">
                      <thead>
                        <tr>
                          <th scope="col">周期</th>
                          <th scope="col">OpenRank</th>
                          <th scope="col">Activity</th>
                          <th scope="col">月度 Stars</th>
                          <th scope="col">参与者</th>
                          <th scope="col">新增贡献者</th>
                          <th scope="col">Issue 新增/关闭</th>
                          <th scope="col">7 天响应率</th>
                        </tr>
                      </thead>
                      <tbody>
                        {[...metrics].reverse().map((metric) => (
                          <tr key={metric.period}>
                            <td>{metric.period}</td>
                            <td>{formatOpenrank(metric.openrank)}</td>
                            <td>{formatInteger(metric.activity)}</td>
                            <td>{formatInteger(metric.stars)}</td>
                            <td>{formatInteger(metric.participants)}</td>
                            <td>{formatInteger(metric.newContributors)}</td>
                            <td>
                              {formatInteger(metric.issuesNew)} / {formatInteger(metric.issuesClosed)}
                            </td>
                            <td>
                              {metric.issueResponse7d === null
                                ? '—'
                                : `${Math.round(metric.issueResponse7d * 100)}%`}
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                </details>
                <p className="panel-note">
                  月度序列来自 OpenDigger 公共数据文件，保留最近 {metrics.length} 期；OpenDigger 的 stars
                  指标表示当月新增 Stars，并非 GitHub 总 Stars。
                </p>
              </>
            )}
          </section>

          <section className="panel" aria-labelledby="similar-title">
            <div className="panel-head">
              <h2 id="similar-title">同类项目</h2>
              <span className="muted">同领域优先，其次同语言，按健康分排序</span>
            </div>
            {similar.length === 0 ? (
              <p className="empty-note">暂未找到同领域或同语言的同类项目。</p>
            ) : (
              <div className="similar-grid">
                {similar.map((item) => {
                  const checked = compare.has(item.full_name);
                  const disabled = !checked && compare.size >= 3;
                  return (
                    <div className="similar-card" key={item.full_name}>
                      <div className="similar-card-head">
                        <a href={repoHash(item.full_name)}>{item.full_name}</a>
                        <VerdictBadge verdict={item.health.verdict} label={item.health.verdictLabel} />
                      </div>
                      <p className="similar-meta">
                        {item.language ?? '未标注语言'} · 健康分{' '}
                        {item.health.score === null ? '数据不足' : formatScore(item.health.score)}
                      </p>
                      <label className="compare-check compare-check-small">
                        <input
                          type="checkbox"
                          checked={checked}
                          disabled={disabled}
                          onChange={() => handleToggleCompare(item.full_name)}
                        />
                        <span>{checked ? '已加入对比' : '加入对比'}</span>
                      </label>
                    </div>
                  );
                })}
              </div>
            )}
          </section>

          <section className="panel" aria-labelledby="caveat-title">
            <h2 id="caveat-title">维度说明与使用注意</h2>
            <ul className="about-list">
              <li>
                <strong>百分位归一化：</strong>每个细分指标在本目录内按平均值排名换算为 0–100
                分（并列取平均排名），因此健康分是「在目录中的相对位置」，会随目录变化。
              </li>
              <li>
                <strong>Issue 响应率：</strong>OpenDigger <code>issue_response_time</code> 的 avg
                字段经核查为负值且量纲不可靠，本项目改用其 <code>levels</code> 分桶（≤3 天 / ≤7 天 / ≤15 天 /
                &gt;15 天，未响应计入末桶）计算 7 天内响应率，数值越高越好。
              </li>
              <li>
                <strong>未使用 bus_factor：</strong>其公开语义与数值口径未能可靠核对，因此用 participants
                规模与 new_contributors 占比间接反映贡献者结构。
              </li>
              <li>
                <strong>OpenRank 不等于质量：</strong>OpenRank、Stars、Activity
                反映关注度与协作活跃，不代表代码质量、安全性或文档完整度；请结合代码审查、Issue
                讨论与实际试用做决策。
              </li>
              <li>
                <strong>数据滞后：</strong>OpenDigger 公共月度数据更新截至 {repo.period ?? '—'}{' '}
                附近；静态站点每日同步但上游不更新时数值不会变化，页面不展示实时 GitHub 活跃。
              </li>
            </ul>
          </section>
        </div>

        <aside className="detail-side">
          <section className="panel">
            <h2>仓库信息</h2>
            <dl className="meta-list">
              <div>
                <dt>领域</dt>
                <dd>{DOMAIN_LABELS[repo.domain] ?? repo.domain}</dd>
              </div>
              <div>
                <dt>分类</dt>
                <dd>{segmentText}</dd>
              </div>
              <div>
                <dt>GitHub Stars</dt>
                <dd>{formatInteger(repo.stars)}</dd>
              </div>
              <div>
                <dt>最新 OpenRank</dt>
                <dd>
                  {formatOpenrank(repo.openrank)} <TrendBadge trend={trend} />
                </dd>
              </div>
              <div>
                <dt>指标周期</dt>
                <dd>{repo.period ?? '—'}</dd>
              </div>
              <div>
                <dt>月度序列</dt>
                <dd>{metrics.length > 0 ? `${metrics.length} 期` : '暂无'}</dd>
              </div>
              <div>
                <dt>数据覆盖</dt>
                <dd>{Math.round(health.dataCoverage * 100)}%</dd>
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
              placeholder="记录你对这个项目的想法、适用场景或待验证事项…"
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
