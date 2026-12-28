# 本地开发、脚本与部署

[返回 README](../README.md)

## 本地开发与脚本

要求：Node.js 22+（无需 MySQL / Redis）。

```bash
npm ci
npm run dev        # http://localhost:5173
```

其他命令：

```bash
npm run typecheck  # TypeScript 类型检查（src + tests）
npm run lint       # ESLint 代码检查
npm test           # 前端纯逻辑（tsx）+ 脚本/健康模型/领域/洞察/数据校验（node --test）
npm run build      # vite build + 静态预渲染（中英文首页/项目/排行榜/404/sitemap）+ SEO 回归检查
npm run seo:verify # 单独重跑构建产物的 SEO 回归检查
npm run test:e2e   # Playwright 浏览器回归（静态 /OpenRank/ 托管模拟；需要 Chromium）
npm run preview    # 本地预览 dist/（默认 4173）
npm run sync       # 真实网络同步：GitHub 元数据/实时信号 + OpenDigger 多指标 + 预测，生成 repos/meta/insights
npm run summarize -- --limit 10   # 可选：使用 LLM 生成/升级点评（无 Key 时规则回退）
```

`npm run sync` 的完整行为、环境变量（`GITHUB_TOKEN`、`LLM_*`）与数据限制见[数据来源、同步与限制](data-pipeline.md)。前端运行时不需要也不读取任何密钥。

## 部署（GitHub Pages）

- 站点地址：<https://lishangye.github.io/OpenRank/>；Pages 使用 **GitHub Actions** 构建。
- 工作流 `.github/workflows/pages.yml`：推送到 `main`（相关文件变化）、每日 `22:00 UTC` 定时同步、手动 `workflow_dispatch`；
  - `npm ci` → `npm run sync`（内置 `GITHUB_TOKEN`）→ 若配置 LLM secrets 则 `npm run summarize -- --limit 30` → `npm run build`（含静态预渲染与 SEO 回归检查）→ `configure-pages` → `upload-pages-artifact`（`dist`）→ `deploy-pages`；
  - 权限：`contents: read`、`pages: write`、`id-token: write`；并发组 `pages`。
- CI `.github/workflows/ci.yml`：PR / push 到 `main` 时运行 `npm ci`、`npm run typecheck`、`npm run lint`、`npm test`、`npm run build`，不需要 secrets 或网络数据请求；`build` 会一并执行静态预渲染与 SEO 回归检查。
- Vite 使用绝对 `base: '/OpenRank/'`（可用 `OPENRANK_BASE_PATH` 覆盖），适配 GitHub Pages 项目子路径及嵌套静态页；路径路由直接对应 `dist/` 目录中的独立 `index.html`，不依赖服务器 rewrite；旧 `#/repo`、`#/dev`、`#/compare` 路由继续兼容。静态生成、sitemap、搜索元数据、验证标记、回滚与检查细节见 [SEO 与静态生成](seo.md)。
- 构建产物包含：各项目中英文独立页面、中英文首页、语言/主题排行榜、无 JS 可遍历的全部项目目录、`404.html`、`sitemap.xml`、原始大小写 `noindex` 跳转别名；`dist/robots.txt` 不生成（域根 `robots.txt` 属于用户站点仓库，子目录无法控制）。当前快照约 532 个规范页面、26.5 MiB、预渲染约 45 秒，远低于 Pages 限制。
- Google 站长工具验证标记位于 `index.html` 及构建产物根首页 `<head>`，发布后由维护者在 Search Console 验证 URL 前缀并提交 `https://lishangye.github.io/OpenRank/sitemap.xml`。
- 其他静态托管：构建命令 `npm run build`，输出目录 `dist`；可直接使用已提交的 `public/data/` 快照；需要将 `dist` 挂载到 `/OpenRank/` 或相应调整 `OPENRANK_BASE_PATH` 与 canonical 域名配置。

## 提交前检查

在本地至少运行并通过：

```bash
npm ci
npm run typecheck
npm run lint
npm test
npm run build
```

参与方式、提交规范与 Issue 模板见[贡献指南](../CONTRIBUTING.md)。
