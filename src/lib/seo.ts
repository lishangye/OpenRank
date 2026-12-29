import {
  DOMAIN_LABELS,
  DOMAIN_LABELS_EN,
  containsHan,
  formatScore,
  findSimilarRepos,
  localizedVerdictLabel,
  VERDICT_LABELS_EN,
} from './health';
import type { Lang } from './i18nDict';
import { formatDateOnly, formatInteger, formatOpenrank } from './format';
import {
  deriveLanguageRankings,
  deriveTopicRankings,
  healthLeaderRepos,
  rankingRepoSample,
} from './rankings';
import type { Route } from './routes';
import {
  absoluteSiteUrl,
  canonicalUrl,
  homePath,
  rankingsPath,
  repoPath,
  SITE_ORIGIN,
  SITE_VERIFICATION_META,
  sitemapUrl,
  type RankingsKind,
} from './site';
import type { DatasetMeta, IndexRepo } from '../types';

export const SEO_IMAGE_URL =
  'https://raw.githubusercontent.com/lishangye/OpenRank/main/docs/screenshots/home.png';
export const SEO_DETAIL_IMAGE_URL =
  'https://raw.githubusercontent.com/lishangye/OpenRank/main/docs/screenshots/detail.png';

export interface SeoAlternate {
  hreflang: string;
  href: string;
}

export interface SeoMeta {
  indexable: boolean;
  lang: Lang;
  htmlLang: string;
  title: string;
  description: string;
  canonical: string | null;
  alternates: SeoAlternate[];
  robots: string;
  siteName: string;
  ogType: string;
  image: string;
  locale: string;
  localeAlternate: string;
  jsonLd: Record<string, unknown>[];
}

export interface SeoBuildInput {
  route: Route;
  lang: Lang;
  repos: IndexRepo[];
  meta?: DatasetMeta | null;
  base?: string;
  origin?: string;
}

function htmlLang(lang: Lang): string {
  return lang === 'zh' ? 'zh-CN' : 'en';
}

function localizedVerdict(repo: IndexRepo, lang: Lang): string {
  if (lang === 'en') return VERDICT_LABELS_EN[repo.health.verdict];
  return repo.health.verdictLabel || localizedVerdictLabel(repo.health.verdict, 'zh');
}

function localizedDomain(repo: IndexRepo, lang: Lang): string {
  return lang === 'en' ? DOMAIN_LABELS_EN[repo.domain] : DOMAIN_LABELS[repo.domain];
}

function updateDate(meta?: DatasetMeta | null): string {
  if (!meta?.generatedAt) return '';
  const iso = formatDateOnly(meta.generatedAt);
  return iso === '—' ? '' : iso;
}

function truncate(text: string, max = 160): string {
  const normalized = text.replace(/\s+/g, ' ').trim();
  if (normalized.length <= max) return normalized;
  return `${normalized.slice(0, max - 1).trimEnd()}…`;
}

function repoDescription(repo: IndexRepo, lang: Lang): string {
  const raw = repo.description?.trim() ?? '';
  if (raw && (lang === 'zh' || !containsHan(raw))) return raw;
  if (lang === 'zh') return `${repo.full_name} 是 OpenRank 目录收录的开源项目，提供健康分、风险信号、趋势预测与选型参考。`;
  return `${repo.full_name} is an open-source project in the OpenRank catalog with a health score, risk signals, forecast and selection reference.`;
}

function repoSummarySentence(repo: IndexRepo, lang: Lang): string {
  const score =
    repo.health.score === null
      ? lang === 'zh'
        ? '健康分数据不足'
        : 'health score insufficient'
      : lang === 'zh'
        ? `健康分 ${formatScore(repo.health.score)}（${localizedVerdict(repo, lang)}）`
        : `health score ${formatScore(repo.health.score)} (${localizedVerdict(repo, lang)})`;
  const stars = repo.stars === null ? '' : lang === 'zh' ? `，Stars ${formatInteger(repo.stars)}` : `, Stars ${formatInteger(repo.stars)}`;
  const openrank =
    repo.openrank === null
      ? ''
      : lang === 'zh'
        ? `，OpenRank ${formatOpenrank(repo.openrank)}`
        : `, OpenRank ${formatOpenrank(repo.openrank)}`;
  const language = repo.language
    ? lang === 'zh'
      ? `，语言 ${repo.language}`
      : `, language ${repo.language}`
    : '';
  const domain = lang === 'zh' ? `，领域 ${localizedDomain(repo, lang)}` : `, domain ${localizedDomain(repo, lang)}`;
  const period = repo.period
    ? lang === 'zh'
      ? `，指标周期 ${repo.period}`
      : `, metric period ${repo.period}`
    : '';
  return lang === 'zh'
    ? `${repo.full_name}：${score}${stars}${openrank}${language}${domain}${period}。`
    : `${repo.full_name}: ${score}${stars}${openrank}${language}${domain}${period}.`;
}

