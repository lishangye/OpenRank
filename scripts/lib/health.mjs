/**
 * Transparent project health model shared by the sync pipeline and tests.
 * Pure module — no Node/network dependencies.
 *
 * Model summary:
 * - Five dimensions (0-100), each a weighted average of percentile-normalized
 *   features computed within the catalog:
 *   activity / community / growth / sustainability / influence.
 * - Overall score = weighted average of available dimensions (weights sum to 1)
 *   re-normalized when a dimension is unavailable.
 * - Missing metrics lower `dataCoverage` / `confidence`; when coverage is below
 *   50% no score is presented and the verdict is `insufficient`.
 */

export const HEALTH_MODEL_VERSION = '1.0';

export const DIMENSION_KEYS = ['activity', 'community', 'growth', 'sustainability', 'influence'];

export const DIMENSION_META = {
  activity: {
    labelZh: '活跃度',
    labelEn: 'Activity',
    weight: 0.25,
    descriptionZh: '近 3 个月 OpenDigger 活跃度水平，以及活跃度与 OpenRank 的环比变化。',
  },
  community: {
    labelZh: '社区与响应',
    labelEn: 'Community & Responsiveness',
    weight: 0.25,
    descriptionZh: '参与者规模、Issue 7 天内响应率与 Issue 关闭率，反映社区互动与维护响应。',
  },
  growth: {
    labelZh: '增长趋势',
    labelEn: 'Growth',
    weight: 0.2,
    descriptionZh: 'OpenRank 与 Stars 月度增速，以及新增贡献者规模与变化。',
  },
  sustainability: {
    labelZh: '可持续性 / 风险',
    labelEn: 'Sustainability & Risk',
    weight: 0.15,
    descriptionZh: '参与者变化、新增贡献者占比与 Issue 积压改善情况，反映项目维护是否可持续。',
  },
  influence: {
    labelZh: '影响力',
    labelEn: 'Influence',
    weight: 0.15,
    descriptionZh: 'OpenRank 与 Attention 近 3 个月水平，以及 GitHub 总 Stars 规模。',
  },
};

export const OVERALL_WEIGHTS = {
  activity: 0.25,
  community: 0.25,
  growth: 0.2,
  sustainability: 0.15,
  influence: 0.15,
};

/**
 * Component definitions. Each component maps to a raw feature (higher = better)
 * and contributes `weight` within its dimension (weights sum to 1 per dimension).
 */
export const COMPONENT_DEFINITIONS = {
  activity: [
    { key: 'activityLevel', labelZh: '近期活跃度', weight: 0.35, source: 'activity.recentAvg' },
    { key: 'activityChange', labelZh: '活跃度环比', weight: 0.3, source: 'activity.changePct' },
    { key: 'openrankChange', labelZh: 'OpenRank 环比', weight: 0.35, source: 'openrank.changePct' },
  ],
  community: [
    { key: 'participantsLevel', labelZh: '参与者规模', weight: 0.35, source: 'participants.recentAvg' },
    { key: 'issueResponse7d', labelZh: 'Issue 7 天响应率', weight: 0.35, source: 'issueResponse7d.recentAvg' },
    { key: 'issueCloseRatio', labelZh: 'Issue 关闭率', weight: 0.3, source: 'closeRatio' },
  ],
  growth: [
    { key: 'openrankGrowth', labelZh: 'OpenRank 增速', weight: 0.3, source: 'openrank.changePct' },
    { key: 'starGrowth', labelZh: 'Stars 月度增速', weight: 0.25, source: 'stars.changePct' },
    { key: 'newContributorsLevel', labelZh: '新增贡献者规模', weight: 0.25, source: 'newContributors.recentAvg' },
    { key: 'newContributorsGrowth', labelZh: '新增贡献者环比', weight: 0.2, source: 'newContributors.changePct' },
  ],
  sustainability: [
    { key: 'participantsChange', labelZh: '参与者环比', weight: 0.35, source: 'participants.changePct' },
    { key: 'newContributorRatio', labelZh: '新增贡献者占比', weight: 0.35, source: 'newContributorRatio' },
    { key: 'backlogImprovement', labelZh: 'Issue 积压改善', weight: 0.3, source: 'backlogImprovement' },
  ],
  influence: [
    { key: 'openrankLevel', labelZh: 'OpenRank 水平', weight: 0.4, source: 'openrank.recentAvg' },
    { key: 'githubStars', labelZh: 'GitHub Stars', weight: 0.3, source: 'repoStars' },
    { key: 'attentionLevel', labelZh: 'Attention 水平', weight: 0.3, source: 'attention.recentAvg' },
  ],
};

