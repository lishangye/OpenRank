# 安全政策 / Security Policy

## 支持的版本 / Supported Versions

只有最新的 `main` 分支（以及由它部署的 GitHub Pages 站点）接受安全更新；旧分支、旧标签与旧版 Java 技术栈不再维护。

| Version | Supported |
| --- | --- |
| Latest `main` / <https://lishangye.github.io/OpenRank/> | ✅ |
| Older branches, tags (including `legacy-java-v1`) | ❌ |

## 报告漏洞 / Reporting a Vulnerability

**请不要在公开 Issue、Discussions 或 Pull Request 中披露漏洞利用细节、密钥、Token 或他人敏感信息。**

请通过 GitHub Security 标签页的 **"Report a vulnerability"** 提交私密漏洞报告（本仓库已启用 Private vulnerability reporting）：

<https://github.com/lishangye/OpenRank/security/advisories/new>

报告中请尽量包含：

- 受影响的页面/路由或脚本（如首页、`#/dev`、`npm run sync` 等）；
- 复现步骤、受影响版本/commit 与浏览器或运行环境；
- 影响评估与可选的修复建议；
- 请使用占位符或脱敏数据，不要附带真实密钥、Token 或他人隐私信息。

维护者会尽快确认并跟进修复，在修复发布前请保持报告私密，配合协调披露。非敏感的一般 Bug 请使用 [Issues](https://github.com/lishangye/OpenRank/issues) 与 [Bug 报告模板](.github/ISSUE_TEMPLATE/bug_report.md)。

## 密钥策略 / Secrets Policy

- 本仓库**不提交任何 API Key、Token、密码、`.env` / `.env.*` 文件**；`.env*`（除 `.env.example`）已在 `.gitignore` 中忽略。
- 前端运行时不需要也不读取任何密钥。开发者侧写页面仅直接请求 GitHub 公开 REST API；用户可选填的 GitHub Token 只保存在浏览器 `sessionStorage`（关闭标签页即清除），仅添加到发往 `api.github.com` 的请求头，不写入 localStorage、URL、日志或任何服务端，也不应被粘贴到 Issue 或截图中。
- `GITHUB_TOKEN` 仅由 `npm run sync` 从环境变量读取，用于提高 GitHub API 配额；GitHub Actions Pages 工作流使用内置 token。
- 可选的 `LLM_BASE_URL`、`LLM_API_KEY`、`LLM_MODEL` 仅作为 GitHub Actions secrets 配置（用于 `npm run summarize`）；未配置时回退规则文案，不会写入仓库或生成的数据文件。
- 如果发现密钥误提交或历史泄漏：请立即吊销/轮换该密钥，并通过上述私密渠道联系维护者。旧版 `application.yml` 的明文密钥仍存在于 git 历史与 `legacy-java-v1` 标签，说明见 [docs/background-award.md](docs/background-award.md)。

## 适用范围 / Scope

OpenRank 是纯静态前端站点（React + Vite + TypeScript）：无后端、无数据库、无登录、无服务端存储；数据由 Node 脚本离线生成到 `public/data/` 并部署到 GitHub Pages。前端 `localStorage` / `sessionStorage` 仅保存在用户本机浏览器。

欢迎报告本项目引入的跨站脚本（XSS）、敏感信息泄漏、依赖/构建脚本风险、数据生成或 Markdown 导出中的安全问题。GitHub 平台自身、GitHub API、OpenDigger 公共数据服务及用户浏览器扩展不在本仓库控制范围内，但如影响本项目的使用方式也欢迎告知。
