import type { DimensionKey, Repo, RiskFlag } from '../types';

export type RecommendationPriority = 'high' | 'medium' | 'low';

export type RecommendationCategory =
  | 'risk'
  | 'maintenance'
  | 'community'
  | 'growth'
  | 'data'
  | 'selection';

export interface RecommendationLink {
  label: string;
  label_en?: string;
  url: string;
}

const HAN_RE = /[\u3400-\u9fff]/;

const CONFIDENCE_LABELS_ZH: Record<string, string> = {
  high: '高',
  medium: '中',
  low: '低',
  insufficient: '不足',
};

const CONFIDENCE_LABELS_EN: Record<string, string> = {
  high: 'High',
  medium: 'Medium',
  low: 'Low',
  insufficient: 'Insufficient',
};

const VERDICT_LABELS_ZH: Record<string, string> = {
  excellent: '优秀',
  good: '良好',
  fair: '一般',
  caution: '需谨慎',
  insufficient: '数据不足',
};

const VERDICT_LABELS_EN: Record<string, string> = {
  excellent: 'Excellent',
  good: 'Good',
  fair: 'Fair',
  caution: 'Caution',
  insufficient: 'Insufficient',
};

const DIMENSION_LABELS_EN: Record<string, string> = {
  activity: 'Activity',
  community: 'Community & Responsiveness',
  growth: 'Growth',
  sustainability: 'Sustainability & Risk',
  influence: 'Influence',
};

const LINK_LABEL_EN: Record<string, string> = {
  'GitHub 仓库': 'GitHub repository',
  'Issue 列表': 'Issues',
  '最近提交': 'Recent commits',
  '贡献者': 'Contributors',
  '最久未更新 Issue': 'Oldest open issues',
  'LICENSE 文件': 'LICENSE file',
  '变更请求': 'Change requests',
  Releases: 'Releases',
  Pulse: 'Pulse',
  Tags: 'Tags',
  OpenDigger: 'OpenDigger',
  'good first issue': 'good first issue',
};

export function localizedRecommendationLinkLabel(label: string, lang: 'zh' | 'en'): string {
  if (lang === 'zh') return label;
  if (LINK_LABEL_EN[label]) return LINK_LABEL_EN[label];
  return HAN_RE.test(label) ? 'Open' : label;
}

function flagEvidenceForLang(flag: RiskFlag, lang: 'zh' | 'en'): string {
  if (lang === 'zh') return flag.evidence;
  if (flag.evidence_en && !HAN_RE.test(flag.evidence_en)) return flag.evidence_en;
  if (!HAN_RE.test(flag.evidence)) return flag.evidence;
  return flag.label_en || 'Evidence unavailable in English.';
}

function confidenceZh(value: string): string {
  return CONFIDENCE_LABELS_ZH[value] ?? '不足';
}

function verdictZh(value: string, fallback?: string): string {
  return VERDICT_LABELS_ZH[value] ?? fallback ?? value;
}

function confidenceEn(value: string): string {
  return CONFIDENCE_LABELS_EN[value] ?? 'Insufficient';
}

function verdictEn(value: string, fallback?: string): string {
  return VERDICT_LABELS_EN[value] ?? fallback ?? value;
}

function dimensionLabelEn(key: DimensionKey): string {
  return DIMENSION_LABELS_EN[key] ?? key;
}

function withEnglishLinkLabels(rec: Recommendation): Recommendation {
  return {
    ...rec,
    links: rec.links.map((link) => ({
      ...link,
      label_en: link.label_en ?? localizedRecommendationLinkLabel(link.label, 'en'),
    })),
  };
}

export interface Recommendation {
  id: string;
  priority: RecommendationPriority;
  category: RecommendationCategory;
  title_zh: string;
  title_en: string;
  why_zh: string;
  why_en: string;
  steps_zh: string[];
  steps_en: string[];
  links: RecommendationLink[];
}

export interface AudienceHint {
  key: 'production' | 'learning' | 'contribution';
  label_zh: string;
  label_en: string;
  text_zh: string;
  text_en: string;
  tone: 'positive' | 'caution' | 'neutral';
}

export const PRIORITY_ORDER: Record<RecommendationPriority, number> = {
  high: 0,
  medium: 1,
  low: 2,
};

export const PRIORITY_LABELS: Record<'zh' | 'en', Record<RecommendationPriority, string>> = {
  zh: { high: '高优先级', medium: '中优先级', low: '低优先级' },
  en: { high: 'High', medium: 'Medium', low: 'Low' },
};

export const CATEGORY_LABELS: Record<'zh' | 'en', Record<RecommendationCategory, string>> = {
  zh: {
    risk: '风险',
    maintenance: '维护',
    community: '社区',
    growth: '增长',
    data: '数据',
    selection: '选型',
  },
  en: {
    risk: 'Risk',
    maintenance: 'Maintenance',
    community: 'Community',
    growth: 'Growth',
    data: 'Data',
    selection: 'Selection',
  },
};

const DIMENSION_WEAK_RULES: Record<
  DimensionKey,
  {
    title_zh: string;
    title_en: string;
    steps_zh: string[];
    steps_en: string[];
    links: (fullName: string) => RecommendationLink[];
  }