export const VERDICT_META = {
  excellent: { labelZh: '优秀', labelEn: 'Excellent', minScore: 80 },
  good: { labelZh: '良好', labelEn: 'Good', minScore: 65 },
  fair: { labelZh: '一般', labelEn: 'Fair', minScore: 50 },
  caution: { labelZh: '需谨慎', labelEn: 'Caution', minScore: 0 },
  insufficient: { labelZh: '数据不足', labelEn: 'Insufficient', minScore: null },
};

export const CONFIDENCE_LABELS_ZH = {
  high: '高',
  medium: '中',
  low: '低',
  insufficient: '不足',
};

export const DIMENSION_MIN_CONFIDENCE = 0.5;
export const MIN_OVERALL_COVERAGE = 0.65;
export const WINDOW_MONTHS = 3;

export const METRIC_FIELDS = [
  'openrank',
  'stars',
  'activity',
  'attention',
  'participants',
  'issueResponse7d',
  'issuesNew',
  'issuesClosed',
  'changeRequests',
  'newContributors',
];

const METRIC_FIELD_LABELS_ZH = {
  openrank: 'OpenRank',
  stars: 'Stars 月度新增',
  activity: 'Activity',
  attention: 'Attention',
  participants: 'Participants',
  issueResponse7d: 'Issue 7 天响应率',
  issuesNew: '新增 Issue',
  issuesClosed: '关闭 Issue',
  changeRequests: '变更请求',
  newContributors: '新增贡献者',
};

export function roundTo(value, digits = 2) {
  if (typeof value !== 'number' || !Number.isFinite(value)) return null;
  const factor = 10 ** digits;
  return Math.round((value + Number.EPSILON) * factor) / factor;
}

function toFiniteNumber(value) {
  return typeof value === 'number' && Number.isFinite(value) ? value : null;
}

function formatNumber(value, digits = 1) {
  if (value === null || !Number.isFinite(value)) return '—';
  return value.toLocaleString('en-US', { maximumFractionDigits: digits, minimumFractionDigits: 0 });
}

function formatPctAbs(value) {
  if (value === null || !Number.isFinite(value)) return '—';
  const rounded = Math.abs(value) >= 100 ? Math.round(Math.abs(value)) : Math.abs(value).toFixed(1);
  return `${rounded}%`;
}

function formatSignedPct(value) {
  if (value === null || !Number.isFinite(value)) return '—';
  const sign = value > 0 ? '+' : value < 0 ? '-' : '';
  const abs = Math.abs(value);
  const text = abs >= 100 ? Math.round(abs).toString() : abs.toFixed(1);
  return `${sign}${text}%`;
}

export function sortMetrics(metrics) {
  if (!Array.isArray(metrics)) return [];
  return metrics
    .filter(
      (metric) =>
        metric &&
        typeof metric === 'object' &&
        typeof metric.period === 'string' &&
        /^\d{4}-\d{2}$/.test(metric.period),
    )
    .slice()
    .sort((a, b) => a.period.localeCompare(b.period));
}

function rangeLabel(rows) {
  if (!rows.length) return null;
  const first = rows[0].period;
  const last = rows[rows.length - 1].period;
  return first === last ? first : `${first}~${last}`;
}

/**
 * Compare the recent 3 months against the preceding 3 months for one field.
 * Returns null when the metric has no recent data.
 */
