import type { IndexRepo, InsightPick, Repo } from '../types';
import {
  containsHan,
  formatScore,
  formatSignedPercent,
  localizedConfidenceLabel,
  localizedFlagEvidence,
  localizedFlagLabel,
  localizedVerdictLabel,
  windowStats,
} from './health';
import type { Lang } from './i18nDict';

/**
 * Return a pick reason in the requested language. English never falls back to
 * stored Chinese insight text; if reasonEn is absent we derive a grounded
 * sentence from the pick metrics and (when available) the catalog repo.
 */
export function formatInsightReason(
  pick: InsightPick,
  lang: Lang,
  repo?: IndexRepo | Repo,
): string {
  if (lang === 'zh') return pick.reason;
  if (pick.reasonEn && !containsHan(pick.reasonEn)) return pick.reasonEn;

  const verdict = localizedVerdictLabel(pick.verdict, 'en');
  const scoreText = pick.score === null ? 'insufficient data' : formatScore(pick.score);
  const changeParts: string[] = [];
  if (pick.openrankChangePct !== null) {
    changeParts.push(`OpenRank ${formatSignedPercent(pick.openrankChangePct)}`);
  }
  if (pick.starsChangePct !== null) {
    changeParts.push(`Stars ${formatSignedPercent(pick.starsChangePct)}`);
  }
  if (pick.activityChangePct !== null) {
    changeParts.push(`Activity ${formatSignedPercent(pick.activityChangePct)}`);
  }

  if (repo) {
    const metrics = 'metrics' in repo && Array.isArray(repo.metrics) ? repo.metrics : [];
    const openrank = windowStats(metrics, 'openrank');
    const notableFlags = (repo.health.flags ?? []).filter(
      (flag) => flag.severity === 'risk' || flag.severity === 'warn',
    );
    if (/风险|预警/.test(pick.reason) && notableFlags.length > 0) {
      const primary = notableFlags[0];
      const prefix =
        notableFlags.length > 1
          ? `Risk signals (${notableFlags.length}): ${localizedFlagLabel(primary, 'en')}`
          : `Risk signal: ${localizedFlagLabel(primary, 'en')}`;
      return `${prefix} — ${localizedFlagEvidence(primary, 'en')} Health score ${scoreText} (${verdict}).`;
    }
    if (/预测/.test(pick.reason) && repo.forecast && 'points' in repo.forecast) {
      const forecast = repo.forecast;
      const finalPoint = forecast.points[forecast.points.length - 1];
      return `Forecast OpenRank changes ${formatSignedPercent(forecast.changePct)} over ${forecast.horizonMonths} months (from ${forecast.sourcePeriod} to about ${finalPoint?.month ?? forecast.sourcePeriod}), confidence ${localizedConfidenceLabel(forecast.confidence, 'en')}; current health score ${scoreText} (${verdict}).`;
    }
    if (/新项目|雷达|创建/.test(pick.reason) && repo.createdAt) {
      const created = repo.createdAt.slice(0, 10);
      const fallbackChange =
        pick.openrankChangePct !== null
          ? `OpenRank over 3 months ${formatSignedPercent(pick.openrankChangePct)}`
          : 'OpenRank change unavailable';
      return `Created on GitHub ${created}, health score ${scoreText} (${verdict}); ${fallbackChange}.`;
    }
    if (openrank?.changePct !== null && openrank?.changePct !== undefined) {
      return `3-month average OpenRank is ${openrank.recentAvg?.toFixed(2) ?? '—'}, ${formatSignedPercent(openrank.changePct)} versus the prior 3 months; health score ${scoreText} (${verdict}).`;
    }
  }

  const changeText =
    changeParts.length > 0 ? `; ${changeParts.join(', ')}` : '';
  const riskText =
    pick.riskCount > 0 ? `; ${pick.riskCount} risk/warn signal(s)` : '';
  return `Health score ${scoreText} (${verdict})${changeText}${riskText}.`;
}

export function formatInsightVerdictLabel(pick: InsightPick, lang: Lang): string {
  if (lang === 'en') {
    return pick.verdictLabelEn && !containsHan(pick.verdictLabelEn)
      ? pick.verdictLabelEn
      : localizedVerdictLabel(pick.verdict, 'en');
  }
  return pick.verdictLabel;
}
