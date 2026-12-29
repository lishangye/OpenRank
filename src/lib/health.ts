import type {
  ConfidenceKey,
  DimensionKey,
  Domain,
  ForecastInfo,
  HealthInfo,
  IndexRepo,
  LiveActivity,
  LiveActivityStatus,
  Repo,
  RepoMetric,
  RiskFlag,
  RiskSeverity,
  VerdictKey,
} from '../types';
import {
  CONFIDENCE_LABELS_ZH,
  DIMENSION_KEYS,
  DIMENSION_META,
  HEALTH_MODEL_VERSION,
  OVERALL_WEIGHTS,
  VERDICT_META,
  applyLiveGuardrail,
  buildHealthSummary as sharedBuildHealthSummary,
  calibrateRawScore,
  computeFeatures,
  scoreFromQuantiles,
  windowStats as sharedWindowStats,
  type WindowStats,
} from '../../scripts/lib/health.mjs';
import type { Lang } from './i18nDict';
import {
  buildAudienceHints,
  generateRecommendations,
  PRIORITY_LABELS,
  type AudienceHint,
  type Recommendation,
} from './recommendations';

export {
  HEALTH_MODEL_VERSION,
  applyLiveGuardrail,
  calibrateRawScore,
  scoreFromQuantiles,
};

export const DIMENSION_ORDER: DimensionKey[] = [...DIMENSION_KEYS];

export const DIMENSION_LABELS = Object.fromEntries(
  DIMENSION_KEYS.map((key) => [key, DIMENSION_META[key].labelZh]),
) as Record<DimensionKey, string>;

export const DIMENSION_LABELS_EN = Object.fromEntries(
  DIMENSION_KEYS.map((key) => [key, DIMENSION_META[key].labelEn]),
) as Record<DimensionKey, string>;

export const DIMENSION_DESCRIPTIONS = Object.fromEntries(
  DIMENSION_KEYS.map((key) => [key, DIMENSION_META[key].descriptionZh]),
) as Record<DimensionKey, string>;

export const DIMENSION_DESCRIPTIONS_EN = Object.fromEntries(
  DIMENSION_KEYS.map((key) => [key, DIMENSION_META[key].descriptionEn]),
) as Record<DimensionKey, string>;

export const DIMENSION_WEIGHTS: Record<DimensionKey, number> = OVERALL_WEIGHTS;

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

export const DOMAIN_LABELS_EN: Record<Domain, string> = {
  ai: 'AI / LLM',
  frontend: 'Frontend',
  backend: 'Backend',
  database: 'Database',
  devops: 'DevOps / Systems',
  mobile: 'Mobile',
  learning: 'Learning / Resources',
  tools: 'Developer Tools',
  other: 'Other',
};

export const VERDICT_LABELS = Object.fromEntries(
  (Object.keys(VERDICT_META) as VerdictKey[]).map((key) => [key, VERDICT_META[key].labelZh]),
) as Record<VerdictKey, string>;

export const VERDICT_LABELS_EN = Object.fromEntries(
  (Object.keys(VERDICT_META) as VerdictKey[]).map((key) => [key, VERDICT_META[key].labelEn]),
) as Record<VerdictKey, string>;

export const CONFIDENCE_LABELS: Record<ConfidenceKey, string> = CONFIDENCE_LABELS_ZH;

export const CONFIDENCE_LABELS_EN: Record<ConfidenceKey, string> = {
  high: 'High',
  medium: 'Medium',
  low: 'Low',
  insufficient: 'Insufficient',
};

export const SEVERITY_LABELS: Record<RiskSeverity, string> = {
  risk: '风险',
  warn: '预警',
  info: '提示',
};

export const SEVERITY_LABELS_EN: Record<RiskSeverity, string> = {
  risk: 'Risk',
  warn: 'Warn',
  info: 'Info',
};

export type MetricField = Exclude<keyof RepoMetric, 'period'>;

const HAN_RE = /[\u3400-\u9fff]/;

export function containsHan(text: string | null | undefined): boolean {
  return typeof text === 'string' && HAN_RE.test(text);
}

export function localizedVerdictLabel(verdict: VerdictKey, lang: Lang): string {
  return lang === 'en' ? VERDICT_LABELS_EN[verdict] : VERDICT_LABELS[verdict];
}

