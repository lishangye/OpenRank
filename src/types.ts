export type Segment = 'radar' | 'legacy' | 'established' | 'high-score';
export type ReviewSource = 'llm' | 'rule';
export type RepoSource = 'legacy' | 'github' | 'manual' | 'curated';

export type Domain =
  | 'ai'
  | 'frontend'
  | 'backend'
  | 'database'
  | 'devops'
  | 'mobile'
  | 'learning'
  | 'tools'
  | 'other';

export type DimensionKey = 'activity' | 'community' | 'growth' | 'sustainability' | 'influence';

export type VerdictKey = 'excellent' | 'good' | 'fair' | 'caution' | 'insufficient';

export type ConfidenceKey = 'high' | 'medium' | 'low' | 'insufficient';

export type RiskSeverity = 'info' | 'warn' | 'risk';

export interface RepoMetric {
  period: string;
  openrank: number | null;
  stars: number | null;
  activity: number | null;
  attention: number | null;
  participants: number | null;
  issueResponse7d: number | null;
  issuesNew: number | null;
  issuesClosed: number | null;
  changeRequests: number | null;
  newContributors: number | null;
}

export interface RiskFlag {
  id: string;
  severity: RiskSeverity;
  label_zh: string;
  label_en: string;
  evidence: string;
  evidence_en?: string;
  evidencePeriods?: string[];
  evidenceFields?: string[];
}

export type LiveActivityStatus = 'active' | 'quiet' | 'stale' | 'archived' | 'unknown';

export interface FieldStatus {
  source: string;
  sourceVersion?: string;
  status: 'measured' | 'missing' | 'fallback' | 'seed' | 'cached';
  latestPeriod: string | null;
  missing?: boolean;
  fetchedAt?: string | null;
  fallbackFrom?: string | null;
  fallbackPeriod?: string | null;
  error?: string;
  value?: number | boolean | null;
}

export interface MetricsSourceInfo {
  id: string;
  baseUrl: string;
  version: string;
  fetchedAt?: string;
  windowMonths?: number;
}

export interface DataFreshness {
  asOf: string | null;
  latestPeriod: string | null;
  lagMonths: number | null;
  stale: boolean;
  expired: boolean;
  status: string;
  forecastExpired?: boolean;
}

export interface LiveActivity {
  status: LiveActivityStatus;
  daysSincePush: number | null;
  daysSinceRelease: number | null;
  activityScore: number | null;
}

export type LiveGuardrailRule = 'archived' | 'disabled' | 'inactive-365d' | 'stale-180d';

export interface LiveGuardrail {
  rule: LiveGuardrailRule;
  capScore: number;
  capVerdict: 'caution' | 'fair';
  downgraded: boolean;
  historicalScore: number;
  historicalVerdict: VerdictKey;
  reason_zh: string;
  reason_en: string;
}

export interface LiveRelease {
  tag: string;
  publishedAt: string | null;
  url: string | null;
}

export interface LiveInfo {
  fetchedAt: string;
  pushedAt: string | null;
  updatedAt: string | null;
  createdAt: string | null;
  archived: boolean;
  disabled: boolean;
  forks: number | null;
  openIssues: number | null;
  defaultBranch: string | null;
  license: string | null;
  topics: string[];
  homepage: string | null;
  releaseStatus: 'ok' | 'none' | 'not_checked';
  latestRelease: LiveRelease | null;
  liveActivity?: LiveActivity;
  flags: RiskFlag[];
}

export type ForecastDirection = 'rising' | 'stable' | 'falling';

export interface ForecastPoint {
  month: string;
  openrank: number;
}

export interface ForecastInfo {
  horizonMonths: number;
  method: string;
  sourcePeriod: string;
  sourceValue: number;
  points: ForecastPoint[];
  direction: ForecastDirection;
  changePct: number | null;
  confidence: ConfidenceKey;
  backtestMape: number | null;
  backtestPoints: number;
  volatilityPct: number | null;
  bandPct: number;
  sourceId?: string;
  expired?: boolean;
  freshnessStatus?: string;
  qualityAdjusted?: boolean;
  qualityPeriods?: string[];
}

export interface HealthInfo {
  score: number | null;
  rawScore?: number | null;
  historicalScore?: number | null;
  verdict: VerdictKey;
  verdictLabel: string;
  confidence: ConfidenceKey;
  dataCoverage: number;
  dimensions: Record<DimensionKey, number | null>;
  flags: RiskFlag[];
  summary: string;
  summaryEn?: string;
  summaryZh?: string;
  liveActivity?: LiveActivity;
  liveGuardrail?: LiveGuardrail | null;
}

export interface LiveSummary {
  pushedAt: string | null;
  archived: boolean;
  disabled: boolean;
  license: string | null;
  topics: string[];
  releaseStatus: 'ok' | 'none' | 'not_checked';
  latestRelease: LiveRelease | null;
  liveActivity?: LiveActivity;
  flags: RiskFlag[];
}

