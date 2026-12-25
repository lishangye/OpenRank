import type { Domain, IndexRepo } from '../types';
import type { DevStats } from './devProfile';
import { formatDateOnly } from './format';
import {
  DOMAIN_LABELS,
  DOMAIN_LABELS_EN,
  localizedVerdictLabel,
} from './health';
import type { Lang } from './i18nDict';

export interface DevMatchBreakdown {
  language: number;
  domain: number;
  topics: number;
  catalog: number;
}

export interface DevMatch {
  repo: IndexRepo;
  matchScore: number;
  reasons: string[];
  breakdown: DevMatchBreakdown;
  matchedLanguages: string[];
  matchedDomains: Domain[];
  matchedTopics: string[];
}

export interface DevMatchOptions {
  limit?: number;
  excludeFullNames?: ReadonlySet<string> | string[];
  now?: number | string | Date;
  lang?: Lang;
}

function clamp(value: number, min: number, max: number): number {
  if (!Number.isFinite(value)) return min;
  return Math.min(max, Math.max(min, value));
}

function round1(value: number): number {
  if (!Number.isFinite(value)) return 0;
  return Math.round((value + Number.EPSILON) * 10) / 10;
}

function parseTime(value: string | null | undefined): number | null {
  if (!value) return null;
  const time = Date.parse(value);
  return Number.isFinite(time) ? time : null;
}

function resolveNow(now: number | string | Date | undefined): number {
  if (now instanceof Date) return Number.isFinite(now.getTime()) ? now.getTime() : Date.now();
  if (typeof now === 'number') return Number.isFinite(now) ? now : Date.now();
  if (typeof now === 'string') {
    const parsed = Date.parse(now);
    return Number.isFinite(parsed) ? parsed : Date.now();
  }
  return Date.now();
}

const DAY_MS = 24 * 60 * 60 * 1000;

/**
 * Score static catalog repos against a developer profile.
 * Weights: language 45, domain 25, topics 15, catalog health/live tie-breaker 15.
 * Greedy diversity penalty: -15 per already-selected same domain, -6 per same language.
 */