> = {
  activity: {
    title_zh: '活跃度偏弱：先确认近期维护节奏',
    title_en: 'Weak activity: verify recent maintenance cadence',
    steps_zh: [
      '查看最近提交、Release 与 Issue 回复时间，确认是否仍在持续维护',
      '若计划用于生产，锁定版本并准备替代或回退方案',
    ],
    steps_en: [
      'Check recent commits, releases and issue replies to confirm ongoing maintenance',
      'If used in production, pin a version and prepare a fallback or alternative',
    ],
    links: (fullName) => [
      { label: '最近提交', url: `https://github.com/${fullName}/commits` },
      { label: 'Pulse', url: `https://github.com/${fullName}/pulse` },
    ],
  },
  community: {
    title_zh: '社区与响应偏弱：补充 Issue 分流与响应预期',
    title_en: 'Weak community & responsiveness: set triage and response expectations',
    steps_zh: [
      '维护者：定期整理 Issue 标签、复现步骤与响应预期',
      '贡献者：从文档改进、复现问题或 good first issue 开始参与',
      '使用者：提问前先搜索已有 Issue，并提供最小复现',
    ],
    steps_en: [
      'Maintainers: label and triage issues regularly and publish response expectations',
      'Contributors: start with docs fixes, reproductions or good first issues',
      'Users: search existing issues first and include a minimal reproduction',
    ],
    links: (fullName) => [
      { label: 'Issue 列表', url: `https://github.com/${fullName}/issues` },
      {
        label: 'good first issue',
        url: `https://github.com/${fullName}/issues?q=${encodeURIComponent('is:issue is:open label:"good first issue"')}`,
      },
    ],
  },
  growth: {
    title_zh: '增长趋势偏弱：区分短期波动与持续走弱',
    title_en: 'Weak growth: separate short-term noise from a sustained decline',
    steps_zh: [
      '结合下一个月度采样继续观察 OpenRank / Stars / 活跃度是否持续下降',
      '查看最近 Release 与社区讨论，判断是否有可解释的阶段性原因',
    ],
    steps_en: [
      'Keep watching OpenRank, stars and activity across the next sampled month',
      'Review recent releases and community discussions for a plausible cause',
    ],
    links: (fullName) => [
      { label: 'Releases', url: `https://github.com/${fullName}/releases` },
      { label: 'OpenDigger', url: 'https://open-digger.cn/' },
    ],
  },
  sustainability: {
    title_zh: '可持续性 / 风险偏弱：评估维护者依赖与积压',
    title_en: 'Weak sustainability & risk: assess maintainer concentration and backlog',
    steps_zh: [
      '查看贡献者分布、近期新增贡献者与 Issue 积压情况',
      '如用于生产，记录维护者集中风险并准备内部维护预案',
    ],
    steps_en: [
      'Review contributor distribution, new contributors and issue backlog',
      'If used in production, document maintainer concentration risk and a contingency plan',
    ],
    links: (fullName) => [
      { label: '贡献者', url: `https://github.com/${fullName}/graphs/contributors` },
      { label: 'Issue 列表', url: `https://github.com/${fullName}/issues` },
    ],
  },
  influence: {
    title_zh: '影响力相对有限：关注场景匹配而非只看热度',
    title_en: 'Limited influence: focus on fit for your use case over popularity',
    steps_zh: [
      '评估项目是否匹配你的具体场景、文档完整度与生态集成',
      '在小范围内试用并验证关键能力，不单纯依赖影响力分数',
    ],
    steps_en: [
      'Evaluate fit for your use case, documentation quality and ecosystem integration',
      'Pilot within a small scope and verify key capabilities instead of relying on influence alone',
    ],
    links: (fullName) => [{ label: 'GitHub 仓库', url: `https://github.com/${fullName}` }],
  },
};

function fmtScore(value: number | null | undefined): string {
  if (value === null || value === undefined || !Number.isFinite(value)) return '—';
  return value.toFixed(1);
}

function fmtPct(value: number | null | undefined): string {
  if (value === null || value === undefined || !Number.isFinite(value)) return '—';
  const abs = Math.abs(value);
  const text = abs >= 100 ? Math.round(abs).toString() : abs.toFixed(1);
  if (value > 0) return `+${text}%`;
  if (value < 0) return `-${text}%`;
  return '0.0%';
}

function linksFor(fullName: string) {
  const issues = `https://github.com/${fullName}/issues`;
  const goodFirst = `${issues}?q=${encodeURIComponent('is:issue is:open label:"good first issue"')}`;
  const staleIssues = `${issues}?q=${encodeURIComponent('is:issue is:open sort:updated-asc')}`;
  const releases = `https://github.com/${fullName}/releases`;
  const pulse = `https://github.com/${fullName}/pulse`;
  return { repo: `https://github.com/${fullName}`, issues, goodFirst, staleIssues, releases, pulse };
}

