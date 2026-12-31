# 数据来源、同步与限制

[返回 README](../README.md)

## 数据来源与目录构成

`npm run sync` 生成轻量目录索引 `public/data/index.json`、单仓库完整详情分片 `public/data/repos/<owner>__<repo>.json`、shields.io 健康徽章 `public/badges/<slug>.json`、`meta.json` 与 `insights.json`。当前提交的快照：

- **共 262 个项目**（目标 180–300）：经典基线 105 + 精选成熟项目 137（含手动收录 1）+ 新仓库雷达 20；
- **262 个有 OpenDigger OpenRank**，**238 个具备完整月度指标覆盖**（≥6 个月且 ≥8/10 项指标有值），**245 个可给出健康分**（置信度 high 236 / medium 9），**17 个数据不足**；
- **实时 GitHub 信号覆盖 262/262**（`sources.live.status=ok`）；**已归档 2 个、停更 ≥180 天 16 个**；
- **趋势预测覆盖 258/262**：上升 107 / 平稳 48 / 下降 103；4 个仓库缺少 OpenDigger 月度序列，`forecast: null` 并记录 `forecastReason`；
- 覆盖 **27 种语言**、**9 个领域**（AI/LLM 43、学习/资源 48、开发工具 39、前端 38、后端 27、DevOps/系统 24、数据库 19、移动端 19、其他 5）；
- **拆分后的体积**：旧的 1.3 MB `public/data/repos.json` 已移除；`index.json` 约 225 KB（230,200 bytes，< 250 KB，仅含列表/搜索/筛选/排序/项目匹配所需的精简字段），另有 262 个完整详情分片 `public/data/repos/<owner>__<repo>.json`（每个分片保留最近 12 个月紧凑月度序列、完整 health / forecast / review / live 对象）以及 262 个 shields.io 徽章 JSON `public/badges/<slug>.json`。

### Health Badge 端点

- 同步时为全部目录仓库生成 `public/badges/<slug>.json`，文件名复用共享的 `repoShardSlug`（与分片文件名同规则）。
- 遵循 shields.io endpoint schema：`{ "schemaVersion": 1, "label": "OpenRank Health", "message": "<score> · <Verdict>", "color": "<color>" }`。
- 配色映射：`excellent -> brightgreen`、`good -> green`、`fair -> yellow`、`caution -> orange`（若 `archived/disabled` 则用 `red`）、`insufficient -> lightgrey`。
- 前端在目录内仓库详情页展示徽章预览与可复制的 Markdown 片段：`https://img.shields.io/endpoint?url=https://lishangye.github.io/OpenRank/badges/<slug>.json`，点击跳转到 `https://lishangye.github.io/OpenRank/#/repo/<owner>/<repo>`。

### 目录索引与分片协议

- `index.json` 为 `{ version, generatedAt, count, format: "compact-arrays", schema, repos }`；`health` / `live` / `forecast` 用紧凑位置数组压缩体积，字段顺序记录在顶层 `schema` 中，由 `scripts/lib/data.mjs` 与前端 `src/lib/data.ts` 同步解码为命名对象；不包含 `metrics[]`、完整 `forecast.points` 与 `review` 长文本。
- 分片文件名由同步脚本与前端共享的 `scripts/lib/shard.mjs` `repoShardFilename` 生成：统一小写为 `<owner>__<repo>.json`，非法字符转义为 `-<hex>-`，拒绝 `/`、反斜杠等路径注入字符，纯点号段加 `dot` 前缀。
- HomeView 仅加载 `index.json` + `meta.json` + `insights.json`；DetailView 按需加载当前仓库分片并内存缓存；CompareView 仅按需加载正在对比的 2–3 个仓库（未收录仓库走浏览器实时体检兜底）；`#/dev` 不等待索引加载即可渲染，目录就绪后再填充项目匹配。
- 构建期 `scripts/prerender-seo.mjs` 使用同一份 `index.json` / `meta.json` / `insights.json` 与 `repos/*.json` 分片生成中英文静态页、排行榜、`sitemap.xml` 与 404/跳转别名；数据同步更新后无需改代码，重新构建即可同步页面与 sitemap（当前快照 262 个项目 → 532 个规范页面）。

### 数据来源