function breadcrumbList(items: Array<{ name: string; url: string }>): Record<string, unknown> {
  return {
    '@context': 'https://schema.org',
    '@type': 'BreadcrumbList',
    itemListElement: items.map((item, index) => ({
      '@type': 'ListItem',
      position: index + 1,
      name: item.name,
      item: item.url,
    })),
  };
}

function itemList(
  name: string,
  items: Array<{ name: string; url: string }>,
  order = 'https://schema.org/ItemListOrderAscending',
): Record<string, unknown> {
  return {
    '@context': 'https://schema.org',
    '@type': 'ItemList',
    name,
    itemListOrder: order,
    numberOfItems: items.length,
    itemListElement: items.map((item, index) => ({
      '@type': 'ListItem',
      position: index + 1,
      name: item.name,
      url: item.url,
    })),
  };
}

function repoItem(repo: IndexRepo, lang: Lang, base?: string) {
  return {
    name: repo.full_name,
    url: absoluteSiteUrl(repoPath(repo.full_name, lang, base)),
  };
}

function softwareSourceCode(
  repo: IndexRepo,
  lang: Lang,
  canonical: string,
  meta?: DatasetMeta | null,
): Record<string, unknown> {
  const description = repoDescription(repo, lang);
  const record: Record<string, unknown> = {
    '@context': 'https://schema.org',
    '@type': 'SoftwareSourceCode',
    name: repo.full_name,
    url: canonical,
    codeRepository: `https://github.com/${repo.full_name
      .split('/')
      .map((part) => encodeURIComponent(part))
      .join('/')}`,
    description,
    inLanguage: htmlLang(lang),
  };
  if (repo.language) {
    record.programmingLanguage = { '@type': 'ComputerLanguage', name: repo.language };
  }
  if (repo.tags.length > 0) {
    record.keywords = repo.tags.join(', ');
  }
  if (repo.createdAt) {
    const created = formatDateOnly(repo.createdAt);
    if (created !== '—') record.dateCreated = created;
  }
  if (repo.pushedAt) {
    const modified = formatDateOnly(repo.pushedAt);
    if (modified !== '—') record.dateModified = modified;
  }
  if (repo.live?.license) record.license = repo.live.license;
  record.author = { '@type': 'Organization', name: repo.owner };
  const properties: Array<Record<string, string>> = [];
  if (repo.health.score !== null) {
    properties.push({
      '@type': 'PropertyValue',
      name: lang === 'zh' ? '综合健康分' : 'Overall health score',
      value: formatScore(repo.health.score),
    });
  }
  if (repo.openrank !== null) {
    properties.push({
      '@type': 'PropertyValue',
      name: 'OpenRank',
      value: formatOpenrank(repo.openrank),
    });
  }
  if (repo.stars !== null) {
    properties.push({
      '@type': 'PropertyValue',
      name: 'GitHub Stars',
      value: String(Math.round(repo.stars)),
    });
  }
  if (repo.period) {
    properties.push({
      '@type': 'PropertyValue',
      name: lang === 'zh' ? 'OpenDigger 指标周期' : 'OpenDigger metric period',
      value: repo.period,
    });
  }
  const updated = updateDate(meta);
  if (updated) {
    properties.push({
      '@type': 'PropertyValue',
      name: lang === 'zh' ? '数据更新时间' : 'Data updated',
      value: updated,
    });
  }
  if (properties.length > 0) record.additionalProperty = properties;
  return record;
}