export function localizedConfidenceLabel(confidence: ConfidenceKey, lang: Lang): string {
  if (lang === 'en') return CONFIDENCE_LABELS_EN[confidence] ?? confidence;
  return CONFIDENCE_LABELS[confidence] ?? '不足';
}

const FLAG_LABEL_EN_BY_ID: Record<string, string> = {
  'missing-metrics': 'Partial metric coverage',
  'openrank-drop': 'OpenRank declined over the last 3 months',
  'activity-drop': 'Activity dropped',
  'participants-drop': 'Participant count shrank',
  'new-contributors-drop': 'New contributors declined',
  'issue-backlog': 'Issue closure rate is low or backlog is growing',
  'issue-response-slow': 'Issue response is slow',
  'stars-slowdown': 'Monthly star growth slowed',
  'stale-data': 'Stale OpenDigger data',
  'sample-expired': 'Expired OpenDigger monthly sample',
  'sample-stale': 'Stale OpenDigger monthly sample',
  'live-archived': 'Live signal: repository is archived',
  'live-disabled': 'Live signal: repository is disabled',
  'live-inactive': 'Live signal: no push for over a year',
  'live-stale-push': 'Live signal: no push for over 180 days',
  'live-release-gap': 'Live signal: latest release is older than 365 days',
  'live-no-release': 'Live signal: no GitHub release found',
  'live-guardrail-archived': 'Live guardrail: repository archived',
  'live-guardrail-disabled': 'Live guardrail: repository disabled',
  'live-guardrail-inactive': 'Live guardrail: no push for 365+ days',
  'live-guardrail-stale': 'Live guardrail: no push for 180+ days',
};

export function localizedFlagLabel(
  flag: Pick<RiskFlag, 'id' | 'label_zh' | 'label_en'>,
  lang: Lang,
): string {
  if (lang !== 'en') return flag.label_zh || flag.label_en;
  const raw = flag.label_en || flag.label_zh;
  if (!raw || raw === flag.id) return FLAG_LABEL_EN_BY_ID[flag.id] ?? raw;
  return raw;
}

export function localizedFlagEvidence(flag: RiskFlag, lang: Lang): string {
  if (lang === 'zh') return flag.evidence;
  if (flag.evidence_en && !containsHan(flag.evidence_en)) return flag.evidence_en;
  if (!containsHan(flag.evidence)) return flag.evidence;
  return flag.label_en || 'Evidence unavailable in English.';
}

/**
 * Format a locale-aware one-paragraph health summary. EN is generated from
 * structured fields so stored Chinese summaries never leak into English UI.
 */
export function formatHealthSummary(
  repo: {
    health: HealthInfo;
    metrics?: RepoMetric[] | null;
    stars?: number | null;
    live?: unknown;
  },
  lang: Lang = 'zh',
): string {
  if (lang === 'zh') {
    return repo.health.summary || sharedBuildHealthSummary(repo.health as never, computeFeatures({ metrics: repo.metrics, stars: repo.stars }) as never, 'zh');
  }
  if (repo.health.summaryEn && !containsHan(repo.health.summaryEn)) return repo.health.summaryEn;
  const features = computeFeatures({ metrics: repo.metrics ?? [], stars: repo.stars ?? null });
  const englishHealth = {
    ...repo.health,
    flags: (repo.health.flags ?? []).map((flag) => ({
      ...flag,
      label_en: localizedFlagLabel(flag, 'en'),
    })),
  };
  const summary = sharedBuildHealthSummary(
    englishHealth as never,
    features as never,
    'en',
  );
  if (summary && !containsHan(summary)) return summary;
  const verdict = localizedVerdictLabel(repo.health.verdict, 'en');
  const score = repo.health.score === null ? 'Insufficient data' : repo.health.score.toFixed(1);
  return `Overall health score ${score} (${verdict}, confidence ${localizedConfidenceLabel(repo.health.confidence, 'en')}).`;
}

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

export type MetricWindowStats = WindowStats;

/** Same window semantics as scripts/lib/health.mjs: recent 3 months vs prior 3 months. */
export function windowStats(
  metrics: RepoMetric[] | null | undefined,
  field: MetricField,
  window = 3,
): MetricWindowStats | null {
  return sharedWindowStats(metrics, field, window);
}

function toFinite(value: unknown): number | null {
  return typeof value === 'number' && Number.isFinite(value) ? value : null;
}

