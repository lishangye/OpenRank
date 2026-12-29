import type { DimensionKey, Repo } from '../types';
import type { Lang } from './i18nDict';
import { repoAliasGroup, toggleRepoInList } from './aliasPrefs';
import {
  CONFIDENCE_LABELS,
  CONFIDENCE_LABELS_EN,
  DIMENSION_LABELS,
  DIMENSION_LABELS_EN,
  DIMENSION_ORDER,
  VERDICT_LABELS_EN,
  formatScore,
  formatSignedPercent,
  localizedFlagEvidence,
  localizedFlagLabel,
  notableRiskCount,
  windowStats,
} from './health';

export const MAX_COMPARE = 3;

export interface ToggleCompareResult {
  list: string[];
  added: boolean;
  limitReached: boolean;
}

export function toggleCompareList(
  list: string[],
  fullName: string,
  max = MAX_COMPARE,
  aliases: string[] = [],
): ToggleCompareResult {
  return toggleRepoInList(list, { full_name: fullName, aliases }, max);
}

export interface ResolvedCompare {
  found: Repo[];
  missing: string[];
  overflow: string[];
}

export interface SplitCompareNames {
  wanted: string[];
  overflow: string[];
}

/** Split unique, shape-valid names into the first `max` to load and the rest beyond the limit. */
export function splitCompareNames(
  names: string[],
  catalog: ReadonlyArray<CompareCatalogRef> = [],
  max = MAX_COMPARE,
): SplitCompareNames {
  const byKey = new Map<string, CompareCatalogRef>();
  for (const entry of catalog) {
    for (const name of repoAliasGroup(entry)) byKey.set(name.toLowerCase(), entry);
  }
  const wanted: string[] = [];
  const overflow: string[] = [];
  const seen = new Set<string>();
  for (const raw of names) {
    const name = typeof raw === 'string' ? raw.trim() : '';
    const key = name.toLowerCase();
    if (!key || !key.includes('/')) continue;
    const identity = byKey.get(key)?.full_name.toLowerCase() ?? key;
    if (seen.has(identity)) continue;
    seen.add(identity);
    if (wanted.length < max) wanted.push(name);
    else overflow.push(name);
  }
  return { wanted, overflow };
}

export interface CompareCatalogRef {
  full_name: string;
  aliases?: string[];
}

/** Canonicalize unloaded names beyond the limit, dropping duplicates of compared repos. */
export function resolveCompareOverflow(
  overflow: string[],
  found: ReadonlyArray<CompareCatalogRef>,
  catalog: ReadonlyArray<CompareCatalogRef> = [],
): string[] {
  const byKey = new Map<string, CompareCatalogRef>();
  for (const entry of [...catalog, ...found]) {
    for (const name of repoAliasGroup(entry)) byKey.set(name.toLowerCase(), entry);
  }
  const seen = new Set(
    found.flatMap((repo) => repoAliasGroup(repo).map((name) => name.toLowerCase())),
  );
  const result: string[] = [];
  for (const raw of overflow) {
    const name = raw.trim();
    const key = name.toLowerCase();
    if (!key || !key.includes('/')) continue;
    const entry = byKey.get(key);
    const canonical = entry?.full_name ?? name;
    const canonicalKey = canonical.toLowerCase();
    if (seen.has(canonicalKey)) continue;
    for (const alias of entry ? repoAliasGroup(entry) : [canonical]) {
      seen.add(alias.toLowerCase());
    }
    result.push(canonical);
  }
  return result;
}

export function resolveCompareRepos(repos: Repo[], names: string[]): ResolvedCompare {
  const map = new Map<string, Repo>();
  for (const repo of repos) {
    map.set(repo.full_name.toLowerCase(), repo);
    for (const alias of repo.aliases ?? []) map.set(alias.toLowerCase(), repo);
  }
  const found: Repo[] = [];
  const missing: string[] = [];
  const seenNames = new Set<string>();
  const seenCanonical = new Set<string>();
  for (const name of names) {
    const key = name.trim().toLowerCase();
    if (!key || !key.includes('/') || seenNames.has(key)) continue;
    seenNames.add(key);
    const repo = map.get(key);
    if (!repo) {
      missing.push(name.trim());
      continue;
    }
    const canonicalKey = repo.full_name.toLowerCase();
    if (seenCanonical.has(canonicalKey)) continue;
    seenCanonical.add(canonicalKey);
    found.push(repo);
  }
  return {
    found: found.slice(0, MAX_COMPARE),
    missing,
    overflow: found.slice(MAX_COMPARE).map((repo) => repo.full_name),
  };
}

/**
 * Return the index set of the best (maximum non-null, or minimum if lowerIsBetter)
 * value in a row. Ties return multiple indices.
 */
