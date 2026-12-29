/**
 * Transparent project health model (v1.1) shared by the sync pipeline and tests.
 * Pure module — no Node/network dependencies.
 *
 * Model summary:
 * - Five dimensions (0-100), each a weighted average of percentile-normalized
 *   features computed within the catalog:
 *   activity / community / growth / sustainability / influence.
 * - `rawScore` = weighted average of available dimensions (weights sum to 1),
 *   re-normalized when a dimension is unavailable.
 * - `historicalScore` = monotonic piecewise-quantile calibration of `rawScore`
 *   across scored catalog repos onto [20, 95] (with linear extrapolation to
 *   [0, 100] outside catalog bounds) to counter regression-to-the-mean compression.
 * - Live GitHub activity guardrails explicitly cap `score` / `verdict` for
 *   archived/disabled (<=39, caution), >=365d inactive (<=45, caution), and
 *   >=180d stale (<=62, fair) repos while preserving `historicalScore`.
 * - Missing metrics lower `dataCoverage` / `confidence`; when coverage is below
 *   65% no score is presented and the verdict is `insufficient`.
 */
import {
  LIVE_HALF_YEAR_DAYS,
  LIVE_STALE_DAYS,
  computeLiveActivity,
} from './live.mjs';
import {
  getMetricsFreshness,
  capConfidenceForFreshness,
} from './freshness.mjs';
import { FRESHNESS_POLICY } from './source.mjs';
import { anomaliesAffectingRepoMetrics, qualityAnomalyFlag } from './quality.mjs';

export const HEALTH_MODEL_VERSION = '1.1';

export const CALIBRATION_RANGE = [20, 95];

export const CALIBRATION_TARGETS = [
  { quantile: 0, calibrated: 20 },
  { quantile: 0.18, calibrated: 50 },
  { quantile: 0.55, calibrated: 65 },
  { quantile: 0.86, calibrated: 80 },
  { quantile: 1, calibrated: 95 },
];

export const REFERENCE_QUANTILE_STEPS = 21;

export const LIVE_GUARDRAIL_THRESHOLDS = {
  archived: { capScore: 39, capVerdict: 'caution' },
  disabled: { capScore: 39, capVerdict: 'caution' },
  inactive365d: { minDays: LIVE_STALE_DAYS, capScore: 45, capVerdict: 'caution' },
  stale180d: { minDays: LIVE_HALF_YEAR_DAYS, capScore: 62, capVerdict: 'fair' },
};

export const DIMENSION_KEYS = ['activity', 'community', 'growth', 'sustainability', 'influence'];

