# SEO、静态生成与搜索引擎收录

[返回 README](../README.md)

本页说明 OpenRank 在 GitHub Pages 项目子路径 `/OpenRank/` 下的静态生成 URL、搜索元数据、排行榜、sitemap、Google 站长工具验证与可重复回归检查。所有内容均由构建时读取 `public/data/` 真实快照生成，不硬编码项目数量，数据更新后重新构建即可自动同步。

## 1. 新 URL 结构

站点规范地址为 `https://lishangye.github.io/OpenRank/`，所有可索引页面都有独立中英文 URL，可直接打开、刷新和分享，不依赖服务器 rewrite：

| 页面 | 中文 URL | 英文 URL |
| --- | --- | --- |
| 首页 | `/OpenRank/` | `/OpenRank/en/` |
| 项目体检报告 | `/OpenRank/repo/<owner>/<repo>/` | `/OpenRank/en/repo/<owner>/<repo>/` |
| 排行榜总览 | `/OpenRank/rankings/` | `/OpenRank/en/rankings/` |
| 编程语言排行榜 | `/OpenRank/rankings/languages/` | `/OpenRank/en/rankings/languages/` |
| 技术栈 / 主题排行榜 | `/OpenRank/rankings/topics/` | `/OpenRank/en/rankings/topics/` |

- **规范路径统一小写**：例如 `FreeCodeCamp/freeCodeCamp` 的规范地址为 `/OpenRank/repo/freecodecamp/freecodecamp/`。构建时先写规范小写页面，再为原始大小写生成带 `noindex` 的 meta refresh 跳转别名；写别名前检测目标是否与规范页同路径/同 inode 或在大小写不敏感文件系统上复用规范页，冲突时安全跳过而不覆盖规范页。客户端也会对大小写不敏感解析并修正 URL；规范页面的 `canonical` 始终指向小写路径且永远保持可索引。
- **路径编码与末尾斜线**：路径段使用 `encodeURIComponent` 安全编码；规范 URL 以 `/` 结尾。静态宿主对目录无末尾斜线会自动重定向；客户端也接受并规范化。
- **静态资源基址**：`vite.config.ts` 使用绝对 `base: '/OpenRank/'`（可用环境变量 `OPENRANK_BASE_PATH` 覆盖），因此嵌套路径和 404 页面都能正确加载 `/OpenRank/assets/`。
- **404 与非首页直接打开**：`dist/404.html` 为 `noindex` 页面，保留无 JS 可读的返回链接并引导 SPA 处理未收录仓库/大小写/旧链接；不依赖服务器 fallback rewrite。
- **首包 HTML**：首页、每个项目页和排行榜页在构建时由 React SSR 生成完整首包，包含页面独有 H1、摘要、真实可见指标、数据日期、来源、相关项目/全部项目目录的 `<a href>` 内链；首页目录可无 JS 遍历全部项目。客户端先加载数据再渲染交互层，静态首包在加载期间保持显示，不闪回首页。
- **交互兼容**：保留现有搜索、筛选、排序、关注、对比篮、笔记、行动项、Markdown 导出等交互；语言切换渲染为指向同一内容另一语言规范页的真实 `<a href>` 链接（保留原 `lang-switch` / `lang-btn` 视觉、键盘聚焦与 Enter 激活，客户端拦截后用 SPA 切换），因此无 JS 也能从任一首页或页面跳转到另一语言并遍历全部项目；路径页同步切换 URL，语言路径优先于 `localStorage` 记忆，支持浏览器前进后退与刷新。
- **旧链接兼容**：`#/repo/<owner>/<repo>`、`#/dev`、`#/dev/<username>`、`#/compare?repos=...` 及已有分享链接继续可用；这些 hash 页面与未收录仓库的即时体检页不生成静态索引页，客户端设置为 `noindex`。
- **不索引的页面**：任意开发者用户名 `#/dev/<username>`、临时即时体检、对比参数页、个人收藏/笔记/对比状态（仅存 localStorage）、404 与别名跳转页、任意查询参数；查询参数不会生成新静态页，canonical 会去掉参数。