export function windowStats(metrics, field, window = WINDOW_MONTHS) {
  const rows = sortMetrics(metrics);
  if (rows.length === 0) return null;
  const slice = rows.slice(-window * 2);
  const recentRows = slice.slice(-window);
  const priorRows = slice.slice(0, Math.max(0, slice.length - window));

  const valuesOf = (windowRows) =>
    windowRows
      .map((row) => toFiniteNumber(row[field]))
      .filter((value) => value !== null);

  const recentValues = valuesOf(recentRows);
  const priorValues = valuesOf(priorRows);
  if (recentValues.length === 0) return null;

  const recentAvg = recentValues.reduce((sum, value) => sum + value, 0) / recentValues.length;
  const priorAvg =
    priorValues.length > 0
      ? priorValues.reduce((sum, value) => sum + value, 0) / priorValues.length
      : null;

  let changePct = null;
  if (
    priorAvg !== null &&
    recentAvg !== null &&
    priorValues.length >= 2 &&
    priorAvg > 0
  ) {
    changePct = roundTo(((recentAvg - priorAvg) / priorAvg) * 100, 1);
  }

  const allValues = rows
    .map((row) => toFiniteNumber(row[field]))
    .filter((value) => value !== null);

  return {
    latest: allValues.length ? allValues[allValues.length - 1] : null,
    latestPeriod: rows[rows.length - 1].period,
    recentAvg: roundTo(recentAvg, 2),
    priorAvg: roundTo(priorAvg, 2),
    changePct,
    recentPoints: recentValues.length,
    priorPoints: priorValues.length,
    recentRange: rangeLabel(recentRows),
    priorRange: rangeLabel(priorRows),
    recentValues,
    priorValues,
  };
}

/**
 * Percentile rank score in [0, 100].
 * Uses the average rank for ties. For a single data point returns 50.
 * With `lowerIsBetter`, lower raw values receive higher scores.
 */
export function percentileScore(value, sampleValues, { lowerIsBetter = false } = {}) {
  if (typeof value !== 'number' || !Number.isFinite(value)) return null;
  const sorted = (Array.isArray(sampleValues) ? sampleValues : [])
    .filter((item) => typeof item === 'number' && Number.isFinite(item))
    .sort((a, b) => a - b);
  const n = sorted.length;
  if (n === 0) return null;
  if (n === 1) return 50;

  let less = 0;
  let equal = 0;
  for (const item of sorted) {
    if (item < value) less += 1;
    else if (item === value) equal += 1;
  }
  const avgRank = less + (equal + 1) / 2; // 1-based average rank
  const p = Math.max(0, Math.min(100, ((avgRank - 1) / (n - 1)) * 100));
  const score = lowerIsBetter ? 100 - p : p;
  return roundTo(score, 2);
}

function sumWindow(metrics, field, window = WINDOW_MONTHS) {
  const rows = sortMetrics(metrics).slice(-window * 2);
  const recentRows = rows.slice(-window);
  const priorRows = rows.slice(0, Math.max(0, rows.length - window));
  const sum = (windowRows) =>
    windowRows.reduce((total, row) => {
      const value = toFiniteNumber(row[field]);
      return value === null ? total : total + value;
    }, 0);
  const count = (windowRows) =>
    windowRows.filter((row) => toFiniteNumber(row[field]) !== null).length;
  return {
    recentSum: sum(recentRows),
    priorSum: sum(priorRows),
    recentCount: count(recentRows),
    priorCount: count(priorRows),
  };
}

function backlogStats(metrics, window = WINDOW_MONTHS) {
  const rows = sortMetrics(metrics).slice(-window * 2);
  const recentRows = rows.slice(-window);
  const priorRows = rows.slice(0, Math.max(0, rows.length - window));
  const valuesOf = (windowRows) =>
    windowRows
      .map((row) => {
        const opened = toFiniteNumber(row.issuesNew);
        const closed = toFiniteNumber(row.issuesClosed);
        if (opened === null || closed === null) return null;
        return opened - closed;
      })
      .filter((value) => value !== null);
  const avg = (values) =>
    values.length ? values.reduce((sum, value) => sum + value, 0) / values.length : null;
  const recentAvg = avg(valuesOf(recentRows));
  const priorAvg = avg(valuesOf(priorRows));
  if (recentAvg === null || priorAvg === null) return null;
  // Positive means the monthly (new - closed) gap shrank, i.e. backlog improved.
  return roundTo(priorAvg - recentAvg, 2);
}

/**
 * Extract raw, comparable features for one repository.
 */
