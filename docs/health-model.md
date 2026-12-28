# 健康模型、风险信号与行动建议

[返回 README](../README.md)

## 透明健康模型（v1.1）

模型位于纯模块 `scripts/lib/health.mjs`（测试直接导入，无 Node/网络依赖），结果在同步时写入每个仓库的 `health` 字段，并在 `public/data/meta.json` 的 `healthModel` 中导出完整权重、校准锚点与各细分指标分位参考数组。

计算流程分为透明的三步：
1. **五维目录内百分位归一化** → 加权平均得到校准前原始均分 `rawScore`；
2. **单调分位锚点校准** → 将 `rawScore` 映射为历史 OpenDigger 校准分 `historicalScore`；
3. **GitHub 实时活跃护栏** → 对已归档、禁用或长期停更仓库施加显式封顶，得到最终 `score` / `verdict`，同时完整保留 `historicalScore` 与 `liveGuardrail` 解释。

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

`rawScore`（校准前原始均分）= 可用维度按权重重新归一化后的加权平均。缺失维度（见下）不参与，但会降低 `dataCoverage`。

| 维度 | 总权重 | 细分指标（维度内权重） |
| --- | --- | --- |
| 活跃度 Activity | 25% | 近期 Activity 均值（35%）、Activity 环比（30%）、OpenRank 环比（35%） |
| 社区与响应 Community & Responsiveness | 25% | 参与者近 3 月均值（35%）、Issue 7 天响应率（35%）、Issue 关闭率（30%，`min(1, 关闭/新增)`） |
| 增长趋势 Growth | 20% | OpenRank 环比（30%）、月度 Stars 环比（25%）、新增贡献者近 3 月均值（25%）、新增贡献者环比（20%） |
| 可持续性 / 风险 Sustainability & Risk | 15% | 参与者环比（35%）、新增贡献者占参与者比例（35%）、Issue 积压改善（30%） |
| 影响力 Influence | 15% | OpenRank 近 3 月均值（40%）、GitHub 总 Stars（30%）、Attention 近 3 月均值（30%） |

### 2.5 v1.1 单调分位锚点校准与参考分位导出

由于 16 个细分指标各自取目录内百分位后再做加权平均，存在明显的「均值回归压缩」效应（v1.0 中原始均分集中在 ~40–65，导致 263 个精选仓库中仅 1 个达到 `excellent` ≥80，而 115 个落入 `caution` <50）。

v1.1 保留 5 个透明维度分与 `rawScore`，并基于目录内全部可评分仓库的 `rawScore` 经验分位数构造**确定性、单调递增的分段线性校准**，将目录内 `rawScore` 映射至 `[20, 95]` 得到 `historicalScore`（目录范围之外按 `(0, 0)` 与 `(100, 100)` 线性外推，保证任意外部仓库仍严格保序）：

| 目录经验分位 `quantile` | 校准目标分 `calibrated` | 护栏前目标占比 |
| --- | --- | --- |
| `0.00`（最小值） | `20` | — |
| `0.18` | `50` | `caution` (<50)：约 12–22%（基准 ~18%） |
| `0.55` | `65` | `fair` (50–64.9)：约 30–40%（基准 ~37%） |
| `0.86` | `80` | `good` (65–79.9)：约 25–35%（基准 ~31%） |
| `1.00`（最大值） | `95` | `excellent` (≥80)：约 10–18%（基准 ~14%） |

为支持客户端对任意 GitHub 仓库做同口径即席体检，`meta.json` 中的 `healthModel` 同步导出：
- `healthModel.calibration`：方法、区间 `[20, 95]`、样本量与 5 个 `{ quantile, raw, calibrated }` 锚点；
- `healthModel.referenceQuantiles`：16 个细分指标各自的 21 个等距分位数组（`0.00, 0.05, ..., 1.00`）。

### 2.6 GitHub 实时活跃信号与显式护栏（Live Guardrails）

OpenDigger 公共月度数据可能滞后于当前时间。v1.1 在 `scripts/lib/live.mjs` 计算透明的实时活跃摘要 `liveActivity`（同时写入 `repo.live.liveActivity` 与 `repo.health.liveActivity`）：

