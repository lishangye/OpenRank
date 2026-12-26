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
npm run build      # 构建静态站点到 dist/
npm run preview    # 本地预览 dist/（默认 4173）
npm run sync       # 真实网络同步：GitHub 元数据/实时信号 + OpenDigger 多指标 + 预测，生成 repos/meta/insights
npm run summarize -- --limit 10   # 可选：使用 LLM 生成/升级点评（无 Key 时规则回退）
```

`npm run sync` 的完整行为、环境变量（`GITHUB_TOKEN`、`LLM_*`）与数据限制见[数据来源、同步与限制](data-pipeline.md)。前端运行时不需要也不读取任何密钥。

## 部署（GitHub Pages）

- 站点地址：<https://lishangye.github.io/OpenRank/>；Pages 使用 **GitHub Actions** 构建。
- 工作流 `.github/workflows/pages.yml`：推送到 `main`（相关文件变化）、每日 `22:00 UTC` 定时同步、手动 `workflow_dispatch`；
  - `npm ci` → `npm run sync`（内置 `GITHUB_TOKEN`）→ 若配置 LLM secrets 则 `npm run summarize -- --limit 30` → `npm run build` → `configure-pages` → `upload-pages-artifact`（`dist`）→ `deploy-pages`；
  - 权限：`contents: read`、`pages: write`、`id-token: write`；并发组 `pages`。
- CI `.github/workflows/ci.yml`：PR / push 到 `main` 时运行 `npm ci`、`npm run typecheck`、`npm run lint`、`npm test`、`npm run build`，不需要 secrets 或网络数据请求。
- Vite 使用相对 `base: './'`，可部署在 `/OpenRank/`、自定义域名或任意静态托管；hash 路由无需 rewrite。
- 其他静态托管：构建命令 `npm run build`，输出目录 `dist`；可直接使用已提交的 `public/data/` 快照。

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
