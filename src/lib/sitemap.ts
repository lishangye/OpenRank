import { homePath, rankingsPath, repoPath, SITE_ORIGIN, canonicalUrl } from './site';
import type { Lang } from './i18nDict';
import type { DatasetMeta, IndexRepo } from '../types';

export interface SitemapEntry {
  path: string;
  loc: string;
  lang: Lang;
  lastmod: string | null;
  alternates: Array<{ hreflang: string; href: string }>;
}

export interface BuildSitemapOptions {
  base?: string;
  origin?: string;
  lastmod?: string | null;
}

export function validLastmod(value?: string | null): string | null {
  if (!value) return null;
  const time = Date.parse(value);
  return Number.isFinite(time) ? new Date(time).toISOString() : null;
}

function alternatesFor(zhPath: string, enPath: string, origin: string) {
  const zh = canonicalUrl(zhPath, origin);
  const en = canonicalUrl(enPath, origin);
  return [
    { hreflang: 'zh-CN', href: zh },
    { hreflang: 'en', href: en },
    { hreflang: 'x-default', href: zh },
  ];
}

export function buildSitemapEntries(
  repos: IndexRepo[],
  meta?: DatasetMeta | null,
  options: BuildSitemapOptions = {},
): SitemapEntry[] {
  const base = options.base;
  const origin = options.origin ?? SITE_ORIGIN;
  const lastmod = validLastmod(
    options.lastmod !== undefined ? options.lastmod : meta?.generatedAt,
  );
  const entries: SitemapEntry[] = [];
  const seen = new Set<string>();

  function addPair(zhPath: string, enPath: string) {
    const alternates = alternatesFor(zhPath, enPath, origin);
    for (const [lang, path] of [
      ['zh', zhPath],
      ['en', enPath],
    ] as const) {
      const loc = canonicalUrl(path, origin);
      if (seen.has(loc)) continue;
      seen.add(loc);
      entries.push({ path, loc, lang, lastmod, alternates });
    }
  }

  addPair(homePath('zh', base), homePath('en', base));
  addPair(rankingsPath('overview', 'zh', base), rankingsPath('overview', 'en', base));
  addPair(rankingsPath('languages', 'zh', base), rankingsPath('languages', 'en', base));
  addPair(rankingsPath('topics', 'zh', base), rankingsPath('topics', 'en', base));

  for (const repo of repos) {
    addPair(repoPath(repo.full_name, 'zh', base), repoPath(repo.full_name, 'en', base));
  }
  return entries;
}

export function escapeXml(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

export function renderSitemapXml(entries: SitemapEntry[]): string {
  const lines: string[] = [
    '<?xml version="1.0" encoding="UTF-8"?>',
    '<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9" xmlns:xhtml="http://www.w3.org/1999/xhtml">',
  ];
  for (const entry of entries) {
    lines.push('  <url>');
    lines.push(`    <loc>${escapeXml(entry.loc)}</loc>`);
    if (entry.lastmod) {
      lines.push(`    <lastmod>${escapeXml(entry.lastmod)}</lastmod>`);
    }
    for (const alternate of entry.alternates) {
      lines.push(
        `    <xhtml:link rel="alternate" hreflang="${escapeXml(alternate.hreflang)}" href="${escapeXml(alternate.href)}" />`,
      );
    }
    lines.push('  </url>');
  }
  lines.push('</urlset>');
  return `${lines.join('\n')}\n`;
}