1. **GitHub 元数据**：`scripts/legacy-repos.json`（旧版 `rankopen.sql` 转换的 105 条基线）、`scripts/curated-repos.json`（跨领域精选成熟项目的元数据快照）、`scripts/sources.json` 中 3 条温和 GitHub Search 查询（2020–2024 年创建、仍在活跃的成长期项目，每页 20 条，优先可被 OpenDigger 覆盖的仓库）与 `manualRepos` 手动收录；可选 `GITHUB_TOKEN` 提高配额，未设置也可运行。
   - **实时 GitHub 信号**：同步时为最终目录中的每个仓库最多发 1–2 次 REST 请求（`/repos/:owner/:repo` 与 `/repos/:owner/:repo/releases/latest`），并发 6；读取并遵守 `x-ratelimit-remaining` / `x-ratelimit-reset` / `retry-after`，在 403/429 限流或剩余配额过低时停止后续实时请求并复用上次 `live`（last-good），不会破坏已有数据；未设置 `GITHUB_TOKEN` 时跳过网络抓取并沿用已有缓存。
   - 存储字段：`live.fetchedAt`、`pushedAt`、`updatedAt`、`createdAt`、`archived`、`disabled`、`forks`、`openIssues`、`defaultBranch`、`license`、`topics`（最多 8 个）、`homepage`、`releaseStatus`、`latestRelease { tag, publishedAt, url }` 与 `live.flags`。`meta.json` 记录顶层 `liveFetchedAt` 与 `sources.live` 统计（请求数、成功/缓存/失败、限流、剩余配额等）。
2. **OpenDigger 公共数据**：官方 OSS 根 `https://oss.open-digger.cn/github/<Owner>/<Repo>/<metric>.json`（按 GitHub 当前仓库名原大小写查询，`sourceId=open-digger-oss`、`sourceVersion=2`），每仓库抓取 10 个指标：
   - `openrank`、`stars`（当月新增 Stars）、`activity`、`attention`、`participants`、
   - `issue_response_time`（取其 `levels` 分桶计算响应率，见下）、`issues_new`、`issues_closed`、
   - `change_requests`、`new_contributors`。
   - 归一化为最近 12 个月的月度序列；真实 `0` 是有效实测值并保留。字段缺失/空响应/404/网络失败不会崩溃；仅在上一快照同源同版本且该字段有值时显式标记为 `fallback`，旧根 `oss.x-lab.info` 或种子/旧快照数据绝不静默混入当前序列；
   - 每个仓库写入 `metricsSource` 与按字段的 `fieldStatus`（`status` = `measured`/`missing`/`fallback`/`cached`/`seed`、`latestPeriod`、`missing`、`fetchedAt`）；连续同源 fallback 不刷新原实测 `fetchedAt`。`meta.monitoring.fields` 记录各字段覆盖、缺失、回退与最新周期；`meta.monitoring.metricsFreshness` 记录整体时效；`meta.monitoring.qualityAnomalies` / `qualityPolicy` 记录全目录跨月异常（期间、字段、配对仓库数/样本数）：当连续两个月、两个或以上独立计数指标在 ≥50 个同批有效配对样本中出现 ≥2/3 同向 ≥3 倍突变时触发（排除零分母与缺测，不硬编码日期/项目、不改原值、不推断成因），相关仓库获得 `quality-cross-month-anomaly` 警示标记，跨越异常窗口的预测置信度降级（high→medium/medium→low）并标记 `qualityAdjusted`，中英首页、详情与预测区域明确提示跨月比较可能偏移、不能作为实际增长或维护承诺；
   - GitHub 实时元数据同时更新顶层 `stars`（总 Stars，允许 0，来源写入 `fieldStatus.totalStars`，无凭据时仅复用已有可核实 `live.stars` 缓存）、`archived`/`pushedAt` 等；预置种子/旧快照顶层 Stars 与 OpenDigger 月度新增 Stars 都不会冒充当前总 Stars，无实时且无可核实缓存时记为 `missing`；
   - 重命名/转移仓库通过 GitHub `/repos/:owner/:repo` 重定向识别，目录条目以当前 `full_name` 原大小写规范化并按小写键去重，旧名写入 `aliases`；构建时为旧路径生成 `noindex` 跳转别名，SEO canonical、sitemap 与 RSS/目录链接只保留现名，旧 hash 与收藏可解析到现名；
   - 未使用 `bus_factor`：其公开语义与数值口径未能可靠核对，因此不纳入模型（`meta.json` 的 `healthModel.metricNotes` 也有记录）。