export function computeFeatures(repo) {
  const safe = repo && typeof repo === 'object' ? repo : {};
  const metrics = sortMetrics(safe.metrics);

  const stats = {};
  for (const field of METRIC_FIELDS) {
    stats[field] = windowStats(metrics, field, WINDOW_MONTHS);
  }

  const recentRows = metrics.slice(-WINDOW_MONTHS);
  const issuesNew = sumWindow(metrics, 'issuesNew', WINDOW_MONTHS);
  const issuesClosed = sumWindow(metrics, 'issuesClosed', WINDOW_MONTHS);
  const closeRatio =
    issuesNew.recentCount > 0 &&
    issuesClosed.recentCount > 0 &&
    issuesNew.recentSum > 0
      ? roundTo(Math.min(1, issuesClosed.recentSum / issuesNew.recentSum), 3)
      : null;

  const newContributorRatio =
    stats.newContributors?.recentAvg !== null &&
    stats.newContributors?.recentAvg !== undefined &&
    stats.participants?.recentAvg !== null &&
    stats.participants?.recentAvg !== undefined
      ? roundTo(
          stats.newContributors.recentAvg / Math.max(stats.participants.recentAvg, 1),
          4,
        )
      : null;

  const backlogImprovement = backlogStats(metrics, WINDOW_MONTHS);

  const latestRow = [...metrics].reverse().find((row) =>
    METRIC_FIELDS.some((field) => toFiniteNumber(row[field]) !== null),
  );
  const latestMetricCount = latestRow
    ? METRIC_FIELDS.filter((field) => toFiniteNumber(latestRow[field]) !== null).length
    : 0;

  const seriesMonths = metrics.filter((row) =>
    ['openrank', 'activity', 'participants', 'stars'].some(
      (field) => toFiniteNumber(row[field]) !== null,
    ),
  ).length;

  const latestPeriod = latestRow ? latestRow.period : null;

  return {
    stats,
    metrics,
    openrank: stats.openrank,
    stars: stats.stars,
    activity: stats.activity,
    attention: stats.attention,
    participants: stats.participants,
    issueResponse7d: stats.issueResponse7d,
    issuesNew,
    issuesClosed,
    issuesNewSum: roundTo(issuesNew.recentSum, 0),
    issuesClosedSum: roundTo(issuesClosed.recentSum, 0),
    closeRatio,
    newContributorRatio,
    backlogImprovement,
    newContributors: stats.newContributors,
    latestPeriod,
    latestMetricCount,
    seriesMonths,
    repoStars: toFiniteNumber(safe.stars),
  };
}

const COMPONENT_VALUE_SELECTORS = {
  activityLevel: (f) => f.activity?.recentAvg ?? null,
  activityChange: (f) => f.activity?.changePct ?? null,
  openrankChange: (f) => f.openrank?.changePct ?? null,
  participantsLevel: (f) => f.participants?.recentAvg ?? null,
  issueResponse7d: (f) => f.issueResponse7d?.recentAvg ?? null,
  issueCloseRatio: (f) => f.closeRatio ?? null,
  openrankGrowth: (f) => f.openrank?.changePct ?? null,
  starGrowth: (f) => f.stars?.changePct ?? null,
  newContributorsLevel: (f) => f.newContributors?.recentAvg ?? null,
  newContributorsGrowth: (f) => f.newContributors?.changePct ?? null,
  participantsChange: (f) => f.participants?.changePct ?? null,
  newContributorRatio: (f) => f.newContributorRatio ?? null,
  backlogImprovement: (f) => f.backlogImprovement ?? null,
  openrankLevel: (f) => f.openrank?.recentAvg ?? null,
  githubStars: (f) => f.repoStars ?? null,
  attentionLevel: (f) => f.attention?.recentAvg ?? null,
};

export function componentValue(componentKey, features) {
  const selector = COMPONENT_VALUE_SELECTORS[componentKey];
  if (!selector) return null;
  const value = selector(features);
  return typeof value === 'number' && Number.isFinite(value) ? value : null;
}

export function scoreToVerdict(score) {
  if (typeof score !== 'number' || !Number.isFinite(score)) return 'insufficient';
  if (score >= VERDICT_META.excellent.minScore) return 'excellent';
  if (score >= VERDICT_META.good.minScore) return 'good';
  if (score >= VERDICT_META.fair.minScore) return 'fair';
  return 'caution';
}

