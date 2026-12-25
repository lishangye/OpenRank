import type { Domain, HealthInfo, IndexRepo } from '../types';
import { formatDateOnly, formatDateTime, formatInteger } from './format';
import type { GitHubRepo, GitHubUser } from './github';
import { classifyDevRepo, DEV_DOMAIN_ORDER } from './devDomain';
import { DOMAIN_LABELS, DOMAIN_LABELS_EN, localizedVerdictLabel } from './health';
import type { Lang } from './i18nDict';

export interface DevLanguageStat {
  language: string;
  repoCount: number;
  repoShare: number;
  stars: number;
  starsShare: number;
}

export interface DevDomainStat {
  domain: Domain;
  repoCount: number;
  repoShare: number;
  stars: number;
  starsShare: number;
}

export interface DevTopicStat {
  topic: string;
  count: number;
  repoShare: number;
}

export interface DevRepoSummary {
  fullName: string;
  name: string;
  htmlUrl: string;
  description: string | null;
  language: string | null;
  stars: number;
  forks: number;
  openIssues: number;
  archived: boolean;
  fork: boolean;
  pushedAt: string | null;
  createdAt: string | null;
  homepage: string | null;
  topics: string[];
  license: string | null;
  domain: Domain;
}

export interface DevRecency {
  latestPush: string | null;
  daysSinceLatestPush: number | null;
  active90: number;
  active180: number;
  active365: number;
  active90Ratio: number;
  active180Ratio: number;
  active365Ratio: number;
}

export interface DevHygiene {
  withDescription: number;
  withLicense: number;
  withTopics: number;
  withHomepage: number;
  issuesEnabled: number;
  descriptionRatio: number;
  licenseRatio: number;
  topicsRatio: number;
  homepageRatio: number;
  issuesEnabledRatio: number;
}

export interface DevStats {
  login: string;
  name: string | null;
  avatarUrl: string;
  htmlUrl: string;
  bio: string | null;
  company: string | null;
  location: string | null;
  blog: string | null;
  followers: number;
  following: number;
  publicRepos: number;
  publicGists: number;
  accountCreatedAt: string | null;
  accountAgeDays: number;
  accountAgeYears: number;
  fetchedRepoCount: number;
  totalRepos: number;
  originalCount: number;
  forkedCount: number;
  originalRatio: number;
  totalStars: number;
  originalStars: number;
  totalForks: number;
  originalForks: number;
  openIssues: number;
  archivedCount: number;
  truncated: boolean;
  languages: DevLanguageStat[];
  domains: DevDomainStat[];
  topics: DevTopicStat[];
  recency: DevRecency;
  hygiene: DevHygiene;
  topRepos: DevRepoSummary[];
  starsConcentration: number;
  topRepoStars: number;
}

export type DevDimensionKey =
  | 'impact'
  | 'output'
  | 'activity'
  | 'breadth'
  | 'hygiene'
  | 'collaboration';

export interface DevDimension {
  key: DevDimensionKey;
  label: string;
  labelEn: string;
  shortLabel: string;
  shortLabelEn: string;
  score: number;
  formula: string;
  formulaEn: string;
  hint: string;
  hintEn: string;
}

export const DEV_DIMENSION_ORDER: DevDimensionKey[] = [
  'impact',
  'output',
  'activity',
  'breadth',
  'hygiene',
  'collaboration',
];

export const DEV_DIMENSION_META: Record<
  DevDimensionKey,
  {
    label: string;
    labelEn: string;
    shortLabel: string;
    shortLabelEn: string;
    formula: string;
    formulaEn: string;
    hint: string;
    hintEn: string;
  }
> = {
  impact: {
    label: '社区影响力',
    labelEn: 'Community influence',
    shortLabel: '影响力',
    shortLabelEn: 'Influence',
    formula:
      '40% × log10(1+followers) / log10(1+20000) + 60% × log10(1+总 Stars) / log10(1+100000)，封顶 0–100',
    formulaEn:
      '40% × log10(1+followers) / log10(1+20000) + 60% × log10(1+total Stars) / log10(1+100000), capped 0–100',
    hint: '关注者与 Stars 采用对数封顶，只反映公开可见度，不代表代码质量。',
    hintEn: 'Followers and Stars use log-capped scales and reflect public visibility only, not code quality.',
  },
  output: {
    label: '项目产出',
    labelEn: 'Project output',
    shortLabel: '产出',
    shortLabelEn: 'Output',
    formula:
      '35% × min(原创仓库数/30,1) + 35% × log10(1+原创 Stars) / log10(1+30000) + 30% × log10(1+原创 Forks) / log10(1+5000)，排除 fork',
    formulaEn:
      '35% × min(original repos/30,1) + 35% × log10(1+original Stars) / log10(1+30000) + 30% × log10(1+original Forks) / log10(1+5000); forks excluded',
    hint: '只统计非 fork 的原创仓库；fork 数量单独展示，不进入产出分。',
    hintEn: 'Counts non-fork original repositories only; fork counts are shown separately and do not enter the output score.',
  },
  activity: {
    label: '维护活跃',
    labelEn: 'Maintenance activity',
    shortLabel: '活跃',
    shortLabelEn: 'Activity',
    formula:
      '40% × 近 90 天有推送的原创仓库占比 + 20% × 近 180 天占比 + 25% × 最近推送新鲜度（距今天数 d：max(0,1-d/540)）+ 15% × min(账号年限/8,1)；无原创仓库记 0',
    formulaEn:
      '40% × share of original repos pushed in 90d + 20% × share pushed in 180d + 25% × push freshness (days d: max(0,1-d/540)) + 15% × min(account age/8,1); 0 if no original repos',
    hint: '最近推送新鲜度满分为 100，约 540 天未推送降为 0；没有原创仓库时活跃分记 0，避免用 fork 同步充数。',
    hintEn: 'Push freshness is 100 at 0 days and drops to 0 around 540 days; with no original repos the activity score is 0 so fork sync does not inflate it.',
  },
  breadth: {
    label: '技术广度',
    labelEn: 'Technical breadth',
    shortLabel: '广度',
    shortLabelEn: 'Breadth',
    formula:
      '40% × min(语言数/8,1) + 35% × min(非 other 领域数/5,1) + 25% × min(Topics 数/12,1)，均来自原创仓库；无原创仓库记 0',
    formulaEn:
      '40% × min(distinct languages/8,1) + 35% × min(non-other domains/5,1) + 25% × min(Topics/12,1), from original repos; 0 if none',
    hint: '按原创仓库出现的去重语言、领域（目录九分类）与 GitHub Topics 计数，不推断未出现的技术。',
    hintEn: 'Counts distinct languages, domains (nine catalog categories) and GitHub Topics present in original repos; does not infer unseen technologies.',
  },
  hygiene: {
    label: '工程规范',
    labelEn: 'Engineering hygiene',
    shortLabel: '规范',
    shortLabelEn: 'Hygiene',
    formula:
      '30% × 有简介的原创仓库占比 + 30% × 有许可证的原创仓库占比 + 20% × 有 Topics 占比 + 20% × 有 Homepage 占比',
    formulaEn:
      '30% × original repos with a description + 30% × with a license + 20% × with Topics + 20% × with a homepage',
    hint: '只衡量公开仓库元信息完整度（简介/许可证/Topics/主页），不是代码质量或测试覆盖率评估。',
    hintEn: 'Measures public repository metadata completeness (description/license/Topics/homepage), not code quality or test coverage.',
  },
  collaboration: {
    label: '协作开放度',
    labelEn: 'Collaboration openness',
    shortLabel: '协作',
    shortLabelEn: 'Collaboration',
    formula:
      '35% × 开启 Issues 的原创仓库占比 + 25% × log10(1+原创 Forks) / log10(1+5000) + 25% × 原创仓库占比（原创/全部） + 15% × min(账号年限/8,1)；无原创仓库记 0',
    formulaEn:
      '35% × original repos with Issues enabled + 25% × log10(1+original Forks) / log10(1+5000) + 25% × original repo share + 15% × min(account age/8,1); 0 if none',
    hint: 'Issues 开关、Forks 规模与原创仓库比例共同衡量对外协作与投入的公开信号。',
    hintEn: 'Issues toggle, Forks scale and original-repo ratio together measure public signals of openness and collaboration.',
  },
};

const DAY_MS = 24 * 60 * 60 * 1000;

function parseTime(value: string | null | undefined): number | null {
  if (!value) return null;
  const time = Date.parse(value);
  return Number.isFinite(time) ? time : null;
}

function resolveNow(now: number | string | Date | undefined): number {
  if (now instanceof Date) {
    return Number.isFinite(now.getTime()) ? now.getTime() : Date.now();
  }
  if (typeof now === 'number') return Number.isFinite(now) ? now : Date.now();
  if (typeof now === 'string') {
    const parsed = Date.parse(now);
    return Number.isFinite(parsed) ? parsed : Date.now();
  }
  return Date.now();
}

function clamp(value: number, min: number, max: number): number {
  if (!Number.isFinite(value)) return min;
  return Math.min(max, Math.max(min, value));
}

function round1(value: number): number {
  if (!Number.isFinite(value)) return 0;
  return Math.round((value + Number.EPSILON) * 10) / 10;
}

function logCap(value: number, cap: number): number {
  if (!Number.isFinite(value) || value <= 0 || !Number.isFinite(cap) || cap <= 0) return 0;
  return clamp((Math.log10(1 + value) / Math.log10(1 + cap)) * 100, 0, 100);
}

function countCap(value: number, cap: number): number {
  if (!Number.isFinite(value) || value <= 0 || !Number.isFinite(cap) || cap <= 0) return 0;
  return clamp((value / cap) * 100, 0, 100);
}

function nonNeg(value: unknown): number {
  return typeof value === 'number' && Number.isFinite(value) && value > 0 ? value : 0;
}