export const DIMENSION_META = {
  activity: {
    labelZh: '活跃度',
    labelEn: 'Activity',
    weight: 0.25,
    descriptionZh:
      '近 3 个月 OpenDigger 活跃度水平（35%）、活跃度环比（30%）与 OpenRank 环比（35%）。',
    descriptionEn:
      'OpenDigger activity level over the last 3 months (35%), activity change (30%), and OpenRank change (35%).',
  },
  community: {
    labelZh: '社区与响应',
    labelEn: 'Community & Responsiveness',
    weight: 0.25,
    descriptionZh:
      '近 3 个月参与者规模（35%）、Issue 7 天内响应率（35%）与 Issue 关闭率（30%）。',
    descriptionEn:
      'Participant scale over the last 3 months (35%), 7-day issue response rate (35%), and issue close rate (30%).',
  },
  growth: {
    labelZh: '增长趋势',
    labelEn: 'Growth',
    weight: 0.2,
    descriptionZh:
      'OpenRank 环比（30%）、Stars 月度增速（25%）、新增贡献者规模（25%）与新增贡献者环比（20%）。',
    descriptionEn:
      'OpenRank change (30%), monthly star growth (25%), new contributor scale (25%), and new contributor change (20%).',
  },
  sustainability: {
    labelZh: '可持续性 / 风险',
    labelEn: 'Sustainability & Risk',
    weight: 0.15,
    descriptionZh:
      '参与者环比（35%）、新增贡献者占参与者比例（35%）与 Issue 积压改善（30%）。',
    descriptionEn:
      'Participant change (35%), new contributor ratio (35%), and issue backlog improvement (30%).',
  },
  influence: {
    labelZh: '影响力',
    labelEn: 'Influence',
    weight: 0.15,
    descriptionZh:
      'OpenRank 近 3 个月水平（40%）、GitHub 总 Stars（30%）与 Attention 水平（30%）。',
    descriptionEn:
      'OpenRank level over the last 3 months (40%), total GitHub stars (30%), and Attention level (30%).',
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
        /^\d{4}-(0[1-9]|1[0-2])$/.test(metric.period),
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

/**
 * Linear-interpolated empirical quantile on a sorted numeric array.
 */
export function computeQuantile(sortedValues, q) {
  if (!Array.isArray(sortedValues) || sortedValues.length === 0) return null;
  const clamped = Math.max(0, Math.min(1, q));
  const idx = clamped * (sortedValues.length - 1);
  const lo = Math.floor(idx);
  const hi = Math.ceil(idx);
  if (lo === hi) return sortedValues[lo];
  return sortedValues[lo] + (sortedValues[hi] - sortedValues[lo]) * (idx - lo);
}

/**
 * Build evenly-spaced quantile reference points (default: 21 quantiles, 0.00..1.00 step 0.05).
 */
export function buildQuantileArray(values, steps = REFERENCE_QUANTILE_STEPS) {
  const sorted = (Array.isArray(values) ? values : [])
    .filter((item) => typeof item === 'number' && Number.isFinite(item))
    .sort((a, b) => a - b);
  if (sorted.length === 0) return [];
  const count = Math.max(2, Math.floor(steps));
  return Array.from({ length: count }, (_, index) => {
    const q = index / (count - 1);
    return roundTo(computeQuantile(sorted, q), 4);
  });
}

/**
 * Derive monotonic piecewise-linear calibration anchors from catalog raw scores.
 */
export function buildCalibration(rawScores, targets = CALIBRATION_TARGETS) {
  const sorted = (Array.isArray(rawScores) ? rawScores : [])
    .filter((item) => typeof item === 'number' && Number.isFinite(item))
    .sort((a, b) => a - b);
  if (sorted.length < 2 || sorted[sorted.length - 1] - sorted[0] < 1e-9) {
    return {
      method: 'piecewise-quantile-anchors',
      range: CALIBRATION_RANGE,
      sampleSize: sorted.length,
      anchors: [],
    };
  }
  const anchors = targets.map((target) => ({
    quantile: target.quantile,
    raw: roundTo(computeQuantile(sorted, target.quantile), 2),
    calibrated: target.calibrated,
  }));
  return {
    method: 'piecewise-quantile-anchors',
    range: CALIBRATION_RANGE,
    sampleSize: sorted.length,
    anchors,
  };
}

/**
 * Map a pre-calibration rawScore (0..100) to calibrated score (0..100) using
 * monotonic piecewise-linear anchors. Extrapolates linearly to (0, 0) and (100, 100)
 * outside catalog bounds so out-of-sample repos remain ordered.
 */
export function calibrateRawScore(rawScore, calibrationOrAnchors) {
  if (typeof rawScore !== 'number' || !Number.isFinite(rawScore)) return null;
  const clampedRaw = Math.max(0, Math.min(100, rawScore));
  const anchors = Array.isArray(calibrationOrAnchors)
    ? calibrationOrAnchors
    : calibrationOrAnchors?.anchors;
  if (!Array.isArray(anchors) || anchors.length < 2) {
    return roundTo(clampedRaw, 1);
  }
  const first = anchors[0];
  const last = anchors[anchors.length - 1];
  if (clampedRaw <= first.raw) {
    if (first.raw <= 0) return roundTo(first.calibrated, 1);
    const val = (clampedRaw / first.raw) * first.calibrated;
    return roundTo(Math.max(0, Math.min(100, val)), 1);
  }
  if (clampedRaw >= last.raw) {
    if (last.raw >= 100) return roundTo(last.calibrated, 1);
    const val =
      last.calibrated + ((clampedRaw - last.raw) / (100 - last.raw)) * (100 - last.calibrated);
    return roundTo(Math.max(0, Math.min(100, val)), 1);
  }
  for (let i = 0; i < anchors.length - 1; i += 1) {
    const a = anchors[i];
    const b = anchors[i + 1];
    if (clampedRaw >= a.raw && clampedRaw <= b.raw) {
      if (b.raw <= a.raw) return roundTo(b.calibrated, 1);
      const t = (clampedRaw - a.raw) / (b.raw - a.raw);
      return roundTo(a.calibrated + t * (b.calibrated - a.calibrated), 1);
    }
  }
  return roundTo(clampedRaw, 1);
}

/**
 * Export per-component quantile reference arrays for client-side on-demand scoring.
 */
export function buildReferenceQuantiles(pools, steps = REFERENCE_QUANTILE_STEPS) {
  const count = Math.max(2, Math.floor(steps));
  const quantiles = Array.from({ length: count }, (_, index) => roundTo(index / (count - 1), 4));
  const components = {};
  for (const dimension of DIMENSION_KEYS) {
    for (const component of COMPONENT_DEFINITIONS[dimension]) {
      const pool = pools instanceof Map ? pools.get(component.key) : pools?.[component.key];
      components[component.key] = buildQuantileArray(pool ?? [], count);
    }
  }
  return {
    steps: count,
    quantiles,
    components,
  };
}

/**
 * Invert a reference quantile array to a 0..100 percentile score (linear interpolation).
 * Shared by the browser-direct health check and tests.
 */
export function scoreFromQuantiles(value, quantiles) {
  if (value === null || value === undefined || !Number.isFinite(value)) return null;
  const q = (Array.isArray(quantiles) ? quantiles : []).filter(
    (item) => typeof item === 'number' && Number.isFinite(item),
  );
  if (q.length === 0) return null;
  if (q.length === 1) return 50;
  const last = q.length - 1;
  if (value <= q[0]) return 0;
  if (value >= q[last]) return 100;
  for (let i = 0; i < last; i += 1) {
    if (value >= q[i] && value <= q[i + 1]) {
      const span = q[i + 1] - q[i];
      const t = span <= 0 ? 1 : (value - q[i]) / span;
      const percentile = ((i + t) / last) * 100;
      return roundTo(Math.max(0, Math.min(100, percentile)), 2);
    }
  }
  return null;
}

/** Merge meta.json guardrail overrides with shared defaults. */
export function resolveGuardrails(meta) {
  const raw = meta?.healthModel?.liveGuardrails;
  if (!raw) return LIVE_GUARDRAIL_THRESHOLDS;
  return {
    archived: raw.archived ?? LIVE_GUARDRAIL_THRESHOLDS.archived,
    disabled: raw.disabled ?? LIVE_GUARDRAIL_THRESHOLDS.disabled,
    inactive365d: raw.inactive365d ?? LIVE_GUARDRAIL_THRESHOLDS.inactive365d,
    stale180d: raw.stale180d ?? LIVE_GUARDRAIL_THRESHOLDS.stale180d,
  };
}

/**
 * Apply explicit live GitHub activity guardrails to a calibrated historical OpenDigger score.
 * Preserves historicalScore transparently and explains any cap or downgrade.
 */
export function applyLiveGuardrail(
  historicalScore,
  live,
  liveActivity = null,
  thresholds = LIVE_GUARDRAIL_THRESHOLDS,
) {
  const activity = liveActivity ?? computeLiveActivity(live);
  const guardrails = { ...LIVE_GUARDRAIL_THRESHOLDS, ...(thresholds ?? {}) };
  if (typeof historicalScore !== 'number' || !Number.isFinite(historicalScore)) {
    return {
      score: null,
      verdict: 'insufficient',
      liveGuardrail: null,
      guardrailFlag: null,
    };
  }
  const historicalVerdict = scoreToVerdict(historicalScore);

  if (live?.archived) {
    const capScore = guardrails.archived.capScore;
    const capVerdict = guardrails.archived.capVerdict;
    const score = roundTo(Math.min(historicalScore, capScore), 1);
    const verdict = capVerdict;
    const downgraded = score < historicalScore || verdict !== historicalVerdict;
    const reason_zh = `GitHub 实时信号显示仓库已归档（archived=true），结论封顶为「需谨慎」（≤${capScore} 分）`;
    const reason_en = `Live GitHub metadata reports repository is archived (archived=true); capped at caution (<=${capScore})`;
    const evidence = downgraded
      ? `仓库已归档，健康分由历史 OpenDigger 校准分 ${historicalScore.toFixed(1)}（${verdictLabel(historicalVerdict)}）降级封顶至 ${score.toFixed(1)}（需谨慎）。`
      : `仓库已归档，受实时护栏约束封顶为「需谨慎」（≤${capScore} 分），当前健康分 ${score.toFixed(1)}。`;
    return {
      score,
      verdict,
      liveGuardrail: {
        rule: 'archived',
        capScore,
        capVerdict,
        downgraded,
        historicalScore,
        historicalVerdict,
        reason_zh,
        reason_en,
      },
      guardrailFlag: {
        id: 'live-guardrail-archived',
        severity: 'risk',
        label_zh: '实时护栏：仓库已归档',
        label_en: 'Live guardrail: repository archived',
        evidence,
        evidence_en: `Repository archived; health score downgraded from historical OpenDigger calibrated score ${historicalScore.toFixed(1)} to ${score.toFixed(1)} (caution).`,
      },
    };
  }

  if (live?.disabled) {
    const capScore = guardrails.disabled.capScore;
    const capVerdict = guardrails.disabled.capVerdict;
    const score = roundTo(Math.min(historicalScore, capScore), 1);
    const verdict = capVerdict;
    const downgraded = score < historicalScore || verdict !== historicalVerdict;
    const reason_zh = `GitHub 实时信号显示仓库已被禁用（disabled=true），结论封顶为「需谨慎」（≤${capScore} 分）`;
    const reason_en = `Live GitHub metadata reports repository is disabled (disabled=true); capped at caution (<=${capScore})`;
    const evidence = downgraded
      ? `仓库已被禁用，健康分由历史 OpenDigger 校准分 ${historicalScore.toFixed(1)}（${verdictLabel(historicalVerdict)}）降级封顶至 ${score.toFixed(1)}（需谨慎）。`
      : `仓库已被禁用，受实时护栏约束封顶为「需谨慎」（≤${capScore} 分），当前健康分 ${score.toFixed(1)}。`;
    return {
      score,
      verdict,
      liveGuardrail: {
        rule: 'disabled',
        capScore,
        capVerdict,
        downgraded,
        historicalScore,
        historicalVerdict,
        reason_zh,
        reason_en,
      },
      guardrailFlag: {
        id: 'live-guardrail-disabled',
        severity: 'risk',
        label_zh: '实时护栏：仓库已禁用',
        label_en: 'Live guardrail: repository disabled',
        evidence,
        evidence_en: `Repository disabled; health score downgraded from historical OpenDigger calibrated score ${historicalScore.toFixed(1)} to ${score.toFixed(1)} (caution).`,
      },
    };
  }

  if (activity.daysSincePush !== null && activity.daysSincePush >= guardrails.inactive365d.minDays) {
    const capScore = guardrails.inactive365d.capScore;
    const capVerdict = guardrails.inactive365d.capVerdict;
    const score = roundTo(Math.min(historicalScore, capScore), 1);
    const verdict = capVerdict;
    const downgraded = score < historicalScore || verdict !== historicalVerdict;
    const reason_zh = `GitHub 最近推送距实时抓取已 ${activity.daysSincePush} 天（≥${LIVE_STALE_DAYS} 天），结论封顶为「需谨慎」（≤${capScore} 分）`;
    const reason_en = `Last GitHub push was ${activity.daysSincePush} days before live fetch (>=${LIVE_STALE_DAYS}d); capped at caution (<=${capScore})`;
    const evidence = downgraded
      ? `已连续 ${activity.daysSincePush} 天未推送，健康分由历史 OpenDigger 校准分 ${historicalScore.toFixed(1)}（${verdictLabel(historicalVerdict)}）降级封顶至 ${score.toFixed(1)}（需谨慎）。`
      : `已连续 ${activity.daysSincePush} 天未推送（≥${LIVE_STALE_DAYS} 天），受实时护栏约束封顶为「需谨慎」（≤${capScore} 分），当前健康分 ${score.toFixed(1)}。`;
    return {
      score,
      verdict,
      liveGuardrail: {
        rule: 'inactive-365d',
        capScore,
        capVerdict,
        downgraded,
        historicalScore,
        historicalVerdict,
        reason_zh,
        reason_en,
      },
      guardrailFlag: {
        id: 'live-guardrail-inactive',
        severity: 'risk',
        label_zh: '实时护栏：超过 1 年未推送',
        label_en: 'Live guardrail: no push for 365+ days',
        evidence,
        evidence_en: `No push for ${activity.daysSincePush} days; health score downgraded from historical OpenDigger calibrated score ${historicalScore.toFixed(1)} to ${score.toFixed(1)} (caution).`,
      },
    };
  }

  if (activity.daysSincePush !== null && activity.daysSincePush >= guardrails.stale180d.minDays) {
    const capScore = guardrails.stale180d.capScore;
    const capVerdict = guardrails.stale180d.capVerdict;
    const score = roundTo(Math.min(historicalScore, capScore), 1);
    const verdict = scoreToVerdict(score);
    const downgraded = score < historicalScore || verdict !== historicalVerdict;
    const reason_zh = `GitHub 最近推送距实时抓取已 ${activity.daysSincePush} 天（≥${LIVE_HALF_YEAR_DAYS} 天），结论封顶为「一般」（≤${capScore} 分）`;
    const reason_en = `Last GitHub push was ${activity.daysSincePush} days before live fetch (>=${LIVE_HALF_YEAR_DAYS}d); capped at fair (<=${capScore})`;
    const guardrailFlag = downgraded
      ? {
          id: 'live-guardrail-stale',
          severity: 'warn',
          label_zh: '实时护栏：超过 180 天未推送',
          label_en: 'Live guardrail: no push for 180+ days',
          evidence: `已连续 ${activity.daysSincePush} 天未推送，健康分由历史 OpenDigger 校准分 ${historicalScore.toFixed(1)}（${verdictLabel(historicalVerdict)}）降级封顶至 ${score.toFixed(1)}（${verdictLabel(verdict)}）。`,
          evidence_en: `No push for ${activity.daysSincePush} days; health score downgraded from historical OpenDigger calibrated score ${historicalScore.toFixed(1)} to ${score.toFixed(1)} (${VERDICT_META[verdict]?.labelEn ?? verdict}).`,
        }
      : null;
    return {
      score,
      verdict,
      liveGuardrail: {
        rule: 'stale-180d',
        capScore,
        capVerdict,
        downgraded,
        historicalScore,
        historicalVerdict,
        reason_zh,
        reason_en,
      },
      guardrailFlag,
    };
  }

  return {
    score: historicalScore,
    verdict: historicalVerdict,
    liveGuardrail: null,
    guardrailFlag: null,
  };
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

export function buildDimensionScores(features, pools) {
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

export function buildRiskFlags(repo, features, healthDraft, { latestPeriod, qualityAnomalies = [] } = {}) {
  const flags = [];
  const add = (id, severity, labelZh, labelEn, evidence, evidenceEn) => {
    const flag = { id, severity, label_zh: labelZh, label_en: labelEn, evidence };
    if (evidenceEn) flag.evidence_en = evidenceEn;
    flags.push(flag);
  };

  const metricCount = features.latestMetricCount ?? 0;
  if (features.seriesMonths === 0) {
    add(
      'missing-metrics',
      'warn',
      '数据不足',
      'Insufficient metrics',
      `OpenDigger 暂无可用的月度指标（最新周期可用指标 ${metricCount}/10 项），未计算健康分。`,
      `OpenDigger has no monthly metrics available (${metricCount}/10 metrics in the latest period); no health score was computed.`,
    );
  } else if (healthDraft.score === null || healthDraft.dataCoverage < 0.85) {
    const missingDims = DIMENSION_KEYS.filter(
      (key) => healthDraft.dimensions[key] === null,
    ).map((key) => DIMENSION_META[key].labelZh);
    const missingDimsEn = DIMENSION_KEYS.filter(
      (key) => healthDraft.dimensions[key] === null,
    ).map((key) => DIMENSION_META[key].labelEn);
    const coveragePct = Math.round(healthDraft.dataCoverage * 100);
    const missingText = missingDims.length ? `，缺失维度：${missingDims.join('、')}` : '';
    const missingTextEn = missingDimsEn.length ? `; missing dimensions: ${missingDimsEn.join(', ')}` : '';
    add(
      'missing-metrics',
      healthDraft.score === null ? 'warn' : 'info',
      '指标覆盖不完整',
      'Partial metric coverage',
      `最新周期（${features.latestPeriod ?? '—'}）可用指标 ${metricCount}/10 项，维度权重覆盖 ${coveragePct}%${missingText}。`,
      `Latest period (${features.latestPeriod ?? '—'}) has ${metricCount}/10 metrics available, with ${coveragePct}% dimension-weight coverage${missingTextEn}.`,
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
      `Last 3 months (${openrank.recentRange}) OpenRank averaged ${formatNumber(openrank.recentAvg, 2)}, down ${formatPctAbs(openrank.changePct)} from ${formatNumber(openrank.priorAvg, 2)} in the prior 3 months (${openrank.priorRange}).`,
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
      `Last 3 months (${activity.recentRange}) Activity averaged ${formatNumber(activity.recentAvg, 1)}, down ${formatPctAbs(activity.changePct)} from ${formatNumber(activity.priorAvg, 1)} in the prior 3 months (${activity.priorRange}).`,
    );
  }

  if (participants?.changePct !== null && participants?.changePct !== undefined && participants.changePct <= -25) {
    add(
      'participants-drop',
      'warn',
      '参与者规模收缩',
      'Participant count shrank',
      `近 3 个月（${participants.recentRange}）月均参与者 ${formatNumber(participants.recentAvg, 0)}，较此前 3 个月（${participants.priorRange}）${formatNumber(participants.priorAvg, 0)} 下降 ${formatPctAbs(participants.changePct)}。`,
      `Last 3 months (${participants.recentRange}) averaged ${formatNumber(participants.recentAvg, 0)} participants per month, down ${formatPctAbs(participants.changePct)} from ${formatNumber(participants.priorAvg, 0)} in the prior 3 months (${participants.priorRange}).`,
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
      `Last 3 months (${newContributors.recentRange}) averaged ${formatNumber(newContributors.recentAvg, 1)} new contributors per month, down ${formatPctAbs(newContributors.changePct)} from ${formatNumber(newContributors.priorAvg, 1)} in the prior 3 months (${newContributors.priorRange}).`,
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
    const evidenceEn =
      features.closeRatio !== null && features.issuesNewSum >= 10 && features.closeRatio < 0.6
        ? `In the last 3 months, ${formatNumber(features.issuesNewSum, 0)} issues were opened and ${formatNumber(features.issuesClosedSum, 0)} closed (close rate ${Math.round(features.closeRatio * 100)}%).`
        : `The monthly open-issue gap grew by ${formatNumber(Math.abs(features.backlogImprovement), 1)} versus the prior 3 months (${formatNumber(features.issuesNewSum, 0)} opened / ${formatNumber(features.issuesClosedSum, 0)} closed).`;
    add(
      'issue-backlog',
      severity,
      'Issue 关闭率偏低 / 积压扩大',
      'Issue closure rate is low or backlog is growing',
      evidence,
      evidenceEn,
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
    const evidenceEn =
      responseRecent !== null && features.issuesNewSum >= 5 && responseRecent < 0.5
        ? `Last 3 months (${issueResponse7d.recentRange}) had only a ${Math.round(responseRecent * 100)}% 7-day issue response rate (below 50%).`
        : `Last 3 months (${issueResponse7d.recentRange}) 7-day issue response rate fell from ${Math.round((responsePrior ?? 0) * 100)}% in the prior 3 months (${issueResponse7d.priorRange}) to ${Math.round((responseRecent ?? 0) * 100)}% (down ${Math.abs(Math.round(((responseRecent ?? 0) - (responsePrior ?? 0)) * 100))} pp).`;
    add(
      'issue-response-slow',
      'warn',
      'Issue 响应偏慢',
      'Issue response is slow',
      evidence,
      evidenceEn,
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
      `Last 3 months (${stars.recentRange}) averaged ${formatNumber(stars.recentAvg, 0)} new stars per month, down ${formatPctAbs(stars.changePct)} from ${formatNumber(stars.priorAvg, 0)} in the prior 3 months (${stars.priorRange}).`,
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
      `This repository's latest metric period is ${features.latestPeriod}, about ${diff} months behind the catalog's latest period ${latestPeriod}.`,
    );
  }

  const affectedQuality = anomaliesAffectingRepoMetrics(repo?.metrics, qualityAnomalies);
  if (affectedQuality.length > 0) {
    const qualityFlag = qualityAnomalyFlag(affectedQuality);
    if (qualityFlag && !flags.some((flag) => flag.id === qualityFlag.id)) flags.push(qualityFlag);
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

const CONFIDENCE_LABELS_EN = {
  high: 'High',
  medium: 'Medium',
  low: 'Low',
  insufficient: 'Insufficient',
};

export function buildHealthSummary(health, features, lang = 'zh') {
  const en = lang === 'en';
  const verdictText = en
    ? VERDICT_META[health.verdict]?.labelEn ?? VERDICT_META.insufficient.labelEn
    : verdictLabel(health.verdict);
  if (health.score === null) {
    if (features.seriesMonths === 0) {
      return en
        ? 'No OpenDigger monthly metrics are available, so no health score can be computed; judge the project using basic GitHub information and its documentation.'
        : 'OpenDigger 暂无可用的月度指标，无法计算健康分；请结合 GitHub 基础信息与项目文档自行判断。';
    }
    return en
      ? `OpenDigger metric coverage is insufficient (${features.latestMetricCount}/10 metrics in the latest period, ${Math.round(health.dataCoverage * 100)}% dimension coverage), so no health score is shown.`
      : `OpenDigger 指标覆盖不足（最新周期可用 ${features.latestMetricCount}/10 项，维度覆盖 ${Math.round(health.dataCoverage * 100)}%），暂不给出健康分。`;
  }

  const confidence = en
    ? CONFIDENCE_LABELS_EN[health.confidence] ?? health.confidence
    : CONFIDENCE_LABELS_ZH[health.confidence];
  const parts = [];
  if (en) {
    if (health.liveGuardrail?.downgraded && typeof health.historicalScore === 'number') {
      parts.push(
        `Overall health score ${health.score.toFixed(1)} (${verdictText}, confidence ${confidence}; downgraded from historical OpenDigger score ${health.historicalScore.toFixed(1)} by the live activity guardrail). `,
      );
    } else {
      parts.push(
        `Overall health score ${health.score.toFixed(1)} (${verdictText}, confidence ${confidence}). `,
      );
    }
  } else if (health.liveGuardrail?.downgraded && typeof health.historicalScore === 'number') {
    parts.push(
      `综合健康分 ${health.score.toFixed(1)}（${verdictText}，置信度${confidence}；受实时活跃护栏限制，由历史 OpenDigger 分 ${health.historicalScore.toFixed(1)} 降级）。`,
    );
  } else {
    parts.push(
      `综合健康分 ${health.score.toFixed(1)}（${verdictText}，置信度${confidence}）。`,
    );
  }

  const scored = DIMENSION_KEYS.map((key) => ({ key, score: health.dimensions[key] })).filter(
    (item) => item.score !== null && item.score !== undefined,
  );
  if (scored.length > 0) {
    if (en) {
      parts.push(
        `${scored.map((item) => `${DIMENSION_META[item.key].labelEn} ${item.score.toFixed(1)}`).join(', ')}. `,
      );
    } else {
      parts.push(
        `${scored.map((item) => `${DIMENSION_META[item.key].labelZh} ${item.score.toFixed(1)}`).join('、')}。`,
      );
    }
    if (scored.length >= 2) {
      const sorted = [...scored].sort((a, b) => b.score - a.score);
      const best = sorted[0];
      const worst = sorted[sorted.length - 1];
      if (en) {
        parts.push(
          `The relative strength is ${DIMENSION_META[best.key].labelEn} (${best.score.toFixed(1)}), and the relative weak spot is ${DIMENSION_META[worst.key].labelEn} (${worst.score.toFixed(1)}). `,
        );
      } else {
        parts.push(
          `相对强项是${DIMENSION_META[best.key].labelZh}（${best.score.toFixed(1)}），相对短板是${DIMENSION_META[worst.key].labelZh}（${worst.score.toFixed(1)}）。`,
        );
      }
    }
  }

  if (features.openrank?.changePct !== null && features.openrank?.changePct !== undefined) {
    if (en) {
      const dir = features.openrank.changePct > 0 ? 'up' : features.openrank.changePct < 0 ? 'down' : 'flat';
      const delta =
        features.openrank.changePct === 0 ? '' : ` ${formatPctAbs(features.openrank.changePct)}`;
      parts.push(
        `The 3-month average OpenRank is ${formatNumber(features.openrank.recentAvg, 2)}, ${dir}${delta} versus the prior 3 months. `,
      );
    } else {
      const dir = features.openrank.changePct > 0 ? '上升' : features.openrank.changePct < 0 ? '下降' : '持平';
      const delta =
        features.openrank.changePct === 0 ? '' : ` ${formatPctAbs(features.openrank.changePct)}`;
      parts.push(
        `近 3 个月 OpenRank 均值 ${formatNumber(features.openrank.recentAvg, 2)}，较此前 3 个月${dir}${delta}。`,
      );
    }
  }

  const notable = health.flags.filter((flag) => flag.severity === 'risk' || flag.severity === 'warn');
  if (en) {
    if (notable.length > 0) {
      parts.push(
        `${notable.length} risk/warning signal(s): ${notable.map((flag) => flag.label_en).join(', ')}.`,
      );
    } else if (health.flags.length > 0) {
      parts.push(`${health.flags.length} data note(s); no obvious risk signals found.`);
    } else {
      parts.push('No obvious risk signals found.');
    }
  } else if (notable.length > 0) {
    parts.push(
      `发现 ${notable.length} 项风险/预警信号：${notable.map((flag) => flag.label_zh).join('、')}。`,
    );
  } else if (health.flags.length > 0) {
    parts.push(`有 ${health.flags.length} 项数据提示，未发现明显风险信号。`);
  } else {
    parts.push('未发现明显风险信号。');
  }

  return en ? parts.join('').trim() : parts.join('');
}

/**
 * Compute transparent Health Model v1.1 scores for an entire catalog:
 * 1) 5 dimension percentile scores (0..100) + weighted average `rawScore`
 * 2) Monotonic piecewise-quantile calibration `rawScore -> historicalScore`
 * 3) Live GitHub activity summary + explicit guardrails `historicalScore -> score`
 * Returns { healthByKey: Map<lowercase full_name, health>, catalog: {...} }.
 */
export function computeCatalogHealth(repos, options = {}) {
  const list = Array.isArray(repos) ? repos : [];
  const asOf = typeof options.asOf === 'string' && Number.isFinite(Date.parse(options.asOf)) ? options.asOf : null;
  const entries = list.map((repo) => {
    const key = typeof repo?.full_name === 'string' ? repo.full_name.toLowerCase() : '';
    const features = computeFeatures(repo);
    return {
      repo,
      key,
      features,
      freshness: asOf ? getMetricsFreshness(features.latestPeriod, asOf) : null,
    };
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

  // Pass 1: dimension scores & pre-calibration rawScore for every repo.
  const drafts = entries.map((entry) => {
    const dimensionDetails = buildDimensionScores(entry.features, pools);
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

    const rawScore =
      dataCoverage >= MIN_OVERALL_COVERAGE
        ? roundTo(weightedSum / dataCoverage, 1)
        : null;
    const rawConfidence = confidenceFor(dataCoverage, entry.features.seriesMonths);
    const confidence = entry.freshness
      ? capConfidenceForFreshness(rawConfidence, entry.freshness)
      : rawConfidence;
    return { ...entry, dimensions, dataCoverage, rawScore, confidence };
  });

  const calibration = buildCalibration(
    drafts.map((item) => item.rawScore).filter((value) => value !== null),
  );
  const referenceQuantiles = buildReferenceQuantiles(pools, REFERENCE_QUANTILE_STEPS);

  const healthByKey = new Map();
  const verdictCounts = Object.fromEntries(Object.keys(VERDICT_META).map((key) => [key, 0]));
  const verdictsBeforeGuardrails = Object.fromEntries(
    Object.keys(VERDICT_META).map((key) => [key, 0]),
  );
  const confidenceCounts = { high: 0, medium: 0, low: 0, insufficient: 0 };
  const liveActivityCounts = { active: 0, quiet: 0, stale: 0, archived: 0, unknown: 0 };
  const domainCounts = {};
  let liveGuardrailTriggered = 0;
  let liveGuardrailDowngraded = 0;

  // Pass 2: calibrate rawScore -> historicalScore, apply live guardrails, emit flags & summaries.
  for (const item of drafts) {
    const { repo, key, features, dimensions, dataCoverage, rawScore, confidence, freshness } = item;
    const historicalScore = rawScore !== null ? calibrateRawScore(rawScore, calibration) : null;
    const historicalVerdict = scoreToVerdict(historicalScore);
    verdictsBeforeGuardrails[historicalVerdict] += 1;

    const liveActivity = computeLiveActivity(repo?.live ?? null);
    liveActivityCounts[liveActivity.status] = (liveActivityCounts[liveActivity.status] ?? 0) + 1;

    const { score, verdict, liveGuardrail, guardrailFlag } = applyLiveGuardrail(
      historicalScore,
      repo?.live ?? null,
      liveActivity,
    );
    if (liveGuardrail) {
      liveGuardrailTriggered += 1;
      if (liveGuardrail.downgraded) liveGuardrailDowngraded += 1;
    }

    const draft = { score, dimensions, dataCoverage };
    const flags = buildRiskFlags(repo, features, draft, {
      latestPeriod,
      qualityAnomalies: options.qualityAnomalies ?? [],
    });
    if (freshness && freshness.available && (freshness.stale || freshness.expired)) {
      const expired = Boolean(freshness.expired);
      const id = expired ? 'sample-expired' : 'sample-stale';
      if (!flags.some((flag) => flag.id === id)) {
        flags.push({
          id,
          severity: 'warn',
          label_zh: expired ? 'OpenDigger 月度样本已过期' : 'OpenDigger 月度样本滞后',
          label_en: expired ? 'Expired OpenDigger monthly sample' : 'Stale OpenDigger monthly sample',
          evidence: `OpenDigger 最新指标周期为 ${freshness.latestPeriod}，距评估月份 ${freshness.asOfPeriod} 约 ${freshness.lagMonths} 个月（超过 ${FRESHNESS_POLICY.metricsExpiredAfterMonths} 个月视为过期，不应当作当前高置信数据）。`,
          evidence_en: `Latest OpenDigger metric period is ${freshness.latestPeriod}, about ${freshness.lagMonths} months behind ${freshness.asOfPeriod} (over ${FRESHNESS_POLICY.metricsExpiredAfterMonths} months is expired and must not be called current high-confidence data).`,
        });
        const order = { risk: 0, warn: 1, info: 2 };
        flags.sort((a, b) => order[a.severity] - order[b.severity] || a.id.localeCompare(b.id));
      }
    }
    if (guardrailFlag) {
      flags.push(guardrailFlag);
      const order = { risk: 0, warn: 1, info: 2 };
      flags.sort((a, b) => order[a.severity] - order[b.severity] || a.id.localeCompare(b.id));
    }

    const health = {
      score,
      rawScore,
      historicalScore,
      verdict,
      verdictLabel: verdictLabel(verdict),
      confidence,
      dataCoverage,
      dimensions,
      flags,
      summary: '',
      liveActivity,
      liveGuardrail,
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
      asOf,
      total,
      withScore,
      verdictCounts,
      verdictsBeforeGuardrails,
      confidenceCounts,
      liveActivityCounts,
      liveGuardrailTriggered,
      liveGuardrailDowngraded,
      domainCounts,
      calibration,
      referenceQuantiles,
    },
  };
}

export function buildHealthModelMeta(catalog = null) {
  return {
    ...HEALTH_MODEL,
    calibration: catalog?.calibration ?? HEALTH_MODEL.calibration,
    referenceQuantiles: catalog?.referenceQuantiles ?? HEALTH_MODEL.referenceQuantiles,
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
  normalization: 'percentile within catalog (average rank for ties; 0-100) + piecewise-quantile calibration onto [20, 95]',
  windowMonths: WINDOW_MONTHS,
  dimensionMinConfidence: DIMENSION_MIN_CONFIDENCE,
  minOverallCoverage: MIN_OVERALL_COVERAGE,
  calibration: {
    method: 'piecewise-quantile-anchors',
    range: CALIBRATION_RANGE,
    sampleSize: 0,
    anchors: [],
  },
  referenceQuantiles: {
    steps: REFERENCE_QUANTILE_STEPS,
    quantiles: Array.from({ length: REFERENCE_QUANTILE_STEPS }, (_, index) =>
      roundTo(index / (REFERENCE_QUANTILE_STEPS - 1), 4),
    ),
    components: {},
  },
  liveGuardrails: LIVE_GUARDRAIL_THRESHOLDS,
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
