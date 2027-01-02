#!/usr/bin/env node
/**
 * Browser regression for the generated site hosted under /OpenRank/ with a
 * plain static server (no rewrite fallback, directory redirects + 404.html).
 * Covers no-JS access, deep links/refresh, language switching and URL priority,
 * history back/forward, legacy hash routes, rankings, compare, developer page
 * (with mocked GitHub API), local data keyboard import, asset base paths and
 * 390px responsive overflow.
 */
import assert from 'node:assert/strict';
import { createReadStream, existsSync, readdirSync, statSync } from 'node:fs';
import { createServer } from 'node:http';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const DIST = path.join(ROOT, 'dist');
const BASE = '/OpenRank/';
const ORIGIN = 'https://lishangye.github.io';

if (!existsSync(path.join(DIST, 'index.html'))) {
  console.error('[e2e-seo] dist/index.html missing; run `npm run build` first.');
  process.exit(1);
}

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.xml': 'application/xml; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.md': 'text/markdown; charset=utf-8',
  '.txt': 'text/plain; charset=utf-8',
};

function safeResolve(urlPath) {
  let decoded;
  try {
    decoded = decodeURIComponent(urlPath);
  } catch {
    return null;
  }
  const relative = decoded.replace(/^\/+/, '');
  const full = path.resolve(DIST, relative);
  if (full !== DIST && !full.startsWith(`${DIST}${path.sep}`)) return null;
  return full;
}

function startStaticServer() {
  const server = createServer((req, res) => {
    if (req.method !== 'GET' && req.method !== 'HEAD') {
      res.writeHead(405);
      res.end();
      return;
    }
    const url = new URL(req.url ?? '/', 'http://127.0.0.1');
    if (!url.pathname.startsWith(BASE)) {
      res.writeHead(404, { 'content-type': 'text/plain; charset=utf-8' });
      res.end('Not found outside /OpenRank/');
      return;
    }
    let relative = url.pathname.slice(BASE.length);
    if (relative === '') relative = 'index.html';
    let file = safeResolve(relative);
    if (!file) {
      res.writeHead(400);
      res.end('Bad path');
      return;
    }
    if (existsSync(file) && statSync(file).isDirectory()) {
      if (!url.pathname.endsWith('/')) {
        res.writeHead(301, { location: `${url.pathname}/${url.search}` });
        res.end();
        return;
      }
      file = path.join(file, 'index.html');
    } else if (!existsSync(file) && !path.extname(file) && existsSync(path.join(file, 'index.html'))) {
      // Directory without trailing slash, like GitHub Pages.
      res.writeHead(301, { location: `${url.pathname}/${url.search}` });
      res.end();
      return;
    }
    if (!existsSync(file) || statSync(file).isDirectory()) {
      // GitHub Pages project-site behaviour: serve 404.html with HTTP 404, no rewrite.
      const notFound = path.join(DIST, '404.html');
      res.writeHead(404, { 'content-type': 'text/html; charset=utf-8' });
      if (req.method === 'HEAD') res.end();
      else createReadStream(notFound).pipe(res);
      return;
    }
    const ext = path.extname(file).toLowerCase();
    res.writeHead(200, {
      'content-type': MIME[ext] ?? 'application/octet-stream',
      'cache-control': 'no-cache',
    });
    if (req.method === 'HEAD') res.end();
    else createReadStream(file).pipe(res);
  });
  return new Promise((resolve) => {
    server.listen(0, '127.0.0.1', () => {
      const address = server.address();
      resolve({ server, baseUrl: `http://127.0.0.1:${address.port}${BASE}` });
    });
  });
}

function findChromeExecutable() {
  if (process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH) {
    return process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH;
  }
  const candidates = [
    '/usr/bin/google-chrome',
    '/usr/bin/google-chrome-stable',
    '/usr/bin/chromium',
    '/usr/bin/chromium-browser',
  ];
  const cacheRoot = path.join(process.env.HOME ?? '', '.cache', 'ms-playwright');
  if (existsSync(cacheRoot)) {
    for (const entry of readdirSync(cacheRoot)) {
      if (!entry.startsWith('chromium-')) continue;
      candidates.push(path.join(cacheRoot, entry, 'chrome-linux64', 'chrome'));
      candidates.push(path.join(cacheRoot, entry, 'chrome-linux', 'chrome'));
    }
  }
  for (const candidate of candidates) {
    if (candidate && existsSync(candidate)) return candidate;
  }
  return undefined;
}

const results = [];
function pass(name) {
  results.push(name);
  console.log(`  ok - ${name}`);
}