function flagRecommendation(
  flag: RiskFlag,
  repo: Repo,
): { priority: RecommendationPriority; category: RecommendationCategory; title_zh: string; title_en: string; steps_zh: string[]; steps_en: string[]; links: RecommendationLink[] } | null {
  const fullName = repo.full_name;
  const urls = linksFor(fullName);
  switch (flag.id) {
    case 'openrank-drop':
      return {
        priority: flag.severity === 'risk' ? 'high' : 'medium',
        category: 'growth',
        title_zh: 'OpenRank 下滑：先核实原因再决定依赖深度',
        title_en: 'OpenRank decline: verify the cause before deeper adoption',
        steps_zh: [
          '查看最近 1–2 个 Release、讨论与维护者动态，判断下滑是否来自阶段性波动',
          '等待下一个 OpenDigger 月度采样确认趋势，必要时先做小范围评估',
          '若用于生产，锁定版本并准备替代方案',
        ],
        steps_en: [
          'Review recent releases, discussions and maintainer activity to see if the drop is temporary',
          'Wait for the next OpenDigger monthly sample to confirm the trend; keep evaluation small-scope',
          'If used in production, pin a version and prepare a fallback',
        ],
        links: [
          { label: 'Pulse', url: urls.pulse },
          { label: 'Releases', url: urls.releases },
        ],
      };
    case 'activity-drop':
      return {
        priority: flag.severity === 'risk' ? 'high' : 'medium',
        category: 'growth',
        title_zh: '活跃度下降：确认项目是否进入低维护期',
        title_en: 'Activity dropped: confirm whether the project is in low-maintenance mode',
        steps_zh: [
          '检查近期提交、Release 与 Issue 响应是否同步减少',
          '在选型中提高替代方案权重，避免单一依赖',
          '贡献者可先询问维护者当前 roadmap 与可参与事项',
        ],
        steps_en: [
          'Check whether commits, releases and issue responses also slowed down',
          'Weigh alternatives more heavily and avoid single-project dependency',
          'Contributors can ask maintainers about the current roadmap and ways to help',
        ],
        links: [
          { label: 'Pulse', url: urls.pulse },
          { label: 'Issue 列表', url: urls.issues },
        ],
      };
    case 'participants-drop':
      return {
        priority: 'medium',
        category: 'community',
        title_zh: '参与者减少：关注社区活跃度与维护者负担',
        title_en: 'Fewer participants: watch community activity and maintainer load',
        steps_zh: [
          '查看贡献者分布与近期讨论，评估维护是否集中在少数人',
          '可通过 good first issue、文档与示例改进降低参与门槛',
        ],
        steps_en: [
          'Review contributor distribution and recent discussions for maintainer concentration',
          'Lower the barrier to participation via good first issues, docs and examples',
        ],
        links: [
          { label: '贡献者', url: `https://github.com/${fullName}/graphs/contributors` },
          { label: 'good first issue', url: urls.goodFirst },
        ],
      };
    case 'new-contributors-drop':
      return {
        priority: 'medium',
        category: 'community',
        title_zh: '新增贡献者下降：补充入门引导与 good first issue',
        title_en: 'Fewer new contributors: strengthen onboarding and good first issues',
        steps_zh: [
          '维护者：整理 good first issue、贡献指南与本地开发说明',
          '贡献者：先从文档、测试或小 bug 入手，降低首次贡献成本',
          '使用者：评估关键问题是否依赖少数维护者响应',
        ],
        steps_en: [
          'Maintainers: curate good first issues, a contributing guide and local setup docs',
          'Contributors: start with docs, tests or small bugs to make a first contribution',
          'Users: assess whether critical questions depend on a few maintainers',
        ],
        links: [
          { label: 'good first issue', url: urls.goodFirst },
          { label: '贡献者', url: `https://github.com/${fullName}/graphs/contributors` },
        ],
      };
    case 'issue-backlog':
      return {
        priority: flag.severity === 'risk' ? 'high' : 'medium',
        category: 'community',
        title_zh: 'Issue 积压：先分流陈旧问题并设定响应预期',
        title_en: 'Issue backlog: triage stale issues and set response expectations',
        steps_zh: [
          '维护者：定期清理过时/重复 Issue，标记优先级与可复现问题',
          '贡献者：协助复现、补充标签或从 good first issue 入手',
          '使用者：提问前搜索已有 Issue，附最小复现与版本信息',
          '选型前确认你关心的问题类型是否有人响应',
        ],
        steps_en: [
          'Maintainers: periodically close stale/duplicate issues and label reproducible ones',
          'Contributors: help reproduce, add labels or pick up good first issues',
          'Users: search existing issues first and include a minimal reproduction and version',
          'Before adoption, check whether issues relevant to your use case get responses',
        ],
        links: [
          { label: 'Issue 列表', url: urls.issues },
          { label: '最久未更新 Issue', url: urls.staleIssues },
          { label: 'good first issue', url: urls.goodFirst },
        ],
      };
    case 'issue-response-slow':
      return {
        priority: 'medium',
        category: 'community',
        title_zh: 'Issue 响应偏慢：设定合理预期并先查已有讨论',
        title_en: 'Slow issue response: set expectations and check existing threads first',
        steps_zh: [
          '提问时提供最小复现、版本与环境，方便维护者快速判断',
          '查看已有 Issue 的响应情况，评估关键问题是否会被及时处理',
          '如问题阻塞使用，可准备临时补丁或替代方案',
        ],
        steps_en: [
          'Include a minimal reproduction, version and environment to help maintainers triage',
          'Review response patterns on existing issues to gauge whether critical bugs get attention',
          'If blocked in production, prepare a local patch or alternative',
        ],
        links: [
          { label: 'Issue 列表', url: urls.issues },
          { label: 'good first issue', url: urls.goodFirst },
        ],
      };
    case 'stars-slowdown':
      return {
        priority: 'low',
        category: 'growth',
        title_zh: 'Stars 增速放缓：关注真实使用与维护指标',
        title_en: 'Star growth slowed: look at actual usage and maintenance signals',
        steps_zh: [
          '不要仅凭 Stars 判断项目质量，结合 Issue 响应、Release 与 Live signals 一起看',
          '继续观察下一期月度指标',
        ],
        steps_en: [
          'Do not judge quality by stars alone; combine issue response, releases and live signals',
          'Keep watching the next monthly sample',
        ],
        links: [
          { label: 'Pulse', url: urls.pulse },
          { label: 'OpenDigger', url: 'https://open-digger.cn/' },
        ],
      };
    case 'stale-data':
      return {
        priority: 'medium',
        category: 'data',
        title_zh: 'OpenDigger 数据滞后：用实时信号交叉验证',
        title_en: 'Stale OpenDigger data: cross-check with live GitHub signals',
        steps_zh: [
          '结合详情页「实时信号 / Live signals」查看最近推送、Release 与归档状态',
          '不要把该项目的月度数值直接与最新月份项目做绝对比较',
          '待 OpenDigger 更新后重新查看趋势与预测',
        ],
        steps_en: [
          'Use the Live signals block (last push, release, archive status) for freshness',
          'Avoid comparing this project’s monthly values directly with fresher-month projects',
          'Re-check trends and forecasts after OpenDigger updates',
        ],
        links: [
          { label: 'GitHub 仓库', url: urls.repo },
          { label: 'OpenDigger', url: 'https://open-digger.cn/' },
        ],
      };
    case 'missing-metrics':
      return {
        priority: repo.health.score === null ? 'medium' : 'low',
        category: 'data',
        title_zh: '指标覆盖不完整：先查实时信号与项目文档',
        title_en: 'Partial metric coverage: inspect live signals and project docs first',
        steps_zh: [
          '查看实时 GitHub 信号（最近推送、Release、Issue）补齐维护判断',
          '阅读 README、Issue 与 Release notes，了解项目定位与活跃度',
          '不要仅凭数据缺失或单项指标下结论',
        ],
        steps_en: [
          'Check live GitHub signals (pushes, releases, issues) to complement maintenance judgment',
          'Read README, issues and release notes for project scope and activity',
          'Do not draw conclusions from missing data or a single metric alone',
        ],
        links: [
          { label: 'GitHub 仓库', url: urls.repo },
          { label: 'OpenDigger', url: 'https://open-digger.cn/' },
        ],
      };
    default:
      return null;
  }
}