function safeRatio(numerator: number, denominator: number): number {
  if (!Number.isFinite(numerator) || !Number.isFinite(denominator) || denominator <= 0) return 0;
  return clamp(numerator / denominator, 0, 1);
}

function summarizeRepo(repo: GitHubRepo, domain: Domain): DevRepoSummary {
  return {
    fullName: repo.fullName,
    name: repo.name,
    htmlUrl: repo.htmlUrl,
    description: repo.description,
    language: repo.language,
    stars: repo.stars,
    forks: repo.forks,
    openIssues: repo.openIssues,
    archived: repo.archived,
    fork: repo.fork,
    pushedAt: repo.pushedAt,
    createdAt: repo.createdAt,
    homepage: repo.homepage,
    topics: repo.topics,
    license: repo.license,
    domain,
  };
}

export interface AggregateDevOptions {
  now?: number | string | Date;
  truncated?: boolean;
  lang?: Lang;
}

export interface DevAnalysisInput {
  user: GitHubUser;
  repos: GitHubRepo[];
  truncated?: boolean;
}

/** Aggregate public GitHub profile + repos into deterministic, fork-aware stats. */
export function aggregateGithubProfile(
  user: GitHubUser,
  repos: GitHubRepo[] | null | undefined,
  options: AggregateDevOptions = {},
): DevStats {
  const nowMs = resolveNow(options.now);
  const allRepos = Array.isArray(repos) ? repos : [];
  const originalRepos = allRepos.filter((repo) => !repo.fork);
  const forkedCount = allRepos.length - originalRepos.length;
  const originalCount = originalRepos.length;
  const totalRepos = allRepos.length;

  const totalStars = allRepos.reduce((sum, repo) => sum + nonNeg(repo.stars), 0);
  const originalStars = originalRepos.reduce((sum, repo) => sum + nonNeg(repo.stars), 0);
  const totalForks = allRepos.reduce((sum, repo) => sum + nonNeg(repo.forks), 0);
  const originalForks = originalRepos.reduce((sum, repo) => sum + nonNeg(repo.forks), 0);
  const openIssues = allRepos.reduce((sum, repo) => sum + nonNeg(repo.openIssues), 0);
  const archivedCount = allRepos.filter((repo) => repo.archived).length;

  const createdMs = parseTime(user.createdAt);
  const accountAgeDays = createdMs === null ? 0 : Math.max(0, Math.floor((nowMs - createdMs) / DAY_MS));
  const accountAgeYears = accountAgeDays / 365.25;

  // Language distribution (repo count & stars share) among original repos.
  const languageMap = new Map<string, { repoCount: number; stars: number }>();
  for (const repo of originalRepos) {
    if (!repo.language) continue;
    const entry = languageMap.get(repo.language) ?? { repoCount: 0, stars: 0 };
    entry.repoCount += 1;
    entry.stars += nonNeg(repo.stars);
    languageMap.set(repo.language, entry);
  }
  const languages: DevLanguageStat[] = [...languageMap.entries()]
    .map(([language, entry]) => ({
      language,
      repoCount: entry.repoCount,
      repoShare: safeRatio(entry.repoCount, originalCount),
      stars: entry.stars,
      starsShare: safeRatio(entry.stars, originalStars),
    }))
    .sort(
      (a, b) =>
        b.repoCount - a.repoCount ||
        b.stars - a.stars ||
        a.language.localeCompare(b.language),
    );

  // Domain distribution using the catalog taxonomy.
  const domainMap = new Map<Domain, { repoCount: number; stars: number }>();
  const repoDomains = new Map<GitHubRepo, Domain>();
  for (const repo of originalRepos) {
    const domain = classifyDevRepo({
      full_name: repo.fullName,
      name: repo.name,
      description: repo.description,
      language: repo.language,
      topics: repo.topics,
    });
    repoDomains.set(repo, domain);
    const entry = domainMap.get(domain) ?? { repoCount: 0, stars: 0 };
    entry.repoCount += 1;
    entry.stars += nonNeg(repo.stars);
    domainMap.set(domain, entry);
  }
  const domains: DevDomainStat[] = [...domainMap.entries()]
    .map(([domain, entry]) => ({
      domain,
      repoCount: entry.repoCount,
      repoShare: safeRatio(entry.repoCount, originalCount),
      stars: entry.stars,
      starsShare: safeRatio(entry.stars, originalStars),
    }))
    .sort(
      (a, b) =>
        b.repoCount - a.repoCount ||
        b.stars - a.stars ||
        DEV_DOMAIN_ORDER.indexOf(a.domain) - DEV_DOMAIN_ORDER.indexOf(b.domain),
    );

  // Topic distribution across original repos.
  const topicMap = new Map<string, number>();
  for (const repo of originalRepos) {
    for (const topic of new Set(repo.topics)) {
      topicMap.set(topic, (topicMap.get(topic) ?? 0) + 1);
    }
  }
  const topics: DevTopicStat[] = [...topicMap.entries()]
    .map(([topic, count]) => ({
      topic,
      count,
      repoShare: safeRatio(count, originalCount),
    }))
    .sort((a, b) => b.count - a.count || a.topic.localeCompare(b.topic));

  // Recency on original repos only.
  let latestPushMs: number | null = null;
  let active90 = 0;
  let active180 = 0;
  let active365 = 0;
  for (const repo of originalRepos) {
    const pushed = parseTime(repo.pushedAt);
    if (pushed === null) continue;
    if (latestPushMs === null || pushed > latestPushMs) latestPushMs = pushed;
    const days = Math.max(0, (nowMs - pushed) / DAY_MS);
    if (days <= 90) active90 += 1;
    if (days <= 180) active180 += 1;
    if (days <= 365) active365 += 1;
  }
  const daysSinceLatestPush =
    latestPushMs === null ? null : Math.max(0, Math.floor((nowMs - latestPushMs) / DAY_MS));
  const recency: DevRecency = {
    latestPush: latestPushMs === null ? null : new Date(latestPushMs).toISOString(),
    daysSinceLatestPush,
    active90,
    active180,
    active365,
    active90Ratio: safeRatio(active90, originalCount),
    active180Ratio: safeRatio(active180, originalCount),
    active365Ratio: safeRatio(active365, originalCount),
  };

  // Metadata hygiene on original repos.
  let withDescription = 0;
  let withLicense = 0;
  let withTopics = 0;
  let withHomepage = 0;
  let issuesEnabled = 0;
  for (const repo of originalRepos) {
    if (repo.description) withDescription += 1;
    if (repo.license) withLicense += 1;
    if (repo.topics.length > 0) withTopics += 1;
    if (repo.homepage) withHomepage += 1;
    if (repo.hasIssues) issuesEnabled += 1;
  }
  const hygiene: DevHygiene = {
    withDescription,
    withLicense,
    withTopics,
    withHomepage,
    issuesEnabled,
    descriptionRatio: safeRatio(withDescription, originalCount),
    licenseRatio: safeRatio(withLicense, originalCount),
    topicsRatio: safeRatio(withTopics, originalCount),
    homepageRatio: safeRatio(withHomepage, originalCount),
    issuesEnabledRatio: safeRatio(issuesEnabled, originalCount),
  };

  const topSource = originalCount > 0 ? originalRepos : allRepos;
  const topRepos: DevRepoSummary[] = topSource
    .slice()
    .sort(
      (a, b) =>
        nonNeg(b.stars) - nonNeg(a.stars) ||
        (parseTime(b.pushedAt) ?? 0) - (parseTime(a.pushedAt) ?? 0) ||
        a.fullName.localeCompare(b.fullName),
    )
    .slice(0, 6)
    .map((repo) =>
      summarizeRepo(
        repo,
        repoDomains.get(repo) ??
          classifyDevRepo({
            full_name: repo.fullName,
            name: repo.name,
            description: repo.description,
            language: repo.language,
            topics: repo.topics,
          }),
      ),
    );
  const topRepoStars = topRepos.length > 0 ? nonNeg(topRepos[0].stars) : 0;

  return {
    login: user.login,
    name: user.name,
    avatarUrl: user.avatarUrl,
    htmlUrl: user.htmlUrl,
    bio: user.bio,
    company: user.company,
    location: user.location,
    blog: user.blog,
    followers: nonNeg(user.followers),
    following: nonNeg(user.following),
    publicRepos: nonNeg(user.publicRepos),
    publicGists: nonNeg(user.publicGists),
    accountCreatedAt: user.createdAt,
    accountAgeDays,
    accountAgeYears,
    fetchedRepoCount: allRepos.length,
    totalRepos,
    originalCount,
    forkedCount,
    originalRatio: safeRatio(originalCount, totalRepos),
    totalStars,
    originalStars,
    totalForks,
    originalForks,
    openIssues,
    archivedCount,
    truncated: Boolean(options.truncated),
    languages,
    domains,
    topics,
    recency,
    hygiene,
    topRepos,
    starsConcentration: originalStars > 0 ? safeRatio(topRepoStars, originalStars) : 0,
    topRepoStars,
  };
}