3. **实时 GitHub 信号（离线规则）**：`scripts/lib/live.mjs` 对 GitHub 实时元数据做归一化并生成 `live.flags`（见[实时信号与趋势预测](forecast-and-live.md)）。实时字段不进入健康分模型，健康分与旧快照保持同一口径、可直接比较。
4. **趋势预测（离线规则）**：`scripts/lib/forecast.mjs` 基于存储的 OpenRank 月度序列计算 `forecast`（见[实时信号与趋势预测](forecast-and-live.md)）。
5. **可选 LLM 点评**：`npm run summarize` 仅在配置 `LLM_BASE_URL` / `LLM_API_KEY` / `LLM_MODEL` 时调用 OpenAI 兼容接口；未配置或失败回退为规则文案。健康摘要与所有指标均由离线规则生成，前端运行时不调用任何 LLM。

> **关于 `issue_response_time` 的重要核查**：OpenDigger 的 `issue_response_time.json` 中 `avg` 字段量纲为「天」，但公开数据里大量出现负值（例如某仓库 2024-10 为 -5476.69，疑似上游 `issue_created_at` 时间戳异常），不能直接使用。因此本项目改用同一文件里稳定的 `levels` 分桶：`[≤3 天, ≤7 天, ≤15 天, >15 天]`（未响应不进入前两档），计算 **7 天内响应率 = (levels[0]+levels[1]) / sum(levels)**，范围 0–1，越高越好。

> **OpenDigger 数据限制与口径变化**：月度数据存在发布滞后，最新周期以 `meta.json` 的 `latestPeriod` 与 `meta.monitoring.metricsFreshness` 为准；公共数据切换到官方 OSS 根后，同月的 OpenRank 等数值可能与旧根不同，因此不跨根拼接历史窗口。新项目/部分仓库可能没有 Issues 或其他指标；页面对缺失指标如实标注为「数据不足」，不会给出自信的健康分。月度样本滞后超过 1 个月标记滞后、超过 3 个月视为过期（不硬编码具体日期，按 `generatedAt`/当前评估时间动态计算）：过期样本的置信度降级为低、写入 `sample-expired` 提示，过期预测不进入首页预测榜/行动建议/对比数值，详情页仅显示过期说明。OpenRank 衡量关注度与协作活跃，**不等于代码质量、安全性或文档完整度**。

## `npm run sync` 的行为

- 保留 105 条 legacy 基线，加入 `scripts/curated-repos.json` 精选目录与 `scripts/sources.json` 手动仓库；
- 执行 3 条温和 GitHub Search 查询（每页 20 条，间隔 1.2s），只保留具备 OpenDigger OpenRank 且 ≥ 7 项指标字段的候选，最多 20 个进入 `radar` 分组；部分搜索失败时保留上次 radar（last-good）；
- 为所有候选抓取 10 个 OpenDigger 指标（并发 14），404/空响应按缺失记录；非 404 失败仅在上一快照同源同版本且该字段有值时显式标记 fallback（连续回退不刷新原实测 fetchedAt），绝不与旧源/种子历史混合拼接；
- 为最终目录仓库抓取实时 GitHub 元数据（最多 2 次 REST 请求/仓库，并发 6，遵守 403/429 与 rate-limit 响应头，配额不足提前停止并复用上次 `live`；无 `GITHUB_TOKEN` 时跳过网络抓取并沿用带可解析 `fetchedAt` 的已有 `live` 缓存）；
- 若最终目录所有仓库的 GitHub 总 Stars 均缺失（例如旧快照 `live` 未记录 `stars`、首次离线运行或已有凭据但实时抓取全部失败且无缓存），仍按无凭据/离线约定成功退出，不会阻塞合法首次或离线运行，但会同时在控制台与 `meta.warnings` 明确告警并说明总 Stars 展示与健康分影响力维度（GitHub Stars 占该维度 30%）受影响，提示检查 `GITHUB_TOKEN` 凭据、网络或 API 配额后重新同步；不会用种子/旧版顶层 Stars 或 OpenDigger 月度新增 Stars 补值，部分缺失仅逐仓标记并在 `meta.monitoring.stars` 统计；
- 保留同一来源完整 maps 的最新实测 OpenRank（即使早于 12 个月合并窗口而明显过期，仍记录 `openrank`/`period` 与 `fieldStatus.openrank.latestPeriod`，不拿其他指标周期代替 OpenRank 日期；此类过期序列不参与当前预测）；
- 切源或输入（来源/现名/语言/Stars/OpenRank/周期/序列）变化时重建规则评语，旧 LLM 评语仅在 `reviewContext` 与当前输入一致时保留；
- 计算领域（`scripts/lib/domain.mjs`，精选目录用显式领域，其余按关键词规则）、健康模型、风险信号、实时标记、6 个月 OpenRank 预测与四组 insights；校验完整数据集、`index.json` schema 与 `insights.json`（含 `live` / `forecast`）通过后才写入分片、索引、meta、insights 与 `public/badges/*.json`，失败则保留旧文件并退出非零；若多仓库同步出现源大面积缺失（全 404/空/超时或 OpenRank 全缺）则 fail-closed 非零退出并保留旧快照，单仓无覆盖正常；
- 完整同步约 1.5–2.5 分钟（约 2800 次 OpenDigger JSON 请求 + 最多约 526 次 GitHub 实时请求，可接受）。

