import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { decodeIndexEntry } from '../src/lib/data';
import { deriveLanguageRankings, deriveTopicRankings } from '../src/lib/rankings';
import { parsePathRoute, resolveLocation } from '../src/lib/routes';
import {
  SITE_ORIGIN,
  SITE_VERIFICATION_META,
  canonicalUrl,
  decodePathSegments,
  homePath,
  langFromPathname,
  rankingsPath,
  repoPath,
  siteBasePath,
} from '../src/lib/site';
import { buildSeoMeta, escapeHtml, renderSeoHead, safeJsonLd } from '../src/lib/seo';
import { buildSitemapEntries, renderSitemapXml, validLastmod } from '../src/lib/sitemap';
import type { DatasetMeta, HealthInfo, IndexRepo } from '../src/types';

const HAN_RE = /[\u3400-\u9fff]/;

function health(overrides: Partial<HealthInfo> = {}): HealthInfo {
  return {
    score: 70,
    verdict: 'good',
    verdictLabel: '良好',
    confidence: 'high',
    dataCoverage: 1,
    dimensions: { activity: 70, community: 65, growth: 60, sustainability: 68, influence: 75 },
    flags: [],
    summary: '综合健康分 70.0（良好，置信度高）。',
    ...overrides,
  };
}

function repo(overrides: Partial<IndexRepo> & Pick<IndexRepo, 'full_name'>): IndexRepo {
  const [owner, name] = overrides.full_name.split('/');
  return {
    owner,
    repo: name,
    description: 'A demo project',
    language: 'TypeScript',
    stars: 1000,
    openrank: 120,
    period: '2024-10',
    tags: ['ai', 'agent'],
    segments: ['established'],
    domain: 'ai',
    source: 'curated',
    createdAt: '2023-01-01T00:00:00.000Z',
    pushedAt: '2026-12-20T00:00:00.000Z',
    health: health(),
    live: null,
    forecast: null,
    ...overrides,
  };
}

const fixtureRepos: IndexRepo[] = [
  repo({
    full_name: 'FreeCodeCamp/FreeCodeCamp',
    description: 'Learn to code for free',
    language: 'TypeScript',
    tags: ['ai', 'learning'],
    health: health({ score: 88, verdict: 'excellent', verdictLabel: '优秀' }),
  }),
  repo({
    full_name: 'alpha/agent-kit',
    description: 'Agent framework',
    language: 'Python',
    tags: ['ai', 'agent'],
    health: health({ score: 82, verdict: 'good', verdictLabel: '良好' }),
  }),
  repo({
    full_name: 'beta/tool',
    description: 'Small CLI',
    language: 'Python',
    tags: ['cli'],
    health: health({ score: null, verdict: 'insufficient', verdictLabel: '数据不足' }),
  }),
];

const fixtureMeta: DatasetMeta = {
  generatedAt: '2026-12-25T16:08:47.030Z',
  latestPeriod: '2024-10',
};

test('site helpers build canonical GitHub Pages subpath URLs and lowercase repo paths', () => {
  assert.equal(siteBasePath(), '/OpenRank/');
  assert.equal(homePath('zh'), '/OpenRank/');
  assert.equal(homePath('en'), '/OpenRank/en/');
  assert.equal(repoPath('FreeCodeCamp/FreeCodeCamp', 'zh'), '/OpenRank/repo/freecodecamp/freecodecamp/');
  assert.equal(repoPath('FreeCodeCamp/FreeCodeCamp', 'en'), '/OpenRank/en/repo/freecodecamp/freecodecamp/');
  assert.equal(repoPath('owner/next.js', 'zh'), '/OpenRank/repo/owner/next.js/');
  assert.equal(rankingsPath('overview', 'zh'), '/OpenRank/rankings/');
  assert.equal(rankingsPath('languages', 'en'), '/OpenRank/en/rankings/languages/');
  assert.equal(canonicalUrl('/OpenRank/repo/a/b/'), `${SITE_ORIGIN}/OpenRank/repo/a/b/`);
  assert.equal(canonicalUrl('https://example.com/x'), 'https://example.com/x');
  assert.deepEqual(decodePathSegments('/repo/a%2Fb/'), null);
  assert.deepEqual(decodePathSegments('/repo/%E0%A4%A/'), null);
  assert.deepEqual(decodePathSegments('/repo/a/../b/'), null);
});

