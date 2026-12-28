#!/usr/bin/env node
/**
 * Repeatable SEO regression check over the generated static output.
 * Traverses every generated indexable HTML page and verifies first-packet
 * content, metadata, canonical/hreflang, JSON-LD, internal static links,
 * sitemap completeness, crawlability without JS, and GitHub Pages limits.
 * Run after `npm run build` (the build script invokes it automatically).
 */
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const DIST = path.join(ROOT, 'dist');
const DATA_DIR = path.join(ROOT, 'public', 'data');
const BASE = '/OpenRank/';
const ORIGIN = 'https://lishangye.github.io';
const VERIFICATION = 'q9ZkT_xg0zZU3UCrrKjbzyX3u7rY1iwdKWDSkHEiiFw';
const VERIFICATION_META = `<meta name="google-site-verification" content="${VERIFICATION}" />`;

const errors = [];
function check(condition, message) {
  if (!condition) errors.push(message);
}

function readJson(filePath) {
  return JSON.parse(readFileSync(filePath, 'utf8'));
}

const index = readJson(path.join(DATA_DIR, 'index.json'));
const meta = readJson(path.join(DATA_DIR, 'meta.json'));
const repos = index.repos.map((entry) => ({
  full_name: entry.full_name,
  description: entry.description,
  language: entry.language,
  health: entry.health,
  period: entry.period,
}));
const dataDate = meta.generatedAt.slice(0, 10);
const repoLower = repos.map((repo) => repo.full_name.toLowerCase());

const zhRankings = ['rankings/', 'rankings/languages/', 'rankings/topics/'];
const enRankings = zhRankings.map((item) => `en/${item}`);

const expectedPaths = new Set();
const fullBase = `${ORIGIN}${BASE}`;
expectedPaths.add(fullBase);
expectedPaths.add(`${fullBase}en/`);
for (const suffix of [...zhRankings, ...enRankings]) expectedPaths.add(`${fullBase}${suffix}`);
for (const lower of repoLower) {
  expectedPaths.add(`${fullBase}repo/${lower}/`);
  expectedPaths.add(`${fullBase}en/repo/${lower}/`);
}

function fileForUrlPath(urlPath) {
  let pathname;
  try {
    pathname = decodeURIComponent(new URL(urlPath, ORIGIN).pathname);
  } catch {
    return null;
  }
  if (!pathname.startsWith(BASE)) return null;
  let relative = pathname.slice(BASE.length);
  if (relative === '' || relative.endsWith('/')) relative += 'index.html';
  const full = path.resolve(DIST, relative);
  if (!full.startsWith(path.resolve(DIST) + path.sep) && full !== path.resolve(DIST)) return null;
  return full;
}

function urlForFile(file) {
  let relative = path.relative(DIST, file).split(path.sep).join('/');
  if (relative.endsWith('/index.html')) relative = relative.slice(0, -'index.html'.length);
  else if (relative === 'index.html') relative = '';
  return `${ORIGIN}${BASE}${relative}`;
}

function decodeEntities(text) {
  return text
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/&#x27;/g, "'")
    .replace(/&#x2F;/g, '/');
}

function attr(tag, name) {
  const match = new RegExp(`\\b${name}\\s*=\\s*"([^"]*)"`, 'i').exec(tag);
  return match ? decodeEntities(match[1]) : null;
}

function tags(html, tagName) {
  return [...html.matchAll(new RegExp(`<${tagName}\\b[^>]*>`, 'gi'))].map((m) => m[0]);
}

function metaTags(html) {
  return tags(html, 'meta').map((tag) => ({
    name: attr(tag, 'name'),
    property: attr(tag, 'property'),
    content: attr(tag, 'content'),
    httpEquiv: attr(tag, 'http-equiv'),
  }));
}

function linkTags(html) {
  return tags(html, 'link').map((tag) => ({
    rel: attr(tag, 'rel'),
    href: attr(tag, 'href'),
    hreflang: attr(tag, 'hreflang'),
    type: attr(tag, 'type'),
  }));
}

function anchorHrefs(html) {
  const result = [];
  for (const tag of tags(html, 'a')) {
    const href = attr(tag, 'href');
    if (href !== null) result.push(href);
  }
  return result;
}

function jsonLdRecords(html) {
  const scripts = [...html.matchAll(/<script\b[^>]*type="application\/ld\+json"[^>]*>([\s\S]*?)<\/script>/gi)];
  return scripts.map((match) => JSON.parse(match[1]));
}

function walk(dir, out = []) {
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) walk(full, out);
    else out.push(full);
  }
  return out;
}