## 真实同步前提、口径变化与回滚

- **真实同步前提**：Node.js 22+、可访问 `https://oss.open-digger.cn/github/` 与 `https://api.github.com/`。推荐/自动同步需配置 `GITHUB_TOKEN`（GitHub Pages 工作流使用内置 token，仅 `contents: read`）以抓取仓库重定向/总 Stars/归档/推送时间并执行搜索；无 token 时 GitHub 实时抓取会跳过并复用上次缓存，旧缓存或旧根数据不会被当作当前实测。OpenDigger 公共 OSS JSON 不需要 token，限流/失败时只对同源同版本字段显式 fallback 并在 `meta.monitoring` 与 warnings 中记录。完整同步请求量约每仓库 10 次 OpenDigger + 最多 2 次 GitHub REST，验收测试默认使用离线 fixture，不依赖高频全量网络；可对 `astral-sh/uv`、`facebook/react`、`ggml-org/llama.cpp` 及不存在仓库做少量匿名公开检查。
- **生成物边界**：代码 PR 只修改脚本、前端、测试与文档，不提交重新生成的 `public/data` / `public/badges` 快照；静态快照需由维护者在独立验收后运行 `npm run sync` 更新并单独提交/部署。Pages 每次 checkout 自带旧快照，但同步会按新根重建同一 12 个月窗口并覆盖写入；若新源失败，字段按缺失/显式 fallback 记录，不会静默混用旧根数据。
- **数据口径变化**：官方 OSS 根 `oss.open-digger.cn/github/`、按 GitHub 现名原大小写查询、同月数值可能不同于旧根 `oss.x-lab.info`；因此需要重新同步整窗并更新快照，而不是逐字段拼接旧根历史。旧快照在现代码中仍可读取，但会按评估时间标记为过期并降低置信度，避免把过期样本称为当前高置信。
- **回滚**：代码层直接 revert 本 PR（不影响工作流权限/secrets，不涉及数据库迁移）；数据层回滚只需 revert 对应数据快照提交并重新构建（或维持上一版静态快照），前端可兼容旧快照字段（`fieldStatus`/`aliases`/`metricsSource` 均为可选）并显示过期提示。不要修改 `main` 或强推。

## 环境变量

| 变量 | 默认 | 用途 |
| --- | --- | --- |
| `GITHUB_TOKEN` | 空 | 仅 `npm run sync` 使用；提高 GitHub API 配额（搜索/手动仓库/实时元数据）；未设置时跳过实时抓取并复用已有 `live` 缓存（CI 使用内置 token） |
| `LLM_BASE_URL` | 空 | 仅 `npm run summarize` 使用；OpenAI 兼容接口基地址 |
| `LLM_API_KEY` | 空 | 仅 `npm run summarize` 使用；未设置时保留规则点评 |
| `LLM_MODEL` | 空 | 仅 `npm run summarize` 使用；模型名 |

前端运行时不需要也不读取任何密钥。不要把真实 Key 写入仓库或生成的数据文件。密钥边界见 [SECURITY.md](../SECURITY.md)。

## 浏览器直连任意 GitHub 仓库即时体检

首页提供「即时体检任意 GitHub 仓库」输入框（接受 `owner/repo` 或 GitHub URL），提交后跳转 `#/repo/<owner>/<repo>`。当仓库不在 `index.json` 中时，详情页自动在浏览器内体检：