export function verdictLabel(verdict) {
  return VERDICT_META[verdict]?.labelZh ?? VERDICT_META.insufficient.labelZh;
}

export function confidenceFor(dataCoverage, seriesMonths) {
  if (dataCoverage < MIN_OVERALL_COVERAGE) return 'insufficient';
  if (dataCoverage >= 0.85 && seriesMonths >= 6) return 'high';
  if (dataCoverage >= 0.65 && seriesMonths >= 4) return 'medium';
  return 'low';
}

function buildDimensionScores(features, pools) {
  const dimensions = {};
  for (const dimension of DIMENSION_KEYS) {
    const components = COMPONENT_DEFINITIONS[dimension];
    let weightedSum = 0;
    let availableWeight = 0;
    for (const component of components) {
      const rawValue = componentValue(component.key, features);
      if (rawValue === null) continue;
      const score = percentileScore(rawValue, pools.get(component.key) ?? []);
      if (score === null) continue;
      weightedSum += score * component.weight;
      availableWeight += component.weight;
    }
    const confidence = roundTo(availableWeight, 2);
    dimensions[dimension] = {
      score:
        availableWeight >= DIMENSION_MIN_CONFIDENCE
          ? roundTo(weightedSum / availableWeight, 1)
          : null,
      confidence,
    };
  }
  return dimensions;
}