test('path routing parses localized home, repo, rankings and rejects unknown or unsafe paths', () => {
  assert.deepEqual(parsePathRoute('/OpenRank/'), {
    inBase: true,
    recognized: true,
    route: { name: 'home' },
    lang: 'zh',
  });
  assert.deepEqual(parsePathRoute('/OpenRank'), {
    inBase: true,
    recognized: true,
    route: { name: 'home' },
    lang: 'zh',
  });
  assert.deepEqual(parsePathRoute('/OpenRank/en/'), {
    inBase: true,
    recognized: true,
    route: { name: 'home' },
    lang: 'en',
  });
  assert.deepEqual(parsePathRoute('/OpenRank/repo/FreeCodeCamp/FreeCodeCamp/'), {
    inBase: true,
    recognized: true,
    route: { name: 'repo', owner: 'FreeCodeCamp', repo: 'FreeCodeCamp' },
    lang: 'zh',
  });
  assert.deepEqual(parsePathRoute('/OpenRank/en/repo/owner/next.js'), {
    inBase: true,
    recognized: true,
    route: { name: 'repo', owner: 'owner', repo: 'next.js' },
    lang: 'en',
  });
  assert.deepEqual(parsePathRoute('/OpenRank/rankings/languages/'), {
    inBase: true,
    recognized: true,
    route: { name: 'rankings', kind: 'languages' },
    lang: 'zh',
  });
  assert.equal(parsePathRoute('/OpenRank/en/rankings/topics/').route.name, 'rankings');
  assert.equal(parsePathRoute('/OpenRank/unknown/').route.name, 'notFound');
  assert.equal(parsePathRoute('/OpenRank/repo/a/b/extra/').recognized, false);
  assert.equal(parsePathRoute('/OpenRank/repo/a%2Fb/c/').recognized, false);
  assert.equal(parsePathRoute('/OpenRank/repo/a/../b/').recognized, false);
  assert.equal(parsePathRoute('/elsewhere/').inBase, false);

  assert.equal(langFromPathname('/OpenRank/en/repo/a/b/'), 'en');
  assert.equal(langFromPathname('/OpenRank/repo/a/b/'), 'zh');
  assert.equal(langFromPathname('/OpenRank/unknown/'), null);
  assert.equal(langFromPathname('/'), null);
});

test('resolveLocation keeps legacy non-home hash routes usable and prefers them over paths', () => {
  assert.deepEqual(resolveLocation({ pathname: '/OpenRank/', hash: '#/dev/demo' }), {
    route: { name: 'dev', username: 'demo' },
    isPathRoute: false,
  });
  assert.deepEqual(resolveLocation({ pathname: '/OpenRank/', hash: '#/repo/a/b' }), {
    route: { name: 'repo', owner: 'a', repo: 'b' },
    isPathRoute: false,
  });
  assert.deepEqual(resolveLocation({ pathname: '/OpenRank/', hash: '#/' }), {
    route: { name: 'home' },
    isPathRoute: true,
  });
  assert.deepEqual(resolveLocation({ pathname: '/OpenRank/en/rankings/', hash: '' }), {
    route: { name: 'rankings', kind: 'overview' },
    isPathRoute: true,
  });
  assert.deepEqual(resolveLocation({ pathname: '/', hash: '#/dev/demo' }), {
    route: { name: 'dev', username: 'demo' },
    isPathRoute: false,
  });
  assert.deepEqual(resolveLocation({ pathname: '/', hash: '' }), {
    route: { name: 'home' },
    isPathRoute: false,
  });
});

test('language and topic rankings use real fields, deterministic tie-breaks and non-empty samples', () => {
  const languages = deriveLanguageRankings(fixtureRepos);
  assert.deepEqual(
    languages.map((row) => `${row.language}:${row.count}:${row.avgHealth}`),
    ['Python:2:82', 'TypeScript:1:88'],
  );
  assert.equal(languages[1].totalStars, 1000);
  assert.deepEqual(languages[0].topRepos.map((item) => item.full_name), [
    'alpha/agent-kit',
    'beta/tool',
  ]);
  assert.equal(languages[0].scoredCount, 1);

  const topics = deriveTopicRankings(fixtureRepos);
  assert.deepEqual(topics.map((row) => `${row.topic}:${row.count}`), ['ai:2']);
  assert.deepEqual(deriveTopicRankings([]), []);
  // Falls back to single-project topics when no topic has >= 2 projects.
  assert.deepEqual(
    deriveTopicRankings([fixtureRepos[2]]).map((row) => row.topic),
    ['cli'],
  );

  const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
  const rawIndex = JSON.parse(readFileSync(path.join(root, 'public/data/index.json'), 'utf8')) as {
    repos: unknown[];
    generatedAt?: string;
  };
  const realRepos = rawIndex.repos.map((entry) => decodeIndexEntry(entry)).filter((entry): entry is IndexRepo => entry !== null);
  const realLanguages = deriveLanguageRankings(realRepos);
  const realTopics = deriveTopicRankings(realRepos);
  assert.ok(realLanguages.length > 0);
  assert.ok(realTopics.length > 0);
  assert.ok(realTopics.every((row) => row.count >= 2));
  assert.ok(realLanguages.every((row) => row.count > 0 && row.topRepos.length > 0));
  assert.ok(realTopics.every((row) => row.count > 0 && row.topRepos.length > 0));
});

