# OpenRank · 开源项目体检与选型雷达

> 🏆 本项目（团队「神秘的变色土豆」）获 **2025 “OpenRank杯”开源数字生态分析与应用创新赛（OpenSODA 2025）三等奖**（2025-10 ~ 2026-01，决赛 2026-01-23；[官方赛事页](https://competition.openatom.tech/competitionInfo?id=0a5e298718189f3e889e18507064323d) · [参赛团队仓库](https://atomgit.com/opensoda2025/00423bd8ce6a89996955a6fbd5d0d5f9)）

[English README](README.en.md) · **在线体验**：<https://lishangye.github.io/OpenRank/>

一句话定位：用 OpenDigger 多维指标与 GitHub 元数据回答「这个开源项目健康吗、适合学习/使用还是依赖、几个候选怎么选」，提供 **开源项目体检 + 选型对比 + 异动雷达** 的纯前端静态站点。

![OpenRank 首页：开源项目体检 + 选型对比 + 异动雷达](docs/screenshots/home.png)

*仓库体检报告：五维健康分、风险证据、实时信号与趋势预测*

![OpenRank 仓库体检报告：astral-sh/uv](docs/screenshots/detail.png)

## 核心功能

- **体检报告** `#/repo/<owner>/<name>`：活跃度、社区与响应、增长趋势、可持续性 / 风险、影响力五维健康分与雷达图，附数据化风险信号、关键指标表、月度趋势与 Markdown 报告导出。
- **项目对比** `#/compare?repos=a/b,c/d`：2–3 个仓库并排对比五维与关键指标、预测方向与实时信号，高亮每行最优并自动生成「怎么选」结论。
- **本周异动雷达**：首页「上升最快 / 值得关注的新项目 / 风险预警 / 预测上升」四组卡片，每条附数据化理由。
- **实时 GitHub 信号**：每日同步最近推送、最新 Release、归档/禁用、未关闭 Issue、License、Topics 等，附实时风险标记；与 OpenDigger 月度指标分开展示，不参与五维历史分计算，但在健康模型 v1.1 中作为显式护栏限制已归档/禁用或长期停更仓库的最终得分上限与结论（同时保留历史校准分）。
- **6 个月趋势预测**：基于最近 ≤12 个月 OpenRank 的阻尼对数线性趋势外推，附方向、回测 MAPE、置信度与不确定性区间；锚定最新采样月而非今天，数据不足时不虚构。
- **行动建议**：规则生成中英双语 Evidence → Prescription → Track 建议与「适合谁」提示，附证据、步骤和链接，可勾选追踪并随 Markdown 导出。
- **独立中英文静态页与 SEO**：构建时为 GitHub Pages `/OpenRank/` 生成可直接打开/刷新/分享的独立页面——`/OpenRank/`、`/OpenRank/en/`、`/OpenRank/repo/<owner>/<repo>/`、`/OpenRank/en/repo/...` 与 `/OpenRank/rankings/`（语言、技术栈/主题排行榜）。首包 HTML 含独立 H1、摘要、真实指标、数据日期、来源、相关项目与可爬内链，无 JS 可遍历全部项目；每页含本地化 title/description、HTTPS canonical、双向 hreflang + x-default、OG/Twitter 与 SoftwareSourceCode / BreadcrumbList / ItemList JSON-LD；旧 `#/repo`、`#/dev`、`#/compare` 链接继续兼容。详见 [SEO、静态生成与收录](docs/seo.md)。
- **中英 UI 切换**：顶部导航 `中文 / EN` 一键切换；路径页同步切换中英文 URL，语言路径优先于 `localStorage`（`openrank:lang`），也支持旧 `?lang=en` / `?lang=zh` 参数；导航、搜索筛选、雷达卡片、护栏提示与 Forecast 滞后提示同步切换。
- **README 健康徽章**：目录内仓库详情页提供 shields.io 健康徽章预览与可复制的 Markdown 片段（`public/badges/<slug>.json`）。
- **本地数据导入导出**：首页关注区支持将收藏、笔记、对比篮与行动进度导出为 JSON，并按合并或覆盖模式导入，带严格格式校验。
- **开发者侧写** `#/dev`：输入 GitHub 用户名生成六维公开画像、角色/任务侧写与目录项目匹配，支持 `#/dev/<username>` 分享和 Markdown 导出，全程在浏览器内完成。
- **求体检**：通过 [Issue 模板](.github/ISSUE_TEMPLATE/repo_request.md) 推荐仓库；站点无后端，维护者按需收录并在下次同步发布。

## Tabbit 妙招（Skills Market）

仓库内置了一份可直接发布到 [Tabbit](https://www.tabbit.com/) 妙招市场的技能包，在 Tabbit 对话框输入 `/` 选择「开源项目体检官」，给出 GitHub 仓库链接或 `owner/repo`，即可读取本站在线体检报告，按固定模板输出结论先行的体检报告；也支持 2–3 个项目对比与「本周异动雷达」：

- 任务妙招（Agent Skill）：[skills/openrank-repo-checkup/SKILL.md](skills/openrank-repo-checkup/SKILL.md)
- 提示词妙招（变量 `{{仓库}}`）：[skills/openrank-repo-checkup/prompt.md](skills/openrank-repo-checkup/prompt.md)
- 发布说明（标题、简介、封面建议与使用示例）：[skills/README.md](skills/README.md)

## 快速开始

```bash
npm ci
npm run dev     # http://localhost:5173
npm run build   # 输出静态站点到 dist/（含静态预渲染与 SEO 回归检查）
npm run seo:verify  # 单独重跑 SEO 回归检查
npm run test:e2e    # Playwright 浏览器回归（需 Chromium）
```

要求 Node.js 22+（无需 MySQL / Redis）。`npm run typecheck`、`npm run lint`、`npm test`、`npm run preview` 用于检查和本地预览；`npm run sync` 抓取 GitHub 元数据/实时信号与 OpenDigger 指标并生成 `public/data/`，`npm run summarize -- --limit 10` 可选生成 LLM 点评（无密钥时回退规则文案）。站点为 100% 静态 React 19 + Vite + TypeScript，hash 路由，无后端、数据库或登录。

## 文档

- [功能与路由详情](docs/features.md) · [透明健康模型、风险信号与行动建议](docs/health-model.md)
- [实时 GitHub 信号与 6 个月趋势预测](docs/forecast-and-live.md) · [开发者侧写与项目匹配](docs/developer-profile.md)
- [数据来源、同步与限制](docs/data-pipeline.md) · [本地开发、脚本与部署](docs/deployment.md) · [SEO、静态生成与收录](docs/seo.md) · [背景、赛事与旧版说明](docs/background-award.md)

## 数据来源与限制

- **数据来源**：GitHub 元数据与实时 REST 信号（总 Stars、归档、推送时间等）、[OpenDigger](https://open-digger.cn/) 官方 OSS 根 `https://oss.open-digger.cn/github/` 公共月度指标（OpenRank、Stars、Activity、Attention、Participants、Issues、Change Requests、New Contributors 等），以及旧版 `rankopen.sql` 转换的 105 条基线；详见[数据来源、同步与限制](docs/data-pipeline.md)。
- **限制**：页面是构建时生成的静态快照，GitHub Pages 每日刷新；OpenDigger 最新周期以 `meta.json` 的 `latestPeriod` 为准，月度样本滞后/过期时会降低置信度并标注，过期预测不会作为未来趋势展示。健康分、预测与开发者画像只反映公开元数据的代理信号，**不衡量代码质量、安全漏洞、许可证合规或文档质量/真实资历**，趋势预测不构成保证；百分位归一化使分数依赖当前目录构成，不能跨版本快照直接比较绝对分。

## 参与社区

- [贡献指南 CONTRIBUTING](CONTRIBUTING.md) · [行为准则 CODE_OF_CONDUCT](CODE_OF_CONDUCT.md) · [安全政策 SECURITY](SECURITY.md)
- [Issues](https://github.com/lishangye/OpenRank/issues) · [Discussions](https://github.com/lishangye/OpenRank/discussions) · [Pull Requests](https://github.com/lishangye/OpenRank/pulls)
- 提交前请阅读贡献指南；不要提交密钥或 `.env`，安全问题请通过私密渠道报告。

## 获奖、旧版与安全

赛事背景与完整获奖信息见[背景、赛事与旧版说明](docs/background-award.md)。旧 Java 技术栈保存在标签 `legacy-java-v1`（commit `79fbdc6`）与 git 历史中；旧 `application.yml` 曾包含明文密钥且仍存在于 git 历史，**请尽快轮换这些旧密钥**；当前代码与生成数据不含旧密钥，详见 [SECURITY.md](SECURITY.md)。

## License

[MIT](LICENSE) © 2026 lishangye