function buildRiskFlags(repo, features, healthDraft, { latestPeriod }) {
  const flags = [];
  const add = (id, severity, labelZh, labelEn, evidence) => {
    flags.push({ id, severity, label_zh: labelZh, label_en: labelEn, evidence });
  };

  const metricCount = features.latestMetricCount ?? 0;
  if (features.seriesMonths === 0) {
    add(
      'missing-metrics',
      'warn',
      '数据不足',
      'Insufficient metrics',
      `OpenDigger 暂无可用的月度指标（最新周期可用指标 ${metricCount}/10 项），未计算健康分。`,
    );
  } else if (healthDraft.score === null || healthDraft.dataCoverage < 0.85) {
    const missingDims = DIMENSION_KEYS.filter(
      (key) => healthDraft.dimensions[key] === null,
    ).map((key) => DIMENSION_META[key].labelZh);
    const coveragePct = Math.round(healthDraft.dataCoverage * 100);
    const missingText = missingDims.length ? `，缺失维度：${missingDims.join('、')}` : '';
    add(
      'missing-metrics',
      healthDraft.score === null ? 'warn' : 'info',
      '指标覆盖不完整',
      'Partial metric coverage',
      `最新周期（${features.latestPeriod ?? '—'}）可用指标 ${metricCount}/10 项，维度权重覆盖 ${coveragePct}%${missingText}。`,
    );
  }

  const { openrank, activity, participants, newContributors, stars, issueResponse7d } = features;

  if (openrank?.changePct !== null && openrank?.changePct !== undefined && openrank.changePct <= -20) {
    const severity = openrank.changePct <= -35 ? 'risk' : 'warn';
    add(
      'openrank-drop',
      severity,
      'OpenRank 近 3 月明显下滑',
      'OpenRank declined over the last 3 months',
      `近 3 个月（${openrank.recentRange}）OpenRank 均值 ${formatNumber(openrank.recentAvg, 2)}，较此前 3 个月（${openrank.priorRange}）${formatNumber(openrank.priorAvg, 2)} 下降 ${formatPctAbs(openrank.changePct)}。`,
    );
  }

  if (activity?.changePct !== null && activity?.changePct !== undefined && activity.changePct <= -30) {
    const severity = activity.changePct <= -50 ? 'risk' : 'warn';
    add(
      'activity-drop',
      severity,
      '活跃度明显下降',
      'Activity dropped',
      `近 3 个月（${activity.recentRange}）Activity 均值 ${formatNumber(activity.recentAvg, 1)}，较此前 3 个月（${activity.priorRange}）${formatNumber(activity.priorAvg, 1)} 下降 ${formatPctAbs(activity.changePct)}。`,
    );
  }

  if (participants?.changePct !== null && participants?.changePct !== undefined && participants.changePct <= -25) {
    add(
      'participants-drop',
      'warn',
      '参与者规模收缩',
      'Participant count shrank',
      `近 3 个月（${participants.recentRange}）月均参与者 ${formatNumber(participants.recentAvg, 0)}，较此前 3 个月（${participants.priorRange}）${formatNumber(participants.priorAvg, 0)} 下降 ${formatPctAbs(participants.changePct)}。`,
    );
  }

  if (
    newContributors?.changePct !== null &&
    newContributors?.changePct !== undefined &&
    newContributors.changePct <= -40 &&
    newContributors.priorAvg !== null &&
    newContributors.priorAvg >= 2
  ) {
    add(
      'new-contributors-drop',
      'warn',
      '新增贡献者减少',
      'New contributors declined',
      `近 3 个月（${newContributors.recentRange}）月均新增贡献者 ${formatNumber(newContributors.recentAvg, 1)}，较此前 3 个月（${newContributors.priorRange}）${formatNumber(newContributors.priorAvg, 1)} 下降 ${formatPctAbs(newContributors.changePct)}。`,
    );
  }

  const backlogWorsening =
    features.backlogImprovement !== null && features.backlogImprovement <= -5;
  if (
    (features.closeRatio !== null && features.issuesNewSum >= 10 && features.closeRatio < 0.6) ||
    backlogWorsening
  ) {
    const severity =
      features.closeRatio !== null && features.closeRatio < 0.4 ? 'risk' : 'warn';
    const evidence =
      features.closeRatio !== null && features.issuesNewSum >= 10 && features.closeRatio < 0.6
        ? `近 3 个月新增 Issue ${formatNumber(features.issuesNewSum, 0)} 个，关闭 ${formatNumber(features.issuesClosedSum, 0)} 个，关闭率 ${Math.round(features.closeRatio * 100)}%。`
        : `近 3 个月月均未关闭 Issue 缺口较此前 3 个月扩大 ${formatNumber(Math.abs(features.backlogImprovement), 1)} 个（新增 ${formatNumber(features.issuesNewSum, 0)} / 关闭 ${formatNumber(features.issuesClosedSum, 0)}）。`;
    add(
      'issue-backlog',
      severity,
      'Issue 关闭率偏低 / 积压扩大',
      'Issue closure rate is low or backlog is growing',
      evidence,
    );
  }

  const responseRecent = issueResponse7d?.recentAvg ?? null;
  const responsePrior = issueResponse7d?.priorAvg ?? null;
  const responseSlowing =
    responseRecent !== null &&
    responsePrior !== null &&
    responsePrior >= 0.5 &&
    responsePrior - responseRecent >= 0.2;
  if (
    (responseRecent !== null && features.issuesNewSum >= 5 && responseRecent < 0.5) ||
    responseSlowing
  ) {
    const evidence =
      responseRecent !== null && features.issuesNewSum >= 5 && responseRecent < 0.5
        ? `近 3 个月（${issueResponse7d.recentRange}）Issue 7 天内响应率仅 ${Math.round(responseRecent * 100)}%（低于 50%）。`
        : `近 3 个月（${issueResponse7d.recentRange}）Issue 7 天内响应率由此前 3 个月（${issueResponse7d.priorRange}）的 ${Math.round((responsePrior ?? 0) * 100)}% 降至 ${Math.round((responseRecent ?? 0) * 100)}%（下降 ${Math.abs(Math.round(((responseRecent ?? 0) - (responsePrior ?? 0)) * 100))} 个百分点）。`;
    add(
      'issue-response-slow',
      'warn',
      'Issue 响应偏慢',
      'Issue response is slow',
      evidence,
    );
  }

  if (
    stars?.changePct !== null &&
    stars?.changePct !== undefined &&
    stars.changePct <= -25 &&
    stars.priorAvg !== null &&
    stars.priorAvg >= 5
  ) {
    add(
      'stars-slowdown',
      'info',
      'Stars 月度增速放缓',
      'Monthly star growth slowed',
      `近 3 个月（${stars.recentRange}）月均新增 Stars ${formatNumber(stars.recentAvg, 0)}，较此前 3 个月（${stars.priorRange}）${formatNumber(stars.priorAvg, 0)} 下降 ${formatPctAbs(stars.changePct)}。`,
    );
  }

  if (
    features.latestPeriod &&
    latestPeriod &&
    features.latestPeriod < latestPeriod &&
    monthsBetween(features.latestPeriod, latestPeriod) >= 3
  ) {
    const diff = monthsBetween(features.latestPeriod, latestPeriod);
    add(
      'stale-data',
      'warn',
      'OpenDigger 数据滞后',
      'Stale OpenDigger data',
      `该仓库最新指标周期为 ${features.latestPeriod}，落后目录最新周期 ${latestPeriod} 约 ${diff} 个月。`,
    );
  }

  const order = { risk: 0, warn: 1, info: 2 };
  flags.sort((a, b) => order[a.severity] - order[b.severity] || a.id.localeCompare(b.id));
  return flags;
}

