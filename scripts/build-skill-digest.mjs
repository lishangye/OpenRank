#!/usr/bin/env node
/**
 * Build the compact, read-only digests that back the Tabbit skills
 * (`skills/openrank-repo-checkup`, `skills/openrank-weekly-radar`).
 *
 * The full site data is agent-hostile by size: `index.json` is ~230 KB of
 * positional compact arrays, `insights.json` carries long bilingual reasons and
 * per-repo shards are one request per repository. These digests give a browser
 * agent small, already-decoded JSON files it can read in a single request:
 *
 *   public/data/skill-radar.json            four insight groups (≤6 items each), ~18 KB
 *   public/data/skill-catalog.json          domain index + lookups + file URLs, ~11 KB
 *   public/data/skill-catalog/<domain>.json one file per domain, ~3–27 KB each
 *
 * Everything is derived from `index.json` + `insights.json` + `meta.json`, so
 * the digests can never disagree with the site. `npm run build` runs this
 * script before Vite, so the GitHub Pages workflow (sync → build) always ships
 * freshly generated digests. Existing public/data files are never modified, and
 * the generated digests are intentionally gitignored (built on every build).
 *
 * Usage: `node scripts/build-skill-digest.mjs` (also `npm run skill:digest`).
 */
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { decodeIndexEntry } from './lib/data.mjs';
import { DOMAIN_CATALOG } from './lib/domain.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const DATA_DIR = path.join(ROOT, 'public', 'data');
const CATALOG_DIR_NAME = 'skill-catalog';
const SITE = 'https://lishangye.github.io/OpenRank';
const RAW_BASE = 'https://raw.githubusercontent.com/lishangye/OpenRank/main/public/data';
const SCHEMA_VERSION = 1;

const RADAR_GROUPS = [
  { key: 'rising', labelZh: '上升最快', labelEn: 'Rising fastest' },
  { key: 'newEntrants', labelZh: '新项目雷达', labelEn: 'New entrants' },
  { key: 'warnings', labelZh: '风险预警', labelEn: 'Risk warnings' },
  { key: 'forecasts', labelZh: '预测上升', labelEn: 'Forecast risers' },
];

function trimText(text, max) {
  if (typeof text !== 'string') return '';
  const clean = text.replace(/\s+/g, ' ').trim();
  return clean.length > max ? `${clean.slice(0, max - 1)}…` : clean;
}

function numberOrNull(value) {
  return typeof value === 'number' && Number.isFinite(value) ? value : null;
}

function repoUrl(fullName) {
  return `${SITE}/repo/${fullName}/`;
}

function domainMeta(key) {
  return (
    DOMAIN_CATALOG.find((item) => item.key === key) ?? {
      key: 'other',
      labelZh: '其他',
      labelEn: 'Other',
    }
  );
}

function slimRepo(entry) {
  const health = entry.health ?? {};
  const dims = health.dimensions ?? {};
  const forecast = entry.forecast ?? {};
  const live = entry.live ?? {};
  const flags = Array.isArray(health.flags) ? health.flags : [];
  return {
    fullName: entry.full_name,
    desc: trimText(entry.description, 72),
    language: entry.language || null,
    domain: entry.domain || 'other',
    stars: numberOrNull(entry.stars),
    openrank: numberOrNull(entry.openrank),
    healthScore: numberOrNull(health.score),
    verdict: health.verdict || 'insufficient',
    verdictLabel: health.verdictLabel || '',
    confidence: health.confidence || 'insufficient',
    dims: {
      activity: numberOrNull(dims.activity),
      community: numberOrNull(dims.community),
      growth: numberOrNull(dims.growth),
      sustainability: numberOrNull(dims.sustainability),
      influence: numberOrNull(dims.influence),
    },
    riskCount: flags.length,
    riskWarn: flags.filter((f) => f.severity === 'warn' || f.severity === 'high').length,
    forecastDirection: forecast.direction || null,
    forecastChangePct: numberOrNull(forecast.changePct),
    liveStatus: live.liveActivity?.status || health.liveActivity?.status || null,
    url: repoUrl(entry.full_name),
  };
}

function slimInsightItem(item, byName) {
  const entry = byName.get(item.full_name) ?? null;
  const domain = entry?.domain || 'other';
  const meta = domainMeta(domain);
  return {
    fullName: item.full_name,
    url: repoUrl(item.full_name),
    language: entry?.language || null,
    domain,
    domainLabelZh: meta.labelZh,
    domainLabelEn: meta.labelEn,
    stars: numberOrNull(entry?.stars),
    openrank: numberOrNull(entry?.openrank),
    healthScore: numberOrNull(item.score ?? entry?.health?.score),
    verdict: item.verdict || entry?.health?.verdict || 'insufficient',
    verdictLabel: item.verdictLabel || entry?.health?.verdictLabel || '',
    openrankChangePct: numberOrNull(item.openrankChangePct),
    starsChangePct: numberOrNull(item.starsChangePct),
    activityChangePct: numberOrNull(item.activityChangePct),
    riskCount: numberOrNull(item.riskCount),
    reason: trimText(item.reason, 160),
    reasonEn: trimText(item.reasonEn, 180),
  };
}

/**
 * Pure builder: derive all digest documents from already-parsed site data.
 * Returns `{ radar, catalogIndex, domainFiles }` where `domainFiles` is a map
 * of `<domain>.json` -> object. Never throws on missing insight groups.
 */
