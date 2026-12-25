import { useEffect, useMemo, useState } from 'react';
import { DomainBadge } from '../components/Badges';
import { HealthBadge, VerdictBadge } from '../components/Health';
import {
  buildCompareConclusion,
  findBestIndices,
  resolveCompareRepos,
} from '../lib/compare';
import { loadRepoShard } from '../lib/data';
import { formatDateOnly, formatInteger, formatOpenrank } from '../lib/format';
import { readGithubToken } from '../lib/github';
import {
  DIMENSION_LABELS,
  DIMENSION_ORDER,
  formatScore,
  formatSharePercent,
  formatSignedPercent,
  latestMetricValue,
  notableRiskCount,
  windowStats,
} from '../lib/health';
import { getLiveStatus } from '../lib/live';
import { parseRepoInput, runLiveRepoCheck } from '../lib/liveRepo';
import { compareHash, repoHash } from '../lib/routes';
import type { IndexRepo, Repo } from '../types';

interface CompareViewProps {
  names: string[];
  catalog: IndexRepo[];
  compare: ReadonlySet<string>;
  onRemoveCompare: (fullName: string) => void;
  onClearCompare: () => void;
}

interface CompareRow {
  key: string;
  label: string;
  hint?: string;
  values: Array<string>;
  numeric: Array<number | null>;
  lowerIsBetter?: boolean;
  emphasize?: boolean;
}