/** Compute the six transparent 0–100 developer dimensions. Never returns NaN. */
export function computeDevDimensions(stats: DevStats): DevDimension[] {
  const followersScore = logCap(nonNeg(stats.followers), 20_000);
  const totalStarsScore = logCap(nonNeg(stats.totalStars), 100_000);
  const impact = 0.4 * followersScore + 0.6 * totalStarsScore;

  const output =
    stats.originalCount === 0
      ? 0
      : 0.35 * countCap(nonNeg(stats.originalCount), 30) +
        0.35 * logCap(nonNeg(stats.originalStars), 30_000) +
        0.3 * logCap(nonNeg(stats.originalForks), 5_000);

  const recencyScore =
    stats.originalCount === 0 || stats.recency.daysSinceLatestPush === null
      ? 0
      : clamp(100 * (1 - stats.recency.daysSinceLatestPush / 540), 0, 100);
  const tenureScore = countCap(Math.max(0, stats.accountAgeYears), 8);
  const activity =
    stats.originalCount === 0
      ? 0
      : 0.4 * clamp(stats.recency.active90Ratio * 100, 0, 100) +
        0.2 * clamp(stats.recency.active180Ratio * 100, 0, 100) +
        0.25 * recencyScore +
        0.15 * tenureScore;

  const distinctLanguages = stats.languages.length;
  const distinctDomains = stats.domains.filter((item) => item.domain !== 'other').length;
  const distinctTopics = stats.topics.length;
  const breadth =
    stats.originalCount === 0
      ? 0
      : 0.4 * countCap(distinctLanguages, 8) +
        0.35 * countCap(distinctDomains, 5) +
        0.25 * countCap(distinctTopics, 12);

  const hygiene =
    stats.originalCount === 0
      ? 0
      : 0.3 * clamp(stats.hygiene.descriptionRatio * 100, 0, 100) +
        0.3 * clamp(stats.hygiene.licenseRatio * 100, 0, 100) +
        0.2 * clamp(stats.hygiene.topicsRatio * 100, 0, 100) +
        0.2 * clamp(stats.hygiene.homepageRatio * 100, 0, 100);

  const collaboration =
    stats.originalCount === 0
      ? 0
      : 0.35 * clamp(stats.hygiene.issuesEnabledRatio * 100, 0, 100) +
        0.25 * logCap(nonNeg(stats.originalForks), 5_000) +
        0.25 * clamp(stats.originalRatio * 100, 0, 100) +
        0.15 * tenureScore;

  const rawScores: Record<DevDimensionKey, number> = {
    impact,
    output,
    activity,
    breadth,
    hygiene,
    collaboration,
  };
  return DEV_DIMENSION_ORDER.map((key) => {
    const meta = DEV_DIMENSION_META[key];
    return {
      key,
      label: meta.label,
      labelEn: meta.labelEn,
      shortLabel: meta.shortLabel,
      shortLabelEn: meta.shortLabelEn,
      score: round1(clamp(rawScores[key], 0, 100)),
      formula: meta.formula,
      formulaEn: meta.formulaEn,
      hint: meta.hint,
      hintEn: meta.hintEn,
    };
  });
}

export interface DevStage {
  label: '新秀' | '成长' | '资深' | 'Rising' | 'Growing' | 'Senior';
  score: number;
  maxScore: number;
  reason: string;
}

export function inferExperienceStage(stats: DevStats, lang: Lang = 'zh'): DevStage {
  const tenurePoints = Math.min(Math.max(0, stats.accountAgeYears), 8) * 6;
  const repoPoints = Math.min(nonNeg(stats.originalCount), 30) * 1.2;
  const starPoints = logCap(nonNeg(stats.originalStars), 20_000) * 0.25;
  const activityPoints = clamp(stats.recency.active90Ratio, 0, 1) * 15;
  let total = tenurePoints + repoPoints + starPoints + activityPoints;
  if (stats.originalCount === 0) total = Math.min(total, 29);
  total = round1(clamp(total, 0, 124));
  if (lang === 'en') {
    const label: DevStage['label'] = total < 30 ? 'Rising' : total < 70 ? 'Growing' : 'Senior';
    return {
      label,
      score: total,
      maxScore: 124,
      reason:
        'Experience stage is estimated from account age (up to 48 points), original repository count (up to 36), original Stars (up to 25) and 90-day active ratio (up to 15), totaling ' +
        `${total}/124 points: <30 Rising, 30–70 Growing, >=70 Senior; a coarse public-data band, not real seniority.`,
    };
  }
  const label: DevStage['label'] = total < 30 ? '新秀' : total < 70 ? '成长' : '资深';
  return {
    label,
    score: total,
    maxScore: 124,
    reason:
      '经验阶段按账号年限（最高 48 分）、原创仓库数（最高 36 分）、原创 Stars（最高 25 分）与近 90 天活跃占比（最高 15 分）估算，共 ' +
      `${total}/124 分：<30 新秀、30–70 成长、≥70 资深；仅为公开数据粗略分档，不代表真实资历。`,
  };
}

function shareOfLanguage(stats: DevStats, names: string[]): number {
  const wanted = new Set(names.map((name) => name.toLowerCase()));
  return clamp(
    stats.languages
      .filter((item) => wanted.has(item.language.toLowerCase()))
      .reduce((sum, item) => sum + item.repoShare, 0),
    0,
    1,
  );
}

function shareOfDomain(stats: DevStats, domain: Domain): number {
  return clamp(
    stats.domains
      .filter((item) => item.domain === domain)
      .reduce((sum, item) => sum + item.repoShare, 0),
    0,
    1,
  );
}

function shareOfTopic(stats: DevStats, names: string[]): number {
  const wanted = new Set(names.map((name) => name.toLowerCase()));
  return clamp(
    stats.topics
      .filter((item) => wanted.has(item.topic.toLowerCase()))
      .reduce((sum, item) => sum + item.repoShare, 0),
    0,
    1,
  );
}

function topList<T>(items: T[], label: (item: T) => string, limit: number): string {
  return items.slice(0, limit).map(label).join('、');
}

interface RoleCandidate {
  key: string;
  label: string;
  score: number;
}

export interface DevNarrative {
  primaryRole: string;
  roles: string[];
  roleEvidence: string;
  stage: DevStage;
  narrative: string;
  strengths: string[];
  cautions: string[];
}

