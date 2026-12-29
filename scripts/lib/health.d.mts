import type {
  ConfidenceKey,
  DatasetMeta,
  DimensionKey,
  HealthInfo,
  LiveActivity,
  LiveGuardrailRule,
  LiveInfo,
  RepoMetric,
  RiskFlag,
  RiskSeverity,
  VerdictKey,
} from '../../src/types';

export const HEALTH_MODEL_VERSION: '1.1';
export const CALIBRATION_RANGE: [number, number];
export const CALIBRATION_TARGETS: Array<{
  quantile: number;
  calibrated: number;
}>;
export const REFERENCE_QUANTILE_STEPS: number;

export interface GuardrailThresholds {
  archived: { capScore: number; capVerdict: 'caution' | 'fair' };
  disabled: { capScore: number; capVerdict: 'caution' | 'fair' };
  inactive365d: { minDays: number; capScore: number; capVerdict: 'caution' | 'fair' };
  stale180d: { minDays: number; capScore: number; capVerdict: 'caution' | 'fair' };
}

export const LIVE_GUARDRAIL_THRESHOLDS: GuardrailThresholds;
export const DIMENSION_KEYS: DimensionKey[];
export const DIMENSION_META: Record<
  DimensionKey,
  {
    labelZh: string;
    labelEn: string;
    weight: number;
    descriptionZh: string;
    descriptionEn: string;
  }
>;
export const OVERALL_WEIGHTS: Record<DimensionKey, number>;
export const COMPONENT_DEFINITIONS: Record<
  DimensionKey,
  Array<{ key: string; labelZh: string; weight: number; source: string }>
>;
export const VERDICT_META: Record<
  VerdictKey,
  { labelZh: string; labelEn: string; minScore: number | null }
>;
export const CONFIDENCE_LABELS_ZH: Record<ConfidenceKey, string>;
export const DIMENSION_MIN_CONFIDENCE: number;
export const MIN_OVERALL_COVERAGE: number;
export const WINDOW_MONTHS: number;
export const METRIC_FIELDS: Array<Exclude<keyof RepoMetric, 'period'>>;

export interface WindowStats {
  latest: number | null;
  latestPeriod: string | null;
  recentAvg: number | null;
  priorAvg: number | null;
  changePct: number | null;
  recentPoints: number;
  priorPoints: number;
  recentRange: string | null;
  priorRange: string | null;
  recentValues: number[];
  priorValues: number[];
}

export interface Features {
  stats: Record<string, WindowStats | null>;
  metrics: RepoMetric[];
  openrank: WindowStats | null;
  stars: WindowStats | null;
  activity: WindowStats | null;
  attention: WindowStats | null;
  participants: WindowStats | null;
  issueResponse7d: WindowStats | null;
  issuesNew: {
    recentSum: number;
    priorSum: number;
    recentCount: number;
    priorCount: number;
  };
  issuesClosed: {
    recentSum: number;
    priorSum: number;
    recentCount: number;
    priorCount: number;
  };
  issuesNewSum: number | null;
  issuesClosedSum: number | null;
  closeRatio: number | null;
  newContributorRatio: number | null;
  backlogImprovement: number | null;
  newContributors: WindowStats | null;
  latestPeriod: string | null;
  latestMetricCount: number;
  seriesMonths: number;
  repoStars: number | null;
}

export interface CalibrationAnchor {
  quantile: number;
  raw: number;
  calibrated: number;
}

export interface Calibration {
  method: string;
  range: [number, number];
  sampleSize: number;
  anchors: CalibrationAnchor[];
}

export interface GuardrailResult {
  score: number | null;
  verdict: VerdictKey;
  liveGuardrail: HealthInfo['liveGuardrail'];
  guardrailFlag: RiskFlag | null;
}

export function roundTo(value: number | null | undefined, digits?: number): number | null;
export function sortMetrics(metrics: RepoMetric[] | null | undefined): RepoMetric[];
export function windowStats(
  metrics: RepoMetric[] | null | undefined,
  field: Exclude<keyof RepoMetric, 'period'> | string,
  window?: number,
): WindowStats | null;
export function percentileScore(
  value: number | null | undefined,
  sampleValues: Array<number | null | undefined>,
  options?: { lowerIsBetter?: boolean },
): number | null;
export function computeQuantile(sortedValues: number[] | null | undefined, q: number): number | null;
export function buildQuantileArray(
  values: Array<number | null | undefined> | null | undefined,
  steps?: number,
): number[];
export function buildCalibration(
  rawScores: Array<number | null | undefined> | null | undefined,
  targets?: Array<{ quantile: number; calibrated: number }>,
): Calibration;
export function calibrateRawScore(
  rawScore: number | null,
  calibrationOrAnchors: unknown,
): number | null;
export function buildReferenceQuantiles(
  pools: Map<string, number[]> | Record<string, number[]> | null | undefined,
  steps?: number,
): {
  steps: number;
  quantiles: number[];
  components: Record<string, number[]>;
};
export function scoreFromQuantiles(
  value: number | null | undefined,
  quantiles: number[] | null | undefined,
): number | null;
export function resolveGuardrails(meta?: DatasetMeta | null): GuardrailThresholds;
export function applyLiveGuardrail(
  historicalScore: number | null,
  live: LiveInfo | null | Record<string, unknown> | null,
  liveActivity?: LiveActivity | null,
  thresholds?: GuardrailThresholds,
): GuardrailResult;
export function computeFeatures(
  repo: { metrics?: RepoMetric[] | null; stars?: number | null } | null | undefined,
): Features;
export function componentValue(componentKey: string, features: Features): number | null;
export function scoreToVerdict(score: number | null | undefined): VerdictKey;
export function verdictLabel(verdict: string | null | undefined): string;
export function confidenceFor(dataCoverage: number, seriesMonths: number): ConfidenceKey;
export function buildDimensionScores(
  features: Features,
  pools: Map<string, number[]>,
): Record<DimensionKey, { score: number | null; confidence: number }>;
export function buildRiskFlags(
  repo: unknown,
  features: Features,
  healthDraft: {
    score: number | null;
    dimensions: Record<DimensionKey, number | null>;
    dataCoverage: number;
  },
  options: { latestPeriod: string | null },
): RiskFlag[];
export function buildHealthSummary(health: HealthInfo, features: Features, lang?: 'zh' | 'en'): string;
export function computeCatalogHealth(repos: unknown[], options?: { asOf?: string | null; qualityAnomalies?: unknown[] }): {
  healthByKey: Map<string, HealthInfo>;
  catalog: Record<string, unknown>;
};
export function buildHealthModelMeta(catalog?: Record<string, unknown> | null): Record<string, unknown>;
export const HEALTH_MODEL: Record<string, unknown>;
export function formatNumber(value: number | null, digits?: number): string;
export function formatSignedPct(value: number | null): string;
export const METRIC_FIELD_LABELS_ZH: Record<string, string>;

export type { RiskSeverity, LiveGuardrailRule };
