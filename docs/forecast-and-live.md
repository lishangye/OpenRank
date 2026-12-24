# 实时信号与趋势预测

[返回 README](../README.md)

## 实时信号与实时风险标记（`live`）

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

相关抓取预算、限流行为与字段存储见[数据来源与同步](data-pipeline.md)。

## 趋势预测（`forecast`）

`scripts/lib/forecast.mjs` 为纯模块（同步时计算并写入每个仓库的 `forecast`）：

- **输入**：最近 ≤12 个有效 OpenDigger `openrank` 月度样本（按实际月份偏移对齐；无效/空值忽略）。有效样本少于 3 期或为空时不预测：`forecast: null`，并在 `forecastReason` 记录 `missing_series` / `too_few_points`，**绝不虚构数据**；
- **方法**：对 `log(1 + openrank)` 做最小二乘线性回归，得到月斜率后以阻尼系数 `φ = 0.7` 向前外推 6 个月（`sum_{k=1..h} φ^k`），再经 `expm1` 映射回非负 OpenRank；`method` 记为 `damped-log-linear-trend`；
- **方向与变化**：`changePct = (第 6 月预测值 - 最新实际值) / 最新实际值`；≥ +3% 为 `rising`，≤ -3% 为 `falling`，否则 `stable`；最新实际值为 0 时百分比记 `null`，不伪造比例；
- **回测误差**：滚动 holdout（最多 8 个起点）：用前缀数据拟合并预测下一个实际采样月，计算实际值 > 0 月份的 MAPE，存为 `backtestMape` / `backtestPoints`；样本不足时为 `null`；
- **不确定性**：`volatilityPct` 为拟合窗口内相对残差 RMS；`bandPct` 综合波动率与回测 MAPE 并随步长开方扩大（10%–80%），用于详情页预测图阴影带；
- **置信度**：由数据长度（≥9 / ≥6 期）、回测 MAPE（≤15% / ≤30%）与波动率（≤10% / ≤25%）分项打分，映射为 `high` / `medium` / `low`；
- **时间口径**：预测锚定**最新采样月**并输出其后 6 个自然月（如 `sourcePeriod=2024-10` → `2024-11`～`2025-04`），不是相对「今天」；OpenDigger 公共历史可能滞后到约 2024-10，页面与文档均明确标注，避免误读为实时预测。
