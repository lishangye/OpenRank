# 实时信号与趋势预测

[返回 README](../README.md)

## 实时信号、活跃度摘要与实时护栏（`live`）

每日同步（带 `GITHUB_TOKEN`）为每个仓库最多请求 1 次仓库元数据 + 1 次 latest release，归一化存入 `repo.live`，并同步刷新顶层 `pushedAt` / `createdAt`。

### 1. 实时活跃摘要（`liveActivity`）

`scripts/lib/live.mjs` 为每个仓库计算透明的 `liveActivity`（写入 `repo.live.liveActivity` 与 `repo.health.liveActivity`）：

- `daysSincePush` / `daysSinceRelease`：最近推送与最新 Release 距 `live.fetchedAt` 的天数；
- `status` 与前端徽章映射：
  - `archived`（`archived=true` 或 `disabled=true`）→ **已归档**（禁用显示已禁用）
  - `active`（`daysSincePush <= 90`）→ **近 90 天活跃**
  - `quiet`（`91 <= daysSincePush <= 179`）→ **近期安静**
  - `stale`（`daysSincePush >= 180`）→ **停更警告**
  - `unknown`（缺少实时数据或推送时间）→ 不显示状态徽章
- `activityScore`（0–100）：归档/禁用记 `0`；其余由未归档基础分（20）+ 推送新鲜度（0–60，随天数分段线性衰减）+ Release 新鲜度（0–20，无 Release 时取中性 10）组成。

### 2. 实时风险标记与健康分护栏（Health Model v1.1）

`live.flags` 记录实时风险标记，同时在健康模型 v1.1 中对已归档/禁用和长期未推送仓库应用**显式实时护栏**（保留 `health.historicalScore` 与 `health.liveGuardrail` 原因，绝不隐藏历史 OpenDigger 分）：

| 实时标记 ID | 级别 | 触发条件（数据化） | 健康模型 v1.1 实时护栏 |
| --- | --- | --- | --- |
| `live-archived` | risk | `archived=true` | 结论封顶 `caution`（需谨慎），最终分 ≤ 39 |
| `live-disabled` | risk | `disabled=true` | 结论封顶 `caution`（需谨慎），最终分 ≤ 39 |
| `live-inactive` | risk | 最近推送距实时抓取 ≥ 365 天 | 结论封顶 `caution`（需谨慎），最终分 ≤ 45 |
| `live-stale-push` | warn | 最近推送距实时抓取 ≥ 180 天且 < 365 天 | 结论封顶 `fair`（一般），最终分 ≤ 62 |
| `live-release-gap` | info | 已知最新 Release 发布时间距实时抓取 ≥ 365 天 | 仅作信息提示，不触发护栏 |
| `live-no-release` | info | Releases API 明确返回无已发布 Release（部分项目通过 tag/包分发，不代表停止维护） | 仅作信息提示，不触发护栏 |

详情页「实时信号 / Live signals」展示近 90 天活跃状态与活跃分、最近推送、最新 Release、未关闭 Issue、Forks、归档/禁用、License、默认分支、Topics、Homepage 与抓取时间，并在实时护栏导致结论/分数降级时显式展示「历史 OpenDigger 校准分 → 封顶后最终分」与原因；首页卡片显示清晰的「近 90 天活跃 / 近期安静 / 停更警告 / 已归档」徽章及降级提示。抓取失败、限流或无 token 时复用上次 `live`（last-good）；完全没有缓存时 `live: null`，`health.liveActivity.status` 为 `unknown`，页面正常降级。

相关抓取预算、限流行为与字段存储见[数据来源与同步](data-pipeline.md)。

## 趋势预测（`forecast`）

`scripts/lib/forecast.mjs` 为纯模块（同步时计算并写入每个仓库的 `forecast`）：

- **输入**：最近 ≤12 个有效 OpenDigger `openrank` 月度样本（按实际月份偏移对齐；无效/空值忽略）。有效样本少于 3 期或为空时不预测：`forecast: null`，并在 `forecastReason` 记录 `missing_series` / `too_few_points`，**绝不虚构数据**；
- **方法**：对 `log(1 + openrank)` 做最小二乘线性回归，得到月斜率后以阻尼系数 `φ = 0.7` 向前外推 6 个月（`sum_{k=1..h} φ^k`），再经 `expm1` 映射回非负 OpenRank；`method` 记为 `damped-log-linear-trend`；
- **方向与变化**：`changePct = (第 6 月预测值 - 最新实际值) / 最新实际值`；≥ +3% 为 `rising`，≤ -3% 为 `falling`，否则 `stable`；最新实际值为 0 时百分比记 `null`，不伪造比例；
- **回测误差**：滚动 holdout（最多 8 个起点）：用前缀数据拟合并预测下一个实际采样月，计算实际值 > 0 月份的 MAPE，存为 `backtestMape` / `backtestPoints`；样本不足时为 `null`；
- **不确定性**：`volatilityPct` 为拟合窗口内相对残差 RMS；`bandPct` 综合波动率与回测 MAPE 并随步长开方扩大（10%–80%），用于详情页预测图阴影带；
- **置信度**：由数据长度（≥9 / ≥6 期）、回测 MAPE（≤15% / ≤30%）与波动率（≤10% / ≤25%）分项打分，映射为 `high` / `medium` / `low`；
- **时间口径与滞后提示**：预测只使用当前 OpenDigger 数据源（`sourceId`）且有明确月份的最新采样月，输出其后 6 个自然月（例如 `sourcePeriod=2026-11` → `2026-12`～`2027-05`），不是相对「今天」。新鲜度按评估时间与 `sourcePeriod`/预测终点动态计算（不硬编码日期）：源样本滞后 >1 个月视为滞后、>3 个月或预测终点早于当前月视为过期；过期预测带 `expired=true`/`freshnessStatus=expired`，详情页只显示过期说明，不再展示“预计未来”结论/预测图，不进入首页预测榜、对比数值或行动建议。未过期但滞后的预测仍显示滞后提示并提醒结合近 90 天 GitHub 实时活跃信号判断；`forecastReason='untrusted_source'` 表示指标来源未知/非当前源，不生成预测。若同步检测到全目录跨月批量突变（`meta.monitoring.qualityAnomalies`），相关预测置信度会降级并标记 `qualityAdjusted`/`qualityPeriods`，仅作参考；首页、详情与预测区域会提示跨月比较可能偏移，不推断具体成因，也不能作为实际增长或维护承诺。
