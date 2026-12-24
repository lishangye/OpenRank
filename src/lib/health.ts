import type {
  ConfidenceKey,
  DimensionKey,
  Domain,
  HealthInfo,
  Repo,
  RepoMetric,
  RiskSeverity,
  VerdictKey,
} from '../types';

export const DIMENSION_ORDER: DimensionKey[] = [
  'activity',
  'community',
  'growth',
  'sustainability',
  'influence',
];

export const DIMENSION_LABELS: Record<DimensionKey, string> = {
  activity: '活跃度',
  community: '社区与响应',
  growth: '增长趋势',
  sustainability: '可持续性 / 风险',
  influence: '影响力',
};

export const DIMENSION_LABELS_EN: Record<DimensionKey, string> = {
  activity: 'Activity',
  community: 'Community & Responsiveness',
  growth: 'Growth',
  sustainability: 'Sustainability & Risk',
  influence: 'Influence',
};

export const DIMENSION_DESCRIPTIONS: Record<DimensionKey, string> = {
  activity:
    '近 3 个月 OpenDigger 活跃度水平（35%）、活跃度环比（30%）与 OpenRank 环比（35%）。',
  community:
    '近 3 个月参与者规模（35%）、Issue 7 天内响应率（35%）与 Issue 关闭率（30%）。',
  growth:
    'OpenRank 环比（30%）、Stars 月度增速（25%）、新增贡献者规模（25%）与新增贡献者环比（20%）。',
  sustainability:
    '参与者环比（35%）、新增贡献者占参与者比例（35%）与 Issue 积压改善（30%）。',
  influence: 'OpenRank 近 3 个月水平（40%）、GitHub 总 Stars（30%）与 Attention 水平（30%）。',
};

export const DIMENSION_WEIGHTS: Record<DimensionKey, number> = {
  activity: 0.25,
  community: 0.25,
  growth: 0.2,
  sustainability: 0.15,
  influence: 0.15,
};

export const DOMAIN_ORDER: Domain[] = [
  'ai',
  'frontend',
  'backend',
  'database',
  'devops',
  'mobile',
  'learning',
  'tools',
  'other',
];

export const DOMAIN_LABELS: Record<Domain, string> = {
  ai: 'AI / LLM',
  frontend: '前端',
  backend: '后端',
  database: '数据库',
  devops: 'DevOps / 系统',
  mobile: '移动端',
  learning: '学习 / 资源',
  tools: '开发工具',
  other: '其他',
};

export const VERDICT_LABELS: Record<VerdictKey, string> = {
  excellent: '优秀',
  good: '良好',
  fair: '一般',
  caution: '需谨慎',
  insufficient: '数据不足',
};

export const CONFIDENCE_LABELS: Record<ConfidenceKey, string> = {
  high: '高',
  medium: '中',
  low: '低',
  insufficient: '不足',
};

export const SEVERITY_LABELS: Record<RiskSeverity, string> = {
  risk: '风险',
  warn: '预警',
  info: '提示',
};

export type MetricField = Exclude<keyof RepoMetric, 'period'>;

export const METRIC_LABELS: Record<MetricField, string> = {
  openrank: 'OpenRank',
  stars: '月度新增 Stars',
  activity: 'Activity',
  attention: 'Attention',
  participants: '参与者',
  issueResponse7d: 'Issue 7 天响应率',
  issuesNew: '新增 Issue',
  issuesClosed: '关闭 Issue',
  changeRequests: '变更请求',
  newContributors: '新增贡献者',
};

export interface MetricWindowStats {
  latest: number | null;
  latestPeriod: string | null;
  recentAvg: number | null;
  priorAvg: number | null;
  changePct: number | null;
  recentRange: string | null;
  priorRange: string | null;
}

function toFinite(value: unknown): number | null {
  return typeof value === 'number' && Number.isFinite(value) ? value : null;
}

function round(value: number, digits = 1): number {
  const factor = 10 ** digits;
  return Math.round((value + Number.EPSILON) * factor) / factor;
}

function sortedMetrics(metrics: RepoMetric[] | null | undefined): RepoMetric[] {
  if (!Array.isArray(metrics)) return [];
  return metrics
    .filter((metric) => metric && /^\d{4}-\d{2}$/.test(metric.period))
    .slice()
    .sort((a, b) => a.period.localeCompare(b.period));
}