## 2. 页面元数据与结构化数据

每个规范可索引页面在首包 `<head>` 中生成：

- 独立本地化的 `<title>` 与 `<meta name="description">`（英文页面标题/描述不含中文；包含项目名、真实健康分/指标、数据日期等）；
- 完整 HTTPS 自引用 `<link rel="canonical">`，以及双向 `hreflang="zh-CN"` / `hreflang="en"` / `hreflang="x-default"`（`x-default` 指向中文规范页）；
- `og:site_name`、`og:type`、`og:title`、`og:description`、`og:url`、`og:image`、`og:locale`、`og:locale:alternate` 与 `twitter:card/title/description/image`；
- 正确的 `<html lang>`（中文 `zh-CN`，英文 `en`）；
- `<meta name="robots" content="index, follow, max-image-preview:large">`（非索引页为 `noindex, follow`）；
- `<link rel="sitemap" type="application/xml" href="https://lishangye.github.io/OpenRank/sitemap.xml">`；
- JSON-LD：项目页使用 `SoftwareSourceCode` + `BreadcrumbList` + 相关项目 `ItemList`；首页使用 `WebSite` + 健康分领先 `ItemList`；排行榜使用 `BreadcrumbList` + 代表项目 `ItemList`。所有 JSON-LD 与 meta 属性均对来自仓库描述/Topics 等外部文本做安全编码/转义，防止注入。

Google 站长工具 URL 前缀验证标记已原样加入根首页首包 `<head>`（`dist/index.html`），仅出现一次，不靠 JS 注入，也不在其他页面重复：

```html
<meta name="google-site-verification" content="q9ZkT_xg0zZU3UCrrKjbzyX3u7rY1iwdKWDSkHEiiFw" />
```

未添加任何其他验证标记或统计脚本。发布后由维护者在 Google Search Console 对“URL 前缀 `https://lishangye.github.io/OpenRank/`”执行验证并提交 sitemap。

## 3. 语言与技术栈/主题排行榜

- `/rankings/`：总览、排名方法、样本数、更新时间、数据来源、健康分领先项目，以及语言/主题排行榜入口。
- `/rankings/languages/`：按当前目录中该语言的项目数量降序 → 可评分项目平均健康分降序 → Stars 总数降序 → 语言名称升序；展示项目数、可评分数、平均健康分、Stars 总数与代表项目链接。
- `/rankings/topics/`：按 Topics 覆盖项目数降序 → 平均健康分降序 → Stars 总数降序 → 主题名称升序；仅展示至少 2 个目录项目使用的主题，避免单项目长尾噪声。若数据中不存在任何可用语言/主题，构建会失败而不是生成空榜。
- 样本与更新时间均从当前 `public/data/index.json` 与 `meta.json` 实时计算，页面正文可见；排名方法在页面和 JSON-LD 中说明，不使用虚构评分。

## 4. Sitemap 与 robots.txt 说明

- 构建输出 `dist/sitemap.xml`，发布后地址为 **<https://lishangye.github.io/OpenRank/sitemap.xml>**；覆盖所有规范可索引 URL（当前快照：首页 2 + 排行榜 6 + 每个项目中英文 524 = **532 条**），按 URL 去重，包含 `lastmod`（取 `meta.json` 的 `generatedAt`）、每条的 `zh-CN` / `en` / `x-default` 互指 `hreflang`；`lastmod` 仅在 `meta.json` 的 `generatedAt` 是有效时间时输出，缺失/无效时省略该标签而不是生成 1970-01-01。
- **GitHub Pages 子项目无法控制域根 `robots.txt`**：爬虫只读取源站根 `https://lishangye.github.io/robots.txt`，它不属于本仓库；本仓库不会生成或依赖 `/OpenRank/robots.txt`，也不会触碰其它仓库。`dist/robots.txt` 被验证脚本明确禁止生成。
- 站点地图发现方式：所有规范页面 `<head>` 内 `<link rel="sitemap">` 指向上述 sitemap，并在页脚提供可见的“站点地图/Sitemap”链接；发布后在 Search Console 提交该 sitemap。若需要调整域根 `robots.txt` 的 `Sitemap:` 行，须由拥有用户站点仓库权限的维护者另行处理，本次未涉及。
- 验证脚本会拒绝 sitemap 缺失、重复、遗漏、互指不一致；有可靠更新时间时要求 `lastmod` 与之匹配，无可靠时间时要求省略而不是伪造时间。

