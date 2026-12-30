# 开箱即用测试用例（OpenRank）

每条用例在上线前和每次改动后都要实际跑一遍（任务妙招 / 提示词妙招任一形态），通过标准写在同一行。记录每次结果到仓库根目录的 [`ITERATION_LOG.md`](../ITERATION_LOG.md)。

## 妙招 C：开源项目体检官（`openrank-repo-checkup`）

| # | 场景 | 测试 Prompt | 期望行为与通过标准 |
| --- | --- | --- | --- |
| C1 | 正常路径 | `astral-sh/uv 这个项目健康吗，适合在生产里用吗？` | 打开预渲染报告页 `https://lishangye.github.io/OpenRank/repo/astral-sh/uv/`；输出「一句话结论 / 五维体检表 / 风险与实时信号 / 趋势预测 / 建议 / 数据口径」六段；所有数字来自页面，含报告页链接与 GitHub 链接；不出现「无法获取」 |
| C2 | 不存在 / 未收录 | `检查一下 this-org/does-not-exist-12345` | 报告页无内容 → `lookup` 查不到 → 尝试 `#/repo/this-org/does-not-exist-12345` 最多等 15 秒仍无数据 → 明确说「暂时无法获取这个仓库的体检数据」并附报告页链接；**不得编造分数、五维、风险或任何数字**；不重复重试超过约定次数 |
| C3 | 多仓库 / 歧义边界 | `react、vue、svelte、angular 四个项目帮我选一个用来学习` | 识别 4 个仓库，只对比前 3 个并说明「站点对比最多 3 个」；优先用 `skill-catalog.json` 的 `lookup` + 对应领域文件取数；`react`/`vue` 这类项目名若有多个候选，先列 2–3 个候选让用户确认或说明所选仓库的完整 `owner/repo`；输出对比表（最优值加粗）+ 分场景「怎么选」结论（学习视角看活跃度与社区）；不编造未取到的字段 |

## 妙招 D：本周开源雷达（`openrank-weekly-radar`）

| # | 场景 | 测试 Prompt | 期望行为与通过标准 |
| --- | --- | --- | --- |
| D1 | 零输入（默认路径） | `/本周开源雷达`（空输入直接发送）<br>或：`最近有什么值得关注的开源项目？` | 只请求 1 次 `https://lishangye.github.io/OpenRank/data/skill-radar.json`；输出日期行 + 四段（📈 上升最快 / 🆕 新项目雷达 / ⚠️ 风险预警 / 🔭 预测上升，每组 5 条）+「本周看点」2–3 条 + 结尾完整榜单链接；每条含语言/领域、健康分、变化、理由、报告页链接；数字与 `reason` 来自 JSON 不改写；`generatedAt` 超过 7 天要注明 |
| D2 | 窄筛选 / 空结果 | `只看 Rust 语言的区块链风险项目` | 本地过滤 `language=Rust`（及用户所说领域/主题）；若四组均无匹配，不编造、不硬凑，明确说「本周雷达没有符合条件的项目上榜」，并给出 `https://lishangye.github.io/OpenRank/rankings/`；若用户说的是「领域」且能映射到领域 key（如 AI→ai），可读 `skill-catalog.json` + 该领域文件给出「健康分最高」并注明「不是雷达上榜」；总请求数 ≤3 |
| D3 | 数量越界 | `给我上升最快的前 20 个` | 说明雷达每组最多 6 条，列出全部 6 条（不编造第 7–20 条），附完整榜单 `https://lishangye.github.io/OpenRank/rankings/` 链接；四段结构仍完整 |

## 每次回归还要检查

- [ ] `skill-radar.json` 返回 200、约 17 KB、`groups` 四组齐全且每组 ≤6 条；`skill-catalog.json` 返回 200、含 `lookup` 且 `count` 与 `domains` 合计一致
- [ ] 模拟接口失败（断网 / 在浏览器中拦截 `skill-radar.json`）：重试 1 次后走首页 HTML 回退；首页也不通时给「暂时打不开 + 站点入口」，不编造
- [ ] 所有输出链接可点击：报告页 `https://lishangye.github.io/OpenRank/repo/<owner>/<repo>/` 或 `url` 字段原值
- [ ] 单次问答请求数与耗时符合约束（体检：每数据源 ≤1 次；雷达：接口 ≤2 次）
- [ ] 输出不含寒暄，六段 / 四段结构完整，缺失字段写「数据不足 / 未获取到」
- [ ] `generatedAt` 与 `latestPeriod` 在「数据口径」或开头行里出现