function pathOfUrl(url) {
  const parsed = new URL(url, ORIGIN);
  return parsed.pathname;
}

// --- Sitemap ---------------------------------------------------------------
const sitemapPath = path.join(DIST, 'sitemap.xml');
check(existsSync(sitemapPath), 'dist/sitemap.xml is missing');
const sitemapXml = existsSync(sitemapPath) ? readFileSync(sitemapPath, 'utf8') : '';
const sitemapUrls = [...sitemapXml.matchAll(/<url>([\s\S]*?)<\/url>/g)].map((match) => {
  const block = match[1];
  const loc = /<loc>([^<]+)<\/loc>/.exec(block)?.[1] ?? '';
  const lastmodMatch = /<lastmod>([^<]*)<\/lastmod>/.exec(block);
  const lastmod = lastmodMatch ? decodeEntities(lastmodMatch[1]) : null;
  const alternates = [...block.matchAll(/<xhtml:link\b[^>]*>/g)].map((m) => ({
    rel: attr(m[0], 'rel'),
    hreflang: attr(m[0], 'hreflang'),
    href: attr(m[0], 'href'),
  }));
  return { loc: decodeEntities(loc), lastmod, alternates };
});
const metaLastmod =
  meta.generatedAt && Number.isFinite(Date.parse(meta.generatedAt))
    ? new Date(Date.parse(meta.generatedAt)).toISOString()
    : null;
const sitemapLocations = sitemapUrls.map((entry) => entry.loc);
check(new Set(sitemapLocations).size === sitemapLocations.length, 'sitemap contains duplicate <loc> entries');
check(
  sitemapLocations.length === expectedPaths.size,
  `sitemap entry count ${sitemapLocations.length} != expected ${expectedPaths.size}`,
);
check(
  sitemapLocations.every((loc) => expectedPaths.has(loc)),
  'sitemap contains unexpected URLs',
);
check(
  [...expectedPaths].every((expected) => sitemapLocations.includes(expected)),
  'sitemap is missing expected canonical URLs',
);
for (const entry of sitemapUrls) {
  if (entry.lastmod !== null) {
    check(
      entry.lastmod.trim().length > 0 && Number.isFinite(Date.parse(entry.lastmod)),
      `invalid sitemap lastmod: ${entry.lastmod}`,
    );
  }
  if (metaLastmod) {
    check(
      entry.lastmod === metaLastmod,
      `sitemap lastmod should match reliable meta.generatedAt for ${entry.loc}`,
    );
  } else {
    check(entry.lastmod === null, `sitemap must omit lastmod when meta.generatedAt is missing/invalid for ${entry.loc}`);
  }
  const langs = entry.alternates.map((a) => a.hreflang);
  check(
    langs.length === 3 && langs.includes('zh-CN') && langs.includes('en') && langs.includes('x-default'),
    `sitemap alternates incomplete for ${entry.loc}`,
  );
  const zhHref = entry.alternates.find((a) => a.hreflang === 'zh-CN')?.href;
  const enHref = entry.alternates.find((a) => a.hreflang === 'en')?.href;
  const xDefault = entry.alternates.find((a) => a.hreflang === 'x-default')?.href;
  check(xDefault === zhHref, `sitemap x-default mismatch for ${entry.loc}`);
  check(expectedPaths.has(zhHref), `sitemap zh alternate target missing for ${entry.loc}`);
  check(expectedPaths.has(enHref), `sitemap en alternate target missing for ${entry.loc}`);
}

