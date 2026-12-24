# 健康模型、风险信号与行动建议

[返回 README](../README.md)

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

`issue_response_time` 的 7 天响应率取自 OpenDigger `levels` 分桶而非不稳定的 `avg` 字段，口径见[数据来源与同步](data-pipeline.md)。

### 6. 异动雷达 `insights.json`

`scripts/lib/insights.mjs` 基于存储的月度序列、`health` 与 `forecast` 生成四组（每组最多 6 条），写入 `insights.json` 并在 `meta.json` 记录条数：

- **上升最快**：近 3 月 OpenRank 均值上升且 OpenRank ≥ 1；用平滑动量 `(recent - prior) / (|prior| + 5)` 排序，避免极小基数放大；理由含 OpenRank 均值/环比、Stars 增速、Activity 变化与健康分；
- **值得关注的新项目**：2021 年及之后创建或来自新仓库雷达、健康分 ≥ 50 且无 risk 级风险信号的项目，按健康分排序；
- **风险预警**：存在 risk/warn 信号或 OpenRank 近 3 月 ≤ -10% / Activity ≤ -25% 的项目，优先展示有真实风险信号者，理由附 evidence；
- **预测上升**：`forecast.direction === 'rising'`、预期变化 ≥ +5%、健康分可用且无 risk 级风险信号的项目，按预期变化 × 置信度权重排序，理由附预测窗口、置信度与回测 MAPE。

### 7. 行动建议与本地追踪（Action plan）

`src/lib/recommendations.ts` 为纯前端规则生成器（中英双语），只引用已存储的证据：

- **映射来源**：OpenDigger 风险标记（`openrank-drop`、`activity-drop`、`issue-backlog`、`issue-response-slow`、`stale-data` 等）、实时标记（归档/禁用/长期未推送/Release 缺口）、弱维度（< 50 分，最多取最弱 2 个）、结论（优秀/良好/一般/需谨慎/数据不足）、预测方向（上升/下降）、License 缺失与实时未关闭 Issue 较多；
- **结构**：每条含 `id`、`priority`（高/中/低）、`category`、中英标题与依据（`why_zh` / `why_en`）、中英步骤数组、可操作链接（GitHub Issues、good first issue、Releases、Pulse、OpenDigger 等），按高→中→低排序、按 id 去重；不编造事实、不做保证；
- **适合谁**：`buildAudienceHints` 基于数据谨慎给出「生产使用 / 学习参考 / 参与贡献」提示（例如归档/停更不建议新生产依赖，Issue 积压/未关闭较多可协助分流）；
- **追踪**：详情页可勾选完成，状态按仓库保存在 localStorage 键 `openrank:action-plan`（纯函数 `parseActionPlan` / `toggleActionPlanItem` / `loadActionPlan` / `saveActionPlan` 可测试，损坏数据安全降级）；复制/下载的 Markdown 报告包含实时信号、预测与行动建议（含当前勾选状态）。