function sortedMetrics(metrics: RepoMetric[] | null | undefined): RepoMetric[] {
  if (!Array.isArray(metrics)) return [];
  return metrics
    .filter((metric) => metric && /^\d{4}-(0[1-9]|1[0-2])$/.test(metric.period))
    .slice()
    .sort((a, b) => a.period.localeCompare(b.period));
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

export function recentSum(
  metrics: RepoMetric[] | null | undefined,
  field: MetricField,
  window = 3,
): number | null {
  const rows = sortedMetrics(metrics).slice(-window);
  const values = rows
    .map((row) => toFinite(row[field]))
    .filter((value): value is number => value !== null);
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
  if (
    field === 'attention' ||
    field === 'participants' ||
    field === 'issuesNew' ||
    field === 'issuesClosed' ||
    field === 'newContributors' ||
    field === 'changeRequests'
  ) {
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
export function buildEvidenceRows(repo: Repo, lang: Lang = 'zh'): EvidenceRow[] {
  const en = lang === 'en';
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
    latest:
      stats?.latest !== null && stats?.latest !== undefined
        ? formatMetricValue(stats.latest, field)
        : '—',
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
      label: en ? 'GitHub Total Stars' : 'GitHub 总 Stars',
      latest: repo.stars === null ? '—' : repo.stars.toLocaleString('en-US'),
      recent:
        starsMonthly?.recentAvg !== null && starsMonthly?.recentAvg !== undefined
          ? en
            ? `Monthly Avg ${formatMetricValue(starsMonthly.recentAvg, 'stars')}`
            : `月均新增 ${formatMetricValue(starsMonthly.recentAvg, 'stars')}`
          : '—',
      trend:
        starsMonthly?.changePct !== null && starsMonthly?.changePct !== undefined
          ? formatSignedPercent(starsMonthly.changePct)
          : '—',
      changePct: starsMonthly?.changePct ?? null,
    },
    metricRow('activity', 'Activity', activity, 'activity'),
    metricRow('participants', en ? 'Participants' : '参与者', participants, 'participants'),
    metricRow('attention', 'Attention', attention, 'attention'),
    {
      key: 'issue-response',
      label: en ? '7d Issue Response Rate' : 'Issue 7 天内响应率',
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
      label: en ? 'Issues Opened / Closed (3m)' : 'Issue 新增 / 关闭（近 3 月）',
      latest: `${formatMetricValue(recentSum(metrics, 'issuesNew'), 'issuesNew')} / ${formatMetricValue(recentSum(metrics, 'issuesClosed'), 'issuesClosed')}`,
      recent:
        recentSum(metrics, 'issuesNew') !== null && recentSum(metrics, 'issuesNew')! > 0
          ? `${en ? 'Close rate' : '关闭率'} ${formatSharePercent(Math.min(1, (recentSum(metrics, 'issuesClosed') ?? 0) / (recentSum(metrics, 'issuesNew') ?? 1)))}`
          : '—',
      trend: '—',
      changePct: null,
    },
    metricRow(
      'new-contributors',
      en ? 'New Contributors' : '新增贡献者',
      newContributors,
      'newContributors',
    ),
    metricRow(
      'change-requests',
      en ? 'Change Requests' : '变更请求',
      changeRequests,
      'changeRequests',
    ),
    metricRow(
      'stars-monthly',
      en ? 'Monthly New Stars' : '月度新增 Stars',
      starsMonthly,
      'stars',
    ),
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

export function hasLiveGuardrailDowngrade(health: HealthInfo | null | undefined): boolean {
  return Boolean(health?.liveGuardrail?.downgraded);
}

export function formatGuardrailNotice(
  health: HealthInfo | null | undefined,
  lang: 'zh' | 'en' = 'zh',
): string | null {
  const g = health?.liveGuardrail;
  if (!g) return null;
  const histScore = formatScore(g.historicalScore);
  const verdictLabels = lang === 'en' ? VERDICT_LABELS_EN : VERDICT_LABELS;
  const histVerdict = verdictLabels[g.historicalVerdict] ?? g.historicalVerdict;
  const finalScore = formatScore(health?.score);
  const finalVerdict =
    lang === 'en'
      ? VERDICT_LABELS_EN[health?.verdict ?? g.capVerdict] ?? verdictLabels[g.capVerdict]
      : health?.verdictLabel ?? verdictLabels[g.capVerdict];
  const reason = lang === 'en' ? g.reason_en : g.reason_zh;
  if (lang === 'en') {
    if (g.downgraded) {
      return `Live activity guardrail applied: historical OpenDigger calibrated score ${histScore} (${histVerdict}) → capped ${finalScore} (${finalVerdict}). ${reason}.`;
    }
    return `Live activity guardrail triggered (historical score ${histScore} did not exceed cap ${g.capScore}): ${reason}.`;
  }
  if (g.downgraded) {
    return `实时活跃护栏已生效：历史 OpenDigger 校准分 ${histScore}（${histVerdict}）→ 封顶后 ${finalScore}（${finalVerdict}）。${reason}。`;
  }
  return `实时活跃护栏已触发（历史分 ${histScore} 未高于封顶 ${g.capScore}）：${reason}。`;
}

const LIVE_ACTIVITY_LABELS_EN: Record<LiveActivityStatus, string> = {
  active: 'Active in 90d',
  quiet: 'Quiet',
  stale: 'Stale',
  archived: 'Archived',
  unknown: 'Unknown',
};

export function liveActivityLabel(
  status: LiveActivityStatus | null | undefined,
  lang: 'zh' | 'en' = 'zh',
): string {
  const labels =
    lang === 'en'
      ? LIVE_ACTIVITY_LABELS_EN
      : {
          active: '近 90 天活跃',
          quiet: '近期安静',
          stale: '停更警告',
          archived: '已归档',
          unknown: '状态未知',
        };
  if (!status) return labels.unknown;
  return labels[status] ?? labels.unknown;
}

/**
 * Compute whole-month lag from an OpenDigger YYYY-MM period to an ISO timestamp (e.g. live.fetchedAt).
 */
export function monthsLagBetweenPeriodAndIso(
  period: string | null | undefined,
  isoDate: string | null | undefined,
): number | null {
  if (!period || !/^\d{4}-(0[1-9]|1[0-2])$/.test(period)) return null;
  if (!isoDate || !Number.isFinite(Date.parse(isoDate))) return null;
  const [py, pm] = period.split('-').map(Number);
  const date = new Date(isoDate);
  const ly = date.getUTCFullYear();
  const lm = date.getUTCMonth() + 1;
  return Math.max(0, (ly - py) * 12 + (lm - pm));
}

export interface ForecastLagNotice {
  sourcePeriod: string;
  fetchedDate: string;
  lagMonths: number;
  messageZh: string;
  messageEn: string;
}

/**
 * When OpenDigger's latestPeriod / forecast.sourcePeriod lags live.fetchedAt by > 3 months,
 * return an explicit inline callout explaining the anchor and pointing to the 90-day live signal.
 */
export function buildForecastLagNotice(
  forecast: ForecastInfo | null | undefined,
  options: {
    liveFetchedAt?: string | null;
    latestPeriod?: string | null;
    liveActivity?: LiveActivity | null;
  } = {},
): ForecastLagNotice | null {
  const sourcePeriod = forecast?.sourcePeriod ?? options.latestPeriod ?? null;
  const fetchedAt = options.liveFetchedAt ?? null;
  const lagMonths = monthsLagBetweenPeriodAndIso(sourcePeriod, fetchedAt);
  if (sourcePeriod === null || fetchedAt === null || lagMonths === null || lagMonths <= 3) {
    return null;
  }
  const fetchedDate = fetchedAt.slice(0, 10);
  const activityText =
    options.liveActivity && options.liveActivity.status !== 'unknown'
      ? `（当前近 90 天 GitHub 实时活跃状态：${liveActivityLabel(options.liveActivity.status)}${options.liveActivity.daysSincePush !== null ? `，最近推送距抓取 ${options.liveActivity.daysSincePush} 天` : ''}）`
      : '';
  const activityTextEn =
    options.liveActivity && options.liveActivity.status !== 'unknown'
      ? ` (Current 90-day live GitHub activity: ${liveActivityLabel(options.liveActivity.status, 'en')}${options.liveActivity.daysSincePush !== null ? `, last push ${options.liveActivity.daysSincePush} days before fetch` : ''})`
      : '';
  return {
    sourcePeriod,
    fetchedDate,
    lagMonths,
    messageZh: `口径提示：OpenDigger 最新周期（${sourcePeriod}）距最近 GitHub 实时抓取（${fetchedDate}）已滞后约 ${lagMonths} 个月。本预测锚定于 ${sourcePeriod} 而非今天，请务必结合近 90 天 GitHub 实时活跃信号共同判断${activityText}。`,
    messageEn: `Data-lag note: the latest OpenDigger period (${sourcePeriod}) lags the latest live GitHub fetch (${fetchedDate}) by about ${lagMonths} months. This forecast is anchored to ${sourcePeriod}, not today; judge it together with the 90-day live GitHub activity signal${activityTextEn}.`,
  };
}

export function findSimilarRepos(repo: IndexRepo, repos: IndexRepo[], limit = 4): IndexRepo[] {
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

export interface MarkdownReportOptions {
  recommendations?: Recommendation[];
  audience?: AudienceHint[];
  completedActionIds?: ReadonlySet<string>;
}

export function buildMarkdownReport(
  repo: Repo,
  similar: IndexRepo[] = [],
  options: MarkdownReportOptions = {},
): string {
  const health = repo.health;
  const lines: string[] = [];
  lines.push(`# ${repo.full_name} · 开源项目体检报告`);
  lines.push('');
  lines.push(`- 结论：**${health.verdictLabel}**（${health.verdict}）`);
  lines.push(
    `- 综合健康分：${health.score === null ? '数据不足（未评分）' : `${health.score.toFixed(1)} / 100`}`,
  );
  if (typeof health.historicalScore === 'number' && typeof health.rawScore === 'number') {
    lines.push(
      `- OpenDigger 历史校准分：${health.historicalScore.toFixed(1)} / 100（校准前五维均分 ${health.rawScore.toFixed(1)}，健康模型 v${HEALTH_MODEL_VERSION}）`,
    );
  }
  if (health.liveGuardrail) {
    lines.push(`- 实时活跃护栏：${formatGuardrailNotice(health)}`);
  }
  lines.push(
    `- 置信度：${CONFIDENCE_LABELS[health.confidence]}（数据覆盖 ${Math.round(health.dataCoverage * 100)}%）`,
  );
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
    lines.push(
      `| ${bar.label} | ${bar.score === null ? '数据不足' : bar.score.toFixed(1)} | ${Math.round(bar.weight * 100)}% |`,
    );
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
  if (repo.live) {
    const live = repo.live;
    const activity = health.liveActivity ?? live.liveActivity;
    lines.push('## 实时信号 / Live signals');
    lines.push('');
    lines.push(`- 实时抓取时间：${live.fetchedAt}`);
    if (activity) {
      lines.push(
        `- 近 90 天活跃状态：${liveActivityLabel(activity.status)}${activity.activityScore !== null ? `（活跃度分 ${activity.activityScore}/100）` : ''}${activity.daysSincePush !== null ? ` · 距最近推送 ${activity.daysSincePush} 天` : ''}`,
      );
    }
    lines.push(`- 最近推送：${live.pushedAt ? live.pushedAt.slice(0, 10) : '—'}`);
    lines.push(
      `- 最新 Release：${live.latestRelease ? `${live.latestRelease.tag}（${live.latestRelease.publishedAt?.slice(0, 10) ?? '日期未知'}）` : live.releaseStatus === 'none' ? '未发现' : '未查询'}`,
    );
    lines.push(`- 未关闭 Issue：${live.openIssues ?? '—'} · Forks：${live.forks ?? '—'}`);
    lines.push(
      `- 归档 / 禁用：${live.archived ? '是' : '否'} / ${live.disabled ? '是' : '否'} · License：${live.license ?? '未识别'}`,
    );
    if (live.topics.length > 0) lines.push(`- Topics：${live.topics.join(', ')}`);
    if (live.flags.length > 0) {
      for (const flag of live.flags) {
        lines.push(`- [实时/${SEVERITY_LABELS[flag.severity]}] ${flag.label_zh}：${flag.evidence}`);
      }
    }
    lines.push(
      `- 说明：健康模型 v${HEALTH_MODEL_VERSION} 保留 OpenDigger 历史五维校准分，并对已归档/禁用（≤39 需谨慎）、≥365 天未推送（≤45 需谨慎）、≥180 天未推送（≤62 一般）应用显式实时护栏；OpenDigger 最新采样月为 ${repo.period ?? '—'}。`,
    );
    lines.push('');
  }
  if (repo.forecast) {
    const forecast = repo.forecast;
    const finalPoint = forecast.points[forecast.points.length - 1];
    lines.push('## 趋势预测 / Forecast');
    lines.push('');
    if (forecast.expired) {
      lines.push(
        `- 预测已过期：源样本 ${forecast.sourcePeriod} 至 ${finalPoint.month}，不再作为未来预测使用（未用旧源不明时间生成当前预测）。`,
      );
      lines.push('');
    } else {
      lines.push(
        `- 预测期：${forecast.horizonMonths} 个月（锚定最新采样月 ${forecast.sourcePeriod}，并非相对今天）`,
      );
      lines.push(
        `- 方向：${forecast.direction} · 预计变化：${forecast.changePct === null ? '—' : formatSignedPercent(forecast.changePct)} · 置信度：${forecast.confidence}`,
      );
      lines.push(
        `- 终点预测：${finalPoint.month} 约 ${finalPoint.openrank.toFixed(2)}（${forecast.sourcePeriod} 为 ${forecast.sourceValue.toFixed(2)}）`,
      );
      lines.push(
        `- 回测 MAPE：${forecast.backtestMape === null ? '样本不足' : `${forecast.backtestMape.toFixed(1)}%`} · 方法：${forecast.method}`,
      );
      lines.push('');
    }
  } else if (repo.forecastReason) {
    lines.push('## 趋势预测 / Forecast');
    lines.push('');
    lines.push(
      `- 暂不提供预测：${repo.forecastReason}（OpenDigger 历史月度序列不足或缺失，不虚构数据）。`,
    );
    lines.push('');
  }
  lines.push('## 关键指标');
  lines.push('');
  lines.push('| 指标 | 最新 | 近 3 月均值/合计 | 环比 |');
  lines.push('| --- | --- | --- | --- |');
  for (const row of buildEvidenceRows(repo)) {
    lines.push(`| ${row.label} | ${row.latest} | ${row.recent} | ${row.trend} |`);
  }
  lines.push('');
  const recommendations = options.recommendations ?? generateRecommendations(repo);
  const audience = options.audience ?? buildAudienceHints(repo);
  const completed = options.completedActionIds;
  lines.push('## 行动建议 / Action plan');
  lines.push('');
  if (audience.length > 0) {
    lines.push('### 适合谁');
    lines.push('');
    for (const hint of audience) {
      lines.push(`- ${hint.label_zh}：${hint.text_zh}`);
    }
    lines.push('');
  }
  if (recommendations.length === 0) {
    lines.push('- 暂无额外行动建议。');
  } else {
    for (const rec of recommendations) {
      const checked = completed?.has(rec.id) ? 'x' : ' ';
      lines.push(`- [${checked}] [${PRIORITY_LABELS.zh[rec.priority]}] ${rec.title_zh}`);
      lines.push(`  - 依据：${rec.why_zh}`);
      for (const step of rec.steps_zh) {
        lines.push(`  - 步骤：${step}`);
      }
      if (rec.links.length > 0) {
        lines.push(
          `  - 链接：${rec.links.map((link) => `[${link.label}](${link.url})`).join(' · ')}`,
        );
      }
    }
  }
  lines.push('');
  if (similar.length > 0) {
    lines.push('## 同类项目');
    lines.push('');
    for (const item of similar) {
      const score =
        item.health?.score === null || item.health?.score === undefined
          ? '数据不足'
          : item.health.score.toFixed(1);
      lines.push(`- ${item.full_name}（健康分 ${score}，${item.health?.verdictLabel ?? '—'}）`);
    }
    lines.push('');
  }
  lines.push('## 来源与说明');
  lines.push('');
  lines.push(`- GitHub：https://github.com/${repo.full_name}`);
  lines.push(`- OpenDigger：https://open-digger.cn/`);
  lines.push(
    `- 健康分（v${HEALTH_MODEL_VERSION}）基于 OpenDigger 公开月度指标在目录内做百分位归一化与单调分位校准，并叠加 GitHub 实时活跃护栏（保留历史分透明展示）；OpenRank 不等于代码质量。`,
  );
  lines.push(
    '- 趋势预测为基于最新采样月的统计外推，不构成保证；若 OpenDigger 采样月滞后，请结合近 90 天 GitHub 实时活跃信号一起判断。',
  );
  lines.push('- 数据由静态站点在构建时离线生成，仅供参考，请结合实际使用体验与代码审查。');
  return lines.join('\n');
}