/**
 * Pure rule-based action plan generator (zh/en).
 * Every recommendation cites only stored evidence; no guarantees or invented facts.
 */
export function generateRecommendations(repo: Repo): Recommendation[] {
  const recommendations: Recommendation[] = [];
  const seen = new Set<string>();
  const add = (rec: Recommendation) => {
    if (seen.has(rec.id)) return;
    seen.add(rec.id);
    recommendations.push(rec);
  };
  const fullName = repo.full_name;
  const urls = linksFor(fullName);
  const live = repo.live;
  const liveFlags = live?.flags ?? [];
  const liveFlag = (id: string) => liveFlags.find((flag) => flag.id === id);
  const healthFlags = repo.health.flags ?? [];

  if (live?.archived || liveFlag('live-archived')) {
    add({
      id: 'live-archived',
      priority: 'high',
      category: 'maintenance',
      title_zh: '避免用于新生产依赖：仓库已归档',
      title_en: 'Avoid for new production use: repository is archived',
      why_zh: liveFlag('live-archived')?.evidence ?? `GitHub 实时元数据（${live?.fetchedAt?.slice(0, 10) ?? '—'} 抓取）显示仓库已归档（archived=true）。`,
      why_en: (() => {
        const flag = liveFlag('live-archived');
        return flag ? flagEvidenceForLang(flag, 'en') : `Live GitHub metadata (fetched ${live?.fetchedAt?.slice(0, 10) ?? '—'}) reports the repository is archived (archived=true).`;
      })(),
      steps_zh: [
        '先确认是否有官方继任者、替代项目或迁移指南',
        '若必须使用，锁定当前版本并记录归档风险与安全补丁来源',
        '如需长期维护，评估 fork 成本与社区是否有活跃分支',
      ],
      steps_en: [
        'Check whether there is an official successor, alternative or migration guide',
        'If you must use it, pin the current version and document archive and security-patch risks',
        'If long-term use is needed, assess fork cost and whether an active community fork exists',
      ],
      links: [
        { label: 'GitHub 仓库', url: urls.repo },
        { label: 'Releases', url: urls.releases },
      ],
    });
  }
  if (live?.disabled || liveFlag('live-disabled')) {
    add({
      id: 'live-disabled',
      priority: 'high',
      category: 'maintenance',
      title_zh: '避免依赖：仓库已被 GitHub 禁用',
      title_en: 'Avoid depending on this repo: it is disabled',
      why_zh: liveFlag('live-disabled')?.evidence ?? 'GitHub 实时元数据显示仓库已被禁用（disabled=true）。',
      why_en: (() => {
        const flag = liveFlag('live-disabled');
        return flag ? flagEvidenceForLang(flag, 'en') : 'Live GitHub metadata reports the repository is disabled (disabled=true).';
      })(),
      steps_zh: ['确认禁用原因与是否有迁移仓库', '寻找替代项目或 fork，并重新评估许可证与维护情况'],
      steps_en: ['Confirm the reason and whether a replacement repository exists', 'Look for an alternative or fork and re-evaluate license and maintenance'],
      links: [{ label: 'GitHub 仓库', url: urls.repo }],
    });
  }
  if (liveFlag('live-inactive')) {
    add({
      id: 'live-inactive',
      priority: 'high',
      category: 'maintenance',
      title_zh: '超过 1 年未推送：按停更项目评估',
      title_en: 'No push for over a year: evaluate as low-maintenance',
      why_zh: liveFlag('live-inactive')?.evidence ?? 'GitHub 最近推送时间距实时抓取已超过 365 天。',
      why_en: (() => {
        const flag = liveFlag('live-inactive');
        return flag ? flagEvidenceForLang(flag, 'en') : 'Latest GitHub push is more than 365 days before the live fetch time.';
      })(),
      steps_zh: [
        '核对 Issue/讨论是否仍有维护者响应，以及是否有未合并的修复',
        '新项目选型优先考虑活跃替代；如必须使用请锁定版本',
        '贡献前先联系维护者确认是否接受 PR',
      ],
      steps_en: [
        'Check whether issues/discussions still get maintainer responses and pending fixes exist',
        'Prefer active alternatives for new projects; pin a version if you must use it',
        'Contact maintainers before contributing to confirm whether PRs are being reviewed',
      ],
      links: [
        { label: 'Pulse', url: urls.pulse },
        { label: 'Issue 列表', url: urls.issues },
      ],
    });
  } else if (liveFlag('live-stale-push')) {
    add({
      id: 'live-stale-push',
      priority: 'medium',
      category: 'maintenance',
      title_zh: '超过 180 天未推送：确认维护是否放缓',
      title_en: 'No push for over 180 days: confirm maintenance pace',
      why_zh: liveFlag('live-stale-push')?.evidence ?? 'GitHub 最近推送时间距实时抓取已超过 180 天。',
      why_en: (() => {
        const flag = liveFlag('live-stale-push');
        return flag ? flagEvidenceForLang(flag, 'en') : 'Latest GitHub push is more than 180 days before the live fetch time.';
      })(),
      steps_zh: [
        '查看最近 Release、Issue 回复与分支动态，判断是否进入低频维护',
        '若用于生产，锁定版本并关注后续推送变化',
      ],
      steps_en: [
        'Review recent releases, issue replies and branches to judge maintenance cadence',
        'If used in production, pin a version and watch for future pushes',
      ],
      links: [
        { label: 'Pulse', url: urls.pulse },
        { label: 'Releases', url: urls.releases },
      ],
    });
  }
  if (liveFlag('live-release-gap')) {
    add({
      id: 'live-release-gap',
      priority: 'low',
      category: 'maintenance',
      title_zh: '最新 Release 较早：核对发布节奏与分发方式',
      title_en: 'Latest release is old: verify release cadence and distribution',
      why_zh: liveFlag('live-release-gap')?.evidence ?? '最新 Release 距今超过 365 天。',
      why_en: (() => {
        const flag = liveFlag('live-release-gap');
        return flag ? flagEvidenceForLang(flag, 'en') : 'The latest GitHub release is older than 365 days.';
      })(),
      steps_zh: [
        '查看 Release notes、Tags 与包管理器版本，确认是否通过其他渠道发布',
        '使用前确认你依赖的功能与安全修复是否已包含在可用版本中',
      ],
      steps_en: [
        'Check release notes, tags and package registries to see if releases happen elsewhere',
        'Confirm the features and security fixes you need are included in an available version',
      ],
      links: [
        { label: 'Releases', url: urls.releases },
        { label: 'Tags', url: `https://github.com/${fullName}/tags` },
      ],
    });
  } else if (liveFlag('live-no-release')) {
    add({
      id: 'live-no-release',
      priority: 'low',
      category: 'maintenance',
      title_zh: '未发现 GitHub Release：确认分发与版本固定方式',
      title_en: 'No GitHub release found: confirm distribution and pinning',
      why_zh: liveFlag('live-no-release')?.evidence ?? 'GitHub Releases API 未返回已发布 Release。',
      why_en: (() => {
        const flag = liveFlag('live-no-release');
        return flag ? flagEvidenceForLang(flag, 'en') : 'The GitHub Releases API returned no published release.';
      })(),
      steps_zh: [
        '查看 Tags、包管理器或官方文档，确认推荐的安装与升级方式',
        '使用前选择可追溯的 commit/tag 并锁定版本',
      ],
      steps_en: [
        'Check tags, package registries or docs for the recommended install and upgrade path',
        'Pin a traceable commit/tag before use',
      ],
      links: [
        { label: 'Tags', url: `https://github.com/${fullName}/tags` },
        { label: 'Releases', url: urls.releases },
      ],
    });
  }

  for (const flag of healthFlags) {
    const mapped = flagRecommendation(flag, repo);
    if (!mapped) continue;
    add({
      id: `flag-${flag.id}`,
      priority: mapped.priority,
      category: mapped.category,
      title_zh: mapped.title_zh,
      title_en: mapped.title_en,
      why_zh: flag.evidence,
      why_en: `OpenDigger evidence: ${flag.label_en}. ${flagEvidenceForLang(flag, 'en')}`,
      steps_zh: mapped.steps_zh,
      steps_en: mapped.steps_en,
      links: mapped.links,
    });
  }

  if (live && live.license === null) {
    add({
      id: 'live-license-missing',
      priority: 'medium',
      category: 'risk',
      title_zh: '使用或分发前确认许可证',
      title_en: 'Confirm the license before use or redistribution',
      why_zh: `GitHub 实时元数据（${live.fetchedAt.slice(0, 10)} 抓取）未识别到许可证（license=null），可能未声明或使用自定义条款。`,
      why_en: `Live GitHub metadata (fetched ${live.fetchedAt.slice(0, 10)}) reports no recognized license (license=null); it may be unlicensed or use custom terms.`,
      steps_zh: [
        '检查仓库根目录的 LICENSE / COPYING、README 与发布包元数据',
        '如条款不明确，联系维护者确认，未确认前避免直接用于商业分发',
      ],
      steps_en: [
        'Check LICENSE / COPYING, README and package metadata in the repository',
        'If terms are unclear, ask maintainers before commercial use or redistribution',
      ],
      links: [
        {
          label: 'LICENSE 文件',
          url: `https://github.com/${fullName}/blob/${encodeURI(live.defaultBranch ?? 'HEAD')}/LICENSE`,
        },
        { label: 'GitHub 仓库', url: urls.repo },
      ],
    });
  }

  if (
    live &&
    typeof live.openIssues === 'number' &&
    live.openIssues >= 100 &&
    !seen.has('flag-issue-backlog') &&
    !seen.has('flag-issue-response-slow')
  ) {
    add({
      id: 'live-open-issues',
      priority: 'low',
      category: 'community',
      title_zh: '实时未关闭 Issue 较多：先搜索再提问',
      title_en: 'Many open issues in live data: search before filing',
      why_zh: `GitHub 实时元数据（${live.fetchedAt.slice(0, 10)} 抓取）显示未关闭 Issue ${live.openIssues} 个，OpenDigger 月度数据未触发积压信号。`,
      why_en: `Live GitHub metadata (fetched ${live.fetchedAt.slice(0, 10)}) shows ${live.openIssues} open issues; OpenDigger monthly data did not trigger a backlog flag.`,
      steps_zh: [
        '提问前搜索已有 Issue 并补充复现信息',
        '贡献者可协助分流、复现与标记重复问题',
      ],
      steps_en: [
        'Search existing issues and add a reproduction before filing a new one',
        'Contributors can help triage, reproduce and mark duplicates',
      ],
      links: [
        { label: 'Issue 列表', url: urls.issues },
        { label: '最久未更新 Issue', url: urls.staleIssues },
      ],
    });
  }

  const dims = repo.health.dimensions ?? {};
  const weakDimensions = (Object.entries(dims) as Array<[DimensionKey, number | null]>)
    .filter((entry): entry is [DimensionKey, number] => typeof entry[1] === 'number' && entry[1] < 50)
    .sort((a, b) => a[1] - b[1])
    .slice(0, 2);
  for (const [dimension, score] of weakDimensions) {
    const rule = DIMENSION_WEAK_RULES[dimension];
    add({
      id: `weak-${dimension}`,
      priority: score < 35 ? 'medium' : 'low',
      category:
        dimension === 'community'
          ? 'community'
          : dimension === 'growth' || dimension === 'activity'
            ? 'growth'
            : dimension === 'sustainability'
              ? 'risk'
              : 'selection',
      title_zh: rule.title_zh,
      title_en: rule.title_en,
      why_zh: `「${dimensionLabelZh(dimension)}」维度得分 ${fmtScore(score)} / 100（目录内百分位），低于 50 分。`,
      why_en: `The ${dimensionLabelEn(dimension)} dimension scores ${fmtScore(score)} / 100 (catalog percentile), below 50.`,
      steps_zh: rule.steps_zh,
      steps_en: rule.steps_en,
      links: rule.links(fullName),
    });
  }

  const verdict = repo.health.verdict;
  if (verdict === 'caution') {
    const score = repo.health.score;
    add({
      id: 'verdict-caution',
      priority: typeof score === 'number' && score < 35 ? 'high' : 'medium',
      category: 'selection',
      title_zh: '谨慎用于生产选型：先小范围验证并准备替代方案',
      title_en: 'Use caution for production: pilot first and prepare alternatives',
      why_zh: `综合健康分 ${fmtScore(score)}（${verdictZh(verdict, repo.health.verdictLabel)}），基于 OpenDigger 月度指标与目录内百分位。`,
      why_en: `Overall health score is ${fmtScore(score)} (${verdictEn(verdict, repo.health.verdictLabel)}), based on OpenDigger monthly metrics and catalog percentiles.`,
      steps_zh: [
        '先列出你的核心使用场景与不可接受的失败方式',
        '在小范围 PoC 中验证性能、稳定性与维护响应',
        '准备替代方案或锁定版本，持续观察后续月度指标',
      ],
      steps_en: [
        'List your core use cases and unacceptable failure modes',
        'Validate performance, stability and responsiveness in a small PoC',
        'Prepare an alternative or pin a version, and watch subsequent monthly metrics',
      ],
      links: [
        { label: 'Issue 列表', url: urls.issues },
        { label: 'Releases', url: urls.releases },
      ],
    });
  } else if (verdict === 'insufficient') {
    add({
      id: 'verdict-insufficient',
      priority: 'medium',
      category: 'data',
      title_zh: '数据不足：先手动核实再用数据下结论',
      title_en: 'Insufficient data: verify manually before concluding',
      why_zh: `综合健康分不可用（数据覆盖 ${Math.round(repo.health.dataCoverage * 100)}%）；OpenDigger 指标不足以评分。`,
      why_en: `Overall health score is unavailable (data coverage ${Math.round(repo.health.dataCoverage * 100)}%); OpenDigger metrics are insufficient to score.`,
      steps_zh: [
        '查看实时 GitHub 信号、Issue 与 Release，确认项目是否仍在维护',
        '阅读 README 与示例，评估是否满足你的使用场景',
        '不要仅因缺少指标就判定项目不好，也不要忽略风险信号',
      ],
      steps_en: [
        'Check live GitHub signals, issues and releases to confirm maintenance',
        'Read README and examples to evaluate whether it fits your use case',
        'Do not judge a project solely by missing metrics, nor ignore risk signals',
      ],
      links: [
        { label: 'GitHub 仓库', url: urls.repo },
        { label: 'OpenDigger', url: 'https://open-digger.cn/' },
      ],
    });
  } else if (verdict === 'fair') {
    add({
      id: 'verdict-fair',
      priority: 'low',
      category: 'selection',
      title_zh: '可先小范围试用，按场景验证关键能力',
      title_en: 'Pilot in a small scope and validate key capabilities',
      why_zh: `综合健康分 ${fmtScore(repo.health.score)}（${verdictZh(verdict, repo.health.verdictLabel)}），可作为候选但建议先做场景验证。`,
      why_en: `Overall health score is ${fmtScore(repo.health.score)} (${verdictEn(verdict, repo.health.verdictLabel)}); a reasonable candidate, but validate against your use case first.`,
      steps_zh: [
        '用真实任务跑一个小型 PoC，记录问题与社区响应速度',
        '与同类候选项目并排对比后再决定是否深入采用',
      ],
      steps_en: [
        'Run a small PoC on real tasks and record issues and response times',
        'Compare side by side with similar candidates before deeper adoption',
      ],
      links: [{ label: 'GitHub 仓库', url: urls.repo }],
    });
  } else if (verdict === 'good' || verdict === 'excellent') {
    add({
      id: `verdict-${verdict}`,
      priority: 'low',
      category: 'selection',
      title_zh: verdict === 'excellent' ? '可优先考察：仍需代码审查与许可证核实' : '可列入候选：结合许可证、安全与文档核实',
      title_en: verdict === 'excellent' ? 'Prioritize evaluation; still review code, license and security' : 'Shortlist as a candidate; verify license, security and docs',
      why_zh: `综合健康分 ${fmtScore(repo.health.score)}（${verdictZh(verdict, repo.health.verdictLabel)}，置信度${confidenceZh(repo.health.confidence)}）；健康分只反映 OpenDigger 活跃与社区指标。`,
      why_en: `Overall health score is ${fmtScore(repo.health.score)} (${verdictEn(verdict, repo.health.verdictLabel)}, confidence: ${confidenceEn(repo.health.confidence)}); the score only reflects OpenDigger activity and community metrics.`,
      steps_zh: [
        '完成许可证、依赖安全与代码质量审查',
        '结合自身场景做小范围试用，并关注风险/预警信号',
      ],
      steps_en: [
        'Review license, dependency security and code quality',
        'Pilot in a small scope for your use case and watch risk flags',
      ],
      links: [{ label: 'GitHub 仓库', url: urls.repo }],
    });
  }

  const forecast = repo.forecast;
  if (forecast && !forecast.expired) {
    const finalPoint = forecast.points[forecast.points.length - 1];
    const forecastWhyZh = `预测未来 ${forecast.horizonMonths} 个月 OpenRank（自 ${forecast.sourcePeriod} 的 ${fmtScore(forecast.sourceValue)} 到 ${finalPoint.month} 约 ${fmtScore(finalPoint.openrank)}）变化 ${fmtPct(forecast.changePct)}，置信度${confidenceZh(forecast.confidence)}${forecast.backtestMape !== null ? `，回测 MAPE ${fmtScore(forecast.backtestMape)}%` : ''}。预测锚定最新采样月，并非相对今天。`;
    const forecastWhyEn = `Forecast for the next ${forecast.horizonMonths} months of OpenRank (from ${fmtScore(forecast.sourceValue)} in ${forecast.sourcePeriod} to ~${fmtScore(finalPoint.openrank)} in ${finalPoint.month}) is ${fmtPct(forecast.changePct)} (confidence: ${confidenceEn(forecast.confidence)})${forecast.backtestMape !== null ? ` with backtest MAPE ${fmtScore(forecast.backtestMape)}%` : ''}. Anchored to the latest sampled month, not today.`;
    if (forecast.direction === 'falling') {
      add({
        id: 'forecast-falling',
        priority: forecast.changePct !== null && forecast.changePct <= -15 ? 'high' : 'medium',
        category: 'growth',
        title_zh: '预测趋势向下：关注后续月度采样与维护信号',
        title_en: 'Forecast trend is falling: watch upcoming samples and maintenance signals',
        why_zh: forecastWhyZh,
        why_en: forecastWhyEn,
        steps_zh: [
          '查看最近 Release、Issue 响应与实时推送，判断下滑原因',
          '如用于生产，先控制依赖范围并准备替代方案',
          '下一个 OpenDigger 月度采样后重新评估预测',
        ],
        steps_en: [
          'Review recent releases, issue response and live pushes to understand the decline',
          'If used in production, limit dependency scope and prepare an alternative',
          'Re-evaluate the forecast after the next OpenDigger monthly sample',
        ],
        links: [
          { label: 'Pulse', url: urls.pulse },
          { label: 'Releases', url: urls.releases },
        ],
      });
    } else if (forecast.direction === 'rising') {
      add({
        id: 'forecast-rising',
        priority: 'low',
        category: 'growth',
        title_zh: '预测趋势向上：机会与验证并重',
        title_en: 'Forecast trend is rising: balance opportunity with verification',
        why_zh: forecastWhyZh,
        why_en: forecastWhyEn,
        steps_zh: [
          '结合社区响应、Release 节奏与文档完整度验证增长是否可持续',
          '不要把预测当作保证；在下一个采样月复核',
        ],
        steps_en: [
          'Validate durability with community response, release cadence and docs',
          'Treat the forecast as a projection, not a guarantee; re-check next sample',
        ],
        links: [{ label: 'Releases', url: urls.releases }],
      });
    }
  }

  const indexed = recommendations.map((rec, index) => ({ rec, index }));
  indexed.sort(
    (a, b) =>
      PRIORITY_ORDER[a.rec.priority] - PRIORITY_ORDER[b.rec.priority] || a.index - b.index,
  );
  return indexed.map((item) => withEnglishLinkLabels(item.rec));
}