function monthsBetween(earlier, later) {
  const [ey, em] = earlier.split('-').map(Number);
  const [ly, lm] = later.split('-').map(Number);
  if (![ey, em, ly, lm].every(Number.isFinite)) return 0;
  return Math.max(0, (ly - ey) * 12 + (lm - em));
}

export function buildHealthSummary(health, features) {
  const verdictText = verdictLabel(health.verdict);
  if (health.score === null) {
    if (features.seriesMonths === 0) {
      return 'OpenDigger 暂无可用的月度指标，无法计算健康分；请结合 GitHub 基础信息与项目文档自行判断。';
    }
    return `OpenDigger 指标覆盖不足（最新周期可用 ${features.latestMetricCount}/10 项，维度覆盖 ${Math.round(health.dataCoverage * 100)}%），暂不给出健康分。`;
  }

  const parts = [];
  parts.push(
    `综合健康分 ${health.score.toFixed(1)}（${verdictText}，置信度${CONFIDENCE_LABELS_ZH[health.confidence]}）。`,
  );

  const scored = DIMENSION_KEYS.map((key) => ({ key, score: health.dimensions[key] })).filter(
    (item) => item.score !== null && item.score !== undefined,
  );
  if (scored.length > 0) {
    parts.push(
      `${scored.map((item) => `${DIMENSION_META[item.key].labelZh} ${item.score.toFixed(1)}`).join('、')}。`,
    );
    if (scored.length >= 2) {
      const sorted = [...scored].sort((a, b) => b.score - a.score);
      const best = sorted[0];
      const worst = sorted[sorted.length - 1];
      parts.push(
        `相对强项是${DIMENSION_META[best.key].labelZh}（${best.score.toFixed(1)}），相对短板是${DIMENSION_META[worst.key].labelZh}（${worst.score.toFixed(1)}）。`,
      );
    }
  }

  if (features.openrank?.changePct !== null && features.openrank?.changePct !== undefined) {
    const dir = features.openrank.changePct > 0 ? '上升' : features.openrank.changePct < 0 ? '下降' : '持平';
    const delta =
      features.openrank.changePct === 0 ? '' : ` ${formatPctAbs(features.openrank.changePct)}`;
    parts.push(
      `近 3 个月 OpenRank 均值 ${formatNumber(features.openrank.recentAvg, 2)}，较此前 3 个月${dir}${delta}。`,
    );
  }

  const notable = health.flags.filter((flag) => flag.severity === 'risk' || flag.severity === 'warn');
  if (notable.length > 0) {
    parts.push(
      `发现 ${notable.length} 项风险/预警信号：${notable.map((flag) => flag.label_zh).join('、')}。`,
    );
  } else if (health.flags.length > 0) {
    parts.push(`有 ${health.flags.length} 项数据提示，未发现明显风险信号。`);
  } else {
    parts.push('未发现明显风险信号。');
  }

  return parts.join('');
}

/**
 * Compute transparent health scores for an entire catalog.
 * Returns { healthByKey: Map<lowercase full_name, health>, catalog: {...} }.
 */