function noIndexMeta(lang: Lang, title: string, description: string): SeoMeta {
  return {
    indexable: false,
    lang,
    htmlLang: htmlLang(lang),
    title,
    description,
    canonical: null,
    alternates: [],
    robots: 'noindex, follow',
    siteName: 'OpenRank',
    ogType: 'website',
    image: SEO_IMAGE_URL,
    locale: lang === 'zh' ? 'zh_CN' : 'en_US',
    localeAlternate: lang === 'zh' ? 'en_US' : 'zh_CN',
    jsonLd: [],
  };
}

export function buildSeoMeta({
  route,
  lang,
  repos,
  meta,
  base,
  origin = SITE_ORIGIN,
}: SeoBuildInput): SeoMeta {
  const html = htmlLang(lang);
  const date = updateDate(meta);

  if (route.name === 'dev' || route.name === 'compare' || route.name === 'notFound') {
    const title =
      route.name === 'dev'
        ? lang === 'zh'
          ? '开发者侧写 · GitHub 账号画像与项目匹配 · OpenRank'
          : 'Developer Profile · GitHub Persona & Project Match · OpenRank'
        : route.name === 'compare'
          ? lang === 'zh'
            ? '项目对比 · OpenRank 体检雷达'
            : 'Compare Projects · OpenRank Radar'
          : lang === 'zh'
            ? '页面未找到 · OpenRank'
            : 'Page Not Found · OpenRank';
    const description =
      route.name === 'dev'
        ? lang === 'zh'
          ? '纯浏览器内基于公开 GitHub 数据生成开发者侧写与 OpenRank 目录项目匹配；不索引任意用户名页面。'
          : 'Browser-only developer profiles and OpenRank catalog matching from public GitHub data; arbitrary username pages are not indexed.'
        : route.name === 'compare'
          ? lang === 'zh'
            ? '并排对比 2–3 个开源项目的五维健康分与关键指标；临时对比参数页不索引。'
            : 'Compare five-dimension health scores and key metrics for 2–3 open-source projects; temporary comparison URLs are not indexed.'
          : lang === 'zh'
            ? '这个地址没有对应的静态页面；请返回 OpenRank 首页或浏览项目目录与排行榜。'
            : 'There is no static page at this address; return to OpenRank home or browse the project directory and rankings.';
    return noIndexMeta(lang, title, description);
  }

  if (route.name === 'repo') {
    const key = `${route.owner}/${route.repo}`.toLowerCase();
    const repo = repos.find(
      (item) =>
        item.full_name.toLowerCase() === key ||
        (item.aliases ?? []).some((alias) => alias.toLowerCase() === key),
    );
    if (!repo) {
      const title =
        lang === 'zh'
          ? `${route.owner}/${route.repo} · OpenRank`
          : `${route.owner}/${route.repo} · OpenRank`;
      return noIndexMeta(
        lang,
        title,
        lang === 'zh'
          ? '未收录仓库的临时体检页面不会被搜索引擎索引。'
          : 'Temporary live-check pages for repositories outside the catalog are not indexed.',
      );
    }
    const canonicalPath = repoPath(repo.full_name, lang, base);
    const canonical = canonicalUrl(canonicalPath, origin);
    const zhUrl = canonicalUrl(repoPath(repo.full_name, 'zh', base), origin);
    const enUrl = canonicalUrl(repoPath(repo.full_name, 'en', base), origin);
    const title =
      lang === 'zh'
        ? `${repo.full_name} · 开源项目体检报告与健康分 · OpenRank`
        : `${repo.full_name} · Open Source Health Report & Score · OpenRank`;
    const summary = repoSummarySentence(repo, lang);
    const description = truncate(
      lang === 'zh'
        ? `开源项目体检报告：${summary}${repoDescription(repo, lang)}${date ? ` 数据更新 ${date}。` : ''}`
        : `Open-source health report: ${summary} ${repoDescription(repo, lang)}${date ? ` Data updated ${date}.` : ''}`,
    );
    const similar = findSimilarRepos(repo, repos, 4);
    const jsonLd: Record<string, unknown>[] = [
      softwareSourceCode(repo, lang, canonical, meta),
      breadcrumbList([
        { name: lang === 'zh' ? 'OpenRank 首页' : 'OpenRank Home', url: canonicalUrl(homePath(lang, base), origin) },
        { name: repo.full_name, url: canonical },
      ]),
    ];
    if (similar.length > 0) {
      jsonLd.push(
        itemList(
          lang === 'zh' ? `${repo.full_name} 相关项目` : `Projects related to ${repo.full_name}`,
          similar.map((item) => repoItem(item, lang, base)),
          'https://schema.org/ItemListUnordered',
        ),
      );
    }
    return {
      indexable: true,
      lang,
      htmlLang: html,
      title,
      description,
      canonical,
      alternates: [
        { hreflang: 'zh-CN', href: zhUrl },
        { hreflang: 'en', href: enUrl },
        { hreflang: 'x-default', href: zhUrl },
      ],
      robots: 'index, follow, max-image-preview:large',
      siteName: 'OpenRank',
      ogType: 'website',
      image: SEO_DETAIL_IMAGE_URL,
      locale: lang === 'zh' ? 'zh_CN' : 'en_US',
      localeAlternate: lang === 'zh' ? 'en_US' : 'zh_CN',
      jsonLd,
    };
  }

  if (route.name === 'rankings') {
    const kind: RankingsKind = route.kind;
    const canonicalPath = rankingsPath(kind, lang, base);
    const canonical = canonicalUrl(canonicalPath, origin);
    const zhUrl = canonicalUrl(rankingsPath(kind, 'zh', base), origin);
    const enUrl = canonicalUrl(rankingsPath(kind, 'en', base), origin);
    const titles: Record<RankingsKind, { zh: string; en: string; descZh: string; descEn: string }> = {
      overview: {
        zh: 'OpenRank 排行榜总览 · 语言与技术栈真实数据排行',
        en: 'OpenRank Rankings · Language & Tech Stack Leaderboards',
        descZh: `基于 ${repos.length} 个开源项目的真实目录数据生成语言与技术栈排行榜，说明排名方法、样本与更新时间${date ? `（数据更新 ${date}）` : ''}。`,
        descEn: `Language and tech-stack rankings built from real catalog data for ${repos.length} open-source projects, with method, sample and update time${date ? ` (data updated ${date})` : ''}.`,
      },
      languages: {
        zh: '编程语言排行榜 · 开源项目数量与健康分 · OpenRank',
        en: 'Programming Language Rankings · Open-Source Project Count & Health · OpenRank',
        descZh: `按目录真实项目数量、可评分项目平均健康分与 Stars 排序的编程语言排行榜，覆盖 ${new Set(repos.map((r) => r.language).filter(Boolean)).size} 种语言、${repos.length} 个样本项目${date ? `，数据更新 ${date}` : ''}。`,
        descEn: `Programming languages ranked by real catalog project count, average health score of scored projects and Stars across ${repos.length} sample projects${date ? `, data updated ${date}` : ''}.`,
      },
      topics: {
        zh: '技术栈与主题排行榜 · 项目覆盖数量与健康分 · OpenRank',
        en: 'Tech Stack & Topic Rankings · Project Coverage & Health · OpenRank',
        descZh: `按目录真实 Topics 覆盖项目数量、平均健康分与 Stars 排序的技术栈/主题排行榜，仅收录至少 2 个项目的主题，样本 ${repos.length} 个项目${date ? `，数据更新 ${date}` : ''}。`,
        descEn: `Tech-stack and topic rankings by real catalog topic coverage, average health score and Stars, including topics with at least 2 projects across ${repos.length} sample projects${date ? `, data updated ${date}` : ''}.`,
      },
    };
    const t = titles[kind];
    const title = lang === 'zh' ? t.zh : t.en;
    const description = truncate(lang === 'zh' ? t.descZh : t.descEn);
    const homeName = lang === 'zh' ? 'OpenRank 首页' : 'OpenRank Home';
    const rankingsName = lang === 'zh' ? '排行榜' : 'Rankings';
    const breadcrumbItems = [
      { name: homeName, url: canonicalUrl(homePath(lang, base), origin) },
      { name: rankingsName, url: canonicalUrl(rankingsPath('overview', lang, base), origin) },
    ];
    if (kind !== 'overview') {
      breadcrumbItems.push({
        name:
          lang === 'zh'
            ? kind === 'languages'
              ? '编程语言排行榜'
              : '技术栈与主题排行榜'
            : kind === 'languages'
              ? 'Programming language rankings'
              : 'Tech stack & topic rankings',
        url: canonical,
      });
    }
    const jsonLd: Record<string, unknown>[] = [breadcrumbList(breadcrumbItems)];
    const listRepos: IndexRepo[] =
      kind === 'overview'
        ? healthLeaderRepos(repos, 10)
        : rankingRepoSample(
            kind === 'languages'
              ? deriveLanguageRankings(repos)
              : deriveTopicRankings(repos),
            24,
          );
    if (listRepos.length > 0) {
      jsonLd.push(
        itemList(
          lang === 'zh'
            ? kind === 'overview'
              ? '健康分领先项目'
              : kind === 'languages'
                ? '各语言代表项目'
                : '各主题代表项目'
            : kind === 'overview'
              ? 'Health-score leaders'
              : kind === 'languages'
                ? 'Representative projects by language'
                : 'Representative projects by topic',
          listRepos.map((repo) => repoItem(repo, lang, base)),
          kind === 'overview'
            ? 'https://schema.org/ItemListOrderDescending'
            : 'https://schema.org/ItemListUnordered',
        ),
      );
    }
    return {
      indexable: true,
      lang,
      htmlLang: html,
      title,
      description,
      canonical,
      alternates: [
        { hreflang: 'zh-CN', href: zhUrl },
        { hreflang: 'en', href: enUrl },
        { hreflang: 'x-default', href: zhUrl },
      ],
      robots: 'index, follow, max-image-preview:large',
      siteName: 'OpenRank',
      ogType: 'website',
      image: SEO_IMAGE_URL,
      locale: lang === 'zh' ? 'zh_CN' : 'en_US',
      localeAlternate: lang === 'zh' ? 'en_US' : 'zh_CN',
      jsonLd,
    };
  }

  // Home
  const canonicalPath = homePath(lang, base);
  const canonical = canonicalUrl(canonicalPath, origin);
  const zhUrl = canonicalUrl(homePath('zh', base), origin);
  const enUrl = canonicalUrl(homePath('en', base), origin);
  const title =
    lang === 'zh'
      ? 'OpenRank · 开源项目体检与选型雷达'
      : 'OpenRank · Open Source Health Check & Selection Radar';
  const description = truncate(
    lang === 'zh'
      ? `OpenRank 用 OpenDigger 多维月度指标与 GitHub 元数据提供 ${repos.length} 个开源项目的五维健康分、风险信号、趋势预测与选型对比${date ? `，数据更新于 ${date}` : ''}，纯静态可离线阅读。`
      : `OpenRank uses OpenDigger monthly metrics and GitHub metadata to provide five-dimension health scores, risk signals, forecasts and selection comparisons for ${repos.length} open-source projects${date ? `, data updated ${date}` : ''}; static and readable without JavaScript.`,
  );
  const leaders = healthLeaderRepos(repos, 3);
  const jsonLd: Record<string, unknown>[] = [
    {
      '@context': 'https://schema.org',
      '@type': 'WebSite',
      name: 'OpenRank',
      url: canonical,
      description,
      inLanguage: html,
    },
  ];
  if (leaders.length > 0) {
    jsonLd.push(
      itemList(
        lang === 'zh' ? '当前健康分领先项目' : 'Current health-score leaders',
        leaders.map((repo) => repoItem(repo, lang, base)),
        'https://schema.org/ItemListOrderDescending',
      ),
    );
  }
  return {
    indexable: true,
    lang,
    htmlLang: html,
    title,
    description,
    canonical,
    alternates: [
      { hreflang: 'zh-CN', href: zhUrl },
      { hreflang: 'en', href: enUrl },
      { hreflang: 'x-default', href: zhUrl },
    ],
    robots: 'index, follow, max-image-preview:large',
    siteName: 'OpenRank',
    ogType: 'website',
    image: SEO_IMAGE_URL,
    locale: lang === 'zh' ? 'zh_CN' : 'en_US',
    localeAlternate: lang === 'zh' ? 'en_US' : 'zh_CN',
    jsonLd,
  };
}

