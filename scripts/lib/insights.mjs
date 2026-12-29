/**
 * Momentum / risk radar picks. Pure module — no Node/network dependencies.
 */
import { DOMAIN_LABELS } from './domain.mjs';
import {
  WINDOW_MONTHS,
  VERDICT_META,
  computeFeatures,
  formatNumber,
  formatSignedPct,
  verdictLabel,
} from './health.mjs';
import { formatDateOnly } from './data.mjs';
import { getForecastFreshness } from './freshness.mjs';

function parseTime(value) {
  if (typeof value !== 'string') return null;
  const time = Date.parse(value);
  return Number.isFinite(time) ? time : null;
}

function notifyCount(flags) {
  const list = Array.isArray(flags) ? flags : [];
  return list.filter((flag) => flag.severity === 'risk' || flag.severity === 'warn').length;
}

function changePhrase(value, upWord = '上升', downWord = '下降', flatWord = '持平') {
  if (value === null || value === undefined || !Number.isFinite(value)) return null;
  if (value > 0) return `${upWord} ${formatSignedPct(value).replace('+', '')}`;
  if (value < 0) return `${downWord} ${formatSignedPct(value).replace('-', '')}`;
  return flatWord;
}

function verdictEn(verdict) {
  return VERDICT_META[verdict]?.labelEn ?? VERDICT_META.insufficient.labelEn;
}