function rangeOf(rows: RepoMetric[]): string | null {
  if (rows.length === 0) return null;
  const first = rows[0].period;
  const last = rows[rows.length - 1].period;
  return first === last ? first : `${first}~${last}`;
}

/** Same window semantics as scripts/lib/health.mjs: recent 3 months vs prior 3 months. */
export function windowStats(
  metrics: RepoMetric[] | null | undefined,
  field: MetricField,
  window = 3,
): MetricWindowStats | null {
  const rows = sortedMetrics(metrics);
  if (rows.length === 0) return null;
  const slice = rows.slice(-window * 2);
  const recentRows = slice.slice(-window);
  const priorRows = slice.slice(0, Math.max(0, slice.length - window));
  const valuesOf = (windowRows: RepoMetric[]) =>
    windowRows.map((row) => toFinite(row[field])).filter((value): value is number => value !== null);

  const recentValues = valuesOf(recentRows);
  const priorValues = valuesOf(priorRows);
  const allValues = rows.map((row) => toFinite(row[field])).filter((value): value is number => value !== null);
  const latest = allValues.length ? allValues[allValues.length - 1] : null;
  const latestPeriod = rows[rows.length - 1]?.period ?? null;

  if (recentValues.length === 0) {
    return {
      latest,
      latestPeriod,
      recentAvg: null,
      priorAvg: null,
      changePct: null,
      recentRange: rangeOf(recentRows),
      priorRange: rangeOf(priorRows),
    };
  }

  const recentAvg = recentValues.reduce((sum, value) => sum + value, 0) / recentValues.length;
  const priorAvg =
    priorValues.length > 0 ? priorValues.reduce((sum, value) => sum + value, 0) / priorValues.length : null;
  const changePct =
    priorAvg !== null && priorValues.length >= 2 && priorAvg > 0
      ? round(((recentAvg - priorAvg) / priorAvg) * 100, 1)
      : null;

  return {
    latest,
    latestPeriod,
    recentAvg: round(recentAvg, 2),
    priorAvg: priorAvg === null ? null : round(priorAvg, 2),
    changePct,
    recentRange: rangeOf(recentRows),
    priorRange: rangeOf(priorRows),
  };
}

export function latestMetricValue(
  metrics: RepoMetric[] | null | undefined,
  field: MetricField,
): { value: number; period: string } | null {
  const rows = sortedMetrics(metrics);
  for (let i = rows.length - 1; i >= 0; i -= 1) {
    const value = toFinite(rows[i][field]);
    if (value !== null) return { value, period: rows[i].period };
  }
  return null;
}

export function recentSum(metrics: RepoMetric[] | null | undefined, field: MetricField, window = 3): number | null {
  const rows = sortedMetrics(metrics).slice(-window);
  const values = rows.map((row) => toFinite(row[field])).filter((value): value is number => value !== null);
  if (values.length === 0) return null;
  return values.reduce((sum, value) => sum + value, 0);
}

export function formatScore(value: number | null | undefined): string {
  if (value === null || value === undefined || !Number.isFinite(value)) return '—';
  return value.toFixed(1);
}

export function formatSignedPercent(value: number | null | undefined): string {
  if (value === null || value === undefined || !Number.isFinite(value)) return '—';
  const abs = Math.abs(value);
  const text = abs >= 100 ? Math.round(abs).toString() : abs.toFixed(1);
  if (value > 0) return `+${text}%`;
  if (value < 0) return `-${text}%`;
  return '0.0%';
}

export function formatSharePercent(value: number | null | undefined): string {
  if (value === null || value === undefined || !Number.isFinite(value)) return '—';
  return `${Math.round(value * 100)}%`;
}

export function formatMetricValue(value: number | null | undefined, field: MetricField): string {
  if (value === null || value === undefined || !Number.isFinite(value)) return '—';
  if (field === 'issueResponse7d') return formatSharePercent(value);
  if (field === 'openrank') {
    return value.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  }
  if (field === 'attention' || field === 'participants' || field === 'issuesNew' || field === 'issuesClosed' || field === 'newContributors' || field === 'changeRequests') {
    return Math.round(value).toLocaleString('en-US');
  }
  if (Math.abs(value) >= 100) return Math.round(value).toLocaleString('en-US');
  return value.toLocaleString('en-US', { maximumFractionDigits: 1 });
}

export interface EvidenceRow {
  key: string;
  label: string;
  latest: string;
  recent: string;
  trend: string;
  changePct: number | null;
}