export function computeCatalogHealth(repos) {
  const list = Array.isArray(repos) ? repos : [];
  const entries = list.map((repo) => {
    const key = typeof repo?.full_name === 'string' ? repo.full_name.toLowerCase() : '';
    return { repo, key, features: computeFeatures(repo) };
  });

  const pools = new Map();
  for (const dimension of DIMENSION_KEYS) {
    for (const component of COMPONENT_DEFINITIONS[dimension]) {
      const values = entries
        .map((entry) => componentValue(component.key, entry.features))
        .filter((value) => value !== null);
      pools.set(component.key, values);
    }
  }

  let latestPeriod = null;
  for (const entry of entries) {
    if (entry.features.latestPeriod && (!latestPeriod || entry.features.latestPeriod > latestPeriod)) {
      latestPeriod = entry.features.latestPeriod;
    }
  }

  const healthByKey = new Map();
  const verdictCounts = Object.fromEntries(Object.keys(VERDICT_META).map((key) => [key, 0]));
  const confidenceCounts = { high: 0, medium: 0, low: 0, insufficient: 0 };
  const domainCounts = {};

  for (const entry of entries) {
    const { repo, key, features } = entry;
    const dimensionDetails = buildDimensionScores(features, pools);
    const dimensions = {};
    for (const dimension of DIMENSION_KEYS) {
      dimensions[dimension] = dimensionDetails[dimension].score;
    }

    let weightedSum = 0;
    let dataCoverage = 0;
    for (const dimension of DIMENSION_KEYS) {
      if (dimensions[dimension] === null) continue;
      const weight = OVERALL_WEIGHTS[dimension];
      weightedSum += dimensions[dimension] * weight;
      dataCoverage += weight;
    }
    dataCoverage = roundTo(dataCoverage, 2);

    const score =
      dataCoverage >= MIN_OVERALL_COVERAGE
        ? roundTo(weightedSum / dataCoverage, 1)
        : null;
    const confidence = confidenceFor(dataCoverage, features.seriesMonths);
    const verdict = scoreToVerdict(score);

    const draft = { score, dimensions, dataCoverage };
    const flags = buildRiskFlags(repo, features, draft, { latestPeriod });
    const health = {
      score,
      verdict,
      verdictLabel: verdictLabel(verdict),
      confidence,
      dataCoverage,
      dimensions,
      flags,
      summary: '',
    };
    health.summary = buildHealthSummary(health, features);

    healthByKey.set(key, health);
    verdictCounts[verdict] += 1;
    confidenceCounts[confidence] += 1;
    const domain = typeof repo?.domain === 'string' ? repo.domain : 'other';
    domainCounts[domain] = (domainCounts[domain] ?? 0) + 1;
  }

  const total = entries.length;
  const withScore = entries.filter((entry) => healthByKey.get(entry.key)?.score !== null).length;

  return {
    healthByKey,
    catalog: {
      latestPeriod,
      total,
      withScore,
      verdictCounts,
      confidenceCounts,
      domainCounts,
    },
  };
}

export const HEALTH_MODEL = {
  version: HEALTH_MODEL_VERSION,
  overallWeights: OVERALL_WEIGHTS,
  dimensions: Object.fromEntries(
    DIMENSION_KEYS.map((key) => [
      key,
      {
        labelZh: DIMENSION_META[key].labelZh,
        labelEn: DIMENSION_META[key].labelEn,
        weight: DIMENSION_META[key].weight,
        descriptionZh: DIMENSION_META[key].descriptionZh,
        components: COMPONENT_DEFINITIONS[key].map((component) => ({
          key: component.key,
          labelZh: component.labelZh,
          weight: component.weight,
        })),
      },
    ]),
  ),
  normalization: 'percentile within catalog (average rank for ties; 0-100)',
  windowMonths: WINDOW_MONTHS,
  dimensionMinConfidence: DIMENSION_MIN_CONFIDENCE,
  minOverallCoverage: MIN_OVERALL_COVERAGE,
  verdictThresholds: {
    excellent: 80,
    good: 65,
    fair: 50,
    caution: 0,
    insufficient: null,
  },
  metricNotes: {
    issueResponse7d:
      'OpenDigger issue_response_time 的 avg 字段经核查为负值且量纲不可靠（上游 issue_created_at 时间戳异常），因此改用 levels 分桶（<=3d / <=7d / <=15d / >15d）计算 7 天内响应率；数值越高越好。',
    busFactor:
      'bus_factor 的公开语义与数值粒度未能可靠核对，故未纳入模型；用 participants 与 new_contributors 反映贡献者结构。',
    changeRequests:
      'OpenDigger change_requests 已采集并在详情页展示，但不计入健康分，仅作辅助证据。',
  },
};

export { formatNumber, formatSignedPct, METRIC_FIELD_LABELS_ZH };