test('SEO metadata is localized, self-canonical, reciprocal and includes verifiable JSON-LD', () => {
  const zh = buildSeoMeta({ route: { name: 'repo', owner: 'FreeCodeCamp', repo: 'FreeCodeCamp' }, lang: 'zh', repos: fixtureRepos, meta: fixtureMeta });
  const en = buildSeoMeta({ route: { name: 'repo', owner: 'FreeCodeCamp', repo: 'FreeCodeCamp' }, lang: 'en', repos: fixtureRepos, meta: fixtureMeta });
  assert.equal(zh.indexable, true);
  assert.equal(en.indexable, true);
  assert.equal(zh.canonical, `${SITE_ORIGIN}/OpenRank/repo/freecodecamp/freecodecamp/`);
  assert.equal(en.canonical, `${SITE_ORIGIN}/OpenRank/en/repo/freecodecamp/freecodecamp/`);
  assert.equal(zh.htmlLang, 'zh-CN');
  assert.equal(en.htmlLang, 'en');
  assert.notEqual(zh.title, en.title);
  assert.notEqual(zh.description, en.description);
  assert.equal(HAN_RE.test(en.title), false);
  assert.equal(HAN_RE.test(en.description), false);
  assert.equal(zh.alternates.find((item) => item.hreflang === 'zh-CN')?.href, zh.canonical);
  assert.equal(zh.alternates.find((item) => item.hreflang === 'en')?.href, en.canonical);
  assert.equal(zh.alternates.find((item) => item.hreflang === 'x-default')?.href, zh.canonical);
  assert.equal(en.alternates.find((item) => item.hreflang === 'x-default')?.href, zh.canonical);

  const types = zh.jsonLd.map((record) => record['@type']);
  assert.ok(types.includes('SoftwareSourceCode'));
  assert.ok(types.includes('BreadcrumbList'));
  assert.ok(types.includes('ItemList'));
  const source = zh.jsonLd.find((record) => record['@type'] === 'SoftwareSourceCode');
  assert.equal(source?.url, zh.canonical);
  assert.equal(source?.codeRepository, 'https://github.com/FreeCodeCamp/FreeCodeCamp');
  assert.equal(source?.name, 'FreeCodeCamp/FreeCodeCamp');
  const itemList = zh.jsonLd.find((record) => record['@type'] === 'ItemList');
  assert.ok(Array.isArray(itemList?.itemListElement));
  assert.ok((itemList?.itemListElement as unknown[]).length > 0);

  for (const route of [
    { name: 'home' as const },
    { name: 'rankings' as const, kind: 'overview' as const },
    { name: 'rankings' as const, kind: 'languages' as const },
    { name: 'rankings' as const, kind: 'topics' as const },
  ]) {
    for (const lang of ['zh', 'en'] as const) {
      const seo = buildSeoMeta({ route, lang, repos: fixtureRepos, meta: fixtureMeta });
      assert.equal(seo.indexable, true);
      assert.ok(seo.canonical && seo.canonical.startsWith(`${SITE_ORIGIN}/OpenRank/`));
      assert.ok(seo.jsonLd.some((record) => record['@type'] === 'ItemList'));
      assert.ok(seo.description.includes('2026-12-25') || seo.description.includes(String(fixtureRepos.length)));
      if (lang === 'en') {
        assert.equal(HAN_RE.test(seo.title), false);
        assert.equal(HAN_RE.test(seo.description), false);
      }
    }
  }
});

test('non-indexable routes are noindex and unknown repos/live checks are not indexed', () => {
  for (const route of [
    { name: 'dev' as const, username: 'torvalds' as const },
    { name: 'compare' as const, repos: ['a/b', 'c/d'] },
    { name: 'notFound' as const },
    { name: 'repo' as const, owner: 'unknown', repo: 'missing' },
  ]) {
    const seo = buildSeoMeta({ route, lang: 'en', repos: fixtureRepos, meta: fixtureMeta });
    assert.equal(seo.indexable, false);
    assert.equal(seo.robots.includes('noindex'), true);
    assert.equal(seo.canonical, null);
    assert.equal(seo.jsonLd.length, 0);
  }
});