export function buildSkillDigest(index, insights, meta = {}) {
  const decoded = (Array.isArray(index?.repos) ? index.repos : [])
    .map((raw) => decodeIndexEntry(raw))
    .filter(Boolean);
  const byName = new Map(decoded.map((entry) => [entry.full_name, entry]));
  const generatedAt = meta.generatedAt || index?.generatedAt || insights?.generatedAt || null;
  const latestPeriod = meta.latestPeriod || null;

  const groups = RADAR_GROUPS.map(({ key, labelZh, labelEn }) => {
    const rawItems = Array.isArray(insights?.[key]) ? insights[key] : [];
    const items = rawItems.slice(0, 6).map((item) => slimInsightItem(item, byName));
    return { key, labelZh, labelEn, count: items.length, items };
  });

  const radar = {
    schemaVersion: SCHEMA_VERSION,
    kind: 'openrank-skill-radar',
    site: `${SITE}/`,
    generatedAt,
    latestPeriod,
    windowMonths: numberOrNull(insights?.windowMonths),
    note: '四组榜单来自站内 insights.json，每个榜单最多 6 条；generatedAt 为数据生成时间（UTC）。',
    groups,
  };

  const domainEntries = DOMAIN_CATALOG.map((meta_) => {
    const repos = decoded
      .filter((entry) => (entry.domain || 'other') === meta_.key)
      .sort(
        (a, b) =>
          (b.health?.score ?? -1) - (a.health?.score ?? -1) ||
          (b.stars ?? 0) - (a.stars ?? 0) ||
          a.full_name.localeCompare(b.full_name),
      )
      .map(slimRepo);
    return { meta: meta_, repos };
  });

  const domainFiles = {};
  const domains = [];
  for (const { meta: meta_, repos } of domainEntries) {
    const fileName = `${meta_.key}.json`;
    domainFiles[fileName] = {
      schemaVersion: SCHEMA_VERSION,
      kind: 'openrank-skill-catalog',
      generatedAt,
      latestPeriod,
      domain: meta_.key,
      domainLabelZh: meta_.labelZh,
      domainLabelEn: meta_.labelEn,
      count: repos.length,
      note: '按健康分从高到低排序（同分按 Stars）。完整维度与预测见每个仓库的 report url。',
      repos,
    };
    domains.push({
      key: meta_.key,
      labelZh: meta_.labelZh,
      labelEn: meta_.labelEn,
      count: repos.length,
      url: `${SITE}/data/${CATALOG_DIR_NAME}/${fileName}`,
      rawUrl: `${RAW_BASE}/${CATALOG_DIR_NAME}/${fileName}`,
    });
  }

  const catalogIndex = {
    schemaVersion: SCHEMA_VERSION,
    kind: 'openrank-skill-catalog-index',
    site: `${SITE}/`,
    generatedAt,
    latestPeriod,
    count: decoded.length,
    reportUrlTemplate: `${SITE}/repo/{owner}/{repo}/`,
    radar: {
      url: `${SITE}/data/skill-radar.json`,
      rawUrl: `${RAW_BASE}/skill-radar.json`,
    },
    domains,
    // lowercased fullName -> domain key, so an agent can go from "owner/repo"
    // to the right domain file in one lookup instead of reading all of them.
    lookup: Object.fromEntries(
      decoded
        .map((entry) => [entry.full_name.toLowerCase(), entry.domain || 'other'])
        .sort((a, b) => a[0].localeCompare(b[0])),
    ),
    fields: {
      fullName: 'owner/repo',
      healthScore: '综合健康分 0–100',
      verdict: 'excellent | good | fair | caution | insufficient',
      confidence: 'high | medium | low | insufficient',
      dims: '五维：activity 活跃 / community 社区 / growth 成长 / sustainability 可持续 / influence 影响力（0–100）',
      riskWarn: 'warn/high 级别风险信号数量',
      forecastDirection: 'rising | stable | declining（未来 6 个月 OpenRank 预测方向）',
    },
  };

  return { radar, catalogIndex, domainFiles };
}

function readJson(filePath) {
  return JSON.parse(readFileSync(filePath, 'utf8'));
}

export function writeSkillDigest({ dataDir = DATA_DIR } = {}) {
  const index = readJson(path.join(dataDir, 'index.json'));
  const metaPath = path.join(dataDir, 'meta.json');
  const insightsPath = path.join(dataDir, 'insights.json');
  const meta = existsSync(metaPath) ? readJson(metaPath) : {};
  const insights = existsSync(insightsPath) ? readJson(insightsPath) : {};
  const { radar, catalogIndex, domainFiles } = buildSkillDigest(index, insights, meta);

  const catalogDir = path.join(dataDir, CATALOG_DIR_NAME);
  mkdirSync(catalogDir, { recursive: true });
  writeFileSync(path.join(dataDir, 'skill-radar.json'), `${JSON.stringify(radar)}\n`);
  writeFileSync(path.join(dataDir, 'skill-catalog.json'), `${JSON.stringify(catalogIndex)}\n`);
  for (const [fileName, doc] of Object.entries(domainFiles)) {
    writeFileSync(path.join(catalogDir, fileName), `${JSON.stringify(doc)}\n`);
  }
  return { radar, catalogIndex, domainFiles };
}

function main() {
  const { radar, catalogIndex, domainFiles } = writeSkillDigest();
  const sizes = Object.fromEntries(
    Object.entries(domainFiles).map(([name, doc]) => [name, Buffer.byteLength(JSON.stringify(doc))]),
  );
  console.log(
    `[skill-digest] radar groups=${radar.groups.map((g) => `${g.key}:${g.count}`).join(' ')} ` +
      `catalog=${catalogIndex.count} repos across ${catalogIndex.domains.length} domains`,
  );
  console.log(`[skill-digest] domain bytes ${JSON.stringify(sizes)}`);
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main();
}