// --- 404 and robots note ---------------------------------------------------
check(!existsSync(path.join(DIST, 'robots.txt')), 'dist/robots.txt must not be generated for a project subpath');
const notFoundPath = path.join(DIST, '404.html');
check(existsSync(notFoundPath), 'dist/404.html is missing');
if (existsSync(notFoundPath)) {
  const notFoundHtml = readFileSync(notFoundPath, 'utf8');
  const robots = metaTags(notFoundHtml).find((meta) => meta.name === 'robots')?.content ?? '';
  check(robots.includes('noindex'), '404.html must be noindex');
  for (const tag of [...tags(notFoundHtml, 'script'), ...tags(notFoundHtml, 'link')]) {
    const url = attr(tag, 'src') ?? attr(tag, 'href');
    if (url && url.startsWith(BASE) && !url.includes('#/')) {
      check(existsSync(fileForUrlPath(url)), `404.html asset/link missing: ${url}`);
    }
  }
}

// --- All HTML pages --------------------------------------------------------
const allFiles = walk(DIST);
const allHtmlFiles = allFiles.filter((file) => file.endsWith('.html'));
const canonicalPages = new Map();
const aliasFiles = [];
for (const file of allHtmlFiles) {
  const url = urlForFile(file);
  if (!expectedPaths.has(url)) {
    aliasFiles.push(file);
    continue;
  }
  canonicalPages.set(url, readFileSync(file, 'utf8'));
}
const aliasPageFiles = aliasFiles.filter((file) => path.relative(DIST, file) !== '404.html');
check(
  canonicalPages.size === expectedPaths.size,
  `generated canonical page count ${canonicalPages.size} != expected ${expectedPaths.size}`,
);
for (const expected of expectedPaths) {
  check(canonicalPages.has(expected), `missing generated canonical page: ${expected}`);
}
for (const file of aliasFiles) {
  const html = readFileSync(file, 'utf8');
  const relative = path.relative(DIST, file);
  if (relative === '404.html') continue;
  const robots = metaTags(html).find((meta) => meta.name === 'robots')?.content ?? '';
  check(robots.includes('noindex'), `non-canonical HTML must be noindex: ${relative}`);
  const refresh = metaTags(html).find((meta) => meta.httpEquiv === 'refresh')?.content ?? '';
  check(refresh.includes('url='), `alias page must redirect via meta refresh: ${relative}`);
  const canonical = linkTags(html).find((link) => link.rel === 'canonical')?.href;
  check(Boolean(canonical && expectedPaths.has(canonical)), `alias canonical target invalid: ${relative}`);
}

const titles = new Map();
const descriptions = new Map();
const pageAlternates = new Map();
const outgoing = new Map();

