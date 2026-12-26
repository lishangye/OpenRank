# 项目背景、赛事与旧版说明

[返回 README](../README.md)

## 项目背景与获奖 / Background & Award

2025 “OpenRank杯”开源数字生态分析与应用创新赛（OpenSODA 2025）于 2025 年 10 月至 2026 年 1 月举办，决赛于 2026 年 1 月 23 日举行；详见[官方赛事页](https://competition.openatom.tech/competitionInfo?id=0a5e298718189f3e889e18507064323d)。

本项目源于 OpenSODA 2025 参赛作品（团队：神秘的变色土豆，[团队仓库](https://atomgit.com/opensoda2025/00423bd8ce6a89996955a6fbd5d0d5f9)），获得**三等奖（Third Prize）**；此后演进为当前的纯前端开源项目体检与选型静态站点，使用 OpenDigger 多维度指标与 GitHub 元数据回答「这个项目健康吗 / 适合学习、使用还是依赖？」。

## 为什么做这个站点

面对一个陌生的开源仓库，中文开发者常常要回答三个问题：

1. **它健康吗？** 最近还在维护吗？社区响应快吗？贡献者在变多还是变少？
2. **适合我吗？** 适合学习、直接使用，还是可以作为生产依赖？主要风险是什么？
3. **几个候选怎么选？** 能不能把 2–3 个项目放在同一张表里，用一致口径对比？

旧版站点是「OpenRank 榜单 + 规则点评」，偏向展示分数和新仓库。本版本把它改成 **开源项目体检 + 选型对比 + 异动雷达**：

- **五维健康分**：活跃度、社区与响应、增长趋势、可持续性 / 风险、影响力，全部来自可解释的 OpenDigger 指标；
- **数据化风险信号**：OpenRank 下滑、活跃度下降、Issue 积压/响应慢、新增贡献者减少等，每条都附真实数值证据；
- **实时 GitHub 信号**：每日同步用 1–2 次 REST 调用抓取最近推送、最新 Release、归档/禁用、未关闭 Issue、License、Topics 等，附实时风险标记，并与 OpenDigger 月度指标明确分开展示；
- **趋势预测**：基于最近 ≤12 个月 OpenRank 的阻尼对数线性趋势，外推未来 6 个月并给出方向、预期变化、滚动回测 MAPE、置信度与不确定性区间（锚定最新采样月，非相对今天）；
- **行动建议（Evidence → Prescription → Track）**：规则生成中英双语行动建议与「适合谁」提示，每条附证据、步骤和链接，可在详情页勾选追踪并保存到本机 localStorage，也会写入 Markdown 导出；
- **本周异动雷达**：上升最快 / 值得关注的新项目 / 风险预警 / 预测上升四组卡片；
- **项目对比**：`#/compare?repos=a/b,c/d` 并排对比五维与关键指标、预测方向与实时信号，高亮每行最优，并自动生成数据支撑的「怎么选」结论；
- **开发者侧写与项目匹配**：`#/dev` 输入 GitHub 用户名（`#/dev/<username>` 可分享），浏览器内聚合公开仓库生成六维画像、中文侧写、任务侧写，并结合本目录 262 个项目给出带理由的个性化匹配与 Markdown 导出（详见[开发者侧写与项目匹配](developer-profile.md)）；
- **体检报告**：五维柱状条 + 雷达图、风险证据、实时信号、关键指标表、OpenRank / Activity / Stars 月度趋势、预测图、行动建议、同类项目推荐、Markdown 报告复制/导出。

整个站点 **100% 静态**：React 19 + Vite + TypeScript，hash 路由，无后端、无数据库、无登录；数据由 Node 22 脚本在构建/CI 阶段离线生成到 `public/data/`，可直接部署 GitHub Pages 或任意静态托管。

## 旧版与安全提醒

- 旧 Java 技术栈保存在标签 `legacy-java-v1`（commit `79fbdc6`）与 git 历史中；当前分支已移除 `pom.xml`、`mvnw*`、`.mvn/`、旧 Java 源码/资源、旧 `Dockerfile`、`rankopen.sql` 等。
- 旧 `src/main/resources/application.yml` 曾包含明文数据库/Redis 密码、JWT secret、DashScope/Agent API Key 和 GitHub token，它们仍存在于 git 历史与旧标签中；**请尽快轮换这些旧密钥**。当前代码与生成数据不包含任何旧密钥。更多安全说明见 [SECURITY.md](../SECURITY.md)。
- 旧版 `rankopen.sql` 中用户/收藏等非仓库表未迁移；`scripts/legacy-repos.json` 保留旧榜单 105 条仓库基线。
- 当前项目使用 [MIT License](../LICENSE) © 2026 lishangye。