function dimensionLabelZh(key: DimensionKey): string {
  switch (key) {
    case 'activity':
      return '活跃度';
    case 'community':
      return '社区与响应';
    case 'growth':
      return '增长趋势';
    case 'sustainability':
      return '可持续性 / 风险';
    case 'influence':
      return '影响力';
    default:
      return key;
  }
}

export function buildAudienceHints(repo: Repo): AudienceHint[] {
  const healthFlags = repo.health.flags ?? [];
  const liveFlags = repo.live?.flags ?? [];
  const live = repo.live;
  const archived = Boolean(live?.archived || live?.disabled);
  const inactive = liveFlags.some((flag) => flag.id === 'live-inactive');
  const hasRisk =
    healthFlags.some((flag) => flag.severity === 'risk') ||
    liveFlags.some((flag) => flag.severity === 'risk');
  const hasWarn =
    healthFlags.some((flag) => flag.severity === 'warn' && flag.id !== 'missing-metrics') ||
    liveFlags.some((flag) => flag.severity === 'warn');
  const score = repo.health.score;
  const backlog = healthFlags.some(
    (flag) => flag.id === 'issue-backlog' || flag.id === 'issue-response-slow',
  );

  let production: AudienceHint;
  if (archived) {
    production = {
      key: 'production',
      label_zh: '生产使用',
      label_en: 'Production',
      tone: 'caution',
      text_zh: '不建议作为新生产依赖：实时信号显示仓库已归档或禁用。',
      text_en: 'Not recommended for new production dependencies: live signals show the repo is archived or disabled.',
    };
  } else if (inactive || hasRisk) {
    production = {
      key: 'production',
      label_zh: '生产使用',
      label_en: 'Production',
      tone: 'caution',
      text_zh: '谨慎用于生产：存在风险信号，建议锁定版本并准备替代方案。',
      text_en: 'Use caution in production: risk signals exist; pin a version and prepare a fallback.',
    };
  } else if (typeof score === 'number' && score >= 65 && !hasWarn) {
    production = {
      key: 'production',
      label_zh: '生产使用',
      label_en: 'Production',
      tone: 'positive',
      text_zh: '可列入生产选型候选，但仍需自行完成代码审查、许可证与安全检查。',
      text_en: 'Can be shortlisted for production, but complete code, license and security review yourself.',
    };
  } else {
    production = {
      key: 'production',
      label_zh: '生产使用',
      label_en: 'Production',
      tone: 'neutral',
      text_zh: '建议先小范围试点，确认维护响应、许可证与安全状况后再决定。',
      text_en: 'Pilot in a small scope first and confirm maintenance, license and security before deciding.',
    };
  }

  let learning: AudienceHint;
  if (archived) {
    learning = {
      key: 'learning',
      label_zh: '学习参考',
      label_en: 'Learning',
      tone: 'neutral',
      text_zh: '可作历史资料学习，注意内容不再更新。',
      text_en: 'Useful as historical learning material, but note it is no longer updated.',
    };
  } else if (typeof score === 'number' && score >= 50) {
    learning = {
      key: 'learning',
      label_zh: '学习参考',
      label_en: 'Learning',
      tone: 'positive',
      text_zh: '适合作为学习参考，可结合文档与示例动手实践。',
      text_en: 'A reasonable learning reference; combine docs and examples with hands-on practice.',
    };
  } else {
    learning = {
      key: 'learning',
      label_zh: '学习参考',
      label_en: 'Learning',
      tone: 'neutral',
      text_zh: '可参考但建议结合文档完整度与实际试用来甄别。',
      text_en: 'Can be used as a reference, but validate against docs quality and hands-on trials.',
    };
  }

  let contribution: AudienceHint;
  if (archived || inactive) {
    contribution = {
      key: 'contribution',
      label_zh: '参与贡献',
      label_en: 'Contribution',
      tone: 'caution',
      text_zh: '维护活跃度低：提交贡献前先确认维护者是否仍响应。',
      text_en: 'Low maintenance activity: confirm maintainers still respond before contributing.',
    };
  } else if (backlog || (live && typeof live.openIssues === 'number' && live.openIssues >= 100)) {
    contribution = {
      key: 'contribution',
      label_zh: '参与贡献',
      label_en: 'Contribution',
      tone: 'neutral',
      text_zh: '可尝试协助 Issue 分流、复现与文档改进，先查看贡献指南与 good first issue。',
      text_en: 'Consider helping with issue triage, reproductions and docs; check the contributing guide and good first issues.',
    };
  } else {
    contribution = {
      key: 'contribution',
      label_zh: '参与贡献',
      label_en: 'Contribution',
      tone: 'positive',
      text_zh: '可先查看 good first issue 与贡献指南，从小改动开始。',
      text_en: 'Start with good first issues and the contributing guide, beginning with small changes.',
    };
  }

  return [production, learning, contribution];
}