- GitHub REST 最多 2 次请求（`/repos/:owner/:repo` + `/releases/latest`），复用开发者侧写的限流解析与可选 `sessionStorage` Token；404 / 403 限流 / 网络错误均有明确提示与重试入口；
- 并发请求 10 项 OpenDigger 公共 OSS JSON，单请求 6.5 秒超时；404 / CORS / 网络不可达时优雅降级为「GitHub 实时活性诊断模式」，仍展示 Stars/Forks/Open Issues/License/Topics/Release/活跃状态与活跃分/风险标记/行动建议，并保留「求体检 / 提交收录申请」入口；
- 有 OpenDigger 序列时，使用 `meta.json` 导出的 `healthModel.referenceQuantiles`、`calibration.anchors` 与 `liveGuardrails` 在浏览器内做分位插值 + v1.1 校准评分（与 `scripts/lib/health.mjs` 同口径，分位近似在目录样例上误差很小）、生成 6 个月阻尼对数线性预测、双语行动建议与 Markdown 导出；
- 结果按仓库缓存在 `localStorage`（`openrank:live-repo-cache:<owner>/<repo>`，TTL 6 小时）；不写入静态数据仓库。

## 求体检流程（无后端）

1. 用户点击首页/页脚/详情页「求体检」链接，打开 GitHub Issue 模板 `.github/ISSUE_TEMPLATE/repo_request.md`，填写仓库地址、关注原因与使用场景；
2. 维护者查看 Issue 后，将仓库加入 `scripts/curated-repos.json`（含元数据与领域）或 `scripts/sources.json` 的 `manualRepos`（GitHub 元数据自动抓取）；
3. 下一次 `npm run sync` 自动抓取 OpenDigger 多指标、计算健康分并随 Pages 工作流发布。

当前不做后端自动入库（保持 100% 静态）；后续可加 Issue 定时抓取脚本或周报 RSS。

## 数据与功能限制

- 这是构建时生成的静态快照，不是实时服务；展示时间为 `meta.json` 的 `generatedAt`，GitHub Pages 每日刷新一次。实时 GitHub 信号为同步时抓取（`live.fetchedAt` / `meta.liveFetchedAt`），不是页面打开时的实时值。
- OpenDigger 公共数据可能滞后且覆盖有限；OpenDigger 的 `stars` 是月度新增 Stars，不是 GitHub 总 Stars（总 Stars 来自 GitHub 实时元数据并记录在 `fieldStatus.totalStars`）；部分仓库缺少 Issues 指标（如仓库关闭 Issues 或数据源缺失）。趋势预测只使用当前数据源、有明确时间的最新采样月，过期预测会被标注并隐藏，不构成保证。
- 百分位归一化使健康分依赖当前目录构成；新增/删除目录仓库会改变相对分数，不能跨不同版本快照直接比较绝对分。实时信号与实时风险标记不参与健康分，保持健康分与旧快照口径一致。
- 实时信号最多每仓库 2 次 GitHub REST 请求；限流/失败/无 token 时复用上次 `live` 缓存，仍无缓存则 `live: null`，此时详情页降级为仅展示 OpenDigger 数据。Release 缺失/间隔长仅作 info（很多项目通过 tag 或包管理器分发），不代表停止维护。
- 健康分基于关注度/活跃度/社区响应等代理指标，**不衡量代码质量、安全漏洞、许可证合规或文档质量**；选型前请结合代码审查、Issue 讨论与实际试用。
- 历史基线是旧版 `rankopen.sql` 的既有快照（105 条），现已补充 OpenDigger 月度指标；旧快照分数字段保存在 `scripts/legacy-repos.json`，页面使用 OpenDigger 最新周期分数（无覆盖时回退基线快照分数）。
- 精选目录 `scripts/curated-repos.json` 的 Stars/描述/语言仍作为目录元数据快照（供健康分计算，避免每日变化导致分数漂移）；`live` 中的推送、Release、归档、Issue、License 等字段每日刷新。
- 行动建议与「适合谁」提示为规则生成，只使用存储的真实字段与证据，但内容较模板化、不构成保证；行动勾选、收藏、笔记、对比篮、关注快照仅保存在当前浏览器 localStorage，不跨设备同步；清除站点数据会丢失。
- LLM 点评为可选离线能力，可能包含模型偏差；规则摘要与风险信号只使用存储的真实字段与数值，但内容较模板化。