for (const [url, html] of canonicalPages) {
  const file = fileForUrlPath(url);
  check(Boolean(file && existsSync(file)), `missing file for canonical page ${url}`);
  const isEn = pathOfUrl(url).startsWith(`${BASE}en/`);
  const isRootHome = url === `${ORIGIN}${BASE}`;
  const isRepo = pathOfUrl(url).includes('/repo/');
  const isRankings = pathOfUrl(url).includes('/rankings');

  // HTML shell
  const lang = /<html\b[^>]*\blang="([^"]+)"/i.exec(html)?.[1];
  check(lang === (isEn ? 'en' : 'zh-CN'), `html lang mismatch on ${url}: ${lang}`);
  const headEnd = html.indexOf('</head>');
  check(headEnd > 0, `missing </head> on ${url}`);
  const head = headEnd > 0 ? html.slice(0, headEnd) : html;
  const body = headEnd > 0 ? html.slice(headEnd) : html;
  check(
    !/http-equiv\s*=\s*["']refresh["']/i.test(head),
    `canonical page must not be a redirect alias: ${url}`,
  );

  const verificationCount = html.split(VERIFICATION_META).length - 1;
  if (isRootHome) {
    check(verificationCount === 1, `root home must contain exactly one verification meta (found ${verificationCount})`);
    check(head.includes(VERIFICATION_META), 'verification meta must be in root home <head>');
  } else {
    check(verificationCount === 0, `verification meta should only be on root home: ${url}`);
  }

  // Title & description uniqueness/localization
  const title = decodeEntities(/<title>([\s\S]*?)<\/title>/i.exec(html)?.[1]?.trim() ?? '');
  check(title.length > 0, `missing title on ${url}`);
  check(!titles.has(title), `duplicate title "${title}" on ${url} and ${titles.get(title)}`);
  titles.set(title, url);
  const description =
    metaTags(html).find((meta) => meta.name === 'description')?.content ?? '';
  check(description.length > 0, `missing meta description on ${url}`);
  check(!descriptions.has(description), `duplicate description on ${url} and ${descriptions.get(description)}`);
  descriptions.set(description, url);
  check(!isEn || !/[\u3400-\u9fff]/.test(`${title} ${description}`), `EN title/description contains Chinese: ${url}`);

  // robots / canonical / hreflang
  const robots = metaTags(html).find((meta) => meta.name === 'robots')?.content ?? '';
  check(robots.includes('index') && !robots.includes('noindex'), `indexable page marked noindex: ${url}`);
  const canonicals = linkTags(html).filter((link) => link.rel === 'canonical');
  check(canonicals.length === 1, `expected one canonical on ${url}, got ${canonicals.length}`);
  check(canonicals[0]?.href === url, `canonical is not self-referencing on ${url}: ${canonicals[0]?.href}`);
  check(url.startsWith(`${ORIGIN}${BASE}`), `canonical must be full HTTPS site URL: ${url}`);

  const alternates = linkTags(html)
    .filter((link) => (link.rel ? link.rel.split(/\s+/).includes('alternate') : false) && link.hreflang)
    .map((link) => ({ hreflang: link.hreflang, href: link.href }));
  const altMap = new Map(alternates.map((item) => [item.hreflang, item.href]));
  check(alternates.length === 3 && altMap.size === 3, `expected zh-CN/en/x-default alternates on ${url}`);
  const pagePath = pathOfUrl(url);
  const zhPair = isEn ? `${ORIGIN}${BASE}${pagePath.slice(`${BASE}en/`.length)}` : url;
  const enPair = isEn ? url : `${ORIGIN}${BASE}en/${pagePath.slice(BASE.length)}`;
  check(altMap.get('zh-CN') === zhPair, `zh-CN alternate mismatch on ${url}`);
  check(altMap.get('en') === enPair, `en alternate mismatch on ${url}`);
  check(altMap.get('x-default') === zhPair, `x-default mismatch on ${url}`);
  check(expectedPaths.has(zhPair) && expectedPaths.has(enPair), `alternate target missing for ${url}`);
  pageAlternates.set(url, { zh: zhPair, en: enPair, xDefault: zhPair });

  const anchorUrls = new Set();
  for (const href of anchorHrefs(body)) {
    try {
      const parsed = new URL(href, url);
      if (parsed.origin === ORIGIN) anchorUrls.add(`${ORIGIN}${parsed.pathname}`);
    } catch {
      // Malformed hrefs are reported by the link checks below.
    }
  }
  const otherLanguageUrl = isEn ? zhPair : enPair;
  check(
    anchorUrls.has(otherLanguageUrl),
    `missing crawlable language-switch <a href> to ${otherLanguageUrl} on ${url}`,
  );

  const sitemapLink = linkTags(html).find((link) => link.rel === 'sitemap')?.href;
  check(
    sitemapLink === `${ORIGIN}${BASE}sitemap.xml`,
    `sitemap discovery link missing on ${url}: ${sitemapLink}`,
  );

  // OG / Twitter
  for (const prop of ['og:title', 'og:description', 'og:url', 'og:type', 'og:image', 'og:locale', 'og:locale:alternate']) {
    const content = metaTags(html).find((meta) => meta.property === prop)?.content ?? '';
    check(content.length > 0, `missing ${prop} on ${url}`);
  }
  check(
    metaTags(html).find((meta) => meta.property === 'og:url')?.content === url,
    `og:url must equal canonical on ${url}`,
  );
  for (const name of ['twitter:card', 'twitter:title', 'twitter:description', 'twitter:image']) {
    check((metaTags(html).find((meta) => meta.name === name)?.content ?? '').length > 0, `missing ${name} on ${url}`);
  }

  // First-packet body & locale-specific H1/content
  const h1s = [...body.matchAll(/<h1\b[^>]*>([\s\S]*?)<\/h1>/gi)].map((m) =>
    decodeEntities(m[1].replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim()),
  );
  check(h1s.length === 1 && h1s[0].length > 0, `expected exactly one non-empty H1 on ${url}`);
  const h1 = h1s[0] ?? '';
  const mainText = decodeEntities(body.replace(/<script\b[^>]*>[\s\S]*?<\/script>/gi, '').replace(/<style\b[^>]*>[\s\S]*?<\/style>/gi, '').replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ')).trim();
  check(mainText.length > 900, `first-packet body content too short on ${url}`);
  check(mainText.includes(dataDate), `first-packet body missing data date ${dataDate} on ${url}`);
  check(mainText.includes('GitHub') && mainText.includes('OpenDigger'), `first-packet body missing data source on ${url}`);
  if (isRepo) {
    const lowerUrl = url.toLowerCase();
    const lowerH1 = h1.toLowerCase();
    check(repoLower.some((name) => lowerUrl.endsWith(`/repo/${name}/`) && lowerH1 === name), `repo H1 mismatch on ${url}: ${h1}`);
    check(body.includes('<a href='), `repo page has no crawlable links: ${url}`);
  }
  if (isRankings) {
    check(mainText.includes('OpenRank'), `rankings page missing OpenRank label: ${url}`);
    check(/Method|方法/.test(mainText), `rankings page missing ranking method: ${url}`);
    check(/Sample|样本/.test(mainText), `rankings page missing sample size: ${url}`);

    // Rankings must not be empty: detail rankings need ranked table rows;
    // the overview needs links to both leaderboard pages and a leader list.
    if (isRankings && (url.includes('/rankings/languages/') || url.includes('/rankings/topics/'))) {
      const rows = [...body.matchAll(/<tr>/g)].length;
      check(rows >= 2, `rankings page appears empty: ${url}`);
    } else {
      check(
        body.includes('rankings-link-card') && body.includes('rankings-leader-list'),
        `rankings overview appears empty: ${url}`,
      );
    }
  }

  // Structured data
  let records;
  try {
    records = jsonLdRecords(html);
  } catch (error) {
    errors.push(`invalid JSON-LD on ${url}: ${error.message}`);
    records = [];
  }
  check(records.length > 0, `missing JSON-LD on ${url}`);
  const types = records.map((record) => record['@type']);
  for (const record of records) {
    check(record['@context'] === 'https://schema.org', `JSON-LD @context mismatch on ${url}`);
  }
  const siteUrlsInJsonLd = [];
  function collectUris(value) {
    if (typeof value === 'string' && value.startsWith(`${ORIGIN}${BASE}`)) siteUrlsInJsonLd.push(value);
    else if (Array.isArray(value)) value.forEach(collectUris);
    else if (value && typeof value === 'object') Object.values(value).forEach(collectUris);
  }
  records.forEach(collectUris);
  for (const uri of siteUrlsInJsonLd) {
    check(expectedPaths.has(uri), `JSON-LD URL is not a canonical page on ${url}: ${uri}`);
  }
  if (isRepo) {
    check(types.includes('SoftwareSourceCode'), `repo page missing SoftwareSourceCode on ${url}`);
    check(types.includes('BreadcrumbList'), `repo page missing BreadcrumbList on ${url}`);
    check(types.includes('ItemList'), `repo page missing ItemList on ${url}`);
    const software = records.find((record) => record['@type'] === 'SoftwareSourceCode');
    check(software.url === url, `SoftwareSourceCode.url mismatch on ${url}`);
    check(
      typeof software.codeRepository === 'string' && software.codeRepository.startsWith('https://github.com/'),
      `SoftwareSourceCode.codeRepository missing on ${url}`,
    );
  } else if (isRankings) {
    check(types.includes('BreadcrumbList'), `rankings page missing BreadcrumbList on ${url}`);
    check(types.includes('ItemList'), `rankings page missing ItemList on ${url}`);
  } else {
    check(types.includes('WebSite'), `home page missing WebSite on ${url}`);
    check(types.includes('ItemList'), `home page missing ItemList on ${url}`);
  }

  // Internal links & static paths
  const internalTargets = [];
  for (const href of anchorHrefs(body)) {
    if (href.startsWith('javascript:')) errors.push(`javascript: href on ${url}`);
    if (!href || href.startsWith('mailto:') || href.startsWith('tel:') || href.startsWith('data:')) continue;
    if (href.startsWith('#')) continue;
    let parsed;
    try {
      parsed = new URL(href, url);
    } catch {
      errors.push(`malformed href on ${url}: ${href}`);
      continue;
    }
    if (parsed.origin !== ORIGIN) continue;
    if (!parsed.pathname.startsWith(BASE)) continue;
    if (parsed.protocol !== 'https:') errors.push(`non-HTTPS internal link on ${url}: ${href}`);
    const targetUrl = `${ORIGIN}${parsed.pathname}`;
    if (parsed.pathname.endsWith('/') && expectedPaths.has(targetUrl)) {
      internalTargets.push(targetUrl);
      continue;
    }
    if (parsed.pathname.endsWith('/')) {
      // Non-canonical directory (e.g. original-case alias) must still exist in dist.
      const aliasTarget = fileForUrlPath(parsed.pathname);
      if (!aliasTarget || !existsSync(aliasTarget)) {
        errors.push(`broken internal static link on ${url}: ${href}`);
      }
      continue;
    }
    const targetFile = fileForUrlPath(parsed.pathname);
    if (!targetFile || !existsSync(targetFile)) {
      errors.push(`broken internal static link on ${url}: ${href}`);
    }
  }
  outgoing.set(url, internalTargets);

  // Asset references (script/link/img) must resolve when local.
  for (const tag of tags(body, 'script')) {
    const src = attr(tag, 'src');
    if (src && src.startsWith(BASE) && !existsSync(fileForUrlPath(src))) {
      errors.push(`broken script src on ${url}: ${src}`);
    }
  }
  for (const tag of tags(body, 'img')) {
    const src = attr(tag, 'src');
    if (src && src.startsWith(BASE) && !existsSync(fileForUrlPath(src))) {
      errors.push(`broken image src on ${url}: ${src}`);
    }
  }
  for (const link of linkTags(html)) {
    if (!link.href || !link.href.startsWith(BASE)) continue;
    if (link.rel === 'canonical' || link.rel === 'alternate' || link.rel === 'sitemap') continue;
    if (!existsSync(fileForUrlPath(link.href))) {
      errors.push(`broken head asset/link on ${url}: ${link.href}`);
    }
  }
}

// Reciprocal hreflang pairs.
for (const [url, pair] of pageAlternates) {
  const zhAlt = pageAlternates.get(pair.zh);
  const enAlt = pageAlternates.get(pair.en);
  check(Boolean(zhAlt && enAlt), `alternate page missing for ${url}`);
  if (zhAlt && enAlt) {
    check(zhAlt.en === pair.en && zhAlt.zh === pair.zh, `non-reciprocal hreflang for ${url}`);
    check(enAlt.zh === pair.zh && enAlt.en === pair.en, `non-reciprocal hreflang for ${url}`);
  }
}

// Sitemap alternates must equal page alternates.
for (const entry of sitemapUrls) {
  const page = pageAlternates.get(entry.loc);
  if (!page) continue;
  const altMap = new Map(entry.alternates.map((a) => [a.hreflang, a.href]));
  check(altMap.get('zh-CN') === page.zh, `sitemap zh alternate mismatch for ${entry.loc}`);
  check(altMap.get('en') === page.en, `sitemap en alternate mismatch for ${entry.loc}`);
  check(altMap.get('x-default') === page.xDefault, `sitemap x-default mismatch for ${entry.loc}`);
}

// --- Crawlability without JavaScript --------------------------------------
function crawl(start) {
  const seen = new Set();
  const queue = [start];
  while (queue.length) {
    const current = queue.shift();
    if (seen.has(current)) continue;
    if (!canonicalPages.has(current)) continue;
    seen.add(current);
    for (const target of outgoing.get(current) ?? []) {
      if (!seen.has(target)) queue.push(target);
    }
  }
  return seen;
}
const zhReachable = crawl(`${ORIGIN}${BASE}`);
const enReachable = crawl(`${ORIGIN}${BASE}en/`);
for (const url of expectedPaths) {
  const isEn = pathOfUrl(url).startsWith(`${BASE}en/`);
  check(
    (isEn ? enReachable : zhReachable).has(url),
    `canonical page not reachable via static <a href> without JS: ${url}`,
  );
  check(
    zhReachable.has(url) && enReachable.has(url),
    `canonical page must be reachable without JS from both language homes: ${url}`,
  );
}

// --- Size / GitHub Pages limits -------------------------------------------
let totalBytes = 0;
let maxHtmlBytes = 0;
let maxHtmlFile = '';
let htmlBytes = 0;
for (const file of allFiles) {
  const size = statSync(file).size;
  totalBytes += size;
  if (file.endsWith('.html')) {
    htmlBytes += size;
    if (size > maxHtmlBytes) {
      maxHtmlBytes = size;
      maxHtmlFile = path.relative(DIST, file);
    }
  }
  check(size < 100 * 1024 * 1024, `file exceeds 100 MiB: ${path.relative(DIST, file)}`);
}
check(totalBytes < 1024 * 1024 * 1024, 'dist exceeds GitHub Pages 1 GiB site limit');
const jsBytes = allFiles
  .filter((file) => file.endsWith('.js'))
  .reduce((sum, file) => sum + statSync(file).size, 0);
const cssBytes = allFiles
  .filter((file) => file.endsWith('.css'))
  .reduce((sum, file) => sum + statSync(file).size, 0);

if (errors.length > 0) {
  console.error(`[verify-seo] FAILED with ${errors.length} issue(s):`);
  for (const error of errors.slice(0, 50)) console.error(` - ${error}`);
  if (errors.length > 50) console.error(` ... and ${errors.length - 50} more`);
  process.exit(1);
}

console.log(
  `[verify-seo] OK canonicalPages=${canonicalPages.size} aliases=${aliasPageFiles.length} sitemap=${sitemapUrls.length} files=${allFiles.length} dist=${(totalBytes / 1024 / 1024).toFixed(2)} MiB html=${(htmlBytes / 1024 / 1024).toFixed(2)} MiB maxHtml=${maxHtmlBytes} bytes (${maxHtmlFile}) js=${jsBytes} css=${cssBytes} sitemapBytes=${statSync(sitemapPath).size}`,
);
console.log(
  `[verify-seo] Reachable without JS: zh=${zhReachable.size} en=${enReachable.size}; robots.txt intentionally absent (origin-root robots.txt belongs to the user site); sitemap discovery via <link rel="sitemap"> and Search Console submission.`,
);