async function run() {
  const { server, baseUrl } = await startStaticServer();
  const executablePath = findChromeExecutable();
  const browser = await chromium.launch({
    headless: true,
    executablePath,
    args: ['--no-sandbox'],
  });
  const localOrigin = new URL(baseUrl).origin;

  async function newPage({ javaScriptEnabled = true, viewport = { width: 1280, height: 900 } } = {}) {
    const context = await browser.newContext({ javaScriptEnabled, viewport });
    await context.route('**/*', async (route) => {
      const url = route.request().url();
      if (url.startsWith(localOrigin)) {
        await route.continue();
      } else if (url.startsWith('https://api.github.com/')) {
        // Handled by per-test mocks below when registered earlier.
        await route.abort();
      } else {
        await route.abort();
      }
    });
    const page = await context.newPage();
    return { context, page };
  }

  try {
    // ---------------------------------------------------------------------
    // 1) No-JS access and static traversal
    // ---------------------------------------------------------------------
    {
      const { context, page } = await newPage({ javaScriptEnabled: false });

      const home = await page.goto(baseUrl, { waitUntil: 'domcontentloaded' });
      assert.equal(home.status(), 200);
      assert.match(await page.locator('h1').innerText(), /OpenRank/);
      const homeText = await page.locator('body').innerText();
      assert.match(homeText, /262 个项目/);
      assert.match(homeText, /2026-12-25/);
      assert.ok(await page.locator('link[rel="stylesheet"]').count() >= 1);
      const homeLinks = await page.locator('a[href^="/OpenRank/repo/"]').evaluateAll((els) =>
        els.map((el) => el.getAttribute('href')),
      );
      assert.ok(new Set(homeLinks).size >= 262, `expected all 262 repo links on home, got ${new Set(homeLinks).size}`);
      assert.ok(homeLinks.includes('/OpenRank/repo/astral-sh/uv/'));
      const enSwitch = page.locator('.lang-switch a[href="/OpenRank/en/"]');
      assert.equal(await enSwitch.count(), 1);
      await enSwitch.click();
      await page.waitForURL(`${baseUrl}en/`);
      assert.equal(await page.locator('html').getAttribute('lang'), 'en');
      assert.match(await page.locator('h1').innerText(), /OpenRank/);
      await page.goto(baseUrl, { waitUntil: 'domcontentloaded' });

      const repo = await page.goto(`${baseUrl}repo/astral-sh/uv/`, { waitUntil: 'domcontentloaded' });
      assert.equal(repo.status(), 200);
      assert.equal(await page.locator('h1').innerText(), 'astral-sh/uv');
      const repoText = await page.locator('body').innerText();
      assert.match(repoText, /综合健康分 95\.0/);
      assert.match(repoText, /OpenRank/);
      assert.match(repoText, /2026-12-25/);
      assert.match(repoText, /精选成熟项目/);
      assert.ok(await page.locator('a[href="/OpenRank/repo/astral-sh/ruff/"]').count() >= 1);
      const canonical = await page.locator('link[rel="canonical"]').getAttribute('href');
      assert.equal(canonical, `${ORIGIN}/OpenRank/repo/astral-sh/uv/`);
      assert.equal(await page.locator('.lang-switch a[href="/OpenRank/en/repo/astral-sh/uv/"]').count(), 1);
      const alternates = await page.locator('link[rel="alternate"][hreflang]').evaluateAll((els) =>
        Object.fromEntries(els.map((el) => [el.getAttribute('hreflang'), el.getAttribute('href')])),
      );
      assert.equal(alternates.en, `${ORIGIN}/OpenRank/en/repo/astral-sh/uv/`);
      assert.equal(alternates['x-default'], `${ORIGIN}/OpenRank/repo/astral-sh/uv/`);
      const ldTypes = await page.locator('script[type="application/ld+json"]').evaluateAll((els) =>
        els.map((el) => JSON.parse(el.textContent)['@type']),
      );
      assert.ok(ldTypes.includes('SoftwareSourceCode'));
      assert.ok(ldTypes.includes('BreadcrumbList'));
      assert.ok(ldTypes.includes('ItemList'));

      const enRepo = await page.goto(`${baseUrl}en/repo/astral-sh/uv/`, { waitUntil: 'domcontentloaded' });
      assert.equal(enRepo.status(), 200);
      assert.equal(await page.locator('html').getAttribute('lang'), 'en');
      assert.equal(await page.locator('h1').innerText(), 'astral-sh/uv');
      const enText = await page.locator('body').innerText();
      assert.match(enText, /Overall health score 95\.0/);
      assert.doesNotMatch(enText, /综合健康分/);

      const languages = await page.goto(`${baseUrl}rankings/languages/`, { waitUntil: 'domcontentloaded' });
      assert.equal(languages.status(), 200);
      assert.match(await page.locator('h1').innerText(), /编程语言排行榜/);
      assert.ok((await page.locator('table tbody tr').count()) >= 20);
      assert.match(await page.locator('main').innerText(), /排名方法/);
      assert.match(await page.locator('main').innerText(), /样本/);
      assert.match(await page.locator('main').innerText(), /2026-12-25/);

      const topics = await page.goto(`${baseUrl}en/rankings/topics/`, { waitUntil: 'domcontentloaded' });
      assert.equal(topics.status(), 200);
      assert.equal(await page.locator('html').getAttribute('lang'), 'en');
      assert.match(await page.locator('h1').innerText(), /Tech stack & topic rankings/i);
      assert.ok((await page.locator('table tbody tr').count()) >= 50);
      assert.ok(await page.locator('main a[href^="/OpenRank/en/repo/"]').count() > 0);

      // Mixed-case original path redirects to the lowercase canonical page
      await page.goto(`${baseUrl}repo/freeCodeCamp/freeCodeCamp/`, { waitUntil: 'domcontentloaded' });
      await page.waitForURL(`${baseUrl}repo/freecodecamp/freecodecamp/`);
      assert.equal(await page.locator('h1').innerText(), 'freeCodeCamp/freeCodeCamp');
      assert.equal(
        await page.locator('link[rel="canonical"]').getAttribute('href'),
        `${ORIGIN}/OpenRank/repo/freecodecamp/freecodecamp/`,
      );

      const notFound = await page.goto(`${baseUrl}no-such-page/`, { waitUntil: 'domcontentloaded' });
      assert.equal(notFound.status(), 404);
      assert.equal(await page.locator('meta[name="robots"]').getAttribute('content'), 'noindex, follow');
      assert.match(await page.locator('body').innerText(), /not found|未找到/i);

      const trailing = await page.goto(`${baseUrl}repo/astral-sh/uv`, { waitUntil: 'domcontentloaded' });
      assert.equal(trailing.status(), 200);
      assert.equal(new URL(page.url()).pathname, `${BASE}repo/astral-sh/uv/`);
      await context.close();
      pass('no-JS static hosting under /OpenRank/: content, all-project links, rankings, 404 and trailing slash');
    }

    // ---------------------------------------------------------------------
    // 2) Progressive first packet, no home flash while data loads
    // ---------------------------------------------------------------------
    {
      const { context, page } = await newPage();
      let delayedOnce = false;
      await page.route('**/data/index.json', async (route) => {
        if (!delayedOnce) {
          delayedOnce = true;
          await new Promise((resolve) => setTimeout(resolve, 500));
        }
        await route.continue();
      });
      await page.goto(`${baseUrl}repo/astral-sh/uv/`, { waitUntil: 'domcontentloaded' });
      const h1Before = await page.locator('h1').innerText();
      assert.equal(h1Before, 'astral-sh/uv');
      assert.doesNotMatch(await page.locator('main').innerText(), /正在加载静态目录索引/);
      await page.waitForTimeout(750);
      assert.equal(await page.locator('h1').innerText(), 'astral-sh/uv');
      assert.ok(await page.locator('.detail-actions button').count() >= 4);
      assert.equal(await page.title(), 'astral-sh/uv · 开源项目体检报告与健康分 · OpenRank');
      await context.close();
      pass('direct repo page keeps static detail while data loads, then becomes interactive without home flash');
    }

    // ---------------------------------------------------------------------
    // 3) Main browser flows, language URL priority, history, legacy hash routes
    // ---------------------------------------------------------------------
    {
      const { context, page } = await newPage();
      const localErrors = [];
      page.on('pageerror', (error) => localErrors.push(`pageerror: ${error.message}`));
      page.on('response', (response) => {
        if (response.url().startsWith(localOrigin) && response.status() >= 400) {
          localErrors.push(`${response.status()} ${response.url()}`);
        }
      });

      await page.goto(baseUrl, { waitUntil: 'networkidle' });
      await page.waitForSelector('.repo-card');
      assert.match(await page.locator('h1').innerText(), /OpenRank/);
      assert.equal(await page.locator('meta[name="google-site-verification"]').count(), 1);
      assert.equal(
        await page.locator('meta[name="google-site-verification"]').getAttribute('content'),
        'q9ZkT_xg0zZU3UCrrKjbzyX3u7rY1iwdKWDSkHEiiFw',
      );

      // Interactive search filter regression
      await page.fill('#search-input', 'astral-sh/uv');
      await page.waitForTimeout(350);
      assert.match(await page.locator('.results-head').innerText(), /共 1 个结果/);
      assert.match(await page.locator('.repo-card').first().innerText(), /astral-sh\/uv/);
      await page.fill('#search-input', '');
      await page.waitForTimeout(350);

      // Navigate via in-app links to rankings -> repo (pushState, no full reload)
      await page.click('nav a[href="/OpenRank/rankings/"]');
      await page.waitForURL(`${baseUrl}rankings/`);
      assert.match(await page.locator('h1').innerText(), /OpenRank 排行榜/);
      await page.click('a[href="/OpenRank/rankings/languages/"]');
      await page.waitForURL(`${baseUrl}rankings/languages/`);
      assert.ok((await page.locator('table tbody tr').count()) >= 20);
      await page.click('table a[href="/OpenRank/repo/astral-sh/uv/"]');
      await page.waitForURL(`${baseUrl}repo/astral-sh/uv/`);
      await page.waitForSelector('h1.detail-title');
      assert.equal(await page.locator('h1.detail-title').innerText(), 'astral-sh/uv');
      assert.equal(await page.locator('link[rel="canonical"]').getAttribute('href'), `${ORIGIN}/OpenRank/repo/astral-sh/uv/`);

      // Language switch updates URL + head + canonical + hreflang, then back
      await page.click('.lang-switch a:has-text("EN")');
      await page.waitForURL(`${baseUrl}en/repo/astral-sh/uv/`);
      assert.equal(await page.locator('html').getAttribute('lang'), 'en');
      assert.equal(await page.locator('link[rel="canonical"]').getAttribute('href'), `${ORIGIN}/OpenRank/en/repo/astral-sh/uv/`);
      assert.match(await page.locator('h1.detail-title').innerText(), /astral-sh\/uv/);
      assert.match(await page.locator('.health-summary-full').innerText(), /Overall health score/);
      assert.equal(await page.evaluate(() => localStorage.getItem('openrank:lang')), 'en');

      const zhSwitch = page.locator('.lang-switch a:has-text("中文")');
      await zhSwitch.focus();
      await page.keyboard.press('Enter');
      await page.waitForURL(`${baseUrl}repo/astral-sh/uv/`);
      assert.equal(await page.locator('html').getAttribute('lang'), 'zh-CN');
      assert.match(await page.locator('.health-summary-full').innerText(), /综合健康分/);

      // History back/forward across language URLs
      await page.goBack();
      await page.waitForURL(`${baseUrl}en/repo/astral-sh/uv/`);
      assert.match(await page.locator('.health-summary-full').innerText(), /Overall health score/);
      await page.goForward();
      await page.waitForURL(`${baseUrl}repo/astral-sh/uv/`);
      assert.match(await page.locator('.health-summary-full').innerText(), /综合健康分/);

      // Refresh a deep English URL after storing the opposite language: URL wins.
      await page.evaluate(() => localStorage.setItem('openrank:lang', 'zh'));
      await page.goto(`${baseUrl}en/repo/astral-sh/uv/`, { waitUntil: 'networkidle' });
      assert.equal(await page.locator('html').getAttribute('lang'), 'en');
      assert.match(await page.locator('.health-summary-full').innerText(), /Overall health score/);
      await page.evaluate(() => localStorage.setItem('openrank:lang', 'en'));
      await page.goto(`${baseUrl}repo/astral-sh/uv/`, { waitUntil: 'networkidle' });
      assert.equal(await page.locator('html').getAttribute('lang'), 'zh-CN');
      assert.match(await page.locator('.health-summary-full').innerText(), /综合健康分/);

      // Refresh stays on the same page; language switch on home works too.
      await page.reload({ waitUntil: 'networkidle' });
      assert.equal(await page.locator('h1.detail-title').innerText(), 'astral-sh/uv');
      await page.goto(`${baseUrl}en/`, { waitUntil: 'networkidle' });
      assert.equal(await page.locator('html').getAttribute('lang'), 'en');
      assert.match(await page.locator('h1').innerText(), /OpenRank/);
      assert.doesNotMatch(await page.locator('body').innerText(), /正在加载静态目录索引/);

      // Legacy hash routes still work (legacy routes follow stored language)
      await page.evaluate(() => localStorage.setItem('openrank:lang', 'zh'));
      await page.goto(`${baseUrl}#/repo/astral-sh/uv`, { waitUntil: 'networkidle' });
      await page.waitForSelector('h1.detail-title');
      assert.equal(await page.locator('h1.detail-title').innerText(), 'astral-sh/uv');
      await page.goto(`${baseUrl}#/dev`, { waitUntil: 'domcontentloaded' });
      assert.match(await page.locator('h1').innerText(), /开发者侧写/);
      assert.doesNotMatch(await page.locator('body').innerText(), /正在加载静态目录索引/);

      // Compare regression (selection -> hash compare -> conclusion/table)
      await page.goto(`${baseUrl}repo/astral-sh/uv/`, { waitUntil: 'networkidle' });
      await page.locator('.detail-actions button:has-text("加入对比")').click();
      await page.goto(`${baseUrl}#/compare?repos=astral-sh/uv,rails/rails`, { waitUntil: 'networkidle' });
      await page.waitForSelector('.compare-table');
      assert.ok(await page.locator('.compare-table tbody tr').count() >= 10);
      assert.match(await page.locator('main').innerText(), /综合健康|怎么选|至少选择/);
      // Dynamic compare view language switch keeps the hash route and updates labels.
      await page.click('.lang-switch a:has-text("EN")');
      assert.equal(await page.locator('html').getAttribute('lang'), 'en');
      assert.ok(page.url().includes('#/compare?repos='));
      await page.waitForTimeout(350);
      assert.match(await page.locator('main').innerText(), /health|compare|Select/i);
      await page.click('.lang-switch a:has-text("中文")');
      assert.equal(await page.locator('html').getAttribute('lang'), 'zh-CN');

      // Compare basket interaction from home
      await page.goto(baseUrl, { waitUntil: 'networkidle' });
      await page.waitForSelector('.repo-card');
      const compareBoxes = page.locator('.repo-card input[type="checkbox"]');
      await compareBoxes.nth(0).check();
      await compareBoxes.nth(1).check();
      assert.ok(await page.locator('.compare-bar').count() === 1);
      assert.match(await page.locator('.compare-bar').innerText(), /对比篮 2\/3/);

      // 390px width overflow check across key pages
      await page.setViewportSize({ width: 390, height: 844 });
      for (const suffix of [
        '',
        'repo/astral-sh/uv/',
        'rankings/',
        'rankings/languages/',
        'rankings/topics/',
        'en/rankings/languages/',
      ]) {
        await page.goto(`${baseUrl}${suffix}`, { waitUntil: 'networkidle' });
        const overflow = await page.evaluate(() => ({
          doc: document.documentElement.scrollWidth,
          viewport: window.innerWidth,
          body: document.body.scrollWidth,
        }));
        assert.ok(
          overflow.doc <= overflow.viewport + 1 && overflow.body <= overflow.viewport + 1,
          `horizontal overflow at 390px on ${suffix}: ${JSON.stringify(overflow)}`,
        );
      }
      // Dev landing at 390px
      await page.goto(`${baseUrl}#/dev`, { waitUntil: 'domcontentloaded' });
      const devOverflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
      assert.ok(devOverflow <= 1, `dev page horizontal overflow at 390px: ${devOverflow}`);

      assert.deepEqual(localErrors, [], `unexpected local errors: ${localErrors.join('\n')}`);
      await context.close();
      pass('JS interactions: rankings, legacy hashes, compare, language URL/history/localStorage, refresh and 390px width');
    }

    // ---------------------------------------------------------------------
    // 4) Developer page regression with mocked GitHub API and new repo links
    // ---------------------------------------------------------------------
    {
      const demoUser = {
        login: 'demo',
        name: 'Demo User',
        avatar_url: 'https://example.invalid/avatar.png',
        html_url: 'https://github.com/demo',
        bio: 'Open source maintainer',
        company: null,
        location: null,
        blog: '',
        followers: 100,
        following: 5,
        public_repos: 1,
        created_at: '2020-01-01T00:00:00Z',
      };
      const demoRepos = [
        {
          id: 1,
          name: 'yaml-tool',
          full_name: 'demo/yaml-tool',
          html_url: 'https://github.com/demo/yaml-tool',
          description: 'YAML helper for TypeScript projects',
          fork: false,
          created_at: '2024-01-01T00:00:00Z',
          updated_at: '2026-12-20T00:00:00Z',
          pushed_at: '2026-12-20T00:00:00Z',
          stargazers_count: 500,
          forks_count: 20,
          open_issues_count: 3,
          language: 'TypeScript',
          topics: ['yaml', 'cli'],
          archived: false,
          disabled: false,
          has_issues: true,
          license: { spdx_id: 'MIT', name: 'MIT License' },
          default_branch: 'main',
        },
      ];
      const installGithubMocks = async (targetContext) => {
        let requests = 0;
        await targetContext.route('https://api.github.com/users/demo', async (route) => {
          requests += 1;
          await route.fulfill({
            status: 200,
            contentType: 'application/json',
            headers: { 'access-control-allow-origin': '*' },
            body: JSON.stringify(demoUser),
          });
        });
        await targetContext.route('https://api.github.com/users/demo/repos?*', async (route) => {
          requests += 1;
          await route.fulfill({
            status: 200,
            contentType: 'application/json',
            headers: { 'access-control-allow-origin': '*' },
            body: JSON.stringify(demoRepos),
          });
        });
        return () => requests;
      };
      const { context, page } = await newPage();
      const githubApiRequests = await installGithubMocks(context);
      await context.grantPermissions(['clipboard-read', 'clipboard-write'], { origin: localOrigin });
      await page.goto(`${baseUrl}#/dev/demo`, { waitUntil: 'networkidle' });
      await page.waitForSelector('.dev-profile-card');
      assert.equal(githubApiRequests(), 2);
      assert.match(await page.locator('h1').innerText(), /@demo/);
      assert.match(await page.locator('main').innerText(), /Demo User/);
      const matchLinks = await page.locator('.dev-match-card a.dev-match-name').evaluateAll((els) =>
        els.map((el) => el.getAttribute('href')),
      );
      assert.ok(matchLinks.length > 0 && matchLinks.every((href) => href?.startsWith('/OpenRank/repo/') || href?.startsWith('/OpenRank/en/repo/')));
      const robots = await page.locator('meta[name="robots"]').getAttribute('content');
      assert.equal(robots, 'noindex, follow');

      // Re-analyze leaves force=true on the request state; switching language afterwards must not refetch.
      await page.locator('.dev-head-actions button.btn-primary').click();
      const deadline = Date.now() + 5000;
      while (githubApiRequests() < 4 && Date.now() < deadline) {
        await page.waitForTimeout(25);
      }
      assert.equal(githubApiRequests(), 4);
      await page.waitForSelector('.dev-profile-card');
      await page.waitForFunction(() => !document.querySelector('.dev-loading'));

      // Dynamic developer view language switch keeps its hash deep link and loaded data.
      const devUrlBefore = page.url();
      await page.click('.lang-switch a:has-text("EN")');
      assert.equal(await page.locator('html').getAttribute('lang'), 'en');
      assert.equal(page.url(), devUrlBefore);
      assert.match(await page.locator('h1').innerText(), /@demo/);
      await page.waitForTimeout(300);
      assert.equal(githubApiRequests(), 4);
      await page.click('.lang-switch a:has-text("中文")');
      assert.equal(await page.locator('html').getAttribute('lang'), 'zh-CN');
      await page.waitForTimeout(300);
      assert.equal(githubApiRequests(), 4);

      const copyShareLink = async (target) => {
        const sentinel = '__openrank_share_sentinel__';
        await target.evaluate((value) => navigator.clipboard.writeText(value), sentinel);
        await target.locator('.dev-head-actions button.btn:not(.btn-primary)').click();
        await target.waitForFunction(
          (value) => navigator.clipboard.readText().then((text) => text !== value),
          sentinel,
        );
        return (await target.evaluate(() => navigator.clipboard.readText())).trim();
      };
      const openFresh = async (url) => {
        const recipient = await newPage();
        await installGithubMocks(recipient.context);
        await recipient.page.goto(url, { waitUntil: 'networkidle' });
        await recipient.page.waitForSelector('.dev-profile-card');
        assert.equal(await recipient.page.evaluate(() => localStorage.getItem('openrank:lang')), null);
        return recipient;
      };

      // Chinese default path / legacy hash link: share link pins zh and stays usable in a fresh context.
      const zhShare = await copyShareLink(page);
      assert.equal(zhShare, `${baseUrl}#/dev/demo?lang=zh`);
      const zhRecipient = await openFresh(zhShare);
      assert.equal(await zhRecipient.page.locator('html').getAttribute('lang'), 'zh-CN');
      assert.match(await zhRecipient.page.locator('h1').innerText(), /@demo/);
      assert.match(await zhRecipient.page.locator('main').innerText(), /Demo User/);
      await zhRecipient.context.close();

      // EN query param: share link keeps EN, base path and login without copying unrelated query/hash params.
      await page.goto(`${baseUrl}?lang=en&token=secret&utm_source=history#/dev/demo?foo=bar&token=leak`, {
        waitUntil: 'networkidle',
      });
      await page.waitForSelector('.dev-profile-card');
      assert.equal(await page.locator('html').getAttribute('lang'), 'en');
      const enShare = await copyShareLink(page);
      assert.equal(enShare, `${baseUrl}#/dev/demo?lang=en`);
      const enShareUrl = new URL(enShare);
      assert.equal(enShareUrl.search, '');
      assert.equal(enShareUrl.pathname, '/OpenRank/');
      assert.equal(enShareUrl.hash, '#/dev/demo?lang=en');
      const enRecipient = await openFresh(enShare);
      assert.equal(await enRecipient.page.locator('html').getAttribute('lang'), 'en');
      assert.match(await enRecipient.page.locator('h1').innerText(), /@demo/);
      assert.match(await enRecipient.page.locator('main').innerText(), /Demo User/);
      await enRecipient.context.close();

      // English static prefix keeps /OpenRank/en/ in the copied URL and opens EN in a fresh context.
      await page.goto(`${baseUrl}en/#/dev/demo`, { waitUntil: 'networkidle' });
      await page.waitForSelector('.dev-profile-card');
      assert.equal(await page.locator('html').getAttribute('lang'), 'en');
      const prefixShare = await copyShareLink(page);
      assert.equal(prefixShare, `${baseUrl}en/#/dev/demo?lang=en`);
      const prefixRecipient = await openFresh(prefixShare);
      assert.equal(await prefixRecipient.page.locator('html').getAttribute('lang'), 'en');
      assert.match(await prefixRecipient.page.locator('h1').innerText(), /@demo/);
      assert.match(await prefixRecipient.page.locator('main').innerText(), /Demo User/);
      await prefixRecipient.context.close();

      // Nested localized subpath preserves pathname; switching language pins zh in the share link.
      await page.goto(`${baseUrl}en/repo/astral-sh/uv/#/dev/demo`, { waitUntil: 'networkidle' });
      await page.waitForSelector('.dev-profile-card');
      assert.equal(await page.locator('html').getAttribute('lang'), 'en');
      const subpathShare = await copyShareLink(page);
      assert.equal(subpathShare, `${baseUrl}en/repo/astral-sh/uv/#/dev/demo?lang=en`);
      const subpathRecipient = await openFresh(subpathShare);
      assert.equal(await subpathRecipient.page.locator('html').getAttribute('lang'), 'en');
      assert.match(await subpathRecipient.page.locator('h1').innerText(), /@demo/);
      await subpathRecipient.context.close();
      await page.click('.lang-switch a:has-text("中文")');
      assert.equal(await page.locator('html').getAttribute('lang'), 'zh-CN');
      const subpathZhShare = await copyShareLink(page);
      assert.equal(subpathZhShare, `${baseUrl}en/repo/astral-sh/uv/#/dev/demo?lang=zh`);
      const subpathZhRecipient = await openFresh(subpathZhShare);
      assert.equal(await subpathZhRecipient.page.locator('html').getAttribute('lang'), 'zh-CN');
      assert.match(await subpathZhRecipient.page.locator('h1').innerText(), /@demo/);
      await subpathZhRecipient.context.close();

      // Legacy old link without lang still opens the Chinese developer profile in a clean context.
      const legacy = await newPage();
      await installGithubMocks(legacy.context);
      await legacy.page.goto(`${baseUrl}#/dev/demo`, { waitUntil: 'networkidle' });
      await legacy.page.waitForSelector('.dev-profile-card');
      assert.equal(await legacy.page.locator('html').getAttribute('lang'), 'zh-CN');
      assert.match(await legacy.page.locator('h1').innerText(), /@demo/);
      assert.match(await legacy.page.locator('main').innerText(), /Demo User/);
      await legacy.context.close();

      await context.close();
      pass('developer page regression (mocked GitHub API): renders profile, repo links use static paths, page noindex, language switch reuses data, share links keep language/base path/login');
    }

    // ---------------------------------------------------------------------
    // 5) Localized static pages keep their language across legacy hash routes
    // ---------------------------------------------------------------------
    {
      const { context, page } = await newPage();
      const localErrors = [];
      page.on('pageerror', (error) => localErrors.push(`pageerror: ${error.message}`));
      page.on('response', (response) => {
        if (response.url().startsWith(localOrigin) && response.status() >= 400) {
          localErrors.push(`${response.status()} ${response.url()}`);
        }
      });

      // Clean browser from /OpenRank/en/: hash navigation must not fall back to zh.
      await page.goto(`${baseUrl}en/`, { waitUntil: 'networkidle' });
      await page.waitForSelector('.repo-card');
      assert.equal(await page.locator('html').getAttribute('lang'), 'en');
      assert.equal(await page.evaluate(() => localStorage.getItem('openrank:lang')), null);

      // Home live check submits into a legacy repo hash route without dropping EN.
      await page.fill('#live-repo-input', 'astral-sh/uv');
      await page.click('.live-check-form button[type="submit"]');
      await page.waitForURL(`${baseUrl}en/#/repo/astral-sh/uv`);
      await page.waitForSelector('h1.detail-title');
      assert.equal(await page.locator('html').getAttribute('lang'), 'en');
      await page.goBack();
      await page.waitForURL(`${baseUrl}en/`);
      assert.equal(await page.locator('html').getAttribute('lang'), 'en');

      await page.click('nav a[href="#/dev"]');
      await page.waitForURL(`${baseUrl}en/#/dev`);
      assert.equal(await page.locator('html').getAttribute('lang'), 'en');
      assert.match(await page.locator('h1').innerText(), /Developer Profile/);
      await page.goBack();
      await page.waitForURL(`${baseUrl}en/`);
      assert.equal(await page.locator('html').getAttribute('lang'), 'en');
      await page.goForward();
      await page.waitForURL(`${baseUrl}en/#/dev`);
      assert.equal(await page.locator('html').getAttribute('lang'), 'en');

      // Localized repo page -> compare hash route keeps EN, and a real language switch persists across hash navigation.
      await page.goto(`${baseUrl}en/repo/astral-sh/uv/`, { waitUntil: 'networkidle' });
      assert.equal(await page.locator('html').getAttribute('lang'), 'en');
      await page.click('nav a[href="#/compare"]');
      await page.waitForURL(`${baseUrl}en/repo/astral-sh/uv/#/compare`);
      assert.equal(await page.locator('html').getAttribute('lang'), 'en');
      await page.evaluate(() => window.history.replaceState({ keep: 'state' }, ''));
      await page.click('.lang-switch a:has-text("中文")');
      assert.equal(await page.locator('html').getAttribute('lang'), 'zh-CN');
      assert.equal(await page.evaluate(() => localStorage.getItem('openrank:lang')), 'zh');
      assert.deepEqual(await page.evaluate(() => window.history.state), { keep: 'state' });
      await page.reload({ waitUntil: 'networkidle' });
      assert.equal(await page.locator('html').getAttribute('lang'), 'zh-CN');
      assert.match(page.url(), /#\/compare\?lang=zh$/);
      await page.click('nav a[href="#/dev"]');
      await page.waitForURL(`${baseUrl}en/repo/astral-sh/uv/#/dev`);
      assert.equal(await page.locator('html').getAttribute('lang'), 'zh-CN');
      await page.goBack();
      await page.waitForURL(`${baseUrl}en/repo/astral-sh/uv/#/compare?lang=zh`);
      assert.equal(await page.locator('html').getAttribute('lang'), 'zh-CN');
      await page.goForward();
      await page.waitForURL(`${baseUrl}en/repo/astral-sh/uv/#/dev`);
      assert.equal(await page.locator('html').getAttribute('lang'), 'zh-CN');

      // Explicit hash locale wins over localized path and stored preference.
      await page.evaluate(() => localStorage.setItem('openrank:lang', 'en'));
      await page.goto(`${baseUrl}en/#/compare?repos=astral-sh/uv,rails/rails&lang=zh`, {
        waitUntil: 'networkidle',
      });
      await page.waitForSelector('.compare-table');
      assert.equal(await page.locator('html').getAttribute('lang'), 'zh-CN');

      // Switching on a localized hash route adds lang without dropping existing hash params.
      await page.goto(`${baseUrl}en/#/compare?repos=astral-sh/uv,rails/rails`, {
        waitUntil: 'networkidle',
      });
      await page.waitForSelector('.compare-table');
      await page.click('.lang-switch a:has-text("中文")');
      assert.equal(await page.locator('html').getAttribute('lang'), 'zh-CN');
      assert.match(page.url(), /#\/compare\?repos=[^&]+&lang=zh$/);
      await page.reload({ waitUntil: 'networkidle' });
      await page.waitForSelector('.compare-table');
      assert.equal(await page.locator('html').getAttribute('lang'), 'zh-CN');
      assert.match(await page.locator('main').innerText(), /astral-sh\/uv/);

      // Explicit query locale wins over localized path, hash locale and stored preference; switching updates it.
      await page.evaluate(() => localStorage.setItem('openrank:lang', 'zh'));
      await page.goto(`${baseUrl}repo/astral-sh/uv/?lang=en#/dev?lang=zh`, {
        waitUntil: 'networkidle',
      });
      assert.equal(await page.locator('html').getAttribute('lang'), 'en');
      assert.match(await page.locator('h1').innerText(), /Developer Profile/);
      await page.click('.lang-switch a:has-text("中文")');
      assert.equal(await page.locator('html').getAttribute('lang'), 'zh-CN');
      assert.match(page.url(), /\?lang=zh#/);
      await page.click('nav a[href="#/compare"]');
      await page.waitForURL(`${baseUrl}repo/astral-sh/uv/?lang=zh#/compare`);
      assert.equal(await page.locator('html').getAttribute('lang'), 'zh-CN');

      // ZH localized static path wins over stored EN preference and stays ZH through hash navigation.
      await page.evaluate(() => localStorage.setItem('openrank:lang', 'en'));
      await page.goto(`${baseUrl}repo/astral-sh/uv/`, { waitUntil: 'networkidle' });
      assert.equal(await page.locator('html').getAttribute('lang'), 'zh-CN');
      await page.click('nav a[href="#/compare"]');
      await page.waitForURL(`${baseUrl}repo/astral-sh/uv/#/compare`);
      assert.equal(await page.locator('html').getAttribute('lang'), 'zh-CN');
      await page.click('.lang-switch a:has-text("EN")');
      assert.equal(await page.locator('html').getAttribute('lang'), 'en');
      await page.reload({ waitUntil: 'networkidle' });
      assert.equal(await page.locator('html').getAttribute('lang'), 'en');
      assert.match(page.url(), /#\/compare\?lang=en$/);

      // Legacy root hash bookmark falls back to the stored language preference.
      await page.evaluate(() => localStorage.setItem('openrank:lang', 'en'));
      await page.goto(`${baseUrl}#/dev`, { waitUntil: 'networkidle' });
      assert.equal(await page.locator('html').getAttribute('lang'), 'en');
      assert.match(await page.locator('h1').innerText(), /Developer Profile/);

      assert.deepEqual(localErrors, [], `unexpected local errors: ${localErrors.join('\n')}`);
      await context.close();
      pass('localized static pages keep EN/ZH across legacy hash routes; explicit locale, switch, history and storage fallback');
    }

    // ---------------------------------------------------------------------
    // 6) Keyboard-accessible local user data import in ZH and EN
    // ---------------------------------------------------------------------
    {
      const validPayload = {
        version: 1,
        exportedAt: '2026-12-30T00:00:00.000Z',
        favorites: ['example/synthetic-demo'],
        notes: { 'example/synthetic-demo': 'synthetic note' },
        compare: [],
        actionPlan: {},
      };
      const validFile = {
        name: 'synthetic-user-data.json',
        mimeType: 'application/json',
        buffer: Buffer.from(JSON.stringify(validPayload)),
      };
      const invalidFile = {
        name: 'synthetic-invalid.json',
        mimeType: 'application/json',
        buffer: Buffer.from('{"version": 1, "favorites": [', 'utf8'),
      };
      const cases = [
        {
          path: '',
          expectedLang: 'zh-CN',
          expectedName: '导入数据',
          imported: '已导入本机用户数据（合并）。',
          invalid: '导入失败：不是合法的 JSON 文件',
        },
        {
          path: 'en/',
          expectedLang: 'en',
          expectedName: 'Import data',
          imported: 'Imported local user data (Merge).',
          invalid: 'Import failed: Not valid JSON',
        },
      ];
      for (const item of cases) {
        const { context, page } = await newPage();
        try {
          let chooserCount = 0;
          // Register before navigation so Playwright's file-chooser interception is ready before the first key press.
          page.on('filechooser', () => {
            chooserCount += 1;
          });
          await page.goto(`${baseUrl}${item.path}`, { waitUntil: 'networkidle' });
          await page.waitForSelector('.repo-card');
          assert.equal(await page.locator('html').getAttribute('lang'), item.expectedLang);
          const input = page.locator('input[type="file"]');
          assert.equal(await input.count(), 1);
          const label = page.locator('.user-data-import');
          assert.equal((await label.innerText()).trim(), item.expectedName);
          assert.equal(await page.getByLabel(item.expectedName).count(), 1);
          assert.equal(await input.getAttribute('aria-label'), item.expectedName);

          let reached = false;
          for (let i = 0; i < 200; i++) {
            await page.keyboard.press('Tab');
            if (await input.evaluate((el) => el === document.activeElement)) {
              reached = true;
              break;
            }
          }
          assert.ok(reached, `${item.expectedLang}: import control reachable by Tab`);
          const focusStyle = await label.evaluate((el) => {
            const style = getComputedStyle(el);
            const rect = el.getBoundingClientRect();
            return {
              outlineStyle: style.outlineStyle,
              outlineWidth: parseFloat(style.outlineWidth),
              width: rect.width,
              height: rect.height,
            };
          });
          assert.notEqual(focusStyle.outlineStyle, 'none');
          assert.ok(focusStyle.outlineWidth >= 2, `${item.expectedLang}: visible focus outline`);
          assert.ok(focusStyle.width > 0 && focusStyle.height > 0);

          const notice = page.locator('section.controls .compare-notice');

          // Enter opens the chooser exactly once; cancelling leaves data untouched.
          let chooserPromise = page.waitForEvent('filechooser');
          await page.keyboard.press('Enter');
          let chooser = await chooserPromise;
          await page.waitForTimeout(150);
          assert.equal(chooserCount, 1);
          await chooser.setFiles([]);
          await page.waitForTimeout(150);
          assert.equal(chooserCount, 1);
          assert.equal(await notice.count(), 0);
          assert.ok(await input.evaluate((el) => el === document.activeElement));

          // Space reopens after cancel and imports a synthetic valid payload.
          chooserPromise = page.waitForEvent('filechooser');
          await page.keyboard.press('Space');
          chooser = await chooserPromise;
          await page.waitForTimeout(150);
          assert.equal(chooserCount, 2);
          await chooser.setFiles(validFile);
          await page.waitForFunction(
            (text) =>
              document.querySelector('section.controls .compare-notice')?.textContent?.includes(text) ?? false,
            item.imported,
          );
          assert.equal(await notice.innerText(), item.imported);
          assert.equal(chooserCount, 2);
          assert.deepEqual(
            await page.evaluate(() => JSON.parse(localStorage.getItem('openrank:favorites') || '[]')),
            ['example/synthetic-demo'],
          );
          assert.equal(
            await page.evaluate(() => JSON.parse(localStorage.getItem('openrank:notes') || '{}')['example/synthetic-demo']),
            'synthetic note',
          );

          // Enter opens again and an invalid file shows the existing localized validation error.
          chooserPromise = page.waitForEvent('filechooser');
          await page.keyboard.press('Enter');
          chooser = await chooserPromise;
          await page.waitForTimeout(150);
          assert.equal(chooserCount, 3);
          await chooser.setFiles(invalidFile);
          await page.waitForFunction(
            (text) =>
              document.querySelector('section.controls .compare-notice')?.textContent?.includes(text) ?? false,
            item.invalid,
          );
          assert.equal(await notice.innerText(), item.invalid);
          assert.deepEqual(
            await page.evaluate(() => JSON.parse(localStorage.getItem('openrank:favorites') || '[]')),
            ['example/synthetic-demo'],
          );

          // Mouse activation on the visible label still opens the same native chooser once.
          const mouseChooserPromise = page.waitForEvent('filechooser');
          await label.click();
          const mouseChooser = await mouseChooserPromise;
          await page.waitForTimeout(150);
          assert.equal(chooserCount, 4);
          await mouseChooser.setFiles([]);
        } finally {
          await context.close();
        }
      }
      pass('local data import: Tab focus, visible focus, localized name, Enter/Space, cancel/reselect, valid import and invalid warning (ZH/EN)');
    }

    // ---------------------------------------------------------------------
    // 7) Compare navigation: language-preserving share links and return flows
    // ---------------------------------------------------------------------
    {
      const { context, page } = await newPage();
      await context.grantPermissions(['clipboard-read', 'clipboard-write'], { origin: localOrigin });
      const localErrors = [];
      page.on('pageerror', (error) => localErrors.push(`pageerror: ${error.message}`));
      page.on('response', (response) => {
        if (response.url().startsWith(localOrigin) && response.status() >= 400) {
          localErrors.push(`${response.status()} ${response.url()}`);
        }
      });
      const compareReposFromUrl = (url) => {
        const hash = url.startsWith('#') ? url : new URL(url).hash;
        const query = hash.includes('?') ? hash.slice(hash.indexOf('?') + 1) : '';
        return (new URLSearchParams(query).get('repos') ?? '')
          .split(',')
          .filter(Boolean)
          .map((name) => decodeURIComponent(name));
      };

      // List selection in EN -> compare -> detail -> go compare keeps both repos.
      await page.goto(`${baseUrl}en/`, { waitUntil: 'networkidle' });
      await page.waitForSelector('.repo-card');
      const compareBoxes = page.locator('.repo-card input[type="checkbox"]');
      await compareBoxes.nth(0).check();
      await compareBoxes.nth(1).check();
      const selected = await page.locator('.compare-chip a').allInnerTexts();
      assert.equal(selected.length, 2);
      await page.click('.compare-go');
      await page.waitForSelector('.compare-table');
      assert.equal(await page.locator('html').getAttribute('lang'), 'en');
      assert.match(page.url(), /\/OpenRank\/en\/#\/compare\?repos=/);
      const enShare = (await page.locator('.share-link').innerText()).trim();
      const enShareUrl = new URL(enShare);
      assert.equal(enShareUrl.pathname, '/OpenRank/en/');
      assert.equal(new URLSearchParams(enShareUrl.hash.split('?')[1]).get('lang'), 'en');
      assert.deepEqual(compareReposFromUrl(enShare), selected);
      await page.click('.compare-actions button.btn-primary');
      await page.waitForFunction(() => Boolean(document.querySelector('.compare-head .compare-notice')));
      assert.equal(await page.evaluate(() => navigator.clipboard.readText()), enShare);
      const firstRepoLink = page.locator('.compare-table thead a').first();
      const firstHref = await firstRepoLink.getAttribute('href');
      await firstRepoLink.click();
      await page.waitForSelector('h1.detail-title');
      assert.equal(new URL(page.url()).pathname, firstHref);
      assert.equal(await page.locator('html').getAttribute('lang'), 'en');
      const goCompareHref = await page.locator('.detail-topline a').nth(1).getAttribute('href');
      assert.deepEqual(compareReposFromUrl(goCompareHref), selected);
      await page.locator('.detail-topline a').nth(1).click();
      await page.waitForSelector('.compare-table');
      assert.equal(await page.locator('html').getAttribute('lang'), 'en');
      assert.deepEqual(compareReposFromUrl(page.url()), selected);

      // Fresh browser opening the EN share link keeps EN and both projects.
      const recipient = await newPage();
      await recipient.page.goto(enShare, { waitUntil: 'networkidle' });
      await recipient.page.waitForSelector('.compare-table');
      assert.equal(await recipient.page.locator('html').getAttribute('lang'), 'en');
      assert.deepEqual(
        await recipient.page.locator('.compare-table thead th a').allInnerTexts(),
        selected,
      );
      await recipient.context.close();

      // Legacy ZH compare link still works; direct compare -> detail -> browser back returns.
      const legacy = await newPage();
      await legacy.page.goto(`${baseUrl}#/compare?repos=astral-sh/uv,rails/rails`, {
        waitUntil: 'networkidle',
      });
      await legacy.page.waitForSelector('.compare-table');
      assert.equal(await legacy.page.locator('html').getAttribute('lang'), 'zh-CN');
      const zhShare = (await legacy.page.locator('.share-link').innerText()).trim();
      assert.match(zhShare, /#\/compare\?repos=astral-sh\/uv,rails\/rails&lang=zh$/);
      await legacy.page.locator('.compare-table thead a').first().click();
      await legacy.page.waitForSelector('h1.detail-title');
      await legacy.page.goBack();
      await legacy.page.waitForSelector('.compare-table');
      assert.equal(await legacy.page.locator('html').getAttribute('lang'), 'zh-CN');
      assert.deepEqual(compareReposFromUrl(legacy.page.url()), ['astral-sh/uv', 'rails/rails']);
      await legacy.context.close();

      // Localized path + switched language keeps explicit lang=zh in the share link.
      const localized = await newPage();
      await localized.page.goto(
        `${baseUrl}en/repo/astral-sh/uv/#/compare?repos=astral-sh/uv,rails/rails`,
        { waitUntil: 'networkidle' },
      );
      await localized.page.waitForSelector('.compare-table');
      assert.equal(await localized.page.locator('html').getAttribute('lang'), 'en');
      await localized.page.click('.lang-switch a:has-text("中文")');
      assert.equal(await localized.page.locator('html').getAttribute('lang'), 'zh-CN');
      const zhLocalizedShare = (await localized.page.locator('.share-link').innerText()).trim();
      assert.match(
        zhLocalizedShare,
        /\/OpenRank\/en\/repo\/astral-sh\/uv\/#\/compare\?repos=astral-sh\/uv,rails\/rails&lang=zh$/,
      );
      const localizedRecipient = await newPage();
      await localizedRecipient.page.goto(zhLocalizedShare, { waitUntil: 'networkidle' });
      await localizedRecipient.page.waitForSelector('.compare-table');
      assert.equal(await localizedRecipient.page.locator('html').getAttribute('lang'), 'zh-CN');
      await localizedRecipient.context.close();
      await localized.context.close();

      // Malformed/duplicate input is ignored; overflow keeps the first 3 projects.
      const edge = await newPage();
      await edge.page.goto(`${baseUrl}#/compare?repos=bad,,astral-sh/uv,astral-sh/uv`, {
        waitUntil: 'networkidle',
      });
      await edge.page.waitForFunction(() =>
        document.querySelector('main')?.textContent?.includes('不足 2 个'),
      );
      assert.equal(await edge.page.locator('.compare-table').count(), 0);
      assert.match(await edge.page.locator('main').innerText(), /astral-sh\/uv/);
      await edge.page.goto(
        `${baseUrl}#/compare?repos=astral-sh/uv,rails/rails,facebook/react,vitejs/vite`,
        { waitUntil: 'networkidle' },
      );
      await edge.page.waitForSelector('.compare-table');
      assert.equal(await edge.page.locator('.compare-table thead th').count(), 4);
      assert.match(await edge.page.locator('.compare-notice').first().innerText(), /vitejs\/vite/);
      await edge.context.close();

      assert.deepEqual(localErrors, [], `unexpected local errors: ${localErrors.join('\n')}`);
      await context.close();
      pass('compare navigation: language-preserving share/copy links, list/direct/back, invalid input and overflow');
    }

    // ---------------------------------------------------------------------
    // 8) Compare exit actions return to the localized home page
    // ---------------------------------------------------------------------
    {
      const { context, page } = await newPage();
      const localErrors = [];
      page.on('pageerror', (error) => localErrors.push(`pageerror: ${error.message}`));
      page.on('response', (response) => {
        if (response.url().startsWith(localOrigin) && response.status() >= 400) {
          localErrors.push(`${response.status()} ${response.url()}`);
        }
      });
      const entries = [
        {
          name: 'ZH static detail',
          pathPrefix: `${baseUrl}repo/astral-sh/uv/`,
          homePath: '/OpenRank/',
          lang: 'zh-CN',
          hashSuffix: '',
        },
        {
          name: 'EN static detail',
          pathPrefix: `${baseUrl}en/repo/astral-sh/uv/`,
          homePath: '/OpenRank/en/',
          lang: 'en',
          hashSuffix: '',
        },
        {
          name: 'ZH rankings',
          pathPrefix: `${baseUrl}rankings/`,
          homePath: '/OpenRank/',
          lang: 'zh-CN',
          hashSuffix: '',
        },
        {
          name: 'EN rankings',
          pathPrefix: `${baseUrl}en/rankings/topics/`,
          homePath: '/OpenRank/en/',
          lang: 'en',
          hashSuffix: '',
        },
        {
          name: 'ZH root',
          pathPrefix: baseUrl,
          homePath: '/OpenRank/',
          lang: 'zh-CN',
          hashSuffix: '',
        },
        {
          name: 'EN legacy share link on root',
          pathPrefix: baseUrl,
          homePath: '/OpenRank/en/',
          lang: 'en',
          hashSuffix: '&lang=en',
        },
      ];
      const compareUrlFor = (entry, repos) =>
        `${entry.pathPrefix}#/compare?repos=${repos.join(',')}${entry.hashSuffix}`;
      const waitForHome = (entry) =>
        page.waitForFunction(
          ({ path, lang }) =>
            window.location.pathname === path &&
            window.location.search === '' &&
            window.location.hash === '' &&
            document.documentElement.lang === lang &&
            document.querySelectorAll('.repo-card').length > 0,
          { path: entry.homePath, lang: entry.lang },
          { timeout: 10000 },
        );
      const resetStorage = () =>
        page.evaluate(() => {
          localStorage.removeItem('openrank:lang');
          localStorage.removeItem('openrank:compare');
        });

      for (const entry of entries) {
        for (const action of ['clear', 'remove']) {
          const targetUrl = compareUrlFor(entry, ['astral-sh/uv', 'rails/rails']);
          await page.goto(targetUrl, { waitUntil: 'networkidle' });
          await page.waitForSelector('.compare-table');
          assert.equal(await page.locator('html').getAttribute('lang'), entry.lang);
          assert.equal(await page.locator('.compare-table thead th a').count(), 2);

          if (action === 'clear') {
            await page.locator('.compare-actions button.btn:not(.btn-primary)').click();
          } else {
            await page.locator('.compare-col-actions button').first().click();
          }
          await waitForHome(entry);
          const homeUrl = new URL(page.url());
          assert.equal(homeUrl.pathname, entry.homePath, `${entry.name} ${action}: home pathname`);
          assert.equal(homeUrl.search, '', `${entry.name} ${action}: home query`);
          assert.equal(homeUrl.hash, '', `${entry.name} ${action}: home hash`);
          assert.equal(await page.locator('html').getAttribute('lang'), entry.lang);
          assert.equal(await page.locator('.compare-table').count(), 0);
          assert.equal(await page.locator('h1.detail-title').count(), 0);
          assert.ok(await page.locator('.repo-card').count() > 0);

          // Browser back/forward and refresh keep the compare/history contract.
          await page.goBack();
          await page.waitForSelector('.compare-table');
          assert.equal(page.url(), targetUrl, `${entry.name} ${action}: back to compare URL`);
          assert.equal(await page.locator('html').getAttribute('lang'), entry.lang);
          assert.equal(await page.locator('.compare-table thead th a').count(), 2);
          await page.goForward();
          await waitForHome(entry);
          assert.equal(new URL(page.url()).pathname, entry.homePath);
          await page.reload({ waitUntil: 'networkidle' });
          await page.waitForSelector('.repo-card');
          assert.equal(new URL(page.url()).pathname, entry.homePath, `${entry.name} ${action}: refresh stays home`);
          assert.equal(new URL(page.url()).hash, '');
          assert.equal(await page.locator('html').getAttribute('lang'), entry.lang);
          assert.equal(await page.locator('.compare-table').count(), 0);
          await resetStorage();
        }

        // Removing one of three repos keeps the existing compare route and pathname.
        const targetUrl = compareUrlFor(entry, ['astral-sh/uv', 'rails/rails', 'facebook/react']);
        const remainingHash = '#/compare?repos=rails/rails,facebook/react';
        await page.goto(targetUrl, { waitUntil: 'networkidle' });
        await page.waitForSelector('.compare-table');
        await page.locator('.compare-col-actions button').first().click();
        await page.waitForFunction(
          (expectedHash) => window.location.hash === expectedHash,
          remainingHash,
          { timeout: 10000 },
        );
        await page.waitForFunction(
          () => document.querySelectorAll('.compare-table thead th a').length === 2,
          null,
          { timeout: 10000 },
        );
        const remainingUrl = new URL(page.url());
        assert.equal(remainingUrl.pathname, new URL(targetUrl).pathname, `${entry.name}: remaining compare keeps pathname`);
        assert.equal(remainingUrl.hash, remainingHash);
        assert.equal(await page.locator('html').getAttribute('lang'), entry.lang);
        assert.deepEqual(await page.locator('.compare-table thead th a').allInnerTexts(), [
          'rails/rails',
          'facebook/react',
        ]);
        await resetStorage();
      }

      assert.deepEqual(localErrors, [], `unexpected local errors: ${localErrors.join('\n')}`);
      await context.close();
      pass('compare exit navigation: clear/remove-to-few returns to localized home, remaining compare stays, back/forward/refresh');
    }

    console.log(`[e2e-seo] OK ${results.length} suites passed against static /OpenRank/ hosting.`);
  } finally {
    await browser.close();
    await new Promise((resolve) => server.close(resolve));
  }
}

run().catch((error) => {
  console.error('[e2e-seo] FAILED:', error);
  process.exit(1);
});
