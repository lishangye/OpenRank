# 贡献指南 / Contributing

感谢你愿意改进 OpenRank！本项目是纯前端静态站点（React 19 + Vite + TypeScript），所有公开数据由 Node 22 脚本离线生成到 `public/data/`，无后端、无数据库、无登录。提交贡献前请先阅读本指南与 [行为准则](CODE_OF_CONDUCT.md)。

## 本地环境 / Local Setup

要求 Node.js 22+（CI 使用 Node 22），无需 MySQL / Redis。

```bash
npm ci
npm run dev
```

常用检查命令：

| 命令 | 说明 |
| --- | --- |
| `npm run typecheck` | TypeScript 类型检查（`src` + `tests`） |
| `npm run lint` | ESLint 代码检查 |
| `npm test` | 前端纯逻辑（`tsx --test`）+ 脚本/模型/数据校验（`node --test`） |
| `npm run build` | 构建静态站点到 `dist/`（Vite 构建 + 静态预渲染 + SEO 回归检查） |
| `npm run seo:verify` | 对 `dist/` 重跑 SEO 回归检查（页面元数据、链接、sitemap、无 JS 可达） |
| `npm run test:e2e` | Playwright 浏览器回归（需 Chromium；可用 `PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH`） |
| `npm run preview` | 本地预览 `dist/`（默认 4173） |
| `npm run sync` | 真实网络同步 GitHub 元数据/实时信号 + OpenDigger 多指标 + 预测，生成 `public/data/index.json` + `public/data/repos/*.json` 分片、`meta.json`、`insights.json` |
| `npm run summarize -- --limit 10` | 可选：调用 OpenAI 兼容接口生成/升级点评；无密钥时回退规则文案 |

`npm run sync` 的行为、环境变量与数据限制见 [docs/data-pipeline.md](docs/data-pipeline.md)。日常改前端或文档不需要运行 `sync`；CI 也不访问网络或要求 secrets。

## 提交规范 / Commit & PR Conventions

- **分支**：从 `main` 创建短分支，例如 `fix/compare-basket`、`docs/community-files`。
- **提交信息**：使用简洁的约定式前缀，如 `feat:`、`fix:`、`docs:`、`test:`、`chore:`、`refactor:`，说明改了什么与为什么；避免混入无关格式化或生成物。
- **PR**：填写 [Pull Request 模板](.github/PULL_REQUEST_TEMPLATE.md)，说明变更摘要、类型、已运行的检查（`typecheck`、`lint`、`test`、`build`）、UI 变更截图与 checklist；关联相关 Issue。
- **范围**：保持现有功能与数据口径不变，避免无关重构；新增/修改模型、预测、匹配或同步逻辑时同步更新 `docs/` 与测试。
- **CI 要求**：`.github/workflows/ci.yml` 会在 PR 上运行 `npm ci`、`npm run typecheck`、`npm run lint`、`npm test`、`npm run build`，全部通过才可合并；`pages.yml` 在 `main` 上构建并部署 GitHub Pages。
- **UI 变更**：请用本地 `npm run dev` 或 `npm run preview` 验证首页、详情、对比与 `#/dev` 等受影响路由，并在 PR 附截图（注意隐藏个人 Token/隐私）。
- **依赖**：非必要不新增依赖；如确需新增，说明理由并确保 lockfile 一致。

## 如何贡献 / How to Contribute

- **推荐仓库 / 求体检**：使用 [仓库请求模板](.github/ISSUE_TEMPLATE/repo_request.md)。维护者会按需把仓库加入 `scripts/curated-repos.json` 或 `scripts/sources.json` 的 `manualRepos`，下一次同步生效。
- **报告 Bug**：使用 [Bug 报告模板](.github/ISSUE_TEMPLATE/bug_report.md)，附路由/URL、浏览器、复现步骤、期望与实际结果、数据快照时间；如涉及数据异常请说明仓库名。
- **功能建议**：使用 [功能请求模板](.github/ISSUE_TEMPLATE/feature_request.md)，说明使用场景、期望行为与是否影响静态部署/隐私边界；一般讨论可发到 [Discussions](https://github.com/lishangye/OpenRank/discussions)。
- **安全漏洞**：**不要**公开提交 Issue 或附利用细节/密钥；请按 [SECURITY.md](SECURITY.md) 通过 GitHub Security 的私密漏洞报告渠道联系维护者。

## 不要提交密钥 / Never Commit Secrets

- 禁止提交任何 API Key、Token、密码、`.env` / `.env.*` 或真实用户数据；`.env*`（除 `.env.example`）已在 `.gitignore` 中忽略。
- 前端运行时不需要任何密钥，也不应读取密钥；开发者侧写可选 GitHub Token 只由用户在本机浏览器输入并保存在 `sessionStorage`，仅用于发往 `api.github.com` 的请求。
- `GITHUB_TOKEN` 仅通过环境变量提供给 `npm run sync`；`LLM_BASE_URL`、`LLM_API_KEY`、`LLM_MODEL` 仅作为 GitHub Actions secrets 配置，绝不写入仓库或生成的数据文件。
- 如果不慎提交了密钥：立即吊销/轮换，并通过 [SECURITY.md](SECURITY.md) 的私密渠道告知维护者。

## 行为准则与安全 / Code of Conduct & Security

参与本项目即表示你同意遵守 [行为准则 CODE_OF_CONDUCT.md](CODE_OF_CONDUCT.md)。安全问题请遵循 [SECURITY.md](SECURITY.md)。感谢你的贡献！