- `daysSincePush` / `daysSinceRelease`：相对 `live.fetchedAt` 计算；
- `status`：`archived`（`archived` 或 `disabled`）、`active`（≤90 天）、`quiet`（91–179 天）、`stale`（≥180 天）、`unknown`（缺少实时数据或推送日期）；
- `activityScore`（0–100）：归档/禁用为 `0`；其余由「未归档基础 20 分 + 推送新鲜度 60 分 + Release 新鲜度 20 分（无 GitHub Release 时取中性 10 分）」合成。

在得到 `historicalScore` 后，按优先级施加显式、可解释的实时护栏，**绝不隐藏历史 OpenDigger 分**，同时记录 `health.liveGuardrail` 并在触发降级时写入对应风险标记：

| 优先级 | 条件 | 结论封顶 | 最终分封顶 | 对应 `health.flags` |
| --- | --- | --- | --- | --- |
| 1 | `live.archived \|\| live.disabled` | `caution`（需谨慎） | ≤ `39` | `live-guardrail-archived` / `live-guardrail-disabled`（risk） |
| 2 | `daysSincePush >= 365` | `caution`（需谨慎） | ≤ `45` | `live-guardrail-inactive`（risk） |
| 3 | `daysSincePush >= 180` | `fair`（一般） | ≤ `62` | 发生降级时写入 `live-guardrail-stale`（warn） |

若某仓库 `historicalScore` 为 `null`（OpenDigger 数据覆盖不足），保持 `score: null` 与 `verdict: 'insufficient'`，不凭空伪造分数。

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

`issue_response_time` 的 7 天响应率取自 OpenDigger `levels` 分桶而非不稳定的 `avg` 字段，口径见[数据来源与同步](data-pipeline.md)。

### 6. 异动雷达 `insights.json`

`scripts/lib/insights.mjs` 基于存储的月度序列、`health` 与 `forecast` 生成四组（每组最多 6 条），写入 `insights.json` 并在 `meta.json` 记录条数：

- **上升最快**：近 3 月 OpenRank 均值上升且 OpenRank ≥ 1；用平滑动量 `(recent - prior) / (|prior| + 5)` 排序，避免极小基数放大；理由含 OpenRank 均值/环比、Stars 增速、Activity 变化与健康分；
- **值得关注的新项目**：2021 年及之后创建或来自新仓库雷达、健康分 ≥ 50 且无 risk 级风险信号的项目，按健康分排序；
- **风险预警**：存在 risk/warn 信号或 OpenRank 近 3 月 ≤ -10% / Activity ≤ -25% 的项目，优先展示有真实风险信号者，理由附 evidence；
- **预测上升**：`forecast.direction === 'rising'`、预期变化 ≥ +5%、健康分可用且无 risk 级风险信号的项目，按预期变化 × 置信度权重（高 1.2 / 中 1 / 低 0.6）排序；低置信度项目仍可入选，不会被排除，理由附预测窗口、置信度与回测 MAPE。

### 7. 行动建议与本地追踪（Action plan）

`src/lib/recommendations.ts` 为纯前端规则生成器（中英双语），只引用已存储的证据：

- **映射来源**：OpenDigger 风险标记（`openrank-drop`、`activity-drop`、`issue-backlog`、`issue-response-slow`、`stale-data` 等）、实时标记（归档/禁用/长期未推送/Release 缺口）、弱维度（< 50 分，最多取最弱 2 个）、结论（优秀/良好/一般/需谨慎/数据不足）、预测方向（上升/下降）、License 缺失与实时未关闭 Issue 较多；
- **结构**：每条含 `id`、`priority`（高/中/低）、`category`、中英标题与依据（`why_zh` / `why_en`）、中英步骤数组、可操作链接（GitHub Issues、good first issue、Releases、Pulse、OpenDigger 等），按高→中→低排序、按 id 去重；不编造事实、不做保证；
- **适合谁**：`buildAudienceHints` 基于数据谨慎给出「生产使用 / 学习参考 / 参与贡献」提示（例如归档/停更不建议新生产依赖，Issue 积压/未关闭较多可协助分流）；
- **追踪**：详情页可勾选完成，状态按仓库保存在 localStorage 键 `openrank:action-plan`（纯函数 `parseActionPlan` / `toggleActionPlanItem` / `loadActionPlan` / `saveActionPlan` 可测试，损坏数据安全降级）；复制/下载的 Markdown 报告包含实时信号、预测与行动建议（含当前勾选状态）。