export interface ForecastSummary {
  direction: ForecastDirection;
  changePct: number | null;
  confidence: ConfidenceKey;
  sourcePeriod: string;
  expired?: boolean;
  freshnessStatus?: string;
}

/** Lightweight catalog entry loaded from public/data/index.json. */
export interface IndexRepo {
  full_name: string;
  owner: string;
  repo: string;
  description: string | null;
  language: string | null;
  stars: number | null;
  openrank: number | null;
  period: string | null;
  tags: string[];
  segments: Segment[];
  domain: Domain;
  source: RepoSource;
  aliases?: string[];
  createdAt: string | null;
  pushedAt: string | null;
  health: HealthInfo;
  dataFreshness?: DataFreshness;
  live: LiveSummary | null;
  forecast: ForecastSummary | null;
}

/** Full per-repo detail loaded on demand from public/data/repos/<slug>.json. */
export interface Repo extends Omit<IndexRepo, 'live' | 'forecast'> {
  addedAt: string | null;
  metrics: RepoMetric[];
  metricsSource?: MetricsSourceInfo;
  fieldStatus?: Record<string, FieldStatus>;
  live: LiveInfo | null;
  forecast: ForecastInfo | null;
  forecastReason: string | null;
  review: string;
  review_en?: string;
  review_zh?: string;
  reviewSource: ReviewSource;
}

export interface InsightPick {
  full_name: string;
  reason: string;
  reasonEn?: string;
  score: number | null;
  verdict: VerdictKey;
  verdictLabel: string;
  verdictLabelEn?: string;
  openrankChangePct: number | null;
  starsChangePct: number | null;
  activityChangePct: number | null;
  riskCount: number;
}

export interface Insights {
  generatedAt: string;
  windowMonths: number;
  method?: string;
  rising: InsightPick[];
  newEntrants: InsightPick[];
  warnings: InsightPick[];
  forecasts: InsightPick[];
}

export interface CalibrationAnchor {
  quantile: number;
  raw: number;
  calibrated: number;
}

export interface HealthModelCalibration {
  method: string;
  range: [number, number];
  sampleSize: number;
  anchors: CalibrationAnchor[];
}

export interface HealthModelReferenceQuantiles {
  steps: number;
  quantiles: number[];
  components: Record<string, number[]>;
}

export interface DatasetMeta {
  generatedAt: string;
  latestPeriod?: string | null;
  dataSource?: Record<string, unknown>;
  monitoring?: Record<string, unknown>;
  liveFetchedAt?: string | null;
  reviewsUpdatedAt?: string;
  counts?: {
    total?: number;
    legacy?: number;
    established?: number;
    radar?: number;
    highScore?: number;
    withOpenrank?: number;
    withMetrics?: number;
    withCompleteMetrics?: number;
    withHealth?: number;
    highConfidence?: number;
    withLive?: number;
    liveArchived?: number;
    liveInactive?: number;
    liveActivity?: Record<LiveActivityStatus, number>;
    liveGuardrailTriggered?: number;
    liveGuardrailDowngraded?: number;
    withForecast?: number;
    withFreshForecast?: number;
    expiredForecasts?: number;
    renamedRepos?: number;
    aliases?: number;
    expiredSamples?: number;
    forecastDirections?: Record<string, number>;
    languages?: number;
    domains?: Record<string, number>;
    verdicts?: Record<string, number>;
    verdictsBeforeGuardrails?: Record<string, number>;
    confidence?: Record<string, number>;
    reviews?: {
      total?: number;
      llm?: number;
      rule?: number;
    };
  };
  sources?: Record<string, unknown>;
  healthModel?: Record<string, unknown> & {
    version?: string;
    overallWeights?: Partial<Record<DimensionKey, number>>;
    dimensions?: Record<
      DimensionKey,
      {
        labelZh?: string;
        labelEn?: string;
        weight?: number;
        descriptionZh?: string;
        components?: Array<{ key: string; labelZh?: string; weight: number }>;
      }
    >;
    windowMonths?: number;
    dimensionMinConfidence?: number;
    minOverallCoverage?: number;
    calibration?: HealthModelCalibration;
    referenceQuantiles?: HealthModelReferenceQuantiles;
    liveGuardrails?: {
      archived?: { capScore: number; capVerdict: 'caution' | 'fair' };
      disabled?: { capScore: number; capVerdict: 'caution' | 'fair' };
      inactive365d?: { minDays: number; capScore: number; capVerdict: 'caution' | 'fair' };
      stale180d?: { minDays: number; capScore: number; capVerdict: 'caution' | 'fair' };
    };
    verdictThresholds?: Record<string, number | null>;
  };
  insights?: Record<string, number>;
  warnings?: string[];
}