export function escapeHtml(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

export function safeJsonLd(value: unknown): string {
  return JSON.stringify(value)
    .replace(/</g, '\\u003c')
    .replace(/>/g, '\\u003e')
    .replace(/&/g, '\\u0026')
    .replace(/\u2028/g, '\\u2028')
    .replace(/\u2029/g, '\\u2029');
}

export interface RenderHeadOptions {
  includeTitle?: boolean;
  includeVerification?: boolean;
  sitemapHref?: string;
}

export function renderSeoHead(meta: SeoMeta, options: RenderHeadOptions = {}): string {
  const lines: string[] = [];
  const includeTitle = options.includeTitle !== false;
  if (includeTitle) lines.push(`<title>${escapeHtml(meta.title)}</title>`);
  lines.push(`<meta name="description" content="${escapeHtml(meta.description)}" />`);
  lines.push(`<meta name="robots" content="${escapeHtml(meta.robots)}" />`);
  if (meta.canonical) {
    lines.push(`<link rel="canonical" href="${escapeHtml(meta.canonical)}" />`);
  }
  for (const alternate of meta.alternates) {
    lines.push(
      `<link rel="alternate" hreflang="${escapeHtml(alternate.hreflang)}" href="${escapeHtml(alternate.href)}" />`,
    );
  }
  lines.push(
    `<link rel="sitemap" type="application/xml" title="Sitemap" href="${escapeHtml(options.sitemapHref ?? sitemapUrl())}" />`,
  );
  lines.push(`<meta property="og:site_name" content="${escapeHtml(meta.siteName)}" />`);
  lines.push(`<meta property="og:type" content="${escapeHtml(meta.ogType)}" />`);
  lines.push(`<meta property="og:title" content="${escapeHtml(meta.title)}" />`);
  lines.push(`<meta property="og:description" content="${escapeHtml(meta.description)}" />`);
  if (meta.canonical) {
    lines.push(`<meta property="og:url" content="${escapeHtml(meta.canonical)}" />`);
  }
  lines.push(`<meta property="og:image" content="${escapeHtml(meta.image)}" />`);
  lines.push(`<meta property="og:locale" content="${escapeHtml(meta.locale)}" />`);
  lines.push(`<meta property="og:locale:alternate" content="${escapeHtml(meta.localeAlternate)}" />`);
  lines.push(`<meta name="twitter:card" content="summary_large_image" />`);
  lines.push(`<meta name="twitter:title" content="${escapeHtml(meta.title)}" />`);
  lines.push(`<meta name="twitter:description" content="${escapeHtml(meta.description)}" />`);
  lines.push(`<meta name="twitter:image" content="${escapeHtml(meta.image)}" />`);
  for (const record of meta.jsonLd) {
    lines.push(
      `<script type="application/ld+json" data-seo-jsonld="true">${safeJsonLd(record)}</script>`,
    );
  }
  if (options.includeVerification) {
    lines.push(SITE_VERIFICATION_META);
  }
  return lines.join('\n    ');
}

const MANAGED_SELECTORS = [
  'meta[name="description"]',
  'meta[name="robots"]',
  'meta[property^="og:"]',
  'meta[name^="twitter:"]',
  'link[rel="canonical"]',
  'link[rel="alternate"][hreflang]',
  'link[rel="sitemap"]',
  'script[data-seo-jsonld]',
].join(',');

/** Update document head metadata in-place after client-side route/language changes. */
export function applySeoHead(document: Document, meta: SeoMeta, sitemapHref = sitemapUrl()): void {
  document.head.querySelectorAll(MANAGED_SELECTORS).forEach((node) => node.remove());
  const template = document.createElement('template');
  template.innerHTML = renderSeoHead(meta, {
    includeTitle: false,
    includeVerification: false,
    sitemapHref,
  });
  for (const node of Array.from(template.content.childNodes)) {
    document.head.appendChild(node);
  }
  document.title = meta.title;
  document.documentElement.lang = meta.htmlLang;
}

export function applyNoIndex(document: Document, title?: string): void {
  document.head.querySelectorAll(MANAGED_SELECTORS).forEach((node) => node.remove());
  const robots = document.createElement('meta');
  robots.setAttribute('name', 'robots');
  robots.setAttribute('content', 'noindex, follow');
  document.head.appendChild(robots);
  if (title) document.title = title;
}
