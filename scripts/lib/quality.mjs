/**
 * Catalog-wide cross-month data quality checks.
 * Detects same-batch paired samples where two or more independent count metrics
 * jump >=3x in the same direction across the same consecutive month boundary.
 * This is a display/safety signal only: raw values are never modified and no
 * root cause is inferred.
 */
import { monthIndexOf } from './freshness.mjs';

export const QUALITY_METRIC_FIELDS = [
  'stars',
  'activity',
  'participants',
  'attention',
  'issuesNew',
  'issuesClosed',
  'changeRequests',
  'newContributors',
];

export const QUALITY_POLICY = Object.freeze({
  minPaired: 50,
  jumpFactor: 3,
  minShare: 2 / 3,
  minFields: 2,
  fields: QUALITY_METRIC_FIELDS,
});

function finite(value) {
  return typeof value === 'number' && Number.isFinite(value);
}

function median(values) {
  if (!Array.isArray(values) || values.length === 0) return null;
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  const value = sorted.length % 2 === 1 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2;
  return Math.round(value * 100) / 100;
}

function metricsByPeriod(metrics) {
  const map = new Map();
  if (!Array.isArray(metrics)) return map;
  for (const row of metrics) {
    if (!row || typeof row.period !== 'string' || monthIndexOf(row.period) === null) continue;
    map.set(row.period, row);
  }
  return map;
}

/**
 * @param {Array<{metrics?: Array<Record<string, unknown>>}>} repos
 * @param {{minPaired?: number, jumpFactor?: number, minShare?: number, minFields?: number, fields?: string[]}} options
 */
export function detectCrossMonthAnomalies(repos, options = {}) {
  const minPaired = Number.isFinite(options.minPaired) ? options.minPaired : QUALITY_POLICY.minPaired;
  const factor = Number.isFinite(options.jumpFactor) ? options.jumpFactor : QUALITY_POLICY.jumpFactor;
  const minShare = Number.isFinite(options.minShare) ? options.minShare : QUALITY_POLICY.minShare;
  const minFields = Number.isFinite(options.minFields) ? options.minFields : QUALITY_POLICY.minFields;
  const fields = Array.isArray(options.fields) ? options.fields : QUALITY_METRIC_FIELDS;
  const list = Array.isArray(repos) ? repos : [];

  const periodMaps = list.map((repo) => metricsByPeriod(repo?.metrics));
  const periods = new Set();
  for (const map of periodMaps) {
    for (const period of map.keys()) periods.add(period);
  }
  const sortedPeriods = [...periods].sort();
  const anomalies = [];

  for (let i = 0; i < sortedPeriods.length - 1; i += 1) {
    const fromPeriod = sortedPeriods[i];
    const toPeriod = sortedPeriods[i + 1];
    const fromIndex = monthIndexOf(fromPeriod);
    const toIndex = monthIndexOf(toPeriod);
    if (fromIndex === null || toIndex === null || toIndex - fromIndex !== 1) continue;

    const flaggedByDirection = { up: [], down: [] };
    for (const field of fields) {
      let paired = 0;
      let up = 0;
      let down = 0;
      const prevValues = [];
      const currValues = [];
      for (const map of periodMaps) {
        const prev = map.get(fromPeriod)?.[field];
        const curr = map.get(toPeriod)?.[field];
        if (!finite(prev) || !finite(curr) || prev <= 0) continue;
        paired += 1;
        prevValues.push(prev);
        currValues.push(curr);
        if (curr >= prev * factor) up += 1;
        else if (prev >= curr * factor) down += 1;
      }
      if (paired < minPaired) continue;
      const direction = up >= down ? 'up' : 'down';
      const jumps = direction === 'up' ? up : down;
      const jumpShare = jumps / paired;
      if (jumpShare >= minShare) {
        flaggedByDirection[direction].push({
          field,
          paired,
          jumps,
          jumpShare: Math.round(jumpShare * 1000) / 1000,
          medianFrom: median(prevValues),
          medianTo: median(currValues),
        });
      }
    }

    for (const direction of ['up', 'down']) {
      const flagged = flaggedByDirection[direction];
      if (flagged.length < minFields) continue;
      const fieldNames = new Set(flagged.map((item) => item.field));
      let pairedRepos = 0;
      for (const map of periodMaps) {
        const prevRow = map.get(fromPeriod);
        const currRow = map.get(toPeriod);
        if (!prevRow || !currRow) continue;
        const hasPair = [...fieldNames].some(
          (field) =>
            finite(prevRow[field]) &&
            finite(currRow[field]) &&
            prevRow[field] > 0,
        );
        if (hasPair) pairedRepos += 1;
      }
      anomalies.push({
        id: `${fromPeriod}->${toPeriod}:${direction}`,
        fromPeriod,
        toPeriod,
        period: `${fromPeriod}→${toPeriod}`,
        direction,
        fields: flagged,
        pairedRepos,
        sampleSize: pairedRepos,
      });
    }
  }
  anomalies.sort(
    (a, b) =>
      a.fromPeriod.localeCompare(b.fromPeriod) ||
      a.toPeriod.localeCompare(b.toPeriod) ||
      a.direction.localeCompare(b.direction),
  );
  return anomalies;
}