const DOMAIN_LABELS_EN = {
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

function basePick(repo, health, features, reason, reasonEn = reason) {
  return {
    full_name: repo.full_name,
    reason,
    reasonEn,
    score: health.score,
    verdict: health.verdict,
    verdictLabel: verdictLabel(health.verdict),
    verdictLabelEn: verdictEn(health.verdict),
    openrankChangePct: features.openrank?.changePct ?? null,
    starsChangePct: features.stars?.changePct ?? null,
    activityChangePct: features.activity?.changePct ?? null,
    riskCount: notifyCount(health.flags),
  };
}

function buildRisingCandidates(entries) {
  const candidates = [];
  for (const entry of entries) {
    const { repo, health, features } = entry;
    if (health.score === null) continue;
    const changePct = features.openrank?.changePct;
    const recentAvg = features.openrank?.recentAvg;
    const priorAvg = features.openrank?.priorAvg;
    if (changePct === null || changePct === undefined || changePct <= 0) continue;
    if (recentAvg === null || recentAvg === undefined || recentAvg < 1) continue;
    if (priorAvg === null || priorAvg === undefined) continue;
    // Smooth tiny bases so a repo going 1 -> 2 does not outrank 80 -> 100.
    const smoothed = ((recentAvg - priorAvg) / (Math.abs(priorAvg) + 5)) * 100;
    const parts = [
      `近 3 个月 OpenRank 均值 ${formatNumber(recentAvg, 2)}，较此前 3 个月 ${formatSignedPct(changePct)}`,
    ];
    const starsChange = features.stars?.changePct;
    if (starsChange !== null && starsChange !== undefined) {
      parts.push(`Stars 月度增速 ${formatSignedPct(starsChange)}`);
    }
    const activityChange = features.activity?.changePct;
    if (activityChange !== null && activityChange !== undefined && Math.abs(activityChange) >= 5) {
      parts.push(`Activity ${formatSignedPct(activityChange)}`);
    }
    parts.push(`健康分 ${health.score.toFixed(1)}（${verdictLabel(health.verdict)}）`);
    const reason = `${parts.join('；')}。`;
    const partsEn = [
      `3-month average OpenRank ${formatNumber(recentAvg, 2)}, ${formatSignedPct(changePct)} versus the prior 3 months`,
    ];
    if (starsChange !== null && starsChange !== undefined) {
      partsEn.push(`monthly star growth ${formatSignedPct(starsChange)}`);
    }
    if (activityChange !== null && activityChange !== undefined && Math.abs(activityChange) >= 5) {
      partsEn.push(`Activity ${formatSignedPct(activityChange)}`);
    }
    partsEn.push(
      `health score ${health.score.toFixed(1)} (${verdictEn(health.verdict)})`,
    );
    const reasonEn = `${partsEn.join('; ')}.`;
    candidates.push({
      pick: basePick(repo, health, features, reason, reasonEn),
      smoothed,
      recentAvg,
      changePct,
    });
  }
  candidates.sort(
    (a, b) =>
      b.smoothed - a.smoothed ||
      b.recentAvg - a.recentAvg ||
      b.changePct - a.changePct ||
      a.pick.full_name.localeCompare(b.pick.full_name),
  );
  return candidates;
}

function isNewProject(repo, referenceTime) {
  if (Array.isArray(repo.segments) && repo.segments.includes('radar')) return true;
  const created = parseTime(repo.createdAt);
  if (created !== null) return created >= Date.parse('2021-01-01T00:00:00Z');
  const added = parseTime(repo.addedAt);
  if (added !== null && referenceTime !== null) return referenceTime - added <= 45 * 86_400_000;
  return false;
}

function buildNewEntrantCandidates(entries, { referenceTime, exclude }) {
  const candidates = [];
  for (const entry of entries) {
    const { repo, health, features } = entry;
    if (health.score === null || health.score < 50) continue;
    if (exclude.has(repo.full_name.toLowerCase())) continue;
    if (!isNewProject(repo, referenceTime)) continue;
    if (health.flags.some((flag) => flag.severity === 'risk')) continue;
    const created = formatDateOnly(repo.createdAt);
    const parts = [];
    parts.push(created ? `GitHub 创建于 ${created}` : '新仓库雷达收录');
    parts.push(`健康分 ${health.score.toFixed(1)}（${verdictLabel(health.verdict)}）`);
    const change = changePhrase(features.openrank?.changePct);
    if (change) parts.push(`OpenRank 近 3 月${change}`);
    const domain = DOMAIN_LABELS[repo.domain];
    if (domain) parts.push(domain);
    const reason = `${parts.join('，')}。`;
    const partsEn = [];
    partsEn.push(created ? `Created on GitHub ${created}` : 'Added by the new-repo radar');
    partsEn.push(`health score ${health.score.toFixed(1)} (${verdictEn(health.verdict)})`);
    const changeEn = changePhrase(features.openrank?.changePct, 'up', 'down', 'flat');
    if (changeEn) partsEn.push(`OpenRank over 3 months ${changeEn}`);
    const domainEn = DOMAIN_LABELS_EN[repo.domain];
    if (domainEn) partsEn.push(domainEn);
    const reasonEn = `${partsEn.join(', ')}.`;
    candidates.push({
      pick: basePick(repo, health, features, reason, reasonEn),
      score: health.score,
      changePct: features.openrank?.changePct ?? -Infinity,
    });
  }
  candidates.sort(
    (a, b) =>
      b.score - a.score ||
      b.changePct - a.changePct ||
      a.pick.full_name.localeCompare(b.pick.full_name),
  );
  return candidates;
}

function buildWarningCandidates(entries) {
  const candidates = [];
  for (const entry of entries) {
    const { repo, health, features } = entry;
    const notableFlags = health.flags.filter(
      (flag) => flag.severity === 'risk' || flag.severity === 'warn',
    );
    const openrankChange = features.openrank?.changePct ?? null;
    const activityChange = features.activity?.changePct ?? null;
    const hasRealRisk = notableFlags.some((flag) => flag.id !== 'missing-metrics');
    const decliningOpenrank = openrankChange !== null && openrankChange <= -10;
    const decliningActivity = activityChange !== null && activityChange <= -25;
    if (!hasRealRisk && !decliningOpenrank && !decliningActivity) continue;
    // Missing-metrics-only picks without any real decline are not warning picks.
    const realFlags = notableFlags.filter((flag) => flag.id !== 'missing-metrics');
    let reason;
    let reasonEn;
    if (realFlags.length > 0) {
      const primary = realFlags[0];
      reason =
        realFlags.length > 1
          ? `风险信号（共 ${realFlags.length} 项）：${primary.label_zh} —— ${primary.evidence}`
          : `风险信号：${primary.label_zh} —— ${primary.evidence}`;
      const primaryEn = primary.evidence_en || primary.label_en;
      reasonEn =
        realFlags.length > 1
          ? `Risk signals (${realFlags.length}): ${primary.label_en} — ${primaryEn}`
          : `Risk signal: ${primary.label_en} — ${primaryEn}`;
    } else if (decliningOpenrank) {
      reason = `近 3 个月 OpenRank 均值 ${formatNumber(features.openrank.recentAvg, 2)}，较此前 3 个月 ${formatNumber(features.openrank.priorAvg, 2)} ${formatSignedPct(openrankChange)}；健康分 ${health.score === null ? '数据不足' : `${health.score.toFixed(1)}（${verdictLabel(health.verdict)}）`}。`;
      reasonEn = `The 3-month average OpenRank is ${formatNumber(features.openrank.recentAvg, 2)}, ${formatSignedPct(openrankChange)} from ${formatNumber(features.openrank.priorAvg, 2)} in the prior 3 months; health score ${health.score === null ? 'insufficient' : `${health.score.toFixed(1)} (${verdictEn(health.verdict)})`}.`;
    } else {
      reason = `近 3 个月 Activity 均值 ${formatNumber(features.activity.recentAvg, 1)}，较此前 3 个月 ${formatNumber(features.activity.priorAvg, 1)} ${formatSignedPct(activityChange)}；健康分 ${health.score === null ? '数据不足' : `${health.score.toFixed(1)}（${verdictLabel(health.verdict)}）`}。`;
      reasonEn = `The 3-month average Activity is ${formatNumber(features.activity.recentAvg, 1)}, ${formatSignedPct(activityChange)} from ${formatNumber(features.activity.priorAvg, 1)} in the prior 3 months; health score ${health.score === null ? 'insufficient' : `${health.score.toFixed(1)} (${verdictEn(health.verdict)})`}.`;
    }
    const riskSeverity = health.flags.some((flag) => flag.severity === 'risk') ? 2 : 1;
    const scoreSort = health.score === null ? 101 : health.score;
    candidates.push({
      pick: basePick(repo, health, features, reason, reasonEn),
      riskSeverity,
      openrankChange: openrankChange ?? 0,
      activityChange: activityChange ?? 0,
      scoreSort,
    });
  }
  candidates.sort(
    (a, b) =>
      b.riskSeverity - a.riskSeverity ||
      a.openrankChange - b.openrankChange ||
      a.activityChange - b.activityChange ||
      a.scoreSort - b.scoreSort ||
      a.pick.full_name.localeCompare(b.pick.full_name),
  );
  return candidates;
}

function buildForecastCandidates(entries, { exclude, asOf }) {
  const confidenceWeight = { high: 1.2, medium: 1, low: 0.6 };
  const candidates = [];
  for (const entry of entries) {
    const { repo, health, features } = entry;
    const forecast = repo.forecast;
    if (!forecast || typeof forecast !== 'object') continue;
    if (getForecastFreshness(forecast, asOf).expired) continue;
    if (forecast.direction !== 'rising') continue;
    if (forecast.changePct === null || forecast.changePct < 5) continue;
    if (health.score === null) continue;
    if (exclude.has(repo.full_name.toLowerCase())) continue;
    if (health.flags.some((flag) => flag.severity === 'risk' && flag.id !== 'missing-metrics')) continue;
    const finalPoint = forecast.points[forecast.points.length - 1];
    const mapeText =
      forecast.backtestMape === null ? '回测样本不足' : `回测 MAPE ${formatNumber(forecast.backtestMape, 1)}%`;
    const reason = `预测未来 ${forecast.horizonMonths} 个月 OpenRank（自 ${forecast.sourcePeriod} 的 ${formatNumber(forecast.sourceValue, 2)} 至 ${finalPoint.month} 约 ${formatNumber(finalPoint.openrank, 2)}）变化 ${formatSignedPct(forecast.changePct)}，置信度${forecast.confidence}，${mapeText}；当前健康分 ${health.score.toFixed(1)}（${verdictLabel(health.verdict)}）。`;
    const mapeTextEn =
      forecast.backtestMape === null
        ? 'insufficient backtest samples'
        : `backtest MAPE ${formatNumber(forecast.backtestMape, 1)}%`;
    const reasonEn = `Forecast OpenRank for the next ${forecast.horizonMonths} months (from ${formatNumber(forecast.sourceValue, 2)} in ${forecast.sourcePeriod} to about ${formatNumber(finalPoint.openrank, 2)} in ${finalPoint.month}) changes ${formatSignedPct(forecast.changePct)}, confidence ${forecast.confidence}, ${mapeTextEn}; current health score ${health.score.toFixed(1)} (${verdictEn(health.verdict)}).`;
    const pick = basePick(repo, health, features, reason, reasonEn);
    pick.sourcePeriod = forecast.sourcePeriod;
    pick.forecastConfidence = forecast.confidence;
    candidates.push({
      pick,
      scoreSort: forecast.changePct * (confidenceWeight[forecast.confidence] ?? 0.6),
      changePct: forecast.changePct,
    });
  }
  candidates.sort(
    (a, b) =>
      b.scoreSort - a.scoreSort ||
      b.changePct - a.changePct ||
      a.pick.full_name.localeCompare(b.pick.full_name),
  );
  return candidates;
}

export function buildInsights(repos, { generatedAt, limit = 6 } = {}) {
  const list = Array.isArray(repos) ? repos : [];
  const timestamp =
    typeof generatedAt === 'string' && Number.isFinite(Date.parse(generatedAt))
      ? generatedAt
      : new Date().toISOString();
  const referenceTime = Date.parse(timestamp);

  const entries = list
    .filter((repo) => repo && typeof repo.full_name === 'string' && repo.health)
    .map((repo) => ({
      repo,
      health: repo.health,
      features: computeFeatures(repo),
    }));

  const risingCandidates = buildRisingCandidates(entries);
  const rising = risingCandidates.slice(0, limit).map((item) => item.pick);

  const warningCandidates = buildWarningCandidates(entries);
  const warnings = warningCandidates.slice(0, limit).map((item) => item.pick);

  const excluded = new Set([
    ...rising.map((pick) => pick.full_name.toLowerCase()),
    ...warnings.map((pick) => pick.full_name.toLowerCase()),
  ]);
  const newEntrantCandidates = buildNewEntrantCandidates(entries, {
    referenceTime,
    exclude: excluded,
  });
  const newEntrants = newEntrantCandidates.slice(0, limit).map((item) => item.pick);

  const forecastExcluded = new Set([
    ...excluded,
    ...newEntrants.map((pick) => pick.full_name.toLowerCase()),
  ]);
  const forecastCandidates = buildForecastCandidates(entries, { exclude: forecastExcluded, asOf: timestamp });
  let forecasts = forecastCandidates.slice(0, limit).map((item) => item.pick);
  if (forecasts.length === 0) {
    forecasts = buildForecastCandidates(entries, { exclude: new Set(), asOf: timestamp })
      .slice(0, limit)
      .map((item) => item.pick);
  }

  return {
    generatedAt: timestamp,
    windowMonths: WINDOW_MONTHS,
    method:
      '近 3 个月均值对比此前 3 个月均值；上升榜使用平滑动量 (recent-prior)/(|prior|+5) 排序；新项目为 2021 年后创建或来自新仓库雷达的高分项目；风险预警优先展示 OpenRank/活跃度下滑与数据化风险信号；预测榜展示未来 6 个月 OpenRank 上升且预期变化 ≥ +5% 且未过期的项目，按预期变化 × 置信度权重（高 1.2 / 中 1 / 低 0.6）排序（低置信度项目仍可入选；过期预测不展示，锚定最新采样月，非相对今天）。',
    rising,
    newEntrants,
    warnings,
    forecasts,
  };
}

export { buildInsightPickForTest as _buildInsightPickForTest };
function buildInsightPickForTest(repo, health, features, reason, reasonEn) {
  return basePick(repo, health, features, reason, reasonEn);
}
