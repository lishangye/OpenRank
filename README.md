# OpenRank · 新仓库雷达（纯前端静态站）

> 🏆 本项目获 **第二届开放原子大赛——OpenRank 开源数字生态分析与应用创新赛（OpenSODA）三等奖**（开放原子开源基金会主办，2024；[官方赛事页](https://www.openatom.org/journalism/detail/qNEFvZuQbln7)）

## 项目背景与获奖 / Background & Award

第二届开放原子大赛——OpenRank 开源数字生态分析与应用创新赛（OpenSODA）由开放原子开源基金会主办，华东师范大学、清华大学、复旦大学、湖北大学等联合承办，围绕 OpenDigger、IoTDB、EasyGraph 等开源项目鼓励参赛者基于开源生态数据开展应用创新。赛事于 2024 年 12 月进行报名、初赛与复赛，并于 2025 年 1 月 11 日线下 Top 16 路演及颁奖；详见[官方赛事页](https://www.openatom.org/journalism/detail/qNEFvZuQbln7)。

本项目源于 OpenSODA 参赛作品，获得**三等奖**；此后演进为当前的纯前端开源仓库发现与健康度静态站点，使用 OpenDigger OpenRank 指标与 GitHub 元数据发现值得关注的新开源仓库。

用 [OpenDigger](https://open-digger.cn/) 的 OpenRank 指标与 GitHub 仓库元数据，发现值得关注的新开源仓库，并给每个仓库附上一段简短中文点评。

当前版本是 **纯前端静态站点**：React 19 + Vite + TypeScript，构建为静态文件，无后端运行时、无数据库、无登录。数据由 Node 22 ESM 脚本在构建/CI 阶段生成，直接写入 `public/data/`。

## 架构

```text
GitHub Search API ─┐
OpenDigger JSON   ─┼─► scripts/sync.mjs ─► public/data/repos.json + meta.json ─► Vite build ─► dist/ ─► GitHub Pages
scripts/legacy-…  ─┘          ▲
                              │
              scripts/summarize.mjs（可选 LLM 点评；无 Key/失败时回退规则点评）
```

- **前端**：`src/` 下的 React 19 SPA，使用 hash 路由（`#/repo/<owner>/<name>`），无需服务器 rewrite；Vite `base: './'`，可部署在 GitHub Pages 项目路径 `/OpenRank/`、自定义域名或任意静态托管。
- **数据**：`public/data/repos.json`（仓库数组）与 `public/data/meta.json`（生成时间、数量、来源状态）。已提交一份有效快照，因此不运行同步也能直接构建。
- **基线**：`scripts/legacy-repos.json` 由旧版 `rankopen.sql` 的 106 条 repo 记录程序化转换而来（保留 owner/repo/full_name/description/language/stars/openrank/period 等字段；语言来自 GitHub 元数据补充）。旧 SQL 转储已从仓库移除，保留在历史与标签中。
- **脚本**：仅使用 Node 22 内置模块与 `fetch`，没有数据库或服务端进程。

### 数据流与分组

1. `npm run sync`：
   - 保留 106 条历史基线（`segments: ["legacy"]`）；
   - 通过 `scripts/sources.json` 中的 4 条温和 GitHub Search 查询（新近创建、成长期、近期活跃等，覆盖常见语言）发现候选仓库，并可按 `manualRepos` 手动追加；按 `full_name` 去重、跳过已入基线的仓库；
   - 对新发现仓库请求 OpenDigger `openrank.json` 与 `stars.json`，归一化为最近 24 个月的月度序列，写入 `metrics` 和最新 `openrank`/`period`；OpenDigger 缺失（如 404）或无数据时为 `null` / `[]`，不会崩溃；
   - 新发现仓库标记 `segments: ["radar"]`，OpenRank ≥ 1000 的再标记 `high-score`；保留已有 `addedAt` 和已有 LLM 点评；
   - 部分 GitHub 查询失败时保留上一次发现的数据（last good），并始终保留历史基线；校验通过后才写入文件，重复执行结果稳定（幂等）。
2. `npm run summarize`（可选）：
   - 配置 `LLM_BASE_URL`、`LLM_API_KEY`、`LLM_MODEL` 时，对尚未有 LLM 点评的仓库（规则点评或缺失）调用 OpenAI 兼容 `/chat/completions`，每次最多 `--limit N`（默认 20，优先新仓库雷达）；
   - 未配置 LLM 或单个请求失败时，回退为 `scripts/lib/data.mjs` 中确定性的「规则点评」——只陈述真实字段（OpenRank、Stars、语言、周期、趋势、GitHub 日期），不编造日期或事实；
   - 结果写回 `repos.json`，并更新 `meta.json` 中的点评计数。运行时页面只读取静态数据，不调用任何 LLM。

当前提交的数据快照包含 **171 个仓库**：历史基线 106 个 + 新仓库雷达 65 个（其中 18 个有 OpenDigger 月度序列），覆盖 24 种语言；详见 `public/data/meta.json`。

## 本地开发

要求：Node.js 22+（无需 MySQL / Redis）。

```bash
npm ci
npm run dev        # http://localhost:5173
```

其他命令：

```bash
npm run typecheck  # TypeScript 类型检查（src + tests）
npm test           # node:test：前端纯逻辑 + 脚本纯逻辑/数据校验
npm run build      # 构建静态站点到 dist/
npm run preview    # 本地预览 dist/（默认 4173）
npm run sync       # 重新生成 public/data/repos.json 与 meta.json
npm run summarize -- --limit 10   # 可选：生成/升级点评
```

页面视图只有两个：

- **发现首页**（`#/`）：数据更新时间、分组标签（全部 / 新仓库雷达 / 高分榜 / 经典基线）、搜索、语言筛选、排序（OpenRank 分数 / Stars / 最新活跃 / 新近入库）、仅看收藏、分页；卡片展示仓库信息、OpenRank + 趋势徽标、简短点评与本地收藏。
- **仓库详情**（`#/repo/<owner>/<name>`）：完整点评及来源（AI 点评 / 规则点评）、元数据、OpenDigger 月度趋势图与表格（有数据时）、GitHub/OpenDigger 外链、个人笔记与收藏。
- 首页底部包含数据来源、刷新时间与免责声明；收藏（`openrank:favorites`）与个人笔记（`openrank:notes`）仅保存在当前浏览器 `localStorage`，不会上传。

## 环境变量

| 变量 | 默认 | 用途 |
| --- | --- | --- |
| `GITHUB_TOKEN` | 空 | 仅 `npm run sync` 使用；提高 GitHub Search API 配额（未设置也可运行，CI 使用内置 `GITHUB_TOKEN`） |
| `LLM_BASE_URL` | 空 | 仅 `npm run summarize` 使用；OpenAI 兼容接口基地址（如 `https://api.openai.com/v1`） |
| `LLM_API_KEY` | 空 | 仅 `npm run summarize` 使用；未设置时使用规则点评 |
| `LLM_MODEL` | 空 | 仅 `npm run summarize` 使用；模型名 |

前端运行时不需要也不读取任何密钥。不要把真实 Key 写入仓库或生成的数据文件。

## 部署（GitHub Pages，免费静态托管）

- 仓库 Pages 已配置为 **GitHub Actions（workflow）** 构建，站点地址：<https://lishangye.github.io/OpenRank/>。
- 工作流 `.github/workflows/pages.yml`：
  - 触发：推送到 `main`（相关文件变化）、每日 `22:00 UTC` 定时同步、手动 `workflow_dispatch`；
  - 步骤：`npm ci` → `npm run sync`（使用内置 `GITHUB_TOKEN`）→ 若仓库 secrets 配置了 `LLM_BASE_URL` / `LLM_API_KEY` / `LLM_MODEL` 则运行 `npm run summarize`，否则保留规则点评 → `npm run build` → `actions/configure-pages` → `actions/upload-pages-artifact`（`dist`）→ `actions/deploy-pages`；
  - 权限：`contents: read`、`pages: write`、`id-token: write`；并发组 `pages`。
- 若 Pages 被关闭或切换仓库：在仓库 **Settings → Pages → Build and deployment → Source** 选择 **GitHub Actions**，再推送 `main` 或手动运行 `Deploy static site to GitHub Pages`。Vite 使用相对 `base: './'`，无需为 `/OpenRank/` 额外配置。
- CI（`.github/workflows/ci.yml`）：PR / push 到 `main` 时运行 `npm ci`、`npm run typecheck`、`npm test`、`npm run build`，不需要任何 secrets 或网络数据请求。

### 其他静态托管（Cloudflare Pages / Netlify 等）

- 构建命令：`npm run build`；输出目录：`dist`。直接使用仓库中已提交的 `public/data/` 快照即可部署。
- 如希望在托管平台构建时刷新数据，可在构建命令前执行 `npm run sync`（GitHub 平台一般限制构建命令只允许 `npm run build`，可在 `package.json` 的 `build` 之外另配 CI 或使用 Pages 工作流）；`npm run sync` 的失败不会破坏历史基线快照，但构建平台通常需要网络。
- 无 404 rewrite 要求：路由基于 hash。

## 数据与功能限制

- 这是构建时生成数据的静态快照，不是实时服务；页面展示时间是 `meta.json` 的 `generatedAt`，GitHub Pages 每日刷新一次，也可手动触发工作流。
- GitHub Search API 有速率限制，脚本仅执行少量查询并优雅降级；若全部失败，仍会写出包含 106 条历史基线的有效数据集。
- OpenDigger 对新仓库覆盖有限（很多新仓库返回 404 或最新周期停留在 2024-10），此时 OpenRank/月度序列为 `null`/`[]`，页面会如实标注为暂无趋势或暂无数据；OpenDigger 的 `stars` 指标是公开月度序列，不等于 GitHub 当前总 Stars。
- 历史基线是旧版 `rankopen.sql` 的既有快照，没有月度序列；语言字段来自此前 GitHub 元数据补充，14 个文档/清单类仓库无语言标注。
- 点评由 AI 或规则离线生成，可能存在偏差，仅供参考；规则点评不会编造数字或日期，但内容较模板化。
- 收藏和个人笔记仅限当前浏览器，不支持跨设备同步；清除站点数据会丢失。
- 旧版 `rankopen.sql` 中用户/收藏等非仓库表未迁移。

## 旧版与安全提醒

- 旧 Java 技术栈保存在标签 `legacy-java-v1`（commit `79fbdc6`）与 git 历史中，可用于回滚或对照；当前分支已删除 `pom.xml`、`mvnw*`、`.mvn/`、`src/main/java`、`src/main/resources`（含旧静态页）、旧 `Dockerfile`、`rankopen.sql`、旧文档与演示图片/PPT。
- 旧 `src/main/resources/application.yml` 曾包含明文数据库/Redis 密码、JWT secret、DashScope/Agent API Key 和 GitHub token，它们仍存在于 git 历史与旧标签中；**请尽快轮换这些旧密钥**。当前代码与生成数据不包含任何旧密钥。

## License

[MIT](LICENSE) © 2026 lishangye
