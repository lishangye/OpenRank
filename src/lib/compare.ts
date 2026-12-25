import type { DimensionKey, Repo } from '../types';
import {
  CONFIDENCE_LABELS,
  DIMENSION_LABELS,
  DIMENSION_ORDER,
  formatScore,
  formatSignedPercent,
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
): ToggleCompareResult {
  const exists = list.includes(fullName);
  if (exists) {
    return { list: list.filter((item) => item !== fullName), added: false, limitReached: false };
  }
  if (list.length >= max) {
    return { list, added: false, limitReached: true };
  }
  return { list: [...list, fullName], added: true, limitReached: false };
}

export interface ResolvedCompare {
  found: Repo[];
  missing: string[];
  overflow: string[];
}

export function resolveCompareRepos(repos: Repo[], names: string[]): ResolvedCompare {
  const map = new Map<string, Repo>();
  for (const repo of repos) map.set(repo.full_name.toLowerCase(), repo);
  const found: Repo[] = [];
  const missing: string[] = [];
  const seen = new Set<string>();
  for (const name of names) {
    const key = name.trim().toLowerCase();
    if (!key || !key.includes('/') || seen.has(key)) continue;
    seen.add(key);
    const repo = map.get(key);
    if (repo) found.push(repo);
    else missing.push(name.trim());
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

export function buildCompareConclusion(repos: Repo[]): CompareConclusion {
  const list = repos.slice(0, MAX_COMPARE);
  if (list.length < 2) {
    return {
      headline: '至少选择 2 个有数据的项目才能生成选型结论。',
      points: [],
    };
  }

  const scored = list
    .filter((repo) => typeof repo.health?.score === 'number' && Number.isFinite(repo.health.score))
    .slice()
    .sort((a, b) => (b.health.score ?? -1) - (a.health.score ?? -1));
  const points: string[] = [];
  let headline: string;

  if (scored.length === 0) {
    headline = '所选项目均缺少足够的 OpenDigger 指标，暂时无法给出可靠的健康对比。';
    points.push(
      '数据覆盖不足：请先补充查看 GitHub 活跃度、项目文档与社区信息，不要仅凭本页做依赖决策。',
    );
    return { headline, points };
  }

  const best = scored[0];
  headline =
    scored.length === 1
      ? `仅 ${best.full_name} 有足够指标给出健康分（${formatScore(best.health.score)}，${best.health.verdictLabel}），其余项目数据不足。`
      : `${best.full_name} 综合健康分最高（${formatScore(best.health.score)}，${best.health.verdictLabel}，置信度${CONFIDENCE_LABELS[best.health.confidence]}），可作为优先考察对象。`;

  // 1) Overall score + coverage comparison.
  const overallParts = list.map((repo) => {
    const scoreText = repo.health.score === null ? '数据不足' : `${formatScore(repo.health.score)}（${repo.health.verdictLabel}）`;
    return `${repo.full_name} ${scoreText}，置信度${CONFIDENCE_LABELS[repo.health.confidence]}`;
  });
  points.push(`综合健康度：${overallParts.join('；')}。`);

  // 2) Dimension winners with real numbers.
  const dimensionLeads: string[] = [];
  for (const dimension of DIMENSION_ORDER) {
    const leader = bestRepoByDimension(list, dimension);
    if (!leader) continue;
    const availableCount = list.filter((repo) => typeof repo.health.dimensions[dimension] === 'number').length;
    if (availableCount === 0) continue;
    dimensionLeads.push(`${DIMENSION_LABELS[dimension]} ${leader.repo.full_name}（${formatScore(leader.score)}）`);
  }
  if (dimensionLeads.length > 0) {
    points.push(`分维度领先：${dimensionLeads.join('；')}。`);
  }

  // 3) Momentum and risk flags.
  const momentumParts = list.map((repo) => {
    const stats = windowStats(repo.metrics, 'openrank');
    const change = stats?.changePct;
    const trends =
      change === null || change === undefined ? 'OpenRank 环比数据不足' : `OpenRank 近 3 月 ${formatSignedPercent(change)}`;
    const risks = notableRiskCount(repo.health);
    return `${repo.full_name}（${trends}，风险/预警 ${risks} 项）`;
  });
  points.push(`趋势与风险：${momentumParts.join('；')}。`);

  // 4) Selection advice based on data.
  const advice: string[] = [];
  if (scored.length >= 2) {
    const leader = scored[0];
    const runnerUp = scored[1];
    const scoreGap = (leader.health.score ?? 0) - (runnerUp.health.score ?? 0);
    const leaderRisks = notableRiskCount(leader.health);
    if (scoreGap < 5) {
      advice.push(
        `${leader.full_name} 与 ${runnerUp.full_name} 健康分仅差 ${formatScore(scoreGap)} 分，差距不大，建议按具体场景（增长、社区响应、生态匹配度）选择`,
      );
    } else {
      advice.push(
        `优先看整体健康度与风险：${leader.full_name} 领先 ${formatScore(scoreGap)} 分且风险/预警 ${leaderRisks} 项，适合作为默认候选`,
      );
    }
  }
  const growthLeader = bestRepoByDimension(list, 'growth');
  const communityLeader = bestRepoByDimension(list, 'community');
  if (growthLeader && communityLeader && growthLeader.repo.full_name !== communityLeader.repo.full_name) {
    advice.push(
      `如果更看重增长势头，${growthLeader.repo.full_name} 的增长趋势更高（${formatScore(growthLeader.score)}），但其社区与响应为 ${formatScore(growthLeader.repo.health.dimensions.community)}，需确认维护响应能否跟上；${communityLeader.repo.full_name} 的社区与响应更稳（${formatScore(communityLeader.score)}）`,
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
    if (flag) advice.push(`${repo.full_name} 有风险/预警：${flag.label_zh}（${flag.evidence}），选型前建议重点核实`);
  }
  const insufficient = list.filter((repo) => repo.health.score === null);
  if (insufficient.length > 0) {
    advice.push(
      `${insufficient.map((repo) => repo.full_name).join('、')} 的 OpenDigger 指标不足，健康分不可用；不要仅凭缺数据判断项目好坏`,
    );
  }
  if (advice.length === 0) {
    advice.push('各项目健康度接近，建议结合实际使用场景、文档完整度与社区沟通体验做最终决定');
  }
  points.push(`怎么选：${advice.join('；')}。`);

  return { headline, points };
}