/** Key metric evidence table rows (latest value + recent 3-month comparison). */
export function buildEvidenceRows(repo: Repo): EvidenceRow[] {
  const metrics = repo.metrics ?? [];
  const openrank = windowStats(metrics, 'openrank');
  const starsMonthly = windowStats(metrics, 'stars');
  const activity = windowStats(metrics, 'activity');
  const participants = windowStats(metrics, 'participants');
  const attention = windowStats(metrics, 'attention');
  const response = windowStats(metrics, 'issueResponse7d');
  const newContributors = windowStats(metrics, 'newContributors');
  const changeRequests = windowStats(metrics, 'changeRequests');

  const metricRow = (
    key: string,
    label: string,
    stats: MetricWindowStats | null,
    field: MetricField,
  ): EvidenceRow => ({
    key,
    label,
    latest: stats?.latest !== null && stats?.latest !== undefined ? formatMetricValue(stats.latest, field) : '—',
    recent:
      stats?.recentAvg !== null && stats?.recentAvg !== undefined
        ? formatMetricValue(stats.recentAvg, field)
        : '—',
    trend:
      stats?.changePct !== null && stats?.changePct !== undefined
        ? formatSignedPercent(stats.changePct)
        : '—',
    changePct: stats?.changePct ?? null,
  });

  const rows: EvidenceRow[] = [
    metricRow('openrank', 'OpenRank', openrank, 'openrank'),
    {
      key: 'github-stars',
      label: 'GitHub 总 Stars',
      latest: repo.stars === null ? '—' : repo.stars.toLocaleString('en-US'),
      recent:
        starsMonthly?.recentAvg !== null && starsMonthly?.recentAvg !== undefined
          ? `月均新增 ${formatMetricValue(starsMonthly.recentAvg, 'stars')}`
          : '—',
      trend:
        starsMonthly?.changePct !== null && starsMonthly?.changePct !== undefined
          ? formatSignedPercent(starsMonthly.changePct)
          : '—',
      changePct: starsMonthly?.changePct ?? null,
    },
    metricRow('activity', 'Activity', activity, 'activity'),
    metricRow('participants', '参与者', participants, 'participants'),
    metricRow('attention', 'Attention', attention, 'attention'),
    {
      key: 'issue-response',
      label: 'Issue 7 天内响应率',
      latest:
        response?.latest !== null && response?.latest !== undefined
          ? formatSharePercent(response.latest)
          : '—',
      recent:
        response?.recentAvg !== null && response?.recentAvg !== undefined
          ? formatSharePercent(response.recentAvg)
          : '—',
      trend:
        response?.changePct !== null && response?.changePct !== undefined
          ? formatSignedPercent(response.changePct)
          : '—',
      changePct: response?.changePct ?? null,
    },
    {
      key: 'issues',
      label: 'Issue 新增 / 关闭（近 3 月）',
      latest: `${formatMetricValue(recentSum(metrics, 'issuesNew'), 'issuesNew')} / ${formatMetricValue(recentSum(metrics, 'issuesClosed'), 'issuesClosed')}`,
      recent:
        recentSum(metrics, 'issuesNew') !== null && recentSum(metrics, 'issuesNew')! > 0
          ? `关闭率 ${formatSharePercent(Math.min(1, (recentSum(metrics, 'issuesClosed') ?? 0) / (recentSum(metrics, 'issuesNew') ?? 1)))}`
          : '—',
      trend: '—',
      changePct: null,
    },
    metricRow('new-contributors', '新增贡献者', newContributors, 'newContributors'),
    metricRow('change-requests', '变更请求', changeRequests, 'changeRequests'),
    metricRow('stars-monthly', '月度新增 Stars', starsMonthly, 'stars'),
  ];
  return rows;
}

export interface DimensionBar {
  key: DimensionKey;
  label: string;
  score: number | null;
  weight: number;
}

export function dimensionBars(health: HealthInfo): DimensionBar[] {
  return DIMENSION_ORDER.map((key) => ({
    key,
    label: DIMENSION_LABELS[key],
    score: health.dimensions?.[key] ?? null,
    weight: DIMENSION_WEIGHTS[key],
  }));
}

export function notableRiskCount(health: HealthInfo | null | undefined): number {
  if (!health || !Array.isArray(health.flags)) return 0;
  return health.flags.filter((flag) => flag.severity === 'risk' || flag.severity === 'warn').length;
}