export interface ActionPlanState {
  [normalizedFullName: string]: string[];
}

export const ACTION_PLAN_KEY = 'openrank:action-plan';

export interface StorageLike {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
  removeItem?(key: string): void;
}

function planKey(fullName: string): string {
  return fullName.trim().toLowerCase();
}

/** Parse localStorage JSON safely; drops malformed entries and duplicate ids. */
export function parseActionPlan(raw: string | null | undefined): ActionPlanState {
  if (!raw) return {};
  try {
    const parsed: unknown = JSON.parse(raw);
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return {};
    const result: ActionPlanState = {};
    for (const [key, value] of Object.entries(parsed as Record<string, unknown>)) {
      const normalizedKey = planKey(key);
      if (!normalizedKey || !Array.isArray(value)) continue;
      const ids = Array.from(
        new Set(
          value.filter(
            (item): item is string => typeof item === 'string' && item.trim().length > 0,
          ),
        ),
      );
      if (ids.length > 0) result[normalizedKey] = ids;
    }
    return result;
  } catch {
    return {};
  }
}

export function serializeActionPlan(state: ActionPlanState): string {
  const sorted: ActionPlanState = {};
  for (const key of Object.keys(state).sort()) {
    const ids = Array.from(new Set(state[key] ?? [])).sort();
    if (ids.length > 0) sorted[planKey(key)] = ids;
  }
  return JSON.stringify(sorted);
}