/** Deterministic narrative, role tags, experience stage and caveats (zh/en). */
export function inferDevNarrative(stats: DevStats, lang: Lang = 'zh'): DevNarrative {
  const en = lang === 'en';
  const stage = inferExperienceStage(stats, lang);
  const nonOtherDomains = stats.domains.filter((item) => item.domain !== 'other');
  const frontendShare = shareOfDomain(stats, 'frontend');
  const backendShare = shareOfDomain(stats, 'backend');
  const aiShare = shareOfDomain(stats, 'ai');
  const devopsShare = shareOfDomain(stats, 'devops');
  const mobileShare = shareOfDomain(stats, 'mobile');
  const databaseShare = shareOfDomain(stats, 'database');
  const toolsShare = shareOfDomain(stats, 'tools');
  const learningShare = shareOfDomain(stats, 'learning');

  const webLangs = shareOfLanguage(stats, ['JavaScript', 'TypeScript', 'CSS', 'SCSS', 'HTML', 'Vue', 'Svelte']);
  const backendLangs = shareOfLanguage(stats, ['Go', 'Java', 'Python', 'Ruby', 'PHP', 'C#', 'Kotlin', 'Scala']);
  const aiLangs = shareOfLanguage(stats, ['Python', 'Jupyter Notebook']);
  const sysLangs = shareOfLanguage(stats, ['Rust', 'C', 'C++', 'Go', 'Shell', 'Nix', 'Zig']);
  const mobileLangs = shareOfLanguage(stats, ['Swift', 'Kotlin', 'Dart', 'Objective-C']);
  const dataLangs = shareOfLanguage(stats, ['Python', 'R', 'SQL', 'Shell']);
  const docsLangs = shareOfLanguage(stats, ['Markdown', 'MDX', 'Jupyter Notebook']);

  const candidates: RoleCandidate[] = [
    {
      key: 'frontend',
      label: '前端',
      score:
        frontendShare +
        webLangs * 0.25 +
        shareOfTopic(stats, ['react', 'vue', 'nextjs', 'vite', 'frontend', 'css']) * 0.2,
    },
    {
      key: 'backend',
      label: '后端',
      score:
        backendShare +
        backendLangs * 0.15 +
        shareOfTopic(stats, ['api', 'server', 'backend', 'http', 'graphql']) * 0.15,
    },
    {
      key: 'ai',
      label: 'AI 应用',
      score:
        aiShare +
        aiLangs * 0.15 +
        shareOfTopic(stats, ['ai', 'llm', 'agent', 'machine-learning', 'deep-learning', 'rag']) * 0.2,
    },
    {
      key: 'systems',
      label: '系统与基础设施',
      score:
        devopsShare +
        sysLangs * 0.2 +
        shareOfTopic(stats, ['docker', 'kubernetes', 'linux', 'cli', 'infra']) * 0.15,
    },
    {
      key: 'mobile',
      label: '移动端',
      score:
        mobileShare +
        mobileLangs * 0.25 +
        shareOfTopic(stats, ['android', 'ios', 'flutter', 'mobile']) * 0.2,
    },
    {
      key: 'data-tools',
      label: '数据与工具',
      score:
        databaseShare * 0.9 +
        toolsShare * 0.8 +
        dataLangs * 0.1 +
        shareOfTopic(stats, ['database', 'sql', 'cli', 'tool', 'data']) * 0.15,
    },
    {
      key: 'learning',
      label: '学习与布道',
      score:
        learningShare +
        docsLangs * 0.2 +
        shareOfTopic(stats, ['awesome', 'tutorial', 'learning', 'docs', 'guide']) * 0.2,
    },
  ].sort((a, b) => b.score - a.score || a.key.localeCompare(b.key));

  const roleLabelEn: Record<string, string> = {
    前端: 'Frontend',
    后端: 'Backend',
    'AI 应用': 'AI applications',
    系统与基础设施: 'Systems & infrastructure',
    移动端: 'Mobile',
    数据与工具: 'Data & tools',
    学习与布道: 'Learning & advocacy',
    全栈: 'Full stack',
    多面手: 'Generalist',
    待观察: 'To be observed',
    其他领域开发者: 'Other-domain developer',
  };
  const toRole = (label: string) => (en ? roleLabelEn[label] ?? label : label);

  let primaryRole: string;
  const roles: string[] = [];
  if (stats.originalCount === 0) {
    primaryRole = toRole('待观察');
    roles.push(primaryRole);
  } else {
    const broadDomains = nonOtherDomains.filter((item) => item.repoShare >= 0.12).length;
    const topDomainShare = nonOtherDomains[0]?.repoShare ?? 0;
    if (frontendShare >= 0.2 && backendShare >= 0.2) {
      primaryRole = toRole('全栈');
    } else if (broadDomains >= 4 && topDomainShare < 0.55) {
      primaryRole = toRole('多面手');
    } else if (candidates[0] && candidates[0].score >= 0.15) {
      primaryRole = toRole(candidates[0].label);
    } else if (nonOtherDomains.length >= 2) {
      primaryRole = toRole('多面手');
    } else {
      primaryRole = toRole('其他领域开发者');
    }
    roles.push(primaryRole);
    if (primaryRole === toRole('全栈')) {
      roles.push(toRole('前端'), toRole('后端'));
    }
    for (const candidate of candidates) {
      if (roles.length >= 4) break;
      const candidateLabel = toRole(candidate.label);
      if (candidate.score < 0.25 || candidateLabel === primaryRole) continue;
      if (!roles.includes(candidateLabel)) roles.push(candidateLabel);
    }
  }

  const domainLabels = en ? DOMAIN_LABELS_EN : DOMAIN_LABELS;
  const domainText =
    stats.domains.length > 0
      ? topList(
          stats.domains,
          (item) =>
            en
              ? `${domainLabels[item.domain] ?? item.domain} (${Math.round(item.repoShare * 100)}%)`
              : `${DOMAIN_LABELS[item.domain]}（${Math.round(item.repoShare * 100)}%）`,
          3,
        ).replace(/、/g, en ? ', ' : '、')
      : en
        ? 'No classifiable domain yet'
        : '暂无可归类领域';
  const languageText =
    stats.languages.length > 0
      ? topList(
          stats.languages,
          (item) =>
            en
              ? `${item.language} (${Math.round(item.repoShare * 100)}%)`
              : `${item.language}（${Math.round(item.repoShare * 100)}%）`,
          3,
        ).replace(/、/g, en ? ', ' : '、')
      : en
        ? 'No language stats yet'
        : '暂无语言统计';
  const roleEvidence =
    stats.originalCount === 0
      ? en
        ? 'No public original repositories yet, so role tags cannot be reliably inferred; the following is based on public account info only.'
        : '暂无公开原创仓库，无法可靠推断角色标签，以下仅基于账号公开信息。'
      : en
        ? `Main domains: ${domainText}; common languages: ${languageText}. Role tags are inferred by rules from original-repository domains, languages and Topics.`
        : `主要领域：${domainText}；常用语言：${languageText}。角色标签由原创仓库领域、语言与 Topics 规则推断。`;

  let narrative: string;
  if (stats.totalRepos === 0) {
    narrative = en
      ? `The GitHub account @${stats.login} was created on ${formatDateOnly(stats.accountCreatedAt)} (about ${stats.accountAgeYears.toFixed(1)} years ago), with ${formatInteger(stats.followers)} followers. No public repositories were fetched this time (GitHub shows ${formatInteger(stats.publicRepos)} public repos), so original-work direction and recent activity cannot be evaluated. The profile below is based mainly on public account information; use it with caution.`
      : `@${stats.login} 的 GitHub 账号创建于 ${formatDateOnly(stats.accountCreatedAt)}（约 ${stats.accountAgeYears.toFixed(1)} 年），` +
        `关注者 ${formatInteger(stats.followers)} 人。本次未获取到公开仓库（GitHub 公开仓库数显示为 ${formatInteger(stats.publicRepos)}），` +
        '因此无法评估原创方向与近期活跃度，以下内容主要基于账号公开信息，请谨慎参考。';
  } else if (stats.originalCount === 0) {
    narrative = en
      ? `The GitHub account @${stats.login} was created on ${formatDateOnly(stats.accountCreatedAt)} (about ${stats.accountAgeYears.toFixed(1)} years ago). This analysis fetched ${formatInteger(stats.fetchedRepoCount)} public repositories, all of which are forks; no non-fork original repositories were found. The account has ${formatInteger(stats.followers)} followers and ${formatInteger(stats.totalStars)} total Stars. The profile below mainly reflects public account information; original capability needs other evidence.`
      : `@${stats.login} 的 GitHub 账号创建于 ${formatDateOnly(stats.accountCreatedAt)}（约 ${stats.accountAgeYears.toFixed(1)} 年），` +
        `本次分析 ${formatInteger(stats.fetchedRepoCount)} 个公开仓库，但全部为 fork，未发现非 fork 原创仓库。` +
        `关注者 ${formatInteger(stats.followers)} 人，累计获得 ${formatInteger(stats.totalStars)} Stars。以下画像主要反映公开账号信息，原创能力需结合其他材料判断。`;
  } else {
    const latestText = en
      ? stats.recency.latestPush
        ? `The latest original-repository push was on ${formatDateOnly(stats.recency.latestPush)}, with ${stats.recency.active90}/${stats.originalCount} original repositories pushed in the last 90 days`
        : 'No valid original-repository push timestamps yet'
      : stats.recency.latestPush
        ? `最近一次原创仓库推送为 ${formatDateOnly(stats.recency.latestPush)}，近 90 天有推送的原创仓库 ${stats.recency.active90}/${stats.originalCount} 个`
        : '暂无有效的原创仓库推送时间记录';
    narrative = en
      ? `The GitHub account @${stats.login} was created on ${formatDateOnly(stats.accountCreatedAt)} (about ${stats.accountAgeYears.toFixed(1)} years ago). This analysis fetched ${formatInteger(stats.fetchedRepoCount)} public repositories: ${stats.originalCount} original and ${stats.forkedCount} forks. Original repositories have ${formatInteger(stats.originalStars)} Stars in total; main domains are ${domainText} and common languages are ${languageText}. ${latestText}. Overall the profile leans toward “${primaryRole}” with an experience stage around “${stage.label}”.`
      : `@${stats.login} 的 GitHub 账号创建于 ${formatDateOnly(stats.accountCreatedAt)}（约 ${stats.accountAgeYears.toFixed(1)} 年），` +
        `本次分析 ${formatInteger(stats.fetchedRepoCount)} 个公开仓库，其中原创 ${stats.originalCount} 个、fork ${stats.forkedCount} 个。` +
        `原创仓库累计获得 ${formatInteger(stats.originalStars)} Stars，主要领域为 ${domainText}，常用语言为 ${languageText}。` +
        `${latestText}。整体画像偏向「${primaryRole}」，经验阶段约为「${stage.label}」。`;
  }

  const strengths: string[] = [];
  const cautions: string[] = [];
  const pct = (ratio: number) => `${Math.round(ratio * 100)}%`;

  if (stats.originalCount > 0) {
    if (stats.recency.active90 >= 1 && stats.recency.active90Ratio >= 0.3) {
      strengths.push(
        en
          ? `Recent activity: ${stats.recency.active90} original repositories were pushed in the last 90 days (${pct(stats.recency.active90Ratio)}).`
          : `近期活跃：${stats.recency.active90} 个原创仓库在近 90 天有推送（占 ${pct(stats.recency.active90Ratio)}）。`,
      );
    }
    if (stats.accountAgeYears >= 5) {
      strengths.push(
        en
          ? `Established account: created about ${stats.accountAgeYears.toFixed(1)} years ago.`
          : `账号沉淀：账号已创建约 ${stats.accountAgeYears.toFixed(1)} 年。`,
      );
    }
    if (stats.originalStars >= 1000) {
      strengths.push(
        en
          ? `Community attention: original repositories have ${formatInteger(stats.originalStars)} Stars in total, with a top repository at ${formatInteger(stats.topRepoStars)} Stars.`
          : `社区关注：原创仓库累计 ${formatInteger(stats.originalStars)} Stars，最高单仓库 ${formatInteger(stats.topRepoStars)} Stars。`,
      );
    }
    if (stats.languages.length >= 4) {
      strengths.push(
        en
          ? `Broad stack: original repositories cover ${stats.languages.length} languages and ${stats.domains.filter((item) => item.domain !== 'other').length} non-other domains.`
          : `技术栈较广：原创仓库覆盖 ${stats.languages.length} 种语言、${stats.domains.filter((item) => item.domain !== 'other').length} 个非其他领域。`,
      );
    }
    if (
      stats.originalCount >= 3 &&
      stats.hygiene.descriptionRatio >= 0.7 &&
      stats.hygiene.licenseRatio >= 0.6
    ) {
      strengths.push(
        en
          ? `Complete metadata: ${pct(stats.hygiene.descriptionRatio)} of original repositories have descriptions and ${pct(stats.hygiene.licenseRatio)} have recognized licenses.`
          : `工程信息较完整：原创仓库简介完整率 ${pct(stats.hygiene.descriptionRatio)}，License 识别率 ${pct(stats.hygiene.licenseRatio)}。`,
      );
    }
    if (stats.originalCount >= 2 && stats.hygiene.issuesEnabledRatio >= 0.8) {
      strengths.push(
        en
          ? `Open collaboration: ${pct(stats.hygiene.issuesEnabledRatio)} of original repositories have Issues enabled.`
          : `协作入口开放：${pct(stats.hygiene.issuesEnabledRatio)} 的原创仓库开启了 Issues。`,
      );
    }
    if (stats.topics.length >= 5) {
      strengths.push(
        en
          ? `Active Topics tagging: original repositories span ${stats.topics.length} distinct Topics.`
          : `Topics 标注积极：原创仓库共出现 ${stats.topics.length} 个不同 Topics。`,
      );
    }
  }
  if (strengths.length === 0) {
    strengths.push(
      en
        ? 'No standout public signal yet; consider adding original repositories, documentation and Topics.'
        : '暂未发现特别突出的公开信号，可继续补充原创仓库、项目文档与 Topics 标注。',
    );
  }

  if (stats.totalRepos === 0) {
    cautions.push(en ? 'No public repositories fetched; profile information is limited.' : '未获取到公开仓库，画像信息有限。');
  } else if (stats.originalCount === 0) {
    cautions.push(
      en
        ? 'All public repositories are forks, so original-work direction cannot be assessed; output, activity, breadth, hygiene and collaboration scores are 0.'
        : '公开仓库全部为 fork，缺少可判断原创方向的仓库；产出、活跃、广度、规范与协作分均记 0。',
    );
  }
  if (stats.forkedCount > 0 && stats.originalCount > 0) {
    const forkRatio = safeRatio(stats.forkedCount, stats.totalRepos);
    if (forkRatio >= 0.5 || stats.forkedCount > stats.originalCount) {
      cautions.push(
        en
          ? `High fork share (${stats.forkedCount} forks vs ${stats.originalCount} original repos); interpret original-project metrics with care.`
          : `fork 占比较高（fork ${stats.forkedCount} 个 / 原创 ${stats.originalCount} 个），原创项目指标需谨慎解读。`,
      );
    }
  }
  if (stats.originalCount > 0) {
    if (stats.recency.latestPush === null) {
      cautions.push(
        en
          ? 'No original-repository push timestamps yet; recent maintenance cadence cannot be judged.'
          : '暂无原创仓库推送时间记录，无法判断近期维护节奏。',
      );
    } else if (
      stats.recency.daysSinceLatestPush !== null &&
      stats.recency.daysSinceLatestPush > 365
    ) {
      cautions.push(
        en
          ? `Long inactive: the latest original-repository push was about ${stats.recency.daysSinceLatestPush} days ago (${formatDateOnly(stats.recency.latestPush)}).`
          : `长期未更新：最近一次原创仓库推送距今约 ${stats.recency.daysSinceLatestPush} 天（${formatDateOnly(stats.recency.latestPush)}）。`,
      );
    } else if (stats.recency.active180 === 0) {
      cautions.push(
        en
          ? 'No original-repository pushes in the last 180 days; maintenance cadence may be slowing.'
          : '近 180 天没有原创仓库推送记录，维护节奏可能放缓。',
      );
    }
    if (stats.originalStars >= 100 && stats.starsConcentration >= 0.7 && stats.topRepos[0]) {
      cautions.push(
        en
          ? `Concentrated attention: ${stats.topRepos[0].fullName} accounts for ${pct(stats.starsConcentration)} of original Stars; one popular repository is not equivalent to overall capability.`
          : `关注度集中：${stats.topRepos[0].fullName} 占原创 Stars 的 ${pct(stats.starsConcentration)}，注意单仓库热度和整体能力不等价。`,
      );
    }
    if (stats.hygiene.licenseRatio < 0.5) {
      cautions.push(
        en
          ? `Insufficient license tagging: only ${pct(stats.hygiene.licenseRatio)} of original repositories have a GitHub-recognized License.`
          : `许可证标识不足：仅 ${pct(stats.hygiene.licenseRatio)} 的原创仓库被 GitHub 识别到 License。`,
      );
    }
    if (stats.hygiene.descriptionRatio < 0.5) {
      cautions.push(
        en
          ? `Low description completeness: only ${pct(stats.hygiene.descriptionRatio)} of original repositories have a description.`
          : `描述完整度偏低：仅 ${pct(stats.hygiene.descriptionRatio)} 的原创仓库填写了简介。`,
      );
    }
  }
  if (stats.archivedCount > 0) {
    cautions.push(
      en
        ? `${stats.archivedCount} public repositories are archived.`
        : `有 ${stats.archivedCount} 个公开仓库处于归档状态。`,
    );
  }
  if (stats.accountAgeYears < 1) {
    cautions.push(
      en
        ? 'Account created less than 1 year ago; limited public data may make the profile unstable.'
        : '账号创建不足 1 年，公开数据较少，画像可能不稳定。',
    );
  }
  if (stats.truncated) {
    cautions.push(
      en
        ? 'Public repository count exceeds this analysis scope; only up to 200 most recently pushed public repositories were analyzed.'
        : '公开仓库数量超过本次分析范围，仅分析了最近推送的最多 200 个公开仓库。',
    );
  }
  if (cautions.length === 0) {
    cautions.push(
      en
        ? 'No obvious risk notes found; still combine specific repository code, documentation and contributions before judging.'
        : '暂未发现明显风险提示，仍建议结合具体仓库代码、文档与贡献记录判断。',
    );
  }

  return {
    primaryRole,
    roles,
    roleEvidence,
    stage,
    narrative,
    strengths,
    cautions,
  };
}

