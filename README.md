# OpenRank · 开源项目体检与选型雷达

> 🏆 本项目（团队「神秘的变色土豆」）获 **2025 “OpenRank杯”开源数字生态分析与应用创新赛（OpenSODA 2025）三等奖**（2025-10 ~ 2026-01，决赛 2026-01-23；[官方赛事页](https://competition.openatom.tech/competitionInfo?id=0a5e298718189f3e889e18507064323d) · [参赛团队仓库](https://atomgit.com/opensoda2025/00423bd8ce6a89996955a6fbd5d0d5f9)）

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
- **开发者侧写与项目匹配**：`#/dev` 输入 GitHub 用户名（`#/dev/<username>` 可分享），浏览器内聚合公开仓库生成六维画像、中文侧写、任务侧写，并结合本目录 263 个项目给出带理由的个性化匹配与 Markdown 导出（详见下文）；
- **体检报告**：五维柱状条 + 雷达图、风险证据、实时信号、关键指标表、OpenRank / Activity / Stars 月度趋势、预测图、行动建议、同类项目推荐、Markdown 报告复制/导出。

整个站点 **100% 静态**：React 19 + Vite + TypeScript，hash 路由，无后端、无数据库、无登录；数据由 Node 22 脚本在构建/CI 阶段离线生成到 `public/data/`，可直接部署 GitHub Pages 或任意静态托管。

## 当前功能与路由

- **首页 `#/`**
  - 标题「OpenRank · 开源项目体检与选型雷达」、大搜索框、数据更新时间/实时抓取时间与覆盖率；
  - 「本周异动雷达」：`上升最快` / `值得关注的新项目` / `风险预警` / `预测上升` 四组卡片（来自 `insights.json`，每条附数据化理由）；
  - 关注项目变化提示：自上次访问以来收藏项目健康分/结论/OpenRank 变化（保存于本机 localStorage）；
  - 主列表：健康分徽章、结论、五维迷你进度条、风险/预警计数、小号实时状态徽章（最近活跃/半年未更新/停更 >1 年/已归档）与预测方向徽章、领域/语言筛选、排序（健康分 / OpenRank / 活跃 / 增长）、加载更多；
  - 勾选最多 3 个项目加入对比篮，底部固定「对比」栏；求体检入口。
- **仓库体检报告 `#/repo/<owner>/<name>`**
  - 结论 + 综合健康分 + 置信度/覆盖率 + 五维雷达图与维度条；
  - 规则生成的数据化摘要（如已存 LLM 点评也会显示）；
  - 风险信号与提示（含 evidence）；
  - **实时信号 / Live signals**：GitHub REST 抓取时间、最近推送/更新、最新 Release、未关闭 Issue、Forks、归档/禁用、License、默认分支、Homepage、Topics 与实时风险标记，明确标注与 OpenDigger 最新采样月的时间差异及「不参与健康分」；
  - 关键指标与证据表（最新 / 近 3 月均值或合计 / 近 3 月环比）；
  - OpenRank / Activity / 月度 Stars 趋势图 + 可展开的最近 12 期完整月度表；
  - **趋势预测 / Forecast**：历史实线 + 预测虚线 + 不确定性区间图表、一句话结论、方法/回测 MAPE/置信度与口径说明；短序列/缺失时显示不可用原因而不虚构数据；
  - **行动建议 / Action plan**：中英切换、适合谁提示、按优先级排序的规则建议（依据/步骤/链接），可勾选完成并保存在本机 localStorage；
  - 同类项目推荐（同领域优先，其次同语言），可一键加入对比；
  - 关注按钮、个人笔记、复制 Markdown 报告、下载 `.md` 报告（含实时信号、预测、行动建议与勾选状态）、GitHub / OpenDigger 外链；
  - 每个维度的指标构成、权重与数据口径说明。
- **项目对比 `#/compare?repos=a/b,c/d[,e/f]`**
  - 支持 2–3 个仓库；缺失/非法仓库会提示并忽略，超过 3 个会截断提示；
  - 侧边并排对比五维、综合健康分、OpenRank、Stars、Activity、参与者、Issue 7 天响应率、新增贡献者、数据覆盖、置信度、风险/预警数、OpenRank 6 个月预测与实时信号；
  - 每行最优高亮；自动生成「怎么选」结论；可复制分享链接、移除项目。
- **开发者侧写 `#/dev` 与 `#/dev/<username>`**
  - 首页 hero 按钮、导航「开发者侧写」、首页推荐卡片与页脚均有入口；`#/dev` 提供输入框与示例账号（antfu / torvalds / sindresorhus），`#/dev/<username>` 为可分享 hash 链接；
  - 浏览器直接调用 GitHub 公开 REST API（`GET /users/{login}` + 最多 2 页 `GET /users/{login}/repos?per_page=100&sort=pushed`，单次查询 ≤3 次请求），带加载骨架、404/403/429 限流/网络错误提示、重试、重置时间、6 小时 localStorage 缓存与限流时旧缓存回退；
  - 展示六维雷达/条形图（社区影响力、项目产出、维护活跃、技术广度、工程规范、协作开放度，悬停与折叠面板可看公式）、语言/领域/Topics 分布、Top 6 代表仓库；
  - 确定性中文「开发者侧写」：角色标签（前端 / 后端 / 全栈 / AI 应用 / 系统与基础设施 / 移动端 / 数据与工具 / 学习与布道 / 多面手等）、经验阶段（新秀/成长/资深，附谨慎说明）、优势与注意事项；「任务侧写」给出适合参与的协作任务类型、契合度与数据证据；
  - 「项目匹配」基于静态 `repos.json` 输出最多 8 个带匹配分、理由、健康分/实时信号/预测徽章与体检报告链接的推荐，带多样性惩罚；「任务 / 学习建议」由主语言、主领域与 top match 规则派生；
  - 可复制分享链接、复制 Markdown、下载 `.md`（包含侧写、六维表、Top 仓库、任务侧写、项目匹配与建议）；
  - 高级选项提供可选 GitHub Token（`type=password`，仅存 `sessionStorage`，仅发送到 `api.github.com`，不写 localStorage/URL/日志）。
- **求体检 / 推荐仓库**：通过 [Issue 模板](.github/ISSUE_TEMPLATE/repo_request.md) 提交仓库地址、关注原因与使用场景；首页、详情页、页脚和本 README 均有入口。

本地存储键（仅保存在当前浏览器，不上传）：

| Key | 用途 |
| --- | --- |
| `openrank:favorites` | 关注列表 |
| `openrank:notes` | 个人笔记 |
| `openrank:compare` | 对比篮（最多 3 个） |
| `openrank:favorites-snapshot` | 关注项目上次快照，用于展示变化 |
| `openrank:action-plan` | 详情页行动建议勾选进度（按仓库保存） |
| `openrank:dev-cache:<login>` | 开发者侧写 GitHub 公开数据缓存（TTL 6 小时，支持限流旧缓存回退） |

`sessionStorage`（关闭标签页即清除）：

| Key | 用途 |
| --- | --- |
| `openrank:github-token` | 开发者侧写可选 GitHub Token（仅用于 `api.github.com` 请求，不写 localStorage/URL/日志） |

## 数据来源与目录构成

`npm run sync` 生成 `public/data/repos.json`、`meta.json` 与 `insights.json`。当前提交的快照：

- **共 263 个项目**（目标 180–300）：经典基线 106 + 精选成熟项目 137（含手动收录 1）+ 新仓库雷达 20；
- **263 个有 OpenDigger OpenRank**，**240 个具备完整月度指标覆盖**（≥6 个月且 ≥8/10 项指标有值），**247 个可给出健康分**（置信度 high 238 / medium 9），**16 个数据不足**；
- **实时 GitHub 信号覆盖 262/263**（1 个仓库 GitHub 返回 404，保留为缺失/上次缓存；`sources.live.status=partial`）；**已归档 2 个、停更 ≥180 天 16 个**；
- **趋势预测覆盖 259/263**：上升 107 / 平稳 48 / 下降 104；4 个仓库缺少 OpenDigger 月度序列，`forecast: null` 并记录 `forecastReason`；
- 覆盖 **27 种语言**、**9 个领域**（AI/LLM 43、学习/资源 49、开发工具 39、前端 38、后端 27、DevOps/系统 24、数据库 19、移动端 19、其他 5）；
- `repos.json` 约 1.3 MB：每个仓库保留最近 12 个月紧凑月度序列、预计算 health / forecast / live 对象。

数据来源：

1. **GitHub 元数据**：`scripts/legacy-repos.json`（旧版 `rankopen.sql` 转换的 106 条基线）、`scripts/curated-repos.json`（跨领域精选成熟项目的元数据快照）、`scripts/sources.json` 中 3 条温和 GitHub Search 查询（2020–2024 年创建、仍在活跃的成长期项目，每页 20 条，优先可被 OpenDigger 覆盖的仓库）与 `manualRepos` 手动收录；可选 `GITHUB_TOKEN` 提高配额，未设置也可运行。
   - **实时 GitHub 信号**：同步时为最终目录中的每个仓库最多发 1–2 次 REST 请求（`/repos/:owner/:repo` 与 `/repos/:owner/:repo/releases/latest`），并发 6；读取并遵守 `x-ratelimit-remaining` / `x-ratelimit-reset` / `retry-after`，在 403/429 限流或剩余配额过低时停止后续实时请求并复用上次 `live`（last-good），不会破坏已有数据；未设置 `GITHUB_TOKEN` 时跳过网络抓取并沿用已有缓存。
   - 存储字段：`live.fetchedAt`、`pushedAt`、`updatedAt`、`createdAt`、`archived`、`disabled`、`forks`、`openIssues`、`defaultBranch`、`license`、`topics`（最多 8 个）、`homepage`、`releaseStatus`、`latestRelease { tag, publishedAt, url }` 与 `live.flags`。`meta.json` 记录顶层 `liveFetchedAt` 与 `sources.live` 统计（请求数、成功/缓存/失败、限流、剩余配额等）。
2. **OpenDigger 公共数据**：`https://oss.x-lab.info/open_digger/github/<owner>/<repo>/<metric>.json`，每仓库抓取 10 个指标：
   - `openrank`、`stars`（当月新增 Stars）、`activity`、`attention`、`participants`、
   - `issue_response_time`（取其 `levels` 分桶计算响应率，见下）、`issues_new`、`issues_closed`、
   - `change_requests`、`new_contributors`。
   - 归一化为最近 12 个月的月度序列；404（如仓库关闭了 Issues）与网络失败不会崩溃，失败时优先复用上一次成功的 last-good 数据；
   - 未使用 `bus_factor`：其公开语义与数值口径未能可靠核对，因此不纳入模型（`meta.json` 的 `healthModel.metricNotes` 也有记录）。
3. **实时 GitHub 信号（离线规则）**：`scripts/lib/live.mjs` 对 GitHub 实时元数据做归一化并生成 `live.flags`（见下）。实时字段不进入健康分模型，健康分与旧快照保持同一口径、可直接比较。
4. **趋势预测（离线规则）**：`scripts/lib/forecast.mjs` 基于存储的 OpenRank 月度序列计算 `forecast`（见下）。
5. **可选 LLM 点评**：`npm run summarize` 仅在配置 `LLM_BASE_URL` / `LLM_API_KEY` / `LLM_MODEL` 时调用 OpenAI 兼容接口；未配置或失败回退为规则文案。健康摘要与所有指标均由离线规则生成，前端运行时不调用任何 LLM。

> **关于 `issue_response_time` 的重要核查**：OpenDigger 的 `issue_response_time.json` 中 `avg` 字段量纲为「天」，但公开数据里大量出现负值（例如某仓库 2024-10 为 -5476.69，疑似上游 `issue_created_at` 时间戳异常），不能直接使用。因此本项目改用同一文件里稳定的 `levels` 分桶：`[≤3 天, ≤7 天, ≤15 天, >15 天]`（未响应计入 `>15 天`），计算 **7 天内响应率 = (levels[0]+levels[1]) / sum(levels)**，范围 0–1，越高越好。

> **OpenDigger 数据限制**：公共月度数据存在更新滞后（当前快照最新周期为 2024-10），新项目/部分仓库可能没有 Issues 或其他指标；页面对缺失指标如实标注为「数据不足」，不会给出自信的健康分。OpenRank 衡量关注度与协作活跃，**不等于代码质量、安全性或文档完整度**。

## 透明健康模型

模型位于纯模块 `scripts/lib/health.mjs`（测试直接导入，无 Node/网络依赖），结果在同步时写入每个仓库的 `health` 字段。所有指标先在同一目录内做 **百分位归一化** 为 0–100 分，再按权重合成。

### 1. 百分位归一化

对每个细分指标，取目录中所有非空值升序排序，计算平均排名：

```text
avgRank = countLess + (countEqual + 1) / 2
score   = (avgRank - 1) / (n - 1) * 100   // 四舍五入保留两位，限制在 0–100
```

- 并列值取平均排名；只有 1 个样本时记 50 分；
- 越高越好的指标直接使用；模块的 `percentileScore(..., { lowerIsBetter: true })` 支持对「越低越好」指标取 `100 - score`（如后续增加响应时间/积压等原始值）；
- 当前所有入模指标都已转换为「越高越好」：增长率带符号、Issue 关闭率、7 天响应率、积压改善量（= 此前 3 月月均 `新增-关闭` 差 − 近期 3 月月均差，正数表示积压改善）。

时间窗口统一为 **近 3 个月 vs 此前 3 个月**（按最近 12 期序列中的最后 6 期计算；至少需要 2 个此前月份才计算环比）。

### 2. 五个维度与权重

综合健康分 = 可用维度按权重重新归一化后的加权平均。缺失维度（见下）不参与，但会降低 `dataCoverage`。

| 维度 | 总权重 | 细分指标（维度内权重） |
| --- | --- | --- |
| 活跃度 Activity | 25% | 近期 Activity 均值（35%）、Activity 环比（30%）、OpenRank 环比（35%） |
| 社区与响应 Community & Responsiveness | 25% | 参与者近 3 月均值（35%）、Issue 7 天响应率（35%）、Issue 关闭率（30%，`min(1, 关闭/新增)`） |
| 增长趋势 Growth | 20% | OpenRank 环比（30%）、月度 Stars 环比（25%）、新增贡献者近 3 月均值（25%）、新增贡献者环比（20%） |
| 可持续性 / 风险 Sustainability & Risk | 15% | 参与者环比（35%）、新增贡献者占参与者比例（35%）、Issue 积压改善（30%） |
| 影响力 Influence | 15% | OpenRank 近 3 月均值（40%）、GitHub 总 Stars（30%）、Attention 近 3 月均值（30%） |

### 3. 缺失数据与置信度

- 单个维度的可用子权重之和 ≥ 50%（0.5）才计算该维度分数，否则该维度为 `null`（数据不足，不强行给分）；
- 综合数据覆盖率 `dataCoverage` = 可用维度的总权重之和（0–1）；
- **`dataCoverage < 0.65` 或没有足够维度时，不给出综合健康分**（`score: null`），置信度为 `insufficient`，结论为「数据不足」；
- 置信度：`high`（`dataCoverage ≥ 0.85` 且至少 6 个月序列）、`medium`（`dataCoverage ≥ 0.65` 且至少 4 个月序列）、`low`（其余可评分但序列较短的情况）。

### 4. 结论阈值

| 结论 key | 中文 | 条件 |
| --- | --- | --- |
| `excellent` | 优秀 | 综合健康分 ≥ 80 |
| `good` | 良好 | ≥ 65 |
| `fair` | 一般 | ≥ 50 |
| `caution` | 需谨慎 | < 50 |
| `insufficient` | 数据不足 | 无法评分 / 数据覆盖不足 |

### 5. 风险信号（每条附真实数值证据）

风险信号写入 `health.flags`，结构为 `{ id, severity, label_zh, label_en, evidence }`，按 `risk > warn > info` 排序：

| ID | 级别 | 触发条件（数据化） |
| --- | --- | --- |
| `openrank-drop` | risk（≤ -35%）/ warn（≤ -20%） | 近 3 月 OpenRank 均值较此前 3 月下降 ≥ 20% |
| `activity-drop` | risk（≤ -50%）/ warn（≤ -30%） | 近 3 月 Activity 均值下降 ≥ 30% |
| `participants-drop` | warn | 近 3 月参与者均值下降 ≥ 25% |
| `new-contributors-drop` | warn | 新增贡献者环比 ≤ -40% 且此前月均 ≥ 2 |
| `issue-backlog` | risk（关闭率 < 40%）/ warn（< 60%） | 近 3 月新增 Issue ≥ 10 且关闭率 < 60%；或近 3 月月均未关闭缺口较此前 3 月扩大 ≥ 5 个 |
| `issue-response-slow` | warn | 近 3 月新增 Issue ≥ 5 且 7 天内响应率 < 50%；或 7 天内响应率较此前 3 月下降 ≥ 20 个百分点 |
| `stars-slowdown` | info | 月度新增 Stars 环比 ≤ -25% 且此前月均 ≥ 5 |
| `stale-data` | warn | 该仓库最新指标周期落后目录最新周期 ≥ 3 个月 |
| `missing-metrics` | warn（无分数）/ info（覆盖 < 85%） | 无月度指标或关键维度覆盖不完整，并列出可用指标数/缺失维度 |

### 6. 异动雷达 `insights.json`

`scripts/lib/insights.mjs` 基于存储的月度序列、`health` 与 `forecast` 生成四组（每组最多 6 条），写入 `insights.json` 并在 `meta.json` 记录条数：

- **上升最快**：近 3 月 OpenRank 均值上升且 OpenRank ≥ 1；用平滑动量 `(recent - prior) / (|prior| + 5)` 排序，避免极小基数放大；理由含 OpenRank 均值/环比、Stars 增速、Activity 变化与健康分；
- **值得关注的新项目**：2021 年及之后创建或来自新仓库雷达、健康分 ≥ 50 且无 risk 级风险信号的项目，按健康分排序；
- **风险预警**：存在 risk/warn 信号或 OpenRank 近 3 月 ≤ -10% / Activity ≤ -25% 的项目，优先展示有真实风险信号者，理由附 evidence；
- **预测上升**：`forecast.direction === 'rising'`、预期变化 ≥ +5%、健康分可用且无 risk 级风险信号的项目，按预期变化 × 置信度权重排序，理由附预测窗口、置信度与回测 MAPE。

### 7. 实时信号与实时风险标记（`live`）

每日同步（带 `GITHUB_TOKEN`）为每个仓库最多请求 1 次仓库元数据 + 1 次 latest release，归一化存入 `repo.live`，并同步刷新顶层 `pushedAt` / `createdAt`。`live.flags` 与 OpenDigger `health.flags` 分开存储，**不参与健康分计算**：

| 实时标记 ID | 级别 | 触发条件（数据化） |
| --- | --- | --- |
| `live-archived` | risk | `archived=true` |
| `live-disabled` | risk | `disabled=true` |
| `live-inactive` | risk | 最近推送距实时抓取 ≥ 365 天 |
| `live-stale-push` | warn | 最近推送距实时抓取 ≥ 180 天且 < 365 天 |
| `live-release-gap` | info | 已知最新 Release 发布时间距实时抓取 ≥ 365 天 |
| `live-no-release` | info | Releases API 明确返回无已发布 Release（部分项目通过 tag/包分发，不代表停止维护） |

详情页「实时信号 / Live signals」单独展示最近推送、最新 Release、未关闭 Issue、Forks、归档/禁用、License、默认分支、Topics、Homepage 与抓取时间，并与 OpenDigger 最新采样月并列标注时间口径；首页卡片显示小号状态徽章（最近活跃 / 半年未更新 / 停更 >1 年 / 已归档）。抓取失败、限流或无 token 时复用上次 `live`（last-good）；完全没有缓存时 `live: null`，页面正常降级。

### 8. 趋势预测（`forecast`）

`scripts/lib/forecast.mjs` 为纯模块（同步时计算并写入每个仓库的 `forecast`）：

- **输入**：最近 ≤12 个有效 OpenDigger `openrank` 月度样本（按实际月份偏移对齐；无效/空值忽略）。有效样本少于 3 期或为空时不预测：`forecast: null`，并在 `forecastReason` 记录 `missing_series` / `too_few_points`，**绝不虚构数据**；
- **方法**：对 `log(1 + openrank)` 做最小二乘线性回归，得到月斜率后以阻尼系数 `φ = 0.7` 向前外推 6 个月（`sum_{k=1..h} φ^k`），再经 `expm1` 映射回非负 OpenRank；`method` 记为 `damped-log-linear-trend`；
- **方向与变化**：`changePct = (第 6 月预测值 - 最新实际值) / 最新实际值`；≥ +3% 为 `rising`，≤ -3% 为 `falling`，否则 `stable`；最新实际值为 0 时百分比记 `null`，不伪造比例；
- **回测误差**：滚动 holdout（最多 8 个起点）：用前缀数据拟合并预测下一个实际采样月，计算实际值 > 0 月份的 MAPE，存为 `backtestMape` / `backtestPoints`；样本不足时为 `null`；
- **不确定性**：`volatilityPct` 为拟合窗口内相对残差 RMS；`bandPct` 综合波动率与回测 MAPE 并随步长开方扩大（10%–80%），用于详情页预测图阴影带；
- **置信度**：由数据长度（≥9 / ≥6 期）、回测 MAPE（≤15% / ≤30%）与波动率（≤10% / ≤25%）分项打分，映射为 `high` / `medium` / `low`；
- **时间口径**：预测锚定**最新采样月**并输出其后 6 个自然月（如 `sourcePeriod=2024-10` → `2024-11`～`2025-04`），不是相对「今天」；OpenDigger 公共历史可能滞后到约 2024-10，页面与 README 均明确标注，避免误读为实时预测。

### 9. 行动建议与本地追踪（Action plan）

`src/lib/recommendations.ts` 为纯前端规则生成器（中英双语），只引用已存储的证据：

- **映射来源**：OpenDigger 风险标记（`openrank-drop`、`activity-drop`、`issue-backlog`、`issue-response-slow`、`stale-data` 等）、实时标记（归档/禁用/长期未推送/Release 缺口）、弱维度（< 50 分，最多取最弱 2 个）、结论（优秀/良好/一般/需谨慎/数据不足）、预测方向（上升/下降）、License 缺失与实时未关闭 Issue 较多；
- **结构**：每条含 `id`、`priority`（高/中/低）、`category`、中英标题与依据（`why_zh` / `why_en`）、中英步骤数组、可操作链接（GitHub Issues、good first issue、Releases、Pulse、OpenDigger 等），按高→中→低排序、按 id 去重；不编造事实、不做保证；
- **适合谁**：`buildAudienceHints` 基于数据谨慎给出「生产使用 / 学习参考 / 参与贡献」提示（例如归档/停更不建议新生产依赖，Issue 积压/未关闭较多可协助分流）；
- **追踪**：详情页可勾选完成，状态按仓库保存在 localStorage 键 `openrank:action-plan`（纯函数 `parseActionPlan` / `toggleActionPlanItem` / `loadActionPlan` / `saveActionPlan` 可测试，损坏数据安全降级）；复制/下载的 Markdown 报告包含实时信号、预测与行动建议（含当前勾选状态）。

## 开发者侧写与项目匹配（`#/dev`）

灵感来自 **OpenScout**（GitHub 账号 → 开发者深度画像 / 六维雷达 / 人才报告，<https://atomgit.com/opensoda2025/9681da76680e210b271a51cd341b5838>）与 **在思考**（输入 GitHub 用户名 → 由 GitHub 仓库生成用户画像与个性化项目推荐，<https://atomgit.com/opensoda2025/01c4cb4b48701a92e4bcb9b4c43e3843>），并进一步与本项目的 OpenRank 静态目录、健康分、实时信号和预测整合。纯前端实现，零新增依赖。

### 1. 数据来源、请求预算与隐私

- 仅请求 GitHub 公开 REST API：`GET https://api.github.com/users/{login}` 与 `GET https://api.github.com/users/{login}/repos?per_page=100&page={1,2}&sort=pushed`；当第一页不足 100 条时只发 2 次请求，第一页满 100 条才请求第二页，**单次查询最多 3 次请求**；不调用 events/readme 等额外接口。请求头使用 `Accept: application/vnd.github+json`（匿名请求不附加自定义头，避免不必要的 CORS 预检；填写可选 Token 时才带 `Authorization`）。
- 匿名配额为每 IP 每小时 60 次；页面命中 6 小时 localStorage 缓存时不会重复请求。遇到 403/429 限流时解析 `Retry-After` / `X-RateLimit-Reset` 显示重置时间与剩余配额，并优先回退到过期的本机缓存（明确标注缓存时间与「可能不是最新」）。404 用户不存在、网络错误、空仓库均有独立中文提示与重试按钮。
- 可选 GitHub Token（密码输入框）仅保存在 `sessionStorage`（关闭标签页失效），只添加到发往 `api.github.com` 的 `Authorization: Bearer` 请求头，不写入 localStorage、URL、日志或任何服务端；未填写时完全匿名。
- 所有聚合、评分、叙事、匹配与 Markdown 导出都在浏览器内完成，不向任何后端上传数据；页面与 README 均声明此隐私边界。

### 2. 聚合口径（纯模块 `src/lib/devProfile.ts` / `src/lib/devDomain.ts`）

- **fork 排除**：Stars/Forks/Open Issues/归档数同时保留全部公开仓库合计与原创仓库合计；语言、领域、Topics、近期活跃、工程规范、Top 代表仓库与匹配信号默认只看非 fork 原创仓库，fork 仅在概览和注意事项中报告。若账号全部为 fork，原创类维度记 0 并在注意事项中说明。
- **语言/领域分布**：语言按原创仓库数与 Stars 占比；领域使用与目录一致的九分类（`ai/frontend/backend/database/devops/mobile/learning/tools/other`），由 `src/lib/devDomain.ts` 的关键词规则（名称、描述、语言、Topics）确定性分类；Topics 统计原创仓库出现次数。
- **近期活跃**：基于原创仓库 `pushed_at` 计算最近推送日期与近 90/180/365 天有推送的仓库占比；无效/缺失日期安全降级，不产生 NaN。
- **工程信息**：统计原创仓库是否填写 description、被 GitHub 识别 License（`NOASSERTION` 视为无）、Topics、homepage、开启 Issues 的比例。
- **Top 6 代表仓库**：按 Stars 降序、最近推送降序、名称升序；展示语言、Stars/Forks、License、归档/fork 标记、描述与 Topics。
- **角色/任务/经验阶段**：全部为确定性规则推断，不调用 LLM，不编造用户未公开的经历；UI 与 Markdown 明确标注「仅供参考 / 不代表真实资历」。

### 3. 六维公开画像公式（0–100）

辅助函数：`logCap(v, C) = log10(1 + max(0, v)) / log10(1 + C) × 100`（限制 0–100）；`countCap(v, C) = min(max(0, v) / C, 1) × 100`。所有分数限制在 0–100 并保留 1 位小数；缺失日期或除零均安全回退，不返回 NaN。分数只反映公开元数据信号，**不衡量代码质量、安全性或真实资历**。

| 维度 | 公式 |
| --- | --- |
| 社区影响力 | `0.40 × logCap(followers, 20000) + 0.60 × logCap(全部公开仓库总 Stars, 100000)` |
| 项目产出 | `0.35 × countCap(原创仓库数, 30) + 0.35 × logCap(原创 Stars, 30000) + 0.30 × logCap(原创 Forks, 5000)`；无原创仓库记 0 |
| 维护活跃 | `0.40 × 近 90 天活跃原创仓库占比 × 100 + 0.20 × 近 180 天占比 × 100 + 0.25 × max(0, 1 - d/540) × 100 + 0.15 × countCap(账号年限, 8)`；`d` 为距最近一次原创仓库推送天数；无原创仓库记 0 |
| 技术广度 | `0.40 × countCap(去重语言数, 8) + 0.35 × countCap(非 other 领域数, 5) + 0.25 × countCap(去重 Topics 数, 12)`；无原创仓库记 0 |
| 工程规范 | `0.30 × 简介完整率 × 100 + 0.30 × License 识别率 × 100 + 0.20 × Topics 标注率 × 100 + 0.20 × Homepage 填写率 × 100`（分母为原创仓库数）；无原创仓库记 0 |
| 协作开放度 | `0.35 × 开启 Issues 的原创仓库占比 × 100 + 0.25 × logCap(原创 Forks, 5000) + 0.25 × 原创仓库占比（原创 / 全部公开仓库）× 100 + 0.15 × countCap(账号年限, 8)`；无原创仓库记 0 |

**经验阶段**：`min(账号年限, 8) × 6 + min(原创仓库数, 30) × 1.2 + logCap(原创 Stars, 20000) × 0.25 + 近 90 天活跃占比 × 15`（满分 124；`<30` 新秀、`30–70` 成长、`≥70` 资深；无原创仓库时总分上限压到 29，避免单凭账号年限给出「资深」）。角色标签依据领域占比 + 语言/ Topics 辅助分，前端与后端占比均 ≥20% 时判为「全栈」，多个领域分散时判为「多面手」，无原创仓库时显示「待观察」。**任务侧写**对应用开发、工具与脚本、文档与社区维护、数据可视化、AI 应用原型、测试与工程化六类计算契合度并附触发证据（领域/语言/Topics/License 等）；无数据时只给低契合度谨慎提示。

### 4. 项目匹配逻辑（纯模块 `src/lib/devMatch.ts`）

对静态 `public/data/repos.json` 中每个目录项目计算 0–100 匹配分：

- **语言匹配（45 分）**：目录仓库语言的用户原创仓库占比 × 2，封顶 1；例如 `Python` 占你原创仓库 40% → 36 分。
- **领域匹配（25 分）**：目录仓库领域在你的原创仓库占比 × 2，封顶 1。
- **Topics 重叠（15 分）**：目录仓库 `tags` 与你的原创 Topics 交集数 / 3，封顶 1。
- **目录信号（最多 15 分，仅作平手参考与理由）**：健康分 × 8%（0–8）+ 实时未归档/未禁用 +3 + 最近推送 180 天内（相对 `live.fetchedAt`）+2 + 预测上升 +2 − 归档/禁用 −4，封顶 0–15。目录健康分**不会**被当作你的技能水平。
- **排除与多样性**：跳过目录中属于该用户自己的仓库与重复项，默认返回 8 个（目录更少则全返回）；贪心选择时对已选同领域每次扣 15 分、同语言每次扣 6 分，避免推荐扎堆同一领域/语言。
- **可读理由**：如「主语言匹配：Python（你 40% 原创仓库）」「领域匹配：AI / LLM（你 32% 原创仓库）」「话题重叠：#llm、#agent」「目录健康分 80.8（优秀）」「近期活跃（最近推送 …）」「OpenRank 预测上升 +12.3%」；若用户公开原创仓库信号较少，会明确提示「暂按目录健康度与活跃度推荐」。目录为空或加载失败时返回空列表，UI 优雅降级并提示不影响开发者侧写。
- **任务 / 学习建议**：仅由主语言、主领域、top match 与 License/描述完整率规则派生（最多 3 条），不虚构项目事实。

### 5. 局限与测试

- GitHub 公开数据只反映公开仓库与元信息，不能代表私有工作、代码质量、团队贡献或真实资历；用户可能拥有超过 200 个公开仓库，此时仅分析最近推送的最多 200 个并在页面提示。
- 大型组织仓库或极端数值通过封顶/对数尺度处理，避免单个巨仓库拉满全部维度；fork 不进入原创指标。
- 匹配使用静态目录快照，目录健康分/实时信号与预测有各自更新时间与局限；推荐分数是规则匹配度而非能力认证。
- 纯模块测试位于 `tests/dev.test.ts`，覆盖 GitHub 请求预算/错误映射/限流时间/缓存 TTL 与 Token 存储边界、域名分类、聚合与 fork 排除、六维公式与 0 仓库/全 fork/新账号/超大数值/无效日期边界、叙事/角色/经验阶段/任务侧写、匹配分数/理由/多样性/空目录/排除自有仓库、Markdown 导出与分享路由。

## 本地开发与脚本

要求：Node.js 22+（无需 MySQL / Redis）。

```bash
npm ci
npm run dev        # http://localhost:5173
```

其他命令：

```bash
npm run typecheck  # TypeScript 类型检查（src + tests）
npm test           # 前端纯逻辑（tsx）+ 脚本/健康模型/领域/洞察/数据校验（node --test）
npm run build      # 构建静态站点到 dist/
npm run preview    # 本地预览 dist/（默认 4173）
npm run sync       # 真实网络同步：GitHub 元数据/实时信号 + OpenDigger 多指标 + 预测，生成 repos/meta/insights
npm run summarize -- --limit 10   # 可选：使用 LLM 生成/升级点评（无 Key 时规则回退）
```

`npm run sync` 的行为：

- 保留 106 条 legacy 基线，加入 `scripts/curated-repos.json` 精选目录与 `scripts/sources.json` 手动仓库；
- 执行 3 条温和 GitHub Search 查询（每页 20 条，间隔 1.2s），只保留具备 OpenDigger OpenRank 且 ≥ 7 项指标字段的候选，最多 20 个进入 `radar` 分组；部分搜索失败时保留上次 radar（last-good）；
- 为所有候选抓取 10 个 OpenDigger 指标（并发 14），404 单独统计，非 404 失败复用上次成功数据；任一指标成功即与旧序列合并，避免单点抖动丢失历史；
- 为最终目录仓库抓取实时 GitHub 元数据（最多 2 次 REST 请求/仓库，并发 6，遵守 403/429 与 rate-limit 响应头，配额不足提前停止并复用上次 `live`；无 `GITHUB_TOKEN` 时跳过网络抓取并沿用缓存）；
- 计算领域（`scripts/lib/domain.mjs`，精选目录用显式领域，其余按关键词规则）、健康模型、风险信号、实时标记、6 个月 OpenRank 预测与四组 insights；校验 `repos.json` / `insights.json` schema（含 `live` / `forecast`）通过后才原子写入三个文件，失败则保留旧文件并退出非零；
- 完整同步约 1.5–2.5 分钟（约 2800 次 OpenDigger JSON 请求 + 最多约 526 次 GitHub 实时请求，可接受）。

环境变量：

| 变量 | 默认 | 用途 |
| --- | --- | --- |
| `GITHUB_TOKEN` | 空 | 仅 `npm run sync` 使用；提高 GitHub API 配额（搜索/手动仓库/实时元数据）；未设置时跳过实时抓取并复用已有 `live` 缓存（CI 使用内置 token） |
| `LLM_BASE_URL` | 空 | 仅 `npm run summarize` 使用；OpenAI 兼容接口基地址 |
| `LLM_API_KEY` | 空 | 仅 `npm run summarize` 使用；未设置时保留规则点评 |
| `LLM_MODEL` | 空 | 仅 `npm run summarize` 使用；模型名 |

前端运行时不需要也不读取任何密钥。不要把真实 Key 写入仓库或生成的数据文件。

## 求体检流程（无后端）

1. 用户点击首页/页脚/详情页「求体检」链接，打开 GitHub Issue 模板 `.github/ISSUE_TEMPLATE/repo_request.md`，填写仓库地址、关注原因与使用场景；
2. 维护者查看 Issue 后，将仓库加入 `scripts/curated-repos.json`（含元数据与领域）或 `scripts/sources.json` 的 `manualRepos`（GitHub 元数据自动抓取）；
3. 下一次 `npm run sync` 自动抓取 OpenDigger 多指标、计算健康分并随 Pages 工作流发布。

当前不做后端自动入库（保持 100% 静态）；后续可加 Issue 定时抓取脚本或周报 RSS。

## 部署（GitHub Pages）

- 站点地址：<https://lishangye.github.io/OpenRank/>；Pages 使用 **GitHub Actions** 构建。
- 工作流 `.github/workflows/pages.yml`：推送到 `main`（相关文件变化）、每日 `22:00 UTC` 定时同步、手动 `workflow_dispatch`；
  - `npm ci` → `npm run sync`（内置 `GITHUB_TOKEN`）→ 若配置 LLM secrets 则 `npm run summarize -- --limit 30` → `npm run build` → `configure-pages` → `upload-pages-artifact`（`dist`）→ `deploy-pages`；
  - 权限：`contents: read`、`pages: write`、`id-token: write`；并发组 `pages`。
- CI `.github/workflows/ci.yml`：PR / push 到 `main` 时运行 `npm ci`、`npm run typecheck`、`npm test`、`npm run build`，不需要 secrets 或网络数据请求。
- Vite 使用相对 `base: './'`，可部署在 `/OpenRank/`、自定义域名或任意静态托管；hash 路由无需 rewrite。
- 其他静态托管：构建命令 `npm run build`，输出目录 `dist`；可直接使用已提交的 `public/data/` 快照。

## 数据与功能限制

- 这是构建时生成的静态快照，不是实时服务；展示时间为 `meta.json` 的 `generatedAt`，GitHub Pages 每日刷新一次。实时 GitHub 信号为同步时抓取（`live.fetchedAt` / `meta.liveFetchedAt`），不是页面打开时的实时值。
- OpenDigger 公共数据更新滞后（当前最新周期 2024-10）且覆盖有限；OpenDigger 的 `stars` 是月度新增 Stars，不是 GitHub 总 Stars；部分仓库缺少 Issues 指标（如仓库关闭 Issues 或数据源缺失）。趋势预测与 OpenDigger 指标一样锚定最新采样月而非今天，只因历史数据外推，不构成保证。
- 百分位归一化使健康分依赖当前目录构成；新增/删除目录仓库会改变相对分数，不能跨不同版本快照直接比较绝对分。实时信号与实时风险标记不参与健康分，保持健康分与旧快照口径一致。
- 实时信号最多每仓库 2 次 GitHub REST 请求；限流/失败/无 token 时复用上次 `live` 缓存，仍无缓存则 `live: null`，此时详情页降级为仅展示 OpenDigger 数据。Release 缺失/间隔长仅作 info（很多项目通过 tag 或包管理器分发），不代表停止维护。
- 健康分基于关注度/活跃度/社区响应等代理指标，**不衡量代码质量、安全漏洞、许可证合规或文档质量**；选型前请结合代码审查、Issue 讨论与实际试用。
- 历史基线是旧版 `rankopen.sql` 的既有快照（106 条），现已补充 OpenDigger 月度指标；旧快照分数字段保存在 `scripts/legacy-repos.json`，页面使用 OpenDigger 最新周期分数（无覆盖时回退基线快照分数）。
- 精选目录 `scripts/curated-repos.json` 的 Stars/描述/语言仍作为目录元数据快照（供健康分计算，避免每日变化导致分数漂移）；`live` 中的推送、Release、归档、Issue、License 等字段每日刷新。
- 行动建议与「适合谁」提示为规则生成，只使用存储的真实字段与证据，但内容较模板化、不构成保证；行动勾选、收藏、笔记、对比篮、关注快照仅保存在当前浏览器 localStorage，不跨设备同步；清除站点数据会丢失。
- LLM 点评为可选离线能力，可能包含模型偏差；规则摘要与风险信号只使用存储的真实字段与数值，但内容较模板化。

## 旧版、安全提醒与 License

- 旧 Java 技术栈保存在标签 `legacy-java-v1`（commit `79fbdc6`）与 git 历史中；当前分支已移除 `pom.xml`、`mvnw*`、`.mvn/`、旧 Java 源码/资源、旧 `Dockerfile`、`rankopen.sql` 等。
- 旧 `src/main/resources/application.yml` 曾包含明文数据库/Redis 密码、JWT secret、DashScope/Agent API Key 和 GitHub token，它们仍存在于 git 历史与旧标签中；**请尽快轮换这些旧密钥**。当前代码与生成数据不包含任何旧密钥。
- 旧版 `rankopen.sql` 中用户/收藏等非仓库表未迁移；`scripts/legacy-repos.json` 保留旧榜单 106 条仓库基线。
- [MIT](LICENSE) © 2026 lishangye