export function matchReposForDeveloper(
  stats: DevStats,
  catalog: IndexRepo[] | null | undefined,
  options: DevMatchOptions = {},
): DevMatch[] {
  const list = Array.isArray(catalog) ? catalog : [];
  if (list.length === 0) return [];
  const limit = Math.round(clamp(options.limit ?? 8, 1, 8));
  const nowMs = resolveNow(options.now);
  const en = options.lang === 'en';
  const domainLabels = en ? DOMAIN_LABELS_EN : DOMAIN_LABELS;

  const languageShares = new Map<string, number>();
  for (const item of stats.languages) {
    languageShares.set(item.language.toLowerCase(), item.repoShare);
  }
  const domainShares = new Map<Domain, number>();
  for (const item of stats.domains) {
    domainShares.set(item.domain, item.repoShare);
  }
  const topicSet = new Set(stats.topics.map((item) => item.topic.toLowerCase()));
  const exclude = new Set<string>();
  if (options.excludeFullNames) {
    for (const name of options.excludeFullNames) exclude.add(name.trim().toLowerCase());
  }
  const ownLogin = stats.login.trim().toLowerCase();

  const seen = new Set<string>();
  const candidates: Array<{
    repo: IndexRepo;
    baseScore: number;
    langKey: string;
    reasons: string[];
    breakdown: DevMatchBreakdown;
    matchedLanguages: string[];
    matchedDomains: Domain[];
    matchedTopics: string[];
    healthScore: number;
  }> = [];

  for (const repo of list) {
    if (!repo || typeof repo.full_name !== 'string' || !repo.full_name.includes('/')) continue;
    const key = repo.full_name.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    if (exclude.has(key)) continue;
    if (ownLogin && key.split('/')[0] === ownLogin) continue;

    const language = repo.language ?? null;
    const langKey = language ? language.toLowerCase() : '__none__';
    const langShare = language ? (languageShares.get(langKey) ?? 0) : 0;
    const domainShare = domainShares.get(repo.domain) ?? 0;
    const repoTags = Array.isArray(repo.tags)
      ? Array.from(new Set(repo.tags.map((tag) => tag.toLowerCase())))
      : [];
    const overlap = repoTags.filter((tag) => topicSet.has(tag));

    const languagePoints = 45 * clamp(langShare * 2, 0, 1);
    const domainPoints = 25 * clamp(domainShare * 2, 0, 1);
    const topicPoints = 15 * clamp(overlap.length / 3, 0, 1);

    const healthScore =
      typeof repo.health?.score === 'number' && Number.isFinite(repo.health.score)
        ? clamp(repo.health.score, 0, 100)
        : NaN;
    const healthPoints = Number.isFinite(healthScore) ? (healthScore / 100) * 8 : 0;
    const live = repo.live;
    const archived = Boolean(live?.archived || live?.disabled);
    const liveOpen = Boolean(live && !live.archived && !live.disabled);
    const livePoints = liveOpen ? 3 : 0;

    const pushedAt = live?.pushedAt ?? repo.pushedAt ?? null;
    const pushedMs = parseTime(pushedAt);
    const fetchedAt = live && 'fetchedAt' in live && typeof live.fetchedAt === 'string' ? live.fetchedAt : null;
    const referenceMs = parseTime(fetchedAt) ?? nowMs;
    const recentPush =
      pushedMs !== null && Math.max(0, referenceMs - pushedMs) / DAY_MS <= 180;
    const recentPoints = recentPush && !archived ? 2 : 0;
    const forecastRising =
      repo.forecast?.direction === 'rising' &&
      (repo.forecast.changePct === null || repo.forecast.changePct > 0);
    const forecastPoints = forecastRising ? 2 : 0;
    const archivedPenalty = archived ? 4 : 0;

    const catalogPoints = clamp(
      healthPoints + livePoints + recentPoints + forecastPoints - archivedPenalty,
      0,
      15,
    );
    const baseScore = clamp(languagePoints + domainPoints + topicPoints + catalogPoints, 0, 100);

    const reasons: string[] = [];
    if (en) {
      if (langShare > 0 && language) {
        reasons.push(
          `Primary language match: ${language} (${Math.round(langShare * 100)}% of your original repos)`,
        );
      }
      if (domainShare > 0) {
        reasons.push(
          `Domain match: ${domainLabels[repo.domain] ?? repo.domain} (${Math.round(domainShare * 100)}% of your original repos)`,
        );
      }
      if (overlap.length > 0) {
        reasons.push(`Topic overlap: ${overlap.slice(0, 4).map((tag) => `#${tag}`).join(', ')}`);
      }
      if (Number.isFinite(healthScore)) {
        reasons.push(
          `Catalog health score ${healthScore.toFixed(1)} (${localizedVerdictLabel(repo.health?.verdict ?? 'insufficient', 'en')})`,
        );
      }
      if (archived) {
        reasons.push('Live signal: repository archived or disabled; treat with caution');
      } else if (recentPush && pushedAt) {
        reasons.push(`Recently active (last push ${formatDateOnly(pushedAt)})`);
      } else if (liveOpen && live?.pushedAt) {
        reasons.push(`Last push ${formatDateOnly(live.pushedAt)}`);
      }
      if (forecastRising) {
        const pct =
          repo.forecast?.changePct !== null && repo.forecast?.changePct !== undefined
            ? ` ${repo.forecast.changePct > 0 ? '+' : ''}${repo.forecast.changePct.toFixed(1)}%`
            : '';
        reasons.push(`OpenRank forecast rising${pct}`);
      }
      if (languagePoints + domainPoints + topicPoints === 0) {
        reasons.unshift('Limited public original-repo signal; ranking by catalog health and activity for now');
      }
      if (reasons.length === 0) {
        reasons.push('Catalog project (limited overlap with your public stack)');
      }
    } else {
      if (langShare > 0 && language) {
        reasons.push(
          `主语言匹配：${language}（你 ${Math.round(langShare * 100)}% 原创仓库）`,
        );
      }
      if (domainShare > 0) {
        reasons.push(
          `领域匹配：${DOMAIN_LABELS[repo.domain] ?? repo.domain}（你 ${Math.round(domainShare * 100)}% 原创仓库）`,
        );
      }
      if (overlap.length > 0) {
        reasons.push(`话题重叠：${overlap.slice(0, 4).map((tag) => `#${tag}`).join('、')}`);
      }
      if (Number.isFinite(healthScore)) {
        reasons.push(
          `目录健康分 ${healthScore.toFixed(1)}${repo.health?.verdictLabel ? `（${repo.health.verdictLabel}）` : ''}`,
        );
      }
      if (archived) {
        reasons.push('实时信号：仓库已归档或禁用，建议谨慎参考');
      } else if (recentPush && pushedAt) {
        reasons.push(`近期活跃（最近推送 ${formatDateOnly(pushedAt)}）`);
      } else if (liveOpen && live?.pushedAt) {
        reasons.push(`最近推送 ${formatDateOnly(live.pushedAt)}`);
      }
      if (forecastRising) {
        const pct =
          repo.forecast?.changePct !== null && repo.forecast?.changePct !== undefined
            ? ` ${repo.forecast.changePct > 0 ? '+' : ''}${repo.forecast.changePct.toFixed(1)}%`
            : '';
        reasons.push(`OpenRank 预测上升${pct}`);
      }
      if (languagePoints + domainPoints + topicPoints === 0) {
        reasons.unshift('公开原创仓库信号较少，暂按目录健康度与活跃度推荐');
      }
      if (reasons.length === 0) {
        reasons.push('目录收录项目（与你的公开技术栈重合有限）');
      }
    }

    candidates.push({
      repo,
      baseScore: round1(baseScore),
      langKey,
      reasons: reasons.slice(0, 6),
      breakdown: {
        language: round1(languagePoints),
        domain: round1(domainPoints),
        topics: round1(topicPoints),
        catalog: round1(catalogPoints),
      },
      matchedLanguages: langShare > 0 && language ? [language] : [],
      matchedDomains: domainShare > 0 ? [repo.domain] : [],
      matchedTopics: overlap.slice(0, 6),
      healthScore: Number.isFinite(healthScore) ? healthScore : -1,
    });
  }

  const selected: DevMatch[] = [];
  const pool = candidates.slice();
  const domainCounts = new Map<Domain, number>();
  const languageCounts = new Map<string, number>();

  while (selected.length < limit && pool.length > 0) {
    let bestIndex = -1;
    let bestAdjusted = -Infinity;
    let bestBase = -Infinity;
    let bestHealth = -Infinity;
    for (let index = 0; index < pool.length; index += 1) {
      const candidate = pool[index];
      const adjusted =
        candidate.baseScore -
        15 * (domainCounts.get(candidate.repo.domain) ?? 0) -
        6 * (languageCounts.get(candidate.langKey) ?? 0);
      const better =
        adjusted > bestAdjusted + 1e-9 ||
        (Math.abs(adjusted - bestAdjusted) <= 1e-9 &&
          (candidate.baseScore > bestBase + 1e-9 ||
            (Math.abs(candidate.baseScore - bestBase) <= 1e-9 &&
              (candidate.healthScore > bestHealth + 1e-9 ||
                (Math.abs(candidate.healthScore - bestHealth) <= 1e-9 &&
                  (bestIndex === -1 ||
                    candidate.repo.full_name.localeCompare(pool[bestIndex].repo.full_name) < 0))))));
      if (better) {
        bestIndex = index;
        bestAdjusted = adjusted;
        bestBase = candidate.baseScore;
        bestHealth = candidate.healthScore;
      }
    }
    if (bestIndex < 0) break;
    const [chosen] = pool.splice(bestIndex, 1);
    domainCounts.set(chosen.repo.domain, (domainCounts.get(chosen.repo.domain) ?? 0) + 1);
    languageCounts.set(chosen.langKey, (languageCounts.get(chosen.langKey) ?? 0) + 1);
    selected.push({
      repo: chosen.repo,
      matchScore: chosen.baseScore,
      reasons: chosen.reasons,
      breakdown: chosen.breakdown,
      matchedLanguages: chosen.matchedLanguages,
      matchedDomains: chosen.matchedDomains,
      matchedTopics: chosen.matchedTopics,
    });
  }
  return selected;
}