export function findBestIndices(
  values: Array<number | null | undefined>,
  { lowerIsBetter = false } = {},
): Set<number> {
  let best: number | null = null;
  for (const value of values) {
    if (typeof value !== 'number' || !Number.isFinite(value)) continue;
    if (best === null || (lowerIsBetter ? value < best : value > best)) best = value;
  }
  const indices = new Set<number>();
  if (best === null) return indices;
  values.forEach((value, index) => {
    if (typeof value === 'number' && Number.isFinite(value) && value === best) indices.add(index);
  });
  return indices;
}

export interface CompareConclusion {
  headline: string;
  points: string[];
}

function bestRepoByDimension(repos: Repo[], dimension: DimensionKey): { repo: Repo; score: number } | null {
  let best: { repo: Repo; score: number } | null = null;
  for (const repo of repos) {
    const score = repo.health?.dimensions?.[dimension];
    if (typeof score !== 'number' || !Number.isFinite(score)) continue;
    if (best === null || score > best.score) best = { repo, score };
  }
  return best;
}

export function buildCompareConclusion(
  repos: Repo[],
  lang: Lang = 'zh',
): CompareConclusion {
  const en = lang === 'en';
  const list = repos.slice(0, MAX_COMPARE);
  if (list.length < 2) {
    return {
      headline: en
        ? 'Select at least 2 projects with data to generate a selection conclusion.'
        : '至少选择 2 个有数据的项目才能生成选型结论。',
      points: [],
    };
  }

  const verdictOf = (repo: Repo) =>
    en ? VERDICT_LABELS_EN[repo.health.verdict] : repo.health.verdictLabel;
  const confidenceOf = (repo: Repo) =>
    en ? CONFIDENCE_LABELS_EN[repo.health.confidence] : CONFIDENCE_LABELS[repo.health.confidence];
  const dimensionLabel = (dimension: DimensionKey) =>
    en ? DIMENSION_LABELS_EN[dimension] : DIMENSION_LABELS[dimension];
  const joinList = (items: string[]) => items.join(en ? ', ' : '、');
  const sep = en ? '; ' : '；';

  const scored = list
    .filter((repo) => typeof repo.health?.score === 'number' && Number.isFinite(repo.health.score))
    .slice()
    .sort((a, b) => (b.health.score ?? -1) - (a.health.score ?? -1));
  const points: string[] = [];
  let headline: string;

  if (scored.length === 0) {
    headline = en
      ? 'None of the selected projects have enough OpenDigger metrics to produce a reliable health comparison.'
      : '所选项目均缺少足够的 OpenDigger 指标，暂时无法给出可靠的健康对比。';
    points.push(
      en
        ? 'Insufficient data coverage: check live GitHub activity, documentation and community signals before relying on this page for a dependency decision.'
        : '数据覆盖不足：请先补充查看 GitHub 活跃度、项目文档与社区信息，不要仅凭本页做依赖决策。',
    );
    return { headline, points };
  }

  const best = scored[0];
  if (!en) {
    headline =
      scored.length === 1
        ? `仅 ${best.full_name} 有足够指标给出健康分（${formatScore(best.health.score)}，${best.health.verdictLabel}），其余项目数据不足。`
        : `${best.full_name} 综合健康分最高（${formatScore(best.health.score)}，${best.health.verdictLabel}，置信度${CONFIDENCE_LABELS[best.health.confidence]}），可作为优先考察对象。`;
  } else {
    headline =
      scored.length === 1
        ? `Only ${best.full_name} has enough metrics for a health score (${formatScore(best.health.score)}, ${verdictOf(best)}); the other projects have insufficient data.`
        : `${best.full_name} has the highest overall health score (${formatScore(best.health.score)}, ${verdictOf(best)}, confidence ${confidenceOf(best)}) and is the top candidate for evaluation.`;
  }

  // 1) Overall score + coverage comparison.
  const overallParts = list.map((repo) => {
    if (en) {
      const scoreText =
        repo.health.score === null
          ? 'insufficient data'
          : `${formatScore(repo.health.score)} (${verdictOf(repo)})`;
      return `${repo.full_name} ${scoreText}, confidence ${confidenceOf(repo)}`;
    }
    const scoreText =
      repo.health.score === null
        ? '数据不足'
        : `${formatScore(repo.health.score)}（${verdictOf(repo)}）`;
    return `${repo.full_name} ${scoreText}，置信度${confidenceOf(repo)}`;
  });
  points.push(en ? `Overall health: ${overallParts.join(sep)}.` : `综合健康度：${overallParts.join(sep)}。`);

  // 2) Dimension winners with real numbers.
  const dimensionLeads: string[] = [];
  for (const dimension of DIMENSION_ORDER) {
    const leader = bestRepoByDimension(list, dimension);
    if (!leader) continue;
    const availableCount = list.filter((repo) => typeof repo.health.dimensions[dimension] === 'number').length;
    if (availableCount === 0) continue;
    dimensionLeads.push(
      `${dimensionLabel(dimension)} ${leader.repo.full_name}${en ? ` (${formatScore(leader.score)})` : `（${formatScore(leader.score)}）`}`,
    );
  }
  if (dimensionLeads.length > 0) {
    points.push(en ? `Dimension leaders: ${dimensionLeads.join(sep)}.` : `分维度领先：${dimensionLeads.join(sep)}。`);
  }

  // 3) Momentum and risk flags.
  const momentumParts = list.map((repo) => {
    const stats = windowStats(repo.metrics, 'openrank');
    const change = stats?.changePct;
    const trends = en
      ? change === null || change === undefined
        ? 'OpenRank change data insufficient'
        : `OpenRank last 3 months ${formatSignedPercent(change)}`
      : change === null || change === undefined
        ? 'OpenRank 环比数据不足'
        : `OpenRank 近 3 月 ${formatSignedPercent(change)}`;
    const risks = notableRiskCount(repo.health);
    return en
      ? `${repo.full_name} (${trends}, ${risks} risk/warn item(s))`
      : `${repo.full_name}（${trends}，风险/预警 ${risks} 项）`;
  });
  points.push(en ? `Trends and risks: ${momentumParts.join(sep)}.` : `趋势与风险：${momentumParts.join(sep)}。`);

  // 4) Selection advice based on data.
  const advice: string[] = [];
  if (scored.length >= 2) {
    const leader = scored[0];
    const runnerUp = scored[1];
    const scoreGap = (leader.health.score ?? 0) - (runnerUp.health.score ?? 0);
    const leaderRisks = notableRiskCount(leader.health);
    if (scoreGap < 5) {
      advice.push(
        en
          ? `${leader.full_name} and ${runnerUp.full_name} differ by only ${formatScore(scoreGap)} points, so choose based on your scenario (growth, community responsiveness, ecosystem fit)`
          : `${leader.full_name} 与 ${runnerUp.full_name} 健康分仅差 ${formatScore(scoreGap)} 分，差距不大，建议按具体场景（增长、社区响应、生态匹配度）选择`,
      );
    } else {
      advice.push(
        en
          ? `Prioritize overall health and risk: ${leader.full_name} leads by ${formatScore(scoreGap)} points with ${leaderRisks} risk/warn item(s), making it a reasonable default candidate`
          : `优先看整体健康度与风险：${leader.full_name} 领先 ${formatScore(scoreGap)} 分且风险/预警 ${leaderRisks} 项，适合作为默认候选`,
      );
    }
  }
  const growthLeader = bestRepoByDimension(list, 'growth');
  const communityLeader = bestRepoByDimension(list, 'community');
  if (growthLeader && communityLeader && growthLeader.repo.full_name !== communityLeader.repo.full_name) {
    advice.push(
      en
        ? `If growth momentum matters more, ${growthLeader.repo.full_name} has stronger growth (${formatScore(growthLeader.score)}), but its community & responsiveness is ${formatScore(growthLeader.repo.health.dimensions.community)}, so confirm maintainer responsiveness; ${communityLeader.repo.full_name} has steadier community & responsiveness (${formatScore(communityLeader.score)})`
        : `如果更看重增长势头，${growthLeader.repo.full_name} 的增长趋势更高（${formatScore(growthLeader.score)}），但其社区与响应为 ${formatScore(growthLeader.repo.health.dimensions.community)}，需确认维护响应能否跟上；${communityLeader.repo.full_name} 的社区与响应更稳（${formatScore(communityLeader.score)}）`,
    );
  }
  const risky = list.filter(
    (repo) =>
      repo.health.flags.some((flag) => flag.severity === 'risk') ||
      repo.health.flags.some((flag) => flag.severity === 'warn' && flag.id !== 'missing-metrics'),
  );
  for (const repo of risky.slice(0, 2)) {
    const flag = repo.health.flags.find(
      (item) =>
        item.id !== 'missing-metrics' && (item.severity === 'risk' || item.severity === 'warn'),
    );
    if (flag) {
      advice.push(
        en
          ? `${repo.full_name} has a risk/warning: ${localizedFlagLabel(flag, 'en')} (${localizedFlagEvidence(flag, 'en')}), verify it before adoption`
          : `${repo.full_name} 有风险/预警：${flag.label_zh}（${flag.evidence}），选型前建议重点核实`,
      );
    }
  }
  const insufficient = list.filter((repo) => repo.health.score === null);
  if (insufficient.length > 0) {
    const names = insufficient.map((repo) => repo.full_name);
    advice.push(
      en
        ? `${joinList(names)} have insufficient OpenDigger metrics and no health score; do not judge project quality solely by missing data`
        : `${joinList(names)} 的 OpenDigger 指标不足，健康分不可用；不要仅凭缺数据判断项目好坏`,
    );
  }
  if (advice.length === 0) {
    advice.push(
      en
        ? 'All projects are close in health; make the final call based on your use case, documentation quality and community responsiveness'
        : '各项目健康度接近，建议结合实际使用场景、文档完整度与社区沟通体验做最终决定',
    );
  }
  points.push(en ? `How to choose: ${advice.join(sep)}.` : `怎么选：${advice.join(sep)}。`);

  return { headline, points };
}