export function qualityAnomaliesFromMeta(meta) {
  const raw = meta?.monitoring?.qualityAnomalies;
  if (!Array.isArray(raw)) return [];
  return raw.filter(
    (item) =>
      item &&
      typeof item === 'object' &&
      typeof item.fromPeriod === 'string' &&
      typeof item.toPeriod === 'string' &&
      Array.isArray(item.fields) &&
      item.fields.length >= 2,
  );
}

/**
 * Return anomalies whose paired month values are present in a repository's
 * metric series (used to scope flags/forecast downgrade deterministically).
 */
export function anomaliesAffectingRepoMetrics(metrics, anomalies) {
  const list = Array.isArray(anomalies) ? anomalies : [];
  if (list.length === 0) return [];
  const map = metricsByPeriod(metrics);
  const affected = [];
  for (const anomaly of list) {
    const prev = map.get(anomaly.fromPeriod);
    const curr = map.get(anomaly.toPeriod);
    if (!prev || !curr) continue;
    const fields = Array.isArray(anomaly.fields)
      ? anomaly.fields.map((item) => (typeof item === 'string' ? item : item?.field)).filter(Boolean)
      : [];
    const hasPair = fields.some(
      (field) => finite(prev[field]) && finite(curr[field]) && prev[field] > 0,
    );
    if (hasPair) affected.push(anomaly);
  }
  return affected;
}

export function qualityAnomalyFlag(anomalies) {
  const list = Array.isArray(anomalies) ? anomalies : [];
  if (list.length === 0) return null;
  const periods = list.map((item) => item.period ?? `${item.fromPeriod}→${item.toPeriod}`).join('、');
  const periodsEn = list.map((item) => item.period ?? `${item.fromPeriod}→${item.toPeriod}`).join(', ');
  const fields = [
    ...new Set(
      list.flatMap((item) =>
        Array.isArray(item.fields)
          ? item.fields.map((field) => (typeof field === 'string' ? field : field?.field)).filter(Boolean)
          : [],
      ),
    ),
  ];
  const samples = Math.max(...list.map((item) => Number(item.pairedRepos ?? item.sampleSize ?? 0)), 0);
  return {
    id: 'quality-cross-month-anomaly',
    severity: 'warn',
    label_zh: '跨月数据质量异常（仅作提示）',
    label_en: 'Cross-month data-quality anomaly (notice only)',
    evidence: `期间 ${periods} 的同批配对样本（约 ${samples} 个仓库）中，${fields.join('、')} 等字段出现大比例同向三倍突变；不推断上游或具体成因，跨月比较可能偏移，不能作为实际增长或维护承诺。`,
    evidence_en: `Across ${periodsEn}, a large share of the same paired repositories (~${samples}) showed same-direction 3x jumps in ${fields.join(', ')}; no upstream cause is inferred. Cross-month comparisons may be skewed and must not be treated as actual growth or a maintenance promise.`,
    evidencePeriods: list.map((item) => item.period ?? `${item.fromPeriod}→${item.toPeriod}`),
    evidenceFields: fields,
  };
}

/**
 * Downgrade forecast confidence when its input window spans an anomalous month
 * pair, preserving the original forecast values and marking it as reference-only.
 */
export function applyQualityToForecast(forecast, anomalies, metrics) {
  if (!forecast || typeof forecast !== 'object') return forecast;
  const affected = anomaliesAffectingRepoMetrics(metrics, anomalies);
  if (affected.length === 0) return forecast;
  const confidence =
    forecast.confidence === 'high'
      ? 'medium'
      : forecast.confidence === 'medium'
        ? 'low'
        : forecast.confidence;
  return {
    ...forecast,
    confidence,
    qualityAdjusted: true,
    qualityPeriods: [...new Set(affected.map((item) => item.period ?? `${item.fromPeriod}→${item.toPeriod}`))],
  };
}