export interface DevTaskPersona {
  key: string;
  title: string;
  fit: number;
  evidence: string;
  suggestion: string;
}

interface TaskDef {
  key: string;
  title: string;
  titleEn: string;
  suggestion: string;
  suggestionEn: string;
  score: (stats: DevStats) => number;
  evidence: (stats: DevStats) => string[];
}

function shareText(label: string, share: number): string {
  return `${label}占原创仓库 ${Math.round(share * 100)}%`;
}

function topicEvidence(stats: DevStats, names: string[]): string | null {
  const wanted = new Set(names.map((name) => name.toLowerCase()));
  const matched = stats.topics.filter((item) => wanted.has(item.topic.toLowerCase()));
  if (matched.length === 0) return null;
  return `Topics 命中 ${matched
    .slice(0, 3)
    .map((item) => `#${item.topic}`)
    .join('、')}`;
}

function languageEvidence(stats: DevStats, names: string[]): string | null {
  const wanted = new Set(names.map((name) => name.toLowerCase()));
  const matched = stats.languages.filter((item) => wanted.has(item.language.toLowerCase()));
  if (matched.length === 0) return null;
  return `常用语言 ${matched
    .slice(0, 2)
    .map((item) => `${item.language}（${Math.round(item.repoShare * 100)}%）`)
    .join('、')}`;
}

const TASK_DEFS: TaskDef[] = [
  {
    key: 'app',
    title: '应用开发',
    titleEn: 'Application development',
    suggestion: '可从应用层功能、界面组件或 API 集成的小改动入手。',
    suggestionEn: 'Start with small application features, UI components or API integrations.',
    score: (stats) =>
      clamp(
        shareOfDomain(stats, 'frontend') * 70 +
          shareOfDomain(stats, 'backend') * 60 +
          shareOfDomain(stats, 'mobile') * 70 +
          shareOfLanguage(stats, ['TypeScript', 'JavaScript', 'Python', 'Go', 'Java', 'Swift', 'Kotlin', 'Dart', 'C#', 'Ruby', 'PHP']) * 25 +
          shareOfTopic(stats, ['react', 'vue', 'nextjs', 'api', 'web', 'app', 'android', 'ios']) * 15,
        0,
        100,
      ),
    evidence: (stats) => {
      const parts: string[] = [];
      if (shareOfDomain(stats, 'frontend') > 0) parts.push(shareText('前端', shareOfDomain(stats, 'frontend')));
      if (shareOfDomain(stats, 'backend') > 0) parts.push(shareText('后端', shareOfDomain(stats, 'backend')));
      if (shareOfDomain(stats, 'mobile') > 0) parts.push(shareText('移动端', shareOfDomain(stats, 'mobile')));
      const langs = languageEvidence(stats, ['TypeScript', 'JavaScript', 'Python', 'Go', 'Java', 'Swift', 'Kotlin', 'Dart']);
      if (langs) parts.push(langs);
      const topics = topicEvidence(stats, ['react', 'vue', 'nextjs', 'api', 'web', 'app', 'android', 'ios']);
      if (topics) parts.push(topics);
      return parts;
    },
  },
  {
    key: 'tools',
    title: '工具与脚本',
    titleEn: 'Tools & scripts',
    suggestion: '适合从 CLI 子命令、脚本自动化或开发者工具插件开始。',
    suggestionEn: 'Start with CLI subcommands, script automation or developer-tool plugins.',
    score: (stats) =>
      clamp(
        shareOfDomain(stats, 'tools') * 70 +
          shareOfLanguage(stats, ['Python', 'Go', 'JavaScript', 'TypeScript', 'Rust', 'Shell', 'C', 'C++']) * 20 +
          shareOfTopic(stats, ['cli', 'tool', 'script', 'automation', 'devtools']) * 20,
        0,
        100,
      ),
    evidence: (stats) => {
      const parts: string[] = [];
      if (shareOfDomain(stats, 'tools') > 0) parts.push(shareText('开发工具', shareOfDomain(stats, 'tools')));
      const langs = languageEvidence(stats, ['Python', 'Go', 'JavaScript', 'TypeScript', 'Rust', 'Shell']);
      if (langs) parts.push(langs);
      const topics = topicEvidence(stats, ['cli', 'tool', 'script', 'automation', 'devtools']);
      if (topics) parts.push(topics);
      return parts;
    },
  },
  {
    key: 'docs',
    title: '文档与社区维护',
    titleEn: 'Documentation & community maintenance',
    suggestion: '可从 README 完善、示例补充、Issue 分流与翻译开始。',
    suggestionEn: 'Start with README improvements, examples, issue triage or translation.',
    score: (stats) =>
      clamp(
        shareOfDomain(stats, 'learning') * 65 +
          shareOfLanguage(stats, ['Markdown', 'MDX', 'Jupyter Notebook']) * 35 +
          shareOfTopic(stats, ['awesome', 'tutorial', 'docs', 'guide', 'documentation', 'learning']) * 25 +
          stats.hygiene.descriptionRatio * 10 +
          stats.hygiene.issuesEnabledRatio * 10,
        0,
        100,
      ),
    evidence: (stats) => {
      const parts: string[] = [];
      if (shareOfDomain(stats, 'learning') > 0) parts.push(shareText('学习/资源', shareOfDomain(stats, 'learning')));
      const langs = languageEvidence(stats, ['Markdown', 'MDX', 'Jupyter Notebook']);
      if (langs) parts.push(langs);
      const topics = topicEvidence(stats, ['awesome', 'tutorial', 'docs', 'guide', 'documentation', 'learning']);
      if (topics) parts.push(topics);
      if (stats.originalCount >= 3) parts.push(`原创仓库简介完整率 ${Math.round(stats.hygiene.descriptionRatio * 100)}%`);
      return parts;
    },
  },
  {
    key: 'dataviz',
    title: '数据可视化',
    titleEn: 'Data visualization',
    suggestion: '可尝试图表组件、数据面板或可视化示例。',
    suggestionEn: 'Try chart components, data dashboards or visualization examples.',
    score: (stats) =>
      clamp(
        shareOfDomain(stats, 'frontend') * 40 +
          shareOfDomain(stats, 'database') * 25 +
          shareOfLanguage(stats, ['JavaScript', 'TypeScript', 'Python', 'R', 'HTML', 'CSS']) * 20 +
          shareOfTopic(stats, ['visualization', 'dataviz', 'chart', 'charts', 'd3', 'dashboard', 'echarts', 'plotly']) * 35,
        0,
        100,
      ),
    evidence: (stats) => {
      const parts: string[] = [];
      if (shareOfDomain(stats, 'frontend') > 0) parts.push(shareText('前端', shareOfDomain(stats, 'frontend')));
      if (shareOfDomain(stats, 'database') > 0) parts.push(shareText('数据库', shareOfDomain(stats, 'database')));
      const langs = languageEvidence(stats, ['JavaScript', 'TypeScript', 'Python', 'R', 'HTML', 'CSS']);
      if (langs) parts.push(langs);
      const topics = topicEvidence(stats, ['visualization', 'dataviz', 'chart', 'charts', 'd3', 'dashboard', 'echarts', 'plotly']);
      if (topics) parts.push(topics);
      return parts;
    },
  },
  {
    key: 'ai',
    title: 'AI 应用原型',
    titleEn: 'AI application prototypes',
    suggestion: '可先复现示例、补充提示词/评测脚本或小型 AI 应用原型。',
    suggestionEn: 'Reproduce examples, add prompts/evaluation scripts or build a small AI prototype.',
    score: (stats) =>
      clamp(
        shareOfDomain(stats, 'ai') * 75 +
          shareOfLanguage(stats, ['Python', 'Jupyter Notebook']) * 20 +
          shareOfTopic(stats, ['ai', 'llm', 'agent', 'machine-learning', 'deep-learning', 'rag', 'gpt']) * 25,
        0,
        100,
      ),
    evidence: (stats) => {
      const parts: string[] = [];
      if (shareOfDomain(stats, 'ai') > 0) parts.push(shareText('AI / LLM', shareOfDomain(stats, 'ai')));
      const langs = languageEvidence(stats, ['Python', 'Jupyter Notebook']);
      if (langs) parts.push(langs);
      const topics = topicEvidence(stats, ['ai', 'llm', 'agent', 'machine-learning', 'deep-learning', 'rag', 'gpt']);
      if (topics) parts.push(topics);
      return parts;
    },
  },
  {
    key: 'testing',
    title: '测试与工程化',
    titleEn: 'Testing & engineering',
    suggestion: '可从补充测试用例、CI 配置、lint 规则或发布脚本开始。',
    suggestionEn: 'Start with test cases, CI configuration, lint rules or release scripts.',
    score: (stats) =>
      clamp(
        shareOfDomain(stats, 'devops') * 60 +
          shareOfDomain(stats, 'tools') * 25 +
          shareOfLanguage(stats, ['Go', 'TypeScript', 'Python', 'Java', 'Rust']) * 10 +
          shareOfTopic(stats, ['test', 'testing', 'ci', 'cd', 'devops', 'playwright', 'vitest', 'jest', 'lint']) * 30 +
          stats.hygiene.licenseRatio * 10,
        0,
        100,
      ),
    evidence: (stats) => {
      const parts: string[] = [];
      if (shareOfDomain(stats, 'devops') > 0) parts.push(shareText('DevOps / 系统', shareOfDomain(stats, 'devops')));
      if (shareOfDomain(stats, 'tools') > 0) parts.push(shareText('开发工具', shareOfDomain(stats, 'tools')));
      const topics = topicEvidence(stats, ['test', 'testing', 'ci', 'cd', 'devops', 'playwright', 'vitest', 'jest', 'lint']);
      if (topics) parts.push(topics);
      if (stats.originalCount >= 3) parts.push(`原创仓库 License 识别率 ${Math.round(stats.hygiene.licenseRatio * 100)}%`);
      return parts;
    },
  },
];

function taskEvidenceEn(key: string, stats: DevStats): string[] {
  const parts: string[] = [];
  const shareEn = (label: string, share: number) => `${label} accounts for ${Math.round(share * 100)}% of original repos`;
  const langEn = (names: string[]) => {
    const lower = new Set(names.map((name) => name.toLowerCase()));
    const matched = stats.languages.filter((item) => lower.has(item.language.toLowerCase()));
    if (matched.length === 0) return null;
    return `Common languages ${matched
      .slice(0, 2)
      .map((item) => `${item.language} (${Math.round(item.repoShare * 100)}%)`)
      .join(', ')}`;
  };
  const topicEn = (names: string[]) => {
    const lower = new Set(names.map((name) => name.toLowerCase()));
    const matched = stats.topics.filter((item) => lower.has(item.topic.toLowerCase()));
    if (matched.length === 0) return null;
    return `Topics matched ${matched
      .slice(0, 3)
      .map((item) => `#${item.topic}`)
      .join(', ')}`;
  };
  if (key === 'app') {
    if (shareOfDomain(stats, 'frontend') > 0) parts.push(shareEn('Frontend', shareOfDomain(stats, 'frontend')));
    if (shareOfDomain(stats, 'backend') > 0) parts.push(shareEn('Backend', shareOfDomain(stats, 'backend')));
    if (shareOfDomain(stats, 'mobile') > 0) parts.push(shareEn('Mobile', shareOfDomain(stats, 'mobile')));
    const langs = langEn(['TypeScript', 'JavaScript', 'Python', 'Go', 'Java', 'Swift', 'Kotlin', 'Dart']);
    if (langs) parts.push(langs);
    const topics = topicEn(['react', 'vue', 'nextjs', 'api', 'web', 'app', 'android', 'ios']);
    if (topics) parts.push(topics);
  } else if (key === 'tools') {
    if (shareOfDomain(stats, 'tools') > 0) parts.push(shareEn('Developer tools', shareOfDomain(stats, 'tools')));
    const langs = langEn(['Python', 'Go', 'JavaScript', 'TypeScript', 'Rust', 'Shell']);
    if (langs) parts.push(langs);
    const topics = topicEn(['cli', 'tool', 'script', 'automation', 'devtools']);
    if (topics) parts.push(topics);
  } else if (key === 'docs') {
    if (shareOfDomain(stats, 'learning') > 0) parts.push(shareEn('Learning/resources', shareOfDomain(stats, 'learning')));
    const langs = langEn(['Markdown', 'MDX', 'Jupyter Notebook']);
    if (langs) parts.push(langs);
    const topics = topicEn(['awesome', 'tutorial', 'docs', 'guide', 'documentation', 'learning']);
    if (topics) parts.push(topics);
    if (stats.originalCount >= 3) {
      parts.push(`original repo description completeness ${Math.round(stats.hygiene.descriptionRatio * 100)}%`);
    }
  } else if (key === 'dataviz') {
    if (shareOfDomain(stats, 'frontend') > 0) parts.push(shareEn('Frontend', shareOfDomain(stats, 'frontend')));
    if (shareOfDomain(stats, 'database') > 0) parts.push(shareEn('Database', shareOfDomain(stats, 'database')));
    const langs = langEn(['JavaScript', 'TypeScript', 'Python', 'R', 'HTML', 'CSS']);
    if (langs) parts.push(langs);
    const topics = topicEn(['visualization', 'dataviz', 'chart', 'charts', 'd3', 'dashboard', 'echarts', 'plotly']);
    if (topics) parts.push(topics);
  } else if (key === 'ai') {
    if (shareOfDomain(stats, 'ai') > 0) parts.push(shareEn('AI / LLM', shareOfDomain(stats, 'ai')));
    const langs = langEn(['Python', 'Jupyter Notebook']);
    if (langs) parts.push(langs);
    const topics = topicEn(['ai', 'llm', 'agent', 'machine-learning', 'deep-learning', 'rag', 'gpt']);
    if (topics) parts.push(topics);
  } else {
    if (shareOfDomain(stats, 'devops') > 0) parts.push(shareEn('DevOps / Systems', shareOfDomain(stats, 'devops')));
    if (shareOfDomain(stats, 'tools') > 0) parts.push(shareEn('Developer tools', shareOfDomain(stats, 'tools')));
    const topics = topicEn(['test', 'testing', 'ci', 'cd', 'devops', 'playwright', 'vitest', 'jest', 'lint']);
    if (topics) parts.push(topics);
    if (stats.originalCount >= 3) {
      parts.push(`original repo License recognition rate ${Math.round(stats.hygiene.licenseRatio * 100)}%`);
    }
  }
  return parts;
}

/** Infer suitable collaboration task types with evidence grounded in stats. */
export function inferTaskPersona(stats: DevStats, lang: Lang = 'zh'): DevTaskPersona[] {
  const en = lang === 'en';
  const scored = TASK_DEFS.map((def, index) => ({
    def,
    index,
    fit: round1(clamp(def.score(stats), 0, 100)),
    parts: en ? taskEvidenceEn(def.key, stats) : def.evidence(stats),
  })).sort((a, b) => b.fit - a.fit || a.index - b.index);

  const meaningful = scored.filter((item) => item.fit >= 18).slice(0, 5);
  const chosen =
    meaningful.length >= 2
      ? meaningful
      : scored
          .slice(0, 3)
          .map((item) => ({ ...item, fit: Math.min(item.fit, 18) }));

  return chosen.map(({ def, fit, parts }) => ({
    key: def.key,
    title: en ? def.titleEn : def.title,
    fit: round1(fit),
    evidence:
      stats.originalCount === 0 || parts.length === 0
        ? en
          ? 'Few public original repositories, so there is no direct supporting data yet; try a small task or documentation contribution first.'
          : '公开原创仓库较少，暂无直接数据支撑；建议从小任务或文档贡献开始尝试。'
        : en
          ? `${parts.join('; ')}.`
          : `${parts.join('；')}。`,
    suggestion: en ? def.suggestionEn : def.suggestion,
  }));
}

export interface DevProfileAnalysis {
  stats: DevStats;
  dimensions: DevDimension[];
  narrative: DevNarrative;
  taskPersona: DevTaskPersona[];
  analyzedAt: string;
}

export function analyzeDevProfile(
  input: DevAnalysisInput,
  options: AggregateDevOptions = {},
): DevProfileAnalysis {
  const nowMs = resolveNow(options.now);
  const stats = aggregateGithubProfile(input.user, input.repos, {
    now: nowMs,
    truncated: input.truncated ?? options.truncated,
  });
  const lang: Lang = options.lang ?? 'zh';
  return {
    stats,
    dimensions: computeDevDimensions(stats),
    narrative: inferDevNarrative(stats, lang),
    taskPersona: inferTaskPersona(stats, lang),
    analyzedAt: new Date(nowMs).toISOString(),
  };
}

/** Grounded learning / task suggestions from the user's stack and top match. */
export function buildLearningSuggestions(
  stats: DevStats,
  matches: Array<{ repo: IndexRepo; matchScore: number; reasons: string[] }>,
  lang: Lang = 'zh',
): string[] {
  const en = lang === 'en';
  const suggestions: string[] = [];
  const topLanguage = stats.languages[0]?.language ?? null;
  const topDomain = stats.domains.find((item) => item.domain !== 'other') ?? stats.domains[0] ?? null;
  const topMatch = matches[0]?.repo ?? null;
  const domainLabel = topDomain ? (en ? DOMAIN_LABELS_EN[topDomain.domain] : DOMAIN_LABELS[topDomain.domain]) : '';

  if (topLanguage && topDomain) {
    suggestions.push(
      en
        ? `Do a small exercise in your primary language ${topLanguage} (${Math.round(stats.languages[0].repoShare * 100)}% of original repos) and the “${domainLabel}” domain${topMatch ? `, using the docs and examples of catalog project ${topMatch.full_name}` : ''}; reproduce an example first, then try a verifiable small change.`
        : `围绕主语言 ${topLanguage}（${Math.round(stats.languages[0].repoShare * 100)}% 原创仓库）与「${DOMAIN_LABELS[topDomain.domain]}」领域做一个小练习` +
            `${topMatch ? `，可参考目录项目 ${topMatch.full_name} 的文档与示例` : ''}；先复现示例，再尝试一个可验证的小改动。`,
    );
  } else if (topLanguage) {
    suggestions.push(
      en
        ? `Do a small exercise primarily in ${topLanguage}${topMatch ? `, starting with the docs and examples of ${topMatch.full_name}` : ''}; avoid taking on too many new technologies at once.`
        : `以常用语言 ${topLanguage} 为主做一个小练习${topMatch ? `，可从 ${topMatch.full_name} 的文档与示例入手` : ''}，避免一次性展开过多新技术。`,
    );
  } else if (stats.originalCount === 0) {
    suggestions.push(
      en
        ? 'Few public original repositories: create a small project with a README, License and Topics first, then expand; browse high-health catalog projects for inspiration.'
        : '公开原创仓库较少，建议先创建一个带 README、License 与 Topics 的小项目，再逐步扩展；可先浏览目录中的高健康分项目寻找灵感。',
    );
  }

  if (topMatch) {
    const score = topMatch.health?.score;
    const verdict = en
      ? localizedVerdictLabel(topMatch.health?.verdict ?? 'insufficient', 'en')
      : (topMatch.health?.verdictLabel ?? '');
    suggestions.push(
      en
        ? `Start with matched project ${topMatch.full_name}: read its README and issue guide and pick a small, well-scoped task (docs, tests or reproducing an issue); ` +
            (typeof score === 'number'
              ? `its current catalog health score is ${score.toFixed(1)} (${verdict}), used only as a maintenance-activity reference.`
              : 'it has no catalog health score yet; judge using the actual code and issue responsiveness.')
        : `从匹配项目 ${topMatch.full_name} 开始：先阅读 README 与 issue 指南，选择一个范围清晰的小任务（文档、测试或复现问题），` +
            (typeof score === 'number'
              ? `该项目当前目录健康分 ${score.toFixed(1)}（${verdict}），仅作为维护活跃度参考。`
              : '该项目暂缺目录健康分，请结合实际代码与 issue 响应判断。'),
    );
  } else {
    suggestions.push(
      en
        ? 'Catalog matching is temporarily unavailable (static catalog empty or not loaded); retry later. This does not affect the developer profile itself.'
        : '目录项目匹配暂不可用（静态目录为空或未加载），可稍后重试；这不影响开发者侧写本身。',
    );
  }

  if (stats.originalCount > 0 && stats.hygiene.licenseRatio < 0.5) {
    suggestions.push(
      en
        ? `Improve engineering hygiene: only ${Math.round(stats.hygiene.licenseRatio * 100)}% of your original repositories have a License tag; add LICENSE, a README summary and Topics to personal projects for discoverability and collaboration.`
        : `工程规范提升：当前仅 ${Math.round(stats.hygiene.licenseRatio * 100)}% 的原创仓库有 License 标识，可先为个人项目补充 LICENSE、README 简介与 Topics，便于他人发现与协作。`,
    );
  } else if (stats.originalCount > 0 && stats.hygiene.descriptionRatio < 0.7) {
    suggestions.push(
      en
        ? `Improve engineering hygiene: original repository description completeness is ${Math.round(stats.hygiene.descriptionRatio * 100)}%; add a one-line “what problem it solves” and Topics to projects missing descriptions.`
        : `工程规范提升：原创仓库简介完整率为 ${Math.round(stats.hygiene.descriptionRatio * 100)}%，可为缺少描述的项目补一句「它解决什么问题」，并添加 Topics。`,
    );
  }

  return suggestions.slice(0, 3);
}

export interface DevMarkdownMatch {
  repo: IndexRepo;
  matchScore: number;
  reasons: string[];
}

function healthLine(health: HealthInfo | null | undefined): string {
  if (!health || health.score === null) return '数据不足';
  return `${health.score.toFixed(1)}（${health.verdictLabel}）`;
}

/** Client-side Markdown export of profile, dimensions, top repos and matches. */
export function buildDevMarkdown(
  analysis: DevProfileAnalysis,
  matches: DevMarkdownMatch[] = [],
  suggestions: string[] = [],
  lang: Lang = 'zh',
): string {
  const en = lang === 'en';
  const { stats, dimensions, narrative, taskPersona } = analysis;
  const lines: string[] = [];
  const domainLabels = en ? DOMAIN_LABELS_EN : DOMAIN_LABELS;
  if (en) {
    lines.push(`# @${stats.login} · Developer Profile`);
    lines.push('');
    lines.push(`- Generated at: ${formatDateTime(analysis.analyzedAt)}`);
    lines.push(`- Role tags: ${narrative.roles.join(' / ')} · Experience stage: ${narrative.stage.label}`);
    lines.push(`- GitHub: ${stats.htmlUrl}`);
    lines.push(`- Account created: ${formatDateOnly(stats.accountCreatedAt)} (about ${stats.accountAgeYears.toFixed(1)} years ago)`);
    lines.push(
      `- Public repositories: ${stats.fetchedRepoCount} analyzed (${stats.originalCount} original / ${stats.forkedCount} forks)` +
        `${stats.truncated ? ', only the 200 most recently pushed repositories were analyzed' : ''}`,
    );
    lines.push(
      `- Original Stars: ${formatInteger(stats.originalStars)} · All Stars: ${formatInteger(stats.totalStars)} · Followers: ${formatInteger(stats.followers)} · Forks: ${formatInteger(stats.originalForks)}`,
    );
    if (stats.bio) lines.push(`- Bio: ${stats.bio}`);
    lines.push('');
    lines.push('## Developer narrative');
    lines.push('');
    lines.push(narrative.narrative);
    lines.push('');
    lines.push(`> ${narrative.roleEvidence}`);
    lines.push('');
    lines.push(`> ${narrative.stage.reason}`);
    lines.push('');
    lines.push('## Six-dimension profile (0–100, transparent formulas, not code quality)');
    lines.push('');
    lines.push('| Dimension | Score | Definition |');
    lines.push('| --- | --- | --- |');
    for (const dimension of dimensions) {
      lines.push(`| ${dimension.labelEn} | ${dimension.score.toFixed(1)} | ${dimension.formulaEn} |`);
    }
    lines.push('');
    lines.push('## Strengths and caveats');
    lines.push('');
    lines.push('### Strengths');
    for (const item of narrative.strengths) lines.push(`- ${item}`);
    lines.push('');
    lines.push('### Caveats');
    for (const item of narrative.cautions) lines.push(`- ${item}`);
    lines.push('');
    lines.push('## Task persona');
    lines.push('');
    for (const item of taskPersona) {
      lines.push(`- **${item.title}** (fit ${item.fit.toFixed(1)}): ${item.evidence} Suggestion: ${item.suggestion}`);
    }
    lines.push('');
    lines.push('## Language and domain distribution');
    lines.push('');
    if (stats.languages.length > 0) {
      lines.push(
        `- Languages: ${stats.languages
          .slice(0, 6)
          .map((item) => `${item.language} ${item.repoCount} repo(s) (${Math.round(item.repoShare * 100)}%, Stars share ${Math.round(item.starsShare * 100)}%)`)
          .join('; ')}`,
      );
    } else {
      lines.push('- Languages: no original-repository language data yet.');
    }
    if (stats.domains.length > 0) {
      lines.push(
        `- Domains: ${stats.domains
          .map((item) => `${domainLabels[item.domain]} ${item.repoCount} (${Math.round(item.repoShare * 100)}%)`)
          .join('; ')}`,
      );
    } else {
      lines.push('- Domains: no original-repository domain data yet.');
    }
    if (stats.topics.length > 0) {
      lines.push(`- Topics: ${stats.topics.slice(0, 12).map((item) => `#${item.topic}`).join(' ')}`);
    }
    lines.push(
      `- Recent activity: ${stats.recency.active90}/${stats.originalCount} original repos pushed in 90d, ${stats.recency.active180}/${stats.originalCount} in 180d, ${stats.recency.active365}/${stats.originalCount} in 365d; latest push ${stats.recency.latestPush ? formatDateOnly(stats.recency.latestPush) : '—'}`,
    );
    lines.push('');
    lines.push('## Representative repositories (Top 6)');
    lines.push('');
    if (stats.topRepos.length === 0) {
      lines.push('- No public repositories.');
    } else {
      for (const repo of stats.topRepos) {
        lines.push(
          `- **${repo.fullName}**${repo.fork ? ' (fork)' : ''}${repo.archived ? ' (archived)' : ''} · ${repo.language ?? 'language not labeled'} · ⭐ ${formatInteger(repo.stars)} · Forks ${formatInteger(repo.forks)} · pushed ${formatDateOnly(repo.pushedAt)}`,
        );
        if (repo.description) lines.push(`  - ${repo.description}`);
        lines.push(`  - ${repo.htmlUrl}`);
      }
    }
    lines.push('');
    lines.push('## Recommended project matches');
    lines.push('');
    if (matches.length === 0) {
      lines.push('- Static catalog is empty or unavailable; no match recommendations yet.');
    } else {
      for (const match of matches) {
        const health = match.repo.health;
        const healthText =
          !health || health.score === null
            ? 'Insufficient data'
            : `${health.score.toFixed(1)} (${localizedVerdictLabel(health.verdict, 'en')})`;
        lines.push(
          `- **${match.repo.full_name}** · match ${match.matchScore.toFixed(1)} · ${domainLabels[match.repo.domain] ?? match.repo.domain} / ${match.repo.language ?? 'language not labeled'} · catalog health score ${healthText}`,
        );
        lines.push(`  - Reasons: ${match.reasons.join('; ')}`);
        lines.push(`  - https://github.com/${match.repo.full_name}`);
      }
    }
    lines.push('');
    if (suggestions.length > 0) {
      lines.push('## Task / learning suggestions');
      lines.push('');
      for (const suggestion of suggestions) lines.push(`- ${suggestion}`);
      lines.push('');
    }
    lines.push('## Sources and notes');
    lines.push('');
    lines.push('- Data comes from the public GitHub REST API (/users/{login} and /users/{login}/repos, at most 3 requests), computed entirely in the browser; no data is uploaded.');
    lines.push('- Six-dimension scores are heuristics from public metadata using log/capped scales; they do not measure code quality, security or real seniority. Roles and task persona are deterministic rule inferences.');
    lines.push('- Project matching ranks overlap between your public languages/domains/Topics and the OpenRank static catalog; catalog health/live signals are only tie-breakers and explanations, not your skill level.');
    lines.push('- Inspired by OpenScout (in-depth developer profile / six-dimension radar) and Zai Sikao (GitHub username to profile + personalized project recommendations).');
    return lines.join('\n');
  }
  lines.push(`# @${stats.login} · 开发者侧写 / Developer Profile`);
  lines.push('');
  lines.push(`- 生成时间：${formatDateTime(analysis.analyzedAt)}`);
  lines.push(`- 角色标签：${narrative.roles.join(' / ')} · 经验阶段：${narrative.stage.label}`);
  lines.push(`- GitHub：${stats.htmlUrl}`);
  lines.push(`- 账号创建：${formatDateOnly(stats.accountCreatedAt)}（约 ${stats.accountAgeYears.toFixed(1)} 年）`);
  lines.push(
    `- 公开仓库：${stats.fetchedRepoCount} 个已分析（原创 ${stats.originalCount} / fork ${stats.forkedCount}）` +
      `${stats.truncated ? '，仅分析最近推送的最多 200 个仓库' : ''}`,
  );
  lines.push(
    `- 原创 Stars：${formatInteger(stats.originalStars)} · 全部 Stars：${formatInteger(stats.totalStars)} · 关注者：${formatInteger(stats.followers)} · Forks：${formatInteger(stats.originalForks)}`,
  );
  if (stats.bio) lines.push(`- 简介：${stats.bio}`);
  lines.push('');
  lines.push('## 开发者侧写');
  lines.push('');
  lines.push(narrative.narrative);
  lines.push('');
  lines.push(`> ${narrative.roleEvidence}`);
  lines.push('');
  lines.push(`> ${narrative.stage.reason}`);
  lines.push('');
  lines.push('## 六维画像（0–100，透明公式，不代表代码质量）');
  lines.push('');
  lines.push('| 维度 | 分数 | 口径 |');
  lines.push('| --- | --- | --- |');
  for (const dimension of dimensions) {
    lines.push(`| ${dimension.label} | ${dimension.score.toFixed(1)} | ${dimension.formula} |`);
  }
  lines.push('');
  lines.push('## 优势与注意事项');
  lines.push('');
  lines.push('### 优势');
  for (const item of narrative.strengths) lines.push(`- ${item}`);
  lines.push('');
  lines.push('### 注意事项');
  for (const item of narrative.cautions) lines.push(`- ${item}`);
  lines.push('');
  lines.push('## 任务侧写');
  lines.push('');
  for (const item of taskPersona) {
    lines.push(`- **${item.title}**（契合度 ${item.fit.toFixed(1)}）：${item.evidence} 建议：${item.suggestion}`);
  }
  lines.push('');
  lines.push('## 语言与领域分布');
  lines.push('');
  if (stats.languages.length > 0) {
    lines.push(
      `- 语言：${stats.languages
        .slice(0, 6)
        .map((item) => `${item.language} ${item.repoCount} 个仓库（${Math.round(item.repoShare * 100)}%，Stars 占比 ${Math.round(item.starsShare * 100)}%）`)
        .join('；')}`,
    );
  } else {
    lines.push('- 语言：暂无原创仓库语言数据。');
  }
  if (stats.domains.length > 0) {
    lines.push(
      `- 领域：${stats.domains
        .map((item) => `${DOMAIN_LABELS[item.domain]} ${item.repoCount} 个（${Math.round(item.repoShare * 100)}%）`)
        .join('；')}`,
    );
  } else {
    lines.push('- 领域：暂无原创仓库领域数据。');
  }
  if (stats.topics.length > 0) {
    lines.push(`- Topics：${stats.topics.slice(0, 12).map((item) => `#${item.topic}`).join(' ')}`);
  }
  lines.push(
    `- 近期活跃：近 90 天 ${stats.recency.active90}/${stats.originalCount}、近 180 天 ${stats.recency.active180}/${stats.originalCount}、近 365 天 ${stats.recency.active365}/${stats.originalCount} 个原创仓库有推送；最近推送 ${stats.recency.latestPush ? formatDateOnly(stats.recency.latestPush) : '—'}`,
  );
  lines.push('');
  lines.push('## 代表仓库（Top 6）');
  lines.push('');
  if (stats.topRepos.length === 0) {
    lines.push('- 暂无公开仓库。');
  } else {
    for (const repo of stats.topRepos) {
      lines.push(
        `- **${repo.fullName}**${repo.fork ? '（fork）' : ''}${repo.archived ? '（已归档）' : ''} · ${repo.language ?? '未标注语言'} · ⭐ ${formatInteger(repo.stars)} · Forks ${formatInteger(repo.forks)} · 推送 ${formatDateOnly(repo.pushedAt)}`,
      );
      if (repo.description) lines.push(`  - ${repo.description}`);
      lines.push(`  - ${repo.htmlUrl}`);
    }
  }
  lines.push('');
  lines.push('## 项目匹配推荐');
  lines.push('');
  if (matches.length === 0) {
    lines.push('- 静态项目目录为空或不可用，暂时无法生成匹配推荐。');
  } else {
    for (const match of matches) {
      lines.push(
        `- **${match.repo.full_name}** · 匹配度 ${match.matchScore.toFixed(1)} · ${DOMAIN_LABELS[match.repo.domain] ?? match.repo.domain} / ${match.repo.language ?? '未标注语言'} · 目录健康分 ${healthLine(match.repo.health)}`,
      );
      lines.push(`  - 推荐理由：${match.reasons.join('；')}`);
      lines.push(`  - https://github.com/${match.repo.full_name}`);
    }
  }
  lines.push('');
  if (suggestions.length > 0) {
    lines.push('## 任务 / 学习建议');
    lines.push('');
    for (const suggestion of suggestions) lines.push(`- ${suggestion}`);
    lines.push('');
  }
  lines.push('## 数据来源与说明');
  lines.push('');
  lines.push('- 数据来自 GitHub 公开 REST API（/users/{login} 与 /users/{login}/repos，最多 3 次请求），全部在浏览器内计算，不上传任何数据。');
  lines.push('- 六维分数为公开元数据启发式画像，采用对数/封顶尺度，不衡量代码质量、安全性或真实资历；角色与任务侧写为确定性规则推断。');
  lines.push('- 项目匹配仅将你的公开语言/领域/Topics 与 OpenRank 静态目录做重合度排序，目录健康分/实时信号只作为平手参考与说明，不代表你的技能水平。');
  lines.push('- 灵感来源：OpenScout（开发者深度画像/六维雷达）与 在思考（GitHub 用户名 → 画像 + 个性化项目推荐）。');
  return lines.join('\n');
}