export function CompareView({
  names,
  catalog,
  compare,
  onRemoveCompare,
  onClearCompare,
}: CompareViewProps) {
  const [shareState, setShareState] = useState('');
  const [loadedRepos, setLoadedRepos] = useState<Repo[]>([]);
  const [loadingShards, setLoadingShards] = useState(false);
  const [loadErrors, setLoadErrors] = useState<string[]>([]);

  useEffect(() => {
    const wanted = names.slice(0, 3);
    if (wanted.length === 0) {
      setLoadedRepos([]);
      setLoadingShards(false);
      setLoadErrors([]);
      return;
    }
    let cancelled = false;
    const controller = new AbortController();
    setLoadingShards(true);
    setLoadErrors([]);
    const catalogMap = new Map(catalog.map((repo) => [repo.full_name.toLowerCase(), repo]));
    Promise.allSettled(
      wanted.map(async (name) => {
        const entry = catalogMap.get(name.trim().toLowerCase());
        if (entry) {
          return loadRepoShard(entry.owner, entry.repo, controller.signal);
        }
        const parsed = parseRepoInput(name);
        if (!parsed) throw new Error(`${name}: 仓库名称格式不正确`);
        const liveResult = await runLiveRepoCheck(parsed.owner, parsed.repo, {
          token: readGithubToken(window.sessionStorage),
          storage: window.localStorage,
          signal: controller.signal,
        });
        return liveResult.repo;
      }),
    )
      .then((results) => {
        if (cancelled) return;
        const repos: Repo[] = [];
        const errors: string[] = [];
        results.forEach((result, index) => {
          if (result.status === 'fulfilled') {
            repos.push(result.value);
          } else {
            const reason = result.reason;
            if (reason instanceof DOMException && reason.name === 'AbortError') return;
            const message = reason instanceof Error ? reason.message : String(reason);
            errors.push(`${wanted[index]}：${message}`);
          }
        });
        setLoadedRepos(repos);
        setLoadErrors(errors);
        setLoadingShards(false);
      });
    return () => {
      cancelled = true;
      controller.abort();
    };
  }, [names, catalog]);

  const resolved = useMemo(() => resolveCompareRepos(loadedRepos, names), [loadedRepos, names]);
  const found = resolved.found;
  const conclusion = useMemo(() => buildCompareConclusion(found), [found]);

  const rows: CompareRow[] = useMemo(() => {
    if (found.length < 2) return [];
    const dimensionRows: CompareRow[] = DIMENSION_ORDER.map((dimension) => ({
      key: dimension,
      label: DIMENSION_LABELS[dimension],
      values: found.map((repo) => {
        const value = repo.health.dimensions[dimension];
        return value === null || value === undefined ? '数据不足' : formatScore(value);
      }),
      numeric: found.map((repo) => repo.health.dimensions[dimension] ?? null),
    }));

    const openrankChange = found.map((repo) => windowStats(repo.metrics, 'openrank')?.changePct ?? null);
    const activityLatest = found.map((repo) => latestMetricValue(repo.metrics, 'activity')?.value ?? null);
    const participantsAvg = found.map(
      (repo) => windowStats(repo.metrics, 'participants')?.recentAvg ?? null,
    );
    const responseAvg = found.map(
      (repo) => windowStats(repo.metrics, 'issueResponse7d')?.recentAvg ?? null,
    );
    const newContribAvg = found.map(
      (repo) => windowStats(repo.metrics, 'newContributors')?.recentAvg ?? null,
    );
    const riskCounts = found.map((repo) => notableRiskCount(repo.health));

    return [
      {
        key: 'score',
        label: '综合健康分',
        hint: 'v1.1 校准分 + 实时护栏',
        values: found.map((repo) => {
          if (repo.health.score === null) return '数据不足';
          const base = `${formatScore(repo.health.score)} · ${repo.health.verdictLabel}`;
          if (repo.health.liveGuardrail?.downgraded && typeof repo.health.historicalScore === 'number') {
            return `${base}（实时护栏降级，历史 ${formatScore(repo.health.historicalScore)}）`;
          }
          return base;
        }),
        numeric: found.map((repo) => repo.health.score),
        emphasize: true,
      },
      ...dimensionRows,
      {
        key: 'openrank',
        label: '最新 OpenRank',
        values: found.map((repo) =>
          repo.openrank === null ? '—' : formatOpenrank(repo.openrank),
        ),
        numeric: found.map((repo) => repo.openrank),
      },
      {
        key: 'openrank-change',
        label: 'OpenRank 近 3 月环比',
        hint: '近 3 月均值对比此前 3 月',
        values: openrankChange.map((value) => formatSignedPercent(value)),
        numeric: openrankChange,
      },
      {
        key: 'stars',
        label: 'GitHub 总 Stars',
        values: found.map((repo) => formatInteger(repo.stars)),
        numeric: found.map((repo) => repo.stars),
      },
      {
        key: 'activity',
        label: '最新 Activity',
        values: activityLatest.map((value) => formatInteger(value)),
        numeric: activityLatest,
      },
      {
        key: 'participants',
        label: '参与者（近 3 月均值）',
        values: participantsAvg.map((value) => formatInteger(value)),
        numeric: participantsAvg,
      },
      {
        key: 'response',
        label: 'Issue 7 天响应率',
        hint: 'OpenDigger levels 分桶推导',
        values: responseAvg.map((value) => formatSharePercent(value)),
        numeric: responseAvg,
      },
      {
        key: 'new-contributors',
        label: '新增贡献者（近 3 月均值）',
        values: newContribAvg.map((value) => (value === null ? '—' : value.toFixed(1))),
        numeric: newContribAvg,
      },
      {
        key: 'coverage',
        label: '数据覆盖 / 置信度',
        values: found.map(
          (repo) => `${Math.round(repo.health.dataCoverage * 100)}% · ${repo.health.confidence}`,
        ),
        numeric: found.map((repo) => repo.health.dataCoverage),
      },
      {
        key: 'risks',
        label: '风险 / 预警数',
        hint: '越少越好',
        values: riskCounts.map((count) => `${count} 项`),
        numeric: riskCounts,
        lowerIsBetter: true,
      },
      {
        key: 'forecast',
        label: 'OpenRank 预测（6 个月）',
        hint: '锚定最新采样月，非相对今天',
        values: found.map((repo) => {
          if (!repo.forecast) return '数据不足';
          const dirZh =
            repo.forecast.direction === 'rising'
              ? '上升'
              : repo.forecast.direction === 'falling'
                ? '下降'
                : '平稳';
          return `${dirZh} ${formatSignedPercent(repo.forecast.changePct)} · 置信度${repo.forecast.confidence}`;
        }),
        numeric: found.map((repo) => repo.forecast?.changePct ?? null),
      },
      {
        key: 'live',
        label: '实时信号',
        hint: 'GitHub REST 抓取 · 参与实时活跃护栏',
        values: found.map((repo) => {
          if (!repo.live) return '暂无实时数据';
          const status = getLiveStatus(repo.live, repo.health.liveActivity);
          const parts = [status ? status.labelZh : '状态未知'];
          if (status?.activityScore !== null && status?.activityScore !== undefined) {
            parts.push(`活跃分 ${status.activityScore}/100`);
          }
          parts.push(`最近推送 ${formatDateOnly(repo.live.pushedAt)}`);
          if (repo.live.latestRelease) parts.push(`Release ${repo.live.latestRelease.tag}`);
          parts.push(`License ${repo.live.license ?? '未识别'}`);
          return parts.join(' · ');
        }),
        numeric: found.map((repo) => repo.health.liveActivity?.activityScore ?? repo.live?.liveActivity?.activityScore ?? null),
      },
    ];
  }, [found]);

  function handleCopyShare() {
    const url = window.location.href;
    if (navigator.clipboard?.writeText) {
      navigator.clipboard
        .writeText(url)
        .then(() => setShareState('已复制分享链接。'))
        .catch(() => setShareState('复制失败，请直接复制地址栏链接。'));
    } else {
      setShareState('当前浏览器不支持剪贴板 API，请直接复制地址栏链接。');
    }
  }

  function removeAndNavigate(fullName: string) {
    const remaining = found.filter((repo) => repo.full_name !== fullName).map((repo) => repo.full_name);
    onRemoveCompare(fullName);
    if (remaining.length >= 2) {
      window.location.hash = compareHash(remaining);
    } else {
      window.location.hash = '#/';
    }
  }

  if (loadingShards && found.length < 2) {
    return (
      <div className="compare-view">
        <a className="back-link" href="#/">
          ← 返回体检雷达
        </a>
        <div className="state state-loading" aria-live="polite">
          <p>正在按需加载 {names.slice(0, 3).join('、')} 的详情分片…</p>
          <p className="muted">仅请求正在对比的 2–3 个仓库；未收录仓库会走浏览器实时体检。</p>
        </div>
      </div>
    );
  }

  if (found.length < 2) {
    return (
      <div className="compare-view">
        <a className="back-link" href="#/">
          ← 返回体检雷达
        </a>
        <header className="panel compare-head">
          <h1>项目对比</h1>
          <p className="hero-sub">
            至少选择 2 个、最多 3 个项目中加入对比篮，即可并排查看五维健康分、关键指标与自动选型结论。
          </p>
        </header>
        <div className="state">
          <p>当前可对比的有效项目不足 2 个。</p>
          {loadErrors.length > 0 ? (
            <p className="muted">加载失败：{loadErrors.join('；')}</p>
          ) : null}
          {resolved.missing.length > 0 ? (
            <p className="muted">以下项目不在当前数据集中：{resolved.missing.join('、')}</p>
          ) : null}
          {found.length === 1 ? (
            <p>
              已识别：<a href={repoHash(found[0].full_name)}>{found[0].full_name}</a>
            </p>
          ) : null}
          {names.length === 0 ? (
            <p className="muted">链接参数为空，格式应为 #/compare?repos=owner/repo,owner2/repo2。</p>
          ) : null}
          <div className="state-actions">
            <a className="btn btn-primary" href="#/">
              去首页选择项目
            </a>
            {compare.size >= 2 ? (
              <a className="btn" href={compareHash([...compare].slice(0, 3))}>
                使用对比篮中的 {compare.size} 个项目
              </a>
            ) : null}
          </div>
        </div>
      </div>
    );
  }

  const shareHref = `${window.location.origin}${window.location.pathname}${compareHash(found.map((repo) => repo.full_name))}`;

  return (
    <div className="compare-view">
      <div className="detail-topline">
        <a className="back-link" href="#/">
          ← 返回体检雷达
        </a>
        <span className="muted">对比 {found.length} / 3 个项目</span>
      </div>

      <header className="panel compare-head">
        <div>
          <h1>项目对比 · 怎么选？</h1>
          <p className="hero-sub">
            并排对比五维健康分、关键指标、趋势与风险信号；每行最优值会高亮显示。链接可直接分享，无需登录。
          </p>
        </div>
        <div className="compare-actions">
          <button type="button" className="btn btn-primary" onClick={handleCopyShare}>
            复制分享链接
          </button>
          <button
            type="button"
            className="btn"
            onClick={() => {
              onClearCompare();
              window.location.hash = '#/';
            }}
          >
            清空并返回
          </button>
        </div>
        <div className="share-link-row">
          <span>分享链接：</span>
          <code className="share-link">{shareHref}</code>
        </div>
        {shareState ? <p className="compare-notice" role="status">{shareState}</p> : null}
        {resolved.missing.length > 0 ? (
          <p className="compare-notice" role="status">
            已忽略不在数据集中的项目：{resolved.missing.join('、')}
          </p>
        ) : null}
        {resolved.overflow.length > 0 ? (
          <p className="compare-notice" role="status">
            最多同时对比 3 个项目，已忽略：{resolved.overflow.join('、')}
          </p>
        ) : null}
      </header>

      <section className="panel conclusion-panel" aria-labelledby="compare-conclusion-title">
        <div className="panel-head">
          <h2 id="compare-conclusion-title">自动选型结论（数据支撑）</h2>
          <span className="muted">规则生成，仅使用已存储的真实指标</span>
        </div>
        <p className="conclusion-headline">{conclusion.headline}</p>
        <ul className="conclusion-list">
          {conclusion.points.map((point, index) => (
            <li key={index}>{point}</li>
          ))}
        </ul>
      </section>

      <section className="panel compare-table-panel" aria-label="项目对比表">
        <div className="table-wrap">
          <table className="compare-table">
            <thead>
              <tr>
                <th scope="col">对比项</th>
                {found.map((repo) => (
                  <th scope="col" key={repo.full_name}>
                    <div className="compare-col-head">
                      <a href={repoHash(repo.full_name)}>{repo.full_name}</a>
                      <DomainBadge domain={repo.domain} />
                    </div>
                    <div className="compare-col-health">
                      <HealthBadge health={repo.health} />
                    </div>
                    <div className="compare-col-actions">
                      <span className="muted">{repo.language ?? '未标注语言'}</span>
                      <button
                        type="button"
                        className="btn-link"
                        onClick={() => removeAndNavigate(repo.full_name)}
                      >
                        移除
                      </button>
                    </div>
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              <tr className="compare-verdict-row">
                <th scope="row">结论</th>
                {found.map((repo) => (
                  <td key={repo.full_name}>
                    <VerdictBadge verdict={repo.health.verdict} label={repo.health.verdictLabel} />
                    <span className="muted"> 置信度 {repo.health.confidence}</span>
                  </td>
                ))}
              </tr>
              {rows.map((row) => {
                const best = findBestIndices(row.numeric, { lowerIsBetter: Boolean(row.lowerIsBetter) });
                return (
                  <tr key={row.key} className={row.emphasize ? 'compare-score-row' : undefined}>
                    <th scope="row">
                      {row.label}
                      {row.hint ? <span className="compare-row-hint">{row.hint}</span> : null}
                    </th>
                    {found.map((repo, index) => (
                      <td key={repo.full_name} className={best.has(index) ? 'is-best' : undefined}>
                        {row.values[index]}
                        {best.has(index) ? <span className="best-mark" aria-label="本行最优">最优</span> : null}
                      </td>
                    ))}
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
        <p className="panel-note">
          高亮规则：除「风险 / 预警数」越少越好外，其余指标均为越高越好；并列最优会同时高亮。数据不足的格子不参与最优比较。
        </p>
      </section>
    </div>
  );
}