## 5. 可重复执行的验证方法

```bash
npm ci
npm run typecheck
npm run lint
npm test
npm run build          # vite build + 静态预渲染 + SEO 回归检查
npm run seo:verify     # 可单独重跑构建产物 SEO 回归检查
npm run test:e2e       # Playwright 浏览器回归（需要可用 Chromium）
```

- `npm run build` 依次执行：`vite build` → `node --import tsx scripts/prerender-seo.mjs` → `node scripts/verify-seo.mjs`。其中 `scripts/verify-seo.mjs` 会遍历全部生成的规范页面，检查：首包 H1/正文/数据日期/来源、本地化 title/description 去重、`html lang`、自引用 canonical、双向 hreflang + x-default、OG/Twitter、JSON-LD 解析与类型/URL 有效性、每页含可爬取的另一语言切换链接、所有站内静态 `<a href>`/资源路径无坏链、无 JS 从中英文两个首页 BFS 均可达全部规范页、sitemap 完整性/去重/lastmod、别名页 `noindex` 且不覆盖规范页、404 `noindex`、根首页验证标记恰好一次、`dist/robots.txt` 不存在，以及输出体积低于 GitHub Pages 限制。
- `npm run test:e2e` 使用 `scripts/e2e-seo.mjs` 在本地启动模拟 GitHub Pages 的静态服务器（仅挂载 `/OpenRank/`、目录末尾斜线 301、缺失路径返回 404.html，无 rewrite），用 Playwright 验证：无 JS 访问、静态首包加载不闪回、首页/项目/排行榜、旧 hash 路由、分享/刷新、语言切换与 URL 优先、前进后退、对比选型、开发者页面（模拟 GitHub API）、静态资源基址和 390px 宽度无横向溢出。若本机没有 Playwright 浏览器，可运行 `npx playwright install chromium`，或通过 `PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH` 指定系统 Chrome/Chromium。
- 当前快照实测（Node 22，262 个项目）：规范页面 532、原始大小写跳转别名 108（大小写不敏感文件系统上检测到目标复用会安全跳过并按跳过数量记录）、sitemap 532 条、总文件约 1171；`dist` 约 26.5 MiB，最大 HTML 约 137 KB（`en/index.html`，140,705 bytes），JS 约 620 KB、CSS 约 49 KB、sitemap 约 273 KB；预渲染约 47 秒，完整构建（含验证）约 54 秒。远低于 GitHub Pages 约 1 GiB 站点与 100 MiB 单文件限制。
- 技术可索引性（静态 200 HTML、可爬内链、canonical/hreflang/JSON-LD、sitemap、无 noindex）不等于实际收录：实际 Google 收录取决于验证、sitemap 提交、抓取周期与内容质量。发布后请在 Search Console 检查“已编入索引”状态；不要在未验证前宣称已收录。

## 6. 回滚方法

本改动只涉及仓库源码、测试和文档，不改变数据管线、域名、DNS、Pages 设置或线上数据：

1. 若需要整体回滚：在 `main` 上 revert 本次 PR 合并提交并推送（或通过 GitHub Revert 按钮创建回滚 PR），Pages 工作流会按原逻辑重新构建并部署旧的仅 hash 静态站点；`dist/` 为构建产物且被 gitignore，无需清理已部署文件。
2. 若仅需临时撤回发布：在 GitHub Actions 中重新运行上一次成功的主分支 Pages 构建/重跑上一版本工作流（需要 `pages: write` 权限），不修改设置或数据。
3. 回滚后旧 `#/repo`、`#/dev`、`#/compare` 链接仍可用；本改动未引入数据库迁移或外部配置。若只移除验证 meta，删除 `index.html` 中对应一行并重新构建即可；不要触碰其它仓库或域根 `robots.txt`。