export function isActionPlanItemDone(
  state: ActionPlanState,
  fullName: string,
  itemId: string,
): boolean {
  return (state[planKey(fullName)] ?? []).includes(itemId);
}

export function toggleActionPlanItem(
  state: ActionPlanState,
  fullName: string,
  itemId: string,
): ActionPlanState {
  const key = planKey(fullName);
  if (!key || !itemId) return state;
  const current = state[key] ?? [];
  const exists = current.includes(itemId);
  const nextIds = exists ? current.filter((id) => id !== itemId) : [...current, itemId];
  const next: ActionPlanState = { ...state };
  if (nextIds.length === 0) delete next[key];
  else next[key] = nextIds;
  return next;
}

export function loadActionPlan(storage: StorageLike | null | undefined): ActionPlanState {
  if (!storage) return {};
  try {
    return parseActionPlan(storage.getItem(ACTION_PLAN_KEY));
  } catch {
    return {};
  }
}

export function saveActionPlan(
  storage: StorageLike | null | undefined,
  state: ActionPlanState,
): boolean {
  if (!storage) return false;
  try {
    storage.setItem(ACTION_PLAN_KEY, serializeActionPlan(state));
    return true;
  } catch {
    // localStorage 不可用时仅保留内存状态
    return false;
  }
}
