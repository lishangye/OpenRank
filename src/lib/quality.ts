import {
  anomaliesAffectingRepoMetrics,
  applyQualityToForecast,
  detectCrossMonthAnomalies,
  qualityAnomaliesFromMeta,
  qualityAnomalyFlag,
  type QualityAnomaly,
} from '../../scripts/lib/quality.mjs';
import type { DatasetMeta } from '../types';

export {
  anomaliesAffectingRepoMetrics,
  applyQualityToForecast,
  detectCrossMonthAnomalies,
  qualityAnomaliesFromMeta,
  qualityAnomalyFlag,
  type QualityAnomaly,
};

export function metaQualityAnomalies(meta: DatasetMeta | null | undefined): QualityAnomaly[] {
  return qualityAnomaliesFromMeta(meta);
}
