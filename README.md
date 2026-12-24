# OpenRank · 开源项目体检与选型雷达

> 🏆 本项目获 **第二届开放原子大赛——OpenRank 开源数字生态分析与应用创新赛（OpenSODA）三等奖**（开放原子开源基金会主办，2024；[官方赛事页](https://www.openatom.org/journalism/detail/qNEFvZuQbln7)）

## 项目背景与获奖 / Background & Award

第二届开放原子大赛——OpenRank 开源数字生态分析与应用创新赛（OpenSODA）由开放原子开源基金会主办，华东师范大学、清华大学、复旦大学、湖北大学等联合承办，围绕 OpenDigger、IoTDB、EasyGraph 等开源项目鼓励参赛者基于开源生态数据开展应用创新。赛事于 2024 年 12 月进行报名、初赛与复赛，并于 2025 年 1 月 11 日线下 Top 16 路演及颁奖；详见[官方赛事页](https://www.openatom.org/journalism/detail/qNEFvZuQbln7)。

本项目源于 OpenSODA 参赛作品，获得**三等奖**；此后演进为当前的纯前端开源项目体检与选型静态站点，使用 OpenDigger 多维度指标与 GitHub 元数据回答「这个项目健康吗 / 适合学习、使用还是依赖？」。

## 为什么做这个站点

面对一个陌生的开源仓库，中文开发者常常要回答三个问题：

1. **它健康吗？** 最近还在维护吗？社区响应快吗？贡献者在变多还是变少？
2. **适合我吗？** 适合学习、直接使用，还是可以作为生产依赖？主要风险是什么？
3. **几个候选怎么选？** 能不能把 2–3 个项目放在同一张表里，用一致口径对比？

旧版站点是「OpenRank 榜单 + 规则点评」，偏向展示分数和新仓库。本版本把它改成 **开源项目体检 + 选型对比 + 异动雷达**：

- **五维健康分**：活跃度、社区与响应、增长趋势、可持续性 / 风险、影响力，全部来自可解释的 OpenDigger 指标；
- **数据化风险信号**：OpenRank 下滑、活跃度下降、Issue 积压/响应慢、新增贡献者减少等，每条都附真实数值证据；
- **本周异动雷达**：上升最快 / 值得关注的新项目 / 风险预警三组卡片；
- **项目对比**：`#/compare?repos=a/b,c/d` 并排对比五维与关键指标、高亮每行最优，并自动生成数据支撑的「怎么选」结论；
- **体检报告**：五维柱状条 + 雷达图、风险证据、关键指标表、OpenRank / Activity / Stars 月度趋势、同类项目推荐、Markdown 报告复制/导出。

整个站点 **100% 静态**：React 19 + Vite + TypeScript，hash 路由，无后端、无数据库、无登录；数据由 Node 22 脚本在构建/CI 阶段离线生成到 `public/data/`，可直接部署 GitHub Pages 或任意静态托管。

## 当前功能与路由

- **首页 `#/`**
  - 标题「OpenRank · 开源项目体检与选型雷达」、大搜索框、数据更新时间与覆盖率；
  - 「本周异动雷达」：`上升最快` / `值得关注的新项目` / `风险预警` 三组卡片（来自 `insights.json`，每条附数据化理由）；
  - 关注项目变化提示：自上次访问以来收藏项目健康分/结论/OpenRank 变化（保存于本机 localStorage）；
  - 主列表：健康分徽章、结论、五维迷你进度条、风险/预警计数、领域/语言筛选、排序（健康分 / OpenRank / 活跃 / 增长）、加载更多；
  - 勾选最多 3 个项目加入对比篮，底部固定「对比」栏；求体检入口。
- **仓库体检报告 `#/repo/<owner>/<name>`**
  - 结论 + 综合健康分 + 置信度/覆盖率 + 五维雷达图与维度条；
  - 规则生成的数据化摘要（如已存 LLM 点评也会显示）；
  - 风险信号与提示（含 evidence）、关键指标与证据表（最新 / 近 3 月均值或合计 / 近 3 月环比）；
  - OpenRank / Activity / 月度 Stars 趋势图 + 可展开的最近 12 期完整月度表；
  - 同类项目推荐（同领域优先，其次同语言），可一键加入对比；
  - 关注按钮、个人笔记、复制 Markdown 报告、下载 `.md` 报告、GitHub / OpenDigger 外链；
  - 每个维度的指标构成、权重与数据口径说明。
- **项目对比 `#/compare?repos=a/b,c/d[,e/f]`**
  - 支持 2–3 个仓库；缺失/非法仓库会提示并忽略，超过 3 个会截断提示；
  - 侧边并排对比五维、综合健康分、OpenRank、Stars、Activity、参与者、Issue 7 天响应率、新增贡献者、数据覆盖、置信度、风险/预警数；
  - 每行最优高亮；自动生成「怎么选」结论；可复制分享链接、移除项目。
- **求体检 / 推荐仓库**：通过 [Issue 模板](.github/ISSUE_TEMPLATE/repo_request.md) 提交仓库地址、关注原因与使用场景；首页、详情页、页脚和本 README 均有入口。

本地存储键（仅保存在当前浏览器，不上传）：

| Key | 用途 |
| --- | --- |
| `openrank:favorites` | 关注列表 |
| `openrank:notes` | 个人笔记 |
| `openrank:compare` | 对比篮（最多 3 个） |
| `openrank:favorites-snapshot` | 关注项目上次快照，用于展示变化 |

## 数据来源与目录构成

`npm run sync` 生成 `public/data/repos.json`、`meta.json` 与 `insights.json`。当前提交的快照：

- **共 263 个项目**（目标 180–300）：经典基线 106 + 精选成熟项目 137（含手动收录 1）+ 新仓库雷达 20；
- **263 个有 OpenDigger OpenRank**，**240 个具备完整月度指标覆盖**（≥6 个月且 ≥8/10 项指标有值），**247 个可给出健康分**（置信度 high 238 / medium 9），**16 个数据不足**；
- 覆盖 **27 种语言**、**9 个领域**（AI/LLM 43、学习/资源 49、开发工具 39、前端 38、后端 27、DevOps/系统 24、数据库 19、移动端 19、其他 5）；
- `repos.json` 约 0.95 MB：每个仓库保留最近 12 个月紧凑月度序列 + 预计算 health 对象。

数据来源：

1. **GitHub 元数据**：`scripts/legacy-repos.json`（旧版 `rankopen.sql` 转换的 106 条基线）、`scripts/curated-repos.json`（跨领域精选成熟项目的元数据快照）、`scripts/sources.json` 中 3 条温和 GitHub Search 查询（2020–2024 年创建、仍在活跃的成长期项目，每页 20 条，优先可被 OpenDigger 覆盖的仓库）与 `manualRepos` 手动收录；可选 `GITHUB_TOKEN` 提高配额，未设置也可运行。
2. **OpenDigger 公共数据**：`https://oss.x-lab.info/open_digger/github/<owner>/<repo>/<metric>.json`，每仓库抓取 10 个指标：
   - `openrank`、`stars`（当月新增 Stars）、`activity`、`attention`、`participants`、
   - `issue_response_time`（取其 `levels` 分桶计算响应率，见下）、`issues_new`、`issues_closed`、
   - `change_requests`、`new_contributors`。
   - 归一化为最近 12 个月的月度序列；404（如仓库关闭了 Issues）与网络失败不会崩溃，失败时优先复用上一次成功的 last-good 数据；
   - 未使用 `bus_factor`：其公开语义与数值口径未能可靠核对，因此不纳入模型（`meta.json` 的 `healthModel.metricNotes` 也有记录）。
3. **可选 LLM 点评**：`npm run summarize` 仅在配置 `LLM_BASE_URL` / `LLM_API_KEY` / `LLM_MODEL` 时调用 OpenAI 兼容接口；未配置或失败回退为规则文案。健康摘要与所有指标均由离线规则生成，前端运行时不调用任何 LLM。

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

`scripts/lib/insights.mjs` 基于存储的月度序列与 `health` 生成三组（每组最多 6 条），写入 `insights.json` 并在 `meta.json` 记录条数：

- **上升最快**：近 3 月 OpenRank 均值上升且 OpenRank ≥ 1；用平滑动量 `(recent - prior) / (|prior| + 5)` 排序，避免极小基数放大；理由含 OpenRank 均值/环比、Stars 增速、Activity 变化与健康分；
- **值得关注的新项目**：2021 年及之后创建或来自新仓库雷达、健康分 ≥ 50 且无 risk 级风险信号的项目，按健康分排序；
- **风险预警**：存在 risk/warn 信号或 OpenRank 近 3 月 ≤ -10% / Activity ≤ -25% 的项目，优先展示有真实风险信号者，理由附 evidence。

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
npm run sync       # 真实网络同步：GitHub 元数据 + OpenDigger 多指标，生成 repos/meta/insights
npm run summarize -- --limit 10   # 可选：使用 LLM 生成/升级点评（无 Key 时规则回退）
```

`npm run sync` 的行为：

- 保留 106 条 legacy 基线，加入 `scripts/curated-repos.json` 精选目录与 `scripts/sources.json` 手动仓库；
- 执行 3 条温和 GitHub Search 查询（每页 20 条，间隔 1.2s），只保留具备 OpenDigger OpenRank 且 ≥ 7 项指标字段的候选，最多 20 个进入 `radar` 分组；部分搜索失败时保留上次 radar（last-good）；
- 为所有候选抓取 10 个 OpenDigger 指标（并发 14），404 单独统计，非 404 失败复用上次成功数据；任一指标成功即与旧序列合并，避免单点抖动丢失历史；
- 计算领域（`scripts/lib/domain.mjs`，精选目录用显式领域，其余按关键词规则）、健康模型、风险信号与 insights；校验 `repos.json` / `insights.json` schema 通过后才原子写入三个文件，失败则保留旧文件并退出非零；
- 完整同步约 1–1.5 分钟（约 2800 次 OpenDigger JSON 请求，可接受）。

环境变量：

| 变量 | 默认 | 用途 |
| --- | --- | --- |
| `GITHUB_TOKEN` | 空 | 仅 `npm run sync` 使用；提高 GitHub API 配额（未设置也可运行，CI 使用内置 token） |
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

- 这是构建时生成的静态快照，不是实时服务；展示时间为 `meta.json` 的 `generatedAt`，GitHub Pages 每日刷新一次。
- OpenDigger 公共数据更新滞后（当前最新周期 2024-10）且覆盖有限；OpenDigger 的 `stars` 是月度新增 Stars，不是 GitHub 总 Stars；部分仓库缺少 Issues 指标（如仓库关闭 Issues 或数据源缺失）。
- 百分位归一化使健康分依赖当前目录构成；新增/删除目录仓库会改变相对分数，不能跨不同版本快照直接比较绝对分。
- 健康分基于关注度/活跃度/社区响应等代理指标，**不衡量代码质量、安全漏洞、许可证合规或文档质量**；选型前请结合代码审查、Issue 讨论与实际试用。
- 历史基线是旧版 `rankopen.sql` 的既有快照（106 条），现已补充 OpenDigger 月度指标；旧快照分数字段保存在 `scripts/legacy-repos.json`，页面使用 OpenDigger 最新周期分数（无覆盖时回退基线快照分数）。
- 精选目录 `scripts/curated-repos.json` 的 Stars/描述是生成元数据时的 GitHub 快照，不会每日逐仓库刷新。
- 收藏、笔记、对比篮、关注快照仅保存在当前浏览器 localStorage，不跨设备同步；清除站点数据会丢失。
- LLM 点评为可选离线能力，可能包含模型偏差；规则摘要与风险信号只使用存储的真实字段与数值，但内容较模板化。

## 旧版、安全提醒与 License

- 旧 Java 技术栈保存在标签 `legacy-java-v1`（commit `79fbdc6`）与 git 历史中；当前分支已移除 `pom.xml`、`mvnw*`、`.mvn/`、旧 Java 源码/资源、旧 `Dockerfile`、`rankopen.sql` 等。
- 旧 `src/main/resources/application.yml` 曾包含明文数据库/Redis 密码、JWT secret、DashScope/Agent API Key 和 GitHub token，它们仍存在于 git 历史与旧标签中；**请尽快轮换这些旧密钥**。当前代码与生成数据不包含任何旧密钥。
- 旧版 `rankopen.sql` 中用户/收藏等非仓库表未迁移；`scripts/legacy-repos.json` 保留旧榜单 106 条仓库基线。
- [MIT](LICENSE) © 2026 lishangye
