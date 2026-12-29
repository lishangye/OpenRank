export interface OpenDiggerSource {
  readonly id: string;
  readonly baseUrl: string;
  readonly version: string;
  readonly label: string;
}

export const OPENDIGGER_SOURCE: OpenDiggerSource;
export const DATA_PIPELINE_VERSION: string;
export const GITHUB_LIVE_SOURCE: string;
export const FRESHNESS_POLICY: {
  readonly metricsFreshMaxLagMonths: number;
  readonly metricsExpiredAfterMonths: number;
  readonly forecastExpiredAfterMonths: number;
  readonly liveFreshMaxAgeDays: number;
  readonly liveExpiredAfterDays: number;
};