test('head rendering escapes external text, escapes JSON-LD and emits verification only when requested', () => {
  const malicious = repo({
    full_name: 'evil/repo',
    description: '</script><img src=x onerror="alert(1)"> & "quoted"',
    tags: ['x</script><script>alert(1)</script>'],
  });
  const seo = buildSeoMeta({
    route: { name: 'repo', owner: 'evil', repo: 'repo' },
    lang: 'zh',
    repos: [malicious],
    meta: fixtureMeta,
  });
  const head = renderSeoHead(seo, { includeVerification: true, includeTitle: true });
  assert.ok(head.includes(SITE_VERIFICATION_META));
  assert.equal(head.split(SITE_VERIFICATION_META).length - 1, 1);
  assert.equal(head.includes('</script><img'), false);
  assert.equal(head.includes('onerror="alert(1)"'), false);
  assert.ok(head.includes('&lt;/script&gt;&lt;img'));
  const scripts = [...head.matchAll(/<script type="application\/ld\+json" data-seo-jsonld="true">([\s\S]*?)<\/script>/g)];
  assert.ok(scripts.length > 0);
  for (const match of scripts) {
    const json = match[1];
    assert.equal(json.includes('</script>'), false);
    JSON.parse(json);
  }
  assert.equal(safeJsonLd({ text: '</script>&\u2028' }).includes('<'), false);
  assert.equal(escapeHtml('<a href="x">&'), '&lt;a href=&quot;x&quot;&gt;&amp;');
  const noVerification = renderSeoHead(seo, { includeVerification: false, includeTitle: false });
  assert.equal(noVerification.includes(SITE_VERIFICATION_META), false);
  assert.equal(noVerification.includes('<title>'), false);
});

test('sitemap covers every canonical URL pair once with alternates and lastmod, and escapes XML', () => {
  const entries = buildSitemapEntries(fixtureRepos, fixtureMeta);
  // 2 home + 6 rankings + 3 repos * 2 languages = 14
  assert.equal(entries.length, 14);
  assert.equal(new Set(entries.map((entry) => entry.loc)).size, entries.length);
  for (const entry of entries) {
    assert.ok(entry.loc.startsWith(`${SITE_ORIGIN}/OpenRank/`));
    assert.equal(entry.lastmod, '2026-12-25T16:08:47.030Z');
    assert.deepEqual(
      entry.alternates.map((item) => item.hreflang),
      ['zh-CN', 'en', 'x-default'],
    );
  }
  const xml = renderSitemapXml(entries);
  assert.ok(xml.includes('xmlns:xhtml="http://www.w3.org/1999/xhtml"'));
  assert.equal([...xml.matchAll(/<loc>/g)].length, 14);
  assert.equal([...xml.matchAll(/<xhtml:link rel="alternate"/g)].length, 14 * 3);
  assert.ok(xml.includes('https://lishangye.github.io/OpenRank/repo/freecodecamp/freecodecamp/'));
  assert.equal(xml.includes('FreeCodeCamp'), false);
  assert.equal([...xml.matchAll(/<lastmod>/g)].length, 14);
  assert.equal(validLastmod(fixtureMeta.generatedAt), '2026-12-25T16:08:47.030Z');
  assert.equal(validLastmod(''), null);
  assert.equal(validLastmod(null), null);
  assert.equal(validLastmod('not-a-date'), null);
});

test('sitemap omits lastmod when snapshot time is missing or invalid', () => {
  for (const meta of [
    undefined,
    null,
    { generatedAt: '' },
    { generatedAt: 'not-a-date' },
    { latestPeriod: '2024-10' },
  ] as Array<DatasetMeta | null | undefined>) {
    const entries = buildSitemapEntries(fixtureRepos, meta);
    assert.equal(entries.length, 14);
    assert.ok(entries.every((entry) => entry.lastmod === null));
    const xml = renderSitemapXml(entries);
    assert.equal(xml.includes('<lastmod>'), false);
    assert.equal(xml.includes('1970-01-01'), false);
    assert.equal([...xml.matchAll(/<loc>/g)].length, 14);
  }
  // An explicit invalid lastmod override is omitted too, not replaced by epoch.
  const invalidOverride = buildSitemapEntries(fixtureRepos, fixtureMeta, { lastmod: 'bad' });
  assert.ok(invalidOverride.every((entry) => entry.lastmod === null));
  assert.equal(renderSitemapXml(invalidOverride).includes('<lastmod>'), false);
  // A valid explicit override is normalized and kept.
  const validOverride = buildSitemapEntries(fixtureRepos, fixtureMeta, {
    lastmod: '2026-12-26T01:02:03+00:00',
  });
  assert.ok(validOverride.every((entry) => entry.lastmod === '2026-12-26T01:02:03.000Z'));
  assert.equal([...renderSitemapXml(validOverride).matchAll(/<lastmod>/g)].length, 14);
});