export function findSimilarRepos(repo: Repo, repos: Repo[], limit = 4): Repo[] {
  const tags = new Set(repo.tags.map((tag) => tag.toLowerCase()));
  const candidates = repos
    .filter((item) => item.full_name.toLowerCase() !== repo.full_name.toLowerCase())
    .map((item) => {
      const sameDomain = item.domain === repo.domain;
      const sameLanguage = Boolean(repo.language && item.language && item.language === repo.language);
      if (!sameDomain && !sameLanguage) return null;
      let similarity = 0;
      if (sameDomain) similarity += 3;
      if (sameLanguage) similarity += 2;
      for (const tag of item.tags) {
        if (tags.has(tag.toLowerCase())) similarity += 0.5;
      }
      return { item, similarity };
    })
    .filter((entry): entry is { item: Repo; similarity: number } => entry !== null);

  candidates.sort(
    (a, b) =>
      b.similarity - a.similarity ||
      (b.item.health?.score ?? -Infinity) - (a.item.health?.score ?? -Infinity) ||
      a.item.full_name.localeCompare(b.item.full_name),
  );
  return candidates.slice(0, limit).map((entry) => entry.item);
}

export function buildMarkdownReport(repo: Repo, similar: Repo[] = []): string {
  const health = repo.health;
  const lines: string[] = [];
  lines.push(`# ${repo.full_name} · 开源项目体检报告`);
  lines.push('');
  lines.push(`- 结论：**${health.verdictLabel}**（${health.verdict}）`);
  lines.push(`- 综合健康分：${health.score === null ? '数据不足（未评分）' : `${health.score.toFixed(1)} / 100`}`);
  lines.push(`- 置信度：${CONFIDENCE_LABELS[health.confidence]}（数据覆盖 ${Math.round(health.dataCoverage * 100)}%）`);
  lines.push(`- 领域 / 语言：${DOMAIN_LABELS[repo.domain] ?? repo.domain} / ${repo.language ?? '未标注'}`);
  lines.push(`- 指标周期：${repo.period ?? '—'} · 月度序列 ${repo.metrics.length} 期`);
  lines.push('');
  lines.push('## 数据化摘要');
  lines.push('');
  lines.push(health.summary);
  lines.push('');
  lines.push('## 五维健康分');
  lines.push('');
  lines.push('| 维度 | 分数 | 权重 |');
  lines.push('| --- | --- | --- |');
  for (const bar of dimensionBars(health)) {
    lines.push(`| ${bar.label} | ${bar.score === null ? '数据不足' : bar.score.toFixed(1)} | ${Math.round(bar.weight * 100)}% |`);
  }
  lines.push('');
  lines.push('## 风险与提示');
  lines.push('');
  if (health.flags.length === 0) {
    lines.push('- 未发现明显风险信号。');
  } else {
    for (const flag of health.flags) {
      lines.push(`- [${SEVERITY_LABELS[flag.severity]}] ${flag.label_zh}：${flag.evidence}`);
    }
  }
  lines.push('');
  lines.push('## 关键指标');
  lines.push('');
  lines.push('| 指标 | 最新 | 近 3 月均值/合计 | 环比 |');
  lines.push('| --- | --- | --- | --- |');
  for (const row of buildEvidenceRows(repo)) {
    lines.push(`| ${row.label} | ${row.latest} | ${row.recent} | ${row.trend} |`);
  }
  lines.push('');
  if (similar.length > 0) {
    lines.push('## 同类项目');
    lines.push('');
    for (const item of similar) {
      const score = item.health?.score === null || item.health?.score === undefined ? '数据不足' : item.health.score.toFixed(1);
      lines.push(`- ${item.full_name}（健康分 ${score}，${item.health?.verdictLabel ?? '—'}）`);
    }
    lines.push('');
  }
  lines.push('## 来源与说明');
  lines.push('');
  lines.push(`- GitHub：https://github.com/${repo.full_name}`);
  lines.push(`- OpenDigger：https://open-digger.cn/`);
  lines.push('- 健康分基于 OpenDigger 公开月度指标在目录内做百分位归一化，仅反映活跃度、社区响应、增长、可持续性与影响力；OpenRank 不等于代码质量。');
  lines.push('- 数据由静态站点在构建时离线生成，仅供参考，请结合实际使用体验与代码审查。');
  return lines.join('\n');
}
