#!/usr/bin/env node
/**
 * Build-time static generation for GitHub Pages subpath hosting.
 * Runs after `vite build` and writes:
 *   - localized static HTML for home, every catalog repo, and rankings pages
 *   - original-case redirect aliases (noindex) for mixed-case repo names
 *   - a noindex 404.html that still boots the SPA for live checks/legacy hashes
 *   - /OpenRank/sitemap.xml covering all canonical indexable URLs with alternates
 * No robots.txt is emitted: the origin root robots.txt belongs to the user site
 * (lishangye.github.io) and cannot be controlled by this project subpath.
 */
import { existsSync, mkdirSync, readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { App } from '../src/App.tsx';
import { decodeIndexEntry, repoShardFilename } from '../src/lib/data.ts';
import { withDatasetFreshness, withRepoFreshness } from '../src/lib/freshness.ts';
import { buildSeoMeta, escapeHtml, renderSeoHead } from '../src/lib/seo.ts';
import { aliasConflictsWithCanonical, writeAliasSafely } from './lib/seo-fs.mjs';
import { deriveLanguageRankings, deriveTopicRankings } from '../src/lib/rankings.ts';
import { buildSitemapEntries, renderSitemapXml } from '../src/lib/sitemap.ts';
import {
  canonicalUrl,
  homePath,
  rankingsPath,
  repoPath,
  SITE_VERIFICATION_META,
  siteBasePath,
  sitemapUrl,
} from '../src/lib/site.ts';

if (process.env.OPENRANK_BASE_PATH) {
  globalThis.__OPENRANK_BASE_PATH__ = process.env.OPENRANK_BASE_PATH;
}

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const DIST = path.join(ROOT, 'dist');
const DATA_DIR = path.join(ROOT, 'public', 'data');
const startedAt = Date.now();

const base = siteBasePath();

function readJson(filePath) {
  return JSON.parse(readFileSync(filePath, 'utf8'));
}

const index = readJson(path.join(DATA_DIR, 'index.json'));
const meta = readJson(path.join(DATA_DIR, 'meta.json'));
const insights = readJson(path.join(DATA_DIR, 'insights.json'));
const buildAsOf = new Date().toISOString();
const repos = withDatasetFreshness(
  index.repos.map((entry) => decodeIndexEntry(entry)).filter(Boolean),
  buildAsOf,
);
const shards = new Map();
for (const repo of repos) {
  const shardPath = path.join(DATA_DIR, 'repos', repoShardFilename(repo.full_name));
  shards.set(
    repo.full_name.toLowerCase(),
    withRepoFreshness(readJson(shardPath), buildAsOf),
  );
}

if (deriveLanguageRankings(repos).length === 0 || deriveTopicRankings(repos).length === 0) {
  throw new Error('Refusing to generate empty language/topic rankings; check catalog data.');
}

const template = readFileSync(path.join(DIST, 'index.html'), 'utf8');

function extractAssetTags(html) {
  const tags = [];
  const seen = new Set();
  for (const match of html.matchAll(/<script\b[^>]*>[\s\S]*?<\/script>|<link\b[^>]*>/gi)) {
    const tag = match[0];
    const isScript = /^<script/i.test(tag);
    const isAssetLink =
      /^<link/i.test(tag) &&
      /\brel\s*=\s*["'](?:stylesheet|modulepreload|preload|icon)["']/i.test(tag);
    if (!isScript && !isAssetLink) continue;
    if (seen.has(tag)) continue;
    seen.add(tag);
    tags.push(tag);
  }
  return tags.join('\n    ');
}

const assetTags = extractAssetTags(template);
if (!assetTags.includes('<script')) {
  throw new Error('Could not find the built module script tag in dist/index.html');
}

function documentHtml({ htmlLang, headHtml, bodyHtml }) {
  return `<!doctype html>
<html lang="${escapeHtml(htmlLang)}">
  <head>
    <meta charset="UTF-8" />
    <meta name="viewport" content="width=device-width, initial-scale=1.0" />
    ${assetTags}
    ${headHtml}
  </head>
  <body>
    <div id="root">${bodyHtml}</div>
  </body>
</html>
`;
}

function pageFileForPath(pagePath) {
  let relative = pagePath;
  if (base !== '/') {
    if (!pagePath.startsWith(base)) throw new Error(`Page path not under base: ${pagePath}`);
    relative = pagePath.slice(base.length);
  }
  if (!relative.endsWith('/')) relative += '/';
  return path.join(DIST, relative, 'index.html');
}

function writePage(pagePath, html) {
  const file = pageFileForPath(pagePath);
  mkdirSync(path.dirname(file), { recursive: true });
  writeFileSync(file, html);
}

function renderRoutePage(route, lang, extraState = {}) {
  const seo = buildSeoMeta({ route, lang, repos, meta, base });
  if (!seo.indexable || !seo.canonical) {
    throw new Error(`Refusing to generate a non-indexable page: ${JSON.stringify(route)}`);
  }
  const markup = renderToStaticMarkup(
    createElement(App, {
      initialState: {
        route,
        lang,
        repos,
        meta,
        insights,
        detailRepo: extraState.detailRepo ?? null,
      },
    }),
  );
  const isRootHome = route.name === 'home' && lang === 'zh';
  const headHtml = renderSeoHead(seo, {
    includeTitle: true,
    includeVerification: isRootHome,
    sitemapHref: sitemapUrl(base),
  });
  return documentHtml({ htmlLang: seo.htmlLang, headHtml, bodyHtml: markup });
}

function redirectPageHtml(canonicalPath, title) {
  const target = canonicalUrl(canonicalPath);
  return `<!doctype html>
<html lang="zh-CN">
  <head>
    <meta charset="UTF-8" />
    <meta name="robots" content="noindex, follow" />
    <meta http-equiv="refresh" content="0; url=${escapeHtml(canonicalPath)}" />
    <link rel="canonical" href="${escapeHtml(target)}" />
    <title>${escapeHtml(title)}</title>
  </head>
  <body>
    <p><a href="${escapeHtml(canonicalPath)}">${escapeHtml(target)}</a></p>
  </body>
</html>
`;
}

// 1) Localized home, rankings, and all repository pages.
const generated = [];
let pageCount = 0;
for (const lang of ['zh', 'en']) {
  const homeRoute = { name: 'home' };
  const homeHtml = renderRoutePage(homeRoute, lang);
  writePage(homePath(lang, base), homeHtml);
  generated.push(homePath(lang, base));
  pageCount += 1;

  for (const kind of ['overview', 'languages', 'topics']) {
    const route = { name: 'rankings', kind };
    const pagePath = rankingsPath(kind, lang, base);
    writePage(pagePath, renderRoutePage(route, lang));
    generated.push(pagePath);
    pageCount += 1;
  }
}

for (const repo of repos) {
  const [owner, name] = repo.full_name.split('/');
  const detailRepo = shards.get(repo.full_name.toLowerCase());
  for (const lang of ['zh', 'en']) {
    const route = { name: 'repo', owner, repo: name };
    const pagePath = repoPath(repo.full_name, lang, base);
    writePage(pagePath, renderRoutePage(route, lang, { detailRepo }));
    generated.push(pagePath);
    pageCount += 1;
  }
}

// 2) Noindex redirect aliases for original mixed-case names and renamed/transferred
// old names. Canonical lowercase current-name pages stay indexable; old paths
// redirect to the current canonical page without creating catalog duplicates.
let aliasCount = 0;
let aliasSkipped = 0;
const canonicalFilesThatMustStayIndexable = [];
const writtenAliasPaths = new Set();
for (const repo of repos) {
  const aliasNames = new Set([repo.full_name, ...(repo.aliases ?? [])]);
  for (const aliasName of aliasNames) {
    if (typeof aliasName !== 'string' || !aliasName.includes('/')) continue;
    const parts = aliasName.split('/').map((part) => encodeURIComponent(part)).join('/');
    for (const lang of ['zh', 'en']) {
      const canonicalPath = repoPath(repo.full_name, lang, base);
      const aliasPath = lang === 'en' ? `${base}en/repo/${parts}/` : `${base}repo/${parts}/`;
      if (aliasPath === canonicalPath) continue;
      if (writtenAliasPaths.has(aliasPath)) continue;
      const canonicalFile = pageFileForPath(canonicalPath);
      if (!existsSync(canonicalFile)) {
        throw new Error(`Canonical page missing before alias write: ${canonicalPath}`);
      }
      canonicalFilesThatMustStayIndexable.push(canonicalFile);
      const aliasFile = pageFileForPath(aliasPath);
      if (aliasConflictsWithCanonical(aliasFile, canonicalFile)) {
        aliasSkipped += 1;
        continue;
      }
      writtenAliasPaths.add(aliasPath);
      const status = writeAliasSafely(
        aliasFile,
        canonicalFile,
        redirectPageHtml(
          canonicalPath,
          lang === 'zh' ? `${repo.full_name} 重定向中…` : `${repo.full_name} redirecting…`,
        ),
      );
      if (status === 'written') aliasCount += 1;
      else aliasSkipped += 1;
    }
  }
}
for (const canonicalFile of canonicalFilesThatMustStayIndexable) {
  const content = readFileSync(canonicalFile, 'utf8');
  if (content.includes('http-equiv="refresh"')) {
    throw new Error(`Canonical page was overwritten by a redirect alias: ${canonicalFile}`);
  }
}

// 3) 404.html with noindex and a no-JS fallback plus SPA bootstrapping.
const notFoundSeo = buildSeoMeta({ route: { name: 'notFound' }, lang: 'zh', repos, meta, base });
const notFoundHead = renderSeoHead(notFoundSeo, {
  includeTitle: true,
  includeVerification: false,
  sitemapHref: sitemapUrl(base),
});
const notFoundBody = `<div class="app"><main class="container"><div class="state state-not-found">
<h1>${escapeHtml('页面未找到 / Page not found')}</h1>
<p>${escapeHtml('这个地址没有对应的静态页面。请返回首页、浏览全部项目目录或查看排行榜。')}</p>
<p><a href="${escapeHtml(homePath('zh', base))}">OpenRank 首页</a> · <a href="${escapeHtml(homePath('en', base))}">English home</a> · <a href="${escapeHtml(rankingsPath('overview', 'zh', base))}">排行榜</a> · <a href="${escapeHtml(sitemapUrl(base))}">sitemap.xml</a></p>
</div></main></div>`;
writeFileSync(
  path.join(DIST, '404.html'),
  documentHtml({ htmlLang: 'zh-CN', headHtml: notFoundHead, bodyHtml: notFoundBody }),
);

// 4) Sitemap (canonical URLs only, deduped, with bidirectional alternates and lastmod).
const sitemapEntries = buildSitemapEntries(repos, meta, { base });
writeFileSync(path.join(DIST, 'sitemap.xml'), renderSitemapXml(sitemapEntries));

// 5) Safety check: verification meta must be present exactly once on root static HTML.
const rootHtml = readFileSync(path.join(DIST, 'index.html'), 'utf8');
const verificationCount = rootHtml.split(SITE_VERIFICATION_META).length - 1;
if (verificationCount !== 1) {
  throw new Error(`Expected exactly one google-site-verification meta on root home, found ${verificationCount}`);
}

const elapsedMs = Date.now() - startedAt;
let totalBytes = 0;
let files = 0;
function walk(dir) {
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) walk(full);
    else {
      files += 1;
      totalBytes += statSync(full).size;
    }
  }
}
walk(DIST);

console.log(
  `[prerender] base=${base} pages=${pageCount} aliases=${aliasCount} aliasesSkipped=${aliasSkipped} sitemap=${sitemapEntries.length} files=${files} dist=${(totalBytes / 1024 / 1024).toFixed(2)} MiB built-in=${elapsedMs}ms`,
);
